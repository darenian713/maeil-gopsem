// 6단계: 교사 화면 (반 현황, 학생 한 명 보기, 학생 관리, 문제 설정, 학사 달력, 내려받기)
import { api, isServerOn } from './api.js';
import { Board } from './board.js';
import { barChart } from './chart.js';
import { downloadCsv } from './csv.js';
import { decodeStrokes, decodeCells } from './strokes.js';
import { monthGrid, isSchoolDay, shiftDate, fmtDate } from './calendar.js';
import { MISTAKES } from './grid.js';
import { TYPE_INFO, TYPE_ORDER, DEFAULT_COUNTS } from './problems.js';
import { totalStats } from './learning.js';

const $ = (s) => document.querySelector(s);
const KEY = 'mg:teacher';
const T = { token: null, admin: null, detail: null, holidays: [], hcMonth: null };
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmtTime = (ms) => { const s = Math.round(ms / 1000); return `${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초`; };
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;

async function call(action, payload = {}) {
  try {
    return await api(action, { teacher: T.token, ...payload });
  } catch (err) {
    if (err.code === 'unauthorized') { logout('다시 로그인해 주세요 (12시간이 지나면 다시 로그인해요).'); }
    throw err;
  }
}

// ---------- 로그인 ----------
async function login() {
  const pw = $('#t-pw').value;
  if (!pw) return;
  $('#t-login-msg').textContent = '확인하고 있어요…';
  try {
    const { token } = await api('teacherLogin', { pw });
    T.token = token;
    localStorage.setItem(KEY, token);
    $('#t-pw').value = '';
    enter();
  } catch (err) {
    $('#t-login-msg').textContent = {
      wrong: `비밀번호가 틀렸어요.${err.detail?.left != null ? ` (${err.detail.left}번 더 틀리면 10분 잠겨요)` : ''}`,
      locked: '여러 번 틀려서 10분 동안 잠겼어요.',
      no_teacher_pw: 'Apps Script 스크립트 속성에 TEACHER_PASSWORD를 먼저 넣어 주세요.',
    }[err.code] || '서버에 연결하지 못했어요.';
  }
}

function logout(msg = '') {
  T.token = null;
  localStorage.removeItem(KEY);
  showScreen('t-login');
  $('#t-tabs').hidden = true;
  $('#t-logout').hidden = true;
  $('#t-login-msg').textContent = msg;
}

function enter() {
  $('#t-tabs').hidden = false;
  $('#t-logout').hidden = false;
  openTab('today');
}

function showScreen(id) {
  for (const m of document.querySelectorAll('main.screen')) m.hidden = m.id !== id;
}

function openTab(tab) {
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  showScreen('tab-' + tab);
  ({ today: loadToday, students: loadAdmin, settings: loadAdmin, calendar: loadAdmin, export: () => {} })[tab]?.(tab);
}

// ---------- 반 현황 ----------
async function loadToday() {
  $('#s-cards').innerHTML = '<p class="muted">불러오는 중…</p>';
  let d;
  try { d = await call('dashboard'); } catch { $('#s-cards').innerHTML = '<p class="muted">불러오지 못했어요.</p>'; return; }
  const [y, m, dd] = d.today.split('-').map(Number);
  $('#today-title').textContent = `${m}월 ${dd}일 현황${d.schoolDay ? '' : ' (쉬는 날)'}`;
  const active = d.students.filter((s) => s.active);
  const done = active.filter((s) => s.today.done);
  const avg = done.length ? (done.reduce((a, s) => a + s.today.score, 0) / done.length).toFixed(1) : '-';
  $('#today-summary').innerHTML = `
    <div><b>${done.length} / ${active.length}명</b><span>오늘 다 푼 학생</span></div>
    <div><b>${avg}</b><span>평균 점수 (20점)</span></div>
    <div><b>${active.filter((s) => s.openNotes).length}명</b><span>못 푼 오답이 있는 학생</span></div>`;

  const cards = $('#s-cards');
  cards.innerHTML = '';
  for (const s of d.students) {
    const c = document.createElement('button');
    c.className = 's-card' + (s.today.done ? ' done' : '') + (s.active ? '' : ' inactive');
    const status = !s.active ? '사용 안 함'
      : s.today.done ? `✔ ${s.today.score} / ${s.today.total}점 · ${fmtTime(s.today.ms)}`
      : s.today.solved ? `풀고 있음 (${s.today.solved}문제)` : '아직 안 함';
    c.innerHTML = `
      <span class="s-no">${s.no}번</span>
      <span class="s-name">${esc(s.name)}</span>
      <span class="s-status">${status}</span>
      <span class="s-meta">🔥 연속 ${s.streak}일${s.openNotes ? ` · 📒 ${s.openNotes}` : ''}</span>
      <span class="s-mist">${s.topMistake ? MISTAKES[s.topMistake].label : '실수 기록 없음'}</span>`;
    c.addEventListener('click', () => openDetail(s.no));
    cards.append(c);
  }
  mistakeBars($('#class-mistakes'), d.classMistakes);
}

