"""v1.1.10 OCR 개편(사용자 지정 2026-12-03): CLOVA·Qwen·Gemini 중 1~2개, 두 개면 쪽 전체 나란히·먼저 고른 엔진이 기본·덜 비슷하면 확인 필요."""
import os
import sys
import tempfile
import time

os.environ["SGB_DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import config, ocr, ocr_compare as oc, ocr_vision as ov, openrouter  # noqa: E402
from app.api import Api  # noqa: E402

PDF = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "ocr_dummy", "dummy.pdf")
openrouter.balance = lambda key: 1.0
SENT = []  # (모델, 쪽)


def L(t):
    return {"lines": [{"text": x, "box": None} for x in t.split("\n")]}


def Q(t):
    return {"lines": [{"text": x, "unreadable": False} for x in t.split("\n")], "figures": [], "cost": 0.001, "provider": "p", "model": "m"}


TEXT = {"qwen/qwen3-vl-235b-a22b-instruct": ["탐구 주제 빛과 광합성", "둘째 쪽 결과 정리"],
        "google/gemini-3.1-flash-lite": ["탐구 주제 빛과 광합성", "전혀 다른 글자들이 나옵니다 가나다라"]}


MASKS = []


def fake_render(pdf, page, mask=0.0, width=1400, keep=None):
    MASKS.append(mask)
    return f"P{page}".encode()


def fake_read(key, model, png, post=None):
    p = int(png.decode()[1:])
    SENT.append((model, p))
    return {**Q(TEXT[model][p]), "model": model}


ov.render_png = fake_render
ov.read_page = fake_read
ocr.ocr_pdf_pages = lambda *a, pages=None, on_chunk=None, **k: on_chunk({p: L(["탐구 주제 빛과 광합성", "둘째 쪽 결과 정리"][p]) for p in pages}) or []


def ocr_compare_locked(ib, bid):
    return oc.locked_mask(ib.batch(bid)["meta"]["scan"])


class W:
    def create_file_dialog(self, *a, **k):
        return (PDF,)

    def evaluate_js(self, js):
        pass


def ok(r):
    assert r.get("ok"), r
    return r


def wait_idle(api):
    for _ in range(200):
        if api._busy.acquire(blocking=False):
            api._busy.release()
            return
        time.sleep(0.05)
    raise AssertionError("OCR이 끝나지 않음")


