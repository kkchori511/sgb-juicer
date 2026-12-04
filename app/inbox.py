"""자료 Inbox: 묶음(batch) 단위로 가져오기 → 학생 매칭 → (선택) AI 정제 → 보내기.

- 학번·이름은 이 PC 안에서만 매칭에 쓰고, 행의 content에는 내용만 둔다.
- 매칭은 규칙으로만 한다(AI 쓰지 않음). 학번+이름 일치는 자동 확정, 그 밖은 '추천'으로 두고 선생님이 확정.
- 보내기는 모든 행이 확정 또는 제외일 때만, 한 번에(전부 성공 또는 전부 취소).
"""
import datetime as dt
import functools
import json
import re
import threading

from .db import DbError, YearDb
from .records import Records, one_tag
from . import ocr, ocr_compare, ocr_vision, scan

# 스캔 묶음 meta(JSON 한 덩어리)를 읽고-고치고-쓰는 작업은 한 번에 하나씩(엔진 저장·검토·제안이 서로 덮어쓰지 않게, Codex 검토 M6)
_SCAN_META_LOCK = threading.RLock()


def _scan_locked(fn):
    @functools.wraps(fn)
    def wrap(*a, **k):
        with _SCAN_META_LOCK:
            return fn(*a, **k)
    return wrap
from .roster import split_student_no
from .textutil import count_bytes

STAGES = ("import", "match", "refine", "review", "sent")
MAX_CANDS = 3
NO_RE = re.compile(r"^\d{4,6}$")
NAME_RE = re.compile(r"^[가-힣]{2,5}$")


def col_name(i: int) -> str:
    s, i = "", i + 1
    while i > 0:
        i, m = divmod(i - 1, 26)
        s = chr(65 + m) + s
    return s


def lev(a: str, b: str) -> int:
    if a == b:
        return 0
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def label_date(label: str, school_year: int) -> str:
    """'3/15', '3.15', '3월 15일', '2026-03-15' → YYYY-MM-DD (1·2월은 다음 해)."""
    t = (label or "").strip()
    m = re.search(r"(20\d{2})[-./](\d{1,2})[-./](\d{1,2})", t)
    if m:
        y, mo, d = (int(x) for x in m.groups())
    else:
        m = re.search(r"(\d{1,2})\s*(?:/|\.|월)\s*(\d{1,2})\s*일?", t)
        if not m:
            return ""
        mo, d = int(m.group(1)), int(m.group(2))
        y = school_year + 1 if mo <= 2 else school_year
    try:
        return dt.date(y, mo, d).isoformat()
    except ValueError:
        return ""


def _transpose(g):
    w = max(len(r) for r in g)
    return [[(g[i][j] if j < len(g[i]) else "") for i in range(len(g))] for j in range(w)]


def _ratio(vals, rx):
    vals = [v for v in vals if v]
    return (sum(1 for v in vals if rx.match(v.replace(" ", ""))) / len(vals)) if vals else 0


def detect(raw: list[list[str]]) -> dict:
    """표 모양 추정: 학생이 행인지 열인지, 학번·이름 줄, 첫 줄 제목 여부."""
    best = None
    for orient in ("rows", "cols"):
        g = raw if orient == "rows" else _transpose(raw)
        width = max(len(r) for r in g)
        for header in (False, True):  # 같은 점수면 머리글 없음(첫 줄 학생을 빼먹지 않게)
            body = g[1:] if header else g
            if not body:
                continue
            nos = [j for j in range(width) if _ratio([r[j] if j < len(r) else "" for r in body], NO_RE) >= 0.6]
            names = [j for j in range(width) if j not in nos and _ratio([r[j] if j < len(r) else "" for r in body], NAME_RE) >= 0.6]
            score = (2 if nos else 0) + (1 if names else 0) + (0.5 if header and _header_like(g[0]) else 0) + (0.1 if orient == "rows" else 0)
            if best is None or score > best[0]:
                best = (score, {"orient": orient, "header": header, "no_idx": nos[0] if nos else None, "name_idx": names[0] if names else None})
    out = best[1]
    out["found"] = best[0] >= 1
    g = raw if out["orient"] == "rows" else _transpose(raw)
    roles, neis, header = guess_roles(g, out["header"], out["no_idx"], out["name_idx"])
    out.update(roles=roles, neis=neis, header=header)
    pos = {r: int(j) for j, r in reversed(list(roles.items()))}
    out["no_idx"], out["name_idx"] = pos.get("student_no"), pos.get("name")
    out["found"] = out["found"] or any(r in ID_ROLES for r in roles.values())
    return out


# Inbox 열 역할(화면에서 고르는 것). 학번·학년·반·번호·반/번호·이름은 학생 찾기, 내용은 기록, 학적변동은 안내.
ROLES = ("student_no", "grade", "class_no", "number", "clsnum", "name", "change", "date", "content")  # date: 줄마다 일자(v0.23, 누가기록)
ID_ROLES = ("student_no", "grade", "class_no", "number", "clsnum", "name")


def guess_roles(g, header, no_idx=None, name_idx=None):
    """머리글·칸 모양으로 열 역할을 짐작한다 → ({'열번호': 역할}, 나이스 파일인지, 첫 줄 머리글인지).
    나이스 파일(학생개인번호·반/번호·성명)은 학년·반/번호·성명·학적변동·특기사항 칸만 쓴다(학생개인번호는 학번이 아님)."""
    from . import existing

    if not g:
        return {}, False, bool(header)
    # 첫 줄이 머리글인지는 표 모양 추정(detect)을 따른다. 머리글이 없으면 빈 줄을 앞에 붙여 본문을 머리글로 오해하지 않게 한다.
    header = bool(header)
    ex = existing.detect(g if header else [[""] * max(len(r) for r in g)] + g)
    cols = ex["columns"]
    roles = {}
    for role in ("student_no", "name", "grade", "class_no", "number", "clsnum", "change"):
        if cols.get(role) is not None:
            roles[int(cols[role])] = role
    if cols.get("clsany") is not None and "clsnum" not in roles.values():
        roles[int(cols["clsany"])] = "clsnum"
    for idx, role in ((no_idx, "student_no"), (name_idx, "name")):  # 칸 모양으로 찾은 학번·이름(머리글이 다른 뜻이면 쓰지 않음)
        if idx is not None and role not in roles.values() and int(idx) not in roles and not (header and existing.header_role(g[0][int(idx)] if int(idx) < len(g[0]) else "")):
            roles[int(idx)] = role
    neis = header and existing.is_neis(g[0])
    width = max(len(r) for r in g)
    body = g[1:] if header else g
    if neis:
        content = [int(cols["content"])] if cols.get("content") is not None else []
    else:
        skip = {j for j, c in enumerate(g[0]) if header and existing.header_role(c) in ("ignore", "title", "date")}
        content = [j for j in range(width) if j not in roles and j not in skip and any(j < len(r) and r[j] for r in body)]
    for j in content:
        roles[j] = "content"
    return {str(j): r for j, r in sorted(roles.items())}, neis, header


def _role_cols(opts, g, header):
    """opts의 열 역할 → {역할: [열번호]}. 역할을 정하지 않은 예전 묶음은 짐작한다."""
    roles = opts.get("roles")
    if roles is None:
        roles = guess_roles(g, header, _int(opts.get("no_idx")), _int(opts.get("name_idx")))[0]
    out = {}
    for j, r in roles.items():
        if r in ROLES:
            out.setdefault(r, []).append(int(j))
    return {r: sorted(v) for r, v in out.items()}


def _int(v):
    return int(v) if v not in (None, "") else None


def cls_text(ext):
    """읽은 학년·반·번호를 보기 좋게: '1학년 1반 1번'."""
    from . import existing

    if not ext:
        return ""
    g, c, n = ext.get("grade"), ext.get("class_no"), ext.get("number")
    if ext.get("cls"):
        opts = existing.class_options(ext["cls"], "clsnum")
        if opts:
            _, c, n = opts[0]
        else:
            return ext["cls"]
    parts = [f"{g}학년" if g else "", f"{c}반" if c else "", f"{n}번" if n else ""]
    return " ".join(p for p in parts if p)


def _header_like(line):
    joined = " ".join(line)
    return any(k in joined for k in ("학번", "이름", "성명", "번호")) or any(label_date(c, 2000) for c in line)


def interpret(raw, opts, school_year):
    """원본 표 → 만들어질 기록 목록. opts:
    structure: multi / single, orient: rows / cols, header: bool, no_idx/name_idx: 학번·이름 줄,
    order(single): row / col"""
    structure = opts.get("structure", "multi")
    header = bool(opts.get("header"))
    if not raw:
        return []
    out = []
    if structure == "single":
        width = max(len(r) for r in raw)
        labels = raw[0] if header else [""] * width
        body_rows = list(range(1, len(raw))) if header else list(range(len(raw)))
        cells = []
        if opts.get("order") == "col":
            for j in range(width):
                for i in body_rows:
                    cells.append((i, j))
        else:
            for i in body_rows:
                for j in range(width):
                    cells.append((i, j))
        n = 0
        for i, j in cells:
            v = raw[i][j].strip() if j < len(raw[i]) else ""
            if not v:
                continue
            n += 1
            lab = (labels[j] if j < len(labels) else "").strip()
            out.append({"line": 0, "source_ref": f"{col_name(j)}{i + 1}", "ext_no": "", "ext_name": "",
                        "label": lab or f"{n}회", "date": label_date(lab, school_year), "content": v})
        return out
    orient = opts.get("orient", "rows")
    g = raw if orient == "rows" else _transpose(raw)
    width = max(len(r) for r in g)
    cols = _role_cols(opts, g, header)
    labels = g[0] if header else [""] * width
    start = 1 if header else 0
    first = lambda role: (cols.get(role) or [None])[0]
    content_cols = cols.get("content", [])

    def num(v):
        v = re.sub(r"[^\d]", "", v)
        return int(v) if v else None

    for li, i in enumerate(range(start, len(g))):
        line = g[i]
        get = lambda j: (line[j].strip() if j is not None and j < len(line) else "")
        ext_no = re.sub(r"\s", "", get(first("student_no")))
        ext_name = re.sub(r"\s", "", get(first("name")))
        row_date = row_date_of(get(first("date")))
        ext = {k: v for k, v in (("grade", num(get(first("grade")))), ("class_no", num(get(first("class_no")))),
                                 ("number", num(get(first("number")))), ("cls", get(first("clsnum"))),
                                 ("change", get(first("change")))) if v}
        for k, j in enumerate(content_cols, 1):
            v = get(j)
            if not v:
                continue
            lab = (labels[j] if j < len(labels) else "").strip()
            ref = f"{col_name(j)}{i + 1}" if orient == "rows" else f"{col_name(i)}{j + 1}"
            out.append({"line": li + 1, "source_ref": ref, "ext_no": ext_no, "ext_name": ext_name, "ext": ext, "ext_cls": cls_text(ext),
                        "label": lab or f"{k}회", "date": row_date or label_date(lab, school_year), "content": v})
    return out


