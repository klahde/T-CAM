/**
 * backup.mjs — a copy of what cannot be fetched again, somewhere else.
 *
 *   node backup.mjs                       back up now
 *   node backup.mjs --list                what there is
 *   node backup.mjs --restore "<file>"    put one back (stop TrailCam first)
 *
 * WHERE: every drive with a folder called "TrailCam Backup" at its top. There
 * is no setting. Make that folder on a USB drive and it is used whenever it is
 * plugged in; unplug it and the others carry on. With no such drive, the folder is
 * made in your user folder on this computer. That saves you from a mistake or a
 * damaged database, but not from a dead or stolen computer.
 *
 * WHAT: the database, whole, one file a day for the last 14 days it ran, and
 * every photo, once. Photos are only ever added there, never removed, so one
 * lost or deleted here is still in the backup. Not the saved login, which no
 * other computer could open anyway.
 *
 * A database in use cannot simply be copied: recent changes sit in a second file
 * beside it. SQLite writes out a whole one, and it is opened and checked before
 * it counts as a backup.
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

export const FOLDER = 'TrailCam Backup';
export const KEEP = 14;
const OURS = /^trailcam-(\d{4}-\d{2}-\d{2})\.db$/;
const COUNTED = ['photos', 'detections', 'visits', 'stands', 'bucks'];

const there = p => fs.access(p).then(() => true, () => false);
const localDay = now => { const d = new Date(now); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-'); };

/** Every "TrailCam Backup" folder on a drive that is here now. */
export async function findPlaces({ platform = process.platform, access = fs.access, home = os.homedir() } = {}) {
  const roots = platform === 'win32'
    ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(l => l + ':\\')
    : (await Promise.all(['/Volumes', '/media', '/run/media'].map(async d =>
      (await fs.readdir(d).catch(() => [])).map(n => path.join(d, n))))).flat();
  const all = [...roots, home].map(r => path.join(r, FOLDER));
  const has = await Promise.all(all.map(p => Promise.race([
    access(p).then(() => true, () => false),
    new Promise(done => setTimeout(done, 1500, false).unref()),    // a dead network drive
  ])));
  return all.filter((_, i) => has[i]);
}

/** Where to back up to, making a folder on this computer when there is nowhere else. */
export async function placesOrOwn(options = {}) {
  const found = await findPlaces(options);
  if (found.length) return found;
  const own = path.join(options.home ?? os.homedir(), FOLDER);
  await fs.mkdir(own, { recursive: true });
  return [own];
}

/** Open a copy, and say what is in it. Throws when it is not a sound database. */
export function inspect(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const ok = db.prepare('PRAGMA integrity_check').get().integrity_check;
    if (ok !== 'ok') throw new Error('the copy is damaged: ' + ok);
    return Object.fromEntries(COUNTED.map(t => [t, db.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n]));
  } finally { db.close(); }
}

async function copyPhotos(from, to) {
  let added = 0, total = 0;
  const walk = async rel => {
    const list = await fs.readdir(path.join(from, rel), { withFileTypes: true }).catch(err => {
      if (err.code === 'ENOENT' && rel === '') return [];
      throw err;
    });
    if (list.length) await fs.mkdir(path.join(to, rel), { recursive: true });
    for (const e of list) {
      const r = path.join(rel, e.name);
      if (e.isDirectory()) { await walk(r); continue; }
      if (!e.isFile() || e.name.endsWith('.part')) continue;
      total++;
      const size = (await fs.stat(path.join(from, r))).size, dest = path.join(to, r);
      const held = await fs.stat(dest).catch(() => null);
      // An empty file here is a failure here, and must not replace a good one.
      if (held && (held.size === size || size === 0)) continue;
      await fs.copyFile(path.join(from, r), dest + '.part');
      await fs.rename(dest + '.part', dest);
      added++;
    }
  };
  await walk('');
  return { added, total };
}

