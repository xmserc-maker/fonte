import { html, $, delegate, icon, avatar, store } from './util.js';
import { api, state, setToken, loadMe } from './api.js';
import { topbar, toast, toastError, confirmBox, promptBox } from './ui.js';
import { exportCsv } from './views-progress.js';

// ================= CONNEXION / INSCRIPTION =================
export function authView(el, { onLogin }) {
  let mode = 'register';
  const render = () => {
    el.innerHTML = html`<div class="auth">
      <div class="auth-hero">
        <div class="logo-mark">${icon('dumbbell')}</div>
        <h1 class="logo-word xl">FONTE</h1>
        <p>Note tes séances en quelques tapotements, suis tes progrès et partage-les avec ta team.</p>
      </div>
      <div class="seg"><button class="${mode === 'register' ? 'on' : ''}" data-act="mode" data-m="register">Créer un compte</button>
        <button class="${mode === 'login' ? 'on' : ''}" data-act="mode" data-m="login">Se connecter</button></div>
      <form class="stack" data-form>
        ${mode === 'register' ? html`<label class="field"><span>Prénom</span><input class="input" name="display_name" autocomplete="given-name" maxlength="40" required></label>` : ''}
        <label class="field"><span>Nom d'utilisateur</span><input class="input" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="24" required placeholder="ex. leo_squat">
          ${mode === 'register' ? html`<small class="hint">3 caractères minimum. Les espaces et accents sont convertis automatiquement.</small>` : ''}</label>
        <label class="field"><span>Mot de passe</span><input class="input" name="password" type="password" autocomplete="${mode === 'register' ? 'new-password' : 'current-password'}" minlength="${mode === 'register' ? 8 : 1}" required></label>
        <p class="form-error" data-err hidden></p>
        <button class="btn primary block lg">${mode === 'register' ? 'C’est parti' : 'Se connecter'}</button>
      </form>
    </div>`.s;
    // Pseudo nettoyé pendant la frappe : « Léo Squat » → « leo_squat »
    const userInput = $('[name=username]', el);
    if (mode === 'register') {
      userInput.addEventListener('input', () => {
        const clean = userInput.value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
          .replace(/[\s-]+/g, '_').replace(/[^a-z0-9_.]/g, '').slice(0, 24);
        if (clean !== userInput.value) userInput.value = clean;
      });
    }
    $('[data-form]', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      const btn = $('button.primary', e.target);
      btn.disabled = true;
      try {
        const r = await api(mode === 'register' ? '/auth/register' : '/auth/login', { method: 'POST', body });
        setToken(r.token);
        await onLogin(mode === 'register');
      } catch (err) {
        const p = $('[data-err]', el); p.textContent = err.message; p.hidden = false;
        btn.disabled = false;
      }
    });
  };
  render();
  delegate(el, { mode: (b) => { mode = b.dataset.m; render(); } });
}

