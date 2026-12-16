// 화면 흐름: 첫 화면 → 풀이(펜 + 키패드) → 결과
import { generateDay, TYPE_INFO } from './problems.js';
import { classify, emptyValues, MISTAKES } from './grid.js';
import { Board } from './board.js';
import { store, settings, todayStr } from './storage.js';
import { recognizeBoard, isRecognizerOn, diffReadings, RECOGNIZE_MESSAGES } from './recognizer.js';

const $ = (s) => document.querySelector(s);
const S = {
  no: null, day: null, board: null,
  phase: 'idle', // solve | reading | cells | solution | done
  source: 'manual', aiVals: null,
  answer: '', sel: null, vals: null, lastTick: 0, saveTimer: null,
};

const fmtTime = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const prob = () => S.day.problems[S.day.idx];
const res = () => S.day.results[S.day.idx];

function show(id) {
  for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== id;
  const inDay = id !== 'screen-start';
  $('#top-info').hidden = !inDay;
  $('#btn-home').hidden = !inDay;
}

function saveSoon() {
  clearTimeout(S.saveTimer);
  S.saveTimer = setTimeout(() => S.day && store.saveDay(S.day), 300);
}
function saveNow() { clearTimeout(S.saveTimer); if (S.day) store.saveDay(S.day); }

let toastTimer;
function toast(text, kind = 'ok') {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'toast ' + kind;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1100);
}

function feedback(html, kind = '') {
  const f = $('#feedback');
  f.className = 'feedback ' + kind;
  f.innerHTML = html;
}

// ---------- 첫 화면 ----------
function showStart() {
  S.phase = 'idle';
  S.readToken = null;
  S.board?.destroy();
  S.board = null;
  S.day = null;
  show('screen-start');
  const d = new Date();
  $('#start-date').textContent = `${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일`;
  const last = store.lastStudent();
  if (last) $('#student-no').value = last;
  updateStartMsg();
}

function updateStartMsg() {
  const no = parseInt($('#student-no').value, 10);
  const btn = $('#btn-start');
  if (!no) { $('#start-msg').textContent = ''; btn.textContent = '시작하기'; return; }
  const day = store.getDay(no, todayStr());
  if (day?.finished) { $('#start-msg').textContent = '오늘 문제를 다 풀었어요!'; btn.textContent = '오늘 결과 보기'; }
  else if (day) { $('#start-msg').textContent = `${day.idx + 1}번 문제부터 이어서 풀어요.`; btn.textContent = '이어서 풀기'; }
  else { $('#start-msg').textContent = ''; btn.textContent = '시작하기'; }
}

function start() {
  const no = parseInt($('#student-no').value, 10);
  if (!no || no < 1) { $('#start-msg').textContent = '번호를 넣어 주세요.'; return; }
  store.setLastStudent(no);
  S.no = no;
  const date = todayStr();
  let day = store.getDay(no, date);
  if (!day) {
    const problems = generateDay({
      date, studentNo: no, counts: settings.countsFor(no), recentKeys: store.recentKeys(no, date, 7),
    });
    day = {
      date, studentNo: no, problems, idx: 0, elapsedMs: 0, finished: false,
      results: problems.map(() => ({ status: null, attempts: [], mistakes: [], ms: 0 })),
      strokes: {}, cells: {},
    };
    store.recordIssued(no, date, problems.map((p) => p.key));
    store.saveDay(day);
  }
  S.day = day;
  $('#top-student').textContent = `${no}번`;
  if (day.finished) showResult();
  else { show('screen-solve'); showProblem(); }
}

// ---------- 풀이 화면 ----------
function showProblem() {
  const p = prob(), i = S.day.idx;
  S.readToken = null;
  S.board?.destroy();
  S.board = new Board($('#board-host'), p, {
    strokes: S.day.strokes[i] || [],
    penOnly: settings.all().penOnly,
    onChange: (strokes) => { S.day.strokes[i] = strokes; saveSoon(); },
  });
  S.board.setTool(document.querySelector('.tool[data-tool].active')?.dataset.tool || 'pen');
  S.answer = '';
  S.vals = null;
  $('#type-label').textContent = (p.review ? '복습 · ' : '') + TYPE_INFO[p.type].label;
  updateTop();
  const n = res().attempts.length;
  setPhase('solve');
  feedback(n ? `다시 풀어 봐요 (${n}/${settings.all().maxAttempts}번 틀렸어요)` : '칸에 펜으로 풀고, 답을 키패드로 넣어요.');
}

