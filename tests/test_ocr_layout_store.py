"""단 나누기 설정(사용자 지정 2026-11-26): 저장할 때 배치, 읽은 뒤 바꾸면 다시 부르지 않고 다시 배치, 고른 것 정리."""
import os
import sys
import tempfile

os.environ["SGB_DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import config, openrouter  # noqa: E402
from app.api import Api  # noqa: E402
from tests.test_ocr_layout import page  # noqa: E402

PDF = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "ocr_dummy", "dummy.pdf")
openrouter.balance = lambda key: 1.0


class W:
    def create_file_dialog(self, *a, **k):
        return (PDF,)

    def evaluate_js(self, js):
        pass


def ok(r):
    assert r.get("ok"), r
    return r


def test_store_and_switch():
    config.save({"openrouter_key": "sk", "models": ["m", "", "", ""], "clova_url": "https://x", "clova_secret": "s"})
    api = Api()
    api.attach(W())
    ok(api.create_year(2026, "homeroom"))
    hr = ok(api.add_group({"kind": "homeroom", "grade": 1, "class_no": 3}))["id"]
    bid = ok(api.inbox_create("2단", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid))
    ib = api._ib()
    ib.scan_set_mode(bid, "clova", 1)
    ib.scan_store(bid, "clova", pages=[page(), page(deg=3)])
    r = ok(api.inbox_scan_compare(bid, 0))
    assert r["layout"]["cols"] == 2 and r["final"].split("\n")[0].startswith("L0_0") and r["final"].split("\n")[8].startswith("R0_0"), r["final"]
    g = ok(api.inbox_scan_groups(bid, [0, 1], []))
    assert g["cols"] == "auto" and g["has_words"] and g["layouts"][1]["cols"] == 2

    # 나누지 않음으로 바꾸면 CLOVA 줄 그대로(다시 부르지 않음)
    res = ok(api.inbox_scan_set_cols(bid, "off"))
    assert res["changed"] == [0, 1]
    assert ok(api.inbox_scan_compare(bid, 0))["final"] == "섞인 원래 줄"
    # 다시 자동으로
    ok(api.inbox_scan_set_cols(bid, "auto"))
    assert ok(api.inbox_scan_compare(bid, 1))["final"].startswith("L0_0")
    assert not api.inbox_scan_set_cols(bid, "x")["ok"]

    # 읽을 단: 오른쪽만 → 오른쪽 단 줄만, 그림 위치(cut)도 알려 줌
    ok(api.inbox_scan_set_cols(bid, "auto", "right"))
    r = ok(api.inbox_scan_compare(bid, 0))
    assert r["final"].split("\n")[0].startswith("R0_0") and "L0_0" not in r["final"], r["final"]
    assert r["layout"]["side"] == "right" and len(r["layout"]["cut"]) == 2
    from app import ocr_layout
    assert 0.4 < ocr_layout.cut_frac({"w": 1400, "layout": r["layout"]}) < 0.6

    # Qwen 결과가 있는 하이브리드에서 읽을 단을 바꾸면 Qwen 결과는 지움(그림 범위가 달라짐)
    ib.scan_set_mode(bid, "hybrid", 1, 0.1, "q")
    ib.scan_store(bid, "ai", ai_page=(0, {"lines": [{"text": "R0_0", "unreadable": False}], "figures": [], "cost": 0}))
    res = ok(api.inbox_scan_set_cols(bid, "auto", "both"))
    assert res["ai_reset"] == 1
    assert not any(ib._scan(bid)[1]["ai"]["pages"])
    # 단 나누기만 바꾸면 Qwen 결과는 그대로
    ib.scan_store(bid, "ai", ai_page=(0, {"lines": [{"text": "x", "unreadable": False}], "figures": [], "cost": 0}))
    assert ok(api.inbox_scan_set_cols(bid, "two", "both"))["ai_reset"] == 0


