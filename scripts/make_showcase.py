"""시연용 자료 폴더 만들기(사용자 지정 2026-12-04): 고1 담임 + 수학 교사의 거의 모든 입력 기능을 보여 줄 수 있게 미리 채운다.

- 실행: .venv/bin/python scripts/make_showcase.py <출력 폴더> [--scans <익명 처리한 스캔 PDF 폴더>]
- 출력: <출력 폴더>/생기부착즙기_데이터 (exe 옆에 두는 자료 폴더), <출력 폴더>/시연용 파일 (불러오기에 쓸 엑셀·PDF)
- 학생·글은 모두 가상(scripts/showcase_data.py). 스캔 PDF는 저장소에 넣지 않고 --scans 폴더에서 복사한다.
- AI 결과 몇 개는 실제 AI가 아니라 직접 쓴 글을 넣는다(비용 없음). API 키는 넣지 않는다 — 시연 PC에서 직접 넣는다.
"""
import argparse
import json
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ap = argparse.ArgumentParser()
ap.add_argument("out")
ap.add_argument("--scans", default="")
args = ap.parse_args()
OUT = os.path.abspath(args.out)
DATA = os.path.join(OUT, "생기부착즙기_데이터")
FILES = os.path.join(OUT, "시연용 파일")
if os.path.exists(DATA):
    raise SystemExit(f"이미 있습니다: {DATA} — 지우고 다시 실행하세요.")
os.makedirs(DATA)
os.makedirs(FILES, exist_ok=True)
os.environ["SGB_DATA_DIR"] = DATA
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app import openrouter  # noqa: E402
import showcase_data as SD  # noqa: E402

_NEXT = []  # 다음 AI 호출이 돌려줄 글(미리 쓴 시연용 결과)


def _fake_chat(key, model, system, user, privacy_block=False, history=None):
    if not _NEXT:
        raise SystemExit("미리 쓴 AI 글이 모자랍니다.")
    return _NEXT.pop(0), 0.0


openrouter.chat = _fake_chat
openrouter.balance = lambda key: 0.0

from app.api import Api  # noqa: E402

FX = os.path.join(ROOT, "tests", "fixtures", "ocr_dummy")
Y = SD.YEAR


def ok(r, what=""):
    if not r.get("ok"):
        raise SystemExit(f"시연 자료 넣기 실패({what}): {r.get('error')}")
    return r


def d(mmdd):
    return f"{Y}-{mmdd}"


