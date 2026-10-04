import { html, $, delegate, icon, avatar, timeAgo, fmtTime, fmtDate, debounce, cap } from './util.js';
import { api, state, bus } from './api.js';
import { topbar, loading, emptyState, toast, toastError, sheet, confirmBox, actionSheet } from './ui.js';

const convAvatar = (c) => (c.is_group
  ? html`<span class="avatar group">${icon('users')}</span>`
  : avatar(c.other || { display_name: c.name, color: 0 }));

// ================= LISTE DES DISCUSSIONS =================
export async function chatListView(el, { go }) {
  el.innerHTML = html`${topbar('Messages', { actions: html`<a class="icon-btn" href="#/chat/new" aria-label="Nouvelle discussion">${icon('edit')}</a>` })}
    <div class="page" data-list>${loading()}</div>`.s;
  const load = async () => {
    const convs = await api('/conversations');
    $('[data-list]', el).innerHTML = convs.length ? convs.map((c) => html`<a class="conv ${c.unread ? 'unread' : ''}" href="#/chat/${c.id}">
      ${convAvatar(c)}
      <span class="grow conv-mid"><span class="row"><b class="grow ellipsis">${c.name}</b><small class="muted">${c.last ? timeAgo(c.last.created_at) : ''}</small></span>
      <span class="row"><small class="grow ellipsis">${c.last ? html`${c.last.user_id === state.me.id ? 'Toi : ' : c.is_group ? c.last.display_name + ' : ' : ''}${c.last.workout_id && !c.last.body ? '🏋️ a partagé une séance' : c.last.body}` : html`<i>Nouvelle discussion</i>`}</small>
      ${c.unread ? html`<span class="count-badge">${c.unread}</span>` : ''}</span></span></a>`.s).join('')
      : emptyState('Aucune discussion', 'Écris à un partenaire d’entraînement ou crée un groupe pour ta team.', html`<a class="btn primary" href="#/chat/new">Nouvelle discussion</a>`).s;
  };
  await load();
  const off = bus.on('rt:message', () => load());
  return off;
}

// ================= NOUVELLE DISCUSSION =================
export async function newChatView(el, { go }) {
  const picked = new Map();
  el.innerHTML = html`${topbar('Nouvelle discussion', { back: true })}
    <div class="page stack">
      <div class="search-box">${icon('search')}<input class="input" type="search" placeholder="Rechercher un athlète" data-q autocomplete="off"></div>
      <div class="chips wrap" data-picked></div>
      <div data-group hidden><label class="field"><span>Nom du groupe (optionnel)</span><input class="input" data-name maxlength="50" placeholder="Team du lundi"></label></div>
      <button class="btn primary block" data-act="create" disabled>Démarrer</button>
      <div class="list-label">Personnes</div>
      <div data-list>${loading()}</div>
    </div>`.s;
  const renderPicked = () => {
    $('[data-picked]', el).innerHTML = [...picked.values()].map((u) => html`<button class="chip on" data-act="unpick" data-id="${u.id}">${u.display_name} ✕</button>`.s).join('');
    $('[data-group]', el).hidden = picked.size < 2;
    const b = $('[data-act=create]', el);
    b.disabled = !picked.size;
    b.textContent = picked.size > 1 ? `Créer le groupe (${picked.size + 1})` : 'Démarrer';
  };
  let rows = [];
  const run = async (q) => {
    // par défaut : les gens que je suis
    rows = q ? await api(`/users/search?q=${encodeURIComponent(q)}`) : await api(`/users/${state.me.id}/follows?type=following`);
    if (!q && !rows.length) rows = await api('/users/search?q=');
    $('[data-list]', el).innerHTML = rows.map((u) => html`<button class="user-row pick ${picked.has(u.id) ? 'sel' : ''}" data-act="pick" data-id="${u.id}">
      ${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span><span class="tick">${icon('check')}</span></button>`.s).join('') || '<p class="muted small">Personne trouvé.</p>';
  };
  await run('');
  $('[data-q]', el).addEventListener('input', debounce((e) => run(e.target.value.trim()), 200));
  delegate(el, {
    back: () => history.back(),
    pick: (b) => {
      const u = rows.find((r) => r.id === +b.dataset.id);
      if (picked.has(u.id)) picked.delete(u.id); else picked.set(u.id, u);
      b.classList.toggle('sel'); renderPicked();
    },
    unpick: (b) => { picked.delete(+b.dataset.id); renderPicked(); run($('[data-q]', el).value.trim()); },
    create: async () => {
      try {
        const c = await api('/conversations', { method: 'POST', body: { user_ids: [...picked.keys()], name: picked.size > 1 ? $('[data-name]', el).value : '' } });
        go(`#/chat/${c.id}`, true);
      } catch (e) { toastError(e); }
    }
  });
}

