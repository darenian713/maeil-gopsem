// Apps Script 코드를 가짜 구글 서비스로 돌려 본다
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function load({ props = {}, responses = [] }) {
  const store = { ...props };
  const calls = [];
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => store[k] ?? null, setProperty: (k, v) => { store[k] = v; },
      getProperties: () => ({ ...store }), deleteProperty: (k) => { delete store[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: { formatDate: () => '20261216' },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: (s) => ({ setMimeType: () => JSON.parse(s) }) },
    UrlFetchApp: { fetch: (url, opt) => {
      calls.push({ url, body: JSON.parse(opt.payload), headers: opt.headers });
      const r = responses.shift();
      return { getResponseCode: () => r.code, getContentText: () => (typeof r.body === 'string' ? r.body : JSON.stringify(r.body)) };
    } },
    Logger: { log() {} },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(new URL('../apps-script/Code.gs', import.meta.url), 'utf8'), ctx);
  const post = (req) => ctx.doPost({ postData: { contents: JSON.stringify(req) } });
  return { post, calls, store };
}
const gem = (rows) => ({ code: 200, body: { candidates: [{ content: { parts: [{ text: JSON.stringify({ rows }) }] } }] } });
const req = { action: 'recognize', rows: 1, cols: 4, image: 'AAAA' };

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
