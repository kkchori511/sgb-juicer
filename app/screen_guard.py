"""창이 모니터 밖에 숨지 않게(사용자 지정 2026-12-15).

듀얼 모니터에서 바깥 모니터로 옮겨 둔 채 그 모니터를 빼면 창이 없는 자리에 남을 수 있다.
- 켤 때: 저장된 창 자리가 지금 모니터 어디에도 보이지 않으면 저장된 자리를 버린다(main.py → 본 모니터에 최대화).
- 켜 둔 동안: 몇 초마다 창 윗부분(제목 줄)이 어느 모니터에 보이는지 보고, 안 보이면 본 모니터로 옮겨 최대화한다.
  최소화한 창은 건드리지 않는다(최소화한 창은 화면 밖 자리로 잡히기도 함).
"""
import sys
import threading
import time

# Windows에서만 쓴다(배포 대상). Mac(개발용)은 모니터 좌표 기준이 창 좌표와 달라(아래 왼쪽 기준) 잘못 옮길 수 있어 끈다.
ON = sys.platform == "win32"

TITLE_H = 40  # 창 윗부분(제목 줄) 높이로 보는 값
MIN_W, MIN_H = 120, 20  # 모니터에 이만큼은 걸쳐 있어야 보인다고 본다
EVERY = 3  # 초


def _screens():
    try:
        import webview

        return [(s.x, s.y, s.width, s.height) for s in webview.screens if s.width > 0 and s.height > 0]
    except Exception:
        return []


def visible(x, y, w, screens):
    """창 윗부분(x, y, w, TITLE_H)이 어느 모니터에 MIN_W×MIN_H 넘게 걸쳐 있나. 모니터 목록을 못 받으면 보인다고 본다."""
    if not screens:
        return True
    for sx, sy, sw, sh in screens:
        ow = min(x + w, sx + sw) - max(x, sx)
        oh = min(y + TITLE_H, sy + sh) - max(y, sy)
        if ow >= MIN_W and oh >= MIN_H:
            return True
    return False


def saved_ok(geo):
    """켤 때: 저장된 창 자리(geo)를 써도 되나."""
    if not ON:
        return True
    try:
        return visible(int(geo["x"]), int(geo["y"]), int(geo["width"]), _screens())
    except Exception:
        return False


def _primary(screens):
    """본 모니터: Windows는 (0, 0)에서 시작하는 모니터. 없으면 목록 맨 앞."""
    for s in screens:
        if s[0] == 0 and s[1] == 0:
            return s
    return screens[0]


def watch(window):
    """켜 둔 동안 창이 모니터 밖에 있으면 본 모니터로 옮겨 최대화한다(따로 도는 스레드)."""
    if not ON:
        return
    state = {"min": False, "closed": False}

    def on(name, v):
        def f(*_a):
            state[name] = v
        return f

    try:
        window.events.minimized += on("min", True)
        window.events.restored += on("min", False)
        window.events.maximized += on("min", False)
        window.events.closed += on("closed", True)
    except Exception:
        pass

    def loop():
        while not state["closed"]:
            time.sleep(EVERY)
            if state["min"] or state["closed"]:
                continue
            try:
                x, y, w = int(window.x), int(window.y), int(window.width)
                if x <= -30000 or y <= -30000:  # Windows가 최소화한 창에 주는 자리(-32000)
                    continue
                screens = _screens()
                if visible(x, y, w, screens):
                    continue
                sx, sy, _sw, _sh = _primary(screens)
                window.restore()  # 최대화 상태면 풀고 옮겨야 그 모니터에서 다시 최대화된다
                window.move(sx + 40, sy + 40)
                window.maximize()
            except Exception:
                pass

    threading.Thread(target=loop, daemon=True).start()
