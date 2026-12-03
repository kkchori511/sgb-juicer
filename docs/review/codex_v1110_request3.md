# Codex 3차(마지막) 검토 요청: v1.1.10

## 하지 말 것
- 코드·문서를 고치지 마세요(결과 파일 하나만 씁니다).
- Chrome·브라우저 실행, 외부 전송, 실제 OpenRouter·CLOVA API 호출, git commit·push를 하지 마세요.

## 볼 것
2차 검토 `docs/review/codex_v1110_2.md`의 1~7번이 제대로 고쳐졌는지와, 고치면서 새로 생긴 문제. `git diff` 전체 기준.
이번 결과를 받으면 바로 고치고 릴리스합니다. 출시를 막을 만한 것(자료 손실, 개인정보 전송, 과금, 화면 오류)을 먼저, 나머지는 짧게.

## 2차 반영 내용
1. 묶음 가림 비율 `sc["vmask"]`(처음 그림 AI에 보낸 값, `scan_store`에서 기록, `freeze_legacy`에서 예전 묶음도 기록, [OCR 다시 하기]만 지움). `ocr_compare.locked_mask`가 칸이 비어도 `vmask`를 돌려줌. `api.inbox_scan_ocr` 동의 검사는 `locked_mask` 기준. 화면 `lockedMask`·`mask0`도 `vmask` 사용.
2. `self._ocr_bid`를 작업권 획득과 함께 등록(전체 OCR·한 쪽 다시 시도), 실패·끝에서 해제. `inbox_scan_confirm`은 `_ai_lock` 안에서 검사·저장.
3. 그림 AI 저장 실패: 받은 답으로 한 번 더 저장, 그래도 실패하면 `errs["store"]` → `ocr_error`.
4. `scan_groups`: 가린 그림 AI 글을 쓰는 쪽(`masked`)은 본문 정리를 하지 않고, 학번·이름은 CLOVA에서 매칭용으로만.
5. 읽기 경로(`scan_compare`·`scan_groups`·`scan_review_counts`)에서도 `freeze_legacy`(저장 안 함), 그림 설명 토글도 `v2`, 사람이 고르지 않은 예전 쪽은 `page_need` 검사, 표시는 '예전에 고른 글'/'예전 버전 글'(`picked_before`).
6. 시작 화면 읽을 단 변경 안내(`drawSideNote`), 모델 칸은 단을 바꾸면 다시 고를 수 있게.
7. `.github/workflows/build-windows.yml` release 작업: `actions/checkout` sparse로 `app/web/release_notes.md`만 받아 `gh release create --notes-file`.

## 결과
`docs/review/codex_v1110_3.md`에 항목마다 심각도(높음/중간/낮음), 파일:줄, 문제, 근거, 고칠 방향(짧게). 2차 항목별 "해결됨/남음" 표. 맨 끝에 "끝" 한 줄.
