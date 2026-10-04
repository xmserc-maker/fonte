import { store } from './util.js';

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

export const getToken = () => store.get('token');
export const setToken = (t) => (t ? store.set('token', t) : store.del('token'));

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetch('/api' + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, 'Pas de connexion réseau');
  }
  let data = null;
  try { data = await res.json(); } catch { /* réponse non JSON */ }
  if (!res.ok) {
    if (res.status === 401 && token) { setToken(null); bus.emit('logout'); }
    throw new ApiError(res.status, (data && data.error) || `Erreur ${res.status}`);
  }
  return data;
}

// ---------- File d'envoi hors-ligne des séances ----------
export const outbox = {
  list: () => store.get('outbox', []),
  add(payload) { const l = outbox.list(); l.push(payload); store.set('outbox', l); },
  async flush() {
    const l = outbox.list();
    if (!l.length || !getToken()) return 0;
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

// ---------- WebSocket temps réel ----------
let ws = null, retry = 0, closedOnPurpose = false;
export function connectRealtime() {
  if (!getToken() || (ws && ws.readyState <= 1)) return;
  closedOnPurpose = false;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.onopen = () => { retry = 0; ws.send(JSON.stringify({ type: 'auth', token: getToken() })); };
  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    bus.emit('rt:' + msg.type, msg);
  };
  ws.onclose = () => {
    ws = null;
    if (closedOnPurpose || !getToken()) return;
    retry = Math.min(retry + 1, 6);
    setTimeout(connectRealtime, 500 * 2 ** retry);
  };
}
export function disconnectRealtime() {
  closedOnPurpose = true;
  if (ws) ws.close();
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') connectRealtime(); });

// ---------- Cache de session ----------
export const state = { me: null, exercises: null, muscles: [], equipment: [] };

export async function loadMe() {
  const r = await api('/me');
  state.me = r.user;
  state.muscles = r.muscles;
  state.equipment = r.equipment;
  bus.emit('badges', { notifications: r.unread_notifications, messages: r.unread_messages });
  return r;
}

export async function loadExercises(force = false) {
  if (!state.exercises || force) state.exercises = await api('/exercises');
  return state.exercises;
}
export const exerciseById = (id) => (state.exercises || []).find((e) => e.id === id);