def test_grid_page_uses_qwen():
    """원고지 쪽(v1.1.9): 아무것도 안 골랐으면 Qwen 글을 통째로, [CLOVA 선택]하면 CLOVA 글."""
    from tests.test_ocr_layout import word
    ws = [word("가", 60 + k * 60, 100 + i * 50, 100 + k * 60, 130 + i * 50) for i in range(8) for k in range(20) if k not in (9, 10)]
    grid = {"lines": [{"text": "가 가 나 가", "box": None}], "w": 1400, "h": 1000, "fail": "", "words": ws}
    api = Api()
    api.attach(W())
    hr = ok(api.add_group({"kind": "club", "name": "원고지반"}))["id"]
    bid = ok(api.inbox_create("원고지", hr, "club"))["id"]
    ok(api.inbox_scan_pick(bid))
    ib = api._ib()
    ib.scan_set_mode(bid, "hybrid", 1, 0.0, "q")
    ib.scan_store(bid, "clova", pages=[grid, grid])  # dummy.pdf는 2쪽
    for p in (0, 1):
        ib.scan_store(bid, "ai", ai_page=(p, {"lines": [{"text": "한문을 배우는 이유", "unreadable": False}], "figures": [], "cost": 0}))
    r = ok(api.inbox_scan_compare(bid, 0))
    assert r["grid"] and r["pick"] == "qwen" and r["auto"] and r["unreviewed"] == 0 and r["final"] == "한문을 배우는 이유", r
    # 기본값 '나누지 않음'에서도 원고지로 보고 Qwen 글을 기본으로(Codex 검토 4)
    ok(api.inbox_scan_set_cols(bid, "off", "both"))
    r = ok(api.inbox_scan_compare(bid, 0))
    assert r["grid"] and r["pick"] == "qwen" and r["final"] == "한문을 배우는 이유", r
    ok(api.inbox_scan_set_cols(bid, "auto", "both"))
    r = ok(api.inbox_scan_decide(bid, 0, {"all_clova": True}))
    assert r["pick"] == "clova" and r["final"] == "가 가 나 가", r["final"]
    r = ok(api.inbox_scan_decide(bid, 0, {"reset": True}))
    assert r["final"] == "한문을 배우는 이유"
    # 조합: 원고지 쪽이면 CLOVA를 믿지 말라는 참고를 붙여 보냄
    from app import ocr_compare
    assert "원고지" in ocr_compare.merge_user("a", "b", True) and "원고지" not in ocr_compare.merge_user("a", "b")


def test_crop_png():
    from app import ocr_vision
    full = ocr_vision.render_png(PDF, 0, 0.0, width=400)
    right = ocr_vision.render_png(PDF, 0, 0.1, width=400, keep=("right", 0.5))
    left = ocr_vision.render_png(PDF, 0, 0.0, width=400, keep=("left", 0.3))
    import struct
    wh = lambda png: struct.unpack(">II", png[16:24])  # noqa: E731 — PNG IHDR 너비·높이
    assert wh(full)[0] == 400 and wh(right) == (200, wh(full)[1]) and wh(left)[0] == 120, (wh(full), wh(right), wh(left))


