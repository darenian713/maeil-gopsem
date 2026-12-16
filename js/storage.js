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

  getWrongNotes: (no) => get(`wrong:${no}`, []).map((n) => ({ ...n, id: n.id || `${n.date}-${n.key}` })),
  // 같은 id면 고치고, 없으면 넣는다
  saveWrongNote(no, note) {
    const all = store.getWrongNotes(no).filter((n) => n.id !== note.id);
    all.push(note);
    set(`wrong:${no}`, all);
  },
  // 이 탭에 있는 날짜별 풀이 기록
  listDays(no) {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k.startsWith(`${P}day:${no}:`)) out.push(get(k.slice(P.length)));
    }
    return out.filter(Boolean);
  },
  getBadges: (no) => get(`badges:${no}`, {}),
  saveBadges: (no, b) => set(`badges:${no}`, b),

  // 3단계: AI 인식 기록 (호출 수, 실패 수, 학생이 고친 칸)
  getOcrStats: () => get('ocr', { calls: 0, fails: 0, cells: 0, fixes: 0, confusions: {}, byDate: {} }),
  recordOcr({ date, ok, cells = 0, fixes = [], countCall = true }) {
    const st = store.getOcrStats();
    if (countCall) {
      st.calls++;
      if (!ok) st.fails++;
      st.byDate[date] = (st.byDate[date] || 0) + 1;
    }
    st.cells += cells;
    st.fixes += fixes.length;
    for (const f of fixes) {
      const k = `${f.read || '빈칸'}→${f.fixed || '빈칸'}`;
      st.confusions[k] = (st.confusions[k] || 0) + 1;
    }
    set('ocr', st);
  },
  // 한도를 넘은 날은 다시 부르지 않는다
  isOcrBlocked: (date) => get('ocrBlocked') === date,
  blockOcr: (date) => set('ocrBlocked', date),

  // 4단계: 로그인 상태 (같은 탭에서는 자동 로그인)
  getSession: () => get('session'),
  setSession: (sess) => set('session', sess),
  clearSession: () => localStorage.removeItem(P + 'session'),
  // 서버에서 받은 지난 기록·쉬는 날 (연결이 끊겨도 첫 화면을 그릴 수 있게)
  getProfile: (no) => get(`profile:${no}`),
  saveProfile: (no, profile) => set(`profile:${no}`, { ...profile, savedAt: Date.now() }),

  lastStudent: () => get('lastStudent'),
  setLastStudent: (no) => set('lastStudent', no),
};

// inputMode: 'cells' = 칸에 키패드로 숫자 채우기(틀린 칸 표시), 'pen' = 펜으로 쓰고 답만 넣기(틀린 자리 표시)
const DEFAULT_SETTINGS = { counts: DEFAULT_COUNTS, maxAttempts: 3, penOnly: true, inputMode: 'cells' };
// 교사가 정한 설정(로그인할 때 서버에서 받음). 탭에서 바꾼 값(펜 전용 모드)이 그보다 우선
const serverSettings = (no = store.getSession()?.no) => (no != null && store.getProfile(no)?.settings) || {};
export const settings = {
  all: () => ({ ...DEFAULT_SETTINGS, ...serverSettings(), ...get('settings', {}) }),
  save(patch) { set('settings', { ...get('settings', {}), ...patch }); },
  countsFor(no) { return serverSettings(no).counts || DEFAULT_COUNTS; },
};
