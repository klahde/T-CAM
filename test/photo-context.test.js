import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, upsertPhoto, setCameraPlacement, upsertWeatherHour,
  weatherGaps, photoEnvironment, groupVisits } from '../db.mjs';
import { syncEnvironmentalHistory } from '../spypoint-sync.mjs';
import { photoContext } from '../photo-context.mjs';
import { createServer } from '../serve.mjs';

const H = 3600000;
const PIN = { lat: 44.12, lng: -90.65 };       // the invented cluster
const TAKEN = '2025-11-05T22:42:00.000Z';
const LATER = new Date('2025-11-20T12:00:00Z');
const fresh = () => openDb(fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-ctx-')));

/** One camera with no GPS, placed by hand unless told otherwise, and one photo. */
function seeded({ pin = PIN, taken = TAKEN, db = fresh() } = {}) {
  const cam = upsertCamera(db, { id: 'cam1', name: 'Ridge', lat: null, lng: null }, { provider: 'spypoint' });
  if (pin) setCameraPlacement(db, cam.id, pin);
  const photo = upsertPhoto(db, { provider: 'spypoint', cameraId: 'cam1', nativeId: 'p1', takenAt: taken });
  return { db, cam, photo };
}

/** An archive that behaves as the real one was seen to on 2026-12-15. */
function archive(now, { hole = () => false } = {}) {
  const asked = [];
  const fetchImpl = async url => {
    const q = new URL(url).searchParams;
    asked.push([q.get('start_date'), q.get('end_date')]);
    if (q.get('end_date') > now.toISOString().slice(0, 10)) return { ok: false, status: 400 };
    const time = [];
    for (let ms = Date.parse(q.get('start_date')); ms < Date.parse(q.get('end_date')) + 24 * H; ms += H) {
      time.push(new Date(ms).toISOString().slice(0, 16));
    }
    const col = v => time.map(t => (hole(t) ? null : v));
    return { ok: true, json: async () => ({ hourly: {
      time, temperature_2m: col(0), wind_speed_10m: col(10), wind_direction_10m: col(315),
      pressure_msl: col(1013.25), precipitation: col(2.54), rain: col(0), snowfall: col(2.54),
      relative_humidity_2m: col(80), wind_gusts_10m: col(20),
    } }) };
  };
  return { fetchImpl, asked };
}

test('a photo taken an hour ago gets its weather: the archive is never asked for tomorrow', async () => {
  const now = new Date(Date.parse(TAKEN) + H);
  const { db, photo } = seeded();
  const a = archive(now);
  const r = await syncEnvironmentalHistory(db, { fetchImpl: a.fetchImpl, now });
  assert.equal(r.failed, 0);
  assert.deepEqual(a.asked, [['2025-11-04', '2025-11-05']]);
  const newest = db.prepare('SELECT MAX(hour_utc) h FROM weather_hours').get().h;
  assert.equal(newest, '2025-11-05T23:00:00Z', 'the rest of today is a forecast, not history');
  const c = photoContext(db, photo.id, { now });
  assert.equal(c.status, 'pending');
  assert.equal(c.missingHours, 0);
  assert.equal(c.conditions.tempF, 32);
  assert.equal(c.conditions.minutesBefore, 42);
});

test('hours the archive has no figure for stay missing, not recorded as blanks', async () => {
  const { db, photo } = seeded();
  const a = archive(LATER, { hole: t => t.startsWith('2025-11-05T21') });
  await syncEnvironmentalHistory(db, { fetchImpl: a.fetchImpl, now: LATER });
  const c = photoContext(db, photo.id, { now: LATER });
  assert.equal(c.status, 'partial');
  assert.equal(c.missingHours, 1);
  assert.equal(c.trends.pressureInHg[3], null, 'no trend is drawn across the hole');
  assert.equal(c.trends.precipIn[12], null);
});

test('the record is continuous to now, so quiet hours are there to divide by', async () => {
  const { db } = seeded();
  const a = archive(LATER);
  await syncEnvironmentalHistory(db, { fetchImpl: a.fetchImpl, now: LATER });
  const n = db.prepare("SELECT COUNT(*) n FROM weather_hours WHERE hour_utc >= '2025-11-07T00:00:00Z'").get().n;
  assert.equal(n, 13 * 24 + 13, 'every hour after the window closed, through noon on the 20th');
});

test('settled hours are fetched once; fresh ones once more when they settle', async () => {
  const { db } = seeded();
  const a = archive(LATER);
  await syncEnvironmentalHistory(db, { fetchImpl: a.fetchImpl, now: LATER });
  assert.deepEqual(weatherGaps(db, LATER), [], 'nothing left to ask for today');
  const next = new Date(+LATER + 24 * H);
  const spans = weatherGaps(db, next)[0].spans;
  assert.deepEqual(spans, [{ start: '2025-11-14', end: '2025-11-15' }, { start: '2025-11-20', end: '2025-11-21' }]);
});

test('a photo stamped by a reset clock does not ask for decades of weather', () => {
  const { db } = seeded({ taken: '1999-01-01T00:00:00Z' });
  photoEnvironment(db, 'spypoint:p1', { now: LATER });
  const spans = weatherGaps(db, LATER)[0].spans;
  assert.ok(spans.length <= 6 && spans[0].start >= '2020-11-01', JSON.stringify(spans[0]));
});

test('snow is centimetres and rain is millimetres', async () => {
  const { db, photo } = seeded();
  await syncEnvironmentalHistory(db, { fetchImpl: archive(LATER).fetchImpl, now: LATER });
  const { conditions } = photoContext(db, photo.id, { now: LATER });
  assert.equal(conditions.snowfallIn, 1);
  assert.equal(conditions.precipIn, 0.1);
  assert.equal(conditions.humidityPct, 80, 'and the extra fields are kept, not fetched and dropped');
});

test('a photo imported before its camera was pinned gets weather, and its own place stays unknown', async () => {
  const { db, cam, photo } = seeded({ pin: null });
  assert.equal(photoContext(db, photo.id, { now: LATER }).status, 'no-location');
  setCameraPlacement(db, cam.id, PIN);
  // The next sync sees the same photo again; that must not stamp today's pin on it.
  upsertPhoto(db, { provider: 'spypoint', cameraId: 'cam1', nativeId: 'p1', takenAt: TAKEN });
  await syncEnvironmentalHistory(db, { fetchImpl: archive(LATER).fetchImpl, now: LATER });
  const c = photoContext(db, photo.id, { now: LATER });
  assert.equal(c.status, 'complete');
  assert.equal(c.locationBasis, 'current-camera');
  const p = db.prepare('SELECT location_lat, location_source FROM photos').get();
  assert.deepEqual([p.location_lat, p.location_source], [null, 'unknown']);
});

test('moving a camera does not move the weather of photos it already took', () => {
  const { db, cam, photo } = seeded();
  const before = photoEnvironment(db, photo.id, { now: LATER });
  assert.equal(before.location_basis, 'at-capture');
  setCameraPlacement(db, cam.id, { lat: 45.12, lng: -91.65 });
  assert.equal(photoEnvironment(db, photo.id, { now: LATER }).location_id, before.location_id);
});

test('sun and moon are there with no weather at all, and never claim to be observed', () => {
  const { db, photo } = seeded();
  const c = photoContext(db, photo.id, { now: LATER });
  assert.equal(c.conditions, null);
  assert.equal(c.sky.source, 'calculated');
  assert.equal(c.sky.sun.band, 'dusk');
  assert.ok(c.sky.moon.phase);
});

test('a pressure trend is this hour less that one', () => {
  const { db, photo } = seeded();
  const loc = photoEnvironment(db, photo.id, { now: LATER }).location_id;
  for (let i = 0; i <= 6; i++) {
    const hour = new Date(Date.parse('2025-11-05T22:00:00Z') - i * H).toISOString().slice(0, 13) + ':00:00Z';
    upsertWeatherHour(db, loc, hour, { tempF: 30 - i, pressureInHg: 30 + i * 0.05 });
  }
  const { trends } = photoContext(db, photo.id, { now: LATER });
  assert.equal(trends.pressureInHg[3], -0.15);
  assert.equal(trends.tempF[6], 6);
  assert.equal(trends.tempF[12], null);
});

test('the review queue carries one context per visit, and a photo can be asked for its hours', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-ctx-'));
  const { db, photo } = seeded({ db: openDb(out) });
  await syncEnvironmentalHistory(db, { fetchImpl: archive(LATER).fetchImpl, now: LATER });
  groupVisits(db);
  db.close();
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const { visits } = await (await fetch(`${base}/api/visits`)).json();
  assert.equal(visits[0].context.status, 'complete');
  assert.ok(visits[0].context.sky.moon.phase);
  const env = await (await fetch(`${base}/api/photos/${encodeURIComponent(photo.id)}/environment`)).json();
  assert.equal(env.hours.length, 49);
  assert.equal((await fetch(`${base}/api/photos/nope/environment`)).status, 404);
});
