import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, setCameraPlacement, createStand, upsertBuck, upsertPhoto, addDetection, groupVisits, recordCameraDay, allStands } from '../db.mjs';
import { buckLately, bestTimes, timesNote } from '../buck-hunt.mjs';
import { createServer } from '../serve.mjs';

const LAT = 44.12, LNG = -90.65;
const NOW = Date.parse('2026-11-10T18:00:00Z');          // noon at the property
const DAWN = 'T13:00:00Z', NOON = 'T18:00:00Z', DUSK = 'T22:45:00Z', NIGHT = 'T06:00:00Z';

/** Ridge and Creek each have a camera; Lonely has none; Far Camera has no stand. */
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-hunt-'));
function build(tags, out = tmp()) {
  const db = openDb(out);
  const cam = (id, name, lat) => { const c = upsertCamera(db, { id, name, lat: null, lng: null }, { provider: 'spypoint' }); setCameraPlacement(db, c.id, { lat, lng: LNG }); return c; };
  const a = cam('a', 'North', LAT); cam('b', 'South', LAT + 0.03); cam('c', 'Far', LAT + 0.09);
  const stands = { ridge: createStand(db, { name: 'Ridge', lat: LAT + .0005, lng: LNG, facingDeg: 315 }),
    creek: createStand(db, { name: 'Creek', lat: LAT + .0305, lng: LNG, facingDeg: 315 }),
    lonely: createStand(db, { name: 'Lonely', lat: LAT + .06, lng: LNG, facingDeg: 315 }) };
  const buck = upsertBuck(db, 'Split G2');
  tags.forEach(([cameraId, at, confirmed = true], i) => {
    const p = upsertPhoto(db, { provider: 'spypoint', cameraId, nativeId: 'p' + i, takenAt: at });
    addDetection(db, { photoId: p.id, species: 'deer', buckId: buck.id, source: confirmed ? 'manual' : 'camera-ai', confirmed });
  });
  groupVisits(db);
  return { db, buck, stands, cam: a };
}
const look = (tags, now = NOW) => { const x = build(tags); return { ...x, got: buckLately(x.db, x.buck.id, allStands(x.db), { now }) }; };

test('visits are counted at the stand they were near, by light and by day', () => {
  const { db, buck, cam } = build([['a', '2026-11-05' + DUSK], ['a', '2026-11-05T22:45:20Z'], ['a', '2026-11-07' + DUSK], ['a', '2026-11-08' + DAWN], ['b', '2026-11-09' + NIGHT], ['c', '2026-11-09' + NOON]]);
  for (const day of ['2026-11-05', '2026-11-06', '2026-11-07', '2026-09-01']) recordCameraDay(db, { cameraId: cam.id, day, state: 'live', photos: 0, observedAt: '2026-11-10T00:00:00Z' });
  recordCameraDay(db, { cameraId: cam.id, day: '2026-11-08', state: 'silent', photos: 0, observedAt: '2026-11-10T00:00:00Z' });
  const got = buckLately(db, buck.id, allStands(db), { now: NOW });
  assert.equal(got.state, 'pattern');
  assert.deepEqual([got.visits, got.days], [5, 4], 'two frames of one visit are one visit');
  assert.deepEqual(got.stands.map(s => [s.name, s.visits, s.days]), [['Ridge', 3, 3], ['Creek', 1, 1]]);
  assert.deepEqual(got.stands[0].light, { dawn: 1, day: 0, dusk: 2, night: 0 });
  assert.equal(got.stands[0].watchedDays, 3, 'only days in the window when the camera was known to work');
  assert.match(got.stands[0].text, /^3 visits on 3 days, 1 around dawn and 2 around dusk\. Last one Nov 8\. A camera here was working on 3 of the last 30 days\.$/);
  assert.deepEqual(got.blind, ['Lonely'], 'no camera there, so silence means nothing');
});

test('one photo is not a pattern, and the words say so', () => {
  const { got } = look([['a', '2026-11-08' + DUSK]]);
  assert.equal(got.state, 'few');
  assert.match(got.say, /^Split G2 was photographed once in the last 30 days, around dusk\. That is too little to call a pattern/);
  assert.equal(look([['a', '2026-11-08' + DAWN], ['a', '2026-11-08' + NOON], ['a', '2026-11-08' + DUSK], ['a', '2026-11-07' + DUSK]]).got.state, 'few', 'many visits on two days is still two days');
});

test('old, never, unconfirmed and night-only are each told as what they are', () => {
  assert.match(look([['a', '2026-09-01' + DUSK]]).got.say, /has not been photographed in the last 30 days\. The last time was Sep 1 at North/);
  assert.equal(look([]).got.state, 'never');
  assert.equal(look([['a', '2026-11-08' + DUSK, false]]).got.state, 'never', 'a camera guess never names a deer');
  const night = look(['06', '07', '08'].map(d => ['a', '2026-11-' + d + NIGHT])).got;
  assert.equal(night.state, 'night');
  assert.match(night.say, /None in hunting light/);
  assert.equal(look([['a', '2026-11-20' + DUSK]]).got.state, 'never', 'nothing from after now');
  const { db } = build([]);
  assert.equal(buckLately(db, 99, [], { now: NOW }), null);
});