function updateTop() {
  $('#top-progress').textContent = `${Math.min(S.day.idx + 1, S.day.problems.length)} / ${S.day.problems.length}`;
  $('#top-timer').textContent = fmtTime(S.day.elapsedMs);
}

function setPhase(phase) {
  S.phase = phase;
  renderAnswer();
  renderSideActions();
  $('.toolbar').classList.toggle('disabled', phase !== 'solve');
  $('#screen-solve').classList.toggle('busy', phase === 'reading');
}

function renderAnswer() {
  const box = $('#answer-box');
  const label = $('#answer-label');
  if (S.phase === 'cells') {
    label.textContent = '고른 칸';
    const v = S.sel ? S.vals[S.sel.r][S.sel.c] : '';
    box.textContent = v || ' ';
    box.classList.add('cellmode');
  } else {
    label.textContent = '답';
    box.textContent = S.answer || ' ';
    box.classList.remove('cellmode');
  }
  const ok = $('#key-ok');
  const off = S.phase === 'solution' || S.phase === 'reading';
  if (ok) ok.disabled = off || (S.phase === 'solve' && !S.answer);
  for (const k of document.querySelectorAll('#keypad button')) {
    if (k.id !== 'key-ok') k.disabled = off;
  }
}

function renderSideActions() {
  const box = $('#side-actions');
  box.innerHTML = '';
  const add = (text, cls, fn) => {
    const b = document.createElement('button');
    b.className = 'btn ' + cls;
    b.textContent = text;
    b.addEventListener('click', fn);
    box.append(b);
  };
  if (S.phase === 'reading') {
    add('기다리지 않고 직접 넣기', 'ghost', () => { S.readToken = null; enterManual('직접 넣기로 바꿨어요.'); });
  } else if (S.phase === 'cells') {
    add('칸 확인하기', 'primary', checkCells);
    add('건너뛰고 다시 풀기', 'ghost', skipCells);
  } else if (S.phase === 'solution') {
    add(S.day.idx + 1 >= S.day.problems.length ? '결과 보기 →' : '다음 문제 →', 'primary', nextProblem);
  }
}

function buildKeypad() {
  const kp = $('#keypad');
  const keys = ['7', '8', '9', '4', '5', '6', '1', '2', '3', 'del', '0', 'ok'];
  for (const k of keys) {
    const b = document.createElement('button');
    b.type = 'button';
    if (k === 'del') { b.textContent = '지우기'; b.className = 'key fn'; }
    else if (k === 'ok') { b.textContent = '확인'; b.className = 'key ok'; b.id = 'key-ok'; }
    else { b.textContent = k; b.className = 'key'; }
    b.addEventListener('click', () => press(k));
    kp.append(b);
  }
}

function press(k) {
  if (S.phase === 'solve') {
    if (k === 'del') S.answer = S.answer.slice(0, -1);
    else if (k === 'ok') { if (S.answer) submitAnswer(); return; }
    else if (S.answer.length < 7) S.answer = (S.answer + k).replace(/^0+(?=\d)/, '');
    renderAnswer();
  } else if (S.phase === 'cells') {
    if (k === 'ok') { checkCells(); return; }
    if (!S.sel) return;
    if (k === 'del') S.vals[S.sel.r][S.sel.c] = '';
    else { S.vals[S.sel.r][S.sel.c] = k; advanceSel(); }
    S.board.updateEntry(S.sel);
    renderAnswer();
  }
}

function onKey(e) {
  if (!$('#screen-solve').hidden && $('#modal').hidden) {
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
    else if (e.key === 'Enter') press('ok');
    else return;
    e.preventDefault();
  } else if (!$('#screen-start').hidden && e.key === 'Enter') start();
}

