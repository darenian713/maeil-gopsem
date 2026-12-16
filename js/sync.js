// 보낼 기록 상자: 문제마다 탭에 먼저 넣고, 서버로 보낸다. 못 보낸 것은 연결되면 다시 보낸다.
import { api, isServerOn } from './api.js';

const KEY = 'mg:outbox';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const write = (q) => localStorage.setItem(KEY, JSON.stringify(q));
const listeners = new Set();
let flushing = null;
let lastError = null;

export const outbox = {
  count: () => read().length,
  lastError: () => lastError,
  onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },

  /** item에는 kind(problem/day/strokes)와 date가 있어야 한다. 같은 id는 최신 것으로 바꾼다 */
  add(session, item) {
    if (!isServerOn() || !session) return;
    const id = `${item.kind}:${item.date}:${session.no}:${item.idx ?? ''}`;
    const q = read().filter((x) => x.item.id !== id);
    q.push({ token: session.token, item: { ...item, id } });
    write(q);
    emit();
    outbox.flush();
  },

  async flush() {
    if (!isServerOn()) return;
    if (flushing) return flushing;
    // .finally는 항상 나중에 실행되므로, 보낼 것이 없어 바로 끝나도 flushing이 남아 있지 않는다
    const run = async () => {
      const skip = new Set(); // 이번에 보내지 못한 토큰 (다른 학생 기록은 계속 보낸다)
      for (let round = 0; round < 20; round++) {
        const q = read().filter((x) => !skip.has(x.token));
        if (!q.length) break;
        const token = q[0].token;
        const batch = q.filter((x) => x.token === token).slice(0, 20);
        try {
          const res = await api('save', { session: token, items: batch.map((x) => x.item) });
          // 보내는 동안 같은 문제 기록이 새로 바뀌었으면 그것은 남겨 둔다
          const sent = new Set(batch.map((x) => JSON.stringify(x)));
          write(read().filter((x) => !sent.has(JSON.stringify(x))));
          lastError = res.saved.length === batch.length ? null : 'partial';
        } catch (err) {
          lastError = err.code;
          skip.add(token);
          // 연결 문제면 다른 토큰도 어차피 못 보내므로 멈춘다. 비밀번호가 바뀐 토큰이면 다음 토큰으로
          if (err.code !== 'unauthorized') break;
        }
        emit();
      }
    };
    flushing = run().finally(() => { flushing = null; emit(); });
    return flushing;
  },

  /** 다시 로그인했을 때, 같은 번호의 예전 토큰 기록을 새 토큰으로 옮긴다 */
  retoken(no, token) {
    const q = read();
    for (const x of q) if (x.token.split('.')[0] === String(no)) { x.token = token; delete x.stale; }
    write(q);
    outbox.flush();
  },
};

function emit() { for (const fn of listeners) fn(); }

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => outbox.flush());
  setInterval(() => outbox.flush(), 60000);
}