def seed():
    api = Api()
    ok(api.save_config({"openrouter_key": "sk-showcase", "setup_done": True, "models": ["(시연용 예시 글)", "", "", "", ""]}), "설정")
    ok(api.create_year(Y, "homeroom"), "학년도")
    hr = ok(api.add_group({"kind": "homeroom", "grade": 1, "class_no": 3}), "담임반")["id"]
    m1 = ok(api.add_group({"kind": "subject", "name": "공통수학1", "semester": 1}), "과목")["id"]
    m2 = ok(api.add_group({"kind": "subject", "name": "공통수학2", "semester": 2}), "과목")["id"]
    alg = ok(api.add_group({"kind": "subject", "name": "대수", "semester": 1}), "과목")["id"]
    club = ok(api.add_group({"kind": "club", "name": "수학탐구반"}), "동아리")["id"]
    G = {"hr": hr, "m1": m1, "m2": m2, "alg": alg, "club": club}
    hrs = [{"student_no": s, "name": n} for s, n in SD.HR]
    g2s = [{"student_no": s, "name": n} for s, n in SD.G2]
    allp = {s: n for s, n in SD.HR + SD.G2}
    ok(api.roster_apply(hr, hrs, "add"), "명렬")
    ok(api.roster_apply(m1, hrs, "add"), "명렬")
    ok(api.roster_apply(m2, hrs, "add"), "명렬")
    ok(api.roster_apply(alg, g2s, "add"), "명렬")
    ok(api.roster_apply(club, [{"student_no": s, "name": allp[s]} for s in SD.CLUB], "add"), "명렬")
    ok(api.update_group(m2, {"pair_id": m1, "pair_total": 1500}), "합산 연결")
    ok(api.finish_setup(), "설정 끝")
    tag = {t: ok(api.add_tag(t), "태그")["id"] for t in SD.TAGS}

    rid = {}

    def rec(g, item, sno, content, title="", date="", tags=()):
        r = ok(api.add_record(g, item, sno, {"content": content, "title": title, "date": date, "tag_ids": [tag[t] for t in tags[:1]]}), "기록")["id"]  # 자료 하나에 태그 하나
        rid[(item, sno, title)] = r
        return r

    for sno, title, dd, tags, txt in SD.AUTONOMY:
        rec(hr, "autonomy", sno, txt, title, d(dd), tags)
    for sno, txt in SD.FESTIVAL:
        rec(hr, "autonomy", sno, txt, "학교 수학 축제", d("06-19"), ["수학 축제"])
    for sno, title, dd, tags, txt in SD.CAREER:
        rec(hr, "career", sno, txt, title, d(dd), tags)
    for sno, txt in SD.BEHAVIOR:
        rec(hr, "behavior", sno, txt)
    for sno, design in SD.TRAITS.items():
        ok(api.trait_save(hr, sno, design), "행특 설계")
    for sno, title, dd, tags, txt in SD.CLUB_RECORDS:
        rec(club, "club", sno, txt, title, d(dd), tags)
    for g, rows in (("m1", SD.MATH1), ("m2", SD.MATH2), ("alg", SD.ALGEBRA)):
        for sno, title, dd, tags, txt in rows:
            rec(G[g], "subject", sno, txt, title, d(dd), tags)

    # 미리 쓴 AI 결과(후보) — 1개는 확정까지
    for (item, sno, title), texts in SD.AI_TEXT.items():
        r = rid[(item, sno, title)]
        for t in texts:
            _NEXT.append(t)
            ok(api.ai_record(r), "AI 결과")
    gid_of = {"career": hr, "subject": alg}
    sv = ok(api.student_view(gid_of["career"], "career", "10301"), "보기")
    first = [x for x in sv["records"] if x["id"] == rid[("career", "10301", "진로 검사 결과 해석")]][0]
    ok(api.apply_candidate(first["candidates"][0]["id"]), "후보 확정")
    ok(api.confirm_record(rid[("career", "10301", "진로 독서")], SD.CAREER[1][4]), "원문 확정")

    # 최종안·마감(상태 색: 입력 중·완료·마감)
    for g, item, sno, text, closed in SD.FINALS:
        ok(api.edit_final(G[g], item, sno, text), "최종안")
        if closed:
            ok(api.set_closed(G[g], item, sno, True), "마감")

    # 성취도·성취기준·활동 개요·일정
    for g, name in (("m1", "공통수학1"), ("m2", "공통수학2"), ("alg", "대수")):
        roster = SD.HR if g != "alg" else SD.G2
        for (sno, _), lv in zip(roster, SD.LEVELS[name]):
            ok(api.set_level(G[g], sno, lv), "성취도")
        ok(api.standards_save(G[g], SD.STANDARDS[name], "붙여넣기"), "성취기준")
    for item, text in SD.OUTLINES.items():
        ok(api.outline_save(hr, item, text, "붙여넣기"), "활동 개요")
    for dd, title in SD.SCHEDULES:
        ok(api.add_schedule(d(dd), title), "일정")
    for p in SD.PROMPTS:
        ok(api.prompt_save(dict(p)), "프롬프트")
    for e in SD.EXAMPLES:
        ok(api.example_save(dict(e)), "예시 글")

    _inbox(api, G)
    # 키·모델은 비워 둠: 시연 PC에서 직접 넣는다
    ok(api.save_config({"openrouter_key": "", "models": ["", "", "", "", ""]}), "설정 비우기")
    return api


