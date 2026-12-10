// Convertit un carnet texte (notes de salle) en fichier d'import Fonte (.fonte.json).
// Usage : node scripts/convert-notes.js "<carnet.txt>" <année> [sortie.fonte.json]
// Les abréviations, le matériel et les cas particuliers suivent les réponses de l'utilisateur.
import { readFileSync, writeFileSync } from 'node:fs';

const [, , input, yearArg, outArg] = process.argv;
if (!input) { console.error('Usage : node scripts/convert-notes.js carnet.txt 2026 [sortie.fonte.json]'); process.exit(1); }
const YEAR = Number(yearArg) || new Date().getFullYear();
const HOUR = 22, DURATION_MIN = 75, VISIBILITY = 'public';

const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
// abréviation → [exercice de la bibliothèque, groupe pour le titre, type]
const EX = {
  dm: ['Développé haltères assis', 'Épaules'],
  eo: ['Oiseau', 'Épaules'],
  el: ['Élévations latérales', 'Épaules'],
  'ext tri': ['Pushdown barre', 'Triceps'],
  'ext triceps': ['Pushdown barre', 'Triceps'],
  triceps: ['Pushdown barre', 'Triceps'],
  dips: ['Dips', 'Triceps', 'bodyweight'],
  traction: ['Tractions', 'Dos', 'bodyweight'],
  tractions: ['Tractions', 'Dos', 'bodyweight'],
  th: ['Tirage horizontal', 'Dos'],
  rowing: ['Rowing haltère un bras', 'Dos'],
  dc: ['Développé couché haltères', 'Pecs'],
  dci: ['Développé incliné haltères', 'Pecs'],
  cn: ['Curl haltères', 'Biceps'],
  cm: ['Curl marteau', 'Biceps']
};
const GROUP_ORDER = ['Pecs', 'Épaules', 'Dos', 'Biceps', 'Triceps'];
const MONTHS = { sept: 8, septembre: 8, oct: 9, octobre: 9, nov: 10, novembre: 10, dec: 11, decembre: 11, aout: 7, janv: 0, janvier: 0 };

// Cas particuliers, réglés avec l'utilisateur
const MISSING_WEIGHT = { '16/9 dm': 26 };
const SPECIAL = {
  // 3 sept : 11, 11, 6 à 27 kg puis une série de 6 à 16,5 kg
  '3/9 ext tri': [{ weight: 27, reps: 11 }, { weight: 27, reps: 11 }, { weight: 27, reps: 6 }, { kind: 'D', weight: 16.5, reps: 6 }],
  '3/9 dips': [{ kind: 'F', weight: 0, reps: 6 }],
  // 28 sept : « le 8ème soit 27kg ou 54kg » → 54 kg
  '28/9 th': [10, 10, 10, 10].map((reps) => ({ weight: 54, reps })),
  // 7 déc : « CM : 10 » → 2 séries de 10 à 26 kg
  '7/12 cm': [{ weight: 26, reps: 10 }, { weight: 26, reps: 10 }]
};

// Découpe « 10 10 7 8 - 20kg », « 3x12 - 12kg », « 8 7 - 24kg 8 10 -20kg », « 10 10 - 20kg - 18kg »…
function parseSets(text, key, isBodyweight) {
  const t = text.replace(/,/g, '.').replace(/(\d)\s*k[gh]\b/gi, '$1kg').replace(/~.*$/, '');
  const tokens = t.match(/\d+(?:\.\d+)?\s*x\s*\d+|\d+(?:\.\d+)?kg|pdc|\d+(?:\.\d+)?/gi) || [];
  const sets = [];
  let pending = [], lastWeight = null, lastGroup = [];
  for (const tok of tokens) {
    if (/x/i.test(tok)) {
      const [a, b] = tok.toLowerCase().split('x').map((n) => Number(n.trim()));
      const [nSets, reps] = a <= 5 ? [a, b] : [b, a];
      for (let i = 0; i < nSets; i++) pending.push(reps);
    } else if (/kg$/i.test(tok) || /^pdc$/i.test(tok)) {
      const w = /pdc/i.test(tok) ? 0 : Number(tok.replace(/kg/i, ''));
      if (pending.length) {
        lastGroup = pending.map((reps) => ({ weight: w, reps }));
        sets.push(...lastGroup);
        pending = [];
      } else if (lastGroup.length) {
        // « 10 10 - 20kg - 18kg » : une 2e charge sans reps → la dernière série était à cette charge
        lastGroup[lastGroup.length - 1].weight = w;
      }
      lastWeight = w;
    } else pending.push(Number(tok));
  }
  if (pending.length) {
    const w = isBodyweight ? 0 : MISSING_WEIGHT[key] ?? lastWeight;
    if (w === null || w === undefined) throw new Error(`Poids manquant : ${key} « ${text} »`);
    sets.push(...pending.map((reps) => ({ weight: w, reps })));
  }
  return sets.filter((s) => s.reps > 0).map((s) => ({ kind: s.kind || 'N', ...s }));
}

// Repère « ABBR : … » (plusieurs exercices par ligne possibles)
const abbrRe = new RegExp(`(?:^|\\s|\\|)(${Object.keys(EX).sort((a, b) => b.length - a.length).map((k) => k.replace(/ /g, '\\s+')).join('|')})(?:\\s*:|(?=\\s+\\d))`, 'gi');

