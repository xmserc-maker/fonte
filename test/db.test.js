// Tests de la base (schéma Supabase) dans un vrai Postgres en mémoire (PGlite).
// Chaque appel se fait en rôle « authenticated », comme depuis l'app : la sécurité (RLS, droits) s'applique.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

let db;
const users = {};

let mailN = 0;
async function signup(username) {
  const r = await db.query('insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
    [`u${++mailN}@test.fr`, { username, display_name: username[0].toUpperCase() + username.slice(1) }]);
  users[username] = r.rows[0].id;
  return users[username];
}

// Appelle une fonction RPC comme le ferait supabase.rpc(name, args)
async function rpc(as, fn, args = {}) {
  const keys = Object.keys(args);
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  const vals = keys.map((k) => (args[k] !== null && typeof args[k] === 'object' ? JSON.stringify(args[k]) : args[k]));
  await db.exec(`reset role; select set_config('request.jwt.claim.sub', '${as ? users[as] : ''}', false); set role authenticated;`);
  try {
    return (await db.query(sql, vals)).rows[0].r;
  } finally {
    await db.exec('reset role');
  }
}
const fails = async (p, re) => { await assert.rejects(p, re); };
const exId = async (name) => (await db.query('select id from public.exercises where name = $1 and owner_id is null', [name])).rows[0].id;
const workout = async (weight, reps, extra = {}) => ({
  title: 'Push', started_at: Date.now(), duration_s: 3600,
  exercises: [{ exercise_id: await exId('Développé couché'), sets: [{ kind: 'W', weight: 40, reps: 10 }, { weight, reps }, { weight, reps }] }], ...extra
});

before(async () => {
  db = await PGlite.create();
  await db.exec(readFileSync(new URL('../public/local/setup.sql', import.meta.url), 'utf8'));
  for (const u of ['alice', 'bob', 'carol']) await signup(u);
});

test('inscription : profil créé, pseudo unique et valide', async () => {
  const me = await rpc('alice', 'get_me');
  assert.equal(me.user.username, 'alice');
  assert.equal(me.user.display_name, 'Alice');
  await fails(signup('alice'), /déjà pris/);
  await fails(signup('a b'), /invalide/);
  assert.equal(await rpc(null, 'username_available', { p_username: 'dave' }), true);
  assert.equal(await rpc(null, 'username_available', { p_username: 'ALICE' }), false);
  await fails(rpc(null, 'get_me'), /permission denied|Non connecté/);
});

test('sécurité : tables fermées, fonctions internes interdites', async () => {
  await fails(rpc('alice', 'notify', { p_user: users.bob, p_actor: users.carol, p_type: 'like' }), /permission denied/);
  await db.exec(`select set_config('request.jwt.claim.sub', '${users.alice}', false); set role authenticated;`);
  try {
    await fails(db.query('select * from public.workouts'), /permission denied/);
    await fails(db.query('select * from public.profiles'), /permission denied/);
    await fails(db.query('select public.workouts_json(array[1::bigint], null)'), /permission denied/);
  } finally { await db.exec('reset role'); }
});

test('séance : volume sans échauffement, records à partir de la 2e fois, idempotence', async () => {
  const w1 = await rpc('alice', 'save_workout', { p: await workout(80, 8, { started_at: Date.now() - 86400000 * 3 }) });
  assert.equal(w1.volume, 80 * 8 * 2);
  assert.equal(w1.sets_count, 2);
  assert.deepEqual(w1.prs, []);
  const w2 = await rpc('alice', 'save_workout', { p: await workout(85, 6) });
  assert.equal(w2.prs.length, 1);
  assert.equal(w2.prs[0].kind, 'weight');
  const a = await rpc('alice', 'save_workout', { p: await workout(60, 5, { client_id: 'abc', started_at: Date.now() - 86400000 * 10 }) });
  const b = await rpc('alice', 'save_workout', { p: await workout(60, 5, { client_id: 'abc', started_at: Date.now() - 86400000 * 10 }) });
  assert.equal(a.id, b.id);
  await fails(rpc('alice', 'save_workout', { p: { title: 'x', exercises: [] } }), /aucune série/);
  // modification
  const edited = await rpc('alice', 'save_workout', { p: await workout(70, 10, { title: 'Modifiée', started_at: a.started_at }), p_id: a.id });
  assert.equal(edited.title, 'Modifiée');
  assert.equal(edited.volume, 1400);
  await fails(rpc('bob', 'save_workout', { p: await workout(70, 10), p_id: a.id }), /introuvable/);
});

