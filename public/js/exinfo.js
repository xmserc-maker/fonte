import { html, icon, store, delegate } from './util.js';
import { bodyMap, exerciseLevels, sideOf } from './body.js';
import { sheet } from './ui.js';

// ---------- Favoris (par appareil) ----------
export const favs = {
  list: () => store.get('favs', []),
  has: (id) => favs.list().includes(id),
  toggle(id) {
    const l = favs.list();
    const i = l.indexOf(id);
    if (i >= 0) l.splice(i, 1); else l.push(id);
    store.set('favs', l);
    return i < 0;
  }
};

// Vignette d'exercice : photo si dispo, sinon silhouette du muscle ciblé
export const exThumb = (e, size = '') => (e.img
  ? html`<span class="ex-thumb ${size}"><img src="/ex/${e.img}/0.jpg" alt="" loading="lazy" decoding="async"></span>`
  : html`<span class="ex-thumb ${size} map">${bodyMap(exerciseLevels(e), { compact: true, side: sideOf(e.muscle) })}</span>`);

// Photos départ / arrivée qui s'enchaînent comme une animation
export const exAnim = (e) => (e.img
  ? html`<div class="ex-anim"><img src="/ex/${e.img}/0.jpg" alt="Position de départ"><img src="/ex/${e.img}/1.jpg" alt="Position d'arrivée" class="end"></div>`
  : '');

export const typeLabel = { weight: 'Charge × répétitions', bodyweight: 'Poids du corps (+ lest)', time: 'Durée' };

export function exerciseDetails(e) {
  return html`
    ${exAnim(e)}
    <div class="ex-info-grid">
      <div class="ex-info-map">${bodyMap(exerciseLevels(e), { compact: true })}</div>
      <div class="ex-info-meta">
        <div><small>Muscle principal</small><b class="accent-text">${e.muscle}</b></div>
        ${e.secondary && e.secondary.length ? html`<div><small>Secondaires</small><b>${e.secondary.join(', ')}</b></div>` : ''}
        <div><small>Matériel</small><b>${e.equipment}</b></div>
        <div><small>Mesure</small><b>${typeLabel[e.type] || ''}</b></div>
      </div>
    </div>
    ${e.steps && e.steps.length ? html`<h4 class="ex-h">Exécution</h4><ol class="ex-steps">${e.steps.map((s) => html`<li>${s}</li>`)}</ol>` : ''}
    ${e.tips && e.tips.length ? html`<h4 class="ex-h">Conseils</h4><ul class="ex-tips">${e.tips.map((s) => html`<li>${s}</li>`)}</ul>` : ''}
    ${!e.steps || !e.steps.length ? html`<p class="muted small">Exercice personnalisé : ajoute tes propres notes pendant la séance.</p>` : ''}`;
}

// Fiche complète en feuille du bas
export function exerciseSheet(e, { onAdd, addLabel = 'Ajouter à la séance', go } = {}) {
  sheet(e.name, html`<div class="stack ex-info">
    ${exerciseDetails(e)}
    <div class="row gap">
      <button class="btn ghost grow" data-act="fav">${favs.has(e.id) ? '★ Favori' : '☆ Ajouter aux favoris'}</button>
      ${go ? html`<button class="btn ghost grow" data-act="hist">${icon('chart')} Historique</button>` : ''}
    </div>
    ${onAdd ? html`<button class="btn primary block lg" data-act="add">${icon('plus')} ${addLabel}</button>` : ''}
  </div>`, (el, close) => {
    delegate(el, {
      fav: (b) => { const on = favs.toggle(e.id); b.textContent = on ? '★ Favori' : '☆ Ajouter aux favoris'; },
      hist: () => { close(); go(`#/exercise/${e.id}`); },
      add: () => { close(); onAdd(e); }
    });
  }, { full: true });
}
