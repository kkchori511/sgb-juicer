"""Mac 확인용 데모(시연용 예시 세트): 원문·AI 결과가 미리 든 자료로 앱 창을 띄운다(사용자 지정 2026-12-15).

- 예시 세트: 개발 폴더 showcase/ (git 제외). 없으면 scripts/make_showcase.py로 먼저 만든다.
- 켤 때마다 예시 세트를 임시 폴더로 복사해 쓴다(눌러 본 흔적이 원본에 남지 않게).
- [AI 변환]은 시험용 가짜 응답(500자 안팎, 키·크레딧 쓰지 않음).
- 확인용 자료를 미리 넣는다(수정 상황에 맞게 바꿈): AI 실행 창 📋 최근 추가 요구 사항 3개, 대수(2학년 4반) 세특 20401 맨 위 '데모: 긴 AI 결과' — 1000바이트 안팎 AI 결과가 붙어 있어 눌러만 보면 된다.
  확인할 화면이 바뀌면 FIX_* 값을 그 확인에 맞게 바꾼다(사용자 지정: 데모는 항상 눌러만 보면 확인되게).
- 실행: .venv/bin/python scripts/demo_showcase.py  (껐다 켜도 남는지 볼 때는 --keep: 바로 전 복사본을 이어 씀)
"""
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "showcase", "생기부착즙기_데이터")
if not os.path.isdir(SRC):
    subprocess.run([sys.executable, os.path.join(ROOT, "scripts", "make_showcase.py"), os.path.join(ROOT, "showcase")], check=True)
# --keep: 바로 전 데모의 복사본을 그대로 이어 씀(껐다 켜도 남는지 확인할 때). 없으면 새로 복사
LAST = os.path.join(ROOT, "showcase", ".last_demo")
KEEP = "--keep" in sys.argv[1:]
prev = open(LAST, encoding="utf-8").read().strip() if KEEP and os.path.exists(LAST) else ""
if prev and os.path.isdir(prev):
    DATA = prev
else:
    KEEP = False
    DATA = os.path.join(tempfile.mkdtemp(prefix="sgb-showcase-"), "생기부착즙기_데이터")
    shutil.copytree(SRC, DATA)
    with open(LAST, "w", encoding="utf-8") as f:
        f.write(DATA)
os.environ["SGB_DATA_DIR"] = DATA
os.chdir(ROOT)
sys.path.insert(0, ROOT)

from app import openrouter  # noqa: E402

_LONG = ("(시험용 AI 결과) 수업 시간에 다룬 개념을 실제 상황에 적용해 보려는 태도가 돋보이며, 모르는 부분은 스스로 질문을 만들어 해결 방법을 찾아감. "
         "모둠 활동에서 자료를 조사하고 정리하는 역할을 맡아 친구들이 이해하기 쉽도록 그림과 표로 다시 정리해 발표함. "
         "발표 뒤에는 친구들의 질문을 메모하여 보완할 점을 찾고 보고서를 고쳐 다시 제출하는 등 끝까지 책임감 있게 과제를 마무리함. "
         "풀이 과정에서 실수한 부분을 오답 노트에 꼼꼼히 기록하고 비슷한 유형의 문제를 직접 만들어 풀어 보며 개념을 단단히 다짐. "
         "원문: ")


_NEXT = []  # 미리 넣는 확인용 결과(있으면 먼저 돌려줌)
FIX_TITLE = "데모: 긴 AI 결과"
FIX_SRC = "로그함수 그래프 탐구 발표. 지진 규모 사례 조사. 질문 받고 보고서 보완. 오답 노트. 모둠에서 계산기 사용법 알려 줌."
FIX_AI = ("(데모용 1000바이트 결과) 지수함수와 로그함수의 관계를 그래프로 비교하는 탐구에서 두 함수가 직선 y=x에 대해 대칭임을 직접 점을 찍어 확인하고, 그 까닭을 역함수의 정의로 설명함. "
          "지진의 규모와 소리의 크기처럼 로그가 쓰이는 실제 사례를 조사해, 규모가 1 커질 때 에너지가 약 32배 늘어난다는 사실을 상용로그 계산으로 보여 주어 친구들의 이해를 도움. "
          "발표 뒤 받은 질문을 정리하여 밑이 1보다 작을 때의 그래프 변화를 추가로 탐구하고 보고서를 보완해 다시 제출함. "
          "계산 과정에서 생긴 실수를 오답 노트에 기록하고 비슷한 문제를 직접 만들어 풀며 개념을 단단히 다짐. "
          "모둠 활동에서는 공학용 계산기 사용법을 친구들에게 알려 주며 모두가 같은 속도로 과제를 마치도록 이끌었고, 수업 뒤에도 남아 질문함.")


def _fake_chat(key, model, system, user, privacy_block=False, history=None):
    if _NEXT:
        return _NEXT.pop(0), 0.0
    if openrouter._cancel.wait(2):
        raise openrouter.Cancelled()
    return _LONG + user.replace("\n", " ")[:200], 0.0004


openrouter.chat = _fake_chat
openrouter.balance = lambda key: 4.25


def seed_fix():
    from app.api import Api
    api = Api()
    # 예시 세트는 키·모델을 비워 둠 → 복사본에만 시험용 키·모델(가짜 응답이라 실제로 부르지 않음)
    api.save_config({"openrouter_key": "sk-demo-not-real", "models": ["google/gemini-3.6-flash", "", "", "", ""],
                     # AI 실행 확인 창 📋 최근 추가 요구 사항 확인용(앞이 최근)
                     "extra_hist": ["숫자는 빼 주고 탐구 과정을 더 강조해 줘", "두 문장으로 짧게, 마지막은 성장한 점으로 끝내 줘",
                                    "교과 개념어(지수함수, 로그함수, 역함수)를 꼭 넣고 활동 순서대로 써 줘. 발표 뒤 보완한 내용도 빠뜨리지 말 것"]})
    import glob
    import sqlite3
    db = sqlite3.connect(glob.glob(os.path.join(DATA, "*학년도.sqlite"))[0])
    gid = db.execute("select id from groups where name = '대수'").fetchone()[0]
    db.close()
    r = api.add_record(gid, "subject", "20401", {"content": FIX_SRC, "title": FIX_TITLE})
    _NEXT.append(FIX_AI)
    a = api.ai_record(r["id"])
    if not a.get("ok"):
        raise SystemExit(f"확인용 기록 넣기 실패: {a.get('error')}")


if __name__ == "__main__":
    if not KEEP:
        seed_fix()
    print(f"데모 자료(복사본): {DATA}", flush=True)
    from app.main import main

    sys.argv = [os.path.join(ROOT, "run.py")]  # pywebview는 실행 파일 폴더를 앱 루트로 본다
    main()
