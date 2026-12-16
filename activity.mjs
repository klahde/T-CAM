/**
 * activity.mjs — the map's question: where are deer photographed, under THESE
 * conditions?
 *
 * The same visits and the same watched hours as the statistics board
 * (patterns.mjs), narrowed by who, which dates, what time of day and what the
 * weather was. Nothing is estimated between cameras: each answer belongs to one
 * camera and the ground beside it stays blank (design.md section 13).
 *
 * Two numbers per camera, and they are not interchangeable:
 *
 *   visits — every matching sighting in the dates asked for.
 *   rate   — visits per 100 hours WATCHED, using only days the camera is known
 *            to have been live. Null below the floor. A camera that was dark, or
 *            whose days were never recorded, has no rate; it does not have a
 *            rate of zero.
 *
 * Hours are sun time at the camera, the clock every other figure here keeps.
 */

import { camerasFor, watchedHours, weatherByHour, sightings, whileWatched, rateOf,
  octantOf, AXES, SOURCES } from './patterns.mjs';
import { dayOf, solarOffsetMs } from './camera-days.mjs';
import { bandFor } from './estimate.mjs';
import { MIN_HOURS } from './evidence.mjs';
import { moonPhase } from './movement-model.mjs';
import { moonPosition, MOON_HORIZON } from './sky.mjs';
import { seasonOf } from './hunt-season.mjs';

/** The time chunks offered, [from, to) in sun time. Any other pair works too. */
export const CHUNKS = [[0, 4], [4, 7], [7, 10], [10, 14], [14, 17], [17, 20], [20, 24]];

const band = (v, cuts, keys) => (Number.isFinite(v) ? keys[cuts.filter(c => v >= c).length] : null);

/**
 * The weather at an hour, and against the hours before it. Null wherever either
 * end of a comparison is missing: an unknown change is not a steady one.
 */
export function weatherAt(wx, ms) {
  const at = t => wx.get(new Date(t).toISOString().slice(0, 13)) ?? null;
  const w = at(ms), yesterday = at(ms - 86400000), before = at(ms - 3 * 3600000);
  const gap = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? a - b : null);
  return { windFrom: w ? octantOf(w.wind_dir) : null, windMph: w?.wind_mph ?? null, tempF: w?.temp_f ?? null,
    pressure: w?.pressure_inhg ?? null, precipIn: w?.precip_in ?? null, cloudPct: w?.cloud_pct ?? null,
    tempChange: gap(w?.temp_f, yesterday?.temp_f), pressureChange: gap(w?.pressure_inhg, before?.pressure_inhg) };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_NAMES = { Sun: 'Sundays', Mon: 'Mondays', Tue: 'Tuesdays', Wed: 'Wednesdays',
  Thu: 'Thursdays', Fri: 'Fridays', Sat: 'Saturdays' };

/**
 * What the map can be narrowed by, one choice from each. The first four are the
 * statistics board's. The rest are only here: they are arithmetic on a time and
 * a place, so unlike the weather they are never unknown.
 *
 * Each moon phase is the quarter of the month centred on it. `any` is a choice
 * that covers several others.
 */