function submitAnswer() {
  const p = prob(), r = res();
  const maxA = settings.all().maxAttempts;
  r.attempts.push({ answer: S.answer, at: Date.now() });
  S.board.clearMarks();
  S.board.setReadings(null);
  if (Number(S.answer) === p.a * p.b) {
    r.status = r.attempts.length === 1 ? 'correct' : 'fixed';
    saveNow();
    toast(r.status === 'correct' ? '정답! ⭕' : '고쳐서 맞혔어요! 👍');
    setPhase('done');
    setTimeout(nextProblem, 750);
    return;
  }
  const n = r.attempts.length;
  S.answer = '';
  if (n >= maxA) { failProblem(); return; }
  saveNow();
  if (!S.board.hasInkInGrid()) {
    setPhase('solve');
    feedback(`답이 틀렸어요 (${n}/${maxA}). <b>풀이를 칸에 써 주세요.</b> 그러면 어느 칸이 틀렸는지 알려 줄게요.`, 'warn');
    return;
  }
  enterCells(n, maxA);
}

// ---------- 2·3단계: 칸별 숫자 읽기(AI 또는 직접 입력) → 틀린 칸 표시 ----------
function aiAvailable() {
  return isRecognizerOn() && settings.all().aiEnabled && !store.isOcrBlocked(todayStr());
}

async function enterCells(n, maxA) {
  S.lastWrong = { n, maxA };
  if (!aiAvailable()) { enterManual(); return; }
  const i = S.day.idx;
  const token = (S.readToken = {});
  setPhase('reading');
  S.board.setLocked(true);
  feedback(`답이 틀렸어요 (${n}/${maxA}). <b>AI가 풀이 칸을 읽고 있어요…</b> <span class="spinner"></span>`, 'warn');
  try {
    const vals = await recognizeBoard(S.board);
    if (S.readToken !== token || S.day?.idx !== i) return; // 기다리는 동안 다른 데로 갔음
    store.recordOcr({ date: todayStr(), ok: true });
    S.source = 'ai';
    S.aiVals = vals.map((row) => [...row]);
    const unknown = firstUnknown(vals);
    openEntry(vals, unknown);
    feedback(`AI가 읽은 숫자를 칸 위에 <b>보라색</b>으로 적었어요. 잘못 읽은 칸이 있으면 <b>눌러서 고쳐</b> 주세요.`
      + (unknown ? ' <b>?</b> 칸은 읽지 못한 칸이에요.' : ' 다 맞으면 <b>칸 확인하기</b>를 눌러요.'), 'warn');
  } catch (err) {
    if (S.readToken !== token || S.day?.idx !== i) return;
    store.recordOcr({ date: todayStr(), ok: false });
    if (err.code === 'limit') store.blockOcr(todayStr());
    enterManual(RECOGNIZE_MESSAGES[err.code] || RECOGNIZE_MESSAGES.default);
  }
}

function enterManual(reason = '') {
  const i = S.day.idx;
  const { n, maxA } = S.lastWrong;
  S.source = 'manual';
  S.aiVals = null;
  const vals = S.day.cells[i] ? S.day.cells[i].map((row) => [...row]) : emptyValues(S.board.model);
  openEntry(vals, { r: 0, c: 0 });
  feedback(`${reason ? reason + ' ' : ''}답이 틀렸어요 (${n}/${maxA}). 칸에 쓴 숫자를 <b>칸을 누르고 키패드로</b> 똑같이 넣어 주세요. 빈 칸은 그대로 두면 돼요.`, 'warn');
}

function openEntry(vals, sel) {
  S.vals = vals;
  S.sel = sel;
  S.board.showEntry(S.vals, S.sel, (r, c) => { S.sel = { r, c }; S.board.updateEntry(S.sel); renderAnswer(); });
  setPhase('cells');
}

function firstUnknown(vals) {
  for (let r = 0; r < vals.length; r++) {
    const c = vals[r].indexOf('?');
    if (c >= 0) return { r, c };
  }
  return null;
}

function advanceSel() {
  const W = S.board.model.W, R = S.board.model.rows.length;
  let { r, c } = S.sel;
  c++;
  if (c >= W) { c = 0; r = (r + 1) % R; }
  S.sel = { r, c };
}

