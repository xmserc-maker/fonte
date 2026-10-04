import { html, raw, $, $$, delegate, icon, debounce } from './util.js';
import { api, state, loadExercises } from './api.js';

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
export async function pickExercises({ multi = true, title = 'Ajouter des exercices' } = {}) {
  const all = await loadExercises();
  return new Promise((resolve) => {
    const selected = [];
    let muscle = '', q = '', resolved = false;
    const finish = (v) => { if (!resolved) { resolved = true; resolve(v); } };
    sheet(title, html`
      <div class="picker">
        <div class="search-box">${icon('search')}<input class="input" type="search" placeholder="Rechercher un exercice" data-q autocomplete="off"></div>
        <div class="chips scroll-x" data-chips>
          <button class="chip on" data-act="muscle" data-m="">Tous</button>
          ${state.muscles.map((m) => html`<button class="chip" data-act="muscle" data-m="${m}">${m}</button>`)}
        </div>
        <div class="ex-list" data-list></div>
        <div class="picker-foot">
          <button class="btn ghost" data-act="create">${icon('plus')} Créer</button>
          ${multi ? html`<button class="btn primary grow" data-act="done" disabled>Ajouter</button>` : ''}
        </div>
      </div>`,
    (el, close) => {
      const list = $('[data-list]', el);
      const renderList = () => {
        const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
        const nq = norm(q);
        let items = all.filter((e) => (!muscle || e.muscle === muscle) && (!nq || norm(e.name).includes(nq) || norm(e.equipment).includes(nq)));
        items = items.sort((a, b) => (b.uses - a.uses) || a.name.localeCompare(b.name, 'fr'));
        const recent = !q && !muscle ? items.filter((e) => e.uses > 0).slice(0, 8) : [];
        const rest = recent.length ? items.filter((e) => !recent.includes(e)).sort((a, b) => a.name.localeCompare(b.name, 'fr')) : items;
        const row = (e) => html`<button class="ex-row ${selected.includes(e.id) ? 'sel' : ''}" data-act="toggle" data-id="${e.id}">
            <span class="ex-badge m-${e.muscle.slice(0, 3)}">${e.name[0]}</span>
            <span class="grow"><b>${e.name}</b><small>${e.muscle} · ${e.equipment}${e.owner_id ? ' · perso' : ''}</small></span>
            ${e.uses ? html`<small class="muted">${e.uses}×</small>` : ''}
            <span class="tick">${icon('check')}</span></button>`;
        list.innerHTML = html`${recent.length ? html`<div class="list-label">Récents</div>${recent.map(row)}<div class="list-label">Tous les exercices</div>` : ''}
          ${rest.map(row)}${!items.length ? html`<div class="empty small">Aucun résultat. Crée-le avec le bouton « Créer ».</div>` : ''}`.s;
        const btn = $('[data-act=done]', el);
        if (btn) { btn.disabled = !selected.length; btn.textContent = selected.length ? `Ajouter (${selected.length})` : 'Ajouter'; }
      };
      renderList();
      $('[data-q]', el).addEventListener('input', debounce((e) => { q = e.target.value.trim(); renderList(); }, 120));
      delegate(el, {
        muscle: (b) => { muscle = b.dataset.m; $$('.chip', el).forEach((c) => c.classList.toggle('on', c === b)); renderList(); },
        toggle: (b) => {
          const id = +b.dataset.id;
          if (!multi) { finish([all.find((e) => e.id === id)]); close(); return; }
          const i = selected.indexOf(id);
          if (i >= 0) selected.splice(i, 1); else selected.push(id);
          b.classList.toggle('sel');
          const btn = $('[data-act=done]', el);
          btn.disabled = !selected.length; btn.textContent = selected.length ? `Ajouter (${selected.length})` : 'Ajouter';
        },
        done: () => { finish(selected.map((id) => all.find((e) => e.id === id))); close(); },
        create: async () => {
          const ex = await createExercise(q);
          if (ex) {
            all.push(ex);
            if (!multi) { finish([ex]); close(); return; }
            selected.push(ex.id);
            q = ''; $('[data-q]', el).value = '';
            renderList();
          }
        }
      });
    }, { full: true, onClose: () => finish([]) });
  });
}

export function createExercise(name = '') {
  return new Promise((resolve) => {
    let done = false;
    sheet('Nouvel exercice', html`<form class="stack" data-form>
      <label class="field"><span>Nom</span><input class="input" name="name" required maxlength="60" value="${name}"></label>
      <label class="field"><span>Groupe musculaire</span><select class="input" name="muscle">${state.muscles.map((m) => html`<option>${m}</option>`)}</select></label>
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

