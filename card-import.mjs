/**
 * card-import.mjs — photos off a camera's SD card, into the store.
 *
 * The card holds what the camera never sent. Three things decide whether
 * importing it helps or does damage:
 *
 *   WHOSE card it is. Nothing on it names the camera, so the photos that were
 *   ALSO sent are used as its fingerprint: the same file number at the same
 *   second. A card loaded under the wrong camera puts a winter of deer on the
 *   wrong ridge, so a mismatch is refused unless it is insisted on.
 *
 *   WHEN each was taken. A camera whose battery dies can come back with its
 *   clock reset. File numbers keep counting while the clock jumps back, and that
 *   is how it shows. Those photos are held, never guessed at; a person who knows
 *   when they began can say so, and the whole run is moved by the same amount.
 *
 *   WHICH DAYS it proves. A card full of photos shows a camera was running on
 *   days the sync called silent. The quiet days between count too — leaving them
 *   out would keep only the days with deer, which is the bias design.md section 7
 *   is about — but only across a short gap. A long one may be a dead battery.
 *
 * The card is only ever read.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { readExif, clockToUtc } from './camera-clock.mjs';
import { counterOf } from './card-gap.mjs';
import { dayOf } from './camera-days.mjs';
import { updateVisitHeadings } from './travel.mjs';
import { upsertPhoto, groupVisits, cameraWhere } from './db.mjs';

const DAY = 86400000;
const HEAD_BYTES = 65536;
const SAME_PHOTO_MS = 2000;

/** Quiet days up to this long between two photos are days the camera was on. */
export const QUIET_DAYS = 7;

/** Fewer shared photos than this is coincidence, not a fingerprint. */
const ENOUGH_SHARED = 3;

const JPEG = /\.jpe?g$/i, VIDEO = /\.(mp4|avi|mov)$/i;

/** Every folder that looks like a camera card in this computer right now. */
export async function findCards({ platform = process.platform, access = fs.access } = {}) {
  const roots = platform === 'win32'
    ? [...'DEFGHIJKLMNOPQRSTUVWXYZ'].map(l => l + ':\\')
    : (await Promise.all(['/Volumes', '/media', '/run/media'].map(async d =>
      (await fs.readdir(d).catch(() => [])).map(n => path.join(d, n))))).flat();
  const has = await Promise.all(roots.map(r => Promise.race([
    access(path.join(r, 'DCIM')).then(() => true, () => false),
    new Promise(done => setTimeout(done, 1500, false).unref()),    // a dead network drive
  ])));
  return roots.filter((_, i) => has[i]);
}

/** Read a card: each photo's place in the camera's own order, and its clock. */
export async function scanCard(root) {
  const files = [];
  let videos = 0;
  const walk = async dir => {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full);
      else if (e.isFile() && VIDEO.test(e.name)) videos++;
      else if (e.isFile() && JPEG.test(e.name)) files.push({ full, dir, name: e.name });
    }
  };
  await walk(root);
  const buf = Buffer.alloc(HEAD_BYTES);
  for (const f of files) {
    const h = await fs.open(f.full, 'r');
    try {
      f.size = (await h.stat()).size;
      const { bytesRead } = await h.read(buf, 0, HEAD_BYTES, 0);
      const exif = readExif(buf.subarray(0, bytesRead));
      f.clock = exif.clock;
      f.ms = Date.parse(clockToUtc(exif.clock, exif.offset) ?? '');
      f.counter = counterOf(f.name);
    } finally { await h.close(); }
  }
  files.sort((a, b) => a.dir.localeCompare(b.dir) || (a.counter ?? 0) - (b.counter ?? 0) || a.name.localeCompare(b.name));
  return { files, videos };
}

const idOf = (cameraId, f) => 'card-' + createHash('sha256')
  .update([cameraId, f.clock, f.name, f.size].join('|')).digest('hex').slice(0, 24);

const stored = (db, cameraId) => db.prepare(`
  SELECT native_id, taken_at, json_extract(raw, '$.originName') AS name FROM photos WHERE camera_id = ?
`).all(cameraId).map(p => ({ id: p.native_id, ms: Date.parse(p.taken_at ?? ''), counter: counterOf(p.name) }));

/**
 * Which card files are photos already held. Number and second together, each
 * held photo claimed once, so a burst inside one second stays a burst. If no
 * number agrees anywhere the two are numbered differently, and time alone decides.
 */
