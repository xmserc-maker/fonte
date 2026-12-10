// Génère supabase/exercises.sql (bibliothèque) et supabase/setup.sql (schéma + bibliothèque, à coller
// une seule fois dans Supabase > SQL Editor). Usage : npm run build:sql
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BASE_EXERCISES } from '../src/exercises.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const q = (v) => (v === null || v === undefined ? 'null' : `'${String(v).replace(/'/g, "''")}'`);
const j = (v) => `${q(JSON.stringify(v))}::jsonb`;

const rows = BASE_EXERCISES.map((e) => `  (${q(e.name)}, ${q(e.muscle)}, ${q(e.equipment)}, ${q(e.type)}, ${j(e.secondary)}, ${q(e.img)}, ${j(e.steps)}, ${j(e.tips)}, ${j(e.aliases)})`);
const exercises = `-- Bibliothèque d'exercices (photos : free-exercise-db, domaine public)
insert into public.exercises (name, muscle, equipment, type, secondary, img, steps, tips, aliases) values
${rows.join(',\n')}
on conflict (name) where owner_id is null do update set
  muscle = excluded.muscle, equipment = excluded.equipment, type = excluded.type, secondary = excluded.secondary,
  img = excluded.img, steps = excluded.steps, tips = excluded.tips, aliases = excluded.aliases;
`;
writeFileSync(join(root, 'supabase', 'exercises.sql'), exercises);
const schema = readFileSync(join(root, 'supabase', 'schema.sql'), 'utf8');
writeFileSync(join(root, 'supabase', 'setup.sql'), `${schema}\n\n${exercises}`);
// Copie servie au mode local (navigateur)
writeFileSync(join(root, 'public', 'local', 'setup.sql'), `${readFileSync(join(root, 'supabase', 'local-shim.sql'), 'utf8')}\n${schema}\n\n${exercises}`);
console.log(`✓ ${BASE_EXERCISES.length} exercices → supabase/setup.sql et public/local/setup.sql`);
