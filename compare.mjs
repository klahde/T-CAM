/**
 * compare.mjs — are these two the same deer?
 *
 * One row for every deer you tagged by itself, with all the frames of that visit,
 * because the frame that was tagged is often not the one that shows his antlers.
 * A tag that counts several animals is left out: it is not one deer.
 *
 * You decide. `likelyPairs` picks which two to put in front of you, from the points,
 * the time between them and the camera. It does not go by looks: tested on real
 * photos, two pictures of one deer were no more alike to the computer than two of
 * different deer. Every answer can be taken back.
 */

import { nextDeerName, upsertBuck, updateDetection } from './db.mjs';
import { fact, saveFact } from './history.mjs';

const UNDO = 'compare-undo';

const url = f => `/photos/${encodeURI(f.split(/[\\/]/).join('/'))}`;

export function comparable(db, { limit = 1500 } = {}) {
  const rows = db.prepare(`SELECT d.id, d.photo_id AS photoId, d.sex, d.points, d.buck_id AS buckId, b.name, p.visit_id AS visitId, p.taken_at AS at, p.camera_id AS cameraId, c.name AS camera
    FROM detections d JOIN photos p ON p.id = d.photo_id JOIN cameras c ON c.id = p.camera_id LEFT JOIN bucks b ON b.id = d.buck_id
    WHERE d.confirmed = 1 AND d.species = 'deer' AND d.count = 1 AND p.taken_at IS NOT NULL ORDER BY p.taken_at DESC, d.id DESC LIMIT ?`).all(limit);
  const cols = 'SELECT p.id, p.file_path, l.seen FROM photos p LEFT JOIN photo_looks l ON l.photo_id = p.id WHERE p.file_path IS NOT NULL AND';
  const inVisit = db.prepare(`${cols} p.visit_id = ? ORDER BY p.taken_at, p.id`), alone = db.prepare(`${cols} p.id = ?`), seen = new Map();
  const items = [];
  for (const r of rows) {
    if (r.visitId !== null && !seen.has(r.visitId)) seen.set(r.visitId, inVisit.all(r.visitId));
    const list = r.visitId === null ? alone.all(r.photoId) : seen.get(r.visitId);
    if (!list.length) continue;
    const frames = list.map(f => ({ id: f.id, file: url(f.file_path), ...where(f.seen) }));
    // The biggest view of it, out of the photos where it stands alone. Two animals, and nobody knows which one was tagged.
    const best = frames.reduce((b, f, i) => (f.area > (frames[b]?.area ?? 0) ? i : b), -1);
    items.push({ ...r, frames: frames.map(({ area, ...f }) => f), first: best >= 0 ? best : Math.max(0, list.findIndex(f => f.id === r.photoId)) });
  }
  const apart = db.prepare('SELECT a, b FROM deer_apart').all().map(x => [x.a, x.b]);
  return { items, likely: pairs(items, apart).slice(0, 12), deer: db.prepare('SELECT id, name, sex, points FROM bucks ORDER BY name').all(),
    apart, undo: fact(db, UNDO)?.says ?? null };
}

/** Where the animal stands in a photo, when there is exactly one. */
const where = seen => {
  const all = seen ? JSON.parse(seen).filter(a => a.kind === 'animal') : [];
  if (all.length !== 1) return { box: null, area: 0 };
  const [a, b, c, d] = all[0].box;
  return { box: all[0].box, area: (c - a) * (d - b) };
};

const DAY = 86400000;
/** Antlers are grown new each summer, so two photos are compared only within one fall and winter. */
const rack = at => { const d = new Date(Date.parse(at) - 6 * 3600000); return d.getUTCFullYear() - (d.getUTCMonth() < 6 ? 1 : 0); };
const ago = ms => (ms < DAY ? 'within a day of each other' : `${Math.round(ms / DAY)} ${Math.round(ms / DAY) === 1 ? 'day' : 'days'} apart`);

/**
 * Bucks that could be the same one, the best bets first. Bucks only: does cannot be
 * told apart this way. Never two from one visit, two you already answered about, or
 * two whose points differ by more than one, which is as far as a blurry tine goes.
 */
