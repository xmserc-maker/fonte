// ---------- HTML sûr : tout ce qui est interpolé est échappé, sauf raw() ----------
export class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Raw(s);
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const render = (v) => {
  if (v === null || v === undefined || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return esc(v);
};
export function html(strings, ...vals) {
  let out = strings[0];
  for (let i = 0; i < vals.length; i++) out += render(vals[i]) + strings[i + 1];
  return new Raw(out);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// Délégation d'événements : handlers = { nomAction: (el, event) => ... } sur [data-act]
export function delegate(root, handlers, type = 'click') {
  root.addEventListener(type, (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || !root.contains(el)) return;
    const fn = handlers[el.dataset.act];
    if (fn) fn(el, e);
  });
}

// ---------- Formatage ----------
const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
export const fmtNum = (n) => nf.format(Math.round((Number(n) || 0) * 10) / 10);
export const fmtKg = (n) => `${fmtNum(n)} kg`;
export function fmtVolume(n) {
  n = Number(n) || 0;
  if (n >= 100000) return `${fmtNum(n / 1000)} t`;
  return `${new Intl.NumberFormat('fr-FR').format(Math.round(n))} kg`;
}
export function fmtDuration(s) {
  s = Math.max(0, Math.round(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  if (h) return `${h} h ${String(m).padStart(2, '0')}`;
  return `${m} min`;
}
export function fmtClock(s) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0'), ss = String(sec).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
export function fmtSeconds(s) {
  s = Math.round(s || 0);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60), r = s % 60;
  return r ? `${m} min ${String(r).padStart(2, '0')}` : `${m} min`;
}
export function timeAgo(t) {
  const d = Date.now() - t;
  if (d < 60000) return "à l'instant";
  if (d < 3600000) return `il y a ${Math.floor(d / 60000)} min`;
  if (d < 86400000 && new Date(t).getDate() === new Date().getDate()) return `il y a ${Math.floor(d / 3600000)} h`;
  const yest = new Date(); yest.setDate(yest.getDate() - 1);
  const dt = new Date(t);
  const hm = dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  if (dt.toDateString() === yest.toDateString()) return `hier à ${hm}`;
  if (d < 6 * 86400000) return `${dt.toLocaleDateString('fr-FR', { weekday: 'long' })} à ${hm}`;
  return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: dt.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined });
}
export const fmtDate = (t, opts = { weekday: 'long', day: 'numeric', month: 'long' }) => new Date(t).toLocaleDateString('fr-FR', opts);
export const fmtTime = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
export const plural = (n, one, many = one + 's') => `${n} ${n > 1 ? many : one}`;

export const est1rm = (w, r) => (!w || !r ? 0 : r === 1 ? w : w * (1 + Math.min(r, 15) / 30));

export function bestSet(sets, type) {
  const work = sets.filter((s) => s.kind !== 'W');
  if (!work.length) return null;
  if (type === 'time') return work.reduce((a, b) => (b.seconds > a.seconds ? b : a));
  return work.reduce((a, b) => (est1rm(b.weight, b.reps) > est1rm(a.weight, a.reps) || (!a.weight && b.reps > a.reps) ? b : a));
}
export function fmtSet(s, type) {
  if (!s) return '';
  if (type === 'time') return fmtSeconds(s.seconds) + (s.weight ? ` · ${fmtKg(s.weight)}` : '');
  if (type === 'bodyweight' && !s.weight) return `${s.reps} reps`;
  return `${fmtNum(s.weight)} kg × ${s.reps}`;
}

export const initials = (name) => (name || '?').trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
export const avatar = (u, size = '') => html`<span class="avatar c${(u && u.color) || 0} ${size}" aria-hidden="true">${initials(u && u.display_name)}</span>`;

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export const store = {
  get(k, def = null) { try { const v = localStorage.getItem('fonte.' + k); return v === null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem('fonte.' + k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  del(k) { try { localStorage.removeItem('fonte.' + k); } catch { /* idem */ } }
};

export const VIS_LABEL = { public: 'Public', followers: 'Abonnés', private: 'Privé' };
export const KIND_LABEL = { N: '', W: 'É', D: 'D', F: 'X' };
export const KIND_NAME = { N: 'Normale', W: 'Échauffement', D: 'Dégressive', F: 'Jusqu’à l’échec' };
export const FEELINGS = ['😫', '😕', '🙂', '😀', '🔥'];

// Icônes (traits SVG simples)
const ICONS = {
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  chat: '<path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  bell: '<path d="M6 16V11a6 6 0 1112 0v5l2 2H4z"/><path d="M10 21h4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 01-8 0z"/><path d="M8 6H4a3 3 0 004 4M16 6h4a3 3 0 01-4 4M12 13v4M8 21h8M9 17h6"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  dumbbell: '<path d="M6.5 6.5v11M3.5 9v6M17.5 6.5v11M20.5 9v6M6.5 12h11"/>',
  muscle: '<path d="M6.5 6.5v11M3.5 9v6M17.5 6.5v11M20.5 9v6M6.5 12h11"/>',
  comment: '<path d="M4 5h16v11H9l-5 4z"/>',
  share: '<path d="M4 12v7h16v-7M12 3v12M7 8l5-5 5 5"/>',
  timer: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l3 2M9 2h6"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  send: '<path d="M4 12l16-8-6 16-2-7z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  scale: '<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M8 9a5 5 0 018 0l-3 3"/>',
  tool: '<path d="M14 6a4 4 0 005 5l-9 9-4-4z"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  up: '<path d="M6 15l6-6 6 6"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  swap: '<path d="M4 8h14l-4-4M20 16H6l4 4"/>',
  note: '<path d="M5 4h14v16H5zM9 9h6M9 13h6"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20c0-3.5 3-5.5 7-5.5s7 2 7 5.5M16 4a3.5 3.5 0 010 7M18 14.5c2.5.5 4 2.3 4 5.5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  fire: '<path d="M12 22c4 0 7-3 7-7 0-5-5-7-5-12-3 2-5 5-5 8-1-1-2-2-2-4-2 2-2 5-2 8 0 4 3 7 7 7z"/>',
  logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h11"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 20h16"/>'
};
export const icon = (name, cls = '') => raw(`<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`);
