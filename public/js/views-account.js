import { html, $, delegate, icon, avatar, store } from './util.js';
import { api, state, loadMe, parseImportFile, bus } from './api.js';
import { initBackend, backend, mode as backendMode } from './backend.js';
import { topbar, toast, toastError, confirmBox, promptBox, sheet } from './ui.js';
import { fmtVolume, fmtDate } from './util.js';
import { exportCsv } from './views-progress.js';

// ================= CONNEXION / INSCRIPTION =================
export function authView(el, { onLogin }) {
  let view = 'register';
  const render = () => {
    el.innerHTML = html`<div class="auth">
      <div class="auth-hero">
        <div class="logo-mark">${icon('dumbbell')}</div>
        <h1 class="logo-word xl">FONTE</h1>
        <p>Note tes séances en quelques tapotements, suis tes progrès et défie tes potes.</p>
      </div>
      ${view === 'forgot' ? '' : html`<div class="seg"><button class="${view === 'register' ? 'on' : ''}" data-act="mode" data-m="register">Créer un compte</button>
        <button class="${view === 'login' ? 'on' : ''}" data-act="mode" data-m="login">Se connecter</button></div>`}
      <form class="stack" data-form>
        ${view === 'forgot' ? html`<h3>Mot de passe oublié</h3><p class="muted small">Indique ton e-mail : tu recevras un lien pour en choisir un nouveau.</p>` : ''}
        ${view === 'register' ? html`<label class="field"><span>Prénom</span><input class="input" name="display_name" autocomplete="given-name" maxlength="40" required></label>
        <label class="field"><span>Nom d'utilisateur</span><input class="input" name="username" autocapitalize="none" spellcheck="false" maxlength="24" minlength="3" required placeholder="ex. leo_squat">
          <small class="hint">Visible par les autres. Les espaces et accents sont convertis automatiquement.</small></label>` : ''}
        <label class="field"><span>E-mail</span><input class="input" name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" maxlength="120" required></label>
        ${view !== 'forgot' ? html`<label class="field"><span>Mot de passe</span><input class="input" name="password" type="password" autocomplete="${view === 'register' ? 'new-password' : 'current-password'}" minlength="${view === 'register' ? 8 : 1}" required>
          ${view === 'register' ? html`<small class="hint">8 caractères minimum.</small>` : ''}</label>` : ''}
        <p class="form-error" data-err hidden></p>
        <p class="form-ok" data-ok hidden></p>
        <button class="btn primary block lg">${view === 'register' ? 'C’est parti' : view === 'login' ? 'Se connecter' : 'Recevoir le lien'}</button>
        ${view === 'login' ? html`<button type="button" class="link center-btn" data-act="mode" data-m="forgot">Mot de passe oublié ?</button>` : ''}
        ${view === 'forgot' ? html`<button type="button" class="link center-btn" data-act="mode" data-m="login">Retour à la connexion</button>` : ''}
      </form>
      ${backendMode === 'local' ? html`<p class="muted small center">Mode local (essais) : les comptes et séances restent dans ce navigateur.</p>` : ''}
    </div>`.s;
    // Pseudo nettoyé pendant la frappe : « Léo Squat » → « leo_squat »
    const userInput = $('[name=username]', el);
    if (userInput) {
      userInput.addEventListener('input', () => {
        const clean = userInput.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
          .replace(/[\s-]+/g, '_').replace(/[^a-z0-9_.]/g, '').slice(0, 24);
        if (clean !== userInput.value) userInput.value = clean;
      });
    }
    $('[data-form]', el).addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target));
      const btn = $('button.primary', e.target);
      const err = $('[data-err]', el), ok = $('[data-ok]', el);
      err.hidden = true; ok.hidden = true;
      btn.disabled = true;
      try {
        await initBackend();
        if (view === 'forgot') {
          await backend.resetPassword(body.email.trim());
          ok.textContent = 'Si un compte existe avec cet e-mail, un lien vient d’être envoyé.'; ok.hidden = false;
        } else if (view === 'register') {
          if (body.username.length < 3) throw new Error('Nom d’utilisateur : 3 caractères minimum');
          const r = await backend.signUp({ email: body.email.trim(), password: body.password, username: body.username, display_name: body.display_name.trim() });
          if (r.needsConfirmation) {
            ok.textContent = 'Compte créé ! Ouvre le lien reçu par e-mail pour l’activer, puis connecte-toi.'; ok.hidden = false;
            view = 'login';
          } else await onLogin(true);
        } else {
          await backend.signIn(body.email.trim(), body.password);
          await onLogin(false);
        }
      } catch (ex) {
        err.textContent = ex.message; err.hidden = false;
      }
      btn.disabled = false;
    });
  };
  render();
  delegate(el, { mode: (b) => { view = b.dataset.m; render(); } });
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
        <h3>Notifications</h3>
        <p class="small muted">Être prévenu quand le repos est terminé, même si l’app est en arrière-plan.</p>
        <button class="btn ghost" data-act="notif" data-notif>${'Notification' in window && Notification.permission === 'granted' ? '✓ Notifications activées' : 'Activer les notifications'}</button>
      </div>

      <form class="card stack" data-import>
        <h3>Importer des données</h3>
        <p class="small muted">Séances (<b>Strong</b>, <b>Hevy</b>, export Fonte, carnet converti) ou <b>analyses corporelles Visbody</b> : fichier CSV ou <b>.fonte.json</b>. Les exercices sont reconnus automatiquement ; un aperçu s’affiche avant l’import, et une séance déjà présente n’est jamais importée deux fois.</p>
        <input class="input" type="file" name="file" accept=".csv,.json,text/csv,application/json" required>
        <div class="row gap">
          <label class="field grow"><span>Unité (Strong)</span><select class="input" name="unit"><option value="kg">kg</option><option value="lb">livres (lb)</option></select></label>
          <label class="field grow"><span>Visibilité</span><select class="input" name="visibility"><option value="private">Moi uniquement</option><option value="followers">Abonnés et amis</option><option value="public">Tout le monde</option></select></label>
        </div>
        <button class="btn">${icon('download')} Voir l’aperçu</button>
        <p class="small" data-import-result></p>
      </form>

      <div class="card stack">
        <h3>Données</h3>
        <a class="btn ghost" href="#/progress?tab=body">${icon('scale')} Suivi du poids</a>
        <a class="btn ghost" href="#/tools">${icon('tool')} Outils (1RM, disques)</a>
        <button class="btn ghost" data-act="export">${icon('download')} Exporter mes séances (CSV)</button>
      </div>

      <div class="card stack">
        <h3>Compte</h3>
        <p class="small muted">Connecté en tant que @${u.username}${backend.email() ? ` (${backend.email()})` : ''}</p>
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

  $('[data-import]', el).addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const file = f.get('file');
    const out = $('[data-import-result]', el);
    if (!file || !file.size) return;
    if (file.size > 14 * 1024 * 1024) { out.textContent = 'Fichier trop gros (14 Mo max).'; return; }
    let parsed;
    try { parsed = parseImportFile(await file.text(), f.get('unit')); } catch (err) { out.textContent = err.message; return; }
    if (!parsed.workouts.length && !parsed.routines.length && !parsed.bodyScans.length) { out.textContent = 'Aucune séance trouvée dans ce fichier.'; return; }
    out.textContent = '';
    importPreview(parsed, f.get('visibility'));
  });

  delegate(el, {
    back: () => history.back(),
    notif: async (b) => {
      if (!('Notification' in window)) { toast('Ton navigateur ne gère pas les notifications. Sur iPhone, installe d’abord l’app sur l’écran d’accueil.'); return; }
      const p = await Notification.requestPermission();
      b.textContent = p === 'granted' ? '✓ Notifications activées' : 'Notifications refusées (à changer dans les réglages du téléphone)';
    },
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
      try { await api('/me/password', { method: 'POST', body: { current, password: pw } }); toast('Mot de passe changé'); }
      catch (err) { toastError(err); }
    },
    logout: async () => { if (await confirmBox('Se déconnecter ?', { ok: 'Déconnexion' })) logout(); },
    delete: async () => {
      if (!(await confirmBox('Supprimer définitivement ton compte, tes séances, messages et abonnements ? Action irréversible.', { ok: 'Continuer', danger: true }))) return;
      const pw = await promptBox('Confirme avec ton mot de passe', { type: 'password', ok: 'Supprimer mon compte' });
      if (pw === null) return;
      try { await api('/me', { method: 'DELETE', body: { password: pw } }); store.del('active'); toast('Compte supprimé'); logout(); }
      catch (err) { toastError(err); }
    }
  });
}

