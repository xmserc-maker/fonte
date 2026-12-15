import { store } from './util.js';
import { backend, initBackend, BackendError } from './backend.js';
import { PROGRAMS } from './programs.js';
import { importCsv } from './importer.js';

// ---------- Bus d'événements (temps réel, badges…) ----------
const listeners = new Map();
export const bus = {
  on(type, fn) {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => listeners.get(type).delete(fn);
  },
  emit(type, data) { for (const fn of listeners.get(type) || []) fn(data); }
};

export { BackendError as ApiError };
export const MUSCLES = ['Pectoraux', 'Dos', 'Épaules', 'Biceps', 'Triceps', 'Avant-bras', 'Quadriceps', 'Ischios', 'Fessiers', 'Mollets', 'Abdos', 'Cardio', 'Corps entier'];
export const EQUIPMENT = ['Barre', 'Haltères', 'Machine', 'Poulie', 'Poids du corps', 'Kettlebell', 'Smith', 'Élastique', 'Autre'];

export const isLoggedIn = () => { try { return !!backend.userId(); } catch { return false; } };

// Lundi 00:00 heure locale (les stats « cette semaine » suivent le fuseau de l'utilisateur)
export function localWeekStart(t = Date.now()) {
  const d = new Date(t); d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

// ---------- Routeur : chaque appel de l'app → une fonction de la base ----------
// L'app garde des chemins façon API REST ; ils sont traduits ici en appels RPC.
const num = (v) => (v === undefined || v === null || v === '' ? null : Number(v));
const routes = [
  ['GET', /^\/me$/, async () => ({ ...(await rpc('get_me')), muscles: MUSCLES, equipment: EQUIPMENT })],
  ['PATCH', /^\/me$/, (m, q, b) => rpc('update_me', { p: b })],
  ['POST', /^\/me\/password$/, async (m, q, b) => {
    await backend.verifyPassword(b.current);
    await backend.updatePassword(b.password);
    return { ok: true };
  }],
  ['DELETE', /^\/me$/, async (m, q, b) => {
    await backend.verifyPassword(b.password);
    await rpc('delete_me');
    await backend.signOut();
    return { ok: true };
  }],
  ['POST', /^\/auth\/logout$/, async () => { await backend.signOut(); return { ok: true }; }],

  ['GET', /^\/exercises$/, () => rpc('list_exercises')],
  ['POST', /^\/exercises$/, (m, q, b) => rpc('create_exercise', { p: b })],
  ['GET', /^\/exercises\/last$/, (m, q) => rpc('exercises_last', { p_ids: String(q.get('ids') || '').split(',').filter(Boolean).map(Number) })],
  ['GET', /^\/exercises\/(\d+)\/history$/, (m, q) => rpc('exercise_history', { p_exercise: +m[1], p_user: q.get('user') || null })],

  ['POST', /^\/workouts$/, (m, q, b) => rpc('save_workout', { p: b })],
  ['PUT', /^\/workouts\/(\d+)$/, (m, q, b) => rpc('save_workout', { p: b, p_id: +m[1] })],
  ['DELETE', /^\/workouts\/(\d+)$/, (m) => rpc('delete_workout', { p_id: +m[1] })],
  ['GET', /^\/workouts\/(\d+)$/, (m) => rpc('workout_detail', { p_id: +m[1] })],
  ['POST', /^\/workouts\/(\d+)\/like$/, (m) => rpc('toggle_like', { p_id: +m[1] })],
  ['POST', /^\/workouts\/(\d+)\/comments$/, (m, q, b) => rpc('add_comment', { p_id: +m[1], p_body: b.body })],
  ['POST', /^\/workouts\/(\d+)\/copy-routine$/, (m) => rpc('copy_routine', { p_workout: +m[1] })],
  ['DELETE', /^\/comments\/(\d+)$/, (m) => rpc('delete_comment', { p_id: +m[1] })],
  ['GET', /^\/feed$/, (m, q) => rpc('feed', { p_mode: q.get('mode') || 'following', p_before: num(q.get('before')) })],

  ['GET', /^\/routines$/, () => rpc('routines_list')],
  ['POST', /^\/routines$/, (m, q, b) => rpc('routine_save', { p: b })],
  ['POST', /^\/routines\/reorder$/, (m, q, b) => rpc('routines_reorder', { p_ids: b.ids })],
  ['PUT', /^\/routines\/(\d+)$/, (m, q, b) => rpc('routine_save', { p: b, p_id: +m[1] })],
  ['DELETE', /^\/routines\/(\d+)$/, (m) => rpc('routine_delete', { p_id: +m[1] })],
  ['GET', /^\/programs$/, () => programs()],

  ['GET', /^\/stats$/, (m, q) => rpc('stats', { p_user: q.get('user') || null, p_week_start: localWeekStart() })],
  ['GET', /^\/records$/, () => rpc('records')],
  ['GET', /^\/calendar$/, (m, q) => rpc('calendar', { p_from: num(q.get('from')), p_to: num(q.get('to')) })],
  ['GET', /^\/export$/, () => rpc('export_rows')],
  ['POST', /^\/import$/, (m, q, b) => importHistory(b)],

  ['GET', /^\/bodyweight$/, () => rpc('bodyweight_list')],
  ['POST', /^\/bodyweight$/, (m, q, b) => rpc('bodyweight_add', { p_weight: Number(b.weight), p_date: b.date })],
  ['DELETE', /^\/bodyweight\/(\d+)$/, (m) => rpc('bodyweight_delete', { p_id: +m[1] })],
  ['GET', /^\/measurements$/, () => rpc('measurements_list')],
  ['POST', /^\/measurements$/, (m, q, b) => rpc('measurement_add', { p_kind: b.kind, p_value: Number(b.value), p_date: b.date })],
  ['DELETE', /^\/measurements\/(\d+)$/, (m) => rpc('measurement_delete', { p_id: +m[1] })],
  ['GET', /^\/body-scans$/, () => rpc('body_scans_list')],
  ['POST', /^\/body-scans$/, (m, q, b) => rpc('body_scan_save', { p: b })],
  ['DELETE', /^\/body-scans\/(\d+)$/, (m) => rpc('body_scan_delete', { p_id: +m[1] })],

  ['GET', /^\/users\/search$/, (m, q) => rpc('search_users', { p_q: q.get('q') || '' })],
  ['GET', /^\/users\/([\w-]+)\/workouts$/, (m, q) => rpc('user_workouts', { p_user: m[1], p_before: num(q.get('before')) })],
  ['GET', /^\/users\/([\w-]+)\/follows$/, (m, q) => rpc('follows_list', { p_user: m[1], p_type: q.get('type') || 'followers' })],
  ['POST', /^\/users\/([\w-]+)\/follow$/, (m) => rpc('toggle_follow', { p_user: m[1] })],
  ['GET', /^\/users\/([\w-]+)$/, async (m) => {
    const [p, stats] = await Promise.all([rpc('profile', { p_user: m[1] }), rpc('stats', { p_user: m[1], p_week_start: localWeekStart() })]);
    return { ...p, stats };
  }],

  ['GET', /^\/friends$/, () => rpc('friends_list')],
  ['POST', /^\/friends\/([\w-]+)$/, (m) => rpc('friend_request', { p_user: m[1] })],
  ['POST', /^\/friends\/([\w-]+)\/(accept|decline)$/, (m) => rpc('friend_respond', { p_user: m[1], p_accept: m[2] === 'accept' })],
  ['DELETE', /^\/friends\/([\w-]+)$/, (m) => rpc('friend_remove', { p_user: m[1] })],

  ['GET', /^\/leaderboard$/, (m, q) => {
    const from = q.get('period') === 'month' ? (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(1); return d.getTime(); })() : localWeekStart();
    return rpc('leaderboard', { p_from: from, p_metric: q.get('metric') || 'volume' });
  }],
  ['GET', /^\/notifications$/, () => rpc('notifications_list')],
  ['POST', /^\/notifications\/read$/, () => rpc('notifications_read')],

  ['GET', /^\/conversations$/, () => rpc('conversations_list')],
  ['POST', /^\/conversations$/, (m, q, b) => rpc('conversation_open', { p_users: b.user_ids, p_name: b.name || '' })],
  ['GET', /^\/conversations\/(\d+)$/, (m) => rpc('conversation_get', { p_id: +m[1] })],
  ['POST', /^\/conversations\/(\d+)\/leave$/, (m) => rpc('conversation_leave', { p_id: +m[1] })],
  ['GET', /^\/conversations\/(\d+)\/messages$/, (m, q) => rpc('messages_list', { p_conv: +m[1], p_before: num(q.get('before')) })],
  ['POST', /^\/conversations\/(\d+)\/messages$/, (m, q, b) => rpc('send_message', { p_conv: +m[1], p_body: b.body || '', p_workout: num(b.workout_id), p_battle: num(b.battle_id) })],
  ['POST', /^\/conversations\/(\d+)\/read$/, (m) => rpc('conversation_read', { p_conv: +m[1] })],
  ['POST', /^\/messages\/(\d+)\/react$/, (m, q, b) => rpc('toggle_reaction', { p_message: +m[1], p_emoji: b.emoji })],
  ['DELETE', /^\/messages\/(\d+)$/, (m) => rpc('delete_message', { p_id: +m[1] })],

  ['POST', /^\/battles$/, (m, q, b) => rpc('battle_create', { p_workout: +b.workout_id, p_opponent: b.opponent })],
  ['GET', /^\/battles\/(\d+)$/, (m) => rpc('battle_json', { p_id: +m[1] })],
  ['POST', /^\/battles\/(\d+)\/answer$/, (m, q, b) => rpc('battle_answer', { p_battle: +m[1], p_workout: +b.workout_id })]
];

