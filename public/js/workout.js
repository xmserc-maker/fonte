import { html, raw, $, $$, delegate, icon, fmtClock, fmtNum, fmtVolume, fmtDuration, fmtSet, store, uid, KIND_LABEL, KIND_NAME, FEELINGS  , est1rm } from './util.js';
import { api, state, outbox, loadExercises, exerciseById, bus } from './api.js';
import { sheet, actionSheet, confirmBox, promptBox, pickExercises, toast, toastError } from './ui.js';

// ================= ÉTAT DE LA SÉANCE EN COURS =================
// Persisté dans localStorage : on peut fermer l'app en pleine séance sans rien perdre.
export const active = {
  get: () => store.get('active'),
  save: (w) => store.set('active', w),
  clear: () => { store.del('active'); store.del('rest'); }
};

const newSet = (from = {}) => ({ id: uid(), kind: from.kind || 'N', weight: from.weight ?? '', reps: from.reps ?? '', seconds: from.seconds ?? '', rpe: '', done: false });

function autoTitle(date = new Date()) {
  const h = date.getHours();
  const moment = h < 11 ? 'du matin' : h < 14 ? 'du midi' : h < 18 ? "de l'après-midi" : 'du soir';
  return `Séance ${moment}`;
}

export function startWorkout({ routine = null, exercises = [] } = {}) {
  const w = {
    client_id: uid(),
    title: routine ? routine.name : autoTitle(),
    notes: '',
    started_at: Date.now(),
    routine_id: routine ? routine.id : null,
    exercises: (routine ? routine.exercises : exercises).map((ex) => ({
      id: uid(),
      exercise_id: ex.exercise_id ?? ex.id,
      rest: ex.rest ?? state.me.default_rest,
      notes: ex.notes || '',
      sets: ex.sets && ex.sets.length ? ex.sets.map((s) => newSet({ kind: s.kind, weight: s.weight || '', reps: s.reps || '', seconds: s.seconds || '' })) : [newSet()]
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
      id: uid(), exercise_id: ex.exercise_id, rest: state.me.default_rest, notes: ex.notes,
      sets: ex.sets.map((s) => ({ ...newSet(s), rpe: s.rpe ?? '', done: true }))
    }))
  };
  active.save(w);
  return w;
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
export const rest = {
  get: () => store.get('rest'),
  start(seconds) {
    if (!seconds) return;
    store.set('rest', { end: Date.now() + seconds * 1000, total: seconds });
    try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); } catch { /* */ }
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
      toast('Repos terminé, série suivante 💪');
      return;
    }
    $('b', bar).textContent = fmtClock(left);
    $('.rest-progress span', bar).style.transform = `scaleX(${Math.max(0, left / cur.total)})`;
  };
  tick();
  if (!restTick) restTick = setInterval(tick, 250);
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
  keepAwake();

  let previous = {};
  const loadPrevious = async () => {
    const ids = [...new Set(w.exercises.map((e) => e.exercise_id))].filter((id) => !previous[id]);
    if (!ids.length) return;
    try { Object.assign(previous, await api(`/exercises/last?ids=${ids.join(',')}`)); } catch { /* hors-ligne : pas de colonne précédent */ }
  };
  const save = () => active.save(w);
  const findEx = (id) => w.exercises.find((e) => e.id === id);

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
      <button class="set-kind k${s.kind}" data-act="kind" aria-label="Type de série">${s.kind === 'N' ? n : KIND_LABEL[s.kind]}</button>
      <button class="set-prev" data-act="useprev" ${prev ? '' : 'disabled'}>${prev ? fmtSet(prev, info.type).replace(' kg × ', '×') : '—'}</button>
      ${isTime
        ? html`<input class="set-in" data-f="seconds" inputmode="numeric" placeholder="${prev ? prev.seconds : 's'}" value="${s.seconds}" aria-label="Secondes">`
        : html`<input class="set-in" data-f="weight" inputmode="decimal" placeholder="${carry ?? (prev ? fmtNum(prev.weight) : bw ? '+kg' : 'kg')}" value="${s.weight}" aria-label="Charge en kg">`}
      ${isTime
        ? html`<input class="set-in" data-f="weight" inputmode="decimal" placeholder="${prev && prev.weight ? fmtNum(prev.weight) : '+kg'}" value="${s.weight}" aria-label="Lest">`
        : html`<input class="set-in" data-f="reps" inputmode="numeric" placeholder="${prev ? prev.reps : 'reps'}" value="${s.reps}" aria-label="Répétitions">`}
      <button class="set-done" data-act="done" aria-label="Valider la série">${icon('check')}</button>
    </div>`;
  };

  const exCard = (ex) => {
    const info = exerciseById(ex.exercise_id) || { name: '?', type: 'weight', muscle: '' };
    const isTime = info.type === 'time';
    return html`<section class="ex-card" data-ex="${ex.id}">
      <div class="ex-head">
        <button class="ex-title" data-act="history"><b>${info.name}</b><small>${info.muscle}</small></button>
        <button class="icon-btn" data-act="exmenu" aria-label="Options">${icon('more')}</button>
      </div>
      ${ex.notes ? html`<p class="ex-note" data-act="note">${ex.notes}</p>` : ''}
      <button class="ex-rest" data-act="resttime">${icon('timer')} Repos ${ex.rest ? fmtClock(ex.rest) : 'désactivé'}</button>
      <div class="set-head"><span>Série</span><span>Précédent</span><span>${isTime ? 'Secondes' : info.type === 'bodyweight' ? '+kg' : 'kg'}</span><span>${isTime ? '+kg' : 'Reps'}</span><span></span></div>
      ${ex.sets.map((s, i) => setRow(ex, s, i, info))}
      <button class="add-set" data-act="addset">${icon('plus')} Ajouter une série</button>
    </section>`;
  };

  const render = () => {
    const st = stats();
    el.innerHTML = html`
      <header class="topbar log-top">
        <button class="icon-btn" data-act="minimize" aria-label="Réduire">${icon('down')}</button>
        <div class="log-clock"><b data-clock>0:00</b><small>${w.edit_id ? 'Modification' : 'En cours'}</small></div>
        <button class="btn primary sm" data-act="finish">${w.edit_id ? 'Enregistrer' : 'Terminer'}</button>
      </header>
      <div class="log-stats"><div><small>Volume</small><b data-vol>${fmtVolume(st.volume)}</b></div><div><small>Séries</small><b data-sets>${st.sets}</b></div><div><small>Exercices</small><b>${w.exercises.length}</b></div></div>
      <input class="title-input" data-title value="${w.title}" maxlength="80" aria-label="Nom de la séance">
      <div class="log">
        ${w.exercises.length ? w.exercises.map(exCard) : html`<div class="empty small"><p>Ajoute ton premier exercice pour commencer.</p></div>`}
        <button class="btn primary block" data-act="addex">${icon('plus')} Ajouter un exercice</button>
        <div class="row gap"><button class="btn ghost grow" data-act="tools">${icon('tool')} Calcul disques</button>
        <button class="btn ghost grow danger-text" data-act="discard">${w.edit_id ? 'Annuler les modifs' : 'Abandonner'}</button></div>
      </div>`.s;
    tickClock();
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
    c.textContent = fmtClock(w.edit_id ? (w.duration_s || 0) : (Date.now() - w.started_at) / 1000);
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
  // Entrée sur le champ reps = valider la série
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
    return { ex, s, info: ex && (exerciseById(ex.exercise_id) || {}) };
  };

  const h = {
    minimize: () => go('#/'),
    done: (b) => {
      const { ex, s, info } = ctx(b);
      const idx = ex.sets.indexOf(s);
      const prev = previous[ex.exercise_id] && previous[ex.exercise_id][idx];
      if (!s.done) {
        // valeurs vides → on reprend ce qui était suggéré (précédent ou série au-dessus)
        const above = ex.sets[idx - 1];
        // la charge suit la série du dessus déjà faite aujourd'hui ; les reps visent la dernière séance
        const aboveDone = above && above.done && above.kind !== 'W' && s.kind !== 'W';
        const fill = (f) => {
          if (s[f] !== '' && s[f] !== undefined) return;
          if (f === 'weight' && aboveDone && above.weight !== '') s[f] = above.weight;
          else s[f] = prev && prev[f] ? String(prev[f]) : above && above[f] !== '' ? above[f] : '';
        };
        if (info.type === 'time') { fill('seconds'); fill('weight'); } else { fill('weight'); fill('reps'); }
        const ok = info.type === 'time' ? +s.seconds > 0 : +s.reps > 0;
        if (!ok) { toast(info.type === 'time' ? 'Indique une durée' : 'Indique le nombre de répétitions', 'err'); return; }
        if (info.type === 'weight' && s.weight === '') s.weight = '0';
        s.done = true;
        if (navigator.vibrate) navigator.vibrate(30);
        // Détection de record en direct
        const best = Math.max(0, ...((previous[ex.exercise_id] || []).filter((p) => p.kind !== 'W').map((p) => est1rm(p.weight, p.reps))));
        if (info.type === 'weight' && previous[ex.exercise_id] && est1rm(+s.weight, +s.reps) > best && s.kind !== 'W' && !ex.prToast) { ex.prToast = true; toast('🏆 Mieux que la dernière fois !', 'gold'); }
        if (ex.rest && s.kind !== 'W') rest.start(ex.rest);
      } else s.done = false;
      save();
      const card = b.closest('[data-ex]');
      card.outerHTML = exCard(ex).s;
      refreshStats();
      // focus sur la série suivante
      if (s.done && !('ontouchstart' in window)) { const next = ex.sets[idx + 1]; if (next && !next.done) { const r = $(`[data-set="${next.id}"] .set-in`, el); if (r) r.focus({ preventScroll: false }); } }
    },
    useprev: (b) => {
      const { ex, s, info } = ctx(b);
      const prev = previous[ex.exercise_id][ex.sets.indexOf(s)];
      if (!prev) return;
      s.weight = String(prev.weight || ''); s.reps = String(prev.reps || ''); s.seconds = String(prev.seconds || '');
      save();
      b.closest('[data-set]').outerHTML = setRow(ex, s, ex.sets.indexOf(s), info).s;
    },
    kind: async (b) => {
      const { ex, s } = ctx(b);
      const v = await actionSheet('Type de série', [
        ...['N', 'W', 'D', 'F'].map((k) => ({ label: `${KIND_LABEL[k] ? KIND_LABEL[k] + ' · ' : ''}${KIND_NAME[k]}`, value: k })),
        { label: 'Supprimer la série', value: 'del', icon: 'trash', danger: true }
      ]);
      if (!v) return;
      if (v === 'del') ex.sets.splice(ex.sets.indexOf(s), 1); else s.kind = v;
      save(); render();
    },
    addset: (b) => {
      const { ex } = ctx(b);
      const last = ex.sets[ex.sets.length - 1];
      ex.sets.push(newSet(last ? { kind: last.kind === 'W' ? 'N' : last.kind, weight: last.weight, reps: last.reps, seconds: last.seconds } : {}));
      save(); render();
      const id = ex.sets[ex.sets.length - 1].id;
      const r = $(`[data-set="${id}"] .set-in`, el); if (r) r.focus();
    },
    addex: async () => {
      const picked = await pickExercises();
      if (!picked.length) return;
      for (const p of picked) w.exercises.push({ id: uid(), exercise_id: p.id, rest: state.me.default_rest, notes: '', sets: [newSet(), newSet(), newSet()] });
      save();
      await loadPrevious();
      // pré-remplit le nombre de séries avec celui de la dernière fois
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
      const v = await actionSheet(info.name, [
        { label: 'Historique et records', value: 'history', icon: 'chart' },
        { label: 'Ajouter une note', value: 'note', icon: 'note' },
        { label: 'Temps de repos', value: 'rest', icon: 'timer' },
        { label: 'Remplacer l’exercice', value: 'replace', icon: 'swap' },
        ...(i > 0 ? [{ label: 'Monter', value: 'up', icon: 'up' }] : []),
        ...(i < w.exercises.length - 1 ? [{ label: 'Descendre', value: 'down', icon: 'down' }] : []),
        { label: 'Retirer l’exercice', value: 'remove', icon: 'trash', danger: true }
      ]);
      if (v === 'history') return go(`#/exercise/${ex.exercise_id}`);
      if (v === 'note') return h.note(b);
      if (v === 'rest') return h.resttime(b);
      if (v === 'replace') {
        const [p] = await pickExercises({ multi: false, title: 'Remplacer par…' });
        if (p) { ex.exercise_id = p.id; await loadPrevious(); }
      }
      if (v === 'up' || v === 'down') { const j = v === 'up' ? i - 1 : i + 1; [w.exercises[i], w.exercises[j]] = [w.exercises[j], w.exercises[i]]; }
      if (v === 'remove') {
        if (ex.sets.some((s) => s.done) && !(await confirmBox(`Retirer ${info.name} et ses séries validées ?`, { ok: 'Retirer', danger: true }))) return;
        w.exercises.splice(i, 1);
      }
      if (v) { save(); render(); }
    },
    history: (b) => go(`#/exercise/${ctx(b).ex.exercise_id}`),
    note: async (b) => {
      const { ex } = ctx(b);
      const v = await promptBox('Note sur l’exercice', { value: ex.notes, placeholder: 'Réglage machine, sensation, consigne…', multiline: true });
      if (v !== null) { ex.notes = v.trim().slice(0, 300); save(); render(); }
    },
    resttime: async (b) => {
      const { ex } = ctx(b);
      const opts = [0, 30, 45, 60, 90, 120, 150, 180, 240, 300];
      const v = await actionSheet('Temps de repos', opts.map((s) => ({ label: s ? fmtClock(s) + (s === ex.rest ? ' ✓' : '') : 'Désactivé', value: String(s) })));
      if (v !== null) { ex.rest = +v; save(); render(); }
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
function finishSheet(w, go) {
  const doneSets = w.exercises.reduce((n, ex) => n + ex.sets.filter((s) => s.done).length, 0);
  const pending = w.exercises.reduce((n, ex) => n + ex.sets.filter((s) => !s.done && (s.reps !== '' || s.seconds !== '')).length, 0);
  if (!doneSets) { toast('Valide au moins une série (bouton ✓)', 'err'); return; }
  const workSets = w.exercises.reduce((n, ex) => n + ex.sets.filter((s) => s.done && s.kind !== 'W').length, 0);
  const duration = w.edit_id ? (w.duration_s || 0) : Math.round((Date.now() - w.started_at) / 1000);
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
      ${w.edit_id ? html`<label class="field"><span>Durée (minutes)</span><input class="input" name="duration" inputmode="numeric" value="${Math.round(duration / 60)}"></label>` : ''}
      <div class="field"><span>Ressenti</span><div class="feelings">${FEELINGS.map((f, i) => html`<button type="button" class="feel ${feeling === i + 1 ? 'on' : ''}" data-act="feel" data-v="${i + 1}">${f}</button>`)}</div></div>
      <label class="field"><span>Qui peut voir cette séance ?</span><select class="input" name="visibility">
        <option value="public" ${(w.visibility || 'public') === 'public' ? 'selected' : ''}>Tout le monde</option>
        <option value="followers" ${w.visibility === 'followers' ? 'selected' : ''}>Mes abonnés</option>
        <option value="private" ${w.visibility === 'private' ? 'selected' : ''}>Moi uniquement</option></select></label>
      ${w.routine_id ? html`<label class="check"><input type="checkbox" name="update_routine"> Mettre à jour la routine avec cette séance</label>` : ''}
      ${!w.routine_id && !w.edit_id ? html`<label class="check"><input type="checkbox" name="save_routine"> Enregistrer aussi comme routine</label>` : ''}
      <button class="btn primary block lg" type="submit">${w.edit_id ? 'Enregistrer' : 'Publier la séance'}</button>
    </form>`,
  (el, close) => {
    delegate(el, { feel: (b) => { feeling = +b.dataset.v === feeling ? null : +b.dataset.v; $$('.feel', el).forEach((x) => x.classList.toggle('on', +x.dataset.v === feeling)); } });
    $('form', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = $('button[type=submit]', el); btn.disabled = true;
      const exercises = w.exercises.map((ex) => ({
        exercise_id: ex.exercise_id, notes: ex.notes,
        sets: ex.sets.filter((s) => s.done).map((s) => ({ kind: s.kind, weight: +s.weight || 0, reps: +s.reps || 0, seconds: +s.seconds || 0, rpe: s.rpe === '' ? null : +s.rpe }))
      })).filter((ex) => ex.sets.length);
      const payload = {
        client_id: w.client_id, title: f.get('title'), notes: f.get('notes'), started_at: w.started_at,
        duration_s: w.edit_id ? Math.round((+f.get('duration') || 0) * 60) : duration,
        visibility: f.get('visibility'), feeling, exercises
      };
      const routineBody = { name: payload.title, exercises: w.exercises.filter((ex) => ex.sets.some((s) => s.done)).map((ex) => ({ exercise_id: ex.exercise_id, rest: ex.rest, notes: ex.notes, sets: ex.sets.filter((s) => s.done).map((s) => ({ kind: s.kind, weight: +s.weight || 0, reps: +s.reps || 0, seconds: +s.seconds || 0 })) })) };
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
    setTimeout(() => $('[data-t]', el).focus(), 60);
  });
}

// ================= ÉCRAN DE DÉPART =================
export async function startView(el, { go }) {
  if (active.get()) { go('#/log', true); return; }
  const routines = await api('/routines');
  const render = () => {
    el.innerHTML = html`
      <header class="topbar"><h1 class="big">Nouvelle séance</h1></header>
      <div class="page stack">
        <button class="btn primary block lg" data-act="empty">${icon('play')} Démarrer une séance vide</button>
        <div class="section-head"><h2>Mes routines</h2><button class="link" data-act="newroutine">${icon('plus')} Créer</button></div>
        ${routines.length ? routines.map((r) => html`<article class="card routine">
          <div class="row"><div class="grow"><h3>${r.name}</h3><p class="muted small">${r.exercises.map((e) => e.name).join(' · ')}</p></div>
          <button class="icon-btn" data-act="rmenu" data-id="${r.id}" aria-label="Options">${icon('more')}</button></div>
          <button class="btn block" data-act="startr" data-id="${r.id}">${icon('play')} Lancer · ${r.exercises.length} exercice${r.exercises.length > 1 ? 's' : ''}, ${r.exercises.reduce((n, e) => n + e.sets.length, 0)} séries</button>
        </article>`) : html`<div class="card muted small">Une routine, c'est un modèle de séance (ex. « Push », « Jambes »). Crée-en une, ou coche « Enregistrer comme routine » à la fin d'une séance.</div>`}
        <div class="section-head"><h2>Programmes prêts à l’emploi</h2></div>
        ${TEMPLATES.map((t, i) => html`<article class="card routine">
          <h3>${t.name}</h3><p class="muted small">${t.desc}</p>
          <div class="row gap"><button class="btn grow" data-act="tpl" data-i="${i}">${icon('play')} Lancer</button><button class="btn ghost" data-act="tplsave" data-i="${i}">${icon('copy')} Copier</button></div>
        </article>`)}
      </div>`.s;
  };
  render();
  await loadExercises();
  const byName = (n) => state.exercises.find((e) => e.name === n);
  const tplRoutine = (t) => ({ name: t.name, exercises: t.ex.map(([n, sets, reps]) => ({ exercise_id: byName(n)?.id, rest: state.me.default_rest, sets: Array.from({ length: sets }, () => ({ kind: 'N', reps, weight: '' })) })).filter((e) => e.exercise_id) });
  delegate(el, {
    empty: () => { startWorkout(); go('#/log'); },
    startr: (b) => { startWorkout({ routine: routines.find((r) => r.id === +b.dataset.id) }); go('#/log'); },
    newroutine: () => go('#/routine/new'),
    tpl: (b) => { startWorkout({ routine: tplRoutine(TEMPLATES[+b.dataset.i]) }); go('#/log'); },
    tplsave: async (b) => {
      try { await api('/routines', { method: 'POST', body: tplRoutine(TEMPLATES[+b.dataset.i]) }); toast('Ajouté à tes routines'); routines.splice(0, routines.length, ...(await api('/routines'))); render(); }
      catch (e) { toastError(e); }
    },
    rmenu: async (b) => {
      const r = routines.find((x) => x.id === +b.dataset.id);
      const v = await actionSheet(r.name, [
        { label: 'Modifier', value: 'edit', icon: 'edit' },
        { label: 'Supprimer', value: 'del', icon: 'trash', danger: true }
      ]);
      if (v === 'edit') go(`#/routine/${r.id}`);
      if (v === 'del' && await confirmBox(`Supprimer la routine « ${r.name} » ?`, { ok: 'Supprimer', danger: true })) {
        await api(`/routines/${r.id}`, { method: 'DELETE' });
        routines.splice(routines.indexOf(r), 1); render();
      }
    }
  });
}

