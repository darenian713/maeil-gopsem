// 손글씨 인식 시험: 바르게 쓴 정답 풀이를 AI가 얼마나 정확히 읽는지 칸별로 잰다.
// 학생이 정답을 그대로 썼다는 전제이므로, 정답과 다르게 읽힌 칸 = AI가 잘못 읽은 칸이다.
import { Board } from './board.js';
import { expectedAt } from './grid.js';
import { makeProblem } from './problems.js';
import { mulberry32 } from './rng.js';
import { renderForAI, recognizeBoard, isRecognizerOn, RECOGNIZE_MESSAGES } from './recognizer.js';

const $ = (s) => document.querySelector(s);
const KEY = 'mg:ocrtest';
const load = () => JSON.parse(localStorage.getItem(KEY) || '{"runs":[]}');
const save = (d) => localStorage.setItem(KEY, JSON.stringify(d));
const rng = mulberry32(Date.now() >>> 0);
let board = null, penOnly = true;

function newProblem() {
  const p = makeProblem(rng, $('#type-select').value, { used: new Set(), recent: new Set(), zeroLeft: 0 });
  board?.destroy();
  board = new Board($('#board-host'), p, { penOnly });
  board.setTool(document.querySelector('.tool[data-tool].active').dataset.tool);
  $('#this-result').textContent = '아직 없음';
  $('#feedback').innerHTML = `<b>${p.a} × ${p.b}</b>의 정답 풀이를 칸에 바르게 써 주세요. 다 쓰면 <b>인식해 보기</b>를 눌러요.`;
}

// 읽은 값이 정답 칸으로 받아들여지는지. 0을 쓰든 비우든 맞는 칸은 둘 다 맞음
function score(vals) {
  const m = board.model, misses = [];
  let total = 0;
  m.rows.forEach((row, r) => {
    for (let c = 0; c < m.W; c++) {
      const exp = expectedAt(row, c);
      total++;
      if (!exp.accept.includes(vals[r][c])) misses.push({ r, c, expected: exp.show || '빈칸', read: vals[r][c] || '빈칸' });
    }
  });
  return { total, misses };
}

async function run() {
  if (!board.hasInkInGrid()) { $('#feedback').textContent = '먼저 칸에 풀이를 써 주세요.'; return; }
  $('#ai-image').src = renderForAI(board).canvas.toDataURL();
  if (!isRecognizerOn()) {
    $('#feedback').innerHTML = 'AI 주소(js/config.js의 API_URL)가 아직 없어요. 오른쪽에서 AI에 보낼 이미지만 확인할 수 있어요.';
    return;
  }
  $('#btn-run').disabled = true;
  $('#feedback').innerHTML = 'AI가 읽고 있어요… <span class="spinner"></span>';
  const t0 = performance.now();
  try {
    const vals = await recognizeBoard(board);
    const ms = Math.round(performance.now() - t0);
    const { total, misses } = score(vals);
    board.setReadings(vals);
    board.setMarks(misses);
    const d = load();
    d.runs.push({ at: new Date().toISOString(), a: board.problem.a, b: board.problem.b, total, misses, ms });
    save(d);
    $('#this-result').innerHTML = `${total}칸 중 <b>${total - misses.length}칸</b> 맞게 읽음 · ${(ms / 1000).toFixed(1)}초`
      + (misses.length ? '<br>' + misses.map((x) => `${x.expected} → ${x.read}`).join(', ') : '');
    $('#feedback').innerHTML = misses.length
      ? '빨간 칸을 AI가 잘못 읽었어요. 보라색 숫자가 AI가 읽은 값이에요.'
      : 'AI가 모든 칸을 맞게 읽었어요! 🎉';
    renderStats();
  } catch (err) {
    $('#feedback').textContent = (RECOGNIZE_MESSAGES[err.code] || RECOGNIZE_MESSAGES.default) + ` (${err.code})`;
  } finally {
    $('#btn-run').disabled = false;
  }
}

function renderStats() {
  const { runs } = load();
  const total = runs.reduce((s, r) => s + r.total, 0);
  const miss = runs.reduce((s, r) => s + r.misses.length, 0);
  $('#acc').textContent = total ? `${(((total - miss) / total) * 100).toFixed(1)}%` : '-';
  $('#acc-detail').textContent = total
    ? `${runs.length}문제 · ${total}칸 중 ${miss}칸 잘못 읽음 · 평균 ${(runs.reduce((s, r) => s + (r.ms || 0), 0) / runs.length / 1000).toFixed(1)}초`
    : '';
  const conf = {};
  runs.forEach((r) => r.misses.forEach((x) => { const k = `${x.expected} → ${x.read}`; conf[k] = (conf[k] || 0) + 1; }));
  const rows = Object.entries(conf).sort((a, b) => b[1] - a[1]).slice(0, 10);
  $('#conf-table').innerHTML = rows.length
    ? '<tr><th>쓴 숫자 → 읽은 값</th><th>횟수</th></tr>' + rows.map(([k, n]) => `<tr><td>${k}</td><td>${n}</td></tr>`).join('')
    : '';
  const st = JSON.parse(localStorage.getItem('mg:ocr') || 'null');
  $('#real-stats').innerHTML = st
    ? `AI 호출 ${st.calls}번 (실패 ${st.fails}번) · 확인한 ${st.cells}칸 중 학생이 고친 칸 ${st.fixes}칸<br>`
      + Object.entries(st.confusions).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} (${n})`).join(', ')
    : '아직 없음';
}

function init() {
  $('#api-state').textContent = isRecognizerOn() ? 'AI 연결됨' : 'AI 주소 없음';
  for (const b of document.querySelectorAll('.tool[data-tool]')) {
    b.addEventListener('click', () => {
      document.querySelectorAll('.tool[data-tool]').forEach((x) => x.classList.toggle('active', x === b));
      board.setTool(b.dataset.tool);
    });
  }
  $('#btn-undo').onclick = () => board.undo();
  $('#btn-clear').onclick = () => { board.clearAll(); board.clearMarks(); board.setReadings(null); };
  $('#btn-penonly').onclick = (e) => {
    penOnly = !penOnly;
    board.setPenOnly(penOnly);
    e.target.classList.toggle('active', penOnly);
    e.target.textContent = penOnly ? '🖊️ 펜 전용' : '☝️ 손가락 모드';
  };
  $('#type-select').onchange = newProblem;
  $('#btn-next').onclick = newProblem;
  $('#btn-run').onclick = run;
  $('#btn-reset').onclick = () => { if (confirm('누적 결과를 지울까요?')) { save({ runs: [] }); renderStats(); } };
  $('#btn-export').onclick = () => {
    const blob = new Blob([JSON.stringify({ test: load(), real: JSON.parse(localStorage.getItem('mg:ocr') || 'null') }, null, 2)], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `인식시험-${new Date().toISOString().slice(0, 10)}.json` });
    a.click();
  };
  window.addEventListener('resize', () => board?.fit());
  newProblem();
  renderStats();
}
init();
