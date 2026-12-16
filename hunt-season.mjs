/**
 * hunt-season.mjs — bow or rifle on a given date, and what that changes.
 *
 * Wisconsin's nine-day gun season opens the Saturday before Thanksgiving and
 * closes the Sunday after it. That is arithmetic on a calendar, checked against
 * the DNR's published dates for 2026 (21 to 29 November). Bow season stays open
 * through it. The youth, muzzleloader and antlerless hunts are not modelled; the
 * Plan page has a switch for any day this gets wrong.
 *
 * What a rifle changes here is only what reach changes: how much of the ground
 * your own scent has to stay off, and how far you have to be able to see. It
 * does not change what the deer are doing. Hunsaker 2025 found no significant
 * effect of opening weekend on movement rate in this state.
 */

const iso = (y, m, d) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/** First and last day of the nine-day gun season, as YYYY-MM-DD. */
export function rifleWeek(year) {
  const first = new Date(Date.UTC(year, 10, 1)).getUTCDay();
  const thanksgiving = 1 + (4 - first + 7) % 7 + 21;          // the fourth Thursday
  return { from: iso(year, 10, thanksgiving - 5), to: iso(year, 10, thanksgiving + 3) };
}

export const WEAPONS = ['bow', 'rifle'];

/** What a hunter would carry on this date. No date reads as bow, the long season. */
export function weaponFor(date) {
  const year = Number(String(date ?? '').slice(0, 4));
  if (!year) return 'bow';
  const w = rifleWeek(year);
  return date >= w.from && date <= w.to ? 'rifle' : 'bow';
}

/** Which season a photo's day fell in: September to January, less the rifle week. */
export function seasonOf(date) {
  const md = date.slice(5);
  if (md >= '02-01' && md < '09-01') return 'off';
  return weaponFor(date);
}

/** A quarter mile. Below this the extra reach of a rifle is not there to use. */
export const RIFLE_SIGHT_FT = 1320;
/** Above this, wind moves a bullet enough at long range to matter. */
export const RIFLE_WIND_MPH = 20;

/**
 * What this weather does to the SHOT, in points. Nothing here is about deer, and
 * a bow gets none of it: the sit's own score already covers wind and rain, and a
 * bow shot is over before either limit is reached.
 */
export function shotFactors(hours, weapon) {
  if (weapon !== 'rifle' || !hours.length) return [];
  const out = [];
  const blind = hours.filter(h => Number.isFinite(h.visibilityFt) && h.visibilityFt < RIFLE_SIGHT_FT);
  const windy = hours.filter(h => h.wind > RIFLE_WIND_MPH);
  if (blind.length * 2 >= hours.length) {
    out.push({ key: 'sight', points: -8, why: 'you will not see a quarter mile, so a rifle has no more reach than your eyes' });
  }
  if (windy.length * 2 >= hours.length) {
    out.push({ key: 'drift', points: -4, why: `wind over ${RIFLE_WIND_MPH} mph pushes a bullet off at long range, so keep shots close` });
  }
  return out;
}
