/**
 * alerts.mjs — what is worth being told, once.
 *
 * Every alert has a key that names the FACT, not the run that found it: one per
 * outage, one per day's pick. A sync twice a day that says "camera quiet" each
 * time teaches you to ignore it, so the second run finds the key already there.
 * When the fact stops being true the alert goes, seen or not.
 */

import { fact, saveFact } from './history.mjs';
import { allCameras, allDeer } from './db.mjs';
import { sightings, camerasFor, watchedHours } from './patterns.mjs';
import { sunTimes } from './evidence.mjs';
import { VENDOR_SPECIES, WAITING } from './db.mjs';
import { likelyPairs } from './compare.mjs';
import { solarMidday } from './estimate.mjs';
import { dayOf } from './camera-days.mjs';
import { WISCONSIN_DEER } from './legal-light.mjs';
import { nextSits, localDate, dayGap } from './tonight.mjs';
import { choose } from './stand-ranking.mjs';
import { suggestSpots } from './spots.mjs';
import { weaponFor } from './hunt-season.mjs';

const DAY = 86400000;
const nice = d => new Date(d + 'T12:00:00Z')
  .toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' });
const half = w => (w === 'AM' ? 'morning' : 'evening');
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** September to November: a recommendation every day. */
export const inSeason = date => date.slice(5) >= '09-01' && date.slice(5) <= '11-30';

/**
 * Today's hunt, or tomorrow's once today's light is gone.
 *
 * The half of the day comes first, from the forecast; the stand comes from that
 * half's own wind. A poor day is called one. It is still named, because "what
 * would you do today" was the question.
 */
export function dailyPick(db, plan, { now = Date.now(), rank }) {
  const { sits } = nextSits(plan?.sits ?? [], { now, count: 64 });
  if (!sits.length) return null;
  const date = sits[0].date;
  if (!inSeason(date)) return null;
  const { ranked } = rank(db, sits.filter(s => s.date === date), { now });
  const halves = ranked.map(({ sit, stands }) => {
    const d = choose(stands), row = d.kind === 'pick' ? stands.find(s => s.id === d.id) : null;
    return { sit, d, row };
  }).sort((a, b) => Number(!!b.row) - Number(!!a.row) || b.sit.total - a.sit.total || (b.row?.total ?? 0) - (a.row?.total ?? 0));
  const { sit, d, row } = halves[0];
  const better = sits.filter(s => s.total >= sit.total + 8 && dayGap(date, s.date) > 0 && dayGap(date, s.date) <= 4)
    .sort((a, b) => b.total - a.total)[0];
  return { date, today: date === localDate(now, sit.utcOffsetSeconds), window: sit.window, rating: sit.rating,
    windFrom: sit.windFrom, windSpeed: sit.wind ?? null, temp: sit.temp ?? null, rut: sit.rut ?? null,
    kind: d.kind, stand: row?.name ?? null, standId: row?.id ?? null, levelWith: d.levelWith ?? [],
    why: (row?.reasons ?? []).filter(r => r.points > 0).sort((a, b) => b.points - a.points).slice(0, 3).map(r => r.why),
    better: better ? { date: better.date, window: better.window, rating: better.rating } : null };
}

export function pickLine(p) {
  const day = `${weaponFor(p.date) === 'rifle' ? 'Rifle week. ' : ''}${nice(p.date)}, ${half(p.window)}: ${p.rating} conditions, ${p.windFrom} wind.`;
  const later = p.better ? ` ${nice(p.better.date)} ${half(p.better.window)} looks better.` : '';
  if (p.kind === 'pick') {
    return { title: `${p.today ? 'Today' : 'Tomorrow'}: ${p.stand}, ${half(p.window)}`,
      body: day + (p.levelWith.length ? ` ${p.levelWith.join(' and ')} would do as well.` : '') + later };
  }
  if (p.kind === 'none-suit') return { title: 'No stand suits the wind', body: `${day} Every stand would carry your scent to the deer.${later}` };
  return { title: `Best half of the day: ${half(p.window)}`, body: `${day} ${p.kind === 'no-stands'
    ? 'There are no stands on the map' : 'Set which way your stands face'}, so none can be named.${later}` };
}

