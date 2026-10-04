// Remplit la base avec des athlètes de démo, 8 semaines de séances, abonnements, respects,
// commentaires et discussions. Passe par l'API (mêmes règles, records calculés pareil).
// Usage : npm run seed   (mot de passe de tous les comptes de démo : demo1234)
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const db = openDb(process.env.DB_FILE || join(root, 'data', 'fonte.db'));
if (db.prepare("SELECT 1 FROM users WHERE username='demo'").get()) {
  console.log('Données de démo déjà présentes (compte « demo »). Rien à faire.');
  process.exit(0);
}

const server = createApp(db, { rateLimit: false }).listen(0);
const base = `http://127.0.0.1:${server.address().port}/api`;
const call = async (path, token, method = 'GET', body) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} → ${data.error}`);
  return data;
};

const PASSWORD = 'demo1234';
const PEOPLE = [
  { username: 'demo', display_name: 'Démo', bio: 'Compte de démonstration', level: 1.0, days: [1, 3, 5] },
  { username: 'lea', display_name: 'Léa', bio: 'Powerlifting · objectif 100 kg au squat', level: 0.8, days: [1, 2, 4, 6] },
  { username: 'karim', display_name: 'Karim', bio: 'PPL 6j/7, prise de masse 🍚', level: 1.25, days: [1, 2, 3, 4, 5, 6] },
  { username: 'max', display_name: 'Max', bio: 'Reprise après blessure, on y va doucement', level: 0.9, days: [2, 5] },
  { username: 'sofia', display_name: 'Sofia', bio: 'Street workout + salle', level: 0.7, days: [1, 3, 5, 6] },
  { username: 'tom', display_name: 'Tom', bio: 'Coach · Basic-Fit République', level: 1.15, days: [1, 2, 4, 5] }
];

// [exercice, séries, reps, charge de base à level 1]
const SPLITS = [
  { title: 'Push', ex: [['Développé couché', 4, 8, 80], ['Développé incliné haltères', 3, 10, 28], ['Développé militaire', 3, 8, 50], ['Élévations latérales', 3, 15, 10], ['Extension poulie corde', 3, 12, 25]] },
  { title: 'Pull', ex: [['Soulevé de terre', 3, 5, 140], ['Tractions', 4, 8, 0], ['Rowing barre', 4, 8, 70], ['Face pull', 3, 15, 20], ['Curl haltères', 3, 12, 14]] },
  { title: 'Jambes', ex: [['Squat', 4, 6, 110], ['Soulevé de terre roumain', 3, 8, 90], ['Presse à cuisses', 3, 12, 180], ['Leg curl assis', 3, 12, 45], ['Mollets debout', 4, 15, 60]] },
  { title: 'Full body', ex: [['Squat', 3, 8, 95], ['Développé couché', 3, 8, 72], ['Rowing haltère un bras', 3, 10, 32], ['Hip thrust', 3, 10, 100], ['Gainage', 3, 0, 0]] }
];
const NOTES = ['', '', 'Grosse forme aujourd’hui 💪', 'Dur dur après une mauvaise nuit', 'Nouvelle playlist, ça aide !', 'Technique propre, on garde', 'Salle blindée mais on a géré', ''];
const COMMENTS = ['Énorme 🔥', 'Propre !', 'Ça progresse vite', 'Monstre 💪', 'Le volume de malade', 'GG, on se fait la prochaine ensemble ?', 'Trop fort'];

const r2 = (x) => Math.round(x / 2.5) * 2.5;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const exercises = db.prepare('SELECT id, name, type FROM exercises WHERE owner_id IS NULL').all();
const exId = (n) => exercises.find((e) => e.name === n);

const users = [];
for (const p of PEOPLE) {
  const { token } = await call('/auth/register', null, 'POST', { username: p.username, display_name: p.display_name, password: PASSWORD });
  const me = (await call('/me', token)).user;
  await call('/me', token, 'PATCH', { bio: p.bio, weekly_goal: p.days.length, color: users.length % 8 });
  users.push({ ...p, token, id: me.id, workouts: [] });
}

// 8 semaines de séances avec surcharge progressive
const WEEKS = 8;
const now = new Date();
for (const u of users) {
  let splitI = 0;
  for (let w = WEEKS - 1; w >= 0; w--) {
    for (const dow of u.days) {
      if (Math.random() < 0.15) continue; // séance ratée
      const d = new Date(now);
      d.setDate(now.getDate() - w * 7 - ((now.getDay() + 6) % 7) + (dow - 1));
      d.setHours(pick([7, 12, 18, 19, 20]), Math.floor(rand(0, 59)), 0, 0);
      if (d > now) continue;
      const split = SPLITS[splitI++ % SPLITS.length];
      const progress = 1 + (WEEKS - 1 - w) * 0.018; // +1,8 %/semaine
      const body = {
        title: `${split.title}${Math.random() < 0.3 ? pick([' 🔥', ' lourd', ' du ' + d.toLocaleDateString('fr-FR', { weekday: 'long' })]) : ''}`,
        notes: pick(NOTES),
        started_at: d.getTime(),
        duration_s: Math.round(rand(48, 85) * 60),
        visibility: Math.random() < 0.9 ? 'public' : 'followers',
        feeling: Math.floor(rand(3, 6)),
        exercises: split.ex.map(([name, sets, reps, load]) => {
          const e = exId(name);
          const weight = e.type === 'weight' ? r2(load * u.level * progress * rand(0.97, 1.03)) : 0;
          const s = [];
          if (e.type === 'weight' && load >= 60) s.push({ kind: 'W', weight: r2(weight * 0.5), reps: 10 });
          for (let i = 0; i < sets; i++) {
            if (e.type === 'time') s.push({ kind: 'N', seconds: Math.round(rand(45, 90) * progress) });
            else s.push({ kind: 'N', weight, reps: Math.max(1, Math.round(reps * (e.type === 'bodyweight' ? u.level * progress : 1) - (i === sets - 1 ? Math.floor(rand(0, 2)) : 0))) });
          }
          return { exercise_id: e.id, sets: s };
        })
      };
      const saved = await call('/workouts', u.token, 'POST', body);
      u.workouts.push(saved);
    }
  }
  for (let i = 0; i < 10; i++) {
    const d = new Date(now); d.setDate(now.getDate() - (WEEKS * 7 - i * 5));
    await call('/bodyweight', u.token, 'POST', { weight: Math.round((72 + u.level * 6 + i * 0.25 + rand(-0.4, 0.4)) * 10) / 10, date: d.toISOString().slice(0, 10) });
  }
}

// Abonnements : tout le monde suit à peu près tout le monde
for (const a of users) for (const b of users) if (a !== b && Math.random() < 0.8) await call(`/users/${b.id}/follow`, a.token, 'POST');

// Respects et commentaires sur les séances récentes
for (const author of users) {
  for (const w of author.workouts.slice(-8)) {
    for (const fan of users) {
      if (fan === author) continue;
      if (Math.random() < 0.5) await call(`/workouts/${w.id}/like`, fan.token, 'POST');
      if (Math.random() < 0.12) await call(`/workouts/${w.id}/comments`, fan.token, 'POST', { body: pick(COMMENTS) });
    }
  }
}

// Discussions
const [demo, lea, karim, , sofia, tom] = users;
const dm = await call('/conversations', lea.token, 'POST', { user_ids: [demo.id] });
await call(`/conversations/${dm.id}/messages`, lea.token, 'POST', { body: 'Salut ! Tu viens à la salle jeudi soir ?' });
await call(`/conversations/${dm.id}/messages`, demo.token, 'POST', { body: 'Carrément, 19h ça te va ?' });
await call(`/conversations/${dm.id}/messages`, lea.token, 'POST', { body: 'Parfait. Jambes au programme 😈' });
await call(`/conversations/${dm.id}/messages`, lea.token, 'POST', { body: '', workout_id: lea.workouts[lea.workouts.length - 1].id });
const group = await call('/conversations', karim.token, 'POST', { user_ids: [demo.id, sofia.id, tom.id], name: 'Team du lundi 🏋️' });
await call(`/conversations/${group.id}/messages`, karim.token, 'POST', { body: 'Qui est chaud pour un défi volume cette semaine ?' });
await call(`/conversations/${group.id}/messages`, tom.token, 'POST', { body: 'Moi ! Le perdant paye les shakers 😂' });
await call(`/conversations/${group.id}/messages`, sofia.token, 'POST', { body: 'Je suis dedans' });

server.close();
console.log(`✓ ${users.length} athlètes, ${users.reduce((n, u) => n + u.workouts.length, 0)} séances créées.`);
console.log(`  Connecte-toi avec « demo » / « ${PASSWORD} » (ou lea, karim, max, sofia, tom).`);
