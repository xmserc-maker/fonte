import { html, $, $$, delegate, icon, avatar, timeAgo, fmtTime, fmtDate, debounce, cap, fmtVolume } from './util.js';
import { api, state, bus } from './api.js';
import { backend } from './backend.js';
import { topbar, loading, emptyState, toast, toastError, sheet, confirmBox, actionSheet } from './ui.js';
import { friendBtn, friendAction } from './cards.js';
import { battleResult, battleStats, BATTLE_METRICS, drawBattle, drawWorkout, shareCanvas } from './share.js';

const convAvatar = (c) => (c.is_group
  ? html`<span class="avatar group">${icon('users')}</span>`
  : avatar(c.other || { display_name: c.name, color: 0 }));

// Onglets Discussions / Amis en haut de Messages
const chatTabs = (on, pending = 0) => html`<div class="tabs">
  <a class="tab ${on === 'chat' ? 'on' : ''}" href="#/chat">Discussions</a>
  <a class="tab ${on === 'friends' ? 'on' : ''}" href="#/friends">Amis${pending ? html` <span class="count-badge">${pending}</span>` : ''}</a></div>`;

let pendingFriends = 0;
bus.on('badges', (b) => { pendingFriends = b.friends || 0; });

const lastLabel = (c) => {
  if (!c.last) return html`<i>Nouvelle discussion</i>`;
  const who = c.last.user_id === state.me.id ? 'Toi : ' : c.is_group ? c.last.display_name + ' : ' : '';
  if (c.last.battle_id) return `${who}⚔️ Battle`;
  if (c.last.workout_id && !c.last.body) return `${who}🏋️ a partagé une séance`;
  return who + c.last.body;
};

// ================= LISTE DES DISCUSSIONS =================
export async function chatListView(el) {
  el.innerHTML = html`${topbar('Messages', { actions: html`<a class="icon-btn" href="#/chat/new" aria-label="Nouvelle discussion">${icon('edit')}</a>` })}
    ${chatTabs('chat', pendingFriends)}
    <div class="page" data-list>${loading()}</div>`.s;
  const load = async () => {
    const convs = await api('/conversations');
    $('[data-list]', el).innerHTML = convs.length ? convs.map((c) => html`<a class="conv ${c.unread ? 'unread' : ''}" href="#/chat/${c.id}">
      ${convAvatar(c)}
      <span class="grow conv-mid"><span class="row"><b class="grow ellipsis">${c.name}</b><small class="muted">${c.last ? timeAgo(c.last.created_at) : ''}</small></span>
      <span class="row"><small class="grow ellipsis">${lastLabel(c)}</small>
      ${c.unread ? html`<span class="count-badge">${c.unread}</span>` : ''}</span></span></a>`.s).join('')
      : emptyState('Aucune discussion', 'Ajoute des amis pour discuter avec eux, leur envoyer tes séances et les défier.', html`<a class="btn primary" href="#/friends">Ajouter des amis</a>`).s;
  };
  await load();
  return bus.on('rt:message', () => load());
}