// ================= CONVERSATION =================
export async function chatView(el, { go, params }) {
  const id = +params[0];
  let conv;
  try { conv = await api(`/conversations/${id}`); } catch (e) { el.innerHTML = html`${topbar('Discussion', { back: true })}${emptyState('Discussion introuvable', e.message)}`.s; delegate(el, { back: () => history.back() }); return; }
  let messages = await api(`/conversations/${id}/messages`);
  let hasMore = messages.length === 50;

  el.classList.add('chat-page');
  el.innerHTML = html`
    <header class="topbar">
      <button class="icon-btn" data-act="back" aria-label="Retour">${icon('back')}</button>
      <a class="chat-title grow" href="${conv.is_group ? '#' : `#/u/${conv.other && conv.other.id}`}" data-act="${conv.is_group ? 'info' : ''}">${convAvatar(conv)}<span><b>${conv.name}</b><small data-typing>${conv.is_group ? `${conv.members.length} membres` : '@' + (conv.other ? conv.other.username : '')}</small></span></a>
      <button class="icon-btn" data-act="menu" aria-label="Options">${icon('more')}</button>
    </header>
    <div class="messages" data-msgs></div>
    <form class="composer" data-form>
      <button type="button" class="icon-btn" data-act="attach" aria-label="Partager une séance">${icon('muscle')}</button>
      <textarea class="input" rows="1" maxlength="2000" placeholder="Message…" data-input></textarea>
      <button class="icon-btn accent" aria-label="Envoyer">${icon('send')}</button>
    </form>`.s;
  const box = $('[data-msgs]', el);
  const input = $('[data-input]', el);

  const bubble = (m, prev) => {
    const mine = m.user_id === state.me.id;
    const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
    const grouped = !newDay && prev && prev.user_id === m.user_id && m.created_at - prev.created_at < 5 * 60000;
    return html`${newDay ? html`<div class="day-sep">${cap(fmtDate(m.created_at, { weekday: 'long', day: 'numeric', month: 'long' }))}</div>` : ''}
      <div class="msg ${mine ? 'mine' : ''} ${grouped ? 'grouped' : ''}" data-mid="${m.id}">
        ${!mine && conv.is_group && !grouped ? html`<small class="msg-author">${m.display_name}</small>` : ''}
        ${m.workout_id ? html`<a class="msg-workout" href="#/w/${m.workout_id}">🏋️ <span><b>${m.workout_title || 'Séance'}</b><small>Voir la séance ›</small></span></a>` : ''}
        ${m.body ? html`<p class="bubble">${m.body}</p>` : ''}
        <small class="msg-time">${fmtTime(m.created_at)}</small>
      </div>`;
  };
  const render = (keepScroll = false) => {
    const before = box.scrollHeight - box.scrollTop;
    box.innerHTML = html`${hasMore ? html`<button class="btn ghost sm center-btn" data-act="older">Messages plus anciens</button>` : ''}
      ${messages.length ? messages.map((m, i) => bubble(m, messages[i - 1])) : html`<p class="muted small center pad">Dites bonjour 👋</p>`}`.s;
    if (keepScroll) box.scrollTop = box.scrollHeight - before;
    else box.scrollTop = box.scrollHeight;
  };
  render();
  api(`/conversations/${id}/read`, { method: 'POST' }).then(() => bus.emit('badges-refresh')).catch(() => {});

  const send = async (body, workout_id = null) => {
    if (!body.trim() && !workout_id) return;
    try {
      const m = await api(`/conversations/${id}/messages`, { method: 'POST', body: { body, workout_id } });
      if (!messages.some((x) => x.id === m.id)) { messages.push(m); render(); }
    } catch (e) { toastError(e); }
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
  let lastTyping = 0;
  input.addEventListener('input', () => {
    input.style.height = ''; input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    if (Date.now() - lastTyping > 2500) { lastTyping = Date.now(); api(`/conversations/${id}/typing`, { method: 'POST' }).catch(() => {}); }
  });

  let typingTimer;
  const offs = [
    bus.on('rt:message', ({ message: m }) => {
      if (m.conversation_id !== id || messages.some((x) => x.id === m.id)) return;
      const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
      messages.push(m);
      render(!atBottom);
      if (document.visibilityState === 'visible') api(`/conversations/${id}/read`, { method: 'POST' }).then(() => bus.emit('badges-refresh')).catch(() => {});
    }),
    bus.on('rt:typing', (t) => {
      if (t.conversation_id !== id) return;
      const s = $('[data-typing]', el);
      s.textContent = `${t.display_name} écrit…`; s.classList.add('accent-text');
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => { s.textContent = conv.is_group ? `${conv.members.length} membres` : '@' + (conv.other ? conv.other.username : ''); s.classList.remove('accent-text'); }, 3500);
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
      const mine = await api(`/users/${state.me.id}/workouts`);
      if (!mine.length) { toast('Tu n’as pas encore de séance à partager'); return; }
      const v = await actionSheet('Partager une de tes séances', mine.slice(0, 10).map((w) => ({ label: `${w.title} · ${timeAgo(w.started_at)}`, value: w.id })));
      if (v) send('', v);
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
  return () => { offs.forEach((f) => f()); el.classList.remove('chat-page'); clearTimeout(typingTimer); };
}

function membersSheet(conv) {
  sheet('Membres', html`<div>${conv.members.map((u) => html`<a class="user-row" href="#/u/${u.id}" data-act="close">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}</small></span></a>`)}</div>`);
}

// ================= PARTAGER UNE SÉANCE =================
export async function shareWorkout(workoutId) {
  let convs = [];
  try { convs = await api('/conversations'); } catch (e) { toastError(e); return; }
  const url = `${location.origin}/#/w/${workoutId}`;
  sheet('Partager la séance', html`<div class="stack">
    ${navigator.share ? html`<button class="btn block" data-act="native">${icon('share')} Partager hors de l’app</button>` : html`<button class="btn block" data-act="copy">${icon('copy')} Copier le lien</button>`}
    <div class="list-label">Envoyer dans une discussion</div>
    ${convs.length ? convs.map((c) => html`<button class="user-row pick" data-act="send" data-id="${c.id}">${convAvatar(c)}<span class="grow"><b>${c.name}</b></span>${icon('send')}</button>`)
      : html`<p class="muted small">Aucune discussion. <a href="#/chat/new" data-act="close">En créer une</a></p>`}
  </div>`, (el, close) => {
    delegate(el, {
      native: async () => { try { await navigator.share({ title: 'Ma séance sur Fonte', url }); close(); } catch { /* annulé */ } },
      copy: async () => { try { await navigator.clipboard.writeText(url); toast('Lien copié'); close(); } catch { toast(url); } },
      send: async (b) => {
        b.disabled = true;
        try { await api(`/conversations/${b.dataset.id}/messages`, { method: 'POST', body: { body: '', workout_id: workoutId } }); toast('Séance envoyée'); close(); }
        catch (e) { toastError(e); b.disabled = false; }
      }
    });
  });
}
