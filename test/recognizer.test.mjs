import test from 'node:test';
import assert from 'node:assert/strict';
import { toVals, diffReadings } from '../js/recognizer.js';

test('AI 결과(왼→오)를 앱 형식(오른쪽부터)으로 바꾸고 이상한 값은 ?로', () => {
  const v = toVals([['', '2', '0', '8', '2'], ['1', 'x', ' 7 ']], 2, 5);
  assert.deepEqual(v[0], ['2', '8', '0', '2', '']);
  assert.deepEqual(v[1], ['', '', '7', '?', '1']);
});

test('모자라는 줄은 빈칸으로 채움', () => {
  assert.deepEqual(toVals([], 1, 3), [['', '', '']]);
});

test('학생이 고친 칸 찾기', () => {
  const fixes = diffReadings([['1', '?']], [['7', '4']]);
  assert.deepEqual(fixes, [{ r: 0, c: 0, read: '1', fixed: '7' }, { r: 0, c: 1, read: '?', fixed: '4' }]);
});