function checkCells() {
  const i = S.day.idx, r = res();
  const unknown = firstUnknown(S.vals);
  if (unknown) {
    S.sel = unknown;
    S.board.updateEntry(S.sel);
    renderAnswer();
    feedback('<b>?</b> 칸에 쓴 숫자를 넣어 주세요. 비어 있는 칸이면 <b>지우기</b>를 눌러요.', 'warn');
    return;
  }
  if (S.source === 'ai' && S.aiVals) {
    const fixes = diffReadings(S.aiVals, S.vals);
    const cells = S.vals.length * S.vals[0].length;
    store.recordOcr({ date: todayStr(), ok: true, cells, fixes, countCall: false });
    (r.ocr ||= []).push({ fixes: fixes.length, cells });
    S.aiVals = null;
  }
  S.day.cells[i] = S.vals.map((row) => [...row]);
  const result = classify(S.board.model, S.vals);
  r.mistakes.push(result.type);
  saveNow();
  S.board.hideEntry();
  S.board.setReadings(S.vals);
  S.board.setMarks(result.wrong);
  setPhase('solve');
  const n = r.attempts.length;
  const m = MISTAKES[result.type];
  let html = result.wrong.length
    ? `빨간 칸이 틀렸어요. <b>${m.msg}</b>`
    : `<b>${m.msg}</b>`;
  if (n >= 2 && result.type !== 'transcribe') html += `<div class="hint">💡 힌트: ${result.hint}</div>`;
  html += '<div class="muted small">고쳐 쓰고 답을 다시 넣어요.</div>';
  feedback(html, result.wrong.length ? 'bad' : 'warn');
}

function skipCells() {
  S.readToken = null;
  S.board.hideEntry();
  setPhase('solve');
  feedback('풀이를 다시 확인하고 답을 넣어요.', 'warn');
}

function failProblem() {
  const p = prob(), r = res(), i = S.day.idx;
  r.status = 'failed';
  store.addWrongNote(S.no, {
    date: S.day.date, a: p.a, b: p.b, type: p.type, key: p.key,
    answers: r.attempts.map((x) => x.answer), mistakes: r.mistakes,
    strokes: S.day.strokes[i] || [], resolved: false,
  });
  saveNow();
  S.board.clearMarks();
  S.board.setReadings(null);
  S.board.showSolution(true);
  setPhase('solution');
  feedback(`정답은 <b>${(p.a * p.b).toLocaleString('ko-KR')}</b>이에요. 초록색 정답 풀이를 보고 다음 문제로 가요. (오답 노트에 저장했어요)`, 'info');
}

function nextProblem() {
  if (S.phase === 'idle') return;
  S.day.idx++;
  saveNow();
  if (S.day.idx >= S.day.problems.length) finishDay();
  else showProblem();
}

function finishDay() {
  const d = S.day;
  d.finished = true;
  const score = d.results.filter((r) => r.status === 'correct').length;
  const prevBest = Object.values(store.getSummaries(S.no))
    .filter((s) => s.date !== d.date).reduce((m, s) => Math.min(m, s.ms), Infinity);
  d.newRecord = prevBest !== Infinity && d.elapsedMs < prevBest;
  store.saveSummary(S.no, d.date, {
    date: d.date, score, total: d.problems.length, ms: d.elapsedMs,
    fixed: d.results.filter((r) => r.status === 'fixed').length,
    failed: d.results.filter((r) => r.status === 'failed').length,
  });
  saveNow();
  showResult();
}

