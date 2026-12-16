// 화면 흐름: 로그인 → 첫 화면(연속 기록·달력) → 풀이(펜 + 키패드) → 결과
import { generateDay, TYPE_INFO } from './problems.js';
import { classify, emptyValues, MISTAKES } from './grid.js';
import { Board } from './board.js';
import { store, settings, todayStr } from './storage.js';
import { recognizeBoard, isRecognizerOn, diffReadings, RECOGNIZE_MESSAGES } from './recognizer.js';
import { api, isServerOn } from './api.js';
import { outbox } from './sync.js';
import { encodeForSheet } from './strokes.js';
import { calcStreak, isSchoolDay, monthGrid } from './calendar.js';
import { CONFIG } from './config.js';
import {
  noteId, mergeNotes, pickReviews, earnedBadges, BADGES, statsFromDay, totalStats, recentDays,
} from './learning.js';

const $ = (s) => document.querySelector(s);
const S = {
  no: null, session: null, day: null, board: null, pinNo: null, pin: '', calMonth: null,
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
  const inDay = id === 'screen-solve' || id === 'screen-result';
  $('#top-info').hidden = !inDay;
  $('#btn-home').hidden = !inDay;
  renderSync();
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

const dateLabel = (d = new Date()) => `${d.getMonth() + 1}월 ${d.getDate()}일 ${'일월화수목금토'[d.getDay()]}요일`;

// ---------- 로그인 ----------
const LOGIN_ERRORS = {
  wrong: '비밀번호가 틀렸어요.',
  locked: '여러 번 틀려서 10분 동안 잠겼어요. 선생님께 말씀드려요.',
  offline: '인터넷이 연결되어 있지 않아요.',
  timeout: '서버가 대답하지 않아요. 잠시 뒤에 다시 해 봐요.',
};

function showLogin(msg = '') {
  resetSolve();
  show('screen-login');
  $('#login-date').textContent = dateLabel();
  $('#login-msg').textContent = msg;
  $('#login-pick').hidden = false;
  $('#login-pin').hidden = true;
  $('#login-mode').textContent = isServerOn() ? '' : '서버 연결 전이라 비밀번호 없이 이 탭에만 저장해요.';
  renderNumberChoices();
}

async function renderNumberChoices() {
  const grid = $('#no-grid');
  const draw = (list) => {
    grid.innerHTML = '';
    $('#no-input-wrap').hidden = !!list.length;
    for (const no of list) {
      const b = document.createElement('button');
      b.className = 'no-btn' + (no === store.lastStudent() ? ' last' : '');
      b.textContent = no;
      b.addEventListener('click', () => pickNumber(no));
      grid.append(b);
    }
  };
  if (!isServerOn()) { draw([]); const last = store.lastStudent(); if (last) $('#student-no').value = last; return; }
  const cached = JSON.parse(localStorage.getItem('mg:students') || '[]');
  draw(cached);
  try {
    const { students } = await api('students');
    localStorage.setItem('mg:students', JSON.stringify(students));
    if ($('#login-pick').hidden === false) draw(students);
    if (!students.length) $('#login-msg').textContent = '선생님이 아직 학생 명단을 넣지 않았어요.';
  } catch (err) {
    if (!cached.length) { draw([]); $('#login-msg').textContent = LOGIN_ERRORS[err.code] || '서버에 연결하지 못했어요.'; }
  }
}

function pickNumber(no) {
  if (!no || no < 1) { $('#login-msg').textContent = '번호를 넣어 주세요.'; return; }
  if (!isServerOn()) { loginDone({ no, local: true }, null); return; }
  S.pinNo = no;
  S.pin = '';
  $('#pin-no').textContent = no;
  $('#login-pick').hidden = true;
  $('#login-pin').hidden = false;
  $('#login-msg').textContent = '';
  renderPin();
}

function renderPin() {
  [...$('#pin-dots').children].forEach((dot, i) => dot.classList.toggle('on', i < S.pin.length));
}

function buildPinPad() {
  const pad = $('#pin-pad');
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', '']) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'key' + (k === 'del' ? ' fn' : '');
    b.textContent = k === 'del' ? '지우기' : k;
    if (!k) b.style.visibility = 'hidden';
    else b.addEventListener('click', () => pinPress(k));
    pad.append(b);
  }
}

