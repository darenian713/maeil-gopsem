// 5단계: 오답 노트, 다음 날 복습 문제, 배지, 개인 기록 통계 (화면과 무관한 순수 함수)
import { isSchoolDay, shiftDate } from './calendar.js';

export const noteId = (date, idx) => `${date}-${idx}`;

const topOf = (counts) => Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
export function mainMistake(mistakes = []) {
  const c = {};
  for (const m of mistakes) if (m !== 'transcribe') c[m] = (c[m] || 0) + 1;
  return topOf(c);
}

/** 탭 오답 노트와 서버 오답 노트를 합친다. 해결 표시는 어느 쪽이든 있으면 해결 */
export function mergeNotes(local = [], server = []) {
  const map = new Map();
  for (const n of server) map.set(n.id, { ...n });
  for (const n of local) {
    const s = map.get(n.id);
    map.set(n.id, s ? {
      ...s, ...n,
      resolved: !!(n.resolved || s.resolved),
      resolvedDate: n.resolvedDate || s.resolvedDate || null,
      reviews: Math.max(n.reviews || 0, s.reviews || 0),
    } : { ...n });
  }
  return [...map.values()].sort((a, b) => (a.date === b.date ? a.idx - b.idx : a.date < b.date ? -1 : 1));
}

/**
 * 다음 날 복습: 해결 안 된 오답 중 오래된 것부터 최대 2개.
 * 같은 유형 자리에 같은 실수가 나올 만한 비슷한 문제로 낸다.
 */
export function pickReviews(notes, today, max = 2) {
  return notes
    .filter((n) => !n.resolved && n.date < today)
    .slice(0, max)
    .map((n) => ({ type: n.type, mistake: mainMistake(n.mistakes) || 'carry', fromKey: n.id }));
}

/** 지금까지 가장 길었던 연속 학습 일수 */
export function bestStreak(doneDates, holidays, today) {
  const dates = [...doneDates].sort();
  if (!dates.length) return 0;
  let best = 0, cur = 0;
  for (let d = dates[0], guard = 0; d <= today && guard < 3000; d = shiftDate(d, 1), guard++) {
    if (!isSchoolDay(d, holidays)) continue;
    if (doneDates.has(d)) best = Math.max(best, ++cur);
    else if (d < today) cur = 0;
  }
  return best;
}

export const BADGES = [
  { id: 'streak5', label: '연속 5일', mark: '5일', desc: '학교 가는 날 5일 연속으로 했어요' },
  { id: 'streak10', label: '연속 10일', mark: '10일', desc: '학교 가는 날 10일 연속으로 했어요' },
  { id: 'streak30', label: '연속 30일', mark: '30일', desc: '학교 가는 날 30일 연속으로 했어요' },
  { id: 'perfect', label: '첫 만점', mark: '만점', desc: '20문제를 처음에 모두 맞혔어요' },
  { id: 'total100', label: '100문제', mark: '100', desc: '모두 100문제를 풀었어요' },
  { id: 'total500', label: '500문제', mark: '500', desc: '모두 500문제를 풀었어요' },
  { id: 'total1000', label: '1000문제', mark: '1000', desc: '모두 1000문제를 풀었어요' },
  { id: 'notesClear', label: '오답 노트 정복', mark: '정복', desc: '오답 노트 문제를 모두 해결했어요' },
];

/**
 * @param {object} o
 * @param {Object<string,{score:number,total:number}>} o.summaries 20문제를 끝까지 푼 날
 * @param {Array} o.notes 오답 노트
 */
export function earnedBadges({ summaries, notes, holidays, today }) {
  const done = new Set(Object.keys(summaries));
  const streak = bestStreak(done, holidays, today);
  const total = Object.values(summaries).reduce((s, d) => s + (d.total || 0), 0);
  const out = new Set();
  if (streak >= 5) out.add('streak5');
  if (streak >= 10) out.add('streak10');
  if (streak >= 30) out.add('streak30');
  if (Object.values(summaries).some((d) => d.total && d.score === d.total)) out.add('perfect');
  if (total >= 100) out.add('total100');
  if (total >= 500) out.add('total500');
  if (total >= 1000) out.add('total1000');
  if (notes.length && notes.every((n) => n.resolved)) out.add('notesClear');
  return out;
}

/** 탭에 있는 하루 기록을 서버 통계와 같은 모양으로 */
export function statsFromDay(day) {
  const st = { types: {}, mistakes: {} };
  day.problems.forEach((p, i) => {
    const r = day.results[i];
    if (!r.status) return;
    const t = (st.types[p.type] ||= { n: 0, ok: 0 });
    t.n++;
    if (r.status === 'correct') t.ok++;
    for (const m of r.mistakes) st.mistakes[m] = (st.mistakes[m] || 0) + 1;
  });
  return st;
}

/** 날짜별 통계를 모아 유형별 정답률과 실수 유형 합계 */
export function totalStats(byDate) {
  const types = {}, mistakes = {};
  for (const st of Object.values(byDate)) {
    for (const [t, v] of Object.entries(st.types || {})) {
      const a = (types[t] ||= { n: 0, ok: 0 });
      a.n += v.n;
      a.ok += v.ok;
    }
    for (const [m, n] of Object.entries(st.mistakes || {})) mistakes[m] = (mistakes[m] || 0) + n;
  }
  return { types, mistakes, topMistake: topOf(mistakes) };
}

/** 최근 14일(오늘 포함) 점수·시간. 안 한 날은 null */
export function recentDays(summaries, today, days = 14) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = shiftDate(today, -i);
    const s = summaries[d];
    out.push({ date: d, score: s ? s.score : null, total: s ? s.total : null, ms: s ? s.ms : null });
  }
  return out;
}