function already(files, held) {
  const pair = needCounter => {
    const free = new Set(held.filter(h => Number.isFinite(h.ms)));
    const bySecond = new Map();
    for (const h of free) {
      const k = Math.floor(h.ms / 1000);
      bySecond.set(k, [...(bySecond.get(k) ?? []), h]);
    }
    const hits = new Set();
    for (const f of files) {
      if (!Number.isFinite(f.ms)) continue;
      const s = Math.floor(f.ms / 1000);
      const near = [0, -1, 1, -2, 2].flatMap(d => bySecond.get(s + d) ?? [])
        .find(h => free.has(h) && Math.abs(h.ms - f.ms) <= SAME_PHOTO_MS && (!needCounter || h.counter === f.counter));
      if (near) { free.delete(near); hits.add(f); }
    }
    return hits;
  };
  const strict = pair(true);
  return strict.size ? strict : pair(false);
}

/** Cameras that share photos with this card, most first. */
export function whoseCard(db, files) {
  return db.prepare('SELECT id, name FROM cameras ORDER BY name').all()
    .map(c => ({ id: c.id, name: c.name, shared: already(files, stored(db, c.id)).size }))
    .sort((a, b) => b.shared - a.shared);
}

/**
 * What importing this card under this camera would do. Changes nothing.
 * `groups` are runs of photos whose clock cannot be right, held for an answer.
 */
export function planImport(db, cameraId, { files, videos }, now = Date.now()) {
  const camera = db.prepare('SELECT id, name, provider, native_id, raw FROM cameras WHERE id = ?').get(cameraId);
  if (!camera) throw new Error('no such camera');
  const owners = whoseCard(db, files);
  const best = owners[0]?.shared >= ENOUGH_SHARED ? owners[0] : null;
  const held = stored(db, cameraId);
  const ids = new Set(held.map(h => h.id));
  const sent = already(files, held);
  let setUp = NaN;
  try { setUp = Date.parse(clockToUtc(JSON.parse(camera.raw ?? '{}')?.config?.installDate) ?? ''); } catch { /* unknown */ }

  const items = [], groups = [];
  let have = 0, latest = -Infinity, run = null;
  for (const f of files) {
    const why = !Number.isFinite(f.ms) ? 'no-clock'
      : f.ms > now + DAY ? 'future'
        : f.ms < latest - DAY ? 'went-back'
          : f.ms < setUp - DAY ? 'before-setup' : null;
    if (!why) { latest = Math.max(latest, f.ms); if (run) run.before ??= f.ms; run = null; }
    const id = idOf(cameraId, f);
    if (sent.has(f) || ids.has(id)) { have++; continue; }
    const item = { f, id, group: null };
    if (why) {
      if (run?.why !== why) {
        run = { why, count: 0, from: f.clock, to: f.clock, firstMs: f.ms, after: Number.isFinite(latest) ? latest : null, before: null };
        groups.push(run);
      }
      run.count++; run.to = f.clock;
      item.group = groups.length - 1;
    }
    items.push(item);
  }
  const good = items.filter(i => i.group === null).map(i => i.f.ms);
  const iso = ms => (Number.isFinite(ms) && ms !== null ? new Date(ms).toISOString() : null);
  return { camera, items, groups, summary: {
    cameraId, cameraName: camera.name, found: files.length, videos, have, fresh: good.length,
    bytes: items.reduce((n, i) => n + i.f.size, 0),
    from: iso(good.reduce((a, b) => Math.min(a, b), Infinity)), to: iso(good.reduce((a, b) => Math.max(a, b), -Infinity)),
    shared: owners.find(o => o.id === cameraId)?.shared ?? 0,
    looksLike: best && best.id !== cameraId ? { id: best.id, name: best.name, shared: best.shared } : null,
    groups: groups.map(g => ({ why: g.why, count: g.count, from: g.from, to: g.to, after: iso(g.after), before: iso(g.before) })),
  } };
}

/**
 * Days this camera was running, as shown by its photos between two instants.
 * A day the sync already called live keeps what the sync recorded.
 */
