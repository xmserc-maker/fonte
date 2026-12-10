// Vérifie que supabase/setup.sql se charge dans un vrai Postgres (PGlite) : npm run check:sql
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../public/local/setup.sql', import.meta.url), 'utf8');
const db = await PGlite.create();
try {
  await db.exec(sql);
  const n = (await db.query('select count(*)::int as n from public.exercises')).rows[0].n;
  console.log(`✓ schéma chargé, ${n} exercices`);
} catch (e) {
  const pos = Number(e.position) || 0;
  const line = sql.slice(0, pos).split('\n').length;
  console.error(`✗ ${e.message} (ligne ${line} de public/local/setup.sql)${e.where ? '\n  ' + e.where : ''}`);
  console.error(sql.split('\n').slice(Math.max(0, line - 3), line + 2).join('\n'));
  process.exit(1);
}
