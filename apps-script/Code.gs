/**
 * 매일 곱셈 20 — Apps Script 웹앱
 *   3단계: 손글씨 인식 (Gemini)
 *   4단계: 번호·비밀번호 로그인, 구글 시트 기록 저장, 쉬는 날(학사 달력)
 *   5단계: 오답 노트, 유형별 정답률·실수 유형 통계
 *   6단계: 교사 화면 (반 현황, 학생 관리, 문제 설정, 학사 달력, CSV)
 *
 * 구글 시트에서 [확장 프로그램 → Apps Script]로 만들면 그 시트에 저장한다.
 * (따로 만든 프로젝트라면 스크립트 속성 SHEET_ID에 시트 ID를 넣는다.)
 * 처음 한 번 편집기에서 setup()을 실행하면 필요한 시트와 제목 줄이 만들어진다.
 *
 * Gemini API 키는 여기 "스크립트 속성"에만 두고 화면 코드에는 넣지 않는다.
 * 학생 이름·번호는 Gemini에 보내지 않는다.
 *
 * 스크립트 속성 (프로젝트 설정 → 스크립트 속성)
 *   GEMINI_API_KEY        (3단계 필수) Google AI Studio에서 만든 키
 *   GEMINI_MODEL          (선택) 기본 gemini-3-flash-preview
 *   GEMINI_FALLBACK_MODEL (선택) 기본 gemini-3.1-flash-lite. 'none'이면 쓰지 않음
 *   GEMINI_THINKING       (선택) 생각 수준. 기본 minimal (숫자 읽기는 생각이 거의 필요 없고, 생각하면 느려진다)
 *                         'none'이면 생각 설정을 보내지 않음 (모델 기본값)
 *   DAILY_LIMIT           (선택) 하루 최대 인식 횟수. 기본 150
 *   APP_TOKEN             (선택) 로그인 없이 인식을 부를 때 쓰는 값 (인식 시험 등)
 *   SHEET_ID              (선택) 시트에서 만든 프로젝트가 아닐 때만
 *   SESSION_SECRET        (자동) setup()이 만든다. 바꾸면 모든 학생이 다시 로그인해야 한다
 *   TEACHER_PASSWORD      (6단계 필수) 교사 화면 비밀번호. 바꾸면 교사 화면에 다시 로그인
 */

const DEFAULTS = {
  GEMINI_MODEL: 'gemini-3-flash-preview',
  GEMINI_FALLBACK_MODEL: 'gemini-3.1-flash-lite',
  GEMINI_THINKING: 'minimal',
  DAILY_LIMIT: '150',
};
const MAX_IMAGE_CHARS = 400000; // base64 약 300KB
const TZ = 'Asia/Seoul';
const LOGIN_MAX_FAILS = 5;     // 이만큼 틀리면
const LOGIN_LOCK_SEC = 600;    // 10분 잠금

const SHEETS = {
  students: { name: '학생', head: ['번호', '이름', '비밀번호(4자리)', '사용(Y/N)', '유형별 문제 수(비우면 기본)'] },
  settings: { name: '설정', head: ['항목', '값', '설명'] },
  records: { name: '문제기록', head: ['id', '날짜', '번호', '순서', '문제', '유형', '정답', '입력한 답', '시도 횟수', '결과', '실수 유형', '걸린 시간(초)', '복습', '저장 시각'] },
  days: { name: '하루기록', head: ['id', '날짜', '번호', '점수', '문제 수', '고쳐서 맞힘', '오답 노트', '걸린 시간(초)', '완료', '저장 시각'] },
  strokes: { name: '손글씨', head: ['id', '날짜', '번호', '순서', '문제', '펜 획(압축)', '저장 시각'] },
  holidays: { name: '쉬는날', head: ['시작 날짜', '끝 날짜(하루면 비움)', '이름(예: 겨울방학)'] },
  wrong: { name: '오답노트', head: ['id', '날짜', '번호', '순서', '문제', '유형', '정답', '입력한 답', '실수 유형', '해결', '해결한 날', '복습한 횟수', '저장 시각'] },
};
const RESULT_LABEL = { correct: '맞음', fixed: '고쳐서 맞음', failed: '오답 노트' };
const MISTAKE_LABEL = { times: '구구단', carry: '받아올림', align: '자리 맞추기', add: '덧셈', transcribe: '옮겨 쓰기' };
const RESULT_CODE = { '맞음': 'correct', '고쳐서 맞음': 'fixed', '오답 노트': 'failed' };
const MISTAKE_CODE = { '구구단': 'times', '받아올림': 'carry', '자리 맞추기': 'align', '덧셈': 'add', '옮겨 쓰기': 'transcribe' };
const codesOf_ = function (text) {
  return String(text || '').split(',').map(function (x) { return MISTAKE_CODE[x.trim()]; }).filter(Boolean);
};

