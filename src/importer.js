// Import d'historique depuis un CSV Strong, Hevy ou un export Fonte.
// Renvoie des séances triées de la plus ancienne à la plus récente.

export function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0);
  const delim = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

export function parseDate(s) {
  s = String(s || '').trim();
  // 2024-05-12 18:03:21 ou ISO
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return s.includes('T') && /Z|[+-]\d{2}:?\d{2}$/.test(s) ? Date.parse(s) : new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)).getTime();
  // Hevy : « 12 May 2024, 18:03 »
  m = s.match(/^(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4}),? (\d{1,2}):(\d{2})/);
  if (m && MONTHS[m[2].toLowerCase()] !== undefined) return new Date(+m[3], MONTHS[m[2].toLowerCase()], +m[1], +m[4], +m[5]).getTime();
  // 12/05/2024 18:03
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{2}))?/);
  if (m) return new Date(+m[3], +m[2] - 1, +m[1], +(m[4] || 0), +(m[5] || 0)).getTime();
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
}

// Strong : « 1h 5m », « 45m », « 3600 »
function parseDuration(s) {
  s = String(s || '').trim();
  if (/^\d+$/.test(s)) return +s;
  const h = s.match(/(\d+)\s*h/), mn = s.match(/(\d+)\s*m/), sec = s.match(/(\d+)\s*s/);
  return (h ? +h[1] * 3600 : 0) + (mn ? +mn[1] * 60 : 0) + (sec ? +sec[1] : 0);
}

const n = (v) => {
  const x = parseFloat(String(v ?? '').replace(',', '.'));
  return Number.isFinite(x) ? x : 0;
};

export function importCsv(text, unit = 1) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw Object.assign(new Error('Fichier vide ou illisible'), { status: 400 });
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (...names) => { for (const nm of names) { const i = head.indexOf(nm); if (i >= 0) return i; } return -1; };
  let format;
  if (col('exercise_title') >= 0) format = 'Hevy';
  else if (col('exercise name') >= 0) format = 'Strong';
  else if (col('exercice') >= 0 && col('seance') >= 0) format = 'Fonte';
  else throw Object.assign(new Error('Format non reconnu : exporte depuis Strong, Hevy ou Fonte (CSV)'), { status: 400 });

  const C = format === 'Hevy' ? {
    title: col('title'), start: col('start_time'), end: col('end_time'), notes: col('description'), ex: col('exercise_title'),
    exNotes: col('exercise_notes'), type: col('set_type'), kg: col('weight_kg'), lbs: col('weight_lbs'), reps: col('reps'), sec: col('duration_seconds'), rpe: col('rpe')
  } : format === 'Strong' ? {
    title: col('workout name'), start: col('date'), dur: col('duration', 'workout duration'), notes: col('workout notes'), ex: col('exercise name'),
    exNotes: col('notes'), order: col('set order'), kg: col('weight', 'weight (kg)'), lbs: col('weight (lbs)'), reps: col('reps'), sec: col('seconds'), rpe: col('rpe')
  } : {
    title: col('seance'), start: col('date'), durMin: col('duree_min'), ex: col('exercice'), type: col('type'), kg: col('poids_kg'), reps: col('reps'), sec: col('secondes'), rpe: col('rpe')
  };
  const get = (r, i) => (i >= 0 ? (r[i] ?? '').trim() : '');

  const byKey = new Map();
  for (const r of rows.slice(1)) {
    const started = parseDate(get(r, C.start));
    if (!started) continue;
    const title = get(r, C.title) || 'Séance';
    const key = `${started}|${title}`;
    let w = byKey.get(key);
    if (!w) {
      let duration = 0;
      if (C.end >= 0) { const e = parseDate(get(r, C.end)); if (e && e > started) duration = Math.round((e - started) / 1000); }
      if (C.dur >= 0) duration = parseDuration(get(r, C.dur));
      if (C.durMin >= 0) duration = Math.round(n(get(r, C.durMin)) * 60);
      w = { title, notes: get(r, C.notes), started_at: started, duration_s: Math.min(duration, 86400), exercises: [] };
      byKey.set(key, w);
    }
    const exName = get(r, C.ex);
    if (!exName) continue;
    let ex = w.exercises[w.exercises.length - 1];
    if (!ex || ex.name !== exName) { ex = { name: exName, notes: get(r, C.exNotes), sets: [] }; w.exercises.push(ex); }
    // type de série
    let kind = 'N';
    const t = get(r, C.type).toLowerCase();
    if (format === 'Hevy') kind = t === 'warmup' ? 'W' : t === 'dropset' ? 'D' : t === 'failure' ? 'F' : 'N';
    if (format === 'Fonte') kind = ['N', 'W', 'D', 'F'].includes(get(r, C.type)) ? get(r, C.type) : 'N';
    if (format === 'Strong' && get(r, C.order).toUpperCase() === 'W') kind = 'W';
    if (format === 'Strong' && get(r, C.order).toUpperCase() === 'D') kind = 'D';
    // charge (kg) : colonne kg prioritaire, sinon livres converties
    let weight = C.kg >= 0 && get(r, C.kg) !== '' ? n(get(r, C.kg)) * (format === 'Strong' ? unit : 1) : C.lbs >= 0 ? n(get(r, C.lbs)) * 0.45359237 : 0;
    weight = Math.round(weight * 100) / 100;
    const reps = Math.round(n(get(r, C.reps)));
    const seconds = Math.round(n(get(r, C.sec)));
    const rpe = n(get(r, C.rpe)) || null;
    if (reps <= 0 && seconds <= 0) continue;
    ex.sets.push({ kind, weight: Math.max(0, Math.min(weight, 2000)), reps: Math.min(reps, 1000), seconds: Math.min(seconds, 86400), rpe: rpe && rpe >= 1 && rpe <= 10 ? rpe : null });
  }
  const workouts = [...byKey.values()].filter((w) => w.exercises.some((e) => e.sets.length)).sort((a, b) => a.started_at - b.started_at);
  return { format, workouts };
}
