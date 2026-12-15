import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, upsertPhoto, setCameraPlacement, groupVisits, recordCameraDay } from '../db.mjs';
import { scanCard, whoseCard, planImport, runImport, cardTwin, findCards } from '../card-import.mjs';
import { cardGapsByCamera } from '../card-gap.mjs';
import { createServer } from '../serve.mjs';
import { cameraJpeg } from '../fixtures/jpeg.js';

const NOW = Date.parse('2027-04-12T18:00:00Z');
const tmp = n => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-' + n + '-'));

/** Two cameras; Ridge sent numbers 1, 2 and 5 on 20 December. */
function store(when = s => s) {
  const out = tmp('card-store');
  const db = openDb(out);
  for (const [id, name] of [['a', 'Ridge'], ['b', 'Creek']]) {
    const c = upsertCamera(db, { id, name, lat: null, lng: null },
      { provider: 'spypoint', raw: { config: { installDate: when('2026-12-01T09:00:00.000Z') } } });
    setCameraPlacement(db, c.id, { lat: 44.12, lng: -90.65 });
  }
  const sent = (cam, n, at) => upsertPhoto(db, { provider: 'spypoint', cameraId: cam, nativeId: cam + n, takenAt: when(at),
    raw: { originName: n + '.jpg' } });
  sent('a', 1, '2026-12-20T12:00:00.000Z'); sent('a', 2, '2026-12-20T12:00:05.000Z'); sent('a', 5, '2026-12-20T22:00:00.000Z');
  sent('b', 1, '2026-12-20T15:00:00.000Z');
  groupVisits(db);
  return { out, db };
}

/** A card: [number, clock] pairs, clocks at -06:00. */
function card(shots, extra = {}) {
  const root = tmp('card');
  const dir = path.join(root, 'DCIM', '100SPYPT');
  fs.mkdirSync(dir, { recursive: true });
  for (const [n, clock] of shots) fs.writeFileSync(path.join(dir, n + '.JPG'), cameraJpeg({ clock, salt: 'x' + n }));
  for (const [name, data] of Object.entries(extra)) fs.writeFileSync(path.join(dir, name), data);
  return root;
}
const WINTER = [[1, '2026:12:20 06:00:00'], [2, '2026:12:20 06:00:05'], [3, '2026:12:20 06:00:08'], [4, '2026:12:20 12:00:00'],
  [5, '2026:12:20 16:00:00'], [6, '2026:12:24 07:00:00'], [7, '2027:02:01 07:00:00']];
const snapshot = root => fs.readdirSync(path.join(root, 'DCIM', '100SPYPT')).map(f =>
  [f, fs.statSync(path.join(root, 'DCIM', '100SPYPT', f)).mtimeMs, fs.readFileSync(path.join(root, 'DCIM', '100SPYPT', f)).length]);

test('a card names its camera, skips what was sent, and fills the hole', async () => {
  const { out, db } = store();
  const root = card(WINTER, { '8.MP4': 'video', 'notes.txt': 'x' });
  const was = snapshot(root);
  const scan = await scanCard(root);
  assert.deepEqual(whoseCard(db, scan.files).map(c => [c.name, c.shared]), [['Ridge', 3], ['Creek', 0]]);
  const plan = planImport(db, 'spypoint:a', scan, NOW);
  assert.deepEqual([plan.summary.found, plan.summary.have, plan.summary.fresh, plan.summary.videos, plan.summary.looksLike],
    [7, 3, 4, 1, null]);
  assert.equal(cardGapsByCamera(db, NOW)['spypoint:a'].missing, 2);

  const r = await runImport(db, out, plan, { now: NOW });
  assert.deepEqual([r.imported, r.left, r.error], [4, 0, null]);
  const three = db.prepare("SELECT * FROM photos WHERE json_extract(raw,'$.originName') = '3.JPG'").get();
  assert.equal(three.taken_at, '2026-12-20T12:00:08.000Z');
  assert.ok(fs.existsSync(path.join(out, 'photos', ...three.file_path.split('/'))));
  assert.equal(three.visit_id, db.prepare("SELECT visit_id v FROM photos WHERE native_id = 'a2'").get().v, 'it joins the burst it belongs to');
  assert.equal(cardGapsByCamera(db, NOW)['spypoint:a'].missing, 0);
  assert.deepEqual(snapshot(root), was, 'the card was only read');

  const again = planImport(db, 'spypoint:a', await scanCard(root), NOW);
  assert.deepEqual([again.summary.fresh, again.summary.have], [0, 7], 'a second go adds nothing');
});