def row_date_of(v):
    """줄마다 적힌 일자(2026.03.05. / 2026-03-05) → YYYY-MM-DD. 아니면 ''."""
    m = re.match(r"^\s*(\d{4})\s*[.\-/]\s*(\d{1,2})\s*[.\-/]\s*(\d{1,2})", v or "")
    return f"{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}" if m else ""


def match_ext(ext_no, ext_name, ext, members):
    """학번·이름에 학년·반·번호(반/번호 칸 포함)까지 써서 학생을 찾는다. 학적변동이 재학이 아니면 확인을 받는다."""
    from . import existing

    ext = ext or {}
    if not any(ext.get(k) for k in ("grade", "class_no", "number", "cls")):
        sno, state, note = match_one(ext_no, ext_name, members)
    else:
        grade = ext.get("grade")
        e = {"student_no": ext_no, "name": ext_name}
        if ext.get("cls"):
            e["class_opts"] = [(o[0] if o[0] is not None else grade, o[1], o[2]) for o in existing.class_options(ext["cls"], "clsnum")]
            if not e["class_opts"] and grade:
                e["grade"] = grade
        else:
            e.update(grade=grade, class_no=ext.get("class_no"), number=ext.get("number"))
        sno, state, note = existing.match_row(e, members)
        m = next((x for x in members if x["student_no"] == sno), None)
        if m and not m["active"]:
            sno, state, note = None, "none", f"{m['name']}: 비활성 학생(명렬에서 다시 활성화하거나 제외)"
    change = (ext.get("change") or "").strip()
    if change and change != "재학":
        note = (note + " / " if note else "") + f"학적변동: {change} — 가져올지 확인해 주세요"
        if state == "confirmed":
            state = "suggested"
    return sno, state, note


def _ext(row):
    try:
        return json.loads(row.get("ext") or "{}")
    except (TypeError, ValueError):
        return {}


def match_one(ext_no, ext_name, members):
    """(student_no, state, note). members: [{student_no, name, active}]"""
    active = [m for m in members if m["active"]]
    by_no = {m["student_no"]: m for m in members}
    if ext_no and ext_no in by_no:
        m = by_no[ext_no]
        if not m["active"]:
            return None, "none", f"{m['name']}: 비활성 학생(명렬에서 다시 활성화하거나 제외)"
        if ext_name == m["name"]:
            return m["student_no"], "confirmed", ""
        if not ext_name:
            return m["student_no"], "suggested", f"이름 없음 — 학번으로 추천({m['name']})"
        return m["student_no"], "suggested", f"이름 다름(원본 {ext_name} / 명렬 {m['name']})"
    if ext_name:
        same = [m for m in active if m["name"] == ext_name]
        if len(same) == 1:
            return same[0]["student_no"], "suggested", "학번 없음·다름 — 이름으로 추천" if ext_no else "학번 없음 — 이름으로 추천"
        if len(same) > 1:
            return None, "none", f"동명이인 {len(same)}명 — 학번으로 골라 주세요"
        near = [m for m in active if len(ext_name) >= 2 and lev(ext_name, m["name"]) == 1]
        if len(near) == 1:
            return near[0]["student_no"], "suggested", f"비슷한 이름({near[0]['name']}) 추천"
    if ext_no and not ext_name:
        parts = split_student_no(ext_no)
        return None, "none", "명렬에 없는 학번" if parts else "학번 형식이 다름"
    return None, "none", "명렬에서 찾지 못함"


SKIP_REASON = "이번에 안 보냄"  # 매칭 단계에서 고르지 않아 뺀 행(되살리면 확정으로, v1.1.9)