test('précédent, historique et records d’exercice', async () => {
  const bench = await exId('Développé couché');
  const last = await rpc('alice', 'exercises_last', { p_ids: [bench] });
  assert.equal(last[bench].length, 3);
  const h = await rpc('alice', 'exercise_history', { p_exercise: bench });
  assert.equal(h.records.weight, 85);
  assert.ok(h.exercise.steps.length >= 3);
  const rec = await rpc('alice', 'records');
  assert.equal(rec[0].name, 'Développé couché');
});

test('visibilité : privé, abonnés, amis', async () => {
  const priv = await rpc('bob', 'save_workout', { p: await workout(50, 5, { visibility: 'private' }) });
  const fol = await rpc('bob', 'save_workout', { p: await workout(50, 5, { visibility: 'followers' }) });
  await fails(rpc('alice', 'workout_detail', { p_id: priv.id }), /introuvable/);
  await fails(rpc('alice', 'workout_detail', { p_id: fol.id }), /introuvable/);
  await rpc('alice', 'toggle_follow', { p_user: users.bob });
  assert.equal((await rpc('alice', 'workout_detail', { p_id: fol.id })).id, fol.id);
  await fails(rpc('alice', 'workout_detail', { p_id: priv.id }), /introuvable/);
  const feed = await rpc('alice', 'feed', { p_mode: 'following' });
  assert.ok(feed.some((w) => w.id === fol.id) && !feed.some((w) => w.id === priv.id));
  const disc = await rpc('carol', 'feed', { p_mode: 'discover' });
  assert.ok(!disc.some((w) => w.id === fol.id || w.id === priv.id));
});

test('respects, commentaires, notifications', async () => {
  const w = (await rpc('alice', 'feed', {})).find((x) => x.user_id === users.alice);
  assert.deepEqual(await rpc('bob', 'toggle_like', { p_id: w.id }), { liked: true, likes: 1 });
  await rpc('bob', 'toggle_like', { p_id: w.id });
  await rpc('bob', 'toggle_like', { p_id: w.id });
  const c = await rpc('bob', 'add_comment', { p_id: w.id, p_body: 'Bravo <script>' });
  const n = await rpc('alice', 'notifications_list');
  assert.equal(n.filter((x) => x.type === 'like').length, 1);
  assert.equal(n.filter((x) => x.type === 'comment').length, 1);
  assert.equal((await rpc('alice', 'get_me')).unread_notifications, 2);
  await rpc('alice', 'notifications_read');
  assert.equal((await rpc('alice', 'get_me')).unread_notifications, 0);
  await fails(rpc('carol', 'delete_comment', { p_id: c.id }), /refusé/);
  await rpc('alice', 'delete_comment', { p_id: c.id });
});

