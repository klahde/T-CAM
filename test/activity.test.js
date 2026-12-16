import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, upsertPhoto, setCameraPlacement, upsertBuck, addDetection,
  upsertWeatherHour, groupVisits, recordCameraDay } from '../db.mjs';
import { activity, rangeDays, inHours, CHUNKS, CONDITIONS } from '../activity.mjs';
import { patterns } from '../patterns.mjs';
import { createServer } from '../serve.mjs';

const NOW = Date.parse('2025-11-30T18:00:00Z');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-activity-'));

/** One hand-placed camera at the invented cluster, live 1-10 Nov, dark on the 11th. */
function seeded(out = tmp()) {
  const db = openDb(out);
  const cam = upsertCamera(db, { id: 'a', name: 'Ridge', lat: null, lng: null }, { provider: 'spypoint' });
  setCameraPlacement(db, cam.id, { lat: 44.12, lng: -90.65 });
  for (let d = 1; d <= 11; d++) {
    recordCameraDay(db, { cameraId: cam.id, day: `2025-11-${String(d).padStart(2, '0')}`,
      state: d === 11 ? 'quota-dark' : 'live', photos: 0, observedAt: '2025-11-11T00:00:00Z' });
  }
  let n = 0;
  const shoot = (takenAt, tag = {}) => {
    const p = upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'p' + ++n, takenAt });
    addDetection(db, { photoId: p.id, species: 'deer', source: 'manual', confirmed: true, ...tag });
    return p;
  };
  const ask = q => activity(db, { now: NOW, ...q }).cameras[0];
  return { db, shoot, ask };
}
const GUESS = { source: 'camera-ai', confirmed: false };

test('a burst is one visit, and the rate is visits over watched hours', () => {
  const { db, shoot, ask } = seeded();
  for (const s of [0, 3, 6]) shoot(`2025-11-05T12:40:0${s}Z`);
  groupVisits(db);
  const r = ask();
  assert.equal(r.visits, 1);
  assert.equal(r.hours, 240);
  assert.equal(r.rate, 100 / 240);
  assert.equal(r.downDays, 1, 'the dark day is reported, and gave no hours');
});

test('a sighting on an unrecorded day is counted but never divided by other days', () => {
  const { shoot, ask } = seeded();
  shoot('2025-10-20T12:40:00Z');
  const r = ask();
  assert.deepEqual([r.visits, r.countedVisits, r.rate], [1, 0, 0]);
  const before = ask({ range: 'custom', to: '2025-10-31' });
  assert.deepEqual([before.visits, before.hours, before.rate], [1, 0, null], 'no hours is no rate, not zero');
});

test('the board and the map give one camera the same rate', () => {
  const { db, shoot, ask } = seeded();
  shoot('2025-10-20T12:40:00Z'); shoot('2025-11-05T12:40:00Z'); shoot('2025-11-06T12:40:00Z');
  groupVisits(db);
  assert.equal(patterns(db).board.yours[0].rate, ask().rate);
});

test('hours are sun time, half-open, and may run through midnight', () => {
  const { shoot, ask } = seeded();
  shoot('2025-11-05T12:40:00Z');                       // 06:37 by the sun
  shoot('2025-11-06T04:30:00Z');                       // 22:27 on the 5th
  assert.equal(ask({ hours: [4, 7] }).visits, 1);
  assert.equal(ask({ hours: [4, 7] }).hours, 30);
  assert.equal(ask({ hours: [7, 10] }).visits, 0);
  assert.equal(ask({ hours: [20, 4] }).visits, 1);
  assert.equal(ask({ range: 'custom', from: '2025-11-06', to: '2025-11-06' }).visits, 0, 'it was still the 5th there');
  for (let h = 0; h < 24; h++) assert.equal(CHUNKS.filter(c => inHours(h, c)).length, 1, `hour ${h} in one chunk`);
});