function prop_(name) {
  const v = PropertiesService.getScriptProperties().getProperty(name);
  return v == null || v === '' ? DEFAULTS[name] || null : v;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return json_({ ok: true, service: 'maeil-gopsem', usedToday: usedToday_(), limit: Number(prop_('DAILY_LIMIT')) });
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    switch (req.action) {
      case 'students': return json_(listStudents_());
      case 'login': return json_(login_(req));
      case 'me': return json_(withSession_(req, function (st) { return { ok: true, profile: profile_(st) }; }));
      case 'save': return json_(withSession_(req, function (st) { return save_(st, req.items || []); }));
      case 'strokes': return json_(strokesFor_(req));
      case 'teacherLogin': return json_(teacherLogin_(req));
      case 'dashboard': return json_(withTeacher_(req, dashboard_));
      case 'studentDetail': return json_(withTeacher_(req, function () { return studentDetail_(req.no); }));
      case 'getAdmin': return json_(withTeacher_(req, getAdmin_));
      case 'saveStudents': return json_(withTeacher_(req, function () { return saveStudents_(req.students); }));
      case 'saveSettings': return json_(withTeacher_(req, function () { return saveSettings_(req.settings); }));
      case 'saveHolidays': return json_(withTeacher_(req, function () { return saveHolidays_(req.holidays); }));
      case 'export': return json_(withTeacher_(req, function () { return export_(req.from, req.to); }));
      case 'recognize':
        if (!canRecognize_(req)) return json_({ ok: false, error: 'unauthorized' });
        return json_(recognize_(req));
      case 'ping': return json_({ ok: true, usedToday: usedToday_(), limit: Number(prop_('DAILY_LIMIT')) });
      default: return json_({ ok: false, error: 'unknown_action' });
    }
  } catch (err) {
    return json_({ ok: false, error: 'server', detail: String(err).slice(0, 300) });
  }
}

// ---------- 시트 ----------
function ss_() {
  const id = prop_('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function sheet_(key) {
  const def = SHEETS[key];
  const ss = ss_();
  let sh = ss.getSheetByName(def.name);
  if (!sh) {
    sh = ss.insertSheet(def.name);
    sh.getRange(1, 1, 1, def.head.length).setValues([def.head]);
    sh.setFrozenRows(1);
    // 날짜·번호·비밀번호가 숫자나 날짜로 바뀌지 않게 글자 형식으로
    sh.getRange(1, 1, 1000, Math.min(def.head.length, 4)).setNumberFormat('@');
  } else if (sh.getRange(1, def.head.length, 1, 1).getValues()[0][0] !== def.head[def.head.length - 1]) {
    // 예전 버전 시트에 새 칸 제목 붙이기
    sh.getRange(1, 1, 1, def.head.length).setValues([def.head]);
  }
  return sh;
}

function rows_(key) {
  const sh = sheet_(key);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, SHEETS[key].head.length).getValues();
}

// id(첫 칸)가 같은 줄이 있으면 고치고, 없으면 새 줄로 넣는다
function upsert_(key, row) {
  const sh = sheet_(key);
  const last = sh.getLastRow();
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(row[0])) {
        sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
        return;
      }
    }
  }
  sh.appendRow(row);
}

function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return String(v || '').trim().replace(/\./g, '-').replace(/\s/g, '');
}
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function nowStr_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss'); }
function shift_(date, n) {
  const p = date.split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.toISOString().slice(0, 10);
}

/** 처음 한 번 편집기에서 실행: 시트와 비밀값 만들기 */
function setup() {
  Object.keys(SHEETS).forEach(sheet_);
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SESSION_SECRET')) props.setProperty('SESSION_SECRET', Utilities.getUuid() + Utilities.getUuid());
  Logger.log('시트 준비 완료: ' + Object.keys(SHEETS).map(function (k) { return SHEETS[k].name; }).join(', '));
}