async function rpc(name, args) {
  await initBackend();
  return backend.rpc(name, args);
}

export async function api(path, { method = 'GET', body } = {}) {
  const [p, qs] = path.split('?');
  const q = new URLSearchParams(qs || '');
  for (const [m, re, fn] of routes) {
    if (m !== method) continue;
    const match = p.match(re);
    if (!match) continue;
    try {
      return await fn(match, q, body || {});
    } catch (e) {
      const err = e instanceof BackendError ? e : new BackendError(e.message || 'Erreur');
      if (err.status === 401 && isLoggedIn()) { await backend.signOut(); bus.emit('logout'); }
      throw err;
    }
  }
  throw new BackendError(`Action inconnue : ${method} ${path}`, 404);
}

// Modèles prêts à l'emploi : noms → exercices de la base
async function programs() {
  const all = await loadExercises();
  const byName = new Map(all.filter((e) => !e.owner_id).map((e) => [e.name, e]));
  return PROGRAMS.map((p, i) => ({
    id: i, name: p.name, level: p.level, desc: p.desc,
    exercises: p.ex.filter(([n]) => byName.has(n)).map(([n, sets, reps], j) => {
      const e = byName.get(n);
      return { exercise_id: e.id, name: e.name, muscle: e.muscle, type: e.type, img: e.img, equipment: e.equipment, rest: state.me?.default_rest ?? 90,
        superset: p.supersets ? Math.floor(j / 2) + 1 : null,
        sets: Array.from({ length: sets }, () => ({ kind: 'N', reps, weight: 0, seconds: e.type === 'time' ? 45 : 0 })) };
    })
  }));
}

