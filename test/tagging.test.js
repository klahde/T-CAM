/**
 * Telling deer apart: buck, doe or fawn on each tag, points, and names.
 * And which way a stand faces, which decides its winds when it has no lanes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, setCameraPlacement, upsertPhoto, addDetection, updateDetection, upsertBuck, nextDeerName,
  allBucks, allDeer, unsortedDeer, allVisits, groupVisits, createStand, updateStand, recordCameraDay } from '../db.mjs';
import { huntableFromFacing, windsForStand } from '../coverage.mjs';
import { activity } from '../activity.mjs';
import { updateBuck, buckProfile } from '../bucks.mjs';
import { PAST_SOURCES, BASE_SOURCES } from '../tile-sources.mjs';
import { createServer } from '../serve.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-tags-'));
function herd(out = tmp()) {
  const db = openDb(out);
  const cam = upsertCamera(db, { id: 'a', name: 'Ridge', lat: null, lng: null }, { provider: 'spypoint' });
  setCameraPlacement(db, cam.id, { lat: 44.12, lng: -90.65 });
  for (let d = 1; d <= 10; d++) recordCameraDay(db, { cameraId: cam.id, day: `2025-11-${String(d).padStart(2, '0')}`, state: 'live', photos: 0, observedAt: '2025-11-11T00:00:00Z' });
  let n = 0;
  const photo = at => upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'p' + ++n, takenAt: at });
  const tag = (p, o = {}) => addDetection(db, { photoId: p.id, species: 'deer', source: 'manual', confirmed: true, ...o });
  return { db, photo, tag };
}

test('two animals in one photo are two tags, each its own deer', () => {
  const { db, photo, tag } = herd();
  const p = photo('2025-11-05T13:00:00Z');
  tag(p, { sex: 'doe' }); tag(p, { sex: 'fawn' });
  groupVisits(db);
  const ask = who => activity(db, { who, now: Date.parse('2025-11-30T00:00:00Z') }).cameras[0].visits;
  assert.deepEqual(['deer', 'buck', 'doe', 'fawn'].map(ask), [1, 0, 1, 1], 'one visit, whichever way you ask');
  assert.throws(() => activity(db, { who: 'doe', source: 'camera' }), /vendor-doe/);
});

test('names come from points, and the number is the next one free', () => {
  const { db } = herd();
  assert.equal(nextDeerName(db, { sex: 'buck', points: 8 }), '8-Point #1');
  upsertBuck(db, '8-Point #1', null, { points: 8 });
  upsertBuck(db, '8-point #2', null, { points: 8 });
  assert.equal(nextDeerName(db, { sex: 'buck', points: 8 }), '8-Point #3', 'whatever its capitals');
  assert.equal(nextDeerName(db, { sex: 'buck', points: 6 }), '6-Point #1');
  assert.equal(nextDeerName(db, { sex: 'buck' }), 'Buck #1');
  assert.equal(nextDeerName(db, { sex: 'doe' }), 'Doe #1');
  upsertBuck(db, 'Doe #1', null, { sex: 'doe' });
  assert.deepEqual(allBucks(db).map(b => b.name), ['8-Point #1', '8-point #2'], 'a doe is not in the list of bucks');
  assert.equal(allDeer(db).length, 3);
  assert.throws(() => upsertBuck(db, 'X', null, { sex: 'doe', points: 4 }), /only a buck/);
  assert.throws(() => upsertBuck(db, 'X', null, { sex: 'fawn' }));
});

test('changing your mind about what it is drops what no longer fits', () => {
  const { db, photo, tag } = herd();
  const b = upsertBuck(db, '8-Point #1', null, { points: 8 }), doe = upsertBuck(db, 'Doe #1', null, { sex: 'doe' });
  const d = tag(photo('2025-11-05T13:00:00Z'), { sex: 'buck', points: 8 });
  assert.deepEqual([d.sex, d.points], ['buck', 8]);
  assert.equal(updateDetection(db, d.id, { buckId: b.id }).buck_id, b.id);
  const now = updateDetection(db, d.id, { sex: 'doe' });
  assert.deepEqual([now.sex, now.points, now.buck_id], ['doe', null, null]);
  assert.deepEqual([updateDetection(db, d.id, { buckId: doe.id }).sex], ['doe']);
  assert.equal(updateDetection(db, d.id, { buckId: b.id }).sex, 'buck', 'a named deer brings its sex with it');
  assert.throws(() => updateDetection(db, d.id, { points: 99 }), /1 to 40/);
  assert.throws(() => updateDetection(db, d.id, { buckId: 999 }), /no such deer/);
  const turkey = tag(photo('2025-11-06T13:00:00Z'), { species: 'turkey' });
  assert.throws(() => updateDetection(db, turkey.id, { sex: 'doe' }), /only a deer/);
});

test('deer tagged before there was a buck or doe form their own queue', () => {
  const { db, photo, tag } = herd();
  const old = tag(photo('2025-11-05T13:00:00Z'));
  tag(photo('2025-11-06T13:00:00Z'), { sex: 'unknown' });
  groupVisits(db);
  assert.equal(unsortedDeer(db), 1, 'not sure is an answer; nothing said is not');
  assert.equal(allVisits(db, { unsorted: true }).length, 1);
  updateDetection(db, old.id, { sex: 'doe' });
  assert.equal(unsortedDeer(db), 0);
});

test('a buck can be recounted next year, and his profile sums his weather', () => {
  const { db, photo, tag } = herd();
  const b = upsertBuck(db, '8-Point #1', null, { points: 8 });
  tag(photo('2025-11-05T13:00:00Z'), { buckId: b.id });
  assert.equal(updateBuck(db, b.id, { points: 10 }).points, 10);
  assert.equal(updateBuck(db, b.id, { notes: 'tall' }).points, 10, 'a note leaves them alone');
  assert.throws(() => updateBuck(db, b.id, { points: 0 }));
  const p = buckProfile(db, b.id);
  assert.deepEqual([p.points, p.name, p.weather.visits], [10, '8-Point #1', 0], 'no weather is none, not a calm day');
});

test('over HTTP: name one by his points, and tag him', async t => {
  const out = tmp(), { db, photo } = herd(out);
  const p = photo('2025-11-05T13:00:00Z');
  groupVisits(db);
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const send = async (method, url, b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${url}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.json()]; };
  const [made, deer] = await send('POST', '/api/bucks', { autoName: true, sex: 'buck', points: 8 });
  assert.deepEqual([made, deer.name, deer.points], [201, '8-Point #1', 8]);
  const [, tag] = await send('POST', '/api/detections', { photoId: p.id, species: 'deer', count: 1, sex: 'buck', points: 8 });
  const [ok, after] = await send('PATCH', '/api/detections/' + tag.id, { buckId: deer.id });
  assert.deepEqual([ok, after.buck_id, after.points], [200, deer.id, 8]);
  const list = await (await fetch(`http://127.0.0.1:${server.address().port}/api/visits?unsorted=1`)).json();
  assert.equal(list.visits.length, 0);
  assert.equal((await send('POST', '/api/detections', { photoId: p.id, species: 'deer', count: 1, sex: 'moose' }))[0], 400);
});

// ---- which way a stand faces ----

test('a stand facing one way is hunted with the wind in its face, over a half circle', () => {
  const w = huntableFromFacing(0);
  assert.deepEqual(w, ['N', 'NNE', 'NE', 'NW', 'NNW']);
  assert.equal(huntableFromFacing(90).includes('E'), true);
  assert.equal(huntableFromFacing(90).includes('W'), false, 'a west wind carries you to them');
  for (let d = 0; d < 360; d += 7) assert.ok(huntableFromFacing(d).length >= 5 && huntableFromFacing(d).length <= 6, String(d));
  assert.equal(huntableFromFacing(null), null);
});

test('lanes outrank ticks, ticks outrank facing, and facing outranks nothing at all', () => {
  const db = openDb(tmp());
  const s = createStand(db, { name: 'A', lat: 44.12, lng: -90.65, facingDeg: 450 });
  assert.equal(s.facing_deg, 90, 'a bearing is kept on the dial');
  assert.equal(windsForStand(s).source, 'facing');
  assert.equal(windsForStand(updateStand(db, s.id, { goodWinds: ['N'] })).source, 'ticked');
  assert.equal(updateStand(db, s.id, { name: 'B' }).facing_deg, 90, 'a rename leaves it alone');
  const off = updateStand(db, s.id, { facingDeg: null, goodWinds: [] });
  assert.equal(off.facing_deg, null);
  assert.equal(windsForStand(off).source, 'none');
  assert.throws(() => createStand(db, { name: 'C', lat: 44.12, lng: -90.65, facingDeg: 'north' }));
});

// ---- other aerials ----

test('past aerials are tile sources like any other, each credited, none named twice', () => {
  for (const [key, s] of Object.entries(PAST_SOURCES)) {
    assert.match(key, /^[a-z0-9-]+$/, 'it has to survive the tile address');
    assert.equal(s.group, 'past');
    assert.ok(s.credit && s.note && s.template.startsWith('https://'), key);
    assert.ok(!(key in BASE_SOURCES));
    assert.doesNotMatch(s.template, /google/i, 'their terms do not allow it');
  }
  assert.ok(Object.keys(PAST_SOURCES).length >= 12);
});