// ================= AMIS =================
export async function friendsView(el, { go }) {
  el.innerHTML = html`${topbar('Messages', { actions: html`<a class="icon-btn" href="#/chat/new" aria-label="Nouvelle discussion">${icon('edit')}</a>` })}
    ${chatTabs('friends', pendingFriends)}
    <div class="page stack">
      <div class="search-box">${icon('search')}<input class="input" type="search" placeholder="Ajouter un ami : nom ou @pseudo" data-q autocomplete="off"></div>
      <div data-results></div>
      <div data-lists>${loading()}</div>
    </div>`.s;
  const draw = async () => {
    const f = await api('/friends');
    pendingFriends = f.incoming.length;
    $('[data-lists]', el).innerHTML = html`
      ${f.incoming.length ? html`<div class="list-label">Demandes reçues (${f.incoming.length})</div>
        ${f.incoming.map((u) => html`<div class="user-row"><a href="#/u/${u.id}" class="grow row">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span></a>
          <span class="row-actions"><button class="btn sm primary" data-act="accept" data-id="${u.id}">Accepter</button><button class="btn sm ghost" data-act="decline" data-id="${u.id}" aria-label="Refuser">${icon('x')}</button></span></div>`)}` : ''}
      <div class="list-label">Mes amis (${f.friends.length})</div>
      ${f.friends.length ? f.friends.map((u) => html`<div class="user-row"><a href="#/u/${u.id}" class="grow row">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span></a>
          <span class="row-actions"><button class="btn sm" data-act="dm" data-id="${u.id}" aria-label="Message">${icon('chat')}</button>
          <button class="btn sm battle-btn" data-act="battle" data-id="${u.id}" aria-label="Défier">⚔️</button></span></div>`)
        : html`<p class="muted small">Cherche tes partenaires d’entraînement ci-dessus et envoie-leur une demande. Une fois amis, vous pourrez discuter, vous envoyer vos séances et vous défier.</p>`}
      ${f.outgoing.length ? html`<div class="list-label">Demandes envoyées</div>${f.outgoing.map((u) => html`<div class="user-row"><a href="#/u/${u.id}" class="grow row">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span></a>
          ${friendBtn(u.id, 'sent')}</div>`)}` : ''}`.s;
    bus.emit('badges-refresh');
  };
  const search = async (q) => {
    const box = $('[data-results]', el);
    if (!q) { box.innerHTML = ''; return; }
    const rows = await api(`/users/search?q=${encodeURIComponent(q)}`);
    box.innerHTML = html`<div class="list-label">Résultats</div>${rows.length ? rows.map((u) => html`<div class="user-row"><a href="#/u/${u.id}" class="grow row">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span></a>
      ${friendBtn(u.id, u.friend)}</div>`) : html`<p class="muted small">Personne trouvé. Vérifie l’orthographe du pseudo.</p>`}`.s;
  };
  await draw();
  $('[data-q]', el).addEventListener('input', debounce((e) => search(e.target.value.trim()), 250));
  delegate(el, {
    friend: async (b) => { await friendAction(b, { confirmRemove: (s) => confirmBox(s === 'friends' ? 'Retirer cet ami ?' : 'Annuler la demande ?', { ok: 'Oui', danger: true }) }); draw(); },
    accept: async (b) => { await api(`/friends/${b.dataset.id}/accept`, { method: 'POST' }).catch(toastError); toast('Vous êtes amis 🤝'); draw(); },
    decline: async (b) => { await api(`/friends/${b.dataset.id}/decline`, { method: 'POST' }).catch(toastError); draw(); },
    dm: async (b) => { try { const c = await api('/conversations', { method: 'POST', body: { user_ids: [b.dataset.id] } }); go(`#/chat/${c.id}`); } catch (e) { toastError(e); } },
    battle: (b) => startBattle(b.dataset.id)
  });
  return bus.on('rt:notification', () => draw());
}

// ================= NOUVELLE DISCUSSION (amis uniquement) =================
export async function newChatView(el, { go }) {
  const picked = new Map();
  el.innerHTML = html`${topbar('Nouvelle discussion', { back: true })}<div class="page stack" data-body>${loading()}</div>`.s;
  const { friends } = await api('/friends');
  if (!friends.length) {
    $('[data-body]', el).innerHTML = emptyState('Pas encore d’amis', 'Tu peux discuter uniquement avec tes amis. Ajoute-les d’abord.', html`<a class="btn primary" href="#/friends">Ajouter des amis</a>`).s;
    delegate(el, { back: () => history.back() });
    return;
  }
  $('[data-body]', el).innerHTML = html`
    <div class="chips wrap" data-picked></div>
    <div data-group hidden><label class="field"><span>Nom du groupe (optionnel)</span><input class="input" data-name maxlength="50" placeholder="Team du lundi"></label></div>
    <button class="btn primary block" data-act="create" disabled>Démarrer</button>
    <div class="list-label">Mes amis</div>
    ${friends.map((u) => html`<button class="user-row pick" data-act="pick" data-id="${u.id}">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span><span class="tick">${icon('check')}</span></button>`)}`.s;
  const renderPicked = () => {
    $('[data-picked]', el).innerHTML = [...picked.values()].map((u) => html`<button class="chip on" data-act="pick" data-id="${u.id}">${u.display_name} ✕</button>`.s).join('');
    $('[data-group]', el).hidden = picked.size < 2;
    const b = $('[data-act=create]', el);
    b.disabled = !picked.size;
    b.textContent = picked.size > 1 ? `Créer le groupe (${picked.size + 1})` : 'Démarrer';
    $$('.user-row.pick', el).forEach((r) => r.classList.toggle('sel', picked.has(r.dataset.id)));
  };
  delegate(el, {
    back: () => history.back(),
    pick: (b) => {
      const u = friends.find((r) => r.id === b.dataset.id);
      if (picked.has(u.id)) picked.delete(u.id); else picked.set(u.id, u);
      renderPicked();
    },
    create: async () => {
      try {
        const c = await api('/conversations', { method: 'POST', body: { user_ids: [...picked.keys()], name: picked.size > 1 ? $('[data-name]', el).value : '' } });
        go(`#/chat/${c.id}`, true);
      } catch (e) { toastError(e); }
    }
  });
}

