// Analyses de composition corporelle (Visbody…) : affichage façon rapport, comparaison entre dates, évolution.
import { html, raw, $, delegate, icon, fmtNum, fmtDate, store } from './util.js';
import { api } from './api.js';
import { sheet, toast, toastError, confirmBox } from './ui.js';
import { lineChart } from './charts.js';
import { bodyMap } from './body.js';
import { pickImportFile } from './views-account.js';

// good : sens souhaitable d'une évolution (up, down) ou neutre (null)
export const METRICS = [
  { k: 'WT', label: 'Poids', short: 'Poids', unit: 'kg', dec: 1, good: null, group: 'Composition',
    info: 'Ton poids total mesuré par la machine. Seul, il ne dit pas si tu prends du muscle ou de la graisse : regarde-le avec la masse grasse et la masse musculaire.' },
  { k: 'SM', label: 'Muscle squelettique', short: 'MMS', unit: 'kg', dec: 1, good: 'up', group: 'Composition',
    info: 'Les muscles attachés aux os, ceux que tu travailles à la salle. C’est l’indicateur le plus direct de ta prise de muscle.' },
  { k: 'BFM', label: 'Masse grasse', short: 'MGC', unit: 'kg', dec: 1, good: 'down', group: 'Composition',
    info: 'La quantité de graisse de ton corps, en kg. Une partie est indispensable (hormones, protection des organes). Sous la plage, tes réserves sont très basses ; au-dessus, l’excès de graisse augmente les risques pour la santé.' },
  { k: 'PBF', label: 'Taux de graisse', short: 'TGC', unit: '%', dec: 1, good: 'down', group: 'Composition',
    info: 'Le pourcentage de ton poids qui est de la graisse. Plage normale pour un homme : 10 à 20 %. Sous 10 %, tu es très sec, typique d’un physique d’athlète, mais difficile à tenir longtemps.' },
  { k: 'FFM', label: 'Masse maigre', short: 'MMC', unit: 'kg', dec: 1, good: 'up', group: 'Composition',
    info: 'Tout ce qui n’est pas de la graisse : muscles, os, organes et eau. Elle augmente quand tu prends du muscle.' },
  { k: 'LM', label: 'Masse musculaire', short: 'MM', unit: 'kg', dec: 1, good: 'up', group: 'Composition',
    info: 'L’ensemble des muscles du corps, y compris les muscles des organes et l’eau qu’ils contiennent. Plus large que le muscle squelettique.' },
  { k: 'TBW', label: 'Eau corporelle totale', short: 'Eau', unit: 'kg', dec: 1, good: 'up', group: 'Eau et nutrition',
    info: 'Toute l’eau de ton corps, environ 60 % du poids chez un homme. Les muscles en contiennent beaucoup : plus de muscle, plus d’eau.' },
  { k: 'ICW', label: 'Eau intracellulaire', short: 'EIC', unit: 'kg', dec: 1, good: 'up', group: 'Eau et nutrition',
    info: 'L’eau à l’intérieur des cellules, surtout dans les muscles. Elle monte avec ta masse musculaire.' },
  { k: 'ECW', label: 'Eau extracellulaire', short: 'EEC', unit: 'kg', dec: 1, good: null, group: 'Eau et nutrition',
    info: 'L’eau hors des cellules : sang, lymphe, liquide entre les cellules. Elle peut augmenter avec de l’inflammation ou après un entraînement très intense.' },
  { k: 'ECWRATIO', label: 'Ratio eau extra / totale', short: 'EEC/ET', unit: '', dec: 3, good: 'down', group: 'Eau et nutrition',
    info: 'La part de l’eau extracellulaire dans l’eau totale. Entre 0,36 et 0,39, c’est l’équilibre. Au-dessus, ça peut signaler de la rétention d’eau ou de l’inflammation (grosses courbatures, fatigue, manque de sommeil).' },
  { k: 'PROTEIN', label: 'Protéines', short: 'Prot.', unit: 'kg', dec: 1, good: 'up', group: 'Eau et nutrition',
    info: 'La masse de protéines de ton corps, principalement dans les muscles. Elle reflète ta masse musculaire et un apport suffisant en protéines.' },
  { k: 'TM', label: 'Minéraux', short: 'Sels', unit: 'kg', dec: 1, good: 'up', group: 'Eau et nutrition',
    info: 'Les minéraux du corps (« sel inorganique »), surtout dans les os : calcium, phosphore… Une valeur normale ou haute indique une bonne densité osseuse.' },
  { k: 'BMI', label: 'IMC', short: 'IMC', unit: 'kg/m²', dec: 1, good: null, group: 'Santé et métabolisme',
    info: 'Indice de masse corporelle : poids divisé par la taille au carré. Simple mais trompeur chez les sportifs : beaucoup de muscle peut donner un IMC élevé sans excès de graisse.' },
  { k: 'BMR', label: 'Métabolisme de base', short: 'MB', unit: 'kcal/j', dec: 0, good: 'up', group: 'Santé et métabolisme',
    info: 'Les calories que ton corps brûle au repos complet sur 24 h. Il augmente avec la masse musculaire. C’est la base de ton besoin calorique, à laquelle s’ajoutent ton activité et tes séances.' },
  { k: 'METABOLICAGE', label: 'Âge métabolique', short: 'Âge mét.', unit: 'ans', dec: 0, good: 'down', group: 'Santé et métabolisme',
    info: 'L’âge auquel correspond ton métabolisme de base par rapport à la moyenne. Égal ou inférieur à ton âge réel, c’est bon signe.' },
  { k: 'WHR', label: 'Rapport taille / hanches', short: 'RTH', unit: '', dec: 2, good: 'down', group: 'Santé et métabolisme',
    info: 'Le tour de taille divisé par le tour de hanches. Il montre où se place la graisse : un rapport bas veut dire peu de graisse au niveau du ventre.' },
  { k: 'vaGrade', label: 'Graisse viscérale', short: 'Viscérale', unit: 'niveau', dec: 0, good: 'down', group: 'Santé et métabolisme',
    info: 'La graisse placée autour des organes, dans le ventre. Niveau 1 à 9 : normal. À partir de 10 : à surveiller, c’est la graisse la plus liée aux risques cardio-vasculaires.' }
];
const BY_KEY = Object.fromEntries(METRICS.map((m) => [m.k, m]));
const SEGMENTS = [['left_arm', 'Bras gauche'], ['right_arm', 'Bras droit'], ['trunk', 'Tronc'], ['left_leg', 'Jambe gauche'], ['right_leg', 'Jambe droite']];
const INFO = {
  score: 'La note globale de ta composition corporelle calculée par la machine, sur 100. Elle combine muscle, graisse et équilibre général.',
  segments: 'La répartition de ta masse musculaire et de ta masse grasse par segment : bras, jambes et tronc. Utile pour repérer un déséquilibre gauche / droite ou haut / bas du corps. Bas, normal et élevé sont comparés à une personne de ta taille et de ton poids.',
  ranges: 'Les plages « Bas / Normal / Élevé » sont calculées par la machine pour ta taille, ton âge et ton sexe. Pour un sportif, être « élevé » en muscle et « bas » en graisse est souvent l’objectif.'
};