const cell = (verdict, why = 'x') => ({ verdict, why, windFrom: 'NW', total: 0 });
const plan = (date, ridge, creek, over = []) => ({ date, plan: { blocks: [['Morning', 'dawn'], ['Midday', 'day'], ['Evening', 'dusk']].map(([name, band], i) => ({ name, label: name, band, over: over.includes(i) })),
  stands: [{ id: 'r', name: 'Ridge', cells: ridge.map(v => cell(v)) }, { id: 'c', name: 'Creek', cells: creek.map(v => cell(v)) }] } });
const lately = (state, light) => ({ state, stands: [{ id: 'r', name: 'Ridge', light: { dawn: 0, day: 0, dusk: 0, night: 0, ...light } }] });
const brief = list => list.map(x => `${x.date.slice(8)} ${x.stand} ${x.block} ${x.verdict}`);

test('a pattern suggests only the light he uses, at stands he was near, on a wind that suits', () => {
  const plans = [plan('2026-11-11', ['sit', 'sit', 'skip'], ['sit', 'sit', 'sit']), plan('2026-11-12', ['sit', 'sit', 'maybe'], ['sit', 'sit', 'sit']), plan('2026-11-13', ['sit', 'sit', 'sit'], ['sit', 'sit', 'sit'])];
  assert.deepEqual(brief(bestTimes(lately('pattern', { dusk: 3, night: 9 }), plans)), ['13 Ridge Evening sit', '12 Ridge Evening maybe']);
  assert.deepEqual(brief(bestTimes(lately('pattern', { dusk: 3, dawn: 1 }), plans)), ['13 Ridge Evening sit', '11 Ridge Morning sit', '12 Ridge Morning sit'], 'more sightings first, and a day once');
});

test('too few photos still gives the nearest stand its ordinary good times, and what is over is left out', () => {
  const few = lately('few', { night: 1 }), plans = [plan('2026-11-11', ['sit', 'skip', 'sit'], ['sit', 'sit', 'sit'], [0])];
  const best = bestTimes(few, plans);
  assert.deepEqual(brief(best), ['11 Ridge Evening sit']);
  assert.equal(best[0].seen, 0);
  assert.match(timesNote(few, best, { forecast: true, season: true }), /deer in general .* not this deer in particular/);
  for (const state of ['never', 'old', 'night']) assert.deepEqual(bestTimes(lately(state, { dusk: 5 }), plans), []);
  assert.match(timesNote({ state: 'pattern', stands: [] }, [], { forecast: true, season: true }), /not within 440 yards of a stand/);
  assert.match(timesNote(few, [], { forecast: true, season: false }), /outside deer season/);
  assert.match(timesNote(few, [], { forecast: false, season: false }), /after the next sync/);
});

test('both pages are answered, and choosing a deer changes no verdict', async t => {
  const out = tmp();
  const { db, buck } = build(['05', '07', '08'].map(d => ['a', '2026-11-' + d + DUSK]), out);
  db.close();
  const day = date => { const hourly = Array.from({ length: 24 }, (_, h) => ({ time: `${date}T${String(h).padStart(2, '0')}:00`, temp: 35, wind: 6, windDir: 315, precip: 0, visibilityFt: 60000 }));
    return { date, sunrise: date + 'T06:55', sunset: date + 'T16:40', utcOffsetSeconds: -21600, rut: 'Post-peak seeking', hourly }; };
  const days = ['2026-11-11', '2026-11-12'].map(day);
  const sits = days.flatMap(d => ['AM', 'PM'].map(window => ({ ...d, window, rating: 'good', total: 20, windDir: 315, windFrom: 'NW', wind: 6, temp: 35, rain: 0, parts: [], hourly: d.hourly.slice(...(window === 'AM' ? [6, 11] : [13, 18])) })));
  fs.writeFileSync(path.join(out, 'plan.json'), JSON.stringify({ generatedAt: new Date(NOW).toISOString(), sits, days }));
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = async p => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}${p.includes('?') ? '&' : '?'}now=${NOW}`); return { code: r.status, body: await r.json() }; };
  const hunt = (await get(`/api/bucks/${buck.id}/hunt`)).body;
  assert.deepEqual(hunt.best.map(b => [b.date, b.stand, b.block, b.verdict, b.seen, b.window]), [['2026-11-11', 'Ridge', 'Evening', 'sit', 3, 'PM'], ['2026-11-12', 'Ridge', 'Evening', 'sit', 3, 'PM']]);
  assert.equal((await get('/api/bucks/99/hunt')).code, 404);
  const any = (await get('/api/plan')).body, his = (await get('/api/plan?deer=' + buck.id)).body;
  assert.deepEqual(his.wholeDay, any.wholeDay);
  assert.deepEqual([any.after, his.after.name, any.deer.length, (await get('/api/plan?deer=99')).body.after], [null, 'Split G2', 1, null]);
});
