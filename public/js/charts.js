import { raw, esc, fmtNum } from './util.js';

const W = 340;

// Courbe : points = [{ x: timestamp, y: nombre }]
export function lineChart(points, { height = 160, unit = '', fmt = fmtNum } = {}) {
  if (!points.length) return raw('<div class="chart-empty">Pas encore de données</div>');
  const pad = { l: 8, r: 8, t: 22, b: 20 };
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  let minY = Math.min(...ys), maxY = Math.max(...ys);
  if (minY === maxY) { minY -= 1; maxY += 1; }
  const span = maxY - minY;
  minY -= span * 0.12; maxY += span * 0.12;
  const minX = Math.min(...xs), maxX = Math.max(...xs) === minX ? minX + 1 : Math.max(...xs);
  const X = (x) => pad.l + ((x - minX) / (maxX - minX)) * (W - pad.l - pad.r);
  const Y = (y) => pad.t + (1 - (y - minY) / (maxY - minY)) * (height - pad.t - pad.b);
  const pts = points.length === 1 ? [{ x: minX, y: ys[0] }, { x: maxX, y: ys[0] }] : points;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join('');
  const area = `${d}L${X(pts[pts.length - 1].x).toFixed(1)},${height - pad.b}L${X(pts[0].x).toFixed(1)},${height - pad.b}Z`;
  const best = points.reduce((a, b) => (b.y >= a.y ? b : a));
  const last = points[points.length - 1];
  const date = (t) => new Date(t).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  const gid = 'g' + Math.random().toString(36).slice(2, 8);
  const grid = [0.25, 0.5, 0.75].map((f) => `<line x1="${pad.l}" x2="${W - pad.r}" y1="${pad.t + f * (height - pad.t - pad.b)}" y2="${pad.t + f * (height - pad.t - pad.b)}" class="grid"/>`).join('');
  const dots = points.length <= 40 ? points.map((p) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="2.6" class="dot"/>`).join('') : '';
  // Valeur de chaque point (jusqu'à 12 points ; au-delà : premier et dernier). Au-dessus du point,
  // ou en dessous s'il est dans un creux, pour ne pas chevaucher la courbe.
  const labelled = points.length <= 12 ? points : [points[0], last];
  const values = labelled.filter((p) => p !== best).map((p) => {
    const i = points.indexOf(p);
    const nb = [points[i - 1], points[i + 1]].filter(Boolean);
    const below = nb.length && nb.every((n) => n.y > p.y);
    const y = below ? Math.min(Y(p.y) + 14, height - pad.b - 2) : Math.max(Y(p.y) - 8, 10);
    return `<text x="${Math.min(Math.max(X(p.x), 18), W - 18).toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" class="lbl val">${esc(fmt(p.y))}</text>`;
  }).join('');
  return raw(`<svg class="chart" viewBox="0 0 ${W} ${height}" role="img" aria-label="Évolution">
    <defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="area-top"/><stop offset="1" class="area-bottom"/></linearGradient></defs>
    ${grid}
    <path d="${area}" fill="url(#${gid})"/>
    <path d="${d}" class="line"/>
    ${dots}
    ${values}
    <circle cx="${X(best.x).toFixed(1)}" cy="${Y(best.y).toFixed(1)}" r="4.5" class="best"/>
    <text x="${Math.min(Math.max(X(best.x), 40), W - 40).toFixed(1)}" y="${Math.max(Y(best.y) - 9, 11).toFixed(1)}" text-anchor="middle" class="lbl strong">${esc(fmt(best.y))}${esc(unit)}</text>
    <text x="${pad.l}" y="${height - 4}" class="lbl">${esc(date(minX))}</text>
    <text x="${W - pad.r}" y="${height - 4}" text-anchor="end" class="lbl">${esc(date(last.x))}</text>
  </svg>`);
}

// Barres verticales : items = [{ label, value, highlight }]
export function barChart(items, { height = 130, fmt = fmtNum } = {}) {
  const max = Math.max(1, ...items.map((i) => i.value));
  const pad = { t: 16, b: 18 };
  const bw = W / items.length;
  const bars = items.map((it, i) => {
    const h = (it.value / max) * (height - pad.t - pad.b);
    const x = i * bw + bw * 0.18, w = bw * 0.64;
    const y = height - pad.b - h;
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${Math.max(h, it.value ? 2 : 0).toFixed(1)}" rx="3" class="${it.highlight ? 'bar hi' : 'bar'}"/>
      ${it.label ? `<text x="${(x + w / 2).toFixed(1)}" y="${height - 4}" text-anchor="middle" class="lbl">${esc(it.label)}</text>` : ''}
      ${it.highlight && it.value ? `<text x="${(x + w / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" class="lbl strong">${esc(fmt(it.value))}</text>` : ''}`;
  }).join('');
  return raw(`<svg class="chart" viewBox="0 0 ${W} ${height}" role="img" aria-label="Histogramme">${bars}</svg>`);
}

