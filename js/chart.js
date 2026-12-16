// 막대 그래프 (학생 기록 화면, 교사 화면에서 같이 씀)

/** 막대 그래프 하나 (한 가지 값, 한 가지 색). 마우스·펜을 올리면 값이 보이고, 표로도 볼 수 있다 */
export function barChart(host, data, { max, ticks, unit, name, title = '최근 2주' }) {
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
  let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${title} ${name} 막대 그래프">`;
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
    // 날짜 글자가 겹치지 않게, 맨 오른쪽(오늘)부터 몇 칸 걸러 하나씩
    if ((data.length - 1 - i) % Math.ceil(data.length / 8) === 0) svg += `<text x="${cx}" y="${H - 8}" class="tick" text-anchor="middle">${d.label}</text>`;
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