// ================= CONVERSATION =================
const battleCache = new Map();
async function getBattle(id, force = false) {
  if (!battleCache.has(id) || force) battleCache.set(id, await api(`/battles/${id}`));
  return battleCache.get(id);
}

function battleBubble(b) {
  const res = battleResult(b);
  const meIsOpp = b.opponent.id === state.me.id;
  const a = battleStats(b.challenger_workout);
  return html`<a class="battle-msg" href="#/battle/${b.id}">
    <div class="bm-head"><span>⚔️ BATTLE</span><small>${b.challenger.display_name} vs ${b.opponent.display_name}</small></div>
    ${res ? html`<div class="bm-score"><b class="${res.winner === 'challenger' ? 'win' : ''}">${res.sa}</b><span>–</span><b class="${res.winner === 'opponent' ? 'win' : ''}">${res.so}</b></div>
        <small>${res.winner ? `👑 ${(res.winner === 'challenger' ? b.challenger : b.opponent).display_name} gagne` : 'Égalité parfaite'} · voir le détail ›</small>`
      : html`<div class="bm-line"><b>${b.challenger_workout ? b.challenger_workout.title : 'Séance'}</b> · ${a ? fmtVolume(a.volume) : ''}</div>
        <small>${meIsOpp ? 'Relève le défi : choisis une de tes séances ›' : `En attente de ${b.opponent.display_name}…`}</small>`}
  </a>`;
}

