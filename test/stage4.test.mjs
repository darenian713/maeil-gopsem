import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeStrokes, decodeStrokes, encodeForSheet, MAX_CHARS } from '../js/strokes.js';
import { calcStreak, isSchoolDay, monthGrid } from '../js/calendar.js';

test('펜 획 압축 왕복', () => {
  const strokes = [{ pts: [[1.234, 2.5], [1.3, 2.61], [1.3, 2.61], [1.45, 2.4]] }, { pts: [[3, 4]] }];
  const s = encodeStrokes(strokes);
  assert.equal(s, 'v1:123,250,7,11,15,-21;300,400');
  const back = decodeStrokes(s);
  assert.deepEqual(back[0].pts, [[1.23, 2.5], [1.3, 2.61], [1.45, 2.4]]);
  assert.deepEqual(back[1].pts, [[3, 4]]);
  assert.deepEqual(decodeStrokes('v1:'), []);
});

test('시트 한 칸 크기를 넘으면 점을 솎아냄', () => {
  const big = Array.from({ length: 400 }, (_, k) => ({ pts: Array.from({ length: 60 }, (_, i) => [k % 7 + i * 0.37 % 1, (i * 0.53) % 5]) }));
  const s = encodeForSheet(big);
  assert.ok(s.length <= MAX_CHARS);
  assert.equal(decodeStrokes(s).length > 0, true);
});

test('학교 가는 날과 연속 기록', () => {
  // 2026-12-14(월) ~ 12-18(금), 12-19·20 주말
  const H = new Set(['2026-12-16']); // 수요일 재량휴업
  assert.equal(isSchoolDay('2026-12-19', H), false);
  assert.equal(isSchoolDay('2026-12-16', H), false);
  const done = new Set(['2026-12-11', '2026-12-14', '2026-12-15', '2026-12-17']);
  // 목요일 17일 기준: 17, (16 휴일), 15, 14, (주말), 11 → 4
  assert.equal(calcStreak(done, H, '2026-12-17'), 4);
  // 금요일 18일 아직 안 함 → 끊기지 않고 4
  assert.equal(calcStreak(done, H, '2026-12-18'), 4);
  // 월요일 21일, 18일(금)을 안 했으면 0
  assert.equal(calcStreak(done, H, '2026-12-21'), 0);
  // 토요일에 한 날은 세지 않지만 끊지도 않음
  assert.equal(calcStreak(new Set(['2026-12-18', '2026-12-19']), H, '2026-12-19'), 1);
});

test('달력 칸', () => {
  const g = monthGrid(2026, 11); // 2026년 12월 1일은 화요일
  assert.equal(g[0], null);
  assert.equal(g[2], '2026-12-01');
  assert.equal(g.length % 7, 0);
});

test('CSV: BOM, 쉼표·따옴표·줄바꿈 처리', async () => {
  const { toCsv } = await import('../js/csv.js');
  assert.equal(toCsv([['날짜', '입력한 답'], ['2026-12-16', '2072, 2082'], ['x', 'a"b\nc']]),
    '﻿날짜,입력한 답\r\n2026-12-16,"2072, 2082"\r\nx,"a""b\nc"');
});

test('칸 숫자를 손글씨 기록에 붙여 저장', async () => {
  const { encodeForSheet, decodeCells, decodeStrokes } = await import('../js/strokes.js');
  const vals = [['3', '3', '1', '2', ''], ['', '2', '2', '4', '1']];
  const t = encodeForSheet([{ pts: [[1, 2], [1.5, 2.5]] }], vals);
  assert.deepEqual(decodeCells(t), vals);
  assert.deepEqual(decodeStrokes(t), [{ pts: [[1, 2], [1.5, 2.5]] }]);
  assert.equal(decodeCells(encodeForSheet([])), null);
});
