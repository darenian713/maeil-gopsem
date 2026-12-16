// Apps Script 웹앱 호출. text/plain으로 보내면 CORS 사전 요청이 없다.
import { CONFIG } from './config.js';

export const isServerOn = () => !!CONFIG.API_URL;

export class ApiError extends Error {
  constructor(code, detail) { super(code); this.code = code; this.detail = detail; }
}

export async function api(action, payload = {}, { timeoutMs = 20000, fetchImpl = fetch } = {}) {
  if (!CONFIG.API_URL) throw new ApiError('off');
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError('offline');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let data;
  try {
    const res = await fetchImpl(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, ...payload }),
      signal: ctrl.signal,
    });
    data = await res.json();
  } catch (err) {
    throw new ApiError(err.name === 'AbortError' ? 'timeout' : 'network', String(err));
  } finally {
    clearTimeout(timer);
  }
  if (!data || !data.ok) throw new ApiError(data?.error || 'server', data);
  return data;
}