export async function chatView(el, { go, params }) {
  const id = +params[0];
  let conv;
  try { conv = await api(`/conversations/${id}`); } catch (e) { el.innerHTML = html`${topbar('Discussion', { back: true })}${emptyState('Discussion introuvable', e.message)}`.s; delegate(el, { back: () => history.back() }); return; }
  let messages = await api(`/conversations/${id}/messages`);
  let hasMore = messages.length === 50;
  await Promise.all([...new Set(messages.filter((m) => m.battle_id).map((m) => m.battle_id))].map((b) => getBattle(b, true).catch(() => null)));

  el.classList.add('chat-page');
  el.innerHTML = html`
    <header class="topbar">
      <button class="icon-btn" data-act="back" aria-label="Retour">${icon('back')}</button>
      <a class="chat-title grow" href="${conv.is_group ? '#' : `#/u/${conv.other && conv.other.id}`}" data-act="${conv.is_group ? 'info' : ''}">${convAvatar(conv)}<span><b>${conv.name}</b><small data-typing>${conv.is_group ? `${conv.members.length} membres` : '@' + (conv.other ? conv.other.username : '')}</small></span></a>
      <button class="icon-btn" data-act="menu" aria-label="Options">${icon('more')}</button>
    </header>
    <div class="messages" data-msgs></div>
    <form class="composer" data-form>
      <button type="button" class="icon-btn" data-act="attach" aria-label="Envoyer une séance ou un défi">${icon('plus')}</button>
      <textarea class="input" rows="1" maxlength="2000" placeholder="Message…" data-input></textarea>
      <button class="icon-btn accent" aria-label="Envoyer">${icon('send')}</button>
    </form>`.s;
  const box = $('[data-msgs]', el);
  const input = $('[data-input]', el);

  const bubble = (m, prev) => {
    const mine = m.user_id === state.me.id;
    const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
    const grouped = !newDay && prev && prev.user_id === m.user_id && m.created_at - prev.created_at < 5 * 60000;
    const b = m.battle_id && battleCache.get(m.battle_id);
    return html`${newDay ? html`<div class="day-sep">${cap(fmtDate(m.created_at, { weekday: 'long', day: 'numeric', month: 'long' }))}</div>` : ''}
      <div class="msg ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}" data-mid="${m.id}">
        ${!mine && conv.is_group && !grouped ? html`<small class="msg-author">${m.display_name}</small>` : ''}
        ${b ? battleBubble(b) : m.battle_id ? html`<a class="msg-workout" href="#/battle/${m.battle_id}">⚔️ <span><b>Battle</b><small>Voir ›</small></span></a>` : ''}
        ${m.workout_id ? html`<a class="msg-workout" href="#/w/${m.workout_id}">🏋️ <span><b>${m.workout_title || 'Séance'}</b><small>Voir la séance ›</small></span></a>` : ''}
        ${m.body ? html`<p class="bubble">${m.body}</p>` : ''}
        <small class="msg-time">${fmtTime(m.created_at)}</small>
      </div>`;
  };
  const render = (keepScroll = false) => {
    const before = box.scrollHeight - box.scrollTop;
    box.innerHTML = html`${hasMore ? html`<button class="btn ghost sm center-btn" data-act="older">Messages plus anciens</button>` : ''}
      ${messages.length ? messages.map((m, i) => bubble(m, messages[i - 1])) : html`<p class="muted small center pad">Dites bonjour 👋 Envoie une séance ou un défi avec le bouton +.</p>`}`.s;
    if (keepScroll) box.scrollTop = box.scrollHeight - before;
    else box.scrollTop = box.scrollHeight;
  };
  render();
  api(`/conversations/${id}/read`, { method: 'POST' }).then(() => bus.emit('badges-refresh')).catch(() => {});

  const push = async (m) => {
    if (messages.some((x) => x.id === m.id)) return;
    if (m.battle_id) await getBattle(m.battle_id, true).catch(() => null);
    messages.push(m); render();
  };
  const send = async (body, extra = {}) => {
    if (!body.trim() && !extra.workout_id) return;
    try { await push(await api(`/conversations/${id}/messages`, { method: 'POST', body: { body, ...extra } })); } catch (e) { toastError(e); }
  };
  $('[data-form]', el).addEventListener('submit', (e) => {
    e.preventDefault();
    const v = input.value;
    input.value = ''; input.style.height = '';
    send(v);
    input.focus();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); $('[data-form]', el).requestSubmit(); }
  });

  // « … écrit » via le canal temps réel de la discussion
  let typingTimer, lastTyping = 0;
  const typing = backend.typingChannel(id, (t) => {
    if (t.user_id === state.me.id) return;
    const s = $('[data-typing]', el);
    if (!s) return;
    s.textContent = `${t.display_name} écrit…`; s.classList.add('accent-text');
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => { s.textContent = conv.is_group ? `${conv.members.length} membres` : '@' + (conv.other ? conv.other.username : ''); s.classList.remove('accent-text'); }, 3500);
  });
  input.addEventListener('input', () => {
    input.style.height = ''; input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    if (Date.now() - lastTyping > 2500) { lastTyping = Date.now(); try { typing.send({ user_id: state.me.id, display_name: state.me.display_name }); } catch { /* */ } }
  });

  const offs = [
    bus.on('rt:message', async ({ message: m }) => {
      if (m.conversation_id !== id) return;
      if (messages.some((x) => x.id === m.id)) return;
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      if (m.battle_id) await getBattle(m.battle_id, true).catch(() => null);
      messages.push(m);
      render(!atBottom);
      if (document.visibilityState === 'visible') api(`/conversations/${id}/read`, { method: 'POST' }).then(() => bus.emit('badges-refresh')).catch(() => {});
    })
  ];

  delegate(el, {
    back: () => go('#/chat'),
    older: async () => {
      const older = await api(`/conversations/${id}/messages?before=${messages[0].id}`);
      hasMore = older.length === 50;
      messages = older.concat(messages);
      render(true);
    },
    attach: async () => {
      const v = await actionSheet('Envoyer', [
        { label: 'Une de mes séances (post)', value: 'post', icon: 'dumbbell' },
        ...(!conv.is_group && conv.other ? [{ label: `Défier ${conv.other.display_name} (battle card)`, value: 'battle', icon: 'trophy' }] : [])
      ]);
      if (v === 'battle') return startBattle(conv.other.id);
      if (v !== 'post') return;
      const w = await pickMyWorkout('Quelle séance envoyer ?');
      if (w) send('', { workout_id: w.id });
    },
    info: (b, e) => { e.preventDefault(); membersSheet(conv); },
    menu: async () => {
      const v = await actionSheet(conv.name, [
        ...(conv.is_group ? [{ label: 'Membres', value: 'members', icon: 'users' }] : [{ label: 'Voir le profil', value: 'profile', icon: 'user' }]),
        { label: 'Quitter la discussion', value: 'leave', icon: 'logout', danger: true }
      ]);
      if (v === 'members') membersSheet(conv);
      if (v === 'profile') go(`#/u/${conv.other.id}`);
      if (v === 'leave' && await confirmBox('Quitter cette discussion ? Elle disparaîtra de ta liste.', { ok: 'Quitter', danger: true })) {
        await api(`/conversations/${id}/leave`, { method: 'POST' }); go('#/chat', true);
      }
    }
  });
  return () => { offs.forEach((f) => f()); typing.close(); el.classList.remove('chat-page'); clearTimeout(typingTimer); };
}