const TEMPLATES = [
  { name: 'Push (pecs, épaules, triceps)', desc: 'Développé couché, incliné haltères, militaire, élévations latérales, extensions poulie', ex: [['Développé couché', 4, 8], ['Développé incliné haltères', 3, 10], ['Développé militaire', 3, 8], ['Élévations latérales', 3, 15], ['Extension poulie corde', 3, 12]] },
  { name: 'Pull (dos, biceps)', desc: 'Tractions, rowing barre, tirage horizontal, face pull, curl', ex: [['Tractions', 4, 8], ['Rowing barre', 4, 8], ['Tirage horizontal', 3, 12], ['Face pull', 3, 15], ['Curl haltères', 3, 12]] },
  { name: 'Jambes', desc: 'Squat, soulevé de terre roumain, presse, leg curl, mollets', ex: [['Squat', 4, 6], ['Soulevé de terre roumain', 3, 8], ['Presse à cuisses', 3, 12], ['Leg curl assis', 3, 12], ['Mollets debout', 4, 15]] },
  { name: 'Full body débutant', desc: 'Squat, développé couché, rowing, militaire, gainage — idéal 3×/semaine', ex: [['Squat', 3, 8], ['Développé couché', 3, 8], ['Rowing barre', 3, 10], ['Développé militaire', 3, 10], ['Gainage', 3, 0]] }
];

