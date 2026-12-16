// 하루 20문제 출제
import { hashString, mulberry32, shuffle } from './rng.js';

export const TYPE_INFO = {
  '3x1': { a: 3, b: 1, label: '세 자리 × 한 자리' },
  '2x2': { a: 2, b: 2, label: '두 자리 × 두 자리' },
  '3x2': { a: 3, b: 2, label: '세 자리 × 두 자리' },
  '3x3': { a: 3, b: 3, label: '세 자리 × 세 자리' },
};
export const TYPE_ORDER = ['3x1', '2x2', '3x2', '3x3'];
// 앞쪽(쉬운 유형)은 순서대로, 뒤쪽(어려운 유형)은 섞어서 낸다
const EASY_TYPES = new Set(['3x1', '2x2']);
export const DEFAULT_COUNTS = { '3x1': 3, '2x2': 3, '3x2': 7, '3x3': 7 };
export const MAX_ZERO_PER_DAY = 2;

const randInt = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));

export const problemKey = (a, b) => `${a}x${b}`;
export const hasZeroInMultiplier = (b) => String(b).includes('0');

// 숫자 1이 많거나 0/1로만 된 곱하는 수처럼 너무 쉬운 문제
export function isTooEasy(a, b) {
  const as = String(a), bs = String(b), s = as + bs;
  const ones = [...s].filter((c) => c === '1').length;
  if (ones * 2 > s.length) return true;
  if (bs.length > 1 && /^[01]+$/.test(bs)) return true;
  if ((as.match(/0/g) || []).length >= 2) return true; // 300, 500 같은 수
  return false;
}

// bias: 'carry' | 'times' | 'add' 같은 실수가 다시 나올 만하게 큰 숫자를 많이 쓴다
function randNumber(rng, digits, bias) {
  const lo = bias ? 4 : 0;
  if (digits === 1) return randInt(rng, bias ? 6 : 2, 9);
  let s = String(randInt(rng, bias ? 3 : 1, 9));
  for (let i = 1; i < digits; i++) s += randInt(rng, lo, 9);
  return Number(s);
}

export function makeProblem(rng, type, { used, recent, zeroLeft, bias = null, ignoreRecent = false }) {
  const info = TYPE_INFO[type];
  for (let tries = 0; tries < 2000; tries++) {
    const a = randNumber(rng, info.a, bias);
    const b = randNumber(rng, info.b, bias);
    const key = problemKey(a, b);
    if (isTooEasy(a, b)) continue;
    if (used.has(key)) continue;
    if (!ignoreRecent && recent.has(key)) continue;
    if (hasZeroInMultiplier(b) && zeroLeft <= 0) continue;
    return { a, b, type, key };
  }
  return null;
}

/**
 * 날짜와 학생 번호를 씨앗값으로 그날 문제를 만든다.
 * @param {object} o
 * @param {string} o.date YYYY-MM-DD
 * @param {number|string} o.studentNo
 * @param {object} [o.counts] 유형별 문제 수
 * @param {Set<string>} [o.recentKeys] 최근 7일 동안 나온 문제
 * @param {Array<{type:string, mistake?:string, fromKey?:string}>} [o.reviews] 오답 복습 (최대 2개)
 */
export function generateDay({ date, studentNo, counts = DEFAULT_COUNTS, recentKeys = new Set(), reviews = [] }) {
  const rng = mulberry32(hashString(`${date}#${studentNo}`));
  const easy = [], hard = [];
  for (const t of TYPE_ORDER) {
    for (let i = 0; i < (counts[t] || 0); i++) (EASY_TYPES.has(t) ? easy : hard).push({ type: t });
  }
  shuffle(rng, hard);
  const slots = easy.concat(hard);

  // 복습 문제: 같은 유형 자리를 뒤에서부터 바꾼다 (전체 문제 수는 그대로)
  for (const rv of reviews.slice(0, 2)) {
    for (let i = slots.length - 1; i >= 0; i--) {
      if (slots[i].type === rv.type && !slots[i].review) {
        slots[i] = { type: rv.type, review: true, mistake: rv.mistake || null, fromKey: rv.fromKey || null };
        break;
      }
    }
  }

  const used = new Set();
  let zeroLeft = MAX_ZERO_PER_DAY;
  return slots.map((slot) => {
    const opts = { used, recent: recentKeys, zeroLeft, bias: slot.review ? (slot.mistake || 'carry') : null };
    const p = makeProblem(rng, slot.type, opts) || makeProblem(rng, slot.type, { ...opts, ignoreRecent: true });
    used.add(p.key);
    if (hasZeroInMultiplier(p.b)) zeroLeft--;
    if (slot.review) Object.assign(p, { review: true, mistake: slot.mistake, fromKey: slot.fromKey });
    return p;
  });
}
