// 3단계: 격자 손글씨를 이미지로 만들어 Apps Script(→ Gemini)로 보내고 칸별 숫자를 받는다.
// 보내는 것은 격자 이미지와 줄·칸 수뿐이다. 이름·번호·문제 숫자는 보내지 않는다.
import { CONFIG } from './config.js';
import { store } from './storage.js';

export class RecognizeError extends Error {
  constructor(code, detail) { super(code); this.code = code; this.detail = detail; }
}

export const RECOGNIZE_MESSAGES = {
  off: 'AI 인식이 꺼져 있어요.',
  offline: '인터넷이 연결되어 있지 않아요.',
  limit: '오늘 AI 사용 한도를 다 썼어요.',
  timeout: 'AI가 너무 오래 걸려요.',
  default: 'AI가 풀이를 읽지 못했어요.',
};

export const isRecognizerOn = () => !!CONFIG.API_URL;

/**
 * AI용 이미지: 흰 배경, 연한 칸 선, 검은 글씨만.
 * 인쇄된 문제와 받아올림 보조 칸은 빼고, 숫자 칸 줄만 위아래로 붙여 그린다.
 */
export function renderForAI(board, { cellPx = 72, margin = 10, gap = 14 } = {}) {
  const L = board.layout, R = L.rows.length, W = L.W;
  const cv = document.createElement('canvas');
  cv.width = W * cellPx + margin * 2;
  cv.height = R * cellPx + (R - 1) * gap + margin * 2;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, cv.width, cv.height);
  L.rows.forEach((row, r) => {
    const y0 = margin + r * (cellPx + gap);
    ctx.save();
    ctx.beginPath();
    ctx.rect(margin, y0, W * cellPx, cellPx);
    ctx.clip();
    ctx.setTransform(cellPx, 0, 0, cellPx, margin - L.left * cellPx, y0 - row.y * cellPx);
    ctx.strokeStyle = '#000';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 0.075;
    for (const s of board.strokes) {
      ctx.beginPath();
      s.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      if (s.pts.length === 1) ctx.lineTo(s.pts[0][0] + 0.01, s.pts[0][1] + 0.01);
      ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = '#d4d9e0';
    ctx.lineWidth = 1;
    for (let c = 0; c < W; c++) ctx.strokeRect(margin + c * cellPx + 0.5, y0 + 0.5, cellPx - 1, cellPx - 1);
  });
  return { canvas: cv, base64: cv.toDataURL('image/png').split(',')[1], rows: R, cols: W };
}

/** AI가 왼쪽→오른쪽으로 준 줄을 앱 형식(c = 오른쪽에서부터)으로 바꾼다 */
export function toVals(aiRows, R, W) {
  const out = [];
  for (let r = 0; r < R; r++) {
    const src = (aiRows && aiRows[r]) || [];
    const row = Array(W).fill('');
    for (let i = 0; i < W; i++) {
      const v = String(src[i] ?? '').trim();
      row[W - 1 - i] = /^\d$/.test(v) ? v : v === '' ? '' : '?';
    }
    out.push(row);
  }
  return out;
}

/** AI가 읽은 값과 학생이 고친 값을 비교한 목록 (어떤 숫자를 자주 잘못 읽는지 모으기 위함) */
export function diffReadings(aiVals, finalVals) {
  const fixes = [];
  aiVals.forEach((row, r) => row.forEach((v, c) => {
    const f = finalVals[r][c];
    if (v !== f) fixes.push({ r, c, read: v, fixed: f });
  }));
  return fixes;
}

export async function recognizeBoard(board, { fetchImpl = fetch } = {}) {
  if (!CONFIG.API_URL) throw new RecognizeError('off');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new RecognizeError('offline');
  const img = renderForAI(board);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CONFIG.TIMEOUT_MS);
  let data;
  try {
    const res = await fetchImpl(CONFIG.API_URL, {
      method: 'POST',
      // text/plain이면 Apps Script에 CORS 사전 요청 없이 보낼 수 있다
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'recognize', token: CONFIG.APP_TOKEN, session: store.getSession()?.token, rows: img.rows, cols: img.cols, image: img.base64 }),
      signal: ctrl.signal,
    });
    data = await res.json();
  } catch (err) {
    throw new RecognizeError(err.name === 'AbortError' ? 'timeout' : 'network', String(err));
  } finally {
    clearTimeout(timer);
  }
  if (!data || !data.ok) throw new RecognizeError(data?.error || 'ai_failed', data?.detail);
  return toVals(data.rows, img.rows, img.cols);
}
