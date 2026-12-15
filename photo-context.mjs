/**
 * photo-context.mjs — what it was like out there when this photo was taken.
 *
 * The day before, the moment, and the day after, read out of the shared hourly
 * table (db.mjs) with the sky worked out beside it (sky.mjs). Nothing is copied
 * per photo and nothing is filled in: an hour nobody measured is null, and a
 * trend with a hole in it is null rather than drawn across the gap.
 */

import { photoEnvironment } from './db.mjs';
import { skyAt } from './sky.mjs';

const HOUR = 3600000;
const key = ms => new Date(ms).toISOString().slice(0, 13) + ':00:00Z';
const round = (v, n) => (v === null ? null : Math.round(v * 10 ** n) / 10 ** n);

/** How far back each trend looks, in hours. */
export const TREND_HOURS = [3, 6, 12, 24];

/** Change in one field over the last n hours, or null if any hour is missing. */
function change(at, centre, n, field, digits) {
  for (let i = 0; i <= n; i++) {
    if (!Number.isFinite(at.get(key(centre - i * HOUR))?.[field])) return null;
  }
  return round(at.get(key(centre))[field] - at.get(key(centre - n * HOUR))[field], digits);
}

/** Total over the n hours ending at the photo's, or null if any is missing. */
function total(at, centre, n, field) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const v = at.get(key(centre - i * HOUR))?.[field];
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  return round(sum, 2);
}

const hourForClient = w => ({
  hour: w.hour_utc, tempF: w.temp_f, feelsLikeF: w.apparent_f, pressureInHg: w.pressure_inhg,
  windMph: w.wind_mph, windDir: w.wind_dir, gustMph: w.gust_mph, precipIn: w.precip_in,
  rainIn: w.rain_in, snowfallIn: w.snowfall_in, cloudPct: w.cloud_pct,
  humidityPct: w.humidity_pct, dewPointF: w.dew_point_f, weatherCode: w.weather_code,
  source: w.source, quality: w.quality, retrievedAt: w.retrieved_at,
});

/**
 * One photo's context, or null if there is no such photo or it has no usable
 * time. `series` adds the hourly rows themselves, for a chart.
 *
 * `conditions` is the reading stamped at the start of the photo's hour — the
 * join this database has always used — with `minutesBefore` saying how stale it
 * was at the shutter.
 */
export function photoContext(db, photoId, { series = false, now = new Date() } = {}) {
  const env = photoEnvironment(db, photoId, { now });
  if (!env) return null;
  const photo = db.prepare('SELECT taken_at FROM photos WHERE id = ?').get(photoId);
  const taken = Date.parse(photo.taken_at);
  const centre = Date.parse(env.centre_hour_utc);
  const place = env.location_id === null ? null
    : db.prepare('SELECT lat, lng FROM weather_locations WHERE id = ?').get(env.location_id);
  const rows = env.location_id === null ? [] : db.prepare(`
    SELECT * FROM weather_hours
    WHERE location_id = ? AND hour_utc BETWEEN ? AND ? ORDER BY hour_utc
  `).all(env.location_id, env.start_hour_utc, env.end_hour_utc);
  const at = new Map(rows.map(r => [r.hour_utc, r]));
  const here = at.get(env.centre_hour_utc);
  const over = (f, ...args) => Object.fromEntries(
    TREND_HOURS.map(n => [n, f(at, centre, n, ...args)]));

  return {
    status: env.status, locationBasis: env.location_basis,
    start: env.start_hour_utc, end: env.end_hour_utc,
    expectedHours: env.expected_hours, observedHours: env.observed_hours,
    missingHours: env.missing_hours, afterPending: !!env.after_pending,
    conditions: here
      ? { ...hourForClient(here), minutesBefore: Math.round((taken - centre) / 60000) } : null,
    trends: {
      tempF: over(change, 'temp_f', 1), pressureInHg: over(change, 'pressure_inhg', 2),
      precipIn: over(total, 'precip_in'),
    },
    sky: skyAt(taken, place?.lat, place?.lng),
    ...(series ? { hours: rows.map(hourForClient) } : {}),
  };
}
