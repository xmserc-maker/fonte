import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { BASE_EXERCISES } from './exercises.js';

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      bio TEXT NOT NULL DEFAULT '',
      color INTEGER NOT NULL DEFAULT 0,
      default_rest INTEGER NOT NULL DEFAULT 90,
      weekly_goal INTEGER NOT NULL DEFAULT 3,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS exercises (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      muscle TEXT NOT NULL,
      equipment TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'weight',
      owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS workouts (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      started_at INTEGER NOT NULL,
      duration_s INTEGER NOT NULL DEFAULT 0,
      volume REAL NOT NULL DEFAULT 0,
      sets_count INTEGER NOT NULL DEFAULT 0,
      prs TEXT NOT NULL DEFAULT '[]',
      visibility TEXT NOT NULL DEFAULT 'public',
      feeling INTEGER,
      client_id TEXT UNIQUE,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_workouts_user ON workouts(user_id, started_at DESC);
    CREATE TABLE IF NOT EXISTS workout_exercises (
      id INTEGER PRIMARY KEY,
      workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
      exercise_id INTEGER NOT NULL REFERENCES exercises(id),
      position INTEGER NOT NULL,
      notes TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_we_workout ON workout_exercises(workout_id);
    CREATE INDEX IF NOT EXISTS idx_we_exercise ON workout_exercises(exercise_id);
    CREATE TABLE IF NOT EXISTS sets (
      id INTEGER PRIMARY KEY,
      we_id INTEGER NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
      position INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'N',
      weight REAL NOT NULL DEFAULT 0,
      reps INTEGER NOT NULL DEFAULT 0,
      seconds INTEGER NOT NULL DEFAULT 0,
      rpe REAL
    );
    CREATE INDEX IF NOT EXISTS idx_sets_we ON sets(we_id);
    CREATE TABLE IF NOT EXISTS routines (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      data TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS follows (
      follower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      followee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (follower_id, followee_id)
    );
    CREATE INDEX IF NOT EXISTS idx_follows_followee ON follows(followee_id);
    CREATE TABLE IF NOT EXISTS likes (
      workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (workout_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS comments (
      id INTEGER PRIMARY KEY,
      workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_comments_workout ON comments(workout_id);
    CREATE TABLE IF NOT EXISTS conversations (
      id INTEGER PRIMARY KEY,
      name TEXT,
      is_group INTEGER NOT NULL DEFAULT 0,
      dm_key TEXT UNIQUE,
      created_at INTEGER NOT NULL,
      last_message_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS conversation_members (
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      last_read_id INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (conversation_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_cm_user ON conversation_members(user_id);
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY,
      conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      body TEXT NOT NULL DEFAULT '',
      workout_id INTEGER REFERENCES workouts(id) ON DELETE SET NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, id);
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      actor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      workout_id INTEGER REFERENCES workouts(id) ON DELETE CASCADE,
      body TEXT NOT NULL DEFAULT '',
      read INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, id DESC);
    CREATE TABLE IF NOT EXISTS bodyweights (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      weight REAL NOT NULL,
      date TEXT NOT NULL,
      UNIQUE (user_id, date)
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS measurements (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL,
      value REAL NOT NULL,
      date TEXT NOT NULL,
      UNIQUE (user_id, kind, date)
    );
  `);

  // Migrations douces (colonnes ajoutées après la v1)
  const addColumn = (table, col, def) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };
  addColumn('exercises', 'secondary', "TEXT NOT NULL DEFAULT '[]'");
  addColumn('exercises', 'img', 'TEXT');
  addColumn('exercises', 'steps', "TEXT NOT NULL DEFAULT '[]'");
  addColumn('exercises', 'tips', "TEXT NOT NULL DEFAULT '[]'");
  addColumn('exercises', 'aliases', "TEXT NOT NULL DEFAULT '[]'");
  addColumn('workout_exercises', 'superset', 'INTEGER');

  // Bibliothèque de base synchronisée à chaque démarrage (les id existants sont conservés)
  const find = db.prepare('SELECT id FROM exercises WHERE owner_id IS NULL AND name = ?');
  const upd = db.prepare('UPDATE exercises SET muscle=?, equipment=?, type=?, secondary=?, img=?, steps=?, tips=?, aliases=? WHERE id=?');
  const ins = db.prepare('INSERT INTO exercises (name, muscle, equipment, type, secondary, img, steps, tips, aliases) VALUES (?,?,?,?,?,?,?,?,?)');
  tx(db, () => {
    for (const e of BASE_EXERCISES) {
      const vals = [e.muscle, e.equipment, e.type, JSON.stringify(e.secondary), e.img, JSON.stringify(e.steps), JSON.stringify(e.tips), JSON.stringify(e.aliases)];
      const row = find.get(e.name);
      if (row) upd.run(...vals, row.id);
      else ins.run(e.name, ...vals);
    }
  });
  return db;
}

// Petit utilitaire de transaction
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
