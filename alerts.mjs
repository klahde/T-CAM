/**
 * alerts.mjs — what is worth being told, once.
 *
 * Every alert has a key that names the FACT, not the run that found it: one per
 * outage, one per day's pick. A sync twice a day that says "camera quiet" each
 * time teaches you to ignore it, so the second run finds the key already there.
 * When the fact stops being true the alert goes, seen or not.
 */

import { fact } from './history.mjs';
import { allCameras, allDeer } from './db.mjs';
import { sightings } from './patterns.mjs';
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

  const unseen = db.prepare('SELECT COUNT(*) n, MAX(id) top FROM visits WHERE reviewed_at IS NULL').get();
  const tagged = unseen.n - db.prepare(`SELECT COUNT(*) n FROM visits v WHERE reviewed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM photos p JOIN detections d ON d.photo_id = p.id WHERE p.visit_id = v.id AND d.source = 'manual')`).get().n;
  if (unseen.n) say(`review:${unseen.top}`, 'review', `${unseen.n} ${unseen.n === 1 ? 'visit' : 'visits'} to review`, 
    tagged >= unseen.n ? 'All have your tags and only need finishing.'
      : tagged ? `${tagged} already have your tags and only need finishing.` : 'New photos are waiting to be tagged.', '/review');

  for (const b of allDeer(db)) {
    const s = sightings(db, { source: 'yours', species: null, buckId: b.id }).sort((a, z) => z.ms - a.ms);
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
  return out;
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

export const listAlerts = db => db.prepare(`SELECT id, kind, level, title, body, href, created_at, seen_at
  FROM alerts ORDER BY seen_at IS NOT NULL, id DESC`).all();

/** One alert, or all of them. */
export const markSeen = (db, id = null, now = Date.now()) =>
  db.prepare('UPDATE alerts SET seen_at = ? WHERE seen_at IS NULL AND (? IS NULL OR id = ?)')
    .run(new Date(now).toISOString(), id, id).changes;
