/**
 * Weather history, spot ideas, the season's daily pick, alerts and reports.
 *
 * One file because they share one made-up season: two cameras at the invented
 * cluster, forty days of watching, deer on one of them.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { openDb, upsertCamera, setCameraPlacement, recordCameraDay, upsertPhoto, addDetection, groupVisits,
  createStand, createMarker, upsertBuck, allStands, allMarkers } from '../db.mjs';
import { updateHistory, trustFrom, typical, seasons, almanac, homePoint, saveFact, fact } from '../history.mjs';
import { suggestSpots, refreshGround, ruledOut, watchedDays } from '../spots.mjs';
import { dailyPick, pickLine, updateAlerts, listAlerts, markSeen, inSeason } from '../alerts.mjs';
import { report, spanFor } from '../reports.mjs';
import { createServer, rankSits } from '../serve.mjs';
import { almanacHtml } from '../almanac-page.mjs';
import { reportsHtml } from '../reports-page.mjs';
import { spotsHtml } from '../spots-page.mjs';
import { planHtml } from '../plan-page.mjs';
import { importHtml } from '../import-page.mjs';
import { tabbarHtml, navHtml, PAGES } from '../page-shell.mjs';
import { swSource, iconPng } from '../offline.mjs';

const LAT = 44.12, LNG = -90.65, DAY = 86400000;
const north = m => LAT + m / 111320, east = m => LNG + m / (111320 * Math.cos(LAT * Math.PI / 180));
const NOW = Date.parse('2025-11-05T18:00:00Z');
const iso = n => new Date(NOW + n * DAY).toISOString().slice(0, 10);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-season-'));
const square = half => [[[east(-half), north(-half)], [east(half), north(-half)], [east(half), north(half)], [east(-half), north(half)], [east(-half), north(-half)]]];

function season({ days = 40, out = tmp() } = {}) {
  const db = openDb(out);
  for (const [id, name, x] of [['busy', 'Oak flat', 0], ['quiet', 'Far corner', 700]]) {
    const c = upsertCamera(db, { id, name, lat: null, lng: null }, { provider: 'spypoint' });
    setCameraPlacement(db, c.id, { lat: LAT, lng: east(x) });
    for (let i = 1; i <= days; i++) recordCameraDay(db, { cameraId: c.id, day: iso(-i), state: 'live', photos: 0, observedAt: iso(-i) + 'T23:00:00Z' });
  }
  let n = 0;
  const shoot = (camera, daysAgo, tag = {}, hour = '13:30') => {
    const p = upsertPhoto(db, { provider: 'spypoint', cameraId: camera, nativeId: 'p' + ++n, takenAt: `${iso(-daysAgo)}T${hour}:00Z` });
    addDetection(db, { photoId: p.id, species: 'deer', source: 'manual', confirmed: true, ...tag });
    return p;
  };
  for (let i = 1; i <= 12; i++) shoot('busy', i, { sex: i % 3 ? 'doe' : 'buck' });
  groupVisits(db);
  return { db, shoot, out };
}
const sit = (date, window, o = {}) => ({ date, window, rating: 'fair', total: 15, windDir: 315, windFrom: 'NW', wind: 6, temp: 35, rain: 0,
  hourly: [], sunrise: date + 'T06:50', sunset: date + 'T16:45', utcOffsetSeconds: -21600, timezone: 'America/Chicago', parts: [], ...o });

// ---- weather history ----

const fakeArchive = (from, to) => {
  const time = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY) time.push(new Date(t).toISOString().slice(0, 10));
  const all = v => time.map(() => v);
  return { daily: { time, temperature_2m_max: all(10), temperature_2m_min: all(0), precipitation_sum: all(25.4), snowfall_sum: all(0),
    snow_depth_max: all(0), wind_speed_10m_max: all(16.0934), wind_gusts_10m_max: all(32), wind_direction_10m_dominant: all(315), pressure_msl_mean: all(1015) } };
};

test('weather history is fetched once, then only its tail, and in American units', async () => {
  const { db } = season();
  const asked = [];
  const fetchImpl = async url => { const q = new URL(url).searchParams; asked.push([q.get('start_date'), q.get('end_date'), q.get('latitude')]);
    return { ok: true, json: async () => fakeArchive(q.get('start_date'), q.get('end_date')) }; };
  await updateHistory(db, { now: NOW, fetchImpl });
  await updateHistory(db, { now: NOW, fetchImpl });
  assert.deepEqual(asked[0], ['2016-01-01', '2025-11-04', '44.12'], 'everything the first time, at a rounded place');
  assert.equal(asked[1][0], '2025-10-25', 'then only the days that may still be revised');
  const t = typical(db, '2025-11-07');
  assert.equal(t.hiF, 50); assert.equal(t.loF, 32); assert.equal(t.wet, 1);
  assert.equal(t.winds[0].from, 'NW');
  assert.equal(t.years, 10);
  assert.equal(seasons(db)[0].firstFreeze, '2025-09-01');
  assert.equal(seasons(db)[0].complete, false, 'this season is not over');
});

test('a day the archive has not published is not stored as zeros', async () => {
  const { db } = season();
  const gone = fakeArchive('2025-11-01', '2025-11-04');
  for (const k of Object.keys(gone.daily)) if (k !== 'time') gone.daily[k][3] = null;
  await updateHistory(db, { now: NOW, fetchImpl: async () => ({ ok: true, json: async () => gone }) });
  assert.equal(db.prepare('SELECT MAX(day) d FROM history_days').get().d, '2025-11-03');
});

test('the climate never becomes hours a camera watched', async () => {
  const { db } = season();
  const before = db.prepare('SELECT COUNT(*) n FROM weather_hours').get().n;
  await updateHistory(db, { now: NOW, fetchImpl: async () => ({ ok: true, json: async () => fakeArchive('2025-10-01', '2025-11-04') }) });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM weather_hours').get().n, before);
});

test('forecast trust counts a wind as held within 45 degrees, across north, and ignores calms', () => {
  const n = 120, fill = v => Array(n).fill(v);
  const hourly = { time: fill('x'), wind_speed_10m: fill(20), wind_direction_10m: fill(350), temperature_2m: fill(0),
    wind_direction_10m_previous_day1: fill(20), temperature_2m_previous_day1: fill(5),
    wind_direction_10m_previous_day3: fill(170), temperature_2m_previous_day3: fill(0) };
  const rows = trustFrom(hourly, [1, 3, 7]);
  assert.deepEqual(rows.map(r => [r.lead, r.windHeld, r.windOffDeg, r.tempOffF]), [[1, 1, 30, 9], [3, 0, 180, 0]]);
  assert.deepEqual(trustFrom({ ...hourly, wind_speed_10m: fill(1) }, [1]), [], 'a calm points nowhere');
});

test('the almanac answers for a date with no history yet, and refuses a date that is not one', () => {
  const { db } = season();
  const a = almanac(db, '2025-11-07');
  assert.equal(a.hasHistory, false);
  assert.equal(a.typical, null);
  assert.equal(a.moons.length, 35);
  assert.ok(a.moon.phase);
  assert.throws(() => almanac(db, 'soon'));
  assert.deepEqual(homePoint(openDb(tmp())), null);
});

// ---- spots ----

const ground = (o = {}) => ({ rings: [square(1000)], built: { buildings: [], roads: [] }, missed: false, pinned: '', at: iso(0), ...o });

test('nothing is suggested before thirty days of watching, or off your own ground', () => {
  const young = season({ days: 12 });
  saveFact(young.db, 'spot-ground', ground());
  createMarker(young.db, { kind: 'scrape', lat: north(150), lng: LNG });
  const a = suggestSpots(young.db, { now: NOW });
  assert.deepEqual([a.status, a.watched, a.need, a.stands.length], ['waiting', 12, 30, 0]);

  const { db } = season();
  createMarker(db, { kind: 'scrape', lat: north(150), lng: LNG });
  assert.equal(suggestSpots(db, { now: NOW }).status, 'no-ground', 'unread property lines are not a yes');
  saveFact(db, 'spot-ground', ground({ rings: [square(100)] }));
  const c = suggestSpots(db, { now: NOW });
  assert.deepEqual([c.status, c.stands.length, c.cameras.length], ['ready', 0, 0], 'the scrape is on the neighbour');
});

test('a stand needs deer on a camera near it; with no camera near, it is a camera idea', () => {
  const { db } = season();
  saveFact(db, 'spot-ground', ground());
  createMarker(db, { kind: 'scrape', lat: north(150), lng: LNG });        // near the busy camera
  createMarker(db, { kind: 'rub', lat: north(-800), lng: east(300) });    // near nothing
  const s = suggestSpots(db, { now: NOW });
  assert.equal(s.stands.length, 1);
  assert.equal(s.stands[0].facingName, 'S', 'it looks at the camera getting the deer');
  assert.match(s.stands[0].reasons[0], /160 yards from Oak flat, which gets [\d.]+ deer visits per 100 daylight hours/);
  assert.equal(s.cameras.length, 1);
  assert.match(s.cameras[0].reasons.join(' '), /nothing is known here yet/);
  assert.equal(s.move.name, 'Far corner', 'forty days and no deer: that is the one to move');
});

test('roads, buildings, the property line, a bed and an existing stand each rule a place out', () => {
  const at = { lat: north(150), lng: LNG };
  const line = (x, y) => ({ path: [{ lat: north(y), lng: east(x - 200) }, { lat: north(y), lng: east(x + 200) }] });
  assert.equal(ruledOut(at, ground()), null);
  assert.equal(ruledOut(at, ground({ built: { buildings: [], roads: [line(0, 180)] } })), 'road');
  assert.equal(ruledOut(at, ground({ built: { buildings: [line(0, 250)], roads: [] } })), 'building');
  assert.equal(ruledOut(at, ground({ rings: [square(160)] })), 'too near the line');
  assert.equal(ruledOut({ lat: north(5000), lng: LNG }, ground()), 'not your ground');
  for (const add of [db => createMarker(db, { kind: 'bed', ...at }), db => createStand(db, { name: 'Old', ...at })]) {
    const { db } = season();
    saveFact(db, 'spot-ground', ground());
    createMarker(db, { kind: 'scrape', ...at });
    add(db);
    assert.equal(suggestSpots(db, { now: NOW }).stands.length, 0);
  }
});

test('property lines are kept without the owner, reused, and never half-replaced', async () => {
  const { db } = season();
  let calls = 0;
  const parcel = { parcelId: '1', owner: 'SOMEBODY', rings: square(1000) };
  const lookup = async () => { calls++; return parcel; };
  const built = async () => ({ buildings: [], roads: [] });
  await refreshGround(db, { now: NOW, lookup, built });
  const held = fact(db, 'spot-ground');
  assert.equal(held.rings.length, 1);
  assert.doesNotMatch(JSON.stringify(held), /SOMEBODY/);
  const n = calls;
  await refreshGround(db, { now: NOW + DAY, lookup, built });
  assert.equal(calls, n, 'not asked twice in a month');
  await refreshGround(db, { now: NOW + 40 * DAY, lookup: async () => { throw new Error('down'); }, built });
  assert.equal(fact(db, 'spot-ground').rings.length, 1, 'a bad day at the county keeps the old lines');
  const none = season();
  const g = await refreshGround(none.db, { now: NOW, lookup, built: async () => { throw new Error('busy'); } });
  assert.equal(g.built, null, 'not checked is not the same as nothing there');
});

// ---- the daily pick ----

test('in season there is a pick every day, and it is today until today is over', () => {
  const { db } = season();
  createStand(db, { name: 'Ladder', lat: north(60), lng: LNG, facingDeg: 315 });
  createStand(db, { name: 'Blind', lat: north(-60), lng: LNG, facingDeg: 135 });
  const plan = { sits: [sit('2025-11-05', 'AM', { total: 30, rating: 'good' }), sit('2025-11-05', 'PM'), sit('2025-11-06', 'AM', { total: 28, rating: 'good' })] };
  const p = dailyPick(db, plan, { now: NOW, rank: rankSits });           // noon: the morning is gone
  assert.deepEqual([p.date, p.window, p.kind, p.stand, p.today], ['2025-11-05', 'PM', 'pick', 'Ladder', true]);
  assert.equal(p.better.date, '2025-11-06');
  assert.match(pickLine(p).title, /^Today: Ladder, evening$/);
  const late = dailyPick(db, plan, { now: NOW + 0.4 * DAY, rank: rankSits });
  assert.deepEqual([late.date, late.today], ['2025-11-06', false]);
});

test('no stand is named when none suits the wind, and nothing is picked outside the season', () => {
  const { db } = season();
  createStand(db, { name: 'Ladder', lat: north(60), lng: LNG, facingDeg: 315 });
  const bad = dailyPick(db, { sits: [sit('2025-11-05', 'PM', { windDir: 135, windFrom: 'SE' })] }, { now: NOW, rank: rankSits });
  assert.deepEqual([bad.kind, bad.stand], ['none-suit', null]);
  const july = Date.parse('2025-07-05T18:00:00Z');
  assert.equal(dailyPick(db, { sits: [sit('2025-07-05', 'PM')] }, { now: july, rank: rankSits }), null);
  assert.deepEqual(['2025-08-31', '2025-09-01', '2025-11-30', '2025-12-01'].map(inSeason), [false, true, true, false]);
});

// ---- alerts ----

test('an alert is told once, stays until its cause goes, and an outage is one alert', () => {
  const { db } = season();
  db.prepare('UPDATE visits SET reviewed_at = ?').run(iso(0));
  const quiet = i => recordCameraDay(db, { cameraId: 'spypoint:quiet', day: iso(i), state: 'silent', photos: 0, observedAt: iso(i) + 'T23:00:00Z' });
  quiet(0);
  assert.deepEqual(updateAlerts(db, { now: NOW }).map(a => a.title), ['Far corner has gone quiet']);
  quiet(1);
  assert.equal(updateAlerts(db, { now: NOW + DAY }).length, 0, 'the second day of the same outage is not news');
  assert.equal(markSeen(db, listAlerts(db)[0].id), 1);
  recordCameraDay(db, { cameraId: 'spypoint:quiet', day: iso(2), state: 'live', photos: 0, observedAt: iso(2) + 'T23:00:00Z' });
  updateAlerts(db, { now: NOW + 2 * DAY });
  assert.equal(listAlerts(db).length, 0, 'it came back, so the alert goes');
  assert.equal(updateAlerts(db, { now: NOW, syncFailed: 'no answer' })[0].kind, 'sync');
});

test('new photos, a low battery and a deer back after a week are each said', () => {
  const { db, shoot } = season();
  const b = upsertBuck(db, '8-Point #1', null, { points: 8 });
  shoot('busy', 20, { buckId: b.id }); shoot('busy', 2, { buckId: b.id }, '22:30');
  shoot('busy', 1, { source: 'camera-ai', confirmed: false }, '20:00');
  groupVisits(db);
  db.prepare("UPDATE cameras SET battery = 15 WHERE name = 'Oak flat'").run();
  const titles = updateAlerts(db, { now: NOW }).map(a => a.title).join('|');
  assert.match(titles, /Oak flat is low on battery/);
  assert.match(titles, /(^|\|)1 visit without a tag/);
  assert.match(titles, /8-Point #1 is back/);
});

// ---- reports ----

test('a report counts visits by kind, beside the stretch before it', () => {
  const { db, shoot } = season();
  shoot('busy', 3, {}, '23:10');                                        // a deer nobody sorted
  groupVisits(db);
  const r = report(db, { range: 'week', end: iso(-1), now: NOW });
  assert.deepEqual([r.deer, r.buck, r.doe, r.unsorted, r.deerBefore], [8, 2, 5, 1, 5]);
  assert.deepEqual([r.watched, r.watchedBefore], [14, 14]);
  assert.equal(r.cameras[0].name, 'Oak flat');
  assert.equal(r.hours.reduce((a, b) => a + b, 0), 8);
  assert.equal(r.weather, null, 'no weather is said as none');
  assert.deepEqual(spanFor('season', '2026-03-01').from, '2025-09-01', 'in spring, the season that just was');
  assert.throws(() => spanFor('decade', '2026-03-01'));
});

// ---- over HTTP, and the pages ----

test('an idea can be taken or turned down, and does not come back', async t => {
  const { db, out } = season({ days: 0 });
  // The server uses the real clock, so this season ends today.
  for (let i = 1; i <= 40; i++) {
    const day = new Date(Date.now() - i * DAY).toISOString().slice(0, 10);
    recordCameraDay(db, { cameraId: 'spypoint:busy', day, state: 'live', photos: 0, observedAt: day + 'T23:00:00Z' });
    if (i < 10) {
      const p = upsertPhoto(db, { provider: 'spypoint', cameraId: 'busy', nativeId: 'n' + i, takenAt: day + 'T14:30:00Z' });
      addDetection(db, { photoId: p.id, species: 'deer', source: 'manual', confirmed: true });
    }
  }
  assert.equal(watchedDays(db), 40);
  saveFact(db, 'spot-ground', ground());
  createMarker(db, { kind: 'scrape', lat: north(150), lng: LNG });
  createMarker(db, { kind: 'rub', lat: north(-250), lng: LNG });
  const server = createServer({ out });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = p => fetch(base + p).then(r => r.json());
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const first = await get('/api/spots');
  assert.equal(first.stands.length, 2);
  assert.equal((await post('/api/spots', { key: 'stand:1,1', answer: 'used' })).status, 404);
  assert.equal((await post('/api/spots', { key: first.stands[0].key, answer: 'maybe' })).status, 400);
  assert.equal((await post('/api/spots', { key: first.stands[0].key, answer: 'used', name: 'Scrape tree' })).status, 200);
  const made = allStands(db).find(s => s.name === 'Scrape tree');
  assert.equal(made.facing_deg, first.stands[0].facing);
  assert.equal((await post('/api/spots', { key: first.stands[1].key, answer: 'no' })).status, 200);
  const after = await get('/api/spots');
  assert.equal(after.stands.length, 0);
  assert.equal((await post('/api/spots', { key: after.cameras[0].key, answer: 'used', name: 'Try here' })).status, 200);
  assert.ok(allMarkers(db).some(m => m.name === 'Try here'));

  for (const p of ['/almanac', '/reports', '/spots', '/api/almanac?date=2025-11-07', '/api/reports?range=season', '/api/alerts', '/api/pick', '/icon-180.png']) {
    assert.equal((await fetch(base + p)).status, 200, p);
  }
  assert.equal((await fetch(base + '/api/almanac?date=nope')).status, 400);
  assert.equal((await fetch(base + '/api/reports?range=decade')).status, 400);
});

test('every page compiles, links to the others, and works offline on a phone', () => {
  const pages = { '/almanac': almanacHtml(), '/reports': reportsHtml(), '/spots': spotsHtml(), '/plan': planHtml(), '/import': importHtml() };
  for (const [href, html] of Object.entries(pages)) {
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1, href);
    assert.doesNotThrow(() => new vm.Script(scripts[0][1]), href);
    assert.match(html, /viewport-fit=cover/);
    assert.match(html, /rel="apple-touch-icon" href="\/icon-180\.png"/);
    assert.ok(html.includes(`href="${href}" aria-current="page"`), href);
    if (href !== '/import') assert.ok(swSource().includes(`'${href}'`), href + ' is kept for offline');
  }
  for (const [href] of PAGES) { assert.ok(tabbarHtml('/').includes(`href="${href}"`)); assert.ok(navHtml('/').includes(`href="${href}"`)); }
  const png = iconPng(180);
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [180, 180]);
});
