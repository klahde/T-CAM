/**
 * auto-tag.mjs — tag every visit by itself, and step aside the moment you do.
 *
 * An automatic tag counts like any other, so every page fills in with nobody
 * opening Review. It is stored with source 'assist', so what the app decided and
 * what you said are never mixed up. Tag, change, remove or agree with a visit and
 * the app leaves that visit alone from then on.
 *
 * WHAT IT GOES BY. Which animal: the camera's own word. Buck or doe: the camera's
 * word too, except that when it says buck, the animal is compared with the bucks and
 * does you tagged yourself. On real photos the camera alone called several does
 * bucks. `track()` measures how often this is right on visits you tagged, leaving
 * each one out of what it learned from, and Review shows that number.
 *
 * WHAT IT DOES NOT DO. It never says which deer it is. On these small night photos,
 * two pictures of one deer seconds apart look no more alike than two different deer.
 * Likely pairs are put side by side instead (see likelyPairs in compare.mjs).
 */
import { VENDOR_SPECIES } from './db.mjs';
import { fact, saveFact } from './history.mjs';
import { looksFor, lookAtPhotos } from './recognize.mjs';

const OFF = 'auto-tag-off', TRACK = 'auto-tag-track';
/** The last measured record, worked out after each sync because it is slow. */
export const record = db => fact(db, TRACK);
export const isOn = db => fact(db, OFF) !== true;
export const setOn = (db, on) => { saveFact(db, OFF, !on); return isOn(db); };

/** Fewer than this many of each and there is nothing to compare with yet. */
export const ENOUGH = 5;
/** Sure enough to count two animals in one photo as two. */
const COUNT_SURE = 0.6;
/** Bucks carry antlers you can see from about July to the end of December. Outside that, no antlers says nothing. */
export const antlered = iso => { const m = new Date(iso).getMonth() + 1; return m >= 7; };

const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const mean = list => { const m = new Float64Array(list[0].length); for (const v of list) for (let i = 0; i < m.length; i++) m[i] += v[i] / list.length; return m; };

/** A straight line between bucks and does, each side counted equally. Null until there are enough of both. */
export function learn(examples) {
  const bucks = examples.filter(e => e.buck).length, does = examples.length - bucks;
  if (bucks < ENOUGH || does < ENOUGH) return null;
  const mid = mean(examples.map(e => e.read)), X = examples.map(e => Float64Array.from(e.read, (v, i) => v - mid[i])), n = X.length;
  const A = X.map((a, i) => [...X.map((b, j) => dot(a, b) + (i === j ? (examples[i].buck ? bucks : does) * 2 / n : 0)), examples[i].buck ? 1 : -1]);
  for (let i = 0; i < n; i++) for (let r = i + 1; r < n; r++) { const f = A[r][i] / A[i][i]; if (f) for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c]; }
  const w = new Float64Array(mid.length);
  for (let i = n - 1; i >= 0; i--) { let s = A[i][n]; for (let c = i + 1; c < n; c++) s -= A[i][c] * A[c][n]; A[i][n] = s / A[i][i]; for (let k = 0; k < w.length; k++) w[k] += A[i][n] * X[i][k]; }
  const off = dot(w, mid);
  return read => dot(w, read) - off;
}

/** Everything known about one visit before anyone tags it. */
export function evidence(db, visit) {
  const words = new Map();
  for (const r of db.prepare(`SELECT d.photo_id AS id, d.species FROM detections d JOIN photos p ON p.id = d.photo_id WHERE p.visit_id = ? AND d.source = 'camera-ai'`).all(visit.id)) {
    const w = String(r.species ?? '').trim().toLowerCase(); if (!words.has(w)) words.set(w, new Set()); words.get(w).add(r.id);
  }
  const looks = looksFor(db, visit.id), animals = looks.flatMap(l => (l.seen ?? []).filter(a => a.kind === 'animal').map(a => ({ ...a, photoId: l.id })));
  const reads = animals.filter(a => a.read).map(a => a.read);
  return { at: visit.started_at, words, looks, animals, read: reads.length ? mean(reads) : null,
    together: Math.max(0, ...looks.map(l => (l.seen ?? []).filter(a => a.kind === 'animal' && a.sure >= COUNT_SURE).length)) };
}