test('the card corrects the days it proves, quiet ones too, but not across a long silence', async () => {
  const { out, db } = store();
  const day = (d, state) => recordCameraDay(db, { cameraId: 'spypoint:a', day: d, state, battery: 40, observedAt: d + 'T18:00:00Z' });
  day('2026-12-20', 'live'); day('2026-12-22', 'silent'); day('2026-12-24', 'quota-dark'); day('2027-01-10', 'silent');
  await runImport(db, out, planImport(db, 'spypoint:a', await scanCard(card(WINTER)), NOW), { now: NOW });
  const days = Object.fromEntries(db.prepare('SELECT day, state, source FROM camera_days').all().map(r => [r.day, [r.state, r.source]]));
  assert.deepEqual(days['2026-12-20'], ['live', null], 'what a sync knew stands');
  for (const d of ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2027-02-01']) assert.deepEqual(days[d], ['live', 'card'], d);
  assert.deepEqual(days['2027-01-10'], ['silent', null], 'five weeks without a photo may be a dead battery');
  assert.equal(days['2027-01-11'], undefined);
});

test('a clock that went back is held, and moved as one when somebody knows when', async () => {
  const { out, db } = store();
  const root = card([...WINTER.slice(0, 6), [7, '2020:01:01 00:10:00'], [8, '2020:01:01 05:10:00'], [9, '2027:02:03 07:00:00'], [10, '2031:01:01 00:00:00']],
    { '11.JPG': cameraJpeg({ clock: null, salt: 'n' }) });
  const plan = planImport(db, 'spypoint:a', await scanCard(root), NOW);
  assert.deepEqual(plan.summary.groups.map(g => [g.why, g.count]), [['went-back', 2], ['future', 1], ['no-clock', 1]]);
  assert.equal(plan.summary.groups[0].after, '2026-12-24T13:00:00.000Z');
  assert.equal(plan.summary.groups[0].before, '2027-02-03T13:00:00.000Z', 'the answer lies between these');
  await assert.rejects(runImport(db, out, plan, { answers: { 0: '2030-01-01T00:00:00Z' }, now: NOW }), /past date/);
  const r = await runImport(db, out, plan, { answers: { 0: '2027-01-15T12:00:00.000Z' }, now: NOW });
  assert.deepEqual([r.imported, r.left], [6, 2]);
  const at = n => db.prepare("SELECT taken_at t FROM photos WHERE json_extract(raw,'$.originName') = ?").get(n + '.JPG').t;
  assert.equal(at(7), '2027-01-15T12:00:00.000Z');
  assert.equal(at(8), '2027-01-15T17:00:00.000Z', 'the spacing between them is kept');
});

test('a card under the wrong camera is called out, and one from before setup is held', async () => {
  const { db } = store();
  const wrong = planImport(db, 'spypoint:b', await scanCard(card(WINTER)), NOW);
  assert.deepEqual([wrong.summary.looksLike.name, wrong.summary.looksLike.shared], ['Ridge', 3]);
  const old = planImport(db, 'spypoint:b', await scanCard(card([[1, '2026:10:01 07:00:00'], [2, '2026:12:05 07:00:00']])), NOW);
  assert.deepEqual([old.summary.groups.map(g => g.why), old.summary.fresh], [['before-setup'], 1]);
});

test('a card pulled out half way keeps what arrived and can be finished', async () => {
  const { out, db } = store();
  const root = card(WINTER);
  const plan = planImport(db, 'spypoint:a', await scanCard(root), NOW);
  fs.rmSync(path.join(root, 'DCIM', '100SPYPT', '6.JPG'));
  const r = await runImport(db, out, plan, { now: NOW });
  assert.deepEqual([r.imported, r.error], [2, 'the card stopped answering']);
  fs.writeFileSync(path.join(root, 'DCIM', '100SPYPT', '6.JPG'), cameraJpeg({ clock: '2026:12:24 07:00:00', salt: 'x6' }));
  assert.equal((await runImport(db, out, planImport(db, 'spypoint:a', await scanCard(root), NOW), { now: NOW })).imported, 2);
});

test('a photo that later arrives by air is recognised as the card\'s', async () => {
  const { out, db } = store();
  await runImport(db, out, planImport(db, 'spypoint:a', await scanCard(card(WINTER)), NOW), { now: NOW });
  assert.ok(cardTwin(db, 'spypoint:a', '2026-12-24T13:00:00.000Z', '6.jpg'));
  assert.equal(cardTwin(db, 'spypoint:a', '2026-12-24T13:00:00.000Z', '9.jpg'), null);
  assert.equal(cardTwin(db, 'spypoint:b', '2026-12-24T13:00:00.000Z', '6.jpg'), null);
});

test('drives are found by their DCIM folder', async () => {
  const access = async p => { if (!p.startsWith('F:')) throw new Error('no'); };
  assert.deepEqual(await findCards({ platform: 'win32', access }), ['F:\\']);
});

test('over HTTP: check, refuse the wrong camera, import, and only from this computer', async t => {
  // The server goes by the real date, so this winter has to be one that is over.
  const past = s => s.replace('2026', '2024').replace('2027', '2025');
  const { out, db } = store(past);
  db.close();
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, body, headers = { 'content-type': 'application/json' }) =>
    fetch(base + p, { method: 'POST', headers, body: JSON.stringify(body) });
  const root = card(WINTER.map(([n, c]) => [n, past(c)]));
  assert.equal((await fetch(base + '/import')).status, 200);
  assert.ok(Array.isArray((await (await fetch(base + '/api/cards')).json()).cards));
  assert.equal((await post('/api/cards/check', { path: root }, { 'content-type': 'text/plain' })).status, 403, 'no other website can ask');
  assert.equal((await post('/api/cards/check', { path: path.join(root, 'nope') })).status, 400);
  const s = await (await post('/api/cards/check', { path: root })).json();
  assert.equal(s.cameraName, 'Ridge', 'worked out from the photos, not asked');
  const wrong = await (await post('/api/cards/check', { path: root, cameraId: 'spypoint:b' })).json();
  assert.equal((await post('/api/cards/import', { token: wrong.token })).status, 409);
  const right = await (await post('/api/cards/check', { path: root, cameraId: 'spypoint:a' })).json();
  assert.equal((await post('/api/cards/import', { token: s.token })).status, 409, 'an older check is not acted on');
  assert.equal((await post('/api/cards/import', { token: right.token })).status, 202);
  let job;
  for (let i = 0; i < 100 && !job?.result; i++) { await new Promise(r => setTimeout(r, 30)); job = await (await fetch(base + '/api/cards/job')).json(); }
  assert.equal(job.result.imported, 4);
  assert.equal(fs.readdirSync(path.join(out, 'backups')).length, 1, 'the store was copied first');
  const queue = JSON.stringify(await (await fetch(base + '/api/visits')).json());
  assert.ok(queue.includes('"downloaded":true'), 'a photo that is on disk is not blamed on the sync');
});
