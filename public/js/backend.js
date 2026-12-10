// Accès aux données : Supabase en production, ou Postgres local dans le navigateur (PGlite) pour les essais.
// Les deux exposent la même chose : rpc(nom, args), l'authentification et le temps réel.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../config.js';

export const mode = SUPABASE_URL && SUPABASE_ANON_KEY ? 'supabase' : 'local';

let impl = null;
const authListeners = new Set();
export const onAuthChange = (fn) => { authListeners.add(fn); return () => authListeners.delete(fn); };
const emitAuth = (event) => { for (const fn of authListeners) fn(event); };

export class BackendError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

// Messages Postgres / Supabase → français lisible
function cleanError(e) {
  const msg = (e && (e.message || e.error_description || e.msg)) || 'Erreur';
  if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(msg)) return new BackendError('Pas de connexion réseau', 0);
  if (/JWT|Non connecté|not authenticated/i.test(msg)) return new BackendError('Non connecté', 401);
  if (/Invalid login credentials/i.test(msg)) return new BackendError('E-mail ou mot de passe incorrect', 401);
  if (/User already registered/i.test(msg)) return new BackendError('Un compte existe déjà avec cet e-mail');
  if (/Password should be at least/i.test(msg)) return new BackendError('Mot de passe : 8 caractères minimum');
  if (/Email not confirmed/i.test(msg)) return new BackendError('Confirme d’abord ton adresse e-mail (lien reçu par mail)', 401);
  if (/rate limit/i.test(msg)) return new BackendError('Trop de tentatives, réessaie dans quelques minutes', 429);
  if (/Database error saving new user/i.test(msg)) return new BackendError('Ce nom d’utilisateur est déjà pris ou invalide');
  if (/Unable to validate email|invalid format/i.test(msg)) return new BackendError('Adresse e-mail invalide');
  return new BackendError(msg.replace(/^error:\s*/i, ''));
}

// ================= SUPABASE =================
function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Chargement impossible : ' + src));
    document.head.appendChild(s);
  });
}

