// 풀이판: 인쇄된 문제 + 칸 격자(배경) + 펜 필기(잉크) + 표시용 덧그림(오버레이)
// 좌표는 모두 "칸 단위"(칸 한 개 = 1)로 저장해서 화면 크기가 바뀌어도 필기가 그대로 맞는다.
import { buildModel, expectedAt } from './grid.js';

const CARRY_H = 0.45;
const ROW_H = 1;
const PEN_WIDTH = 0.07;
const ERASER_R = 0.28;

// 받아올림 칸(점선)은 교과서처럼 곱해지는 수 위에 둔다.
// 곱하는 수의 자리마다 한 줄씩: 일의 자리를 곱할 때 받아올림이 곱해지는 수 바로 위, 십의 자리는 그 위.
// 부분곱을 더할 때의 받아올림 칸은 합 가로줄 바로 위에 둔다. 일의 자리 위에는 받아올림이 없으므로 칸을 두지 않는다.
export function makeLayout(model) {
  const left = 1; // × 기호 칸
  const aLen = String(model.a).length;
  const nMul = String(model.b).length;
  const carries = [];
  let y = 0.2;
  for (let i = nMul - 1; i >= 0; i--) {
    carries.push({ y, cols: range(1, aLen - 1), for: i });
    y += CARRY_H;
  }
  y += 0.05;
  const printed = [];
  printed.push({ text: String(model.a), y }); y += 1;
  printed.push({ text: String(model.b), y, times: true }); y += 1;
  const lines = [y + 0.08];
  y += 0.25;
  const rows = [];
  model.rows.forEach((row, r) => {
    if (row.kind === 'sum') {
      carries.push({ y: y - 0.04, cols: range(1, model.W - 1), for: 'sum' });
      y += CARRY_H - 0.04;
      lines.push(y + 0.04); y += 0.2;
    }
    rows.push({ r, y });
    y += ROW_H + 0.1;
  });
  return { W: model.W, left, width: left + model.W + 0.35, height: y + 0.1, printed, lines, rows, carries };
}

function range(from, to) {
  const out = [];
  for (let c = from; c <= to; c++) out.push(c);
  return out;
}

export class Board {
  /**
   * @param {HTMLElement} host
   * @param {{a:number,b:number}} problem
   * @param {{strokes?:Array, readOnly?:boolean, penOnly?:boolean, maxUnit?:number, onChange?:Function}} opts
   */
  constructor(host, problem, opts = {}) {
    this.host = host;
    this.problem = problem;
    this.model = buildModel(problem.a, problem.b);
    this.layout = makeLayout(this.model);
    this.strokes = clone(opts.strokes || []);
    this.readOnly = !!opts.readOnly;
    this.penOnly = opts.penOnly !== false;
    this.maxUnit = opts.maxUnit || 110;
    this.onChange = opts.onChange || (() => {});
    this.tool = 'pen';
    this.undoStack = [];
    this.active = null;
    this.ov = { marks: [], entry: null, solutionRows: 0, readings: null };

    host.innerHTML = '';
    this.el = document.createElement('div');
    this.el.className = 'board';
    this.bg = document.createElement('canvas');
    this.ink = document.createElement('canvas');
    this.overlay = document.createElement('div');
    this.overlay.className = 'overlay';
    this.el.append(this.bg, this.ink, this.overlay);
    host.append(this.el);
    if (!this.readOnly) this.bindPointer();
    this.fit();
  }

  destroy() { clearInterval(this.solTimer); this.host.innerHTML = ''; }

  // ---------- 크기와 그리기 ----------
  fit() {
    const L = this.layout;
    const w = this.host.clientWidth || 600;
    const h = this.host.clientHeight || 10000;
    this.u = Math.max(26, Math.floor(Math.min(w / L.width, h / L.height, this.maxUnit)));
    const cw = Math.round(L.width * this.u), ch = Math.round(L.height * this.u);
    this.el.style.width = cw + 'px';
    this.el.style.height = ch + 'px';
    this.dpr = window.devicePixelRatio || 1;
    for (const cv of [this.bg, this.ink]) {
      cv.width = Math.round(cw * this.dpr);
      cv.height = Math.round(ch * this.dpr);
      cv.style.width = cw + 'px';
      cv.style.height = ch + 'px';
    }
    this.drawBg();
    this.drawInk();
    this.renderOverlay();
  }

  cellRect(r, c) {
    const L = this.layout;
    return { x: L.left + (L.W - 1 - c), y: L.rows[r].y, w: 1, h: ROW_H };
  }