const fmtV = (m, v) => (v === null || v === undefined ? '–' : m.dec === 0 ? fmtNum(Math.round(v)) : Number(v).toLocaleString('fr-FR', { minimumFractionDigits: m.dec, maximumFractionDigits: m.dec }));
const statusOf = (x) => (!x || x.l === undefined || x.h === undefined ? null : x.v < x.l ? 'low' : x.v > x.h ? 'high' : 'normal');
const STATUS_LABEL = { low: 'Bas', normal: 'Normal', high: 'Élevé', 1: 'Bas', 2: 'Normal', 3: 'Élevé' };
const segStatus = (s) => ({ 1: 'low', 2: 'normal', 3: 'high' }[s] || 'normal');
const dateShort = (d) => fmtDate(new Date(d + 'T12:00:00').getTime(), { day: 'numeric', month: 'short', year: '2-digit' });

// Barre Bas / Normal / Élevé avec le curseur de la valeur (SVG : pas de style inline, compatible CSP)
function rangeBar(x) {
  if (!x || x.l === undefined || x.h === undefined) return '';
  const span = x.h - x.l || 1;
  const min = x.l - span, max = x.h + span;
  const pos = (v) => {
    if (v <= x.l) return Math.max(2, ((v - min) / (x.l - min)) * 100);
    if (v >= x.h) return Math.min(298, 200 + ((v - x.h) / (max - x.h)) * 100);
    return 100 + ((v - x.l) / span) * 100;
  };
  const p = pos(x.v);
  return raw(`<svg class="range-bar" viewBox="0 0 300 30" role="img" aria-label="Plage">
    <rect x="0" y="12" width="98" height="6" rx="3" class="rb-low"/><rect x="101" y="12" width="98" height="6" rx="3" class="rb-normal"/><rect x="202" y="12" width="98" height="6" rx="3" class="rb-high"/>
    <text x="100" y="8" text-anchor="middle" class="rb-t">${fmtNum(x.l)}</text><text x="200" y="8" text-anchor="middle" class="rb-t">${fmtNum(x.h)}</text>
    <path d="M${p.toFixed(1)} 20 l-5 8 h10 z" class="rb-mark"/></svg>`);
}

