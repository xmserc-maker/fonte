import { html, $, $$, delegate, icon, fmtDuration, fmtVolume, fmtNum, fmtSet, fmtSeconds, fmtDate, fmtTime, plural, KIND_LABEL, cap, store } from './util.js';
import { api, state } from './api.js';
import { topbar, loading, emptyState, toast, toastError, confirmBox, promptBox } from './ui.js';
import { lineChart, barChart, hBars, heatmap, ring } from './charts.js';
import { bodyMap } from './body.js';
import { exerciseDetails } from './exinfo.js';
import { bodyScanSection } from './bodyscan.js';

// ================= PROGRÈS =================
export async function progressView(el, { go, query }) {
  let tab = query.get('tab') || store.get('progressTab', 'summary');
  el.innerHTML = html`${topbar('Progrès', { actions: html`<a class="icon-btn" href="#/tools" aria-label="Outils">${icon('tool')}</a>` })}
    <div class="tabs">
      ${[['summary', 'Résumé'], ['records', 'Records'], ['history', 'Historique'], ['body', 'Corps']].map(([k, l]) => html`<button class="tab ${tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${l}</button>`)}
    </div>
    <div class="page" data-body>${loading()}</div>`.s;
  const body = $('[data-body]', el);
  let cleanup = null;

  const show = async () => {
    body.innerHTML = loading().s;
    try {
      if (tab === 'summary') await summary(body);
      if (tab === 'records') await records(body);
      if (tab === 'history') await historyTab(body);
      if (tab === 'body') await bodyTab(body);
    } catch (e) { body.innerHTML = emptyState('Erreur de chargement', e.message).s; }
  };
  await show();
  delegate(el, {
    tab: (b) => {
      tab = b.dataset.t; store.set('progressTab', tab);
      $$('.tab', el).forEach((t) => t.classList.toggle('on', t === b));
      show();
    }
  });
  return () => cleanup && cleanup();
}

async function summary(body) {
  const s = await api('/stats');
  const goal = state.me.weekly_goal;
  const last4 = s.weeks.slice(-4), prev4 = s.weeks.slice(-8, -4);
  const sum = (a, k) => a.reduce((n, w) => n + w[k], 0);
  const trend = (a, b) => (b ? Math.round(((a - b) / b) * 100) : null);
  const tv = trend(sum(last4, 'volume'), sum(prev4, 'volume'));
  body.innerHTML = html`<div class="stack">
    <div class="card week-card">${ring(s.this_week, goal, 'cette sem.')}
      <div class="grow"><b>${s.streak ? `${plural(s.streak, 'semaine')} d'affilée 🔥` : 'Démarre ta série cette semaine'}</b>
      <small class="muted">Objectif : ${plural(goal, 'séance')} par semaine · <a href="#/settings">changer</a></small></div></div>
    <div class="stat-grid">
      <div class="card"><small>Séances</small><b>${s.totals.workouts}</b></div>
      <div class="card"><small>Volume total</small><b>${fmtVolume(s.totals.volume)}</b></div>
      <div class="card"><small>Séries</small><b>${fmtNum(s.totals.sets)}</b></div>
      <div class="card"><small>Temps total</small><b>${fmtDuration(s.totals.duration)}</b></div>
    </div>
    <div class="card"><div class="row"><h3 class="small-title grow">Volume / semaine</h3>
      ${tv !== null ? html`<span class="trend ${tv >= 0 ? 'up' : 'down'}">${tv >= 0 ? '▲' : '▼'} ${Math.abs(tv)} % sur 4 sem.</span>` : ''}</div>
      ${barChart(s.weeks.map((w, i) => ({ label: i % 3 === 2 || i === 11 ? new Date(w.start).toLocaleDateString('fr-FR', { day: 'numeric', month: 'numeric' }) : '', value: w.volume, highlight: i === 11 })), { fmt: fmtVolume })}</div>
    <div class="card"><h3 class="small-title">Séances / semaine</h3>
      ${barChart(s.weeks.map((w, i) => ({ label: i % 3 === 2 || i === 11 ? new Date(w.start).toLocaleDateString('fr-FR', { day: 'numeric', month: 'numeric' }) : '', value: w.count, highlight: true })), { height: 110 })}</div>
    <div class="card"><h3 class="small-title">Muscles travaillés ces 7 derniers jours</h3>
      ${bodyMap(heatLevels(s.muscles7), { label: 'Muscles travaillés sur 7 jours' })}
      <div class="heat-legend"><span><i class="bm-sw l0"></i>Repos</span><span><i class="bm-sw l1"></i>1-5 séries</span><span><i class="bm-sw l2"></i>6-11</span><span><i class="bm-sw l3"></i>12+</span></div>
      ${restMuscles(s.muscles7).length ? html`<p class="muted small">Pas travaillés cette semaine : ${restMuscles(s.muscles7).join(', ')}.</p>` : html`<p class="muted small">Tous les groupes ont été travaillés cette semaine 💪</p>`}
    </div>
    <div class="card"><h3 class="small-title">Séries par muscle (30 jours)</h3>${hBars(s.muscles.map((m) => ({ label: m.muscle, value: m.sets })))}
      ${s.muscles.length ? html`<p class="muted small">Repère courant : 10 à 20 séries par muscle et par semaine pour progresser.</p>` : ''}</div>
    <div class="card"><h3 class="small-title">Régularité</h3>${heatmap(s.days)}</div>
  </div>`.s;
}

const MAIN_MUSCLES = ['Pectoraux', 'Dos', 'Épaules', 'Biceps', 'Triceps', 'Quadriceps', 'Ischios', 'Fessiers', 'Mollets', 'Abdos'];
const heatLevels = (m7 = {}) => Object.fromEntries(Object.entries(m7).map(([k, v]) => [k, v >= 12 ? 3 : v >= 6 ? 2 : v > 0 ? 1 : 0]));
const restMuscles = (m7 = {}) => MAIN_MUSCLES.filter((m) => !(m7[m] > 0));

async function records(body) {
  const rows = await api('/records');
  if (!rows.length) { body.innerHTML = emptyState('Pas encore de records', 'Termine une séance : tes meilleures performances s’afficheront ici.').s; return; }
  let q = '';
  const render = () => {
    const f = rows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.muscle.toLowerCase().includes(q));
    $('[data-rl]', body).innerHTML = f.map((r) => html`<a class="rec-row" href="#/exercise/${r.id}">
      <span class="grow"><b>${r.name}</b><small>${r.muscle} · ${plural(r.sessions, 'séance')}</small></span>
      <span class="rec-val">${r.type === 'time' ? html`<b>${fmtSeconds(r.max_seconds)}</b><small>max</small>`
        : r.type === 'bodyweight' && !r.max_weight ? html`<b>${r.max_reps} reps</b><small>max</small>`
        : html`<b>${fmtNum(r.e1rm)} kg</b><small>1RM est. · max ${fmtNum(r.max_weight)} kg</small>`}</span></a>`.s).join('');
  };
  body.innerHTML = html`<div class="stack"><div class="search-box">${icon('search')}<input class="input" type="search" placeholder="Filtrer" data-f></div><div class="list" data-rl></div></div>`.s;
  render();
  $('[data-f]', body).addEventListener('input', (e) => { q = e.target.value.toLowerCase().trim(); render(); });
}

async function historyTab(body) {
  const now = new Date();
  let y = now.getFullYear(), m = now.getMonth();
  const draw = async () => {
    const from = new Date(y, m, 1).getTime(), to = new Date(y, m + 1, 1).getTime() - 1;
    const rows = await api(`/calendar?from=${from}&to=${to}`);
    const byDay = new Map();
    for (const r of rows) { const d = new Date(r.started_at).getDate(); byDay.set(d, (byDay.get(d) || []).concat(r)); }
    const first = (new Date(y, m, 1).getDay() + 6) % 7;
    const days = new Date(y, m + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < first; i++) cells.push(html`<span></span>`);
    for (let d = 1; d <= days; d++) {
      const isToday = d === now.getDate() && m === now.getMonth() && y === now.getFullYear();
      cells.push(html`<button class="cal-day ${byDay.has(d) ? 'has' : ''} ${isToday ? 'today' : ''}" data-act="day" data-d="${d}" ${byDay.has(d) ? '' : 'disabled'}>${d}</button>`);
    }
    const vol = rows.reduce((n, r) => n + r.volume, 0);
    body.innerHTML = html`<div class="stack">
      <div class="card">
        <div class="cal-head"><button class="icon-btn" data-act="prev" aria-label="Mois précédent">${icon('back')}</button>
          <b>${cap(new Date(y, m, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }))}</b>
          <button class="icon-btn flip" data-act="next" aria-label="Mois suivant" ${y === now.getFullYear() && m === now.getMonth() ? 'disabled' : ''}>${icon('back')}</button></div>
        <div class="cal-grid">${['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((d) => html`<small>${d}</small>`)}${cells}</div>
        <p class="muted small center">${plural(rows.length, 'séance')} · ${fmtVolume(vol)} · ${fmtDuration(rows.reduce((n, r) => n + r.duration_s, 0))}</p>
      </div>
      <div class="list" data-hl>${rows.length ? rows.map((r) => html`<a class="hist-row" href="#/w/${r.id}" data-day="${new Date(r.started_at).getDate()}">
        <span class="hist-date"><b>${new Date(r.started_at).getDate()}</b><small>${new Date(r.started_at).toLocaleDateString('fr-FR', { weekday: 'short' })}</small></span>
        <span class="grow"><b>${r.title}</b><small>${fmtTime(r.started_at)} · ${fmtDuration(r.duration_s)} · ${fmtVolume(r.volume)} · ${plural(r.sets_count, 'série')}</small></span></a>`)
        : html`<p class="muted small center">Aucune séance ce mois-ci.</p>`}</div>
      <a class="btn ghost block" href="#" data-act="export">${icon('download')} Exporter tout l’historique (CSV)</a>
    </div>`.s;
  };
  await draw();
  delegate(body, {
    prev: () => { m--; if (m < 0) { m = 11; y--; } draw(); },
    next: () => { m++; if (m > 11) { m = 0; y++; } draw(); },
    day: (b) => { const r = $(`[data-day="${b.dataset.d}"]`, body); if (r) { r.scrollIntoView({ behavior: 'smooth', block: 'center' }); r.classList.add('flash'); setTimeout(() => r.classList.remove('flash'), 900); } },
    export: (b, e) => { e.preventDefault(); exportCsv(); }
  });
}

export async function exportCsv() {
  try {
    const rows = await api('/export');
    const esc = (v) => {
      let x = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@]/.test(x)) x = "'" + x; // pas d'injection de formule dans le tableur
      return /[";\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
    };
    const lines = ['date;seance;duree_min;exercice;serie;type;poids_kg;reps;secondes;rpe'];
    for (const r of rows) lines.push([new Date(r.started_at).toISOString(), r.title, Math.round(r.duration_s / 60), r.name, r.position + 1, r.kind, r.weight, r.reps, r.seconds, r.rpe].map(esc).join(';'));
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `fonte-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  } catch (e) { toastError(e); }
}

