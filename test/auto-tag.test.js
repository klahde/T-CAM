import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { openDb, upsertCamera, setCameraPlacement, upsertPhoto, addDetection, groupVisits, allVisits, updateDetection, stepBack } from '../db.mjs';
import { decodeJpeg } from '../jpeg.mjs';
import { resize, square, distinct, keepLook, looksFor, lookAtPhotos, inside } from '../recognize.mjs';
import { learn, decide, tagVisits, track, record, setOn, isOn, sortPhotos, ENOUGH } from '../auto-tag.mjs';
import { likelyPairs, answer, undoAnswer } from '../compare.mjs';
import { updateAlerts } from '../alerts.mjs';
import { report } from '../reports.mjs';
import { untar, unzip, FILES } from '../get-recognition.mjs';
import { createServer } from '../serve.mjs';
import { syncer } from '../sync-now.mjs';

// Drawn for this test: red beside blue, white underneath.
const PICTURE = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAYACgDASIAAhEBAxEB/8QAFwABAQEBAAAAAAAAAAAAAAAAAAUHCf/EABgQAQADAQAAAAAAAAAAAAAAAAAFQ4LB/8QAFwEAAwEAAAAAAAAAAAAAAAAAAAYIB//EABoRAQABBQAAAAAAAAAAAAAAAAACBAY2grP/2gAMAwEAAhEDEQA/AMnAZ4shKnaNcSVado1xJV1YeO02/SSP7+ySq05xAD8z93WASUeAAAAAf//Z', 'base64');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-auto-'));
/** What an animal looks like: bucks point one way, does the other. */
const look = (buck, wobble = 0) => Float32Array.from([buck ? 1 : -1, 0.2, wobble, 0.1]);
const animal = (x = 0, read = look(false), sure = 0.9) => ({ box: [x, 0, x + 10, 10], sure, kind: 'animal', read });

function world() {
  const out = tmp(), db = openDb(out);
  for (const [id, name] of [['a', 'Creek'], ['b', 'Ridge']]) { upsertCamera(db, { id, name, lat: null, lng: null }, { provider: 'spypoint' }); setCameraPlacement(db, 'spypoint:' + id, { lat: 44.12, lng: -90.65 }); }
  let n = 0;
  const photo = (at, { says = null, seen, mine = null, cam = 'a' } = {}) => {
    const id = upsertPhoto(db, { provider: 'spypoint', cameraId: cam, nativeId: 'p' + ++n, takenAt: at, filePath: `x/${n}.jpg` }).id;
    for (const w of says ? [says].flat() : []) addDetection(db, { photoId: id, species: w, source: 'camera-ai' });
    if (seen) keepLook(db, id, seen);
    if (mine) addDetection(db, { photoId: id, species: 'deer', source: 'manual', confirmed: true, ...mine });
    groupVisits(db); return id;
  };
  const tags = () => db.prepare(`SELECT species, sex, count, source FROM detections WHERE source <> 'camera-ai' ORDER BY id`).all().map(d => [d.species, d.sex, d.count, d.source].join(' '));
  const teach = () => { for (let i = 0; i < ENOUGH; i++) { photo(`2026-10-0${i + 1}T10:00:00Z`, { says: 'buck', seen: [animal(0, look(true, i / 10))], mine: { sex: 'buck' } }); photo(`2026-10-0${i + 1}T20:00:00Z`, { says: 'deer', seen: [animal(0, look(false, i / 10))], mine: { sex: 'doe' } }); } };
  return { db, out, photo, tags, teach };
}

test('a camera photo is read as it looks, and anything else is refused', () => {
  const p = decodeJpeg(PICTURE), at = (x, y) => [...p.data.slice((y * p.w + x) * 3, (y * p.w + x) * 3 + 3)], near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 14);
  assert.deepEqual([p.w, p.h], [40, 24]);
  assert.ok(near(at(4, 4), [200, 50, 50])); assert.ok(near(at(35, 4), [50, 70, 200])); assert.ok(near(at(20, 22), [255, 255, 255]));
  assert.throws(() => decodeJpeg(Buffer.from('hello')), /not a JPEG/);
  assert.throws(() => decodeJpeg(PICTURE.subarray(0, 300)));
  const prog = Buffer.from(PICTURE); prog[prog.indexOf(Buffer.from([0xff, 0xc0])) + 1] = 0xc2;
  assert.throws(() => decodeJpeg(prog), /not read/);
});

