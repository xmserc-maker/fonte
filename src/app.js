import express from 'express';
import { join } from 'node:path';
import { tx } from './db.js';
import { hashPassword, verifyPassword, createSession, userFromToken, deleteSession, rateLimiter } from './auth.js';
import { MUSCLES, EQUIPMENT, PROGRAMS } from './exercises.js';
import { importCsv } from './importer.js';

const DAY = 86400000;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => { throw new HttpError(400, msg); };
const notFound = (msg = 'Introuvable') => { throw new HttpError(404, msg); };
const forbidden = (msg = 'Accès refusé') => { throw new HttpError(403, msg); };

// ---- validation ----
const str = (v, max, { required = false, name = 'champ' } = {}) => {
  const s = typeof v === 'string' ? v.trim() : '';
  if (required && !s) bad(`${name} requis`);
  if (s.length > max) bad(`${name} trop long (max ${max})`);
  return s;
};
const num = (v, min, max, def = 0) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
};
const int = (v, min, max, def = 0) => Math.round(num(v, min, max, def));
const idParam = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) notFound();
  return n;
};
const placeholders = (arr) => arr.map(() => '?').join(',');

export const est1rm = (weight, reps) => {
  if (!weight || !reps) return 0;
  if (reps === 1) return weight;
  return weight * (1 + Math.min(reps, 15) / 30);
};

// Lundi 00:00 (heure du serveur) de la semaine contenant t
export function weekStart(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  const day = (d.getDay() + 6) % 7;
  return d.getTime() - day * DAY;
}

const publicUser = (u) => u && ({ id: u.id, username: u.username, display_name: u.display_name, color: u.color, bio: u.bio });