/** One backup into one place. */
export async function backUpTo(place, { out, now = Date.now() }) {
  const file = path.join(place, `trailcam-${localDay(now)}.db`), part = file + '.part';
  await fs.rm(part, { force: true });
  const db = new DatabaseSync(path.join(out, 'trailcam.db'), { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 10000;');
    db.exec(`VACUUM INTO '${part.replace(/'/g, "''")}'`);
  } finally { db.close(); }
  const counts = inspect(part);
  await fs.rename(part, file);
  const photos = await copyPhotos(path.join(out, 'photos'), path.join(place, 'photos'));
  // Only files with our own name are ever removed, and only after a good one.
  const old = (await fs.readdir(place)).filter(f => OURS.test(f)).sort().reverse().slice(KEEP);
  for (const f of old) await fs.rm(path.join(place, f));
  return { place, file, counts, photos };
}

/** Every place there is. One failing does not stop the others. */
export async function backUp({ out, now = Date.now(), places = null } = {}) {
  const done = [], failed = [];
  for (const place of places ?? await placesOrOwn()) {
    try { done.push(await backUpTo(place, { out, now })); }
    catch (err) { failed.push({ place, error: err.code === 'ENOSPC' ? 'the drive is full' : err.message }); }
  }
  return { done, failed };
}

export async function listBackups(places = null) {
  const all = [];
  for (const place of places ?? await findPlaces()) {
    for (const f of (await fs.readdir(place)).filter(n => OURS.test(n)).sort().reverse()) all.push(path.join(place, f));
  }
  return all;
}

/**
 * Put a backup in use. What was in use is set aside beside it, not deleted, and
 * photos missing here are brought back.
 */
export async function restore(file, { out, now = Date.now() }) {
  const counts = inspect(file);
  await fs.mkdir(out, { recursive: true });
  const live = path.join(out, 'trailcam.db'), next = live + '.restoring';
  await fs.copyFile(file, next);
  inspect(next);
  let aside = null;
  if (await there(live)) {
    // Folds the side files in, so the copy set aside is whole.
    const db = new DatabaseSync(live);
    try { db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } finally { db.close(); }
    aside = path.join(out, `trailcam-before-restore-${new Date(now).toISOString().slice(0, 19).replace(/:/g, '')}.db`);
    try { await fs.rename(live, aside); }
    catch (err) {
      await fs.rm(next, { force: true });
      if (['EBUSY', 'EPERM', 'EACCES'].includes(err.code)) throw new Error('TrailCam is running. Stop it, then try again. Nothing was changed.');
      throw err;
    }
    for (const s of ['-wal', '-shm']) await fs.rm(live + s, { force: true });
  }
  await fs.rename(next, live);
  const photos = await copyPhotos(path.join(path.dirname(file), 'photos'), path.join(out, 'photos'));
  return { counts, aside, photos };
}

const said = c => `${c.photos} photos, ${c.detections} tags, ${c.stands} stands, ${c.bucks} named deer`;

async function main() {
  const out = process.env.TRAILCAM_OUT || process.env.SPYPOINT_OUT || 'spypoint-data';
  const [flag, file] = process.argv.slice(2);
  if (flag === '--list') {
    const all = await listBackups();
    for (const f of all) { try { console.log(`${f}   ${said(inspect(f))}`); } catch (err) { console.log(`${f}   ${err.message}`); } }
    if (!all.length) console.log('No backups found.');
    return;
  }
  if (flag === '--restore') {
    if (!file) throw new Error('say which: node backup.mjs --restore "D:\\TrailCam Backup\\trailcam-2026-12-15.db"');
    const r = await restore(path.resolve(file), { out });
    console.log(`Restored: ${said(r.counts)}. ${r.photos.added} photo file(s) brought back.`);
    if (r.aside) console.log(`What was there before is kept as ${r.aside}`);
    return;
  }
  const r = await backUp({ out });
  for (const d of r.done) console.log(`${d.file}   ${said(d.counts)}; ${d.photos.added} new photo file(s)`);
  for (const f of r.failed) console.log(`FAILED ${f.place}: ${f.error}`);
  if (!r.done.length) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(err => { console.error('ERROR: ' + err.message); process.exitCode = 1; });
}