def test_engines():
    config.save({"openrouter_key": "sk", "models": ["m", "", "", ""], "clova_url": "https://x", "clova_secret": "s"})
    api = Api()
    api.attach(W())
    ok(api.create_year(2026, "homeroom"))
    hr = ok(api.add_group({"kind": "homeroom", "grade": 1, "class_no": 3}))["id"]

    # 고르기 검사: 0개·3개·같은 엔진 두 번·없는 엔진은 막음
    bid = ok(api.inbox_create("엔진", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid))
    for bad in ([], ["clova", "qwen", "gemini"], ["qwen", "qwen"], ["tesseract"]):
        assert not api.inbox_scan_ocr(bid, 1, bad, {"mask": 0.14})["ok"], bad

    # Gemini 단독: 설정의 Gemini 모델로, 최종 글은 Gemini 글
    ok(api.inbox_scan_ocr(bid, 1, ["gemini"], {"mask": 0.14})); wait_idle(api)
    assert {m for m, _ in SENT} == {"google/gemini-3.1-flash-lite"}, SENT
    g = ok(api.inbox_scan_groups(bid))
    assert g["engines"] == ["gemini"] and g["page_texts"][1].startswith("전혀 다른") and g["review"] == []

    # Gemini(기본) + Qwen: Qwen만 더 읽고(Gemini 다시 안 보냄), 쪽 1은 많이 달라 '확인 필요', 고르지 않으면 Gemini 글
    SENT.clear()
    r = ok(api.inbox_scan_ocr(bid, 1, ["gemini", "qwen"], {"mask": 0.14})); wait_idle(api)
    assert r["vision"] == {"gemini": 0, "qwen": 2} and {m for m, _ in SENT} == {"qwen/qwen3-vl-235b-a22b-instruct"}, (r, SENT)
    g = ok(api.inbox_scan_groups(bid))
    assert g["engines"] == ["gemini", "qwen"]
    assert not g["review"][0]["need"] and g["review"][0]["ratio"] == 1.0
    assert g["review"][1]["need"] and g["review"][1]["pick"] == "gemini" and g["review"][1]["auto"]
    c = ok(api.inbox_scan_compare(bid, 1))
    assert c["texts"] == {"gemini": "전혀 다른 글자들이 나옵니다 가나다라", "qwen": "둘째 쪽 결과 정리"} and c["final"].startswith("전혀 다른")
    c = ok(api.inbox_scan_decide(bid, 1, {"page": "qwen"}))
    assert c["final"] == "둘째 쪽 결과 정리" and not c["need"] and c["pick"] == "qwen" and not c["auto"]
    # 이 묶음에 없는 엔진은 고를 수 없음(고른 것 없음으로)
    c = ok(api.inbox_scan_decide(bid, 1, {"page": "clova"}))
    assert c["pick"] == "gemini" and c["auto"]

    # CLOVA + Gemini: Gemini가 한 쪽 실패 → 그 쪽은 CLOVA 글, [이 쪽 다시 시도]는 Gemini로
    bid2 = ok(api.inbox_create("CLOVA+Gemini", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid2))
    ib = api._ib()
    ib.scan_set_mode(bid2, ["clova", "gemini"], 1, 0.14, {"gemini": "google/gemini-3.1-flash-lite"})
    ib.scan_store(bid2, "clova", pages=[L("첫 쪽 글"), L("둘째 쪽 글")])
    ib.scan_store(bid2, "gemini", ai_page=(0, Q("첫 쪽 글")))
    ib.scan_store(bid2, "gemini", ai_page=(1, {"error": "OpenRouter가 응답하지 않습니다", "sent": True}))
    c = ok(api.inbox_scan_compare(bid2, 1))
    assert c["errors"] == {"gemini": "OpenRouter가 응답하지 않습니다"} and c["pick"] == "clova" and c["final"] == "둘째 쪽 글"
    assert ok(api.inbox_scan_groups(bid2))["review"][1]["errors"] == ["gemini"]
    SENT.clear()
    TEXT["google/gemini-3.1-flash-lite"][1] = "둘째 쪽 글"
    r = ok(api.inbox_scan_retry_ai(bid2, 1, "gemini"))
    assert SENT == [("google/gemini-3.1-flash-lite", 1)] and r["texts"]["gemini"] == "둘째 쪽 글" and not r["errors"]
    assert not api.inbox_scan_retry_ai(bid2, 1, "qwen")["ok"]  # 이 묶음에서 읽지 않은 엔진

    # 조합하기: 두 엔진 이름을 붙여 보냄
    sent = []
    openrouter.chat = lambda key, model, system, user, privacy_block=False, history=None: (sent.append(user), ('{"text": "합친 글"}', 0.001))[1]
    ok(api.inbox_scan_merge(bid2, 0, 0))
    assert "[CLOVA]" in sent[-1] and "[Gemini]" in sent[-1]

    # 중지 뒤 [받은 쪽까지만 쓰기](7번): 받은 쪽은 쓰고, 아무 엔진도 못 읽은 쪽은 뺀 쪽으로, 나중에 그 쪽만 다시 읽음
    bid3 = ok(api.inbox_create("중지", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid3))
    ib.scan_set_mode(bid3, ["clova", "gemini"], 1, 0.14, {"gemini": "google/gemini-3.1-flash-lite"})
    assert not api.inbox_scan_use_partial(bid3)["ok"]  # 받은 쪽이 없으면 막음
    ib.scan_store(bid3, "clova", pages={0: L("받은 첫 쪽")})
    assert ib.batch(bid3)["meta"]["scan"]["ocr"] is None  # 다 받기 전에는 넘어가지 않음(받은 것은 저장됨)
    r = ok(api.inbox_scan_use_partial(bid3))
    assert r["skipped"] == [1], r
    g = ok(api.inbox_scan_groups(bid3))
    assert g["page_texts"][0] == "받은 첫 쪽" and g["skipped"] == [1] and g["review"][0]["errors"] == ["gemini"]
    SENT.clear()
    ok(api.inbox_scan_ocr(bid3, 1, ["clova", "gemini"], {"mask": 0.14})); wait_idle(api)
    assert sorted(p for _, p in SENT) == [0, 1]  # Gemini는 못 받은 두 쪽만, CLOVA는 1쪽만(가짜 CLOVA가 받은 쪽만 채움)
    g = ok(api.inbox_scan_groups(bid3))
    assert g["page_texts"][1] == "둘째 쪽 결과 정리" and not g["review"][1]["errors"], g
    assert g["skipped"] == []  # 자동으로 뺀 쪽은 다시 읽으면 되살아남

    # Codex 검토 2: v1.1.9 묶음은 그때의 쪽별 최종 글을 굳혀 둠 — 다른 쪽을 고쳐도 그대로, 그 쪽을 새로 고르면 새 방식
    bid4 = ok(api.inbox_create("예전 묶음", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid4))
    b4 = ib.batch(bid4)
    sc4 = b4["meta"]["scan"]
    sc4.update({"mode": "hybrid", "clova": [L("첫 쪽 글"), L("둘째 쪽 글")],
                "ai": {"pages": [Q("첫 쪽 글"), Q("둘째 쪽 글")], "mask": 0.14, "model": "q"},
                "review": {"0": {"d": {"d0": {"pick": "ai"}}}}, "ocr": ["예전 첫 쪽", "예전 둘째 쪽"], "starts": [0, 1], "skipped": []})
    import json as _json
    with ib.d.tx() as cur:
        ib._touch(cur, bid4, meta=_json.dumps(b4["meta"], ensure_ascii=False))
    c = ok(api.inbox_scan_decide(bid4, 1, {"page": "qwen"}))
    assert c["final"] == "둘째 쪽 글"
    g = ok(api.inbox_scan_groups(bid4))
    assert g["page_texts"][0] == "예전 첫 쪽" and g["review"][0]["pick"] == "frozen", g
    assert ok(api.inbox_scan_compare(bid4, 0))["pick"] == "frozen"  # 처음 열 때도 굳힌 글 기준으로 표시(2차 검토 5)
    ok(api.inbox_scan_decide(bid4, 0, {"figs": False}))  # 그림 설명 켜고 끄기도 실제 글에 반영되게 새 방식으로(2차 검토 5)
    assert ok(api.inbox_scan_groups(bid4))["page_texts"][0] == "첫 쪽 글"
    # 3차 검토 4: 예전 쪽은 그림 설명을 껐다 켜도 예전 규칙으로 계산(원래 글로 돌아옴) — 실제 더미 학습지로
    from app import ocr as _ocr
    import json as _j2
    FX = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "ocr_dummy")
    cr = _j2.load(open(os.path.join(FX, "clova_raw.json"), encoding="utf-8"))
    qp = _j2.load(open(os.path.join(FX, "qwen_p1.json"), encoding="utf-8"))["result"]
    cp0 = _ocr.image_lines(cr["images"][0])
    old = oc.resolve(oc.compare(cp0, qp, 0.14), {}, True, qp)  # v1.1.9가 만든 글(고르지 않은 쪽)
    bid6 = ok(api.inbox_create("예전 그림", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid6))
    b6 = ib.batch(bid6)
    b6["meta"]["scan"].update({"mode": "hybrid", "clova": [cp0, cp0], "ai": {"pages": [qp, qp], "mask": 0.14, "model": "q"},
                               "review": {}, "ocr": [old, old], "starts": [0, 1], "skipped": []})
    with ib.d.tx() as cur:
        ib._touch(cur, bid6, meta=_json.dumps(b6["meta"], ensure_ascii=False))
    ok(api.inbox_scan_decide(bid6, 0, {"figs": False}))
    back = ok(api.inbox_scan_decide(bid6, 0, {"figs": True}))["final"]
    assert back == old.strip(), (back, old)
    ok(api.inbox_scan_decide(bid4, 0, {"page": "clova"}))
    assert ok(api.inbox_scan_groups(bid4))["page_texts"][0] == "첫 쪽 글"

    # Codex 검토 6: Gemini 글(머리글 가림)을 쓰는 쪽도 CLOVA가 읽은 학번·이름으로 매칭
    bid5 = ok(api.inbox_create("신원", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid5))
    ib.scan_set_mode(bid5, ["gemini", "clova"], 1, 0.14, {"gemini": "google/gemini-3.1-flash-lite"})
    ib.scan_store(bid5, "clova", pages=[L("학번: 10301 이름: 김가나\n본문 하나"), L("학번: 10302 이름: 이다라\n본문 둘")])
    ib.scan_store(bid5, "gemini", ai_page=(0, Q("본문 하나")))
    ib.scan_store(bid5, "gemini", ai_page=(1, Q("본문 둘")))
    g = ok(api.inbox_scan_groups(bid5))
    assert [(x["ext_no"], x["ext_name"]) for x in g["groups"]] == [("10301", "김가나"), ("10302", "이다라")], g["groups"]
    assert g["groups"][0]["content"] == "본문 하나"
    # 2차 검토 4: CLOVA에서 찾은 학번은 매칭에만 — 그림 AI 본문의 같은 숫자는 지우지 않음
    ib.scan_store(bid5, "gemini", ai_page=(0, Q("실험 번호 10301 조건에서 비교했다.")))
    g = ok(api.inbox_scan_groups(bid5))
    assert g["groups"][0]["ext_no"] == "10301" and "10301" in g["groups"][0]["content"], g["groups"][0]
    # 3차 검토 1: 가림이 모자라 라벨 줄이 남았으면 그 줄은 지움(본문 숫자는 남김)
    ib.scan_store(bid5, "gemini", ai_page=(0, Q("학번: 10301 이름: 김가나\n실험 번호 77 조건에서 비교했다.")))
    g = ok(api.inbox_scan_groups(bid5))
    assert "김가나" not in g["groups"][0]["content"] and "77" in g["groups"][0]["content"], g["groups"][0]

    # Codex 검토 1·2차 1: 읽을 단을 바꿔 그림 AI 결과가 지워져도 이 묶음의 가림(14%)은 그대로 — 0%를 요청해도 14%로 보냄
    config.save({"ocr_ai_consent": False})
    MASKS.clear()
    ok(api.inbox_scan_ocr(bid5, 1, ["gemini", "clova"], {"mask": 0, "side": "left"})); wait_idle(api)
    assert MASKS and set(MASKS) == {0.14}, MASKS
    assert ocr_compare_locked(ib, bid5) == 0.14
    # Codex 검토 5: 그 묶음 OCR이 도는 중에는 매칭 확정을 막음
    api._ocr_bid = bid5
    r = api.inbox_scan_confirm(bid5, [0, 1], [])
    assert not r["ok"] and "진행 중" in r["error"]
    api._ocr_bid = None
    # 3차 검토 2: 매칭 확정이 먼저 끝난 묶음에는 OCR(남은 쪽 읽기 등)을 시작하지 않음
    ok(api.inbox_scan_confirm(bid5, [0, 1], []))
    r = api.inbox_scan_ocr(bid5, 1, ["gemini", "clova"], {"mask": 0.14})
    assert not r["ok"] and "매칭" in r["error"], r

    # 예전 묶음(mode만 있음)도 엔진 목록으로 읽힘
    assert oc.engines_of({"mode": "hybrid"}) == ["clova", "qwen"] and oc.engines_of({"mode": "ai"}) == ["qwen"]


if __name__ == "__main__":
    test_engines()
    print("OCR ENGINES OK")
