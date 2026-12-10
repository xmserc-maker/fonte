import { html, $, $$, delegate, icon, fmtClock, fmtNum, fmtVolume, fmtDuration, fmtSet, store, uid, KIND_LABEL, KIND_NAME, FEELINGS, est1rm } from './util.js';
import { api, state, outbox, loadExercises, exerciseById, bus } from './api.js';
import { sheet, actionSheet, confirmBox, promptBox, pickExercises, toast, toastError } from './ui.js';
import { exThumb, exerciseSheet } from './exinfo.js';

// ================= ÉTAT DE LA SÉANCE EN COURS =================
// Persisté dans localStorage : on peut fermer l'app en pleine séance sans rien perdre.
export const active = {
  get: () => store.get('active'),
  save: (w) => store.set('active', w),
  clear: () => { store.del('active'); store.del('rest'); }
};

const newSet = (from = {}) => ({ id: uid(), kind: from.kind || 'N', weight: from.weight ?? '', reps: from.reps ?? '', seconds: from.seconds ?? '', rpe: from.rpe ?? '', done: false,
  tWeight: from.tWeight || '', tReps: from.tReps || '', tSeconds: from.tSeconds || '' });

function autoTitle(date = new Date()) {
  const h = date.getHours();
  const moment = h < 11 ? 'du matin' : h < 14 ? 'du midi' : h < 18 ? "de l'après-midi" : 'du soir';
  return `Séance ${moment}`;
}

export function startWorkout({ routine = null, exercises = [], past = false, at = null, duration = null } = {}) {
  const w = {
    client_id: uid(),
    title: routine ? routine.name : past ? 'Séance' : autoTitle(),
    notes: '',
    started_at: past ? at || Date.now() - 3600000 : Date.now(),
    past,
    duration_s: past ? duration || 3600 : undefined,
    routine_id: routine ? routine.id ?? null : null,
    exercises: (routine ? routine.exercises : exercises).map((ex) => ({
      id: uid(),
      exercise_id: ex.exercise_id ?? ex.id,
      rest: ex.rest ?? state.me.default_rest,
      notes: ex.notes || '',
      superset: ex.superset || null,
      // la séance type donne les objectifs (affichés en grisé) : on ne tape que ce qu'on a vraiment fait
      sets: ex.sets && ex.sets.length ? ex.sets.map((s) => newSet({ kind: s.kind, tWeight: s.weight || '', tReps: s.reps || '', tSeconds: s.seconds || '' })) : [newSet()]
    }))
  };
  active.save(w);
  return w;
}

// Reprendre une séance passée pour la modifier
export function editWorkout(full) {
  const w = {
    client_id: uid(),
    edit_id: full.id,
    title: full.title,
    notes: full.notes,
    started_at: full.started_at,
    duration_s: full.duration_s,
    visibility: full.visibility,
    feeling: full.feeling,
    exercises: full.exercises.map((ex) => ({
      id: uid(), exercise_id: ex.exercise_id, rest: state.me.default_rest, notes: ex.notes, superset: ex.superset || null,
      sets: ex.sets.map((s) => ({ ...newSet(s), rpe: s.rpe ?? '', done: true }))
    }))
  };
  active.save(w);
  return w;
}

// ================= SURCHARGE PROGRESSIVE =================
// Double progression : si toutes les séries de travail ont tenu les reps → on monte la charge,
// sinon même charge et on vise une rep de plus.
const STEP = { Barre: 2.5, Smith: 2.5, Machine: 2.5, Poulie: 2.5, 'Haltères': 2, Kettlebell: 4, 'Poids du corps': 2.5, 'Élastique': 0, Autre: 2.5 };
export function suggestion(prevSets, info) {
  const work = (prevSets || []).filter((s) => s.kind !== 'W');
  if (!work.length) return null;
  if (info.type === 'time') {
    const best = Math.max(...work.map((s) => s.seconds));
    return best ? { seconds: best + 5, weight: '', reps: '', label: `${best + 5} s`, why: '+5 s par rapport à ta meilleure série' } : null;
  }
  const top = Math.max(...work.map((s) => s.weight));
  const atTop = work.filter((s) => s.weight === top);
  const firstReps = atTop[0].reps;
  if (info.type === 'bodyweight' && !top) {
    const best = Math.max(...work.map((s) => s.reps));
    return { weight: '', reps: best + 1, seconds: '', label: `${best + 1} reps`, why: '1 répétition de plus que ta meilleure série' };
  }
  const held = atTop.length >= Math.min(2, work.length) && atTop.every((s) => s.reps >= firstReps);
  const step = STEP[info.equipment] ?? 2.5;
  if (held && step && firstReps >= 5) {
    const nw = Math.round((top + step) * 100) / 100;
    return { weight: nw, reps: firstReps, seconds: '', label: `${fmtNum(nw)} kg × ${firstReps}`, why: `Toutes tes séries ont tenu : +${fmtNum(step)} kg` };
  }
  const target = Math.max(...atTop.map((s) => s.reps));
  return { weight: top, reps: Math.max(target, firstReps) + (held ? 1 : 0), seconds: '', label: `${fmtNum(top)} kg × ${Math.max(target, firstReps) + (held ? 1 : 0)}`, why: held ? '1 répétition de plus à la même charge' : 'Même charge : vise les reps sur toutes les séries' };
}

// Échauffement progressif vers la première série de travail
function warmupSets(target, info) {
  if (!target || target < 20) return [];
  const round = (x) => Math.max(0, Math.round(x / 2.5) * 2.5);
  const plan = info.equipment === 'Barre' || info.equipment === 'Smith'
    ? [[20, 10], [target * 0.4, 8], [target * 0.6, 5], [target * 0.8, 3]]
    : [[target * 0.5, 10], [target * 0.75, 5]];
  const out = [];
  for (const [w, r] of plan) {
    const v = round(w);
    if (v > 0 && v < target && !out.some((s) => s.weight === v)) out.push({ kind: 'W', weight: String(v), reps: String(r) });
  }
  return out;
}