test('a box found in the fitted square comes back to its place in the photo', () => {
  const s = square({ w: 64, h: 36, data: new Uint8ClampedArray(64 * 36 * 3).fill(255) }, 64);
  assert.deepEqual(s.back([10, 14, 20, 24]), [10, 0, 20, 10]);
  assert.ok(Math.abs(s.data[0] - 114 / 255) < 1e-6 && Math.abs(s.data[32 * 64 + 5] - 1) < 1e-6, 'gray above, picture in the middle');
  assert.equal(resize({ w: 2, h: 1, data: [0, 0, 0, 255, 255, 255] }, [0, 0, 2, 1], 1, 1)[0], 0.5);
  assert.deepEqual(inside([{ kind: 'vehicle', box: [0, 359, 640, 500] }, { kind: 'animal', box: [600, 10, 660, 90] }], { w: 640, h: 360 }), [{ kind: 'animal', box: [600, 10, 640, 90] }]);
  assert.equal(distinct([animal(0), animal(1), animal(50)]).length, 2, 'two boxes on one animal are one');
});

test('what was seen is kept and comes back whole', () => {
  const { db, photo } = world(); photo('2026-10-03T12:00:00Z', { seen: [animal(0, look(true)), { box: [1, 2, 3, 4], sure: 0.8, kind: 'person' }, animal(40, look(false))] });
  const [l] = looksFor(db, allVisits(db)[0].id);
  assert.deepEqual(l.seen.map(a => a.kind), ['animal', 'person', 'animal']);
  assert.deepEqual([l.seen[0].read[0], l.seen[2].read[0]], [1, -1]);
});

test('a buck the camera got wrong is put right from the deer you tagged', () => {
  const { db, photo, tags, teach } = world(); teach(); const had = tags().length;
  photo('2026-10-20T10:00:00Z', { says: 'buck', seen: [animal(0, look(false))] });
  photo('2026-10-21T10:00:00Z', { says: 'buck', seen: [animal(0, look(true))] });
  photo('2026-10-22T10:00:00Z', { says: ['deer', 'coyote'], seen: [animal(0), animal(60)] });
  photo('2026-10-23T10:00:00Z', { says: 'coyote' });
  photo('2026-10-24T10:00:00Z', { seen: [] });
  const r = tagVisits(db);
  assert.deepEqual([r.tagged, r.empty, r.unsure], [4, 1, 0]);
  assert.deepEqual(tags().slice(had).sort(), ['coyote  1 assist', 'deer buck 1 assist', 'deer doe 1 assist', 'deer doe 2 assist']);
  assert.equal(tagVisits(db).changed, 0, 'a second run changes nothing');
  assert.equal(allVisits(db, { waiting: true }).length, 0, 'nobody has to do anything');
  assert.equal(report(db, { range: 'month', end: '2026-10-31', now: Date.parse('2026-11-01T00:00:00Z') }).unreviewed, 0);
  assert.deepEqual(track(db), { of: 10, right: 10 });
});

test('with nothing learned it goes by the camera, and it never guesses in spring or from an unread photo', () => {
  const e = (words, o = {}) => ({ at: '2026-10-10T12:00:00Z', words: new Map(Object.entries(words).map(([k, v]) => [k, new Set(v)])), looks: [{ id: 'p', seen: null }], animals: [], read: null, together: 0, ...o });
  assert.equal(learn([{ buck: true, read: look(true) }]), null);
  assert.equal(decide(e({ buck: ['p'] })).tags[0].sex, 'buck');
  assert.equal(decide(e({ deer: ['p'] })).tags[0].sex, 'doe');
  assert.equal(decide(e({ deer: ['p'] }, { at: '2026-03-10T12:00:00Z' })).tags[0].sex, 'unknown');
  assert.deepEqual(decide(e({ buck: ['p'], deer: ['p'] }, { together: 3 })).tags.map(t => [t.sex, t.count]), [['buck', 1], ['unknown', 2]]);
  assert.equal(decide(e({})), null, 'nothing said and nothing looked at is not an empty photo');
  assert.equal(decide(e({ night: ['p'] }, { looks: [{ id: 'p', seen: [{ kind: 'person' }] }] })).why, 'A person, no animal.');
  assert.equal(decide(e({}, { looks: [{ id: 'p', seen: [animal()] }], animals: [{ ...animal(), photoId: 'p' }] })).tags[0].species, 'other');
  assert.equal(decide(e({ constructor: ['p'] })), null);
});

