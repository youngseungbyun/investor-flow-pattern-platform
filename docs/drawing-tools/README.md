# 차트 드로잉 도구

종목 차트(`PriceChart`) 위에 추세선 · 가로선 · 채널 · 피보나치 · 측정 · 글 등을 그리는 기능입니다.
기획은 `spec.md`, 라운드별 검토는 `review-r1.md` ~ `review-r3.md`, 남은 일은 `backlog.md` 에 있습니다.

## 구조

| 파일 | 하는 일 |
|---|---|
| `src/components/chart-drawing/model.ts` | 도형 자료형(`Shape` v2), 도구 목록 `TOOLS`, 색 · 피보나치 수준, 저장값 읽기(`splitRaw`: 옛 v1 가로선 · 추세선 변환, 모르는 항목 보존), 되돌리기 기록 |
| `geometry.ts` | 순수 계산: 날짜 ↔ 봉 번호(일 · 주 · 월봉, 데이터 밖 날짜 외삽), 자석, 연장선, 측정값, 피보나치 가격, 도형 옮기기 |
| `useDrawings.ts` | 불러오기 · 저장(600ms 모아 PUT, 실패 시 2 · 5 · 10초 재시도, 413, 나가기 전 확인), 되돌리기 50단계. `DrawingsApi` 를 바꿔 끼우면 가짜 API 로 시험 가능 |
| `Shapes.tsx` | 도형 한 개 그리기(SVG), 핸들, 가격축 · 시간축 라벨 |
| `Panels.tsx` | 속성 막대, 우클릭 메뉴, 도형 목록, 단축키 도움말, 글 입력 |
| `DrawingLayer.tsx` | 도구 막대, 그리기 · 선택 · 끌기 · 단축키, 차트 좌표 따라가기(rAF 로 좌표 몇 개만 비교) |
| `icons.tsx` | 도구 아이콘(직접 그린 SVG + Phosphor) |
| `src/app/dev/chart/` | 개발 화면 `/dev/chart`(로컬 픽스처 + 브라우저 저장 가짜 API, 운영에서는 404). `?seed=legacy|many`, `?fail=save|load|413` |
| `tests/drawing.test.ts` | 순수 계산 단위 시험(`npm test`) |
| `docs/drawing-tools/qa/*.mjs` | 브라우저 점검 스크립트(Playwright, 레포 의존성 아님. 다른 폴더에 playwright 를 깔고 `node r3.mjs <스크린샷 폴더>`) |

저장 형식은 바꾸지 않았습니다. `/api/drawings` 의 `items` JSON 배열에 `v: 2` 도형을 넣고, 옛 항목은 읽을 때 바꾸며, 모르는 항목(다른 버전)은 그대로 되돌려 저장합니다.

## 도구 하나 더하기

1. `model.ts`: `Kind` 에 종류를 더하고 `TOOLS` 에 한 줄(`id · kind · name · group · clicks`, 필요하면 `preset` · `key`). 새 속성이 있으면 `Shape` 에 선택 필드로 더하고 `splitRaw` 의 v2 검사에서 그 필드를 걸러 받습니다.
2. `Shapes.tsx`: `ShapeView` 의 `switch` 에 `case` 를 더해 그립니다. 누를 수 있는 투명 선(`hit`)을 꼭 넣고, 핸들이 기본(점마다 하나)과 다르면 `handlePts` 에 더합니다.
3. `icons.tsx`: `TOOL_ICON` 에 아이콘. `Panels.tsx`: 속성 막대에 전용 버튼이 필요하면 `PropsBar` 에, 목록 요약은 `summary` 에.
4. 계산이 있으면 `geometry.ts` 에 순수 함수로 두고 `tests/drawing.test.ts` 에 시험을 더합니다.
5. `/dev/chart` 에서 그리기 · 이동 · 핸들 · 새로고침 · 주봉 · 모바일을 확인합니다.

## 지킬 것

- 트레이딩뷰 코드 · Charting Library · 에셋은 쓰지 않습니다(라이선스). 모양과 동작만 참고합니다.
- 문구는 해요체, em 대시 금지, 투자 권유로 읽히는 말 금지. 디자인은 `globals.css` 토큰, 테두리 카드 · 왼쪽 선 상자 금지.
- 운영 도형 데이터에 쓰기(PUT) 시험을 하지 않습니다. 시험은 `/dev/chart` 의 가짜 API 로 합니다.
