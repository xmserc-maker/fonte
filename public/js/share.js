// Images à partager (Instagram, WhatsApp…) : carte de séance et battle card, dessinées sur un canvas.
import { fmtVolume, fmtDuration, fmtNum, bestSet, fmtSet, est1rm } from './util.js';
import { toast } from './ui.js';

const C = { bg: '#0b0c0e', card: '#15171b', line: '#2a2e36', text: '#f2f3f5', muted: '#959ca8', accent: '#c8ff2e', gold: '#ffc93c', red: '#ff5d5d', blue: '#5ab0ff' };
const AV = ['#c8ff2e', '#ff8a5b', '#5ab0ff', '#c79bff', '#ffd23c', '#4fe3c1', '#ff6b9a', '#b8c2cc'];
const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif';

// ---------- Comparaison de deux séances (battle) ----------
export function battleStats(w) {
  if (!w) return null;
  let maxW = 0, best1 = 0;
  for (const e of w.exercises) for (const s of e.sets) if (s.kind !== 'W') { maxW = Math.max(maxW, s.weight); best1 = Math.max(best1, est1rm(s.weight, s.reps)); }
  return { volume: w.volume, sets: w.sets_count, maxW, best1: Math.round(best1 * 10) / 10, prs: w.prs.length, exercises: w.exercises.length, duration: w.duration_s };
}
export const BATTLE_METRICS = [
  ['volume', 'Volume', (v) => fmtVolume(v)],
  ['sets', 'Séries', (v) => String(v)],
  ['maxW', 'Charge max', (v) => `${fmtNum(v)} kg`],
  ['best1', '1RM estimé', (v) => `${fmtNum(v)} kg`],
  ['prs', 'Records', (v) => String(v)],
  ['exercises', 'Exercices', (v) => String(v)]
];
export function battleResult(b) {
  const a = battleStats(b.challenger_workout), o = battleStats(b.opponent_workout);
  if (!a || !o) return null;
  let sa = 0, so = 0;
  const rows = BATTLE_METRICS.map(([k, label, fmt]) => {
    const win = a[k] > o[k] ? 'a' : o[k] > a[k] ? 'o' : '=';
    if (win === 'a') sa++; if (win === 'o') so++;
    return { k, label, a: fmt(a[k]), o: fmt(o[k]), win };
  });
  // égalité de points : le volume total départage
  let winner = sa > so ? 'challenger' : so > sa ? 'opponent' : null, tiebreak = false;
  if (!winner && a.volume !== o.volume) { winner = a.volume > o.volume ? 'challenger' : 'opponent'; tiebreak = true; }
  return { rows, sa, so, winner, tiebreak };
}

