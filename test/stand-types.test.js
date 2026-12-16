import test from 'node:test';
import assert from 'node:assert/strict';
import { STAND_KINDS, windChillF, feelsLikeF, exposure, kindOf } from '../stand-types.mjs';
import { STAND_TYPES } from '../db.mjs';
import { rankStands } from '../stand-ranking.mjs';
import { dayPlan } from '../day-blocks.mjs';

const hours = (temp, wind, precip = 0) => [1, 2, 3].map(() => ({ temp, wind, precip }));
const keys = (type, h) => exposure(type, h).map(f => f.key);

test('every type the database allows is described, and every claim says how it is known', () => {
  assert.deepEqual(Object.keys(STAND_KINDS).sort(), [...STAND_TYPES].sort());
  for (const k of Object.values(STAND_KINDS)) for (const f of k.facts) assert.ok(f.about && f.say && f.basis, JSON.stringify(f));
  assert.deepEqual(['stand', 'ground-blind', 'box-blind'].map(t => kindOf(t).shelter), ['wide open', 'partly closed', 'fully enclosed']);
  assert.doesNotMatch(STAND_KINDS['box-blind'].facts.find(f => f.about === 'Scent').basis, /measured/);
});

test('wind chill matches the Weather Service chart, inside its limits only', () => {
  assert.deepEqual([[0, 15], [30, 10], [10, 25], [-10, 30]].map(([t, v]) => Math.round(windChillF(t, v))), [-19, 21, -11, -39]);
  assert.deepEqual([windChillF(60, 20), windChillF(20, 2), windChillF(null, 5)], [60, 20, null]);
});

test('the same weather feels different in each kind of stand', () => {
  const h = hours(10, 20);
  assert.deepEqual(['stand', 'saddle', 'tripod', 'ground-blind', 'box-blind', 'other'].map(t => { const f = feelsLikeF(t, h); return f === null ? null : Math.round(f); }), [-9, -9, -9, 10, 10, null]);
  assert.deepEqual([keys('stand', h), keys('box-blind', h), keys('other', h)], [['cold'], [], []]);
  assert.deepEqual(keys('stand', hours(-5, 20)), ['frostbite']);
  assert.deepEqual([keys('stand', hours(40, 5, 0.05)), keys('ground-blind', hours(40, 5, 0.05))], [['wet'], []]);
  assert.deepEqual(keys('stand', hours(45, 28)), ['sway']);
  assert.deepEqual(keys('stand', [{ windDir: 0, wind: 8 }]), [], 'a plan from before temperatures were kept says nothing');
});

const stand = (name, type, facing = 0) => ({ id: name, name, type, lat: 44.12, lng: -90.65, facing_deg: facing, winds: [], lanes: [], nearbyCameras: [] });
const day = change => ({ date: '2026-12-28', rut: 'Second rut', sunrise: '2026-12-28T07:30', sunset: '2026-12-28T16:30', utcOffsetSeconds: -21600,
  hourly: Array.from({ length: 24 }, (_, h) => ({ time: `2026-12-28T${String(h).padStart(2, '0')}:00`, temp: 30, wind: 6, windDir: 0, precip: 0, ...change })) });
const plan = (change, stands) => dayPlan(day(change), { weapon: 'bow', now: 0, rank: sits => sits.map(sit => ({ stands: rankStands({ stands, sit }) })) });

test('bitter cold takes an open stand down and leaves a blind alone', () => {
  const all = [stand('Ladder', 'stand'), stand('Pop-up', 'ground-blind'), stand('Box', 'box-blind')];
  const first = change => Object.fromEntries(plan(change, all).stands.map(s => [s.name, s.cells[0]]));
  const cold = first({ temp: 8, wind: 15 });
  assert.deepEqual([cold.Ladder.verdict, cold['Pop-up'].verdict, cold.Box.verdict], ['maybe', 'sit', 'sit']);
  assert.match(cold.Ladder.why, /feels like -9°F in an open stand/);
  assert.deepEqual([cold.Ladder.feels, cold.Box.feels], [-9, 8]);
  assert.equal(first({ temp: -5, wind: 20 }).Ladder.verdict, 'skip');
  assert.deepEqual(Object.values(first({})).map(c => c.verdict), ['sit', 'sit', 'sit'], 'mild weather separates nothing');
  assert.equal(plan({ temp: 8, wind: 15 }, all).blocks[0].best.name === 'Ladder', false);
});

test('a closed blind does not make a wrong wind right, and says why', () => {
  const all = [stand('Ladder', 'stand', 180), stand('Box', 'box-blind', 180)];
  const p = plan({}, all);
  assert.ok(p.stands.every(s => s.cells.every(c => c.verdict === 'skip')));
  assert.match(p.stands.find(s => s.name === 'Box').line, /nobody has measured/);
  assert.doesNotMatch(p.stands.find(s => s.name === 'Ladder').line, /measured/);
  const [a, b] = ['stand', 'box-blind'].map(t => rankStands({ stands: [stand('A', t, 180)], sit: { date: '2026-12-28', window: 'PM', windDir: 0 } })[0]);
  assert.equal(a.total, b.total, 'the claim moves no score');
});

test('the ranking counts the cold too', () => {
  const at = type => rankStands({ stands: [stand('A', type)], sit: { date: '2026-12-28', window: 'PM', windDir: 0, hourly: hours(8, 15).map(h => ({ ...h, windDir: 0, time: '2026-12-28T15:00' })) } })[0];
  assert.equal(at('box-blind').total - at('stand').total, 4);
  assert.deepEqual([at('box-blind').typeLabel, at('box-blind').shelter], ['Box blind', 'fully enclosed']);
});