test('amis : demande, acceptation, messagerie réservée aux amis', async () => {
  await fails(rpc('alice', 'conversation_open', { p_users: [users.carol] }), /amis/);
  assert.equal((await rpc('alice', 'friend_request', { p_user: users.carol })).friend, 'sent');
  assert.equal((await rpc('carol', 'get_me')).pending_friends, 1);
  const lists = await rpc('carol', 'friends_list');
  assert.equal(lists.incoming[0].username, 'alice');
  assert.equal((await rpc('carol', 'friend_respond', { p_user: users.alice, p_accept: true })).friend, 'friends');
  assert.equal((await rpc('alice', 'friends_list')).friends[0].username, 'carol');
  const conv = await rpc('alice', 'conversation_open', { p_users: [users.carol] });
  const again = await rpc('carol', 'conversation_open', { p_users: [users.alice] });
  assert.equal(conv.id, again.id);
  await rpc('alice', 'send_message', { p_conv: conv.id, p_body: 'Salut' });
  assert.equal((await rpc('carol', 'get_me')).unread_messages, 1);
  await rpc('carol', 'conversation_read', { p_conv: conv.id });
  assert.equal((await rpc('carol', 'get_me')).unread_messages, 0);
  await fails(rpc('bob', 'messages_list', { p_conv: conv.id }), /introuvable/);
  // lecture directe (temps réel Supabase) : seulement les membres de la discussion
  const direct = async (who) => {
    await db.exec(`select set_config('request.jwt.claim.sub', '${users[who]}', false); set role authenticated;`);
    try { return (await db.query('select id from public.messages where conversation_id = $1', [conv.id])).rows.length; } finally { await db.exec('reset role'); }
  };
  assert.equal(await direct('carol'), 1);
  assert.equal(await direct('bob'), 0);
  // réactions, aperçu de séance partagée, « vu », suppression
  const mine = await rpc('alice', 'save_workout', { p: await workout(70, 8, { title: 'Partagée' }) });
  const post = await rpc('alice', 'send_message', { p_conv: conv.id, p_body: '', p_workout: mine.id });
  assert.equal(post.workout.title, 'Partagée');
  assert.equal(post.workout.exercises[0].best_weight, 70);
  const r1 = await rpc('carol', 'toggle_reaction', { p_message: post.id, p_emoji: '💪' });
  assert.deepEqual(r1.reactions.map((r) => r.emoji), ['💪']);
  const r2 = await rpc('carol', 'toggle_reaction', { p_message: post.id, p_emoji: '🔥' });
  assert.deepEqual(r2.reactions.map((r) => r.emoji), ['🔥']);
  assert.equal((await rpc('carol', 'toggle_reaction', { p_message: post.id, p_emoji: '🔥' })).reactions.length, 0);
  await fails(rpc('bob', 'toggle_reaction', { p_message: post.id, p_emoji: '💪' }), /introuvable/);
  await fails(rpc('carol', 'toggle_reaction', { p_message: post.id, p_emoji: '💩' }), /inconnue/);
  await rpc('carol', 'conversation_read', { p_conv: conv.id });
  const seen = await rpc('alice', 'conversation_get', { p_id: conv.id });
  assert.equal(seen.reads[0].last_read_id, post.id);
  // séance devenue privée : l'aperçu disparaît pour les autres
  await rpc('alice', 'save_workout', { p: await workout(70, 8, { title: 'Partagée', visibility: 'private', started_at: mine.started_at }), p_id: mine.id });
  const after = await rpc('carol', 'messages_list', { p_conv: conv.id });
  assert.equal(after.find((m) => m.id === post.id).workout, null);
  await fails(rpc('carol', 'delete_message', { p_id: post.id }), /tes messages/);
  await rpc('alice', 'delete_message', { p_id: post.id });
  assert.ok(!(await rpc('carol', 'messages_list', { p_conv: conv.id })).some((m) => m.id === post.id));
  // demande croisée = acceptation directe
  await rpc('bob', 'friend_request', { p_user: users.carol });
  assert.equal((await rpc('carol', 'friend_request', { p_user: users.bob })).friend, 'friends');
});

test('battle card : défi, réponse, accès limité aux deux joueurs', async () => {
  const aw = await rpc('alice', 'save_workout', { p: await workout(90, 5) });
  const cw = await rpc('carol', 'save_workout', { p: await workout(70, 10) });
  await fails(rpc('alice', 'battle_create', { p_workout: aw.id, p_opponent: users.bob }), /amis/);
  const b = await rpc('alice', 'battle_create', { p_workout: aw.id, p_opponent: users.carol });
  assert.equal(b.challenger.username, 'alice');
  assert.equal(b.opponent_workout, null);
  const msgs = await rpc('carol', 'messages_list', { p_conv: b.conversation_id });
  assert.equal(msgs[msgs.length - 1].battle_id, b.id);
  await fails(rpc('carol', 'battle_answer', { p_battle: b.id, p_workout: aw.id }), /tes séances/);
  const done = await rpc('carol', 'battle_answer', { p_battle: b.id, p_workout: cw.id });
  assert.equal(done.opponent_workout.id, cw.id);
  await fails(rpc('carol', 'battle_answer', { p_battle: b.id, p_workout: cw.id }), /déjà répondu/);
  await fails(rpc('bob', 'battle_json', { p_id: b.id }), /introuvable/);
});