export function pairs(items, apart) {
  const bucks = items.filter(x => x.sex === 'buck'), of = x => (x.buckId ? 'd' + x.buckId : 't' + x.id), no = new Set();
  const byId = new Map(items.map(x => [x.id, x]));
  for (const [a, b] of apart) if (byId.has(a) && byId.has(b)) no.add([of(byId.get(a)), of(byId.get(b))].sort().join());
  for (const x of items) for (const y of items) if (x.id < y.id && x.visitId !== null && x.visitId === y.visitId) no.add([of(x), of(y)].sort().join());
  const best = new Map();
  for (let i = 0; i < bucks.length; i++) for (let j = i + 1; j < bucks.length; j++) {
    const a = bucks[i], b = bucks[j], key = [of(a), of(b)].sort().join(), gap = Math.abs(Date.parse(a.at) - Date.parse(b.at));
    if (of(a) === of(b) || no.has(key) || rack(a.at) !== rack(b.at)) continue;
    const known = Boolean(a.points && b.points), off = known ? Math.abs(a.points - b.points) : null;
    if (off > 1) continue;
    // Days apart, plus what each doubt is worth in days. Two names already is a decision somebody made.
    const score = gap / DAY + (known ? off * 10 : 20) + (a.cameraId === b.cameraId ? 0 : 3) + (a.buckId && b.buckId ? 15 : 0);
    if (score > 45 || (best.has(key) && best.get(key).score <= score)) continue;
    const pts = !known ? 'Not all the points are counted' : off ? `${Math.min(a.points, b.points)} and ${Math.max(a.points, b.points)} points` : `Both have ${a.points} points`;
    best.set(key, { a: a.id, b: b.id, score, newest: a.at > b.at ? a.at : b.at, why: `${pts}, seen ${ago(gap)} ${a.cameraId === b.cameraId ? 'at the same camera' : 'at two cameras'}.` });
  }
  return [...best.values()].sort((x, y) => x.score - y.score);
}
export const likelyPairs = db => comparable(db).likely;

const tag = (db, id) => {
  const t = db.prepare(`SELECT d.*, p.visit_id, b.name AS deer FROM detections d JOIN photos p ON p.id = d.photo_id LEFT JOIN bucks b ON b.id = d.buck_id
    WHERE d.id = ? AND d.confirmed = 1 AND d.species = 'deer'`).get(id);
  if (!t) throw new Error('that photo is no longer tagged as a deer');
  if (t.count > 1) throw new Error('that tag counts several deer, so it is not one of them');
  return t;
};

/**
 * `keep` is needed only when both already have different names: which name is
 * right. Then every visit under the other name moves with it, because if these
 * two photos are one deer, so are the rest.
 */