function mistakeBars(host, counts) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) { host.innerHTML = '<p class="muted">아직 기록이 없어요.</p>'; return; }
  const max = Math.max(...Object.values(counts));
  host.innerHTML = Object.keys(MISTAKES).map((k) => {
    const n = counts[k] || 0;
    return `<div class="rate-row"><span class="rate-name">${MISTAKES[k].label}</span>
      <span class="rate-track"><span class="rate-bar" style="width:${(n / max) * 100}%"></span></span>
      <span class="rate-val">${n}번 <small>(${Math.round((n / total) * 100)}%)</small></span></div>`;
  }).join('');
}

// ---------- 학생 한 명 ----------
async function openDetail(no) {
  showScreen('tab-detail');
  $('#d-title').textContent = `${no}번 불러오는 중…`;
  let d;
  try { d = await call('studentDetail', { no }); } catch { $('#d-title').textContent = '불러오지 못했어요'; return; }
  T.detail = d;
  $('#d-title').textContent = `${d.student.no}번 ${d.student.name}`;
  renderDetailCharts();

  const tot = totalStats(d.stats || {});
  $('#d-types').innerHTML = TYPE_ORDER.map((t) => {
    const v = tot.types[t];
    const pct = v?.n ? Math.round((v.ok / v.n) * 100) : null;
    return `<div class="rate-row"><span class="rate-name">${TYPE_INFO[t].label}</span>
      <span class="rate-track"><span class="rate-bar" style="width:${pct ?? 0}%"></span></span>
      <span class="rate-val">${pct == null ? '-' : `${pct}% <small>(${v.n}문제)</small>`}</span></div>`;
  }).join('');
  mistakeBars($('#d-mistakes'), tot.mistakes);

  const notes = [...d.wrongNotes].reverse();
  $('#d-notes').innerHTML = notes.length ? `<table class="t-table"><tr><th>날짜</th><th>문제</th><th>입력한 답</th><th>실수</th><th>상태</th><th></th></tr>${
    notes.map((n, i) => `<tr><td>${md(n.date)}</td><td>${n.a} × ${n.b}</td><td>${esc(n.answers.join(', '))}</td>
      <td>${n.mistakes.map((m) => MISTAKES[m]?.label).filter(Boolean).join(', ')}</td>
      <td>${n.resolved ? `✔ 해결 ${n.resolvedDate ? md(n.resolvedDate) : ''}` : `복습 ${n.reviews}번`}</td>
      <td><button class="btn small" data-note="${i}">풀이</button></td></tr>`).join('')}</table>` : '<p class="muted">오답 노트가 비어 있어요.</p>';
  $('#d-notes').querySelectorAll('[data-note]').forEach((b) => b.addEventListener('click', () => {
    const n = notes[b.dataset.note];
    showStrokes(no, n.date, n.idx, n.a, n.b, `${md(n.date)} · 입력한 답 ${n.answers.join(', ')}`);
  }));

  const dates = [...new Set(d.problems.map((p) => p.date))].sort().reverse();
  $('#d-date').innerHTML = dates.map((x) => `<option value="${x}">${x}</option>`).join('');
  renderProblems();
}

