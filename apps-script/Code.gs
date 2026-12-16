/**
 * 매일 곱셈 20 — Apps Script 웹앱 (3단계: 손글씨 인식)
 *
 * 화면(GitHub Pages)이 격자 이미지를 보내면 Gemini로 칸별 숫자를 읽어 돌려준다.
 * Gemini API 키는 여기 "스크립트 속성"에만 두고 화면 코드에는 넣지 않는다.
 * 학생 이름·번호는 받지도, Gemini에 보내지도 않는다.
 *
 * 스크립트 속성 (프로젝트 설정 → 스크립트 속성)
 *   GEMINI_API_KEY        (필수) Google AI Studio에서 만든 키
 *   GEMINI_MODEL          (선택) 기본 gemini-3-flash-preview
 *   GEMINI_FALLBACK_MODEL (선택) 기본 gemini-3.1-flash-lite. 첫 모델이 실패하면 사용. 'none'이면 쓰지 않음
 *   DAILY_LIMIT           (선택) 하루 최대 인식 횟수. 기본 150
 *   APP_TOKEN             (선택) 화면 config.js의 APP_TOKEN과 같아야 호출 가능
 */

const DEFAULTS = {
  GEMINI_MODEL: 'gemini-3-flash-preview',
  GEMINI_FALLBACK_MODEL: 'gemini-3.1-flash-lite',
  DAILY_LIMIT: '150',
};
const MAX_IMAGE_CHARS = 400000; // base64 약 300KB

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
    const token = prop_('APP_TOKEN');
    if (token && req.token !== token) return json_({ ok: false, error: 'unauthorized' });
    if (req.action === 'recognize') return json_(recognize_(req));
    if (req.action === 'ping') return json_({ ok: true, usedToday: usedToday_(), limit: Number(prop_('DAILY_LIMIT')) });
    return json_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    return json_({ ok: false, error: 'server', detail: String(err).slice(0, 300) });
  }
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

function callGemini_(model, key, req, useSchema) {
  const generationConfig = { temperature: 0, responseMimeType: 'application/json' };
  if (useSchema) generationConfig.responseJsonSchema = responseSchema_(req.rows, req.cols);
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
      let r = callGemini_(models[i], key, clean, true);
      // 스키마 형식을 모르는 모델이면 스키마 없이 한 번 더
      if (!r.ok && r.code === 400) r = callGemini_(models[i], key, clean, false);
      if (r.ok) return { ok: true, rows: r.rows, model: models[i] };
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
