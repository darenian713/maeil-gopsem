import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeNotes, pickReviews, bestStreak, earnedBadges, statsFromDay, totalStats, recentDays, mainMistake } from '../js/learning.js';
import { generateDay } from '../js/problems.js';

const note = (date, idx, extra = {}) => ({ id: `${date}-${idx}`, date, idx, a: 426, b: 83, type: '3x2', mistakes: ['carry', 'carry', 'times'], resolved: false, reviews: 0, ...extra });

test('오답 노트 합치기: 해결은 어느 쪽이든, 날짜순', () => {
  const m = mergeNotes([note('2026-12-15', 2, { strokes: [1] })], [note('2026-12-15', 2, { resolved: true, resolvedDate: '2026-12-16' }), note('2026-12-10', 7)]);
  assert.deepEqual(m.map((n) => n.id), ['2026-12-10-7', '2026-12-15-2']);
  assert.equal(m[1].resolved, true);
  assert.deepEqual(m[1].strokes, [1]);
});

test('복습 문제 고르기: 해결 안 된 지난 오답 중 오래된 2개, 실수 유형 따라', () => {
  const notes = [note('2026-12-10', 1), note('2026-12-11', 3, { resolved: true }), note('2026-12-12', 5, { type: '3x3', mistakes: ['times'] }), note('2026-12-14', 0), note('2026-12-16', 2)];
  assert.deepEqual(pickReviews(notes, '2026-12-16'), [
    { type: '3x2', mistake: 'carry', fromKey: '2026-12-10-1' },
    { type: '3x3', mistake: 'times', fromKey: '2026-12-12-5' },
  ]);
  assert.equal(mainMistake(['transcribe']), null);
  const day = generateDay({ date: '2026-12-16', studentNo: 3, reviews: pickReviews(notes, '2026-12-16') });
  assert.equal(day.length, 20);
  assert.deepEqual(day.filter((p) => p.review).map((p) => [p.type, p.fromKey]).sort(), [['3x2', '2026-12-10-1'], ['3x3', '2026-12-12-5']]);
});

test('가장 긴 연속 기록 (쉬는 날은 건너뜀)', () => {
  const done = new Set(['2026-12-01', '2026-12-02', '2026-12-04', '2026-12-07', '2026-12-08', '2026-12-09']);
  // 3일(목) 안 해서 끊김. 4(금) → 주말 → 7, 8, 9 = 4일
  assert.equal(bestStreak(done, new Set(), '2026-12-16'), 4);
  assert.equal(bestStreak(done, new Set(['2026-12-03']), '2026-12-16'), 6);
});

test('배지', () => {
  const summaries = {};
  for (const d of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']) summaries[d] = { score: 18, total: 20 };
  let b = earnedBadges({ summaries, notes: [], holidays: new Set(), today: '2026-12-16' });
  assert.deepEqual([...b].sort(), ['streak5', 'total100']);
  summaries['2026-12-14'] = { score: 20, total: 20 };
  b = earnedBadges({ summaries, notes: [note('2026-12-01', 1, { resolved: true })], holidays: new Set(), today: '2026-12-16' });
  assert.deepEqual([...b].sort(), ['notesClear', 'perfect', 'streak5', 'total100']);
});

test('통계: 유형별 정답률, 가장 많은 실수, 최근 14일', () => {
  const day = {
    problems: [{ type: '3x1' }, { type: '3x1' }, { type: '3x3' }],
    results: [{ status: 'correct', mistakes: [] }, { status: 'fixed', mistakes: ['carry'] }, { status: null, mistakes: [] }],
  };
  const s1 = statsFromDay(day);
  assert.deepEqual(s1, { types: { '3x1': { n: 2, ok: 1 } }, mistakes: { carry: 1 } });
  const tot = totalStats({ a: s1, b: { types: { '3x1': { n: 1, ok: 1 } }, mistakes: { carry: 2, times: 1 } } });
  assert.deepEqual(tot.types['3x1'], { n: 3, ok: 2 });
  assert.equal(tot.topMistake, 'carry');
  const r = recentDays({ '2026-12-16': { score: 18, total: 20, ms: 1000 } }, '2026-12-16');
  assert.equal(r.length, 14);
  assert.equal(r[0].date, '2026-12-03');
  assert.equal(r[13].score, 18);
  assert.equal(r[12].score, null);
});
