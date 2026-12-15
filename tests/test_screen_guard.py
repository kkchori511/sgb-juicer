"""창이 모니터 밖에 숨지 않게: 창 윗부분이 모니터에 보이는지 판단, 본 모니터 고르기(2026-12-15)."""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from app import screen_guard as g  # noqa: E402

ONE = [(0, 0, 1920, 1080)]
TWO = [(0, 0, 1920, 1080), (1920, 0, 2560, 1440)]
assert g.visible(100, 100, 1200, ONE)
assert g.visible(-8, -8, 1936, ONE)  # Windows 최대화 창(-8, -8)
assert not g.visible(2000, 100, 1200, ONE)  # 뺀 오른쪽 모니터 자리
assert not g.visible(-1900, 100, 1200, ONE)  # 뺀 왼쪽 모니터 자리
assert not g.visible(1850, 100, 1200, ONE)  # 70px만 걸침
assert not g.visible(100, 1070, 1200, ONE)  # 제목 줄이 아래로 거의 다 나감
assert g.visible(2000, 100, 1200, TWO)  # 두 모니터면 그대로
assert g.visible(100, 100, 1200, [])  # 모니터 목록을 못 받으면 건드리지 않음
assert g._primary([(1920, 0, 10, 10), (0, 0, 5, 5)]) == (0, 0, 5, 5)
assert g._primary([(-1920, 0, 10, 10)]) == (-1920, 0, 10, 10)
print("ok")
