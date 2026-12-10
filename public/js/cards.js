import { html, icon, avatar, timeAgo, fmtDuration, fmtVolume, fmtSet, bestSet, VIS_LABEL, FEELINGS, plural } from './util.js';
import { api, state } from './api.js';
import { toast, toastError } from './ui.js';
import { exThumb } from './exinfo.js';

// Carte de séance pour le fil et les profils
export function workoutCard(w, { full = false } = {}) {
  const shown = full ? w.exercises : w.exercises.slice(0, 4);
  const muscles = [...new Set(w.exercises.map((e) => e.muscle))].slice(0, 4);
  return html`<article class="card wcard" data-wid="${w.id}">
    <header class="wcard-head">
      <a href="#/u/${w.user.id}" class="wcard-user">${avatar(w.user)}<span><b>${w.user.display_name}</b>
        <small>${timeAgo(w.started_at)}${w.visibility !== 'public' ? html` · ${icon(w.visibility === 'private' ? 'lock' : 'users', 'xs')} ${VIS_LABEL[w.visibility]}` : ''}</small></span></a>
      ${w.feeling ? html`<span class="feel-badge" title="Ressenti">${FEELINGS[w.feeling - 1]}</span>` : ''}
    </header>
    <a href="#/w/${w.id}" class="wcard-body">
      <h3>${w.title}</h3>
      ${w.notes ? html`<p class="wcard-notes ${full ? '' : 'clamp'}">${w.notes}</p>` : ''}
      <div class="wstats">
        <div><small>Durée</small><b>${fmtDuration(w.duration_s)}</b></div>
        <div><small>Volume</small><b>${fmtVolume(w.volume)}</b></div>
        <div><small>Séries</small><b>${w.sets_count}</b></div>
        ${w.prs.length ? html`<div class="gold"><small>Records</small><b>🏆 ${w.prs.length}</b></div>` : ''}
      </div>
      ${muscles.length ? html`<div class="tags">${muscles.map((m) => html`<span class="tag">${m}</span>`)}</div>` : ''}
      <ul class="wex">${shown.map((e) => {
        const b = bestSet(e.sets, e.type);
        const pr = w.prs.find((p) => p.exercise_id === e.exercise_id);
        return html`<li>${exThumb(e, 'xs')}<span class="wex-n">${e.sets.filter((s) => s.kind !== 'W').length}×</span><span class="grow">${e.superset ? '⇄ ' : ''}${e.name}</span>
          <span class="wex-best">${pr ? '🏆 ' : ''}${fmtSet(b, e.type)}</span></li>`;
      })}
      ${!full && w.exercises.length > 4 ? html`<li class="muted">+ ${plural(w.exercises.length - 4, 'autre exercice', 'autres exercices')}</li>` : ''}</ul>
    </a>
    <footer class="wcard-foot">
      <button class="react ${w.liked ? 'on' : ''}" data-act="like" data-id="${w.id}" aria-pressed="${w.liked}" aria-label="Respect"><i class="flex-emoji">💪</i><span>${w.likes || ''}</span></button>
      <a class="react" href="#/w/${w.id}#comments">${icon('comment')}<span>${w.comments || ''}</span></a>
      <button class="react" data-act="share" data-id="${w.id}" aria-label="Partager">${icon('share')}</button>
    </footer>
  </article>`;
}

// Gestion commune des boutons « respect » sur une liste de cartes
export async function toggleLike(btn) {
  btn.disabled = true;
  try {
    const r = await api(`/workouts/${btn.dataset.id}/like`, { method: 'POST' });
    btn.classList.toggle('on', r.liked);
    btn.setAttribute('aria-pressed', r.liked);
    btn.querySelector('span').textContent = r.likes || '';
    if (r.liked) { btn.classList.add('pop'); setTimeout(() => btn.classList.remove('pop'), 400); if (navigator.vibrate) navigator.vibrate(15); }
  } catch (e) { toastError(e); }
  btn.disabled = false;
}

export const userRow = (u, { action = true } = {}) => html`<div class="user-row">
  <a href="#/u/${u.id}" class="grow row">${avatar(u)}<span class="grow"><b>${u.display_name}</b><small>@${u.username}${u.bio ? ' · ' + u.bio : ''}</small></span></a>
  ${action && state.me && u.id !== state.me.id ? html`<span class="row-actions">${u.friend !== undefined ? friendBtn(u.id, u.friend) : ''}
    <button class="btn sm ${u.following ? 'ghost' : ''}" data-act="follow" data-id="${u.id}">${u.following ? 'Abonné' : 'Suivre'}</button></span>` : ''}
</div>`;

export async function toggleFollow(btn) {
  btn.disabled = true;
  try {
    const r = await api(`/users/${btn.dataset.id}/follow`, { method: 'POST' });
    btn.classList.toggle('ghost', r.following);
    btn.textContent = r.following ? 'Abonné' : 'Suivre';
  } catch (e) { toastError(e); }
  btn.disabled = false;
}

// ---------- Amis ----------
const FRIEND_LABEL = { none: '+ Ami', sent: 'Demande envoyée', received: 'Accepter', friends: '✓ Amis' };
export const friendBtn = (id, status = 'none', size = 'sm') => html`<button class="btn ${size} ${status === 'none' || status === 'received' ? 'primary' : 'ghost'} friend-btn" data-act="friend" data-id="${id}" data-status="${status}">${FRIEND_LABEL[status] || FRIEND_LABEL.none}</button>`;

export async function friendAction(btn, { confirmRemove } = {}) {
  const id = btn.dataset.id, st = btn.dataset.status;
  btn.disabled = true;
  try {
    let r;
    if (st === 'friends' || st === 'sent') {
      if (confirmRemove && !(await confirmRemove(st))) { btn.disabled = false; return st; }
      r = await api(`/friends/${id}`, { method: 'DELETE' });
    } else r = await api(`/friends/${id}`, { method: 'POST' });
    btn.dataset.status = r.friend;
    btn.textContent = FRIEND_LABEL[r.friend];
    btn.classList.toggle('primary', r.friend === 'none' || r.friend === 'received');
    btn.classList.toggle('ghost', !(r.friend === 'none' || r.friend === 'received'));
    if (r.friend === 'friends') toast('Vous êtes amis 🤝');
    if (r.friend === 'sent') toast('Demande d’ami envoyée');
    btn.disabled = false;
    return r.friend;
  } catch (e) { toastError(e); btn.disabled = false; return st; }
}