async function pinPress(k) {
  if (S.loggingIn) return;
  if (k === 'del') S.pin = S.pin.slice(0, -1);
  else if (S.pin.length < 4) S.pin += k;
  renderPin();
  if (S.pin.length < 4) return;
  S.loggingIn = true;
  $('#login-msg').textContent = '확인하고 있어요…';
  try {
    const res = await api('login', { no: S.pinNo, pw: S.pin });
    loginDone({ no: res.profile.no, name: res.profile.name, token: res.token }, res.profile);
  } catch (err) {
    S.pin = '';
    renderPin();
    let msg = LOGIN_ERRORS[err.code] || '로그인하지 못했어요.';
    if (err.code === 'wrong' && err.detail?.left != null) msg += ` (${err.detail.left}번 더 틀리면 잠겨요)`;
    $('#login-msg').textContent = msg;
  } finally {
    S.loggingIn = false;
  }
}

function loginDone(session, profile) {
  store.setSession(session);
  store.setLastStudent(session.no);
  if (profile) store.saveProfile(session.no, profile);
  if (session.token) outbox.retoken(session.no, session.token);
  showHome();
}

function logout() {
  saveNow();
  store.clearSession();
  S.session = null;
  showLogin(outbox.count() ? '아직 보내지 못한 기록은 연결되면 자동으로 보내요.' : '');
}

// 자동 로그인한 뒤 서버에서 최신 기록·쉬는 날을 받아 온다
async function refreshProfile() {
  const sess = S.session;
  if (!sess?.token) return;
  try {
    const { profile } = await api('me', { session: sess.token });
    if (S.session !== sess) return;
    store.saveProfile(sess.no, profile);
    if (!$('#screen-home').hidden) renderHome();
  } catch (err) {
    if (err.code === 'unauthorized') {
      store.clearSession();
      S.session = null;
      showLogin('비밀번호가 바뀌었어요. 다시 로그인해 주세요.');
    }
  }
}

// ---------- 기록 모으기 (탭 기록 + 서버 기록) ----------
function summaries(no) {
  const out = {};
  for (const h of store.getProfile(no)?.history || []) if (h.done) out[h.date] = h;
  for (const [d, s] of Object.entries(store.getSummaries(no))) out[d] = s;
  return out;
}
const holidays = (no) => new Set(store.getProfile(no)?.holidays || []);
const streakOf = (no) => calcStreak(new Set(Object.keys(summaries(no))), holidays(no), todayStr());

// ---------- 첫 화면 ----------
function showHome() {
  resetSolve();
  S.session = store.getSession();
  if (!S.session) { showLogin(); return; }
  S.no = S.session.no;
  S.calMonth = null;
  show('screen-home');
  renderHome();
  refreshProfile();
  outbox.flush();
}

function renderHome() {
  const no = S.no;
  $('#home-hello').textContent = S.session.name ? `${S.session.name}, 안녕하세요!` : `${no}번, 안녕하세요!`;
  const n = streakOf(no);
  $('#home-streak').innerHTML = n
    ? `🔥 연속 <b>${n}</b>일째 했어요!`
    : '오늘 시작해서 연속 기록을 만들어요!';
  const today = todayStr();
  $('#home-date').textContent = dateLabel() + (isSchoolDay(today, holidays(no)) ? '' : ' · 오늘은 쉬는 날이에요');
  const day = store.getDay(no, today);
  const btn = $('#btn-start');
  if (day?.finished) { $('#start-msg').textContent = '오늘 문제를 다 풀었어요!'; btn.textContent = '오늘 결과 보기'; }
  else if (day) { $('#start-msg').textContent = `${day.idx + 1}번 문제부터 이어서 풀어요.`; btn.textContent = '이어서 풀기'; }
  else { $('#start-msg').textContent = ''; btn.textContent = '시작하기'; }
  renderCalendar();
  renderSync();
  const open = allNotes(no).filter((n) => !n.resolved).length;
  $('#notes-count').textContent = open ? `${open}` : '';
  $('#notes-count').hidden = !open;
}