/** The tags for one visit, and why in a few words. Null when there is nothing to go on yet. */
export function decide(e, line = null) {
  const photo = ids => e.animals.filter(a => !ids || ids.has(a.photoId)).sort((a, b) => b.sure - a.sure)[0]?.photoId ?? (ids ? [...ids][0] : e.looks[0]?.id);
  const on = new Map();
  for (const [w, ids] of e.words) { const s = Object.hasOwn(VENDOR_SPECIES, w) ? VENDOR_SPECIES[w] : null; if (s) on.set(s, new Set([...(on.get(s) ?? []), ...ids])); }
  const n = Math.max(1, e.together);
  // It sees coyotes in the odd frame of a deer. A deer in any frame was a deer every time.
  const species = on.has('deer') ? 'deer' : [...on].sort((a, b) => b[1].size - a[1].size)[0]?.[0] ?? null;
  if (species === 'deer') {
    const said = ['buck', 'doe', 'fawn'].filter(w => e.words.has(w)), at = photo(on.get('deer'));
    if (said.includes('buck')) {
      const s = line && e.read ? line(e.read) : null;
      if (s !== null && s < 0) return { tags: [{ photoId: at, species, count: n, sex: antlered(e.at) ? 'doe' : 'unknown' }], why: 'The camera said buck, but it looks more like the does you tagged.' };
      const one = photo(e.words.get('buck')), tags = [{ photoId: one, species, count: 1, sex: 'buck' }];
      if (n > 1) tags.push({ photoId: one, species, count: n - 1, sex: 'unknown' });
      return { tags, why: s === null ? 'The camera said buck.' : 'The camera said buck, and it looks like the bucks you tagged.' };
    }
    if (said.length === 1) return { tags: [{ photoId: at, species, count: n, sex: said[0] }], why: `The camera said ${said[0]}.` };
    return antlered(e.at) ? { tags: [{ photoId: at, species, count: n, sex: 'doe' }], why: 'The camera said deer and saw no antlers.' }
      : { tags: [{ photoId: at, species, count: n, sex: 'unknown' }], why: 'A deer. At this time of year, no antlers does not mean doe.' };
  }
  if (species) return { tags: [{ photoId: photo(on.get(species)), species, count: n, sex: null }], why: `The camera said ${species}.` };
  if (e.animals.length) return { tags: [{ photoId: photo(), species: 'other', count: n, sex: null }], why: 'There is an animal, but nothing said which kind.' };
  // Only when every photo was really looked at. An unread photo is not an empty one.
  if (!e.looks.length || e.looks.some(l => !l.seen)) return null;
  const who = e.looks.some(l => l.seen.some(a => a.kind === 'person')) ? 'A person, no animal.' : e.looks.some(l => l.seen.some(a => a.kind === 'vehicle')) ? 'A vehicle, no animal.' : 'No animal in it.';
  return { tags: [], why: who };
}

/** Visits where you said plainly buck or doe, with what the animal looked like. */
function lessons(db) {
  return db.prepare(`SELECT v.id, v.started_at, MAX(d.sex = 'buck') AS buck, MAX(d.sex = 'doe') AS doe FROM visits v JOIN photos p ON p.visit_id = v.id JOIN detections d ON d.photo_id = p.id
    WHERE d.source = 'manual' AND d.confirmed = 1 AND d.sex IN ('buck', 'doe') GROUP BY v.id ORDER BY v.started_at DESC LIMIT 300`).all().map(v => ({ ...v, e: evidence(db, v), mixed: v.buck === v.doe }));
}
const examples = list => list.filter(v => !v.mixed && v.e.read).map(v => ({ id: v.id, buck: v.buck === 1, read: v.e.read }));

