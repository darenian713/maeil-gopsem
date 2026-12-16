// 탭 브라우저 저장소(localStorage). 와이파이가 끊겨도 풀던 내용을 보관한다.
import { DEFAULT_COUNTS } from './problems.js';

const P = 'mg:';
const get = (k, d = null) => {
  try { const v = localStorage.getItem(P + k); return v == null ? d : JSON.parse(v); } catch { return d; }
};
const set = (k, v) => localStorage.setItem(P + k, JSON.stringify(v));

export function todayStr(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}
export function addDays(dateStr, n) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + n));
}

export const store = {
  getDay: (no, date) => get(`day:${no}:${date}`),
  saveDay: (day) => set(`day:${day.studentNo}:${day.date}`, day),

  // 날짜별로 낸 문제 목록 (최근 7일 제외 규칙용)
  recordIssued(no, date, keys) {
    const h = get(`issued:${no}`, {});
    h[date] = keys;
    const cutoff = addDays(date, -30);
    for (const d of Object.keys(h)) if (d < cutoff) delete h[d];
    set(`issued:${no}`, h);
  },
  recentKeys(no, date, days = 7) {
    const h = get(`issued:${no}`, {});
    const from = addDays(date, -days);
    const s = new Set();
    for (const [d, keys] of Object.entries(h)) if (d >= from && d < date) keys.forEach((k) => s.add(k));
    return s;
  },

  getSummaries: (no) => get(`summary:${no}`, {}),
  saveSummary(no, date, summary) {
    const all = get(`summary:${no}`, {});
    all[date] = summary;
    set(`summary:${no}`, all);
  },

  getWrongNotes: (no) => get(`wrong:${no}`, []),
  addWrongNote(no, note) {
    const all = get(`wrong:${no}`, []);
    all.push(note);
    set(`wrong:${no}`, all);
  },

  lastStudent: () => get('lastStudent'),
  setLastStudent: (no) => set('lastStudent', no),
};

const DEFAULT_SETTINGS = { counts: DEFAULT_COUNTS, studentCounts: {}, maxAttempts: 3, penOnly: true };
export const settings = {
  all: () => ({ ...DEFAULT_SETTINGS, ...get('settings', {}) }),
  save(patch) { set('settings', { ...get('settings', {}), ...patch }); },
  countsFor(no) { const s = this.all(); return s.studentCounts[no] || s.counts; },
};