export function createApp(db, { hub, staticDir, rateLimit = true } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; " +
      "font-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  const jsonSmall = express.json({ limit: '1mb' }), jsonLarge = express.json({ limit: '15mb' });
  app.use((req, res, next) => (req.path === '/api/import' ? jsonLarge : jsonSmall)(req, res, next));

  const authLimit = rateLimit ? rateLimiter({ windowMs: 10 * 60 * 1000, max: 30 }) : () => true;
  // par compte (pas par IP : toute une salle de sport peut partager la même IP wifi)
  const writeLimit = rateLimit ? rateLimiter({ windowMs: 60 * 1000, max: 240 }) : () => true;

  const notify = (userId, actorId, type, workoutId = null, body = '') => {
    if (userId === actorId) return;
    // pas de doublon de « respect » sur la même séance
    if (type === 'like' && db.prepare('SELECT 1 FROM notifications WHERE user_id=? AND actor_id=? AND type=? AND workout_id=?').get(userId, actorId, type, workoutId)) return;
    db.prepare('INSERT INTO notifications (user_id, actor_id, type, workout_id, body, created_at) VALUES (?,?,?,?,?,?)')
      .run(userId, actorId, type, workoutId, body.slice(0, 140), Date.now());
    hub?.send(userId, { type: 'notification' });
  };

  // ---------- AUTH ----------
  const api = express.Router();

  api.use((req, res, next) => {
    const h = req.headers.authorization || '';
    req.token = h.startsWith('Bearer ') ? h.slice(7) : null;
    req.user = userFromToken(db, req.token);
    if (req.method !== 'GET' && !writeLimit(req.user ? `u${req.user.id}` : `ip${req.ip}`)) return res.status(429).json({ error: 'Trop de requêtes, ralentis un peu.' });
    next();
  });

  const needAuth = (req, res, next) => (req.user ? next() : res.status(401).json({ error: 'Non connecté' }));

  api.post('/auth/register', (req, res) => {
    if (!authLimit(`auth:${req.ip}`)) return res.status(429).json({ error: 'Trop de tentatives, réessaie plus tard.' });
    const username = str(req.body.username, 24, { required: true, name: "Nom d'utilisateur" }).toLowerCase();
    if (!/^[a-z0-9_.]{3,24}$/.test(username)) bad("Nom d'utilisateur : 3 à 24 caractères (lettres, chiffres, _ ou .)");
    const display_name = str(req.body.display_name, 40, { required: true, name: 'Prénom' });
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    if (password.length < 8 || password.length > 200) bad('Mot de passe : 8 caractères minimum');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) bad("Ce nom d'utilisateur est déjà pris");
    const r = db.prepare('INSERT INTO users (username, display_name, password_hash, color, created_at) VALUES (?,?,?,?,?)')
      .run(username, display_name, hashPassword(password), Math.floor(Math.random() * 8), Date.now());
    const token = createSession(db, Number(r.lastInsertRowid));
    res.json({ token });
  });

  api.post('/auth/login', (req, res) => {
    if (!authLimit(`auth:${req.ip}`)) return res.status(429).json({ error: 'Trop de tentatives, réessaie plus tard.' });
    const username = str(req.body.username, 60).toLowerCase();
    const password = typeof req.body.password === 'string' ? req.body.password.slice(0, 200) : '';
    const u = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!u || !verifyPassword(password, u.password_hash)) return res.status(401).json({ error: 'Identifiants incorrects' });
    res.json({ token: createSession(db, u.id) });
  });

  api.post('/auth/logout', needAuth, (req, res) => {
    deleteSession(db, req.token);
    res.json({ ok: true });
  });

  // ---------- MOI ----------
  api.get('/me', needAuth, (req, res) => {
    const u = req.user;
    const unreadNotifs = db.prepare('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read=0').get(u.id).n;
    res.json({
      user: { ...publicUser(u), default_rest: u.default_rest, weekly_goal: u.weekly_goal, created_at: u.created_at },
      unread_notifications: unreadNotifs,
      unread_messages: unreadMessages(u.id),
      muscles: MUSCLES, equipment: EQUIPMENT
    });
  });

  api.patch('/me', needAuth, (req, res) => {
    const u = req.user;
    const b = req.body;
    const display_name = b.display_name !== undefined ? str(b.display_name, 40, { required: true, name: 'Prénom' }) : u.display_name;
    const bio = b.bio !== undefined ? str(b.bio, 200) : u.bio;
    const color = b.color !== undefined ? int(b.color, 0, 7) : u.color;
    const default_rest = b.default_rest !== undefined ? int(b.default_rest, 0, 900, 90) : u.default_rest;
    const weekly_goal = b.weekly_goal !== undefined ? int(b.weekly_goal, 1, 14, 3) : u.weekly_goal;
    db.prepare('UPDATE users SET display_name=?, bio=?, color=?, default_rest=?, weekly_goal=? WHERE id=?')
      .run(display_name, bio, color, default_rest, weekly_goal, u.id);
    res.json({ ok: true });
  });

  api.post('/me/password', needAuth, (req, res) => {
    if (!verifyPassword(String(req.body.current || ''), req.user.password_hash)) bad('Mot de passe actuel incorrect');
    const pw = String(req.body.password || '');
    if (pw.length < 8 || pw.length > 200) bad('Mot de passe : 8 caractères minimum');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), req.user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(req.user.id);
    res.json({ token: createSession(db, req.user.id) });
  });

  api.delete('/me', needAuth, (req, res) => {
    if (!verifyPassword(String(req.body.password || ''), req.user.password_hash)) bad('Mot de passe incorrect');
    tx(db, () => {
      // les messages envoyés restent liés à l'utilisateur → supprimés en cascade
      db.prepare('DELETE FROM users WHERE id=?').run(req.user.id);
    });
    res.json({ ok: true });
  });

  // ---------- EXERCICES ----------
  const exRow = (e) => e && ({ ...e, secondary: JSON.parse(e.secondary || '[]'), steps: JSON.parse(e.steps || '[]'), tips: JSON.parse(e.tips || '[]'), aliases: undefined });
  api.get('/exercises', needAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT e.*, (SELECT COUNT(*) FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
                    WHERE we.exercise_id = e.id AND w.user_id = ?) AS uses
      FROM exercises e WHERE e.owner_id IS NULL OR e.owner_id = ? ORDER BY e.name`).all(req.user.id, req.user.id);
    res.json(rows.map(exRow));
  });

  api.post('/exercises', needAuth, (req, res) => {
    const name = str(req.body.name, 60, { required: true, name: 'Nom' });
    const muscle = MUSCLES.includes(req.body.muscle) ? req.body.muscle : bad('Groupe musculaire invalide');
    const equipment = EQUIPMENT.includes(req.body.equipment) ? req.body.equipment : 'Autre';
    const type = ['weight', 'bodyweight', 'time'].includes(req.body.type) ? req.body.type : 'weight';
    const r = db.prepare('INSERT INTO exercises (name, muscle, equipment, type, owner_id) VALUES (?,?,?,?,?)')
      .run(name, muscle, equipment, type, req.user.id);
    res.json(exRow(db.prepare('SELECT *, 0 AS uses FROM exercises WHERE id=?').get(Number(r.lastInsertRowid))));
  });

  const exerciseVisible = (id, userId) => {
    const e = db.prepare('SELECT * FROM exercises WHERE id=?').get(id);
    if (!e || (e.owner_id && e.owner_id !== userId)) notFound('Exercice introuvable');
    return e;
  };

  // Dernière séance pour plusieurs exercices (colonne « précédent » du carnet)
  api.get('/exercises/last', needAuth, (req, res) => {
    const ids = String(req.query.ids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50);
    const out = {};
    const q = db.prepare(`
      SELECT we.id FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id
      WHERE we.exercise_id = ? AND w.user_id = ? ORDER BY w.started_at DESC LIMIT 1`);
    const qs = db.prepare('SELECT kind, weight, reps, seconds, rpe FROM sets WHERE we_id=? ORDER BY position');
    for (const id of ids) {
      const we = q.get(id, req.user.id);
      if (we) out[id] = qs.all(we.id);
    }
    res.json(out);
  });

  api.get('/exercises/:id/history', needAuth, (req, res) => {
    const e = exerciseVisible(idParam(req.params.id), req.user.id);
    const userId = req.query.user ? idParam(req.query.user) : req.user.id;
    if (userId !== req.user.id) canSeeUserWorkouts(userId, req.user.id) || forbidden();
    const rows = db.prepare(`
      SELECT w.id AS workout_id, w.started_at, w.title, s.kind, s.weight, s.reps, s.seconds, s.rpe
      FROM workout_exercises we JOIN workouts w ON w.id = we.workout_id JOIN sets s ON s.we_id = we.id
      WHERE we.exercise_id = ? AND w.user_id = ? ${userId !== req.user.id ? "AND w.visibility != 'private'" : ''}
      ORDER BY w.started_at DESC, we.position, s.position LIMIT 3000`).all(e.id, userId);
    const sessions = [];
    const byId = new Map();
    for (const r of rows) {
      let s = byId.get(r.workout_id);
      if (!s) {
        s = { workout_id: r.workout_id, started_at: r.started_at, title: r.title, sets: [], best_weight: 0, best_1rm: 0, volume: 0, best_reps: 0, best_seconds: 0 };
        byId.set(r.workout_id, s);
        sessions.push(s);
      }
      s.sets.push({ kind: r.kind, weight: r.weight, reps: r.reps, seconds: r.seconds, rpe: r.rpe });
      if (r.kind !== 'W') {
        s.best_weight = Math.max(s.best_weight, r.weight);
        s.best_1rm = Math.max(s.best_1rm, est1rm(r.weight, r.reps));
        s.volume += r.weight * r.reps;
        s.best_reps = Math.max(s.best_reps, r.reps);
        s.best_seconds = Math.max(s.best_seconds, r.seconds);
      }
    }
    const records = sessions.reduce((acc, s) => ({
      weight: Math.max(acc.weight, s.best_weight),
      e1rm: Math.max(acc.e1rm, s.best_1rm),
      volume: Math.max(acc.volume, s.volume),
      reps: Math.max(acc.reps, s.best_reps),
      seconds: Math.max(acc.seconds, s.best_seconds)
    }), { weight: 0, e1rm: 0, volume: 0, reps: 0, seconds: 0 });
    res.json({ exercise: exRow(e), sessions, records });
  });

  // ---------- SÉANCES ----------
  function computePrs(userId, startedAt, excludeId, exercises) {
    const prs = [];
    const prev = db.prepare(`
      SELECT MAX(s.weight) AS w, MAX(CASE WHEN s.reps = 1 THEN s.weight WHEN s.reps > 1 THEN s.weight * (1 + MIN(s.reps, 15) / 30.0) ELSE 0 END) AS e1, MAX(s.reps) AS r, MAX(s.seconds) AS sec, COUNT(*) AS n
      FROM sets s JOIN workout_exercises we ON we.id = s.we_id JOIN workouts w ON w.id = we.workout_id
      WHERE w.user_id = ? AND we.exercise_id = ? AND w.started_at < ? AND w.id != ? AND s.kind != 'W'`);
    for (const ex of exercises) {
      const work = ex.sets.filter((s) => s.kind !== 'W');
      if (!work.length) continue;
      const p = prev.get(userId, ex.exercise_id, startedAt, excludeId || 0);
      if (!p || !p.n) continue; // première fois : pas de record, juste une référence
      const info = db.prepare('SELECT name, type FROM exercises WHERE id=?').get(ex.exercise_id);
      if (info.type === 'time') {
        const best = Math.max(...work.map((s) => s.seconds));
        if (best > (p.sec || 0)) prs.push({ exercise_id: ex.exercise_id, name: info.name, kind: 'time', value: best });
        continue;
      }
      const bestW = Math.max(...work.map((s) => (s.reps > 0 ? s.weight : 0)));
      const best1 = Math.max(...work.map((s) => est1rm(s.weight, s.reps)));
      const bestR = Math.max(...work.map((s) => s.reps));
      if (info.type === 'bodyweight' && bestW === 0) {
        if (bestR > (p.r || 0)) prs.push({ exercise_id: ex.exercise_id, name: info.name, kind: 'reps', value: bestR });
        continue;
      }
      if (bestW > (p.w || 0)) prs.push({ exercise_id: ex.exercise_id, name: info.name, kind: 'weight', value: bestW });
      else if (best1 > (p.e1 || 0) + 0.01) prs.push({ exercise_id: ex.exercise_id, name: info.name, kind: '1rm', value: Math.round(best1 * 10) / 10 });
    }
    return prs;
  }

  function parseWorkout(body, userId) {
    const exercises = Array.isArray(body.exercises) ? body.exercises.slice(0, 40) : [];
    const clean = [];
    for (const ex of exercises) {
      const exercise_id = Number(ex.exercise_id);
      if (!Number.isInteger(exercise_id)) continue;
      exerciseVisible(exercise_id, userId);
      const sets = (Array.isArray(ex.sets) ? ex.sets.slice(0, 50) : []).map((s) => ({
        kind: ['N', 'W', 'D', 'F'].includes(s.kind) ? s.kind : 'N',
        weight: Math.round(num(s.weight, 0, 2000) * 100) / 100,
        reps: int(s.reps, 0, 1000),
        seconds: int(s.seconds, 0, 86400),
        rpe: s.rpe === null || s.rpe === undefined || s.rpe === '' ? null : num(s.rpe, 1, 10, null)
      })).filter((s) => s.reps > 0 || s.seconds > 0);
      const superset = ex.superset ? int(ex.superset, 1, 40, null) : null;
      if (sets.length) clean.push({ exercise_id, notes: str(ex.notes, 300), superset, sets });
    }
    if (!clean.length) bad('La séance ne contient aucune série validée');
    const started_at = int(body.started_at, 0, Date.now() + DAY, Date.now());
    return {
      title: str(body.title, 80) || 'Séance',
      notes: str(body.notes, 2000),
      started_at,
      duration_s: int(body.duration_s, 0, 86400),
      visibility: ['public', 'followers', 'private'].includes(body.visibility) ? body.visibility : 'public',
      feeling: body.feeling ? int(body.feeling, 1, 5) : null,
      client_id: typeof body.client_id === 'string' ? body.client_id.slice(0, 64) : null,
      exercises: clean
    };
  }

  function writeWorkoutContent(workoutId, exercises) {
    db.prepare('DELETE FROM workout_exercises WHERE workout_id=?').run(workoutId);
    const insWe = db.prepare('INSERT INTO workout_exercises (workout_id, exercise_id, position, notes, superset) VALUES (?,?,?,?,?)');
    const insSet = db.prepare('INSERT INTO sets (we_id, position, kind, weight, reps, seconds, rpe) VALUES (?,?,?,?,?,?,?)');
    let volume = 0, sets_count = 0;
    exercises.forEach((ex, i) => {
      const weId = Number(insWe.run(workoutId, ex.exercise_id, i, ex.notes, ex.superset ?? null).lastInsertRowid);
      ex.sets.forEach((s, j) => {
        insSet.run(weId, j, s.kind, s.weight, s.reps, s.seconds, s.rpe);
        if (s.kind !== 'W') { volume += s.weight * s.reps; sets_count++; }
      });
    });
    return { volume: Math.round(volume), sets_count };
  }

  api.post('/workouts', needAuth, (req, res) => {
    const w = parseWorkout(req.body, req.user.id);
    if (w.client_id) {
      const existing = db.prepare('SELECT id FROM workouts WHERE client_id=? AND user_id=?').get(w.client_id, req.user.id);
      if (existing) return res.json(loadWorkouts([existing.id], req.user.id)[0]); // renvoi idempotent (file hors-ligne)
    }
    const id = tx(db, () => insertWorkout(req.user.id, w));
    res.json(loadWorkouts([id], req.user.id)[0]);
  });

  // à appeler dans une transaction
  function insertWorkout(userId, w) {
    const prs = computePrs(userId, w.started_at, 0, w.exercises);
    const r = db.prepare(`INSERT INTO workouts (user_id, title, notes, started_at, duration_s, prs, visibility, feeling, client_id, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(userId, w.title, w.notes, w.started_at, w.duration_s, JSON.stringify(prs), w.visibility, w.feeling, w.client_id, Date.now());
    const wid = Number(r.lastInsertRowid);
    const { volume, sets_count } = writeWorkoutContent(wid, w.exercises);
    db.prepare('UPDATE workouts SET volume=?, sets_count=? WHERE id=?').run(volume, sets_count, wid);
    return wid;
  }

  api.put('/workouts/:id', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const own = db.prepare('SELECT * FROM workouts WHERE id=?').get(id);
    if (!own) notFound();
    if (own.user_id !== req.user.id) forbidden();
    const w = parseWorkout(req.body, req.user.id);
    tx(db, () => {
      const prs = computePrs(req.user.id, w.started_at, id, w.exercises);
      const { volume, sets_count } = writeWorkoutContent(id, w.exercises);
      db.prepare('UPDATE workouts SET title=?, notes=?, started_at=?, duration_s=?, prs=?, visibility=?, feeling=?, volume=?, sets_count=? WHERE id=?')
        .run(w.title, w.notes, w.started_at, w.duration_s, JSON.stringify(prs), w.visibility, w.feeling, volume, sets_count, id);
    });
    res.json(loadWorkouts([id], req.user.id)[0]);
  });

  api.delete('/workouts/:id', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const w = db.prepare('SELECT user_id FROM workouts WHERE id=?').get(id);
    if (!w) notFound();
    if (w.user_id !== req.user.id) forbidden();
    db.prepare('DELETE FROM workouts WHERE id=?').run(id);
    res.json({ ok: true });
  });

  const isFollowing = (follower, followee) => !!db.prepare('SELECT 1 FROM follows WHERE follower_id=? AND followee_id=?').get(follower, followee);
  const canSeeUserWorkouts = () => true; // profils publics ; la visibilité est gérée séance par séance
  const canSee = (w, viewerId) => w.user_id === viewerId || w.visibility === 'public' || (w.visibility === 'followers' && isFollowing(viewerId, w.user_id));

  // Charge des séances complètes (exercices, séries, auteur, réactions) dans l'ordre des ids
  function loadWorkouts(ids, viewerId) {
    if (!ids.length) return [];
    const ph = placeholders(ids);
    const ws = db.prepare(`SELECT w.*, u.username, u.display_name, u.color,
        (SELECT COUNT(*) FROM likes l WHERE l.workout_id = w.id) AS likes,
        (SELECT COUNT(*) FROM comments c WHERE c.workout_id = w.id) AS comments,
        EXISTS (SELECT 1 FROM likes l WHERE l.workout_id = w.id AND l.user_id = ?) AS liked
      FROM workouts w JOIN users u ON u.id = w.user_id WHERE w.id IN (${ph})`).all(viewerId, ...ids);
    const wes = db.prepare(`SELECT we.*, e.name, e.muscle, e.type, e.img FROM workout_exercises we JOIN exercises e ON e.id = we.exercise_id
      WHERE we.workout_id IN (${ph}) ORDER BY we.position`).all(...ids);
    const weIds = wes.map((x) => x.id);
    const sets = weIds.length ? db.prepare(`SELECT * FROM sets WHERE we_id IN (${placeholders(weIds)}) ORDER BY position`).all(...weIds) : [];
    const setsByWe = new Map();
    for (const s of sets) {
      if (!setsByWe.has(s.we_id)) setsByWe.set(s.we_id, []);
      setsByWe.get(s.we_id).push({ kind: s.kind, weight: s.weight, reps: s.reps, seconds: s.seconds, rpe: s.rpe });
    }
    const exByW = new Map();
    for (const we of wes) {
      if (!exByW.has(we.workout_id)) exByW.set(we.workout_id, []);
      exByW.get(we.workout_id).push({ exercise_id: we.exercise_id, name: we.name, muscle: we.muscle, type: we.type, img: we.img, notes: we.notes, superset: we.superset, sets: setsByWe.get(we.id) || [] });
    }
    const byId = new Map(ws.map((w) => [w.id, {
      id: w.id, title: w.title, notes: w.notes, started_at: w.started_at, duration_s: w.duration_s, volume: w.volume,
      sets_count: w.sets_count, prs: JSON.parse(w.prs), visibility: w.visibility, feeling: w.feeling,
      likes: w.likes, comments: w.comments, liked: !!w.liked, user_id: w.user_id,
      user: { id: w.user_id, username: w.username, display_name: w.display_name, color: w.color },
      exercises: exByW.get(w.id) || []
    }]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
  }

  api.get('/workouts/:id', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const w = db.prepare('SELECT * FROM workouts WHERE id=?').get(id);
    if (!w || !canSee(w, req.user.id)) notFound('Séance introuvable');
    const full = loadWorkouts([id], req.user.id)[0];
    full.comment_list = db.prepare(`SELECT c.id, c.body, c.created_at, u.id AS user_id, u.username, u.display_name, u.color
      FROM comments c JOIN users u ON u.id = c.user_id WHERE c.workout_id=? ORDER BY c.id`).all(id);
    full.likers = db.prepare(`SELECT u.id, u.username, u.display_name, u.color FROM likes l JOIN users u ON u.id = l.user_id
      WHERE l.workout_id=? ORDER BY l.created_at DESC LIMIT 50`).all(id);
    res.json(full);
  });

  // Fil : abonnements + moi (mode 'following') ou toutes les séances publiques ('discover')
  api.get('/feed', needAuth, (req, res) => {
    const before = int(req.query.before, 0, 9e15, 9e15);
    const me = req.user.id;
    const rows = req.query.mode === 'discover'
      ? db.prepare(`SELECT id FROM workouts WHERE visibility='public' AND started_at < ? ORDER BY started_at DESC LIMIT 15`).all(before)
      : db.prepare(`SELECT w.id FROM workouts w WHERE w.started_at < ? AND (
            w.user_id = ? OR (w.visibility != 'private' AND w.user_id IN (SELECT followee_id FROM follows WHERE follower_id = ?)))
          ORDER BY w.started_at DESC LIMIT 15`).all(before, me, me);
    res.json(loadWorkouts(rows.map((r) => r.id), me));
  });

  api.get('/users/:id/workouts', needAuth, (req, res) => {
    const uid = idParam(req.params.id);
    const before = int(req.query.before, 0, 9e15, 9e15);
    const me = req.user.id;
    const vis = uid === me ? '' : isFollowing(me, uid) ? "AND visibility != 'private'" : "AND visibility = 'public'";
    const rows = db.prepare(`SELECT id FROM workouts WHERE user_id=? AND started_at < ? ${vis} ORDER BY started_at DESC LIMIT 20`).all(uid, before);
    res.json(loadWorkouts(rows.map((r) => r.id), me));
  });

  api.post('/workouts/:id/like', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const w = db.prepare('SELECT * FROM workouts WHERE id=?').get(id);
    if (!w || !canSee(w, req.user.id)) notFound();
    const had = db.prepare('SELECT 1 FROM likes WHERE workout_id=? AND user_id=?').get(id, req.user.id);
    if (had) db.prepare('DELETE FROM likes WHERE workout_id=? AND user_id=?').run(id, req.user.id);
    else {
      db.prepare('INSERT INTO likes (workout_id, user_id, created_at) VALUES (?,?,?)').run(id, req.user.id, Date.now());
      notify(w.user_id, req.user.id, 'like', id);
    }
    res.json({ liked: !had, likes: db.prepare('SELECT COUNT(*) n FROM likes WHERE workout_id=?').get(id).n });
  });

  api.post('/workouts/:id/comments', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const w = db.prepare('SELECT * FROM workouts WHERE id=?').get(id);
    if (!w || !canSee(w, req.user.id)) notFound();
    const body = str(req.body.body, 500, { required: true, name: 'Commentaire' });
    const r = db.prepare('INSERT INTO comments (workout_id, user_id, body, created_at) VALUES (?,?,?,?)').run(id, req.user.id, body, Date.now());
    notify(w.user_id, req.user.id, 'comment', id, body);
    // les autres personnes ayant commenté sont aussi prévenues
    const others = db.prepare('SELECT DISTINCT user_id FROM comments WHERE workout_id=? AND user_id NOT IN (?, ?)').all(id, req.user.id, w.user_id);
    for (const o of others) notify(o.user_id, req.user.id, 'reply', id, body);
    const u = req.user;
    res.json({ id: Number(r.lastInsertRowid), body, created_at: Date.now(), user_id: u.id, username: u.username, display_name: u.display_name, color: u.color });
  });

  api.delete('/comments/:id', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const c = db.prepare('SELECT c.*, w.user_id AS owner FROM comments c JOIN workouts w ON w.id = c.workout_id WHERE c.id=?').get(id);
    if (!c) notFound();
    if (c.user_id !== req.user.id && c.owner !== req.user.id) forbidden();
    db.prepare('DELETE FROM comments WHERE id=?').run(id);
    res.json({ ok: true });
  });

  // ---------- ROUTINES ----------
  const parseRoutine = (b, userId) => {
    const name = str(b.name, 60, { required: true, name: 'Nom' });
    const exercises = (Array.isArray(b.exercises) ? b.exercises.slice(0, 40) : []).map((ex) => {
      const exercise_id = Number(ex.exercise_id);
      exerciseVisible(exercise_id, userId);
      return {
        exercise_id,
        rest: int(ex.rest, 0, 900, 90),
        notes: str(ex.notes, 300),
        superset: ex.superset ? int(ex.superset, 1, 40, null) : null,
        sets: (Array.isArray(ex.sets) ? ex.sets.slice(0, 30) : []).map((s) => ({
          kind: ['N', 'W', 'D', 'F'].includes(s.kind) ? s.kind : 'N',
          weight: num(s.weight, 0, 2000), reps: int(s.reps, 0, 1000), seconds: int(s.seconds, 0, 86400)
        }))
      };
    });
    if (!exercises.length) bad('Ajoute au moins un exercice');
    return { name, notes: str(b.notes, 1000), exercises };
  };

  api.get('/routines', needAuth, (req, res) => {
    const rows = db.prepare('SELECT * FROM routines WHERE user_id=? ORDER BY updated_at DESC').all(req.user.id);
    const names = new Map(db.prepare('SELECT id, name, muscle, type, img FROM exercises WHERE owner_id IS NULL OR owner_id=?').all(req.user.id).map((e) => [e.id, e]));
    res.json(rows.map((r) => {
      const data = JSON.parse(r.data);
      return { id: r.id, name: r.name, notes: r.notes, updated_at: r.updated_at,
        exercises: data.filter((ex) => names.has(ex.exercise_id)).map((ex) => {
          const e = names.get(ex.exercise_id);
          return { ...ex, name: e.name, muscle: e.muscle, type: e.type, img: e.img };
        }) };
    }));
  });

  api.post('/routines', needAuth, (req, res) => {
    const r = parseRoutine(req.body, req.user.id);
    const ins = db.prepare('INSERT INTO routines (user_id, name, notes, data, updated_at) VALUES (?,?,?,?,?)')
      .run(req.user.id, r.name, r.notes, JSON.stringify(r.exercises), Date.now());
    res.json({ id: Number(ins.lastInsertRowid) });
  });

  api.put('/routines/:id', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const own = db.prepare('SELECT user_id FROM routines WHERE id=?').get(id);
    if (!own || own.user_id !== req.user.id) notFound();
    const r = parseRoutine(req.body, req.user.id);
    db.prepare('UPDATE routines SET name=?, notes=?, data=?, updated_at=? WHERE id=?').run(r.name, r.notes, JSON.stringify(r.exercises), Date.now(), id);
    res.json({ id });
  });

  api.delete('/routines/:id', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    db.prepare('DELETE FROM routines WHERE id=? AND user_id=?').run(id, req.user.id);
    res.json({ ok: true });
  });

  // Copier la routine (ou séance) de quelqu'un d'autre
  api.post('/workouts/:id/copy-routine', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const w = db.prepare('SELECT * FROM workouts WHERE id=?').get(id);
    if (!w || !canSee(w, req.user.id)) notFound();
    const full = loadWorkouts([id], req.user.id)[0];
    const data = full.exercises.filter((ex) => {
      const e = db.prepare('SELECT owner_id FROM exercises WHERE id=?').get(ex.exercise_id);
      return !e.owner_id || e.owner_id === req.user.id;
    }).map((ex) => ({ exercise_id: ex.exercise_id, rest: req.user.default_rest, notes: '', superset: ex.superset || null, sets: ex.sets.map((s) => ({ kind: s.kind, weight: s.weight, reps: s.reps, seconds: s.seconds })) }));
    if (!data.length) bad('Rien à copier');
    const name = str(req.body?.name, 60) || (w.user_id === req.user.id ? full.title : `${full.title} (${full.user.display_name})`).slice(0, 60);
    const ins = db.prepare('INSERT INTO routines (user_id, name, notes, data, updated_at) VALUES (?,?,?,?,?)').run(req.user.id, name, '', JSON.stringify(data), Date.now());
    res.json({ id: Number(ins.lastInsertRowid) });
  });

  // ---------- STATS / RECORDS ----------
  function userStats(uid, viewerId) {
    const vis = uid === viewerId ? '' : "AND visibility != 'private'";
    const now = Date.now();
    const ws0 = weekStart(now);
    const weeks = [];
    for (let i = 11; i >= 0; i--) weeks.push({ start: ws0 - i * 7 * DAY, volume: 0, count: 0, duration: 0 });
    const recent = db.prepare(`SELECT started_at, volume, duration_s FROM workouts WHERE user_id=? AND started_at >= ? ${vis}`).all(uid, weeks[0].start);
    for (const w of recent) {
      const wk = weeks.find((x, i) => w.started_at >= x.start && (i === weeks.length - 1 || w.started_at < weeks[i + 1].start));
      if (wk) { wk.volume += w.volume; wk.count++; wk.duration += w.duration_s; }
    }
    const totals = db.prepare(`SELECT COUNT(*) AS workouts, COALESCE(SUM(volume),0) AS volume, COALESCE(SUM(duration_s),0) AS duration, COALESCE(SUM(sets_count),0) AS sets
      FROM workouts WHERE user_id=? ${vis}`).get(uid);
    const muscles = db.prepare(`SELECT e.muscle, COUNT(*) AS sets FROM sets s JOIN workout_exercises we ON we.id = s.we_id
      JOIN exercises e ON e.id = we.exercise_id JOIN workouts w ON w.id = we.workout_id
      WHERE w.user_id=? AND w.started_at >= ? AND s.kind != 'W' ${vis.replace('visibility', 'w.visibility')} GROUP BY e.muscle ORDER BY sets DESC`).all(uid, now - 30 * DAY);
    const days = db.prepare(`SELECT started_at FROM workouts WHERE user_id=? AND started_at >= ? ${vis}`).all(uid, now - 371 * DAY).map((r) => r.started_at);
    // série de semaines consécutives avec au moins une séance
    let streak = 0;
    const weeksWith = new Set(db.prepare(`SELECT started_at FROM workouts WHERE user_id=? ${vis}`).all(uid).map((r) => weekStart(r.started_at)));
    let cursor = ws0;
    if (!weeksWith.has(cursor)) cursor -= 7 * DAY; // la semaine en cours n'est pas encore « ratée »
    while (weeksWith.has(cursor)) { streak++; cursor -= 7 * DAY; }
    // Carte du corps : séries des 7 derniers jours (muscle principal = 1, secondaire = 0,5)
    const recentEx = db.prepare(`SELECT e.muscle, e.secondary, COUNT(*) AS n FROM sets s JOIN workout_exercises we ON we.id = s.we_id
      JOIN exercises e ON e.id = we.exercise_id JOIN workouts w ON w.id = we.workout_id
      WHERE w.user_id=? AND w.started_at >= ? AND s.kind != 'W' ${vis.replace('visibility', 'w.visibility')} GROUP BY e.id`).all(uid, now - 7 * DAY);
    const muscles7 = {};
    for (const r of recentEx) {
      muscles7[r.muscle] = (muscles7[r.muscle] || 0) + r.n;
      for (const m of JSON.parse(r.secondary || '[]')) muscles7[m] = (muscles7[m] || 0) + r.n / 2;
    }
    return { weeks, totals, muscles, muscles7, days, streak, this_week: weeks[weeks.length - 1].count };
  }

  api.get('/stats', needAuth, (req, res) => {
    const uid = req.query.user ? idParam(req.query.user) : req.user.id;
    res.json(userStats(uid, req.user.id));
  });

  api.get('/records', needAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT e.id, e.name, e.muscle, e.type, MAX(s.weight) AS max_weight,
             MAX(CASE WHEN s.reps = 1 THEN s.weight WHEN s.reps > 1 THEN s.weight * (1 + MIN(s.reps, 15) / 30.0) ELSE 0 END) AS e1rm,
             MAX(s.reps) AS max_reps, MAX(s.seconds) AS max_seconds,
             COUNT(DISTINCT w.id) AS sessions, MAX(w.started_at) AS last_at
      FROM sets s JOIN workout_exercises we ON we.id = s.we_id JOIN exercises e ON e.id = we.exercise_id JOIN workouts w ON w.id = we.workout_id
      WHERE w.user_id = ? AND s.kind != 'W' GROUP BY e.id ORDER BY sessions DESC, e.name`).all(req.user.id);
    res.json(rows);
  });

  api.get('/calendar', needAuth, (req, res) => {
    const from = int(req.query.from, 0, 9e15, 0);
    const to = int(req.query.to, 0, 9e15, 9e15);
    const rows = db.prepare(`SELECT id, title, started_at, duration_s, volume, sets_count FROM workouts WHERE user_id=? AND started_at BETWEEN ? AND ? ORDER BY started_at DESC`).all(req.user.id, from, to);
    res.json(rows);
  });

  // ---------- POIDS DE CORPS ----------
  api.get('/bodyweight', needAuth, (req, res) => {
    res.json(db.prepare('SELECT id, weight, date FROM bodyweights WHERE user_id=? ORDER BY date').all(req.user.id));
  });
  api.post('/bodyweight', needAuth, (req, res) => {
    const weight = num(req.body.weight, 20, 400, NaN);
    if (!Number.isFinite(weight)) bad('Poids invalide');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : new Date().toISOString().slice(0, 10);
    db.prepare('INSERT INTO bodyweights (user_id, weight, date) VALUES (?,?,?) ON CONFLICT(user_id, date) DO UPDATE SET weight=excluded.weight').run(req.user.id, weight, date);
    res.json({ ok: true });
  });
  // ---------- MENSURATIONS ----------
  const MEASURES = ['Tour de bras', 'Poitrine', 'Taille', 'Hanches', 'Cuisse', 'Mollet', 'Cou', 'Masse grasse'];
  api.get('/measurements', needAuth, (req, res) => {
    res.json({ kinds: MEASURES, rows: db.prepare('SELECT id, kind, value, date FROM measurements WHERE user_id=? ORDER BY date').all(req.user.id) });
  });
  api.post('/measurements', needAuth, (req, res) => {
    const kind = MEASURES.includes(req.body.kind) ? req.body.kind : bad('Mesure inconnue');
    const value = num(req.body.value, 1, 300, NaN);
    if (!Number.isFinite(value)) bad('Valeur invalide');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date) ? req.body.date : new Date().toISOString().slice(0, 10);
    db.prepare('INSERT INTO measurements (user_id, kind, value, date) VALUES (?,?,?,?) ON CONFLICT(user_id, kind, date) DO UPDATE SET value=excluded.value').run(req.user.id, kind, value, date);
    res.json({ ok: true });
  });
  api.delete('/measurements/:id', needAuth, (req, res) => {
    db.prepare('DELETE FROM measurements WHERE id=? AND user_id=?').run(idParam(req.params.id), req.user.id);
    res.json({ ok: true });
  });

  // ---------- PROGRAMMES PRÊTS À L'EMPLOI ----------
  api.get('/programs', needAuth, (req, res) => {
    const byName = new Map(db.prepare('SELECT id, name, muscle, type, img FROM exercises WHERE owner_id IS NULL').all().map((e) => [e.name, e]));
    res.json(PROGRAMS.map((p, i) => ({
      id: i, name: p.name, level: p.level, desc: p.desc,
      exercises: p.ex.filter(([n]) => byName.has(n)).map(([n, sets, reps], j) => {
        const e = byName.get(n);
        return { exercise_id: e.id, name: e.name, muscle: e.muscle, type: e.type, img: e.img, rest: req.user.default_rest,
          superset: p.supersets ? Math.floor(j / 2) + 1 : null,
          sets: Array.from({ length: sets }, () => ({ kind: 'N', reps, weight: 0, seconds: e.type === 'time' ? 45 : 0 })) };
      })
    })));
  });

  // ---------- IMPORT (Strong, Hevy, export Fonte) ----------
  api.post('/import', needAuth, (req, res) => {
    const text = typeof req.body.csv === 'string' ? req.body.csv : bad('Fichier vide');
    const unit = req.body.unit === 'lb' ? 0.45359237 : 1;
    const visibility = ['public', 'followers', 'private'].includes(req.body.visibility) ? req.body.visibility : 'private';
    let result;
    try { result = importCsv(text, unit); } catch (e) { bad(e.message); }
    if (result.workouts.length > 5000) bad('Fichier trop volumineux (5000 séances max)');
    const me = req.user.id;
    // correspondance des noms d'exercices : français, alias anglais, sinon exercice perso créé
    const all = db.prepare('SELECT id, name, aliases FROM exercises WHERE owner_id IS NULL OR owner_id=?').all(me);
    const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const index = new Map();
    for (const e of all) {
      index.set(norm(e.name), e.id);
      for (const a of JSON.parse(e.aliases || '[]')) if (!index.has(norm(a))) index.set(norm(a), e.id);
    }
    let created = 0, imported = 0, skipped = 0;
    tx(db, () => {
      const exId = (name, type) => {
        const k = norm(name);
        if (index.has(k)) return index.get(k);
        const id = Number(db.prepare('INSERT INTO exercises (name, muscle, equipment, type, owner_id) VALUES (?,?,?,?,?)')
          .run(String(name).slice(0, 60), 'Corps entier', 'Autre', type, me).lastInsertRowid);
        index.set(k, id); created++;
        return id;
      };
      for (const w of result.workouts) {
        const client_id = `import:${w.started_at}:${norm(w.title).slice(0, 30)}`;
        if (db.prepare('SELECT 1 FROM workouts WHERE user_id=? AND (client_id=? OR started_at=?)').get(me, client_id, w.started_at)) { skipped++; continue; }
        const exercises = w.exercises.map((ex) => ({
          exercise_id: exId(ex.name, ex.sets.every((s) => !s.reps && s.seconds) ? 'time' : 'weight'),
          notes: ex.notes.slice(0, 300), superset: null,
          sets: ex.sets.slice(0, 50)
        })).filter((ex) => ex.sets.length);
        if (!exercises.length) continue;
        insertWorkout(me, { title: w.title.slice(0, 80) || 'Séance', notes: w.notes.slice(0, 2000), started_at: w.started_at, duration_s: w.duration_s,
          visibility, feeling: null, client_id, exercises });
        imported++;
      }
    });
    res.json({ format: result.format, imported, skipped, created });
  });

  api.delete('/bodyweight/:id', needAuth, (req, res) => {
    db.prepare('DELETE FROM bodyweights WHERE id=? AND user_id=?').run(idParam(req.params.id), req.user.id);
    res.json({ ok: true });
  });

  // ---------- SOCIAL ----------
  api.get('/users/search', needAuth, (req, res) => {
    const q = str(req.query.q, 40);
    const me = req.user.id;
    const rows = q
      ? db.prepare(`SELECT id, username, display_name, color, bio FROM users WHERE (username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\') AND id != ? ORDER BY username LIMIT 30`)
        .all(...Array(2).fill(`%${q.replace(/[\\%_]/g, (c) => '\\' + c)}%`), me)
      // suggestions : les plus actifs que je ne suis pas encore
      : db.prepare(`SELECT u.id, u.username, u.display_name, u.color, u.bio FROM users u
          WHERE u.id != ? AND u.id NOT IN (SELECT followee_id FROM follows WHERE follower_id=?)
          ORDER BY (SELECT COUNT(*) FROM workouts w WHERE w.user_id = u.id AND w.started_at > ?) DESC LIMIT 15`).all(me, me, Date.now() - 30 * DAY);
    const following = new Set(db.prepare('SELECT followee_id FROM follows WHERE follower_id=?').all(me).map((r) => r.followee_id));
    res.json(rows.map((u) => ({ ...u, following: following.has(u.id) })));
  });

  api.get('/users/:id', needAuth, (req, res) => {
    const uid = idParam(req.params.id);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(uid);
    if (!u) notFound('Utilisateur introuvable');
    const followers = db.prepare('SELECT COUNT(*) n FROM follows WHERE followee_id=?').get(uid).n;
    const following = db.prepare('SELECT COUNT(*) n FROM follows WHERE follower_id=?').get(uid).n;
    res.json({
      user: { ...publicUser(u), created_at: u.created_at, weekly_goal: u.weekly_goal },
      followers, following,
      is_following: isFollowing(req.user.id, uid),
      follows_me: isFollowing(uid, req.user.id),
      stats: userStats(uid, req.user.id)
    });
  });

  api.get('/users/:id/follows', needAuth, (req, res) => {
    const uid = idParam(req.params.id);
    const rows = req.query.type === 'following'
      ? db.prepare('SELECT u.id, u.username, u.display_name, u.color, u.bio FROM follows f JOIN users u ON u.id = f.followee_id WHERE f.follower_id=? ORDER BY f.created_at DESC').all(uid)
      : db.prepare('SELECT u.id, u.username, u.display_name, u.color, u.bio FROM follows f JOIN users u ON u.id = f.follower_id WHERE f.followee_id=? ORDER BY f.created_at DESC').all(uid);
    const mine = new Set(db.prepare('SELECT followee_id FROM follows WHERE follower_id=?').all(req.user.id).map((r) => r.followee_id));
    res.json(rows.map((u) => ({ ...u, following: mine.has(u.id) })));
  });

  api.post('/users/:id/follow', needAuth, (req, res) => {
    const uid = idParam(req.params.id);
    if (uid === req.user.id) bad('Tu ne peux pas te suivre toi-même');
    if (!db.prepare('SELECT 1 FROM users WHERE id=?').get(uid)) notFound();
    const had = isFollowing(req.user.id, uid);
    if (had) db.prepare('DELETE FROM follows WHERE follower_id=? AND followee_id=?').run(req.user.id, uid);
    else {
      db.prepare('INSERT INTO follows (follower_id, followee_id, created_at) VALUES (?,?,?)').run(req.user.id, uid, Date.now());
      if (!db.prepare("SELECT 1 FROM notifications WHERE user_id=? AND actor_id=? AND type='follow'").get(uid, req.user.id)) notify(uid, req.user.id, 'follow');
    }
    res.json({ following: !had });
  });

  // Classement de la semaine / du mois entre moi et les gens que je suis
  api.get('/leaderboard', needAuth, (req, res) => {
    const from = req.query.period === 'month' ? (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(1); return d.getTime(); })() : weekStart(Date.now());
    const metric = ['volume', 'count', 'duration'].includes(req.query.metric) ? req.query.metric : 'volume';
    const rows = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.color,
        COALESCE(SUM(w.volume),0) AS volume, COUNT(w.id) AS count, COALESCE(SUM(w.duration_s),0) AS duration
      FROM users u LEFT JOIN workouts w ON w.user_id = u.id AND w.started_at >= ? AND w.visibility != 'private'
      WHERE u.id = ? OR u.id IN (SELECT followee_id FROM follows WHERE follower_id = ?)
      GROUP BY u.id ORDER BY ${metric} DESC, u.display_name LIMIT 100`).all(from, req.user.id, req.user.id);
    res.json({ from, metric, rows });
  });

  // ---------- NOTIFICATIONS ----------
  api.get('/notifications', needAuth, (req, res) => {
    const rows = db.prepare(`SELECT n.*, u.username, u.display_name, u.color, w.title AS workout_title
      FROM notifications n JOIN users u ON u.id = n.actor_id LEFT JOIN workouts w ON w.id = n.workout_id
      WHERE n.user_id=? ORDER BY n.id DESC LIMIT 60`).all(req.user.id);
    res.json(rows);
  });
  api.post('/notifications/read', needAuth, (req, res) => {
    db.prepare('UPDATE notifications SET read=1 WHERE user_id=?').run(req.user.id);
    res.json({ ok: true });
  });

  // ---------- MESSAGERIE ----------
  function unreadMessages(uid) {
    return db.prepare(`SELECT COUNT(*) n FROM messages m JOIN conversation_members cm ON cm.conversation_id = m.conversation_id
      WHERE cm.user_id = ? AND m.id > cm.last_read_id AND m.user_id != ?`).get(uid, uid).n;
  }
  const member = (convId, uid) => db.prepare('SELECT * FROM conversation_members WHERE conversation_id=? AND user_id=?').get(convId, uid);
  const members = (convId) => db.prepare(`SELECT u.id, u.username, u.display_name, u.color FROM conversation_members cm JOIN users u ON u.id = cm.user_id WHERE cm.conversation_id=?`).all(convId);

  function conversationSummary(c, uid) {
    const ms = members(c.id);
    const last = db.prepare('SELECT m.*, u.display_name FROM messages m JOIN users u ON u.id = m.user_id WHERE conversation_id=? ORDER BY id DESC LIMIT 1').get(c.id);
    const cm = member(c.id, uid);
    const unread = db.prepare('SELECT COUNT(*) n FROM messages WHERE conversation_id=? AND id > ? AND user_id != ?').get(c.id, cm.last_read_id, uid).n;
    const others = ms.filter((m) => m.id !== uid);
    return {
      id: c.id, is_group: !!c.is_group,
      name: c.name || others.map((o) => o.display_name).join(', ') || 'Moi',
      members: ms, other: c.is_group ? null : others[0] || null,
      last: last ? { body: last.body, workout_id: last.workout_id, user_id: last.user_id, display_name: last.display_name, created_at: last.created_at } : null,
      unread, last_message_at: c.last_message_at
    };
  }

  api.get('/conversations', needAuth, (req, res) => {
    const rows = db.prepare(`SELECT c.* FROM conversations c JOIN conversation_members cm ON cm.conversation_id = c.id
      WHERE cm.user_id = ? ORDER BY c.last_message_at DESC LIMIT 100`).all(req.user.id);
    res.json(rows.map((c) => conversationSummary(c, req.user.id)));
  });

  api.post('/conversations', needAuth, (req, res) => {
    const me = req.user.id;
    const ids = [...new Set((Array.isArray(req.body.user_ids) ? req.body.user_ids : []).map(Number).filter((n) => Number.isInteger(n) && n !== me))].slice(0, 30);
    if (!ids.length) bad('Choisis au moins une personne');
    const found = db.prepare(`SELECT id FROM users WHERE id IN (${placeholders(ids)})`).all(...ids);
    if (found.length !== ids.length) bad('Utilisateur introuvable');
    const name = str(req.body.name, 50);
    const isGroup = ids.length > 1 || !!name;
    const now = Date.now();
    let convId;
    if (!isGroup) {
      const key = [me, ids[0]].sort((a, b) => a - b).join(':');
      const ex = db.prepare('SELECT id FROM conversations WHERE dm_key=?').get(key);
      if (ex) convId = ex.id;
      else {
        convId = tx(db, () => {
          const id = Number(db.prepare('INSERT INTO conversations (is_group, dm_key, created_at, last_message_at) VALUES (0,?,?,?)').run(key, now, now).lastInsertRowid);
          for (const u of [me, ids[0]]) db.prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?,?)').run(id, u);
          return id;
        });
      }
    } else {
      convId = tx(db, () => {
        const id = Number(db.prepare('INSERT INTO conversations (name, is_group, created_at, last_message_at) VALUES (?,1,?,?)').run(name || null, now, now).lastInsertRowid);
        for (const u of [me, ...ids]) db.prepare('INSERT INTO conversation_members (conversation_id, user_id) VALUES (?,?)').run(id, u);
        return id;
      });
    }
    res.json(conversationSummary(db.prepare('SELECT * FROM conversations WHERE id=?').get(convId), me));
  });

  api.get('/conversations/:id', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    if (!member(id, req.user.id)) notFound();
    res.json(conversationSummary(db.prepare('SELECT * FROM conversations WHERE id=?').get(id), req.user.id));
  });

  api.post('/conversations/:id/leave', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    db.prepare('DELETE FROM conversation_members WHERE conversation_id=? AND user_id=?').run(id, req.user.id);
    res.json({ ok: true });
  });

  const messageRow = (m) => ({ id: m.id, conversation_id: m.conversation_id, user_id: m.user_id, body: m.body, workout_id: m.workout_id, created_at: m.created_at,
    display_name: m.display_name, username: m.username, color: m.color, workout_title: m.workout_title || null });

  api.get('/conversations/:id/messages', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    if (!member(id, req.user.id)) notFound();
    const before = int(req.query.before, 0, 9e15, 9e15);
    const rows = db.prepare(`SELECT m.*, u.display_name, u.username, u.color, w.title AS workout_title FROM messages m
      JOIN users u ON u.id = m.user_id LEFT JOIN workouts w ON w.id = m.workout_id
      WHERE m.conversation_id=? AND m.id < ? ORDER BY m.id DESC LIMIT 50`).all(id, before);
    res.json(rows.reverse().map(messageRow));
  });

  api.post('/conversations/:id/messages', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    if (!member(id, req.user.id)) notFound();
    const body = str(req.body.body, 2000);
    let workout_id = req.body.workout_id ? Number(req.body.workout_id) : null;
    if (workout_id) {
      const w = db.prepare('SELECT * FROM workouts WHERE id=?').get(workout_id);
      if (!w || !canSee(w, req.user.id)) workout_id = null;
    }
    if (!body && !workout_id) bad('Message vide');
    const now = Date.now();
    const mid = Number(db.prepare('INSERT INTO messages (conversation_id, user_id, body, workout_id, created_at) VALUES (?,?,?,?,?)').run(id, req.user.id, body, workout_id, now).lastInsertRowid);
    db.prepare('UPDATE conversations SET last_message_at=? WHERE id=?').run(now, id);
    db.prepare('UPDATE conversation_members SET last_read_id=? WHERE conversation_id=? AND user_id=?').run(mid, id, req.user.id);
    const m = messageRow(db.prepare(`SELECT m.*, u.display_name, u.username, u.color, w.title AS workout_title FROM messages m
      JOIN users u ON u.id = m.user_id LEFT JOIN workouts w ON w.id = m.workout_id WHERE m.id=?`).get(mid));
    for (const mb of members(id)) hub?.send(mb.id, { type: 'message', message: m });
    res.json(m);
  });

  api.post('/conversations/:id/read', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    const last = db.prepare('SELECT MAX(id) AS m FROM messages WHERE conversation_id=?').get(id).m || 0;
    db.prepare('UPDATE conversation_members SET last_read_id=? WHERE conversation_id=? AND user_id=?').run(last, id, req.user.id);
    res.json({ ok: true });
  });

  api.post('/conversations/:id/typing', needAuth, (req, res) => {
    const id = idParam(req.params.id);
    if (!member(id, req.user.id)) notFound();
    for (const mb of members(id)) if (mb.id !== req.user.id) hub?.send(mb.id, { type: 'typing', conversation_id: id, user_id: req.user.id, display_name: req.user.display_name });
    res.json({ ok: true });
  });

  // ---------- EXPORT ----------
  api.get('/export.csv', needAuth, (req, res) => {
    const rows = db.prepare(`SELECT w.started_at, w.title, w.duration_s, e.name, s.position, s.kind, s.weight, s.reps, s.seconds, s.rpe
      FROM workouts w JOIN workout_exercises we ON we.workout_id = w.id JOIN exercises e ON e.id = we.exercise_id JOIN sets s ON s.we_id = we.id
      WHERE w.user_id = ? ORDER BY w.started_at, we.position, s.position`).all(req.user.id);
    const esc = (v) => {
      let s = v === null || v === undefined ? '' : String(v);
      if (/^[=+\-@]/.test(s)) s = "'" + s; // pas d'injection de formule dans le tableur
      return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = ['date;seance;duree_min;exercice;serie;type;poids_kg;reps;secondes;rpe'];
    for (const r of rows) lines.push([new Date(r.started_at).toISOString(), r.title, Math.round(r.duration_s / 60), r.name, r.position + 1, r.kind, r.weight, r.reps, r.seconds, r.rpe].map(esc).join(';'));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="fonte-export.csv"');
    res.send('﻿' + lines.join('\n'));
  });

  api.use((req, res) => res.status(404).json({ error: 'Route inconnue' }));

  app.use('/api', api);

  if (staticDir) {
    app.use(express.static(staticDir, {
      setHeaders: (res, path) => {
        // revalidation systématique (ETag) : une mise à jour est visible au prochain chargement
        res.setHeader('Cache-Control', /[\\/]icons[\\/]/.test(path) ? 'public, max-age=604800' : 'no-cache');
      }
    }));
    app.get('*', (req, res) => res.sendFile(join(staticDir, 'index.html')));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON invalide' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Requête trop volumineuse' });
    console.error(err);
    res.status(500).json({ error: 'Erreur serveur' });
  });

  return app;
}
