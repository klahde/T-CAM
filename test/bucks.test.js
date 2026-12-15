import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, upsertPhoto, setCameraPlacement, upsertBuck, addDetection,
  upsertWeatherHour, groupVisits } from '../db.mjs';
import { buckSightings, buckList, buckProfile, updateBuck } from '../bucks.mjs';
import { evidenceFor } from '../evidence.mjs';
import { individualsFor } from '../individuals.mjs';
import { createServer } from '../serve.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-bucks-'));

/** Two hand-placed cameras about a kilometre apart, at the invented cluster. */
function seeded(out = tmp()) {
  const db = openDb(out);
  for (const [id, name, lat] of [['a', 'Ridge', 44.12], ['b', 'Creek', 44.129]]) {
    const cam = upsertCamera(db, { id, name, lat: null, lng: null }, { provider: 'spypoint' });
    setCameraPlacement(db, cam.id, { lat, lng: -90.65 });
  }
  let n = 0;
  const shoot = (cameraId, takenAt) => upsertPhoto(db, {
    provider: 'spypoint', cameraId, nativeId: 'p' + ++n, takenAt, filePath: `${cameraId}/p${n}.jpg` });
  const tag = (photo, buckId, more = {}) => addDetection(db, {
    photoId: photo.id, species: 'deer', buckId, source: 'manual', confirmed: true, ...more });
  return { db, shoot, tag };
}

test('a burst is one sighting, counted once however many frames he is tagged in', () => {
  const { db, shoot, tag } = seeded();
  const buck = upsertBuck(db, 'Alpha');
  const frames = [0, 3, 6].map(s => shoot('a', `2025-11-05T22:40:0${s}.000Z`));
  groupVisits(db);
  tag(frames[1], buck.id); tag(frames[2], buck.id);
  const s = buckSightings(db, buck.id);
  assert.equal(s.length, 1);
  assert.equal(s[0].photoId, frames[1].id, 'timed from the first frame he is tagged in');
  const p = buckProfile(db, buck.id);
  assert.equal(p.visits, 1);
  assert.equal(p.frames, 3);
});

test('an unconfirmed claim and another buck are not his history', () => {
  const { db, shoot, tag } = seeded();
  const a = upsertBuck(db, 'Alpha'), z = upsertBuck(db, 'Zulu');
  tag(shoot('a', '2025-11-01T12:00:00Z'), a.id, { source: 'camera-ai', confirmed: false });
  tag(shoot('a', '2025-11-02T12:00:00Z'), z.id);
  groupVisits(db);
  assert.equal(buckProfile(db, a.id).visits, 0);
  assert.deepEqual(buckList(db).map(b => [b.name, b.visits]), [['Zulu', 1], ['Alpha', 0]],
    'seen bucks first, never-seen last');
});

test('between cameras there is a time and a distance; on one camera only a time', () => {
  const { db, shoot, tag } = seeded();
  const buck = upsertBuck(db, 'Alpha');
  tag(shoot('a', '2025-11-05T12:00:00Z'), buck.id);
  tag(shoot('b', '2025-11-05T15:00:00Z'), buck.id);
  tag(shoot('b', '2025-11-07T15:00:00Z'), buck.id);
  groupVisits(db);
  const [third, second, first] = buckProfile(db, buck.id).sightings;
  assert.equal(first.sincePrevious, null);
  assert.equal(second.sincePrevious.minutes, 180);
  assert.ok(Math.abs(second.sincePrevious.metres - 1001) < 5, String(second.sincePrevious.metres));
  assert.deepEqual(third.sincePrevious, { minutes: 2880, sameCamera: true, metres: null });
});

test('a later move of the camera does not stretch an old distance', () => {
  const { db, shoot, tag } = seeded();
  const buck = upsertBuck(db, 'Alpha');
  tag(shoot('a', '2025-11-05T12:00:00Z'), buck.id);
  tag(shoot('b', '2025-11-05T15:00:00Z'), buck.id);
  setCameraPlacement(db, 'spypoint:b', { lat: 44.5, lng: -90.65 });
  assert.ok(buckSightings(db, buck.id)[1].sincePrevious.metres < 1100);
});

