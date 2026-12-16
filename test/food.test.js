import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, createStand, createField } from '../db.mjs';
import { saveFact, fact } from '../history.mjs';
import { toAlbers } from '../cropscan.mjs';
import { KINDS, kindOfClass, readTiff, boxesFor, fromAlbers, refreshFood, foodReport, foodGrid, foodPng, seasonOf } from '../food.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-food-'));
const LAT = 44.12, LNG = -90.65, NOW = Date.parse('2026-12-15T18:00:00Z');
const kind = n => KINDS[kindOfClass(n)].key;

/** One strip, as the services send small pictures, or 128-square tiles, as they send the rest. */
function tiff(w, h, at, { float = false, tiled = false } = {}) {
  const px = float ? 4 : 1, tw = tiled ? 128 : w, th = tiled ? 128 : h, ax = Math.ceil(w / tw), ay = Math.ceil(h / th), one = tw * th * px;
  const tags = [[256, w], [257, h], [258, px * 8], [259, 1], ...(tiled ? [[322, tw], [323, th]] : [[278, h]]), [339, float ? 3 : 1]];
  const n = ax * ay, dir = 8 + 2 + (tags.length + 1) * 12 + 4, list = dir, start = list + n * 4, b = Buffer.alloc(start + n * one);
  b.write('II'); b.writeUInt16LE(42, 2); b.writeUInt32LE(8, 4); b.writeUInt16LE(tags.length + 1, 8);
  [...tags, [tiled ? 324 : 273, n === 1 ? start : list, n]].sort((p, q) => p[0] - q[0]).forEach(([t, v, c = 1], i) => {
    const o = 10 + i * 12; b.writeUInt16LE(t, o); b.writeUInt16LE(4, o + 2); b.writeUInt32LE(c, o + 4); b.writeUInt32LE(v, o + 8); });
  for (let i = 0; i < n; i++) b.writeUInt32LE(start + i * one, list + i * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = start + (Math.floor(y / th) * ax + Math.floor(x / tw)) * one + ((y % th) * tw + x % tw) * px;
    if (float) b.writeFloatLE(at(x, y), o); else b[o] = at(x, y);
  }
  return b;
}

/** 400 m square. West half woods, oak in its north and aspen in its south; east half corn. */
const ring = (lat = LAT, lng = LNG, d = 0.0018) => [[lng - d * 1.4, lat - d], [lng + d * 1.4, lat - d], [lng + d * 1.4, lat + d], [lng - d * 1.4, lat + d], [lng - d * 1.4, lat - d]];
function service({ newest = 2025, failTree = null } = {}) {
  const asked = [];
  const fetchImpl = async u => {
    const url = new URL(u), q = url.searchParams, ok = b => ({ ok: true, json: async () => b, arrayBuffer: async () => b });
    asked.push(url);
    if (url.pathname.endsWith('rasterAttributeTable')) return ok({ features: [[0, 'Background'], [1, 'Corn'], [141, 'Deciduous Forest'], [176, 'Grassland/Pasture']].map(([Value, Class_Names]) => ({ attributes: { Value, Class_Names } })) });
    if (!url.pathname.endsWith('exportImage')) return ok({ rasterFunctionInfos: ['SPCD_0000_Total', 'SPCD_0833_Quercus_rubra', 'SPCD_0746_Populus_tremuloides', 'None'].map(name => ({ name })) });
    const [w, h] = q.get('size').split(',').map(Number), rule = JSON.parse(q.get('renderingRule')).rasterFunction;
    if (rule === 'None') { const y = Number(/Year=(\d+)/.exec(q.get('mosaicRule'))[1]); return ok(tiff(w, h, x => (y > newest ? 0 : x < w / 2 ? 141 : 1), { tiled: true })); }
    if (failTree && rule.includes(failTree)) return { ok: false, status: 504 };
    return ok(tiff(w, h, (x, y) => (rule.includes('Total') ? 20 : rule.includes('Quercus') ? (y < h / 2 ? 12 : 0) : y < h / 2 ? -3.4e38 : 15), { float: true }));
  };
  return { fetchImpl, asked };
}
function ground() { const db = openDb(tmp()); saveFact(db, 'spot-ground', { rings: [[ring()]], at: new Date(NOW).toISOString() }); return db; }

test('crop names become what matters to a deer, and the awkward ones are right', () => {
  assert.deepEqual(['Corn', 'Soybeans', 'Alfalfa', 'Other Hay/Non Alfalfa', 'Clover/Wildflowers', 'Grassland/Pasture', 'Deciduous Forest', 'Woody Wetlands', 'Herbaceous Wetlands',
    'Developed/Open Space', 'Open Water', 'Dbl Crop WinWht/Corn', 'Dbl Crop Corn/Soybeans', 'Oats', '', undefined].map(kind),
  ['corn', 'soybeans', 'alfalfa', 'grass', 'alfalfa', 'grass', 'woods', 'woods', 'wet', 'none', 'none', 'corn', 'soybeans', 'other', 'none', 'none']);
});

test('pictures are read in strips or tiles, and anything else is refused', () => {
  for (const o of [{}, { tiled: true }, { float: true }, { float: true, tiled: true }]) {
    const t = readTiff(tiff(200, 150, (x, y) => (x * 3 + y) % 251, o));
    assert.deepEqual([t.w, t.h, t.data[0], t.data[149 * 200 + 199], t.data[130 * 200 + 5]], [200, 150, 0, (597 + 149) % 251, 145]);
  }
  assert.throws(() => readTiff(Buffer.from('<html>Service unavailable</html>')), /did not send a picture/);
});

