"""화면(JS)에서 window.pywebview.api.* 로 부르는 함수들.

모든 함수는 {"ok": True, ...} 또는 {"ok": False, "error": "..."}를 돌려준다.
오래 걸리는 작업은 스레드로 돌리고 진행은 window.onAppEvent(...)로 보낸다.
"""
import base64
import datetime as dt
import json
import os
import platform
import re
import shutil
import subprocess
import threading
import time
import webbrowser
from contextlib import contextmanager
from functools import wraps
from pathlib import Path

import webview

from . import APP_NAME, MAKER, TAGLINE, VERSION, backup, config, db, paths, existing, export, ocr, ocr_vision, openrouter, prompts, roster, scan, stdformat, updater, weights
from .records import Records, items_of
from .inbox import Inbox
from .tagwork import TagWork, chat_messages, effective, norm_chain, signature, step_system
from .standards import Outlines, Standards, avoid_rule, new_words, outline_tidy_prompt, check_level, outline_rule, read_hwpx_text, read_pdf_text, similarity, standards_rule
from .paths import data_dir
from .textutil import count_bytes


def _read_clipboard() -> str:
    system = platform.system()
    if system == "Darwin":
        return subprocess.run(["pbpaste"], capture_output=True, text=True).stdout
    if system == "Windows":
        import ctypes
        from ctypes import wintypes

        CF_UNICODETEXT = 13
        user32, kernel32 = ctypes.windll.user32, ctypes.windll.kernel32
        user32.GetClipboardData.restype = wintypes.HANDLE
        kernel32.GlobalLock.restype = ctypes.c_void_p
        kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
        kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
        if not user32.OpenClipboard(None):
            return ""
        try:
            handle = user32.GetClipboardData(CF_UNICODETEXT)
            if not handle:
                return ""
            ptr = kernel32.GlobalLock(handle)
            try:
                return ctypes.wstring_at(ptr) if ptr else ""
            finally:
                kernel32.GlobalUnlock(handle)
        finally:
            user32.CloseClipboard()
    return ""


def safe(fn):
    """예상한 오류는 화면에 보여 줄 문장으로 바꾼다."""

    @wraps(fn)
    def inner(*a, **kw):
        try:
            out = fn(*a, **kw)
            if isinstance(out, dict) and "ok" in out:
                return out
            return {"ok": True, **(out if isinstance(out, dict) else {"value": out})}
        except (db.DbError, updater.UpdateError, openrouter.LlmError, weights.WeightError, config.ConfigError) as e:
            out = {"ok": False, "error": str(e)}
            if getattr(e, "code", None):
                out["code"] = e.code
            return out
        except Exception as e:  # 알 수 없는 오류도 앱을 멈추지 않게
            return {"ok": False, "error": f"처리하지 못했습니다: {e.__class__.__name__}: {e}"}

    return inner


def ys_ok(api) -> bool:
    """지금 학년도가 있는지(태그 작업 조회 전)."""
    cfg = config.load()
    return bool(cfg["current_year"] and cfg["current_year"] in db.list_years())


def _copied(prompt, texts, n=20):
    """프롬프트에 원문·목표 결과의 n자 이상 구절이 그대로 들어갔는지(공백 무시)."""
    p = "".join(str(prompt or "").split())
    for t in texts:
        t = "".join(str(t or "").split())
        if any(t[i:i + n] in p for i in range(0, max(0, len(t) - n + 1))):
            return True
    return False


SHARED_RULE = ("\n\n[같은 자료를 쓴 다른 학생과 겹치지 않기]\n- 이 원문은 여러 학생이 함께 낸 같은 자료다. [이 학생의 역할]이 있으면 그 역할과 기여를 중심으로 쓴다.\n"
               "- 같은 자료를 쓴 다른 학생과 표현·문장 구성이 50% 이상 다르게 작성한다. 없는 사실을 지어내지 않는다.")
# 표 한 장을 읽는 곳의 파일 창 종류(xlsx·csv, 사용자 지정 2026-11-24). 엑셀 백업 복구는 시트가 여러 장이라 xlsx만
TABLE_TYPES = ("표 파일 (*.xlsx;*.csv)", "Excel 파일 (*.xlsx)", "CSV 파일 (*.csv)")
TAG_TEMP = 0.3  # 태그 AI 변환(시험·나머지 변환·스킬화 검증): 같은 프롬프트면 결과가 고르게 나오도록 무작위성을 낮춘다


