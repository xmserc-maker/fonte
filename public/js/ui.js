import { html, raw, $, $$, delegate, icon, debounce } from './util.js';
import { api, state, loadExercises } from './api.js';
import { bodyMap, sideOf } from './body.js';
import { exThumb, exerciseSheet, favs } from './exinfo.js';

// ---------- Toast ----------
export function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = `toast ${kind}`;
  t.textContent = msg;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, 2600);
}
export const toastError = (e) => toast(e && e.message ? e.message : 'Erreur', 'err');

// ---------- Feuille du bas (bottom sheet) ----------
export function sheet(title, body, setup, { full = false, onClose } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = html`<div class="sheet-bg" data-act="close"></div>
    <div class="sheet ${full ? 'full' : ''}" role="dialog" aria-modal="true" aria-label="${title}">
      <div class="sheet-grip"></div>
      ${title ? html`<div class="sheet-head"><h3>${title}</h3><button class="icon-btn" data-act="close" aria-label="Fermer">${icon('x')}</button></div>` : ''}
      <div class="sheet-body">${body}</div>
    </div>`.s;
  document.body.appendChild(wrap);
  const prevFocus = document.activeElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    wrap.classList.remove('in');
    setTimeout(() => wrap.remove(), 220);
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
    if (prevFocus && prevFocus.focus) prevFocus.focus({ preventScroll: true });
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  delegate(wrap, { close });
  requestAnimationFrame(() => wrap.classList.add('in'));
  if (setup) setup($('.sheet', wrap), close);
  return close;
}

// Liste d'actions
export function actionSheet(title, actions) {
  return new Promise((resolve) => {
    let picked = null;
    sheet(title, html`<div class="action-list">${actions.map((a, i) => html`
      <button class="action-item ${a.danger ? 'danger' : ''}" data-act="pick" data-i="${i}">${a.icon ? icon(a.icon) : ''}<span>${a.label}</span></button>`)}</div>`,
    (el, close) => {
      delegate(el, { pick: (b) => { picked = actions[+b.dataset.i].value; close(); } });
    }, { onClose: () => resolve(picked) });
  });
}

export function confirmBox(message, { ok = 'Confirmer', danger = false } = {}) {
  return new Promise((resolve) => {
    let answer = false;
    sheet('', html`<p class="confirm-msg">${message}</p>
      <div class="row gap"><button class="btn ghost grow" data-act="no">Annuler</button>
      <button class="btn grow ${danger ? 'danger' : 'primary'}" data-act="yes">${ok}</button></div>`,
    (el, close) => {
      delegate(el, { yes: () => { answer = true; close(); }, no: () => close() });
    }, { onClose: () => resolve(answer) });
  });
}

export function promptBox(title, { value = '', placeholder = '', type = 'text', ok = 'Valider', multiline = false } = {}) {
  return new Promise((resolve) => {
    let answer = null;
    sheet(title, html`<form class="stack" data-form>
      ${multiline ? html`<textarea class="input" rows="4" placeholder="${placeholder}">${value}</textarea>`
        : html`<input class="input" type="${type}" value="${value}" placeholder="${placeholder}" ${type === 'number' ? raw('inputmode="decimal" step="any"') : ''}>`}
      <button class="btn primary" type="submit">${ok}</button></form>`,
    (el, close) => {
      const input = $('.input', el);
      setTimeout(() => input.focus(), 50);
      $('form', el).addEventListener('submit', (e) => { e.preventDefault(); answer = input.value; close(); });
    }, { onClose: () => resolve(answer) });
  });
}

