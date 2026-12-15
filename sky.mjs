/**
 * sky.mjs — where the sun and moon were, for one instant at one place.
 *
 * Arithmetic, not weather. Nothing here is fetched, so it is worked out when it
 * is asked for and never stored: the answer for a photo is the same next year,
 * and it exists whether or not the weather service ever answered. Every result
 * carries `source: 'calculated'` so it is never mistaken for an observation.
 *
 * The sun is evidence.mjs's own sunTimes(), and the light band is estimate.mjs's
 * bandFor(), which looks the sun up on the instant's own solar day. Going
 * straight to lightBand() would read a Wisconsin evening against the NEXT
 * evening's sunset and call last light "night".
 *
 * The moon's phase and illumination are movement-model.mjs's moonPhase(), the
 * same figures /tonight shows. Its position is the usual low-precision series
 * (the largest term in each coordinate), good to a degree or so. That puts rise
 * and set within minutes on flat ground, and says nothing about the ridge in
 * the way. It is recorded so that a few seasons can test whether the moon
 * matters. It is not a claim that it does.
 */

import { sunTimes } from './evidence.mjs';
import { bandFor, solarMidday } from './estimate.mjs';
import { moonPhase } from './movement-model.mjs';

export const SKY_VERSION = 1;

const DAY = 86400000;
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;
const OBLIQUITY = rad(23.4397);

/**
 * Height at which the moon counts as risen. Its parallax lowers it by about a
 * degree and refraction lifts it by about half, and the two nearly cancel.
 */
export const MOON_HORIZON = 0.133;

/** The moon's height, compass bearing and hour angle, in degrees. */
export function moonPosition(ms, lat, lng) {
  const d = ms / DAY - 0.5 + 2440588 - 2451545;
  const L = rad(218.316 + 13.176396 * d);             // mean longitude
  const M = rad(134.963 + 13.064993 * d);             // mean anomaly
  const F = rad(93.272 + 13.229350 * d);              // mean distance from node
  const lon = L + rad(6.289 * Math.sin(M));
  const la = rad(5.128 * Math.sin(F));
  const ra = Math.atan2(Math.sin(lon) * Math.cos(OBLIQUITY) - Math.tan(la) * Math.sin(OBLIQUITY),
    Math.cos(lon));
  const dec = Math.asin(Math.sin(la) * Math.cos(OBLIQUITY)
    + Math.cos(la) * Math.sin(OBLIQUITY) * Math.sin(lon));
  const H = rad(280.16 + 360.9856235 * d + lng) - ra; // sidereal time less RA
  const phi = rad(lat);
  const altitude = Math.asin(Math.sin(phi) * Math.sin(dec)
    + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const fromSouth = Math.atan2(Math.sin(H),
    Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi));
  return {
    altitude: deg(altitude),
    azimuth: ((deg(fromSouth) + 180) % 360 + 360) % 360,
    hourAngle: deg(Math.atan2(Math.sin(H), Math.cos(H))),
  };
}

/** Where f crosses from negative to positive between a and b, to the second. */
function crossing(f, a, b) {
  while (b - a > 1000) {
    const mid = (a + b) / 2;
    if (f(mid) < 0) a = mid; else b = mid;
  }
  return Math.round((a + b) / 2);
}

/**
 * The rise, set and transit nearest an instant, before or after it.
 *
 * A lunar day runs about 24h50m, so 26 hours either side always holds one of
 * each where the moon rises at all. Far enough north it can stay up or down for
 * days; those come back null rather than as some other day's event.
 */
export function moonEvents(ms, lat, lng) {
  const STEP = 20 * 60000;
  const above = t => moonPosition(t, lat, lng).altitude - MOON_HORIZON;
  const below = t => -above(t);
  const hour = t => moonPosition(t, lat, lng).hourAngle;
  const best = { rise: null, set: null, transit: null };
  const offer = (k, t) => {
    if (best[k] === null || Math.abs(t - ms) < Math.abs(best[k] - ms)) best[k] = t;
  };
  let t0 = ms - 26 * 3600000, a0 = above(t0), h0 = hour(t0);
  for (let t = t0 + STEP; t <= ms + 26 * 3600000; t += STEP) {
    const a1 = above(t), h1 = hour(t);
    if (a0 < 0 && a1 >= 0) offer('rise', crossing(above, t0, t));
    if (a0 >= 0 && a1 < 0) offer('set', crossing(below, t0, t));
    // Through zero, not through the wrap at 180 — that one is the moon underfoot.
    if (h0 < 0 && h1 >= 0 && h1 - h0 < 90) offer('transit', crossing(hour, t0, t));
    t0 = t; a0 = a1; h0 = h1;
  }
  return best;
}

const iso = ms => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
const minutesAfter = (ms, event) => (Number.isFinite(event) ? Math.round((ms - event) / 60000) : null);

/**
 * Everything about the sky at one instant. `minutesAfter*` is signed: -20 after
 * sunset means twenty minutes BEFORE it. Null where the place is unknown — the
 * phase alone does not need one, so it is still given.
 */
export function skyAt(whenMs, lat, lng) {
  if (!Number.isFinite(whenMs)) return null;
  const placed = Number.isFinite(lat) && Number.isFinite(lng);
  const phase = moonPhase(new Date(whenMs));
  const moon = { phase: phase.name, illuminated: Math.round(phase.illum * 1000) / 1000 };
  const base = { source: 'calculated', version: SKY_VERSION };
  if (!placed) return { ...base, sun: null, moon };

  const midday = solarMidday(whenMs, lng);
  const s = sunTimes(midday, lat, lng);
  const twilight = altitude => {
    const t = sunTimes(midday, lat, lng, altitude);
    return { dawn: iso(t.sunrise ?? NaN), dusk: iso(t.sunset ?? NaN) };
  };
  const pos = moonPosition(whenMs, lat, lng);
  const ev = moonEvents(whenMs, lat, lng);
  return {
    ...base,
    sun: {
      band: bandFor(whenMs, lat, lng),
      sunrise: iso(s.sunrise ?? NaN), sunset: iso(s.sunset ?? NaN), solarNoon: iso(s.noon),
      dayLengthMinutes: s.polar ? null : Math.round((s.sunset - s.sunrise) / 60000),
      minutesAfterSunrise: minutesAfter(whenMs, s.sunrise ?? NaN),
      minutesAfterSunset: minutesAfter(whenMs, s.sunset ?? NaN),
      civil: twilight(-6), nautical: twilight(-12), astronomical: twilight(-18),
    },
    moon: {
      ...moon,
      up: pos.altitude > MOON_HORIZON,
      altitude: Math.round(pos.altitude * 10) / 10,
      azimuth: Math.round(pos.azimuth),
      rise: iso(ev.rise ?? NaN), set: iso(ev.set ?? NaN), transit: iso(ev.transit ?? NaN),
      minutesAfterRise: minutesAfter(whenMs, ev.rise ?? NaN),
      minutesAfterSet: minutesAfter(whenMs, ev.set ?? NaN),
      minutesAfterTransit: minutesAfter(whenMs, ev.transit ?? NaN),
    },
  };
}