// ---------- 학생과 로그인 ----------
function students_() {
  return rows_('students')
    .filter(function (r) { return String(r[0]).trim() !== '' && String(r[3]).trim().toUpperCase() !== 'N'; })
    .map(function (r) {
      return { no: Number(r[0]), name: String(r[1]).trim(), pw: String(r[2]).trim().replace(/\.0$/, '').padStart(4, '0'),
        counts: parseCounts_(r[4]) };
    });
}
function findStudent_(no) {
  return students_().filter(function (s) { return s.no === Number(no); })[0] || null;
}

// 로그인 화면에는 번호만 보여 준다 (이름은 로그인한 뒤에)
function listStudents_() {
  return { ok: true, students: students_().map(function (s) { return s.no; }).sort(function (a, b) { return a - b; }) };
}

function sign_(text) {
  let secret = prop_('SESSION_SECRET');
  if (!secret) { setup(); secret = prop_('SESSION_SECRET'); }
  return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(text, secret)).replace(/=+$/, '');
}
// 토큰 = 번호.발급시각.서명. 서명에 비밀번호가 들어가서 교사가 비밀번호를 바꾸면 다시 로그인해야 한다
function makeToken_(st) {
  const issued = String(Date.now());
  return st.no + '.' + issued + '.' + sign_(st.no + '|' + issued + '|' + st.pw);
}
function checkToken_(token) {
  const p = String(token || '').split('.');
  if (p.length !== 3) return null;
  const st = findStudent_(p[0]);
  if (!st) return null;
  return sign_(st.no + '|' + p[1] + '|' + st.pw) === p[2] ? st : null;
}
function withSession_(req, fn) {
  const st = checkToken_(req.session);
  if (!st) return { ok: false, error: 'unauthorized' };
  return fn(st);
}

function login_(req) {
  const no = Number(req.no), pw = String(req.pw || '');
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + no;
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= LOGIN_MAX_FAILS) return { ok: false, error: 'locked' };
  const st = findStudent_(no);
  if (!st || !/^\d{4}$/.test(pw) || st.pw !== pw) {
    cache.put(failKey, String(fails + 1), LOGIN_LOCK_SEC);
    return { ok: false, error: 'wrong', left: Math.max(0, LOGIN_MAX_FAILS - fails - 1) };
  }
  cache.remove(failKey);
  return { ok: true, token: makeToken_(st), profile: profile_(st) };
}

// 로그인한 학생에게 돌려주는 정보: 이름, 지난 기록, 쉬는 날, 최근 7일 문제
function profile_(st) {
  const today = today_();
  const from7 = shift_(today, -7);
  const history = rows_('days')
    .filter(function (r) { return Number(r[2]) === st.no; })
    .map(function (r) {
      return { date: dateStr_(r[1]), score: Number(r[3]), total: Number(r[4]), fixed: Number(r[5]),
        failed: Number(r[6]), ms: Number(r[7]) * 1000, done: String(r[8]) === 'Y' };
    });
  const recentKeys = rows_('records')
    .filter(function (r) { const d = dateStr_(r[1]); return Number(r[2]) === st.no && d >= from7 && d < today; })
    .map(function (r) { return String(r[4]).replace(/\s/g, '').replace('×', 'x'); });
  // 날짜별 유형 정답률과 실수 유형 (개인 기록 화면용)
  const stats = {};
  rows_('records').forEach(function (r) {
    if (Number(r[2]) !== st.no) return;
    const d = dateStr_(r[1]);
    const day = stats[d] || (stats[d] = { types: {}, mistakes: {} });
    const t = String(r[5]);
    const ts = day.types[t] || (day.types[t] = { n: 0, ok: 0 });
    ts.n++;
    if (RESULT_CODE[String(r[9])] === 'correct') ts.ok++;
    codesOf_(r[10]).forEach(function (m) { day.mistakes[m] = (day.mistakes[m] || 0) + 1; });
  });
  const wrongNotes = rows_('wrong')
    .filter(function (r) { return Number(r[2]) === st.no; })
    .map(function (r) {
      const ab = String(r[4]).split('×').map(function (x) { return Number(x.trim()); });
      return { id: String(r[0]).replace(/^(\d{4}-\d{2}-\d{2})-\d+-(\d+)$/, '$1-$2'), date: dateStr_(r[1]), idx: Number(r[3]) - 1,
        a: ab[0], b: ab[1], type: String(r[5]), answers: String(r[7]).split(',').map(function (x) { return x.trim(); }).filter(Boolean),
        mistakes: codesOf_(r[8]), resolved: String(r[9]) === 'Y', resolvedDate: dateStr_(r[10]) || null, reviews: Number(r[11]) || 0 };
    });
  return { no: st.no, name: st.name, history: history, holidays: holidays_(), recentKeys: recentKeys, today: today,
    stats: stats, wrongNotes: wrongNotes, settings: studentSettings_(st) };
}

