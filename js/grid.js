// 세로셈 칸 격자 모델: 칸별 정답, 칸 비교, 실수 유형 분류
// 칸 위치 c는 오른쪽(일의 자리)에서부터 0, 1, 2 ... 로 센다.

export function buildModel(a, b) {
  const as = String(a), bs = String(b);
  const W = as.length + bs.length;
  const rows = [];
  if (bs.length === 1) {
    rows.push({ kind: 'product', digit: b, shift: 0, value: a * b });
  } else {
    for (let i = 0; i < bs.length; i++) {
      const d = Number(bs[bs.length - 1 - i]);
      rows.push({ kind: 'partial', digit: d, shift: i, value: a * d });
    }
    rows.push({ kind: 'sum', digit: null, shift: 0, value: a * b });
  }
  return { a, b, W, rows };
}

// 한 칸의 정답. show: 정답 풀이로 보여 줄 숫자, accept: 맞게 처리할 값들
export function expectedAt(row, c) {
  if (row.kind === 'partial' && row.digit === 0) return { show: '', accept: ['', '0'] };
  const vs = String(row.value);
  const k = c - row.shift;
  if (k < 0) return { show: '', accept: ['', '0'] }; // 밀어 쓴 자리: 0을 쓰든 비우든 맞음
  if (k < vs.length) {
    const d = vs[vs.length - 1 - k];
    return { show: d, accept: [d] };
  }
  return { show: '', accept: ['', '0'] }; // 필요 없는 맨 앞자리
}

export function emptyValues(model) {
  return model.rows.map(() => Array(model.W).fill(''));
}

// vals[r][c]: '' | '0'~'9' | '?'(읽기 어려움)
export function compare(model, vals) {
  const wrong = [], unknown = [];
  model.rows.forEach((row, r) => {
    for (let c = 0; c < model.W; c++) {
      const v = (vals[r] && vals[r][c]) ?? '';
      if (v === '?') { unknown.push({ r, c }); continue; }
      if (!expectedAt(row, c).accept.includes(v)) wrong.push({ r, c });
    }
  });
  return { wrong, unknown };
}

export function hasAnyValue(vals) {
  return vals.some((row) => row.some((v) => v !== ''));
}

export const MISTAKES = {
  times: { label: '구구단 실수', msg: '구구단을 다시 확인해 봐요', self: '구구단을 자주 헷갈려요' },
  carry: { label: '받아올림 실수', msg: '받아올림을 놓쳤어요', self: '받아올림을 자주 놓쳐요' },
  align: { label: '자리 맞추기 실수', msg: '자리를 한 칸 밀어 써요', self: '자리 맞추기를 자주 틀려요' },
  add: { label: '덧셈 실수', msg: '마지막 덧셈을 확인해요', self: '마지막 덧셈에서 자주 실수해요' },
  transcribe: { label: '옮겨 쓰기 실수', msg: '풀이는 맞았어요. 답을 옮겨 쓸 때 실수했어요', self: '답을 옮겨 쓸 때 자주 실수해요' },
};

// 받침이 있는 숫자(0 영, 1 일, 3 삼, 6 육, 7 칠, 8 팔) 뒤에는 '은', 아니면 '는'
export const josaEunNeun = (d) => ('013678'.includes(String(d).slice(-1)) ? '은' : '는');
const PLACE = ['일', '십', '백', '천', '만'];

function carriesFor(as, d) {
  const L = as.length, cin = [];
  let carry = 0;
  for (let j = 0; j < L; j++) {
    cin[j] = carry;
    const p = Number(as[L - 1 - j]) * d + carry;
    carry = Math.floor(p / 10);
  }
  return { cin, final: carry };
}

// 부분곱 칸 하나가 틀린 이유: 받아올림 vs 구구단
export function cellMistake(model, row, c, v) {
  const as = String(model.a), L = as.length, d = row.digit;
  const k = c - row.shift;
  if (k < 0) return { type: 'align' };
  const { cin } = carriesFor(as, d);
  if (k >= L) return { type: 'carry' }; // 맨 앞 받아올림 자리
  const ad = Number(as[L - 1 - k]);
  const p0 = ad * d, ci = cin[k];
  const cand = ci > 0 ? [p0 % 10, (p0 + ci + 1) % 10, (p0 + ci + 9) % 10] : [(p0 + 1) % 10];
  if (v !== '' && v !== '?' && cand.includes(Number(v))) return { type: 'carry', a: ad, d };
  return { type: 'times', a: ad, d };
}

// 줄 전체가 한 칸 밀리거나 덜 밀린 것만 다른지
export function isAlignmentError(row, rowVals) {
  const cols = [];
  rowVals.forEach((v, c) => { if (/^\d$/.test(v)) cols.push(c); });
  if (!cols.length) return false;
  const lo = Math.min(...cols), hi = Math.max(...cols);
  let s = '';
  for (let c = hi; c >= lo; c--) {
    if (!/^\d$/.test(rowVals[c])) return false;
    s += rowVals[c];
  }
  let pos = lo;
  while (s.length > 1 && s.endsWith('0')) { s = s.slice(0, -1); pos++; }
  s = s.replace(/^0+(?=\d)/, '');
  let vs = String(row.value), epos = row.shift;
  while (vs.length > 1 && vs.endsWith('0')) { vs = vs.slice(0, -1); epos++; }
  return s === vs && pos !== epos;
}

export function hintFor(model, result) {
  const { type, cell } = result;
  if (type === 'times' && result.a != null) return `${result.a} × ${result.d}${josaEunNeun(result.d)}?`;
  if (type === 'carry') return '아래 자리에서 올라온 수를 더했나요?';
  if (type === 'align') {
    const row = model.rows[cell.r];
    return `${PLACE[row.shift]}의 자리 숫자를 곱한 줄은 ${PLACE[row.shift]}의 자리부터 맞춰 써요`;
  }
  if (type === 'add') return '빨간 칸의 자리에 있는 수들을 다시 더해 봐요. 받아올림도 확인해요';
  return MISTAKES[type]?.msg || '';
}

/**
 * 틀린 칸과 대표 실수 유형. 위쪽 줄의 오른쪽 칸부터 살펴서 처음 틀린 곳을 원인으로 본다.
 * @returns {{type:string, wrong:Array, unknown:Array, cell:object|null, hint:string}}
 */
export function classify(model, vals) {
  const { wrong, unknown } = compare(model, vals);
  let result;
  if (!wrong.length) {
    result = { type: 'transcribe', cell: null };
  } else {
    for (let r = 0; r < model.rows.length && !result; r++) {
      const row = model.rows[r];
      if (row.kind === 'sum') continue;
      const rw = wrong.filter((w) => w.r === r);
      if (!rw.length) continue;
      const c = Math.min(...rw.map((w) => w.c));
      if (isAlignmentError(row, vals[r])) result = { type: 'align', cell: { r, c } };
      else result = { ...cellMistake(model, row, c, vals[r][c]), cell: { r, c } };
    }
    if (!result) {
      const sw = wrong.filter((w) => model.rows[w.r].kind === 'sum');
      result = { type: 'add', cell: { r: sw[0].r, c: Math.min(...sw.map((w) => w.c)) } };
    }
  }
  result.wrong = wrong;
  result.unknown = unknown;
  result.hint = hintFor(model, result);
  return result;
}