test('who: one buck, any named buck, and the camera\'s own words', () => {
  const { db, shoot, ask } = seeded();
  const a = upsertBuck(db, 'Alpha'), z = upsertBuck(db, 'Zulu');
  shoot('2025-11-02T12:00:00Z', { buckId: a.id });
  shoot('2025-11-03T12:00:00Z', { buckId: z.id });
  shoot('2025-11-04T12:00:00Z');
  shoot('2025-11-05T12:00:00Z', { ...GUESS, species: 'buck' });
  shoot('2025-11-06T12:00:00Z', { ...GUESS, species: 'coyote' });
  assert.equal(ask().visits, 3, 'a guess is never in your tags');
  assert.equal(ask({ who: String(a.id) }).visits, 1);
  assert.equal(ask({ who: 'named' }).visits, 2);
  assert.equal(ask({ source: 'camera' }).visits, 1, 'a photo it called only "buck" is a deer');
  assert.equal(ask({ source: 'camera', who: 'vendor-buck' }).visits, 1);
  assert.equal(ask({ source: 'camera', who: 'vendor-doe' }).visits, 0);
});

test('conditions cut both halves of the rate; unknown weather is in neither', () => {
  const { db, shoot, ask } = seeded();
  shoot('2025-11-05T12:40:00Z'); shoot('2025-11-06T12:40:00Z');
  assert.equal(ask({ conditions: ['light:dawn'] }).visits, 2, 'light needs no weather');
  const loc = db.prepare('SELECT weather_location_id w FROM cameras').get().w;
  for (let h = 0; h < 24; h++) {
    upsertWeatherHour(db, loc, `2025-11-05T${String(h).padStart(2, '0')}:00:00Z`, { tempF: 30, windDir: 315 });
  }
  const nw = ask({ conditions: ['wind:NW'] });
  assert.equal(nw.visits, 1);
  assert.ok(nw.hours >= 23 && nw.hours <= 24, String(nw.hours));
  assert.equal(ask({ conditions: ['wind:S'] }).rate, null);
  assert.equal(activity(db, { now: NOW, conditions: ['wind:S'] }).unknownWeather, 1, 'and it says so');
});

test('a season opens in September, and in summer "this season" is the one just finished', () => {
  assert.deepEqual(rangeDays('season', '2026-12-15'), { from: '2026-09-01', to: '2027-01-31' });
  assert.deepEqual(rangeDays('season', '2027-01-10'), { from: '2026-09-01', to: '2027-01-31' });
  assert.deepEqual(rangeDays('season', '2027-06-10'), { from: '2026-09-01', to: '2027-01-31' });
  assert.deepEqual(rangeDays('last-season', '2026-12-15'), { from: '2025-09-01', to: '2026-01-31' });
  assert.deepEqual(rangeDays('7', '2026-12-15'), { from: '2026-12-09', to: '2026-12-15' });
});

test('today counts only the hours that have happened', () => {
  const { db, ask } = seeded();
  recordCameraDay(db, { cameraId: 'spypoint:a', day: '2025-11-30', state: 'live', photos: 0, observedAt: '2025-11-30T18:00:00Z' });
  assert.equal(ask({ range: 'custom', from: '2025-11-30' }).hours, 12, 'noon by the sun');
});

test('a filter that makes no sense is refused, not ignored', async t => {
  const out = tmp();
  seeded(out).db.close();
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = q => fetch(`http://127.0.0.1:${server.address().port}/api/activity?${q}`);
  assert.equal((await get('')).status, 200);
  assert.equal((await get('hours=4-7&cond=light:dawn&cond=moon:full&cond=weekday:weekend&range=season')).status, 200);
  for (const bad of ['hours=7', 'hours=0-99', 'hours=x-y', 'cond=wind:UP', 'cond=moon:blue', 'cond=wind', 'range=soon', 'who=999', 'who=vendor-buck',
    'source=both', 'source=camera&who=named', 'range=custom&from=2025-13-01', 'range=custom&from=2025-11-02&to=2025-11-01']) {
    assert.equal((await get(bad)).status, 400, bad);
  }
});