function membersSheet(conv) {
  sheet('Membres', html`<div>${conv.members.map((u) => html`<a class="user-row" href="#/u/${u.id}" data-act="close">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span></a>`)}</div>`);
}

// Choisir une de mes séances récentes
async function pickMyWorkout(title) {
  const mine = await api(`/users/${state.me.id}/workouts`);
  if (!mine.length) { toast('Tu n’as pas encore de séance enregistrée'); return null; }
  const v = await actionSheet(title, mine.slice(0, 12).map((w) => ({ label: `${w.title} · ${timeAgo(w.started_at)} · ${fmtVolume(w.volume)}`, value: String(w.id) })));
  return v ? mine.find((w) => String(w.id) === v) : null;
}

// ================= BATTLE =================
export async function startBattle(friendId, workoutId = null) {
  let wid = workoutId;
  if (!wid) { const w = await pickMyWorkout('Avec quelle séance tu le défies ?'); if (!w) return; wid = w.id; }
  try {
    const b = await api('/battles', { method: 'POST', body: { workout_id: wid, opponent: friendId } });
    battleCache.set(b.id, b);
    toast('Défi envoyé ⚔️');
    location.hash = `#/battle/${b.id}`;
  } catch (e) { toastError(e); }
}

export async function battleView(el, { params }) {
  const id = +params[0];
  el.innerHTML = html`${topbar('Battle', { back: true })}${loading()}`.s;
  let b;
  try { b = await getBattle(id, true); } catch (e) { el.innerHTML = html`${topbar('Battle', { back: true })}${emptyState('Battle introuvable', e.message)}`.s; delegate(el, { back: () => history.back() }); return; }
  const render = () => {
    const res = battleResult(b);
    const a = battleStats(b.challenger_workout), o = battleStats(b.opponent_workout);
    const meIsOpp = b.opponent.id === state.me.id;
    const side = (u, w, key) => html`<div class="bc-side ${res && res.winner === key ? 'winner' : ''}">
      ${res && res.winner === key ? html`<span class="crown">👑</span>` : ''}${avatar(u, 'lg')}
      <b>${u.display_name}</b>${w ? html`<a href="#/w/${w.id}" class="muted small ellipsis">${w.title}</a>` : html`<small class="muted">En attente…</small>`}</div>`;
    el.innerHTML = html`${topbar('Battle', { back: true })}
      <div class="page stack">
        <div class="battle-card">
          <div class="bc-top">${side(b.challenger, b.challenger_workout, 'challenger')}<span class="vs">VS</span>${side(b.opponent, b.opponent_workout, 'opponent')}</div>
          <div class="bc-rows">${BATTLE_METRICS.map(([k, label, fmt]) => {
            const r = res && res.rows.find((x) => x.k === k);
            return html`<div class="bc-row"><span class="${r && r.win === 'a' ? 'win' : ''}">${a ? fmt(a[k]) : '–'}</span><small>${label}</small><span class="${r && r.win === 'o' ? 'win' : ''}">${o ? fmt(o[k]) : '?'}</span></div>`;
          })}</div>
          <div class="bc-result">${res ? (res.winner ? html`<b>${res.sa} – ${res.so}</b><span>👑 ${(res.winner === 'challenger' ? b.challenger : b.opponent).display_name} remporte la battle${res.tiebreak ? ' (départagé au volume)' : ''}</span>` : html`<b>${res.sa} – ${res.so}</b><span>Égalité parfaite 🤝</span>`)
            : html`<span>${meIsOpp ? 'À toi de jouer : choisis ta séance pour comparer.' : `En attente de la réponse de ${b.opponent.display_name}.`}</span>`}</div>
        </div>
        ${meIsOpp && !b.opponent_workout ? html`<button class="btn primary block lg" data-act="answer">⚔️ Relever le défi</button>
          <p class="muted small center">Astuce : fais ta séance, puis reviens ici pour la choisir.</p>` : ''}
        <button class="btn block" data-act="image">${icon('share')} Partager en image</button>
        ${res ? html`<button class="btn ghost block" data-act="rematch">🔁 Revanche</button>` : ''}
        ${b.conversation_id ? html`<a class="btn ghost block" href="#/chat/${b.conversation_id}">${icon('chat')} Ouvrir la discussion</a>` : ''}
      </div>`.s;
  };
  render();
  delegate(el, {
    back: () => history.back(),
    answer: async () => {
      const w = await pickMyWorkout('Quelle séance pour répondre ?');
      if (!w) return;
      try { b = await api(`/battles/${id}/answer`, { method: 'POST', body: { workout_id: w.id } }); battleCache.set(id, b); render(); toast('Défi relevé ⚔️'); } catch (e) { toastError(e); }
    },
    image: () => shareCanvas(drawBattle(b), `battle-${id}`, 'Battle Fonte'),
    rematch: () => startBattle(b.challenger.id === state.me.id ? b.opponent.id : b.challenger.id)
  });
}