async function bodyTab(body) {
  let kind = store.get('measureKind', 'Tour de bras');
  const today = new Date().toISOString().slice(0, 10);
  const draw = async () => {
    const [rows, ms] = await Promise.all([api('/bodyweight'), api('/measurements')]);
    const last = rows[rows.length - 1];
    const first = rows[0];
    const mrows = ms.rows.filter((r) => r.kind === kind);
    const unit = kind === 'Masse grasse' ? ' %' : ' cm';
    const lastOf = (k) => { const l = ms.rows.filter((r) => r.kind === k); return l[l.length - 1]; };
    body.innerHTML = html`<div class="stack">
      <div data-scans>${loading()}</div>
      <h3 class="section-title">Poids de corps</h3>
      <form class="card row gap" data-bw>
        <label class="field grow"><span>Poids du jour (kg)</span><input class="input lg-input" name="weight" inputmode="decimal" placeholder="${last ? fmtNum(last.weight) : '75'}" required></label>
        <label class="field"><span>Date</span><input class="input" type="date" name="date" value="${today}" max="${today}"></label>
        <button class="btn primary self-end">OK</button>
      </form>
      ${rows.length ? html`<div class="card">
        <div class="row"><h3 class="small-title grow">Évolution du poids</h3>${rows.length > 1 ? html`<span class="trend neutral">${last.weight - first.weight > 0 ? '+' : ''}${fmtNum(last.weight - first.weight)} kg</span>` : ''}</div>
        ${lineChart(rows.map((r) => ({ x: new Date(r.date).getTime(), y: r.weight })), { unit: ' kg' })}
        <details class="mini-hist"><summary>${rows.length} pesée${rows.length > 1 ? 's' : ''}</summary>
        <div class="list">${rows.slice().reverse().slice(0, 60).map((r) => html`<div class="hist-row"><span class="grow"><b>${fmtNum(r.weight)} kg</b><small>${fmtDate(new Date(r.date).getTime(), { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</small></span>
          <button class="icon-btn sm" data-act="del" data-id="${r.id}" aria-label="Supprimer">${icon('trash')}</button></div>`)}</div></details></div>`
        : html`<p class="muted small">Note ton poids régulièrement (idéalement le matin à jeun) pour suivre ta prise de masse ou ta sèche.</p>`}

      <h3 class="section-title">Mensurations</h3>
      <div class="chips scroll-x">${ms.kinds.map((k) => html`<button class="chip ${k === kind ? 'on' : ''}" data-act="kind" data-k="${k}">${k}${lastOf(k) ? html` · ${fmtNum(lastOf(k).value)}` : ''}</button>`)}</div>
      <form class="card row gap" data-ms>
        <label class="field grow"><span>${kind} (${unit.trim()})</span><input class="input lg-input" name="value" inputmode="decimal" placeholder="${mrows.length ? fmtNum(mrows[mrows.length - 1].value) : ''}" required></label>
        <label class="field"><span>Date</span><input class="input" type="date" name="date" value="${today}" max="${today}"></label>
        <button class="btn primary self-end">OK</button>
      </form>
      ${mrows.length ? html`<div class="card">${lineChart(mrows.map((r) => ({ x: new Date(r.date).getTime(), y: r.value })), { unit })}
        <details class="mini-hist"><summary>${mrows.length} mesure${mrows.length > 1 ? 's' : ''}</summary><div class="list">${mrows.slice().reverse().map((r) => html`<div class="hist-row"><span class="grow"><b>${fmtNum(r.value)}${unit}</b><small>${fmtDate(new Date(r.date).getTime(), { day: 'numeric', month: 'long', year: 'numeric' })}</small></span>
          <button class="icon-btn sm" data-act="delm" data-id="${r.id}" aria-label="Supprimer">${icon('trash')}</button></div>`)}</div></details></div>`
        : html`<p class="muted small">Mesure toujours au même endroit, muscle relâché, une fois par mois.</p>`}
    </div>`.s;
    bodyScanSection($('[data-scans]', body));
    $('[data-bw]', body).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try { await api('/bodyweight', { method: 'POST', body: { weight: String(f.get('weight')).replace(',', '.'), date: f.get('date') } }); toast('Poids enregistré'); draw(); }
      catch (err) { toastError(err); }
    });
    $('[data-ms]', body).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try { await api('/measurements', { method: 'POST', body: { kind, value: String(f.get('value')).replace(',', '.'), date: f.get('date') } }); toast('Mesure enregistrée'); draw(); }
      catch (err) { toastError(err); }
    });
  };
  await draw();
  delegate(body, {
    del: async (b) => { await api(`/bodyweight/${b.dataset.id}`, { method: 'DELETE' }); draw(); },
    delm: async (b) => { await api(`/measurements/${b.dataset.id}`, { method: 'DELETE' }); draw(); },
    kind: (b) => { kind = b.dataset.k; store.set('measureKind', kind); draw(); }
  });
}

