import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, setCameraPlacement, createStand, createRoute, createField, upsertPhoto, addDetection,
  upsertBuck, upsertWeatherHour, groupVisits, recordCameraDay, allStands } from '../db.mjs';
import { rankStands, choose } from '../stand-ranking.mjs';
import { evidenceFor } from '../evidence.mjs';
import { createServer } from '../serve.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-plan-'));
const LAT = 44.12, LNG = -90.65;
const N = d => LAT + d / 111320;                              // metres north of the stand
const HOURS = ['13', '14', '15', '16', '17'];
const sit = (dirs, extra = {}) => ({ date: '2026-11-07', window: 'PM', windDir: dirs[2],
  hourly: dirs.map((d, i) => ({ time: `2026-11-07T${HOURS[i]}:00`, windDir: d, wind: 8 })), ...extra });
const stand = (name, winds, extra = {}) => ({ id: name, name, lat: LAT, lng: LNG, winds, lanes: [], nearbyCameras: [], ...extra });
const whys = r => r.reasons.map(x => x.why).join(' | ');

test('a wind that swings during the sit costs the stand, and says when', () => {
  const [steady] = rankStands({ stands: [stand('A', ['N'])], sit: sit([0, 0, 0, 0, 0]) });
  const [turns] = rankStands({ stands: [stand('A', ['N'])], sit: sit([0, 0, 0, 180, 180]) });
  assert.equal(steady.total - turns.total, 12);
  assert.match(whys(turns), /wrong for this stand from 4 PM to 5 PM \(S\)/);
  assert.deepEqual(turns.windHours.map(h => h.ok), [true, true, true, false, false]);
  const [late] = rankStands({ stands: [stand('A', ['S'])], sit: sit([0, 0, 0, 180, 180]) });
  assert.equal(late.huntable, false);
  assert.match(whys(late), /only suits this stand from 4 PM to 5 PM/);
  const [old] = rankStands({ stands: [stand('A', ['N'])], sit: { date: '2026-11-07', window: 'PM', windDir: 0 } });
  assert.deepEqual([old.total, old.windShare], [steady.total, null], 'a plan from before hours were kept still ranks');
});

test('a stand is named only when its wind is known to suit it', () => {
  const at = (stands, dirs) => choose(rankStands({ stands, sit: sit(dirs) }));
  assert.equal(choose([]).kind, 'no-stands');
  assert.deepEqual(at([stand('A', []), stand('B', [])], [0, 0, 0, 0, 0]).unjudged, ['A', 'B']);
  assert.equal(at([stand('A', ['S']), stand('B', ['SW'])], [0, 0, 0, 0, 0]).kind, 'none-suit');
  const pick = at([stand('A', ['N']), stand('B', ['N']), stand('C', ['S']), stand('D', [])], [0, 0, 0, 0, 0]);
  assert.deepEqual([pick.kind, pick.name, pick.levelWith, pick.unjudged], ['pick', 'A', ['B'], ['D']]);
  assert.equal(at([stand('A', ['N'])], [180, 180, 0, 180, 180]).kind, 'none-suit', 'right for one hour in five is not right');
});

test('without lanes, scent over mapped deer ground counts against a stand and silence is not praise', () => {
  const field = { name: 'Hay', crop: 'alfalfa', points: [[LNG, N(-100)], [LNG + 0.0002, N(-100)], [LNG, N(-120)]] };
  const ask = (dir, extra = {}) => rankStands({ stands: [stand('A', [], extra)], fields: [field], sit: sit(Array(5).fill(dir)) })[0];
  assert.equal(ask(0).total, ask(180).total - 15);
  assert.match(whys(ask(0)), /N wind carries your scent toward Hay/);
  assert.equal(ask(180).huntable, null, 'finding nothing is still not knowing');
  const cam = { id: 'c', name: 'Creek', metres: 100, lat: N(100), lng: LNG, recentDetections: 3 };
  assert.match(whys(ask(180, { nearbyCameras: [cam] })), /toward Creek/);
  assert.doesNotMatch(whys(ask(180, { nearbyCameras: [{ ...cam, recentDetections: 0 }] })), /toward Creek/);
});

test('a stand with only a dirty walk in is marked down, judged on the wind as you walk', () => {
  const asked = [];
  const walkFor = ok => (s, dir) => { asked.push(dir); return { walk: { ok, why: 'the walk' }, routes: [] }; };
  const run = ok => rankStands({ stands: [stand('A', ['N'])], sit: sit([0, 0, 0, 90, 90]), walkFor: walkFor(ok) })[0];
  assert.equal(run(true).total - run(false).total, 12);
  assert.deepEqual([...new Set(asked)], [0]);
  assert.ok(run(true).reasons.every(r => r.from === 'forecast' || r.from === 'yours'));
});