function stampImg(perfect, cls = 'stamp') {
  const img = document.createElement('img');
  img.className = cls;
  img.alt = perfect ? '만점 도장' : '도장';
  img.src = perfect ? CONFIG.STAMP_PERFECT_IMG : CONFIG.STAMP_IMG;
  img.onerror = () => { const s = document.createElement('span'); s.className = cls + ' emoji'; s.textContent = perfect ? '🌟' : '🦉'; img.replaceWith(s); };
  return img;
}

function renderCalendar() {
  const now = new Date();
  S.calMonth ||= { y: now.getFullYear(), m: now.getMonth() };
  const { y, m } = S.calMonth;
  $('#cal-title').textContent = `${y}년 ${m + 1}월`;
  const sums = summaries(S.no), hol = holidays(S.no), today = todayStr();
  const cal = $('#cal');
  cal.innerHTML = '';
  for (const w of '일월화수목금토') {
    const h = document.createElement('div');
    h.className = 'cal-dow';
    h.textContent = w;
    cal.append(h);
  }
  for (const date of monthGrid(y, m)) {
    const c = document.createElement('div');
    c.className = 'cal-day';
    if (date) {
      const sm = sums[date];
      if (!isSchoolDay(date, hol)) c.classList.add('off');
      if (date === today) c.classList.add('today');
      const num = document.createElement('span');
      num.className = 'cal-num';
      num.textContent = Number(date.slice(8));
      c.append(num);
      if (sm) {
        c.append(stampImg(sm.score === sm.total));
        c.title = `${sm.score} / ${sm.total}`;
      }
    }
    cal.append(c);
  }
  for (const img of document.querySelectorAll('img[data-stamp]')) {
    img.src = img.dataset.stamp === 'perfect' ? CONFIG.STAMP_PERFECT_IMG : CONFIG.STAMP_IMG;
  }
}

function moveMonth(d) {
  const { y, m } = S.calMonth;
  const t = new Date(y, m + d, 1);
  S.calMonth = { y: t.getFullYear(), m: t.getMonth() };
  renderCalendar();
}

function renderSync() {
  if (!isServerOn() || !S.session?.token) { $('#top-sync').hidden = true; $('#home-sync').textContent = S.session?.local ? '이 탭에만 저장 중' : ''; return; }
  const n = outbox.count();
  const text = n ? `⏳ 보낼 기록 ${n}개` : '☁️ 저장됨';
  $('#top-sync').hidden = false;
  $('#top-sync').textContent = text;
  $('#top-sync').classList.toggle('pending', !!n);
  $('#home-sync').textContent = n
    ? `보낼 기록 ${n}개 (연결되면 자동으로 보내요)`
    : '기록이 모두 저장되었어요';
}

function resetSolve() {
  S.phase = 'idle';
  S.readToken = null;
  S.board?.destroy();
  S.board = null;
  S.day = null;
}

function start() {
  const no = S.no;
  const date = todayStr();
  let day = store.getDay(no, date);
  if (!day) {
    const recent = store.recentKeys(no, date, 7);
    for (const k of store.getProfile(no)?.recentKeys || []) recent.add(k);
    const reviews = pickReviews(allNotes(no), date);
    const problems = generateDay({ date, studentNo: no, counts: settings.countsFor(no), recentKeys: recent, reviews });
    day = {
      date, studentNo: no, problems, idx: 0, elapsedMs: 0, finished: false,
      results: problems.map(() => ({ status: null, attempts: [], mistakes: [], ms: 0 })),
      strokes: {}, cells: {},
    };
    store.recordIssued(no, date, problems.map((p) => p.key));
    store.saveDay(day);
  }
  S.day = day;
  $('#top-student').textContent = S.session.name || `${no}번`;
  if (day.finished) showResult();
  else { show('screen-solve'); showProblem(); }
}

// ---------- 5단계: 오답 노트 ----------
const allNotes = (no) => mergeNotes(store.getWrongNotes(no), store.getProfile(no)?.wrongNotes || []);

