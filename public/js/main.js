import { html, $, icon } from './util.js';
import { api, state, bus, isLoggedIn, loadMe, loadExercises, connectRealtime, disconnectRealtime, outbox } from './api.js';
import { initBackend, onAuthChange, backend, mode } from './backend.js';
import { toast, sheet, promptBox, toastError } from './ui.js';
import { active, logView, startView, routineEditView, renderRestBar } from './workout.js';
import { feedView, workoutView, profileView, followsView, searchView, notificationsView, leaderboardView } from './views-social.js';
import { progressView, exerciseView, toolsView } from './views-progress.js';
import { chatListView, chatView, newChatView, friendsView, battleView } from './views-chat.js';
import { authView, settingsView } from './views-account.js';

const UUID = '([0-9a-f-]{36})';
const routes = [
  [/^#?\/?$/, feedView, 'feed'],
  [/^#\/w\/(\d+)/, workoutView, 'feed'],
  [/^#\/start$/, startView, 'start'],
  [/^#\/log$/, logView, 'log'],
  [/^#\/routine\/(new|\d+)$/, routineEditView, 'start'],
  [/^#\/progress$/, progressView, 'progress'],
  [/^#\/exercise\/(\d+)$/, exerciseView, 'progress'],
  [/^#\/tools$/, toolsView, 'progress'],
  [/^#\/chat$/, chatListView, 'chat'],
  [/^#\/chat\/new$/, newChatView, 'chat'],
  [/^#\/chat\/(\d+)$/, chatView, 'chat-room'],
  [/^#\/friends$/, friendsView, 'chat'],
  [/^#\/battle\/(\d+)$/, battleView, 'chat'],
  [/^#\/me$/, profileView, 'me'],
  [new RegExp(`^#\\/u\\/${UUID}\\/(followers|following)$`), followsView, 'me'],
  [new RegExp(`^#\\/u\\/${UUID}$`), profileView, 'me'],
  [/^#\/search$/, searchView, 'feed'],
  [/^#\/notifications$/, notificationsView, 'feed'],
  [/^#\/leaderboard$/, leaderboardView, 'feed'],
  [/^#\/settings$/, settingsView, 'me']
];

const app = $('#app');
let cleanup = null;
let renderSeq = 0;

export function go(hash, replace = false) {
  if (replace) history.replaceState(null, '', hash);
  else if (location.hash !== hash) { location.hash = hash; return; }
  route();
}

async function logout() {
  await api('/auth/logout', { method: 'POST' }).catch(() => {});
  disconnectRealtime();
  state.me = null; state.exercises = null;
  boot();
}

function shell() {
  app.innerHTML = html`<main id="view"></main>
    <nav class="tabbar" id="tabbar">
      <a href="#/" data-tab="feed">${icon('home')}<span>Fil</span></a>
      <a href="#/progress" data-tab="progress">${icon('chart')}<span>Progrès</span></a>
      <a href="#/start" data-tab="start" class="tab-plus" aria-label="Séance">${icon('plus')}</a>
      <a href="#/chat" data-tab="chat" class="rel">${icon('chat')}<span>Messages</span><i class="nav-badge" data-mbadge hidden></i></a>
      <a href="#/me" data-tab="me" class="rel">${icon('user')}<span>Profil</span></a>
    </nav>`.s;
}

async function route() {
  if (!state.me) return;
  const hash = location.hash || '#/';
  const path = hash.split('?')[0].replace(/#comments$/, '');
  const query = new URLSearchParams(hash.split('?')[1] || '');
  let match = null, view = feedView, tab = 'feed';
  for (const [re, v, t] of routes) { match = path.match(re); if (match) { view = v; tab = t; break; } }
  if (!match) { go('#/', true); return; }

  if (cleanup) { try { cleanup(); } catch { /* */ } cleanup = null; }
  const seq = ++renderSeq;
  const viewEl = $('#view');
  const el = document.createElement('div');
  el.className = 'view';
  viewEl.replaceChildren(el);
  window.scrollTo(0, 0);

  // barre d'onglets : le bouton « + » devient « séance en cours »
  const a = active.get();
  const plus = $('.tab-plus');
  plus.href = a ? '#/log' : '#/start';
  plus.classList.toggle('live', !!a);
  document.body.classList.toggle('no-tabbar', tab === 'log' || tab === 'chat-room');
  document.querySelectorAll('#tabbar [data-tab]').forEach((t) => t.classList.toggle('on', t.dataset.tab === tab || (tab === 'log' && t.dataset.tab === 'start') || (tab === 'chat-room' && t.dataset.tab === 'chat')));

  try {
    const r = await view(el, { go, params: match.slice(1), query, logout });
    if (seq !== renderSeq) { if (typeof r === 'function') r(); return; }
    cleanup = typeof r === 'function' ? r : null;
  } catch (e) {
    console.error(e);
    if (seq === renderSeq) el.innerHTML = html`<div class="page"><div class="empty"><h3>Oups</h3><p>${e.message || 'Erreur'}</p><button class="btn" data-retry>Réessayer</button></div></div>`.s;
    el.querySelector('[data-retry]')?.addEventListener('click', route);
  }
}

function setBadges({ notifications = 0, messages = 0, friends = 0 }) {
  const m = $('[data-mbadge]');
  const chat = messages + friends;
  if (m) { m.hidden = !chat; m.textContent = chat > 9 ? '9+' : chat; }
  const total = chat + notifications;
  document.title = total ? `(${total}) Fonte` : 'Fonte';
  if (navigator.setAppBadge) (total ? navigator.setAppBadge(total) : navigator.clearAppBadge()).catch(() => {});
}

function welcome() {
  sheet('Bienvenue sur Fonte 👋', html`<div class="stack">
    <p>Pour démarrer en 2 minutes :</p>
    <ol class="steps">
      <li><b>Crée tes séances types</b> (ex. Push, Pull, Jambes) : tes exercices et tes temps de repos, une seule fois. Ensuite, un tap pour lancer et tu n’as plus qu’à noter charges et répétitions.</li>
      <li><b>Ajoute tes amis</b> dans Messages pour discuter, leur envoyer tes séances et les défier en <b>battle</b> ⚔️.</li>
      <li><b>Installe l’app</b> sur ton écran d’accueil (Partager → « Sur l’écran d’accueil »).</li>
    </ol>
    <a class="btn primary block" href="#/routine/new" data-act="close">Créer ma première séance type</a>
    <a class="btn block" href="#/friends" data-act="close">Ajouter des amis</a>
  </div>`);
}

async function boot() {
  try { await initBackend(); } catch (e) {
    app.innerHTML = html`<main id="view"><div class="page"><div class="empty"><h3>Démarrage impossible</h3><p>${e.message}</p><button class="btn primary" data-retry>Réessayer</button></div></div></main>`.s;
    $('[data-retry]').addEventListener('click', () => location.reload());
    return;
  }
  if (!isLoggedIn()) {
    document.body.classList.add('no-tabbar');
    app.innerHTML = '<main id="view"><div class="view"></div></main>';
    authView($('#view .view'), {
      onLogin: async (isNew) => {
        await start();
        if (isNew) welcome();
      }
    });
    return;
  }
  try { await start(); } catch (e) {
    if (e.status === 401) { await backend.signOut(); return boot(); }
    app.innerHTML = html`<main id="view"><div class="page"><div class="empty"><h3>Connexion impossible</h3><p>${e.message}</p><button class="btn primary" data-retry>Réessayer</button></div></div></main>`.s;
    $('[data-retry]').addEventListener('click', boot);
  }
}

async function start() {
  await loadMe();
  loadExercises().catch(() => {});
  shell();
  connectRealtime();
  outbox.flush();
  renderRestBar();
  route();
  if (mode === 'local' && !sessionStorage.getItem('fonte.localWarn')) {
    sessionStorage.setItem('fonte.localWarn', '1');
    toast('Mode local : tes données restent dans ce navigateur (essais).');
  }
}

let badgeTimer;
const refreshBadges = () => {
  clearTimeout(badgeTimer);
  badgeTimer = setTimeout(() => api('/me').then((r) => bus.emit('badges', { notifications: r.unread_notifications, messages: r.unread_messages, friends: r.pending_friends })).catch(() => {}), 150);
};

bus.on('badges', setBadges);
bus.on('badges-refresh', refreshBadges);
bus.on('logout', () => { if (state.me) { state.me = null; boot(); } });
bus.on('rt:notification', () => { refreshBadges(); bus.emit('notification-received'); });
bus.on('rt:message', ({ message }) => {
  refreshBadges();
  const inRoom = location.hash === `#/chat/${message.conversation_id}`;
  if (message.user_id !== state.me?.id && !inRoom) {
    toast(`💬 ${message.display_name} : ${message.battle_id ? '⚔️ battle' : message.body || 'a partagé une séance'}`);
  }
});

// Lien « mot de passe oublié » reçu par e-mail
onAuthChange(async (event) => {
  if (event === 'recovery') {
    const pw = await promptBox('Choisis ton nouveau mot de passe (8 caractères min.)', { type: 'password', ok: 'Enregistrer' });
    if (pw) {
      try { await backend.updatePassword(pw); toast('Mot de passe changé'); boot(); } catch (e) { toastError(e); }
    }
  }
  if (event === 'signed_out' && state.me) { state.me = null; boot(); }
});

window.addEventListener('hashchange', route);
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

boot();