test('no deer at any camera is not a mark against the stand with a camera', () => {
  const row = per100 => ({ cameraId: 'c', name: 'Creek', hours: 40, detections: per100 ? 2 : 0, per100, enough: true, nocturnalShare: null });
  const run = per100 => rankStands({ stands: [stand('A', ['N'], { nearbyCameras: [{ id: 'c', name: 'Creek', metres: 50 }] })],
    sit: sit([0, 0, 0, 0, 0]), evidence: { condition: 'dusk', rows: [row(per100)] } })[0].total;
  assert.deepEqual([run(0), run(5)], [30, 48]);
});

/** Two hand-placed cameras beside two stands; Creek was dead for most of it. */
function property(out = tmp()) {
  const db = openDb(out);
  for (const [id, name, m] of [['a', 'Ridge', 0], ['b', 'Creek', 1500]]) {
    const c = upsertCamera(db, { id, name, lat: null, lng: null }, { provider: 'spypoint' });
    setCameraPlacement(db, c.id, { lat: N(m), lng: LNG });
    for (let d = 1; d <= 6; d++) recordCameraDay(db, { cameraId: c.id, day: `2026-11-0${d}`,
      state: id === 'b' && d > 2 ? 'silent' : 'live', photos: 0, observedAt: '2026-11-06T20:00:00Z' });
  }
  const a = createStand(db, { name: 'Ridge stand', lat: N(60), lng: LNG, goodWinds: ['N'] });
  createStand(db, { name: 'Creek stand', lat: N(1560), lng: LNG });
  const loc = db.prepare('SELECT weather_location_id w FROM cameras').get().w;
  for (let d = 1; d <= 6; d++) for (let h = 0; h < 24; h++) {
    upsertWeatherHour(db, loc, `2026-11-0${d}T${String(h).padStart(2, '0')}:00:00Z`, { tempF: 40, windDir: 0 });
  }
  const buck = upsertBuck(db, 'Split G2');
  [[3, '22:40:00'], [3, '22:40:04'], [4, '17:00:00']].forEach(([d, t], i) => {
    const p = upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'p' + i, takenAt: `2026-11-0${d}T${t}Z` });
    addDetection(db, { photoId: p.id, species: 'deer', buckId: buck.id, source: 'manual', confirmed: true });
  });
  groupVisits(db);
  return { db, out, a };
}

test('stands know hand-placed cameras, and evidence counts visits over watched hours', () => {
  const { db } = property();
  assert.deepEqual(allStands(db).map(s => s.nearbyCameras.map(c => c.name)), [['Creek'], ['Ridge']]);
  const e = evidenceFor(db, { window: 'PM', windDir: 180, windFrom: 'S' });
  const [creek, ridge] = ['Creek', 'Ridge'].map(n => e.rows.find(r => r.name === n));
  assert.ok(ridge.deployedHours > creek.deployedHours * 2.5, `${ridge.deployedHours} against ${creek.deployedHours}`);
  assert.equal(ridge.totalSightings, 2, 'a burst is one visit');
});

test('over HTTP: any sit ahead, its bucks, and a refusal for a day with no forecast', async t => {
  const { db, out, a } = property();
  createRoute(db, { standId: a.id, name: 'Ditch', points: [[LNG, N(400)], [LNG, N(250)]] });
  db.close();
  const day = (date, window, dir) => ({ ...sit(Array(5).fill(dir)), date, window, windFrom: dir ? 'S' : 'N', rating: 'good', total: 20, parts: [],
    sunrise: date + 'T06:45', sunset: date + 'T16:45', utcOffsetSeconds: -21600, timezone: 'America/Chicago' });
  fs.writeFileSync(path.join(out, 'plan.json'), JSON.stringify({ generatedAt: '2026-11-06T18:00:00Z',
    sits: [day('2026-11-08', 'PM', 180), day('2026-11-07', 'PM', 0), day('2026-11-07', 'AM', 0), day('2026-11-05', 'AM', 0)] }));
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`, now = 'now=' + Date.parse('2026-11-06T22:00:00Z');
  const get = async q => { const r = await fetch(`${base}/api/plan?${now}&${q}`); return [r.status, await r.json()]; };
  assert.equal((await fetch(base + '/plan')).status, 200);
  const [, first] = await get('');
  assert.deepEqual([first.sit.date, first.sit.window, first.days.length], ['2026-11-07', 'AM', 3], 'the past is not offered');
  const [, pm] = await get('date=2026-11-07&window=PM');
  assert.deepEqual([pm.decision.kind, pm.decision.name, pm.decision.unjudged], ['pick', 'Ridge stand', ['Creek stand']]);
  const ridge = pm.stands.find(s => s.name === 'Ridge stand');
  assert.deepEqual(ridge.bucks.map(b => [b.name, b.visits, b.inLight, b.camera]), [['Split G2', 2, 1, 'Ridge']]);
  assert.equal(ridge.walk.ok, false, 'the walk comes in from upwind');
  assert.ok(ridge.depart.walkKnown);
  assert.equal((await get('date=2026-11-08&window=PM'))[1].stands.find(s => s.name === 'Ridge stand').huntable, false);
  assert.equal((await get('date=2026-11-05&window=AM'))[0], 404);
});
