/**
 * reports.mjs — a week, a month or a season, added up.
 *
 * The same rules as everywhere else: visits, not frames; rates only over hours a
 * camera was known to be working; your tags and never the camera's guesses.
 * The deer count is set beside the stretch before it, with the days watched in
 * both, because half the deer in half the watching is not a drop.
 */

import { activity } from './activity.mjs';
import { sightings, camerasFor, rateOf } from './patterns.mjs';
import { allDeer } from './db.mjs';
import { typical } from './history.mjs';
import { solarOffsetMs } from './camera-days.mjs';
import { rifleWeek } from './hunt-season.mjs';

const DAY = 86400000;
const add = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * DAY).toISOString().slice(0, 10);

export function spanFor(range, end) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(end) || !Number.isFinite(Date.parse(end))) throw new Error('a date looks like 2026-11-07');
  if (range === 'week') return { from: add(end, -6), to: end, before: [add(end, -13), add(end, -7)] };
  if (range === 'month') return { from: add(end, -29), to: end, before: [add(end, -59), add(end, -30)] };
  if (range === 'season') {
    // Before September, the season that just was.
    const y = Number(end.slice(0, 4)) - (end.slice(5) < '09-01' ? 1 : 0);
    return { from: `${y}-09-01`, to: `${y}-11-30`, before: [`${y - 1}-09-01`, `${y - 1}-11-30`] };
  }
  throw new Error('a report covers a week, a month or a season');
}

export function report(db, { range = 'week', end, now = Date.now() } = {}) {
  const span = spanFor(range, end);
  const cams = new Map(camerasFor(db).map(c => [c.id, c]));
  const sunTime = s => new Date(s.ms + solarOffsetMs(cams.get(s.cameraId).lng)).toISOString();
  const placed = list => list.filter(s => cams.has(s.cameraId)).map(s => ({ ...s, day: sunTime(s).slice(0, 10), hour: Number(sunTime(s).slice(11, 13)) }));
  const within = (list, from = span.from, to = span.to) => list.filter(s => s.day >= from && s.day <= to);
  const tagged = sex => placed(sightings(db, { source: 'yours', species: 'deer', sex }));
  const all = tagged(null), deer = within(all);
  const bySex = Object.fromEntries(['buck', 'doe', 'fawn'].map(sex => [sex, within(tagged(sex))]));
  const said = new Set(Object.values(bySex).flat().map(s => s.cameraId + s.ms));

  const act = activity(db, { who: 'deer', source: 'yours', range: 'custom', from: span.from, to: span.to, now });
  // The year's bow season beside its rifle week, per hour watched: nine days
  // against eleven weeks says nothing as a count.
  const seasons = range !== 'season' ? null : Object.fromEntries(['bow', 'rifle'].map(k => {
    const a = activity(db, { range: 'custom', from: span.from, to: span.to, conditions: ['season:' + k], now });
    const watchedH = a.cameras.reduce((n, c) => n + c.hours, 0), counted = a.cameras.reduce((n, c) => n + c.countedVisits, 0);
    return [k, { visits: a.visits, hours: watchedH, rate: rateOf(counted, watchedH, a.minHours) }];
  }));
  const hours = Array(24).fill(0);
  for (const s of deer) hours[s.hour]++;

  const named = allDeer(db).map(b => {
    const seen = within(placed(sightings(db, { source: 'yours', species: null, buckId: b.id })));
    if (!seen.length) return null;
    return { id: b.id, name: b.name, sex: b.sex, points: b.points, visits: seen.length,
      cameras: [...new Set(seen.map(s => cams.get(s.cameraId).name))],
      last: new Date(Math.max(...seen.map(s => s.ms))).toISOString() };
  }).filter(Boolean).sort((a, b) => b.visits - a.visits);

  const other = placed(db.prepare(`SELECT d.species, ph.camera_id AS cameraId, MIN(ph.taken_at) AS t
    FROM detections d JOIN photos ph ON ph.id = d.photo_id
    WHERE d.confirmed = 1 AND d.species <> 'deer' AND ph.taken_at IS NOT NULL
    GROUP BY d.species, ph.camera_id, COALESCE('visit:' || ph.visit_id, ph.id)`).all().map(o => ({ ...o, ms: Date.parse(o.t) })));
  const species = {};
  for (const o of within(other)) species[o.species] = (species[o.species] ?? 0) + 1;

  const days = db.prepare('SELECT * FROM history_days WHERE day BETWEEN ? AND ?').all(span.from, span.to);
  const mean = k => { const v = days.map(r => r[k]).filter(Number.isFinite); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const reach = range === 'week' ? 3 : 15;
  const usual = range === 'season' || !days.length ? null : typical(db, add(span.from, reach), { reach });
  const watched = (from, to) => db.prepare("SELECT COUNT(*) n FROM camera_days WHERE state = 'live' AND day BETWEEN ? AND ?").get(from, to).n;

  return {
    range, from: span.from, to: span.to, before: span.before,
    deer: deer.length, deerBefore: within(all, ...span.before).length,
    watched: watched(span.from, span.to), watchedBefore: watched(...span.before),
    buck: bySex.buck.length, doe: bySex.doe.length, fawn: bySex.fawn.length,
    unsorted: deer.filter(s => !said.has(s.cameraId + s.ms)).length,
    cameras: act.cameras.map(({ id, name, visits, rate, hours: h, liveDays, downDays }) => ({ id, name, visits, rate, hours: h, liveDays, downDays }))
      .sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1)),
    hours, seasons, rifleWeek: rifleWeek(Number(span.from.slice(0, 4))), named, species,
    unreviewed: db.prepare(`SELECT COUNT(*) n FROM visits v WHERE reviewed_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM photos p JOIN detections d ON d.photo_id = p.id WHERE p.visit_id = v.id AND d.source = 'manual')`).get().n,
    weather: days.length ? { days: days.length, hiF: mean('hi_f'), loF: mean('lo_f'),
      precipIn: days.reduce((n, d) => n + (d.precip_in ?? 0), 0), snowIn: days.reduce((n, d) => n + (d.snow_in ?? 0), 0),
      usualHiF: usual?.hiF ?? null, usualLoF: usual?.loF ?? null } : null,
    sits: db.prepare('SELECT COUNT(*) n, SUM(deer) deer FROM sits WHERE date BETWEEN ? AND ?').get(span.from, span.to),
  };
}