// Aperçu avant import : rien n'est envoyé tant que l'utilisateur n'a pas confirmé
// Choisir un fichier (CSV ou .fonte.json) puis afficher l'aperçu, utilisable depuis n'importe quel écran
export function pickImportFile(visibility = 'private') {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.csv,.json,text/csv,application/json';
  input.addEventListener('change', async () => {
    const file = input.files && input.files[0];
    if (!file) return;
    try {
      const parsed = parseImportFile(await file.text());
      if (!parsed.workouts.length && !parsed.routines.length && !parsed.bodyScans.length) { toast('Aucune donnée trouvée dans ce fichier', 'err'); return; }
      importPreview(parsed, visibility);
    } catch (err) { toastError(err); }
  });
  input.click();
}

export function importPreview(parsed, visibility) {
  const ws = parsed.workouts;
  const sets = ws.reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.length, 0), 0);
  const vol = ws.reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.reduce((k, s) => k + (s.kind !== 'W' ? s.weight * s.reps : 0), 0), 0), 0);
  const names = [...new Set(ws.flatMap((w) => w.exercises.map((e) => e.name)))];
  const fmt = (t) => fmtDate(t, { day: 'numeric', month: 'short', year: 'numeric' });
  const scans = parsed.bodyScans || [];
  const sv = (sc, k, unit) => (sc.metrics && sc.metrics[k] ? `${String(sc.metrics[k].v).replace('.', ',')} ${unit}` : '–');
  sheet('Aperçu de l’import', html`<div class="stack">
    ${ws.length ? html`<div class="sum-grid">
      <div><small>Séances</small><b>${ws.length}</b></div>
      <div><small>Séries</small><b>${sets}</b></div>
      <div><small>Volume</small><b>${fmtVolume(vol)}</b></div>
    </div>
    <p class="small">Du <b>${fmt(ws[0].started_at)}</b> au <b>${fmt(ws[ws.length - 1].started_at)}</b> · format ${parsed.format}</p>` : ''}
    ${parsed.routines.length ? html`<p class="small">Séances types ajoutées : <b>${parsed.routines.map((r) => r.name).join(', ')}</b></p>` : ''}
    ${scans.length ? html`<div class="list-label">${scans.length} analyse${scans.length > 1 ? 's' : ''} corporelle${scans.length > 1 ? 's' : ''} (${scans[0].source || 'Visbody'}) → Progrès › Corps</div>
      <div class="import-list">${scans.map((sc) => html`<div class="hist-row"><span class="grow"><b>${fmt(new Date(sc.date + 'T12:00:00').getTime())}</b>
        <small>Poids ${sv(sc, 'WT', 'kg')} · Muscle ${sv(sc, 'SM', 'kg')} · Graisse ${sv(sc, 'PBF', '%')}${sc.score ? ` · Score ${sc.score}` : ''}</small></span></div>`)}</div>` : ''}
    ${names.length ? html`<p class="small muted">${names.length} exercices : ${names.join(', ')}</p>` : ''}
    <div class="import-list">${ws.slice().reverse().slice(0, 40).map((w) => html`<div class="hist-row"><span class="grow"><b>${w.title}</b>
      <small>${fmt(w.started_at)} · ${w.exercises.map((e) => `${e.name} ${e.sets.map((s) => s.reps).join('/')}`).join(' · ')}</small></span></div>`)}
      ${ws.length > 40 ? html`<p class="muted small center">… et ${ws.length - 40} autres</p>` : ''}</div>
    <button class="btn primary block lg" data-act="go">Importer${ws.length ? ` ${ws.length} séance${ws.length > 1 ? 's' : ''}` : ''}${parsed.bodyScans.length ? `${ws.length ? ' et' : ''} ${parsed.bodyScans.length} analyse${parsed.bodyScans.length > 1 ? 's' : ''}` : ''}</button>
    <p class="small" data-res></p>
  </div>`, (el, close) => {
    delegate(el, { go: async (b) => {
      b.disabled = true; b.textContent = 'Import en cours…';
      try {
        const r = await api('/import', { method: 'POST', body: { parsed, visibility } });
        const s = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;
        const parts = [r.imported && `${s(r.imported, 'séance')} importée${r.imported > 1 ? 's' : ''}`, r.scans && `${s(r.scans, 'analyse')} corporelle${r.scans > 1 ? 's' : ''}`,
          r.routines && `${s(r.routines, 'séance')} type${r.routines > 1 ? 's' : ''}`, r.created && `${s(r.created, 'exercice')} créé${r.created > 1 ? 's' : ''}`, r.skipped && `${s(r.skipped, 'séance')} déjà présente${r.skipped > 1 ? 's' : ''}`].filter(Boolean);
        toast(`✓ ${parts[0] || 'Rien de nouveau'}`);
        $('[data-res]', el).textContent = `✓ ${parts.join(', ') || 'Rien de nouveau à importer'}.`;
        b.textContent = 'Terminé'; bus.emit('badges-refresh');
        setTimeout(() => { close(); location.hash = parsed.workouts.length ? '#/progress?tab=history' : '#/progress?tab=body'; }, 1500);
      } catch (err) { $('[data-res]', el).textContent = err.message; b.disabled = false; b.textContent = 'Réessayer'; }
    } });
  }, { full: true });
}