export function markWatched(db, cameraId, fromMs, toMs, now = Date.now()) {
  const { lng } = cameraWhere(db, cameraId, new Date(fromMs).toISOString());
  const today = dayOf(new Date(now).toISOString(), lng);
  const counts = new Map();
  for (const p of db.prepare('SELECT taken_at FROM photos WHERE camera_id = ? AND taken_at >= ? AND taken_at <= ?')
    .all(cameraId, new Date(fromMs).toISOString(), new Date(toMs).toISOString())) {
    const d = dayOf(p.taken_at, lng);
    counts.set(d, (counts.get(d) ?? 0) + 1);
  }
  const days = [...counts.keys()].sort();
  const watched = new Set(days);
  for (let i = 1; i < days.length; i++) {
    const a = Date.parse(days[i - 1]), b = Date.parse(days[i]);
    if ((b - a) / DAY - 1 <= QUIET_DAYS) for (let t = a + DAY; t < b; t += DAY) watched.add(new Date(t).toISOString().slice(0, 10));
  }
  const set = db.prepare(`
    INSERT INTO camera_days (camera_id, day, state, photos, observed_at, source) VALUES (?, ?, 'live', ?, ?, 'card')
    ON CONFLICT(camera_id, day) DO UPDATE SET state = 'live', photos = MAX(photos, excluded.photos), source = 'card'
    WHERE camera_days.state <> 'live'`);
  let n = 0;
  for (const d of watched) if (d < today) n += Number(set.run(cameraId, d, counts.get(d) ?? 0, new Date(now).toISOString()).changes);
  return n;
}

const folder = s => String(s).replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'camera';

/**
 * Do it. `answers` says what to do with each held group: 'as-is' to believe the
 * clock, an ISO instant for when its first photo was really taken, or nothing to
 * leave it on the card. Stopping half way is safe: a second run carries on.
 */
export async function runImport(db, out, plan, { answers = {}, onProgress = () => {}, now = Date.now() } = {}) {
  const shift = plan.groups.map((g, i) => {
    const a = answers[i];
    if (!a) return null;
    if (g.why === 'no-clock') throw new Error('photos with no clock at all cannot be placed');
    if (a === 'as-is') return 0;
    const t = Date.parse(a);
    if (!Number.isFinite(t) || t > now) throw new Error('that start time is not a past date');
    return t - g.firstMs;
  });
  const todo = plan.items.map(i => ({ ...i, ms: i.group === null ? i.f.ms : shift[i.group] === null ? NaN : i.f.ms + shift[i.group] }))
    .filter(i => Number.isFinite(i.ms));
  const need = todo.reduce((n, i) => n + i.f.size, 0);
  const root = path.join(out, 'photos');
  await fs.mkdir(root, { recursive: true });
  const disk = await fs.statfs(root);
  if (disk.bavail * disk.bsize < need + 1e9) throw new Error('not enough free disk space for these photos');

  let done = 0, failed = null;
  const { provider, native_id: native, name } = plan.camera;
  try {
    for (const { f, id, ms } of todo) {
      const at = new Date(ms).toISOString();
      const rel = [folder(name), at.slice(0, 7), id + '.jpg'].join('/');
      const dest = path.join(root, ...rel.split('/'));
      await fs.mkdir(path.dirname(dest), { recursive: true });
      // Under a temporary name until it is whole: a card pulled out half way
      // must not leave half a picture that looks finished.
      await fs.copyFile(f.full, dest + '.part');
      if ((await fs.stat(dest + '.part')).size !== f.size) throw new Error('a photo did not copy completely');
      await fs.rename(dest + '.part', dest);
      upsertPhoto(db, { provider, cameraId: native, nativeId: id, takenAt: at, filePath: rel,
        raw: { source: 'card', originName: f.name, cameraClock: f.clock } });
      onProgress(++done, todo.length);
    }
  } catch (err) { failed = err; }

  let days = 0, visits = null;
  if (done) {
    const ms = todo.slice(0, done).map(i => i.ms);
    days = markWatched(db, plan.camera.id, ms.reduce((a, b) => Math.min(a, b)), ms.reduce((a, b) => Math.max(a, b)), now);
    visits = groupVisits(db).visits;
    updateVisitHeadings(db);
  }
  return { imported: done, of: todo.length, left: plan.items.length - done, days, visits,
    error: failed ? (failed.code === 'ENOENT' || failed.code === 'EIO' ? 'the card stopped answering' : failed.message) : null };
}

/** The card's copy of a photo that has now also arrived by air, if there is one. */
export function cardTwin(db, cameraId, takenAt, originName) {
  const n = counterOf(originName), t = Date.parse(takenAt ?? '');
  if (n === null || !Number.isFinite(t)) return null;
  return db.prepare(`SELECT * FROM photos WHERE camera_id = ? AND native_id LIKE 'card-%' AND taken_at BETWEEN ? AND ?`)
    .all(cameraId, new Date(t - SAME_PHOTO_MS).toISOString(), new Date(t + SAME_PHOTO_MS).toISOString())
    .find(p => counterOf(JSON.parse(p.raw ?? '{}').originName) === n) ?? null;
}
