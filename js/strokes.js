// 펜 획 좌표 압축: 이미지 대신 좌표를 0.01칸 단위 정수로 바꾸고, 앞 점과의 차이만 적는다.
// 형식: "v1:" + 획들을 ';'로 이음. 획 하나 = "x,y,dx,dy,dx,dy,..."
// 구글 시트 한 칸에는 5만 자까지 들어가므로 넘치면 점을 솎아 낸다.
// 학생이 키패드로 채운 칸 숫자는 뒤에 "|c=" + 줄들을 '/'로 이어 붙인다 (줄 = 왼쪽부터, 빈 칸은 '_').

const Q = 100;
export const MAX_CHARS = 45000;

export function encodeStrokes(strokes, step = 1) {
  const parts = strokes.map((s) => {
    const pts = s.pts.filter((_, i) => i % step === 0 || i === s.pts.length - 1);
    let px = 0, py = 0;
    const nums = [];
    pts.forEach(([x, y], i) => {
      const qx = Math.round(x * Q), qy = Math.round(y * Q);
      if (i === 0) nums.push(qx, qy);
      else if (qx !== px || qy !== py) nums.push(qx - px, qy - py);
      px = qx; py = qy;
    });
    return nums.join(',');
  });
  return 'v1:' + parts.join(';');
}

export function decodeStrokes(text) {
  if (!text || !text.startsWith('v1:')) return [];
  const body = text.slice(3).split('|')[0];
  if (!body) return [];
  return body.split(';').map((part) => {
    const n = part.split(',').map(Number);
    const pts = [];
    let x = 0, y = 0;
    for (let i = 0; i + 1 < n.length; i += 2) {
      x = i === 0 ? n[0] : x + n[i];
      y = i === 0 ? n[1] : y + n[i + 1];
      pts.push([x / Q, y / Q]);
    }
    return { pts };
  });
}

/** 칸 숫자 vals[r][c] (c = 오른쪽부터) ↔ "2133_/1422_" */
export function encodeCells(vals) {
  return vals.map((row) => [...row].reverse().map((v) => (/^\d$/.test(v) ? v : '_')).join('')).join('/');
}
export function decodeCells(text) {
  const m = /\|c=([0-9_/]+)/.exec(text || '');
  if (!m) return null;
  return m[1].split('/').map((row) => [...row].reverse().map((ch) => (ch === '_' ? '' : ch)));
}

/** 시트 한 칸에 들어가도록 필요하면 점을 솎아서 압축 (칸 숫자가 있으면 뒤에 붙임) */
export function encodeForSheet(strokes, cells = null) {
  const tail = cells ? '|c=' + encodeCells(cells) : '';
  const max = MAX_CHARS - tail.length;
  for (let step = 1; step <= 8; step *= 2) {
    const s = encodeStrokes(strokes, step);
    if (s.length <= max) return s + tail;
  }
  return encodeStrokes(strokes, 16).slice(0, max).replace(/[;,][^;,]*$/, '') + tail;
}
