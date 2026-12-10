import { html, $, delegate, icon, avatar, timeAgo, fmtDuration, fmtVolume, fmtNum, fmtSet, fmtSeconds, KIND_LABEL, FEELINGS, VIS_LABEL, plural, debounce, fmtDate, store } from './util.js';
import { api, state, bus, outbox } from './api.js';
import { topbar, loading, emptyState, toast, toastError, confirmBox, actionSheet, sheet } from './ui.js';
import { workoutCard, toggleLike, userRow, toggleFollow, friendBtn, friendAction } from './cards.js';
import { barChart, heatmap, ring } from './charts.js';
import { active, editWorkout, prLabel } from './workout.js';
import { shareWorkout, startBattle } from './views-chat.js';
import { exThumb } from './exinfo.js';

// ================= FIL D'ACTUALITÉ =================
export async function feedView(el, { go }) {
  let mode = store.get('feedMode', 'following');
  let items = [], end = false, busy = false;
  const badge = (n) => (n ? html`<span class="dot-badge">${n > 9 ? '9+' : n}</span>` : html``);
  let notifCount = 0;

  const shell = () => {
    el.innerHTML = html`
      ${topbar(html`<span class="logo-word">FONTE</span>`, { actions: html`
        <a class="icon-btn" href="#/leaderboard" aria-label="Classement">${icon('trophy')}</a>
        <a class="icon-btn" href="#/search" aria-label="Trouver des athlètes">${icon('search')}</a>
        <a class="icon-btn rel" href="#/notifications" aria-label="Notifications">${icon('bell')}<span data-nbadge>${badge(notifCount)}</span></a>` })}
      <div class="tabs"><button class="tab ${mode === 'following' ? 'on' : ''}" data-act="mode" data-m="following">Abonnements</button>
        <button class="tab ${mode === 'discover' ? 'on' : ''}" data-act="mode" data-m="discover">Découvrir</button></div>
      <div class="page">
        <div data-banner></div>
        <div data-week></div>
        <div data-list>${loading()}</div>
        <div data-more></div>
      </div>`.s;
  };
  shell();

  const banner = () => {
    const a = active.get();
    const pending = outbox.list().length;
    $('[data-banner]', el).innerHTML = html`
      ${a ? html`<a class="resume" href="#/log">${icon('play')}<span class="grow"><b>Séance en cours</b><small>${a.title}</small></span><span class="btn sm primary">Reprendre</span></a>` : ''}
      ${pending ? html`<div class="card small warn-card">${plural(pending, 'séance')} en attente d'envoi (hors-ligne). <button class="link" data-act="retry">Réessayer</button></div>` : ''}`.s;
  };
  banner();

  // Encart « ma semaine » en haut du fil
  api('/stats').then((s) => {
    const goal = state.me.weekly_goal;
    $('[data-week]', el).innerHTML = html`<div class="card week-card">
      ${ring(s.this_week, goal, 'cette sem.')}
      <div class="grow">
        <b>${s.this_week >= goal ? 'Objectif de la semaine atteint 🔥' : s.this_week ? `Encore ${goal - s.this_week} séance${goal - s.this_week > 1 ? 's' : ''} pour ton objectif` : 'Pas encore de séance cette semaine'}</b>
        <small class="muted">${s.streak ? html`${icon('fire', 'xs')} ${plural(s.streak, 'semaine')} d'affilée` : 'Lance une séance pour démarrer ta série'}</small>
        <small class="muted">${fmtVolume(s.weeks[s.weeks.length - 1].volume)} soulevés cette semaine</small>
      </div></div>`.s;
  }).catch(() => {});

  const renderList = () => {
    const list = $('[data-list]', el);
    if (!items.length) {
      list.innerHTML = mode === 'following'
        ? emptyState('Ton fil est vide', 'Suis d’autres athlètes pour voir leurs séances ici, ou publie la tienne.', html`<div class="row gap center"><a class="btn primary" href="#/start">Commencer une séance</a><a class="btn" href="#/search">Trouver des athlètes</a></div>`).s
        : emptyState('Rien pour le moment', 'Aucune séance publique.').s;
      return;
    }
    list.innerHTML = items.map((w) => workoutCard(w).s).join('');
    $('[data-more]', el).innerHTML = end ? '<p class="end-note">Tu es à jour 💪</p>' : html`<button class="btn ghost block" data-act="more">Voir plus</button>`.s;
  };

  const load = async (reset = false) => {
    if (busy) return;
    busy = true;
    try {
      const before = !reset && items.length ? items[items.length - 1].started_at : '';
      const page = await api(`/feed?mode=${mode}${before ? `&before=${before}` : ''}`);
      items = reset ? page : items.concat(page);
      end = page.length < 15;
      renderList();
    } catch (e) {
      $('[data-list]', el).innerHTML = emptyState('Impossible de charger le fil', e.message).s;
    }
    busy = false;
  };
  await load(true);

  // chargement infini
  const io = new IntersectionObserver((entries) => { if (entries[0].isIntersecting && !end && items.length) load(); }, { rootMargin: '400px' });
  io.observe($('[data-more]', el));

  delegate(el, {
    mode: (b) => {
      mode = b.dataset.m; store.set('feedMode', mode);
      el.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t === b));
      items = []; $('[data-list]', el).innerHTML = loading().s; load(true);
    },
    like: toggleLike,
    share: (b) => shareWorkout(+b.dataset.id),
    more: () => load(),
    retry: async () => { const n = await outbox.flush(); banner(); if (n) load(true); }
  });

  const offs = [
    bus.on('badges', (b) => { notifCount = b.notifications; const s = $('[data-nbadge]', el); if (s) s.innerHTML = badge(notifCount).s; }),
    bus.on('outbox-sent', () => { banner(); load(true); })
  ];
  api('/me').then((r) => bus.emit('badges', { notifications: r.unread_notifications, messages: r.unread_messages })).catch(() => {});
  return () => { io.disconnect(); offs.forEach((f) => f()); };
}

// ================= DÉTAIL D'UNE SÉANCE =================
export async function workoutView(el, { go, params }) {
  el.innerHTML = html`${topbar('Séance', { back: true })}${loading()}`.s;
  let w;
  try { w = await api(`/workouts/${params[0]}`); } catch (e) { el.innerHTML = html`${topbar('Séance', { back: true })}${emptyState('Séance introuvable', e.message)}`.s; delegate(el, { back: () => history.back() }); return; }
  const mine = w.user_id === state.me.id;

  const render = () => {
    el.innerHTML = html`
      ${topbar(w.title, { back: true, actions: html`<button class="icon-btn" data-act="menu" aria-label="Options">${icon('more')}</button>` })}
      <div class="page stack">
        ${workoutCard(w, { full: true })}
        ${w.prs.length ? html`<div class="card pr-card"><h3>🏆 Records battus</h3><ul class="pr-list">${w.prs.map((p) => html`<li><a href="#/exercise/${p.exercise_id}"><b>${p.name}</b></a><span>${prLabel(p)}</span></li>`)}</ul></div>` : ''}
        <div class="card"><div class="meta-row"><span>${icon('calendar', 'xs')} ${fmtDate(w.started_at)} · ${new Date(w.started_at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>
          ${w.feeling ? html`<span>Ressenti ${FEELINGS[w.feeling - 1]}</span>` : ''}<span>${VIS_LABEL[w.visibility]}</span></div></div>
        ${w.exercises.map((e) => html`<section class="card ex-detail">
          <a class="row" href="#/exercise/${e.exercise_id}${mine ? '' : `?user=${w.user_id}`}">${exThumb(e)}<b class="grow">${e.superset ? '⇄ ' : ''}${e.name}</b><small class="muted">${e.muscle} ›</small></a>
          ${e.notes ? html`<p class="ex-note">${e.notes}</p>` : ''}
          <table class="sets-table"><thead><tr><th>Série</th><th>${e.type === 'time' ? 'Durée' : 'Charge × reps'}</th><th>1RM est.</th></tr></thead><tbody>
          ${(() => { let n = 0; return e.sets.map((s) => { if (s.kind !== 'W') n++; return html`<tr class="${s.kind === 'W' ? 'muted' : ''}">
            <td><span class="set-kind sm k${s.kind}">${s.kind === 'N' ? n : KIND_LABEL[s.kind]}</span></td>
            <td>${e.type === 'time' ? fmtSeconds(s.seconds) + (s.weight ? ` · +${fmtNum(s.weight)} kg` : '') : fmtSet(s, e.type)}${s.rpe ? html` <small class="muted">RPE ${s.rpe}</small>` : ''}</td>
            <td class="muted">${e.type === 'weight' && s.kind !== 'W' && s.weight ? fmtNum(s.reps === 1 ? s.weight : s.weight * (1 + Math.min(s.reps, 15) / 30)) + ' kg' : ''}</td></tr>`; }); })()}
          </tbody></table></section>`)}
        ${w.likers.length ? html`<div class="card"><h3 class="small-title">${icon('muscle', 'xs')} ${plural(w.likers.length, 'respect')}</h3><div class="likers">${w.likers.map((u) => html`<a href="#/u/${u.id}" title="${u.display_name}">${avatar(u, 'sm')}</a>`)}</div></div>` : ''}
        <section class="card" id="comments"><h3 class="small-title">Commentaires</h3>
          <div class="comments">${w.comment_list.length ? w.comment_list.map((c) => html`<div class="comment">
            <a href="#/u/${c.user_id}">${avatar(c, 'sm')}</a>
            <div class="grow"><div><b>${c.display_name}</b> <small class="muted">${timeAgo(c.created_at)}</small></div><p>${c.body}</p></div>
            ${c.user_id === state.me.id || mine ? html`<button class="icon-btn sm" data-act="delc" data-id="${c.id}" aria-label="Supprimer">${icon('x')}</button>` : ''}</div>`)
            : html`<p class="muted small">Sois le premier à encourager ${mine ? '' : w.user.display_name} !</p>`}</div>
          <form class="comment-form" data-cform><input class="input" name="body" maxlength="500" placeholder="Écris un commentaire…" autocomplete="off" required>
          <button class="icon-btn accent" aria-label="Envoyer">${icon('send')}</button></form>
        </section>
      </div>`.s;
    $('[data-cform]', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = e.target.body;
      try {
        const c = await api(`/workouts/${w.id}/comments`, { method: 'POST', body: { body: input.value } });
        w.comment_list.push(c); w.comments++; render();
        $('[data-cform] input', el).focus();
      } catch (err) { toastError(err); }
    });
    if (location.hash.endsWith('#comments')) setTimeout(() => $('#comments', el)?.scrollIntoView({ behavior: 'smooth' }), 50);
  };
  render();

  delegate(el, {
    back: () => history.back(),
    like: async (b) => { await toggleLike(b); },
    share: () => shareWorkout(w.id),
    delc: async (b) => {
      if (!(await confirmBox('Supprimer ce commentaire ?', { ok: 'Supprimer', danger: true }))) return;
      await api(`/comments/${b.dataset.id}`, { method: 'DELETE' });
      w.comment_list = w.comment_list.filter((c) => c.id !== +b.dataset.id); w.comments--; render();
    },
    menu: async () => {
      const v = await actionSheet(w.title, mine ? [
        { label: 'Modifier la séance', value: 'edit', icon: 'edit' },
        { label: 'Enregistrer comme séance type', value: 'routine', icon: 'copy' },
        { label: 'Refaire cette séance', value: 'redo', icon: 'play' },
        { label: 'Partager dans une discussion', value: 'share', icon: 'share' },
        { label: 'Supprimer', value: 'del', icon: 'trash', danger: true }
      ] : [
        { label: 'Copier dans mes séances types', value: 'routine', icon: 'copy' },
        { label: 'Partager dans une discussion', value: 'share', icon: 'share' },
        { label: `Voir le profil de ${w.user.display_name}`, value: 'profile', icon: 'user' }
      ]);
      if (v === 'edit') {
        if (active.get() && !(await confirmBox('Une séance est déjà en cours. La remplacer par la modification de celle-ci ?', { ok: 'Remplacer', danger: true }))) return;
        editWorkout(w); go('#/log');
      }
      if (v === 'redo') {
        if (active.get()) { toast('Termine d’abord ta séance en cours', 'err'); return; }
        const { startWorkout } = await import('./workout.js');
        startWorkout({ routine: { name: w.title, exercises: w.exercises.map((e) => ({ exercise_id: e.exercise_id, sets: e.sets })) } });
        go('#/log');
      }
      if (v === 'routine') { try { await api(`/workouts/${w.id}/copy-routine`, { method: 'POST', body: {} }); toast('Ajoutée à tes séances types'); } catch (e) { toastError(e); } }
      if (v === 'share') shareWorkout(w.id);
      if (v === 'profile') go(`#/u/${w.user_id}`);
      if (v === 'del' && await confirmBox('Supprimer définitivement cette séance ?', { ok: 'Supprimer', danger: true })) {
        await api(`/workouts/${w.id}`, { method: 'DELETE' }); toast('Séance supprimée'); go('#/', true);
      }
    }
  });
}

// ================= PROFIL =================
export async function profileView(el, { go, params }) {
  const uid = params[0] || state.me.id;
  const mine = uid === state.me.id;
  el.innerHTML = html`${topbar('Profil', { back: !mine })}${loading()}`.s;
  let p;
  try { p = await api(`/users/${uid}`); } catch (e) { el.innerHTML = html`${topbar('Profil', { back: true })}${emptyState('Profil introuvable', e.message)}`.s; return; }
  let workouts = [], end = false;
  const s = p.stats;

  el.innerHTML = html`
    ${topbar(mine ? 'Mon profil' : p.user.display_name, { back: !mine, actions: mine ? html`<a class="icon-btn" href="#/settings" aria-label="Réglages">${icon('gear')}</a>` : '' })}
    <div class="page stack">
      <div class="profile-head">
        ${avatar(p.user, 'xl')}
        <div class="grow"><h2>${p.user.display_name}</h2><p class="muted">@${p.user.username}${p.follows_me ? ' · te suit' : ''}</p></div>
      </div>
      ${p.user.bio ? html`<p>${p.user.bio}</p>` : ''}
      <div class="counts">
        <div><b>${s.totals.workouts}</b><small>Séances</small></div>
        <a href="#/u/${uid}/followers"><b>${p.followers}</b><small>Abonnés</small></a>
        <a href="#/u/${uid}/following"><b>${p.following}</b><small>Abonnements</small></a>
        <div><b>${p.friends}</b><small>Amis</small></div>
      </div>
      ${mine ? html`<div class="row gap"><a class="btn grow" href="#/settings">${icon('edit')} Modifier le profil</a><a class="btn grow" href="#/progress">${icon('chart')} Mes progrès</a></div>`
        : html`<div class="row gap">${friendBtn(uid, p.friend, 'grow')}
            <button class="btn grow ${p.is_following ? 'ghost' : ''}" data-act="follow" data-id="${uid}">${p.is_following ? 'Abonné' : 'Suivre'}</button></div>
          ${p.friend === 'friends' ? html`<div class="row gap"><button class="btn grow" data-act="dm">${icon('chat')} Message</button>
            <button class="btn grow battle-btn" data-act="battle">⚔️ Défier</button></div>` : ''}`}
      <div class="stat-grid">
        <div class="card"><small>Volume total</small><b>${fmtVolume(s.totals.volume)}</b></div>
        <div class="card"><small>Temps sous la barre</small><b>${fmtDuration(s.totals.duration)}</b></div>
        <div class="card"><small>Série en cours</small><b>${icon('fire', 'xs')} ${plural(s.streak, 'sem.', 'sem.')}</b></div>
        <div class="card"><small>Cette semaine</small><b>${s.this_week} / ${p.user.weekly_goal}</b></div>
      </div>
      <div class="card"><h3 class="small-title">Volume par semaine</h3>${barChart(s.weeks.map((wk, i) => ({ label: i % 3 === 2 || i === 11 ? new Date(wk.start).toLocaleDateString('fr-FR', { day: 'numeric', month: 'numeric' }) : '', value: wk.volume, highlight: i === 11 })), { fmt: (v) => fmtVolume(v) })}</div>
      <div class="card"><h3 class="small-title">Régularité</h3>${heatmap(s.days)}</div>
      <div class="section-head"><h2>Séances</h2></div>
      <div data-list>${loading()}</div><div data-more></div>
    </div>`.s;

  const loadMore = async () => {
    const before = workouts.length ? workouts[workouts.length - 1].started_at : '';
    const page = await api(`/users/${uid}/workouts${before ? `?before=${before}` : ''}`);
    workouts = workouts.concat(page);
    end = page.length < 20;
    $('[data-list]', el).innerHTML = workouts.length ? workouts.map((w) => workoutCard(w).s).join('') : emptyState('Aucune séance visible', mine ? 'Ta première séance apparaîtra ici.' : 'Rien de public pour le moment.').s;
    $('[data-more]', el).innerHTML = end ? '' : html`<button class="btn ghost block" data-act="more">Voir plus</button>`.s;
  };
  await loadMore();

  delegate(el, {
    back: () => history.back(),
    follow: async (b) => { await toggleFollow(b); },
    friend: async (b) => {
      const st = await friendAction(b, { confirmRemove: (s) => confirmBox(s === 'friends' ? `Retirer ${p.user.display_name} de tes amis ?` : 'Annuler la demande d’ami ?', { ok: 'Oui', danger: true }) });
      if ((st === 'friends') !== (p.friend === 'friends')) go(location.hash, true);
      p.friend = st;
    },
    battle: () => startBattle(uid),
    dm: async () => {
      try { const c = await api('/conversations', { method: 'POST', body: { user_ids: [uid] } }); go(`#/chat/${c.id}`); } catch (e) { toastError(e); }
    },
    like: toggleLike,
    share: (b) => shareWorkout(+b.dataset.id),
    more: loadMore
  });
}

export async function followsView(el, { params }) {
  const [uid, type] = params;
  el.innerHTML = html`${topbar(type === 'following' ? 'Abonnements' : 'Abonnés', { back: true })}<div class="page" data-list>${loading()}</div>`.s;
  const rows = await api(`/users/${uid}/follows?type=${type}`);
  $('[data-list]', el).innerHTML = rows.length ? rows.map((u) => userRow(u).s).join('') : emptyState('Personne pour l’instant', '').s;
  delegate(el, { back: () => history.back(), follow: toggleFollow, friend: (b) => friendAction(b) });
}

// ================= RECHERCHE D'ATHLÈTES =================
export async function searchView(el) {
  el.innerHTML = html`${topbar('Trouver des athlètes', { back: true })}
    <div class="page stack">
      <div class="search-box">${icon('search')}<input class="input" type="search" placeholder="Nom ou @pseudo" data-q autocomplete="off" autofocus></div>
      <div class="list-label" data-label>Suggestions</div>
      <div data-list>${loading()}</div>
    </div>`.s;
  const run = async (q) => {
    const rows = await api(`/users/search?q=${encodeURIComponent(q)}`);
    $('[data-label]', el).textContent = q ? 'Résultats' : 'Athlètes actifs à suivre';
    $('[data-list]', el).innerHTML = rows.length ? rows.map((u) => userRow(u).s).join('') : '<p class="muted small">Aucun résultat.</p>';
  };
  run('');
  $('[data-q]', el).addEventListener('input', debounce((e) => run(e.target.value.trim()), 200));
  delegate(el, { back: () => history.back(), follow: toggleFollow, friend: (b) => friendAction(b) });
}

// ================= NOTIFICATIONS =================
export async function notificationsView(el) {
  el.innerHTML = html`${topbar('Notifications', { back: true })}<div class="page" data-list>${loading()}</div>`.s;
  const rows = await api('/notifications');
  const text = (n) => ({
    like: html`a donné du respect 💪 à <b>${n.workout_title || 'ta séance'}</b>`,
    comment: html`a commenté <b>${n.workout_title || 'ta séance'}</b> : « ${n.body} »`,
    reply: html`a aussi commenté <b>${n.workout_title || 'une séance'}</b> : « ${n.body} »`,
    follow: html`s'est abonné·e à toi`,
    friend_request: html`veut t’ajouter en ami 🤝`,
    friend_accept: html`a accepté ta demande d’ami 🤝`,
    battle: html`te lance un défi ⚔️ avec <b>${n.workout_title || 'sa séance'}</b>`,
    battle_answer: html`a relevé ton défi ⚔️ : découvre le résultat !`
  }[n.type] || '');
  const link = (n) => (n.battle_id ? `#/battle/${n.battle_id}` : n.type.startsWith('friend') ? '#/friends' : n.workout_id ? `#/w/${n.workout_id}${n.type !== 'like' ? '#comments' : ''}` : `#/u/${n.actor_id}`);
  $('[data-list]', el).innerHTML = rows.length ? rows.map((n) => html`<a class="notif ${n.read ? '' : 'unread'}" href="${link(n)}">
    ${avatar(n)}<span class="grow"><b>${n.display_name}</b> ${text(n)}<small>${timeAgo(n.created_at)}</small></span></a>`.s).join('')
    : emptyState('Aucune notification', 'Les respects, commentaires et nouveaux abonnés apparaîtront ici.').s;
  await api('/notifications/read', { method: 'POST' }).catch(() => {});
  bus.emit('badges-refresh');
  delegate(el, { back: () => history.back() });
}

// ================= CLASSEMENT =================
export async function leaderboardView(el) {
  let period = 'week', metric = 'volume';
  el.innerHTML = html`${topbar('Classement', { back: true })}
    <div class="page stack">
      <div class="seg"><button class="on" data-act="period" data-v="week">Cette semaine</button><button data-act="period" data-v="month">Ce mois-ci</button></div>
      <div class="chips"><button class="chip on" data-act="metric" data-v="volume">Volume</button><button class="chip" data-act="metric" data-v="count">Séances</button><button class="chip" data-act="metric" data-v="duration">Temps</button></div>
      <div data-list>${loading()}</div>
      <p class="muted small">Entre toi et les athlètes que tu suis. Les séances privées ne comptent pas.</p>
    </div>`.s;
  const load = async () => {
    const r = await api(`/leaderboard?period=${period}&metric=${metric}`);
    const val = (u) => (metric === 'volume' ? fmtVolume(u.volume) : metric === 'count' ? plural(u.count, 'séance') : fmtDuration(u.duration));
    $('[data-list]', el).innerHTML = r.rows.length > 1 ? html`<ol class="board">${r.rows.map((u, i) => html`<li class="${u.id === state.me.id ? 'me' : ''}">
      <span class="rank r${i + 1}">${i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
      <a href="#/u/${u.id}" class="row grow">${avatar(u, 'sm')}<b class="grow">${u.display_name}</b></a><span class="board-val">${val(u)}</span></li>`)}</ol>`.s
      : emptyState('Tu es seul en lice', 'Suis d’autres athlètes pour te mesurer à eux.', html`<a class="btn primary" href="#/search">Trouver des athlètes</a>`).s;
  };
  await load();
  delegate(el, {
    back: () => history.back(),
    period: (b) => { period = b.dataset.v; el.querySelectorAll('[data-act=period]').forEach((x) => x.classList.toggle('on', x === b)); load(); },
    metric: (b) => { metric = b.dataset.v; el.querySelectorAll('[data-act=metric]').forEach((x) => x.classList.toggle('on', x === b)); load(); }
  });
}