test('what you say stands: your change is yours, and the app leaves that visit alone', () => {
  const { db, photo, tags } = world(); photo('2026-10-20T10:00:00Z', { says: 'deer' }); tagVisits(db);
  const id = db.prepare(`SELECT id FROM detections WHERE source = 'assist'`).get().id;
  updateDetection(db, id, { sex: 'fawn' }); assert.deepEqual(tags(), ['deer fawn 1 manual']);
  assert.equal(tagVisits(db).changed, 0); assert.deepEqual(tags(), ['deer fawn 1 manual']);
  // A late photo joins two visits: yours, and one the app had tagged.
  const w = world(); w.photo('2026-10-20T10:00:00Z', { mine: { sex: 'buck' } }); w.photo('2026-10-20T10:08:00Z', { says: 'deer' });
  if (allVisits(w.db).length === 2) { tagVisits(w.db); w.photo('2026-10-20T10:04:00Z'); tagVisits(w.db); }
  if (allVisits(w.db).length === 1) assert.deepEqual(w.tags(), ['deer buck 1 manual']);
});

test('off means off, and on again catches up', () => {
  const { db, photo, tags } = world(); photo('2026-10-20T10:00:00Z', { says: 'deer' });
  assert.equal(isOn(db), true); setOn(db, false); assert.equal(tagVisits(db).off, true); assert.deepEqual(tags(), []);
  assert.equal(allVisits(db, { waiting: true }).length, 1);
  assert.ok(updateAlerts(db, { now: Date.parse('2026-10-21T00:00:00Z') }).some(a => /without a tag/.test(a.title)));
  setOn(db, true); tagVisits(db); assert.equal(tags().length, 1);
  assert.ok(!updateAlerts(db, { now: Date.parse('2026-10-21T00:00:00Z') }).some(a => a.kind === 'review'));
});

test('the sync looks once at each photo, makes its fingerprint, and remembers one it cannot read', async () => {
  const { db, out, photo } = world(), a = photo('2026-10-20T10:00:00Z', { says: 'deer' }), b = photo('2026-10-21T10:00:00Z', { says: 'deer' }); photo('2026-10-22T10:00:00Z');
  fs.mkdirSync(path.join(out, 'photos/x'), { recursive: true }); fs.writeFileSync(path.join(out, 'photos/x/1.jpg'), PICTURE); fs.writeFileSync(path.join(out, 'photos/x/2.jpg'), 'broken');
  let asked = 0; const eyes = async () => async () => { asked++; return [animal()]; };
  const r = await sortPhotos(db, { out, eyes });
  assert.deepEqual([r.looked, r.failed, r.tagged, r.unsure, asked], [1, 1, 2, 1, 1], 'a file that is not here yet is not called empty');
  assert.match(db.prepare('SELECT phash FROM photos WHERE id = ?').get(a).phash, /^d1:/);
  assert.match(db.prepare('SELECT error FROM photo_looks WHERE photo_id = ?').get(b).error, /not a JPEG/);
  assert.deepEqual(record(db), { of: 0, right: 0 });
  await sortPhotos(db, { out, eyes }); assert.equal(asked, 1);
  const w = world(); w.photo('2026-10-20T10:00:00Z', { says: 'deer' }); fs.mkdirSync(path.join(w.out, 'photos/x'), { recursive: true }); fs.writeFileSync(path.join(w.out, 'photos/x/1.jpg'), PICTURE);
  const none = await lookAtPhotos(w.db, { out: w.out, eyes: async () => null });
  assert.deepEqual([none.looked, none.ready], [0, false]); assert.ok(w.db.prepare('SELECT phash FROM photos').get().phash, 'no models are needed for a fingerprint');
});

