# Codex 검토 요청: v1.1.10 (커밋 전 작업 트리)

## 하지 말 것
- 코드·문서를 고치지 마세요(검토 결과 파일 하나만 씁니다).
- Chrome·브라우저 실행, 텔레그램 등 외부 전송, 실제 OpenRouter·CLOVA API 호출을 하지 마세요.
- git commit·push 하지 마세요.

## 볼 것
`git diff`(브랜치 `feature/v0.19`, 마지막 커밋 `ec36fa9` v1.1.9 이후 커밋하지 않은 변경)와 새 파일 `tests/test_ocr_engines.py`, `app/web/release_notes.md`.
시험: `.venv/bin/python tests/run_all.py` (지금 58/58 통과). JS 문법: `node --check app/web/app.js`.

## 이번에 바뀐 것(사용자 요청 순서)
1. 다시 그려도 스크롤 유지 — `keepScrollAt`·`holdScroll`(app.js), `renderBatch`·`renderInboxList`·`tvRenderTags`·`tvRenderMain`을 감쌈.
2·3. OCR 개편 — 엔진 CLOVA·Qwen·Gemini 중 1~2개(앞이 기본), 차이별 고르기 폐기, 쪽 전체 나란히.
   - `app/ocr_compare.py`: `ENGINES`·`VSLOT`(qwen→`ai`, gemini→`gem`)·`engines_of`·`eng_page/ok/text`·`pair_ratio`·`default_pick`·`page_pick`·`page_need`(NEED_RATIO 0.8, 원고지 쪽 제외)·새 `final_texts`(예전 차이별 고른 쪽은 `legacy`로 유지).
   - `app/inbox.py`: `scan_store`(엔진별 칸)·`scan_engines_done`·`scan_set_mode`(엔진 목록)·`scan_set_cols`(그림 AI 칸 모두 지움)·`scan_compare`/`scan_decide`/`scan_review_counts`/`scan_page_compare` 새 형식.
   - `app/api.py`: `inbox_scan_ocr`(엔진 목록, 그림 AI 엔진마다 스레드, `opts.models`)·`inbox_scan_retry_ai(engine)`·`inbox_scan_merge`(아무 두 엔진)·`inbox_scan_suggest` 삭제.
   - `app/ocr_vision.py`·`app/config.py`: `GEMINI_MODELS`, 설정 `ocr_gemini_model`.
   - app.js: `renderScanStart`(엔진 체크·모델 고르기)·`runOcr`/`ocrShow`/`ocrEvent`·`scanStatusBar`·`showDiffReview` 오른쪽(나란히 보기)·`visionFailBox`·`merge`.
4. 기본 무료 모델 삭제(`config.DEFAULTS["models"]` 빈칸, 기존 설정은 그대로).
5. AI 확인 창의 '모델' 줄을 드롭다운으로(`confRowsHtml`/`confRowsMount`, 원래 select와 동기화), Inbox 정제 `refineRows(modelSel)`.
6. 모델 칸 5개(`config.MODEL_SLOTS`).
7. 중지 뒤 `scan_use_partial`(받은 쪽까지만 쓰기, `auto_skip` 자동 되살림)과 시작 화면 [남은 쪽 이어 읽기].
8. CLOVA 키 없으면 CLOVA 버튼·이어 읽기 막기(`engKeyOk`).
9. 단 나누기·읽을 단 상자 높이(CSS 끝부분).
10. 처음 시작 화면: OpenRouter 키 없이 넘어가기, 키 없을 때 앱 시작 안내.
11. 눌러 고치는 칸 높이 `fitFinalTa(ta, min)`를 확정 기록·후보·태그별·고쳐서 확정·OCR 고치기에.
12. 업데이트 창: `updater.releases_between`·`notes_list`, app.js `openUpdateSheet`·`notesHtml`·`notesBlock`.
13. 왼쪽 메뉴 [업데이트 노트] → `app/web/release_notes.md`.

## 특히 봐 줄 것
- 예전 묶음(v1.1.9까지, `mode`만 있고 `ai` 칸·차이별 `review.d`가 있는 묶음)을 새 코드로 열 때 글이 바뀌거나 오류가 나는 경우.
- 엔진 조합(CLOVA+Gemini, Gemini+Qwen, 단독)에서 기본 엔진·확인 필요·실패 쪽·원고지 처리, 가림 비율·모델 고정 규칙.
- 중지·실패·다시 읽기 흐름에서 자료가 사라지거나 두 번 과금되는 경우, 동시 저장(`_scan_locked`, store_lock).
- 화면 코드의 런타임 오류 가능성(없는 키 접근, null을 DOM에 append, 지운 함수 호출 남음 — 예: `qwenNeedsRetry`, `diffList`, `suggest`).
- 확인 창 모델 드롭다운이 실행 모델과 어긋나는 곳(값을 확인 창 전에 미리 읽어 두는 호출).
- `notesHtml`의 HTML 주입 안전성, 업데이트 창 흐름(경고 입력 창과 겹침).
- 도움말(`app/web/index.html` 사용 안내·유의 사항)과 실제 동작이 다른 곳.

## 결과
`docs/review/codex_v1110.md`에 써 주세요. 항목마다 심각도(높음/중간/낮음), 파일:줄, 무엇이 문제인지, 재현 또는 근거, 고칠 방향(짧게). 맨 끝에 "끝"이라고 한 줄.
