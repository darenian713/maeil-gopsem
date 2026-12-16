// Apps Script 코드를 가짜 구글 서비스로 돌려 본다 (fake-gas.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadGas as load } from './fake-gas.mjs';

const gem = (rows) => ({ code: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ rows }) }] } }] } });
const req = { action: 'recognize', rows: 1, cols: 4, image: 'AAAA' }; // 학생 명단이 없으면 3단계처럼 열려 있음

test('정상 인식, 키는 헤더로만, 학생 정보 없음', () => {
  const { post, calls } = load({ props: { GEMINI_API_KEY: 'k' }, responses: [gem([['', '2', 'A', '7']])] });
  const r = post(req);
  assert.deepEqual(r, { ok: true, rows: [['', '2', '?', '7']], model: 'gemini-3-flash-preview' });
  assert.equal(calls[0].headers['x-goog-api-key'], 'k');
  assert.ok(!calls[0].url.includes('k='));
  assert.ok(calls[0].body.generationConfig.responseJsonSchema);
});

test('첫 모델 실패 → 보조 모델', () => {
  const { post, calls } = load({ props: { GEMINI_API_KEY: 'k' }, responses: [{ code: 500, body: 'x' }, gem([['1', '2', '3', '4']])] });
  const r = post(req);
  assert.equal(r.model, 'gemini-3.1-flash-lite');
  assert.equal(calls.length, 2);
});

test('400이면 스키마 없이 다시', () => {
  const { post, calls } = load({ props: { GEMINI_API_KEY: 'k' }, responses: [{ code: 400, body: 'bad' }, gem([['1', '2', '3', '4']])] });
  assert.equal(post(req).ok, true);
  assert.equal(calls[1].body.generationConfig.responseJsonSchema, undefined);
});

test('하루 한도, 토큰, 잘못된 입력, 429', () => {
  let s = load({ props: { GEMINI_API_KEY: 'k', DAILY_LIMIT: '1' }, responses: [gem([['', '', '', '']])] });
  assert.equal(s.post(req).ok, true);
  assert.equal(s.post(req).error, 'limit');
  s = load({ props: { GEMINI_API_KEY: 'k', APP_TOKEN: 't' } });
  assert.equal(s.post(req).error, 'unauthorized');
  assert.equal(s.post({ ...req, token: 't', rows: 9 }).error, 'bad_grid');
  assert.equal(s.post({ ...req, token: 't', image: '<script>' }).error, 'bad_image');
  s = load({ props: {} });
  assert.equal(s.post(req).error, 'no_key');
  s = load({ props: { GEMINI_API_KEY: 'k', GEMINI_FALLBACK_MODEL: 'none' }, responses: [{ code: 429, body: 'quota' }] });
  assert.equal(s.post(req).error, 'limit');
});

function withStudents(opts = {}) {
  const s = load(opts);
  s.ctx.setup();
  const st = s.ss.sheets['학생'];
  st.appendRow(['3', '김하나', '0427', 'Y']);
  st.appendRow(['5', '이두리', '1234', '']);
  st.appendRow(['9', '쉬는학생', '1111', 'N']);
  s.ss.sheets['쉬는날'].appendRow(['2026-12-24', '2026-12-26', '성탄 연휴']);
  s.ss.sheets['쉬는날'].appendRow(['2026-12-30', '', '재량휴업']);
  return s;
}

test('로그인: 번호만 공개, 비밀번호 확인, 5번 틀리면 잠금', () => {
  const s = withStudents();
  assert.deepEqual(s.post({ action: 'students' }).students, [3, 5]);
  assert.equal(s.post({ action: 'login', no: 3, pw: '1234' }).error, 'wrong');
  const ok = s.post({ action: 'login', no: 3, pw: '0427' });
  assert.equal(ok.ok, true);
  assert.equal(ok.profile.name, '김하나');
  assert.deepEqual(ok.profile.holidays, ['2026-12-24', '2026-12-25', '2026-12-26', '2026-12-30']);
  assert.equal(s.post({ action: 'me', session: ok.token }).profile.no, 3);
  assert.equal(s.post({ action: 'me', session: ok.token.replace(/.$/, 'x') }).error, 'unauthorized');
  assert.equal(s.post({ action: 'login', no: 9, pw: '1111' }).error, 'wrong', '사용 N이면 로그인 불가');
  for (let i = 0; i < 5; i++) s.post({ action: 'login', no: 5, pw: '0000' });
  assert.equal(s.post({ action: 'login', no: 5, pw: '1234' }).error, 'locked');
});

