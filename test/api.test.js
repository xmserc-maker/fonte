import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';

let server, base, db;
const call = async (path, token, method = 'GET', body) => {
  const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[2] || 'GET'} ${a[0]} → ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const register = async (username) => (await ok('/auth/register', null, 'POST', { username, display_name: username, password: 'motdepasse' })).token;

let alice, bob, carol, ids;
before(async () => {
  db = openDb(':memory:');
  server = createApp(db).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api`;
  alice = await register('alice'); bob = await register('bob'); carol = await register('carol');
  ids = {};
  for (const [n, t] of [['alice', alice], ['bob', bob], ['carol', carol]]) ids[n] = (await ok('/me', t)).user.id;
});
after(() => server.close());

const bench = () => db.prepare("SELECT id FROM exercises WHERE name='Développé couché'").get().id;
const workout = (weight, reps, extra = {}) => ({ title: 'Push', started_at: Date.now(), duration_s: 3600, exercises: [{ exercise_id: bench(), sets: [{ kind: 'W', weight: 40, reps: 10 }, { weight, reps }, { weight, reps }] }], ...extra });

test('inscription : validations et doublons', async () => {
  assert.equal((await call('/auth/register', null, 'POST', { username: 'alice', display_name: 'A', password: 'motdepasse' })).status, 400);
  assert.equal((await call('/auth/register', null, 'POST', { username: 'x', display_name: 'A', password: 'motdepasse' })).status, 400);
  assert.equal((await call('/auth/register', null, 'POST', { username: 'zed', display_name: 'A', password: 'court' })).status, 400);
  assert.equal((await call('/auth/login', null, 'POST', { username: 'alice', password: 'mauvais' })).status, 401);
  assert.ok((await ok('/auth/login', null, 'POST', { username: 'ALICE', password: 'motdepasse' })).token);
  assert.equal((await call('/me', 'faux-jeton')).status, 401);
});

test('séance : volume sans échauffement, records détectés à partir de la 2e fois', async () => {
  const w1 = await ok('/workouts', alice, 'POST', workout(80, 8, { started_at: Date.now() - 86400000 * 3 }));
  assert.equal(w1.volume, 80 * 8 * 2);
  assert.equal(w1.sets_count, 2);
  assert.deepEqual(w1.prs, []);
  const w2 = await ok('/workouts', alice, 'POST', workout(85, 6));
  assert.equal(w2.prs.length, 1);
  assert.equal(w2.prs[0].kind, 'weight');
  // idempotence via client_id (file hors-ligne renvoyée deux fois)
  const a = await ok('/workouts', alice, 'POST', workout(60, 5, { client_id: 'abc', started_at: Date.now() - 86400000 * 10 }));
  const b = await ok('/workouts', alice, 'POST', workout(60, 5, { client_id: 'abc', started_at: Date.now() - 86400000 * 10 }));
  assert.equal(a.id, b.id);
  // séance vide refusée
  assert.equal((await call('/workouts', alice, 'POST', { title: 'x', exercises: [] })).status, 400);
});

test('dernière performance et historique d’exercice', async () => {
  const last = await ok(`/exercises/last?ids=${bench()}`, alice);
  assert.equal(last[bench()].length, 3);
  const h = await ok(`/exercises/${bench()}/history`, alice);
  assert.equal(h.records.weight, 85);
  assert.ok(h.records.e1rm >= 80 * (1 + 8 / 30) - 0.01);
});

test('visibilité : privé invisible, abonnés réservé aux abonnés', async () => {
  const priv = await ok('/workouts', bob, 'POST', workout(50, 5, { visibility: 'private' }));
  const fol = await ok('/workouts', bob, 'POST', workout(50, 5, { visibility: 'followers' }));
  assert.equal((await call(`/workouts/${priv.id}`, alice)).status, 404);
  assert.equal((await call(`/workouts/${fol.id}`, alice)).status, 404);
  await ok(`/users/${ids.bob}/follow`, alice, 'POST');
  assert.equal((await call(`/workouts/${fol.id}`, alice)).status, 200);
  assert.equal((await call(`/workouts/${priv.id}`, alice)).status, 404);
  const feed = await ok('/feed', alice);
  assert.ok(feed.some((w) => w.id === fol.id));
  assert.ok(!feed.some((w) => w.id === priv.id));
  const discover = await ok('/feed?mode=discover', carol);
  assert.ok(!discover.some((w) => w.id === fol.id || w.id === priv.id));
});

test('respects, commentaires et notifications', async () => {
  const w = (await ok('/feed', alice)).find((x) => x.user_id === ids.alice);
  const l1 = await ok(`/workouts/${w.id}/like`, bob, 'POST');
  assert.deepEqual(l1, { liked: true, likes: 1 });
  await ok(`/workouts/${w.id}/like`, bob, 'POST'); // retrait
  await ok(`/workouts/${w.id}/like`, bob, 'POST'); // remis : pas de 2e notification
  await ok(`/workouts/${w.id}/comments`, bob, 'POST', { body: 'Bravo <script>' });
  const notifs = await ok('/notifications', alice);
  assert.equal(notifs.filter((n) => n.type === 'like').length, 1);
  assert.equal(notifs.filter((n) => n.type === 'comment').length, 1);
  assert.equal((await ok('/me', alice)).unread_notifications, 2); // like + comment
  await ok('/notifications/read', alice, 'POST');
  assert.equal((await ok('/me', alice)).unread_notifications, 0);
  const detail = await ok(`/workouts/${w.id}`, alice);
  assert.equal(detail.comment_list[0].body, 'Bravo <script>'); // stocké brut, échappé à l'affichage
  // carol ne peut pas supprimer le commentaire de bob
  assert.equal((await call(`/comments/${detail.comment_list[0].id}`, carol, 'DELETE')).status, 403);
});

test('messagerie : DM unique, groupe, non-lus, accès membres seulement', async () => {
  const c1 = await ok('/conversations', alice, 'POST', { user_ids: [ids.bob] });
  const c2 = await ok('/conversations', bob, 'POST', { user_ids: [ids.alice] });
  assert.equal(c1.id, c2.id);
  await ok(`/conversations/${c1.id}/messages`, alice, 'POST', { body: 'Salut' });
  assert.equal((await ok('/me', bob)).unread_messages, 1);
  await ok(`/conversations/${c1.id}/read`, bob, 'POST');
  assert.equal((await ok('/me', bob)).unread_messages, 0);
  assert.equal((await call(`/conversations/${c1.id}/messages`, carol)).status, 404);
  const g = await ok('/conversations', alice, 'POST', { user_ids: [ids.bob, ids.carol], name: 'Team' });
  assert.equal(g.is_group, true);
  assert.equal(g.members.length, 3);
  const msgs = await ok(`/conversations/${g.id}/messages`, carol);
  assert.equal(msgs.length, 0);
});

test('routines, classement, stats, export, suppression de compte', async () => {
  const r = await ok('/routines', alice, 'POST', { name: 'Push A', exercises: [{ exercise_id: bench(), rest: 120, sets: [{ reps: 8, weight: 80 }] }] });
  const list = await ok('/routines', alice);
  assert.equal(list.find((x) => x.id === r.id).exercises[0].name, 'Développé couché');
  assert.equal((await call(`/routines/${r.id}`, bob, 'PUT', { name: 'vol', exercises: [{ exercise_id: bench(), sets: [] }] })).status, 404);
  const lb = await ok('/leaderboard', alice);
  assert.ok(lb.rows.some((x) => x.id === ids.bob));
  const st = await ok('/stats', alice);
  assert.equal(st.weeks.length, 12);
  assert.ok(st.totals.workouts >= 3);
  const res = await fetch(base + '/export.csv', { headers: { Authorization: `Bearer ${alice}` } });
  assert.match(await res.text(), /Développé couché/);
  assert.equal((await call('/me', carol, 'DELETE', { password: 'mauvais' })).status, 400);
  await ok('/me', carol, 'DELETE', { password: 'motdepasse' });
  assert.equal((await call('/me', carol)).status, 401);
});

test('v2 : bibliothèque illustrée, programmes, supersets, mensurations', async () => {
  const dave = await register('dave');
  const ex = await ok('/exercises', dave);
  const bench2 = ex.find((e) => e.name === 'Développé couché');
  assert.ok(bench2.img && bench2.steps.length >= 3 && bench2.tips.length && bench2.secondary.includes('Triceps'));
  assert.ok(ex.length >= 90);
  const programs = await ok('/programs', dave);
  assert.ok(programs.length >= 10);
  assert.ok(programs.every((p) => p.exercises.length >= 3));
  const bras = programs.find((p) => p.name === 'Bras');
  assert.equal(bras.exercises[0].superset, bras.exercises[1].superset);
  const curl = ex.find((e) => e.name === 'Curl barre');
  const w = await ok('/workouts', dave, 'POST', { title: 'SS', exercises: [
    { exercise_id: bench2.id, superset: 1, sets: [{ weight: 60, reps: 10 }] },
    { exercise_id: curl.id, superset: 1, sets: [{ weight: 30, reps: 10 }] }] });
  assert.equal(w.exercises[0].superset, 1);
  assert.equal(w.exercises[1].superset, 1);
  const st = await ok('/stats', dave);
  assert.equal(st.muscles7['Pectoraux'], 1);
  assert.equal(st.muscles7['Triceps'], 0.5);
  await ok('/measurements', dave, 'POST', { kind: 'Tour de bras', value: '38,5'.replace(',', '.'), date: '2026-09-01' });
  assert.equal((await call('/measurements', dave, 'POST', { kind: 'Nez', value: 3 })).status, 400);
  const m = await ok('/measurements', dave);
  assert.equal(m.rows[0].value, 38.5);
});

test('import CSV Strong et Hevy (avec dédoublonnage)', async () => {
  const erin = await register('erin');
  const strong = 'Date,Workout Name,Duration,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,Notes,Workout Notes,RPE\n'
    + '2025-03-01 18:00:00,"Push, lourd",1h 5m,Bench Press (Barbell),1,100,5,0,0,,,8\n'
    + '2025-03-01 18:00:00,"Push, lourd",1h 5m,Bench Press (Barbell),2,100,5,0,0,,,\n'
    + '2025-03-01 18:00:00,"Push, lourd",1h 5m,Zercher Lunge Machin,1,40,8,0,0,,,\n'
    + '2025-03-03 18:00:00,Legs,50m,Squat (Barbell),W,60,8,0,0,,,\n'
    + '2025-03-03 18:00:00,Legs,50m,Squat (Barbell),1,120,5,0,0,,,\n';
  const r = await ok('/import', erin, 'POST', { csv: strong, unit: 'lb' });
  assert.deepEqual([r.format, r.imported, r.created], ['Strong', 2, 1]);
  const again = await ok('/import', erin, 'POST', { csv: strong, unit: 'lb' });
  assert.equal(again.skipped, 2);
  const mine = await ok(`/users/${(await ok('/me', erin)).user.id}/workouts`, erin);
  const push = mine.find((x) => x.title === 'Push, lourd');
  assert.equal(push.visibility, 'private');
  assert.equal(push.duration_s, 3900);
  assert.equal(push.exercises[0].name, 'Développé couché');
  assert.equal(push.exercises[0].sets[0].weight, 45.36); // 100 lb
  const legs = mine.find((x) => x.title === 'Legs');
  assert.equal(legs.exercises[0].sets[0].kind, 'W');
  const hevy = '"title","start_time","end_time","description","exercise_title","superset_id","exercise_notes","set_index","set_type","weight_kg","reps","distance_km","duration_seconds","rpe"\n'
    + '"Pull","12 Mar 2025, 18:02","12 Mar 2025, 19:10","","Pull Up","","","0","normal","","10","","",""\n'
    + '"Pull","12 Mar 2025, 18:02","12 Mar 2025, 19:10","","Plank","","","0","normal","","","","60",""\n';
  const h = await ok('/import', erin, 'POST', { csv: hevy, visibility: 'public' });
  assert.deepEqual([h.format, h.imported, h.created], ['Hevy', 1, 0]);
  assert.equal((await call('/import', erin, 'POST', { csv: 'a,b\n1,2' })).status, 400);
});