// ---------- 결과 화면 ----------
function showResult() {
  S.phase = 'idle';
  S.board?.destroy();
  S.board = null;
  const d = S.day;
  $('#toast').hidden = true;
  show('screen-result');
  updateTop();
  const count = (st) => d.results.filter((r) => r.status === st).length;
  $('#res-score').textContent = count('correct');
  $('#res-total').textContent = d.problems.length;
  $('#res-fixed').textContent = count('fixed');
  $('#res-failed').textContent = count('failed');
  $('#res-time').textContent = fmtTime(d.elapsedMs);
  const best = Object.values(store.getSummaries(S.no)).reduce((m, s) => Math.min(m, s.ms), Infinity);
  $('#res-best').textContent = best === Infinity ? '-' : fmtTime(best);
  $('#res-record').hidden = !d.newRecord;

  const tally = {};
  d.results.forEach((r) => r.mistakes.forEach((m) => { tally[m] = (tally[m] || 0) + 1; }));
  const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
  $('#res-mistake').textContent = top
    ? `오늘 가장 많이 한 실수: ${MISTAKES[top[0]].label} (${top[1]}번)`
    : (count('correct') === d.problems.length ? '오늘은 실수 없이 다 맞혔어요! 🌟' : '');

  const grid = $('#res-grid');
  grid.innerHTML = '';
  d.problems.forEach((p, i) => {
    const st = d.results[i].status;
    const b = document.createElement('button');
    b.className = 'res-cell ' + (st || 'none');
    b.innerHTML = `<span class="num">${i + 1}</span><span class="sym">${st === 'correct' ? '○' : st === 'fixed' ? '△' : '×'}</span><span class="q">${p.a}×${p.b}</span>`;
    b.addEventListener('click', () => openReview(i));
    grid.append(b);
  });
}

function openReview(i) {
  const d = S.day, p = d.problems[i], r = d.results[i];
  $('#modal').hidden = false;
  $('#modal-title').textContent = `${i + 1}번  ${p.a} × ${p.b} = ${(p.a * p.b).toLocaleString('ko-KR')}`;
  const label = { correct: '처음에 맞힘', fixed: '고쳐서 맞힘', failed: '오답 노트로' }[r.status] || '';
  $('#modal-info').textContent = `${label}${r.attempts.length ? ` · 입력한 답: ${r.attempts.map((x) => x.answer).join(', ')}` : ''}`;
  const board = new Board($('#modal-board'), p, { strokes: d.strokes[i] || [], readOnly: true, maxUnit: 70 });
  const solBtn = $('#modal-sol');
  let on = false;
  solBtn.textContent = '정답 풀이 보기';
  solBtn.onclick = () => {
    on = !on;
    if (on) board.showSolution(false); else board.hideSolution();
    solBtn.textContent = on ? '정답 풀이 숨기기' : '정답 풀이 보기';
  };
  $('#modal-close').onclick = () => { board.destroy(); $('#modal').hidden = true; };
}

// ---------- 타이머 ----------
function tick() {
  const now = Date.now();
  const dt = Math.min(now - (S.lastTick || now), 5000);
  S.lastTick = now;
  if (!S.day || S.day.finished || $('#screen-solve').hidden || document.hidden) return;
  if (!['solve', 'reading', 'cells', 'solution'].includes(S.phase)) return;
  S.day.elapsedMs += dt;
  res().ms += dt;
  updateTop();
  if (now % 5000 < 1000) saveSoon();
}

// ---------- 도구 ----------
function bindTools() {
  for (const b of document.querySelectorAll('.tool[data-tool]')) {
    b.addEventListener('click', () => {
      document.querySelectorAll('.tool[data-tool]').forEach((x) => x.classList.toggle('active', x === b));
      S.board?.setTool(b.dataset.tool);
    });
  }
  $('#btn-undo').addEventListener('click', () => S.board?.undo());
  $('#btn-clear').addEventListener('click', () => S.board?.clearAll());
  const po = $('#btn-penonly');
  const renderPO = () => {
    const on = settings.all().penOnly;
    po.classList.toggle('active', on);
    po.textContent = on ? '🖊️ 펜 전용' : '☝️ 손가락 모드';
  };
  po.addEventListener('click', () => {
    settings.save({ penOnly: !settings.all().penOnly });
    S.board?.setPenOnly(settings.all().penOnly);
    renderPO();
  });
  renderPO();
}

function init() {
  buildKeypad();
  bindTools();
  $('#btn-start').addEventListener('click', start);
  $('#student-no').addEventListener('input', updateStartMsg);
  $('#btn-home').addEventListener('click', () => { saveNow(); showStart(); });
  $('#btn-result-home').addEventListener('click', showStart);
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => S.board?.fit());
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  setInterval(tick, 1000);
  showStart();
}

init();
