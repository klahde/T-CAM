/**
 * buck-hunt.mjs — one deer you have named: which stands he has been near lately,
 * in what light, and when in the forecast those stands are worth sitting.
 *
 * Two questions are kept apart. WHERE AND WHEN HE SHOWS UP is photographs you
 * confirmed. WHETHER THE STAND CAN BE HUNTED is the same sit, maybe or skip every
 * stand gets (day-blocks.mjs), and his photos never change it: they were already
 * counted there with every other deer, and a wrong wind is wrong for him too.
 *
 * Photographed on fewer than ENOUGH_DAYS days, he has no pattern, and the answer
 * says so. It still names the stands nearest to where he was, with the times that
 * suit deer in general, called that. A deer photographed only at night is told as
 * that, not turned into an evening sit.
 *
 * A photograph says where he was. No photograph says nothing by itself, so each
 * stand carries how many of the days its cameras were working.
 */

import { buckSightings } from './bucks.mjs';
import { distanceM } from './db.mjs';
import { dayOf } from './camera-days.mjs';

/** Deer shift with food and the rut, so older photos are history, not a lead. */
export const RECENT_DAYS = 30;
/** Judgement, not a study: twice can be chance, and a third day starts to repeat. */
export const ENOUGH_DAYS = 3;
/** The reach every other stand-and-camera pairing here uses (db.mjs allStands). */
export const NEAR_M = 400;

const LIGHT = { dawn: 'around dawn', day: 'in the daytime', dusk: 'around dusk', night: 'at night' };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const and = l => (l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l.at(-1));
export const monthDay = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

const lights = list => {
  const n = { dawn: 0, day: 0, dusk: 0, night: 0 };
  for (const s of list) if (s.band in n) n[s.band]++;
  return n;
};
/** "2 around dusk and 1 at night", or just "around dusk" where there is one visit to speak of. */
const sayLight = n => {
  const on = Object.keys(LIGHT).filter(k => n[k]);
  if (on.length === 1) return (n[on[0]] > 1 ? 'all ' : '') + LIGHT[on[0]];
  return and(on.map(k => `${n[k]} ${LIGHT[k]}`));
};
const daysIn = list => new Set(list.map(s => s.day)).size;

/** Days in the window when at least one of these cameras was known to be working. */
function watched(db, cameraIds, from, to) {
  if (!cameraIds.length) return 0;
  return db.prepare(`SELECT COUNT(DISTINCT day) n FROM camera_days WHERE state = 'live' AND day >= ? AND day <= ?
    AND camera_id IN (${cameraIds.map(() => '?').join(',')})`).get(from, to, ...cameraIds).n;
}

/** What his photos say, without the forecast. Null when there is no such deer. */
export function buckLately(db, buckId, stands, { now = Date.now() } = {}) {
  const buck = db.prepare('SELECT id, name, sex FROM bucks WHERE id = ?').get(buckId);
  if (!buck) return null;
  const all = buckSightings(db, buck.id).filter(s => s.ms <= now);
  const seen = all.filter(s => s.ms >= now - RECENT_DAYS * 86400000), last = all.at(-1) ?? null;
  const to = new Date(now).toISOString(), from = new Date(now - RECENT_DAYS * 86400000).toISOString();

  const near = stands.map(stand => {
    const here = seen.filter(s => s.at && distanceM(stand.lat, stand.lng, s.at.lat, s.at.lng) <= NEAR_M);
    const cams = (stand.nearbyCameras ?? []).map(c => c.id);
    const light = lights(here), days = daysIn(here), working = watched(db, cams, dayOf(from, stand.lng), dayOf(to, stand.lng));
    const text = !here.length ? null
      : `${plural(here.length, 'visit')}${here.length > 1 ? ' on ' + plural(days, 'day') : ''}${sayLight(light) ? ', ' + sayLight(light) : ''}. Last one ${monthDay(here.at(-1).day)}.`
        + (working ? ` A camera here was working on ${working} of the last ${RECENT_DAYS} days.` : '');
    return { id: stand.id, name: stand.name, visits: here.length, days, light, last: here.at(-1)?.day ?? null,
      cameras: cams.length, watchedDays: working, text };
  });
  const light = lights(seen), days = daysIn(seen);
  const state = !all.length ? 'never' : !seen.length ? 'old' : days < ENOUGH_DAYS ? 'few'
    : light.dawn + light.day + light.dusk ? 'pattern' : light.night ? 'night' : 'unplaced';
  return {
    id: buck.id, name: buck.name, sex: buck.sex, state, visits: seen.length, days, light,
    last: last && { day: last.day, camera: last.cameraName },
    stands: near.filter(s => s.visits).sort((a, b) => b.visits - a.visits || a.name.localeCompare(b.name)),
    // Stands that could not have shown him, so that silence is not read as absence.
    blind: near.filter(s => !s.visits && !s.cameras).map(s => s.name),
    say: summary(buck.name, state, { seen, days, light, last }),
  };
}