// ================= CHRONO DE REPOS =================
let restTick = null;
let audioCtx = null;
function beep() {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    [0, 0.25, 0.5].forEach((t, i) => {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.frequency.value = i === 2 ? 1320 : 880;
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime + t);
      g.gain.exponentialRampToValueAtTime(0.3, audioCtx.currentTime + t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + t + 0.18);
      o.connect(g).connect(audioCtx.destination);
      o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + 0.2);
    });
  } catch { /* audio indisponible */ }
}
function notifyRestEnd() {
  if (document.visibilityState === 'visible' || !('Notification' in window) || Notification.permission !== 'granted') return;
  navigator.serviceWorker?.ready.then((r) => r.showNotification('Repos terminé', { body: 'Série suivante 💪', tag: 'rest', renotify: true, icon: 'icons/icon-192.png', vibrate: [300, 120, 300] })).catch(() => {});
}
export const rest = {
  get: () => store.get('rest'),
  start(seconds) {
    if (!seconds) return;
    store.set('rest', { end: Date.now() + seconds * 1000, total: seconds });
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); } catch { /* */ }
    // demande (une fois) l'autorisation de prévenir quand l'app est en arrière-plan
    if ('Notification' in window && Notification.permission === 'default' && !store.get('askedNotif')) {
      store.set('askedNotif', 1);
      Notification.requestPermission().catch(() => {});
    }
    renderRestBar();
  },
  add(sec) {
    const r = rest.get(); if (!r) return;
    r.end += sec * 1000; r.total = Math.max(1, r.total + sec);
    if (r.end <= Date.now()) return rest.stop();
    store.set('rest', r); renderRestBar();
  },
  stop() { store.del('rest'); renderRestBar(); }
};
export function renderRestBar() {
  let bar = $('#restbar');
  const r = rest.get();
  if (!r) { if (bar) bar.remove(); clearInterval(restTick); restTick = null; return; }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'restbar';
    bar.className = 'restbar';
    bar.innerHTML = html`<div class="rest-progress"><span></span></div>
      <button class="rest-btn" data-r="-15">−15</button>
      <div class="rest-time" data-r="open"><small>Repos</small><b></b></div>
      <button class="rest-btn" data-r="15">+15</button>
      <button class="rest-btn skip" data-r="skip">Passer</button>`.s;
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      const v = b.dataset.r;
      if (v === 'skip') rest.stop();
      else if (v !== 'open') rest.add(+v);
    });
    document.body.appendChild(bar);
  }
  const tick = () => {
    const cur = rest.get();
    if (!cur) return renderRestBar();
    const left = Math.ceil((cur.end - Date.now()) / 1000);
    if (left <= 0) {
      rest.stop();
      beep();
      if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
      notifyRestEnd();
      toast('Repos terminé, série suivante 💪');
      return;
    }
    $('b', bar).textContent = fmtClock(left);
    $('.rest-progress span', bar).style.transform = `scaleX(${Math.max(0, left / cur.total)})`;
  };
  tick();
  if (!restTick) restTick = setInterval(tick, 250);
}

// Lettres des supersets dans l'ordre d'apparition
function supersetLetters(exercises) {
  const map = new Map();
  for (const ex of exercises) if (ex.superset && !map.has(ex.superset)) map.set(ex.superset, String.fromCharCode(65 + map.size));
  return map;
}
function cleanSupersets(w) {
  const counts = {};
  for (const ex of w.exercises) if (ex.superset) counts[ex.superset] = (counts[ex.superset] || 0) + 1;
  for (const ex of w.exercises) if (ex.superset && counts[ex.superset] < 2) ex.superset = null;
}

// ================= VUE : CARNET EN DIRECT =================
let wakeLock = null;
async function keepAwake() {
  try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch { /* refusé */ }
}