def _inbox(api, G):
    from app import db, ocr
    from app.inbox import Inbox

    ib = Inbox(db.open_year(Y))
    # 1) 여러 학생 붙여넣기(가져오기까지 해서 매칭 단계)
    b = ok(api.inbox_create("수학 축제 부스 운영(붙여넣기)", G["hr"], "autonomy"), "Inbox")["id"]
    src = ok(api.inbox_source_text(b, SD.PASTE_FESTIVAL), "Inbox")
    ok(api.inbox_import(b, {"structure": "multi", **src["opts"]}), "Inbox")
    # 2) 엑셀로 불러올 빈 묶음(시연 때 '시연용 파일'의 엑셀을 넣음)
    ok(api.inbox_create("공통수학1 수행평가 관찰 기록(엑셀)", G["m1"], "subject"), "Inbox")
    # 3) 공동 문서: 동아리 모둠 보고서 → 3명, 보낸 상태
    sb = ok(api.inbox_create("", G["club"], "club"), "Inbox")["id"]
    sh = SD.SHARED_CLUB
    ok(api.inbox_shared(sb, {"text": sh["text"], "label": sh["label"], "date": d(sh["date"]),
                             "picks": [{"student_no": s, "role": r} for s, r in sh["picks"]]}), "공동 문서")
    ok(api.inbox_stage(sb, "review"), "공동 문서")
    ok(api.inbox_send(sb), "공동 문서")
    # 4) 이미 읽어 둔 스캔(저장소의 더미 과학 활동지, 실제 CLOVA·Qwen 결과) — 비교 화면을 바로 보여 줌
    pr = ok(api.inbox_create("예시: 이미 읽은 스캔(과학 활동지 2쪽)", G["hr"], "autonomy"), "Inbox")["id"]
    ib.scan_set(pr, os.path.join(FX, "dummy.pdf"), "과학활동지_예시.pdf")
    ib.scan_set_mode(pr, ["clova", "qwen"], 1, 0.14, {"qwen": "qwen/qwen3-vl-235b-a22b-instruct"})
    clova = json.load(open(os.path.join(FX, "clova_raw.json"), encoding="utf-8"))
    ib.scan_store(pr, "clova", pages=[ocr.image_lines(im) for im in clova["images"]])
    for i in (0, 1):
        q = json.load(open(os.path.join(FX, f"qwen_p{i + 1}.json"), encoding="utf-8"))["result"]
        ib.scan_store(pr, "qwen", ai_page=(i, {"lines": q["lines"], "figures": q["figures"], "cost": 0.0015, "provider": "", "model": "qwen/qwen3-vl-235b-a22b-instruct"}))
    # 5) 실제 OCR용 스캔(익명 처리한 실제 손글씨, 읽기 전) — 파일 이름으로 담당·항목을 정함
    if args.scans:
        plan = {"도형의 방정식 탐구": ("공통수학2 도형의 방정식 탐구 활동지(스캔)", G["m2"], "subject"),
                "도형의 방정식 재구조화": ("공통수학2 도형의 방정식 재구조화(스캔, 2명)", G["m2"], "subject"),
                "삼각함수 수학 성찰 일기": ("대수 삼각함수 성찰 일기(스캔, 2명)", G["alg"], "subject"),
                "수학 독서감상문": ("대수 독서감상문(스캔, 2명)", G["alg"], "subject"),
                "미라클 모닝": ("미라클 모닝 아침 활동지(스캔, 2단)", G["hr"], "autonomy"),
                "원고지": ("원고지 글쓰기(스캔)", G["hr"], "autonomy")}
        for fn in sorted(os.listdir(args.scans)):
            if not fn.lower().endswith(".pdf"):
                continue
            src_pdf = os.path.join(args.scans, fn)
            shutil.copyfile(src_pdf, os.path.join(FILES, fn))
            key = next((k for k in plan if k in fn), None)
            if key:
                title, gid, item = plan[key]
                sbid = ok(api.inbox_create(title, gid, item), "Inbox")["id"]
                ib.scan_set(sbid, src_pdf, fn)


def files():
    """시연용 파일: 엑셀 불러오기·이미 쓴 생기부(나이스 내려받기 형식)."""
    from openpyxl import Workbook

    def sheet(path, head, rows):
        wb = Workbook()
        ws = wb.active
        ws.title = "Sheet1"
        ws.append(head)
        for r in rows:
            ws.append(list(r))
        wb.save(path)

    sheet(os.path.join(FILES, "공통수학1 수행평가 관찰 기록.xlsx"), ["학번", "이름", "관찰 내용"], SD.XLSX_MATH1_OBS)
    sheet(os.path.join(FILES, "진로활동 소감(담임반).xlsx"), ["학번", "이름", "내용"], SD.XLSX_CAREER)
    wb = Workbook()
    ws = wb.active
    ws.title = "과목별세부능력및특기사항"
    ws.append(["학년도", "학기", "학년", "학생개인번호", "과목", "과목코드", "반/번호", "성명", "학적변동_x000D_\n구분", "세부능력 및 특기사항", "영재·발명교육 기록사항"])
    for i, (sno, name, txt) in enumerate(SD.NEIS_PREV):
        ws.append([str(Y - 1), "1", "1", f"{Y - 1}0012{i:02d}", "공통수학1", "0003000012", f"{2 + i % 3}/{i + 1}", name, "재학", txt, ""])
    wb.save(os.path.join(FILES, "나이스 내려받기_2학년 4반 1학년 세특.xlsx"))


if __name__ == "__main__":
    seed()
    files()
    import sqlite3
    for fn in os.listdir(DATA):
        if fn.endswith(".sqlite"):
            c = sqlite3.connect(os.path.join(DATA, fn))
            c.execute("PRAGMA wal_checkpoint(TRUNCATE)")
            c.close()
    print(f"자료 폴더: {DATA}\n시연용 파일: {FILES}")
