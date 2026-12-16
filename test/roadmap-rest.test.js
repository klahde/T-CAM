import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb, upsertCamera, setCameraPlacement, upsertBuck, upsertPhoto, addDetection, groupVisits, recordCameraDay, createStand } from '../db.mjs';
import { weatherAt, CONDITIONS } from '../activity.mjs';
import { wanted, chanceOf, setKind, kindsFor, listAlerts, updateAlerts } from '../alerts.mjs';
import { shareReport } from '../share-report.mjs';
import { createServer } from '../serve.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-rest-'));
const NOW = Date.parse('2026-11-20T18:00:00Z'), DAY = 86400000;
const iso = (daysAgo, t) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10) + t;

function ground({ live = 40, out = tmp() } = {}) {
  const db = openDb(out);
  const c = upsertCamera(db, { id: 'a', name: 'Secret Ridge', lat: null, lng: null }, { provider: 'spypoint' });
  setCameraPlacement(db, c.id, { lat: 44.12, lng: -90.65 });
  for (let i = 0; i < live; i++) recordCameraDay(db, { cameraId: c.id, day: iso(i, ''), state: 'live', observedAt: iso(i, '') });
  let n = 0;
  const snap = (at, { confirmed = false, species = 'deer', buckId = null } = {}) => {
    const p = upsertPhoto(db, { provider: 'spypoint', cameraId: 'a', nativeId: 'p' + n++, takenAt: at });
    addDetection(db, { photoId: p.id, species, buckId, source: confirmed ? 'manual' : 'camera-ai', confirmed });
  };
  return { db, cam: c, snap, out };
}
const kinds = (db, kind) => wanted(db, { now: NOW }).filter(a => a.kind === kind);

test('weather at an hour is compared with the hours before it, and a missing end is unknown', () => {
  const wx = new Map(), put = (t, temp_f, pressure_inhg, more = {}) => wx.set(t, { temp_f, pressure_inhg, wind_mph: 8, wind_dir: 315, precip_in: 0, cloud_pct: 10, ...more });
  put('2026-11-09T12', 50, 30); put('2026-11-10T09', 40, 30.1); put('2026-11-10T12', 38, 30.0, { precip_in: 0.02, cloud_pct: 95, wind_mph: 14 });
  const at = weatherAt(wx, Date.parse('2026-11-10T12:20:00Z'));
  const is = key => CONDITIONS.find(c => c.key === key).of(at);
  assert.deepEqual(['strength', 'falling', 'cloud', 'change', 'trend'].map(is), ['windy', 'wet', 'cloudy', 'colder', 'dropping']);
  const alone = weatherAt(wx, Date.parse('2026-11-09T12:00:00Z'));
  assert.deepEqual([alone.tempChange, alone.pressureChange], [null, null]);
  for (const key of ['strength', 'falling', 'cloud', 'change', 'trend']) assert.equal(CONDITIONS.find(c => c.key === key).of(weatherAt(wx, 0)), null, key);
});

test('each choice on the new filters has exactly one home for any value', () => {
  const of = (key, h) => CONDITIONS.find(c => c.key === key).of(h);
  assert.deepEqual([0, 4.9, 5, 12, 12.5].map(windMph => of('strength', { windMph })), ['calm', 'calm', 'breeze', 'breeze', 'windy']);
  assert.deepEqual([-20, -8, -7, 0, 7, 8].map(tempChange => of('change', { tempChange })), ['colder', 'colder', 'same', 'same', 'same', 'warmer']);
  assert.deepEqual([-0.2, -0.04, 0, 0.03, 0.04].map(pressureChange => of('trend', { pressureChange })), ['dropping', 'dropping', 'steady', 'steady', 'rising']);
  for (const c of CONDITIONS) assert.equal(new Set(c.buckets.map(b => b.key)).size, c.buckets.length);
});

test('a named deer in legal light is told, and one just outside it is not', () => {
  const told = (at, live) => { const g = ground(live); const b = upsertBuck(g.db, 'Split G2'); g.snap(at, { confirmed: true, buckId: b.id }); groupVisits(g.db); return kinds(g.db, 'daylight').map(a => a.title); };
  // Sunset that day is about 22:32 UTC, so legal light ends about 22:52.
  assert.deepEqual(told(iso(1, 'T22:40:00Z')), ['Split G2 was out in hunting light']);
  assert.deepEqual(told(iso(1, 'T23:05:00Z')), []);
  assert.deepEqual(told(iso(6, 'T18:00:00Z')), [], 'old news');
});