/** What can be turned off, and what it is called. Backups and a failed sync cannot. */
export const KINDS = {
  camera: 'Camera trouble', review: 'Photos the app could not sort', match: 'Two photos may be the same buck', daylight: 'A deer you know in hunting light',
  deer: 'A deer you know comes back', busy: 'A camera gets busy', pick: "The day's pick, in season",
  sit: 'A good sit coming up', spots: 'New spot ideas',
};
const OFF = 'alerts-off';
export const kindsFor = db => { const off = fact(db, OFF) ?? []; return Object.entries(KINDS).map(([key, label]) => ({ key, label, on: !off.includes(key) })); };
export function setKind(db, kind, on) {
  if (!Object.hasOwn(KINDS, kind)) throw new Error('no alert of that kind');
  const off = new Set(fact(db, OFF) ?? []);
  if (on) off.delete(kind); else off.add(kind);
  saveFact(db, OFF, [...off]);
  return kindsFor(db);
}

/** The chance of seeing this many or more, when so many are usual. */
export function chanceOf(n, usual) {
  let term = Math.exp(-usual), below = 0;
  for (let k = 0; k < n; k++) { below += term; term *= usual / (k + 1); }
  return Math.max(0, 1 - below);
}

const BUSY_DAYS = 3, BEFORE_DAYS = 28;
/**
 * A camera sending far more deer than it did the month before, per hour it was
 * working. Every visit anyone called a deer, you or the camera: counting either
 * alone would shift as you tag, and make the untagged days look busy.
 * Strict on purpose: deer come in groups, so twice the usual happens by itself.
 */
export function busyCamera(db, cam, seen, now) {
  const hours = watchedHours(db, cam, now), edge = now - BUSY_DAYS * DAY, start = edge - BEFORE_DAYS * DAY;
  const within = (list, a, b) => list.filter(x => x.ms >= a && x.ms < b);
  const live = new Set(hours.map(h => h.day)), mine = seen.filter(s => s.cameraId === cam.id && live.has(dayOf(new Date(s.ms).toISOString(), cam.lng)));
  const h1 = within(hours, edge, now + 1).length, h0 = within(hours, start, edge).length;
  if (h1 < 48 || h0 < 7 * 24) return null;
  const n = within(mine, edge, now + 1).length, n0 = within(mine, start, edge).length;
  const usual = Math.max(n0, 1) * h1 / h0;
  return n >= 6 && n >= 2 * usual && chanceOf(n, usual) < 0.001 ? { n, usual: n0 * h1 / h0, days: Math.round(h0 / 24) } : null;
}

function deerVisits(db) {
  const words = ['deer', ...Object.keys(VENDOR_SPECIES).filter(w => VENDOR_SPECIES[w] === 'deer')];
  return db.prepare(`SELECT ph.camera_id AS cameraId, MIN(ph.taken_at) AS at FROM photos ph JOIN detections d ON d.photo_id = ph.id
    WHERE ph.taken_at IS NOT NULL AND d.species IN (${words.map(() => '?').join(',')})
    GROUP BY ph.camera_id, COALESCE('visit:' || ph.visit_id, ph.id)`).all(...words).map(r => ({ cameraId: r.cameraId, ms: Date.parse(r.at) }));
}

