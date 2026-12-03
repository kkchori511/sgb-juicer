# Codex 재검토 요청: v1.1.10 (1차 검토 반영 뒤)

## 하지 말 것
- 코드·문서를 고치지 마세요(결과 파일 하나만 씁니다).
- Chrome·브라우저 실행, 외부 전송, 실제 OpenRouter·CLOVA API 호출, git commit·push를 하지 마세요.

## 볼 것
1차 검토 `docs/review/codex_v1110.md`의 1~11번이 제대로 고쳐졌는지, 그리고 고치면서 새로 생긴 문제가 없는지.
`git diff`(커밋하지 않은 전체)로 보되, 아래 반영 부분을 특히 보세요. 시험: `.venv/bin/python tests/run_all.py`(이 Mac에서 58/58, `test_records.py`는 샌드박스에서 `pbcopy`가 막히면 실패할 수 있음).

## 반영 내용
1. 가림 동의: `app/api.py` `inbox_scan_ocr` — 읽을 단 변경 여부(`side_reset`)와 `ocr_compare.locked_mask`로 실제 가림값을 먼저 계산해 동의 검사.
2. 예전 묶음 보존: `ocr_compare.freeze_legacy`·`frozen_text`·`unfreeze`, `page_pick`의 `"frozen"`. `inbox.py`의 `_scan_refresh`·`scan_store`(받은 쪽 unfreeze)·`scan_decide`(`rv["v2"]`, figs만 바꾸면 유지)·`scan_set_cols`(글 바뀐 쪽 unfreeze). 화면: '예전에 고른 글' 표시.
3. 가림값 엔진 공통 고정: `locked_mask`를 `scan_set_mode`에서 새 칸에 적용, 화면 `effMask`가 고정값 우선, 이어 읽을 때 [가리지 않고 보내기] 막음.
4. `inbox_scan_retry_ai`가 `unskipped`를 돌려주고 화면 `visionFailBox`가 `SC.skipped`에서 뺌.
5. `inbox_scan_confirm`이 `self._ocr_bid`(OCR 실행 중인 묶음)면 막음, 재시도는 작업권 획득 뒤 다시 확인.
6. `scan_groups`: 쓰는 글에 학번·이름이 없으면 같은 쪽 CLOVA 글에서 찾음.
7. `updater.releases_between`: 버전으로 멈추지 않고 빈 쪽까지 봄.
8. `app/web/release_notes.md` 맨 위 `## ⚠ 업데이트 전 꼭 읽기`.
9. `need_confirm` 뒤 `openUpdateSheet` 다시 열기.
10. `keepScrollAt`·`holdScroll`: 그리기 전에 앞 자리 지키기 끝냄, 키가 바뀌면 멈춤.
11. 유의 사항 문구, 'OCR 조합 모델' 이름.

## 알려진 남은 점
- 시작 화면에서 읽을 단을 바꾼 채 [OCR 시작]하면 서버는 새 가림값을 쓰지만 화면 미리보기는 고정값을 보여 줌(전송은 동의 검사로 막힘). 고칠 가치가 있는지 판단해 주세요.

## 결과
`docs/review/codex_v1110_2.md`에 항목마다 심각도(높음/중간/낮음), 파일:줄, 문제, 근거·재현, 고칠 방향(짧게). 1차 항목별로 "해결됨/남음"도 표로. 맨 끝에 "끝" 한 줄.
