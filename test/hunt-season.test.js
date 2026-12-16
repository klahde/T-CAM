import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { rifleWeek, weaponFor, seasonOf, shotFactors } from '../hunt-season.mjs';
import { blocksFor, dayPlan } from '../day-blocks.mjs';
import { windFit } from '../coverage.mjs';
import { rankStands } from '../stand-ranking.mjs';
import { activity } from '../activity.mjs';
import { report } from '../reports.mjs';
import { openDb, createStand, upsertCamera, setCameraPlacement, recordCameraDay } from '../db.mjs';
import { createServer } from '../serve.mjs';

const LAT = 44.12, LNG = -90.65;
const stand = (name, facing, extra = {}) => ({ id: name, name, lat: LAT, lng: LNG, facing_deg: facing, winds: [], lanes: [], nearbyCameras: [], ...extra });

test('rifle week is the Saturday before Thanksgiving to the Sunday after', () => {
  assert.deepEqual(rifleWeek(2026), { from: '2026-11-21', to: '2026-11-29' });     // the DNR's own dates
  assert.deepEqual(rifleWeek(2024), { from: '2024-11-23', to: '2024-12-01' });     // November opening on a Friday
  assert.deepEqual(rifleWeek(2029), { from: '2029-11-17', to: '2029-11-25' });     // November opening on a Thursday
  assert.deepEqual(['2026-11-20', '2026-11-21', '2026-11-29', '2026-11-30', undefined].map(weaponFor), ['bow', 'rifle', 'rifle', 'bow', 'bow']);
  assert.deepEqual(['2026-08-31', '2026-09-01', '2026-11-25', '2027-01-31', '2027-02-01'].map(seasonOf), ['off', 'bow', 'rifle', 'bow', 'off']);
});

test('a rifle makes a crosswind workable and nothing else', () => {
  const s = stand('A', 0);                                       // faces north
  const of = w => ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S'].map(p => windFit(s, p, w)).join(' ');
  assert.equal(of('bow'), 'good good good bad bad bad bad bad bad');
  assert.equal(of('rifle'), 'good good good side side side bad bad bad');
  assert.equal(windFit(stand('B', null), 'N', 'rifle'), null, 'a rifle does not make an unknown wind known');
  const lane = deg => ({ to: [LNG + Math.sin(deg * Math.PI / 180) / 800, LAT + Math.cos(deg * Math.PI / 180) / 1113] });
  const two = stand('C', null, { lanes: [lane(0), lane(90)] });
  assert.deepEqual([windFit(two, 'S', 'bow'), windFit(two, 'S', 'rifle')], ['bad', 'side'], 'one lane fouled, one clean');
  assert.equal(windFit(stand('D', null, { lanes: [lane(0)] }), 'S', 'rifle'), 'bad');
});

test('the ranking uses the date, and can be told otherwise', () => {
  const at = (date, weapon) => rankStands({ stands: [stand('A', 0)], sit: { date, window: 'PM', windDir: 90, weapon } })[0];
  assert.equal(at('2026-11-10').huntable, false);
  const gun = at('2026-11-22');
  assert.deepEqual([gun.huntable, gun.sideWind, gun.weapon], [true, true, 'rifle']);
  assert.ok(gun.total < rankStands({ stands: [stand('A', 270 + 180)], sit: { date: '2026-11-22', window: 'PM', windDir: 90 } })[0].total, 'a true wind still beats a crosswind');
  assert.equal(at('2026-11-22', 'bow').huntable, false);
});

test('fog and gales count against a rifle and not a bow', () => {
  const hours = [1, 2, 3].map(() => ({ wind: 25, visibilityFt: 600 }));
  assert.deepEqual(shotFactors(hours, 'rifle').map(f => f.key), ['sight', 'drift']);
  assert.deepEqual(shotFactors(hours, 'bow'), []);
  assert.deepEqual(shotFactors([{ wind: 5, visibilityFt: null }], 'rifle'), [], 'no forecast of it is not fog');
});

const day = (date, rut, rise, set, change = () => ({})) => ({ date, rut, sunrise: date + 'T' + rise, sunset: date + 'T' + set, utcOffsetSeconds: -21600,
  hourly: Array.from({ length: 24 }, (_, h) => ({ time: `${date}T${String(h).padStart(2, '0')}:00`, temp: 33, wind: 8, windDir: 0, precip: 0, visibilityFt: 60000, ...change(h) })) });
const rank = stands => sits => sits.map(sit => ({ stands: rankStands({ stands, sit }) }));
const plan = (d, stands, weapon = 'bow', now = 0) => dayPlan(d, { rank: rank(stands), weapon, now });
const said = p => p.stands.map(s => s.cells.map(c => c.verdict).join(' '));

test('blocks are about three hours, inside legal light, with no slivers', () => {
  const b = (rise, set) => blocksFor(day('2026-11-18', '', rise, set)).map(x => [x.name, x.label, x.hours.length]);
  assert.deepEqual(b('07:00', '16:30'), [['Morning', 'First light to 9 AM', 3], ['Late morning', '9 AM to noon', 3], ['Midday', 'noon to 3 PM', 3], ['Evening', '3 PM to dark', 2]]);
  assert.equal(b('06:30', '19:20').length, 5, 'September has room for one more');
  assert.deepEqual(b('07:20', '18:05').at(-1)[1], '3 PM to dark', 'twenty-five minutes is not a block');
});

