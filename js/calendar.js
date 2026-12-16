// 학교 가는 날, 연속 학습 일수, 달력 계산 (화면과 무관한 순수 함수)

export function parseDate(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}
export function fmtDate(d) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function shiftDate(s, n) {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return fmtDate(d);
}

/** 주말은 자동으로 쉬는 날, 그 외에는 교사가 학사 달력에 표시한 날 */
export function isSchoolDay(date, holidays = new Set()) {
  const dow = parseDate(date).getDay();
  return dow !== 0 && dow !== 6 && !holidays.has(date);
}

/**
 * 연속 학습 일수. 학교 가는 날만 센다. 쉬는 날은 건너뛰고(끊기지 않음),
 * 오늘을 아직 안 했으면 어제까지의 기록을 그대로 보여 준다.
 * @param {Set<string>} doneDates 20문제를 끝까지 푼 날
 */
export function calcStreak(doneDates, holidays, today) {
  let d = today;
  if (isSchoolDay(today, holidays) && !doneDates.has(today)) d = shiftDate(today, -1);
  let count = 0;
  for (let guard = 0; guard < 800; guard++) {
    if (!isSchoolDay(d, holidays)) { d = shiftDate(d, -1); continue; }
    if (!doneDates.has(d)) break;
    count++;
    d = shiftDate(d, -1);
  }
  return count;
}

/** 달력 한 달: 일요일부터 시작하는 주 단위 칸. 빈칸은 null */
export function monthGrid(year, month /* 0~11 */) {
  const first = new Date(year, month, 1);
  const days = new Date(year, month + 1, 0).getDate();
  const cells = Array(first.getDay()).fill(null);
  for (let d = 1; d <= days; d++) cells.push(fmtDate(new Date(year, month, d)));
  while (cells.length % 7) cells.push(null);
  return cells;
}