test('an evening visit is dusk and belongs to that evening, though UTC has turned over', () => {
  const { db, shoot, tag } = seeded();
  const buck = upsertBuck(db, 'Alpha');
  tag(shoot('a', '2025-10-01T00:10:00Z'), buck.id);       // 30 September, 19:10 local
  const p = buckProfile(db, buck.id);
  assert.equal(p.byBand.find(b => b.band === 'dusk').visits, 1);
  assert.deepEqual(p.byMonth, [{ month: '2025-09', visits: 1 }]);
});

test('a sighting carries its weather when there is some, and no coordinates ever', () => {
  const { db, shoot, tag } = seeded();
  const buck = upsertBuck(db, 'Alpha');
  const photo = shoot('a', '2025-11-05T12:20:00Z');
  tag(photo, buck.id);
  const loc = db.prepare('SELECT location_id FROM photo_environment').get().location_id;
  upsertWeatherHour(db, loc, '2025-11-05T12:00:00Z', { tempF: 31 });
  const p = buckProfile(db, buck.id);
  assert.equal(p.sightings[0].conditions.tempF, 31);
  assert.ok(p.sightings[0].sky.moon.phase);
  // Compared as values: a clock reading :44.12 seconds is not a latitude.
  assert.doesNotMatch(JSON.stringify(p), /"[a-z_]*(lat|lng)"|-90\.65/i);
});

test('a rename keeps the history and will not merge two bucks', () => {
  const { db, shoot, tag } = seeded();
  const a = upsertBuck(db, 'Alpha');
  upsertBuck(db, 'Zulu');
  tag(shoot('a', '2025-11-05T12:00:00Z'), a.id);
  assert.throws(() => updateBuck(db, a.id, { name: 'Zulu' }), /already a buck/);
  assert.throws(() => updateBuck(db, a.id, { name: 'zulu ' }), /already a buck/, 'one letter in capitals is not another deer');
  assert.throws(() => updateBuck(db, a.id, { name: '  ' }), /needs a name/);
  updateBuck(db, a.id, { name: 'Split G2', notes: 'left brow tine' });
  const p = buckProfile(db, a.id);
  assert.deepEqual([p.name, p.notes, p.visits], ['Split G2', 'left brow tine', 1]);
  assert.equal(updateBuck(db, 999, { name: 'x' }), null);
});

test('analyses that skipped cameras without GPS now use the pin you placed', () => {
  const { db, shoot, tag } = seeded();
  const buck = upsertBuck(db, 'Alpha');
  tag(shoot('a', '2025-11-05T12:00:00Z'), buck.id);
  assert.notEqual(evidenceFor(db, { wind: 'NW', window: 'PM' }).note, 'no cameras with coordinates');
  assert.equal(individualsFor(db).results[0].sightings, 1, 'his picture is counted');
});

test('the page and its endpoints answer', async t => {
  const out = tmp();
  const { db, shoot, tag } = seeded(out);
  const buck = upsertBuck(db, 'Alpha');
  tag(shoot('a', '2025-11-05T12:00:00Z'), buck.id);
  groupVisits(db);
  db.close();
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(`${base}/bucks`)).status, 200);
  assert.equal((await (await fetch(`${base}/api/bucks/summary`)).json())[0].name, 'Alpha');
  const profile = await (await fetch(`${base}/api/bucks/${buck.id}/profile`)).json();
  assert.equal(profile.sightings[0].file, '/photos/a/p1.jpg');
  assert.equal((await fetch(`${base}/api/bucks/999/profile`)).status, 404);
  const patch = body => fetch(`${base}/api/bucks/${buck.id}`, {
    method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await (await patch({ notes: 'big body' })).json()).notes, 'big body');
  assert.equal((await patch({ name: '' })).status, 400);
});
