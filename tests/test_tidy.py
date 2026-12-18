"""자동 고치기(검토·내보내기, 사용자 지정 2026-12-18): 띄어쓰기·Tab·따옴표 정리, 마감 학생 포함, 되돌리기."""
import os
import sys
import tempfile

os.environ["SGB_DATA_DIR"] = tempfile.mkdtemp()
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import config  # noqa: E402
from app.api import Api  # noqa: E402
from app.textutil import tidy_text  # noqa: E402


def ok(r):
    assert r.get("ok"), r
    return r


def test_rules():
    T = lambda t: tidy_text(t)[0]
    assert T("평범한 한 칸 띄어쓰기. 1 : 2 ~ 3, 50%") == "평범한 한 칸 띄어쓰기. 1 : 2 ~ 3, 50%"
    assert tidy_text("그대로")[1] == 0
    assert T("두  칸과   세 칸") == "두 칸과 세 칸"
    assert T("  들여쓰기\n 둘째 줄\r\n\t셋째") == "들여쓰기\n둘째 줄\r\n셋째"
    assert T("줄 끝 \n마지막  ") == "줄 끝\n마지막"
    assert T("탐구함 . 그리고 , 왜 ? 좋다 ! (괄호 )") == "탐구함. 그리고, 왜? 좋다! (괄호)"
    assert T("탭\t사이") == "탭 사이"
    assert T("“인용”과 ‘말’, \"큰\" `등`") == "'인용'과 '말', '큰' '등'"
    assert T("줄바꿈은\n\n그대로") == "줄바꿈은\n\n그대로"


def test_api():
    config.save({"openrouter_key": "sk-test"})
    api = Api()
    ok(api.create_year(2026, "homeroom"))
    hr = ok(api.add_group({"kind": "homeroom", "grade": 2, "class_no": 3}))["id"]
    p = api.roster_from_text("20301\t김철수\n20302\t이영희\n20303\t박민수\n20304\t최지우")
    ok(api.roster_apply(hr, api.roster_build(hr, p["raw"], p["header"], p["columns"])["rows"]))
    ok(api.edit_final(hr, "career", "20301", "진로  탐구함 .\n 다음 줄"))  # 고칠 곳 3(저장할 때 글 앞뒤 띄어쓰기는 이미 지워짐)
    ok(api.edit_final(hr, "career", "20302", "“꿈”을  찾음"))         # 마감 학생
    ok(api.set_closed(hr, "career", "20302", True))
    ok(api.edit_final(hr, "career", "20303", "고칠 곳 없음."))
    ok(api.edit_final(hr, "career", "20304", "비활성  학생"))
    ok(api.set_active(hr, ["20304"], False, False))

    st = ok(api.finals_tidy_view(hr, "career"))["students"]
    assert [x["student_no"] for x in st] == ["20301", "20302"], st  # 고칠 곳 없는 학생·비활성 제외, 마감 포함
    assert st[0]["after"] == "진로 탐구함.\n다음 줄" and st[0]["count"] == 3 and st[0]["bytes_after"] < st[0]["bytes_before"]
    assert st[1]["closed"] and st[1]["after"] == "'꿈'을 찾음"

    # 미리보기 뒤 글이 바뀌면 전부 취소
    bad = [{"student_no": x["student_no"], "before": x["before"]} for x in st]
    bad[0]["before"] = "다른 글"
    assert not api.finals_tidy(hr, "career", bad)["ok"]
    assert ok(api.student_view(hr, "career", "20302"))["final"]["text"] == "“꿈”을  찾음"

    picks = [{"student_no": x["student_no"], "before": x["before"]} for x in st]
    assert ok(api.finals_tidy(hr, "career", picks, "req-1"))["count"] == 2
    assert ok(api.finals_tidy(hr, "career", picks, "req-1"))["count"] == 2  # 같은 요청 두 번은 한 번만
    v1 = ok(api.student_view(hr, "career", "20301"))["final"]
    v2 = ok(api.student_view(hr, "career", "20302"))["final"]
    assert v1["text"] == "진로 탐구함.\n다음 줄" and v2["text"] == "'꿈'을 찾음" and v2["closed"], (v1, v2)  # 마감은 그대로
    assert ok(api.finals_tidy_view(hr, "career"))["students"] == []
    rows = ok(api.export_preview(hr, "career"))["rows"]
    assert {r["student_no"]: r["text"] for r in rows}["20301"] == "진로 탐구함.\n다음 줄"

    # 되돌리기: 그 뒤 고친 학생은 그대로
    ok(api.edit_final(hr, "career", "20301", "그 뒤 직접 고침"))
    u = ok(api.finals_tidy_undo())
    assert u["count"] == 1 and u["skipped"] == 1
    assert ok(api.student_view(hr, "career", "20302"))["final"]["text"] == "“꿈”을  찾음"
    assert ok(api.student_view(hr, "career", "20302"))["final"]["closed"]
    assert ok(api.student_view(hr, "career", "20301"))["final"]["text"] == "그 뒤 직접 고침"
    assert not api.finals_tidy_undo()["ok"]  # 한 번만


if __name__ == "__main__":
    test_rules()
    test_api()
    print("TIDY OK")