def test_manual_gutter():
    """단 경계 직접 옮기기(사용자 지정 2026-12-04): CLOVA를 다시 부르지 않고 그 쪽만 다시 배치, 한쪽만 읽으면 그 쪽 그림 AI 결과 지움."""
    api = Api()
    api.attach(W())
    api.create_year(2026, "homeroom")  # 앞 테스트에서 이미 만들었으면 그대로
    g = api.add_group({"kind": "homeroom", "grade": 1, "class_no": 3})
    hr = g["id"] if g.get("ok") else api._db().groups()[0]["id"]
    bid = ok(api.inbox_create("경계", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid))
    ib = api._ib()
    ib.scan_set_mode(bid, "clova", 1)
    ib.scan_store(bid, "clova", pages=[page(), page()])
    # 경계를 왼쪽 단 안쪽(x≈280, 20%)으로 옮기면 L 낱말 일부가 오른쪽으로 감
    r = ok(api.inbox_scan_set_gutter(bid, 0, 0.2))
    assert r["set"]["changed"] and r["gx_manual"] == 0.2 and r["layout"]["manual"]
    assert abs(r["layout"]["line"][0] - 280) < 1, r["layout"]
    assert r["final"].split("\n")[0] == "L0_0 L0_1", r["final"]
    assert ok(api.inbox_scan_compare(bid, 1))["gx_manual"] is None  # 다른 쪽은 그대로
    # 단 나누기를 다시 바꿔도 직접 옮긴 경계는 남음
    ok(api.inbox_scan_set_cols(bid, "two", "both"))
    assert ok(api.inbox_scan_compare(bid, 0))["final"].split("\n")[0] == "L0_0 L0_1"
    # 자동으로 되돌리기
    r = ok(api.inbox_scan_set_gutter(bid, 0, None))
    assert r["gx_manual"] is None and not r["layout"].get("manual") and r["final"].split("\n")[0].startswith("L0_0 L0_1 L0_2")
    assert not api.inbox_scan_set_gutter(bid, 0, 0.99)["ok"] and not api.inbox_scan_set_gutter(bid, 0, 0.1)["ok"]  # 20~80%만
    # 오른쪽만 + 그림 AI 결과가 있으면 그 쪽 결과만 지움
    ok(api.inbox_scan_set_cols(bid, "auto", "right"))
    ib.scan_set_mode(bid, "hybrid", 1, 0.1, "q")
    for p in (0, 1):
        ib.scan_store(bid, "ai", ai_page=(p, {"lines": [{"text": "R0_0", "unreadable": False}], "figures": [], "cost": 0}))
    assert ok(api.inbox_scan_decide(bid, 0, {"page": "qwen"}))["final"] == "R0_0"  # Qwen 글을 골라 둠
    r = ok(api.inbox_scan_set_gutter(bid, 0, 0.45))
    assert r["set"]["ai_reset"] == 1
    pages = ib._scan(bid)[1]["ai"]["pages"]
    assert not pages[0] and pages[1]
    # 지운 그림 AI 글이 최종 글로 남지 않음: 다시 읽기 전까지 새 경계의 CLOVA 글(Codex 검토 1)
    final = ib._scan(bid)[1]["ocr"][0]
    assert final == r["final"] and final.startswith("R0_0") and final != "R0_0", final
    from app import ocr_layout
    assert abs(ocr_layout.cut_frac({"w": 1400, "layout": r["layout"]}) - 0.45) < 0.01
    # 기울어진 쪽도 직접 정한 경계는 곧은 세로선: 점선·자르기 위치가 같음(Codex 검토 2)
    from tests.test_ocr_layout import page as tpage
    ib.scan_store(bid, "clova", pages={1: tpage(deg=4)})
    r = ok(api.inbox_scan_set_gutter(bid, 1, 0.5))
    ln = r["layout"]["line"]
    assert ln[0] == ln[2] == 700 and r["layout"]["cut"] == [700, 700], r["layout"]
    # 단 나누기 바꾸기에서 읽을 단을 바꿔 그림 AI 결과를 지우면 최종 글도 바로 CLOVA 글로(Codex 검토 1)
    for p in (0, 1):  # 두 쪽 모두 받아 엔진이 다 모인 상태로
        ib.scan_store(bid, "ai", ai_page=(p, {"lines": [{"text": "옛 AI 글", "unreadable": False}], "figures": [], "cost": 0}))
    assert ok(api.inbox_scan_decide(bid, 0, {"page": "qwen"}))["final"] == "옛 AI 글"
    assert ok(api.inbox_scan_set_cols(bid, "auto", "both"))["ai_reset"] >= 1
    final = ib._scan(bid)[1]["ocr"][0]
    assert "옛 AI 글" not in final and final.startswith("L0_0"), final
    # 한 쪽 다시 시도 등 OCR이 도는 중에는 경계·단 나누기 저장을 막음(Codex 검토 3)
    api._busy.acquire()
    try:
        assert "진행 중" in api.inbox_scan_set_gutter(bid, 0, 0.5)["error"]
        assert "진행 중" in api.inbox_scan_set_cols(bid, "two", "both")["error"]
    finally:
        api._busy.release()
    # 나누지 않음 + 둘 다에서는 옮길 수 없음
    ok(api.inbox_scan_set_cols(bid, "off", "both"))
    assert not api.inbox_scan_set_gutter(bid, 1, 0.5)["ok"]


def test_manual_gutter_keeps_frozen():
    """경계를 옮겨도 줄이 그대로면 굳혀 둔 예전 글을 그대로, 줄이 바뀌면 새 글로 + 예전 조합 글은 지움(Codex 검토 5)."""
    import json
    api = Api()
    api.attach(W())
    api.create_year(2026, "homeroom")
    g = api.add_group({"kind": "homeroom", "grade": 1, "class_no": 3})
    hr = g["id"] if g.get("ok") else api._db().groups()[0]["id"]
    bid = ok(api.inbox_create("굳힌 글", hr, "career"))["id"]
    ok(api.inbox_scan_pick(bid))
    ib = api._ib()
    ib.scan_set_mode(bid, "clova", 1)
    ib.scan_store(bid, "clova", pages=[page(), page()])
    b = ib.batch(bid)
    meta = b["meta"]
    meta["scan"]["frozen"] = ["예전 글", None]
    meta["scan"]["ocr"][0] = "예전 글"
    meta["scan"].setdefault("review", {})["0"] = {"m": {"text": "예전 조합"}}
    with ib.d.tx() as c:
        ib._touch(c, bid, meta=json.dumps(meta, ensure_ascii=False))
    r = ok(api.inbox_scan_set_gutter(bid, 0, 0.5))  # 여백(560~760) 안: 줄 그대로
    assert not r["set"]["changed"] and r["final"] == "예전 글", r["final"]
    r = ok(api.inbox_scan_set_gutter(bid, 0, 0.2))  # 줄이 바뀜
    assert r["set"]["changed"] and r["final"].startswith("L0_0 L0_1\n"), r["final"]
    assert "m" not in (ib.batch(bid)["meta"]["scan"]["review"].get("0") or {})


if __name__ == "__main__":
    test_store_and_switch()
    test_grid_page_uses_qwen()
    test_crop_png()
    test_manual_gutter()
    test_manual_gutter_keeps_frozen()
    print("LAYOUT STORE OK")