// ================= FICHE EXERCICE =================
export async function exerciseView(el, { params, query }) {
  const user = query.get('user');
  el.innerHTML = html`${topbar('Exercice', { back: true })}${loading()}`.s;
  let d;
  try { d = await api(`/exercises/${params[0]}/history${user ? `?user=${user}` : ''}`); }
  catch (e) { el.innerHTML = html`${topbar('Exercice', { back: true })}${emptyState('Introuvable', e.message)}`.s; delegate(el, { back: () => history.back() }); return; }
  const e = d.exercise;
  const isTime = e.type === 'time', isBw = e.type === 'bodyweight' && !d.records.weight;
  const metrics = isTime ? [['best_seconds', 'Durée max', ' s']] : isBw ? [['best_reps', 'Reps max', ''], ['volume', 'Volume', ' kg']]
    : [['best_1rm', '1RM estimé', ' kg'], ['best_weight', 'Charge max', ' kg'], ['volume', 'Volume', ' kg'], ['best_reps', 'Reps max', '']];
  let metric = metrics[0];
  const sessionsAsc = d.sessions.slice().reverse();

  const render = () => {
    el.innerHTML = html`${topbar(e.name, { back: true })}
      <div class="page stack">
        <p class="muted">${e.muscle} · ${e.equipment}${user ? ' · historique de l’athlète' : ''}</p>
        <details class="card how" ${d.sessions.length ? '' : 'open'}><summary>${icon('note', 'xs')} Comment faire ?</summary><div class="stack">${exerciseDetails(e)}</div></details>
        ${d.sessions.length ? html`
          <div class="stat-grid">
            ${isTime ? html`<div class="card"><small>Durée max</small><b>${fmtSeconds(d.records.seconds)}</b></div>`
              : isBw ? html`<div class="card"><small>Reps max</small><b>${d.records.reps}</b></div>`
              : html`<div class="card gold-card"><small>1RM estimé</small><b>${fmtNum(d.records.e1rm)} kg</b></div>
                <div class="card"><small>Charge max</small><b>${fmtNum(d.records.weight)} kg</b></div>
                <div class="card"><small>Meilleur volume</small><b>${fmtVolume(d.records.volume)}</b></div>`}
            <div class="card"><small>Séances</small><b>${d.sessions.length}</b></div>
          </div>
          <div class="card">
            <div class="chips">${metrics.map((m) => html`<button class="chip ${m === metric ? 'on' : ''}" data-act="metric" data-k="${m[0]}">${m[1]}</button>`)}</div>
            ${lineChart(sessionsAsc.map((s) => ({ x: s.started_at, y: s[metric[0]] })), { unit: metric[2] })}
          </div>
          ${!isTime && !isBw ? html`<div class="card"><h3 class="small-title">Tes charges cibles (d'après ton 1RM estimé)</h3>
            <div class="pct-grid">${[[95, 2], [90, 3], [85, 5], [80, 6], [75, 8], [70, 10], [65, 12], [60, 15]].map(([p, r]) => html`<div><small>${p} % · ${r} reps</small><b>${fmtNum(Math.round((d.records.e1rm * p) / 100 / 1.25) * 1.25)} kg</b></div>`)}</div></div>` : ''}
          <div class="section-head"><h2>Historique</h2></div>
          ${d.sessions.map((s) => html`<a class="card hist-ex" href="#/w/${s.workout_id}">
            <div class="row"><b class="grow">${fmtDate(s.started_at, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</b><small class="muted">${s.title}</small></div>
            <div class="set-chips">${(() => { let n = 0; return s.sets.map((x) => { if (x.kind !== 'W') n++; return html`<span class="set-chip ${x.kind === 'W' ? 'w' : ''}">${x.kind === 'N' ? n : KIND_LABEL[x.kind]} · ${fmtSet(x, e.type)}</span>`; }); })()}</div>
          </a>`)}`
        : emptyState('Pas encore d’historique', 'Fais cet exercice lors d’une séance pour suivre ta progression.')}
      </div>`.s;
  };
  render();
  delegate(el, {
    back: () => history.back(),
    metric: (b) => { metric = metrics.find((m) => m[0] === b.dataset.k); render(); }
  });
}

