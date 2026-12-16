/**
 * history.mjs — what this ground's weather has usually done, and how far
 * ahead its forecast can be believed.
 *
 *   node history.mjs            fetch what is missing, then say what is held
 *
 * Daily weather for every day since 2016, from the same archive the photo
 * weather comes from. It is a place's CLIMATE, kept in its own table on purpose:
 * weather_hours is the denominator of every activity rate, and ten years with no
 * camera up must never be able to leak into it.
 *
 * The archive is a model of the past on a grid some miles across, not a
 * thermometer on the property. Good for "a normal 7 November"; no use for what
 * one hollow did on one night.
 *
 * Forecast trust is measured rather than assumed: for the last 30 days, what the
 * forecast said N days ahead against what it said on the day itself.
 *
 * Location is the middle of your own cameras, rounded to about a kilometre. No
 * address is stored or sent.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.mjs';
import { camerasFor } from './patterns.mjs';
import { moonPhase } from './movement-model.mjs';
import { moonEvents } from './sky.mjs';
import { compassOf } from './evidence.mjs';

export const FIRST_YEAR = 2016;
/** Days the archive may still revise, so they are asked for again. */
const REVISED_DAYS = 10;
const DAY = 86400000;
const PAST_RUNS = 'https://previous-runs-api.open-meteo.com/v1/forecast';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
export const LEADS = [1, 2, 3, 5, 7];
const TRUST_DAYS = 30;

const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const by = (v, f) => (num(v) === null ? null : f(v));
const isoDay = ms => new Date(ms).toISOString().slice(0, 10);

/** The middle of the cameras, coarse enough not to say where any one is. */
export function homePoint(db) {
  const cams = camerasFor(db).filter(c => num(c.lat) !== null && num(c.lng) !== null);
  if (!cams.length) return null;
  const mid = k => Math.round(cams.reduce((n, c) => n + c[k], 0) / cams.length * 100) / 100;
  return { lat: mid('lat'), lng: mid('lng') };
}

async function ask(url, params, fetchImpl) {
  const res = await fetchImpl(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(150000) });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.error) throw new Error(`weather history: ${body?.reason ?? 'HTTP ' + res.status}`);
  return body;
}

