import { html, $, icon } from './util.js';
import { api, state, bus, getToken, setToken, loadMe, loadExercises, connectRealtime, disconnectRealtime, outbox } from './api.js';
import { toast, sheet } from './ui.js';
import { active, logView, startView, routineEditView, renderRestBar } from './workout.js';
import { feedView, workoutView, profileView, followsView, searchView, notificationsView, leaderboardView } from './views-social.js';
import { progressView, exerciseView, toolsView } from './views-progress.js';
import { chatListView, chatView, newChatView } from './views-chat.js';
import { authView, settingsView } from './views-account.js';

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
  [/^#\/me$/, profileView, 'me'],
  [/^#\/u\/(\d+)\/(followers|following)$/, followsView, 'me'],
  [/^#\/u\/(\d+)$/, profileView, 'me'],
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

function logout(skipApi = false) {
  if (!skipApi) api('/auth/logout', { method: 'POST' }).catch(() => {});
  setToken(null);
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
      <a href="#/me" data-tab="me" class="rel">${icon('user')}<span>Profil</span><i class="nav-badge dot" data-pbadge hidden></i></a>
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

function setBadges({ notifications = 0, messages = 0 }) {
  const m = $('[data-mbadge]'), p = $('[data-pbadge]');
  if (m) { m.hidden = !messages; m.textContent = messages > 9 ? '9+' : messages; }
  if (p) p.hidden = true;
  document.title = messages + notifications ? `(${messages + notifications}) Fonte` : 'Fonte';
  if (navigator.setAppBadge) (messages + notifications ? navigator.setAppBadge(messages + notifications) : navigator.clearAppBadge()).catch(() => {});
}

function welcome() {
  sheet('Bienvenue sur Fonte 👋', html`<div class="stack">
    <p>Trois choses pour bien démarrer :</p>
    <ol class="steps">
      <li><b>Lance une séance</b> avec le bouton ${icon('plus', 'xs')} au centre. Ajoute tes exercices, tape la charge et les reps, puis ✓ : le chrono de repos démarre tout seul.</li>
      <li><b>Suis tes potes</b> pour voir leurs séances, leur donner du respect 💪 et te mesurer à eux dans le classement.</li>
      <li><b>Installe l’app</b> sur ton écran d’accueil (Partager → « Sur l’écran d’accueil »).</li>
    </ol>
    <a class="btn primary block" href="#/search" data-act="close">Trouver des athlètes</a>
    <a class="btn block" href="#/start" data-act="close">Commencer une séance</a>
  </div>`);
}

async function boot() {
  if (!getToken()) {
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
    if (e.status === 401) return boot();
    // hors-ligne au démarrage : on reste sur la séance en cours si elle existe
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
}

let badgeTimer;
const refreshBadges = () => { clearTimeout(badgeTimer); badgeTimer = setTimeout(() => api('/me').then((r) => bus.emit('badges', { notifications: r.unread_notifications, messages: r.unread_messages })).catch(() => {}), 150); };

bus.on('badges', setBadges);
bus.on('badges-refresh', refreshBadges);
bus.on('logout', () => { if (state.me) { state.me = null; boot(); } });
bus.on('rt:notification', () => refreshBadges());
bus.on('rt:message', ({ message }) => {
  refreshBadges();
  const inRoom = location.hash === `#/chat/${message.conversation_id}`;
  if (message.user_id !== state.me?.id && !inRoom) toast(`💬 ${message.display_name} : ${message.body || 'a partagé une séance'}`);
});

window.addEventListener('hashchange', route);
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

boot();