function syncNote(n) {
  outbox.add(S.session, {
    kind: 'wrong', date: n.date, idx: n.idx, a: n.a, b: n.b, type: n.type, answers: n.answers || [],
    mistakes: n.mistakes || [], resolved: !!n.resolved, resolvedDate: n.resolvedDate || null, reviews: n.reviews || 0,
  });
}

/** 복습했을 때 원래 오답 고치기 (reviewed면 복습한 횟수 +1) */
function updateNote(id, patch, reviewed = false) {
  const n = allNotes(S.no).find((x) => x.id === id);
  if (!n) return;
  const next = { ...n, ...patch, reviews: (n.reviews || 0) + (reviewed ? 1 : 0) };
  store.saveWrongNote(S.no, next);
  syncNote(next);
}

let noteTab = 'open';
function showNotes() {
  resetSolve();
  show('screen-notes');
  renderNotes();
}

function renderNotes() {
  document.querySelectorAll('[data-notes]').forEach((b) => b.classList.toggle('active', b.dataset.notes === noteTab));
  const list = $('#note-list');
  list.innerHTML = '';
  const notes = allNotes(S.no).filter((n) => (noteTab === 'open' ? !n.resolved : n.resolved)).reverse();
  if (!notes.length) {
    list.innerHTML = `<p class="empty">${noteTab === 'open' ? '못 푼 문제가 없어요! 👏' : '아직 해결한 문제가 없어요.'}</p>`;
    return;
  }
  for (const n of notes) {
    const card = document.createElement('button');
    card.className = 'note-card' + (n.resolved ? ' done' : '');
    const [, m, d] = n.date.split('-').map(Number);
    const mist = [...new Set((n.mistakes || []).filter((x) => x !== 'transcribe'))].map((x) => MISTAKES[x].label).join(', ');
    card.innerHTML = `
      <span class="note-date">${m}월 ${d}일</span>
      <span class="note-q">${n.a} × ${n.b}</span>
      <span class="note-mist">${mist || '실수 유형 기록 없음'}</span>
      <span class="note-state">${n.resolved ? `✔ 해결 (${Number(n.resolvedDate?.slice(5, 7))}월 ${Number(n.resolvedDate?.slice(8))}일)` : n.reviews ? `복습 ${n.reviews}번 · 다음에 또 나와요` : '다음 날 복습으로 나와요'}</span>`;
    card.addEventListener('click', () => {
      openBoardModal({ a: n.a, b: n.b }, n.strokes || []);
      $('#modal-info').textContent = `${n.answers?.length ? `내가 넣은 답: ${n.answers.join(', ')}` : ''}${n.strokes ? '' : ' · 손글씨는 처음 푼 탭에만 있어요'}`;
    });
    list.append(card);
  }
}

// ---------- 5단계: 배지 ----------
function updateBadges() {
  const got = store.getBadges(S.no);
  const now = earnedBadges({ summaries: summaries(S.no), notes: allNotes(S.no), holidays: holidays(S.no), today: todayStr() });
  const fresh = [...now].filter((id) => !got[id]);
  for (const id of fresh) got[id] = todayStr();
  store.saveBadges(S.no, got);
  return fresh;
}

function badgeEl(b, earned, note = '') {
  const el = document.createElement('div');
  el.className = 'badge' + (earned ? '' : ' locked');
  el.title = b.desc;
  const img = document.createElement('img');
  img.src = CONFIG.BADGE_IMG;
  img.alt = '';
  img.onerror = () => { const e = document.createElement('span'); e.className = 'badge-emoji'; e.textContent = '🦉'; img.replaceWith(e); };
  el.append(img);
  el.insertAdjacentHTML('beforeend', `<b class="badge-mark">${b.mark}</b><span class="badge-label">${b.label}</span>${note ? `<span class="badge-note">${note}</span>` : ''}`);
  return el;
}

// ---------- 5단계: 개인 기록 ----------
function showRecords() {
  resetSolve();
  show('screen-records');
  updateBadges();
  renderRecords();
}

