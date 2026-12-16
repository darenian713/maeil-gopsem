// 실행: node --test test/
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateDay, isTooEasy, hasZeroInMultiplier, DEFAULT_COUNTS } from '../js/problems.js';
import { buildModel, classify, compare, emptyValues } from '../js/grid.js';

// 정답대로 칸을 채운 값 (밀어 쓴 자리는 비움)
function fill(model) {
  const vals = emptyValues(model);
  model.rows.forEach((row, r) => {
    const s = String(row.value);
    for (let k = 0; k < s.length; k++) vals[r][row.shift + k] = s[s.length - 1 - k];
  });
  return vals;
}

test('하루 문제: 개수, 순서, 제외 규칙, 재현성', () => {
  for (let day = 1; day <= 60; day++) {
    const date = `2026-12-${String((day % 28) + 1).padStart(2, '0')}`;
    const ps = generateDay({ date, studentNo: day % 7 });
    assert.equal(ps.length, 20);
    assert.deepEqual(ps.slice(0, 6).map((p) => p.type), ['3x1', '3x1', '3x1', '2x2', '2x2', '2x2']);
    const rest = ps.slice(6).map((p) => p.type);
    assert.equal(rest.filter((t) => t === '3x2').length, DEFAULT_COUNTS['3x2']);
    assert.equal(new Set(ps.map((p) => p.key)).size, 20, '같은 날 중복 없음');
    assert.ok(ps.filter((p) => hasZeroInMultiplier(p.b)).length <= 2, '0 들어간 곱하는 수는 2개까지');
    assert.ok(ps.every((p) => !isTooEasy(p.a, p.b)));
    assert.deepEqual(generateDay({ date, studentNo: day % 7 }), ps, '같은 씨앗값이면 같은 문제');
  }
  const a = generateDay({ date: '2026-12-16', studentNo: 1 });
  const b = generateDay({ date: '2026-12-16', studentNo: 2 });
  assert.notDeepEqual(a, b, '학생마다 다른 문제');
});

test('최근 7일 문제 제외', () => {
  const first = generateDay({ date: '2026-12-16', studentNo: 3 });
  const recent = new Set(first.map((p) => p.key));
  const again = generateDay({ date: '2026-12-16', studentNo: 3, recentKeys: recent });
  assert.ok(again.every((p) => !recent.has(p.key)));
});

test('복습 문제는 같은 유형 자리를 바꾸고 전체 수는 그대로', () => {
  const ps = generateDay({ date: '2026-12-16', studentNo: 3, reviews: [{ type: '3x3', mistake: 'carry' }] });
  assert.equal(ps.length, 20);
  const rv = ps.filter((p) => p.review);
  assert.equal(rv.length, 1);
  assert.equal(rv[0].type, '3x3');
});

test('격자 크기', () => {
  assert.equal(buildModel(347, 6).W, 4);
  assert.equal(buildModel(58, 37).W, 4);
  assert.equal(buildModel(426, 83).rows.length, 3);
  assert.equal(buildModel(275, 469).W, 6);
  assert.equal(buildModel(275, 469).rows.length, 4);
});

test('정답 풀이: 밀어 쓴 자리 0 / 빈칸 모두 맞음, 옮겨 쓰기 실수', () => {
  const m = buildModel(426, 83);
  const vals = fill(m);
  assert.equal(compare(m, vals).wrong.length, 0);
  vals[1][0] = '0';
  assert.equal(compare(m, vals).wrong.length, 0);
  assert.equal(classify(m, vals).type, 'transcribe');
});

test('구구단 실수', () => {
  const m = buildModel(347, 6); // 7×6=42, 4×6+4=28, 3×6+2=20 → 2082
  const vals = fill(m);
  vals[0][0] = '8'; // 7×6을 48로
  const r = classify(m, vals);
  assert.equal(r.type, 'times');
  assert.equal(r.hint, '7 × 6은?');
});

test('받아올림 실수', () => {
  const m = buildModel(347, 6);
  const vals = fill(m);
  vals[0][1] = '4'; // 4×6=24에 받아올림 4를 안 더함 (정답 8)
  assert.equal(classify(m, vals).type, 'carry');
});

test('자리 맞추기 실수', () => {
  const m = buildModel(426, 83); // 426×3=1278, 426×8=3408 (한 칸 밀기)
  const vals = fill(m);
  vals[1] = ['8', '0', '4', '3', '']; // 밀지 않고 씀
  vals[2] = fill(m)[2];
  assert.equal(classify(m, vals).type, 'align');
});

test('덧셈 실수', () => {
  const m = buildModel(426, 83);
  const vals = fill(m);
  vals[2][2] = '1';
  const r = classify(m, vals);
  assert.equal(r.type, 'add');
  assert.deepEqual(r.wrong, [{ r: 2, c: 2 }]);
});

test('곱하는 수에 0이 있으면 0 줄은 비워도 0으로 채워도 맞음', () => {
  const m = buildModel(305, 40);
  const vals = fill(m);
  assert.equal(compare(m, vals).wrong.length, 0);
  vals[0] = ['', '', '', '', ''];
  assert.equal(compare(m, vals).wrong.length, 0);
});
