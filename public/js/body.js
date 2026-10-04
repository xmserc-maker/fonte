import { raw, esc } from './util.js';

// Silhouette face + dos. Chaque zone porte le nom du groupe musculaire.
// level : 0 neutre, 1 secondaire / faible, 2 moyen, 3 principal / fort
const SIL = (cx) => `
  <circle cx="${cx}" cy="15" r="9.5"/>
  <rect x="${cx - 4}" y="23" width="8" height="7" rx="2"/>
  <path d="M${cx - 19} 31 Q${cx} 26 ${cx + 19} 31 L${cx + 17} 88 Q${cx} 94 ${cx - 17} 88 Z"/>
  <path d="M${cx - 20} 33 L${cx - 29} 66 L${cx - 31} 100 L${cx - 25} 101 L${cx - 21} 70 L${cx - 15} 45 Z"/>
  <path d="M${cx + 20} 33 L${cx + 29} 66 L${cx + 31} 100 L${cx + 25} 101 L${cx + 21} 70 L${cx + 15} 45 Z"/>
  <path d="M${cx - 17} 86 L${cx - 1} 90 L${cx - 3} 176 L${cx - 13} 176 L${cx - 18} 120 Z"/>
  <path d="M${cx + 17} 86 L${cx + 1} 90 L${cx + 3} 176 L${cx + 13} 176 L${cx + 18} 120 Z"/>`;

const FRONT = 50, BACK = 150;
const ZONES = {
  'Épaules': [`<ellipse cx="${FRONT - 21}" cy="37" rx="7.5" ry="7"/><ellipse cx="${FRONT + 21}" cy="37" rx="7.5" ry="7"/>`, `<ellipse cx="${BACK - 21}" cy="37" rx="7.5" ry="7"/><ellipse cx="${BACK + 21}" cy="37" rx="7.5" ry="7"/>`],
  'Pectoraux': [`<path d="M${FRONT - 15} 37 Q${FRONT - 8} 33 ${FRONT - 1} 37 L${FRONT - 1} 52 Q${FRONT - 10} 56 ${FRONT - 15} 50 Z"/><path d="M${FRONT + 15} 37 Q${FRONT + 8} 33 ${FRONT + 1} 37 L${FRONT + 1} 52 Q${FRONT + 10} 56 ${FRONT + 15} 50 Z"/>`, ''],
  'Biceps': [`<ellipse cx="${FRONT - 25}" cy="55" rx="4.5" ry="10" transform="rotate(12 ${FRONT - 25} 55)"/><ellipse cx="${FRONT + 25}" cy="55" rx="4.5" ry="10" transform="rotate(-12 ${FRONT + 25} 55)"/>`, ''],
  'Triceps': ['', `<ellipse cx="${BACK - 25}" cy="55" rx="4.5" ry="10" transform="rotate(12 ${BACK - 25} 55)"/><ellipse cx="${BACK + 25}" cy="55" rx="4.5" ry="10" transform="rotate(-12 ${BACK + 25} 55)"/>`],
  'Avant-bras': [`<ellipse cx="${FRONT - 28}" cy="82" rx="3.8" ry="12"/><ellipse cx="${FRONT + 28}" cy="82" rx="3.8" ry="12"/>`, `<ellipse cx="${BACK - 28}" cy="82" rx="3.8" ry="12"/><ellipse cx="${BACK + 28}" cy="82" rx="3.8" ry="12"/>`],
  'Abdos': [`<rect x="${FRONT - 8}" y="55" width="16" height="30" rx="5"/><path d="M${FRONT - 15} 56 L${FRONT - 10} 57 L${FRONT - 10} 84 L${FRONT - 15} 82 Z"/><path d="M${FRONT + 15} 56 L${FRONT + 10} 57 L${FRONT + 10} 84 L${FRONT + 15} 82 Z"/>`, ''],
  'Dos': ['', `<path d="M${BACK - 10} 29 L${BACK + 10} 29 L${BACK + 15} 36 L${BACK} 46 L${BACK - 15} 36 Z"/><path d="M${BACK - 16} 40 L${BACK - 2} 48 L${BACK - 3} 70 L${BACK - 14} 66 Z"/><path d="M${BACK + 16} 40 L${BACK + 2} 48 L${BACK + 3} 70 L${BACK + 14} 66 Z"/><rect x="${BACK - 6}" y="70" width="12" height="13" rx="3"/>`],
  'Fessiers': ['', `<ellipse cx="${BACK - 8}" cy="96" rx="8.5" ry="8"/><ellipse cx="${BACK + 8}" cy="96" rx="8.5" ry="8"/>`],
  'Quadriceps': [`<ellipse cx="${FRONT - 9}" cy="117" rx="6.5" ry="20"/><ellipse cx="${FRONT + 9}" cy="117" rx="6.5" ry="20"/>`, ''],
  'Ischios': ['', `<ellipse cx="${BACK - 9}" cy="122" rx="6" ry="17"/><ellipse cx="${BACK + 9}" cy="122" rx="6" ry="17"/>`],
  'Mollets': [`<ellipse cx="${FRONT - 8}" cy="157" rx="3.6" ry="12"/><ellipse cx="${FRONT + 8}" cy="157" rx="3.6" ry="12"/>`, `<ellipse cx="${BACK - 8}" cy="155" rx="5" ry="13"/><ellipse cx="${BACK + 8}" cy="155" rx="5" ry="13"/>`]
};
const ALL = Object.keys(ZONES);

// levels = { 'Pectoraux': 3, 'Triceps': 1, ... }
export function bodyMap(levels = {}, { label = 'Muscles sollicités', compact = false, side = 'both' } = {}) {
  const lv = { ...levels };
  if (lv['Corps entier']) for (const m of ALL) lv[m] = Math.max(lv[m] || 0, Math.min(lv['Corps entier'], 2));
  if (lv['Cardio']) for (const m of ['Quadriceps', 'Mollets', 'Ischios', 'Fessiers']) lv[m] = Math.max(lv[m] || 0, 1);
  const zones = (i) => ALL.map((m) => (ZONES[m][i] ? `<g class="bm l${Math.max(0, Math.min(3, Math.round(lv[m] || 0)))}"><title>${esc(m)}</title>${ZONES[m][i]}</g>` : '')).join('');
  const vb = side === 'front' ? '0 0 100 180' : side === 'back' ? '100 0 100 180' : '0 0 200 180';
  return raw(`<svg class="bodymap ${compact ? 'compact' : ''}" viewBox="${vb}" role="img" aria-label="${esc(label)}">
    <g class="bm-sil">${SIL(FRONT)}${SIL(BACK)}</g>${zones(0)}${zones(1)}
    ${compact ? '' : `<text x="${FRONT}" y="179" text-anchor="middle" class="bm-t">Face</text><text x="${BACK}" y="179" text-anchor="middle" class="bm-t">Dos</text>`}
  </svg>`);
}

// Niveaux pour un exercice (principal + secondaires)
export const exerciseLevels = (e) => {
  const l = {};
  for (const m of e.secondary || []) l[m] = 1;
  l[e.muscle] = 3;
  return l;
};

// Côté le plus parlant pour un groupe musculaire (vignettes)
export const sideOf = (muscle) => (['Dos', 'Triceps', 'Fessiers', 'Ischios'].includes(muscle) ? 'back' : muscle === 'Mollets' ? 'back' : 'front');