function renderRecords() {
  const no = S.no;
  // 날짜별 통계: 이 탭에 풀이가 있는 날은 탭 기록, 없는 날은 서버 기록
  const byDate = { ...(store.getProfile(no)?.stats || {}) };
  for (const day of store.listDays(no)) byDate[day.date] = statsFromDay(day);
  const tot = totalStats(byDate);
  $('#self-mistake').textContent = tot.topMistake
    ? `나는 ${MISTAKES[tot.topMistake].self}.`
    : '아직 실수 기록이 없어요.';

  const days = recentDays(summaries(no), todayStr());
  const label = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
  barChart($('#chart-score'), days.map((d) => ({
    label: label(d.date), value: d.score, tip: d.score == null ? `${label(d.date)} · 안 한 날` : `${label(d.date)} · ${d.score} / ${d.total}점`,
  })), { max: 20, ticks: [0, 10, 20], unit: '점', name: '점수' });
  const mins = days.map((d) => (d.ms == null ? null : Math.round(d.ms / 6000) / 10));
  const maxMin = Math.max(10, ...mins.filter((x) => x != null));
  const top = Math.ceil(maxMin / 10) * 10;
  barChart($('#chart-time'), days.map((d, i) => ({
    label: label(d.date), value: mins[i], tip: mins[i] == null ? `${label(d.date)} · 안 한 날` : `${label(d.date)} · ${fmtTime(d.ms)}`,
  })), { max: top, ticks: [0, top / 2, top], unit: '분', name: '걸린 시간(분)' });

  const rates = $('#type-rates');
  rates.innerHTML = '';
  for (const t of ['3x1', '2x2', '3x2', '3x3']) {
    const v = tot.types[t];
    const pct = v?.n ? Math.round((v.ok / v.n) * 100) : null;
    rates.insertAdjacentHTML('beforeend', `
      <div class="rate-row">
        <span class="rate-name">${TYPE_INFO[t].label}</span>
        <span class="rate-track"><span class="rate-bar" style="width:${pct ?? 0}%"></span></span>
        <span class="rate-val">${pct == null ? '아직 없음' : `${pct}% <small>(${v.n}문제)</small>`}</span>
      </div>`);
  }

  const got = store.getBadges(no);
  const box = $('#badges');
  box.innerHTML = '';
  for (const b of BADGES) {
    const date = got[b.id];
    box.append(badgeEl(b, !!date, date ? `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일` : '아직'));
  }
}

/** 막대 그래프 하나 (한 가지 값, 한 가지 색). 마우스·펜을 올리면 값이 보이고, 표로도 볼 수 있다 */
function barChart(host, data, { max, ticks, unit, name }) {
  host.innerHTML = '';
  host.dataset.mode = host.dataset.mode || 'chart';
  if (host.dataset.mode === 'table') {
    host.innerHTML = `<table class="chart-table"><tr><th>날짜</th><th>${name}</th></tr>${data
      .map((d) => `<tr><td>${d.label}</td><td>${d.value == null ? '안 함' : `${d.value}${unit}`}</td></tr>`).join('')}</table>`;
    return;
  }
  const W = 640, H = 200, L = 34, R = 8, T = 10, B = 26;
  const pw = W - L - R, ph = H - T - B, slot = pw / data.length, bw = Math.min(26, slot - 6);
  const y = (v) => T + ph - (v / max) * ph;
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="최근 2주 ${name} 막대 그래프">`;
  for (const t of ticks) {
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="grid"/>`;
    svg += `<text x="${L - 6}" y="${y(t) + 4}" class="tick" text-anchor="end">${t}</text>`;
  }
  data.forEach((d, i) => {
    const cx = L + slot * i + slot / 2;
    if (d.value != null && d.value > 0) {
      const top = y(d.value), x0 = cx - bw / 2, base = y(0), r = Math.min(4, (base - top) / 2);
      svg += `<path class="bar" d="M${x0},${base} V${top + r} Q${x0},${top} ${x0 + r},${top} H${x0 + bw - r} Q${x0 + bw},${top} ${x0 + bw},${top + r} V${base} Z"/>`;
    } else if (d.value == null) {
      svg += `<line x1="${cx - 4}" x2="${cx + 4}" y1="${y(0) - 3}" y2="${y(0) - 3}" class="missing"/>`;
    }
    if (i % 2 === data.length % 2 || data.length <= 7) svg += `<text x="${cx}" y="${H - 8}" class="tick" text-anchor="middle">${d.label}</text>`;
    svg += `<rect class="hit" x="${L + slot * i}" y="${T}" width="${slot}" height="${ph}" data-i="${i}"/>`;
  });
  svg += '</svg><div class="chart-tip" hidden></div>';
  host.innerHTML = svg;
  const tip = host.querySelector('.chart-tip');
  host.querySelectorAll('.hit').forEach((h) => {
    const showTip = () => {
      const d = data[h.dataset.i];
      tip.textContent = d.tip;
      tip.hidden = false;
      const hb = h.getBoundingClientRect(), cb = host.getBoundingClientRect();
      tip.style.left = `${Math.min(cb.width - 120, Math.max(0, hb.left - cb.left + hb.width / 2 - 60))}px`;
      host.querySelectorAll('.hit').forEach((x) => x.classList.toggle('on', x === h));
    };
    h.addEventListener('pointerenter', showTip);
    h.addEventListener('pointerdown', showTip);
  });
  host.querySelector('svg').addEventListener('pointerleave', () => { tip.hidden = true; host.querySelectorAll('.hit').forEach((x) => x.classList.remove('on')); });
}