export const CONDITIONS = [...AXES,
  { key: 'strength', label: 'Wind strength', tier: 'B',
    buckets: [{ key: 'calm', label: 'calm, under 5 mph' }, { key: 'breeze', label: '5 to 12 mph' }, { key: 'windy', label: 'over 12 mph' }],
    of: h => band(h.windMph, [5, 12.0001], ['calm', 'breeze', 'windy']) },
  { key: 'falling', label: 'Rain or snow', tier: 'B',
    buckets: [{ key: 'dry', label: 'dry' }, { key: 'wet', label: 'raining or snowing' }],
    of: h => band(h.precipIn, [0.01], ['dry', 'wet']) },
  { key: 'cloud', label: 'Sky', tier: 'C',
    buckets: [{ key: 'clear', label: 'clear sky' }, { key: 'part', label: 'partly cloudy' }, { key: 'cloudy', label: 'cloudy' }],
    of: h => band(h.cloudPct, [30, 70], ['clear', 'part', 'cloudy']) },
  { key: 'change', label: 'Change since yesterday', tier: 'B', doubt: 'a change in temperature',
    buckets: [{ key: 'colder', label: '8° colder or more' }, { key: 'same', label: 'about the same' }, { key: 'warmer', label: '8° warmer or more' }],
    of: h => band(h.tempChange, [-7.9999, 8], ['colder', 'same', 'warmer']) },
  { key: 'trend', label: 'Barometer trend', tier: 'D',
    buckets: [{ key: 'dropping', label: 'barometer dropping' }, { key: 'steady', label: 'barometer steady' }, { key: 'rising', label: 'barometer rising' }],
    of: h => band(h.pressureChange, [-0.0399, 0.04], ['dropping', 'steady', 'rising']) },
  { key: 'moon', label: 'Moon phase', tier: 'D',
    buckets: [{ key: 'new', label: 'around new moon' }, { key: 'first', label: 'around first quarter' },
      { key: 'full', label: 'around full moon' }, { key: 'last', label: 'around last quarter' }],
    of: h => ['new', 'first', 'full', 'last'][Math.round(moonPhase(new Date(h.ms)).frac * 4) % 4] },
  { key: 'moonup', label: 'Moon in the sky', tier: 'D',
    buckets: [{ key: 'up', label: 'moon up' }, { key: 'down', label: 'moon down' }],
    of: (h, cam) => (moonPosition(h.ms, cam.lat, cam.lng).altitude > MOON_HORIZON ? 'up' : 'down') },
  { key: 'weekday', label: 'Day of the week', tier: 'A',
    buckets: [{ key: 'weekend', label: 'weekends', any: ['Sat', 'Sun'] },
      { key: 'workweek', label: 'Monday to Friday', any: WEEKDAYS.slice(1, 6) },
      ...[...WEEKDAYS.slice(1), 'Sun'].map(k => ({ key: k, label: DAY_NAMES[k] }))],
    of: h => WEEKDAYS[new Date(h.day + 'T00:00:00Z').getUTCDay()] },
  { key: 'season', label: 'Season', tier: 'A',
    buckets: [{ key: 'bow', label: 'bow season, less rifle week' }, { key: 'rifle', label: 'rifle week' }],
    of: h => seasonOf(h.day) },
];

/** ['wind:NW', 'moon:full'] → the axes and choices, or a refusal. */
function conditionsFor(asked) {
  // Different lists all have to hold; two picks off ONE list mean either will do.
  const byAxis = new Map();
  for (const c of asked) {
    const [key, bucket] = String(c).split(':');
    const axis = CONDITIONS.find(a => a.key === key);
    const choice = axis?.buckets.find(b => b.key === bucket);
    if (!choice) throw new Error('unknown condition');
    const had = byAxis.get(key) ?? { of: axis.of, wants: [] };
    had.wants.push(...(choice.any ?? [choice.key]));
    byAxis.set(key, had);
  }
  return [...byAxis.values()];
}

export const RANGES = ['all', '7', '30', 'season', 'last-season', 'custom'];

const DAY = 86400000;
const addDays = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);

/**
 * The first and last day a named range covers, as YYYY-MM-DD, either end open.
 *
 * A season is 1 September to 31 January, named for the year it opens. Asked for
 * in the summer, "this season" is the one that just finished: there is nothing
 * in the next one yet.
 */
export function rangeDays(range, today, { from = null, to = null } = {}) {
  if (range === 'all') return { from: null, to: null };
  if (range === '7' || range === '30') return { from: addDays(today, 1 - Number(range)), to: today };
  if (range === 'season' || range === 'last-season') {
    const [y, m] = today.split('-').map(Number);
    const opened = (m >= 9 ? y : y - 1) - (range === 'last-season' ? 1 : 0);
    return { from: `${opened}-09-01`, to: `${opened + 1}-01-31` };
  }
  if (range === 'custom') {
    for (const d of [from, to]) {
      if (d !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !Number.isFinite(Date.parse(d)))) {
        throw new Error('a date needs to be YYYY-MM-DD');
      }
    }
    if (from && to && from > to) throw new Error('the first date is after the last');
    return { from, to };
  }
  throw new Error('unknown range: ' + range);
}

/** Is this hour inside [from, to)? 20 to 4 runs through midnight. */
export const inHours = (hour, [from, to]) =>
  (from < to ? hour >= from && hour < to : hour >= from || hour < to);