// ---------- Sélecteur d'exercices (multi-sélection) ----------
// Accueil : favoris, plus fréquents, puis grille des groupes musculaires.
// Un groupe ouvert : liste avec photos, filtre matériel, fiche détaillée (i).
const normTxt = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export async function pickExercises({ multi = true, title = 'Ajouter des exercices' } = {}) {
  const all = await loadExercises();
  return new Promise((resolve) => {
    const selected = [];
    let muscle = '', equip = '', q = '', resolved = false;
    const finish = (v) => { if (!resolved) { resolved = true; resolve(v); } };
    sheet(title, html`
      <div class="picker">
        <div class="search-box">${icon('search')}<input class="input" type="search" placeholder="Rechercher (ex. couché, curl, squat…)" data-q autocomplete="off"></div>
        <div class="ex-list" data-list></div>
        <div class="picker-foot">
          <button class="btn ghost" data-act="create">${icon('plus')} Créer</button>
          ${multi ? html`<button class="btn primary grow" data-act="done" disabled>Choisis des exercices</button>` : ''}
        </div>
      </div>`,
    (el, close) => {
      const list = $('[data-list]', el);
      const updateBtn = () => {
        const btn = $('[data-act=done]', el);
        if (btn) { btn.disabled = !selected.length; btn.textContent = selected.length ? `Ajouter ${selected.length} exercice${selected.length > 1 ? 's' : ''}` : 'Choisis des exercices'; }
      };
      const row = (e) => html`<div class="ex-row ${selected.includes(e.id) ? 'sel' : ''}" data-act="toggle" data-id="${e.id}" role="button" tabindex="0">
          ${exThumb(e)}
          <span class="grow"><b>${favs.has(e.id) ? '★ ' : ''}${e.name}</b><small>${e.equipment}${e.uses ? ` · fait ${e.uses}×` : ''}${e.owner_id ? ' · perso' : ''}</small></span>
          <button class="info-btn" data-act="info" data-id="${e.id}" aria-label="Voir la fiche de ${e.name}">i</button>
          <span class="tick">${icon('check')}</span></div>`;
      const card = (e) => html`<button class="ex-card-mini ${selected.includes(e.id) ? 'sel' : ''}" data-act="toggle" data-id="${e.id}">
          ${exThumb(e, 'lg')}<span class="mini-name">${e.name}</span><span class="tick sm">${icon('check')}</span></button>`;
      const byName = (a, b) => a.name.localeCompare(b.name, 'fr');

      const render = () => {
        const nq = normTxt(q);
        if (nq) {
          const words = nq.split(/\s+/);
          const items = all.filter((e) => words.every((w) => normTxt(`${e.name} ${e.muscle} ${e.equipment}`).includes(w)))
            .sort((a, b) => (b.uses - a.uses) || byName(a, b));
          list.innerHTML = html`<div class="list-label">${items.length} résultat${items.length > 1 ? 's' : ''}</div>${items.map(row)}
            ${!items.length ? html`<div class="empty small"><p>Aucun exercice trouvé.</p><button class="btn" data-act="create">${icon('plus')} Créer « ${q} »</button></div>` : ''}`.s;
        } else if (muscle) {
          const inMuscle = all.filter((e) => e.muscle === muscle);
          const equips = [...new Set(inMuscle.map((e) => e.equipment))];
          const items = inMuscle.filter((e) => !equip || e.equipment === equip)
            .sort((a, b) => (favs.has(b.id) - favs.has(a.id)) || (b.uses - a.uses) || byName(a, b));
          const alsoWorks = all.filter((e) => e.muscle !== muscle && (e.secondary || []).includes(muscle)).sort(byName);
          list.innerHTML = html`
            <button class="link back-link" data-act="home">${icon('back')} Tous les muscles</button>
            <div class="muscle-head">${bodyMap({ [muscle]: 3 }, { compact: true, side: sideOf(muscle) })}<div><h3>${muscle}</h3><small class="muted">${inMuscle.length} exercices · touche « i » pour la fiche</small></div></div>
            ${equips.length > 1 ? html`<div class="chips scroll-x"><button class="chip ${equip ? '' : 'on'}" data-act="equip" data-v="">Tout</button>
              ${equips.map((x) => html`<button class="chip ${equip === x ? 'on' : ''}" data-act="equip" data-v="${x}">${x}</button>`)}</div>` : ''}
            ${items.map(row)}
            ${alsoWorks.length && !equip ? html`<div class="list-label">Travaillent aussi : ${muscle}</div>${alsoWorks.slice(0, 12).map(row)}` : ''}`.s;
        } else {
          const recent = all.filter((e) => e.uses > 0).sort((a, b) => b.uses - a.uses).slice(0, 10);
          const fav = all.filter((e) => favs.has(e.id));
          const counts = Object.fromEntries(state.muscles.map((m) => [m, all.filter((e) => e.muscle === m).length]));
          list.innerHTML = html`
            ${fav.length ? html`<div class="list-label">★ Favoris</div><div class="mini-row">${fav.map(card)}</div>` : ''}
            ${recent.length ? html`<div class="list-label">Tes plus fréquents</div><div class="mini-row">${recent.map(card)}</div>` : ''}
            <div class="list-label">Par groupe musculaire</div>
            <div class="muscle-grid">${state.muscles.filter((m) => counts[m]).map((m) => html`<button class="muscle-tile" data-act="muscle" data-m="${m}">
              ${bodyMap({ [m]: 3 }, { compact: true, side: sideOf(m) })}<b>${m}</b><small>${counts[m]} exos</small></button>`)}</div>`.s;
        }
        updateBtn();
      };
      render();
      const qInput = $('[data-q]', el);
      qInput.addEventListener('input', debounce(() => { q = qInput.value.trim(); render(); list.scrollTop = 0; }, 100));
      const toggle = (id) => {
        if (!multi) { finish([all.find((e) => e.id === id)]); close(); return; }
        const i = selected.indexOf(id);
        if (i >= 0) selected.splice(i, 1); else selected.push(id);
        $$(`[data-act=toggle][data-id="${id}"]`, el).forEach((x) => x.classList.toggle('sel', selected.includes(id)));
        if (navigator.vibrate) navigator.vibrate(10);
        updateBtn();
      };
      delegate(el, {
        muscle: (b) => { muscle = b.dataset.m; equip = ''; render(); list.scrollTop = 0; },
        home: () => { muscle = ''; equip = ''; render(); list.scrollTop = 0; },
        equip: (b) => { equip = b.dataset.v; render(); },
        toggle: (b) => toggle(+b.dataset.id),
        info: (b, e) => {
          e.stopPropagation();
          const ex = all.find((x) => x.id === +b.dataset.id);
          exerciseSheet(ex, {
            onAdd: (x) => { if (!multi || !selected.includes(x.id)) toggle(x.id); },
            addLabel: multi ? (selected.includes(ex.id) ? 'Déjà sélectionné ✓' : 'Sélectionner cet exercice') : 'Choisir cet exercice'
          });
        },
        done: () => { finish(selected.map((id) => all.find((e) => e.id === id))); close(); },
        create: async () => {
          const ex = await createExercise(q, muscle);
          if (ex) {
            all.push(ex);
            if (!multi) { finish([ex]); close(); return; }
            selected.push(ex.id);
            q = ''; qInput.value = ''; muscle = ex.muscle;
            render();
          }
        }
      });
    }, { full: true, onClose: () => finish([]) });
  });
}