function deltaChip(m, cur, prev) {
  if (!prev || prev.v === undefined || cur.v === undefined) return '';
  const d = cur.v - prev.v;
  const r = Math.round(d * 10 ** m.dec) / 10 ** m.dec;
  if (!r) return html`<span class="delta same">=</span>`;
  const good = m.good === null ? 'neutral' : (r > 0) === (m.good === 'up') ? 'good' : 'bad';
  return html`<span class="delta ${good}">${r > 0 ? '▲' : '▼'} ${r > 0 ? '+' : ''}${fmtV(m, r)}</span>`;
}

function infoSheet(title, text, extra = '') {
  sheet(title, html`<div class="stack"><p>${text}</p>${extra}<p class="muted small">${INFO.ranges}</p></div>`);
}

// ================= SECTION « ANALYSE CORPORELLE » =================
export async function bodyScanSection(box) {
  let scans = [];
  try { scans = await api('/body-scans'); } catch (e) { box.innerHTML = html`<p class="muted small">${e.message}</p>`.s; return; }
  let sel = scans.length - 1;
  let cmp = scans.length > 1 ? sel - 1 : -1;
  let metric = store.get('scanMetric', 'SM');
  let segMode = 'muscle';
  let view = 'report';

  const draw = () => {
    if (!scans.length) {
      box.innerHTML = html`<div class="card scan-empty">
        <h3>Analyse corporelle</h3>
        <p class="muted small">Tu passes sur une machine d’analyse (Visbody, InBody…) ? Ajoute tes résultats ici pour suivre muscle, graisse, eau et métabolisme dans le temps.</p>
        <div class="row gap"><button class="btn primary grow" data-act="scanimport">${icon('download')} Importer un fichier</button>
        <button class="btn grow" data-act="scanadd">${icon('plus')} Saisir</button></div></div>`.s;
      return;
    }
    const s = scans[sel], c = cmp >= 0 ? scans[cmp] : null;
    const groups = [...new Set(METRICS.map((m) => m.group))];
    const highlights = [['SM', 'Muscle'], ['PBF', 'Graisse'], ['WT', 'Poids'], ['BMR', 'Métabolisme']];
    box.innerHTML = html`<div class="stack scan">
      <div class="scan-top">
        <div class="grow"><h3 class="section-title">Analyse corporelle</h3><small class="muted">${s.device || s.source} · ${scans.length} analyse${scans.length > 1 ? 's' : ''}</small></div>
        <button class="icon-btn" data-act="scanmenu" aria-label="Options">${icon('more')}</button>
      </div>
      <div class="chips scroll-x">${scans.map((x, i) => html`<button class="chip ${i === sel ? 'on' : ''}" data-act="scansel" data-i="${i}">${dateShort(x.date)}</button>`).reverse()}</div>
      ${scans.length > 1 ? html`<label class="compare-row"><span>Comparer avec</span>
        <select class="input" data-cmp><option value="-1">Aucune</option>${scans.map((x, i) => (i === sel ? '' : html`<option value="${i}" ${i === cmp ? 'selected' : ''}>${dateShort(x.date)}</option>`))}</select></label>` : ''}

      <div class="card scan-hero">
        ${s.score ? html`<button class="score-ring" data-act="info" data-k="score">${raw(`<svg viewBox="0 0 80 80"><circle cx="40" cy="40" r="32" class="ring-bg"/><circle cx="40" cy="40" r="32" class="ring-fg" stroke-dasharray="${(2 * Math.PI * 32 * s.score / 100).toFixed(1)} 999" transform="rotate(-90 40 40)"/><text x="40" y="44" text-anchor="middle" class="ring-n">${s.score}</text><text x="40" y="57" text-anchor="middle" class="ring-l">/100</text></svg>`)}
          ${c && c.score ? deltaChip({ dec: 0, good: 'up' }, { v: s.score }, { v: c.score }) : ''}</button>` : ''}
        <div class="grow hero-stats">${highlights.map(([k, l]) => { const m = BY_KEY[k], x = s.metrics[k]; return x ? html`<div><small>${l}</small><b>${fmtV(m, x.v)} <i>${m.unit}</i></b>${c ? deltaChip(m, x, c.metrics[k]) : ''}</div>` : ''; })}</div>
      </div>
      <p class="scan-summary">${summary(s)}</p>

      <div class="seg">${[['report', 'Rapport'], ['evo', 'Évolution'], ['table', 'Tableau']].map(([k, l]) => html`<button class="${view === k ? 'on' : ''}" data-act="scanview" data-v="${k}">${l}</button>`)}</div>

      ${view === 'report' ? html`
        ${groups.map((g) => html`<div class="list-label">${g}</div>
          <div class="metric-grid">${METRICS.filter((m) => m.group === g && s.metrics[m.k]).map((m) => {
            const x = s.metrics[m.k], st = statusOf(x);
            return html`<div class="metric-card">
              <div class="mc-head"><span>${m.label} <small class="muted">${m.short !== m.label ? m.short : ''}</small></span>
                <button class="info-btn sm" data-act="info" data-k="${m.k}" aria-label="À quoi ça correspond ?">i</button></div>
              <div class="mc-val"><b>${fmtV(m, x.v)}</b> <small>${m.unit}</small>${st ? html`<span class="st st-${st}">${STATUS_LABEL[st]}</span>` : ''}</div>
              ${c ? html`<div class="mc-delta">${deltaChip(m, x, c.metrics[m.k])}<small class="muted">vs ${dateShort(c.date)}</small></div>` : ''}
              ${rangeBar(x)}
            </div>`;
          })}</div>`)}
        ${Object.keys(s.segments || {}).length ? html`<div class="list-label row"><span class="grow">Analyse par segment</span><button class="info-btn sm" data-act="info" data-k="segments" aria-label="Explication">i</button></div>
          <div class="card seg-card">
            <div class="seg">${[['muscle', 'Muscle'], ['fat', 'Graisse']].map(([k, l]) => html`<button class="${segMode === k ? 'on' : ''}" data-act="segmode" data-v="${k}">${l}</button>`)}</div>
            <div class="seg-figure">
              ${segBox(s, c, 'right_arm', 'Bras droit')}${segBox(s, c, 'left_arm', 'Bras gauche')}
              <div class="seg-map">${bodyMap(segLevels(s), { compact: true, side: 'front', label: 'Répartition par segment' })}</div>
              ${segBox(s, c, 'trunk', 'Tronc')}
              ${segBox(s, c, 'right_leg', 'Jambe droite')}${segBox(s, c, 'left_leg', 'Jambe gauche')}
            </div>
            ${balance(s)}
          </div>` : ''}`
      : view === 'evo' ? html`
        <div class="chips scroll-x">${METRICS.filter((m) => scans.some((x) => x.metrics[m.k])).map((m) => html`<button class="chip ${m.k === metric ? 'on' : ''}" data-act="metric" data-k="${m.k}">${m.label}</button>`)}</div>
        <div class="card">${evoChart(metric)}
          ${evoText(metric)}</div>`
      : html`<div class="scan-table-wrap"><table class="scan-table"><thead><tr><th></th>${scans.map((x) => html`<th>${dateShort(x.date)}</th>`)}</tr></thead>
          <tbody>${METRICS.filter((m) => scans.some((x) => x.metrics[m.k])).map((m) => html`<tr><th>${m.label}<small>${m.unit}</small></th>
            ${scans.map((x, i) => { const v = x.metrics[m.k]; const p = i ? scans[i - 1].metrics[m.k] : null; return html`<td>${v ? fmtV(m, v.v) : '–'}${p && v ? deltaChip(m, v, p) : ''}</td>`; })}</tr>`)}</tbody></table></div>`}
    </div>`.s;
  };

  function segLevels(s) {
    const lv = (seg) => { const x = s.segments[seg] && s.segments[seg][segMode]; return x ? { 1: 1, 2: 2, 3: 3 }[x.status] || 2 : 0; };
    const arms = Math.max(lv('left_arm'), lv('right_arm')), legs = Math.max(lv('left_leg'), lv('right_leg')), tr = lv('trunk');
    return { 'Épaules': arms, 'Biceps': arms, 'Triceps': arms, 'Avant-bras': arms, 'Pectoraux': tr, 'Abdos': tr, 'Dos': tr, 'Quadriceps': legs, 'Ischios': legs, 'Mollets': legs, 'Fessiers': legs };
  }
  function segBox(s, c, key, label) {
    const x = s.segments[key] && s.segments[key][segMode];
    if (!x) return '';
    const p = c && c.segments && c.segments[key] && c.segments[key][segMode];
    const st = segStatus(x.status);
    return html`<div class="seg-box seg-${key}"><small>${label}</small><b>${Math.max(0, x.v).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg</b><span class="st st-${st}">${STATUS_LABEL[st]}</span>
      ${p ? deltaChip({ dec: 2, good: segMode === 'muscle' ? 'up' : 'down' }, x, p) : ''}</div>`;
  }
  function balance(s) {
    const g = (k) => s.segments[k] && s.segments[k].muscle && s.segments[k].muscle.v;
    const pairs = [['Bras', g('left_arm'), g('right_arm')], ['Jambes', g('left_leg'), g('right_leg')]].filter(([, a, b]) => a && b);
    if (!pairs.length || segMode !== 'muscle') return '';
    return html`<div class="balance">${pairs.map(([l, a, b]) => { const diff = Math.abs(a - b) / Math.max(a, b) * 100; return html`<span class="${diff > 5 ? 'warn' : ''}">${l} : ${diff < 1 ? 'parfaitement équilibrés' : `${fmtNum(diff)} % d’écart ${a > b ? '(gauche plus fort)' : '(droite plus forte)'}`}</span>`; })}</div>`;
  }
  function evoChart(k) {
    const m = BY_KEY[k];
    const pts = scans.filter((x) => x.metrics[k]).map((x) => ({ x: new Date(x.date + 'T12:00:00').getTime(), y: x.metrics[k].v }));
    return lineChart(pts, { unit: m.unit ? ' ' + m.unit : '', fmt: (v) => fmtV(m, v) });
  }
  function evoText(k) {
    const m = BY_KEY[k];
    const pts = scans.filter((x) => x.metrics[k]);
    if (pts.length < 2) return '';
    const a = pts[0], b = pts[pts.length - 1];
    const d = b.metrics[k].v - a.metrics[k].v;
    const good = m.good === null ? '' : (d > 0) === (m.good === 'up') ? ' 👍' : d ? ' 👀' : '';
    return html`<p class="small evo-text">${m.label} : ${fmtV(m, a.metrics[k].v)} → <b>${fmtV(m, b.metrics[k].v)} ${m.unit}</b> entre le ${dateShort(a.date)} et le ${dateShort(b.date)} (${d > 0 ? '+' : ''}${fmtV(m, d)})${good}</p>
      <p class="muted small">${m.info}</p>`;
  }
  function summary(s) {
    const parts = [];
    const FEM = { low: 'basse', normal: 'normale', high: 'élevée' };
    const MASC = { low: 'bas', normal: 'normal', high: 'élevé' };
    const add = (k, txt, fem, unit) => { const x = s.metrics[k]; const st = statusOf(x); if (x && st) parts.push(`${txt} ${(fem ? FEM : MASC)[st]} (${unit(x.v)})`); };
    add('SM', 'Muscle', false, (v) => `${fmtV(BY_KEY.SM, v)} kg`);
    add('PBF', 'graisse', true, (v) => `${fmtV(BY_KEY.PBF, v)} %`);
    add('vaGrade', 'graisse viscérale', true, (v) => `niveau ${fmtV(BY_KEY.vaGrade, v)}`);
    return `${fmtDate(new Date(s.date + 'T12:00:00').getTime(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} : ${parts.join(', ')}.`;
  }

  draw();
  box.addEventListener('change', (e) => { if (e.target.matches('[data-cmp]')) { cmp = +e.target.value; draw(); } });
  delegate(box, {
    scansel: (b) => { sel = +b.dataset.i; if (cmp === sel) cmp = sel > 0 ? sel - 1 : -1; if (cmp > sel) cmp = sel > 0 ? sel - 1 : -1; draw(); },
    scanview: (b) => { view = b.dataset.v; draw(); },
    segmode: (b) => { segMode = b.dataset.v; draw(); },
    metric: (b) => { metric = b.dataset.k; store.set('scanMetric', metric); draw(); },
    info: (b) => {
      const k = b.dataset.k;
      if (k === 'score') return infoSheet('Score de composition', INFO.score);
      if (k === 'segments') return infoSheet('Analyse par segment', INFO.segments);
      const m = BY_KEY[k], x = scans[sel].metrics[k];
      infoSheet(m.label, m.info, x && x.l !== undefined ? html`<div class="card small">Pour toi, la plage normale va de <b>${fmtV(m, x.l)}</b> à <b>${fmtV(m, x.h)} ${m.unit}</b>. Tu es à <b>${fmtV(m, x.v)}</b> : ${STATUS_LABEL[statusOf(x)].toLowerCase()}.</div>` : '');
    },
    scanimport: () => pickImportFile(),
    scanadd: () => scanForm(scans[scans.length - 1], async () => { scans = await api('/body-scans'); sel = scans.length - 1; cmp = sel - 1; draw(); }),
    scanmenu: async () => {
      const { actionSheet } = await import('./ui.js');
      const v = await actionSheet('Analyse du ' + dateShort(scans[sel].date), [
        { label: 'Importer un fichier (.fonte.json)', value: 'import', icon: 'download' },
        { label: 'Ajouter une analyse', value: 'add', icon: 'plus' },
        { label: 'Supprimer cette analyse', value: 'del', icon: 'trash', danger: true }
      ]);
      if (v === 'import') return pickImportFile();
      if (v === 'add') scanForm(scans[scans.length - 1], async () => { scans = await api('/body-scans'); sel = scans.length - 1; cmp = sel - 1; draw(); });
      if (v === 'del' && await confirmBox(`Supprimer l’analyse du ${dateShort(scans[sel].date)} ?`, { ok: 'Supprimer', danger: true })) {
        await api(`/body-scans/${scans[sel].id}`, { method: 'DELETE' }).catch(toastError);
        scans = await api('/body-scans'); sel = scans.length - 1; cmp = scans.length > 1 ? sel - 1 : -1; draw();
      }
    }
  });
}

