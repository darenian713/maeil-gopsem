// 풀이판: 인쇄된 문제 + 칸 격자(배경) + 펜 필기(잉크) + 표시용 덧그림(오버레이)
// 좌표는 모두 "칸 단위"(칸 한 개 = 1)로 저장해서 화면 크기가 바뀌어도 필기가 그대로 맞는다.
import { buildModel, expectedAt } from './grid.js';

const ROW_H = 1;
const PEN_WIDTH = 0.07;
const ERASER_R = 0.28;
// 칸 아무 곳이나 짧게 톡 누르면 그 칸을 고르고 키패드로 숫자를 넣는다. 움직이면 손글씨.
// 키패드로 넣은 숫자는 칸 오른쪽 아래 귀퉁이의 작은 네모에 보여서 손글씨를 가리지 않는다
const BOX = 0.3;
const BOX_PAD = 0.06;
const TAP_MOVE = 0.08; // 이보다 많이 움직이면 글씨
const TAP_MS = 400;

// 받아올림은 칸 없이 빈 공간에 자유롭게 쓴다 (채점하지 않음).
// 곱셈 받아올림: 곱해지는 수 위 넓은 공간 (곱하는 수 자리 수가 많을수록 넓게).
// 부분곱 덧셈 받아올림: 합 가로줄 바로 위 공간.
export function makeLayout(model) {
  const left = 1; // × 기호 칸
  const nMul = String(model.b).length;
  const carryTop = nMul === 1 ? 1.0 : nMul === 2 ? 1.3 : 1.6;
  let y = 0.1 + carryTop;
  const printed = [];
  printed.push({ text: String(model.a), y }); y += 1;
  printed.push({ text: String(model.b), y, times: true }); y += 1;
  const lines = [y + 0.08];
  y += 0.25;
  const rows = [];
  model.rows.forEach((row, r) => {
    if (row.kind === 'sum') {
      y += 0.5; // 덧셈 받아올림 공간
      lines.push(y + 0.04); y += 0.2;
    }
    rows.push({ r, y });
    y += ROW_H + 0.1;
  });
  return { W: model.W, left, width: left + model.W + 0.35, height: y + 0.1, printed, lines, rows };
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
    // 둘레(안내 글, 화면 돌리기 등)가 바뀌어 풀이판 자리가 달라지면 다시 맞춘다
    if (typeof ResizeObserver !== 'undefined') {
      this.hostSize = [host.clientWidth, host.clientHeight];
      this.ro = new ResizeObserver(() => {
        const size = [host.clientWidth, host.clientHeight];
        if (size[0] === this.hostSize[0] && size[1] === this.hostSize[1]) return;
        this.hostSize = size;
        cancelAnimationFrame(this.roRaf);
        this.roRaf = requestAnimationFrame(() => this.fit());
      });
      this.ro.observe(host);
    }
  }

  destroy() { clearInterval(this.solTimer); this.ro?.disconnect(); cancelAnimationFrame(this.roRaf); this.host.innerHTML = ''; }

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
      if (this.penOnly && e.pointerType === 'touch') {
        // 손바닥 터치는 글씨로 쓰지 않지만, 손가락으로 가운데 네모를 톡 누르는 것은 받는다
        const p = toUnits(e);
        if (this.boxAt(p)) this.touchTap = { id: e.pointerId, p, t: Date.now() };
        return;
      }
      if (this.active != null) return;
      e.preventDefault();
      cv.setPointerCapture(e.pointerId);
      this.active = e.pointerId;
      const tool = e.button === 5 || (e.buttons & 32) ? 'eraser' : this.tool; // 펜 지우개 버튼
      this.curTool = tool;
      this.before = clone(this.strokes);
      const p = toUnits(e);
      this.down = { p, t: Date.now() };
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
    const isTap = (start, pts) => Date.now() - start.t < TAP_MS
      && pts.every(([x, y]) => Math.hypot(x - start.p[0], y - start.p[1]) < TAP_MOVE);
    const end = (e) => {
      if (this.touchTap && e.pointerId === this.touchTap.id) {
        const tt = this.touchTap;
        this.touchTap = null;
        const box = this.boxAt(tt.p);
        if (box && e.type === 'pointerup' && isTap(tt, [toUnits(e)])) this.ov.entry.onSelect(box.r, box.c);
        return;
      }
      if (e.pointerId !== this.active) return;
      this.active = null;
      // 가운데 네모를 짧게 톡 누른 것이면 점을 찍지 않고 칸을 고른다
      const box = this.curTool === 'pen' && this.cur && this.boxAt(this.down.p);
      if (box && e.type === 'pointerup' && isTap(this.down, this.cur.pts)) {
        this.strokes = this.before;
        this.before = null;
        this.cur = null;
        this.requestInk();
        this.ov.entry.onSelect(box.r, box.c);
        return;
      }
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

  /** 점 p가 어떤 칸 위인지 (키패드 입력 중일 때만) */
  boxAt([x, y]) {
    const ent = this.ov.entry;
    if (!ent || !ent.onSelect) return null;
    const L = this.layout;
    for (const row of L.rows) {
      if (y < row.y || y > row.y + ROW_H) continue;
      for (let c = 0; c < L.W; c++) {
        const x0 = L.left + (L.W - 1 - c);
        if (x >= x0 && x <= x0 + 1) return { r: row.r, c };
      }
    }
    return null;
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

  /**
   * 칸에 키패드로 숫자 채우기. 숫자는 칸 가운데 크게 보이고, 펜은 칸 밖(받아올림 공간)에서 그대로 쓴다.
   * vals는 밖에서 바꾸고 renderOverlay/updateEntry로 다시 그린다. 칸을 누르면 onSelect(r,c) (없으면 보기 전용)
   */
  showEntry(vals, sel, onSelect) {
    this.ov.entry = { vals, sel, onSelect };
    this.renderOverlay();
  }
  updateEntry(sel) { if (this.ov.entry) { this.ov.entry.sel = sel; this.renderOverlay(); } }
  hideEntry() { this.ov.entry = null; this.renderOverlay(); }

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
          const rc = this.cellRect(r, c);
          const el = document.createElement('div');
          const selected = ent.sel && ent.sel.r === r && ent.sel.c === c;
          el.className = 'type-cell' + (selected ? ' selected' : '') + (selected && ent.sel.dir === 'right' ? ' to-right' : '')
            + (ent.onSelect ? '' : ' static');
          const v = ent.vals[r]?.[c] || '';
          if (!v) el.classList.add('empty');
          el.textContent = v;
          el.style.left = (rc.x + 0.96 - BOX_PAD - BOX) * u + 'px';
          el.style.top = (rc.y + ROW_H - BOX_PAD - BOX) * u + 'px';
          el.style.width = el.style.height = BOX * u + 'px';
          el.style.fontSize = BOX * 0.8 * u + 'px';
          if (selected) {
            // 고른 칸은 칸 테두리 전체를 파랗게 (가운데는 비워 손글씨가 보이게)
            const ring = document.createElement('div');
            ring.className = 'type-ring';
            ring.style.left = (rc.x + 0.04) * u + 'px';
            ring.style.top = rc.y * u + 'px';
            ring.style.width = 0.92 * u + 'px';
            ring.style.height = ROW_H * u + 'px';
            ov.append(ring);
          }
          ov.append(el);
        }
      });
    }
    for (const m of this.ov.marks) {
      const el = document.createElement('div');
      el.className = 'mark mark-wrong';
      place(el, m.r, m.c);
    }
  }
}

function clone(x) { return JSON.parse(JSON.stringify(x)); }
function round3(v) { return Math.round(v * 1000) / 1000; }