  drawBg(ctx = this.bg.getContext('2d'), { forAI = false } = {}) {
    const L = this.layout, u = this.u;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, L.width * u, L.height * u);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    // 인쇄된 문제 숫자
    ctx.fillStyle = forAI ? '#9aa4b2' : '#1d2742';
    ctx.font = `600 ${0.72 * u}px "Pretendard", "Noto Sans KR", system-ui, sans-serif`;
    for (const p of L.printed) {
      const s = p.text;
      for (let i = 0; i < s.length; i++) {
        const c = s.length - 1 - i;
        ctx.fillText(s[i], (L.left + L.W - 1 - c + 0.5) * u, (p.y + 0.52) * u);
      }
      if (p.times) ctx.fillText('×', (L.left - 0.45) * u, (p.y + 0.52) * u);
    }
    ctx.strokeStyle = forAI ? '#c8ced6' : '#1d2742';
    ctx.lineWidth = Math.max(2, u * 0.04);
    for (const ly of L.lines) {
      ctx.beginPath();
      ctx.moveTo((L.left - 0.8) * u, ly * u);
      ctx.lineTo((L.left + L.W + 0.1) * u, ly * u);
      ctx.stroke();
    }
    // 받아올림 보조 칸 (채점하지 않음)
    ctx.setLineDash([u * 0.06, u * 0.06]);
    ctx.strokeStyle = forAI ? '#eceff3' : '#c4ccd8';
    ctx.lineWidth = 1;
    for (const cr of L.carries) {
      for (const c of cr.cols) {
        const x = L.left + (L.W - 1 - c);
        ctx.strokeRect((x + 0.2) * u, (cr.y + 0.04) * u, 0.6 * u, (CARRY_H - 0.08) * u);
      }
    }
    ctx.setLineDash([]);
    // 답 칸
    for (const row of L.rows) {
      for (let c = 0; c < L.W; c++) {
        const x = L.left + (L.W - 1 - c);
        if (!forAI) {
          ctx.fillStyle = '#f7f9fc';
          ctx.fillRect((x + 0.04) * u, row.y * u, 0.92 * u, ROW_H * u);
        }
        ctx.strokeStyle = forAI ? '#d9dee5' : '#9fb0c6';
        ctx.lineWidth = forAI ? 1 : 1.5;
        ctx.strokeRect((x + 0.04) * u, row.y * u, 0.92 * u, ROW_H * u);
      }
    }
  }

  drawInk(ctx = this.ink.getContext('2d'), { clear = true } = {}) {
    const u = this.u;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (clear) ctx.clearRect(0, 0, this.layout.width * u, this.layout.height * u);
    ctx.strokeStyle = '#14213d';
    ctx.fillStyle = '#14213d';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of this.strokes) {
      ctx.lineWidth = PEN_WIDTH * u;
      const pts = s.pts;
      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0][0] * u, pts[0][1] * u, (PEN_WIDTH * u) / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(pts[0][0] * u, pts[0][1] * u);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
        ctx.quadraticCurveTo(pts[i][0] * u, pts[i][1] * u, mx * u, my * u);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last[0] * u, last[1] * u);
      ctx.stroke();
    }
  }

  requestInk() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = null; this.drawInk(); });
  }

  // ---------- 펜 입력 ----------
  bindPointer() {
    const cv = this.ink;
    const toUnits = (e) => {
      const rect = cv.getBoundingClientRect();
      return [round3((e.clientX - rect.left) / this.u), round3((e.clientY - rect.top) / this.u)];
    };
    cv.addEventListener('pointerdown', (e) => {
      if (this.locked) return;
      if (this.penOnly && e.pointerType === 'touch') return; // 손바닥 터치 무시
      if (this.active != null) return;
      e.preventDefault();
      cv.setPointerCapture(e.pointerId);
      this.active = e.pointerId;
      const tool = e.button === 5 || (e.buttons & 32) ? 'eraser' : this.tool; // 펜 지우개 버튼
      this.curTool = tool;
      this.before = clone(this.strokes);
      const p = toUnits(e);
      if (tool === 'pen') {
        this.cur = { pts: [p] };
        this.strokes.push(this.cur);
      } else {
        this.eraseAt(p);
      }
      this.requestInk();
    });
    cv.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.active) return;
      e.preventDefault();
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of (evs.length ? evs : [e])) {
        const p = toUnits(ev);
        if (this.curTool === 'pen') {
          const last = this.cur.pts[this.cur.pts.length - 1];
          if (Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.012) this.cur.pts.push(p);
        } else {
          this.eraseAt(p);
        }
      }
      this.requestInk();
    });
    const end = (e) => {
      if (e.pointerId !== this.active) return;
      this.active = null;
      this.cur = null;
      if (JSON.stringify(this.before) !== JSON.stringify(this.strokes)) {
        this.undoStack.push(this.before);
        if (this.undoStack.length > 60) this.undoStack.shift();
        this.onChange(this.getStrokes());
      }
      this.before = null;
      this.requestInk();
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  eraseAt([x, y]) {
    const n = this.strokes.length;
    this.strokes = this.strokes.filter((s) => !s.pts.some((p) => Math.hypot(p[0] - x, p[1] - y) < ERASER_R));
    return n !== this.strokes.length;
  }

  setTool(t) { this.tool = t; }
  setPenOnly(v) { this.penOnly = v; }
  setLocked(v) { this.locked = v; }

  undo() {
    if (!this.undoStack.length) return;
    this.strokes = this.undoStack.pop();
    this.drawInk();
    this.onChange(this.getStrokes());
  }

  clearAll() {
    if (!this.strokes.length) return;
    this.undoStack.push(clone(this.strokes));
    this.strokes = [];
    this.drawInk();
    this.onChange(this.getStrokes());
  }

  getStrokes() { return clone(this.strokes); }

  // 칸 격자(부분곱·합계 줄) 안에 필기가 있는지
  hasInkInGrid() {
    const L = this.layout;
    const x0 = L.left, x1 = L.left + L.W;
    return this.strokes.some((s) => s.pts.some(([x, y]) =>
      x >= x0 && x <= x1 && L.rows.some((row) => y >= row.y && y <= row.y + ROW_H)));
  }

  // ---------- 오버레이: 틀린 칸, 칸별 입력, 정답 풀이 ----------
  setMarks(list) { this.ov.marks = list || []; this.renderOverlay(); }
  clearMarks() { this.ov.marks = []; this.renderOverlay(); }

  /** 칸별 숫자 입력 모드. vals를 직접 바꾸고, 칸을 누르면 onSelect(r,c) */
  showEntry(vals, sel, onSelect) {
    this.ov.entry = { vals, sel, onSelect };
    this.setLocked(true);
    this.renderOverlay();
  }
  updateEntry(sel) { if (this.ov.entry) { this.ov.entry.sel = sel; this.renderOverlay(); } }
  hideEntry() { this.ov.entry = null; this.setLocked(false); this.renderOverlay(); }

  /** 읽은 숫자를 학생 글씨 위에 작게 보여 준다 (AI 인식 결과나 직접 입력 값) */
  setReadings(vals) { this.ov.readings = vals; this.renderOverlay(); }

  showSolution(animate = true) {
    clearInterval(this.solTimer);
    const total = this.model.rows.length;
    if (!animate) { this.ov.solutionRows = total; this.renderOverlay(); return; }
    this.ov.solutionRows = 0;
    const step = () => {
      this.ov.solutionRows = Math.min(total, this.ov.solutionRows + 1);
      this.renderOverlay();
      if (this.ov.solutionRows >= total) clearInterval(this.solTimer);
    };
    this.solTimer = setInterval(step, 700);
    step();
  }
  /** 정답 풀이를 한 줄씩. 남은 줄이 있으면 true */
  stepSolution() {
    clearInterval(this.solTimer);
    const total = this.model.rows.length;
    this.ov.solutionRows = Math.min(total, this.ov.solutionRows + 1);
    this.renderOverlay();
    return this.ov.solutionRows < total;
  }
  hideSolution() { clearInterval(this.solTimer); this.ov.solutionRows = 0; this.renderOverlay(); }

  renderOverlay() {
    const u = this.u, ov = this.overlay;
    if (!u) return;
    ov.innerHTML = '';
    const place = (el, r, c) => {
      const rc = this.cellRect(r, c);
      el.style.left = (rc.x + 0.04) * u + 'px';
      el.style.top = rc.y * u + 'px';
      el.style.width = 0.92 * u + 'px';
      el.style.height = rc.h * u + 'px';
      ov.append(el);
      return el;
    };
    for (const m of this.ov.marks) {
      const el = document.createElement('div');
      el.className = 'mark mark-wrong';
      place(el, m.r, m.c);
    }
    if (this.ov.readings && !this.ov.entry) {
      this.ov.readings.forEach((row, r) => row.forEach((v, c) => {
        if (v === '') return;
        const el = document.createElement('div');
        el.className = 'reading';
        el.textContent = v;
        el.style.fontSize = 0.3 * u + 'px';
        place(el, r, c);
      }));
    }
    for (let r = 0; r < this.ov.solutionRows; r++) {
      const row = this.model.rows[r];
      for (let c = 0; c < this.model.W; c++) {
        const show = expectedAt(row, c).show;
        if (!show) continue;
        const el = document.createElement('div');
        el.className = 'sol-digit';
        el.textContent = show;
        el.style.fontSize = 0.62 * u + 'px';
        place(el, r, c);
      }
    }
    const ent = this.ov.entry;
    if (ent) {
      this.model.rows.forEach((_, r) => {
        for (let c = 0; c < this.model.W; c++) {
          const el = document.createElement('button');
          el.type = 'button';
          el.className = 'entry-cell' + (ent.sel && ent.sel.r === r && ent.sel.c === c ? ' selected' : '');
          el.setAttribute('aria-label', `${r + 1}번째 줄 오른쪽에서 ${c + 1}번째 칸`);
          const badge = document.createElement('span');
          badge.className = 'entry-val';
          badge.style.fontSize = 0.34 * u + 'px';
          badge.textContent = ent.vals[r][c];
          el.append(badge);
          el.addEventListener('click', () => ent.onSelect(r, c));
          place(el, r, c);
        }
      });
    }
  }
}

function clone(x) { return JSON.parse(JSON.stringify(x)); }
function round3(v) { return Math.round(v * 1000) / 1000; }