// Lecture d'un fichier d'import : CSV (Strong, Hevy, export Fonte) ou carnet converti (.fonte.json)
export function parseImportFile(text, unit = 'kg') {
  const t = text.replace(/^\ufeff/, '').trim();
  if (t.startsWith('{')) {
    let j;
    try { j = JSON.parse(t); } catch { throw new BackendError('Fichier illisible (JSON invalide)'); }
    if (j.format !== 'fonte' || !Array.isArray(j.workouts)) throw new BackendError('Ce fichier n’est pas un fichier d’import Fonte');
    const workouts = j.workouts.map((w) => ({
      title: String(w.title || 'Séance'), notes: String(w.notes || ''),
      started_at: Number(w.started_at) || new Date(`${w.date}T${w.time || '18:00'}:00`).getTime(),
      duration_s: Number(w.duration_s) || 0, visibility: w.visibility,
      exercises: (w.exercises || []).map((e) => ({ name: String(e.name), notes: String(e.notes || ''), superset: e.superset || null,
        sets: (e.sets || []).map((s) => ({ kind: s.kind || 'N', weight: Number(s.weight) || 0, reps: Number(s.reps) || 0, seconds: Number(s.seconds) || 0, rpe: s.rpe ?? null })) }))
    })).filter((w) => Number.isFinite(w.started_at) && w.exercises.length).sort((x, y) => x.started_at - y.started_at);
    return { format: 'Fonte', workouts, routines: Array.isArray(j.routines) ? j.routines : [], bodyScans: Array.isArray(j.body_scans) ? j.body_scans : [],
      exerciseDefs: Array.isArray(j.exercises) ? j.exercises : [] };
  }
  try {
    const p = importCsv(t, unit === 'lb' ? 0.45359237 : 1);
    return { format: p.format, workouts: p.workouts, routines: [], bodyScans: [] };
  } catch (e) { throw new BackendError(e.message); }
}