/** Fetch the days not yet held. Safe to run every day: it asks only for the tail. */
export async function updateHistory(db, { now = Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const at = homePoint(db);
  if (!at) return { days: 0, note: 'no camera is on the map yet, so there is nowhere to ask about' };
  // A move to another property makes the old place's climate the wrong one.
  db.prepare('DELETE FROM history_days WHERE lat <> ? OR lng <> ?').run(at.lat, at.lng);
  const last = db.prepare('SELECT MAX(day) d FROM history_days').get().d;
  const from = last ? isoDay(Date.parse(last) - REVISED_DAYS * DAY) : `${FIRST_YEAR}-01-01`;
  const to = isoDay(now - DAY);
  if (from > to) return { days: 0 };
  const { daily: d } = await ask(ARCHIVE, {
    latitude: at.lat, longitude: at.lng, start_date: from, end_date: to, timezone: 'auto',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,snow_depth_max,'
      + 'wind_speed_10m_max,wind_gusts_10m_max,wind_direction_10m_dominant,pressure_msl_mean',
  }, fetchImpl);
  if (!Array.isArray(d?.time)) throw new Error('weather history: no days in the answer');
  const put = db.prepare(`INSERT OR REPLACE INTO history_days
    (day, lat, lng, hi_f, lo_f, precip_in, snow_in, snow_depth_in, wind_mph, gust_mph, wind_dir, pressure_inhg)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const f = c => c * 9 / 5 + 32, mph = k => k * 0.621371;
  let days = 0;
  db.exec('BEGIN');
  try {
    d.time.forEach((day, i) => {
      const hi = num(d.temperature_2m_max?.[i]), lo = num(d.temperature_2m_min?.[i]);
      if (hi === null && lo === null) return;         // not published yet
      put.run(day, at.lat, at.lng, by(hi, f), by(lo, f),
        by(d.precipitation_sum?.[i], v => v / 25.4), by(d.snowfall_sum?.[i], v => v / 2.54),
        by(d.snow_depth_max?.[i], v => v * 39.3701), by(d.wind_speed_10m_max?.[i], mph),
        by(d.wind_gusts_10m_max?.[i], mph), num(d.wind_direction_10m_dominant?.[i]),
        by(d.pressure_msl_mean?.[i], v => v * 0.02953));
      days++;
    });
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  return { days, from, to };
}

const apart = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
const median = list => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** How far the forecast N days ahead sat from the forecast on the day. */
export function trustFrom(hourly, leads = LEADS) {
  const rows = [];
  for (const lead of leads) {
    const was = hourly[`wind_direction_10m_previous_day${lead}`], temp = hourly[`temperature_2m_previous_day${lead}`];
    const turn = [], warm = [];
    hourly.time.forEach((_, i) => {
      // A wind under 3 mph points nowhere in particular; calling that a miss
      // would blame the forecast for a calm.
      if ((hourly.wind_speed_10m[i] ?? 0) * 0.621371 >= 3 && num(was?.[i]) !== null
        && num(hourly.wind_direction_10m[i]) !== null) turn.push(apart(was[i], hourly.wind_direction_10m[i]));
      if (num(temp?.[i]) !== null && num(hourly.temperature_2m[i]) !== null) warm.push(Math.abs(temp[i] - hourly.temperature_2m[i]) * 9 / 5);
    });
    if (turn.length < 100) continue;                // too little to say anything
    rows.push({ lead, hours: turn.length, windOffDeg: Math.round(median(turn)),
      // Within 45 degrees: still on the same side of you.
      windHeld: turn.filter(t => t <= 45).length / turn.length,
      tempOffF: warm.length ? Math.round(median(warm) * 10) / 10 : null });
  }
  return rows;
}

/** Measured once a week; the answer moves slowly. */
export async function updateTrust(db, { now = Date.now(), fetchImpl = globalThis.fetch } = {}) {
  const at = homePoint(db);
  if (!at) return null;
  const held = fact(db, 'forecast-trust');
  if (held && held.lat === at.lat && held.lng === at.lng && now - Date.parse(held.at) < 7 * DAY) return held;
  // One lead a request: the service reads a separate archive for each, and
  // asking for five together outlasts any sensible timeout.
  const get = async vars => (await ask(PAST_RUNS, { latitude: at.lat, longitude: at.lng, past_days: TRUST_DAYS,
    forecast_days: 1, hourly: vars.join(','), timezone: 'GMT' }, fetchImpl)).hourly;
  const all = await get(['wind_direction_10m', 'wind_speed_10m', 'temperature_2m']);
  for (const n of LEADS) {
    try {
      const part = await get([`wind_direction_10m_previous_day${n}`, `temperature_2m_previous_day${n}`]);
      if (part.time.length === all.time.length) Object.assign(all, part);
    } catch { /* that lead is left out of the answer */ }
  }
  const keep = all.time.map((t, i) => [Date.parse(t + 'Z') <= now, i]).filter(([k]) => k).map(([, i]) => i);
  const hourly = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, keep.map(i => v[i])]));
  const out = { ...at, at: new Date(now).toISOString(), days: TRUST_DAYS, rows: trustFrom(hourly) };
  saveFact(db, 'forecast-trust', out);
  return out;
}

export const fact = (db, key) => {
  const r = db.prepare('SELECT value FROM facts WHERE key = ?').get(key);
  return r ? JSON.parse(r.value) : null;
};
export const saveFact = (db, key, value) => db.prepare(
  'INSERT INTO facts (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value')
  .run(key, JSON.stringify(value));

// ---------------------------------------------------------------------------
// Reading it back
// ---------------------------------------------------------------------------

const avg = (rows, k) => {
  const v = rows.map(r => r[k]).filter(x => num(x) !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const share = (rows, test) => (rows.length ? rows.filter(test).length / rows.length : null);

function winds(rows) {
  const n = {};
  for (const r of rows) if (num(r.wind_dir) !== null) { const k = OCT[Math.round(r.wind_dir / 45) % 8]; n[k] = (n[k] ?? 0) + 1; }
  const total = Object.values(n).reduce((a, b) => a + b, 0);
  return OCT.map(k => ({ from: k, share: total ? (n[k] ?? 0) / total : 0 })).sort((a, b) => b.share - a.share);
}
const OCT = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

const shape = rows => ({
  days: rows.length, hiF: avg(rows, 'hi_f'), loF: avg(rows, 'lo_f'),
  warmest: rows.length ? Math.max(...rows.map(r => r.hi_f ?? -Infinity)) : null,
  coldest: rows.length ? Math.min(...rows.map(r => r.lo_f ?? Infinity)) : null,
  wet: share(rows, r => r.precip_in >= 0.04), snowOnGround: share(rows, r => r.snow_depth_in >= 1),
  windMph: avg(rows, 'wind_mph'), pressure: avg(rows, 'pressure_inhg'), winds: winds(rows),
});

/** Every year's days within a few of this date: what is normal for it. */
export function typical(db, date, { reach = 5 } = {}) {
  const around = new Set();
  for (let i = -reach; i <= reach; i++) around.add(isoDay(Date.parse(date + 'T12:00:00Z') + i * DAY).slice(5));
  const rows = db.prepare('SELECT * FROM history_days WHERE day < ?').all(date).filter(r => around.has(r.day.slice(5)));
  return rows.length ? { ...shape(rows), reach, years: new Set(rows.map(r => r.day.slice(0, 4))).size } : null;
}

/** September to November, one line a year. */
export function seasons(db) {
  const out = [];
  const all = db.prepare("SELECT * FROM history_days WHERE substr(day, 6, 2) IN ('09','10','11') ORDER BY day").all();
  for (const year of [...new Set(all.map(r => r.day.slice(0, 4)))]) {
    const rows = all.filter(r => r.day.startsWith(year));
    const month = m => avg(rows.filter(r => r.day.slice(5, 7) === m), 'hi_f');
    out.push({ year: Number(year), days: rows.length, complete: rows.length === 91,
      hiF: { sep: month('09'), oct: month('10'), nov: month('11') },
      firstFreeze: rows.find(r => r.lo_f <= 32)?.day ?? null,
      firstSnow: rows.find(r => r.snow_in >= 0.5)?.day ?? null,
      rainIn: rows.reduce((n, r) => n + (r.precip_in ?? 0), 0), topWind: winds(rows)[0]?.from ?? null });
  }
  return out.reverse();
}

/** The moon over a day: phase, light, and its rise, height and set. */
export function moonOn(date, at) {
  const noon = Date.parse(date + 'T18:00:00Z');       // midday in the Midwest
  const m = moonPhase(new Date(noon));
  const e = at ? moonEvents(noon, at.lat, at.lng) : null;
  return { date, phase: m.name, illuminated: Math.round(m.illum * 100) / 100, ...(e ? { rise: e.rise ?? null, high: e.transit ?? null, set: e.set ?? null } : {}) };
}

export function almanac(db, date, { plan = [] } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) throw new Error('a date looks like 2026-11-07');
  const at = homePoint(db);
  const t = Date.parse(date + 'T12:00:00Z');
  return {
    date, hasHistory: !!db.prepare('SELECT 1 FROM history_days LIMIT 1').get(),
    first: db.prepare('SELECT MIN(day) d FROM history_days').get().d,
    last: db.prepare('SELECT MAX(day) d FROM history_days').get().d,
    typical: typical(db, date),
    sameDay: db.prepare('SELECT * FROM history_days WHERE substr(day, 6) = ? ORDER BY day DESC').all(date.slice(5))
      .map(({ lat, lng, ...r }) => ({ ...r, wind_from: r.wind_dir === null ? null : compassOf(r.wind_dir), moon: moonOn(r.day).phase })),
    months: Array.from({ length: 12 }, (_, i) => {
      const m = String(i + 1).padStart(2, '0');
      const rows = db.prepare('SELECT * FROM history_days WHERE substr(day, 6, 2) = ?').all(m);
      return { month: i + 1, ...shape(rows) };
    }).filter(m => m.days),
    seasons: seasons(db),
    moon: moonOn(date, at),
    moons: Array.from({ length: 35 }, (_, i) => moonOn(isoDay(t + i * DAY))),
    forecast: plan.filter(s => s.date === date).map(s => ({ window: s.window, temp: s.temp, wind: s.wind, windFrom: s.windFrom, rain: s.rain, rating: s.rating, pressure: s.pressure })),
    trust: fact(db, 'forecast-trust'),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const db = openDb(process.env.TRAILCAM_OUT || 'spypoint-data');
  try {
    const h = await updateHistory(db);
    const held = db.prepare('SELECT COUNT(*) n, MIN(day) a, MAX(day) b FROM history_days').get();
    console.log(`Weather history: ${h.note ?? `${h.days} day(s) fetched; ${held.n} held, ${held.a} to ${held.b}`}`);
    const t = await updateTrust(db);
    if (t) console.log(`Forecast check: ${t.rows.map(r => `${r.lead}d ${Math.round(r.windHeld * 100)}%`).join(', ')}`);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally { db.close(); }
}