// ---------- Dessin ----------
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function text(ctx, s, x, y, { size = 40, weight = 700, color = C.text, align = 'left', max } = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
  let t = String(s);
  if (max) while (ctx.measureText(t).width > max && t.length > 2) t = t.slice(0, -2) + '…';
  ctx.fillText(t, x, y);
}
function avatar(ctx, u, x, y, r) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = AV[(u && u.color) || 0]; ctx.fill();
  const ini = (u?.display_name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  text(ctx, ini, x, y + r * 0.36, { size: r * 0.95, weight: 800, color: C.bg, align: 'center' });
}
function logo(ctx, x, y, size = 44, align = 'left') {
  ctx.save(); ctx.font = `italic 900 ${size}px ${FONT}`; ctx.fillStyle = C.accent; ctx.textAlign = align;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${size * 0.14}px`;
  ctx.fillText('FONTE', x, y); ctx.restore();
}
function canvas(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
  const g = ctx.createRadialGradient(w * 0.8, 0, 0, w * 0.8, 0, w); g.addColorStop(0, 'rgba(200,255,46,.18)'); g.addColorStop(1, 'rgba(200,255,46,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  return { c, ctx };
}
const dateFr = (t) => new Date(t).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

export function drawWorkout(w) {
  const W = 1080, H = 1350, { c, ctx } = canvas(W, H);
  logo(ctx, 80, 120);
  avatar(ctx, w.user, 120, 230, 44);
  text(ctx, w.user.display_name, 190, 225, { size: 40 }); text(ctx, dateFr(w.started_at), 190, 268, { size: 28, weight: 500, color: C.muted });
  text(ctx, w.title, 80, 390, { size: 76, weight: 900, max: W - 160 });
  const stats = [['Durée', fmtDuration(w.duration_s)], ['Volume', fmtVolume(w.volume)], ['Séries', String(w.sets_count)], ...(w.prs.length ? [['Records', `🏆 ${w.prs.length}`]] : [])];
  const sw = (W - 160) / stats.length;
  stats.forEach(([l, v], i) => { text(ctx, l.toUpperCase(), 80 + i * sw, 480, { size: 24, weight: 700, color: C.muted }); text(ctx, v, 80 + i * sw, 540, { size: 50, weight: 800, color: l === 'Records' ? C.gold : C.text }); });
  rr(ctx, 60, 600, W - 120, 640, 36); ctx.fillStyle = C.card; ctx.fill(); ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.stroke();
  const ex = w.exercises.slice(0, 8);
  ex.forEach((e, i) => {
    const y = 680 + i * 72;
    const pr = w.prs.find((p) => p.exercise_id === e.exercise_id);
    text(ctx, `${e.sets.filter((s) => s.kind !== 'W').length}×`, 110, y, { size: 34, weight: 600, color: C.muted });
    text(ctx, e.name, 180, y, { size: 36, weight: 700, max: 520 });
    text(ctx, `${pr ? '🏆 ' : ''}${fmtSet(bestSet(e.sets, e.type), e.type)}`, W - 110, y, { size: 34, weight: 700, color: pr ? C.gold : C.accent, align: 'right' });
  });
  if (w.exercises.length > 8) text(ctx, `+ ${w.exercises.length - 8} autres exercices`, 110, 680 + 8 * 72, { size: 30, weight: 600, color: C.muted });
  text(ctx, 'Noté avec Fonte', W / 2, H - 50, { size: 28, weight: 600, color: C.muted, align: 'center' });
  return c;
}

export function drawBattle(b) {
  const W = 1080, H = 1350, { c, ctx } = canvas(W, H);
  const res = battleResult(b);
  logo(ctx, W / 2, 110, 44, 'center');
  text(ctx, 'BATTLE', W / 2, 200, { size: 88, weight: 900, align: 'center' });
  const cols = [[b.challenger, b.challenger_workout, W * 0.27, 'challenger'], [b.opponent, b.opponent_workout, W * 0.73, 'opponent']];
  for (const [u, w, x, side] of cols) {
    const win = res && res.winner === side;
    if (win) { ctx.beginPath(); ctx.arc(x, 330, 92, 0, Math.PI * 2); ctx.strokeStyle = C.gold; ctx.lineWidth = 8; ctx.stroke(); }
    avatar(ctx, u, x, 330, 78);
    text(ctx, u.display_name, x, 460, { size: 42, align: 'center', max: 420 });
    text(ctx, w ? w.title : 'En attente…', x, 505, { size: 28, weight: 500, color: C.muted, align: 'center', max: 420 });
    if (win) text(ctx, '👑 VAINQUEUR', x, 560, { size: 30, weight: 800, color: C.gold, align: 'center' });
  }
  text(ctx, 'VS', W / 2, 355, { size: 64, weight: 900, color: C.red, align: 'center' });
  rr(ctx, 60, 600, W - 120, 600, 36); ctx.fillStyle = C.card; ctx.fill(); ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.stroke();
  if (res) {
    res.rows.forEach((r, i) => {
      const y = 690 + i * 88;
      text(ctx, r.label.toUpperCase(), W / 2, y - 6, { size: 24, weight: 700, color: C.muted, align: 'center' });
      text(ctx, r.a, W * 0.27, y + 6, { size: 42, weight: 800, color: r.win === 'a' ? C.accent : C.text, align: 'center' });
      text(ctx, r.o, W * 0.73, y + 6, { size: 42, weight: 800, color: r.win === 'o' ? C.accent : C.text, align: 'center' });
    });
    text(ctx, `${res.sa} – ${res.so}${res.tiebreak ? ' · au volume' : ''}`, W / 2, 1270, { size: 54, weight: 900, align: 'center' });
  } else {
    const a = battleStats(b.challenger_workout);
    BATTLE_METRICS.forEach(([k, label, fmt], i) => {
      const y = 690 + i * 88;
      text(ctx, label.toUpperCase(), W / 2, y - 6, { size: 24, weight: 700, color: C.muted, align: 'center' });
      text(ctx, a ? fmt(a[k]) : '–', W * 0.27, y + 6, { size: 42, weight: 800, align: 'center' });
      text(ctx, '?', W * 0.73, y + 6, { size: 42, weight: 800, color: C.muted, align: 'center' });
    });
    text(ctx, 'Relève le défi sur Fonte', W / 2, 1270, { size: 40, weight: 800, color: C.accent, align: 'center' });
  }
  return c;
}

// Partage natif (téléphone) ou téléchargement
export async function shareCanvas(c, name, title) {
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const file = new File([blob], `${name}.png`, { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  toast('Image enregistrée');
}