test('grounds near each other share a box and far ones do not; corners come back where they were', () => {
  const at = (lat, lng) => [ring(lat, lng).map(([x, y]) => { const a = toAlbers(y, x); return [a.x, a.y]; })];
  assert.equal(boxesFor([at(LAT, LNG), at(LAT + 0.005, LNG)]).length, 1);
  assert.equal(boxesFor([at(LAT, LNG), at(LAT + 0.2, LNG), at(LAT + 0.004, LNG)]).length, 2);
  const p = toAlbers(LAT, LNG), back = fromAlbers(p.x, p.y);
  assert.ok(Math.abs(back.lat - LAT) < 1e-7 && Math.abs(back.lng - LNG) < 1e-7);
});

test('the season not out yet is skipped, and a second run asks for nothing', async () => {
  const db = ground(), s = service();
  assert.match(await refreshFood(db, { fetchImpl: s.fetchImpl, now: NOW }), /crops to 2025, 2 kinds of tree/);
  const n = s.asked.length;
  assert.equal(await refreshFood(db, { fetchImpl: s.fetchImpl, now: NOW + 86400000 }), null);
  assert.equal(s.asked.length, n);
  // A month on, the crops again but not the trees, which do not change.
  const later = service({ newest: 2025 });
  await refreshFood(db, { fetchImpl: later.fetchImpl, now: Date.parse('2027-01-20') });
  assert.ok(later.asked.length && later.asked.every(u => u.hostname.includes('scinet')));
  assert.equal(foodReport(db, { now: NOW }).year, 2025);
  db.close();
});

test('a tree service that stalls costs the trees and not the crops, and is picked up later', async () => {
  const db = ground();
  await assert.rejects(refreshFood(db, { fetchImpl: service({ failTree: 'Populus' }).fetchImpl, now: NOW }), /504/);
  const half = foodReport(db, { now: NOW });
  assert.equal(half.status, 'ready'); assert.ok(half.land.some(k => k.key === 'corn')); assert.deepEqual(half.trees, []); assert.ok(!half.land.some(k => k.key === 'acorn'));
  const s = service(); await refreshFood(db, { fetchImpl: s.fetchImpl, now: NOW + 1000 });
  assert.deepEqual(s.asked.filter(u => u.pathname.endsWith('exportImage')).map(u => JSON.parse(u.searchParams.get('renderingRule')).rasterFunction), ['SPCD_0746_Populus_tremuloides']);
  assert.ok(foodReport(db, { now: NOW }).land.some(k => k.key === 'acorn'));
  db.close();
});

test('the report: oak woods, aspen woods, your own word over the satellite’s, and what is near a stand', async () => {
  const db = ground(); await refreshFood(db, { fetchImpl: service().fetchImpl, now: NOW });
  createStand(db, { name: 'Edge', lat: LAT + 0.001, lng: LNG - 0.0012, facingDeg: 0 });
  let r = foodReport(db, { now: NOW });
  const land = k => r.land.find(x => x.key === k);
  assert.ok(Math.abs(r.acres - 400 * 402 / 4047) < 3, String(r.acres));
  assert.ok(land('corn').mine > 15 && land('acorn').mine > 5 && land('aspen').mine > 5);
  assert.deepEqual(r.trees.map(t => [t.name, t.food]).sort(), [['Quaking aspen', 'aspen'], ['Red oak', 'acorn']]);
  const near = r.stands[0].foods;
  assert.equal(near[0].key, 'acorn'); assert.equal(near[0].yards, 0);
  const corn = near.find(f => f.key === 'corn');
  assert.ok(corn.yards > 60 && corn.yards < 140 && ['E', 'SE'].includes(corn.toward), JSON.stringify(corn));
  assert.ok(near.every((f, i) => !i || f.yards >= near[i - 1].yards));
  createField(db, { name: 'East', crop: 'clover', points: ring() });
  r = foodReport(db, { now: NOW });
  assert.equal(land('corn').mine, 0); assert.ok(land('alfalfa').mine > 35);
  assert.equal(r.season.name, 'Winter');
  db.close();
});

test('the map picture is a PNG that covers the ground it says it does', async () => {
  const db = ground(); await refreshFood(db, { fetchImpl: service().fetchImpl, now: NOW });
  const [m] = foodReport(db, { now: NOW }).map;
  assert.ok(m.south < LAT - 0.005 && m.north > LAT + 0.005 && m.west < LNG && m.east > LNG);
  const b = foodPng(db, 0); assert.equal(b.toString('latin1', 1, 4), 'PNG'); assert.equal(foodPng(db, 7), null);
  db.close();
});

test('no ground or no maps yet says so', () => {
  const db = openDb(tmp()); assert.equal(foodReport(db).status, 'no-ground'); assert.equal(foodGrid(db), null); db.close();
  const g = ground(); assert.equal(foodReport(g).status, 'waiting'); assert.equal(fact(g, 'food'), null); g.close();
  assert.deepEqual([1, 4, 7, 10, 12].map(m => seasonOf(m).name), ['Winter', 'Spring', 'Summer', 'Fall', 'Winter']);
});