// ================= PARTAGER UNE SÉANCE =================
export async function shareWorkout(workoutId) {
  let convs = [], friends = [], w = null;
  try {
    [convs, { friends }, w] = await Promise.all([api('/conversations'), api('/friends'), api(`/workouts/${workoutId}`)]);
  } catch (e) { toastError(e); return; }
  const mine = w.user_id === state.me.id;
  sheet('Partager la séance', html`<div class="stack">
    <button class="btn block" data-act="image">${icon('share')} Partager en image (story, WhatsApp…)</button>
    ${mine && friends.length ? html`<div class="list-label">⚔️ Défier un ami avec cette séance</div>
      <div class="mini-row">${friends.map((u) => html`<button class="friend-chip" data-act="battle" data-id="${u.id}">${avatar(u)}<span>${u.display_name}</span></button>`)}</div>` : ''}
    <div class="list-label">Envoyer en post dans une discussion</div>
    ${convs.length ? convs.map((c) => html`<button class="user-row pick" data-act="send" data-id="${c.id}">${convAvatar(c)}<span class="grow"><b>${c.name}</b></span>${icon('send')}</button>`)
      : html`<p class="muted small">Aucune discussion. <a href="#/friends" data-act="close">Ajoute des amis</a> pour leur envoyer tes séances.</p>`}
  </div>`, (el, close) => {
    delegate(el, {
      image: () => shareCanvas(drawWorkout(w), `seance-${workoutId}`, w.title),
      battle: (b) => { close(); startBattle(b.dataset.id, workoutId); },
      send: async (b) => {
        b.disabled = true;
        try { await api(`/conversations/${b.dataset.id}/messages`, { method: 'POST', body: { body: '', workout_id: workoutId } }); toast('Séance envoyée'); close(); }
        catch (e) { toastError(e); b.disabled = false; }
      }
    });
  });
}
