/**
 * season-recap.mjs — the photos you starred, and one fall added up.
 *
 * September to January, because that is when anyone here hunts. Counts are visits
 * you tagged, so a fall nobody sorted reads as short, and the page says how many
 * are waiting. A day with the most deer is a fact about the photos: it may also be
 * the day the most cameras were working, so the count of those is given beside it.
 */

import { sightings, camerasFor } from './patterns.mjs';
import { allDeer, allSits, detectionsWithWeather } from './db.mjs';
import { solarOffsetMs } from './camera-days.mjs';

const url = f => (f ? `/photos/${encodeURI(f.split(/[\\/]/).join('/'))}` : null);

export function star(db, photoId, on) {
  if (!db.prepare('SELECT 1 FROM photos WHERE id = ?').get(photoId)) throw new Error('no such photo');
  if (on) db.prepare('INSERT OR IGNORE INTO favorites (photo_id, at) VALUES (?, ?)').run(photoId, new Date().toISOString());
  else db.prepare('DELETE FROM favorites WHERE photo_id = ?').run(photoId);
  return { id: photoId, starred: on };
}
export const starred = db => db.prepare('SELECT photo_id AS id FROM favorites').all().map(r => r.id);

/** Every starred photo, newest first, with what you tagged on its visit. */
export function album(db) {
  const tags = db.prepare(`SELECT DISTINCT d.species, d.sex, d.points, d.buck_id AS buckId, b.name FROM detections d JOIN photos p ON p.id = d.photo_id LEFT JOIN bucks b ON b.id = d.buck_id
    WHERE d.confirmed = 1 AND (p.id = ? OR p.visit_id = ?)`);
  return db.prepare(`SELECT p.id, p.taken_at AS at, p.file_path AS f, p.visit_id AS visitId, c.name AS camera FROM favorites v JOIN photos p ON p.id = v.photo_id JOIN cameras c ON c.id = p.camera_id
    WHERE p.file_path IS NOT NULL ORDER BY p.taken_at DESC`).all().map(({ f, visitId, ...p }) => ({ ...p, file: url(f), tags: tags.all(p.id, visitId) }));
}

/** The fall a day belongs to: January is the end of the one before. Null from February to August. */
export const fallOf = day => { const m = Number(day.slice(5, 7)), y = Number(day.slice(0, 4)); return m >= 9 ? y : m === 1 ? y - 1 : null; };

