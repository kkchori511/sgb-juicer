"""설정 파일(평문 JSON). 키·모델·화면 상태처럼 학년도와 무관한 값만 둔다.

학년도별 자료(역할, 담당, 명렬, 일정)는 db.py의 SQLite에 둔다.
"""
import json
import os
import threading
import time

from .paths import data_dir

CONFIG_NAME = "생기부착즙기_설정.json"
KEY_FIELDS = ("openrouter_key", "clova_url", "clova_secret")

BODY_SCALE_MIN, BODY_SCALE_MAX = 80, 150
MODEL_SLOTS = 5  # 등록 모델 칸 수(v1.1.10: 4 → 5, 사용자 지정 2026-12-03)

DEFAULTS = {
    "openrouter_key": "",
    "clova_url": "",
    "clova_secret": "",
    "ocr_lang": "ko",
    # 모델 칸. 처음엔 비워 두고 사용자가 OpenRouter 유료 모델을 넣는다(v1.1.10, 사용자 지정 2026-12-03 — 무료 모델 기본값 뺌).
    # 이미 저장된 설정의 무료 모델은 건드리지 않는다.
    "models": [""] * MODEL_SLOTS,
    "default_model": 0,
    # OpenRouter 학습 차단(data_collection=deny, zdr=true). 기본 꺼짐.
    "privacy_block": False,
    "setup_done": False,
    "current_year": 0,
    "menu_collapsed": False,
    "window": {},  # {x, y, width, height}
    "last_backup": "",
    # 항목×작업별 개인 프롬프트 {item: {op: {prompt, example}}} — 비어 있으면 기본값
    "prompts": {},
    # v0.17.6 프롬프트 목록 [{id, name, prompt, example}] — None이면 처음(기본 3개 + 예전 항목별 프롬프트로 만든다)
    "prompt_lib": None,
    # v0.22 행특 설계 사전(None이면 기본 사전)과 바로 앞 사전(되돌리기 한 번)
    "trait_dict": None,
    "trait_dict_prev": None,
    "subject_vocab": None,  # 세특 어휘(v0.31): None이면 기본 목록
    "example_lib": None,  # 예시 목록(v0.31): None이면 기본 예시
    "banned_lib": None,  # 기재 유의어(v0.31): None이면 기본 목록
    # 작업 종류(synth/refine/polish)마다 마지막에 고른 프롬프트 id
    "prompt_pick": {},
    # 종합 비중 합계 100% 검사(기본 꺼짐)
    "weight_sum_check": False,
    # 본문 글자 크기(%) — 기록·결과·입력 칸 글. 제목·버튼은 그대로(v0.31.2)
    "body_scale": 100,
    # 화면 모드(v1.1.8): light 밝게 / dark 어둡게
    "theme": "light",
    # v0.35 하이브리드 OCR: 그림 OCR 모델(ocr_vision.MODELS 중), 글자 보정 모델(빈칸이면 기본 글쓰기 모델),
    # 머리글 가림 비율, AI 단독 전체 전송 동의
    "ocr_ai_model": "qwen/qwen3-vl-235b-a22b-instruct",
    "ocr_gemini_model": "google/gemini-3.1-flash-lite",
    "ocr_fix_model": "",
    "ocr_mask": 0.12,
    "ocr_ai_consent": False,
    # AI 실행 확인 창 '이번 추가 요구 사항' 최근 3개(앞이 최근). 화면 저장소(localStorage)는 앱을 끄면 지워져서 설정 파일에(2026-12-15)
    "extra_hist": [],
    # AI 실행 확인 창에서 고른 예시 {작업:항목 칸 키 → 예시 id('' 프롬프트에 든 예시, 'none' 예시 없이)}. 앱을 다시 켜도 남게 설정 파일에(2026-12-15)
    "example_pick": {},
}

_lock = threading.Lock()


def config_path():
    return data_dir() / CONFIG_NAME


def _fresh() -> dict:
    return json.loads(json.dumps(DEFAULTS))


