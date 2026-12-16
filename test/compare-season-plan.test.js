import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { openDb, upsertCamera, setCameraPlacement, upsertPhoto, addDetection, groupVisits, upsertBuck, createStand, createRoute, logSit } from '../db.mjs';
import { saveFact } from '../history.mjs';
import { comparable, answer, undoAnswer } from '../compare.mjs';
import { star, album, recap, fallOf } from '../season-recap.mjs';
import { gamePlan, nextOpener } from '../game-plan.mjs';
import { compareHtml } from '../compare-page.mjs';
import { seasonHtml } from '../season-page.mjs';
import { gamePlanHtml } from '../game-plan-page.mjs';
import { OWNER_PAGES } from '../visitors.mjs';

const LAT = 44.12, LNG = -90.65;
function world() {
  const db = openDb(fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-cmp-')));
  for (const [id, name, d] of [['a', 'Creek', 0], ['b', 'Ridge', 0.03]]) {
    upsertCamera(db, { id, name, lat: null, lng: null }, { provider: 'spypoint' });
    setCameraPlacement(db, 'spypoint:' + id, { lat: LAT + d, lng: LNG });
  }
  let n = 0;
  const photo = (at, cam = 'a', file = true) => upsertPhoto(db, { provider: 'spypoint', cameraId: cam, nativeId: 'p' + ++n, takenAt: at, filePath: file ? `x/${n}.jpg` : null }).id;
  const deer = (at, o = {}, cam) => { const id = photo(at, cam); const d = addDetection(db, { photoId: id, species: 'deer', source: 'manual', confirmed: true, sex: 'buck', ...o }); groupVisits(db); return d.id; };
  return { db, photo, deer };
}
const buckOf = (db, id) => db.prepare('SELECT buck_id b, sex, points FROM detections WHERE id = ?').get(id);

test('side by side: one entry for each deer, with every frame of its visit', () => {
  const { db, photo, deer } = world();
  photo('2026-10-03T12:00:00Z'); const a = deer('2026-10-03T12:00:30Z', { points: 8 });
  deer('2026-10-04T12:00:00Z', { count: 3, sex: 'doe' });
  addDetection(db, { photoId: photo('2026-10-05T12:00:00Z'), species: 'deer', source: 'camera-ai' });
  const c = comparable(db);
  assert.deepEqual(c.items.map(i => [i.id, i.frames.length, i.first]), [[a, 2, 1]], 'three does in one tag, and a camera guess, are not one deer you know');
  assert.match(c.items[0].frames[0].file, /^\/photos\/x\/1\.jpg$/);
});

test('same deer: two unnamed get a name, a named one lends his, and undo puts it all back', () => {
  const { db, deer } = world();
  const a = deer('2026-10-03T12:00:00Z', { points: 8 }), b = deer('2026-10-05T12:00:00Z'), c = deer('2026-10-07T12:00:00Z');
  assert.equal(answer(db, { a, b, same: true }).says, 'Both are now 8-Point #1.');
  assert.equal(answer(db, { a: c, b: a, same: true }).says, 'Tagged as 8-Point #1.');
  assert.equal(buckOf(db, c).b, buckOf(db, a).b);
  undoAnswer(db);
  assert.equal(buckOf(db, c).b, null); assert.ok(buckOf(db, a).b, 'only the last answer is taken back');
  assert.throws(() => undoAnswer(db), /nothing to undo/);
  assert.throws(() => answer(db, { a, b, same: true }), /already/);
});

test('undoing a new name removes the name, but not a tag you changed since', () => {
  const { db, deer } = world();
  const a = deer('2026-10-03T12:00:00Z'), b = deer('2026-10-05T12:00:00Z'), other = upsertBuck(db, 'Wide One');
  answer(db, { a, b, same: true });
  db.prepare('UPDATE detections SET buck_id = ? WHERE id = ?').run(other.id, b);
  undoAnswer(db);
  assert.equal(buckOf(db, a).b, null); assert.equal(buckOf(db, b).b, other.id);
  assert.deepEqual(db.prepare('SELECT name FROM bucks').all().map(x => x.name), ['Wide One']);
});

test('two names turn out to be one deer: every visit moves, the notes stay, and undo restores both', () => {
  const { db, deer } = world();
  const x = upsertBuck(db, 'Split Brow', 'torn ear'), y = upsertBuck(db, '8-Point #1', 'left G2 short', { points: 8 });
  const a = deer('2026-10-03T12:00:00Z', { buckId: x.id }), b = deer('2026-10-05T12:00:00Z', { buckId: y.id }), b2 = deer('2026-10-06T12:00:00Z', { buckId: y.id });
  assert.throws(() => answer(db, { a, b, same: true }), /which of the two names/);
  assert.throws(() => answer(db, { a, b, same: true, keep: 999 }), /which of the two names/);
  const before = db.prepare('SELECT * FROM bucks ORDER BY id').all();
  answer(db, { a, b, same: true, keep: x.id });
  assert.deepEqual([a, b, b2].map(i => buckOf(db, i).b), [x.id, x.id, x.id]);
  assert.deepEqual(db.prepare('SELECT name, notes FROM bucks').all().map(r => ({ ...r })), [{ name: 'Split Brow', notes: 'torn ear\n8-Point #1: left G2 short' }]);
  undoAnswer(db);
  assert.deepEqual(db.prepare('SELECT * FROM bucks ORDER BY id').all(), before);
  assert.deepEqual([a, b, b2].map(i => buckOf(db, i).b), [x.id, y.id, y.id]);
});

test('answers that cannot be true are refused and change nothing', () => {
  const { db, deer } = world();
  const a = deer('2026-10-03T12:00:00Z'), doe = deer('2026-10-05T12:00:00Z', { sex: 'doe' }), b = deer('2026-10-07T12:00:00Z'), b2 = deer('2026-10-07T12:01:00Z'), un = deer('2026-10-08T12:00:00Z', { sex: 'unknown' }), un2 = deer('2026-10-09T12:00:00Z', { sex: 'unknown' });
  assert.throws(() => answer(db, { a, b: a, same: true }), /same photo/);
  assert.throws(() => answer(db, { a, b: doe, same: true }), /one is tagged a buck and the other a doe/);
  assert.throws(() => answer(db, { a: b, b: b2, same: true }), /one visit/);
  assert.throws(() => answer(db, { a: un, b: un2, same: true }), /buck or a doe/);
  assert.throws(() => answer(db, { a, b: 12345, same: true }), /no longer tagged/);
  answer(db, { a, b, same: true });
  assert.throws(() => answer(db, { a, b: b2, same: true }), /one of these visits/, 'he is in that visit already, so the other is someone else');
  assert.equal(buckOf(db, b2).b, null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM bucks').get().n, 1);
});

test('different deer is remembered once, in either order, and can be taken back', () => {
  const { db, deer } = world();
  const a = deer('2026-10-03T12:00:00Z'), b = deer('2026-10-05T12:00:00Z');
  answer(db, { a: b, b: a, same: false }); answer(db, { a, b, same: false });
  assert.deepEqual(comparable(db).apart, [[a, b]]);
  db.prepare('DELETE FROM deer_apart').run(); answer(db, { a, b, same: false }); undoAnswer(db);
  assert.deepEqual(comparable(db).apart, []);
  answer(db, { a, b, same: false }); answer(db, { a, b, same: true });
  assert.deepEqual(comparable(db).apart, [], 'changing your mind clears it');
});

test('stars are kept through a sync, and go when the photo does', () => {
  const { db, photo } = world(), id = photo('2026-10-03T12:00:00Z');
  star(db, id, true); star(db, id, true);
  upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'p1', takenAt: '2026-10-03T12:00:00Z' });
  assert.deepEqual(album(db).map(p => [p.id, p.camera, p.tags]), [[id, 'Creek', []]]);
  assert.throws(() => star(db, 'nope', true), /no such photo/);
  star(db, id, false); assert.equal(album(db).length, 0);
});

