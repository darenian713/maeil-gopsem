// Apps Script 코드를 가짜 구글 서비스(시트, 캐시, 속성 등)로 돌리는 도구
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
// 아주 작은 가짜 구글 시트
export function fakeSpreadsheet() {
  const sheets = {};
  const mk = (name) => {
    const data = [];
    const sh = {
      name, data,
      getLastRow: () => data.length,
      setFrozenRows() {},
      appendRow: (row) => data.push([...row]),
      getRange: (r, c, nr = 1, nc = 1) => ({
        setNumberFormat() { return this; },
        setValues(v) { v.forEach((row, i) => { data[r - 1 + i] ||= []; row.forEach((x, j) => { data[r - 1 + i][c - 1 + j] = x; }); }); },
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (data[r - 1 + i] || [])[c - 1 + j] ?? '')),
      }),
    };
    return sh;
  };
  return {
    sheets,
    getSheetByName: (n) => sheets[n] || null,
    insertSheet: (n) => (sheets[n] = mk(n)),
  };
}

export function loadGas({ props = {}, responses = [], ss = fakeSpreadsheet(), now = new Date('2026-12-16T03:00:00Z') }) {
  const store = { SESSION_SECRET: 'secret', ...props };
  const cache = {};
  const calls = [];
  const ctx = {
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => store[k] ?? null, setProperty: (k, v) => { store[k] = v; },
      getProperties: () => ({ ...store }), deleteProperty: (k) => { delete store[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    Utilities: {
      formatDate: (d, tz, f) => {
        const k = new Date(d.getTime() + 9 * 3600e3).toISOString();
        return f === 'yyyyMMdd' ? k.slice(0, 10).replace(/-/g, '') : f === 'yyyy-MM-dd' ? k.slice(0, 10) : k.slice(0, 19).replace('T', ' ');
      },
      computeHmacSha256Signature: (t, k) => [...crypto.createHmac('sha256', k).update(t).digest()],
      base64EncodeWebSafe: (b) => Buffer.from(b).toString('base64url') + '=',
      getUuid: () => crypto.randomUUID(),
    },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    CacheService: { getScriptCache: () => ({ get: (k) => cache[k] ?? null, put: (k, v) => { cache[k] = v; }, remove: (k) => { delete cache[k]; } }) },
    Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now.getTime(); } },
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
  return { post, calls, store, ss, ctx };
}