test('séances types : création, ordre, lancement', async () => {
  const bench = await exId('Développé couché'), curl = await exId('Curl barre');
  const r1 = await rpc('alice', 'routine_save', { p: { name: 'Push', exercises: [{ exercise_id: bench, rest: 150, superset: null, sets: [{ reps: 8 }, { reps: 8 }] }] } });
  const r2 = await rpc('alice', 'routine_save', { p: { name: 'Bras', exercises: [{ exercise_id: curl, rest: 60, sets: [{ reps: 12 }] }] } });
  await rpc('alice', 'routines_reorder', { p_ids: [r2.id, r1.id] });
  const list = await rpc('alice', 'routines_list');
  assert.deepEqual(list.map((r) => r.name), ['Bras', 'Push']);
  assert.equal(list[1].exercises[0].rest, 150);
  assert.equal(list[1].exercises[0].name, 'Développé couché');
  await fails(rpc('bob', 'routine_save', { p: { name: 'x', exercises: [{ exercise_id: bench, sets: [] }] }, p_id: r1.id }), /introuvable/);
  assert.deepEqual(await rpc('bob', 'routines_list'), []);
});

test('stats, classement, corps, import, suppression du compte', async () => {
  const monday = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); })();
  const st = await rpc('alice', 'stats', { p_week_start: monday });
  assert.equal(st.weeks.length, 12);
  assert.ok(st.this_week >= 1);
  assert.equal(st.muscles7['Pectoraux'] > 0, true);
  assert.equal(st.muscles7['Triceps'], st.muscles7['Pectoraux'] / 2);
  const lb = await rpc('alice', 'leaderboard', { p_from: monday, p_metric: 'volume' });
  assert.ok(lb.rows.some((r) => r.username === 'carol'));
  await rpc('alice', 'bodyweight_add', { p_weight: 80.5, p_date: '2026-12-01' });
  await fails(rpc('alice', 'bodyweight_add', { p_weight: 5, p_date: '2026-12-01' }), /invalide/);
  await rpc('alice', 'measurement_add', { p_kind: 'Tour de bras', p_value: 38.5, p_date: '2026-12-01' });
  assert.equal((await rpc('alice', 'measurements_list')).rows[0].value, 38.5);
  const bench = await exId('Développé couché');
  const imp = await rpc('alice', 'import_workouts', { p_list: [
    { title: 'Ancienne', started_at: 1700000000000, duration_s: 3000, exercises: [{ exercise_id: bench, sets: [{ weight: 60, reps: 10 }] }] }] });
  assert.deepEqual(imp, { imported: 1, skipped: 0 });
  assert.deepEqual(await rpc('alice', 'import_workouts', { p_list: [{ title: 'Ancienne', started_at: 1700000000000, exercises: [] }] }), { imported: 0, skipped: 1 });
  const rows = await rpc('alice', 'export_rows');
  assert.ok(rows.length > 5);
  await rpc('carol', 'delete_me');
  assert.equal((await db.query('select count(*)::int n from public.profiles where username = $1', ['carol'])).rows[0].n, 0);
  await fails(rpc('carol', 'get_me'), /Non connecté/);
});

test('analyses corporelles : privées, mise à jour par date, poids reporté', async () => {
  await signup('fanny');
  const scan = { date: '2026-11-22', time: '17:27', source: 'Visbody', score: 85,
    metrics: { WT: { v: 82.4, l: 69.3, h: 84.7 }, PBF: { v: 7.7, l: 10, h: 20 } },
    segments: { trunk: { muscle: { v: 35.7, status: 3 }, fat: { v: 1.45, status: 1 } } } };
  await rpc('fanny', 'body_scan_save', { p: scan });
  await rpc('fanny', 'body_scan_save', { p: { ...scan, score: 86 } }); // même date : mise à jour
  const list = await rpc('fanny', 'body_scans_list');
  assert.equal(list.length, 1);
  assert.equal(list[0].score, 86);
  assert.equal(list[0].metrics.WT.v, 82.4);
  assert.equal(list[0].segments.trunk.muscle.status, 3);
  assert.deepEqual((await rpc('fanny', 'bodyweight_list')).map((b) => b.weight), [82.4]);
  assert.deepEqual(await rpc('bob', 'body_scans_list'), []);
  await fails(rpc('fanny', 'body_scan_save', { p: { date: 'hier', metrics: {} } }), /Date invalide/);
  await fails(rpc('fanny', 'body_scan_save', { p: { date: '2026-11-23', metrics: { WT: { v: 'beaucoup' } } } }), /Valeur invalide/);
  await rpc('bob', 'body_scan_delete', { p_id: list[0].id });
  assert.equal((await rpc('fanny', 'body_scans_list')).length, 1);
  await rpc('fanny', 'body_scan_delete', { p_id: list[0].id });
  assert.equal((await rpc('fanny', 'body_scans_list')).length, 0);
});