test('a fall runs September to January, and holds only what you tagged', () => {
  assert.deepEqual(['2026-09-01', '2027-01-31', '2027-02-01', '2026-08-31'].map(fallOf), [2026, 2026, null, null]);
  const { db, photo, deer } = world(), b = upsertBuck(db, 'Wide One', null, { points: 10 });
  deer('2026-11-07T13:00:00Z', { buckId: b.id }); const second = deer('2026-11-07T22:00:00Z', { buckId: b.id }); deer('2027-01-10T14:00:00Z', { sex: 'doe' }); deer('2025-11-07T14:00:00Z');
  addDetection(db, { photoId: photo('2026-11-09T13:00:00Z'), species: 'deer', source: 'camera-ai' }); groupVisits(db);
  star(db, db.prepare('SELECT photo_id p FROM detections WHERE id = ?').get(second - 1).p, true);
  logSit(db, { date: '2026-11-07', window: 'AM', deer: 4, bucks: 1 }); logSit(db, { date: '2026-11-08', window: 'AM' });
  const r = recap(db, { now: Date.parse('2027-03-01T12:00:00Z') });
  assert.deepEqual([r.year, r.years, r.deer, r.buck, r.doe, r.daysSeen, r.over], [2026, [2026, 2025], 3, 2, 1, 2, true]);
  assert.deepEqual(r.big, [{ day: '2026-11-07', visits: 2, bucks: 2, working: null }], 'one visit is not a big day');
  assert.deepEqual([r.top.length, r.top[0].visits, r.top[0].days, r.top[0].file], [1, 2, 1, album(db)[0].file], 'the starred photo is his picture');
  assert.deepEqual(r.sits, { count: 2, counted: 1, deer: 4, harvested: 0, best: { date: '2026-11-07', stand: null, deer: 4, window: 'AM' } });
  assert.equal(recap(db, { year: 2025 }).deer, 1);
  const none = recap(openDb(fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-cmp-'))), { now: Date.parse('2026-05-01T12:00:00Z') });
  assert.deepEqual([none.year, none.deer, none.top, none.coldest], [2025, 0, [], null]);
});

test('the game plan is for the next rifle opener, with winds, the walk, deer and when to leave', () => {
  assert.deepEqual(['2026-11-20', '2026-11-25', '2026-12-15'].map(nextOpener), ['2026-11-21', '2026-11-25', '2027-11-20']);
  const { db, deer } = world(), b = upsertBuck(db, 'Wide One'), NOW = Date.parse('2026-11-01T18:00:00Z');
  const st = createStand(db, { name: 'Oak', type: 'box-blind', lat: LAT + 0.001, lng: LNG, goodWinds: ['NW', 'W'] }), bare = createStand(db, { name: 'Far', lat: LAT - 0.02, lng: LNG });
  createRoute(db, { standId: st.id, points: [[LNG, LAT + 0.006], [LNG, LAT + 0.001]] });
  deer('2026-10-20T13:00:00Z', { buckId: b.id }); deer('2026-10-21T05:00:00Z', { sex: 'doe' }); deer('2024-10-20T13:00:00Z');
  saveFact(db, 'spot-ground', { rings: [[[[LNG - 0.01, LAT - 0.01], [LNG + 0.01, LAT - 0.01], [LNG + 0.01, LAT + 0.01]]]] });
  const p = gamePlan(db, { now: NOW }), oak = p.stands.find(s => s.name === 'Oak'), far = p.stands.find(s => s.name === 'Far');
  assert.deepEqual([p.date, p.weapon, p.opener, p.light.sunrise.slice(-2), p.light.close.slice(-2)], ['2026-11-21', 'rifle', true, 'AM', 'PM']);
  assert.deepEqual([oak.visits, oak.light.dawn, oak.light.night, oak.named], [2, 1, 1, [{ name: 'Wide One', visits: 1 }]]);
  assert.ok(Math.abs(oak.walks[0].yards - 610) <= 10); assert.ok(oak.walks[0].minutes > 5);
  const at = t => { const [, h, m, x] = /(\d+):(\d+) (AM|PM)/.exec(t); return (h % 12 + (x === 'PM' ? 12 : 0)) * 60 + Number(m); };
  assert.ok(Math.abs(at(p.light.open) - at(oak.walks[0].leave) - 30 - oak.walks[0].minutes) <= 1);
  const nw = p.winds.find(w => w.from === 'NW').stands, n = p.winds.find(w => w.from === 'N').stands;
  assert.equal(nw.find(s => s.name === 'Oak').fit, 'good');
  assert.equal(n.find(s => s.name === 'Oak').walk, false, 'walking in from the north on a north wind');
  assert.equal(nw.find(s => s.name === 'Far').fit, null, 'nobody said which winds suit it, which is not a no');
  assert.deepEqual([far.walks, far.cameras, far.windShare], [[], [], null]);
  assert.equal(p.map.length, 2, 'two pieces of ground over a mile apart, two sketches');
  assert.ok(!JSON.stringify(p).includes('44.1') && !JSON.stringify(p).includes('90.6'), 'drawn in yards, not coordinates');
  assert.throws(() => gamePlan(db, { date: '2026-13-40' }), /a date looks like/);
  assert.throws(() => gamePlan(db, { date: '2026-02-31' }), /a date looks like/);
  assert.deepEqual(gamePlan(openDb(fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-cmp-')))).stands, []);
  assert.equal(gamePlan(db, { now: NOW, date: '2026-10-10' }).weapon, 'bow'); assert.ok(bare);
});

test('the three pages parse, and the one with locations is the owner’s alone', () => {
  for (const html of [compareHtml(), seasonHtml(), gamePlanHtml()]) {
    const s = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]; assert.equal(s.length, 1); assert.doesNotThrow(() => new vm.Script(s[0][1]));
  }
  assert.ok(OWNER_PAGES.includes('/gameplan'));
});

test('a long straight walk is checked all the way along, not just where it was tapped', async () => {
  const { scentReaches, routeWinds } = await import('../routes.mjs'), st = { lat: LAT, lng: LNG };
  // 800 m past the stand, 60 m to its north, tapped only at the two ends.
  const past = [[LNG - 0.005, LAT + 0.00054], [LNG + 0.005, LAT + 0.00054]];
  assert.ok(scentReaches(past, st, 0).metres <= 62); assert.equal(scentReaches(past, st, 180), null);
  assert.deepEqual(routeWinds([[LNG, LAT], [LNG, LAT + 0.006]], st).dirty, ['N', 'NNE', 'NNW'], 'standing at the stand is not a wind');
});