// 쉬는 날 목록 (기간은 하루씩 펼친다. 앞뒤 1년만)
function holidays_() {
  const today = today_(), lo = shift_(today, -370), hi = shift_(today, 370);
  const out = {};
  rows_('holidays').forEach(function (r) {
    const a = dateStr_(r[0]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(a)) return;
    let b = dateStr_(r[1]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b) || b < a) b = a;
    for (let d = a, n = 0; d <= b && n < 400; d = shift_(d, 1), n++) if (d >= lo && d <= hi) out[d] = true;
  });
  return Object.keys(out).sort();
}

// ---------- 기록 저장 ----------
function save_(st, items) {
  const saved = [];
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    items.slice(0, 50).forEach(function (it) {
      const date = /^\d{4}-\d{2}-\d{2}$/.test(it.date) ? it.date : null;
      if (!date) return;
      const now = nowStr_();
      if (it.kind === 'problem') {
        const idx = Number(it.idx) | 0;
        upsert_('records', [
          date + '-' + st.no + '-' + idx, date, st.no, idx + 1, it.a + ' × ' + it.b, String(it.type || ''), it.a * it.b,
          (it.answers || []).join(', '), (it.answers || []).length, RESULT_LABEL[it.status] || String(it.status || ''),
          (it.mistakes || []).map(function (m) { return MISTAKE_LABEL[m] || m; }).join(', '),
          Math.round(Number(it.ms || 0) / 1000), it.review ? 'Y' : '', now,
        ]);
      } else if (it.kind === 'day') {
        upsert_('days', [
          date + '-' + st.no, date, st.no, Number(it.score) | 0, Number(it.total) | 0, Number(it.fixed) | 0,
          Number(it.failed) | 0, Math.round(Number(it.ms || 0) / 1000), 'Y', now,
        ]);
      } else if (it.kind === 'wrong') {
        const idx = Number(it.idx) | 0;
        upsert_('wrong', [
          date + '-' + st.no + '-' + idx, date, st.no, idx + 1, it.a + ' × ' + it.b, String(it.type || ''), it.a * it.b,
          (it.answers || []).join(', '), (it.mistakes || []).map(function (m) { return MISTAKE_LABEL[m] || m; }).join(', '),
          it.resolved ? 'Y' : '', /^\d{4}-\d{2}-\d{2}$/.test(it.resolvedDate) ? it.resolvedDate : '', Number(it.reviews) | 0, now,
        ]);
      } else if (it.kind === 'strokes') {
        const idx = Number(it.idx) | 0;
        upsert_('strokes', [date + '-' + st.no + '-' + idx, date, st.no, idx + 1, it.a + ' × ' + it.b,
          String(it.data || '').slice(0, 49000), now]);
      } else {
        return;
      }
      saved.push(it.id);
    });
  } finally {
    lock.releaseLock();
  }
  return { ok: true, saved: saved };
}

// 인식은 로그인한 학생, 또는 APP_TOKEN이 맞을 때. 학생 명단이 아직 없으면(3단계만 쓰는 중) 예전처럼 APP_TOKEN만 본다
function canRecognize_(req) {
  const token = prop_('APP_TOKEN');
  if (token && req.token === token) return true;
  if (checkToken_(req.session)) return true;
  if (token) return false;
  return students_().length === 0;
}

// ---------- 하루 호출 한도 ----------
function todayKey_() {
  return 'count_' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd');
}
function usedToday_() {
  return Number(PropertiesService.getScriptProperties().getProperty(todayKey_()) || 0);
}
function takeQuota_() {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties();
    const key = todayKey_();
    const used = Number(props.getProperty(key) || 0);
    if (used >= Number(prop_('DAILY_LIMIT'))) return false;
    props.setProperty(key, String(used + 1));
    // 지난 날짜 카운터 정리
    Object.keys(props.getProperties()).forEach(function (k) {
      if (k.indexOf('count_') === 0 && k !== key) props.deleteProperty(k);
    });
    return true;
  } finally {
    lock.releaseLock();
  }
}