// Barres horizontales (répartition musculaire)
export function hBars(items) {
  if (!items.length) return raw('<div class="chart-empty">Aucune série sur les 30 derniers jours</div>');
  const max = Math.max(...items.map((i) => i.value));
  const rowH = 26;
  const h = items.length * rowH;
  const rows = items.map((it, i) => {
    const w = Math.max(4, (it.value / max) * 200);
    const y = i * rowH;
    return `<text x="0" y="${y + 17}" class="lbl lg">${esc(it.label)}</text>
      <rect x="112" y="${y + 6}" width="${w.toFixed(1)}" height="14" rx="4" class="bar hi"/>
      <text x="${(118 + w).toFixed(1)}" y="${y + 17}" class="lbl lg">${esc(it.value)}</text>`;
  }).join('');
  return raw(`<svg class="chart" viewBox="0 0 ${W} ${h}" role="img" aria-label="Répartition">${rows}</svg>`);
}

// Carte de chaleur type GitHub sur ~17 semaines
export function heatmap(timestamps, weeks = 17) {
  const counts = new Map();
  for (const t of timestamps) {
    const d = new Date(t); d.setHours(0, 0, 0, 0);
    counts.set(d.getTime(), (counts.get(d.getTime()) || 0) + 1);
  }
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const dow = (today.getDay() + 6) % 7;
  const start = new Date(today); start.setDate(today.getDate() - dow - (weeks - 1) * 7);
  const cell = 16, gap = 4;
  let rects = '';
  for (let w = 0; w < weeks; w++) {
    for (let d = 0; d < 7; d++) {
      const day = new Date(start); day.setDate(start.getDate() + w * 7 + d);
      if (day > today) continue;
      const n = counts.get(day.getTime()) || 0;
      rects += `<rect x="${w * (cell + gap) + 18}" y="${d * (cell + gap)}" width="${cell}" height="${cell}" rx="3.5" class="hm l${Math.min(n, 2)}"><title>${day.toLocaleDateString('fr-FR')}${n ? ` · ${n} séance${n > 1 ? 's' : ''}` : ''}</title></rect>`;
    }
  }
  const labels = ['L', '', 'M', '', 'V', '', 'D'].map((l, i) => (l ? `<text x="0" y="${i * (cell + gap) + 12}" class="lbl">${l}</text>` : '')).join('');
  const vw = weeks * (cell + gap) + 18;
  return raw(`<svg class="chart heatmap" viewBox="0 0 ${vw} ${7 * (cell + gap)}" role="img" aria-label="Régularité">${labels}${rects}</svg>`);
}

// Anneau de progression (objectif hebdo)
export function ring(value, goal, label) {
  const r = 30, c = 2 * Math.PI * r;
  const p = Math.min(1, goal ? value / goal : 0);
  return raw(`<svg class="ring" viewBox="0 0 80 80" role="img" aria-label="${esc(label)}">
    <circle cx="40" cy="40" r="${r}" class="ring-bg"/>
    <circle cx="40" cy="40" r="${r}" class="ring-fg${p >= 1 ? ' done' : ''}" stroke-dasharray="${(c * p).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 40 40)"/>
    <text x="40" y="38" text-anchor="middle" class="ring-n">${value}/${goal}</text>
    <text x="40" y="53" text-anchor="middle" class="ring-l">${esc(label)}</text>
  </svg>`);
}