test('a busy camera is told once it is far past chance, however much of it is tagged', () => {
  const busy = (recent, before, opt, tag = () => false) => { const g = ground(opt);
    for (let i = 0; i < before; i++) g.snap(iso(5 + i % 25, `T0${i % 9}:10:00Z`), { confirmed: tag(i) });
    for (let i = 0; i < recent; i++) g.snap(iso(i % 3, `T${String(1 + i).padStart(2, '0')}:30:00Z`));
    groupVisits(g.db); return kinds(g.db, 'busy'); };
  assert.equal(busy(15, 20).length, 1);
  assert.match(busy(15, 20)[0].body, /^15 deer visits in the last 3 days, .* About 2 would be usual/);
  assert.equal(busy(5, 20).length, 0);
  assert.equal(busy(15, 100).length, 0, 'usual for here');
  assert.equal(busy(15, 100, {}, () => true).length, 0, 'tagging the earlier ones changes nothing');
  assert.equal(busy(15, 2, { live: 6 }).length, 0, 'too short a record to know what is usual');
  assert.ok(Math.abs(chanceOf(1, 1) - 0.632) < 0.001 && chanceOf(0, 5) === 1);
});

test('a kind turned off goes at once, stays off, and leaves the rest alone', () => {
  const g = ground(), b = upsertBuck(g.db, 'Split G2'); g.snap(iso(1, 'T18:00:00Z'), { confirmed: true, buckId: b.id }); g.snap(iso(1, 'T12:00:00Z')); groupVisits(g.db);
  updateAlerts(g.db, { now: NOW });
  assert.ok(listAlerts(g.db).some(a => a.kind === 'daylight') && listAlerts(g.db).some(a => a.kind === 'review'));
  setKind(g.db, 'daylight', false);
  assert.deepEqual([listAlerts(g.db).some(a => a.kind === 'daylight'), listAlerts(g.db).some(a => a.kind === 'review')], [false, true]);
  updateAlerts(g.db, { now: NOW });
  assert.equal(g.db.prepare("SELECT COUNT(*) n FROM alerts WHERE kind = 'daylight'").get().n, 0);
  assert.equal(kindsFor(g.db).find(k => k.key === 'daylight').on, false);
  setKind(g.db, 'daylight', true);
  assert.equal(kinds(g.db, 'daylight').length, 1);
  for (const bad of ['backup', 'sync', 'constructor', '']) assert.throws(() => setKind(g.db, bad, false), /no alert/);
});

test('a shared report holds no place, note or name that was not asked for', async t => {
  const g = ground(), b = upsertBuck(g.db, '<b>Split</b> G2', 'beds by the old barn');
  createStand(g.db, { name: 'Hidden Ladder', lat: 44.1234, lng: -90.6543, facingDeg: 0 });
  for (let i = 0; i < 4; i++) g.snap(iso(i, 'T18:00:00Z'), { confirmed: true, buckId: b.id });
  groupVisits(g.db); g.db.close();
  const server = createServer({ out: g.out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const get = async q => { const r = await fetch(`http://127.0.0.1:${server.address().port}/api/reports/share?range=week&end=2026-11-20${q}`); return { code: r.status, body: await r.json() }; };
  const plain = (await get('')).body;
  assert.equal(plain.name, 'deer-2026-11-14-to-2026-11-20.html');
  assert.match(plain.html, /Camera 1/);
  assert.doesNotMatch(plain.html, /Secret Ridge|Split|Hidden Ladder|barn|44\.1|90\.6|<script|<img|https?:|src=/);
  const named = (await get('&cameras=1&deer=1')).body.html;
  assert.match(named, /Secret Ridge/);
  assert.match(named, /&lt;b&gt;Split&lt;\/b&gt; G2/);
  assert.doesNotMatch(named, /Hidden Ladder|barn|44\.1/);
  assert.equal((await get('&range=x')).code, 200, 'the first range wins');
  assert.equal((await fetch(`http://127.0.0.1:${server.address().port}/api/reports/share?range=week`)).status, 400);
});

test('the copy is built from a list of what may go in', () => {
  const r = { range: 'week', from: '2026-11-14', to: '2026-11-20', deer: 0, buck: 0, doe: 0, fawn: 0, watched: 0, hours: Array(24).fill(0), cameras: [], named: [], seasons: null, sits: { n: 3 }, secretLater: 'a figure added one day' };
  assert.doesNotMatch(shareReport(r), /added one day|\bsits\b/i);
});