/** How often this would have agreed with you, each visit judged without having learned from it. */
export function track(db) {
  const all = lessons(db), ex = examples(all); let of = 0, right = 0;
  // Naming a buck the app found is not a check of its work, so it earns no marks for that.
  const unchecked = new Set(db.prepare('SELECT a.visit_id id FROM auto_visits a JOIN visits v ON v.id = a.visit_id WHERE a.why IS NOT NULL AND v.reviewed_at IS NULL').all().map(r => r.id));
  for (const v of all) {
    if (unchecked.has(v.id)) continue;
    // Learning is the slow part, and only a buck claim uses it.
    const line = v.e.words.has('buck') && v.e.read ? learn(ex.filter(x => x.id !== v.id)) : null;
    const said = decide(v.e, line)?.tags.map(t => t.sex) ?? []; if (v.mixed || !said.some(s => s === 'buck' || s === 'doe')) continue;
    of++; if (said.includes(v.buck ? 'buck' : 'doe')) right++;
  }
  return { of, right };
}

/** Tag every visit nobody has touched. Rows that would come out the same are left as they are. */
export function tagVisits(db) {
  if (!isOn(db)) return { tagged: 0, empty: 0, unsure: 0, changed: 0, off: true };
  const todo = db.prepare(`SELECT v.id, v.started_at FROM visits v LEFT JOIN auto_visits a ON a.visit_id = v.id WHERE v.reviewed_at IS NULL AND COALESCE(a.off, 0) = 0
    AND NOT EXISTS (SELECT 1 FROM photos p JOIN detections d ON d.photo_id = p.id WHERE p.visit_id = v.id AND d.source = 'manual')`).all();
  const n = { tagged: 0, empty: 0, unsure: 0, changed: 0 };
  // A late photo can join a visit the app tagged to one you tagged. Yours stands.
  // Where you only answered for one deer (off), the others the app counted stay.
  const stale = db.prepare(`DELETE FROM detections WHERE source = 'assist' AND photo_id IN (SELECT p.id FROM photos p JOIN photos q ON q.visit_id = p.visit_id JOIN detections m ON m.photo_id = q.id AND m.source = 'manual'
    WHERE NOT EXISTS (SELECT 1 FROM auto_visits a WHERE a.visit_id = p.visit_id AND a.off = 1))`);
  const line = todo.length ? learn(examples(lessons(db))) : null;
  const have = db.prepare(`SELECT d.id, d.photo_id, d.species, d.count, d.sex FROM detections d JOIN photos p ON p.id = d.photo_id WHERE p.visit_id = ? AND d.source = 'assist' ORDER BY d.id`);
  const add = db.prepare(`INSERT INTO detections (photo_id, species, count, sex, source, confirmed, created_at) VALUES (?, ?, ?, ?, 'assist', 1, ?)`);
  const note = db.prepare('INSERT INTO auto_visits (visit_id, why, at) VALUES (?, ?, ?) ON CONFLICT (visit_id) DO UPDATE SET why = excluded.why, at = excluded.at');
  db.exec('BEGIN IMMEDIATE');
  try {
    stale.run();
    for (const v of todo) {
      const d = decide(evidence(db, v), line), was = have.all(v.id), at = new Date().toISOString();
      if (!d) { n.unsure++; continue; }
      if (d.tags.length) n.tagged++; else n.empty++;
      const key = t => [t.photoId ?? t.photo_id, t.species, t.count, t.sex].join('|');
      if (was.map(key).sort().join() !== d.tags.map(key).sort().join()) {
        n.changed++;
        for (const r of was) db.prepare('DELETE FROM detections WHERE id = ?').run(r.id);
        for (const t of d.tags) add.run(t.photoId, t.species, t.count, t.sex, at);
      }
      note.run(v.id, d.why, at);
    }
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return n;
}

/** After every sync: look at what is new, then tag it. */
export async function sortPhotos(db, { out, eyes } = {}) {
  const seen = await lookAtPhotos(db, eyes ? { out, eyes } : { out });
  const r = tagVisits(db);
  if (!r.off) saveFact(db, TRACK, track(db));
  return { ...seen, ...r };
}