class Api:
    def __init__(self):
        self._window = None
        self._busy = threading.Lock()
        self._update_info = None
        self._xlsx_paths = {}  # 시트 고르기 대기: 표시값 → 고른 파일 경로(파일 창을 다시 띄우지 않으려고)
        self._run_cost = 0.0
        self._ai_keys = set()
        self._ai_extra = ""  # 이번 실행에만 쓰는 추가 요구 사항(ai_extra_set)
        self._ai_lock = threading.Lock()
        self._ocr_stop = threading.Event()
        self._jobs = 0  # 화면에서 진행 중인 일괄 작업(일괄 종합·Inbox 정제 등)
        self._maint = ""  # 진행 중인 관리 작업(복원·학년도 전환·업데이트 등). 이때는 새 작업·쓰기를 막는다
        self._halted = ""  # 실행 잠금을 잃은 경우: 더 쓰지 않고 다시 켜 달라고 안내
        self._close_ok = False
        self._close_asked = 0.0
        self._last_undo = None

    def attach(self, window):
        self._window = window
        self._drops, self._drop_lock, self._drop_hooked = {}, threading.Lock(), False
        try:
            window.events.loaded += self._hook_drop
        except Exception:
            pass

    # ---------- 파일 끌어 놓기(사용자 지정 2026-11-24) ----------
    # 창 도구(pywebview)는 문서에 drop 처리기를 단 경우에만 놓은 파일의 실제 경로를 알려 준다.
    # 놓으면 경로를 잠깐 맡아 두고(_on_drop), 화면은 drop_take로 받은 표(token)를 각 불러오기 함수의 drop 인자로 넘긴다.
    DROP_KEEP = 60  # 맡아 둔 경로를 몇 초 동안 쓸 수 있나

    def _hook_drop(self):
        if self._drop_hooked:
            return
        try:
            from webview.dom import DOMEventHandler
            self._window.dom.document.events.drop += DOMEventHandler(self._on_drop, True, False)
            self._drop_hooked = True
        except Exception as e:
            updater.log(f"끌어 놓기 연결 실패: {type(e).__name__}")

    def _on_drop(self, e):
        files = ((e or {}).get("dataTransfer") or {}).get("files") or []
        paths = [f["pywebviewFullPath"] for f in files if isinstance(f, dict) and f.get("pywebviewFullPath")]
        with self._drop_lock:
            self._drops["last"] = (time.time(), paths)

    def drop_take(self, since=0):
        """화면이 방금 놓은 파일을 가져간다 → {token, names}. 아직 없으면 token 없음(화면이 잠깐 뒤 다시 부름).
        since: 화면에서 놓은 때(초) — 그보다 앞서 맡아 둔 것(다른 곳에 놓았던 것)은 쓰지 않는다."""
        import uuid
        with self._drop_lock:
            now = time.time()
            t, paths = self._drops.get("last", (0, []))
            if not paths or t < (since or 0) - 2:
                return {"ok": True, "token": None}
            del self._drops["last"]
            for k in [k for k, v in self._drops.items() if now - v[0] > self.DROP_KEEP]:
                del self._drops[k]
            tok = uuid.uuid4().hex[:12]
            self._drops[tok] = (now, paths)
        return {"ok": True, "token": tok, "names": [os.path.basename(x) for x in paths]}

    def _open_dialog(self, types, drop=None, multiple=False):
        """파일 창을 열거나, drop(끌어 놓은 파일 표)이 있으면 그 파일을 쓴다 → 경로 목록 또는 None(취소)."""
        if not drop:
            res = self._window.create_file_dialog(webview.OPEN_DIALOG, allow_multiple=multiple, file_types=types)
            return (list(res) if isinstance(res, (list, tuple)) else [res]) if res else None
        with self._drop_lock:
            t, paths = self._drops.pop(drop, (0, []))
        if not paths:
            raise db.DbError("끌어 놓은 파일을 다시 찾지 못했습니다. 한 번 더 끌어 놓아 주세요.")
        exts = {x.lower() for ty in types for x in re.findall(r"\*(\.[A-Za-z0-9]+)", ty)}
        bad = [os.path.basename(x) for x in paths if exts and os.path.splitext(x)[1].lower() not in exts]
        if bad:
            raise db.DbError(f"{', '.join(sorted(exts))} 파일만 놓을 수 있습니다: {', '.join(bad)}")
        if any(not os.path.isfile(x) for x in paths):
            raise db.DbError("폴더가 아니라 파일을 놓아 주세요.")
        if not multiple and len(paths) > 1:
            raise db.DbError("파일 하나만 놓아 주세요.")
        return paths

    # ---------- 실행 인트로 ----------
    INTRO_MIN = 4.8  # 오렌지를 세 번 짜는 동작(1.6초 × 3)을 다 보여 준 뒤 본 창을 연다

    def attach_splash(self, splash, maximize=False):
        """인트로 창을 기억한다. 화면이 끝내 신호를 못 보내도 본 창은 뜨게 20초 뒤 대비책."""
        import time

        self._splash, self._splash_t0, self._splash_max, self._shown = splash, None, bool(maximize), splash is None
        self._splash_lock = threading.Lock()
        self._splash_seen = threading.Event()  # 인트로가 실제로 화면에 그려진 때부터 최소 시간을 센다

        def _loaded():
            if self._splash_t0 is None:
                self._splash_t0 = time.time()
            self._splash_seen.set()
        if splash is not None:
            try:
                splash.events.loaded += _loaded
            except Exception:
                _loaded()
            t = threading.Timer(20, self._show_main)
            t.daemon = True
            t.start()

    def _show_main(self):
        import time

        lock = getattr(self, "_splash_lock", None)
        if lock is None:
            return
        with lock:
            if self._shown:
                return
            self._shown = True
        self._splash_seen.wait(4)  # 인트로가 아직 안 그려졌으면 잠깐 기다린다(끝내 안 그려져도 본 창은 뜸)
        wait = self.INTRO_MIN - (time.time() - (self._splash_t0 or time.time()))
        if wait > 0:
            time.sleep(wait)
        try:
            if self._window:
                self._window.show()
                if self._splash_max:
                    self._window.maximize()
        finally:
            try:
                if self._splash is not None:
                    self._splash.destroy()
            except Exception:
                pass
            self._splash = None

    @safe
    def app_ready(self):
        """화면 준비 끝(또는 알림 창을 띄우기 직전): 인트로를 닫고 본 창을 보인다. 여러 번 불러도 한 번만."""
        self._show_main()
        return {}

    def _emit(self, payload: dict):
        if self._window:
            self._window.evaluate_js(f"window.onAppEvent({json.dumps(payload, ensure_ascii=False)})")

    def _check_running(self):
        """관리 작업 중이거나 실행 잠금을 잃었으면 새 작업·쓰기를 막는다(_ai_lock 안에서 부름)."""
        if self._halted:
            raise db.DbError(self._halted)
        if self._maint:
            raise db.DbError(f"{self._maint} 중입니다. 끝난 뒤 다시 해 주세요.")

    def _maint_begin(self, what, take_busy=False):
        """관리 작업 시작: AI·OCR·일괄 작업과 서로 막는다(한 잠금 안에서 확인하고 예약)."""
        with self._ai_lock:
            self._check_running()
            if self._ai_keys or self._jobs > 0 or self._busy.locked():
                raise db.DbError(f"AI·OCR 작업이 진행 중이라 {what}할 수 없습니다. 작업이 끝난 뒤 다시 해 주세요.")
            if take_busy and not self._busy.acquire(blocking=False):
                raise db.DbError("다른 작업이 진행 중입니다.")
            self._maint = what

    def _maint_end(self, take_busy=False):
        with self._ai_lock:
            self._maint = ""
            if take_busy:
                self._busy.release()

    @contextmanager
    def _maintenance(self, what, take_busy=False):
        self._maint_begin(what, take_busy)
        try:
            yield
        finally:
            self._maint_end(take_busy)

    def _require_idle(self, what):
        with self._ai_lock:
            self._check_running()
            if self._ai_keys or self._jobs > 0 or self._busy.locked():
                raise db.DbError(f"AI·OCR 작업이 진행 중이라 {what}할 수 없습니다. 작업이 끝난 뒤 다시 해 주세요.")

    def job_begin(self, name=""):
        with self._ai_lock:
            if self._halted or self._maint:
                return {"ok": False, "error": self._halted or f"{self._maint} 중입니다. 끝난 뒤 다시 해 주세요."}
            self._jobs += 1
        return {"ok": True}

    def job_end(self, name=""):
        with self._ai_lock:
            self._jobs = max(0, self._jobs - 1)
        return {"ok": True}

    def _db(self) -> db.YearDb:
        year = config.load()["current_year"]
        if not year:
            raise db.DbError("학년도를 먼저 정해 주세요.")
        return db.open_year(year)

    # ---------- 앱 ----------
    def app_info(self):
        return {
            "name": APP_NAME,
            "version": VERSION,
            "maker": MAKER,
            "tagline": TAGLINE,
            "data_dir": str(data_dir()),
            "config_path": str(config.config_path()),
            "today": dt.date.today().isoformat(),
            "os": f"{platform.system()} {platform.release()}" + (f" ({platform.version()})" if platform.system() == "Windows" else ""),
        }

    @safe
    def startup(self):
        """화면이 뜬 직후 한 번: 하루 1회 자동 백업, 업데이트 확인(백그라운드)."""
        cfg = config.load()
        if cfg["current_year"] and db.year_path(cfg["current_year"]).exists():
            try:
                config.save({"last_backup": backup.daily(cfg.get("last_backup", ""))})
            except Exception:
                pass
        threading.Thread(target=self._check_update, daemon=True).start()
        threading.Thread(target=updater.cleanup_leftovers, daemon=True).start()
        try:
            def owner_of(n):
                return [y for y in db.list_years()
                        if db.open_year(y).q("SELECT 1 FROM inbox_batches WHERE id=? AND source='scan'", (n,))]
            moved = scan.migrate_flat(owner_of)
            if moved:
                updater.log("스캔 원본 정리: " + ", ".join(moved))
        except Exception:
            pass
        return {}

    def _check_update(self):
        info = updater.check()
        if info.get("ok") and info.get("available"):
            self._update_info = info
            # 화면이 [지금 업데이트]에서 '업데이트 전 꼭 읽기' 안내와 입력 칸을 띄우려면 warning도 함께 보내야 한다
            self._emit({"type": "update_available", **{k: info.get(k) for k in ("version", "notes", "can_apply", "warning", "confirm_word")}})

    def guide_html(self):
        from .paths import web_dir

        return (web_dir() / "guide.html").read_text(encoding="utf-8")

    @safe
    def load_config(self):
        cfg = config.load()
        problem = config.read_problem()
        years = db.list_years() if not problem["error"] else []
        if problem["broken"] and years and cfg["current_year"] not in years:
            # 설정 파일이 깨져 새로 시작했는데 학년도 자료는 있으면: 가장 최근 학년도로 이어서 쓴다(시작 설정 없이)
            cfg = config.save({"current_year": max(years), "setup_done": True})
        return {"config": cfg, "problem": problem, "data_dir": str(data_dir())}

    @safe
    def save_config(self, patch):
        config.save(patch or {})
        return {}

    @safe
    def reset_keys(self):
        config.reset_keys()
        return {}

    def open_url(self, url):
        if isinstance(url, str) and url.startswith("https://"):
            webbrowser.open(url)
        return {"ok": True}

    SPELLER_URL = "https://nara-speller.co.kr/old_speller/results"  # 바른한글 '이전 버전' 검사기(보통 글 보내기 양식)
    SPELLER_MAX = 3000  # 글자. 넘으면 앞부분만

    @safe
    def open_speller(self, text):
        """맞춤법 검사(바른한글, 부산대·나라인포테크): 기본 브라우저로 검사 결과를 바로 연다.
        새 버전(/speller/?speller-text=)은 한 번 방문한 브라우저에 사이트 앱(서비스 워커)이 깔리면 원문 칸이 비어(v0.32.1 제보),
        이전 버전 양식(old_speller/results, POST text1)으로 보낸다. 잠깐 쓰는 로컬 페이지가 양식을 보내고(페이지는 곧 지움),
        보내는 일은 교사가 버튼을 눌렀을 때 한 번만."""
        import html
        import tempfile
        t = str(text or "").strip()
        if not t:
            raise db.DbError("검사할 글이 없습니다.")
        cut = len(t) > self.SPELLER_MAX
        t = t[: self.SPELLER_MAX]
        page = ("<!doctype html><meta charset='utf-8'><meta name='referrer' content='no-referrer'><title>맞춤법 검사기로 보내는 중</title>"
                f"<form id='f' method='post' action='{self.SPELLER_URL}'><textarea name='text1' hidden>{html.escape(t)}</textarea>"
                "<noscript><button>맞춤법 검사하기</button></noscript></form>"
                "<p>맞춤법 검사기로 보내는 중입니다…</p><script>document.getElementById('f').submit();</script>")
        fd, path = tempfile.mkstemp(prefix="sgb-speller-", suffix=".html")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(page)
        webbrowser.open(Path(path).as_uri())
        for old in Path(tempfile.gettempdir()).glob("sgb-speller-*.html"):  # 지난번에 못 지운 것(앱을 바로 닫은 경우)
            if str(old) != path:
                try:
                    old.unlink()
                except OSError:
                    pass
        tm = threading.Timer(60, lambda: os.path.exists(path) and os.remove(path))  # 브라우저가 읽은 뒤 지움(글이 남지 않게)
        tm.daemon = True  # 앱을 닫을 때 기다리지 않게
        tm.start()
        return {"cut": cut, "chars": len(t)}

    @safe
    def read_clipboard(self):
        return {"text": _read_clipboard()}

    @safe
    def check_key(self, key=None):
        k = key if key is not None else config.load()["openrouter_key"]
        return openrouter.check_key(k)

    @safe
    def balance(self):
        return {"balance": openrouter.balance(config.load()["openrouter_key"])}

    @safe
    def model_info(self, model_id):
        return openrouter.model_info(model_id)

    def count_bytes(self, text):
        return count_bytes(text)

    # ---------- 학년도 ----------
    @safe
    def year_state(self):
        cfg = config.load()
        year = cfg["current_year"]
        years = db.list_years()
        if not year or year not in years:
            return {"year": 0, "years": years}
        d = db.open_year(year)
        latest = max(years)
        return {
            "year": year,
            "years": years,
            "archived": year < latest,
            "role": d.role(),
            "groups": d.groups(),
            "schedules": d.schedules(),
            "targets": d.targets(),
        }

    @safe
    def create_year(self, year, role):
        year = int(year)
        if not 2000 <= year <= 2100:
            raise db.DbError("학년도를 확인해 주세요.")
        years = db.list_years()
        if year in years and year < max(years):
            raise db.DbError("보관 학년도는 바꿀 수 없습니다.")
        if year in years:
            self._editable()
            db.open_year(year).set_role(role)
            config.save({"current_year": year})
            return {}
        with self._maintenance("새 학년도 만들기"):
            self._last_undo = None
            d = db.open_year(year)
            d.set_role(role)
            config.save({"current_year": year})
        return {}

    @safe
    def switch_year(self, year):
        year = int(year)
        with self._maintenance("학년도 전환"):
            self._last_undo = None
            if year not in db.list_years():
                raise db.DbError("그 학년도 자료가 없습니다.")
            config.save({"current_year": year})
        return {}

    @safe
    def role_change_preview(self, role):
        d = self._db()
        if role == d.role():
            return {"message": ""}
        if role == "subject":
            hr = [g for g in d.groups() if g["kind"] == "homeroom"]
            if hr:
                g = hr[0]
                return {"message": f"비담임으로 바꾸면 {g['name']} 담임반(학생 {g['total']}명)과 담임 항목이 화면에서 숨겨집니다. 자료는 지우지 않으며, 다시 담임으로 바꾸면 그대로 보입니다."}
            return {"message": "비담임으로 바꾸면 담임 항목(자율·진로·행특)이 숨겨집니다."}
        return {"message": "담임으로 바꾸면 담임 항목(자율·진로·행특)이 나타납니다. 담임반이 없으면 명렬 / 담당 관리에서 추가해 주세요."}

    @safe
    def set_role(self, role):
        self._editable()
        self._db().set_role(role)
        return {}

    @safe
    def finish_setup(self):
        config.save({"setup_done": True})
        return {}

    # ---------- 담당 ----------
    @safe
    def add_group(self, data):
        self._editable()
        d = self._db()
        gid = d.add_group(
            data.get("kind"), data.get("name"), data.get("semester"), data.get("grade"), data.get("class_no"), data.get("level_scale", 5)
        )
        return {"id": gid, "groups": d.groups()}

    @safe
    def update_group(self, gid, data):
        self._editable()
        d = self._db()
        unpaired = d.update_group(gid, **(data or {}))
        return {"groups": d.groups(), "unpaired": unpaired or 0}

    @safe
    def group_impact(self, gid):
        return self._db().group_impact(gid)

    @safe
    def delete_group(self, gid):
        self._editable()
        with self._maintenance("담당 삭제"):
            d = self._db()
            bids = [r["id"] for r in d.q("SELECT id FROM inbox_batches WHERE group_id=?", (int(gid),))]
            name = backup.make("담당삭제전")
            d.delete_group(gid)
            for b in bids:
                p = scan.pdf_path(d.year, b)
                if p.exists():
                    p.unlink()
            self._last_undo = None
        return {"groups": d.groups(), "backup": name}

    # ---------- 명렬 ----------
    @safe
    def roster_from_text(self, text):
        rows = roster.parse_text(text)
        if not rows:
            raise db.DbError("붙여넣은 내용이 없습니다. 엑셀에서 학번·이름 칸을 복사해 주세요.")
        return {"raw": rows, **roster.detect(rows)}

    # ---------- 엑셀 시트 고르기 ----------
    def _xlsx_token(self, path):
        import secrets

        t = secrets.token_hex(8)
        self._xlsx_paths[t] = path
        while len(self._xlsx_paths) > 20:
            self._xlsx_paths.pop(next(iter(self._xlsx_paths)))
        return t

    def _xlsx_pick(self, path):
        """시트가 하나(내용 있는 것)면 (rows, None). 여럿이면 (None, 고르기 정보)."""
        sheets = roster.xlsx_sheets(path)
        full = [x for x in sheets if x["rows"]]
        if len(full) <= 1:
            return roster.parse_xlsx(path, full[0]["name"] if full else None), None
        return None, {"token": self._xlsx_token(path), "file": os.path.basename(path), "sheets": sheets}

    def _xlsx_path(self, token):
        path = self._xlsx_paths.get(token or "")
        if not path or not os.path.exists(path):
            raise db.DbError("고른 파일을 다시 찾지 못했습니다. 파일을 다시 골라 주세요.")
        return path

    @safe
    def roster_from_xlsx(self, token=None, sheets=None, drop=None):
        """명렬 파일을 여러 개 한꺼번에 고를 수 있다(xlsx·csv). 파일마다 읽은 결과와 오류를 돌려준다.
        시트가 여러 개인 xlsx는 ask로 돌려주고, 화면에서 고른 시트(여러 개 가능)를 token·sheets로 다시 부른다."""
        if token:
            path = self._xlsx_path(token)
            name = os.path.basename(path)
            files, errors = [], []
            for sh in sheets or []:
                try:
                    rows = roster.parse_xlsx(path, sh)
                except Exception:
                    errors.append(f"{name} › {sh}: 읽지 못했습니다")
                    continue
                if not rows:
                    errors.append(f"{name} › {sh}: 고른 시트에 내용이 없습니다")
                    continue
                files.append({"raw": rows, "file": f"{name} › {sh}", **roster.detect(rows)})
            if not files:
                raise db.DbError("읽은 명렬이 없습니다.\n" + "\n".join(errors or ["시트를 하나 이상 골라 주세요."]))
            return {"files": files, "errors": errors, "ask": []}
        result = self._open_dialog(("명렬 파일 (*.xlsx;*.csv)", "Excel 파일 (*.xlsx)", "CSV 파일 (*.csv)"), drop, multiple=True)
        if not result:
            return {"ok": False, "cancelled": True}
        paths = list(result) if isinstance(result, (list, tuple)) else [result]
        files, errors, ask = [], [], []
        for path in paths:
            name = os.path.basename(path)
            try:
                if roster.is_csv(path):
                    rows = roster.parse_text(roster.csv_text(path))
                else:
                    rows, pick = self._xlsx_pick(path)
                    if pick:
                        ask.append(pick)
                        continue
            except Exception:
                errors.append(f"{name}: 열지 못했습니다(Excel에서 열려 있으면 닫고 다시 시도)")
                continue
            if not rows:
                errors.append(f"{name}: 내용이 없습니다")
                continue
            files.append({"raw": rows, "file": name, **roster.detect(rows)})
        if not files and not ask:
            raise db.DbError("읽은 명렬이 없습니다.\n" + "\n".join(errors))
        return {"files": files, "errors": errors, "ask": ask}

    def _members_map(self, d, gid):
        return {m["student_no"]: bool(m["active"]) for m in d.members(gid)}

    @safe
    def roster_build(self, gid, raw, header, columns, add=False):
        d = self._db()
        rows = roster.build_rows(raw, bool(header), columns or {})
        return {"rows": roster.validate(rows, d.group(gid), d.known_names([r["student_no"] for r in rows if r["student_no"]]),
                                        self._members_map(d, gid) if add else None)}

    @safe
    def roster_direct(self, gid, text):
        """명렬 직접 입력: 줄마다 읽어 확인(검사)까지 한 결과. 화면에서 고친 뒤 roster_validate로 다시 확인한다."""
        rows = roster.parse_lines(text)
        lines = [(r.pop("line"), r.pop("raw")) for r in rows]
        out = self.roster_validate(gid, rows, True)
        if out.get("ok") is False:
            return out
        for r, (ln, raw) in zip(out["rows"], lines):
            r["line"], r["raw"] = ln, raw
        return {"rows": out["rows"]}

    @safe
    def roster_validate(self, gid, rows, add=False):
        d = self._db()
        for r in rows:
            r["student_no"] = str(r.get("student_no") or "").strip()
            r["name"] = str(r.get("name") or "").strip()
            for k in ("grade", "class_no", "number"):
                r[k] = roster._digits(r.get(k))
            r["level"] = str(r.get("level") or "").strip().upper()
            r["section"] = str(r.get("section") or "").strip()[:40]
            if not r["student_no"] and r["grade"] and r["class_no"] and r["number"]:  # 학년·반·번호로 학번 만들기
                r["student_no"] = f"{int(r['grade'])}{int(r['class_no']):02d}{int(r['number']):02d}"
            if r["student_no"] and not (r["grade"] and r["class_no"]):
                parts = roster.split_student_no(r["student_no"])
                if parts:
                    r["grade"], r["class_no"], r["number"] = (str(x) for x in parts)
        return {"rows": roster.validate(rows, d.group(gid), d.known_names([r["student_no"] for r in rows if r["student_no"]]),
                                        self._members_map(d, gid) if add else None)}

    @safe
    def roster_apply(self, gid, rows, mode="replace"):
        """mode: replace(이 명렬로 바꾸기) / add(지금 명렬에 더하기)"""
        self._editable()
        d = self._db()
        add = mode == "add"
        checked = self.roster_validate(gid, rows, add)
        if not checked.get("ok"):
            return checked
        bad = [r for r in checked["rows"] if r["issues"]]
        if bad:
            raise db.DbError(f"확인이 필요한 행 {len(bad)}개를 먼저 고쳐 주세요.")
        result = d.apply_roster(gid, checked["rows"], replace=not add)
        return {**result, "groups": d.groups()}

    def _edit_check(self, d, gid, rows):
        """등록된 학생 고치기 확인: 명렬 입력과 같은 검사 + 학번을 바꾸면 이미 쓰는 학번인지."""
        g = d.group(gid)
        for r in rows:
            r["orig_no"] = str(r.get("orig_no") or "").strip()
            r["student_no"] = str(r.get("student_no") or "").strip()
            r["name"] = str(r.get("name") or "").strip()
            for k in ("grade", "class_no", "number"):
                r[k] = roster._digits(r.get(k))
            r["level"] = ""
            if g["kind"] == "subject":
                r["section"] = str(r.get("section") or "").strip()[:40]
            else:
                r.pop("section", None)
        known = d.known_names([r["student_no"] for r in rows if r["student_no"]])
        olds = {r["orig_no"] for r in rows}
        out = roster.validate(rows, g, {}, None)
        for r in out:
            r.pop("rename", None)
            no = r["student_no"]
            if no and no != r["orig_no"]:
                if no in known and no not in olds:
                    r["issues"].append(f"이미 있는 학번({known[no]})")
                else:
                    r["notes"].append(f"학번 바꿈 {r['orig_no']} → {no}: 기록·결과·최종안을 모든 담당에서 옮김")
        return out

    @safe
    def roster_edit_validate(self, gid, rows):
        return {"rows": self._edit_check(self._db(), gid, rows)}

    @safe
    def roster_edit_apply(self, gid, rows):
        """등록된 학생 고치기 저장. 학번이 바뀌는 학생이 있으면 먼저 백업한다."""
        self._editable()
        d = self._db()
        rows = self._edit_check(d, gid, rows)
        bad = [r for r in rows if r["issues"]]
        if bad:
            raise db.DbError(f"확인이 필요한 행 {len(bad)}개를 먼저 고쳐 주세요.")
        if any(r["orig_no"] != r["student_no"] for r in rows):
            with self._maintenance("학번 바꾸기"):
                name = backup.make("학번변경전")
                res = d.edit_members(gid, rows)
                self._last_undo = None
            res["backup"] = name
        else:
            res = d.edit_members(gid, rows)
        return {**res, "groups": d.groups()}

    @safe
    def set_section(self, gid, student_nos, section):
        """선택과목: 고른 학생의 수업 이름(비우면 학년-반으로 묶음)."""
        self._editable()
        d = self._db()
        return {"changed": d.set_section(gid, student_nos, section)}

    @safe
    def members(self, gid):
        return {"members": self._db().members(gid)}

    @safe
    def set_active(self, gid, student_nos, active, all_groups=False):
        self._editable()
        d = self._db()
        n = d.set_active(gid, student_nos, bool(active), bool(all_groups))
        return {"changed": n, "groups": d.groups()}

    @safe
    def roster_copy_source(self, src_gid):
        """다른 담당의 명렬(활성 학생만)을 명렬 입력에 넣을 행으로."""
        d = self._db()
        rows = [{"student_no": m["student_no"], "name": m["name"], "grade": str(m["grade"] or ""), "class_no": str(m["class_no"] or ""),
                 "number": str(m["number"] or ""), "level": "", "section": m["section"]} for m in d.members(src_gid) if m["active"]]
        return {"rows": rows, "label": d.group(src_gid)["name"]}

    @safe
    def member_impact(self, gid, student_nos, all_groups=False):
        return self._db().member_impact(gid, student_nos, bool(all_groups))

    @safe
    def remove_members(self, gid, student_nos, all_groups=False):
        """전출 학생 삭제: 먼저 백업하고 지운다."""
        self._editable()
        with self._maintenance("학생 삭제"):
            d = self._db()
            name = backup.make("학생삭제전")
            n = d.remove_members(gid, student_nos, bool(all_groups))
            self._last_undo = None
        return {"removed": n, "backup": name, "groups": d.groups()}

    @safe
    def set_level(self, gid, student_no, level):
        self._editable()
        self._db().set_level(gid, student_no, level)
        return {}

    # ---------- 일정·분량 ----------
    @safe
    def add_schedule(self, date, title):
        self._editable()
        d = self._db()
        d.add_schedule(date, title)
        return {"schedules": d.schedules()}

    @safe
    def update_schedule(self, sid, date, title):
        self._editable()
        d = self._db()
        d.update_schedule(sid, date, title)
        return {"schedules": d.schedules()}

    @safe
    def delete_schedule(self, sid):
        self._editable()
        d = self._db()
        d.delete_schedule(sid)
        return {"schedules": d.schedules()}

    @safe
    def set_target(self, item, value):
        self._editable()
        d = self._db()
        d.set_target(item, value)
        return {"targets": d.targets()}

    # ---------- 현황판 ----------
    @safe
    def dashboard(self):
        d = self._db()
        rec = Records(d)
        role = d.role()
        groups = [g for g in d.groups() if role == "homeroom" or g["kind"] != "homeroom"]
        member_groups = d.student_groups()
        out = []
        todo_final = todo_close = todo_stale = 0
        first = {}  # 할 일 종류 → 처음 만난 (담당, 항목)
        for g in groups:
            members = d.members(g["id"])
            items = list(items_of(g))
            smaps = {it: rec.status_map(g["id"], it) for it in items}
            rows = []
            counts = {"none": 0, "progress": 0, "final": 0, "closed": 0}
            for m in members:
                st = {it: smaps[it].get(m["student_no"], {}).get("status", "none") for it in items}
                one = smaps[items[0]].get(m["student_no"], {}) if len(items) == 1 else {}
                stale = any(smaps[it].get(m["student_no"], {}).get("stale") for it in items)
                rows.append({
                    **m,
                    "status": st,
                    "records": sum(smaps[it].get(m["student_no"], {}).get("records", 0) for it in items),
                    "final_bytes": one.get("final_bytes"),
                    "stale": stale,
                    "others": [x for x in member_groups.get(m["student_no"], []) if x != g["id"]],
                    "senior_note": g["kind"] in ("homeroom", "club") and m["grade"] == 3,
                })
                if m["active"]:
                    for v in st.values():
                        counts[v] += 1
                    todo_final += sum(1 for v in st.values() if v == "progress")
                    todo_close += sum(1 for v in st.values() if v == "final")
                    todo_stale += 1 if stale else 0
                    for it in items:
                        o = smaps[it].get(m["student_no"], {})
                        if o.get("status") == "progress":
                            first.setdefault("final", (g["id"], it))
                        if o.get("status") == "final":
                            first.setdefault("close", (g["id"], it))
                        if o.get("stale"):
                            first.setdefault("stale", (g["id"], it))
            active = [r for r in rows if r["active"]]
            out.append({
                **g,
                "items": items,
                "rows": rows,
                "summary": {"students": len(active), "item_total": len(active) * len(items), **counts},
            })
        # 순서: 명렬 → Inbox 매칭 → Inbox 보내기 → 채택 후 변경 → 최종안 만들기 → 마감 검토
        todo = []
        empty = [g for g in out if g["total"] == 0]
        if empty:
            todo.append({"kind": "roster", "label": f"명렬 등록 {len(empty)}곳", "group_id": empty[0]["id"]})
        ib = Inbox(d).batches()
        need = [b for b in ib if b["stage"] in ("import", "match") and (b["pending"] or b["stage"] == "import")]
        ready = [b for b in ib if b["stage"] in ("refine", "review") or (b["stage"] == "match" and not b["pending"] and b["n"])]
        if need:
            todo.append({"kind": "inbox", "label": f"Inbox 확인 필요 {len(need)}묶음", "batch_id": need[0]["id"]})
        if ready:
            todo.append({"kind": "inbox", "label": f"Inbox 보내기 대기 {len(ready)}묶음", "batch_id": ready[0]["id"]})
        # v0.21: 옛 태그 AI 변환(①②③) 진행 상황은 할 일에 넣지 않음(AI 변환은 결과 묶음 방식)
        for kind, n, label, flt in (("stale", todo_stale, "채택 후 기록 변경", "stale"), ("final", todo_final, "최종안 만들기", "progress"),
                                    ("close", todo_close, "마감 검토", "final")):
            if n:
                gid, it = first[kind]
                todo.append({"kind": kind, "label": f"{label} {n}건", "group_id": gid, "item": it, "filter": flt})
        return {"role": role, "groups": out, "todo": todo, "schedules": d.schedules()}

    # ---------- 항목별 기록 ----------
    def _rec(self) -> Records:
        return Records(self._db())

    def _editable(self, year=None):
        """쓰기 전에: 관리 작업 중·보관 학년도면 막는다. year를 주면 지금 학년도와 같은지도 본다."""
        with self._ai_lock:
            self._check_running()
        if year is not None and int(year) != config.load()["current_year"]:
            raise db.DbError("학년도가 바뀌어 저장하지 않았습니다. 화면을 다시 열어 확인해 주세요.")
        st = self.year_state()
        if st.get("ok") and st.get("archived"):
            raise db.DbError("보관 학년도는 조회만 할 수 있습니다. 상단에서 최신 학년도로 바꿔 주세요.")

    @safe
    def slots(self):
        d = self._db()
        return {"slots": Records(d).slots(d.role())}

    @safe
    def slot_view(self, gid, item):
        d = self._db()
        rec = Records(d)
        g, target = rec.slot(gid, item)
        smap = rec.status_map(gid, item)
        students = []
        for m in d.members(gid):
            o = smap.get(m["student_no"], {})
            students.append({**m, "status": o.get("status", "none"), "records": o.get("records", 0), "confirmed": o.get("confirmed", 0),
                             "final_bytes": o.get("final_bytes"), "stale": o.get("stale", False)})
        return {"group": g, "item": item, "target": target, "students": students}

    @safe
    def student_view(self, gid, item, sno):
        d = self._db()
        rec = Records(d)
        g, _ = rec.slot(gid, item)
        target, pair = rec.target_for(gid, item, sno)
        m = next((x for x in d.members(gid) if x["student_no"] == str(sno)), None)
        if not m:
            raise db.DbError("학생을 찾지 못했습니다.")
        f = rec.final(gid, item, sno)
        final = None
        if f:
            final = {**f, "closed": bool(f["closed"]), "stale": bool(f["stale"]), "bytes": count_bytes(f["text"])}
        std = None
        if g["kind"] == "subject":
            st = Standards(d).get(gid)
            std = {"text": st["text"], "level_scale": g["level_scale"] or 5}
        return {"student": m, "target": target, "pair": pair, "records": rec.records(gid, item, sno),
                "results": rec.slot_results(gid, item, sno), "final": final, "tags": rec.tags(),
                "weight_sum_check": config.load()["weight_sum_check"], "standards": std}

    @safe
    def add_record(self, gid, item, sno, data):
        self._editable()
        return {"id": self._rec().add_record(gid, item, sno, data or {})}

    @safe
    def update_record(self, rid, data):
        data = dict(data or {})
        self._editable(data.pop("year", None))
        rec = self._rec()
        rec.update_record(rid, data or {})
        return {"record": rec.record_state(rid)}

    # ---------- 태그별 기록 ----------
    @safe
    def tag_view(self, tag_id, flt=None):
        d = self._db()
        return Records(d).tag_view(d.role(), tag_id, flt or {})

    # ---------- 태그 AI 변환(tagwork.py) ----------
    # 모든 쓰기·AI 호출은 화면이 연 학년도(year)를 받아 지금 학년도와 같은지 확인한다(학년도마다 id가 겹치므로).
    def _tw(self, year=None):
        """화면이 연 학년도의 DB로 묶는다(확인한 뒤 지금 학년도를 다시 읽지 않음: 그 사이 학년도가 바뀌어도 다른 학년도에 쓰지 않게)."""
        if year is None:
            return TagWork(self._db())
        y = int(year)
        if y != config.load()["current_year"] or y not in db.list_years():
            raise db.DbError("학년도가 바뀌었습니다. 화면을 다시 열어 주세요.")
        return TagWork(db.open_year(y))

    @staticmethod
    def _alive(gen):
        """AI를 부르기 전 세대(gen)와 지금이 같아야 저장한다([바로 중지]가 끼면 버림)."""
        def check():
            if openrouter.cancelled() or openrouter.generation() != gen:
                raise openrouter.Cancelled()
        return check

    @safe
    def tag_work(self, tag_id, year=None):
        """태그 작업 열기: 작업·시험 후보·반영 묶음·일괄 실행 목록. 보관 학년도에서는 새 작업을 만들지 않는다."""
        if not ys_ok(self):
            raise db.DbError("학년도를 먼저 고르세요.")
        tw = self._tw(year)
        st = self.year_state()
        w = tw.work_for_tag(tag_id, create=not (st.get("ok") and st.get("archived")))
        if not w:
            return {"work": None, "trials": [], "batches": [], "runs": [], "progress": {}}
        return {"work": w, "trials": tw.trials(w["id"]), "batches": tw.batches(w["id"]), "runs": tw.runs(w["id"]), "progress": tw.progress(w["id"])}

    @safe
    def tag_draft_save(self, wid, draft, year=None):
        self._editable(year)
        return {"draft": self._tw(year).save_draft(wid, draft)}

    def _tag_has(self, tw, w, r):
        if w["tag_id"] is None or not tw.d.q("SELECT 1 FROM record_tags WHERE record_id=? AND tag_id=?", (r["id"], w["tag_id"])):
            raise db.DbError("이 태그가 붙은 기록이 아닙니다. 화면을 다시 불러와 주세요.")

    @safe
    def tag_trial_run(self, wid, rid, chain, parent_id=None, model_index=None, year=None):
        """시험 변환 한 번: 처음이면 원문(또는 지금 내용)에 첫 단계, 이어 고치기면 앞 후보 글에 마지막 단계만 적용한다."""
        self._editable(year)
        tw = self._tw(year)
        w = tw.work(wid)
        r = tw.record_info(rid)
        self._tag_has(tw, w, r)
        tw.check_target(r)
        tw.trial_room(w["id"], r["id"])
        chain = norm_chain(chain)
        base = None
        if parent_id:
            par = tw.cand(parent_id)
            if par["record_id"] != r["id"] or par["work_id"] != w["id"]:
                raise db.DbError("이어서 고칠 후보가 이 기록의 후보가 아닙니다.")
            if signature({**par["chain"], "steps": chain["steps"][:-1]}) != signature(par["chain"]) or chain["src"] != par["chain"]["src"]:
                raise db.DbError("앞 후보의 단계와 맞지 않습니다. 화면을 다시 열어 주세요.")
            if (par["record_ver"] or 0) != (r.get("content_ver") or 0) or par["record_text"] != r["content"]:
                raise db.DbError("이 후보를 만든 뒤 기록 내용이 바뀌었습니다. 바뀐 내용으로 처음부터 다시 시험해 주세요.")
            base = (par["record_ver"] or 0, par["record_text"])
            src_text, input_src = (par["edited"] if par["edited"] is not None else par["text"]), "cand"
            # 대화 누적: 앞 후보에 저장한 앞 결과들 + 앞 후보 결과(앞 후보가 지워져도 대화가 이어지게 후보마다 저장)
            pt = (par.get("meta") or {}).get("turns")
            turns = (list(pt) if isinstance(pt, list) and len(pt) == len(par["chain"]["steps"]) - 1 else []) + [src_text]
        else:
            if len(chain["steps"]) != 1:
                raise db.DbError("처음 변환은 한 단계만 할 수 있습니다.")
            src_text, input_src = tw.source_text(r, chain["src"]), chain["src"]
        if not src_text.strip():
            raise db.DbError("보낼 글이 비어 있습니다.")
        cfg, model = self._model(model_index)
        key = ("tag", int(r["id"]))
        self._guard(key)
        try:
            gen = openrouter.generation()
            meta = {}
            if parent_id:
                sysm, hist, user = chat_messages(chain, tw.source_text(r, chain["src"]), turns)
                meta = {"turns": turns if len(turns) == len(chain["steps"]) - 1 else []}
            else:
                sysm, hist, user = step_system(chain, 0), [], src_text
            text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, sysm, user,
                                       cfg["privacy_block"], extra=False, temperature=TAG_TEMP, history=hist, item=r["item"])
            nid, dropped = tw.add_trial(w["id"], r, chain, int(parent_id) if parent_id else None, input_src, src_text, text, model, cost, meta,
                                        base=base, alive=self._alive(gen))
            return self._ai_out({"id": nid, "dropped": dropped, "cost": cost})
        finally:
            self._release(key)

    @safe
    def tag_cand_lock(self, cid, locked, year=None):
        self._editable(year)
        self._tw(year).lock_cand(cid, bool(locked))
        return {}

    @safe
    def tag_cand_delete(self, cid, year=None):
        self._editable(year)
        self._tw(year).delete_trial(cid)
        return {}

    @safe
    def tag_confirm(self, cid, apply=True, year=None):
        """시험 후보 확정(그 기록에 반영 + 이 태그 설정으로). 목록에서 불러와 시작한 프롬프트면 그 프롬프트에 태그를 기록한다."""
        self._editable(year)
        tw = self._tw(year)
        out = tw.confirm(cid, bool(apply))
        try:
            w = tw.work(tw.cand(cid)["work_id"])
            self._mark_prompt_tag((w["draft"] or {}).get("lib_id"), w["tag_name"])
        except (db.DbError, config.ConfigError):
            pass
        return out

    @safe
    def tag_confirm_set(self, wid, chain, lib_id=None, year=None):
        """② 확정 설정 [✏️ 수정] 또는 목록 프롬프트로 바꾸기. lib_id면 그 프롬프트(1단계)로, 아니면 고친 단계 그대로."""
        self._editable(year)
        tw = self._tw(year)
        w = tw.work(wid)
        info = {"by": "수정"}
        if lib_id:
            lib, _ = self._library()
            p = next((x for x in lib if x["id"] == str(lib_id)), None)
            if not p:
                raise db.DbError("프롬프트를 찾지 못했습니다.")
            src = ((w["confirmed"] or {}).get("chain") or {}).get("src", "original")
            chain = {"src": src, "steps": [{"prompt": p["prompt"], "example": p["example"]}]}
            info = {"by": "목록", "lib_id": p["id"], "lib_name": p["name"]}
        conf = tw.set_confirmed(wid, chain, info)
        if lib_id:
            self._mark_prompt_tag(info["lib_id"], w["tag_name"])
        return {"confirmed": conf}

    @safe
    def tag_examples(self, wid, year=None):
        return {"examples": self._tw(year).examples(wid)}

    @safe
    def prompt_pick_set(self, kind, pid):
        """이 작업 종류(정제·다듬기·종합)의 기본 프롬프트로 고른다(AI 실행 확인 창의 기본값)."""
        if kind not in prompts.KINDS:
            raise db.DbError("알 수 없는 작업 종류입니다.")
        lib, cfg = self._library()
        if not any(x["id"] == str(pid) for x in lib):
            raise db.DbError("프롬프트를 찾지 못했습니다.")
        picks = dict(cfg.get("prompt_pick") or {})
        picks[kind] = str(pid)
        config.save({"prompt_pick": picks})
        return {}

    @safe
    def tag_plan(self, wid, flt=None, year=None):
        tw = self._tw(year)
        return tw.plan(wid, tw.d.role(), flt or {})

    @safe
    def tag_run_create(self, wid, record_ids, flt=None, year=None):
        self._editable(year)
        tw = self._tw(year)
        return {"run": tw.create_run(wid, record_ids, flt or {}, tw.d.role())}

    @safe
    def tag_run_item(self, run_id, rid, model_index=None, year=None):
        """일괄 변환 한 건: 확정 단계를 처음부터 그대로 재현한다. 실패도 기록해 [실패한 것만 다시]에 쓴다.
        앞 실패에서 끝낸 단계가 있고 원자료가 그대로면 그다음 단계부터 이어서 한다(이미 쓴 비용을 다시 쓰지 않음)."""
        self._editable(year)
        tw = self._tw(year)
        run = tw.run(run_id)
        if int(rid) not in run["targets"]:
            raise db.DbError("이번 변환 대상이 아닙니다.")
        chain = run["chain"]
        cfg, model = self._model(model_index)
        key = ("tag", int(rid))
        self._guard(key)
        try:
            if tw.run_has_ok(run["id"], rid):  # 잠근 뒤 다시 확인(같은 건을 두 번 부르지 않게)
                return {"skipped": True, "cost": 0, "run_cost": self._run_cost}
            r = tw.record_info(rid)
            tw.check_target(r)
            first = tw.source_text(r, chain.get("src", "original"))
            if not first.strip():
                raise db.DbError("기록 내용이 비어 있습니다.")
            part = tw.failed_partial(run["id"], rid)
            outs, total = [], 0.0
            if part and part["ver"] == (r.get("content_ver") or 0) and part["text"] == r["content"] and part["input"] == first and part["outs"]:
                outs, total = list(part["outs"])[: len(chain["steps"]) - 1], float(part["cost"] or 0)
            text = outs[-1] if outs else first
            gen = openrouter.generation()
            done_before = len(outs)
            try:
                shared = tw.shares_source(run, r["id"], first)
                for i in range(len(outs), len(chain["steps"])):
                    if i == 0:
                        sysm, hist, user = step_system(chain, 0) + (SHARED_RULE if shared else ""), [], first
                    else:  # 대화 누적: 원문 → 결과1 → 요청2 … (시험 때와 같은 방식)
                        sysm, hist, user = chat_messages({**chain, "steps": chain["steps"][: i + 1]}, first, outs[:i])
                    text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, sysm, user,
                                               cfg["privacy_block"], extra=False, temperature=TAG_TEMP, history=hist, item=r["item"])
                    total += cost
                    outs.append(text)
            except openrouter.Cancelled:
                # 중지: 끝낸 앞 단계·비용만 '중지함'으로 남겨 다음에 이어서 한다(결과 후보로 내놓지는 않음)
                if len(outs) > done_before and len(outs) < len(chain["steps"]):
                    tw.save_bulk(run, r, first, "", model, total, {"steps_out": outs, "input": first}, error="중지함(끝낸 단계까지 저장)")
                raise
            except (db.DbError, openrouter.LlmError) as e:  # 끝낸 단계·비용은 남겨 다음에 이어서
                tw.save_bulk(run, r, first, "", model, total, {"steps_out": outs, "input": first}, error=str(e))
                raise
            nid = tw.save_bulk(run, r, first, text, model, total, {"steps_out": outs[:-1], "input": first}, alive=self._alive(gen))
            return self._ai_out({"id": nid, "cost": total})
        except openrouter.Cancelled:
            raise
        except db.DbError as e:
            if "비어" in str(e) or isinstance(e, db.ClosedError) or "비활성" in str(e) or "명렬" in str(e):
                try:
                    r0 = tw.record_info(rid)
                    tw.save_bulk(run, r0, "", "", model, 0, {}, error=str(e))
                except db.DbError:
                    pass
            raise
        finally:
            self._release(key)

    @safe
    def tag_run_finish(self, run_id, status="done", year=None):
        self._tw(year).finish_run(run_id, status)
        return {}

    @safe
    def tag_review(self, wid, run_id=None, year=None):
        tw = self._tw(year)
        return {**tw.review(wid, run_id), "runs": tw.runs(wid), "batches": tw.batches(wid), "progress": tw.progress(wid)}

    @safe
    def tag_cand_edit(self, cid, text, year=None):
        self._editable(year)
        self._tw(year).edit_cand(cid, text)
        return {}

    @safe
    def tag_cand_check(self, cids, checked, year=None):
        self._editable(year)
        self._tw(year).check_cands(cids, bool(checked))
        return {}

    @safe
    def tag_apply(self, wid, cids, year=None):
        self._editable(year)
        return self._tw(year).apply(wid, cids)

    @safe
    def tag_undo(self, wid, batch, year=None):
        self._editable(year)
        return self._tw(year).undo(wid, batch)

    @safe
    def tag_orphans(self, year=None):
        """지운 태그의 작업(반영 기록 있음)."""
        if not ys_ok(self):
            return {"works": []}
        return {"works": self._tw(year).orphans()}

    @safe
    def tag_legacy(self, year=None):
        """예전 [반영] 이력이 있는 태그 작업(되돌리기용)."""
        if not ys_ok(self):
            return {"works": []}
        return {"works": self._tw(year).legacy()}

    @safe
    def tag_batches(self, wid, year=None):
        """작업의 반영 기록(지운 태그 작업의 되돌리기용)."""
        tw = self._tw(year)
        return {"work": tw.work(wid), "batches": tw.batches(wid)}

    @safe
    def tag_summary(self):
        if not ys_ok(self):
            return {"works": []}
        return {"works": self._tw().summary()}

    @safe
    def record_state(self, rid):
        return {"record": self._rec().record_state(rid)}

    @safe
    def revert_record(self, rid, before, after, year=None):
        self._editable(year)
        return {"record": self._rec().revert_record(rid, before or {}, after or {})}

    @safe
    def tag_records_undoable(self, record_ids, tag_ids, mode="add", year=None, allow_closed=False):
        self._editable(year)
        rec = self._rec()
        pairs = rec.tag_records_changed(record_ids, tag_ids, mode, bool(allow_closed))
        return {"pairs": pairs, "states": {str(r): rec.record_state(r) for r in {p[0] for p in pairs}}}

    @safe
    def undo_tag_records(self, pairs, mode, year=None, allow_closed=False):
        self._editable(year)
        rec = self._rec()
        done, skipped, changed = rec.undo_tag_pairs(pairs, mode, bool(allow_closed))
        ids = {int(p[0]) for p in pairs or []}
        states = {}
        for r in ids:
            try:
                states[str(r)] = rec.record_state(r)
            except db.DbError:
                pass
        return {"done": done, "skipped": skipped, "changed": changed, "states": states}

    @safe
    def records_set_field(self, record_ids, field, value, year=None):
        """태그별 기록: 고른 기록의 활동명·날짜를 한꺼번에 같은 값으로(되돌리기 가능)."""
        self._editable(year)
        rec = self._rec()
        pairs = rec.set_field_changed(record_ids, field, value)
        return {"pairs": pairs, "states": {str(p[0]): rec.record_state(p[0]) for p in pairs}}

    @safe
    def undo_records_field(self, pairs, field, year=None):
        self._editable(year)
        rec = self._rec()
        done, skipped, changed = rec.undo_field_pairs(pairs, field)
        states = {}
        for p in pairs or []:
            try:
                states[str(int(p[0]))] = rec.record_state(int(p[0]))
            except db.DbError:
                pass
        return {"done": done, "skipped": skipped, "changed": changed, "states": states}

    @safe
    def copy_text(self, text):
        export.write_clipboard(text or "")
        return {}

    @safe
    def delete_records(self, record_ids, confirm=None, year=None):
        """태그별 기록에서 고른 기록 여러 건 삭제(되돌릴 수 없음 → '확인' 입력)."""
        self._editable(year)
        if (confirm or "").strip() != updater.CONFIRM_WORD:
            raise db.DbError(f"'{updater.CONFIRM_WORD}'를 입력해야 지웁니다.")
        return self._rec().delete_records(record_ids)

    @safe
    def delete_record(self, rid):
        self._editable()
        self._rec().delete_record(rid)
        return {}

    @safe
    def apply_candidate(self, res_id):
        self._editable()
        self._rec().apply_candidate_to_record(res_id)
        return {}

    # ---------- 기록 확정·직접 작성·이어 붙이기(v0.19) ----------
    @safe
    def confirm_record(self, rid, text):
        self._editable()
        self._rec().confirm_record(rid, text)
        return {}

    @safe
    def unconfirm_record(self, rid):
        self._editable()
        self._rec().unconfirm_record(rid)
        return {}

    # ---------- v0.22 행특 설계 카드 ----------
    def _names(self):
        return [x["name"] for x in self._db().q("SELECT name FROM students")]

    # ---------- v0.31 예시 목록(프롬프트 메뉴 › 예시) ----------
    @safe
    def examples_list(self):
        from . import examples
        return {"examples": examples.load()}

    @safe
    def example_save(self, e):
        from . import examples
        return {"example": examples.save(e), "examples": examples.load()}

    @safe
    def example_delete(self, eid):
        from . import examples
        examples.delete(eid)
        return {"examples": examples.load()}

    @safe
    def examples_reset_builtin(self):
        from . import examples
        return {"examples": examples.reset_builtin()}

    # ---------- v0.31 기재 유의어(설정 › 기재 유의어) ----------
    @safe
    def banned_get(self):
        from . import banned
        return {"lib": banned.load(), "is_default": banned.is_default()}

    @safe
    def banned_save(self, lib):
        from . import banned
        return {"lib": banned.save(lib)}

    @safe
    def banned_reset(self):
        from . import banned
        return {"lib": banned.reset()}

    @safe
    def banned_import(self, path=None, drop=None):
        from . import banned
        if path is None:
            res = self._open_dialog(TABLE_TYPES, drop)
            if not res:
                return {"ok": False, "cancelled": True}
            path = res[0] if isinstance(res, (list, tuple)) else res
        return {"lib": banned.save(banned.from_xlsx(path)), "name": Path(path).name}

    @safe
    def banned_export(self):
        from . import banned
        res = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=f"기재_유의어_{time.strftime('%Y%m%d')}.xlsx", file_types=("Excel 파일 (*.xlsx)",))
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        if not path.lower().endswith(".xlsx"):
            path += ".xlsx"
        try:
            banned.to_xlsx(banned.load(), path)
        except PermissionError:
            raise db.DbError("저장하지 못했습니다. 같은 파일이 Excel에서 열려 있으면 닫고 다시 시도해 주세요.")
        return {"path": path}

    # ---------- v0.31 세특 어휘 ----------
    @safe
    def vocab_get(self):
        from . import vocab
        return {"vocab": vocab.load(), "is_default": vocab.is_default()}

    @safe
    def vocab_save(self, d):
        from . import vocab
        return {"vocab": vocab.save(d)}

    @safe
    def vocab_reset(self):
        from . import vocab
        return {"vocab": vocab.reset()}

    @safe
    def vocab_import(self, path=None, drop=None):
        """엑셀을 읽어 바로 바꾼다(앞 목록은 화면의 되돌리기로)."""
        from . import vocab
        if path is None:
            res = self._open_dialog(TABLE_TYPES, drop)
            if not res:
                return {"ok": False, "cancelled": True}
            path = res[0] if isinstance(res, (list, tuple)) else res
        new = vocab.from_xlsx(path)
        new["on"] = vocab.load()["on"]
        return {"vocab": vocab.save(new), "name": Path(path).name}

    @safe
    def vocab_export(self):
        from . import vocab
        res = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=f"세특_어휘_{time.strftime('%Y%m%d')}.xlsx", file_types=("Excel 파일 (*.xlsx)",))
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        if not path.lower().endswith(".xlsx"):
            path += ".xlsx"
        try:
            vocab.to_xlsx(vocab.load(), path)
        except PermissionError:
            raise db.DbError("저장하지 못했습니다. 같은 파일이 Excel에서 열려 있으면 닫고 다시 시도해 주세요.")
        return {"path": path}

    # ---------- 설정 꾸러미(v0.33): 골라서 다른 선생님에게 건네기 ----------
    def _share_year(self, write=False):
        """태그 프롬프트용 지금 학년도 자료(없거나 보관 학년도면 None)."""
        year = config.load()["current_year"]
        if not year or not db.year_path(year).exists():
            return None
        if write:
            try:
                self._editable()
            except db.DbError:
                return None
        return db.open_year(year)

    @safe
    def share_catalog(self):
        from . import share
        d = self._share_year()
        names = [r["name"] for r in d.q("SELECT name FROM students")] if d else []
        return {"catalog": share.catalog(d, names), "year": config.load()["current_year"] if d else 0}

    @safe
    def share_export(self, sel, nick=""):
        import unicodedata
        from . import share
        pkg = share.build(sel, self._share_year(), nick)
        res = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=share.file_name(nick), file_types=("설정 꾸러미 (*.sgbset)",))
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        if not path.lower().endswith(".sgbset"):
            path += ".sgbset"
        p = Path(path)  # 파일 이름은 NFC(완성형)로: Mac 저장 창이 자소 분리(NFD)로 돌려줘도 Windows에서 깨져 보이지 않게
        path = str(p.with_name(unicodedata.normalize("NFC", p.name)))
        with open(path, "w", encoding="utf-8") as f:
            json.dump(pkg, f, ensure_ascii=False, indent=1)
        return {"path": path, "counts": {k: (len(v) if isinstance(v, list) else 1) for k, v in pkg["items"].items()}}

    @safe
    def share_open(self, path=None, drop=None):
        """꾸러미 파일을 읽어 미리보기(가져오기는 share_import로)."""
        from . import share
        if path is None:
            res = self._open_dialog(("설정 꾸러미 (*.sgbset)", "모든 파일 (*.*)"), drop)
            if not res:
                return {"ok": False, "cancelled": True}
            path = res[0] if isinstance(res, (list, tuple)) else res
        pkg = share.read(path)
        self._share_pkg = pkg
        return {"preview": share.preview(pkg, self._share_year(write=True)), "name": Path(path).name}

    @safe
    def share_import(self, choice):
        from . import share
        pkg = getattr(self, "_share_pkg", None)
        if not pkg:
            raise db.DbError("가져올 꾸러미를 먼저 열어 주세요.")
        if not any(v and v != "skip" for v in (choice or {}).values() if isinstance(v, str)) and not any(
                x != "skip" for v in (choice or {}).values() if isinstance(v, dict) for x in v.values()):
            raise db.DbError("가져올 항목을 하나 이상 고르세요.")
        share.validate(pkg, choice)  # 넣기 전에 모두 검사(뒤에서 실패해 앞만 들어가지 않게)
        saved = share.backup_config(data_dir())
        try:
            done = share.apply(pkg, choice, self._share_year(write=True))
        except Exception:
            if saved:  # 그래도 도중에 실패하면 설정 파일을 가져오기 전으로 되돌린다
                shutil.copy2(data_dir() / "backups" / saved, config.config_path())
            raise
        self._share_pkg = None
        return {"done": done, "backup": saved}

    @safe
    def trait_dict_get(self):
        from . import trait_dict
        return {"dict": trait_dict.load(), "is_default": trait_dict.is_default(), "has_prev": bool(config.load().get("trait_dict_prev")),
                "areas": trait_dict.AREA_NAMES}

    @safe
    def trait_dict_save(self, d):
        from . import trait_dict
        return {"dict": trait_dict.save(d)}

    @safe
    def trait_dict_add(self, area, kw, desc="", tname=""):
        """설계 카드에서 직접 입력한 키워드(area) 또는 성격 설명(area='type', kw=유형, desc=설명)을 사전에 더한다."""
        from . import trait_dict
        d = trait_dict.load()
        kw = " ".join(str(kw or "").split())[:30]
        if not kw:
            raise db.DbError("더할 글이 비어 있습니다.")
        if area == "type":
            t = next((x for x in d["types"] if x["name"] == kw), None)
            if not t:
                t = {"name": kw, "descs": []}
                d["types"].append(t)
            desc = " ".join(str(desc or "").split())[:120]
            if desc and desc not in t["descs"]:
                t["descs"].append(desc)
        elif area in trait_dict.AREAS:
            if not any(e["kw"] == kw for e in d["areas"][area]):
                d["areas"][area].append({"kw": kw, "desc": " ".join(str(desc or "").split())[:200], "types": [tname] if tname else []})
        else:
            raise db.DbError("영역이 올바르지 않습니다.")
        return {"dict": trait_dict.save(d)}

    @safe
    def trait_dict_reset(self):
        from . import trait_dict
        return {"dict": trait_dict.reset()}

    @safe
    def trait_dict_undo(self):
        from . import trait_dict
        return {"dict": trait_dict.undo()}

    @safe
    def trait_dict_export(self):
        from . import trait_dict
        res = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=f"행특_설계_사전_{time.strftime('%Y%m%d')}.xlsx", file_types=("Excel 파일 (*.xlsx)",))
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        if not path.lower().endswith(".xlsx"):
            path += ".xlsx"
        try:
            trait_dict.to_xlsx(trait_dict.load(), path)
        except PermissionError:
            raise db.DbError("저장하지 못했습니다. 같은 파일이 Excel에서 열려 있으면 닫고 다시 시도해 주세요.")
        return {"path": path}

    @safe
    def trait_dict_import_check(self, path=None, drop=None):
        """사전 엑셀 고르기 → 바뀌는 수(아직 바꾸지 않음). 바꾸기는 trait_dict_import_apply."""
        from . import trait_dict
        if path is None:
            res = self._open_dialog(TABLE_TYPES, drop)
            if not res:
                return {"ok": False, "cancelled": True}
            path = res[0] if isinstance(res, (list, tuple)) else res
        new = trait_dict.from_xlsx(path)
        self._trait_dict_new = new
        return {"diff": trait_dict.diff(trait_dict.load(), new), "types": len(new["types"]),
                "kws": {a: len(new["areas"][a]) for a in trait_dict.AREAS}, "name": Path(path).name}

    @safe
    def trait_dict_import_apply(self):
        from . import trait_dict
        new = getattr(self, "_trait_dict_new", None)
        if not new:
            raise db.DbError("먼저 엑셀 파일을 골라 주세요.")
        self._trait_dict_new = None
        return {"dict": trait_dict.save(new)}

    @safe
    def trait_save(self, gid, sno, design):
        """설계 카드 저장(자동 저장). 인적사항처럼 보이는 글은 경고로 알린다(저장은 함)."""
        from . import trait
        self._editable()
        rec = self._rec()
        rid = rec.trait_save(gid, sno, design)
        d = trait.normalize(design)
        return {"id": rid, "warnings": trait.pii_warnings(d, self._names()), "summary": trait.summary(d)}

    @safe
    def trait_targets(self, gid):
        """[🧩 행특 설계 일괄 변환]: 이 반 학생마다 설계 상태(마감·비활성은 빼고 수만)."""
        d = self._db()
        rec = Records(d)
        rec.slot(gid, "behavior")
        st = rec.trait_status(gid)
        closed = {f["student_no"] for f in d.q("SELECT student_no FROM finals WHERE group_id=? AND item='behavior' AND closed=1", (int(gid),))}
        out, sk_closed, sk_inactive = [], 0, 0
        for m in d.members(gid):
            x = st.get(m["student_no"])
            if not m["active"]:
                sk_inactive += 1
                continue
            if m["student_no"] in closed:
                sk_closed += 1
                continue
            out.append({"student_no": m["student_no"], "name": m["name"], **(x or {"rid": None, "filled": False, "results": 0, "confirmed": False, "summary": ""})})
        return {"students": out, "skipped_closed": sk_closed, "skipped_inactive": sk_inactive}

    @safe
    def trait_template(self, gid):
        """설계 엑셀 양식(학번·이름 채움, 이미 있는 설계도 채움, 드롭다운·사전 시트)."""
        from . import trait, trait_dict
        d = self._db()
        rec = Records(d)
        g, _ = rec.slot(gid, "behavior")
        members = [m for m in d.members(gid) if m["active"]]
        designs = {}
        for r in d.q("SELECT student_no, design FROM records WHERE group_id=? AND item='behavior' AND kind='trait'", (int(gid),)):
            designs.setdefault(r["student_no"], trait.parse(r["design"]))
        res = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=f"행특_설계_{g.get('label') or g.get('name') or ''}.xlsx".replace(" ", "_"), file_types=("Excel 파일 (*.xlsx)",))
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        if not path.lower().endswith(".xlsx"):
            path += ".xlsx"
        try:
            trait.template(path, members, designs, trait_dict.load())
        except PermissionError:
            raise db.DbError("저장하지 못했습니다. 같은 파일이 Excel에서 열려 있으면 닫고 다시 시도해 주세요.")
        return {"path": path}

    @safe
    def trait_import_check(self, gid, path=None, drop=None):
        """설계 엑셀 고르기 → 학생 찾기 결과(아직 넣지 않음). 넣기는 trait_import_apply."""
        from . import trait
        d = self._db()
        rec = Records(d)
        rec.slot(gid, "behavior")
        if path is None:
            res = self._open_dialog(TABLE_TYPES, drop)
            if not res:
                return {"ok": False, "cancelled": True}
            path = res[0] if isinstance(res, (list, tuple)) else res
        rows = trait.read_xlsx(path)
        mem = d.members(gid)
        by_no = {m["student_no"]: m for m in mem}
        by_name = {}
        for m in mem:
            by_name.setdefault(m["name"], []).append(m)
        st = rec.trait_status(gid)
        closed = {f["student_no"] for f in d.q("SELECT student_no FROM finals WHERE group_id=? AND item='behavior' AND closed=1", (int(gid),))}
        out = []
        names = self._names()
        for x in rows:
            m = by_no.get(x["sno"]) or (by_name[x["name"]][0] if len(by_name.get(x["name"], [])) == 1 else None)
            item = {"row": x["row"], "sno": m["student_no"] if m else x["sno"], "name": m["name"] if m else x["name"]}
            if x.get("error"):
                item["state"], item["why"] = "error", x["error"]
            elif not m:
                item["state"], item["why"] = "error", "명렬에서 학생을 찾지 못함"
            elif not m["active"]:
                item["state"], item["why"] = "error", "비활성 학생"
            elif m["student_no"] in closed:
                item["state"], item["why"] = "error", "마감됨"
            else:
                cur = st.get(m["student_no"])
                item["state"] = "over" if cur and cur["filled"] else "new"
                item["design"] = x["design"]
                item["summary"] = trait.summary(x["design"])
                item["warnings"] = trait.pii_warnings(x["design"], names)
            out.append(item)
        self._trait_import = {"gid": int(gid), "rows": out}
        return {"rows": [{k: v for k, v in r.items() if k != "design"} for r in out], "name": Path(path).name}

    @safe
    def trait_import_apply(self, gid, rows):
        """고른 줄(엑셀 행 번호)만 설계로 넣는다(이미 있으면 덮어씀). 하나라도 실패하면 알린다."""
        self._editable()
        imp = getattr(self, "_trait_import", None)
        if not imp or imp["gid"] != int(gid):
            raise db.DbError("먼저 엑셀 파일을 골라 주세요.")
        want = {int(x) for x in rows or []}
        rec = self._rec()
        done, fail = 0, []
        for r in imp["rows"]:
            if r["row"] not in want or "design" not in r:
                continue
            try:
                rec.trait_save(gid, r["sno"], r["design"])
                done += 1
            except db.DbError as e:
                fail.append(f"{r['row']}행 {r['name']}: {e}")
        self._trait_import = None
        return {"done": done, "failed": fail}

    @safe
    def confirm_many(self, pairs, year=None):
        """[최신 결과로 확정]: [[기록 id, 글], ...]. 되돌리기 표(token)는 이 실행 동안만 남는다."""
        self._editable(year)
        done, skipped = self._rec().confirm_many([(int(p[0]), str(p[1] or "")) for p in (pairs or [])])
        import uuid
        token = uuid.uuid4().hex
        if not hasattr(self, "_confirm_undo"):
            self._confirm_undo = {}
        self._confirm_undo = {token: done}  # 바로 앞 한 번만
        return {"token": token if done else "", "done": len(done), "skipped": skipped}

    @safe
    def undo_confirm_many(self, token, year=None):
        self._editable(year)
        snaps = getattr(self, "_confirm_undo", {}).pop(token, None)
        if snaps is None:
            raise db.DbError("되돌릴 수 있는 한꺼번에 확정이 없습니다(바로 앞 한 번만 됩니다).")
        n, skip = self._rec().undo_confirm_many(snaps)
        return {"done": n, "skipped": skip}

    @safe
    def save_chat_result(self, rid, text, meta=None):
        """항목별 기록에서 연 대화 마법사의 답을 그 기록의 결과 묶음에 넣는다."""
        self._editable()
        m = meta if isinstance(meta, dict) else {}
        keep = {k: str(m[k])[:200] for k in ("model", "prompt_name") if k in m}
        return {"id": self._rec().save_chat_result(rid, text, {**keep, "op": "chat"})}

    @safe
    def rec_ai_targets(self, gid, item, kind="record"):
        """[다른 학생에게도 적용]: 같은 담당·항목의 확정 전 기록 목록."""
        return self._rec().ai_targets(gid, item, "existing" if kind == "existing" else "record")

    @safe
    def save_draft(self, rid, text):
        self._editable()
        return {"id": self._rec().save_draft(rid, text)}

    @safe
    def new_record_from(self, rid, text):
        self._editable()
        return {"id": self._rec().new_record_from(rid, text)}

    @safe
    def join_confirmed(self, gid, item, sno, ids, append=False, order=None):
        """append: 지금 최종안 뒤에 띄어쓰기 한 칸으로 이어 붙인다(아니면 바꿈). order: 화면 순서(뺀 확정 기록 포함, 기록 순서로 저장)."""
        self._editable()
        return {"prev": self._rec().join_confirmed(gid, item, sno, ids, bool(append), order)}

    @safe
    def join_bulk_view(self, gid, item):
        return self._rec().join_bulk_view(gid, item)

    @safe
    def join_bulk_preview(self, gid, item, order):
        plan = self._rec().join_bulk_plan(gid, item, order)
        return {"plan": {k: {"text": v, "bytes": count_bytes(v)} for k, v in plan.items()}}

    @safe
    def join_bulk(self, gid, item, order, overwrite=False, req_id=None):
        """전체 학생 이어 붙이기. 되돌리기는 finals_bulk_undo(기존 완성문 일괄과 같은 자리)."""
        self._editable()
        done = self._req_done(req_id)
        if done:
            return done
        n, undo, skipped = self._rec().join_bulk(gid, item, order, bool(overwrite))
        self._finals_undo = {"year": config.load()["current_year"], "gid": gid, "item": item, "undo": undo}
        return self._req_save(req_id, {"count": n, "skipped": skipped})

    @safe
    def edit_result(self, res_id, text):
        self._editable()
        self._rec().edit_result(res_id, text)
        return {}

    @safe
    def lock_result(self, res_id, locked):
        self._editable()
        self._rec().lock_result(res_id, locked)
        return {}

    @safe
    def delete_result(self, res_id):
        self._editable()
        self._rec().delete_result(res_id)
        return {}

    @safe
    def adopt_result(self, res_id):
        self._editable()
        self._rec().adopt_result(res_id)
        return {}

    @safe
    def adopt_record(self, rid):
        self._editable()
        self._rec().adopt_record(rid)
        return {}

    @safe
    def mark_record_confirmed(self, rid):
        self._editable()
        self._rec().mark_record_confirmed(rid)
        return {}

    @safe
    def edit_final(self, gid, item, sno, text, year=None):
        self._editable(year)
        self._rec().edit_final(gid, item, sno, text)
        return {}

    @safe
    def final_append(self, gid, item, sno, text, year=None):
        """지금 최종안 뒤에 띄어쓰기 한 칸으로 이어 붙인다(저장된 글 기준, 한 번에). 반환: 바꾸기 전 최종안 글(되돌리기용)."""
        self._editable(year)
        return {"prev": self._rec().final_append(gid, item, sno, text)}

    @safe
    def reorder_records(self, gid, item, sno, ids):
        self._editable()
        self._rec().reorder(gid, item, sno, ids)
        return {}

    @safe
    def set_closed(self, gid, item, sno, closed):
        self._editable()
        self._rec().set_closed(gid, item, sno, bool(closed))
        return {}

    @safe
    def close_info(self, gid, item):
        return self._rec().close_info(gid, item)

    @safe
    def close_many(self, gid, item, snos, closed, year=None):
        """일괄 마감/해제. 반환 done(바꾼 학번)·skipped([학번, 이유]) — 화면에서 [되돌리기]는 done만 반대로."""
        self._editable(year)
        done, skipped = self._rec().close_many(gid, item, snos or [], bool(closed))
        return {"done": done, "skipped": skipped}

    # ---------- 문단 이동 ----------
    @safe
    def move_targets(self, gid, item, sno):
        return {"targets": self._rec().move_targets(gid, item, sno)}

    @safe
    def move_records(self, moves, dest_gid, dest_item):
        self._editable()
        self._last_undo = self._rec().move(moves or [], dest_gid, dest_item)
        return {"moved": len(moves or [])}

    @safe
    def undo_move(self):
        self._editable()
        u = getattr(self, "_last_undo", None)
        if not u:
            raise db.DbError("되돌릴 이동이 없습니다.")
        try:
            self._rec().undo_move(u)
        finally:
            self._last_undo = None
        return {}

    @safe
    def batch_info(self, gid, item):
        return self._rec().batch_info(gid, item)

    # ---------- 태그 ----------
    @safe
    def tags(self):
        return {"tags": self._rec().tags()}

    @safe
    def add_tag(self, name):
        self._editable()
        rec = self._rec()
        tid = rec.add_tag(name)
        return {"id": tid, "tags": rec.tags()}

    @safe
    def inbox_tag_names(self):
        return {"names": self._rec().inbox_tag_names()}

    @safe
    def tags_from_inbox(self, names):
        self._editable()
        rec = self._rec()
        made, attached = rec.tags_from_inbox(names)
        return {"made": made, "attached": attached, "tags": rec.tags()}

    @safe
    def rename_tag(self, tid, name):
        self._editable()
        rec = self._rec()
        rec.rename_tag(tid, name)
        return {"tags": rec.tags()}

    @safe
    def delete_tag(self, tid):
        self._editable()
        rec = self._rec()
        rec.delete_tag(tid)
        return {"tags": rec.tags()}

    @safe
    def tag_records(self, record_ids, tag_ids, mode="add"):
        self._editable()
        return {"count": self._rec().tag_records(record_ids, tag_ids, mode)}

    # ---------- AI ----------
    def _model(self, index):
        cfg = config.load()
        try:
            i = int(index)
        except (TypeError, ValueError):
            i = cfg["default_model"]
        if not 0 <= i < config.MODEL_SLOTS:
            i = cfg["default_model"]
        model = cfg["models"][i]
        if not model:
            raise db.DbError(f"{i + 1}번 모델 칸이 비어 있습니다. 설정 > 연결·모델에서 모델을 넣어 주세요.")
        if not cfg["openrouter_key"].strip():
            raise db.DbError("OpenRouter API 키가 없습니다. 설정에서 넣어 주세요.")
        return cfg, model

    # 이번 실행에만 쓰는 교사의 추가 요구 사항(AI 실행 확인 창에서 입력). 저장된 프롬프트는 바꾸지 않는다.
    @safe
    def ai_extra_set(self, text=None, prompt_id=None, kind=None, example_id=None, title_lead=False):
        """이번 실행에만: 추가 요구 사항, 고른 프롬프트, 고른 예시(v0.31, ''=프롬프트에 든 예시 그대로, 'none'=예시 없이),
        제목 넣어 시작(v0.31.2: 기록 정제·다듬기·모아 변환에서 기록 제목을 글 앞쪽에).
        고른 프롬프트는 작업 종류마다 기억한다(다음 실행의 기본)."""
        self._ai_extra = (text or "").strip()[:1000]
        self._ai_prompt = str(prompt_id or "")
        self._ai_example = str(example_id or "")
        self._ai_title = bool(title_lead)
        if prompt_id and kind in prompts.KINDS:
            picks = dict(config.load().get("prompt_pick") or {})
            if picks.get(kind) != prompt_id:
                picks[kind] = str(prompt_id)
                config.save({"prompt_pick": picks})
        return {}

    def _library(self):
        cfg = config.load()
        lib, changed = prompts.build_library(cfg.get("prompt_lib"), cfg.get("prompts"))
        if changed:
            config.save({"prompt_lib": lib})
        return lib, cfg

    def _prompt(self, kind):
        """이번 실행에 쓸 프롬프트 {id, name, prompt, example}."""
        lib, cfg = self._library()
        pr = prompts.pick(lib, cfg.get("prompt_pick"), kind, getattr(self, "_ai_prompt", ""))
        ex = getattr(self, "_ai_example", "")
        if ex == "none":
            pr = {**pr, "example": ""}
        elif ex:  # 확인 창에서 고른 예시로 이번 실행의 예시를 바꾼다(프롬프트는 그대로)
            from . import examples
            e = examples.get(ex)
            if e:
                pr = {**pr, "example": e["text"], "example_name": e["label"]}
        return pr

    def _xm(self, meta):
        """결과 기록(meta)에 이번 추가 요구 사항을 남긴다."""
        x = getattr(self, "_ai_extra", "")
        return {**(meta or {}), "extra": x} if x else meta

    def _call_ai(self, key, model, system, user, privacy, extra=True, temperature=None, history=None, item=None):
        """item='behavior'(행동특성 및 종합의견)면 고정 지침(부정 표현 → 긍정·변화 가능성, 민감 정보·날짜 빼기)을 늘 붙인다(v0.23)."""
        if item == "behavior":
            system = system + prompts.BEHAVIOR_RULE
        elif item == "subject":  # 세특 어휘(설정 › 세특 어휘, 켜져 있을 때)
            from . import vocab
            system = system + vocab.rule()
        if item:  # 기재 유의어(설정 › 기재 유의어): 모든 항목의 생기부 글에 '이 말 대신 대체 표현'
            from . import banned
            system = system + banned.rule()
        x = getattr(self, "_ai_extra", "") if extra else ""
        if x:
            system = (system + "\n\n[이번 추가 요구 사항 — 교사가 이번 실행에만 준 요청]\n<요청>\n" + x + "\n</요청>\n"
                      "- 위 요청을 반영하되, 앞의 규칙(학번·이름 쓰지 않기, 분량, 없는 사실 지어내지 않기, 원문 보존, 출력 형식)이 항상 우선한다.")
        if openrouter.cancelled():
            raise openrouter.Cancelled()
        gen = openrouter.generation()
        openrouter.set_temperature(temperature)
        try:
            text, cost = openrouter.chat(key, model, system, user, privacy, **({"history": history} if history else {}))
        finally:
            openrouter.set_temperature(None)
        with self._ai_lock:
            self._run_cost += cost
        if openrouter.cancelled() or openrouter.generation() != gen:  # [바로 중지] 뒤에 도착한 답은 저장하지 않는다(새 실행이 시작됐어도)
            raise openrouter.Cancelled()
        if not text.strip():
            raise openrouter.LlmError("AI가 빈 결과를 돌려주었습니다. 다시 시도하거나 다른 모델을 고르세요.")
        return text, cost

    @safe
    def ai_cancel(self):
        """[바로 중지]: 진행 중인 AI 요청 연결을 끊고, 늦게 도착한 답도 버린다."""
        openrouter.cancel()
        return {}

    @safe
    def ai_cancel_reset(self):
        """새 AI 실행을 시작할 때 중지 표시를 푼다."""
        openrouter.reset()
        return {}

    def _guard(self, key):
        with self._ai_lock:
            self._check_running()
            if key in self._ai_keys:
                raise db.DbError("이미 AI 작업이 진행 중입니다. 끝날 때까지 기다려 주세요.")
            self._ai_keys.add(key)

    def _release(self, key):
        with self._ai_lock:
            self._ai_keys.discard(key)

    def _ai_out(self, extra):
        return {**extra, "cost": extra.get("cost", 0), "run_cost": self._run_cost,
                "balance": openrouter.balance(config.load()["openrouter_key"])}

    @safe
    def ai_record(self, rid, model_index=None):
        """기록 한 건: 학생관찰기록은 정제(refine), 이미 쓴 생기부는 다듬기(polish). 내용만 보낸다."""
        self._editable()
        rec = self._rec()
        r = rec.record(rid)
        rec.require_open(r["group_id"], r["item"], r["student_no"])
        rec.check_room(r["group_id"], r["item"], r["student_no"], r["id"])
        cfg, model = self._model(model_index)
        op = "trait" if r["kind"] == "trait" else "polish" if r["kind"] == "existing" else "refine"
        pr = self._prompt(op)
        target = rec.ai_target(r["group_id"], r["item"], r["student_no"]) if op in ("polish", "trait") else 0
        system = prompts.build_system(pr["prompt"], pr["example"], target)
        lead = op in ("refine", "polish") and getattr(self, "_ai_title", False) and (r.get("title") or "").strip()
        if lead:
            system += prompts.title_rule_one(r["title"])
        key = ("record", r["id"])
        self._guard(key)
        try:
            # 결과 묶음은 원문에서 만든다(확정본이 있어도 원문 기준). 행특 설계 카드는 설계(성격·키워드·사례)로
            if op == "trait":
                from . import trait, trait_dict
                src = trait.ai_user(trait.parse(r["design"]), trait_dict.load(), target)
            else:
                src = r["original"] if r["original"] is not None else r["content"]
            text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, system, src, cfg["privacy_block"], item=r["item"])
            meta = {"model": model, "op": op, "prompt_name": pr["name"], "prompt": pr["prompt"], "example": pr["example"], "record_ids": [r["id"]]}
            if lead:
                meta["title_lead"] = True
            if op == "trait":  # 문단 사이 빈 줄 정리, 목표를 넘으면 한 번만 줄이기
                text = re.sub(r"\n\s*\n+", "\n", text.strip())
                first = count_bytes(text)
                for _ in range(2):  # 넘으면 줄이기(그래도 넘으면 한 번 더)
                    if not target or count_bytes(text) <= target:
                        break
                    short, c2 = self._call_ai(cfg["openrouter_key"].strip(), model, prompts.trait_shrink_system(target, text), text, cfg["privacy_block"], extra=False, item=r["item"])
                    short = re.sub(r"\n\s*\n+", "\n", short.strip())
                    cost += c2
                    if not short or count_bytes(short) >= count_bytes(text):
                        break
                    text = short
                    meta["shrunk_from"] = first
            nid, dropped = rec.add_result(r["group_id"], r["item"], r["student_no"], op, text, self._xm(meta), cost, record_id=r["id"])
            return self._ai_out({"id": nid, "dropped": dropped, "cost": cost})
        finally:
            self._release(key)

    @safe
    def ai_synth(self, gid, item, sno, record_ids, weights_map=None, model_index=None, sum_check=None, std=None):
        """선택한 기록들을 비중대로 종합 → 학생×항목 후보. 학번·이름 없이 내용과 비율만 보낸다.
        std(세특만): {"text": 이번에 쓸 성취기준, "level": 성취수준} — 있으면 성취기준 관점·수준 반영."""
        self._editable()
        rec = self._rec()
        g, _ = rec.slot(gid, item)
        std_rule, std_meta = self._std_rule(g, item, std, only=False)
        rec.require_open(gid, item, sno)
        target = rec.ai_target(gid, item, sno)
        rec.check_room(gid, item, sno)
        ids = [int(x) for x in record_ids or []]
        idset = set(ids)
        chosen = [r for r in rec.records(gid, item, sno) if r["id"] in idset]  # 화면의 기록 순서대로
        if not chosen:
            raise weights.WeightError("종합할 기록을 고르세요.")
        wm = {int(k): v for k, v in (weights_map or {}).items()}
        for r in chosen:  # 화면에서 바꾼 비중은 기록에 저장해 둔다
            if r["id"] in wm and wm[r["id"]] != r["weight"]:
                rec.update_record(r["id"], {"weight": wm[r["id"]]})
                r["weight"] = None if wm[r["id"]] in (None, "") else float(wm[r["id"]])
        cfg, model = self._model(model_index)
        check = cfg["weight_sum_check"] if sum_check is None else bool(sum_check)
        ratios = weights.compute([{"bytes": r["bytes"], "weight": r["weight"]} for r in chosen], check)
        if not std_rule:  # 비중으로 분량 맞추기(v0.23): 원문을 덜어내 비율·목표에 맞춘다(고정 지침, 넘으면 최대 2번 더 줄이기)
            return self._fit(rec, gid, item, sno, cfg, model, chosen, ratios, target, check)
        pr = self._prompt("synth")
        lead = getattr(self, "_ai_title", False) and any((r.get("title") or "").strip() for r in chosen)
        system = prompts.build_system(pr["prompt"] + std_rule + prompts.SYNTH_RULE + (prompts.TITLE_RULE if lead else ""), pr["example"], target)
        user = prompts.build_synth_user([{"text": r["content"], "ratio": q, "title": r.get("title") if lead else ""} for r, q in zip(chosen, ratios)], target)
        key = ("slot", int(gid), item, str(sno))
        self._guard(key)
        try:
            text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, system, user, cfg["privacy_block"], item=item)
            meta = {"model": model, "op": "synth", "prompt_name": pr["name"], "prompt": pr["prompt"], "example": pr["example"], "target": target,
                    "record_ids": [r["id"] for r in chosen], "ratios": [round(q * 100, 1) for q in ratios], "sum_check": check, **std_meta, **({"title_lead": True} if lead else {})}
            nid, dropped = rec.add_result(gid, item, sno, "synth", text, self._xm(meta), cost)
            return self._ai_out({"id": nid, "dropped": dropped, "cost": cost, "ratios": meta["ratios"]})
        finally:
            self._release(key)

    def _fit(self, rec, gid, item, sno, cfg, model, chosen, ratios, target, check):
        """비중으로 분량 맞추기: 기록마다 몫(목표×비율)만큼 원문을 덜어낸다. 한 번에 보내 기록별 태그로 받고,
        기록마다 바이트를 재서 몫을 3% 넘게 넘은 기록은 그 기록만 줄이고, 몫의 85%에 못 미치면 그 기록만 원문에서 다시 한다(최대 2번).
        그래도 전체가 목표를 넘으면 전체를 한 번 줄인다."""
        lead = bool(getattr(self, "_ai_title", False) and any((r.get("title") or "").strip() for r in chosen))
        plan = prompts.fit_plan([{"text": r["content"], "ratio": q, "title": r.get("title") if lead else ""} for r, q in zip(chosen, ratios)], target)
        key = ("slot", int(gid), item, str(sno))
        self._guard(key)
        try:
            k, priv = cfg["openrouter_key"].strip(), cfg["privacy_block"]
            if all(p["keep"] for p in plan) and not lead:  # 모두 몫 안: 줄일 것이 없으니 AI 없이 원문을 잇는다(제목 넣기면 AI로)
                text = "\n".join(p["text"] for p in plan)
                meta = {"model": "", "op": "synth", "mode": "fit", "prompt_name": prompts.FIT_NAME + " / AI 없이 원문 그대로", "prompt": "", "example": "", "target": target,
                        "record_ids": [r["id"] for r in chosen], "ratios": [round(q * 100, 1) for q in ratios], "sum_check": check, "calls": 0}
                nid, dropped = rec.add_result(gid, item, sno, "synth", text, self._xm(meta), 0)
                return self._ai_out({"id": nid, "dropped": dropped, "cost": 0, "ratios": meta["ratios"], "bytes": count_bytes(text), "target": target})
            raw, cost = self._call_ai(k, model, prompts.fit_system(lead), prompts.build_fit_user(plan, target), priv, extra=False, item=item)
            parts = prompts.fit_parse(raw, len(plan))
            meta = {"model": model, "op": "synth", "mode": "fit", "prompt_name": prompts.FIT_NAME, "prompt": prompts.FIT_RULE + (prompts.TITLE_FIT_RULE if lead else ""), "example": "", "target": target,
                    "record_ids": [r["id"] for r in chosen], "ratios": [round(q * 100, 1) for q in ratios], "sum_check": check, "calls": 1, **({"title_lead": True} if lead else {})}
            if parts is not None:
                first = [count_bytes(x) for x in parts]
                for _ in range(2):
                    fixed = False
                    for i, p in enumerate(plan):
                        if p["keep"]:
                            continue
                        b = count_bytes(parts[i])
                        if b > p["share"] * 1.03:  # 조금(3%) 넘는 것은 둔다(전체가 넘으면 아래에서 전체를 줄임)
                            new, c2 = self._call_ai(k, model, prompts.fit_shrink_system(p["share"], parts[i], lead), parts[i], priv, extra=False, item=item)
                            new = prompts.fit_clean(new)
                        elif b < p["share"] * 0.85:
                            got, c2 = self._call_ai(k, model, prompts.fit_system(lead), prompts.build_fit_user(plan, 0, only=i, prev_c=len(parts[i])), priv, extra=False, item=item)
                            new = (prompts.fit_parse(got, 1) or [prompts.fit_clean(got)])[0]
                        else:
                            continue
                        cost += c2
                        meta["calls"] += 1
                        nb = count_bytes(new)
                        if new and abs(nb - p["share"] * 0.95) < abs(b - p["share"] * 0.95):  # 더 가까우면 받음(넘으면 다음 번에 줄임)
                            parts[i], fixed = new, True
                    if not fixed:
                        break
                meta["parts"] = [{"share": p["share"], "first": f, "bytes": count_bytes(x), "keep": p["keep"]} for p, f, x in zip(plan, first, parts)]
                text = "\n".join(x for x in parts if x)
            else:
                text = prompts.fit_clean(raw)
                meta["parts_unread"] = True
            over = count_bytes(text) - target if target else 0
            if over > 0 and parts is not None:  # 조금 넘으면 몫을 가장 많이 넘은 기록 하나만 넘은 만큼 줄인다
                i = max(range(len(plan)), key=lambda j: count_bytes(parts[j]) - plan[j]["share"])
                goal = count_bytes(parts[i]) - over - 10
                if not plan[i]["keep"] and goal > 0:
                    new, c2 = self._call_ai(k, model, prompts.fit_shrink_system(goal, parts[i], lead), parts[i], priv, extra=False, item=item)
                    new = prompts.fit_clean(new)
                    cost += c2
                    meta["calls"] += 1
                    if new and count_bytes(new) < count_bytes(parts[i]):
                        parts[i] = new
                        meta["parts"][i]["bytes"] = count_bytes(new)
                        meta["shrunk_from"] = count_bytes(text)
                        text = "\n".join(x for x in parts if x)
            if target and count_bytes(text) > target:
                short, c2 = self._call_ai(k, model, prompts.fit_shrink_system(target, text, lead), text, priv, extra=False, item=item)
                short = prompts.fit_clean(short)
                cost += c2
                meta["calls"] += 1
                if short and count_bytes(short) < count_bytes(text):
                    meta["shrunk_from"] = count_bytes(text)
                    text = short
            nid, dropped = rec.add_result(gid, item, sno, "synth", text, self._xm(meta), cost)
            return self._ai_out({"id": nid, "dropped": dropped, "cost": cost, "ratios": meta["ratios"], "bytes": count_bytes(text), "target": target})
        finally:
            self._release(key)

    def _std_rule(self, g, item, std, only):
        if not std or not (std.get("text") or "").strip():
            if only:
                raise db.DbError("성취기준이 비어 있습니다. 메뉴의 [성취기준]에서 먼저 넣어 주세요.")
            return "", {}
        if item != "subject":
            raise db.DbError("성취기준은 과목 세특에서만 쓸 수 있습니다.")
        level = check_level(std.get("level"), g["level_scale"] or 5)
        if only and not level:
            raise db.DbError("성취기준만으로 만들 때는 성취수준을 골라 주세요.")
        return (standards_rule(std["text"], level, g["level_scale"] or 5, only),
                {"standards": True, "level": level, "basis": "standards_only" if only else "records+standards", "standards_text": std["text"][:20000]})

    def _basis_avoid(self, rec, gid, item, sno, n=3):
        """같은 담당에서 기준 자료만으로 만든 다른 학생의 최근 문장(겹치지 않게 AI에 함께 보냄). 학번·이름은 넣지 않는다.
        기준 자료로 만든 후보만 먼저 골라 최근 n개(일반 종합 후보가 많아도 가려지지 않게)."""
        rows = rec.d.q("SELECT text FROM results WHERE group_id=? AND item=? AND student_no<>? AND record_id IS NULL AND op='synth' "
                       "AND json_extract(meta, '$.basis') IN ('standards_only', 'outline_only') ORDER BY id DESC LIMIT ?",
                       (int(gid), item, str(sno), int(n)))
        return [r["text"] for r in rows]

    @safe
    def ai_standards_only(self, gid, item, sno, std, model_index=None):
        """기록이 없는 학생: 기준 자료만으로 후보를 만든다. 학번·이름은 보내지 않는다.
        세특 std={text, level}(성취기준·성취수준), 자율·진로·동아리 std={lines}(이 학생이 참여한 활동 개요 줄).
        같은 담당에서 이미 만든 다른 학생 문장 몇 개를 함께 보내 50% 이상 다르게 쓰게 한다."""
        self._editable()
        rec = self._rec()
        g, _ = rec.slot(gid, item)
        rec.require_open(gid, item, sno)
        rec.check_room(gid, item, sno)
        target = rec.ai_target(gid, item, sno)
        if item == "subject":
            rule, meta = self._std_rule(g, item, std, only=True)
        elif item in ("autonomy", "career", "club"):
            lines = [str(x).strip() for x in ((std or {}).get("lines") or []) if str(x).strip()]
            if not lines:
                raise db.DbError("이 학생이 참여한 활동을 하나 이상 골라 주세요.")
            rule = outline_rule(lines)
            meta = {"basis": "outline_only", "outline_lines": lines}
        else:
            raise db.DbError("기준 자료로 생성은 세특·자율·진로·동아리에서만 쓸 수 있습니다.")
        avoid = self._basis_avoid(rec, gid, item, sno)
        rule += avoid_rule(avoid)
        meta["avoid_count"] = len(avoid)
        cfg, model = self._model(model_index)
        pr = self._prompt("synth")
        key = ("slot", int(gid), item, str(sno))
        self._guard(key)
        try:
            what = "성취기준과 성취수준" if item == "subject" else "활동 개요"
            text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, prompts.build_system(pr["prompt"] + rule + prompts.SYNTH_RULE, pr["example"], target),
                                       f"(학생관찰기록 없음 — {what}으로만 작성)", cfg["privacy_block"], item=item)
            meta.update({"model": model, "op": "synth", "prompt_name": pr["name"], "prompt": pr["prompt"], "example": pr["example"], "target": target})
            nid, dropped = rec.add_result(gid, item, sno, "synth", text, self._xm(meta), cost)
            return self._ai_out({"id": nid, "dropped": dropped, "cost": cost})
        finally:
            self._release(key)

    @safe
    def basis_similarity(self, gid, item, snos=None):
        """기준 자료만으로 만든 학생별 최신 후보와, 다른 학생 후보와 표현이 얼마나 겹치는지(글자 3개 묶음 기준 참고값).
        반환: {학번: {sim, with, text, with_text}} — snos가 있으면 그 학생들만(비교 상대는 담당 전체)."""
        rec = self._rec()
        rows = rec.d.q("SELECT student_no, text FROM results WHERE group_id=? AND item=? AND record_id IS NULL AND op='synth' "
                       "AND json_extract(meta, '$.basis') IN ('standards_only', 'outline_only') ORDER BY id", (int(gid), item))
        latest = {r["student_no"]: r["text"] for r in rows}
        want = [str(x) for x in snos] if snos else list(latest)
        out = {}
        for a in want:
            if a not in latest:
                continue
            best, who = 0.0, ""
            for b, tb in latest.items():
                if b != a:
                    v = similarity(latest[a], tb)
                    if v > best:
                        best, who = v, b
            out[a] = {"sim": round(best, 3), "with": who, "text": latest[a], "with_text": latest.get(who, "")}
        return {"similar": out}

    # ---------- 활동 개요(자율·진로·동아리) ----------
    @safe
    def outline_get(self, gid, item):
        return Outlines(self._db()).get(gid, item)

    @safe
    def outline_tidy(self, gid, item, text, model_index=None):
        """활동 개요를 AI로 다듬기(저장하지 않음): 한 줄에 활동 하나, 맞춤법만. 없는 내용은 더하지 않게 하고,
        원문에 없던 낱말은 new_words로 알려 화면에서 확인하게 한다."""
        self._editable()
        Outlines(self._db())._check(gid, item)
        if not (text or "").strip():
            raise db.DbError("다듬을 내용이 없습니다.")
        cfg, model = self._model(model_index)
        key = ("outline", int(gid), item)
        self._guard(key)
        try:
            out, cost = self._call_ai(cfg["openrouter_key"].strip(), model, outline_tidy_prompt(), text[:20000], cfg["privacy_block"])
        finally:
            self._release(key)
        out = "\n".join(ln.rstrip() for ln in (out or "").replace("\r", "").split("\n") if ln.strip())
        return self._ai_out({"cost": cost, "text": out, "new_words": new_words(text, out)})

    @safe
    def outline_save(self, gid, item, text, source=None, year=None):
        self._editable(year)
        Outlines(self._db()).save(gid, item, text, source)
        return {}

    # ---------- 성취기준 ----------
    @safe
    def standards_overview(self):
        d = self._db()
        return {"subjects": Standards(d).overview(), "outlines": Outlines(d).overview()}

    @safe
    def standards_format(self, gid, text, use_ai=False, model_index=None):
        """성취기준 붙여넣기를 보기 좋게 정리(저장은 하지 않음). 원문 글자는 바꾸지 않고 줄 배치만 바꾼다.
        규칙으로 판단이 안 되는 줄이 있을 때만, use_ai=True면 AI에 줄 역할만 묻는다(글은 쓰지 않게)."""
        d = self._db()
        g = d.group(gid)
        if g["kind"] != "subject":
            raise db.DbError("성취기준은 과목에서만 씁니다.")
        lines = stdformat.split_lines(text)
        if not any(x.strip() for x in lines):
            raise db.DbError("정리할 내용이 없습니다. 성취기준을 먼저 붙여넣어 주세요.")
        roles = stdformat.classify(lines)
        unknown = roles.count("unknown")
        ai_used, cost, ai_headers, check = False, 0.0, [], []
        if unknown and use_ai:
            self._editable()
            cfg, model = self._model(model_index)
            key = ("stdformat", int(gid))
            self._guard(key)
            try:
                answer, cost = self._call_ai(cfg["openrouter_key"].strip(), model, stdformat.ai_prompt(), stdformat.ai_user(lines, roles), cfg["privacy_block"])
            finally:
                self._release(key)
            roles, ai_headers, check = stdformat.apply_ai(lines, roles, answer)
            ai_used = True
        out, three, headers, left = stdformat.build(lines, roles)
        missing = stdformat.verify(lines, roles, out)
        return {**(self._ai_out({"cost": cost}) if ai_used else {}), "text": out, "three_level": three,
                "headers": [lines[i].strip() for i in headers], "unknown": unknown, "unknown_left": left, "ai_used": ai_used,
                "ai_headers": [lines[i].strip() for i in ai_headers], "check": [lines[i].strip() for i in check],
                "missing": [lines[i].strip() for i in missing], "gaps": [ln for _, ln in stdformat.gaps(lines, roles)],
                "content_lines": sum(1 for r in roles if r not in (None, "header", "label"))}

    @safe
    def standards_fill_gaps(self, gid, text, model_index=None):
        """수식이 빠진 빈 곳만 AI로 채우거나 앞뒤를 잇는다(저장하지 않음). 원문 글자를 지우거나 바꾼 줄은 버린다."""
        self._editable()
        g = self._db().group(gid)
        if g["kind"] != "subject":
            raise db.DbError("성취기준은 과목에서만 씁니다.")
        gl = stdformat.gap_lines(text)
        if not gl:
            return {"text": text, "changed": [], "rejected": [], "gaps": 0}
        cfg, model = self._model(model_index)
        key = ("stdformat", int(gid))
        self._guard(key)
        try:
            answer, cost = self._call_ai(cfg["openrouter_key"].strip(), model, stdformat.fill_prompt(), stdformat.fill_user(gl[:200]), cfg["privacy_block"])
        finally:
            self._release(key)
        out, changed, rejected = stdformat.apply_fill(text, gl[:200], answer)
        return self._ai_out({"cost": cost, "text": out, "changed": changed, "rejected": rejected, "gaps": len(gl)})

    @safe
    def standards_get(self, gid):
        return Standards(self._db()).get(gid)

    @safe
    def standards_save(self, gid, text, source=None, year=None):
        self._editable(year)
        Standards(self._db()).save(gid, text, source)
        return {}

    @safe
    def standards_read_file(self, kind, drop=None):
        """PDF(글자 있는 문서) 또는 hwpx에서 글자를 읽어 돌려준다. 저장은 화면에서 확인 뒤."""
        types = ("PDF 파일 (*.pdf)",) if kind == "pdf" else ("한글 문서 (*.hwpx)",)
        res = self._open_dialog(types, drop)
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        text = read_pdf_text(path) if kind == "pdf" else read_hwpx_text(path)
        return {"text": text, "file": os.path.basename(path)}

    @safe
    def ai_polish_final(self, gid, item, sno, model_index=None):
        """최종안(또는 직접 쓴 글)을 다듬어 학생×항목 후보로."""
        self._editable()
        rec = self._rec()
        rec.slot(gid, item)
        rec.require_open(gid, item, sno)
        target = rec.ai_target(gid, item, sno)
        f = rec.final(gid, item, sno)
        if not (f and f["text"].strip()):
            raise db.DbError("다듬을 최종안이 없습니다.")
        rec.check_room(gid, item, sno)
        cfg, model = self._model(model_index)
        pr = self._prompt("polish")
        key = ("slot", int(gid), item, str(sno))
        self._guard(key)
        try:
            text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, prompts.build_system(pr["prompt"], pr["example"], target), f["text"], cfg["privacy_block"], item=item)
            meta = {"model": model, "op": "polish", "prompt_name": pr["name"], "prompt": pr["prompt"], "example": pr["example"], "target": target, "from": "final"}
            nid, dropped = rec.add_result(gid, item, sno, "polish", text, self._xm(meta), cost)
            return self._ai_out({"id": nid, "dropped": dropped, "cost": cost})
        finally:
            self._release(key)

    @safe
    def run_cost(self):
        return {"run_cost": self._run_cost}

    # ---------- 프롬프트 목록 ----------
    @safe
    def prompt_list(self):
        lib, cfg = self._library()
        picks = {k: prompts.pick(lib, cfg.get("prompt_pick"), k)["id"] for k in prompts.KINDS}
        return {"prompts": lib, "picks": picks, "kinds": prompts.KIND_NAMES,
                "defaults": {k: prompts.BUILTIN[k]["prompt"] for k in prompts.BUILTIN}}

    @safe
    def prompt_wizard_spec(self):
        from . import prompt_wizard

        return {"spec": prompt_wizard.default_spec(), "items": list(prompts.ITEM_NAMES.values()), "note": prompt_wizard.STEPS_NOTE}

    @safe
    def prompt_wizard_build(self, spec):
        from . import prompt_wizard

        return {"text": prompt_wizard.build(spec or {})}

    @safe
    def prompt_save(self, entry):
        """새로 만들기(id 없음) 또는 고치기. 기본 프롬프트는 이름을 바꾸지 않는다."""
        import uuid

        e = dict(entry or {})
        name = (e.get("name") or "").strip()[:60]
        if not name:
            raise db.DbError("프롬프트 이름을 적어 주세요.")
        lib, _ = self._library()
        pid = str(e.get("id") or "")
        if pid:
            cur = next((x for x in lib if x["id"] == pid), None)
            if not cur:
                raise db.DbError("프롬프트를 찾지 못했습니다.")
            if not cur["builtin"]:
                cur["name"] = name
            cur["prompt"] = str(e.get("prompt") or "")
            cur["example"] = str(e.get("example") or "")
        else:
            pid = "p" + uuid.uuid4().hex[:10]
            lib.append({"id": pid, "name": name, "prompt": str(e.get("prompt") or ""), "example": str(e.get("example") or ""), "builtin": False,
                        "made": str(e.get("made") or "")[:10], "tags": [str(t)[:40] for t in (e.get("tags") or []) if str(t).strip()][:30]})
        config.save({"prompt_lib": lib})
        return {"id": pid}

    def _mark_prompt_tag(self, pid, tag_name):
        """프롬프트를 쓴 태그 이름을 더한다(목록·불러오기 칸에 'OO에서 사용'으로 보임)."""
        if not pid or not tag_name:
            return
        lib, _ = self._library()
        cur = next((x for x in lib if x["id"] == str(pid)), None)
        if not cur or tag_name in (cur.get("tags") or []):
            return
        cur["tags"] = (cur.get("tags") or []) + [str(tag_name)[:40]]
        config.save({"prompt_lib": lib})

    @safe
    def prompt_mark_tag(self, pid, tag_name):
        self._mark_prompt_tag(pid, tag_name)
        return {}

    # ---------- 프롬프트 마법사(대화·양식): AI가 완성된 프롬프트를 쓴다 ----------
    COMPOSE_RULE = (
        "당신은 대한민국 고등학교 교사가 생활기록부 문장을 만들 때 AI에 줄 '프롬프트'를 정교하게 쓰는 전문가입니다.\n"
        "아래 [참고: 기본 프롬프트]의 구조와 말투(# 역할 → # 입력 자료 → # 생활기록부 작성 지침(## 소제목과 - 목록) → 틀린/옳은 예시 → # 업무 절차(번호 단계) → 최종 출력 형태)를 따라, "
        "주어진 재료를 모두 반영한 완성된 프롬프트 한 편을 씁니다.\n"
        "- 재료에 있는 요구는 빠짐없이 구체적인 규칙으로 바꿔 넣습니다. 서로 부딪히면 나중에 나온 요구를 따릅니다.\n"
        "- 재료에 없는 새 규칙은 기본 프롬프트에 있는 일반 원칙(관찰자 시점, 명사형 종결, 개인정보 쓰지 않기, 없는 사실 지어내지 않기, 머리말 없이 본문만) 외에는 더하지 않습니다.\n"
        "- 학생 이름·학번 같은 개인정보나 특정 학생의 사실을 프롬프트에 넣지 않습니다(예시 문장은 일반적인 표현으로 바꿉니다).\n"
        "- 출력은 완성된 프롬프트 본문만 씁니다. 설명·머리말·코드 블록 표시(```)를 붙이지 않습니다."
    )

    def _compose(self, material, model_index, extra_rule=""):
        from . import prompt_default
        cfg, model = self._model(model_index)
        system = self.COMPOSE_RULE + extra_rule + "\n\n[참고: 기본 프롬프트]\n<기본>\n" + prompt_default.DEFAULT_TEXT + "\n</기본>"
        text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, system, material, cfg["privacy_block"], extra=False)
        text = text.strip()
        if text.startswith("```"):
            text = text.strip("`").split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        return text, cost, model

    @safe
    def prompt_compose(self, chain, model_index=None):
        """대화 마법사 [프롬프트 제작]: 처음 지침과 이어서 한 요구들을 하나의 완성된 프롬프트로 합친다."""
        chain = norm_chain(chain)
        parts = self._chain_material(chain)
        parts += ["", "위 과정을 모두 반영해, 처음부터 이 결과가 바로 나오도록 하는 완성된 프롬프트 한 편을 쓰세요."]
        text, cost, model = self._compose("\n".join(parts), model_index)
        return self._ai_out({"text": text, "cost": cost, "model": model})

    @staticmethod
    def _chain_material(chain):
        """단계(처음 지침 + 이어서 한 요청)를 프롬프트 종합 재료 글로. v0.20부터 대화를 빼지 않고 모두 넣는다(학생 특이 요구는 스킬화가 분석)."""
        parts = ["[재료: 대화로 다듬은 과정]", "1) 처음 지침:", chain["steps"][0]["prompt"] or "(없음 — 빈 지침으로 대화를 시작함. 기본 프롬프트의 틀을 참고해 새로 짭니다)"]
        if chain["steps"][0]["example"]:
            parts += ["처음 지침의 예시:", chain["steps"][0]["example"]]
        if chain["steps"][0]["request"]:
            parts += [f"처음 추가 요청: {chain['steps'][0]['request']}"]
        for i, s in enumerate(chain["steps"][1:], 2):
            if s["prompt"]:
                parts += [f"{i}) 지침을 이렇게 바꿈:", s["prompt"]]
            if s["request"]:
                parts += [f"{i}) 결과를 보고 한 요구{'(원문을 함께 보며)' if s.get('with_src') else ''}: {s['request']}"]
        return parts

    @staticmethod
    def _chat_material(chain, turns):
        """스킬화 재료(v0.20): 실제 대화를 처음부터 차례대로 — 원문 → 결과1 → 요청2 → 결과2 … → 마지막 결과.
        원문·마지막 결과는 아래 <원문>·<목표 결과>를 가리킨다(같은 글을 두 번 보내지 않음). 중간 결과가 없으면(예전 후보) None."""
        steps = chain["steps"]
        if not isinstance(turns, list) or len(turns) != len(steps) - 1 or len(steps) < 2:
            return None
        parts = ["[재료: 실제 대화(처음부터 차례대로)]", "처음 지침:", steps[0]["prompt"] or "(없음 — 빈 지침으로 대화를 시작함. 기본 프롬프트의 틀을 참고해 새로 짭니다)"]
        if steps[0]["example"]:
            parts += ["처음 지침의 예시:", steps[0]["example"]]
        if steps[0]["request"]:
            parts += [f"[1] 교사 요청: {steps[0]['request']}"]
        parts += ["", "[1] 교사가 보낸 글: (아래 <원문>)", f"[1] AI 결과:\n{str(turns[0])[:20000]}"]
        for i, st in enumerate(steps[1:], 1):
            if st["prompt"]:
                parts += [f"[{i + 1}] 교사가 지침을 이렇게 바꿈:", st["prompt"]]
            if st["request"]:
                parts += [f"[{i + 1}] 교사 요청: {st['request']}"]
            parts += [f"[{i + 1}] AI 결과: (아래 <목표 결과>)" if i == len(steps) - 1 else f"[{i + 1}] AI 결과:\n{str(turns[i])[:20000]}"]
        return parts

    # ---------- 스킬화: 이어 고친 단계를 한 프롬프트로 종합하고, 같은 원문으로 다시 돌려 결과가 비슷한지 검증 ----------
    SKILL_RULE = (
        "[목표] 교사가 한 학생의 <원문>으로 AI와 대화하며 결과를 다듬어 <목표 결과>를 얻었습니다. 이 대화 전체를 분석해, <원문>에 '한 번' 적용하면 <목표 결과>와 같은 결과"
        "(다루는 내용의 범위, 문체와 종결 방식, 문장 구성, 문단 구성, 길이)가 나오는 완성 프롬프트를 쓰세요. 이 프롬프트는 같은 태그의 다른 학생 기록에도 그대로 씁니다.\n\n"
        "[1단계 — 요청 분석] 대화 속 교사 요청(처음 추가 요청 포함)을 빠짐없이 하나씩 보고 셋 중 하나로 나눕니다.\n"
        "- 반영: 어느 학생에게나 통하는 요청(예: 더 짧게, 배운 점으로 끝내기, ~함 체로). 앞 결과에 기대는 말('더 짧게', '조금 더')은 <목표 결과>를 기준으로 절대 기준(약 몇 자, 몇 문장, 문단 수)으로 바꿉니다.\n"
        "- 일반화: 이 학생의 특정 내용을 가리키지만 그 뜻을 다른 학생에게도 같은 방식으로 적용할 수 있는 요청. 비슷한 방식의 일반 규칙으로 바꿉니다"
        "(예: '원문의 토론 내용도 넣어' → '원문에 토론·발표처럼 다른 사람과 주고받은 활동이 있으면 빠뜨리지 말고 넣는다').\n"
        "- 제외: 이 학생의 글에만 해당해 다른 학생에게 옮길 수 없는 요청(예: '세 번째 문장 빼', 특정 책 이름·수치 고치기). 규칙으로 만들지 않습니다.\n"
        "- 앞 요청을 뒤 요청이 뒤집었으면 마지막 요청을 따릅니다.\n\n"
        "[대원칙 — 절대 어기지 않음] 없는 사실을 지어내지 않는다. 항상 학생 자료에 적힌 내용을 바탕으로 쓴다. "
        "하지 않은 행위·활동·결과물(예: 실험을 하지 않았는데 '실험을 통해 탐구함', 쓴 글이 없는데 '소감문을 제출함')은 쓰지 않는다. "
        "적힌 사실을 다양한 표현으로 풍부하게 묘사·설명하고 드러난 태도·역량을 평가하는 꾸밈 문구는 허용한다.\n"
        "- 완성 프롬프트의 맨 앞(역할 바로 다음)에 이 대원칙을 그대로 넣고, 다른 어떤 규칙보다 우선한다고 적습니다.\n"
        "- 원문 내용에 기대는 규칙(진로·희망 분야, 한계·성찰, 직접 만든 문제, 시행착오, 발표·토론 등)은 모두 조건부로 씁니다: "
        "'원문에 그 내용이 있을 때만 쓰고, 없으면 그 부분을 쓰지 않는다(추측·일반론으로 채우지 않는다)'. 예: 진로 연결은 원문에 진로·관심 분야가 적혀 있을 때만, 적힌 만큼만.\n"
        "- 분량 규칙은 적힌 사실을 더 자세히 묘사·설명하고 평가 표현을 더해 채우게 하되, 하지 않은 행위를 더해 채우지는 않게 씁니다.\n"
        "- <목표 결과>의 평가 표현(예: '학문적 정직성', '인상적임', '탁월함')을 모든 학생에게 같은 문구로 쓰게 하는 규칙이나 예시는 넣지 않습니다. "
        "평가는 그 학생 자료에 드러난 행동에 맞춰 학생마다 다른 표현으로 쓰라고 적습니다.\n\n"
        "[2단계 — 프롬프트 쓰기] 처음 지침을 바탕으로, '반영'·'일반화' 규칙을 모두 녹여 단계를 거치지 않아도 같은 결과가 나오는 프롬프트 한 편을 씁니다.\n"
        "- 원문·목표 결과에 나온 이 학생만의 사실(활동 이름, 책 제목, 수치 등)을 규칙이나 예시로 넣지 않습니다.\n"
        "- <목표 결과>나 <원문>의 문장·구절을 프롬프트에 옮겨 적지 않습니다(틀린/옳은 예시도 이 학생의 활동이 아닌 다른 일반 활동으로 새로 만듭니다).\n\n"
        "[출력 형식] 아래 두 부분만 이 순서로 씁니다(다른 설명 없이).\n"
        "<요청 분석>\n- 요청: (교사 요청 그대로) | 분류: 반영 또는 일반화 또는 제외 | 규칙: (프롬프트에 넣은 규칙, 제외면 제외한 이유)\n(요청마다 한 줄)\n</요청 분석>\n"
        "<프롬프트>\n(완성 프롬프트 전체)\n</프롬프트>")
    JUDGE_RULE = (
        "[유사도 채점] 당신은 생활기록부 문장 두 편이 얼마나 비슷한지 채점합니다. <목표>와 <결과>를 비교해 아래 JSON 한 줄만 출력합니다(설명·코드 블록 없이).\n"
        '{"내용": 0~100, "문체": 0~100, "차이": "점수를 깎은 이유를 짧게(여러 개면 ; 로 구분, 없으면 빈 글)"}\n'
        "- 내용: 목표에 있는 사실·활동·평가가 결과에도 있는지, 목표에 없는 내용이 더해졌는지. 빠지거나 더해진 것이 없으면 100.\n"
        "- 문체: 시점, 종결 방식(~함, ~임 등), 문장 길이와 구성, 문단 구성, 어조가 같은 사람이 쓴 것 같은지.\n"
        "- 단어나 표현이 달라도 뜻과 문체가 같으면 깎지 않습니다. 길이는 따로 재므로 채점하지 않습니다.")

    def _skill_ctx(self, cid, year):
        tw = self._tw(year)
        x = tw.cand(cid)
        if x["kind"] != "trial" or x["status"] != "ok":
            raise db.DbError("시험 후보만 스킬화할 수 있습니다.")
        r = tw.record_info(x["record_id"])
        chain = x["chain"]
        if chain["src"] == "current" and (x["record_ver"] or 0) != (r.get("content_ver") or 0):
            raise db.DbError("이 후보를 만든 뒤 기록 내용이 바뀌어 같은 원문으로 검증할 수 없습니다. 처음 원문으로 다시 시험해 주세요.")
        src = tw.source_text(r, chain["src"])
        if not src.strip():
            raise db.DbError("원문이 비어 있습니다.")
        final = x["edited"] if x["edited"] is not None else x["text"]
        example = effective(chain, len(chain["steps"]) - 1)[1]
        return tw, x, chain, src, final, [], example

    @safe
    def tag_skill_compose(self, cid, prev=None, model_index=None, year=None):
        """스킬화 한 번: 단계 + 원문 + 목표 결과로 완성 프롬프트를 쓴다. prev(지난 시도 {prompt, out, diff})가 있으면 그 차이를 고친다."""
        _, x, chain, src, final, picks, example = self._skill_ctx(cid, year)
        return self._skill_compose(chain, src, final, picks, example, prev, model_index, (x.get("meta") or {}).get("turns"))

    @staticmethod
    def _free_ctx(chain, src, final):
        """붙여넣은 글 대화의 스킬화 재료(저장된 후보 없이 화면에서 받은 대화)."""
        chain = norm_chain(chain)
        src, final = str(src or "").strip()[:20000], str(final or "").strip()[:20000]
        if not src or not final:
            raise db.DbError("원문과 결과가 있어야 스킬화할 수 있습니다.")
        return chain, src, final, [], effective(chain, len(chain["steps"]) - 1)[1]

    @safe
    def skill_compose_free(self, chain, src, final, prev=None, model_index=None, turns=None):
        """대화 마법사(붙여넣은 글)의 [🧪 대화 내용 스킬화]: 태그 기록 대신 화면의 원문·대화·결과로 같은 스킬화를 한다."""
        chain, src, final, picks, example = self._free_ctx(chain, src, final)
        return self._skill_compose(chain, src, final, picks, example, prev, model_index, turns)

    @safe
    def skill_check_free(self, chain, src, final, prompt, example="", model_index=None, excluded=None):
        chain, src, final, _p, _ex = self._free_ctx(chain, src, final)
        return self._skill_check(chain, src, final, excluded, prompt, example, model_index)

    def _skill_compose(self, chain, src, final, picks, example, prev, model_index, turns=None):
        parts = [self.SKILL_RULE, ""] + (self._chat_material(chain, turns) or self._chain_material(chain))
        if example:
            parts += ["(예시는 프롬프트와 따로 함께 쓰이므로 프롬프트 안에 옮겨 적지 않습니다.)"]
        parts += ["", f"<원문>\n{src}\n</원문>", "", f"<목표 결과>(약 {len(final)}자)\n{final}\n</목표 결과>"]
        if prev and str((prev or {}).get("prompt") or "").strip():
            parts += ["", "[지난 시도] 아래 프롬프트로 원문을 변환했더니 목표 결과와 달랐습니다. 차이가 없어지도록 프롬프트를 고쳐 처음부터 다시 쓰세요.",
                      f"<지난 프롬프트>\n{str(prev['prompt'])[:20000]}\n</지난 프롬프트>",
                      f"<지난 결과>\n{str(prev.get('out') or '')[:20000]}\n</지난 결과>", f"<차이>\n{str(prev.get('diff') or '')[:2000]}\n</차이>"]
        parts += ["", "[출력 형식 — 다시 확인] 먼저 <요청 분석>…</요청 분석>(요청마다 한 줄: 요청 | 분류 | 규칙), 이어서 <프롬프트>…</프롬프트>. 두 부분 모두 반드시 씁니다."]
        text, cost, model = self._compose("\n".join(parts), model_index, self.SKILL_COMPOSE_EXTRA)
        prompt, analysis = self._skill_parse(text)
        if not prompt:
            raise openrouter.LlmError("AI가 프롬프트를 쓰지 않았습니다. 다시 시도해 주세요.")
        reqs = [s["request"] for s in chain["steps"] if s["request"]]
        missing = self._unanalyzed(reqs, analysis)
        if missing:  # 분석이 빠졌거나 일부만 왔으면 빠진 요청만 한 번 더(짧은 호출)
            try:
                more, c2 = self._skill_analyze(missing, prompt, model_index)
                cost += c2
                analysis = analysis + more
            except (openrouter.LlmError, db.DbError):
                pass
            for r in self._unanalyzed(reqs, analysis):  # 그래도 빠진 요청은 '미분석'으로 남겨 알린다
                analysis.append({"req": r[:300], "kind": "미분석", "rule": "AI가 분석하지 못했습니다. 프롬프트에 반영됐는지 직접 확인하세요."})
        excluded = [a["req"] for a in analysis if a["kind"] == "제외"]
        return self._ai_out({"prompt": prompt, "example": example, "analysis": analysis, "excluded": excluded,
                             "cost": cost, "model": model, "copied": _copied(prompt, [src, final])})

    def _skill_analyze(self, reqs, prompt, model_index):
        """스킬화 답에 요청 분석이 빠졌을 때: 대화 속 요청을 완성 프롬프트와 견줘 반영·일반화·제외로 나눈다."""
        cfg, model = self._model(model_index)
        system = ("교사가 AI와 대화하며 한 요청들을, 그 대화를 정리해 만든 완성 프롬프트와 견줘 분류합니다. 요청마다 한 줄만 씁니다(설명 없이).\n"
                  "형식: - 요청: (요청 그대로) | 분류: 반영 또는 일반화 또는 제외 | 규칙: (프롬프트에 들어간 규칙, 제외면 제외한 이유)\n"
                  "- 반영: 어느 학생에게나 통하는 요청. 일반화: 이 학생 내용을 가리키지만 비슷한 방식의 일반 규칙으로 바꾼 것. 제외: 이 학생 글에만 해당해 규칙으로 만들지 않은 것.\n"
                  "- 맨 앞에 <요청 분석>, 맨 끝에 </요청 분석>을 붙입니다.")
        user = "<요청들>\n" + "\n".join(f"- {r}" for r in reqs) + "\n</요청들>\n\n<완성 프롬프트>\n" + prompt[:20000] + "\n</완성 프롬프트>"
        text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, system, user, cfg["privacy_block"], extra=False, temperature=0)
        return self._skill_parse("<프롬프트>x</프롬프트>" + text)[1], cost

    SKILL_COMPOSE_EXTRA = ("\n\n[이번 작업(스킬화)의 예외]\n- 재료의 [1단계 — 요청 분석]에서 '제외'로 나눈 요청은 규칙으로 만들지 않습니다(위의 '빠짐없이 규칙으로'보다 우선).\n"
                           "- 출력은 재료의 [출력 형식]대로 <요청 분석>과 <프롬프트> 두 부분을 씁니다(위의 '프롬프트 본문만'보다 우선).")

    @staticmethod
    def _unanalyzed(reqs, analysis):
        """분석표에 없는 요청(한 요청을 여러 줄로 나눴거나 줄였을 수 있어 글이 서로 들어 있으면 분석한 것으로 본다)."""
        norm = lambda t: "".join(str(t or "").split())  # noqa: E731
        got = [norm(a["req"]) for a in analysis if a.get("req")]
        return [r for r in reqs if not any(g and (g in norm(r) or norm(r) in g) for g in got)]

    @staticmethod
    def _skill_parse(text):
        """스킬화 답 → (프롬프트, 요청 분석 [{req, kind, rule}]). 형식을 안 지켰으면 글 전체를 프롬프트로."""
        import re as _re
        t = text or ""
        m = _re.search(r"<프롬프트>\s*(.*?)\s*(?:</프롬프트>|$)", t, _re.S)
        prompt = (m.group(1) if m else _re.sub(r"<요청 분석>.*?</요청 분석>", "", t, flags=_re.S)).strip()
        if prompt.startswith("```"):
            prompt = prompt.strip("`").split("\n", 1)[-1].rsplit("```", 1)[0].strip()
        rows = []
        a = _re.search(r"<요청 분석>(.*?)</요청 분석>", t, _re.S)
        for line in (a.group(1).splitlines() if a else []):
            line = line.strip().lstrip("-•* ").strip()
            if not line or "|" not in line:
                continue
            cells = {}
            for part in line.split("|"):
                k, _, v = part.partition(":")
                cells[k.strip()] = v.strip()
            kind = next((x for x in ("반영", "일반화", "제외") if x in cells.get("분류", "")), "")
            req = cells.get("요청", "")
            if req and kind:
                rows.append({"req": req[:300], "kind": kind, "rule": cells.get("규칙", "")[:500]})
        return prompt, rows[:30]

    @staticmethod
    def _judge_parse(text):
        import re as _re
        m = _re.search(r"\{.*\}", text or "", _re.S)
        try:
            d = json.loads(m.group(0)) if m else None
        except ValueError:
            d = None
        if not isinstance(d, dict):
            raise openrouter.LlmError("AI 채점 결과를 읽지 못했습니다. 다시 시도해 주세요.")

        def num(*keys):
            for k in keys:
                if k in d:
                    try:
                        return max(0, min(100, float(d[k])))
                    except (TypeError, ValueError):
                        pass
            raise openrouter.LlmError("AI 채점 결과를 읽지 못했습니다. 다시 시도해 주세요.")
        return num("내용", "content"), num("문체", "style"), str(d.get("차이") or d.get("diff") or "").strip()[:1000]

    @safe
    def tag_skill_check(self, cid, prompt, example="", model_index=None, year=None, excluded=None):
        """검증 한 번: 스킬화한 프롬프트로 같은 원문을 한 번에 변환하고, 확정할 결과와 AI로 비교 채점한다(내용 50·문체 30·길이 20)."""
        _, x, chain, src, final, _p, _ex = self._skill_ctx(cid, year)
        return self._skill_check(chain, src, final, excluded, prompt, example, model_index)

    def _skill_check(self, chain, src, final, picks, prompt, example, model_index):
        prompt = str(prompt or "").strip()
        if not prompt:
            raise db.DbError("프롬프트가 비어 있습니다.")
        cfg, model = self._model(model_index)
        key = cfg["openrouter_key"].strip()
        one = norm_chain({"src": chain["src"], "steps": [{"prompt": prompt, "example": str(example or "")}]})
        out, c1 = self._call_ai(key, model, step_system(one, 0), src, cfg["privacy_block"], extra=False, temperature=TAG_TEMP)
        picks = [str(x)[:300] for x in (picks or []) if str(x).strip()][:30]  # 스킬화가 '제외'로 나눈 이 학생만의 요청
        judge = self.JUDGE_RULE + (("\n- 다음 요청은 이 학생에게만 맞아 프롬프트에서 뺐습니다. 이 요청 때문에 생긴 차이(빠지거나 남은 내용)는 깎지 않습니다: " + " / ".join(picks)) if picks else "")
        jt, c2 = self._call_ai(key, model, judge, f"<목표>\n{final}\n</목표>\n\n<결과>\n{out}\n</결과>", cfg["privacy_block"], extra=False, temperature=0)
        content, style, diff = self._judge_parse(jt)
        a, b = len(final.strip()), len(out.strip())
        length = round(100 * min(a, b) / max(a, b, 1))
        if picks:  # 제외한 요청(문장 빼기 등)은 길이도 바꾸므로 길이는 채점하지 않고 내용·문체만(5:3 비율 그대로)
            score = round(content * 0.625 + style * 0.375)
        else:
            score = round(content * 0.5 + style * 0.3 + length * 0.2)
        return self._ai_out({"text": out, "score": score, "content": round(content), "style": round(style), "length": length, "length_scored": not picks,
                             "diff": diff, "cost": c1 + c2, "model": model})

    @safe
    def tag_confirm_skill(self, cid, prompt, example="", skill=None, save_name="", year=None):
        """스킬화한 프롬프트로 확정: 후보는 그 기록에 반영하고, 이 태그 설정은 그 프롬프트 1단계가 된다. save_name이면 프롬프트 목록에도 저장."""
        self._editable(year)
        tw = self._tw(year)
        x = tw.cand(cid)
        prompt = str(prompt or "").strip()
        if not prompt:
            raise db.DbError("프롬프트가 비어 있습니다.")
        w = tw.work(x["work_id"])
        pid = None
        if str(save_name or "").strip():
            s = self.prompt_save({"name": str(save_name).strip(), "prompt": prompt, "example": str(example or ""), "made": "스킬화", "tags": [w["tag_name"]]})
            if not s.get("ok"):
                raise db.DbError(s.get("error") or "프롬프트 목록에 저장하지 못했습니다.")
            pid = s["id"]
        sk = skill if isinstance(skill, dict) else {}
        info = {"scores": [int(v) for v in (sk.get("scores") or []) if isinstance(v, (int, float))][:4], "tries": int(sk.get("tries") or 0),
                "lib_id": pid, "from_chain": x["chain"]}
        # v0.19: 설정 확정만(시험한 기록의 확정은 결과 묶음에서 따로)
        out = tw.confirm(cid, False, chain={"src": x["chain"]["src"], "steps": [{"prompt": prompt, "example": str(example or "")}]}, extra={"skill": info})
        return {**out, "lib_id": pid}

    @safe
    def prompt_form_ai(self, spec, model_index=None):
        """양식 마법사: 칸 내용으로 조립한 글을 기본 프롬프트를 참고해 AI가 정교하게 다시 쓴다."""
        from . import prompt_wizard
        assembled = prompt_wizard.build(spec or {})
        material = "[재료: 교사가 양식 칸을 채워 조립한 프롬프트]\n<조립본>\n" + assembled + "\n</조립본>\n\n" \
                   "조립본의 모든 규칙·예시·출력 형태를 그대로 살리면서, 문장을 다듬고 빠진 연결을 채워 정교한 프롬프트로 다시 쓰세요."
        text, cost, model = self._compose(material, model_index)
        return self._ai_out({"assembled": assembled, "text": text, "cost": cost, "model": model})

    @safe
    def prompt_chat_free(self, chain, text, model_index=None, orig=None, turns=None):
        """대화 마법사(붙여넣은 글): 저장하지 않고 마지막 단계를 실행한다(첫 단계면 붙여넣은 글).
        이어 가기는 대화 누적: orig(처음 붙여넣은 글) → 결과1 → 요청2 … turns: 앞 단계 결과들(없으면 text=앞 결과 하나로)."""
        chain = norm_chain(chain)
        src = str(text or "").strip()
        if not src:
            raise db.DbError("보낼 글이 비어 있습니다.")
        cfg, model = self._model(model_index)
        last = len(chain["steps"]) - 1
        if last:
            outs = [str(x)[:20000] for x in turns] if isinstance(turns, list) and len(turns) == last else [src[:20000]]
            sysm, hist, user = chat_messages(chain, (str(orig or "").strip() or src)[:20000], outs)
        else:
            sysm, hist, user = step_system(chain, 0), [], src[:20000]
        out, cost = self._call_ai(cfg["openrouter_key"].strip(), model, sysm, user, cfg["privacy_block"], extra=False,
                                  temperature=TAG_TEMP, history=hist)
        return self._ai_out({"text": out, "cost": cost, "model": model})

    @safe
    def prompt_delete(self, pid):
        lib, cfg = self._library()
        if pid in prompts.BUILTIN:
            raise db.DbError("기본 프롬프트는 지울 수 없습니다. [기본값으로 되돌리기]를 쓰세요.")
        if not any(x["id"] == pid for x in lib):
            raise db.DbError("프롬프트를 찾지 못했습니다.")
        picks = {k: v for k, v in (cfg.get("prompt_pick") or {}).items() if v != pid}
        config.save({"prompt_lib": [x for x in lib if x["id"] != pid], "prompt_pick": picks})
        return {}

    @safe
    def prompt_reset(self, pid):
        if pid not in prompts.BUILTIN:
            raise db.DbError("기본 프롬프트만 되돌릴 수 있습니다.")
        lib, _ = self._library()
        for x in lib:
            if x["id"] == pid:
                x.update(prompt=prompts.BUILTIN[pid]["prompt"], example=prompts.BUILTIN[pid]["example"])
        config.save({"prompt_lib": lib})
        return {}

    # ---------- 이미 쓴 생기부 일괄 넣기 ----------
    @safe
    def existing_parse(self, gid, item, text=None, from_xlsx=False, token=None, sheet=None, drop=None):
        """이미 쓴 생기부: 붙여넣은 글 또는 xlsx를 읽고 열을 알아본다(NEIS 업로드 형식 포함).
        시트가 여러 개면 {sheets, token}을 돌려주고, 고른 시트를 token·sheet로 다시 부른다."""
        d = self._db()
        Records(d).slot(gid, item)
        if from_xlsx:
            raw, pick = self._read_xlsx(token, sheet, drop)
            if pick or raw is None:
                return pick or {"ok": False, "cancelled": True}
        else:
            raw = roster.parse_text(text or "", delim="\t")
        if not raw:
            raise db.DbError("내용이 없습니다. 엑셀에서 이름과 생기부 내용 칸을 함께 복사해 주세요.")
        return {"raw": raw, **existing.detect(raw)}

    @safe
    def existing_build(self, gid, item, raw, header, columns):
        """이름을 기준으로 학생과 연결한다. 학번·반/번호는 확인용."""
        d = self._db()
        rec = Records(d)
        rec.slot(gid, item)
        members = d.members(gid)
        rows = existing.build(raw, bool(header), columns or {}, members, config.load()["current_year"])
        out_members = [{"student_no": m["student_no"], "name": m["name"], "grade": m["grade"], "class_no": m["class_no"],
                        "number": m["number"], "active": bool(m["active"]), "closed": rec.is_closed(gid, item, m["student_no"])} for m in members]
        return {"rows": rows, "members": out_members}

    @safe
    def existing_apply(self, gid, item, rows, kind="existing", req_id=None):
        """rows: [{student_no, content, title?, date?}] — 화면에서 확정한 줄만.
        kind='existing': 학생당 한 줄. kind='record': 학생관찰기록(한 학생 여러 줄 허용).
        req_id: 같은 요청이 두 번 와도(연속 클릭) 한 번만 넣는다."""
        self._editable()
        done = self._req_done(req_id)
        if done:
            return done
        kind = "record" if kind == "record" else "existing"
        d = self._db()
        rec = Records(d)
        rec.slot(gid, item)
        members = {m["student_no"]: m for m in d.members(gid)}
        seen, clean = set(), []
        for r in rows or []:
            sno, content = str(r.get("student_no") or ""), (r.get("content") or "").strip()
            m = members.get(sno)
            if not m:
                raise db.DbError(f"이 담당 명렬에 없는 학생이 있습니다({sno or '학생 없음'}).")
            if not m["active"]:
                raise db.DbError(f"{m['name']}: 비활성 학생에게는 넣을 수 없습니다.")
            if not content:
                raise db.DbError(f"{m['name']}: 내용이 비어 있습니다.")
            if kind == "existing" and sno in seen:
                raise db.DbError(f"{m['name']} 학생이 두 줄에 있습니다. 한 줄만 남겨 주세요.")
            seen.add(sno)
            clean.append({"student_no": sno, "content": content, "title": str(r.get("title") or ""),
                          "date": existing.norm_date(str(r.get("date") or ""))})
        if not clean:
            raise db.DbError("넣을 줄이 없습니다.")
        return self._req_save(req_id, {"count": self._rec().add_existing_bulk(gid, item, clean, kind), "students": len(seen)})

    def _req_done(self, req_id):
        """이미 끝낸 요청이면 그 결과(같은 버튼을 두 번 눌러도 한 번만)."""
        if not req_id:
            return None
        with self._ai_lock:
            return dict(getattr(self, "_reqs", {}).get(str(req_id)) or {}) or None

    def _req_save(self, req_id, result):
        if req_id:
            with self._ai_lock:
                reqs = getattr(self, "_reqs", None)
                if reqs is None:
                    reqs = self._reqs = {}
                reqs[str(req_id)] = {**result, "repeated": True}
                while len(reqs) > 50:
                    reqs.pop(next(iter(reqs)))
        return result

    @safe
    def finals_bulk_view(self, gid, item):
        """기존 완성문 → 최종안 일괄 보내기 확인 표."""
        return {"students": self._rec().finals_bulk_view(gid, item)}

    @safe
    def finals_from_existing(self, gid, item, picks, req_id=None):
        self._editable()
        done = self._req_done(req_id)
        if done:
            return done
        if not picks:
            raise db.DbError("보낼 학생이 없습니다.")
        n, undo = self._rec().finals_from_existing(gid, item, picks)
        self._finals_undo = {"year": config.load()["current_year"], "gid": gid, "item": item, "undo": undo}
        return self._req_save(req_id, {"count": n})

    @safe
    def finals_bulk_undo(self):
        """바로 앞의 '기존 완성문 → 최종안 일괄'을 되돌린다(그 뒤에 고치거나 마감한 학생은 그대로)."""
        self._editable()
        u = getattr(self, "_finals_undo", None)
        if not u or u["year"] != config.load()["current_year"]:
            raise db.DbError("되돌릴 일괄 보내기가 없습니다.")
        try:
            done, skipped = self._rec().undo_finals(u["gid"], u["item"], u["undo"])
        finally:
            self._finals_undo = None
        return {"count": done, "skipped": len(skipped)}

    # ---------- 자동 고치기(검토·내보내기) ----------
    @safe
    def finals_tidy_view(self, gid, item):
        return {"students": self._rec().finals_tidy_view(gid, item)}

    @safe
    def finals_tidy(self, gid, item, picks, req_id=None):
        self._editable()
        done = self._req_done(req_id)
        if done:
            return done
        if not picks:
            raise db.DbError("고칠 학생이 없습니다.")
        n, undo = self._rec().finals_tidy(gid, item, picks)
        self._tidy_undo = {"year": config.load()["current_year"], "gid": gid, "item": item, "undo": undo}
        return self._req_save(req_id, {"count": n})

    @safe
    def finals_tidy_undo(self):
        """바로 앞의 자동 고치기를 되돌린다(그 뒤에 고친 학생은 그대로)."""
        self._editable()
        u = getattr(self, "_tidy_undo", None)
        if not u or u["year"] != config.load()["current_year"]:
            raise db.DbError("되돌릴 자동 고치기가 없습니다.")
        try:
            done, skipped = self._rec().undo_tidy(u["gid"], u["item"], u["undo"])
        finally:
            self._tidy_undo = None
        return {"count": done, "skipped": len(skipped)}

    # ---------- 자료 Inbox ----------
    def _ib(self) -> Inbox:
        return Inbox(self._db())

    @safe
    def inbox_list(self):
        return {"batches": self._ib().batches()}

    @safe
    def inbox_create(self, title, gid, item):
        self._editable()
        return {"id": self._ib().create(title, gid, item)}

    @safe
    def inbox_update(self, bid, data):
        self._editable()
        self._ib().update(bid, data or {})
        return {}

    @safe
    def inbox_delete(self, bid):
        self._editable()
        self._ib().delete(bid)
        return {}

    @safe
    def inbox_source_text(self, bid, text):
        self._editable()
        raw = roster.parse_text(text or "", delim="\t")
        if not raw:
            raise db.DbError("붙여넣은 내용이 없습니다. 엑셀에서 칸을 드래그해 복사한 뒤 붙여넣어 주세요.")
        return {"opts": self._ib().set_source(bid, raw, "paste"), "raw": raw}

    @safe
    def inbox_source_xlsx(self, bid, token=None, sheet=None, drop=None):
        self._editable()
        raw, pick = self._read_xlsx(token, sheet, drop)
        if pick or raw is None:
            return pick or {"ok": False, "cancelled": True}
        if not raw:
            raise db.DbError("고른 시트에 내용이 없습니다.")
        name = os.path.basename(self._last_xlsx)
        label = name + (f" › {sheet}" if sheet else "")
        from . import nuga
        if nuga.is_nuga(raw):  # 나이스 행동특성 누가기록: 깨끗한 표로 바꿔 읽고 해석 설정을 정해 둔다
            g = self._db().group(self._ib().batch(bid)["group_id"]) or {}
            home = g.get("kind") == "homeroom"
            table, info = nuga.convert(nuga.read_xlsx(self._last_xlsx, sheet), g.get("grade") if home else None, g.get("class_no") if home else None)
            if len(table) < 2:
                raise db.DbError("행동특성 누가기록에서 읽을 기록이 없습니다(내용이 모두 비어 있음).")
            preset = {"structure": "multi", "orient": "rows", "header": True, "roles": dict(nuga.ROLES), "neis": False,
                      "nuga": info, "sens": list(nuga.CAT_KEYS)}
            return {"opts": self._ib().set_source(bid, table, "xlsx", label, preset), "raw": table}
        return {"opts": self._ib().set_source(bid, raw, "xlsx", label), "raw": raw}

    def _read_xlsx(self, token, sheet, drop=None):
        """파일 하나 고르기 → (rows, None) / 시트가 여럿이면 (None, 고르기 정보) / 취소면 (None, None)."""
        if token:
            path = self._xlsx_path(token)
        else:
            res = self._open_dialog(TABLE_TYPES, drop)
            if not res:
                return None, None
            path = res[0] if isinstance(res, (list, tuple)) else res
        self._last_xlsx = path
        if roster.is_csv(path):
            try:
                return roster.parse_csv(path), None
            except Exception as e:
                raise db.DbError(str(e) if isinstance(e, ValueError) and "인코딩" in str(e) else "csv 파일을 읽지 못했습니다.")
        try:
            if token:
                return roster.parse_xlsx(path, sheet), None
            return self._xlsx_pick(path)
        except Exception:
            raise db.DbError("xlsx 파일을 열지 못했습니다. Excel에서 열려 있으면 닫고 다시 시도해 주세요.")

    # ----- 스캔 PDF -----
    @safe
    def clova_ready(self):
        """스캔 PDF를 읽을 수 있는지: CLOVA 키, OpenRouter 키(AI 단독·하이브리드)."""
        cfg = config.load()
        missing = [label for k, label in (("clova_secret", "CLOVA Secret Key"), ("clova_url", "CLOVA Invoke URL")) if not cfg[k].strip()]
        has_or = bool(cfg["openrouter_key"].strip())
        return {"ready": not missing or has_or, "clova": not missing, "openrouter": has_or, "missing": missing,
                "ai_model": cfg["ocr_ai_model"], "ai_model_label": ocr_vision.model_label(cfg["ocr_ai_model"]),
                "gemini_model": cfg["ocr_gemini_model"], "gemini_model_label": ocr_vision.model_label(cfg["ocr_gemini_model"]),
                "vision_models": {"qwen": ocr_vision.MODELS, "gemini": ocr_vision.GEMINI_MODELS},
                "mask": cfg["ocr_mask"], "consent": cfg["ocr_ai_consent"]}

    @safe
    def inbox_scan_pick(self, bid, drop=None):
        self._editable()
        res = self._open_dialog(("PDF 파일 (*.pdf)",), drop)
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        if os.path.getsize(path) > ocr.MAX_FILE_BYTES:
            raise db.DbError("파일 크기가 50MB를 넘습니다. PDF를 나눠서 가져와 주세요.")
        return {"scan": self._ib().scan_set(bid, path, os.path.basename(path))}

    @safe
    def inbox_scan_mask_preview(self, bid, mask):
        """AI에 보낼 첫 쪽 그림(머리글 가림) 미리보기. 이 PC 안에서만."""
        png = ocr_vision.render_png(scan.pdf_path(self._db().year, bid), 0, float(mask or 0), width=700)
        return {"src": "data:image/png;base64," + base64.b64encode(png).decode("ascii")}

    @safe
    def inbox_scan_ocr(self, bid, per, mode="clova", opts=None):
        """백그라운드로 OCR. mode: 엔진 목록 1~2개(clova·qwen·gemini, 앞이 기본 — v1.1.10) 또는 예전 이름 clova|ai|hybrid.
        이미 읽은 엔진·쪽은 다시 부르지 않는다(남은·실패한 쪽만). 받는 즉시 저장하므로 중지해도 받은 쪽은 남는다.
        진행은 ocr_progress(engine) / ocr_done / ocr_error / ocr_stopped 이벤트."""
        from . import ocr_compare as OC
        self._editable()
        opts = opts or {}
        if isinstance(mode, (list, tuple)):
            if not mode or len(mode) > 2 or len(set(mode)) != len(mode) or any(e not in OC.ENGINES for e in mode):
                raise db.DbError("읽을 엔진은 한 개나 두 개를 고르세요.")
            es = list(mode)
        else:
            es = OC.engines_of({"mode": mode if mode in ("clova", "ai", "hybrid") else "clova"})
        vis = [e for e in es if e != "clova"]
        cfg = config.load()
        need_c = "clova" in es
        if need_c and not (cfg["clova_url"].strip() and cfg["clova_secret"].strip()):
            raise db.DbError("CLOVA OCR 키가 없습니다. 설정 > 연결·모델에서 Secret Key와 Invoke URL을 넣어 주세요.")
        if vis and not cfg["openrouter_key"].strip():
            raise db.DbError("OpenRouter API 키가 없습니다. 설정 > 연결·모델에서 넣어 주세요.")
        ib = self._ib()
        b0 = ib.batch(bid)
        b = ib._editable_batch(bid)
        if not (b["meta"].get("scan") or {}).get("pages"):
            raise db.DbError("먼저 스캔 PDF를 고르세요.")
        try:
            mask = float(opts.get("mask", cfg["ocr_mask"]) or 0)
        except (TypeError, ValueError):
            mask = -1.0
        if not 0 <= mask <= 0.4:  # NaN도 여기서 걸림
            raise db.DbError("머리글 가림 비율이 올바르지 않습니다(0~40%).")
        # 실제로 쓸 가림 값(Codex 검토 1·3): 읽을 단을 바꾸면 그림 AI 결과가 지워져 요청한 값으로 새로 읽고,
        # 아니면 이미 보낸 쪽의 값(엔진 공통)을 그대로 쓴다 — scan_set_cols·scan_set_mode와 같은 순서·규칙으로 미리 계산해 동의를 검사
        sc0 = b0["meta"].get("scan") or {}
        lk = OC.locked_mask(sc0)  # 이 묶음에서 이미 보낸 가림 비율(읽을 단을 바꿔도 유지, 2차 검토 1)
        eff = lk if lk is not None else mask
        if vis and eff <= 0 and not cfg["ocr_ai_consent"]:
            raise db.DbError(f"머리글을 가리지 않은 그림(이름·학번 포함)을 {'·'.join(OC.LABEL[e] for e in vis)}에 보내려면 먼저 전송에 동의해 주세요.")
        models = {"qwen": cfg["ocr_ai_model"], "gemini": cfg["ocr_gemini_model"]}
        allowed = {"qwen": [m for m, _ in ocr_vision.MODELS], "gemini": [m for m, _ in ocr_vision.GEMINI_MODELS]}
        for e, m in ((opts.get("models") or {}) if isinstance(opts.get("models"), dict) else {}).items():
            if e in allowed and m in allowed[e]:
                models[e] = m  # 읽는 화면에서 이번에 고른 모델(v1.1.10). 이미 보낸 쪽이 있으면 처음 모델 그대로
        with self._ai_lock:
            self._check_running()
            st = ib.batch(bid).get("stage")
            if st not in (None, "", "import"):  # 매칭 확정이 먼저 끝났으면 OCR로 묶음을 다시 바꾸지 않음(3차 검토 2)
                raise db.DbError("이미 학생 매칭으로 넘어간 묶음입니다. 다시 읽으려면 [페이지 다시 묶기]로 돌아가 주세요.")
            if not self._busy.acquire(blocking=False):
                raise db.DbError("다른 작업이 진행 중입니다.")
            self._ocr_bid = int(bid)  # 작업권과 함께 등록 — 이때부터 이 묶음의 매칭 확정을 막음(2차 검토 2)
        try:
            if opts.get("cols") or opts.get("side"):  # 단 나누기·읽을 단 — 읽기 전에 정해 두면 받는 대로 그 배치로
                cur = b["meta"].get("scan") or {}
                ib.scan_set_cols(bid, opts.get("cols") or cur.get("cols") or "auto", opts.get("side") or cur.get("side") or "both")
            sc = ib.scan_set_mode(bid, es, per, mask if vis else None, {e: models[e] for e in vis})
        except Exception:
            self._ocr_bid = None
            self._busy.release()
            raise
        self._ocr_stop.clear()
        year = config.load()["current_year"]
        pdf = str(scan.pdf_path(year, bid))
        store_lock = threading.Lock()
        key = cfg["openrouter_key"].strip()
        plan = {}  # 그림 AI 엔진마다 {"model", "mask", "todo"}
        for e in vis:
            ai = sc.get(OC.VSLOT[e]) or {}
            plan[e] = {"model": ai.get("model") or models[e], "mask": float(ai.get("mask") or 0),
                       "todo": [i for i, x in enumerate(ai.get("pages") or []) if x is None or x.get("error")]}
        cl = sc.get("clova") or [None] * int(sc.get("pages") or 0)
        todo_c = [i for i, x in enumerate(cl) if x is None or x.get("fail")] if need_c else []
        do_c = bool(todo_c)

        def store(*a, **k):
            with store_lock:
                return Inbox(db.open_year(year)).scan_store(bid, *a, **k)

        errs = {}

        def run_clova():
            def prog(n, total_chunks, total_pages):
                self._emit({"type": "ocr_progress", "engine": "clova", "bid": int(bid), "done": n, "total": total_chunks, "pages": total_pages})
            try:
                # 남은·실패한 쪽만, 10쪽 묶음마다 받은 즉시 저장(중지·실패해도 앞서 받은 것은 남음)
                ocr.ocr_pdf_pages(pdf, cfg["clova_url"].strip(), cfg["clova_secret"].strip(), cfg["ocr_lang"], prog,
                                  self._ocr_stop.is_set, pages=todo_c, on_chunk=lambda got: store("clova", pages=got))
            except ocr.Stopped:
                errs["stopped"] = True
            except Exception as e:
                errs["clova"] = str(e)

        def keep_of(i):
            """읽을 단이 한쪽이면 그림 AI에도 그 단만 잘라 보낸다(자를 위치는 CLOVA가 찾은 경계, 없으면 가운데)."""
            from . import ocr_layout
            sc_now = Inbox(db.open_year(year)).batch(bid)["meta"].get("scan") or {}
            side = sc_now.get("side") or "both"
            if side == "both":
                return None
            cl_now = sc_now.get("clova") or []
            return (side, ocr_layout.cut_frac(cl_now[i] if i < len(cl_now) else None))

        def run_vision(eng):
            from concurrent.futures import ThreadPoolExecutor

            pl = plan[eng]
            fatal = {}
            done = [0]

            def save(i, res):
                for k in range(2):  # 받는 즉시 저장 — 한 번 실패하면 받은 답으로 한 번 더(다시 요청해 비용이 들지 않게)
                    try:
                        store(eng, ai_page=(i, res))
                        return
                    except Exception as e:  # 저장 실패를 '완료'로 숨기지 않음(2차 검토 3)
                        if k:
                            updater.log(f"OCR 결과 저장 실패({OC.LABEL[eng]} {i + 1}쪽): {e}")
                            errs.setdefault("store", []).append(f"{OC.LABEL[eng]} {i + 1}쪽")

            def one(i):
                if self._ocr_stop.is_set():
                    return
                if fatal:
                    save(i, {"error": fatal["msg"], "sent": False})
                    return
                try:
                    res = ocr_vision.read_page(key, pl["model"], ocr_vision.render_png(pdf, i, pl["mask"], **({"keep": kp} if (kp := keep_of(i)) else {})))
                    res = {k: res[k] for k in ("lines", "figures", "cost", "provider", "model")}
                except ocr_vision.VisionError as e:
                    if e.code in ("key", "balance", "provider"):
                        fatal.setdefault("msg", str(e))
                    res = {"error": str(e), "sent": True}
                except Exception as e:  # 그림 만들기 실패 등
                    res = {"error": f"이 쪽을 읽지 못했습니다({e.__class__.__name__}).", "sent": False}
                save(i, res)
                done[0] += 1
                self._emit({"type": "ocr_progress", "engine": eng, "bid": int(bid), "done": done[0], "total": len(pl["todo"]), "pages": len(pl["todo"])})

            try:
                store(eng, ai_meta={"model": pl["model"], "mask": pl["mask"], "prompt_version": ocr_vision.PROMPT_VERSION})
                # 중지해도 이미 보낸 쪽은 끝까지 받아 저장한다(이미 비용이 든 결과를 버리지 않음)
                with ThreadPoolExecutor(max_workers=3) as ex:
                    list(ex.map(one, pl["todo"]))
            except Exception as e:  # 엔진 설정 저장 등 작업 전체가 실패해도 '완료'로 보고하지 않음(3차 검토 3)
                updater.log(f"OCR 작업 실패({OC.LABEL[eng]}): {e}")
                errs.setdefault("store", []).append(f"{OC.LABEL[eng]} 작업")
            if fatal:
                errs.setdefault("ai_fatal", f"{OC.LABEL[eng]}: {fatal['msg']}")

        def run():
            try:
                ts = []
                if do_c:
                    ts.append(threading.Thread(target=run_clova, daemon=True))
                for e in vis:
                    if plan[e]["todo"]:
                        ts.append(threading.Thread(target=run_vision, args=(e,), daemon=True))
                one_side = (sc.get("side") or "both") != "both"
                if one_side and do_c and len(ts) > 1:  # 한쪽 단만: CLOVA로 경계를 찾은 뒤 그림 AI(그 경계로 자름)
                    ts[0].start()
                    ts[0].join()
                    rest = ts[1:]
                else:
                    rest = ts
                for t in rest:
                    t.start()
                for t in rest:
                    t.join()
                sc2 = Inbox(db.open_year(year)).batch(bid)["meta"].get("scan") or {}
                vpages = lambda e: (sc2.get(OC.VSLOT[e]) or {}).get("pages") or []  # noqa: E731
                failed = sum(1 for e in vis for x in vpages(e) if x and x.get("error"))
                c_failed = sum(1 for x in (sc2.get("clova") or []) if x and x.get("fail"))
                cost = round(sum(float((sc2.get(OC.VSLOT[e]) or {}).get("cost") or 0) for e in vis), 6)
                if not (self._ocr_stop.is_set() or errs.get("stopped")):  # 받기로 한 쪽이 실제로 저장됐는지 마지막에 확인(3차 검토 3)
                    for e in vis:
                        ps = vpages(e)
                        lost = [i for i in plan[e]["todo"] if i >= len(ps) or ps[i] is None]
                        if lost:
                            errs.setdefault("store", []).append(f"{OC.LABEL[e]} {', '.join(str(i + 1) for i in lost[:10])}쪽")
                if errs.get("store"):
                    self._emit({"type": "ocr_error", "bid": int(bid), "message": f"받은 결과를 저장하지 못한 쪽이 있습니다({', '.join(errs['store'][:10])}). "
                                "자료 파일을 다른 프로그램이 쓰고 있지 않은지 확인한 뒤 [남은 쪽 읽기]로 그 쪽만 다시 읽어 주세요."})
                elif errs.get("clova"):
                    got = [f"{OC.LABEL[e]} {sum(1 for x in vpages(e) if x and not x.get('error'))}쪽" for e in vis]
                    got = [g for g in got if not g.endswith(" 0쪽")]
                    hint = (f"\n\n{', '.join(got)}을 읽어 두었습니다. 다시 [OCR 시작]을 누르면 CLOVA의 남은 쪽만 읽고, "
                            "CLOVA를 빼고 고르면 이미 받은 결과로 바로 넘어갑니다(다시 보내지 않음).") if got else \
                        "\n\n다시 [OCR 시작]을 누르면 CLOVA가 아직 읽지 못한 쪽만 읽습니다."
                    self._emit({"type": "ocr_error", "bid": int(bid), "message": errs["clova"] + hint})
                elif self._ocr_stop.is_set() or errs.get("stopped"):
                    self._emit({"type": "ocr_stopped", "bid": int(bid)})
                else:
                    self._emit({"type": "ocr_done", "bid": int(bid), "pages": int(sc2.get("pages") or 0), "ai_failed": failed, "clova_failed": c_failed,
                                "ai_message": errs.get("ai_fatal", ""), "ai_cost": cost})
            except Exception as e:
                self._emit({"type": "ocr_error", "bid": int(bid), "message": str(e)})
            finally:
                self._ocr_bid = None
                self._busy.release()

        threading.Thread(target=run, daemon=True).start()
        return {"clova": do_c, "ai_pages": sum(len(plan[e]["todo"]) for e in vis), "engines": es,
                "vision": {e: len(plan[e]["todo"]) for e in vis}}

    @safe
    def inbox_scan_use_partial(self, bid):
        """[받은 쪽까지만 쓰기]: 중지한 OCR에서 받은 쪽만으로 페이지 묶기로 넘어간다(다시 부르지 않음)."""
        self._editable()
        with self._ai_lock:
            if self._busy.locked():
                raise db.DbError("OCR이 진행 중입니다. 끝난 뒤 다시 해 주세요.")
        return self._ib().scan_use_partial(bid)

    @safe
    def inbox_scan_reset(self, bid, engine):
        """[OCR 다시 하기] — 저장한 결과를 지운다. 다음 실행 때 그 엔진을 다시 부른다(CLOVA는 과금될 수 있음)."""
        self._editable()
        if engine not in ("clova", "ai", "qwen", "gemini", "all"):
            raise db.DbError("알 수 없는 OCR 엔진입니다.")
        self._ib().scan_reset_engine(bid, engine)
        return {}

    @safe
    def inbox_scan_compare(self, bid, page):
        return self._ib().scan_compare(bid, page)

    @safe
    def inbox_scan_decide(self, bid, page, data):
        self._editable()
        return self._ib().scan_decide(bid, page, data)

    @safe
    def inbox_scan_merge(self, bid, page, model=None):
        """[두 결과 조합하기](통째로 검토 쪽): 두 OCR의 쪽 전체 글을 글 AI에 보내 한 편으로 합친다(그림 없음, 이름·학번은 ○○).
        model: "fix"(설정의 OCR 보정 모델) 또는 모델 칸 번호(0부터). 돌아온 글의 ○는 원문 이름·학번으로 되돌리고,
        두 글에 없는 낱말은 new로 알린다. 조합 글은 저장만 하고, 그 쪽 글로 쓰는 것은 사람이 고른다."""
        self._editable()
        cfg = config.load()
        if model in (None, "", "fix") and cfg["ocr_fix_model"]:
            if not cfg["openrouter_key"].strip():
                raise db.DbError("OpenRouter API 키가 없습니다. 설정에서 넣어 주세요.")
            mid = cfg["ocr_fix_model"]
        else:
            cfg, mid = self._model(None if model in (None, "", "fix") else model)
        ib = self._ib()
        ib._scan_review_editable(bid)  # 매칭으로 넘어간 묶음이면 AI에 보내기 전에 멈춤
        from . import ocr_compare
        full = ib.scan_page_compare(bid, page)
        if not full:
            raise db.DbError("두 결과 조합하기는 두 엔진이 모두 읽은 쪽에서만 씁니다.")
        scrub = ib.scan_scrubber(bid, full)
        a_s, b_s = scrub(full["a"]), scrub(full["b"])
        user = ocr_compare.merge_user(a_s, b_s, bool(full.get("grid")), [ocr_compare.LABEL[e] for e in full["engines"]])
        text, cost = self._call_ai(cfg["openrouter_key"].strip(), mid, ocr_compare.MERGE_SYSTEM, user, cfg["privacy_block"], extra=False)
        merged = ocr_compare.nfc(str((openrouter.parse_json_object(text) or {}).get("text") or "")).strip()[:20000]
        if not merged:
            raise db.DbError("AI가 조합 글을 돌려주지 않았습니다. 다시 시도하거나 다른 모델을 골라 보세요.")
        merged, left = ocr_compare.restore_ids(merged, [(a_s, full["a"]), (b_s, full["b"])])
        m = {"text": merged, "new": ocr_compare.new_words(merged, full["a"], full["b"]), "left": left, "model": mid, "cost": cost}
        out = ib.scan_store_merge(bid, page, m, cost)
        out["merge_cost"] = cost
        return out

    @safe
    def inbox_scan_set_cols(self, bid, cols, side=None):
        """단 나누기·읽을 단 바꾸기: 이미 읽은 CLOVA 결과를 낱말 좌표로 다시 배치(CLOVA를 다시 부르지 않음).
        읽을 단을 바꾸면 Qwen 결과는 지워져 [남은 쪽 읽기]로 다시 읽어야 한다."""
        self._editable()
        with self._ai_lock:  # OCR 작업권 등록과 같은 잠금 안에서 검사하고 저장(검사 뒤 한 쪽 다시 시도가 옛 배치로 끼어들지 못하게, Codex 검토 3)
            if self._busy.locked():
                raise db.DbError("OCR이 진행 중입니다. 끝난 뒤 다시 해 주세요.")
            return self._ib().scan_set_cols(bid, cols, side)

    @safe
    def inbox_scan_set_gutter(self, bid, page, frac=None):
        """한 쪽의 단 경계를 직접 옮기기(원본 보기의 점선, 사용자 지정 2026-12-04). frac=None이면 자동으로 되돌림.
        CLOVA를 다시 부르지 않는다. 한쪽 단만 읽는 중이면 그 쪽의 그림 AI 결과가 지워져 다시 읽어야 한다."""
        self._editable()
        ib = self._ib()
        with self._ai_lock:  # 검사와 저장을 한 잠금 안에서(Codex 검토 3)
            if self._busy.locked():
                raise db.DbError("OCR이 진행 중입니다. 끝난 뒤 다시 해 주세요.")
            out = ib.scan_set_gutter(bid, page, frac)
        return {**ib.scan_compare(bid, out["page"]), "set": out}

    @safe
    def inbox_scan_retry_ai(self, bid, page, engine="qwen"):
        """[이 쪽 다시 시도]: 그림 AI(Qwen·Gemini)가 못 읽은(또는 결과가 없는) 한 쪽만 그 엔진에 다시 보낸다(사용자 지정 2026-11-25).
        처음 보낸 가림 비율·모델을 그대로 쓰고, 다른 쪽은 보내지 않는다. [바로 중지] 뒤에 온 답은 저장하지 않는다."""
        self._editable()
        cfg = config.load()
        key = cfg["openrouter_key"].strip()
        if not key:
            raise db.DbError("OpenRouter API 키가 없습니다. 설정 › 연결·모델에서 넣어 주세요.")
        ib = self._ib()
        ib._scan_review_editable(bid)
        _b, sc = ib._scan(bid)
        from . import ocr_compare as OC
        engine = OC.norm_pick(engine)
        if engine not in OC.engines_of(sc) or engine == "clova":
            raise db.DbError("이 묶음에서 그림 AI로 읽은 엔진에서만 다시 시도할 수 있습니다.")
        name = OC.LABEL[engine]
        p = int(page)
        if not 0 <= p < int(sc.get("pages") or 0):
            raise db.DbError("없는 쪽입니다.")
        ai = sc.get(OC.VSLOT[engine]) or {}
        cur = (ai.get("pages") or [None] * (p + 1))[p] if ai.get("pages") else None
        if cur and not cur.get("error"):
            raise db.DbError(f"이 쪽은 {name}이(가) 이미 읽었습니다.")
        model = ai.get("model") or (cfg["ocr_gemini_model"] if engine == "gemini" else cfg["ocr_ai_model"])
        amask = float(ai.get("mask") or 0)
        if amask <= 0 and not cfg["ocr_ai_consent"]:
            raise db.DbError(f"머리글을 가리지 않은 그림(이름·학번 포함)을 {name}에 보내려면 먼저 전송에 동의해 주세요.")
        with self._ai_lock:
            self._check_running()
            if not self._busy.acquire(blocking=False):
                raise db.DbError("다른 작업(OCR 등)이 진행 중입니다. 끝난 뒤 다시 해 주세요.")
            self._ocr_bid = int(bid)  # 한 쪽 다시 시도 중에도 매칭 확정을 막음(2차 검토 2)
        try:
            # 작업권을 얻은 뒤 다시 확인: 그사이 다른 다시 시도가 이 쪽을 읽었으면 또 보내지 않음(Codex 검토 5)
            ib._scan_review_editable(bid)
            _b, sc = ib._scan(bid)
            cur = ((sc.get(OC.VSLOT[engine]) or {}).get("pages") or [None] * (p + 1))[p]
            if cur and not cur.get("error"):
                raise db.DbError(f"이 쪽은 {name}이(가) 이미 읽었습니다.")
            skipped_before = set(sc.get("skipped") or [])
            year = config.load()["current_year"]
            from . import ocr_layout
            side = sc.get("side") or "both"
            cl = sc.get("clova") or []
            keep = None if side == "both" else (side, ocr_layout.cut_frac(cl[p] if p < len(cl) else None))
            png = ocr_vision.render_png(str(scan.pdf_path(year, bid)), p, amask, **({"keep": keep} if keep else {}))
            try:
                res = ocr_vision.read_page(key, model, png)
                res = {k: res[k] for k in ("lines", "figures", "cost", "provider", "model")}
            except ocr_vision.VisionError as e:
                if openrouter.cancelled():
                    raise db.DbError("중지했습니다.")
                ib.scan_store(bid, engine, ai_page=(p, {"error": str(e), "sent": True}))
                raise db.DbError(f"{name}이(가) 이 쪽을 다시 읽지 못했습니다: {e}")
            if openrouter.cancelled():  # [바로 중지] 뒤에 도착한 답은 저장하지 않는다
                raise db.DbError("중지했습니다. 이 쪽 결과는 저장하지 않았습니다.")
            ib.scan_store(bid, engine, ai_page=(p, res))
        finally:
            self._ocr_bid = None
            self._busy.release()
        out = ib.scan_compare(bid, p)
        out["retry_cost"] = res.get("cost") or 0
        # [받은 쪽까지만 쓰기]로 자동으로 뺐던 쪽이 살아났으면 화면의 뺀 쪽 목록도 고치게 알림(Codex 검토 4)
        out["unskipped"] = sorted(skipped_before - set(ib._scan(bid)[1].get("skipped") or []))
        return out

    @safe
    def inbox_scan_crop(self, bid, page, box, w, h, clip=None):
        """차이 난 줄의 원본 확대 그림(이 PC 안에서만). box·clip은 CLOVA 좌표(w×h 기준)."""
        return {"src": scan.render_crop(self._db().year, bid, page, box, w, h, clip)}

    def inbox_ocr_stop(self):
        self._ocr_stop.set()
        return {"ok": True}

    @safe
    def inbox_scan_groups(self, bid, starts=None, skipped=None):
        return self._ib().scan_groups(bid, starts, skipped)

    @safe
    def inbox_scan_confirm(self, bid, starts, skipped):
        self._editable()
        # OCR이 도는 중에 매칭을 만들면 뒤늦게 저장된 글과 매칭 행이 어긋난다(Codex 검토 5) — 끝난 뒤에
        with self._ai_lock:  # OCR 작업권 등록과 같은 잠금 안에서 검사하고 저장(검사 뒤 OCR이 끼어들지 못하게)
            if getattr(self, "_ocr_bid", None) == int(bid):
                raise db.DbError("이 묶음의 OCR이 아직 진행 중입니다. 끝난 뒤 [확정하고 매칭으로]를 눌러 주세요.")
            return {"count": self._ib().scan_confirm(bid, starts, skipped)}

    @safe
    def inbox_page_image(self, bid, page):
        try:
            return {"src": scan.render_page(self._db().year, bid, page)}
        except FileNotFoundError:
            raise db.DbError("원본 PDF가 없습니다(묶음을 지웠거나 자료 폴더를 옮겼을 수 있습니다).")

    @safe
    def inbox_scan_text(self, bid, pages):
        return {"pages": self._ib().scan_raw_text(bid, pages or [])}

    @safe
    def inbox_preview(self, bid, opts):
        """opts.roles가 없으면(방향·머리글을 바꿈) 열 역할을 다시 짐작해 함께 돌려준다."""
        opts = dict(opts or {})
        out = {}
        if opts.get("structure", "multi") == "multi" and opts.get("roles") is None:
            out["roles"], out["neis"] = self._ib().guess(bid, opts)
            opts["roles"] = out["roles"]
        out["rows"] = self._ib().preview(bid, opts)
        return out

    @safe
    def inbox_import(self, bid, opts):
        self._editable()
        return {"count": self._ib().confirm_import(bid, opts or {})}

    @safe
    def inbox_shared(self, bid, data):
        """한 문서 → 여러 학생: 같은 문서를 고른 학생마다 한 건씩(역할 메모 선택)."""
        self._editable()
        return {"count": self._ib().shared_import(bid, data or {})}

    @safe
    def inbox_view(self, bid):
        return self._ib().view(bid)

    @safe
    def inbox_save_raw(self, bid):
        """학생이 확정된 행의 정제 전 원문을 xlsx로 저장(v1.1.9). 앱 기록은 건드리지 않음."""
        b, rows = self._ib().raw_rows(bid)
        if not rows:
            raise db.DbError("학생이 확정된 행이 없습니다. 매칭에서 학생을 확정한 뒤 저장해 주세요.")
        name = re.sub(r'[\\/:*?"<>|]', "_", f"원문_{b.get('title') or '자료'}_{time.strftime('%Y%m%d')}.xlsx").replace(" ", "_")
        res = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=name, file_types=("Excel 파일 (*.xlsx)",))
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        if not path.lower().endswith(".xlsx"):
            path += ".xlsx"
        try:
            export.write_raw_xlsx(path, rows, b.get("title") or "원문")
        except PermissionError:
            raise db.DbError("저장하지 못했습니다. 같은 파일이 Excel에서 열려 있으면 닫고 다시 시도해 주세요.")
        return {"path": path, "count": len(rows), "students": len({r["student_no"] for r in rows})}

    @safe
    def inbox_set_student(self, row_id, sno):
        self._editable()
        self._ib().set_student(row_id, sno)
        return {}

    @safe
    def inbox_confirm_suggested(self, bid, row_ids=None):
        self._editable()
        return {"count": self._ib().confirm_suggested(bid, row_ids)}

    @safe
    def inbox_exclude(self, row_ids, reason="", on=True):
        self._editable()
        self._ib().exclude(row_ids, reason, bool(on))
        return {}

    @safe
    def inbox_edit_row(self, row_id, data):
        self._editable()
        self._ib().edit_row(row_id, data or {})
        return {}

    @safe
    def inbox_rematch(self, bid):
        self._editable()
        self._ib().rematch(bid)
        return {}

    @safe
    def inbox_stage(self, bid, stage, exclude_pending=False):
        self._editable()
        self._ib().to_stage(bid, stage, bool(exclude_pending))
        return {}

    @safe
    def ai_inbox_row(self, row_id, model_index=None):
        """Inbox 행 한 건 정제. 학번·이름 없이 내용만 보낸다."""
        self._editable()
        ib = self._ib()
        r = ib._row(row_id)
        b = ib._editable_batch(r["batch_id"])
        cfg, model = self._model(model_index)
        pr = self._prompt("refine")
        key = ("inbox", r["id"])
        self._guard(key)
        try:
            text, cost = self._call_ai(cfg["openrouter_key"].strip(), model, prompts.build_system(pr["prompt"], pr["example"], 0), r["content"], cfg["privacy_block"], item=b["item"])
            cid = ib.add_cand(r["id"], text, self._xm({"model": model, "op": "refine", "prompt_name": pr["name"], "prompt": pr["prompt"], "example": pr["example"]}), cost)
            ib.use_cand(r["id"], cid)  # 새 후보를 바로 '보낼 내용'으로(다른 후보·원문으로 바꿀 수 있음)
            return {"id": cid, "cost": cost, "run_cost": self._run_cost}
        finally:
            self._release(key)

    @safe
    def inbox_reorder(self, bid, row_ids):
        self._editable()
        self._ib().reorder(bid, row_ids)
        return {}

    @safe
    def inbox_use_cand(self, row_id, cand_id=None):
        self._editable()
        self._ib().use_cand(row_id, cand_id)
        return {}

    @safe
    def inbox_review(self, bid):
        return self._ib().review(bid)

    @safe
    def inbox_sent_info(self, bid, rnd=None):
        return self._ib().sent_info(bid, rnd)

    @safe
    def inbox_delete_sent(self, bid, confirm=None, rnd=None):
        """되돌릴 수 없는 삭제: 화면에서 '확인'을 입력해야 한다(서버에서도 확인). rnd면 그 회차만."""
        self._editable()
        if (confirm or "").strip() != updater.CONFIRM_WORD:
            raise db.DbError(f"'{updater.CONFIRM_WORD}'를 입력해야 지웁니다.")
        return self._ib().delete_sent(bid, rnd)

    @safe
    def inbox_send(self, bid, closed_action="block"):
        self._editable()
        return self._ib().send(bid, closed_action)

    # ---------- 내보내기 ----------
    @safe
    def export_preview(self, gid, item, only_closed=False, order="no"):
        rec = self._rec()
        g, target = rec.slot(gid, item)
        return {"rows": rec.export_rows(gid, item, bool(only_closed), order), "target": target,
                "paired": bool(item == "subject" and rec.pair_groups(gid))}

    @safe
    def export_combined(self, gid, only_closed=False, order="no"):
        """1·2학기 합산 과목 합쳐 보기(보기 전용)."""
        return self._rec().export_combined(gid, bool(only_closed), order)

    @safe
    def export_copy(self, gid, item, only_closed, order, scope, header):
        rows = self._rec().export_rows(gid, item, bool(only_closed), order)
        export.write_clipboard(export.to_tsv(rows, scope, bool(header)))
        return {"count": len(rows)}

    @safe
    def export_xlsx(self, gid, item, only_closed, order, scope, default_name, split=False):
        rec = self._rec()
        rows = rec.export_rows(gid, item, bool(only_closed), order)
        result = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=default_name or "생기부.xlsx", file_types=("Excel 파일 (*.xlsx)",))
        if not result:
            return {"ok": False, "cancelled": True}
        path = result[0] if isinstance(result, (list, tuple)) else result
        if not path.lower().endswith(".xlsx"):
            path += ".xlsx"
        try:
            export.write_xlsx(path, rows, scope, default_name.rsplit(".", 1)[0] if default_name else "생기부", bool(split))
        except PermissionError:
            raise db.DbError("저장하지 못했습니다. 같은 파일이 Excel에서 열려 있으면 닫고 다시 시도해 주세요.")
        except ValueError as e:
            raise db.DbError(str(e))
        return {"path": path, "count": len(rows), "sheets": len(export.split_by_class(rows)) if split and rows else 1}

    # ---------- 백업·자료 ----------
    @safe
    def save_now(self):
        """수동 저장: 화면의 남은 저장은 화면이 먼저 마치고, 여기서는 자료 파일에 확실히 기록한다."""
        year = config.load()["current_year"]
        if year and db.year_path(year).exists():
            db.open_year(year).checkpoint()
        return {}

    @safe
    def backup_now(self):
        name = backup.make("수동")
        if not name:
            raise db.DbError("백업할 자료가 아직 없습니다.")
        return {"name": name, "backups": backup.list_backups()}

    @safe
    def backups(self):
        return {"backups": backup.list_backups()}

    @safe
    def restore_backup(self, name):
        with self._maintenance("복원", take_busy=True):
            self._last_undo = None
            return backup.restore(name)

    # ---------- 엑셀 전체 백업·복구(버튼을 누를 때만, 만일을 위한 것) ----------
    @safe
    def xlsx_backup_save(self, only_final=False):
        """지금 학년도를 엑셀 하나로. only_final: 최종안·마감 결과만(이 파일로는 복구 불가)."""
        from . import xlsx_backup
        year = config.load()["current_year"]
        if not year or year not in db.list_years():
            raise db.DbError("저장할 학년도 자료가 없습니다.")
        name = f"{year}학년도_착즙기_{'최종안' if only_final else '전체백업'}_{time.strftime('%Y%m%d_%H%M')}.xlsx"
        result = self._window.create_file_dialog(webview.SAVE_DIALOG, save_filename=name, file_types=("Excel 파일 (*.xlsx)",))
        if not result:
            return {"ok": False, "cancelled": True}
        path = result[0] if isinstance(result, (list, tuple)) else result
        if not path.lower().endswith(".xlsx"):
            path += ".xlsx"
        try:
            xlsx_backup.save(year, path, bool(only_final))
        except PermissionError:
            raise db.DbError("저장하지 못했습니다. 같은 파일이 Excel에서 열려 있으면 닫고 다시 시도해 주세요.")
        return {"path": path, "year": year}

    @safe
    def xlsx_restore_check(self, drop=None):
        """복구할 엑셀 고르기 → 파일 정보(학년도·만든 때·버전·자료 수). 실제 복구는 xlsx_restore_run."""
        from . import xlsx_backup
        res = self._open_dialog(("Excel 파일 (*.xlsx)",), drop)
        if not res:
            return {"ok": False, "cancelled": True}
        path = res[0] if isinstance(res, (list, tuple)) else res
        info = xlsx_backup.read_info(path)
        self._xlsx_restore = path
        t = info["tables"]
        n = lambda k: (t.get(k) or {}).get("rows", 0)  # noqa: E731
        return {"year": info["year"], "created_at": info["created_at"], "app_version": info["app_version"],
                "exists": int(info["year"]) in db.list_years(), "name": Path(path).name,
                "counts": {"학생": n("students"), "기록": n("records"), "최종안": n("finals"), "AI 결과": n("results"), "태그": n("tags")}}

    @safe
    def xlsx_restore_run(self, typed):
        """고른 엑셀로 그 학년도 자료를 바꾼다. 복원 전 자동 백업 → 바꾸기(실패하면 되돌림). 스캔 원본은 지금 것을 그대로 둔다."""
        from . import xlsx_backup
        if (typed or "").strip() != "확인":
            raise db.DbError("확인 칸에 '확인'을 정확히 입력해 주세요.")
        path = getattr(self, "_xlsx_restore", None)
        if not path:
            raise db.DbError("먼저 복구할 엑셀 파일을 고르세요.")
        with self._maintenance("엑셀 복구", take_busy=True):
            self._last_undo = None
            info = xlsx_backup.read_info(path)
            year = int(info["year"])
            name = backup._new_name("엑셀복구")
            folder = paths.backup_dir() / name
            folder.mkdir(parents=True)
            try:
                xlsx_backup.build_db(path, folder / db.year_path(year).name)
                scans = paths.data_dir() / "스캔" / str(year)
                if scans.is_dir() and any(scans.iterdir()):  # 엑셀에는 스캔 PDF가 없으니 지금 원본을 그대로 쓴다
                    shutil.copytree(scans, folder / "스캔" / str(year))
                (folder / backup.DONE).write_text("ok", encoding="utf-8")
            except BaseException:
                shutil.rmtree(folder, ignore_errors=True)
                raise
            out = backup.restore(name)
            cfg = config.load()
            if not cfg["current_year"] or cfg["current_year"] not in db.list_years():
                config.save({"current_year": year, "setup_done": True})
            self._xlsx_restore = None
        return {"year": year, "safety": out.get("safety")}

    @safe
    def delete_year(self, year, typed):
        year = int(year)
        if (typed or "").strip() != f"{year}학년도":
            raise db.DbError(f"확인 칸에 '{year}학년도'를 정확히 입력해 주세요.")
        with self._maintenance("학년도 자료 삭제", take_busy=True):
            self._last_undo = None
            if year not in db.list_years():
                raise db.DbError("그 학년도 자료가 없습니다.")
            backup.make("삭제전")
            db.close_all()
            backup.delete_year_files(year)
            cfg = config.load()
            if cfg["current_year"] == year:
                rest = db.list_years()
                config.save({"current_year": max(rest) if rest else 0, "setup_done": bool(rest)})
        return {}

    @safe
    def open_data_dir(self):
        path = str(data_dir())
        if platform.system() == "Windows":
            os.startfile(path)  # noqa: S606 - 사용자 데이터 폴더 열기
        elif platform.system() == "Darwin":
            subprocess.run(["open", path])
        return {}

    # ---------- 업데이트 ----------
    @safe
    def update_check(self):
        info = updater.check()
        if info.get("available"):
            self._update_info = info
        return info

    @safe
    def update_apply(self, confirm=None):
        info = self._update_info
        if not info:
            raise updater.UpdateError("새 버전 정보가 없습니다. 다시 확인해 주세요.")
        if info.get("warning") and (confirm or "").strip() != updater.CONFIRM_WORD:
            raise updater.UpdateError(f"이 업데이트는 안내를 읽고 '{updater.CONFIRM_WORD}'를 입력해야 진행합니다.", "need_confirm")
        if not updater.can_apply():
            raise updater.UpdateError("Windows exe에서만 자동 업데이트할 수 있습니다.")
        if not info.get("sha256"):
            raise updater.UpdateError("이 릴리스에는 검증값(SHA-256)이 없어 자동 업데이트하지 않습니다. 릴리스 페이지에서 직접 내려받아 주세요.")
        if getattr(self, "_update_ready", ""):
            raise updater.UpdateError(f"이미 v{self._update_ready}로 바꿔 두었습니다. 앱을 종료한 뒤 다시 시작해 주세요.")
        self._maint_begin("업데이트", take_busy=True)

        def run():
            try:
                self._emit({"type": "update_progress", "stage": "backup"})
                try:
                    backup.make("업데이트전")
                except OSError as e:
                    updater.log(f"업데이트전 백업 실패: {e}")
                    raise updater.UpdateError("업데이트 전 백업을 만들지 못했습니다. 백신이나 다른 프로그램이 자료 파일을 쓰는 중일 수 있어요. 잠시 뒤 다시 시도해 주세요.") from e
                path = updater.download(info, lambda d, t: self._emit({"type": "update_progress", "stage": "download", "done": d, "total": t}))
                # 새 버전을 자동으로 켜지 않는다(학교 보안 프로그램이 막을 수 있음). exe만 바꿔 두고 다시 시작을 안내한다.
                # 이 앱은 실행 잠금을 그대로 쥐고 계속 쓸 수 있다.
                updater.swap_only(path)
                self._update_ready = info.get("version", "")
                self._emit({"type": "update_ready", "version": self._update_ready})
            except Exception as e:
                updater.log(f"업데이트 실패: {e}")
                self._emit({"type": "update_error", "message": str(e)})
            self._maint_end(take_busy=True)

        threading.Thread(target=run, daemon=True).start()
        return {}

    # ---------- 창 ----------
    def on_closing(self):
        """창 닫기: 화면에 남은 저장(최종안·성취기준·프롬프트·설정)을 먼저 마치게 하고 닫는다.
        화면이 응답하지 않을 때를 대비해, 몇 초 안에 다시 닫으면 바로 닫는다."""
        import time

        self.save_window()
        if self._close_ok or not self._window:
            return True
        if backup.busy():  # 백업 중이면 끝날 때까지 기다렸다가 평소처럼 닫는다(사용자 지정 2026-11-24)
            self._emit({"type": "notice", "text": "자료를 백업하는 중입니다. 백업이 끝나면 창이 닫힙니다."})
            if not getattr(self, "_close_wait", False):
                self._close_wait = True
                threading.Thread(target=self._close_after_backup, daemon=True).start()
            return False
        now = time.time()
        if now - self._close_asked < 8:
            return True
        self._close_asked = now
        w = self._window
        threading.Thread(target=lambda: w.evaluate_js(
            "setTimeout(function(){ if (window.__beforeClose) window.__beforeClose(); else window.pywebview.api.close_app(); }, 0); 0"), daemon=True).start()
        return False

    def update_state(self):
        return {"ok": True, "ready": getattr(self, "_update_ready", "")}

    def _close_after_backup(self, limit=300):
        import time
        t0 = time.time()
        while backup.busy() and time.time() - t0 < limit:  # 너무 오래 걸리면(5분) 그대로 닫기로
            time.sleep(0.2)
        self._close_wait = False
        self._close_asked = 0.0
        w = self._window
        if w:
            try:
                w.evaluate_js("setTimeout(function(){ if (window.__beforeClose) window.__beforeClose(); else window.pywebview.api.close_app(); }, 0); 0")
            except Exception:
                self.close_app()

    def close_app(self):
        self._close_ok = True
        if self._window:
            self._window.destroy()
        return {"ok": True}

    def save_window(self):
        w = self._window
        if not w:
            return
        try:
            geo = {"x": int(w.x), "y": int(w.y), "width": int(w.width), "height": int(w.height)}
            if geo["width"] > 400 and geo["height"] > 300:
                config.save({"window": geo})
        except Exception:
            pass
