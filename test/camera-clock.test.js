import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { clockToUtc, readExif } from '../camera-clock.mjs';
import { openDb, upsertCamera, upsertPhoto, groupVisits, reviewVisit, addDetection } from '../db.mjs';
import { PROVIDERS } from '../providers/index.mjs';
import { cameraJpeg } from '../fixtures/jpeg.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-clock-'));

test('the Z on a SpyPoint clock is not believed; the offset in the file is', () => {
  // Real shape, invented moment: dusk by the camera, filed as noon before.
  assert.equal(clockToUtc('2026-11-20T17:41:30.000Z', '-06:00'), '2026-11-20T23:41:30.000Z');
  assert.equal(clockToUtc('2026:07:01 05:30:00', '-05:00'), '2026-07-01T10:30:00.000Z');
  assert.equal(clockToUtc('2026-11-20T17:41:30Z'), new Date(2026, 10, 20, 17, 41, 30).toISOString(), 'no offset: this PC');
  for (const bad of [null, '', 'soon', '2026:13:01 00:00:00', '0000:00:00 00:00:00']) assert.equal(clockToUtc(bad), null);
  const sp = PROVIDERS.spypoint;
  const p = { originDate: '2026-11-20T17:41:30.000Z', date: '2026-11-21T03:00:00.000Z' };
  assert.equal(sp.photoDate(p, '-06:00'), '2026-11-20T23:41:30.000Z');
  assert.equal(sp.photoDate({ date: p.date }), p.date, 'the receipt stamp really is UTC');
  assert.equal(sp.photoCursor(p), p.originDate, 'paging stays in the terms the vendor compares');
});

test('EXIF gives the clock, its offset and the model, and damage reads as missing', () => {
  const jpg = cameraJpeg({ clock: '2026:12:20 06:40:05' });
  assert.deepEqual(readExif(jpg), { clock: '2026:12:20 06:40:05', offset: '-06:00', make: 'Spypoint', model: 'FLEX-M2' });
  assert.equal(readExif(cameraJpeg({ offset: null })).offset, null);
  for (let n = 0; n < jpg.length; n += 7) assert.doesNotThrow(() => readExif(jpg.subarray(0, n)));
  assert.equal(readExif(Buffer.from('not a picture')).clock, null);
});

test('photos already stored are moved to the right instant, once', () => {
  const out = tmp();
  let db = openDb(out);
  upsertCamera(db, { id: 'a', name: 'Ridge', lat: 44.12, lng: -90.65 }, { provider: 'spypoint' });
  const clock = '2026-11-20T17:41:30.000Z';
  upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'old', takenAt: clock, raw: { originDate: clock } });
  upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'right', takenAt: '2026-12-14T00:00:00.000Z', raw: { originDate: clock } });
  db.prepare('UPDATE cameras SET last_seen = ?').run('2026-11-30T17:00:00.000Z');
  groupVisits(db);
  reviewVisit(db, 1, { notes: 'the big one' });
  // Put the store back to the version that held the mistake.
  db.exec('ALTER TABLE camera_days DROP COLUMN source');
  db.prepare('DELETE FROM schema_version WHERE version >= 24').run();
  db.close();
  for (let i = 0; i < 2; i++) { db = openDb(out); if (i === 0) db.close(); }
  const at = id => db.prepare('SELECT * FROM photos WHERE id = ?').get('spypoint:' + id);
  assert.equal(at('old').taken_at, clockToUtc(clock));
  assert.equal(at('old').hour_utc, clockToUtc(clock).slice(0, 13) + ':00:00Z');
  assert.equal(at('right').taken_at, '2026-12-14T00:00:00.000Z');
  assert.equal(db.prepare('SELECT last_seen FROM cameras').get().last_seen, clockToUtc('2026-11-30T17:00:00.000Z'));
  const v = db.prepare('SELECT * FROM visits WHERE id = 1').get();
  assert.deepEqual([v.started_at, v.notes], [clockToUtc(clock), 'the big one']);
});

test('a sync does not undo a review', () => {
  // Every sync regroups. It used to delete every visit first, and the reviewed
  // marks, notes and review log went with them.
  const db = openDb(tmp());
  upsertCamera(db, { id: 'a', name: 'Ridge', lat: 44.12, lng: -90.65 }, { provider: 'spypoint' });
  const shoot = (n, at) => upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: n, takenAt: at });
  shoot('1', '2026-12-12T12:00:00.000Z'); shoot('2', '2026-12-12T18:00:00.000Z'); shoot('3', '2026-12-12T18:03:20.000Z');
  groupVisits(db, { gapSeconds: 120 });
  for (const id of [1, 2, 3]) {
    reviewVisit(db, id, { notes: 'note ' + id });
    db.prepare("INSERT INTO review_audit (visit_id, reviewed, changed_at) VALUES (?, 1, '2026-12-13')").run(id);
  }
  const all = () => db.prepare('SELECT id, photo_count n, reviewed_at IS NOT NULL r, notes FROM visits ORDER BY started_at').all().map(x => ({ ...x }));
  const was = all();
  groupVisits(db, { gapSeconds: 120 });
  assert.deepEqual(all(), was, 'nothing new, nothing changed');

  shoot('4', '2026-12-12T18:01:40.000Z');     // a late frame that joins two visits
  shoot('5', '2026-12-12T09:00:00.000Z');     // and one on its own
  groupVisits(db, { gapSeconds: 120 });
  const now = all();
  assert.deepEqual(now.map(v => [v.n, v.r, v.notes]),
    [[1, 0, null], [1, 1, 'note 1'], [3, 0, 'note 2\nnote 3']], 'an unseen frame asks for another look, and keeps the notes');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM review_audit').get().n, 3, 'the log survives a merge');
});