export async function logView(el, { go }) {
  let w = active.get();
  if (!w) { go('#/start', true); return; }
  await loadExercises();
  if (!w.past && !w.edit_id) keepAwake();

  const previous = {};
  const loadPrevious = async () => {
    const ids = [...new Set(w.exercises.map((e) => e.exercise_id))].filter((id) => !previous[id]);
    if (!ids.length) return;
    try { Object.assign(previous, await api(`/exercises/last?ids=${ids.join(',')}`)); } catch { /* hors-ligne : pas de colonne précédent */ }
  };
  const save = () => active.save(w);
  const findEx = (id) => w.exercises.find((e) => e.id === id);
  const infoOf = (ex) => exerciseById(ex.exercise_id) || { name: '?', type: 'weight', muscle: '', equipment: 'Autre' };

  const stats = () => {
    let volume = 0, sets = 0;
    for (const ex of w.exercises) for (const s of ex.sets) if (s.done && s.kind !== 'W') { volume += (+s.weight || 0) * (+s.reps || 0); sets++; }
    return { volume, sets };
  };

  const setRow = (ex, s, i, info) => {
    const n = ex.sets.slice(0, i + 1).filter((x) => x.kind !== 'W').length;
    const prev = previous[ex.exercise_id] && previous[ex.exercise_id][i];
    const isTime = info.type === 'time';
    const bw = info.type === 'bodyweight';
    const above = ex.sets[i - 1];
    const carry = above && above.done && above.kind !== 'W' && s.kind !== 'W' && above.weight !== '' ? fmtNum(above.weight) : null;
    return html`<div class="set-row ${s.done ? 'done' : ''}" data-set="${s.id}">
      <button class="set-kind k${s.kind}" data-act="kind" aria-label="Options de la série">${s.kind === 'N' ? n : KIND_LABEL[s.kind]}${s.rpe ? html`<i class="rpe">@${fmtNum(s.rpe)}</i>` : ''}</button>
      <button class="set-prev" data-act="useprev" ${prev ? '' : 'disabled'}>${prev ? fmtSet(prev, info.type).replace(' kg × ', '×') : '—'}</button>
      ${isTime
        ? html`<input class="set-in" data-f="seconds" inputmode="numeric" placeholder="${s.tSeconds || (prev ? prev.seconds : 's')}" value="${s.seconds}" aria-label="Secondes">`
        : html`<input class="set-in" data-f="weight" inputmode="decimal" placeholder="${carry ?? (prev && prev.weight ? fmtNum(prev.weight) : s.tWeight ? fmtNum(s.tWeight) : bw ? '+kg' : 'kg')}" value="${s.weight}" aria-label="Charge en kg">`}
      ${isTime
        ? html`<input class="set-in" data-f="weight" inputmode="decimal" placeholder="${prev && prev.weight ? fmtNum(prev.weight) : '+kg'}" value="${s.weight}" aria-label="Lest">`
        : html`<input class="set-in" data-f="reps" inputmode="numeric" placeholder="${s.tReps || (prev ? prev.reps : 'reps')}" value="${s.reps}" aria-label="Répétitions">`}
      <button class="set-done" data-act="done" aria-label="Valider la série">${icon('check')}</button>
    </div>`;
  };

  const exCard = (ex) => {
    const info = infoOf(ex);
    const isTime = info.type === 'time';
    const sug = !ex.sets.some((s) => s.done) && !w.edit_id ? suggestion(previous[ex.exercise_id], info) : null;
    const letters = supersetLetters(w.exercises);
    const idx = w.exercises.indexOf(ex);
    const prevSame = ex.superset && w.exercises[idx - 1] && w.exercises[idx - 1].superset === ex.superset;
    const nextSame = ex.superset && w.exercises[idx + 1] && w.exercises[idx + 1].superset === ex.superset;
    return html`<section class="ex-card ${ex.superset ? 'ss' : ''} ${prevSame ? 'ss-join-top' : ''} ${nextSame ? 'ss-join-bottom' : ''}" data-ex="${ex.id}">
      ${ex.superset && !prevSame ? html`<div class="ss-label">Superset ${letters.get(ex.superset)} · enchaîne sans repos</div>` : ''}
      <div class="ex-head">
        <button class="ex-thumb-btn" data-act="info" aria-label="Fiche de l’exercice">${exThumb(info)}</button>
        <button class="ex-title" data-act="info"><b>${info.name}</b><small>${info.muscle} · ${info.equipment}</small></button>
        <button class="icon-btn" data-act="exmenu" aria-label="Options">${icon('more')}</button>
      </div>
      ${ex.notes ? html`<p class="ex-note" data-act="note">${ex.notes}</p>` : ''}
      ${sug ? html`<button class="suggest" data-act="apply" title="${sug.why}">💡 <span class="grow">Objectif du jour : <b>${sug.label}</b><small>${sug.why}</small></span><span class="suggest-go">Appliquer</span></button>` : ''}
      <button class="ex-rest" data-act="resttime">${icon('timer')} Repos ${ex.rest ? fmtClock(ex.rest) : 'désactivé'}</button>
      <div class="set-head"><span>Série</span><span>Précédent</span><span>${isTime ? 'Secondes' : info.type === 'bodyweight' ? '+kg' : 'kg'}</span><span>${isTime ? '+kg' : 'Reps'}</span><span></span></div>
      ${ex.sets.map((s, i) => setRow(ex, s, i, info))}
      <div class="row gap">${(w.past || w.edit_id) && ex.sets.some((s) => !s.done) ? html`<button class="add-set validate-all" data-act="doneall">${icon('check')} Tout valider</button>` : ''}
      <button class="add-set grow" data-act="addset">${icon('plus')} Série</button>
      ${info.type === 'weight' && !ex.sets.some((s) => s.kind === 'W') ? html`<button class="add-set" data-act="warmup">🔥 Échauffement</button>` : ''}</div>
    </section>`;
  };

  const headerLabel = () => (w.edit_id ? 'Modification' : w.past ? new Date(w.started_at).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : 'En cours');
  const render = () => {
    const st = stats();
    el.innerHTML = html`
      <header class="topbar log-top">
        <button class="icon-btn" data-act="minimize" aria-label="Réduire">${icon('down')}</button>
        <div class="log-clock"><b data-clock>0:00</b><small>${headerLabel()}</small></div>
        <button class="btn primary sm" data-act="finish">${w.edit_id ? 'Enregistrer' : 'Terminer'}</button>
      </header>
      <div class="log-stats"><div><small>Volume</small><b data-vol>${fmtVolume(st.volume)}</b></div><div><small>Séries</small><b data-sets>${st.sets}</b></div><div><small>Exercices</small><b>${w.exercises.length}</b></div></div>
      <input class="title-input" data-title value="${w.title}" maxlength="80" aria-label="Nom de la séance">
      <div class="log">
        ${w.exercises.length ? w.exercises.map(exCard) : html`<div class="empty small"><p>Ajoute ton premier exercice : choisis un groupe musculaire, coche les exercices, c’est parti.</p></div>`}
        <button class="btn primary block lg" data-act="addex">${icon('plus')} Ajouter des exercices</button>
        <div class="row gap"><button class="btn ghost grow" data-act="tools">${icon('tool')} Disques</button>
        <button class="btn ghost grow danger-text" data-act="discard">${w.edit_id ? 'Annuler les modifs' : 'Abandonner'}</button></div>
        <p class="muted small center">Astuce : ✓ sur une série vide reprend les valeurs proposées. Touche le numéro de série pour échauffement, dégressive, RPE…</p>
      </div>`.s;
    tickClock();
  };

  const rerenderCard = (ex) => {
    const card = $(`[data-ex="${ex.id}"]`, el);
    if (card) card.outerHTML = exCard(ex).s;
  };

  const refreshStats = () => {
    const st = stats();
    const v = $('[data-vol]', el), s = $('[data-sets]', el);
    if (v) v.textContent = fmtVolume(st.volume);
    if (s) s.textContent = st.sets;
  };

  const tickClock = () => {
    const c = $('[data-clock]', el);
    if (!c) return false;
    c.textContent = w.edit_id || w.past ? fmtDuration(w.duration_s || 0) : fmtClock((Date.now() - w.started_at) / 1000);
    return true;
  };
  const clock = setInterval(() => { if (!tickClock()) clearInterval(clock); }, 1000);

  await loadPrevious();
  render();
  renderRestBar();

  // Saisie : on met à jour l'état sans re-rendre (le focus et le clavier restent)
  el.addEventListener('input', (e) => {
    if (e.target.matches('[data-title]')) { w.title = e.target.value; save(); return; }
    const inp = e.target.closest('.set-in'); if (!inp) return;
    const ex = findEx(inp.closest('[data-ex]').dataset.ex);
    const s = ex.sets.find((x) => x.id === inp.closest('[data-set]').dataset.set);
    s[inp.dataset.f] = inp.value.replace(',', '.').replace(/[^\d.]/g, '');
    save();
    if (s.done) refreshStats();
  });
  // Entrée : passe au champ suivant puis valide la série
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.classList.contains('set-in')) return;
    e.preventDefault();
    const row = e.target.closest('[data-set]');
    const inputs = $$('.set-in', row);
    if (e.target === inputs[0]) inputs[1].focus();
    else $('[data-act=done]', row).click();
  });
  // Sélection automatique du contenu au focus (saisie rapide)
  el.addEventListener('focusin', (e) => { if (e.target.classList.contains('set-in')) setTimeout(() => e.target.select(), 0); });

  const ctx = (b) => {
    const exEl = b.closest('[data-ex]');
    const ex = exEl && findEx(exEl.dataset.ex);
    const setEl = b.closest('[data-set]');
    const s = ex && setEl && ex.sets.find((x) => x.id === setEl.dataset.set);
    return { ex, s, info: ex && infoOf(ex) };
  };

  const h = {
    minimize: () => go('#/'),
    info: (b) => exerciseSheet(ctx(b).info, { go }),
    done: (b) => {
      const { ex, s, info } = ctx(b);
      const idx = ex.sets.indexOf(s);
      const prev = previous[ex.exercise_id] && previous[ex.exercise_id][idx];
      if (!s.done) {
        // valeurs vides → la charge suit la série du dessus faite aujourd'hui, les reps visent la dernière séance
        const above = ex.sets[idx - 1];
        const aboveDone = above && above.done && above.kind !== 'W' && s.kind !== 'W';
        const fill = (f) => {
          if (s[f] !== '' && s[f] !== undefined) return;
          const target = { weight: s.tWeight, reps: s.tReps, seconds: s.tSeconds }[f];
          if (f === 'weight' && aboveDone && above.weight !== '') s[f] = above.weight;
          else if (f !== 'weight' && target) s[f] = String(target);
          else s[f] = prev && prev[f] ? String(prev[f]) : target ? String(target) : above && above[f] !== '' ? above[f] : '';
        };
        if (info.type === 'time') { fill('seconds'); fill('weight'); } else { fill('weight'); fill('reps'); }
        const ok = info.type === 'time' ? +s.seconds > 0 : +s.reps > 0;
        if (!ok) { toast(info.type === 'time' ? 'Indique une durée' : 'Indique le nombre de répétitions', 'err'); return; }
        if (info.type === 'weight' && s.weight === '') s.weight = '0';
        s.done = true;
        if (navigator.vibrate) navigator.vibrate(30);
        // record en direct (une fois par exercice)
        const best = Math.max(0, ...((previous[ex.exercise_id] || []).filter((p) => p.kind !== 'W').map((p) => est1rm(p.weight, p.reps))));
        if (info.type === 'weight' && previous[ex.exercise_id] && est1rm(+s.weight, +s.reps) > best && s.kind !== 'W' && !ex.prToast) { ex.prToast = true; toast('🏆 Mieux que la dernière fois !', 'gold'); }
        // repos : en superset, on enchaîne d'abord les autres exercices du groupe
        if (s.kind !== 'W') {
          const i = w.exercises.indexOf(ex);
          const next = w.exercises[i + 1];
          if (ex.superset && next && next.superset === ex.superset) {
            toast(`Superset → ${infoOf(next).name}`);
            setTimeout(() => $(`[data-ex="${next.id}"]`, el)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150);
          } else if (!w.past && !w.edit_id) {
            const group = ex.superset ? w.exercises.filter((x) => x.superset === ex.superset) : [ex];
            const restTime = Math.max(...group.map((x) => x.rest || 0));
            if (restTime) rest.start(restTime);
            if (ex.superset) { const first = group[0]; setTimeout(() => $(`[data-ex="${first.id}"]`, el)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 150); }
          }
        }
      } else s.done = false;
      save();
      rerenderCard(ex);
      refreshStats();
      if (s.done && !('ontouchstart' in window)) { const next = ex.sets[idx + 1]; if (next && !next.done) $(`[data-set="${next.id}"] .set-in`, el)?.focus(); }
    },
    useprev: (b) => {
      const { ex, s } = ctx(b);
      const prev = previous[ex.exercise_id][ex.sets.indexOf(s)];
      if (!prev) return;
      s.weight = String(prev.weight || ''); s.reps = String(prev.reps || ''); s.seconds = String(prev.seconds || '');
      save(); rerenderCard(ex);
    },
    // Séance passée : valide toutes les séries d'un coup avec les valeurs tapées ou proposées (objectif, dernière fois)
    doneall: (b) => {
      const { ex, info } = ctx(b);
      const prevs = previous[ex.exercise_id] || [];
      let missing = 0;
      ex.sets.forEach((s, i) => {
        if (s.done) return;
        const prev = prevs[i];
        const above = ex.sets[i - 1];
        const pick = (f, t) => (s[f] !== '' ? s[f] : f === 'weight' && above && above.done && above.weight !== '' ? above.weight : t ? String(t) : prev && prev[f] ? String(prev[f]) : '');
        s.weight = pick('weight', s.tWeight); s.reps = pick('reps', s.tReps); s.seconds = pick('seconds', s.tSeconds);
        if (info.type === 'weight' && s.weight === '') s.weight = '0';
        if (info.type === 'time' ? +s.seconds > 0 : +s.reps > 0) s.done = true; else missing++;
      });
      save(); rerenderCard(ex); refreshStats();
      if (missing) toast(missing + ' série(s) sans répétitions : complète-les', 'err');
    },
    apply: (b) => {
      const { ex, info } = ctx(b);
      const sug = suggestion(previous[ex.exercise_id], info);
      if (!sug) return;
      for (const s of ex.sets) if (!s.done && s.kind !== 'W') { s.weight = String(sug.weight); s.reps = String(sug.reps); s.seconds = String(sug.seconds); }
      save(); rerenderCard(ex);
      toast('Objectif appliqué à tes séries');
    },
    warmup: (b) => {
      const { ex, info } = ctx(b);
      const firstWork = ex.sets.find((s) => s.kind !== 'W');
      const prevW = (previous[ex.exercise_id] || []).filter((p) => p.kind !== 'W');
      const target = +(firstWork && firstWork.weight) || (prevW.length ? Math.max(...prevW.map((p) => p.weight)) : 0);
      if (!target) { toast('Indique d’abord la charge de ta première série', 'err'); return; }
      const ws = warmupSets(target, info);
      if (!ws.length) { toast('Charge trop légère pour un échauffement'); return; }
      ex.sets.unshift(...ws.map((s) => newSet(s)));
      save(); rerenderCard(ex);
      toast(`${ws.length} séries d’échauffement ajoutées`);
    },
    kind: async (b) => {
      const { ex, s, info } = ctx(b);
      const v = await actionSheet('Série', [
        ...['N', 'W', 'D', 'F'].map((k) => ({ label: `${KIND_LABEL[k] ? KIND_LABEL[k] + ' · ' : ''}${KIND_NAME[k]}${s.kind === k ? ' ✓' : ''}`, value: k })),
        { label: `Effort ressenti (RPE)${s.rpe ? ` : ${fmtNum(s.rpe)}` : ''}`, value: 'rpe', icon: 'fire' },
        ...(info.type !== 'time' && +s.weight > 20 ? [{ label: `Disques pour ${fmtNum(s.weight)} kg`, value: 'plates', icon: 'tool' }] : []),
        { label: 'Supprimer la série', value: 'del', icon: 'trash', danger: true }
      ]);
      if (!v) return;
      if (v === 'plates') return plateSheet(s.weight);
      if (v === 'rpe') {
        const r = await actionSheet('RPE : à quel point c’était dur ?', [
          { label: '10 · Échec, plus rien dans le réservoir', value: '10' },
          { label: '9,5 · Peut-être une rep de plus', value: '9.5' },
          { label: '9 · Encore 1 rep possible', value: '9' },
          { label: '8,5 · 1 à 2 reps possibles', value: '8.5' },
          { label: '8 · Encore 2 reps possibles', value: '8' },
          { label: '7 · Encore 3 reps possibles', value: '7' },
          { label: '6 · Facile, 4 reps ou plus', value: '6' },
          { label: 'Aucun', value: 'none' }
        ]);
        if (r === null) return;
        s.rpe = r === 'none' ? '' : r;
      } else if (v === 'del') ex.sets.splice(ex.sets.indexOf(s), 1);
      else s.kind = v;
      save(); rerenderCard(ex); refreshStats();
    },
    addset: (b) => {
      const { ex } = ctx(b);
      const last = ex.sets[ex.sets.length - 1];
      ex.sets.push(newSet(last ? { kind: last.kind === 'W' ? 'N' : last.kind, tWeight: last.tWeight, tReps: last.tReps, tSeconds: last.tSeconds } : {}));
      save(); rerenderCard(ex);
    },
    addex: async () => {
      const picked = await pickExercises();
      if (!picked.length) return;
      for (const p of picked) w.exercises.push({ id: uid(), exercise_id: p.id, rest: state.me.default_rest, notes: '', superset: null, sets: [newSet(), newSet(), newSet()] });
      save();
      await loadPrevious();
      // reprend le nombre de séries de la dernière fois
      for (const ex of w.exercises.slice(-picked.length)) {
        const prev = previous[ex.exercise_id];
        if (prev && prev.length) ex.sets = prev.map((p) => newSet({ kind: p.kind }));
      }
      save(); render();
      const cards = $$('.ex-card', el);
      cards[cards.length - picked.length]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    exmenu: async (b) => {
      const { ex, info } = ctx(b);
      const i = w.exercises.indexOf(ex);
      const next = w.exercises[i + 1];
      const v = await actionSheet(info.name, [
        { label: 'Fiche et consignes', value: 'info', icon: 'note' },
        { label: 'Historique et records', value: 'history', icon: 'chart' },
        ...(next && (!ex.superset || ex.superset !== next.superset) ? [{ label: `Superset avec ${infoOf(next).name}`, value: 'ss', icon: 'swap' }] : []),
        ...(ex.superset ? [{ label: 'Retirer du superset', value: 'unss', icon: 'x' }] : []),
        { label: 'Ajouter une note', value: 'note', icon: 'edit' },
        { label: 'Temps de repos', value: 'rest', icon: 'timer' },
        { label: 'Remplacer l’exercice', value: 'replace', icon: 'swap' },
        ...(i > 0 ? [{ label: 'Monter', value: 'up', icon: 'up' }] : []),
        ...(i < w.exercises.length - 1 ? [{ label: 'Descendre', value: 'down', icon: 'down' }] : []),
        { label: 'Retirer l’exercice', value: 'remove', icon: 'trash', danger: true }
      ]);
      if (v === 'info') return exerciseSheet(info, { go });
      if (v === 'history') return go(`#/exercise/${ex.exercise_id}`);
      if (v === 'note') return h.note(b);
      if (v === 'rest') return h.resttime(b);
      if (v === 'ss') {
        const g = ex.superset || next.superset || Math.max(0, ...w.exercises.map((x) => x.superset || 0)) + 1;
        ex.superset = g; next.superset = g;
        toast('Superset créé : enchaîne les deux exercices, le repos vient après le dernier');
      }
      if (v === 'unss') ex.superset = null;
      if (v === 'replace') {
        const [p] = await pickExercises({ multi: false, title: 'Remplacer par…' });
        if (p) { ex.exercise_id = p.id; await loadPrevious(); }
      }
      if (v === 'up' || v === 'down') { const j = v === 'up' ? i - 1 : i + 1; [w.exercises[i], w.exercises[j]] = [w.exercises[j], w.exercises[i]]; }
      if (v === 'remove') {
        if (ex.sets.some((s) => s.done) && !(await confirmBox(`Retirer ${info.name} et ses séries validées ?`, { ok: 'Retirer', danger: true }))) return;
        w.exercises.splice(i, 1);
      }
      if (v) { cleanSupersets(w); save(); render(); }
    },
    note: async (b) => {
      const { ex } = ctx(b);
      const v = await promptBox('Note sur l’exercice', { value: ex.notes, placeholder: 'Réglage machine, sensation, consigne…', multiline: true });
      if (v !== null) { ex.notes = v.trim().slice(0, 300); save(); rerenderCard(ex); }
    },
    resttime: async (b) => {
      const { ex } = ctx(b);
      const opts = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];
      const v = await actionSheet('Temps de repos', opts.map((s) => ({ label: s ? fmtClock(s) + (s === ex.rest ? ' ✓' : '') : 'Désactivé', value: String(s) })));
      if (v !== null) { ex.rest = +v; save(); rerenderCard(ex); }
    },
    tools: () => plateSheet(),
    discard: async () => {
      if (!(await confirmBox(w.edit_id ? 'Annuler les modifications ?' : 'Abandonner cette séance ? Rien ne sera enregistré.', { ok: w.edit_id ? 'Oui, annuler' : 'Abandonner', danger: true }))) return;
      active.clear(); rest.stop();
      if (wakeLock) wakeLock.release();
      go(w.edit_id ? `#/w/${w.edit_id}` : '#/', true);
    },
    finish: () => finishSheet(w, go)
  };
  delegate(el, h);

  return () => { clearInterval(clock); if (wakeLock) { wakeLock.release(); wakeLock = null; } };
}

