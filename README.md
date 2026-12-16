# 매일 곱셈 20

학생이 탭에서 펜으로 세로셈을 풀고, 매일 새로운 곱셈 20문제를 푸는 웹앱입니다.
정답은 숫자 키패드로 넣고, 틀리면 어느 칸이 틀렸는지 표시합니다.

## 실행

서버 없이 정적 파일만으로 돌아갑니다. (GitHub Pages에 그대로 올리면 됩니다.)

```bash
python3 -m http.server 8000   # 그다음 브라우저에서 http://localhost:8000
```

`index.html`을 파일로 바로 열면 모듈 스크립트가 막히므로 위처럼 웹 서버로 엽니다.

## 테스트

```bash
npm test
```

## 개발 단계

- [x] 1단계 – 풀이와 채점: 문제 만들기, 칸 격자와 펜 입력, 키패드 정답 입력, 결과 화면 (탭에만 저장)
- [x] 2단계 – 틀린 칸 표시(AI 없이): 칸별 숫자를 키패드로 넣으면 틀린 칸과 실수 유형, 힌트 표시
- [x] 3단계 – 손글씨 인식 (Apps Script + Gemini) → 설정 방법: [docs/3단계-설정.md](docs/3단계-설정.md)
- [x] 4단계 – 기록과 로그인 → 설정 방법: [docs/4단계-설정.md](docs/4단계-설정.md)
- [x] 5단계 – 학습 기능 → 안내: [docs/5단계-안내.md](docs/5단계-안내.md)
- [x] 6단계 – 교사 대시보드와 설정 → 설정 방법: [docs/6단계-설정.md](docs/6단계-설정.md)
- [ ] 7단계 – 시범 사용

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `js/rng.js` | 날짜·학생 번호 씨앗값 난수 |
| `js/problems.js` | 하루 20문제 출제 (유형 순서, 0 제한, 쉬운 문제·중복·최근 7일 제외, 복습 자리) |
| `js/grid.js` | 칸별 정답, 칸 비교, 실수 유형 분류, 힌트 |
| `js/board.js` | 칸 격자 그리기, 펜·지우개·되돌리기, 펜 전용 모드, 틀린 칸·정답 풀이 표시 |
| `js/storage.js` | 탭 저장소(localStorage), 설정 기본값 |
| `js/config.js` | Apps Script 웹앱 주소 (API 키는 넣지 않음) |
| `js/recognizer.js` | AI용 격자 이미지 만들기, 인식 요청, 결과 변환 |
| `js/api.js` | Apps Script 웹앱 호출 |
| `js/sync.js` | 보낼 기록 상자 (끊기면 쌓았다가 다시 보냄) |
| `js/strokes.js` | 펜 획 좌표 압축 |
| `js/calendar.js` | 학교 가는 날, 연속 학습 일수, 달력 |
| `js/learning.js` | 오답 노트 합치기, 복습 문제 고르기, 배지, 기록 통계 |
| `img/` | 달력 도장·배지 그림 (부캉이로 바꿀 자리) |
| `js/chart.js` | 막대 그래프 (학생·교사 화면 공통) |
| `js/csv.js` | 엑셀용 CSV 만들기 |
| `teacher.html`, `js/teacher.js`, `css/teacher.css` | 교사 화면 |
| `js/app.js` | 화면 흐름 |
| `ocr-test.html`, `js/ocr-test.js` | 학생 글씨로 인식 정확도 시험 |
| `apps-script/Code.gs` | 서버: 학생·교사 로그인, 구글 시트 기록·오답 노트·통계, 반 현황, 설정, 학사 달력, 내려받기, Gemini 호출, 하루 한도 |