function renderDetailCharts() {
  const d = T.detail;
  const today = d.history.reduce((m, h) => (h.date > m ? h.date : m), fmtDate(new Date()));
  const by = Object.fromEntries(d.history.map((h) => [h.date, h]));
  const days = Array.from({ length: 30 }, (_, i) => shiftDate(today, i - 29));
  barChart($('#d-score'), days.map((x) => ({
    label: md(x), value: by[x] ? by[x].score : null, tip: by[x] ? `${md(x)} · ${by[x].score} / ${by[x].total}점` : `${md(x)} · 안 한 날`,
  })), { max: 20, ticks: [0, 10, 20], unit: '점', name: '점수', title: '최근 30일' });
  const mins = days.map((x) => (by[x] ? Math.round(by[x].ms / 6000) / 10 : null));
  const top = Math.ceil(Math.max(10, ...mins.filter((v) => v != null)) / 10) * 10;
  barChart($('#d-time'), days.map((x, i) => ({
    label: md(x), value: mins[i], tip: by[x] ? `${md(x)} · ${fmtTime(by[x].ms)}` : `${md(x)} · 안 한 날`,
  })), { max: top, ticks: [0, top / 2, top], unit: '분', name: '걸린 시간(분)', title: '최근 30일' });
}

function renderProblems() {
  const d = T.detail, date = $('#d-date').value;
  const withStrokes = new Set(d.strokes.filter((s) => s.date === date).map((s) => s.idx));
  const list = d.problems.filter((p) => p.date === date).sort((a, b) => a.idx - b.idx);
  const mark = { correct: '<span class="ok">○</span>', fixed: '<span class="warn">△</span>', failed: '<span class="bad">×</span>' };
  $('#d-problems').innerHTML = list.length ? `<table class="t-table"><tr><th>순서</th><th>문제</th><th>결과</th><th>입력한 답</th><th>실수</th><th>시간</th><th></th></tr>${
    list.map((p) => `<tr><td>${p.idx + 1}</td><td>${esc(p.problem)}</td><td>${mark[p.status] || ''}</td><td>${esc(p.answers)}</td>
      <td>${p.mistakes.map((m) => MISTAKES[m]?.label).filter(Boolean).join(', ')}</td><td>${p.sec}초</td>
      <td>${withStrokes.has(p.idx) ? `<button class="btn small" data-p="${p.idx}">풀이</button>` : ''}</td></tr>`).join('')}</table>`
    : '<p class="muted">기록이 없어요.</p>';
  $('#d-problems').querySelectorAll('[data-p]').forEach((b) => b.addEventListener('click', () => {
    const p = list.find((x) => x.idx === Number(b.dataset.p));
    const [a, bb] = p.problem.split('×').map((x) => Number(x.trim()));
    showStrokes(d.student.no, date, p.idx, a, bb, `${md(date)} ${p.idx + 1}번 · 입력한 답 ${p.answers}`);
  }));
}

async function showStrokes(no, date, idx, a, b, info) {
  $('#modal').hidden = false;
  $('#modal-title').textContent = `${a} × ${b} = ${(a * b).toLocaleString('ko-KR')}`;
  $('#modal-info').textContent = '손글씨를 불러오는 중…';
  let strokes = [], cells = null;
  try {
    const data = (await call('strokes', { no, date, idx })).data;
    strokes = decodeStrokes(data);
    cells = decodeCells(data);
    $('#modal-info').textContent = info;
  } catch {
    $('#modal-info').textContent = `${info} · 손글씨가 저장되어 있지 않아요`;
  }
  const board = new Board($('#modal-board'), { a, b }, { strokes, readOnly: true, maxUnit: 70 });
  if (cells) board.showEntry(cells, null, null);
  let on = false;
  $('#modal-sol').textContent = '정답 풀이 보기';
  $('#modal-sol').onclick = () => {
    on = !on;
    // 정답 풀이를 볼 때 학생이 넣은 숫자는 칸 귀퉁이에 작게
    if (on) { if (cells) { board.hideEntry(); board.setReadings(cells); } board.showSolution(false); }
    else { board.hideSolution(); board.setReadings(null); if (cells) board.showEntry(cells, null, null); }
    $('#modal-sol').textContent = on ? '정답 풀이 숨기기' : '정답 풀이 보기';
  };
  $('#modal-close').onclick = () => { board.destroy(); $('#modal').hidden = true; };
}