/** Everything true right now that deserves saying. */
export function wanted(db, { plan = null, now = Date.now(), rank = null, syncFailed = null } = {}) {
  const out = [];
  const say = (key, kind, title, body, href = null, level = 'info') => out.push({ key, kind, title, body, href, level });

  for (const c of allCameras(db)) {
    const days = db.prepare('SELECT day, state FROM camera_days WHERE camera_id = ? ORDER BY day DESC').all(c.id);
    const last = days[0];
    if (last && ['silent', 'quota-dark'].includes(last.state)) {
      let since = last.day;
      for (const d of days) { if (d.state !== last.state) break; since = d.day; }
      if (last.state === 'silent') {
        say(`quiet:${c.id}:${since}`, 'camera', `${c.name} has gone quiet`,
          `No contact for more than a day, noticed ${nice(since)}. Days like this are left out of every rate.`, '/', 'warn');
      } else {
        say(`full:${c.id}:${since}`, 'camera', `${c.name} has used up its photo plan`,
          'It still takes pictures but cannot send more until the plan renews.', '/', 'warn');
      }
    }
    if (Number.isFinite(c.battery) && c.battery > 0 && c.battery <= 20) {
      say(`battery:${c.id}:${c.battery <= 10 ? 10 : 20}`, 'camera', `${c.name} is low on battery`, `It last reported ${c.battery}%.`, '/', 'warn');
    }
  }

  // Only what the app could not sort by itself.
  const unseen = db.prepare(`SELECT COUNT(*) n, MAX(v.id) top FROM visits v WHERE ${WAITING}`).get();
  if (unseen.n) say(`review:${unseen.top}`, 'review', `${unseen.n} ${unseen.n === 1 ? 'visit' : 'visits'} without a tag`, 'The app did not sort these by itself.', '/review');

  const pair = likelyPairs(db)[0];
  if (pair && now - Date.parse(pair.newest) < 14 * DAY) {
    say(`match:${pair.a}-${pair.b}`, 'match', 'These may be the same buck', pair.why + ' See them side by side.', `/compare#pair=${pair.a}-${pair.b}`);
  }

  const cams = camerasFor(db), visits = deerVisits(db);
  for (const c of cams) {
    const b = busyCamera(db, c, visits, now);
    if (b) say(`busy:${c.id}:${Math.floor(now / (7 * DAY))}`, 'busy', `${c.name} is busier than usual`,
      `${b.n} deer visits in the last ${BUSY_DAYS} days, going by your tags and the camera's guesses. About ${b.usual < 1 ? 'one or none' : Math.round(b.usual)} would be usual, from the ${b.days} days before.`, '/');
  }

  for (const b of allDeer(db)) {
    const s = sightings(db, { source: 'yours', species: null, buckId: b.id }).sort((a, z) => z.ms - a.ms);
    // Legal light, not just daylight: a deer ten minutes too early is no use.
    const lit = s.find(x => {
      const c = cams.find(k => k.id === x.cameraId), m = c && x.ms <= now && now - x.ms <= 3 * DAY ? Number(dayOf(new Date(x.ms).toISOString(), c.lng).slice(5, 7)) : 0;
      if (m !== 1 && m < 9) return false;
      const { sunrise, sunset } = sunTimes(solarMidday(x.ms, c.lng), c.lat, c.lng);
      return x.ms >= sunrise - WISCONSIN_DEER.beforeSunriseMin * 60000 && x.ms <= sunset + WISCONSIN_DEER.afterSunsetMin * 60000;
    });
    if (lit) {
      const c = cams.find(k => k.id === lit.cameraId), d = dayOf(new Date(lit.ms).toISOString(), c.lng);
      say(`daylight:${b.id}:${d}`, 'daylight', `${b.name} was out in hunting light`, `${nice(d)}, at ${c.name}. Open this deer for the best times to sit.`, '/bucks#' + b.id);
    }
    if (s.length < 2 || now - s[0].ms > 5 * DAY || s[0].ms - s[1].ms < 7 * DAY) continue;
    const cam = db.prepare('SELECT name FROM cameras WHERE id = ?').get(s[0].cameraId)?.name;
    say(`deer:${b.id}:${new Date(s[0].ms).toISOString().slice(0, 10)}`, 'deer', `${b.name} is back`,
      `First photo in ${Math.round((s[0].ms - s[1].ms) / DAY)} days, at ${cam}.`, '/bucks#' + b.id);
  }

  if (plan && rank) {
    const pick = dailyPick(db, plan, { now, rank });
    if (pick) {
      const l = pickLine(pick);
      say(`pick:${pick.date}:${pick.window}:${pick.standId ?? pick.kind}`, 'pick', l.title, l.body, `/plan#${pick.date}-${pick.window}`);
    }
    const { sits } = nextSits(plan.sits ?? [], { now, count: 64 });
    const today = sits[0] && localDate(now, sits[0].utcOffsetSeconds);
    for (const s of sits) {
      const gap = dayGap(today, s.date);
      if (s.rating === 'good' && gap >= 1 && gap <= 4 && inSeason(s.date)) {
        say(`good:${s.date}:${s.window}`, 'sit', `Good ${half(s.window)} coming ${nice(s.date)}`,
          `${cap(s.windFrom)} wind${Number.isFinite(s.temp) ? `, ${Math.round(s.temp)}°` : ''}.`, `/plan#${s.date}-${s.window}`);
      }
    }
  }

  const spots = suggestSpots(db, { now });
  if (spots.status === 'ready' && spots.stands.length + spots.cameras.length) {
    say('spots:ready', 'spots', 'New spot ideas are ready', `The cameras have watched for ${spots.watched} days, enough to start suggesting stand and camera spots.`, '/spots');
  }
  // Only once there has been a backup: nobody is nagged about one they never set up.
  const backups = Object.values(fact(db, 'backups') ?? {});
  const newest = Math.max(...backups.map(b => Date.parse(b.at) || 0));
  if (backups.length && now - newest > 3 * DAY) {
    say('backup:old', 'backup', 'Your data is not being backed up', `${newest > 0 ? `The last backup was ${nice(new Date(newest).toISOString().slice(0, 10))}.` : 'No backup has worked yet.'} ${
      backups.find(b => b.error)?.error ? `The last try said: ${backups.find(b => b.error).error}.` : 'Check that the backup drive is plugged in.'}`, null, 'warn');
  }
  if (syncFailed) say('sync:failed', 'sync', 'The daily sync did not finish', syncFailed, null, 'warn');
  const off = fact(db, OFF) ?? [];
  return out.filter(a => !off.includes(a.kind));
}