// ---------- 서버로 보낼 기록 ----------
function recordProblem(i) {
  const d = S.day, p = d.problems[i], r = d.results[i];
  outbox.add(S.session, {
    kind: 'problem', date: d.date, idx: i, a: p.a, b: p.b, type: p.type, review: !!p.review,
    answers: r.attempts.map((x) => x.answer), status: r.status, mistakes: r.mistakes, ms: r.ms,
  });
  // 손글씨는 틀린 적이 있는 문제만, 펜 획 좌표를 압축해서
  if (r.status !== 'correct') {
    outbox.add(S.session, { kind: 'strokes', date: d.date, idx: i, a: p.a, b: p.b, data: encodeForSheet(d.strokes[i] || []) });
  }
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
  } else if (!$('#screen-login').hidden) {
    if (!$('#login-pin').hidden && /^[0-9]$/.test(e.key)) pinPress(e.key);
    else if (!$('#login-pin').hidden && e.key === 'Backspace') pinPress('del');
    else if (!$('#no-input-wrap').hidden && e.key === 'Enter') pickNumber(parseInt($('#student-no').value, 10));
  }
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
    recordProblem(S.day.idx);
    if (p.review && p.fromKey) updateNote(p.fromKey, { resolved: true, resolvedDate: S.day.date }, true);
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
  let where;
  if (p.review && p.fromKey) {
    // 복습 문제를 또 못 풀면 새 오답을 만들지 않고, 원래 오답이 내일 다시 나온다
    updateNote(p.fromKey, {}, true);
    where = '이 오답은 내일 다시 복습으로 나와요.';
  } else {
    const note = {
      id: noteId(S.day.date, i), date: S.day.date, idx: i, a: p.a, b: p.b, type: p.type, key: p.key,
      answers: r.attempts.map((x) => x.answer), mistakes: r.mistakes,
      strokes: S.day.strokes[i] || [], resolved: false, resolvedDate: null, reviews: 0,
    };
    store.saveWrongNote(S.no, note);
    syncNote(note);
    where = '오답 노트에 저장했어요.';
  }
  saveNow();
  recordProblem(i);
  S.board.clearMarks();
  S.board.setReadings(null);
  S.board.showSolution(true);
  setPhase('solution');
  feedback(`정답은 <b>${(p.a * p.b).toLocaleString('ko-KR')}</b>이에요. 초록색 정답 풀이를 보고 다음 문제로 가요. (${where})`, 'info');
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
  const prevBest = Object.values(summaries(S.no))
    .filter((s) => s.date !== d.date).reduce((m, s) => Math.min(m, s.ms), Infinity);
  d.newRecord = prevBest !== Infinity && d.elapsedMs < prevBest;
  const summary = {
    date: d.date, score, total: d.problems.length, ms: d.elapsedMs,
    fixed: d.results.filter((r) => r.status === 'fixed').length,
    failed: d.results.filter((r) => r.status === 'failed').length,
  };
  store.saveSummary(S.no, d.date, summary);
  saveNow();
  outbox.add(S.session, { kind: 'day', ...summary });
  d.newBadges = updateBadges();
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
  const best = Object.values(summaries(S.no)).reduce((m, s) => Math.min(m, s.ms), Infinity);
  $('#res-best').textContent = best === Infinity ? '-' : fmtTime(best);
  $('#res-record').hidden = !d.newRecord;
  const rs = $('#res-streak');
  rs.innerHTML = '';
  rs.append(stampImg(count('correct') === d.problems.length, 'stamp-big'));
  const t = document.createElement('div');
  const n = streakOf(S.no);
  t.innerHTML = `<b>달력에 도장을 찍었어요!</b><br>${n ? `🔥 연속 ${n}일째 했어요!` : ''}`;
  rs.append(t);

  const nb = $('#res-badges');
  nb.innerHTML = '';
  nb.hidden = !d.newBadges?.length;
  for (const id of d.newBadges || []) nb.append(badgeEl(BADGES.find((x) => x.id === id), true, '새 배지!'));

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
  openBoardModal(p, d.strokes[i] || []);
  const label = { correct: '처음에 맞힘', fixed: '고쳐서 맞힘', failed: '오답 노트로' }[r.status] || '';
  $('#modal-info').textContent = `${label}${r.attempts.length ? ` · 입력한 답: ${r.attempts.map((x) => x.answer).join(', ')}` : ''}`;
  $('#modal-title').textContent = `${i + 1}번  ${p.a} × ${p.b} = ${(p.a * p.b).toLocaleString('ko-KR')}`;
}