class Inbox:
    def __init__(self, d: YearDb):
        self.d = d
        self.rec = Records(d)

    # ---------- 묶음 ----------
    def batches(self):
        rows = self.d.q(
            """SELECT b.*, (SELECT COUNT(*) FROM inbox_rows r WHERE r.batch_id=b.id AND r.state<>'sent') AS n,
                      (SELECT COUNT(*) FROM inbox_rows r WHERE r.batch_id=b.id AND r.state='sent') AS n_sent,
                      (SELECT COUNT(*) FROM inbox_rows r WHERE r.batch_id=b.id AND r.state IN ('none','suggested')) AS pending
               FROM inbox_batches b ORDER BY b.updated_at DESC, b.id DESC"""
        )
        for b in rows:
            meta = json.loads(b.pop("meta", None) or "{}")
            b["rounds"] = len(meta.get("rounds") or ([1] if b["stage"] == "sent" else []))
        return rows

    # ---------- 보낸 회차(보낸 뒤에도 같은 묶음에 자료를 더 넣어 안 보낸 행만 보낸다) ----------
    @staticmethod
    def _src(bid, n):
        """회차별 기록 출처: 1회는 예전과 같은 'inbox:묶음', 2회부터 'inbox:묶음:회차'."""
        return f"inbox:{int(bid)}" if int(n) == 1 else f"inbox:{int(bid)}:{int(n)}"

    def _migrate(self, bid):
        """예전에 '보내기 완료'된 묶음: 보낸 행을 'sent'로 바꾸고 1회 보낸 기록을 만든다(한 번만)."""
        b = self.batch(bid)
        if b["stage"] != "sent" or b["meta"].get("rounds") is not None:
            return b
        rows = [r for r in self._rows(bid) if r["state"] == "confirmed"]
        meta = b["meta"]
        meta["rounds"] = [{"n": 1, "at": b["sent_at"] or "", "summary": b["sent_summary"] or "", "rows": {str(r["id"]): None for r in rows}}]
        with self.d.tx() as c:
            for r in rows:
                c.execute("UPDATE inbox_rows SET state='sent' WHERE id=?", (r["id"],))
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return self.batch(bid)

    def _rows_editable(self, row_id):
        r = self._row(row_id)
        b = self._editable_batch(r["batch_id"])
        if r["state"] == "sent":
            raise DbError("이미 보낸 행은 고칠 수 없습니다. 보낸 기록은 항목별 기록에서 고치세요.")
        return r, b

    def batch(self, bid):
        rows = self.d.q("SELECT * FROM inbox_batches WHERE id=?", (int(bid),))
        if not rows:
            raise DbError("자료 묶음을 찾지 못했습니다.")
        b = rows[0]
        b["meta"] = json.loads(b["meta"] or "{}")
        b["tag_ids"] = json.loads(b["tag_ids"] or "[]")
        return b

    def _touch(self, c, bid, **fields):
        fields["updated_at"] = dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        sets = ", ".join(f"{k}=?" for k in fields)
        c.execute(f"UPDATE inbox_batches SET {sets} WHERE id=?", (*fields.values(), int(bid)))

    def create(self, title, group_id, item):
        self.rec.slot(group_id, item)
        title = (title or "").strip() or f"자료 {dt.date.today().strftime('%m-%d')}"
        with self.d.tx() as c:
            return c.execute("INSERT INTO inbox_batches(title, group_id, item, date) VALUES(?,?,?,?)",
                             (title, int(group_id), item, dt.date.today().isoformat())).lastrowid

    def update(self, bid, data):
        b = self.batch(bid)
        fields = {}
        if "title" in data:
            fields["title"] = (data["title"] or "").strip() or b["title"]
        if "date" in data:
            fields["date"] = (data["date"] or "").strip()
        if "tag_ids" in data:
            fields["tag_ids"] = json.dumps(one_tag(data["tag_ids"]))
        regroup = False
        if "group_id" in data or "item" in data:
            gid = int(data.get("group_id", b["group_id"]))
            item = data.get("item", b["item"])
            if (gid, item) != (b["group_id"], b["item"]) and any(r["state"] == "sent" for r in self._rows(bid)):
                raise DbError("이미 보낸 행이 있는 묶음은 대상 명렬·항목을 바꿀 수 없습니다. 새 묶음을 만들어 주세요.")
            self.rec.slot(gid, item)
            regroup = gid != b["group_id"]
            fields.update(group_id=gid, item=item)
        if regroup and b["structure"] == "shared":  # 한 문서 → 여러 학생: 새 명렬에서 학생을 다시 고르게 ①로
            with self.d.tx() as c:
                c.execute("DELETE FROM inbox_rows WHERE batch_id=?", (int(bid),))
                self._touch(c, bid, stage="import", **fields)
            return
        with self.d.tx() as c:
            self._touch(c, bid, **fields)
        if regroup and self._rows(bid):
            self.rematch(bid, keep_manual=False)

    def delete(self, bid):
        with self.d.tx() as c:
            c.execute("DELETE FROM inbox_batches WHERE id=?", (int(bid),))
        p = scan.pdf_path(self.d.year, bid)
        if p.exists():
            p.unlink()

    # ---------- ① 가져오기 ----------
    def set_source(self, bid, raw, source, filename="", preset=None):
        """preset: 알아본 파일(누가기록 등)의 해석 설정 — 짐작 대신 그대로 쓴다."""
        b = self.batch(bid)
        meta = b["meta"]
        meta.update(raw=raw, filename=filename)
        meta["opts"] = {"structure": b["structure"], **detect(raw), **(preset or {})}
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False), source=source)
        return meta["opts"]

    def preview(self, bid, opts):
        b = self.batch(bid)
        raw = b["meta"].get("raw") or []
        return interpret(raw, opts, self.d.year)

    def guess(self, bid, opts):
        raw = self.batch(bid)["meta"].get("raw") or []
        if not raw:
            return {}, False
        g = raw if opts.get("orient", "rows") == "rows" else _transpose(raw)
        roles, neis, _ = guess_roles(g, bool(opts.get("header")))
        return roles, neis

    def confirm_import(self, bid, opts):
        b = self.batch(bid)
        raw = b["meta"].get("raw") or []
        recs = interpret(raw, opts, self.d.year)
        if not recs:
            raise DbError("만들어질 기록이 없습니다. 표 해석 설정을 확인해 주세요.")
        structure = opts.get("structure", "multi")
        if structure == "single" and not opts.get("student_no"):
            raise DbError("기록을 넣을 학생을 골라 주세요.")
        if structure == "multi" and not any(r["ext_no"] or r["ext_name"] or r["ext_cls"] for r in recs):
            raise DbError("학번·이름(또는 학년·반·번호) 열을 골라 주세요. 학생을 알 수 없으면 '한 학생에게 여러 건'을 고르세요.")
        meta = b["meta"]
        meta["opts"] = opts
        members = self.d.members(b["group_id"])
        nuga_on = structure == "multi" and bool(opts.get("nuga"))
        if nuga_on:  # 누가기록: 입력 받을 때부터 민감 기록 제외·이름 가리기·경고
            from . import nuga
            names = [m["name"] for m in members]
            cut = [k for k in (opts.get("sens") if opts.get("sens") is not None else nuga.CAT_KEYS) if k in nuga.CATS]
        with self.d.tx() as c:
            base = self._clear_unsent(c, bid)
            for k, r in enumerate(recs, base):
                why = ""
                if nuga_on:
                    r["content"], masked = nuga.mask_names(r["content"], names + [r["ext_name"]])
                    hit = [x for x in nuga.categories(r["content"]) if x in cut]
                    why = "민감 정보(" + "·".join(nuga.CATS[x][0] for x in hit) + ")" if hit else ""
                    warn = nuga.warnings(r["content"], names) + ([f"이름 {masked}곳을 ○○으로 가림"] if masked else [])
                    r["warn"] = " / ".join(warn)
                if structure == "single":
                    sno, state, note = str(opts["student_no"]), "confirmed", "고른 학생"
                else:
                    sno, state, note = match_ext(r["ext_no"], r["ext_name"], r.get("ext"), members)
                if r.get("warn"):
                    note = (note + " / " if note else "") + "⚠ " + r["warn"]
                if why:
                    state = "excluded"
                c.execute(
                    """INSERT INTO inbox_rows(batch_id, ord, source_ref, ext_no, ext_name, ext, student_no, state, exclude_reason, note, line, label, date, content)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (int(bid), k, r["source_ref"], r["ext_no"], r["ext_name"], json.dumps(r.get("ext") or {}, ensure_ascii=False),
                     sno, state, why, note, r["line"], r["label"], r["date"], r["content"]),
                )
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False), structure=structure, stage="match")
        return len(recs)

    # ---------- ① 가져오기: 한 문서 → 여러 학생(학번 없는 모둠·개인 보고서) ----------
    ROLE_HEAD = "[이 학생의 역할]"

    def _clear_unsent(self, c, bid):
        """새로 가져오기: 아직 보내지 않은 행만 지우고, 새 행은 보낸 행 뒤 순서부터."""
        c.execute("DELETE FROM inbox_rows WHERE batch_id=? AND state<>'sent'", (int(bid),))
        return (c.execute("SELECT COALESCE(MAX(ord), -1) FROM inbox_rows WHERE batch_id=?", (int(bid),)).fetchone()[0] or 0) + 1

    def shared_import(self, bid, data):
        """같은 문서를 고른 학생마다 한 건씩(학생별 역할 메모는 원문 아래 한 줄로 따로). 학생은 고른 그대로 확정."""
        b = self.batch(bid)
        text = str((data or {}).get("text") or "").strip()
        if not text:
            raise DbError("넣을 문서 내용을 붙여넣어 주세요.")
        label = str(data.get("label") or "").strip()[:80]
        date = str(data.get("date") or "").strip()
        if date and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            raise DbError("날짜는 YYYY-MM-DD 형식이어야 합니다.")
        members = {m["student_no"]: m for m in self.d.members(b["group_id"])}
        picks, seen = [], set()
        for p in data.get("picks") or []:
            sno = str((p or {}).get("student_no") or "")
            if not sno or sno in seen:
                continue
            m = members.get(sno)
            if not m or not m["active"]:
                raise DbError(f"{sno} 학생이 이 명렬에 없거나 비활성입니다.")
            seen.add(sno)
            picks.append({"student_no": sno, "role": str(p.get("role") or "").strip()[:200]})
        if not picks:
            raise DbError("이 문서를 넣을 학생을 골라 주세요.")
        meta = b["meta"]
        meta["shared"] = {"text": text, "label": label, "date": date, "picks": picks}
        with self.d.tx() as c:
            base = self._clear_unsent(c, bid)
            for k, p in enumerate(picks, base):
                content = text + (f"\n\n{self.ROLE_HEAD} {p['role']}" if p["role"] else "")
                c.execute(
                    """INSERT INTO inbox_rows(batch_id, ord, source_ref, student_no, state, note, line, label, date, content)
                       VALUES(?,?,?,?,?,?,?,?,?,?)""",
                    (int(bid), k, "공동 문서", p["student_no"], "confirmed", "고른 학생(공동 문서)", k, label, date, content))
            fields = {"meta": json.dumps(meta, ensure_ascii=False), "structure": "shared", "source": "shared", "stage": "match"}
            if label:
                fields["title"] = label
            if date:
                fields["date"] = date
            self._touch(c, bid, **fields)
        return len(picks)

    # ---------- ① 가져오기: 스캔 PDF ----------
    @_scan_locked
    def scan_set(self, bid, src_path, filename):
        import shutil

        b = self._editable_batch(bid)
        dest = scan.pdf_path(self.d.year, bid)
        shutil.copyfile(src_path, dest)
        try:
            n = scan.page_count(dest)
        except Exception:
            dest.unlink()
            raise DbError("PDF를 열지 못했습니다.")
        if n == 0:
            raise DbError("PDF에 페이지가 없습니다.")
        meta = b["meta"]
        meta.pop("raw", None)
        meta["scan"] = {"pages": n, "filename": filename, "per": 1, "ocr": None, "starts": None, "skipped": []}
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False), source="scan", structure="multi")
        return meta["scan"]

    @_scan_locked
    def scan_save_ocr(self, bid, texts, per):
        b = self._editable_batch(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        sc["ocr"] = texts
        sc["per"] = max(1, int(per or 1))
        sc["starts"] = [g[0] for g in scan.default_groups(len(texts), sc["per"])]
        sc["skipped"] = []
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))

    # v0.35 하이브리드 OCR: 엔진별 원 결과(sc["clova"], sc["ai"])와 검토(sc["review"])로 sc["ocr"](최종 글)를 만든다.
    @_scan_locked
    def scan_store(self, bid, engine, pages=None, ai_page=None, ai_meta=None):
        """engine='clova': pages(페이지별 image_lines) 통째 저장. 그림 AI(engine='qwen'·'gemini', 예전 이름 'ai'=Qwen):
        ai_page=(번호, 결과 또는 {"error"}) 한 쪽씩 받는 즉시 저장(중지·실패해도 받은 것은 남음)."""
        b = self.batch(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        ocr_compare.freeze_legacy(sc)
        if engine == "clova":
            ocr_compare.unfreeze(sc, (pages or {}).keys() if isinstance(pages, dict) else range(len(pages or [])))
        elif ai_page is not None:
            ocr_compare.unfreeze(sc, [ai_page[0]])  # 다시 읽은 쪽은 새 방식으로
        if engine == "clova":
            from . import ocr_layout
            cols, side = sc.get("cols") or "auto", sc.get("side") or "both"
            lay = lambda pg: ocr_layout.arrange(pg, cols, side) if pg else pg  # noqa: E731 — 낱말 좌표가 없으면(예전 결과) 그대로
            if isinstance(pages, dict):  # 묶음(10쪽)마다 받은 만큼만 합친다
                cl = list(sc.get("clova") or [None] * int(sc.get("pages") or 0))
                for i, pg in pages.items():
                    if 0 <= int(i) < len(cl):
                        cl[int(i)] = lay(pg)
                sc["clova"] = cl
            else:
                sc["clova"] = [lay(pg) for pg in (pages or [])]
        else:
            slot = ocr_compare.VSLOT[ocr_compare.norm_pick(engine)]
            ai = sc.get(slot) or {}
            if ai_meta:
                ai.update(ai_meta)
            ps = ai.get("pages") or [None] * int(sc.get("pages") or 0)
            if ai_page is not None:
                i, res = ai_page
                if 0 <= int(i) < len(ps):
                    ps[int(i)] = res
                    ai["cost"] = round(float(ai.get("cost") or 0) + float((res or {}).get("cost") or 0), 6)
            ai["pages"] = ps
            sc[slot] = ai
            if ai_page is not None and (ai_page[1] or {}).get("sent", True) is not False and sc.get("vmask") is None:
                sc["vmask"] = float(ai.get("mask") or 0)  # 이 묶음에서 그림 AI에 처음 보낸 가림 비율(엔진·읽을 단과 무관하게 고정)
        self._scan_refresh(sc)
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return sc

    @staticmethod
    def scan_engines_done(sc):
        """고른 엔진이 모든 쪽을 받았는지(실패한 쪽도 받은 것으로 침). 쪽을 하나도 못 받은 엔진이 있으면 False."""
        n = int(sc.get("pages") or 0)
        for e in ocr_compare.engines_of(sc):
            ps = (sc.get("clova") or []) if e == "clova" else ((sc.get(ocr_compare.VSLOT[e]) or {}).get("pages") or [])
            if not ps or len(ps) < n or any(p is None for p in ps):
                return False
        return True

    def _scan_refresh(self, sc):
        """엔진 결과가 다 모였으면 최종 글을 다시 만든다(처음 모였을 때 학생 나누기 기본값)."""
        ocr_compare.freeze_legacy(sc)  # 예전 묶음은 고치기 전 글을 굳혀 둔다(Codex 검토 2)
        if not (sc.get("clova") or sc.get("ai") or sc.get("gem")):
            # v0.34 이전 묶음(sc["ocr"]만 있음): 쪽 통째로 직접 고친 것만 반영, 원래 글은 ocr_orig에 둔다
            if sc.get("ocr") is None:
                return
            orig = sc.setdefault("ocr_orig", list(sc["ocr"]))
            rvs = sc.get("review") or {}
            sc["ocr"] = [ocr_compare.nfc((rvs.get(str(i)) or {}).get("text") or "").strip()
                         if (rvs.get(str(i)) or {}).get("page") == "edit" else t for i, t in enumerate(orig)]
            return
        if not self.scan_engines_done(sc):
            return
        sc["ocr"] = ocr_compare.final_texts(sc)
        back = [p for p in sc.get("auto_skip") or [] if any(ocr_compare.eng_ok(sc, e, p) for e in ocr_compare.engines_of(sc))]
        if back:  # [받은 쪽까지만 쓰기]로 자동으로 뺀 쪽을 다시 읽었으면 되살림
            sc["auto_skip"] = [p for p in sc["auto_skip"] if p not in back]
            sc["skipped"] = [p for p in sc.get("skipped") or [] if p not in back]
        if sc.get("starts") is None:
            sc["starts"] = [g[0] for g in scan.default_groups(len(sc["ocr"]), sc.get("per") or 1)]
            sc["skipped"] = []

    STOP_NOTE = "중지해서 읽지 않은 쪽입니다. [남은 쪽 읽기]로 이어 읽을 수 있습니다."

    @_scan_locked
    def scan_use_partial(self, bid):
        """[받은 쪽까지만 쓰기](v1.1.10, 사용자 지정 2026-12-03): 중지·실패로 아직 받지 못한 쪽을 '읽지 않음'으로 채워
        페이지 묶기로 넘어간다. 어느 엔진도 읽지 못한 쪽은 뺀 쪽으로. 나중에 [남은 쪽 읽기]로 그 쪽만 다시 읽을 수 있다."""
        b = self._editable_batch(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        n = int(sc.get("pages") or 0)
        es = ocr_compare.engines_of(sc)
        if not any(ocr_compare.eng_ok(sc, e, p) for e in es for p in range(n)):
            raise DbError("아직 받은 쪽이 없습니다. [남은 쪽 이어 읽기]를 눌러 주세요.")
        for e in es:
            if e == "clova":
                cl = list(sc.get("clova") or [None] * n)
                cl += [None] * (n - len(cl))
                sc["clova"] = [x if x is not None else {"lines": [], "w": 0, "h": 0, "fail": self.STOP_NOTE} for x in cl]
            else:
                slot = ocr_compare.VSLOT[e]
                ai = sc.get(slot) or {}
                ps = list(ai.get("pages") or [None] * n)
                ps += [None] * (n - len(ps))
                ai["pages"] = [x if x is not None else {"error": self.STOP_NOTE, "sent": False} for x in ps]
                sc[slot] = ai
        self._scan_refresh(sc)
        none = [p for p in range(n) if not any(ocr_compare.eng_ok(sc, e, p) for e in es)]
        sc["skipped"] = sorted(set(sc.get("skipped") or []) | set(none))
        sc["auto_skip"] = none  # 나중에 다시 읽어 글이 생기면 자동으로 되살림(_scan_refresh)
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return {"pages": n, "skipped": none}

    @_scan_locked
    def scan_reset_engine(self, bid, engine):
        """[OCR 다시 하기]: 그 엔진 결과와 검토를 지운다(다음 실행 때 다시 부름)."""
        b = self._editable_batch(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        if engine in ("clova", "all"):
            sc["clova"] = None
        for e, slot in ocr_compare.VSLOT.items():
            if engine in (e, "all") or (engine == "ai" and e == "qwen"):
                sc[slot] = None
        sc["review"] = {}
        sc["ocr"] = None if engine == "all" or not (sc.get("clova") or sc.get("ai") or sc.get("gem")) else sc.get("ocr")
        if engine == "all":
            sc["starts"], sc["skipped"] = None, []
            sc.pop("vmask", None)
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))

    @_scan_locked
    def scan_set_mode(self, bid, mode, per, mask=None, model=None):
        """mode: 엔진 목록(1~2개, 앞이 기본 — v1.1.10) 또는 예전 이름 clova|ai|hybrid.
        model: 그림 AI 모델 — 문자열이면 Qwen, {"qwen": …, "gemini": …}이면 엔진마다."""
        b = self._editable_batch(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        es = ocr_compare.engines_of({"engines": mode} if isinstance(mode, (list, tuple)) else {"mode": mode})
        if isinstance(mode, (list, tuple)) and (not mode or len(mode) > 2 or any(e not in ocr_compare.ENGINES for e in mode) or len(set(mode)) != len(mode)):
            raise DbError("읽을 엔진은 한 개나 두 개를 고르세요.")
        sc["engines"] = es
        sc["mode"] = "hybrid" if len(es) == 2 else ("clova" if es == ["clova"] else "ai")  # 예전 화면·시험 호환
        sc["per"] = max(1, int(per or 1))
        models = model if isinstance(model, dict) else ({"qwen": model} if model else {})
        for e in es:
            if e == "clova":
                continue
            slot = ocr_compare.VSLOT[e]
            ai = sc.get(slot) or {}
            if not ai.get("pages"):
                ai["pages"] = [None] * int(sc.get("pages") or 0)
            if not any(ai["pages"]):
                lk = ocr_compare.locked_mask(sc)  # 다른 그림 AI에 이미 보낸 쪽이 있으면 그 비율로(엔진 공통)
                if lk is not None:
                    ai["mask"] = lk
                elif mask is not None:
                    ai["mask"] = float(mask)  # 이미 보낸 쪽이 있으면 가림 비율은 바꾸지 않는다(비교 기준이 달라짐)
            if models.get(e) and not any(ai["pages"]):
                ai["model"] = models[e]
            sc[slot] = ai
        self._scan_refresh(sc)  # 이미 받은 결과만으로 마칠 수 있으면 바로 최종 글(다시 부르지 않음, M2)
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return sc

    @_scan_locked
    def scan_set_cols(self, bid, cols, side=None):
        """단 나누기(auto/off/two)와 읽을 단(both/right/left). 이미 읽은 CLOVA 결과는 낱말 좌표로 다시 배치하고(CLOVA를 다시 부르지 않음),
        줄이 바뀐 쪽은 차이별로 고른 것·AI 제안을 지운다(통째로 고른 것·직접 고친 글·조합 글은 남김).
        읽을 단을 바꾸면 Qwen이 읽은 그림 범위가 달라지므로 Qwen 결과를 지운다(다시 읽어야 함, ai_reset)."""
        from . import ocr_layout
        if cols not in ocr_layout.MODES:
            raise DbError("단 나누기 값이 올바르지 않습니다.")
        if side is not None and side not in ocr_layout.SIDES:
            raise DbError("읽을 단 값이 올바르지 않습니다.")
        b = self._scan_review_editable(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        ocr_compare.freeze_legacy(sc)
        sc["cols"] = cols
        ai_reset = 0
        if side is not None and side != (sc.get("side") or "both"):
            sc["side"] = side
            for slot in ocr_compare.VSLOT.values():  # 그림 AI 엔진(Qwen·Gemini) 모두
                ai = sc.get(slot) or {}
                ps = ai.get("pages") or []
                k = sum(1 for x in ps if x)
                if k:
                    ai_reset += k
                    ai["pages"] = [None] * len(ps)
                    sc[slot] = ai
            if ai_reset:
                for rv in (sc.get("review") or {}).values():  # 그림 AI와 비교해 고른 것·제안·조합 글은 더 이상 맞지 않음
                    for k in ("d", "s", "m"):
                        rv.pop(k, None)
                    if rv.get("page") in ("ai", *ocr_compare.ENGINES):
                        rv.pop("page", None)
        side = sc.get("side") or "both"
        changed = []
        new = []
        for p, pg in enumerate(sc.get("clova") or []):
            if not pg:
                new.append(pg)
                continue
            a = ocr_layout.arrange(pg, cols, side)
            if [l["text"] for l in a["lines"]] != [l["text"] for l in pg.get("lines") or []]:
                changed.append(p)
            new.append(a)
        if sc.get("clova"):
            sc["clova"] = new
        ocr_compare.unfreeze(sc, range(int(sc.get("pages") or 0)) if ai_reset else changed)  # 글이 바뀐 쪽만 새로 계산
        rv_all = sc.get("review") or {}
        for p in changed:
            rv = rv_all.get(str(p))
            if rv:
                rv.pop("d", None)
                rv.pop("s", None)
                rv.pop("m", None)  # 예전 줄로 만든 조합 글이 지금 결과의 조합처럼 남지 않게(조합 글로 쓴 것은 직접 고친 글로 남음, Codex 검토 5)
        sc["review"] = rv_all
        self._scan_refresh(sc)
        ocr = sc.get("ocr")
        if isinstance(ocr, list) and (changed or ai_reset) and not self.scan_engines_done(sc):
            # 그림 AI 결과를 지워 엔진이 다 모이지 않았어도 바뀐 쪽 최종 글은 바로 새 배치로(지운 AI 글이 남아 확정되지 않게, Codex 검토 1)
            fin = ocr_compare.final_texts(sc)
            for p in (range(len(ocr)) if ai_reset else changed):
                if p < len(ocr) and p < len(fin):
                    ocr[p] = fin[p]
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return {"changed": changed, "ai_reset": ai_reset, "words": any((pg or {}).get("words") for pg in sc.get("clova") or [])}

    @_scan_locked
    def scan_set_gutter(self, bid, page, frac):
        """한 쪽의 단 경계를 직접 정한다(원본 보기에서 점선 옮기기, 사용자 지정 2026-12-04). frac: 그림 너비 비율(0.2~0.8, 그림 AI 자르기 범위와 같음), None이면 자동으로 되돌림.
        CLOVA 낱말 좌표로 그 쪽만 다시 배치한다(CLOVA를 다시 부르지 않음). 줄이 바뀌면 그 쪽의 차이별 고른 것을 지운다.
        한쪽 단만 읽는 중이면 그림 AI가 받은 그림 범위가 달라지므로 그 쪽의 그림 AI 결과를 지운다(다시 읽어야 함, ai_reset)."""
        from . import ocr_layout
        if frac is not None:
            try:
                frac = round(float(frac), 4)
            except (TypeError, ValueError):
                raise DbError("단 경계 값이 올바르지 않습니다.")
            if not ocr_layout.MANUAL_LO <= frac <= ocr_layout.MANUAL_HI:
                raise DbError("단 경계는 그림 너비의 20~80% 안에서 정해 주세요.")
        b = self._scan_review_editable(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        ocr_compare.freeze_legacy(sc)
        p = int(page)
        cl = list(sc.get("clova") or [])
        pg = cl[p] if 0 <= p < len(cl) else None
        if not pg or not pg.get("words") or not pg.get("w"):
            raise DbError("이 쪽은 CLOVA 낱말 위치가 없어 단 경계를 옮길 수 없습니다.")
        cols, side = sc.get("cols") or "auto", sc.get("side") or "both"
        pg = dict(pg)
        old_cut = (pg.get("layout") or {}).get("cut")
        if frac is None:
            pg.pop("gx_manual", None)
        else:
            pg["gx_manual"] = frac
        if cols == "off" and side == "both" and frac is not None:  # '나누지 않음'이면 옮긴 경계가 쓰이지 않음 — 이 쪽은 2단으로
            raise DbError("단 나누기가 '나누지 않음'입니다. [단 나누기 바꾸기]에서 '자동'이나 '2단으로 나누기'를 먼저 골라 주세요.")
        a = ocr_layout.arrange(pg, cols, side)
        changed = [l["text"] for l in a["lines"]] != [l["text"] for l in (cl[p].get("lines") or [])]
        cl[p] = a
        sc["clova"] = cl
        ai_reset = 0
        if side != "both" and (a.get("layout") or {}).get("cut") != old_cut:
            for slot in ocr_compare.VSLOT.values():
                ai = sc.get(slot) or {}
                ps = list(ai.get("pages") or [])
                if p < len(ps) and ps[p]:
                    ps[p] = None
                    ai["pages"] = ps
                    sc[slot] = ai
                    ai_reset += 1
        rv_all = sc.get("review") or {}
        rv = rv_all.get(str(p))
        if rv and (changed or ai_reset):
            for k in ("d", "s", "m"):  # 조합 글도 예전 줄로 만든 것이라 지움(Codex 검토 5)
                rv.pop(k, None)
            if ai_reset and rv.get("page") in ("ai", *ocr_compare.ENGINES) and rv.get("page") != "clova":
                rv.pop("page", None)
        sc["review"] = rv_all
        if changed or ai_reset:  # 줄도 그림 AI 결과도 그대로면 굳혀 둔 예전 글을 풀지 않음(Codex 검토 5)
            ocr_compare.unfreeze(sc, [p])
        self._scan_refresh(sc)
        ocr = sc.get("ocr")
        if isinstance(ocr, list) and p < len(ocr) and (changed or ai_reset) and not self.scan_engines_done(sc):
            # 그림 AI 결과를 지워 엔진이 다 모이지 않았어도 이 쪽 최종 글은 바로 새 경계로(지운 AI 글이 남아 확정되지 않게, Codex 검토 1)
            ocr[p] = ocr_compare.final_texts(sc)[p]
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return {"page": p, "changed": changed, "ai_reset": ai_reset, "manual": frac is not None}

    def _scan_review_editable(self, bid):
        """검토·고르기는 페이지 묶기 단계에서만(확정한 뒤 늦게 도착한 저장이 매칭 내용과 어긋나지 않게, Codex 재검토 R4)."""
        b = self._editable_batch(bid)
        if b.get("stage") not in (None, "", "import"):
            raise DbError("이미 학생 매칭으로 넘어간 묶음입니다. 쪽 글을 고치려면 [페이지 다시 묶기]로 돌아가 주세요.")
        return b

    def scan_compare(self, bid, page):
        """검토 창(v1.1.10): 한 쪽을 읽은 엔진(1~2개)의 쪽 전체 글을 나란히, 지금 쓰는 글과 고른 것."""
        b = self.batch(bid)
        sc = b["meta"].get("scan") or {}
        p = int(page)
        if not 0 <= p < int(sc.get("pages") or 0):
            raise DbError("없는 쪽입니다.")
        ocr_compare.freeze_legacy(sc)  # 처음 열 때부터 굳힌 예전 글 기준으로 보여 줌(저장은 하지 않음, 2차 검토 5)
        es = ocr_compare.engines_of(sc)
        rv = (sc.get("review") or {}).get(str(p)) or {}
        pk = ocr_compare.page_pick(sc, p)
        cp = ocr_compare.eng_page(sc, "clova", p) if "clova" in es else None
        vis = next((e for e in es if e != "clova" and ocr_compare.eng_ok(sc, e, p)), None)
        vp = ocr_compare.eng_page(sc, vis, p) if vis else None
        ratio = ocr_compare.pair_ratio(sc, p)
        texts = {e: (ocr_compare.eng_text(sc, e, p, False) if ocr_compare.eng_ok(sc, e, p) else None) for e in es}
        errors = {e: ocr_compare.eng_error(sc, e, p) or "이 쪽을 아직 받지 못했습니다(중지됨)." for e in es if not ocr_compare.eng_ok(sc, e, p)}
        return {"page": p, "mode": sc.get("mode") or "clova", "engines": es, "labels": {e: ocr_compare.LABEL[e] for e in es},
                "texts": texts, "errors": errors, "ratio": ratio, "need": ocr_compare.page_need(sc, p),
                "pick": pk["pick"], "auto": pk["auto"], "review": {**rv, "page": ocr_compare.norm_pick(rv.get("page"))},
                "figs": rv.get("figs", True), "figures": (vp or {}).get("figures") or [], "fig_engine": vis,
                "final": (sc.get("ocr") or [""] * (p + 1))[p] if sc.get("ocr") else "",
                "w": (cp or {}).get("w") or 0, "h": (cp or {}).get("h") or 0,
                "edited": rv.get("page") == "edit", "layout": (cp or {}).get("layout") or None, "grid": ocr_compare.is_grid(cp),
                "words": bool((cp or {}).get("words")), "cols": sc.get("cols") or "auto", "side": sc.get("side") or "both",
                "gx_manual": (cp or {}).get("gx_manual"),
                "unreviewed": 1 if ocr_compare.page_need(sc, p) else 0}

    @_scan_locked
    def scan_decide(self, bid, page, data):
        """data(v1.1.10): {"page": 엔진|"edit"|"merge"|None, "text"} 이 쪽 글 고르기, {"figs": bool} 그림 설명, {"reset": True} 고른 것 지우기.
        예전 이름 {"all_clova": True}·{"all_ai": True}는 그 엔진(그림 AI는 이 묶음의 첫 그림 AI)을 고른 것으로."""
        b = self._scan_review_editable(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        es = ocr_compare.engines_of(sc)
        ocr_compare.freeze_legacy(sc)
        rv_all = sc.get("review") or {}
        rv = rv_all.get(str(int(page))) or {}
        data = dict(data or {})
        if data.get("all_clova"):
            data["page"] = "clova"
        if data.get("all_ai"):
            data["page"] = next((e for e in es if e != "clova"), "qwen")
        if data.get("reset"):
            rv = {"figs": rv.get("figs", True), **({"m": rv["m"]} if rv.get("m") else {})}  # 조합 글(비용 든 AI 결과)은 남김
        if "figs" in data:
            rv["figs"] = bool(data["figs"])
        if "page" in data:
            rv.pop("src", None)
            rv.pop("d", None)  # 예전 차이별 고르기는 쪽을 새로 고르면 버림
            pg = ocr_compare.norm_pick(data["page"])
            if pg == "merge":  # [조합 글로 쓰기]: 직접 고친 글과 같은 자리에 넣어 이어서 고칠 수 있게
                if not (rv.get("m") or {}).get("text"):
                    raise DbError("조합 글이 없습니다. 먼저 [두 결과 조합하기]를 눌러 주세요.")
                rv["page"], rv["text"], rv["src"] = "edit", rv["m"]["text"], "merge"
            elif pg == "edit":
                rv["page"], rv["text"] = "edit", str(data.get("text") or "")[:20000]
            elif pg in es:
                rv["page"] = pg
            else:
                rv.pop("page", None)
        if data.get("reset") or "page" in data or "figs" in data:
            rv["v2"] = True  # 이 쪽을 새로 정했으니 굳힌 예전 글 대신 새 방식으로(그림 설명 켜고 끄기도 실제 글에 반영되게, 2차 검토 5)
        rv_all[str(int(page))] = rv
        sc["review"] = rv_all
        self._scan_refresh(sc)
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return self.scan_compare(bid, page)

    @_scan_locked
    def scan_store_merge(self, bid, page, m, cost):
        """AI 조합 글을 저장(그 쪽 글로 쓰는 것은 [조합 글로 쓰기]를 눌러야)."""
        b = self._scan_review_editable(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        rv_all = sc.get("review") or {}
        rv = rv_all.get(str(int(page))) or {}
        rv["m"] = m
        rv_all[str(int(page))] = rv
        sc["review"] = rv_all
        sc["fix_cost"] = round(float(sc.get("fix_cost") or 0) + float(cost or 0), 6)
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return self.scan_compare(bid, page)

    @_scan_locked
    def scan_store_suggest(self, bid, page, sugg, cost):
        """3단계 보정 제안을 저장(미리 골라 두기만 — 고른 것으로 치지 않음)."""
        b = self._scan_review_editable(bid)
        meta = b["meta"]
        sc = meta.get("scan") or {}
        rv_all = sc.get("review") or {}
        rv = rv_all.get(str(int(page))) or {}
        rv["s"] = sugg
        rv_all[str(int(page))] = rv
        sc["review"] = rv_all
        sc["fix_cost"] = round(float(sc.get("fix_cost") or 0) + float(cost or 0), 6)
        meta["scan"] = sc
        with self.d.tx() as c:
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
        return self.scan_compare(bid, page)

    def scan_page_compare(self, bid, page):
        """조합하기용: 두 엔진의 쪽 전체 글(그림 설명 빼고, 화면에 보내지 않는 것). {"a", "b", "engines", "grid"} 또는 None."""
        sc = self.batch(bid)["meta"].get("scan") or {}
        p = int(page)
        es = ocr_compare.engines_of(sc)
        if len(es) < 2 or not all(ocr_compare.eng_ok(sc, e, p) for e in es):
            return None
        return {"a": ocr_compare.eng_text(sc, es[0], p, False), "b": ocr_compare.eng_text(sc, es[1], p, False), "engines": es,
                "grid": ocr_compare.is_grid(ocr_compare.eng_page(sc, "clova", p)) if "clova" in es else False}

    def scan_scrubber(self, bid, cmp):
        """보정 제안에 보낼 글의 신원 지우기: 이 담당 명렬의 이름·학번, 이 쪽에서 규칙으로 읽은 학번·이름(명렬 밖 이름 포함),
        '학번:'·'이름:'·'n학년 n반 n번' 뒤의 값. 쪽 전체 글에 먼저 적용한다(글자 수 유지)."""
        b = self.batch(bid)
        members = self.d.members(b["group_id"]) if b["group_id"] else []
        values = []
        for m in members:
            values += [m.get("name") or "", str(m.get("student_no") or "")]
        for t in (cmp["a"], cmp["b"]):
            no, name = scan.extract_ids(t, members)
            values += [no, name, *scan.label_names(t, members)]
        regexes = [scan.RE_NAME_LABEL, scan.RE_NO_LABEL, scan.RE_GCN]
        values = sorted({v for v in values if v}, key=len, reverse=True)
        return lambda text: ocr_compare.redact(text, values, regexes)

    def scan_review_counts(self, sc):
        """페이지별 검토 상태(두 엔진일 때): need(확인 필요), ratio, pick(지금 쓰는 엔진), errors(실패한 엔진), merged·chars(조합용)."""
        es = ocr_compare.engines_of(sc)
        if len(es) < 2 or not sc.get("ocr"):
            return []
        ocr_compare.freeze_legacy(sc)
        out = []
        for p in range(int(sc.get("pages") or 0)):
            rv = (sc.get("review") or {}).get(str(p)) or {}
            pk = ocr_compare.page_pick(sc, p)
            errs = [e for e in es if not ocr_compare.eng_ok(sc, e, p)]
            ok = [e for e in es if e not in errs]
            one = {"need": ocr_compare.page_need(sc, p), "ratio": ocr_compare.pair_ratio(sc, p), "pick": pk["pick"], "auto": pk["auto"],
                   "errors": errs, "merged": bool(rv.get("m")),
                   "chars": [len(ocr_compare.eng_text(sc, e, p, False)) for e in ok] if not errs else []}
            one["picked_before"] = bool(rv.get("d") or rv.get("page"))  # 예전 글 중 사람이 고른 쪽인지(표시 구분)
            one["left"] = 1 if one["need"] else 0  # 예전 이름(화면 호환)
            out.append(one)
        return out

    def _scan(self, bid):
        b = self.batch(bid)
        sc = b["meta"].get("scan") or {}
        if not sc.get("ocr"):
            raise DbError("먼저 OCR을 실행해 주세요.")
        return b, sc

    def scan_groups(self, bid, starts=None, skipped=None):
        b, sc = self._scan(bid)
        ocr_compare.freeze_legacy(sc)
        texts = sc["ocr"]
        starts = sc["starts"] if starts is None else starts
        skipped = sc["skipped"] if skipped is None else skipped
        members = self.d.members(b["group_id"]) if b["group_id"] else []
        out = []
        for i, g in enumerate(scan.groups_from_starts(len(texts), starts, skipped)):
            raw = "\n\n".join(texts[p] for p in g).strip()
            # 머리글을 가려 보낸 그림 AI 글에는 학번·이름 줄이 없다 — 그런 쪽은 본문 숫자를 학번으로 잡아 지우지 않는다(2차 검토 4)
            # 다만 가림이 모자라 '학번:'·'이름:'·'n학년 n반 n번' 라벨 줄이 남았으면 그 쪽은 평소처럼 지운다(3차 검토 1)
            def _labelled(t):
                head = "\n".join(scan._lines(t)[:scan.HEAD_LINES])
                return bool(scan.RE_NO_LABEL.search(head) or scan.RE_NAME_LABEL.search(head) or scan.RE_GCN.search(head))
            masked = {p for p in g if "clova" in ocr_compare.engines_of(sc) and float(ocr_compare.locked_mask(sc) or 0) > 0
                      and ocr_compare.page_pick(sc, p)["pick"] in ocr_compare.VSLOT and not _labelled(texts[p])}
            t_no, t_name = ("", "") if g[0] in masked else scan.extract_ids(texts[g[0]], members)  # 본문에서 지울 값: 쓰는 글에 있는 것만
            no, name = t_no, t_name
            if not (no and name) and "clova" in ocr_compare.engines_of(sc) and ocr_compare.eng_ok(sc, "clova", g[0]):
                # 쓰는 글이 그림 AI 글(머리글을 가려 보냄)이면 학번·이름이 없다 — 매칭용으로만 같은 쪽 CLOVA 글에서 찾는다(Codex 검토 6).
                # 본문 정리에는 쓰지 않는다(본문 속 같은 숫자 '실험 번호 10301'까지 지우지 않게, 2차 검토 4)
                c_no, c_name = scan.extract_ids(ocr.page_text(ocr_compare.eng_page(sc, "clova", g[0])), members)
                no, name = no or c_no, name or c_name
            out.append({"index": i, "pages": g, "ext_no": no, "ext_name": name,
                        "content": "\n\n".join(x for x in (texts[p].strip() if p in masked else scan.strip_pages([texts[p]], t_no, t_name, members) for p in g) if x).strip(),
                        "empty": not raw.strip()})
        lays = [((pg or {}).get("layout") or {}) for pg in (sc.get("clova") or [])]
        return {"groups": out, "page_texts": [t[:300] for t in texts], "starts": starts, "skipped": skipped,
                "cols": sc.get("cols") or "auto", "side": sc.get("side") or "both", "layouts": lays, "has_words": any((pg or {}).get("words") for pg in sc.get("clova") or []),
                "mode": sc.get("mode") or "clova", "review": self.scan_review_counts(sc),
                "edited": sorted(int(k) for k, v in (sc.get("review") or {}).items() if (v or {}).get("page") == "edit"),
                "engines": ocr_compare.engines_of(sc), "labels": ocr_compare.LABEL,
                "ai_cost": round(sum(float((sc.get(slot) or {}).get("cost") or 0) for slot in ocr_compare.VSLOT.values()), 6)}

    @_scan_locked
    def scan_confirm(self, bid, starts, skipped):
        self._editable_batch(bid)
        b, sc = self._scan(bid)
        res = self.scan_groups(bid, starts, skipped)
        groups = [g for g in res["groups"] if not g["empty"]]
        if not groups:
            raise DbError("인식된 글자가 있는 페이지가 없습니다.")
        members = self.d.members(b["group_id"])
        meta = b["meta"]
        sc["starts"], sc["skipped"] = starts, skipped
        meta["scan"] = sc
        with self.d.tx() as c:
            base = self._clear_unsent(c, bid)
            for k, g in enumerate(groups, base):
                pg = g["pages"]
                ref = f"{pg[0] + 1}쪽" if len(pg) == 1 else f"{pg[0] + 1}~{pg[-1] + 1}쪽"
                sno, state, note = match_one(g["ext_no"], g["ext_name"], members)
                if not g["ext_no"] and not g["ext_name"]:
                    note = "학번·이름을 읽지 못함 — 원본을 보고 골라 주세요"
                c.execute(
                    """INSERT INTO inbox_rows(batch_id, ord, source_ref, ext_no, ext_name, student_no, state, note, line, label, date, content, pages)
                       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (int(bid), k, ref, g["ext_no"], g["ext_name"], sno, state, note, k + 1, b["title"], "", g["content"] or "(내용 없음)",
                     ",".join(str(p) for p in pg)),
                )
            self._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False), stage="match")
        return len(groups)

    def scan_raw_text(self, bid, pages):
        _, sc = self._scan(bid)
        return [{"page": int(p), "text": sc["ocr"][int(p)]} for p in pages if 0 <= int(p) < len(sc["ocr"])]

    # ---------- ② 매칭 ----------
    def _rows(self, bid):
        return self.d.q("SELECT * FROM inbox_rows WHERE batch_id=? ORDER BY ord", (int(bid),))

    def view(self, bid):
        b = self._migrate(bid)
        rows = self._rows(bid)
        rnd = {}
        for x in b["meta"].get("rounds") or []:
            for rid in (x.get("rows") or {}):
                rnd[int(rid)] = x["n"]
        members = self.d.members(b["group_id"]) if b["group_id"] else []
        names = {m["student_no"]: m for m in members}
        cands = {}
        if rows:
            marks = ",".join("?" * len(rows))
            for cd in self.d.q(f"SELECT * FROM inbox_cands WHERE row_id IN ({marks}) ORDER BY id", tuple(r["id"] for r in rows)):
                cd["meta"] = json.loads(cd["meta"] or "{}")
                cd["bytes"] = count_bytes(cd["text"])
                cands.setdefault(cd["row_id"], []).append(cd)
        # 같은 학생이 원본의 서로 다른 줄에서 나오면 중복 의심
        lines = {}
        for r in rows:
            if r["student_no"] and r["state"] in ("confirmed", "suggested") and b["structure"] == "multi":  # 보낸 행은 빼고
                lines.setdefault(r["student_no"], set()).add(r["line"])
        for r in rows:
            m = names.get(r["student_no"]) if r["student_no"] else None
            r["matched_name"] = m["name"] if m else ""
            r["ext_cls"] = cls_text(_ext(r))
            r["dup"] = bool(r["student_no"] and len(lines.get(r["student_no"], ())) > 1)
            r["cands"] = cands.get(r["id"], [])
            r["text"] = r["used_text"] if r["used_text"] is not None else r["content"]
            r["bytes"] = count_bytes(r["text"])
            r["round"] = rnd.get(r["id"])
        counts = {s: sum(1 for r in rows if r["state"] == s) for s in ("confirmed", "suggested", "none", "excluded", "sent")}
        return {"batch": b, "rows": rows, "members": [m for m in members if m["active"]], "counts": counts}

    def raw_rows(self, bid):
        """원문 저장용(v1.1.9): 학생이 확정된 행(보낸 행 포함)의 정제 전 원문. 학번 순."""
        v = self.view(bid)
        rows = [r for r in v["rows"] if r["state"] in ("confirmed", "sent") and r["student_no"]]
        rows.sort(key=lambda r: (r["student_no"], r["ord"]))
        return v["batch"], [{"student_no": r["student_no"], "name": r["matched_name"], "source_ref": r["source_ref"] or "",
                             "label": r["label"] or "", "date": r["date"] or "", "content": r["content"] or ""} for r in rows]

    def set_student(self, row_id, sno):
        r, b = self._rows_editable(row_id)
        if sno:
            m = next((x for x in self.d.members(b["group_id"]) if x["student_no"] == str(sno)), None)
            if not m:
                raise DbError("이 담당 명렬의 학생이 아닙니다.")
            if not m["active"]:
                raise DbError("비활성 학생입니다. 명렬에서 다시 활성화하거나 이 행을 제외하세요.")
        with self.d.tx() as c:
            c.execute("UPDATE inbox_rows SET student_no=?, state=?, exclude_reason='' WHERE id=?",
                      (str(sno) if sno else None, "confirmed" if sno else "none", r["id"]))
            self._touch(c, r["batch_id"])

    def confirm_suggested(self, bid, row_ids=None):
        self._editable_batch(bid)
        with self.d.tx() as c:
            if row_ids:
                marks = ",".join("?" * len(row_ids))
                n = c.execute(f"UPDATE inbox_rows SET state='confirmed' WHERE batch_id=? AND state='suggested' AND id IN ({marks})",
                              (int(bid), *[int(x) for x in row_ids])).rowcount
            else:
                n = c.execute("UPDATE inbox_rows SET state='confirmed' WHERE batch_id=? AND state='suggested'", (int(bid),)).rowcount
            self._touch(c, bid)
        return n

    def exclude(self, row_ids, reason, on=True):
        ids = [int(x) for x in row_ids or []]
        if not ids:
            raise DbError("행을 고르세요.")
        first = self._row(ids[0])
        self._editable_batch(first["batch_id"])
        reason = (reason or "").strip() or "기타"
        with self.d.tx() as c:
            for rid in ids:
                r = self._row(rid)
                if r["state"] == "sent":
                    raise DbError("이미 보낸 행은 제외할 수 없습니다.")
                if on:
                    c.execute("UPDATE inbox_rows SET state='excluded', exclude_reason=? WHERE id=?", (reason, rid))
                elif r["exclude_reason"] == SKIP_REASON and r["student_no"]:  # 확정했다가 이번에만 뺀 행은 확정으로 되살림(v1.1.9)
                    c.execute("UPDATE inbox_rows SET state='confirmed', exclude_reason='' WHERE id=?", (rid,))
                else:
                    c.execute("UPDATE inbox_rows SET state=CASE WHEN student_no IS NULL THEN 'none' ELSE 'suggested' END, exclude_reason='' WHERE id=?", (rid,))
            self._touch(c, first["batch_id"])

    def edit_row(self, row_id, data):
        r, _ = self._rows_editable(row_id)
        fields = {}
        for k in ("content", "label", "date"):
            if k in data:
                fields[k] = (data[k] or "").strip()
        if "content" in fields and not fields["content"]:
            raise DbError("내용을 비울 수 없습니다. 보내지 않으려면 [제외]를 누르세요.")
        if not fields:
            return
        with self.d.tx() as c:
            sets = ", ".join(f"{k}=?" for k in fields)
            c.execute(f"UPDATE inbox_rows SET {sets} WHERE id=?", (*fields.values(), r["id"]))
            if "content" in fields:
                c.execute("UPDATE inbox_rows SET used_text=NULL WHERE id=?", (r["id"],))

    def rematch(self, bid, keep_manual=True):
        b = self._editable_batch(bid)
        if b["structure"] in ("single", "shared"):  # 학생을 직접 고른 묶음은 다시 맞추지 않는다
            return
        members = self.d.members(b["group_id"])
        with self.d.tx() as c:
            for r in self._rows(bid):
                if r["state"] == "sent" or (keep_manual and r["state"] in ("confirmed", "excluded")):
                    continue
                sno, state, note = match_ext(r["ext_no"], r["ext_name"], _ext(r), members)
                c.execute("UPDATE inbox_rows SET student_no=?, state=?, note=?, exclude_reason='' WHERE id=?", (sno, state, note, r["id"]))
            self._touch(c, bid)

    def to_stage(self, bid, stage, exclude_pending=False):
        """exclude_pending: 확인이 필요한 행(추천·찾지 못함)을 '제외(매칭 미확인)'로 바꾸고 넘어간다(화면에서 확인을 받은 뒤)."""
        b = self._editable_batch(bid)
        if stage not in STAGES or stage == "sent":  # 'sent'는 보내기로만
            raise DbError("단계가 올바르지 않습니다.")
        pend = []
        if stage in ("refine", "review"):
            rows = self._rows(bid)
            pend = [r for r in rows if r["state"] in ("none", "suggested")]
            if pend and not exclude_pending:
                raise DbError(f"확인이 필요한 행 {len(pend)}개가 남아 있습니다. 학생을 확정하거나 제외해 주세요.")
            if not any(r["state"] == "confirmed" for r in rows):
                raise DbError("보낼 행이 없습니다. 확정된 학생이 하나도 없습니다.")
        fields = {"stage": stage}
        if stage == "import" and (b["meta"].get("rounds") or []):
            # 보낸 뒤 [+ 자료 더 넣기]: 지난번 원본(표·공동 문서·스캔)을 비워 같은 자료가 두 번 들어가지 않게 한다
            meta = b["meta"]
            for k in ("raw", "shared", "scan"):
                meta.pop(k, None)
            fields.update(meta=json.dumps(meta, ensure_ascii=False), source="paste", structure="multi" if b["structure"] == "shared" else b["structure"])
        with self.d.tx() as c:
            for r in pend:
                c.execute("UPDATE inbox_rows SET state='excluded', exclude_reason='매칭 미확인' WHERE id=?", (r["id"],))
            self._touch(c, bid, **fields)
        return b

    # ---------- ⑤ 보낸 뒤: 묶음 단위 태그·삭제 ----------
    def sent_info(self, bid, rnd=None):
        """이 묶음으로 넣은 기록(회차별 출처). rnd를 주면 그 회차만. 지금도 같은 항목에 있는 것만 묶음 단위로 다룬다.
        다른 항목으로 옮긴 기록, 마감된 학생의 기록은 지우지 않는다."""
        b = self._migrate(bid)
        rounds = b["meta"].get("rounds") or []
        if not rounds:
            raise DbError("아직 보내지 않은 묶음입니다.")
        ns = [x["n"] for x in rounds if rnd is None or x["n"] == int(rnd)]
        if not ns:
            raise DbError("그 회차를 찾지 못했습니다.")
        srcs = [self._src(bid, n) for n in ns]
        recs = self.d.q(
            f"""SELECT r.id, r.group_id, r.item, r.student_no, r.created_at, r.updated_at, r.source,
                      (SELECT COUNT(*) FROM results x WHERE x.record_id=r.id) AS cands
               FROM records r WHERE r.source IN ({",".join("?" * len(srcs))}) ORDER BY r.student_no, r.id""", tuple(srcs))
        here = [r for r in recs if r["group_id"] == b["group_id"] and r["item"] == b["item"]]
        rec = Records(self.d)
        closed_sno = {r["student_no"] for r in here if rec.is_closed(b["group_id"], b["item"], r["student_no"])}
        free = [r for r in here if r["student_no"] not in closed_sno]
        tag_counts = {}
        if here:
            marks = ",".join("?" * len(here))
            for t in self.d.q(f"SELECT tag_id, COUNT(*) n FROM record_tags WHERE record_id IN ({marks}) GROUP BY tag_id", tuple(r["id"] for r in here)):
                tag_counts[str(t["tag_id"])] = t["n"]
        return {"record_ids": [r["id"] for r in here], "deletable": [r["id"] for r in free],
                "students": len({r["student_no"] for r in here}), "closed": sum(1 for r in here if r["student_no"] in closed_sno),
                "closed_students": len(closed_sno), "moved": len(recs) - len(here),
                "edited": sum(1 for r in free if (r["updated_at"] or "") > (r["created_at"] or "")),
                "with_cands": sum(1 for r in free if r["cands"]), "tag_counts": tag_counts,
                "rounds": [{k: x[k] for k in ("n", "at", "summary")} for x in rounds]}

    def delete_sent(self, bid, rnd=None):
        """이 묶음(rnd면 그 회차)으로 넣은 기록을 모든 학생에서 지운다(마감·옮긴 기록 빼고).
        회차의 기록이 다 지워지면 그 회차 행을 '안 보냄'으로 되돌려 ④ 보내기 검토에서 다시 보낼 수 있게 한다."""
        b = self._migrate(bid)
        info = self.sent_info(bid, rnd)
        ids = info["deletable"]
        if not ids:
            raise DbError("지울 수 있는 기록이 없습니다(마감된 학생이거나 다른 항목으로 옮긴 기록만 남음).")
        marks = ",".join("?" * len(ids))
        snos = {r["student_no"] for r in self.d.q(f"SELECT student_no FROM records WHERE id IN ({marks})", tuple(ids))}
        reopened = not info["closed"] and not info["moved"]
        with self.d.tx() as c:
            c.execute(f"DELETE FROM results WHERE record_id IN ({marks})", tuple(ids))
            c.execute(f"DELETE FROM records WHERE id IN ({marks})", tuple(ids))
            for sno in snos:
                c.execute("UPDATE finals SET stale=1 WHERE group_id=? AND item=? AND student_no=? AND text<>''", (b["group_id"], b["item"], sno))
            meta = b["meta"]
            keep = []
            for x in meta.get("rounds") or []:
                if rnd is not None and x["n"] != int(rnd):
                    keep.append(x)
                    continue
                left = c.execute("SELECT COUNT(*) FROM records WHERE source=?", (self._src(bid, x["n"]),)).fetchone()[0]
                if left:  # 마감·옮긴 기록이 남은 회차는 그대로 둔다
                    x["summary"] = f"{x.get('summary') or ''} / {len(ids)}건 삭제(남은 {left}건)"
                    keep.append(x)
                    continue
                for rid in (x.get("rows") or {}):
                    c.execute("UPDATE inbox_rows SET state='confirmed' WHERE id=? AND state='sent'", (int(rid),))
            meta["rounds"] = keep
            fields = {"meta": json.dumps(meta, ensure_ascii=False)}
            if reopened:
                fields.update(stage="review")
                if not keep:
                    fields.update(sent_at=None, sent_summary="")
            self._touch(c, bid, **fields)
        return {"deleted": len(ids), "students": len(snos), "reopened": reopened, "closed": info["closed"], "moved": info["moved"]}

    def _prev_round_tags(self, bid):
        """앞 회차로 보낸 기록 모두에 붙어 있는 태그(보낸 뒤 묶음 단위로 붙인 태그도 다음 회차에 그대로)."""
        try:
            info = self.sent_info(bid)
        except DbError:
            return set()
        n = len(info["record_ids"])
        return {int(t) for t, k in info["tag_counts"].items() if n and k == n}

    # ---------- ③ 정제 후보 ----------
    def _row(self, row_id):
        rows = self.d.q("SELECT * FROM inbox_rows WHERE id=?", (int(row_id),))
        if not rows:
            raise DbError("행을 찾지 못했습니다.")
        return rows[0]

    def _editable_batch(self, bid):
        return self._migrate(bid)

    def reorder(self, bid, row_ids):
        """Inbox 행 순서를 화면에서 끈 순서로."""
        ids = [int(x) for x in row_ids or []]
        with self.d.tx() as c:
            have = {r[0] for r in c.execute("SELECT id FROM inbox_rows WHERE batch_id=? AND state<>'sent'", (int(bid),))}
            if set(ids) != have or len(ids) != len(have):
                raise DbError("행 목록이 바뀌었습니다. 화면을 다시 열어 주세요.")
            base = c.execute("SELECT COALESCE(MAX(ord), 0) FROM inbox_rows WHERE batch_id=? AND state='sent'", (int(bid),)).fetchone()[0] or 0
            for i, rid in enumerate(ids):
                c.execute("UPDATE inbox_rows SET ord=? WHERE id=?", (base + i + 1, rid))

    def add_cand(self, row_id, text, meta, cost):
        r, _ = self._rows_editable(row_id)
        with self.d.tx() as c:
            ids = [x[0] for x in c.execute("SELECT id FROM inbox_cands WHERE row_id=? ORDER BY id", (r["id"],))]
            for old in ids[: max(0, len(ids) - MAX_CANDS + 1)]:
                c.execute("DELETE FROM inbox_cands WHERE id=?", (old,))
            return c.execute("INSERT INTO inbox_cands(row_id, text, meta, cost) VALUES(?,?,?,?)",
                             (r["id"], text, json.dumps(meta or {}, ensure_ascii=False), float(cost or 0))).lastrowid

    def use_cand(self, row_id, cand_id):
        r, _ = self._rows_editable(row_id)
        with self.d.tx() as c:
            if cand_id:
                cd = c.execute("SELECT text FROM inbox_cands WHERE id=? AND row_id=?", (int(cand_id), r["id"])).fetchone()
                if not cd:
                    raise DbError("후보를 찾지 못했습니다.")
                c.execute("UPDATE inbox_rows SET used_text=? WHERE id=?", (cd[0], r["id"]))
            else:
                c.execute("UPDATE inbox_rows SET used_text=NULL WHERE id=?", (r["id"],))

    # ---------- ④ 보내기 ----------
    def review(self, bid):
        v = self.view(bid)
        b = v["batch"]
        rows = [r for r in v["rows"] if r["state"] == "confirmed"]
        per = {}
        for r in rows:
            per.setdefault(r["student_no"], {"student_no": r["student_no"], "name": r["matched_name"], "count": 0})["count"] += 1
        closed = [p for p in per.values() if self.rec.is_closed(b["group_id"], b["item"], p["student_no"])]
        return {**v, "students": sorted(per.values(), key=lambda p: p["student_no"]), "closed": closed,
                "send_rows": len(rows), "excluded": v["counts"]["excluded"]}

    def send(self, bid, closed_action="block"):
        """closed_action: block(마감 학생 있으면 막음) / reopen(마감 해제하고 보냄) / exclude(마감 학생 행 제외)
        모든 검사를 쓰기 트랜잭션 안에서 다시 해 두 번 눌러도 한 번만 들어간다."""
        self._migrate(bid)
        prev_tags = self._prev_round_tags(bid)
        with self.d.tx() as c:
            b = self.batch(bid)
            all_rows = self._rows(bid)
            pend = [r for r in all_rows if r["state"] in ("none", "suggested")]
            if pend:
                raise DbError(f"확인이 필요한 행 {len(pend)}개가 남아 있습니다.")
            self.rec.slot(b["group_id"], b["item"])
            members = {m["student_no"]: m for m in self.d.members(b["group_id"])}
            rows = [r for r in all_rows if r["state"] == "confirmed"]
            for r in rows:
                m = members.get(r["student_no"])
                if not m or not m["active"]:
                    raise DbError(f"{r['student_no']} 학생이 명렬에 없거나 비활성입니다. 매칭을 다시 확인해 주세요.")
            closed = sorted({r["student_no"] for r in rows if self.rec.is_closed(b["group_id"], b["item"], r["student_no"])})
            if closed and closed_action == "block":
                raise DbError(f"마감된 학생 {len(closed)}명이 있습니다: " + ", ".join(f"{n} {members[n]['name']}" for n in closed))
            valid_tags = {t[0] for t in c.execute("SELECT id FROM tags")}
            tag_ids = [t for t in b["tag_ids"] if t in valid_tags]  # 지워진 태그는 빼고
            if closed and closed_action == "exclude":
                for r in rows:
                    if r["student_no"] in closed:
                        c.execute("UPDATE inbox_rows SET state='excluded', exclude_reason='마감된 학생' WHERE id=?", (r["id"],))
                rows = [r for r in rows if r["student_no"] not in closed]
            if closed and closed_action == "reopen":
                for n in closed:
                    c.execute("UPDATE finals SET closed=0, closed_at=NULL WHERE group_id=? AND item=? AND student_no=?", (b["group_id"], b["item"], n))
            if not rows:
                raise DbError("새로 보낼 행이 없습니다(이미 보낸 행은 다시 보내지 않습니다).")
            rounds = b["meta"].get("rounds") or []
            n_round = max([x["n"] for x in rounds] or [0]) + 1
            src = self._src(bid, n_round)
            tag_ids = (tag_ids or [t for t in prev_tags if t in valid_tags])[:1]  # 묶음당 태그 하나(이번 태그, 없으면 앞 회차 태그)
            mapping = {}
            seqs = {}
            for r in rows:
                sno = r["student_no"]
                if sno not in seqs:
                    seqs[sno] = c.execute("SELECT COALESCE(MAX(seq),0) FROM records WHERE group_id=? AND item=? AND student_no=? AND kind='record'",
                                          (b["group_id"], b["item"], sno)).fetchone()[0] or 0
                seqs[sno] += 1
                text = r["used_text"] if r["used_text"] is not None else r["content"]
                # 제목: 날짜·회차뿐인 머리글이면 묶음 이름, 활동명 머리글이면 그 이름
                lab = r["label"] or ""
                if not lab or r["date"] or re.fullmatch(r"\d+회", lab):
                    title = b["title"]
                else:
                    title = lab
                rid = c.execute(
                    "INSERT INTO records(group_id,item,student_no,kind,seq,date,title,content,source) VALUES(?,?,?,'record',?,?,?,?,?)",
                    (b["group_id"], b["item"], sno, seqs[sno], r["date"] or b["date"], title, text, src),
                ).lastrowid
                mapping[str(r["id"])] = rid
                c.execute("UPDATE inbox_rows SET state='sent' WHERE id=?", (r["id"],))
                for tid in tag_ids:
                    c.execute("INSERT OR IGNORE INTO record_tags(record_id, tag_id) VALUES(?,?)", (rid, int(tid)))
                c.execute("UPDATE finals SET stale=1 WHERE group_id=? AND item=? AND student_no=? AND text<>''", (b["group_id"], b["item"], sno))
            n_students = len({r["student_no"] for r in rows})
            summary = f"{n_students}명 / {len(rows)}건"
            now = dt.datetime.now().strftime("%Y-%m-%d %H:%M")
            meta = b["meta"]
            meta["rounds"] = rounds + [{"n": n_round, "at": now, "summary": summary, "rows": mapping}]
            sent_all = [r for r in all_rows if r["state"] == "sent"] + rows
            total = f"{len({r['student_no'] for r in sent_all})}명 / {len(sent_all)}건" + (f" / {len(meta['rounds'])}회" if len(meta["rounds"]) > 1 else "")
            self._touch(c, bid, stage="sent", sent_at=now, sent_summary=total, meta=json.dumps(meta, ensure_ascii=False),
                        tag_ids=json.dumps(tag_ids))
        return {"students": n_students, "records": len(rows), "reopened": closed if closed_action == "reopen" else [],
                "excluded_closed": closed if closed_action == "exclude" else []}