// ---------- 학생 관리 · 문제 설정 · 학사 달력 (같은 데이터) ----------
async function loadAdmin(tab) {
  try { T.admin = await call('getAdmin'); } catch { return; }
  T.holidays = T.admin.holidays.map((h) => ({ ...h }));
  if (tab === 'students') renderStudents();
  if (tab === 'settings') renderSettings();
  if (tab === 'calendar') { renderHolidays(); renderHolCal(); }
}

const randomPin = () => String(Math.floor(Math.random() * 10000)).padStart(4, '0');

function renderStudents() {
  const tb = $('#stu-table tbody');
  tb.innerHTML = '';
  T.admin.students.forEach((s) => tb.append(studentRow(s)));
  $('#stu-msg').textContent = '';
}

function studentRow(s) {
  const tr = document.createElement('tr');
  tr.innerHTML = `
    <td><input class="tool num" type="number" min="1" max="99" value="${s.no ?? ''}" data-f="no"></td>
    <td><input class="tool" value="${esc(s.name)}" data-f="name" maxlength="20"></td>
    <td><input class="tool pin" value="${esc(s.pw)}" data-f="pw" inputmode="numeric" maxlength="4"> <button class="btn small" data-reset>초기화</button></td>
    <td><input type="checkbox" data-f="active" ${s.active !== false ? 'checked' : ''}></td>
    <td><button class="btn ghost small" data-del>삭제</button></td>`;
  tr._counts = s.counts || null;
  tr.querySelector('[data-reset]').onclick = () => { tr.querySelector('[data-f=pw]').value = randomPin(); $('#stu-msg').textContent = '새 비밀번호를 학생에게 알려 주고 저장을 눌러요.'; };
  tr.querySelector('[data-del]').onclick = () => { if (confirm('이 학생을 명단에서 뺄까요? (기록은 시트에 남아요)')) tr.remove(); };
  return tr;
}

async function saveStudents() {
  const rows = [...document.querySelectorAll('#stu-table tbody tr')];
  const students = rows.map((tr) => ({
    no: Number(tr.querySelector('[data-f=no]').value),
    name: tr.querySelector('[data-f=name]').value.trim(),
    pw: tr.querySelector('[data-f=pw]').value.trim(),
    active: tr.querySelector('[data-f=active]').checked,
    counts: tr._counts,
  }));
  $('#stu-msg').textContent = '저장하는 중…';
  try {
    await call('saveStudents', { students });
    $('#stu-msg').textContent = '저장했어요 ✔';
    await loadAdmin('students');
    $('#stu-msg').textContent = '저장했어요 ✔';
  } catch (err) {
    $('#stu-msg').textContent = {
      bad_no: `번호를 확인해 주세요 (1~99, 겹치면 안 돼요): ${err.detail?.no ?? ''}`,
      bad_pw: `${err.detail?.no}번 비밀번호는 숫자 4자리여야 해요`,
    }[err.code] || '저장하지 못했어요.';
  }
}

function countInputs(host, counts, { allowEmpty = false } = {}) {
  host.innerHTML = TYPE_ORDER.map((t) => `<label class="count">${TYPE_INFO[t].label}
    <input class="tool num" type="number" min="0" max="20" data-type="${t}" value="${counts ? counts[t] : ''}" ${allowEmpty ? 'placeholder="기본"' : ''}></label>`).join('')
    + '<span class="count-total"></span>';
  const update = () => {
    const vals = [...host.querySelectorAll('input')].map((i) => i.value);
    const total = vals.reduce((a, v) => a + (Number(v) || 0), 0);
    host.querySelector('.count-total').textContent = allowEmpty && vals.every((v) => v === '') ? '기본' : `합계 ${total}문제`;
    host.querySelector('.count-total').classList.toggle('warn', !(allowEmpty && vals.every((v) => v === '')) && total !== 20);
  };
  host.querySelectorAll('input').forEach((i) => i.addEventListener('input', update));
  update();
}
function readCounts(host) {
  const vals = [...host.querySelectorAll('input')];
  if (vals.every((i) => i.value === '')) return null;
  return Object.fromEntries(vals.map((i) => [i.dataset.type, Number(i.value) || 0]));
}