// ================= ÉDITEUR DE ROUTINE =================
export async function routineEditView(el, { go, params }) {
  await loadExercises();
  const isNew = params[0] === 'new';
  let r = { name: '', notes: '', exercises: [] };
  if (!isNew) {
    const all = await api('/routines');
    const found = all.find((x) => x.id === +params[0]);
    if (!found) { el.innerHTML = '<p class="page">Routine introuvable</p>'; return; }
    r = { name: found.name, notes: found.notes, exercises: found.exercises.map((e) => ({ exercise_id: e.exercise_id, rest: e.rest, notes: e.notes || '', sets: e.sets })) };
  }
  const render = () => {
    el.innerHTML = html`
      <header class="topbar"><button class="icon-btn" data-act="back" aria-label="Retour">${icon('back')}</button><h1>${isNew ? 'Nouvelle routine' : 'Modifier la routine'}</h1>
        <div class="topbar-actions"><button class="btn primary sm" data-act="save">Enregistrer</button></div></header>
      <div class="page stack">
        <input class="title-input" data-name placeholder="Nom (ex. Push, Jambes…)" value="${r.name}" maxlength="60">
        ${r.exercises.map((ex, i) => {
          const info = exerciseById(ex.exercise_id) || { name: '?' };
          return html`<section class="ex-card" data-i="${i}">
            <div class="ex-head"><div class="ex-title"><b>${info.name}</b><small>${info.muscle || ''}</small></div>
            <button class="icon-btn" data-act="rm" aria-label="Retirer">${icon('trash')}</button></div>
            <div class="set-head r"><span>Série</span><span>${info.type === 'time' ? 'Secondes' : 'kg (option.)'}</span><span>${info.type === 'time' ? '' : 'Reps'}</span><span></span></div>
            ${ex.sets.map((s, j) => html`<div class="set-row r" data-j="${j}">
              <span class="set-kind k${s.kind}">${s.kind === 'N' ? j + 1 : KIND_LABEL[s.kind]}</span>
              ${info.type === 'time'
                ? html`<input class="set-in" data-f="seconds" inputmode="numeric" value="${s.seconds || ''}" placeholder="s"><span></span>`
                : html`<input class="set-in" data-f="weight" inputmode="decimal" value="${s.weight || ''}" placeholder="kg"><input class="set-in" data-f="reps" inputmode="numeric" value="${s.reps || ''}" placeholder="reps">`}
              <button class="icon-btn sm" data-act="rmset" aria-label="Supprimer la série">${icon('x')}</button></div>`)}
            <div class="row gap"><button class="add-set grow" data-act="addset">${icon('plus')} Série</button>
            <button class="add-set" data-act="rest">${icon('timer')} ${ex.rest ? fmtClock(ex.rest) : 'Off'}</button></div>
          </section>`;
        })}
        <button class="btn block" data-act="add">${icon('plus')} Ajouter des exercices</button>
        ${!isNew ? html`<button class="btn ghost block danger-text" data-act="del">Supprimer la routine</button>` : ''}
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
      for (const e of p) r.exercises.push({ exercise_id: e.id, rest: state.me.default_rest, notes: '', sets: [{ kind: 'N', reps: 10, weight: '' }, { kind: 'N', reps: 10, weight: '' }, { kind: 'N', reps: 10, weight: '' }] });
      render();
    },
    rm: (b) => { r.exercises.splice(+b.closest('[data-i]').dataset.i, 1); render(); },
    addset: (b) => { const ex = exOf(b); const l = ex.sets[ex.sets.length - 1] || { kind: 'N', reps: 10 }; ex.sets.push({ ...l }); render(); },
    rmset: (b) => { exOf(b).sets.splice(+b.closest('[data-j]').dataset.j, 1); render(); },
    rest: async (b) => {
      const ex = exOf(b);
      const v = await actionSheet('Temps de repos', [0, 30, 45, 60, 90, 120, 180, 240].map((s) => ({ label: s ? fmtClock(s) : 'Désactivé', value: String(s) })));
      if (v !== null) { ex.rest = +v; render(); }
    },
    save: async () => {
      try {
        const body = { ...r, exercises: r.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ kind: s.kind, weight: +s.weight || 0, reps: +s.reps || 0, seconds: +s.seconds || 0 })) })) };
        if (isNew) await api('/routines', { method: 'POST', body }); else await api(`/routines/${params[0]}`, { method: 'PUT', body });
        toast('Routine enregistrée'); go('#/start', true);
      } catch (e) { toastError(e); }
    },
    del: async () => {
      if (!(await confirmBox('Supprimer cette routine ?', { ok: 'Supprimer', danger: true }))) return;
      await api(`/routines/${params[0]}`, { method: 'DELETE' }); go('#/start', true);
    }
  });
}