test('sit the ends of the day, skip the middle, and sit through it at the peak of the rut', () => {
  const s = [stand('A', 0)];
  assert.deepEqual(said(plan(day('2026-10-10', 'October transition', '07:10', '18:30'), s)), ['sit skip skip sit']);
  assert.deepEqual(said(plan(day('2026-11-07', 'Peak rut — best week', '06:45', '16:45'), s)), ['sit sit sit sit']);
  assert.deepEqual(said(plan(day('2026-11-18', 'Post-peak seeking', '07:00', '16:30'), s)), ['sit maybe maybe sit']);
  assert.deepEqual(said(plan(day('2026-12-28', 'Late season', '07:30', '16:30'), s))[0].split(' ').at(0), 'sit', 'a warm late morning');
  assert.deepEqual(said(plan(day('2026-12-28', 'Late season', '07:30', '16:30', () => ({ temp: 10 })), s)), ['maybe skip skip sit']);
  assert.equal(plan(day('2026-07-01', 'Off season', '05:20', '20:50'), s), null);
});

test('each block is judged on its own wind, and one line says the whole day', () => {
  const d = day('2026-11-18', 'Post-peak seeking', '07:00', '16:30', h => ({ windDir: h < 12 ? 0 : 180 }));
  const p = plan(d, [stand('North', 0), stand('South', 180), stand('Blank', null)]);
  const of = n => p.stands.find(s => s.name === n);
  assert.deepEqual(of('North').cells.map(c => c.verdict), ['sit', 'maybe', 'skip', 'skip']);
  assert.equal(of('North').line, 'Sit first light to 9 AM. Maybe 9 AM to noon: the rut keeps some bucks moving through the day. Skip noon to dark: S wind carries your scent to the deer.');
  assert.match(of('Blank').line, /^No facing arrow/);
  assert.deepEqual(p.blocks.map(b => b.best?.name), ['North', 'North', 'South', 'South'], 'the stand to be in changes with the wind');
});

test('weather takes a block down, and the rifle is judged on its own terms', () => {
  const s = [stand('A', 0)], at = (change, weapon) => said(plan(day('2026-11-23', 'Post-peak seeking', '07:05', '16:28', change), s, weapon))[0].split(' ')[0];
  assert.equal(at(() => ({ precip: 0.1 }), 'bow'), 'maybe');
  assert.deepEqual([at(() => ({ visibilityFt: 500 }), 'bow'), at(() => ({ visibilityFt: 500 }), 'rifle')], ['sit', 'maybe']);
  assert.deepEqual([at(() => ({ windDir: 90 }), 'bow'), at(() => ({ windDir: 90 }), 'rifle')], ['skip', 'maybe']);
  assert.equal(at(() => ({ visibilityFt: 500, precip: 0.1 }), 'rifle'), 'skip');
});

test('over HTTP: the day, the switch, and a plan from before whole days were kept', async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-gun-'));
  const db = openDb(out);
  createStand(db, { name: 'Ladder', lat: LAT, lng: LNG, facingDeg: 0 });
  db.close();
  const d = day('2026-11-22', 'Post-peak seeking', '07:05', '16:28', () => ({ windDir: 90 }));
  const sit = { date: d.date, window: 'AM', windDir: 90, windFrom: 'E', rating: 'good', total: 25, parts: [], hourly: d.hourly.slice(6, 11), sunrise: d.sunrise, sunset: d.sunset, utcOffsetSeconds: -21600 };
  const write = days => fs.writeFileSync(path.join(out, 'plan.json'), JSON.stringify({ generatedAt: '2026-11-21T18:00:00Z', sits: [sit], days }));
  write([d]);
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = async q => (await fetch(`http://127.0.0.1:${server.address().port}/api/plan?now=${Date.parse('2026-11-22T16:00:00Z')}${q}`)).json();
  const gun = await get('');
  assert.deepEqual([gun.weapon, gun.usualWeapon, gun.rifleWeek.from], ['rifle', 'rifle', '2026-11-21']);
  assert.deepEqual(gun.wholeDay.stands[0].cells.map(c => c.verdict), ['maybe', 'maybe', 'maybe', 'maybe']);
  assert.deepEqual(gun.wholeDay.blocks.map(b => b.over), [true, false, false, false], 'ten in the morning');
  const bow = await get('&date=2026-11-22&window=AM&weapon=bow');
  assert.deepEqual([bow.weapon, bow.decision.kind, bow.wholeDay.stands[0].cells[0].verdict], ['bow', 'none-suit', 'skip']);
  write(undefined);
  const old = await get('');
  assert.deepEqual([old.wholeDay, old.wholeDayMissing], [null, true]);
});

test('deer can be counted by season, and the report puts the two side by side', () => {
  const db = openDb(fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-gun-')));
  const c = upsertCamera(db, { id: 'a', name: 'Ridge', lat: null, lng: null }, { provider: 'spypoint' });
  setCameraPlacement(db, c.id, { lat: LAT, lng: LNG });
  for (const d of ['2026-11-10', '2026-11-19', '2026-11-22']) recordCameraDay(db, { cameraId: c.id, day: d, state: 'live', photos: 0, observedAt: d + 'T20:00:00Z' });
  const now = Date.parse('2026-12-15T18:00:00Z');
  const h = k => activity(db, { conditions: ['season:' + k], now }).cameras[0].hours;
  assert.ok(h('rifle') > 0 && h('bow') > h('rifle'), `${h('bow')} and ${h('rifle')}`);
  const r = report(db, { range: 'season', end: '2026-12-15', now });
  assert.deepEqual([r.seasons.bow.hours, r.seasons.rifle.hours, r.seasons.rifle.visits], [h('bow'), h('rifle'), 0]);
  assert.equal(report(db, { range: 'week', end: '2026-12-15', now }).seasons, null);
});