function renderSettings() {
  const s = T.admin.settings;
  countInputs($('#set-counts'), s.counts || DEFAULT_COUNTS);
  $('#set-attempts').value = String(s.maxAttempts);
  $('#set-pen').checked = s.penOnly;
  $('#set-mode').value = s.inputMode === 'pen' ? 'pen' : 'cells';
  const tb = $('#set-stu');
  tb.innerHTML = '<tr><th>학생</th><th>유형별 문제 수</th></tr>';
  for (const st of T.admin.students) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${st.no}번 ${esc(st.name)}</td><td class="counts small"></td>`;
    countInputs(tr.querySelector('.counts'), st.counts, { allowEmpty: true });
    tr.dataset.no = st.no;
    tb.append(tr);
  }
  $('#set-msg').textContent = '';
}

async function saveSettings() {
  $('#set-msg').textContent = '저장하는 중…';
  try {
    await call('saveSettings', { settings: {
      counts: readCounts($('#set-counts')), maxAttempts: Number($('#set-attempts').value),
      penOnly: $('#set-pen').checked, inputMode: $('#set-mode').value,
    } });
    // 학생별 문제 수는 학생 명단에 함께 저장된다
    const per = Object.fromEntries([...document.querySelectorAll('#set-stu tr[data-no]')].map((tr) => [tr.dataset.no, readCounts(tr.querySelector('.counts'))]));
    await call('saveStudents', { students: T.admin.students.map((st) => ({ ...st, counts: per[st.no] })) });
    await loadAdmin('settings');
    $('#set-msg').textContent = '저장했어요 ✔';
  } catch {
    $('#set-msg').textContent = '저장하지 못했어요.';
  }
}

// 학사 달력
function holidaySet() {
  const set = new Set();
  for (const h of T.holidays) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(h.start)) continue;
    const end = h.end && h.end > h.start ? h.end : h.start;
    for (let d = h.start, n = 0; d <= end && n < 400; d = shiftDate(d, 1), n++) set.add(d);
  }
  return set;
}

function renderHolidays() {
  const tb = $('#hol-table tbody');
  tb.innerHTML = '';
  T.holidays.forEach((h, i) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td><input type="date" class="tool" value="${h.start}" data-f="start"></td>
      <td><input type="date" class="tool" value="${h.end || ''}" data-f="end"></td>
      <td><input class="tool" value="${esc(h.name)}" data-f="name" placeholder="예: 겨울방학"></td>
      <td><button class="btn ghost small">삭제</button></td>`;
    tr.querySelectorAll('input').forEach((inp) => inp.addEventListener('change', () => { h[inp.dataset.f] = inp.value; renderHolCal(); }));
    tr.querySelector('button').onclick = () => { T.holidays.splice(i, 1); renderHolidays(); renderHolCal(); };
    tb.append(tr);
  });
}

function renderHolCal() {
  const now = new Date();
  T.hcMonth ||= { y: now.getFullYear(), m: now.getMonth() };
  const { y, m } = T.hcMonth;
  $('#hc-title').textContent = `${y}년 ${m + 1}월`;
  const set = holidaySet();
  const cal = $('#hc-cal');
  cal.innerHTML = [...'일월화수목금토'].map((w) => `<div class="cal-dow">${w}</div>`).join('');
  for (const date of monthGrid(y, m)) {
    const c = document.createElement('button');
    c.className = 'cal-day';
    if (!date) { c.disabled = true; c.classList.add('blank'); cal.append(c); continue; }
    const weekend = !isSchoolDay(date, new Set());
    if (weekend) c.classList.add('off');
    if (set.has(date)) c.classList.add('holiday');
    const h = T.holidays.find((x) => date >= x.start && date <= (x.end || x.start));
    c.innerHTML = `<span class="cal-num">${Number(date.slice(8))}</span>${h ? `<span class="hol-name">${esc(h.name || '쉬는 날')}</span>` : ''}`;
    c.disabled = weekend;
    c.addEventListener('click', () => toggleHoliday(date));
    cal.append(c);
  }
}