function summary(name, state, { seen, days, light, last }) {
  if (state === 'never') return `${name} has no confirmed photos yet, so there is nothing to go on.`;
  if (state === 'old') return `${name} has not been photographed in the last ${RECENT_DAYS} days. The last time was ${monthDay(last.day)} at ${last.cameraName}, too long ago to plan on.`;
  const how = `${name} was photographed ${seen.length === 1 ? 'once' : seen.length + ' times'}${seen.length > 1 ? ' on ' + plural(days, 'day') : ''} in the last ${RECENT_DAYS} days`
    + (sayLight(light) ? `, ${sayLight(light)}` : '') + '.';
  if (state === 'few') return `${how} That is too little to call a pattern: it takes photos on at least ${ENOUGH_DAYS} different days.`;
  if (state === 'night') return `${how} None in hunting light, so no sit can be suggested for this deer yet.`;
  return how;
}

/**
 * The best coming blocks for him. `plans` are dayPlan results with their dates.
 *
 * With a pattern, only blocks in light he has been photographed in, at that stand.
 * Without one, any block at a stand he was near. Sit before maybe, then the light
 * he shows up in most, then soonest. One stand and day is listed once.
 */
export function bestTimes(lately, plans, { count = 4 } = {}) {
  if (!['few', 'pattern'].includes(lately.state)) return [];
  const his = new Map(lately.stands.map(s => [s.id, s])), out = [];
  for (const { date, plan } of plans) {
    for (const stand of plan?.stands ?? []) {
      const here = his.get(stand.id);
      if (!here) continue;
      stand.cells.forEach((c, i) => {
        const block = plan.blocks[i], seen = here.light[block.band] ?? 0;
        if (block.over || !['sit', 'maybe'].includes(c.verdict) || (lately.state === 'pattern' && !seen)) return;
        out.push({ date, block: block.name, label: block.label, at: i, id: stand.id, stand: stand.name,
          verdict: c.verdict, why: c.verdict === 'sit' ? null : c.why, windFrom: c.windFrom, seen,
          window: block.name === 'Morning' || block.name === 'Late morning' ? 'AM' : 'PM' });
      });
    }
  }
  const taken = new Set();
  return out.sort((a, b) => (b.verdict === 'sit') - (a.verdict === 'sit') || b.seen - a.seen
    || a.date.localeCompare(b.date) || a.at - b.at)
    .filter(x => { const k = x.date + x.id; if (taken.has(k)) return false; taken.add(k); return true; })
    .slice(0, count);
}

/** Why the list of times is empty, or what it is. */
export function timesNote(lately, best, { forecast, season }) {
  if (['never', 'old', 'night'].includes(lately.state)) return null;
  if (!lately.stands.length) return `Those photos were not within ${Math.round(NEAR_M * 1.09361 / 10) * 10} yards of a stand. A stand or a camera closer to that spot would help.`;
  if (!forecast) return 'The times to sit start after the next sync.';
  if (!season) return 'No times to sit outside deer season.';
  if (!best.length) return lately.state === 'pattern' ? 'The wind or weather is wrong for those stands, in the light this deer uses, all through the forecast.'
    : 'The wind or weather is wrong for the stands nearby all through the forecast.';
  return lately.state === 'pattern' ? 'Only times of day this deer has been photographed there. The wind has to suit the stand as well.'
    : 'These suit deer in general at the closest stands, not this deer in particular. Keep tagging photos and it will get more specific.';
}