export function createExercise(name = '', muscle = '') {
  return new Promise((resolve) => {
    let done = false;
    sheet('Nouvel exercice', html`<form class="stack" data-form>
      <label class="field"><span>Nom</span><input class="input" name="name" required maxlength="60" value="${name}"></label>
      <label class="field"><span>Groupe musculaire</span><select class="input" name="muscle">${state.muscles.map((m) => html`<option ${m === muscle ? 'selected' : ''}>${m}</option>`)}</select></label>
      <label class="field"><span>Matériel</span><select class="input" name="equipment">${state.equipment.map((m) => html`<option>${m}</option>`)}</select></label>
      <label class="field"><span>Type de mesure</span><select class="input" name="type">
        <option value="weight">Charge × répétitions</option><option value="bodyweight">Poids du corps (répétitions)</option><option value="time">Durée</option></select></label>
      <button class="btn primary">Créer l'exercice</button></form>`,
    (el, close) => {
      $('form', el).addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          const ex = await api('/exercises', { method: 'POST', body: Object.fromEntries(f) });
          done = true; close(); resolve(ex);
          toast('Exercice créé');
        } catch (err) { toastError(err); }
      });
    }, { onClose: () => { if (!done) resolve(null); } });
  });
}

// ---------- En-tête de page ----------
export function topbar(title, { back = false, actions = '' } = {}) {
  return html`<header class="topbar">
    ${back ? html`<button class="icon-btn" data-act="back" aria-label="Retour">${icon('back')}</button>` : ''}
    <h1 class="${back ? '' : 'big'}">${title}</h1>
    <div class="topbar-actions">${actions}</div>
  </header>`;
}

export const loading = () => html`<div class="loading"><span class="spinner"></span></div>`;
export const emptyState = (title, text, action = '') => html`<div class="empty"><div class="empty-ic">${icon('dumbbell')}</div><h3>${title}</h3><p>${text}</p>${action}</div>`;