function toggleHoliday(date) {
  const i = T.holidays.findIndex((h) => h.start === date && (!h.end || h.end === date));
  if (i >= 0) T.holidays.splice(i, 1);
  else if (T.holidays.some((h) => date >= h.start && date <= (h.end || h.start))) {
    $('#hol-msg').textContent = '이 날은 기간 안에 있어요. 오른쪽 목록에서 기간을 고쳐 주세요.';
    return;
  } else T.holidays.push({ start: date, end: '', name: '재량휴업일' });
  T.holidays.sort((a, b) => (a.start < b.start ? -1 : 1));
  $('#hol-msg').textContent = '저장을 눌러야 반영돼요.';
  renderHolidays();
  renderHolCal();
}

async function saveHolidays() {
  $('#hol-msg').textContent = '저장하는 중…';
  try {
    await call('saveHolidays', { holidays: T.holidays });
    await loadAdmin('calendar');
    $('#hol-msg').textContent = '저장했어요 ✔';
  } catch {
    $('#hol-msg').textContent = '저장하지 못했어요.';
  }
}

// ---------- 내려받기 ----------
async function exportCsv(kind) {
  const from = $('#ex-from').value, to = $('#ex-to').value;
  $('#ex-msg').textContent = '만드는 중…';
  try {
    const res = await call('export', { from, to });
    const rows = res[kind];
    // 일부 브라우저가 한글 파일 이름을 버리므로 영문으로
    const name = { days: 'days', records: 'problems', wrong: 'wrong-notes' }[kind];
    downloadCsv(`maeil-gopsem_${name}_${from || 'start'}_${to || 'today'}.csv`, rows);
    $('#ex-msg').textContent = `${rows.length - 1}줄을 내려받았어요 ✔`;
  } catch {
    $('#ex-msg').textContent = '내려받지 못했어요.';
  }
}

// ---------- 시작 ----------
function init() {
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => openTab(b.dataset.tab)));
  $('#t-login-btn').onclick = login;
  $('#t-pw').addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
  $('#t-logout').onclick = () => logout();
  $('#today-refresh').onclick = loadToday;
  $('#d-back').onclick = () => openTab('today');
  $('#d-date').onchange = renderProblems;
  document.querySelectorAll('[data-dtable]').forEach((b) => b.addEventListener('click', () => {
    const host = $(b.dataset.dtable === 'score' ? '#d-score' : '#d-time');
    host.dataset.mode = host.dataset.mode === 'table' ? 'chart' : 'table';
    b.textContent = host.dataset.mode === 'table' ? '그래프로 보기' : '표로 보기';
    renderDetailCharts();
  }));
  $('#stu-add').onclick = () => {
    const nos = [...document.querySelectorAll('#stu-table [data-f=no]')].map((i) => Number(i.value) || 0);
    $('#stu-table tbody').append(studentRow({ no: Math.max(0, ...nos) + 1, name: '', pw: randomPin(), active: true }));
  };
  $('#stu-save').onclick = saveStudents;
  $('#set-save').onclick = saveSettings;
  $('#hol-add').onclick = () => { T.holidays.push({ start: '', end: '', name: '' }); renderHolidays(); };
  $('#hol-save').onclick = saveHolidays;
  $('#hc-prev').onclick = () => { const d = new Date(T.hcMonth.y, T.hcMonth.m - 1, 1); T.hcMonth = { y: d.getFullYear(), m: d.getMonth() }; renderHolCal(); };
  $('#hc-next').onclick = () => { const d = new Date(T.hcMonth.y, T.hcMonth.m + 1, 1); T.hcMonth = { y: d.getFullYear(), m: d.getMonth() }; renderHolCal(); };
  document.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', () => exportCsv(b.dataset.export)));

  if (!isServerOn()) {
    $('#t-login-msg').textContent = '서버가 아직 연결되지 않았어요. js/config.js의 API_URL을 먼저 넣어 주세요.';
    $('#t-login-btn').disabled = true;
    return;
  }
  T.token = localStorage.getItem(KEY);
  if (T.token) enter();
}
init();