async function supabaseImpl() {
  await loadScript('vendor/supabase.js');
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'fonte.auth' },
    realtime: { params: { eventsPerSecond: 5 } }
  });
  let session = (await sb.auth.getSession()).data.session;
  sb.auth.onAuthStateChange((event, s) => {
    session = s;
    if (event === 'PASSWORD_RECOVERY') emitAuth('recovery');
    if (event === 'SIGNED_OUT') emitAuth('signed_out');
  });
  let channel = null;
  return {
    userId: () => session?.user?.id || null,
    email: () => session?.user?.email || null,
    async rpc(name, args = {}) {
      const { data, error } = await sb.rpc(name, args);
      if (error) throw cleanError(error);
      return data;
    },
    async signUp({ email, password, username, display_name }) {
      const ok = await this.rpc('username_available', { p_username: username });
      if (!ok) throw new BackendError('Ce nom d’utilisateur est déjà pris');
      const { data, error } = await sb.auth.signUp({ email, password, options: { data: { username, display_name }, emailRedirectTo: location.href.split('#')[0] } });
      if (error) throw cleanError(error);
      if (data.session) { session = data.session; return { needsConfirmation: false }; }
      return { needsConfirmation: true };
    },
    async signIn(email, password) {
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) throw cleanError(error);
      session = data.session;
    },
    async verifyPassword(password) {
      const { error } = await sb.auth.signInWithPassword({ email: session.user.email, password });
      if (error) throw new BackendError('Mot de passe incorrect');
    },
    async updatePassword(password) {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw cleanError(error);
    },
    async resetPassword(email) {
      const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] });
      if (error) throw cleanError(error);
    },
    async signOut() { if (channel) { sb.removeChannel(channel); channel = null; } await sb.auth.signOut().catch(() => {}); session = null; },
    // Temps réel : nouveaux messages (RLS : seulement mes discussions) et mes notifications
    subscribe({ onMessage, onNotification }) {
      if (channel || !session) return;
      const uid = session.user.id;
      channel = sb.channel('fonte-' + uid)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (p) => onMessage(p.new))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${uid}` }, (p) => onNotification(p.new))
        .subscribe();
    },
    typingChannel(convId, onTyping) {
      const ch = sb.channel(`typing-${convId}`, { config: { broadcast: { self: false } } })
        .on('broadcast', { event: 'typing' }, (p) => onTyping(p.payload)).subscribe();
      return { send: (payload) => ch.send({ type: 'broadcast', event: 'typing', payload }), close: () => sb.removeChannel(ch) };
    }
  };
}

// ================= LOCAL (essais) =================
async function localImpl() {
  const { PGlite } = await import('../vendor/pglite/index.js');
  const db = new PGlite('idb://fonte-local');
  await db.waitReady;
  const setup = await (await fetch('local/setup.sql', { cache: 'no-cache' })).text();
  const sig = String(setup.length) + ':' + setup.slice(-200);
  if (localStorage.getItem('fonte.localSchema') !== sig) {
    await db.exec(setup);
    localStorage.setItem('fonte.localSchema', sig);
  }
  const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('fonte:' + s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  let uid = localStorage.getItem('fonte.localUid');
  let email = localStorage.getItem('fonte.localEmail');
  let queue = Promise.resolve();
  const exclusive = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };
  const typingListeners = new Map();
  return {
    userId: () => uid,
    email: () => email,
    rpc(name, args = {}) {
      return exclusive(async () => {
        const keys = Object.keys(args).filter((k) => args[k] !== undefined);
        const vals = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
        await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${uid || ''}', false); set role authenticated;`);
        try {
          const r = await db.query(`select public.${name}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`, vals);
          return r.rows[0].r;
        } catch (e) { throw cleanError(e); } finally { await db.exec('reset role'); }
      });
    },
    async signUp({ email: em, password, username, display_name }) {
      if (password.length < 8) throw new BackendError('Mot de passe : 8 caractères minimum');
      const ok = await this.rpc('username_available', { p_username: username });
      if (!ok) throw new BackendError('Ce nom d’utilisateur est déjà pris');
      try {
        const r = await exclusive(async () => db.query('insert into auth.users (email, encrypted_password, raw_user_meta_data) values ($1, $2, $3) returning id',
          [em.toLowerCase(), await sha(password), JSON.stringify({ username, display_name })]));
        uid = r.rows[0].id; email = em.toLowerCase();
      } catch (e) { throw /users_email_key/.test(e.message) ? new BackendError('Un compte existe déjà avec cet e-mail') : cleanError(e); }
      localStorage.setItem('fonte.localUid', uid); localStorage.setItem('fonte.localEmail', email);
      return { needsConfirmation: false };
    },
    async signIn(em, password) {
      const r = await exclusive(async () => db.query('select id from auth.users where email = $1 and encrypted_password = $2', [em.toLowerCase(), await sha(password)]));
      if (!r.rows.length) throw new BackendError('E-mail ou mot de passe incorrect', 401);
      uid = r.rows[0].id; email = em.toLowerCase();
      localStorage.setItem('fonte.localUid', uid); localStorage.setItem('fonte.localEmail', email);
    },
    async verifyPassword(password) {
      const r = await exclusive(async () => db.query('select 1 from auth.users where id = $1 and encrypted_password = $2', [uid, await sha(password)]));
      if (!r.rows.length) throw new BackendError('Mot de passe incorrect');
    },
    async updatePassword(password) {
      if (password.length < 8) throw new BackendError('Mot de passe : 8 caractères minimum');
      await exclusive(async () => db.query('update auth.users set encrypted_password = $1 where id = $2', [await sha(password), uid]));
    },
    async resetPassword() { throw new BackendError('En mode local, pas d’e-mail : crée un autre compte.'); },
    async signOut() { uid = null; email = null; localStorage.removeItem('fonte.localUid'); localStorage.removeItem('fonte.localEmail'); },
    subscribe() { /* un seul utilisateur à la fois en local */ },
    typingChannel(convId, onTyping) {
      typingListeners.set(convId, onTyping);
      return { send: () => {}, close: () => typingListeners.delete(convId) };
    }
  };
}

export async function initBackend() {
  if (!impl) impl = mode === 'supabase' ? await supabaseImpl() : await localImpl();
  return impl;
}
export const backend = new Proxy({}, { get: (_, k) => { if (!impl) throw new Error('Backend non initialisé'); return impl[k]; } });