export function recap(db, { year = null, now = Date.now() } = {}) {
  const cams = new Map(camerasFor(db).map(c => [c.id, c])), names = new Map(db.prepare('SELECT id, name FROM cameras').all().map(c => [c.id, c.name]));
  const dayAt = s => new Date(s.ms + solarOffsetMs(cams.get(s.cameraId)?.lng ?? -90)).toISOString().slice(0, 10);
  const years = new Set([...db.prepare('SELECT DISTINCT substr(taken_at, 1, 10) d FROM photos WHERE taken_at IS NOT NULL').all(), ...db.prepare('SELECT DISTINCT date d FROM sits').all()].map(r => fallOf(r.d)).filter(Boolean));
  const today = new Date(now - 6 * 3600000).toISOString().slice(0, 10), current = fallOf(today);
  const list = [...years].sort((a, b) => b - a), y = year ?? list[0] ?? current ?? Number(today.slice(0, 4)) - 1;
  const from = `${y}-09-01`, to = `${y + 1}-01-31`, fall = s => s.day >= from && s.day <= to;
  const seen = o => sightings(db, { source: 'yours', species: 'deer', ...o }).map(s => ({ ...s, day: dayAt(s) })).filter(fall);

  const deer = seen({}), buck = seen({ sex: 'buck' }), doe = seen({ sex: 'doe' }), fawn = seen({ sex: 'fawn' });
  const days = new Map(), working = db.prepare("SELECT COUNT(DISTINCT camera_id) n FROM camera_days WHERE state = 'live' AND day = ?");
  for (const s of deer) { const d = days.get(s.day) ?? { day: s.day, visits: 0, bucks: 0 }; d.visits++; days.set(s.day, d); }
  for (const s of buck) if (days.has(s.day)) days.get(s.day).bucks++;
  const big = [...days.values()].filter(d => d.visits > 1).sort((a, b) => b.visits - a.visits || b.bucks - a.bucks || a.day.localeCompare(b.day)).slice(0, 5)
    .map(d => ({ ...d, working: working.get(d.day).n || null }));

  // His cover photo: one you starred, else the latest you tagged.
  const cover = db.prepare(`SELECT p.file_path AS f FROM detections d JOIN photos t ON t.id = d.photo_id JOIN photos p ON (p.id = t.id OR (t.visit_id IS NOT NULL AND p.visit_id = t.visit_id))
    LEFT JOIN favorites v ON v.photo_id = p.id WHERE d.buck_id = ? AND d.confirmed = 1 AND p.file_path IS NOT NULL AND p.taken_at >= ? AND p.taken_at < ?
    ORDER BY v.photo_id IS NOT NULL DESC, p.id = t.id DESC, p.taken_at DESC LIMIT 1`);
  const top = allDeer(db).map(b => {
    const his = seen({ species: null, buckId: b.id }); if (!his.length) return null;
    return { id: b.id, name: b.name, sex: b.sex, points: b.points, visits: his.length, days: new Set(his.map(s => s.day)).size,
      cameras: [...new Set(his.map(s => names.get(s.cameraId)))], last: his.map(s => s.day).sort().at(-1), file: url(cover.get(b.id, from, `${y + 1}-02-01`)?.f) };
  }).filter(Boolean).sort((a, b) => (b.sex === 'buck') - (a.sex === 'buck') || b.visits - a.visits || (b.points ?? 0) - (a.points ?? 0) || a.name.localeCompare(b.name));

  const perCam = new Map();
  for (const s of deer) perCam.set(s.cameraId, (perCam.get(s.cameraId) ?? 0) + 1);
  const cold = detectionsWithWeather(db, { species: 'deer' }).filter(d => Number.isFinite(d.temp_f) && d.taken_at)
    .map(d => ({ tempF: d.temp_f, windMph: d.wind_mph, at: d.taken_at, camera: d.camera_name, day: dayAt({ ms: Date.parse(d.taken_at), cameraId: d.camera_id }) })).filter(fall);
  const sits = allSits(db, { limit: 5000 }).filter(s => s.date >= from && s.date <= to);
  const counted = sits.filter(s => s.deer !== null), best = counted.filter(s => s.deer > 0).sort((a, b) => b.deer - a.deer || (b.bucks ?? 0) - (a.bucks ?? 0))[0];
  const stars = album(db).map(p => ({ ...p, fall: fallOf(new Date(Date.parse(p.at) - 6 * 3600000).toISOString().slice(0, 10)) }));
  return {
    year: y, years: list, from, to, over: today > to, deer: deer.length, buck: buck.length, doe: doe.length, fawn: fawn.length, daysSeen: days.size, top, big,
    cameras: [...perCam].map(([id, visits]) => ({ name: names.get(id), visits })).sort((a, b) => b.visits - a.visits),
    coldest: cold.length ? cold.reduce((a, b) => (b.tempF < a.tempF ? b : a)) : null,
    windiest: cold.some(c => Number.isFinite(c.windMph)) ? cold.filter(c => Number.isFinite(c.windMph)).reduce((a, b) => (b.windMph > a.windMph ? b : a)) : null,
    sits: { count: sits.length, counted: counted.length, deer: counted.reduce((n, s) => n + s.deer, 0), harvested: sits.filter(s => s.harvested).length,
      best: best ? { date: best.date, stand: best.stand_name, deer: best.deer, window: best.window } : null },
    waiting: db.prepare(`SELECT started_at AS at FROM visits v WHERE reviewed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM photos p JOIN detections d ON d.photo_id = p.id WHERE p.visit_id = v.id AND d.source = 'manual')`).all().filter(v => fallOf(String(v.at).slice(0, 10)) === y).length,
    stars, starsHere: stars.filter(s => s.fall === y).length,
  };
}