// ================= FIN DE SÉANCE =================
const toLocalInput = (t) => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };

function finishSheet(w, go) {
  const doneSets = w.exercises.reduce((n, ex) => n + ex.sets.filter((s) => s.done).length, 0);
  const pending = w.exercises.reduce((n, ex) => n + ex.sets.filter((s) => !s.done && (s.reps !== '' || s.seconds !== '')).length, 0);
  if (!doneSets) { toast('Valide au moins une série (bouton ✓)', 'err'); return; }
  const workSets = w.exercises.reduce((n, ex) => n + ex.sets.filter((s) => s.done && s.kind !== 'W').length, 0);
  const manualTime = !!(w.edit_id || w.past);
  const duration = manualTime ? (w.duration_s || 0) : Math.round((Date.now() - w.started_at) / 1000);
  let volume = 0;
  for (const ex of w.exercises) for (const s of ex.sets) if (s.done && s.kind !== 'W') volume += (+s.weight || 0) * (+s.reps || 0);
  let feeling = w.feeling || null;
  sheet(w.edit_id ? 'Enregistrer les modifications' : 'Bravo, séance terminée !', html`
    <form class="stack" data-finish>
      <div class="sum-grid">
        <div><small>Durée</small><b>${fmtDuration(duration)}</b></div>
        <div><small>Volume</small><b>${fmtVolume(volume)}</b></div>
        <div><small>Séries</small><b>${workSets}</b></div>
      </div>
      ${pending ? html`<p class="hint warn">${pending} série${pending > 1 ? 's' : ''} non validée${pending > 1 ? 's' : ''} ne ser${pending > 1 ? 'ont' : 'a'} pas enregistrée${pending > 1 ? 's' : ''}.</p>` : ''}
      <label class="field"><span>Titre</span><input class="input" name="title" maxlength="80" value="${w.title}" required></label>
      <label class="field"><span>Description</span><textarea class="input" name="notes" rows="3" maxlength="2000" placeholder="Comment ça s'est passé ? Les autres pourront réagir.">${w.notes}</textarea></label>
      ${manualTime ? html`<div class="row gap">
        <label class="field grow"><span>Date et heure</span><input class="input" type="datetime-local" name="when" value="${toLocalInput(w.started_at)}" max="${toLocalInput(Date.now())}" required></label>
        <label class="field"><span>Durée (min)</span><input class="input" name="duration" inputmode="numeric" value="${Math.round(duration / 60)}"></label></div>` : ''}
      <div class="field"><span>Ressenti</span><div class="feelings">${FEELINGS.map((f, i) => html`<button type="button" class="feel ${feeling === i + 1 ? 'on' : ''}" data-act="feel" data-v="${i + 1}">${f}</button>`)}</div></div>
      <label class="field"><span>Qui peut voir cette séance ?</span><select class="input" name="visibility">
        <option value="public" ${(w.visibility || 'public') === 'public' ? 'selected' : ''}>Tout le monde</option>
        <option value="followers" ${w.visibility === 'followers' ? 'selected' : ''}>Mes abonnés</option>
        <option value="private" ${w.visibility === 'private' ? 'selected' : ''}>Moi uniquement</option></select></label>
      ${w.routine_id ? html`<label class="check"><input type="checkbox" name="update_routine"> Mettre à jour les objectifs de la séance type avec ce que j’ai fait</label>` : ''}
      ${!w.routine_id && !w.edit_id ? html`<label class="check"><input type="checkbox" name="save_routine"> Enregistrer comme séance type (pour la refaire en un tap)</label>` : ''}
      <button class="btn primary block lg" type="submit">${w.edit_id ? 'Enregistrer' : 'Publier la séance'}</button>
    </form>`,
  (el, close) => {
    delegate(el, { feel: (b) => { feeling = +b.dataset.v === feeling ? null : +b.dataset.v; $$('.feel', el).forEach((x) => x.classList.toggle('on', +x.dataset.v === feeling)); } });
    $('form', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = $('button[type=submit]', el); btn.disabled = true;
      const exercises = w.exercises.map((ex) => ({
        exercise_id: ex.exercise_id, notes: ex.notes, superset: ex.superset || null,
        sets: ex.sets.filter((s) => s.done).map((s) => ({ kind: s.kind, weight: +s.weight || 0, reps: +s.reps || 0, seconds: +s.seconds || 0, rpe: s.rpe === '' ? null : +s.rpe }))
      })).filter((ex) => ex.sets.length);
      const startedAt = manualTime && f.get('when') ? new Date(f.get('when')).getTime() : w.started_at;
      const payload = {
        client_id: w.client_id, title: f.get('title'), notes: f.get('notes'), started_at: startedAt,
        duration_s: manualTime ? Math.round((+f.get('duration') || 0) * 60) : duration,
        visibility: f.get('visibility'), feeling, exercises
      };
      const routineBody = { name: payload.title, exercises: w.exercises.filter((ex) => ex.sets.some((s) => s.done)).map((ex) => ({ exercise_id: ex.exercise_id, rest: ex.rest, notes: ex.notes, superset: ex.superset || null, sets: ex.sets.filter((s) => s.done).map((s) => ({ kind: s.kind, weight: +s.weight || 0, reps: +s.reps || 0, seconds: +s.seconds || 0 })) })) };
      try {
        const saved = w.edit_id
          ? await api(`/workouts/${w.edit_id}`, { method: 'PUT', body: payload })
          : await api('/workouts', { method: 'POST', body: payload });
        if (f.get('update_routine')) await api(`/routines/${w.routine_id}`, { method: 'PUT', body: routineBody }).catch(() => {});
        if (f.get('save_routine')) await api('/routines', { method: 'POST', body: routineBody }).catch(() => {});
        active.clear(); rest.stop(); close();
        bus.emit('workout-saved', saved);
        if (saved.prs && saved.prs.length) celebrate(saved);
        else toast(w.edit_id ? 'Séance mise à jour' : 'Séance publiée 💪');
        go(`#/w/${saved.id}`, true);
      } catch (err) {
        btn.disabled = false;
        if (err.status === 0 && !w.edit_id) {
          outbox.add(payload);
          active.clear(); rest.stop(); close();
          toast('Hors-ligne : la séance sera envoyée dès le retour du réseau');
          go('#/', true);
        } else toastError(err);
      }
    });
  });
}