export function answer(db, { a, b, same, keep = null }) {
  const one = tag(db, a), two = tag(db, b);
  if (one.id === two.id) throw new Error('that is the same photo twice');
  if (one.visit_id !== null && one.visit_id === two.visit_id) throw new Error('both were tagged in one visit, so they are two deer');
  const [lo, hi] = [one.id, two.id].sort((x, y) => x - y);
  const undo = { tags: [], made: null, removed: null, apart: null, rejoin: null };
  db.exec('BEGIN');
  try {
    let says;
    if (!same) {
      if (one.buck_id && one.buck_id === two.buck_id) throw new Error(`both are tagged ${one.deer}. Change one of them in Review first`);
      if (db.prepare('INSERT OR IGNORE INTO deer_apart (a, b, at) VALUES (?, ?, ?)').run(lo, hi, new Date().toISOString()).changes) undo.apart = [lo, hi];
      says = 'Marked as two different deer.';
    } else {
      const sexes = new Set([one.sex, two.sex].filter(s => s && s !== 'unknown'));
      if (sexes.size > 1) throw new Error(`one is tagged a ${one.sex} and the other a ${two.sex}. Fix that in Review first`);
      if (sexes.has('fawn')) throw new Error('a fawn is not kept track of by name');
      if (one.buck_id && one.buck_id === two.buck_id) throw new Error(`both are already ${one.deer}`);
      const put = (id, buckId) => {
        const was = db.prepare('SELECT d.buck_id, d.sex, d.points, d.source, p.visit_id FROM detections d JOIN photos p ON p.id = d.photo_id WHERE d.id = ?').get(id);
        // Two deer side by side in one visit cannot turn out to be one.
        if (was.visit_id !== null && db.prepare(`SELECT 1 FROM detections d JOIN photos p ON p.id = d.photo_id WHERE p.visit_id = ? AND d.buck_id = ? AND d.confirmed = 1 AND d.id <> ?`).get(was.visit_id, buckId, id)) {
          throw new Error('both deer were in one of these visits, so they are not the same');
        }
        undo.tags.push([id, was.buck_id, was.sex, was.points, buckId, was.source]);
        updateDetection(db, id, { buckId });
      };
      if (db.prepare('DELETE FROM deer_apart WHERE a = ? AND b = ?').run(lo, hi).changes) undo.rejoin = [lo, hi];
      if (one.buck_id && two.buck_id) {
        if (![one.buck_id, two.buck_id].includes(keep)) throw new Error('say which of the two names is right');
        const gone = keep === one.buck_id ? two : one, stays = gone === two ? one : two;
        for (const t of db.prepare('SELECT id FROM detections WHERE buck_id = ?').all(gone.buck_id)) put(t.id, keep);
        const row = db.prepare('SELECT * FROM bucks WHERE id = ?').get(gone.buck_id), kept = db.prepare('SELECT notes FROM bucks WHERE id = ?').get(keep);
        undo.removed = { ...row }; undo.keptNotes = [keep, kept.notes];
        // What you wrote about him is not lost with the spare name.
        if (row.notes) db.prepare('UPDATE bucks SET notes = ? WHERE id = ?').run([kept.notes, `${row.name}: ${row.notes}`].filter(Boolean).join('\n'), keep);
        db.prepare('DELETE FROM bucks WHERE id = ?').run(gone.buck_id);
        says = `${gone.deer} is now part of ${stays.deer}.`;
      } else if (one.buck_id || two.buck_id) {
        const [named, other] = one.buck_id ? [one, two] : [two, one];
        put(other.id, named.buck_id);
        says = `Tagged as ${named.deer}.`;
      } else {
        const sex = [...sexes][0], points = one.points ?? two.points ?? null;
        if (!sex) throw new Error('say whether it is a buck or a doe in Review first');
        const deer = upsertBuck(db, nextDeerName(db, { sex, points: sex === 'buck' ? points : null }), null, { sex, points: sex === 'buck' ? points : null });
        undo.made = deer.id;
        put(one.id, deer.id); put(two.id, deer.id);
        says = `Both are now ${deer.name}.`;
      }
    }
    saveFact(db, UNDO, { ...undo, says, pair: [one.id, two.id] });
    db.exec('COMMIT');
    return { says };
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}

/** Take back the last answer, once. Kept here and not on the page, so it cannot be made up. */
export function undoAnswer(db) {
  const u = fact(db, UNDO);
  if (!u) throw new Error('there is nothing to undo');
  db.exec('BEGIN');
  try {
    if (u.removed) {
      const r = u.removed, cols = Object.keys(r);
      db.prepare(`INSERT INTO bucks (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(r));
      db.prepare('UPDATE bucks SET notes = ? WHERE id = ?').run(u.keptNotes[1], u.keptNotes[0]);
    }
    // A tag changed by hand since then is left as you put it.
    for (const [id, buck, sex, points, to, source] of u.tags) db.prepare('UPDATE detections SET buck_id = ?, sex = ?, points = ?, source = COALESCE(?, source) WHERE id = ? AND buck_id = ?').run(buck, sex, points, source ?? null, id, to);
    if (u.apart) db.prepare('DELETE FROM deer_apart WHERE a = ? AND b = ?').run(...u.apart);
    if (u.rejoin && u.rejoin.every(id => db.prepare('SELECT 1 FROM detections WHERE id = ?').get(id))) db.prepare('INSERT OR IGNORE INTO deer_apart (a, b, at) VALUES (?, ?, ?)').run(...u.rejoin, new Date().toISOString());
    // Only if nobody has been tagged as this deer since.
    if (u.made && !db.prepare('SELECT 1 FROM detections WHERE buck_id = ?').get(u.made)) db.prepare('DELETE FROM bucks WHERE id = ?').run(u.made);
    saveFact(db, UNDO, null);
    db.exec('COMMIT');
    return { says: 'Taken back.', pair: u.pair };
  } catch (err) { db.exec('ROLLBACK'); throw err; }
}