function openBoardModal(p, strokes) {
  $('#modal').hidden = false;
  $('#modal-title').textContent = `${p.a} × ${p.b} = ${(p.a * p.b).toLocaleString('ko-KR')}`;
  $('#modal-info').textContent = '';
  const board = new Board($('#modal-board'), p, { strokes, readOnly: true, maxUnit: 70 });
  const solBtn = $('#modal-sol');
  solBtn.textContent = '정답 풀이 한 줄씩 보기';
  solBtn.onclick = () => {
    if (solBtn.dataset.done) { board.hideSolution(); delete solBtn.dataset.done; solBtn.textContent = '정답 풀이 한 줄씩 보기'; return; }
    const more = board.stepSolution();
    solBtn.textContent = more ? '다음 줄 보기' : '정답 풀이 숨기기';
    if (!more) solBtn.dataset.done = '1';
  };
  delete solBtn.dataset.done;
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
  buildPinPad();
  bindTools();
  $('#btn-start').addEventListener('click', start);
  $('#btn-no-ok').addEventListener('click', () => pickNumber(parseInt($('#student-no').value, 10)));
  $('#btn-pin-back').addEventListener('click', () => showLogin());
  $('#btn-logout').addEventListener('click', logout);
  $('#cal-prev').addEventListener('click', () => moveMonth(-1));
  $('#btn-notes').addEventListener('click', showNotes);
  $('#btn-records').addEventListener('click', showRecords);
  document.querySelectorAll('[data-go-home]').forEach((b) => b.addEventListener('click', showHome));
  document.querySelectorAll('[data-notes]').forEach((b) => b.addEventListener('click', () => { noteTab = b.dataset.notes; renderNotes(); }));
  document.querySelectorAll('[data-table]').forEach((b) => b.addEventListener('click', () => {
    const host = $(b.dataset.table === 'score' ? '#chart-score' : '#chart-time');
    host.dataset.mode = host.dataset.mode === 'table' ? 'chart' : 'table';
    b.textContent = host.dataset.mode === 'table' ? '그래프로 보기' : '표로 보기';
    renderRecords();
  }));
  $('#cal-next').addEventListener('click', () => moveMonth(1));
  $('#btn-home').addEventListener('click', () => { saveNow(); showHome(); });
  $('#btn-result-home').addEventListener('click', showHome);
  outbox.onChange(renderSync);
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', () => S.board?.fit());
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  setInterval(tick, 1000);
  showHome();
}

init();