function celebrate(saved) {
  sheet('', html`<div class="celebrate">
    <div class="trophy">🏆</div>
    <h2>${saved.prs.length === 1 ? 'Nouveau record !' : `${saved.prs.length} nouveaux records !`}</h2>
    <ul class="pr-list">${saved.prs.map((p) => html`<li><b>${p.name}</b><span>${prLabel(p)}</span></li>`)}</ul>
    <button class="btn primary block" data-act="close">Trop bien</button></div>`);
  if (navigator.vibrate) navigator.vibrate([80, 60, 80, 60, 200]);
}

export function prLabel(p) {
  if (p.kind === 'weight') return `Charge max ${fmtNum(p.value)} kg`;
  if (p.kind === '1rm') return `1RM estimé ${fmtNum(p.value)} kg`;
  if (p.kind === 'reps') return `${p.value} répétitions`;
  if (p.kind === 'time') return `${p.value} s`;
  return '';
}

// ================= CALCULATEUR DE DISQUES =================
export function plateSheet(target = '') {
  const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];
  const conf = store.get('plates', { bar: 20, avail: PLATES });
  const compute = (t) => {
    let side = (t - conf.bar) / 2;
    if (side < 0) return null;
    const out = [];
    for (const p of conf.avail.slice().sort((a, b) => b - a)) {
      while (side >= p - 1e-9) { out.push(p); side -= p; }
    }
    return { out, rest: Math.round(side * 2 * 100) / 100 };
  };
  sheet('Calcul des disques', html`<div class="stack">
    <div class="row gap"><label class="field grow"><span>Charge totale (kg)</span><input class="input lg-input" data-t inputmode="decimal" value="${target}" placeholder="100"></label>
    <label class="field"><span>Barre</span><select class="input" data-bar>${[20, 15, 10, 7, 0].map((b) => html`<option value="${b}" ${conf.bar === b ? 'selected' : ''}>${b ? b + ' kg' : 'Aucune'}</option>`)}</select></label></div>
    <div class="plates" data-out></div>
    <div class="field"><span>Disques disponibles</span><div class="chips wrap">${PLATES.map((p) => html`<button class="chip ${conf.avail.includes(p) ? 'on' : ''}" data-act="pl" data-p="${p}">${fmtNum(p)}</button>`)}</div></div>
  </div>`, (el) => {
    const out = $('[data-out]', el);
    const upd = () => {
      const t = parseFloat($('[data-t]', el).value.replace(',', '.'));
      if (!t) { out.innerHTML = '<p class="muted">Entre une charge pour voir les disques à mettre de chaque côté.</p>'; return; }
      const r = compute(t);
      if (!r) { out.innerHTML = html`<p class="muted">La barre seule pèse déjà ${conf.bar} kg.</p>`.s; return; }
      out.innerHTML = html`<div class="bar-viz"><span class="sleeve"></span>${r.out.map((p) => html`<span class="plate p${String(p).replace('.', '_')}">${fmtNum(p)}</span>`)}</div>
        <p><b>De chaque côté :</b> ${r.out.length ? r.out.map(fmtNum).join(' + ') + ' kg' : 'rien, la barre seule'}</p>
        ${r.rest ? html`<p class="hint warn">Impossible d'atteindre exactement : il manque ${fmtNum(r.rest)} kg.</p>` : ''}`.s;
    };
    $('[data-t]', el).addEventListener('input', upd);
    $('[data-bar]', el).addEventListener('change', (e) => { conf.bar = +e.target.value; store.set('plates', conf); upd(); });
    delegate(el, { pl: (b) => {
      const p = +b.dataset.p; const i = conf.avail.indexOf(p);
      if (i >= 0) conf.avail.splice(i, 1); else conf.avail.push(p);
      b.classList.toggle('on'); store.set('plates', conf); upd();
    } });
    upd();
    if (!target) setTimeout(() => $('[data-t]', el).focus(), 60);
  });
}