// ================= OUTILS =================
export async function toolsView(el) {
  el.innerHTML = html`${topbar('Outils', { back: true })}
    <div class="page stack">
      <div class="card stack">
        <h3>Calculateur de 1RM</h3>
        <div class="row gap"><label class="field grow"><span>Charge (kg)</span><input class="input lg-input" data-w inputmode="decimal" placeholder="80"></label>
        <label class="field grow"><span>Répétitions</span><input class="input lg-input" data-r inputmode="numeric" placeholder="8"></label></div>
        <div data-out></div>
      </div>
      <button class="btn block" data-act="plates">${icon('tool')} Calculateur de disques</button>
      <div class="card stack"><h3>Chrono de repos rapide</h3>
        <div class="chips wrap">${[60, 90, 120, 180, 240].map((s) => html`<button class="chip" data-act="rest" data-s="${s}">${s < 120 ? s + ' s' : s / 60 + ' min'}</button>`)}</div></div>
    </div>`.s;
  const out = $('[data-out]', el);
  const upd = () => {
    const w = parseFloat($('[data-w]', el).value.replace(',', '.')), r = parseInt($('[data-r]', el).value, 10);
    if (!w || !r) { out.innerHTML = '<p class="muted small">Formule d’Epley, fiable jusqu’à ~12 répétitions.</p>'; return; }
    const one = r === 1 ? w : w * (1 + r / 30);
    out.innerHTML = html`<div class="big-num">${fmtNum(one)} kg <small>1RM estimé</small></div>
      <div class="pct-grid">${[95, 90, 85, 80, 75, 70, 65, 60, 50].map((p) => html`<div><small>${p} %</small><b>${fmtNum(Math.round((one * p) / 100 / 1.25) * 1.25)} kg</b></div>`)}</div>`.s;
  };
  el.addEventListener('input', upd);
  upd();
  const { plateSheet, rest } = await import('./workout.js');
  delegate(el, { back: () => history.back(), plates: () => plateSheet(), rest: (b) => rest.start(+b.dataset.s) });
}