// ================= RÉGLAGES =================
export function settingsView(el, { go, logout }) {
  const u = state.me;
  let color = u.color;
  el.innerHTML = html`${topbar('Réglages', { back: true })}
    <div class="page stack">
      <form class="card stack" data-profile>
        <h3>Profil</h3>
        <div class="row gap center-y"><span data-av>${avatar({ ...u, color }, 'lg')}</span>
          <div class="colors">${[0, 1, 2, 3, 4, 5, 6, 7].map((c) => html`<button type="button" class="swatch c${c} ${c === color ? 'on' : ''}" data-act="color" data-c="${c}" aria-label="Couleur ${c + 1}"></button>`)}</div></div>
        <label class="field"><span>Prénom</span><input class="input" name="display_name" value="${u.display_name}" maxlength="40" required></label>
        <label class="field"><span>Bio</span><textarea class="input" name="bio" rows="2" maxlength="200" placeholder="Objectif, salle, discipline…">${u.bio}</textarea></label>
        <h3>Entraînement</h3>
        <label class="field"><span>Objectif de séances par semaine</span><select class="input" name="weekly_goal">${[1, 2, 3, 4, 5, 6, 7].map((n) => html`<option ${n === u.weekly_goal ? 'selected' : ''}>${n}</option>`)}</select></label>
        <label class="field"><span>Repos par défaut entre les séries</span><select class="input" name="default_rest">${[0, 30, 45, 60, 90, 120, 150, 180, 240].map((s) => html`<option value="${s}" ${s === u.default_rest ? 'selected' : ''}>${s ? (s < 60 ? s + ' s' : `${Math.floor(s / 60)} min${s % 60 ? ' ' + (s % 60) : ''}`) : 'Désactivé'}</option>`)}</select></label>
        <button class="btn primary">Enregistrer</button>
      </form>

      <div class="card stack">
        <h3>Installer l’app sur ton téléphone</h3>
        <p class="small muted"><b>iPhone :</b> dans Safari, touche ${icon('share', 'xs')} Partager puis « Sur l’écran d’accueil ».<br>
        <b>Android :</b> dans Chrome, menu ⋮ puis « Installer l’application ».</p>
        <button class="btn" data-act="install" hidden>Installer maintenant</button>
      </div>

      <div class="card stack">
        <h3>Données</h3>
        <a class="btn ghost" href="#/progress?tab=body">${icon('scale')} Suivi du poids</a>
        <a class="btn ghost" href="#/tools">${icon('tool')} Outils (1RM, disques)</a>
        <button class="btn ghost" data-act="export">${icon('download')} Exporter mes séances (CSV)</button>
      </div>

      <div class="card stack">
        <h3>Compte</h3>
        <p class="small muted">Connecté en tant que @${u.username}</p>
        <button class="btn ghost" data-act="password">${icon('lock')} Changer de mot de passe</button>
        <button class="btn ghost" data-act="logout">${icon('logout')} Se déconnecter</button>
        <button class="btn ghost danger-text" data-act="delete">${icon('trash')} Supprimer mon compte</button>
      </div>
      <p class="muted small center">Fonte · v1.0</p>
    </div>`.s;

  if (window.__installPrompt) $('[data-act=install]', el).hidden = false;

  $('[data-profile]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    body.color = color;
    try { await api('/me', { method: 'PATCH', body }); await loadMe(); toast('Profil enregistré'); } catch (err) { toastError(err); }
  });

  delegate(el, {
    back: () => history.back(),
    color: (b) => {
      color = +b.dataset.c;
      el.querySelectorAll('.swatch').forEach((s) => s.classList.toggle('on', s === b));
      $('[data-av]', el).innerHTML = avatar({ ...u, color }, 'lg').s;
    },
    install: async () => { const p = window.__installPrompt; if (p) { p.prompt(); window.__installPrompt = null; } },
    export: exportCsv,
    password: async () => {
      const current = await promptBox('Mot de passe actuel', { type: 'password' });
      if (current === null) return;
      const pw = await promptBox('Nouveau mot de passe (8 caractères min.)', { type: 'password' });
      if (pw === null) return;
      try { const r = await api('/me/password', { method: 'POST', body: { current, password: pw } }); setToken(r.token); toast('Mot de passe changé. Tes autres appareils sont déconnectés.'); }
      catch (err) { toastError(err); }
    },
    logout: async () => { if (await confirmBox('Se déconnecter ?', { ok: 'Déconnexion' })) logout(); },
    delete: async () => {
      if (!(await confirmBox('Supprimer définitivement ton compte, tes séances, messages et abonnements ? Action irréversible.', { ok: 'Continuer', danger: true }))) return;
      const pw = await promptBox('Confirme avec ton mot de passe', { type: 'password', ok: 'Supprimer mon compte' });
      if (pw === null) return;
      try { await api('/me', { method: 'DELETE', body: { password: pw } }); store.del('active'); toast('Compte supprimé'); logout(true); }
      catch (err) { toastError(err); }
    }
  });
}