test('several conditions must all hold, for the visits and for the hours', () => {
  const { db, shoot, ask } = seeded();
  shoot('2025-11-05T12:40:00Z'); shoot('2025-11-05T18:00:00Z'); shoot('2025-11-06T12:40:00Z');
  const loc = db.prepare('SELECT weather_location_id w FROM cameras').get().w;
  for (let h = 0; h < 24; h++) {
    upsertWeatherHour(db, loc, `2025-11-05T${String(h).padStart(2, '0')}:00:00Z`, { tempF: 30, windDir: 315 });
  }
  const both = ask({ conditions: ['wind:NW', 'light:dawn'] });
  assert.equal(both.visits, 1);
  assert.equal(both.hours, 3);
  assert.equal(ask({ conditions: ['wind:NW', 'temp:gte65'] }).visits, 0);
  const all = q => activity(db, { now: NOW, ...q }).unknownWeather;
  assert.equal(all({ conditions: ['wind:NW', 'light:dawn'] }), 1, 'the dawn visit with no wind on file');
  assert.equal(all({ conditions: ['wind:NW', 'light:night'] }), 0, 'it was not at night, so the wind never mattered');
});

test('the moon, against its published dates', () => {
  // Full 5 November 2025 13:19 UTC; last quarter 12 November 05:28; new 20 November 06:47.
  const { shoot, ask } = seeded();
  shoot('2025-11-05T12:40:00Z'); shoot('2025-11-20T06:00:00Z'); shoot('2025-11-12T05:00:00Z');
  for (const k of ['full', 'new', 'last']) assert.equal(ask({ conditions: ['moon:' + k] }).visits, 1, k);
  assert.equal(ask({ conditions: ['moon:first'] }).visits, 0);
  // A full moon is up at midnight and down at noon; a new one the other way round.
  shoot('2025-11-05T06:00:00Z'); shoot('2025-11-05T18:00:00Z');
  const full = { range: 'custom', from: '2025-11-04', to: '2025-11-05' };
  assert.equal(ask({ ...full, hours: [22, 2], conditions: ['moonup:up'] }).visits, 1);
  assert.equal(ask({ ...full, hours: [10, 14], conditions: ['moonup:down'] }).visits, 1);
});

test('the weekday is the camera\'s, and the choices split the week', () => {
  const { shoot, ask } = seeded();
  shoot('2025-11-09T04:30:00Z');                       // 22:27 on Saturday the 8th
  assert.equal(ask({ conditions: ['weekday:Sat'] }).visits, 1);
  assert.equal(ask({ conditions: ['weekday:Sun'] }).visits, 0);
  assert.equal(ask({ conditions: ['weekday:weekend'] }).visits, 1);
  assert.equal(ask({ conditions: ['weekday:workweek'] }).visits, 0);
  for (const [axis, keys] of [['weekday', ['weekend', 'workweek']], ['moonup', ['up', 'down']],
    ['moon', ['new', 'first', 'full', 'last']]]) {
    const hours = keys.map(k => ask({ conditions: [axis + ':' + k] }).hours);
    assert.equal(hours.reduce((a, b) => a + b), 240, axis + ' loses no hour and counts none twice');
  }
  assert.equal(new Set(CONDITIONS.map(c => c.key)).size, CONDITIONS.length);
});

test('two winds mean either one, while every other condition still has to hold', () => {
  const { db, shoot, ask } = seeded();
  const at = db.prepare('SELECT weather_location_id w FROM cameras').get().w;
  for (const [day, dir] of [['05', 315], ['06', 180], ['07', 90]]) {
    for (let h = 0; h < 24; h++) upsertWeatherHour(db, at, `2025-11-${day}T${String(h).padStart(2, '0')}:00:00Z`, { tempF: 30, windDir: dir });
    shoot(`2025-11-${day}T18:00:00Z`);
  }
  const visits = conditions => ask({ conditions }).visits;
  assert.equal(visits(['wind:NW']), 1);
  assert.equal(visits(['wind:NW', 'wind:S']), 2);
  assert.equal(visits(['wind:NW', 'wind:S', 'light:night']), 0);
  assert.equal(ask({ conditions: ['wind:NW', 'wind:S'] }).hours, 48, 'and the hours are those of both winds');
});