// ---------- 손글씨 인식 ----------
function buildPrompt_(rows, cols) {
  return [
    "This image is part of a child's handwritten multiplication worksheet.",
    'It is a grid of ' + rows + ' rows and ' + cols + ' columns of square cells with light gray borders.',
    'Each cell contains at most one handwritten digit (0-9), or is empty.',
    'Read every cell, top row to bottom row, left to right.',
    'Report ONLY what is written. Do NOT fix, complete or check the arithmetic, even if it looks wrong.',
    'Use "" for an empty cell, and "?" if the mark is not clearly one digit.',
    'Return JSON: {"rows": [[' + cols + ' strings], ... ' + rows + ' rows]}.',
  ].join('\n');
}

function responseSchema_(rows, cols) {
  return {
    type: 'object',
    properties: {
      rows: {
        type: 'array', minItems: rows, maxItems: rows,
        items: { type: 'array', minItems: cols, maxItems: cols, items: { type: 'string', enum: ['', '?', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'] } },
      },
    },
    required: ['rows'],
  };
}

function normalizeGrid_(grid, rows, cols) {
  const out = [];
  for (let r = 0; r < rows; r++) {
    const src = (grid && grid[r]) || [];
    const row = [];
    for (let c = 0; c < cols; c++) {
      const v = String(src[c] == null ? '' : src[c]).trim();
      row.push(/^\d$/.test(v) ? v : v === '' ? '' : '?');
    }
    out.push(row);
  }
  return out;
}

function callGemini_(model, key, req, useSchema, useThinking) {
  const generationConfig = { temperature: 0, responseMimeType: 'application/json' };
  if (useSchema) generationConfig.responseJsonSchema = responseSchema_(req.rows, req.cols);
  const thinking = prop_('GEMINI_THINKING');
  if (useThinking && thinking && thinking !== 'none') generationConfig.thinkingConfig = { thinkingLevel: thinking };
  const body = {
    contents: [{ role: 'user', parts: [
      { text: buildPrompt_(req.rows, req.cols) },
      { inline_data: { mime_type: 'image/png', data: req.image } },
    ] }],
    generationConfig: generationConfig,
  };
  const res = UrlFetchApp.fetch(
    'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent',
    { method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key },
      payload: JSON.stringify(body), muteHttpExceptions: true });
  const code = res.getResponseCode();
  if (code !== 200) return { ok: false, code: code, detail: res.getContentText().slice(0, 300) };
  const data = JSON.parse(res.getContentText());
  const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
  const text = parts.map(function (p) { return p.text || ''; }).join('').replace(/^```(?:json)?\s*|\s*```$/g, '');
  const parsed = JSON.parse(text);
  return { ok: true, rows: normalizeGrid_(parsed.rows, req.rows, req.cols) };
}

function recognize_(req) {
  const rows = Number(req.rows), cols = Number(req.cols);
  if (!(rows >= 1 && rows <= 6 && cols >= 1 && cols <= 8)) return { ok: false, error: 'bad_grid' };
  const image = String(req.image || '');
  if (!image || image.length > MAX_IMAGE_CHARS || !/^[A-Za-z0-9+/=]+$/.test(image)) return { ok: false, error: 'bad_image' };
  const key = prop_('GEMINI_API_KEY');
  if (!key) return { ok: false, error: 'no_key' };
  if (!takeQuota_()) return { ok: false, error: 'limit' };

  const clean = { rows: rows, cols: cols, image: image };
  const models = [prop_('GEMINI_MODEL')];
  const fb = prop_('GEMINI_FALLBACK_MODEL');
  if (fb && fb !== 'none' && fb !== models[0]) models.push(fb);
  let last = null;
  for (let i = 0; i < models.length; i++) {
    try {
      const t0 = Date.now();
      let r = callGemini_(models[i], key, clean, true, true);
      // 생각 수준이나 스키마 형식을 모르는 모델이면 하나씩 빼고 다시
      if (!r.ok && r.code === 400) r = callGemini_(models[i], key, clean, true, false);
      if (!r.ok && r.code === 400) r = callGemini_(models[i], key, clean, false, false);
      if (r.ok) return { ok: true, rows: r.rows, model: models[i], ms: Date.now() - t0 };
      last = r;
    } catch (err) {
      last = { ok: false, detail: String(err).slice(0, 300) };
    }
  }
  const quota = last && last.code === 429;
  return { ok: false, error: quota ? 'limit' : 'ai_failed', detail: last && last.detail };
}

/** 편집기에서 직접 실행해 키와 모델이 동작하는지 확인 (흰 이미지 1×1 칸) */
function testGemini() {
  const whitePng = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAS0lEQVR42u3PMQ0AAAwDoPo33UrYvQQckD4XAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAYHLAMpT0sIcNbcEAAAAAElFTkSuQmCC';
  const r = recognize_({ rows: 1, cols: 1, image: whitePng });
  Logger.log(JSON.stringify(r)); // 기대값: {"ok":true,"rows":[[""]],...}
}

// =====================================================================
// 6단계: 설정
// =====================================================================
const TYPE_KEYS = ['3x1', '2x2', '3x2', '3x3'];
const DEFAULT_APP_SETTINGS = { counts: { '3x1': 3, '2x2': 3, '3x2': 7, '3x3': 7 }, maxAttempts: 3, penOnly: true, inputMode: 'cells' };

// "3x1:3, 2x2:3, 3x2:7, 3x3:7" ↔ { '3x1': 3, ... }
function parseCounts_(text) {
  const out = {};
  String(text || '').split(',').forEach(function (part) {
    const m = part.trim().match(/^(\dx\d)\s*:\s*(\d+)$/);
    if (m && TYPE_KEYS.indexOf(m[1]) >= 0) out[m[1]] = Math.min(20, Number(m[2]));
  });
  return Object.keys(out).length ? TYPE_KEYS.reduce(function (o, k) { o[k] = out[k] || 0; return o; }, {}) : null;
}
function formatCounts_(c) {
  return c ? TYPE_KEYS.map(function (k) { return k + ':' + (Number(c[k]) || 0); }).join(', ') : '';
}
function cleanCounts_(c) {
  if (!c) return null;
  const out = {};
  let total = 0;
  TYPE_KEYS.forEach(function (k) { out[k] = Math.max(0, Math.min(20, Number(c[k]) | 0)); total += out[k]; });
  return total > 0 && total <= 40 ? out : null;
}

function appSettings_() {
  const s = JSON.parse(JSON.stringify(DEFAULT_APP_SETTINGS));
  rows_('settings').forEach(function (r) {
    const k = String(r[0]).trim(), v = String(r[1]).trim();
    if (k === '유형별 문제 수') s.counts = parseCounts_(v) || s.counts;
    if (k === '문제당 시도 횟수') s.maxAttempts = Math.max(1, Math.min(5, Number(v) || 3));
    if (k === '펜 전용 모드') s.penOnly = v.toUpperCase() !== 'N';
    if (k === '입력 방식') s.inputMode = v.indexOf('펜') === 0 ? 'pen' : 'cells';
  });
  return s;
}

function studentSettings_(st) {
  const s = appSettings_();
  return { counts: st.counts || s.counts, maxAttempts: s.maxAttempts, penOnly: s.penOnly, inputMode: s.inputMode };
}

function rewrite_(key, rows) {
  const sh = sheet_(key);
  const n = SHEETS[key].head.length;
  const last = sh.getLastRow();
  if (last >= 2) sh.getRange(2, 1, last - 1, n).setValues(Array.from({ length: last - 1 }, function () { return Array(n).fill(''); }));
  if (rows.length) sh.getRange(2, 1, rows.length, n).setValues(rows);
}

function saveSettings_(x) {
  const s = appSettings_();
  const counts = cleanCounts_(x && x.counts) || s.counts;
  rewrite_('settings', [
    ['유형별 문제 수', formatCounts_(counts), '기본 문제 수. 학생 탭에서 학생마다 따로 정할 수 있어요'],
    ['문제당 시도 횟수', String(Math.max(1, Math.min(5, Number(x.maxAttempts) || 3))), '이만큼 틀리면 정답 풀이를 보여 줘요 (1~5)'],
    ['펜 전용 모드', x.penOnly === false ? 'N' : 'Y', 'Y면 손바닥 터치를 무시해요. 학생이 탭에서 바꿀 수 있어요'],
    ['입력 방식', x.inputMode === 'pen' ? '펜' : '칸', '칸: 칸에 키패드로 숫자를 채우고 틀린 칸을 바로 표시 / 펜: 펜으로 쓰고 답만 넣으면 틀린 자리 표시'],
  ]);
  return { ok: true, settings: appSettings_() };
}

// =====================================================================
// 6단계: 교사 로그인
// =====================================================================
const TEACHER_TOKEN_HOURS = 12;
function teacherLogin_(req) {
  const pw = prop_('TEACHER_PASSWORD');
  if (!pw) return { ok: false, error: 'no_teacher_pw' };
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('tfail') || 0);
  if (fails >= LOGIN_MAX_FAILS) return { ok: false, error: 'locked' };
  if (String(req.pw || '') !== pw) {
    cache.put('tfail', String(fails + 1), LOGIN_LOCK_SEC);
    return { ok: false, error: 'wrong', left: Math.max(0, LOGIN_MAX_FAILS - fails - 1) };
  }
  cache.remove('tfail');
  const issued = String(Date.now());
  return { ok: true, token: 't.' + issued + '.' + sign_('teacher|' + issued + '|' + pw) };
}
function checkTeacher_(token) {
  const p = String(token || '').split('.');
  const pw = prop_('TEACHER_PASSWORD');
  if (p.length !== 3 || p[0] !== 't' || !pw) return false;
  if (Date.now() - Number(p[1]) > TEACHER_TOKEN_HOURS * 3600e3) return false;
  return sign_('teacher|' + p[1] + '|' + pw) === p[2];
}
function withTeacher_(req, fn) {
  if (!checkTeacher_(req.teacher)) return { ok: false, error: 'unauthorized' };
  return fn();
}

// =====================================================================
// 6단계: 반 현황
// =====================================================================
function isSchoolDay_(date, hol) {
  const p = date.split('-').map(Number);
  const dow = new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay();
  return dow !== 0 && dow !== 6 && !hol[date];
}
// 학교 가는 날만 세는 연속 학습 일수 (화면 js/calendar.js와 같은 규칙)
function streak_(done, hol, today) {
  let d = today;
  if (isSchoolDay_(today, hol) && !done[today]) d = shift_(today, -1);
  let n = 0;
  for (let g = 0; g < 800; g++) {
    if (!isSchoolDay_(d, hol)) { d = shift_(d, -1); continue; }
    if (!done[d]) break;
    n++;
    d = shift_(d, -1);
  }
  return n;
}

function dashboard_() {
  const today = today_();
  const hol = {};
  holidays_().forEach(function (d) { hol[d] = true; });
  const from14 = shift_(today, -14);
  const days = rows_('days'), recs = rows_('records'), wrong = rows_('wrong');
  const all = rows_('students').filter(function (r) { return String(r[0]).trim() !== ''; });
  const classMistakes = {};
  const students = all.map(function (r) {
    const no = Number(r[0]);
    const mine = days.filter(function (x) { return Number(x[2]) === no; });
    const done = {};
    mine.forEach(function (x) { done[dateStr_(x[1])] = true; });
    const t = mine.filter(function (x) { return dateStr_(x[1]) === today; })[0];
    // 오늘 아직 다 안 풀었으면 지금까지 푼 문제 수
    const todayRecs = recs.filter(function (x) { return Number(x[2]) === no && dateStr_(x[1]) === today; });
    const mist = {};
    recs.forEach(function (x) {
      if (Number(x[2]) !== no || dateStr_(x[1]) < from14) return;
      codesOf_(x[10]).forEach(function (m) { mist[m] = (mist[m] || 0) + 1; classMistakes[m] = (classMistakes[m] || 0) + 1; });
    });
    const top = Object.keys(mist).sort(function (a, b) { return mist[b] - mist[a]; })[0] || null;
    return {
      no: no, name: String(r[1]).trim(), active: String(r[3]).trim().toUpperCase() !== 'N',
      today: t ? { done: true, score: Number(t[3]), total: Number(t[4]), ms: Number(t[7]) * 1000 }
        : { done: false, solved: todayRecs.length },
      streak: streak_(done, hol, today),
      topMistake: top, mistakes: mist,
      openNotes: wrong.filter(function (x) { return Number(x[2]) === no && String(x[9]) !== 'Y'; }).length,
    };
  }).sort(function (a, b) { return a.no - b.no; });
  return { ok: true, today: today, schoolDay: isSchoolDay_(today, hol), students: students, classMistakes: classMistakes };
}

function studentDetail_(no) {
  const r = rows_('students').filter(function (x) { return Number(x[0]) === Number(no); })[0];
  if (!r) return { ok: false, error: 'not_found' };
  const st = { no: Number(r[0]), name: String(r[1]).trim(), pw: '', counts: parseCounts_(r[4]) };
  const prof = profile_(st);
  const strokes = rows_('strokes').filter(function (x) { return Number(x[2]) === st.no; })
    .map(function (x) { return { date: dateStr_(x[1]), idx: Number(x[3]) - 1, problem: String(x[4]) }; });
  const problems = rows_('records').filter(function (x) { return Number(x[2]) === st.no; })
    .map(function (x) {
      return { date: dateStr_(x[1]), idx: Number(x[3]) - 1, problem: String(x[4]), type: String(x[5]), answers: String(x[7]),
        status: RESULT_CODE[String(x[9])] || '', mistakes: codesOf_(x[10]), sec: Number(x[11]) || 0 };
    });
  return { ok: true, student: { no: st.no, name: st.name }, history: prof.history, stats: prof.stats,
    wrongNotes: prof.wrongNotes, strokes: strokes, problems: problems };
}

// 손글씨 한 문제: 교사는 누구 것이든, 학생은 자기 것만
function strokesFor_(req) {
  let no = Number(req.no);
  if (!checkTeacher_(req.teacher)) {
    const st = checkToken_(req.session);
    if (!st) return { ok: false, error: 'unauthorized' };
    no = st.no;
  }
  const id = String(req.date) + '-' + no + '-' + (Number(req.idx) | 0);
  const row = rows_('strokes').filter(function (x) { return String(x[0]) === id; })[0];
  return row ? { ok: true, data: String(row[5]) } : { ok: false, error: 'not_found' };
}

// =====================================================================
// 6단계: 학생 관리, 학사 달력, 내려받기
// =====================================================================
function getAdmin_() {
  const students = rows_('students').filter(function (r) { return String(r[0]).trim() !== ''; }).map(function (r) {
    return { no: Number(r[0]), name: String(r[1]).trim(), pw: String(r[2]).trim().replace(/\.0$/, '').padStart(4, '0'),
      active: String(r[3]).trim().toUpperCase() !== 'N', counts: parseCounts_(r[4]) };
  }).sort(function (a, b) { return a.no - b.no; });
  const holidays = rows_('holidays').filter(function (r) { return dateStr_(r[0]); }).map(function (r) {
    return { start: dateStr_(r[0]), end: dateStr_(r[1]), name: String(r[2] || '') };
  });
  return { ok: true, students: students, settings: appSettings_(), holidays: holidays, today: today_() };
}

function saveStudents_(list) {
  if (!Array.isArray(list)) return { ok: false, error: 'bad_input' };
  const seen = {};
  const rows = [];
  for (let i = 0; i < list.length; i++) {
    const x = list[i];
    const no = Number(x.no);
    if (!(no >= 1 && no <= 99) || seen[no]) return { ok: false, error: 'bad_no', no: x.no };
    if (!/^\d{4}$/.test(String(x.pw || ''))) return { ok: false, error: 'bad_pw', no: no };
    seen[no] = true;
    rows.push([String(no), String(x.name || '').trim().slice(0, 20), String(x.pw), x.active === false ? 'N' : 'Y', formatCounts_(cleanCounts_(x.counts))]);
  }
  rows.sort(function (a, b) { return Number(a[0]) - Number(b[0]); });
  rewrite_('students', rows);
  return { ok: true };
}

function saveHolidays_(list) {
  if (!Array.isArray(list)) return { ok: false, error: 'bad_input' };
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const rows = list.filter(function (h) { return re.test(h.start); }).map(function (h) {
    return [h.start, re.test(h.end) && h.end > h.start ? h.end : '', String(h.name || '').slice(0, 30)];
  }).sort(function (a, b) { return a[0] < b[0] ? -1 : 1; });
  rewrite_('holidays', rows);
  return { ok: true, holidays: holidays_() };
}

function export_(from, to) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const inRange = function (r) { const d = dateStr_(r[1]); return (!re.test(from) || d >= from) && (!re.test(to) || d <= to); };
  const names = {};
  rows_('students').forEach(function (r) { names[Number(r[0])] = String(r[1]).trim(); });
  const withName = function (r) { const o = r.slice(1); o.splice(2, 0, names[Number(r[2])] || ''); o[0] = dateStr_(o[0]); return o; };
  const head = function (key) { const h = SHEETS[key].head.slice(1); h.splice(2, 0, '이름'); return h; };
  return {
    ok: true,
    records: [head('records')].concat(rows_('records').filter(inRange).map(withName)),
    days: [head('days')].concat(rows_('days').filter(inRange).map(withName)),
    wrong: [head('wrong')].concat(rows_('wrong').filter(inRange).map(withName)),
  };
}
