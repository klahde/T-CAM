/**
 * bucks.mjs — one named buck's history, in visits you confirmed.
 *
 * Only a person ever names a buck, so every line here rests on a tag you made.
 * The camera's own AI says "deer", never which one, and none of its claims are
 * counted.
 *
 * A VISIT is the unit, as everywhere else: six frames of him walking through is
 * one sighting. Its time and place are those of the first frame he was tagged in.
 *
 * Two things this file will not say. A gap between cameras is a distance and a
 * time, never a route: where he went in between, nothing photographed. And a
 * count by time of day is when he was PHOTOGRAPHED, which depends on which
 * cameras were up. Rates per hour watched are the statistics board's job, and
 * it refuses them below a floor.
 */

import { cameraWhere, distanceM, checkPoints } from './db.mjs';
import { octantOf, bandKey, TEMP_BANDS } from './patterns.mjs';
import { bandFor, BANDS } from './estimate.mjs';
import { dayOf } from './camera-days.mjs';
import { photoContext } from './photo-context.mjs';

/** Confirmed sightings, one per visit, oldest first. */
export function buckSightings(db, buckId) {
  const rows = db.prepare(`
    SELECT p.id AS photo_id, p.visit_id, p.taken_at, p.file_path, p.camera_id,
           p.location_lat, p.location_lng, v.photo_count,
           c.name AS camera_name, c.lat, c.lng, c.placed_lat, c.placed_lng,
           pr.name AS property_name
    FROM detections d
    JOIN photos p ON p.id = d.photo_id
    JOIN cameras c ON c.id = p.camera_id
    LEFT JOIN visits v ON v.id = p.visit_id
    LEFT JOIN properties pr ON pr.id = c.property_id
    WHERE d.buck_id = ? AND d.confirmed = 1 AND p.taken_at IS NOT NULL
    ORDER BY p.taken_at, p.id
  `).all(buckId);

  const seen = new Set();
  const out = [];
  for (const r of rows) {
    const ms = Date.parse(r.taken_at);
    if (!Number.isFinite(ms)) continue;
    // A photo not yet grouped stands for itself.
    const key = r.visit_id === null ? 'photo:' + r.photo_id : 'visit:' + r.visit_id;
    if (seen.has(key)) continue;
    seen.add(key);

    // Where the camera stood when it took this, else the best its pins can say.
    const recorded = Number.isFinite(r.location_lat) && Number.isFinite(r.location_lng);
    const at = recorded ? { lat: r.location_lat, lng: r.location_lng } : cameraWhere(db, r.camera_id, r.taken_at);
    const placed = Number.isFinite(at.lat) && Number.isFinite(at.lng);
    const before = out[out.length - 1];
    out.push({
      photoId: r.photo_id, visitId: r.visit_id, takenAt: r.taken_at, file: r.file_path,
      cameraId: r.camera_id, cameraName: r.camera_name, property: r.property_name,
      frames: r.photo_count ?? 1, ms, at: placed ? at : null,
      band: placed ? bandFor(ms, at.lat, at.lng) : 'unknown',
      day: dayOf(r.taken_at, placed ? at.lng : null),
      sincePrevious: before ? {
        minutes: Math.round((ms - before.ms) / 60000),
        sameCamera: before.cameraId === r.camera_id,
        metres: placed && before.at && before.cameraId !== r.camera_id
          ? Math.round(distanceM(before.at.lat, before.at.lng, at.lat, at.lng)) : null,
      } : null,
    });
  }
  return out;
}

const tally = (rows, keyOf) => {
  const m = new Map();
  for (const r of rows) m.set(keyOf(r), (m.get(keyOf(r)) ?? 0) + 1);
  return m;
};

/** The figures that fit on one card. */
function summary(buck, s) {
  return {
    id: buck.id, name: buck.name, notes: buck.notes, sex: buck.sex, points: buck.points,
    visits: s.length, frames: s.reduce((n, r) => n + r.frames, 0),
    days: new Set(s.map(r => r.day)).size,
    cameras: new Set(s.map(r => r.cameraId)).size,
    firstSeen: s[0]?.takenAt ?? null, lastSeen: s[s.length - 1]?.takenAt ?? null,
    lastCamera: s[s.length - 1]?.cameraName ?? null,
  };
}

/** Every named buck, most recently seen first; those never confirmed go last. */
export function buckList(db) {
  return db.prepare('SELECT * FROM bucks ORDER BY name').all()
    .map(b => summary(b, buckSightings(db, b.id)))
    .sort((a, b) => (Date.parse(b.lastSeen) || 0) - (Date.parse(a.lastSeen) || 0)
      || a.name.localeCompare(b.name));
}

/** One buck in full, or null. Sightings come newest first, as you would read them. */
export function buckProfile(db, buckId, { now = new Date() } = {}) {
  const buck = db.prepare('SELECT * FROM bucks WHERE id = ?').get(buckId);
  if (!buck) return null;
  const s = buckSightings(db, buck.id);
  const bands = tally(s, r => r.band);
  const months = tally(s, r => r.day.slice(0, 7));
  const cameras = [...tally(s, r => r.cameraId)].map(([id, visits]) => {
    const last = s.findLast(r => r.cameraId === id);
    return { id, name: last.cameraName, property: last.property, visits, lastSeen: last.takenAt };
  }).sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name));
  const seen = s.map(({ ms, at, ...r }) => {
    const c = photoContext(db, r.photoId, { now });
    return { ...r, conditions: c?.conditions ?? null, sky: c?.sky ?? null };
  }).reverse();
  const known = seen.filter(r => r.conditions);
  const winds = tally(known.filter(r => octantOf(r.conditions.windDir)), r => octantOf(r.conditions.windDir));
  const temps = tally(known.filter(r => bandKey(TEMP_BANDS, r.conditions.tempF)), r => bandKey(TEMP_BANDS, r.conditions.tempF));
  return {
    ...summary(buck, s),
    weather: { visits: known.length,
      wind: [...winds].map(([key, visits]) => ({ key, visits })).sort((a, b) => b.visits - a.visits),
      temp: TEMP_BANDS.map(t => ({ key: t.key, label: t.label, visits: temps.get(t.key) ?? 0 })).filter(t => t.visits) },
    byCamera: cameras,
    byBand: [...BANDS, 'unknown'].map(band => ({ band, visits: bands.get(band) ?? 0 }))
      .filter(b => b.band !== 'unknown' || b.visits),
    byMonth: [...months].map(([month, visits]) => ({ month, visits })),
    sightings: seen,
  };
}

/** Rename a buck or change his notes. A name already taken is refused, never merged. */
export function updateBuck(db, id, { name, notes, points } = {}) {
  const buck = db.prepare('SELECT * FROM bucks WHERE id = ?').get(id);
  if (!buck) return null;
  const next = name === undefined ? buck.name : String(name ?? '').trim();
  if (!next) throw new Error('a buck needs a name');
  if (db.prepare('SELECT 1 FROM bucks WHERE name = ? COLLATE NOCASE AND id <> ?').get(next, id)) {
    throw new Error(`there is already a buck called ${next}`);
  }
  const text = notes === undefined ? buck.notes : String(notes ?? '').trim() || null;
  const tines = points === undefined ? buck.points : points;
  checkPoints(tines, buck.sex);
  db.prepare('UPDATE bucks SET name = ?, notes = ?, points = ? WHERE id = ?').run(next, text, tines, id);
  return db.prepare('SELECT * FROM bucks WHERE id = ?').get(id);
}
