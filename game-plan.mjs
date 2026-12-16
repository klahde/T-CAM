/**
 * game-plan.mjs — the ground on one sheet, to print or keep on a phone.
 *
 * Nothing new is worked out here. It is each stand's winds, its walk in, the deer
 * you tagged near it and the food near it, for one date, set side by side. Deer
 * near a stand are the last year's, with how many days a camera there was working,
 * because no photos from a camera that was off is not a quiet stand.
 */

import { allStands, routesForStand, allCameras, cameraPoint, distanceM } from './db.mjs';
import { windsForStand, windFit } from './coverage.mjs';
import { routeLength, routeWinds } from './routes.mjs';
import { walkMinutes, SETTLE_MIN, WISCONSIN_DEER } from './legal-light.mjs';
import { kindOf } from './stand-types.mjs';
import { sunTimes } from './evidence.mjs';
import { bandFor } from './estimate.mjs';
import { sightings, octantOf, OCTANTS } from './patterns.mjs';
import { rifleWeek, weaponFor } from './hunt-season.mjs';
import { foodReport } from './food.mjs';
import { fact } from './history.mjs';
import { dayOf } from './camera-days.mjs';

const YEAR_MS = 365 * 86400000, LIGHTS = ['dawn', 'day', 'dusk', 'night'];
const clock = ms => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit' });

/** The next rifle opener, or today when the rifle week is on. */
export function nextOpener(today) {
  const y = Number(today.slice(0, 4)), w = rifleWeek(y);
  return today <= w.from ? w.from : today <= w.to ? today : rifleWeek(y + 1).from;
}

export function gamePlan(db, { date = null, now = Date.now() } = {}) {
  const today = new Date(now - 6 * 3600000).toISOString().slice(0, 10), on = date ?? nextOpener(today);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || !Number.isFinite(Date.parse(on)) || new Date(on).toISOString().slice(0, 10) !== on) throw new Error('a date looks like 2026-11-21');
  const stands = allStands(db), weapon = weaponFor(on);
  if (!stands.length) return { date: on, weapon, stands: [] };

  // The main wind of each recorded fall day, so a wind that hardly blows is seen to be one.
  const fall = db.prepare("SELECT wind_dir w FROM history_days WHERE substr(day, 6, 2) IN ('09', '10', '11') AND wind_dir IS NOT NULL").all().map(r => octantOf(r.w));
  const share = o => (fall.length >= 60 ? fall.filter(x => x === o).length / fall.length : null);
  const sun = sunTimes(Date.parse(on + 'T18:00:00Z'), stands[0].lat, stands[0].lng);
  const open = sun.polar ? null : sun.sunrise - WISCONSIN_DEER.beforeSunriseMin * 60000, close = sun.polar ? null : sun.sunset + WISCONSIN_DEER.afterSunsetMin * 60000;

  const since = now - YEAR_MS, deer = sightings(db, { source: 'yours', species: 'deer' }).filter(s => s.ms >= since && s.ms <= now);
  const named = db.prepare('SELECT id, name FROM bucks').all().map(b => ({ ...b, seen: sightings(db, { source: 'yours', species: null, buckId: b.id }).filter(s => s.ms >= since && s.ms <= now) }));
  const food = foodReport(db, { now }), foods = new Map((food.stands ?? []).map(s => [s.id, s.foods]));

  const out = stands.map((s, i) => {
    const cover = windsForStand(s), cams = new Set(s.nearbyCameras.map(c => c.id)), here = deer.filter(d => cams.has(d.cameraId));
    const light = Object.fromEntries(LIGHTS.map(b => [b, 0]));
    for (const d of here) { const b = bandFor(d.ms, s.lat, s.lng); if (b in light) light[b]++; }
    const walks = routesForStand(db, s.id).map(r => {
      const m = routeLength(r.points), minutes = walkMinutes(m), { clean: ok, dirty } = routeWinds(r.points, s), clean = new Set(ok);
      return { name: r.name, yards: Math.round(m * 1.09361 / 10) * 10, minutes, clean, dirty, leave: open === null ? null : clock(open - (SETTLE_MIN + minutes) * 60000), points: r.points };
    });
    const ids = [...cams];
    return {
      n: i + 1, id: s.id, name: s.name, kind: kindOf(s.type).label, shelter: kindOf(s.type).shelter, notes: s.notes || null, windSource: cover.source, winds: cover.winds,
      windShare: fall.length >= 60 && cover.winds.length ? fall.filter(o => cover.winds.includes(o)).length / fall.length : null,
      fit: OCTANTS.map(o => windFit(s, o, weapon, cover)), walks,
      walkFit: OCTANTS.map(o => (walks.length ? walks.some(w => w.clean.has(o)) : null)),
      cameras: s.nearbyCameras.map(c => c.name), visits: here.length, light,
      watched: ids.length ? db.prepare(`SELECT COUNT(DISTINCT day) n FROM camera_days WHERE state = 'live' AND day >= ? AND camera_id IN (${ids.map(() => '?').join(',')})`).get(dayOf(new Date(since).toISOString(), s.lng), ...ids).n : 0,
      named: named.map(b => ({ name: b.name, visits: b.seen.filter(x => cams.has(x.cameraId)).length })).filter(b => b.visits).sort((a, b) => b.visits - a.visits),
      food: (foods.get(s.id) ?? []).filter(f => f.key !== 'none').slice(0, 4),
    };
  });
  return {
    date: on, weapon, opener: on === rifleWeek(Number(on.slice(0, 4))).from, today,
    light: open === null ? null : { open: clock(open), sunrise: clock(sun.sunrise), sunset: clock(sun.sunset), close: clock(close), note: WISCONSIN_DEER.caveat },
    settle: SETTLE_MIN, winds: OCTANTS.map((o, i) => ({ from: o, share: share(o), stands: out.map(s => ({ n: s.n, name: s.name, fit: s.fit[i], walk: s.walkFit[i] })) })),
    stands: out.map(({ fit, walkFit, walks, ...s }) => ({ ...s, walks: walks.map(({ points, clean, ...w }) => w) })),
    map: sketch(db, stands, out),
  };
}