// ================= ÉCRAN DE DÉPART =================
const thumbs = (exs) => html`<div class="thumb-row">${exs.slice(0, 6).map((e) => exThumb(e, 'sm'))}${exs.length > 6 ? html`<span class="more-n">+${exs.length - 6}</span>` : ''}</div>`;
const routineMeta = (r) => {
  const sets = r.exercises.reduce((n, e) => n + e.sets.length, 0);
  const muscles = [...new Set(r.exercises.map((e) => e.muscle))].slice(0, 3).join(' · ');
  return `${r.exercises.length} exercice${r.exercises.length > 1 ? 's' : ''} · ${sets} séries${muscles ? ' · ' + muscles : ''}`;
};

export async function startView(el, { go }) {
  if (active.get()) { go('#/log', true); return; }
  const [routines, programs] = await Promise.all([api('/routines'), api('/programs')]);
  let openProg = null, showProgs = !routines.length, reorder = false;
  const render = () => {
    el.innerHTML = html`
      <header class="topbar"><h1 class="big">Nouvelle séance</h1>
        ${routines.length > 1 ? html`<div class="topbar-actions"><button class="btn ghost sm" data-act="reorder">${reorder ? 'Terminé' : 'Réordonner'}</button></div>` : ''}</header>
      <div class="page stack">
        <div class="section-head"><h2>Mes séances types</h2><button class="link" data-act="newroutine">${icon('plus')} Créer</button></div>
        ${routines.length ? html`<div class="routine-grid">${routines.map((r, i) => html`<article class="routine-tile">
            <button class="rt-main" data-act="${reorder ? '' : 'startr'}" data-id="${r.id}">
              <span class="rt-name">${r.name}</span>
              <small class="muted">${routineMeta(r)}</small>
              ${thumbs(r.exercises)}
            </button>
            ${reorder ? html`<div class="rt-order"><button class="icon-btn sm" data-act="up" data-i="${i}" ${i ? '' : 'disabled'} aria-label="Monter">${icon('up')}</button>
              <button class="icon-btn sm" data-act="down" data-i="${i}" ${i < routines.length - 1 ? '' : 'disabled'} aria-label="Descendre">${icon('down')}</button></div>`
              : html`<div class="rt-actions"><button class="btn primary sm grow" data-act="startr" data-id="${r.id}">${icon('play')} Lancer</button>
              <button class="icon-btn sm" data-act="rmenu" data-id="${r.id}" aria-label="Options">${icon('more')}</button></div>`}
          </article>`)}</div>`
          : html`<div class="card intro-card">
            <h3>Prépare tes séances une seule fois</h3>
            <p class="muted small">Crée tes séances types (ex. « Push », « Pull », « Jambes ») avec leurs exercices, le nombre de séries et le temps de repos. Ensuite : un tap pour lancer, et tu ne notes que tes charges et répétitions.</p>
            <button class="btn primary block" data-act="newroutine">${icon('plus')} Créer ma première séance type</button>
            <button class="btn ghost block" data-act="showprogs">Partir d’un modèle (PPL, 5×5, full body…)</button>
          </div>`}
        <div class="row gap">
          <button class="btn grow" data-act="empty">${icon('play')} Séance libre</button>
          <button class="btn ghost grow" data-act="past">${icon('calendar')} Séance déjà faite</button>
        </div>
        <button class="section-toggle" data-act="showprogs">${showProgs ? '▾' : '▸'} Modèles prêts à l’emploi <small class="muted">(${programs.length})</small></button>
        ${showProgs ? programs.map((p) => html`<article class="card routine">
          <div class="row"><h3 class="grow">${p.name}</h3><span class="tag">${p.level}</span></div>
          <p class="muted small">${p.desc}</p>
          ${thumbs(p.exercises)}
          ${openProg === p.id ? html`<ul class="prog-list">${p.exercises.map((e) => html`<li><span class="grow">${e.superset ? '⇄ ' : ''}${e.name}</span><small>${e.sets.length} × ${e.type === 'time' ? e.sets[0].seconds + ' s' : e.sets[0].reps}</small></li>`)}</ul>` : ''}
          <div class="row gap"><button class="btn primary grow" data-act="progsave" data-i="${p.id}">${icon('copy')} Ajouter à mes séances</button>
          <button class="btn ghost" data-act="progview" data-i="${p.id}" aria-label="Détail">${icon(openProg === p.id ? 'up' : 'list')}</button>
          <button class="btn ghost" data-act="prog" data-i="${p.id}" aria-label="Lancer sans enregistrer">${icon('play')}</button></div>
        </article>`) : ''}
      </div>`.s;
  };
  render();
  await loadExercises();
  const progRoutine = (p) => ({ name: p.name, exercises: p.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s, weight: '' })) })) });
  const move = async (i, j) => {
    [routines[i], routines[j]] = [routines[j], routines[i]];
    render();
    await api('/routines/reorder', { method: 'POST', body: { ids: routines.map((r) => r.id) } }).catch(toastError);
  };
  delegate(el, {
    empty: () => { startWorkout(); go('#/log'); },
    past: () => pastSheet(routines, go),
    startr: (b) => { startWorkout({ routine: routines.find((r) => r.id === +b.dataset.id) }); go('#/log'); },
    newroutine: () => go('#/routine/new'),
    showprogs: () => { showProgs = !showProgs; render(); },
    reorder: () => { reorder = !reorder; render(); },
    up: (b) => move(+b.dataset.i, +b.dataset.i - 1),
    down: (b) => move(+b.dataset.i, +b.dataset.i + 1),
    prog: (b) => { startWorkout({ routine: progRoutine(programs[+b.dataset.i]) }); go('#/log'); },
    progview: (b) => { openProg = openProg === +b.dataset.i ? null : +b.dataset.i; render(); },
    progsave: async (b) => {
      const p = programs[+b.dataset.i];
      try {
        const r = await api('/routines', { method: 'POST', body: { name: p.name, exercises: p.exercises.map((e) => ({ exercise_id: e.exercise_id, rest: e.rest, superset: e.superset, sets: e.sets })) } });
        toast('Ajoutée à tes séances types : ajuste-la si besoin');
        go(`#/routine/${r.id}`);
      } catch (e) { toastError(e); }
    },
    rmenu: async (b) => {
      const r = routines.find((x) => x.id === +b.dataset.id);
      const v = await actionSheet(r.name, [
        { label: 'Modifier', value: 'edit', icon: 'edit' },
        { label: 'Noter comme déjà faite', value: 'past', icon: 'calendar' },
        { label: 'Dupliquer', value: 'dup', icon: 'copy' },
        { label: 'Supprimer', value: 'del', icon: 'trash', danger: true }
      ]);
      if (v === 'edit') go(`#/routine/${r.id}`);
      if (v === 'past') return pastSheet(routines, go, r);
      if (v === 'dup') {
        await api('/routines', { method: 'POST', body: { name: `${r.name} (copie)`.slice(0, 60), notes: r.notes, exercises: r.exercises } }).catch(toastError);
        routines.splice(0, routines.length, ...(await api('/routines'))); render();
      }
      if (v === 'del' && await confirmBox(`Supprimer la séance type « ${r.name} » ? Tes séances déjà faites restent dans l’historique.`, { ok: 'Supprimer', danger: true })) {
        await api(`/routines/${r.id}`, { method: 'DELETE' });
        routines.splice(routines.indexOf(r), 1); render();
      }
    }
  });
}

