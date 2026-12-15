import test from 'node:test';
import assert from 'node:assert/strict';
import { skyAt, moonPosition, moonEvents } from '../sky.mjs';
import { moonPhase } from '../movement-model.mjs';

const LAT = 44.12, LNG = -90.65;               // the invented cluster
const near = (iso, want, minutes, what) => assert.ok(
  Math.abs(Date.parse(iso) - Date.parse(want)) <= minutes * 60000, `${what}: ${iso}, wanted ${want}`);

test('sun and twilight times agree with published reference values', () => {
  // 5 March 2013 at 50.5 N 30.5 E: the reference case of the SunCalc library.
  const { sun } = skyAt(Date.parse('2013-03-05T10:00:00Z'), 50.5, 30.5);
  near(sun.sunrise, '2013-03-05T04:34:56Z', 3, 'sunrise');
  near(sun.sunset, '2013-03-05T15:46:57Z', 3, 'sunset');
  near(sun.solarNoon, '2013-03-05T10:10:57Z', 3, 'solar noon');
  near(sun.civil.dawn, '2013-03-05T04:02:17Z', 3, 'civil dawn');
  near(sun.nautical.dawn, '2013-03-05T03:24:31Z', 3, 'nautical dawn');
  near(sun.astronomical.dawn, '2013-03-05T02:46:17Z', 3, 'astronomical dawn');
});

test('moon position, rise and set agree with published reference values', () => {
  const at = Date.parse('2013-03-05T00:00:00Z');
  const p = moonPosition(at, 50.5, 30.5);
  // Reference altitude 0.0145515 rad includes refraction at the horizon.
  assert.ok(Math.abs(p.altitude - 0.0145515 * 180 / Math.PI) < 0.6, `altitude ${p.altitude}`);
  assert.ok(Math.abs(p.azimuth - (180 - 0.9783999 * 180 / Math.PI)) < 0.1, `azimuth ${p.azimuth}`);
  const ev = moonEvents(Date.parse('2013-03-04T16:00:00Z'), 50.5, 30.5);
  near(new Date(ev.rise).toISOString(), '2013-03-04T23:54:29Z', 5, 'moonrise');
  near(new Date(ev.set).toISOString(), '2013-03-04T07:47:58Z', 5, 'moonset');
});

test('a Wisconsin evening is measured against its own sunset, not the next one', () => {
  // 19:10 on 20 September, local. Already the 21st in UTC.
  const { sun } = skyAt(Date.parse('2026-09-21T00:10:00Z'), LAT, LNG);
  assert.equal(sun.band, 'dusk');
  assert.ok(Math.abs(sun.minutesAfterSunset) < 30, `${sun.minutesAfterSunset} minutes from sunset`);
  assert.ok(sun.minutesAfterSunrise > 0, 'and after that same day\'s sunrise');
});

test('a full moon rises around sunset and a transit is the moon at its highest', () => {
  // 24 November 2026 is a full moon.
  const dusk = Date.parse('2026-11-24T22:30:00Z');
  const { moon, sun } = skyAt(dusk, LAT, LNG);
  assert.ok(moon.illuminated > 0.95, `illuminated ${moon.illuminated}`);
  near(moon.rise, sun.sunset, 60, 'moonrise against sunset');
  const t = Date.parse(moon.transit);
  const h = ms => moonPosition(ms, LAT, LNG).altitude;
  assert.ok(h(t) > h(t - 3600000) && h(t) > h(t + 3600000));
});

test('phase and illumination are the same figures /tonight shows', () => {
  const ms = Date.parse('2026-11-07T12:00:00Z');
  const want = moonPhase(new Date(ms));
  const { moon } = skyAt(ms, LAT, LNG);
  assert.equal(moon.phase, want.name);
  assert.ok(Math.abs(moon.illuminated - want.illum) < 0.001);
});

test('where the sun or moon never crosses the horizon the events are unknown', () => {
  const { sun, moon } = skyAt(Date.parse('2026-12-21T12:00:00Z'), 85, 15);
  assert.equal(sun.sunrise, null);
  assert.equal(sun.minutesAfterSunset, null);
  assert.equal(sun.band, 'unknown');
  assert.equal(moon.rise === null && moon.set === null, true, 'no rise or set borrowed from another day');
});

test('with no place there is a phase and nothing else, and no time means nothing', () => {
  const s = skyAt(Date.parse('2026-11-07T12:00:00Z'), null, null);
  assert.equal(s.sun, null);
  assert.ok(s.moon.phase);
  assert.equal('rise' in s.moon, false);
  assert.equal(skyAt(NaN, LAT, LNG), null);
});