// Saisie manuelle d'une nouvelle analyse (plages reprises de la dernière)
function scanForm(last, onSaved) {
  const today = new Date().toISOString().slice(0, 10);
  sheet('Nouvelle analyse', html`<form class="stack" data-scan>
    <div class="row gap"><label class="field grow"><span>Date</span><input class="input" type="date" name="date" value="${today}" max="${today}" required></label>
      <label class="field"><span>Score /100</span><input class="input" name="score" inputmode="numeric" placeholder="85"></label></div>
    <p class="muted small">Recopie les valeurs de ton rapport (laisse vide ce que tu n’as pas).</p>
    <div class="scan-form-grid">${METRICS.map((m) => html`<label class="field"><span>${m.label}${m.unit ? ` (${m.unit})` : ''}</span><input class="input" name="${m.k}" inputmode="decimal" placeholder="${last && last.metrics[m.k] ? fmtV(m, last.metrics[m.k].v) : ''}"></label>`)}</div>
    <button class="btn primary block">Enregistrer l’analyse</button></form>`, (el, close) => {
    $('form', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const metrics = {};
      for (const m of METRICS) {
        const raw = String(f.get(m.k) || '').replace(',', '.').trim();
        if (!raw) continue;
        const v = Number(raw);
        if (!Number.isFinite(v)) { toast(`${m.label} : valeur invalide`, 'err'); return; }
        const prev = last && last.metrics[m.k];
        metrics[m.k] = prev && prev.l !== undefined ? { v, l: prev.l, h: prev.h } : { v };
      }
      if (!Object.keys(metrics).length) { toast('Indique au moins une valeur', 'err'); return; }
      try {
        await api('/body-scans', { method: 'POST', body: { date: f.get('date'), source: last ? last.source : 'Visbody', device: last ? last.device : '', score: f.get('score') ? Number(f.get('score')) : null, metrics, segments: {} } });
        toast('Analyse enregistrée'); close(); onSaved();
      } catch (err) { toastError(err); }
    });
  }, { full: true });
}