/** Stands, walks, cameras and your lines, as yards from the middle. One sketch for each piece of ground. */
function sketch(db, stands, out) {
  const groups = [];
  for (const s of stands) {
    const g = groups.filter(x => x.some(o => distanceM(o.lat, o.lng, s.lat, s.lng) < 1600));
    const joined = [s, ...g.flat()]; for (const x of g) groups.splice(groups.indexOf(x), 1);
    groups.push(joined);
  }
  const cams = allCameras(db).map(c => ({ name: c.name, ...cameraPoint(c) })).filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lng));
  const rings = (fact(db, 'spot-ground')?.rings ?? []).flat();
  return groups.map(g => {
    const lat = g.reduce((n, s) => n + s.lat, 0) / g.length, lng = g.reduce((n, s) => n + s.lng, 0) / g.length, k = 111320 * 1.09361;
    const xy = (a, b) => [Math.round((b - lng) * k * Math.cos(lat * Math.PI / 180)), Math.round((lat - a) * k)], near = (a, b) => g.some(s => distanceM(s.lat, s.lng, a, b) < 1200);
    const lines = rings.filter(r => r.some(p => near(p[1], p[0]))).map(r => r.map(p => xy(p[1], p[0])));
    const walks = out.filter(o => g.some(s => s.id === o.id)).flatMap(o => o.walks.map(w => w.points.map(p => xy(p[1], p[0]))));
    const spots = g.map(s => ({ n: out.find(o => o.id === s.id).n, at: xy(s.lat, s.lng) })), cameras = cams.filter(c => near(c.lat, c.lng)).map(c => ({ name: c.name, at: xy(c.lat, c.lng) }));
    const all = [...lines.flat(), ...walks.flat(), ...spots.map(s => s.at), ...cameras.map(c => c.at)], xs = all.map(p => p[0]), ys = all.map(p => p[1]);
    return { box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], lines, walks, stands: spots, cameras };
  });
}