test('likely pairs: same points and close in time first, and never one that cannot be', () => {
  const { db, photo } = world(), id = p => db.prepare(`SELECT id FROM detections WHERE photo_id = ? AND source = 'manual'`).get(p).id;
  const a = id(photo('2026-10-10T10:00:00Z', { mine: { sex: 'buck', points: 8 } })), b = id(photo('2026-10-12T10:00:00Z', { mine: { sex: 'buck', points: 8 } }));
  const c = id(photo('2026-10-12T20:00:00Z', { mine: { sex: 'buck', points: 4 } })); photo('2026-10-13T20:00:00Z', { mine: { sex: 'doe' } }); photo('2026-03-12T20:00:00Z', { mine: { sex: 'buck', points: 8 } });
  const p = likelyPairs(db); assert.deepEqual(p.map(x => [x.a, x.b].sort().join()), [[a, b].sort().join()]); assert.equal(p[0].why, 'Both have 8 points, seen 2 days apart at the same camera.');
  const hit = updateAlerts(db, { now: Date.parse('2026-10-14T00:00:00Z') }).find(x => x.kind === 'match'); assert.match(Object.values(hit).join(' '), /\/compare#pair=\d+-\d+/);
  answer(db, { a, b, same: false }); assert.equal(likelyPairs(db).length, 0); undoAnswer(db); assert.equal(likelyPairs(db).length, 1);
  answer(db, { a, b, same: true }); assert.equal(likelyPairs(db).length, 0); assert.ok(c);
});

test('over HTTP: agreeing, "nothing here", tagging and removing all take the visit over', async t => {
  const { db, out, photo, tags } = world(); for (let i = 1; i <= 4; i++) photo(`2026-10-1${i}T10:00:00Z`, { says: 'deer' }); tagVisits(db);
  const server = createServer({ out }); await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => new Promise(r => server.close(r)));
  const call = async (m, p, b) => { const r = await fetch(`http://127.0.0.1:${server.address().port}${p}`, { method: m, headers: { 'content-type': 'application/json' }, body: b && JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; };
  const q = await call('GET', '/api/visits?unreviewed=1'); assert.deepEqual([q.remaining, q.sorted, q.visits.length], [0, 4, 4]); assert.match(q.visits[0].auto, /no antlers/);
  const [v1, v2, v3, v4] = q.visits, its = v => v.detections.find(d => d.source === 'assist').id;
  await call('POST', `/api/visits/${v1.id}/review`, { reviewed: true });
  await call('POST', `/api/visits/${v2.id}/review`, { reviewed: true, empty: true });
  await call('POST', '/api/detections', { photoId: v3.photos[0].id, species: 'deer', sex: 'buck' });
  await call('DELETE', `/api/detections/${its(v4)}`);
  assert.deepEqual(tags().sort(), ['deer buck 1 manual', 'deer doe 1 manual']);
  assert.equal(tagVisits(db).changed, 0);
  assert.equal((await call('POST', '/api/detections', { photoId: 'nope', species: 'deer' })).status, 400);
  assert.deepEqual([(await call('GET', '/api/auto')).on, (await call('POST', '/api/auto', { on: false })).on], [true, false]);
});

test('downloads are pinned, and a package cannot write outside its folder', () => {
  for (const f of FILES) { assert.match(f.sha256, /^[0-9a-f]{64}$/); assert.match(f.from, /^https:/); }
  const tar = name => { const h = Buffer.alloc(1536); h.write(name); h.write('00000000005', 124); h.write('0', 156); h.write('hello', 512); return zlib.gzipSync(h); };
  const d = tmp(); untar(tar('package/a/b.txt'), path.join(d, 'in')); assert.equal(fs.readFileSync(path.join(d, 'in/a/b.txt'), 'utf8'), 'hello');
  assert.throws(() => untar(tar('package/../../evil.txt'), path.join(d, 'in')), /outside/); assert.ok(!fs.existsSync(path.join(d, 'evil.txt')));
  assert.throws(() => unzip(Buffer.alloc(40), d), /not a zip/);
});

test('opening the app checks the cameras, but not twice in ten minutes, and never with a refused login', async () => {
  const { db, out } = world(); let t = Date.parse('2026-10-20T10:00:00Z'), runs = 0;
  const s = syncer({ out, run: async () => { runs++; return true; }, now: () => t });
  assert.equal(await s.start(db), true); assert.equal(await s.start(db), false); t += 11 * 60000; assert.equal(await s.start(db), true);
  t += 11 * 60000; fs.writeFileSync(path.join(out, 'login-refused'), ''); fs.utimesSync(path.join(out, 'login-refused'), 4e9, 4e9);
  assert.equal(await s.start(db), false); assert.equal(runs, 2);
  assert.equal(await syncer({ out: tmp() }).start(db), false, 'nothing to run, nothing started');
});

test('naming one buck keeps the other deer the app counted, and earns the app no marks', () => {
  const w = world(), { db } = w; w.photo('2026-10-20T10:00:00Z', { says: 'deer' }); tagVisits(db);
  const one = db.prepare("SELECT id, photo_id p FROM detections WHERE source = 'assist'").get();
  db.prepare("INSERT INTO detections (photo_id, species, count, sex, source, confirmed, created_at) VALUES (?, 'deer', 1, 'unknown', 'assist', 1, '2026-10-20')").run(one.p);
  updateDetection(db, one.id, { sex: 'doe' }); stepBack(db, db.prepare('SELECT visit_id v FROM photos WHERE id = ?').get(one.p).v);
  tagVisits(db); assert.deepEqual(w.tags().sort(), ['deer doe 1 manual', 'deer unknown 1 assist']);
  assert.equal(track(db).of, 0); db.prepare("UPDATE visits SET reviewed_at = '2026-10-21'").run(); assert.equal(track(db).of, 1);
});