test('비밀번호를 바꾸면 예전 토큰은 무효', () => {
  const s = withStudents();
  const t = s.post({ action: 'login', no: 3, pw: '0427' }).token;
  s.ss.sheets['학생'].data[1][2] = '9999';
  assert.equal(s.post({ action: 'me', session: t }).error, 'unauthorized');
});

test('기록 저장: 번호는 토큰에서, 같은 id는 덮어쓰기, 지난 기록과 최근 문제 돌려줌', () => {
  const s = withStudents();
  const t = s.post({ action: 'login', no: 3, pw: '0427' }).token;
  const items = [
    { id: 'p1', kind: 'problem', no: 99, date: '2026-12-15', idx: 0, a: 347, b: 6, type: '3x1', answers: ['2072', '2082'], status: 'fixed', mistakes: ['carry'], ms: 41000 },
    { id: 's1', kind: 'strokes', date: '2026-12-15', idx: 0, a: 347, b: 6, data: 'v1:1,2' },
    { id: 'd1', kind: 'day', date: '2026-12-15', score: 18, total: 20, fixed: 1, failed: 1, ms: 600000 },
    { id: 'x', kind: 'evil', date: '2026-12-15' },
  ];
  assert.deepEqual(s.post({ action: 'save', session: t, items }).saved, ['p1', 's1', 'd1']);
  s.post({ action: 'save', session: t, items: [{ ...items[0], status: 'correct' }] });
  const rec = s.ss.sheets['문제기록'].data;
  assert.equal(rec.length, 2, '덮어써서 한 줄');
  assert.deepEqual(rec[1].slice(0, 11), ['2026-12-15-3-0', '2026-12-15', 3, 1, '347 × 6', '3x1', 2082, '2072, 2082', 2, '맞음', '받아올림']);
  const prof = s.post({ action: 'me', session: t }).profile;
  assert.deepEqual(prof.history, [{ date: '2026-12-15', score: 18, total: 20, fixed: 1, failed: 1, ms: 600000, done: true }]);
  assert.deepEqual(prof.recentKeys, ['347x6']);
  assert.equal(s.post({ action: 'save', session: 'nope', items }).error, 'unauthorized');
});

test('학생 명단이 생기면 인식은 로그인 또는 APP_TOKEN 필요', () => {
  let s = withStudents({ props: { GEMINI_API_KEY: 'k' }, responses: [gem([['', '', '', '']])] });
  assert.equal(s.post(req).error, 'unauthorized');
  const t = s.post({ action: 'login', no: 3, pw: '0427' }).token;
  assert.equal(s.post({ ...req, session: t }).ok, true);
});

test('5단계: 오답 노트 저장·해결, 유형별 통계', () => {
  const s = withStudents();
  const t = s.post({ action: 'login', no: 3, pw: '0427' }).token;
  const base = { kind: 'wrong', date: '2026-12-15', idx: 4, a: 426, b: 83, type: '3x2', answers: ['1', '2', '3'], mistakes: ['carry', 'times'] };
  s.post({ action: 'save', session: t, items: [
    { id: 'w', ...base },
    { id: 'p', kind: 'problem', date: '2026-12-15', idx: 4, a: 426, b: 83, type: '3x2', answers: ['1'], status: 'failed', mistakes: ['carry'] },
    { id: 'q', kind: 'problem', date: '2026-12-15', idx: 5, a: 22, b: 81, type: '2x2', answers: ['1782'], status: 'correct', mistakes: [] },
  ] });
  let prof = s.post({ action: 'me', session: t }).profile;
  assert.deepEqual(prof.wrongNotes, [{ id: '2026-12-15-4', date: '2026-12-15', idx: 4, a: 426, b: 83, type: '3x2', answers: ['1', '2', '3'], mistakes: ['carry', 'times'], resolved: false, resolvedDate: null, reviews: 0 }]);
  assert.deepEqual(prof.stats['2026-12-15'], { types: { '3x2': { n: 1, ok: 0 }, '2x2': { n: 1, ok: 1 } }, mistakes: { carry: 1 } });
  s.post({ action: 'save', session: t, items: [{ id: 'w', ...base, resolved: true, resolvedDate: '2026-12-16', reviews: 1 }] });
  prof = s.post({ action: 'me', session: t }).profile;
  assert.equal(prof.wrongNotes.length, 1);
  assert.equal(prof.wrongNotes[0].resolved, true);
  assert.equal(prof.wrongNotes[0].resolvedDate, '2026-12-16');
});