// Import : noms d'exercices reconnus (français ou anglais), inconnus créés, séances types ajoutées si absentes
async function importHistory({ parsed, visibility }) {
  const all = await loadExercises(true);
  const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const index = new Map();
  for (const e of all) {
    index.set(norm(e.name), e.id);
    for (const a of e.aliases || []) if (!index.has(norm(a))) index.set(norm(a), e.id);
  }
  let created = 0;
  // exercices inconnus : définition fournie par le fichier (muscle, matériel), sinon « Corps entier »
  const defs = new Map((parsed.exerciseDefs || []).map((d) => [norm(d.name), d]));
  const idOf = async (name, sets) => {
    const k = norm(name);
    if (!index.has(k)) {
      const d = defs.get(k) || {};
      const type = d.type || (sets.length && sets.every((s) => !s.reps && s.seconds) ? 'time' : 'weight');
      const e = await rpc('create_exercise', { p: { name: String(name).slice(0, 60), muscle: MUSCLES.includes(d.muscle) ? d.muscle : 'Corps entier', equipment: EQUIPMENT.includes(d.equipment) ? d.equipment : 'Autre', type } });
      index.set(k, e.id); created++;
    }
    return index.get(k);
  };
  for (const w of parsed.workouts) for (const ex of w.exercises) ex.exercise_id = await idOf(ex.name, ex.sets);
  // une visibilité par séance (fichier Fonte) sinon celle choisie
  const groups = new Map();
  for (const w of parsed.workouts) {
    const vis = ['public', 'followers', 'private'].includes(w.visibility) ? w.visibility : visibility || 'private';
    if (!groups.has(vis)) groups.set(vis, []);
    groups.get(vis).push({ title: w.title, notes: w.notes, started_at: w.started_at, duration_s: w.duration_s,
      exercises: w.exercises.map((e) => ({ exercise_id: e.exercise_id, notes: e.notes, superset: e.superset || null, sets: e.sets })) });
  }
  let imported = 0, skipped = 0;
  for (const [vis, list] of groups) {
    for (let i = 0; i < list.length; i += 100) {
      const r = await rpc('import_workouts', { p_list: list.slice(i, i + 100), p_visibility: vis });
      imported += r.imported; skipped += r.skipped;
    }
  }
  let routines = 0;
  if (parsed.routines.length) {
    const existing = new Set((await rpc('routines_list')).map((r) => norm(r.name)));
    for (const r of parsed.routines) {
      if (existing.has(norm(r.name))) continue;
      const exercises = [];
      for (const e of r.exercises || []) exercises.push({ exercise_id: await idOf(e.name, e.sets || []), rest: e.rest ?? 90, notes: e.notes || '', superset: e.superset || null, sets: e.sets || [] });
      await rpc('routine_save', { p: { name: r.name, notes: r.notes || '', exercises } });
      routines++;
    }
  }
  // analyses corporelles (mises à jour si la date existe déjà)
  let scans = 0;
  for (const sc of parsed.bodyScans || []) { await rpc('body_scan_save', { p: sc }); scans++; }
  state.exercises = null;
  return { format: parsed.format, imported, skipped, created, routines, scans };
}

// ---------- File d'envoi hors-ligne des séances ----------
export const outbox = {
  list: () => store.get('outbox', []),
  add(payload) { const l = outbox.list(); l.push(payload); store.set('outbox', l); },
  async flush() {
    const l = outbox.list();
    if (!l.length || !isLoggedIn()) return 0;
    const left = [];
    let sent = 0;
    for (const p of l) {
      try { await api('/workouts', { method: 'POST', body: p }); sent++; }
      catch (e) { if (e.status === 0 || e.status >= 500) left.push(p); /* erreur de validation : abandon */ }
    }
    store.set('outbox', left);
    if (sent) bus.emit('outbox-sent', sent);
    return sent;
  }
};
window.addEventListener('online', () => outbox.flush());

// ---------- Temps réel ----------
let subscribed = false;
export function connectRealtime() {
  if (subscribed || !isLoggedIn()) return;
  subscribed = true;
  backend.subscribe({
    onMessage: async (row) => {
      try { const message = await rpc('message_get', { p_id: row.id }); bus.emit('rt:message', { message }); } catch { /* pas pour moi */ }
    },
    onNotification: () => bus.emit('rt:notification', {})
  });
}
export function disconnectRealtime() { subscribed = false; }

// ---------- Cache de session ----------
export const state = { me: null, exercises: null, muscles: MUSCLES, equipment: EQUIPMENT };

export async function loadMe() {
  const r = await api('/me');
  state.me = r.user;
  bus.emit('badges', { notifications: r.unread_notifications, messages: r.unread_messages, friends: r.pending_friends });
  return r;
}

export async function loadExercises(force = false) {
  if (!state.exercises || force) state.exercises = await api('/exercises');
  return state.exercises;
}
export const exerciseById = (id) => (state.exercises || []).find((e) => e.id === id);
