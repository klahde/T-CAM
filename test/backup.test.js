/** Backups: whole, checked, added to and never emptied, and they go back. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, upsertPhoto, addDetection, createStand, allStands } from '../db.mjs';
import { backUp, backUpTo, findPlaces, placesOrOwn, inspect, listBackups, restore, FOLDER, KEEP } from '../backup.mjs';
import { pack, NAME } from '../pack-home.mjs';
import { updateAlerts, wanted } from '../alerts.mjs';
import { saveFact } from '../history.mjs';

const NOW = Date.parse('2025-11-05T18:00:00Z'), DAY = 86400000;
const tmp = n => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-backup-' + n));
function camp() {
  const out = tmp('in'), db = openDb(out);
  upsertCamera(db, { id: 'a', name: 'Ridge', lat: null, lng: null }, { provider: 'spypoint' });
  const p = upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'p1', takenAt: '2025-11-01T12:00:00Z' });
  addDetection(db, { photoId: p.id, species: 'deer', source: 'manual', confirmed: true });
  fs.mkdirSync(path.join(out, 'photos', 'ridge'), { recursive: true });
  fs.writeFileSync(path.join(out, 'photos', 'ridge', '1.jpg'), 'picture one');
  return { out, db };
}

test('a backup holds changes not yet folded into the database file', async () => {
  const { out, db } = camp(), place = tmp('to');
  createStand(db, { name: 'Just now', lat: 44.12, lng: -90.65 });          // still open, still in the side file
  const r = await backUpTo(place, { out, now: NOW });
  assert.deepEqual([r.counts.stands, r.counts.detections, r.photos.added], [1, 1, 1]);
  assert.deepEqual(inspect(r.file), r.counts);
  assert.deepEqual(fs.readdirSync(place).filter(f => /part|wal|shm/.test(f)), []);
  const again = await backUpTo(place, { out, now: NOW });
  assert.equal(again.photos.added, 0, 'a photo is copied once');
  assert.equal((await listBackups([place])).length, 1, 'one file a day');
});

test('old days go, after a good one, and nothing that is not ours is touched', async () => {
  const { out } = camp(), place = tmp('to');
  for (let i = 1; i <= KEEP + 3; i++) fs.writeFileSync(path.join(place, `trailcam-2025-09-${String(i).padStart(2, '0')}.db`), 'x');
  fs.writeFileSync(path.join(place, 'holiday.db'), 'mine');
  await backUpTo(place, { out, now: NOW });
  assert.equal((await listBackups([place])).length, KEEP);
  assert.ok(fs.existsSync(path.join(place, 'holiday.db')));
  assert.ok(fs.existsSync(path.join(place, 'trailcam-2025-09-17.db')) && !fs.existsSync(path.join(place, 'trailcam-2025-09-04.db')));
});

test('a photo lost or emptied here stays whole in the backup', async () => {
  const { out } = camp(), place = tmp('to'), here = path.join(out, 'photos', 'ridge', '1.jpg'), held = path.join(place, 'photos', 'ridge', '1.jpg');
  await backUpTo(place, { out, now: NOW });
  fs.writeFileSync(here, '');
  await backUpTo(place, { out, now: NOW });
  assert.equal(fs.readFileSync(held, 'utf8'), 'picture one');
  fs.rmSync(here);
  await backUpTo(place, { out, now: NOW });
  assert.equal(fs.readFileSync(held, 'utf8'), 'picture one');
});

test('one drive failing does not stop the other', async () => {
  const { out } = camp(), good = tmp('to');
  const r = await backUp({ out, now: NOW, places: [path.join(good, 'not', 'there'), good] });
  assert.deepEqual([r.done.length, r.failed.length], [1, 1]);
});

test('it goes back: tags, photos, and what was there is kept aside', async () => {
  const { out, db } = camp(), place = tmp('to');
  const { file } = await backUpTo(place, { out, now: NOW });
  createStand(db, { name: 'After', lat: 44.12, lng: -90.65 });
  db.close();
  fs.rmSync(path.join(out, 'photos'), { recursive: true });
  const r = await restore(file, { out, now: NOW });
  const back = openDb(out);
  assert.equal(allStands(back).length, 0);
  assert.equal(back.prepare('SELECT COUNT(*) n FROM detections').get().n, 1);
  back.close();
  assert.equal(inspect(r.aside).stands, 1, 'the newer one was set aside whole');
  assert.equal(fs.readFileSync(path.join(out, 'photos', 'ridge', '1.jpg'), 'utf8'), 'picture one');

  const bad = path.join(place, 'trailcam-2025-01-01.db');
  fs.writeFileSync(bad, 'not a database at all, only some words that go on for a while');
  await assert.rejects(restore(bad, { out, now: NOW }));
  assert.equal(inspect(path.join(out, 'trailcam.db')).detections, 1, 'a bad backup changes nothing');
});

test('a place is a folder of that name at the top of a drive', async () => {
  const found = await findPlaces({ platform: 'win32', access: async p => { if (!p.startsWith('E:')) throw new Error('no'); } });
  assert.equal(found.length, 1);
  assert.ok(found[0].startsWith('E:') && found[0].endsWith(FOLDER));
  // With no such drive, one is made in your own folder, and found the next time.
  const home = tmp('home'), none = { platform: 'win32', home, access: async p => { if (!p.startsWith(home)) throw new Error('no'); await fs.promises.access(p); } };
  assert.deepEqual(await findPlaces(none), []); assert.deepEqual(await placesOrOwn(none), [path.join(home, FOLDER)]); assert.deepEqual(await findPlaces(none), [path.join(home, FOLDER)]);
});

test('silence about backups is an alert once there has been one, and never before', () => {
  const { db } = camp();
  const old = () => wanted(db, { now: NOW }).filter(a => a.key === 'backup:old');
  assert.equal(old().length, 0);
  saveFact(db, 'backups', { 'E:\\X': { at: new Date(NOW - DAY).toISOString(), error: null } });
  assert.equal(old().length, 0);
  saveFact(db, 'backups', { 'E:\\X': { at: new Date(NOW - 5 * DAY).toISOString(), error: 'the drive is full' } });
  assert.match(old()[0].body, /Oct 31.*the drive is full/);
  assert.ok(updateAlerts(db, { now: NOW }).some(a => a.kind === 'backup'));
});

test('packing for another computer takes the newest changes and leaves the login and logs', () => {
  const { out, db } = camp(), from = tmp('app'), to = tmp('usb');
  fs.writeFileSync(path.join(from, 'a.mjs'), '1'); fs.writeFileSync(path.join(from, '.credentials.xml'), 'secret'); fs.writeFileSync(path.join(out, 'app.log'), 'log');
  createStand(db, { name: 'Just now', lat: 44.12, lng: -90.65 });
  const go = () => pack(to, { from, data: out, files: ['a.mjs'] }), r = go();
  assert.deepEqual([r.counts.stands, r.photos], [1, 1]);
  assert.deepEqual(fs.readdirSync(r.place).sort(), ['a.mjs', 'packed-for-home.txt', 'spypoint-data']);
  assert.deepEqual(fs.readdirSync(path.join(r.place, 'spypoint-data')).sort(), ['photos', 'trailcam.db']);
  go(); fs.rmSync(path.join(to, NAME, 'packed-for-home.txt')); assert.throws(go, /left alone/);
  assert.throws(() => pack(path.join(to, 'nowhere'), { from, data: out, files: [] }), /plugged in/);
});