const lines = readFileSync(input, 'utf8').split(/\r?\n/);
const workouts = [];
let month = null, current = null;
const unknown = [];

for (const raw of lines) {
  const line = raw.replace(/\t/g, ' ').trim();
  if (!line) continue;
  const n = norm(line).replace(/\s+/g, ' ');
  // Date : « 3 septembre », « 6 », « 12 », « 1 octobre : », « 13 oct : »
  const d = n.match(/^(\d{1,2})\s*([a-z]+)?\s*:?\s*$/);
  if (d) {
    if (d[2]) { if (MONTHS[d[2]] === undefined) { unknown.push(line); continue; } month = MONTHS[d[2]]; }
    if (month === null) continue;
    const date = new Date(YEAR, month, Number(d[1]), HOUR, 0, 0);
    current = { date, day: Number(d[1]), month, exercises: [] };
    workouts.push(current);
    continue;
  }
  if (!current) continue;
  // retire les en-têtes de groupe (« Épaule : », « Pec : », « Truceps : »…) suivis d'un exercice
  const body = n.replace(/^(epaules?|pecs?|dos|biceps|truceps)\s*:\s*/, '').replace(/^triceps\s*:\s*(?=ext)/, '');
  if (!body || /^(epaules?|pecs?|dos|biceps|triceps|truceps)\s*:?$/.test(body)) continue;
  if (/^seance a remplir/.test(body)) continue;
  const starts = [];
  let m;
  abbrRe.lastIndex = 0;
  while ((m = abbrRe.exec(body))) starts.push({ abbr: m[1].replace(/\s+/g, ' '), at: m.index, end: abbrRe.lastIndex });
  if (!starts.length) { unknown.push(`${current.day}/${current.month + 1} : ${line}`); continue; }
  starts.forEach((s, i) => {
    const text = body.slice(s.end, i + 1 < starts.length ? starts[i + 1].at : undefined).replace(/\|\s*$/, '');
    const [name, group, type] = EX[s.abbr];
    const key = `${current.day}/${current.month + 1} ${s.abbr === 'triceps' || s.abbr === 'ext triceps' ? 'ext tri' : s.abbr}`;
    const sets = SPECIAL[key] ? SPECIAL[key].map((x) => ({ kind: 'N', ...x })) : parseSets(text, key, type === 'bodyweight');
    if (!sets.length) { unknown.push(`${key} : ${text}`); return; }
    current.exercises.push({ name, group, sets });
  });
}

const out = workouts.filter((w) => w.exercises.length).map((w) => {
  const groups = GROUP_ORDER.filter((g) => w.exercises.some((e) => e.group === g));
  const volume = w.exercises.reduce((v, e) => v + e.sets.reduce((s, x) => s + x.weight * x.reps, 0), 0);
  return {
    title: groups.join(' · ') || 'Séance',
    date: `${w.date.getFullYear()}-${String(w.month + 1).padStart(2, '0')}-${String(w.day).padStart(2, '0')}`,
    started_at: w.date.getTime(),
    duration_s: DURATION_MIN * 60,
    visibility: VISIBILITY,
    exercises: w.exercises.map((e) => ({ name: e.name, sets: e.sets })),
    _volume: Math.round(volume)
  };
});

// Séances types : rien n'est inventé, juste les exercices et séries habituels du carnet
const ROUTINES = [
  { name: 'Épaules · Biceps', exercises: [['Développé haltères assis', 4, 8, 240], ['Oiseau', 3, 15, 135], ['Élévations latérales', 3, 12, 135], ['Curl haltères', 2, 10, 135], ['Curl marteau', 2, 10, 135]] },
  { name: 'Pecs · Biceps', exercises: [['Développé couché haltères', 4, 8, 240], ['Développé incliné haltères', 3, 10, 240], ['Curl haltères', 2, 10, 135], ['Curl marteau', 2, 10, 135]] },
  { name: 'Dos · Triceps', exercises: [['Tractions', 4, 10, 240], ['Tirage horizontal', 4, 10, 240], ['Pushdown barre', 4, 10, 135]] }
].map((r) => ({ name: r.name, exercises: r.exercises.map(([name, n, reps, rest]) => ({ name, rest, sets: Array.from({ length: n }, () => ({ kind: 'N', reps, weight: 0 })) })) }));

const file = { format: 'fonte', version: 1, source: 'Carnet texte', workouts: out.map(({ _volume, ...w }) => w), routines: ROUTINES };
const dest = outArg || input.replace(/\.txt$/i, '') + '.fonte.json';
writeFileSync(dest, JSON.stringify(file, null, 2));
console.log(`✓ ${out.length} séances, ${out.reduce((n, w) => n + w.exercises.reduce((m, e) => m + e.sets.length, 0), 0)} séries → ${dest}`);
for (const w of out) console.log(`  ${w.date}  ${w.title.padEnd(26)} ${w.exercises.map((e) => `${e.name.split(' ')[0]}:${e.sets.map((s) => `${s.reps}@${s.weight}${s.kind !== 'N' ? s.kind : ''}`).join(',')}`).join('  ')}`);
if (unknown.length) { console.log('⚠ Lignes non comprises :'); unknown.forEach((u) => console.log('  ' + u)); }