/** Bring the stored list into line with what is true, and return what is new. */
export function updateAlerts(db, options = {}) {
  const now = options.now ?? Date.now(), at = new Date(now).toISOString();
  const list = wanted(db, options), keys = new Set(list.map(a => a.key));
  db.exec('BEGIN');
  try {
    for (const { key } of db.prepare('SELECT key FROM alerts').all()) {
      // Said once in the life of the database, so it outlives its own cause.
      if (!keys.has(key) && key !== 'spots:ready') db.prepare('DELETE FROM alerts WHERE key = ?').run(key);
    }
    const put = db.prepare(`INSERT INTO alerts (key, kind, level, title, body, href, created_at) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT (key) DO UPDATE SET title = excluded.title, body = excluded.body, href = excluded.href`);
    for (const a of list) put.run(a.key, a.kind, a.level, a.title, a.body, a.href, at);
    db.exec('COMMIT');
  } catch (err) { db.exec('ROLLBACK'); throw err; }
  const fresh = db.prepare('SELECT * FROM alerts WHERE told_at IS NULL AND seen_at IS NULL ORDER BY id').all();
  db.prepare('UPDATE alerts SET told_at = ? WHERE told_at IS NULL').run(at);
  return fresh;
}

// One turned off just now goes at once, not at the next sync.
export const listAlerts = db => { const off = fact(db, OFF) ?? []; return everyAlert(db).filter(a => !off.includes(a.kind)); };
const everyAlert = db => db.prepare(`SELECT id, kind, level, title, body, href, created_at, seen_at
  FROM alerts ORDER BY seen_at IS NOT NULL, id DESC`).all();

/** One alert, or all of them. */
export const markSeen = (db, id = null, now = Date.now()) =>
  db.prepare('UPDATE alerts SET seen_at = ? WHERE seen_at IS NULL AND (? IS NULL OR id = ?)')
    .run(new Date(now).toISOString(), id, id).changes;