/**
 * who      'deer' | 'buck' | 'doe' | 'fawn' | 'named' | 'vendor-buck' | 'vendor-doe' | a buck's id
 * source   'yours' | 'camera'
 * hours    [from, to) in sun time, or null
 * conditions  'axis:choice' strings from CONDITIONS, all of which must hold
 */
export function activity(db, { who = 'deer', source = 'yours', range = 'all', from = null,
  to = null, hours = null, conditions = [], minHours = MIN_HOURS,
  now = Date.now() } = {}) {
  if (!SOURCES.some(s => s.key === source)) throw new Error('unknown source: ' + source);
  const conds = conditionsFor(conditions);
  if (hours !== null && !(hours.length === 2 && hours.every(Number.isInteger)
    && hours[0] >= 0 && hours[0] < 24 && hours[1] > 0 && hours[1] <= 24 && hours[0] !== hours[1])) {
    throw new Error('hours run from 0 to 24');
  }

  const query = { source, species: 'deer' };
  if (who === 'vendor-buck' || who === 'vendor-doe') {
    // Only the camera sorts deer this way; your own tags say so themselves.
    if (source !== 'camera') throw new Error('only the camera\'s guesses say buck or doe');
    query.vendorWord = who.slice(7);
  } else if (['buck', 'doe', 'fawn'].includes(who)) {
    if (source !== 'yours') throw new Error('for the camera\'s own words, ask for vendor-buck or vendor-doe');
    query.sex = who;
  } else if (who !== 'deer') {
    if (source !== 'yours') throw new Error('a named buck comes only from your own tags');
    query.species = null;
    if (who === 'named') query.namedOnly = true;
    else {
      query.buckId = Number(who);
      if (!db.prepare('SELECT 1 FROM bucks WHERE id = ?').get(query.buckId)) throw new Error('no such buck');
    }
  }
  const seen = sightings(db, query);
  // Visits a weather filter could not judge, and no other filter ruled out. Said out loud, because "no visits
  // on a north-west wind" and "nobody recorded the wind" look alike on a map.
  let unknownWeather = 0;

  const cameras = camerasFor(db).map(cam => {
    const span = rangeDays(range, dayOf(new Date(now).toISOString(), cam.lng), { from, to });
    const inSpan = day => (!span.from || day >= span.from) && (!span.to || day <= span.to);
    const inDay = hour => hours === null || inHours(hour, hours);
    const off = solarOffsetMs(cam.lng);

    const live = watchedHours(db, cam, now).filter(h => inSpan(h.day));
    const wx = conds.length ? weatherByHour(db, cam.weatherLocationId) : null;
    const watched = live.filter(h => {
      if (!inDay(h.localHour)) return false;
      const then = conds.length ? { ...h, ...weatherAt(wx, h.ms) } : h;
      return conds.every(c => c.wants.includes(c.of(then, cam)));
    });

    const matching = seen.filter(s => {
      if (s.cameraId !== cam.id) return false;
      const day = dayOf(new Date(s.ms).toISOString(), cam.lng);
      if (!inSpan(day)) return false;
      if (!inDay(new Date(s.ms + off).getUTCHours())) return false;
      if (!conds.length) return true;
      const then = { ms: s.ms, day, band: bandFor(s.ms, cam.lat, cam.lng), ...weatherAt(wx, s.ms) };
      const is = conds.map(c => [c, c.of(then, cam)]);
      if (is.some(([c, v]) => v !== null && !c.wants.includes(v))) return false;
      if (is.some(([, v]) => v === null)) { unknownWeather++; return false; }
      return true;
    });
    const counted = whileWatched(live, matching, cam.lng);

    const states = {};
    for (const r of db.prepare('SELECT day, state FROM camera_days WHERE camera_id = ?').all(cam.id)) {
      if (inSpan(r.day)) states[r.state] = (states[r.state] ?? 0) + 1;
    }
    const { live: liveDays = 0, ...down } = states;
    return {
      id: cam.id, name: cam.name, visits: matching.length, countedVisits: counted.length,
      hours: watched.length, liveDays, downDays: Object.values(down).reduce((a, b) => a + b, 0),
      rate: rateOf(counted.length, watched.length, minHours),
    };
  });
  return { cameras, minHours, unknownWeather, visits: cameras.reduce((n, c) => n + c.visits, 0),
    watchedSince: db.prepare("SELECT MIN(day) d FROM camera_days WHERE state = 'live'").get().d };
}