// Séance déjà faite : date en un tap, puis la séance type (ou libre)
function pastSheet(routines, go, preset = null) {
  const local = (t) => { const d = new Date(t); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  const today = local(Date.now());
  sheet('Noter une séance déjà faite', html`<div class="stack">
    <div class="chips wrap" data-days>${[['Aujourd’hui', 0], ['Hier', 1], ['Avant-hier', 2]].map(([l, n], i) => html`<button class="chip ${i ? '' : 'on'}" data-act="day" data-v="${local(Date.now() - n * 86400000)}">${l}</button>`)}</div>
    <div class="row gap">
      <label class="field grow"><span>Date</span><input class="input" type="date" data-date value="${today}" max="${today}"></label>
      <label class="field"><span>Heure</span><input class="input" type="time" data-time value="${store.get('pastTime', '18:00')}"></label>
      <label class="field"><span>Durée (min)</span><input class="input" data-dur inputmode="numeric" value="${store.get('pastDur', 60)}"></label>
    </div>
    <div class="list-label">Quelle séance ?</div>
    ${routines.map((r) => html`<button class="user-row pick ${preset && preset.id === r.id ? 'sel' : ''}" data-act="pick" data-id="${r.id}"><span class="grow"><b>${r.name}</b><small>${routineMeta(r)}</small></span>${icon('play')}</button>`)}
    <button class="user-row pick" data-act="pick" data-id=""><span class="grow"><b>Séance libre</b><small>Choisis les exercices toi-même</small></span>${icon('play')}</button>
  </div>`, (el, close) => {
    const dateIn = $('[data-date]', el);
    delegate(el, {
      day: (b) => { dateIn.value = b.dataset.v; $$('[data-days] .chip', el).forEach((c) => c.classList.toggle('on', c === b)); },
      pick: (b) => {
        const time = $('[data-time]', el).value || '18:00';
        const dur = Math.max(1, +$('[data-dur]', el).value || 60);
        store.set('pastTime', time); store.set('pastDur', dur);
        const at = new Date(dateIn.value + 'T' + time + ':00').getTime();
        if (!at || at > Date.now() + 60000) { toast('Choisis une date passée', 'err'); return; }
        const routine = b.dataset.id ? routines.find((r) => r.id === +b.dataset.id) : null;
        startWorkout({ routine, past: true, at, duration: dur * 60 });
        close(); go('#/log');
      }
    });
    dateIn.addEventListener('change', () => $$('[data-days] .chip', el).forEach((c) => c.classList.toggle('on', c.dataset.v === dateIn.value)));
  });
}

// ================= ÉDITEUR DE ROUTINE =================
export async function routineEditView(el, { go, params }) {
  await loadExercises();
  const isNew = params[0] === 'new';
  let r = { name: '', notes: '', exercises: [] };
  if (!isNew) {
    const all = await api('/routines');
    const found = all.find((x) => x.id === +params[0]);
    if (!found) { el.innerHTML = '<p class="page">Séance type introuvable</p>'; return; }
    r = { name: found.name, notes: found.notes, exercises: found.exercises.map((e) => ({ exercise_id: e.exercise_id, rest: e.rest, notes: e.notes || '', superset: e.superset || null, sets: e.sets })) };
  }
  const render = () => {
    const letters = supersetLetters(r.exercises);
    el.innerHTML = html`
      <header class="topbar"><button class="icon-btn" data-act="back" aria-label="Retour">${icon('back')}</button><h1>${isNew ? 'Nouvelle séance type' : 'Modifier la séance type'}</h1>
        <div class="topbar-actions"><button class="btn primary sm" data-act="save">Enregistrer</button></div></header>
      <div class="page stack">
        <input class="title-input" data-name placeholder="Nom (ex. Push, Jambes, Haut du corps…)" value="${r.name}" maxlength="60">
        <p class="muted small">Choisis tes exercices, le nombre de séries, l’objectif de répétitions et ton temps de repos. Pendant la séance, ces objectifs s’affichent en grisé : tu ne notes que ce que tu as fait.</p>
        ${r.exercises.map((ex, i) => {
          const info = exerciseById(ex.exercise_id) || { name: '?', muscle: '' };
          const next = r.exercises[i + 1];
          return html`<section class="ex-card ${ex.superset ? 'ss' : ''}" data-i="${i}">
            ${ex.superset ? html`<div class="ss-label">Superset ${letters.get(ex.superset)}</div>` : ''}
            <div class="ex-head"><span class="ex-thumb-btn">${exThumb(info)}</span><div class="ex-title"><b>${info.name}</b><small>${info.muscle || ''}</small></div>
            ${i > 0 ? html`<button class="icon-btn sm" data-act="mv" data-d="-1" aria-label="Monter">${icon('up')}</button>` : ''}
            ${i < r.exercises.length - 1 ? html`<button class="icon-btn sm" data-act="mv" data-d="1" aria-label="Descendre">${icon('down')}</button>` : ''}
            <button class="icon-btn sm" data-act="rm" aria-label="Retirer">${icon('trash')}</button></div>
            <div class="set-head r"><span>Série</span><span>${info.type === 'time' ? 'Objectif (s)' : 'kg (option.)'}</span><span>${info.type === 'time' ? '' : 'Objectif reps'}</span><span></span></div>
            ${ex.sets.map((s, j) => html`<div class="set-row r" data-j="${j}">
              <span class="set-kind k${s.kind}">${s.kind === 'N' ? j + 1 : KIND_LABEL[s.kind]}</span>
              ${info.type === 'time'
                ? html`<input class="set-in" data-f="seconds" inputmode="numeric" value="${s.seconds || ''}" placeholder="s"><span></span>`
                : html`<input class="set-in" data-f="weight" inputmode="decimal" value="${s.weight || ''}" placeholder="kg"><input class="set-in" data-f="reps" inputmode="numeric" value="${s.reps || ''}" placeholder="reps">`}
              <button class="icon-btn sm" data-act="rmset" aria-label="Supprimer la série">${icon('x')}</button></div>`)}
            <div class="row gap"><button class="add-set grow" data-act="addset">${icon('plus')} Série</button>
            <button class="add-set" data-act="rest">${icon('timer')} ${ex.rest ? fmtClock(ex.rest) : 'Off'}</button>
            ${next ? html`<button class="add-set" data-act="ss">${ex.superset && ex.superset === next.superset ? '⇄ Défaire' : '⇄ Superset'}</button>` : ''}</div>
          </section>`;
        })}
        <button class="btn block" data-act="add">${icon('plus')} Ajouter des exercices</button>
        ${r.exercises.length ? html`<button class="btn primary block" data-act="save">Enregistrer la séance type</button>` : ''}
        ${!isNew ? html`<button class="btn ghost block danger-text" data-act="del">Supprimer la séance type</button>` : ''}
      </div>`.s;
  };
  render();
  el.addEventListener('input', (e) => {
    if (e.target.matches('[data-name]')) { r.name = e.target.value; return; }
    const inp = e.target.closest('.set-in'); if (!inp) return;
    const ex = r.exercises[+inp.closest('[data-i]').dataset.i];
    ex.sets[+inp.closest('[data-j]').dataset.j][inp.dataset.f] = inp.value.replace(',', '.');
  });
  const exOf = (b) => r.exercises[+b.closest('[data-i]').dataset.i];
  delegate(el, {
    back: () => history.back(),
    add: async () => {
      const p = await pickExercises();
      for (const e of p) r.exercises.push({ exercise_id: e.id, rest: state.me.default_rest, notes: '', superset: null, sets: [{ kind: 'N', reps: 10, weight: '' }, { kind: 'N', reps: 10, weight: '' }, { kind: 'N', reps: 10, weight: '' }] });
      render();
    },
    rm: (b) => { r.exercises.splice(+b.closest('[data-i]').dataset.i, 1); cleanSupersets(r); render(); },
    mv: (b) => { const i = +b.closest('[data-i]').dataset.i, j = i + +b.dataset.d; [r.exercises[i], r.exercises[j]] = [r.exercises[j], r.exercises[i]]; cleanSupersets(r); render(); },
    addset: (b) => { const ex = exOf(b); const l = ex.sets[ex.sets.length - 1] || { kind: 'N', reps: 10 }; ex.sets.push({ ...l }); render(); },
    rmset: (b) => { exOf(b).sets.splice(+b.closest('[data-j]').dataset.j, 1); render(); },
    ss: (b) => {
      const i = +b.closest('[data-i]').dataset.i;
      const ex = r.exercises[i], next = r.exercises[i + 1];
      if (ex.superset && ex.superset === next.superset) next.superset = null;
      else { const g = ex.superset || next.superset || Math.max(0, ...r.exercises.map((x) => x.superset || 0)) + 1; ex.superset = g; next.superset = g; }
      cleanSupersets(r); render();
    },
    rest: async (b) => {
      const ex = exOf(b);
      const v = await actionSheet('Temps de repos', [0, 30, 45, 60, 75, 90, 120, 150, 180, 240, 300].map((s) => ({ label: (s ? fmtClock(s) : 'Désactivé') + (s === ex.rest ? ' ✓' : ''), value: String(s) })));
      if (v !== null) { ex.rest = +v; render(); }
    },
    save: async () => {
      try {
        const body = { ...r, exercises: r.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ kind: s.kind, weight: +s.weight || 0, reps: +s.reps || 0, seconds: +s.seconds || 0 })) })) };
        if (isNew) await api('/routines', { method: 'POST', body }); else await api(`/routines/${params[0]}`, { method: 'PUT', body });
        toast('Séance type enregistrée'); go('#/start', true);
      } catch (e) { toastError(e); }
    },
    del: async () => {
      if (!(await confirmBox('Supprimer cette séance type ?', { ok: 'Supprimer', danger: true }))) return;
      await api(`/routines/${params[0]}`, { method: 'DELETE' }); go('#/start', true);
    }
  });
}