def _normalize(cfg: dict) -> dict:
    models = cfg.get("models")
    if not isinstance(models, list):
        models = []
    models = [str(m or "").strip() for m in models][:MODEL_SLOTS]
    models += [""] * (MODEL_SLOTS - len(models))
    cfg["models"] = models
    if not isinstance(cfg.get("default_model"), int) or not 0 <= cfg["default_model"] < MODEL_SLOTS:
        cfg["default_model"] = 0
    if not isinstance(cfg.get("window"), dict):
        cfg["window"] = {}
    if not isinstance(cfg.get("prompts"), dict):
        cfg["prompts"] = {}
    if not isinstance(cfg.get("prompt_lib"), list):
        cfg["prompt_lib"] = None
    if not isinstance(cfg.get("example_lib"), list):
        cfg["example_lib"] = None
    if not isinstance(cfg.get("banned_lib"), list):
        cfg["banned_lib"] = None
    if not isinstance(cfg.get("prompt_pick"), dict):
        cfg["prompt_pick"] = {}
    for k in ("trait_dict", "trait_dict_prev", "subject_vocab"):
        if not isinstance(cfg.get(k), dict):
            cfg[k] = None
    from .ocr_vision import MODELS as _VM
    if cfg.get("ocr_ai_model") not in [m for m, _ in _VM]:
        cfg["ocr_ai_model"] = _VM[0][0]
    from .ocr_vision import GEMINI_MODELS as _GM
    if cfg.get("ocr_gemini_model") not in [m for m, _ in _GM]:
        cfg["ocr_gemini_model"] = _GM[0][0]
    cfg["ocr_fix_model"] = str(cfg.get("ocr_fix_model") or "").strip()
    try:
        cfg["ocr_mask"] = min(0.4, max(0.0, round(float(cfg.get("ocr_mask")), 3)))
    except (TypeError, ValueError):
        cfg["ocr_mask"] = 0.12
    ep = cfg.get("example_pick")
    cfg["example_pick"] = {str(k): str(v) for k, v in ep.items() if isinstance(v, str)} if isinstance(ep, dict) else {}
    hist = cfg.get("extra_hist")
    hist = [str(x).strip()[:1000] for x in hist if isinstance(x, str) and x.strip()] if isinstance(hist, list) else []
    cfg["extra_hist"] = list(dict.fromkeys(hist))[:3]
    for k in ("privacy_block", "setup_done", "menu_collapsed", "weight_sum_check", "ocr_ai_consent"):
        cfg[k] = bool(cfg.get(k))
    try:
        cfg["body_scale"] = min(BODY_SCALE_MAX, max(BODY_SCALE_MIN, int(round(float(cfg.get("body_scale") or 100) / 5) * 5)))
    except (TypeError, ValueError):
        cfg["body_scale"] = 100
    cfg["theme"] = "dark" if cfg.get("theme") == "dark" else "light"
    try:
        cfg["current_year"] = int(cfg.get("current_year") or 0)
    except (TypeError, ValueError):
        cfg["current_year"] = 0
    return cfg


class ConfigError(Exception):
    """설정 파일이 있는데 읽지 못함(다른 프로그램이 잡고 있음 등): 기본값으로 덮어쓰지 않으려고 저장을 막는다."""


# 마지막 읽기 결과: error(읽지 못한 까닭) / broken(깨진 파일을 옮겨 둔 이름)
_state = {"error": None, "broken": None}


def _read(path, tries=10, wait=0.3):
    """설정 파일 읽기. 잠깐 잠긴 경우(백신 검사·업데이트 직후)를 위해 몇 번 다시 읽는다.
    없으면 None, 깨졌으면 ValueError, 끝내 못 읽으면 OSError."""
    last = None
    for i in range(tries):
        try:
            with open(path, encoding="utf-8") as f:
                return json.load(f)
        except FileNotFoundError:
            return None
        except OSError as e:
            last = e
            time.sleep(wait)
    raise last


def _set_aside(path):
    """깨진 설정 파일은 지우지 않고 옆에 이름을 바꿔 둔다(다음부터는 새 설정으로)."""
    name = f"{path.stem}.깨짐_{time.strftime('%Y%m%d_%H%M%S')}_{os.getpid()}_{int(time.time() * 1000) % 1000:03d}{path.suffix}"
    try:
        os.replace(path, path.with_name(name))
        return name
    except FileNotFoundError:  # 다른 스레드가 먼저 옮김
        return "(이미 옮겨 둠)"
    except OSError:
        return None


def load() -> dict:
    cfg = _fresh()
    path = config_path()
    try:
        saved = _read(path)
        _state["error"] = None
        if saved is not None and not isinstance(saved, dict):
            raise ValueError("설정 파일 형식이 아님")
    except ValueError:
        saved = None
        moved = _set_aside(path)
        if moved:
            _state["error"] = None
            _state["broken"] = moved
        else:  # 깨진 원본을 옮겨 두지 못하면 덮어쓰지 않는다
            _state["error"] = "설정 파일이 깨져 있는데 옆으로 옮겨 두지 못했습니다"
    except OSError as e:
        saved = None
        _state["error"] = f"{e.__class__.__name__}: {getattr(e, 'strerror', '') or e}"
    if isinstance(saved, dict):
        cfg.update({k: v for k, v in saved.items() if k in DEFAULTS})
    return _normalize(cfg)


def read_problem() -> dict:
    """화면 안내용: 마지막으로 읽을 때 생긴 문제."""
    return {"error": _state["error"], "broken": _state["broken"]}


def save(patch: dict) -> dict:
    """patch에 있는 알려진 키만 덮어쓴다. 쓰기 도중 꺼져도 깨지지 않게 임시 파일 후 교체."""
    with _lock:
        merged = load()
        if _state["error"]:
            raise ConfigError(f"설정 파일을 읽지 못해 저장하지 않았습니다({_state['error']}). 잠시 뒤 다시 시도하거나 앱을 다시 켜 주세요. 백신 프로그램이 파일을 잡고 있을 수 있습니다.")
        merged.update({k: v for k, v in (patch or {}).items() if k in DEFAULTS})
        merged = _normalize(merged)
        path = config_path()
        tmp = path.with_suffix(".tmp")
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(merged, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
        return merged


def reset_keys() -> dict:
    return save({k: "" for k in KEY_FIELDS})
