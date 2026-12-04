# 검토 요청: OCR 단 나누기 경계 수정 (브랜치 fix/ocr-forced-gutter, 커밋 전)

변경 전체: (커밋 전 git diff) (저장소 /Users/kc/projects/sgb-juicer 에서 `git diff`와 같음)

## 배경
리포트: '2단으로 나누기' + '오른쪽 단만 읽기'를 했더니 원본 보기의 단 경계 빨간 점선이 한쪽으로 쏠리고 읽은 글도 잘못 나뉨.
원인: 직접 2단(또는 한쪽만 읽기)일 때 글이 있는 폭의 30~70%에서 가장 덜 가로지르는 띠를 확인 없이 골라 끝쪽으로 쏠림.

## 바뀐 것(사용자 승인)
1. app/ocr_layout.py `_gutter`: 직접 2단일 때 종이 폭 45~55%에서만 찾고, 뚜렷한 여백 없으면 종이 정가운데(50%). 자동 모드는 그대로.
2. 쪽마다 단 경계를 직접 옮기기: `arrange`의 page["gx_manual"](그림 너비 비율), inbox.scan_set_gutter, api.inbox_scan_set_gutter, app.js moveGutter/gutterBtn(원본 위 점선을 끌거나 막대로). CLOVA는 다시 부르지 않음. 한쪽 단만 읽는 중이면 그 쪽 그림 AI(Qwen·Gemini) 결과를 지움. 직접 옮긴 경계에 조금(25% 미만) 걸친 낱말은 가운데 기준으로 한쪽에.
3. 단 나누기 기본값을 '나누지 않음'으로, '자동 (추천)'에서 '(추천)' 제거. 도움말(index.html) 갱신.

## 봐 줄 것
- 버그·경계 조건(기울기 보정 좌표 변환, 빈 rects, 잠금/동시성, 리뷰 상태(d/s/m/page) 정리, unfreeze, AI 그림 자르기 cut_frac와의 일관성)
- 화면 동작(모달 안 드래그, 되돌리기 버튼, 원본 다시 그리기 markLayout)
- 기본값 변경이 기존 묶음에 주는 영향
- 테스트: tests/test_ocr_layout.py, tests/test_ocr_layout_store.py (.venv/bin/python -m pytest)

## 규칙
- 코드를 고치지 말고 검토만 하세요. Chrome 실행·외부 전송(텔레그램 등) 금지.
- 결과는 아래 파일에 한국어로, 항목마다 심각도(중요/사소)·파일:줄·문제·제안으로 적으세요. 문제 없으면 "문제 없음"이라고 적으세요.
  결과 파일: docs/review/codex_v1111.md
