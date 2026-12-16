/**
 * pack-home.mjs — everything TrailCam needs on another computer, in one folder.
 *
 *   node pack-home.mjs E:\
 *
 * Makes "TrailCam for home" there: the app, the photos, the recognition models and
 * a whole copy of the database, opened and checked. On the other computer, open it
 * and double-click setup-home. Nothing here is changed, and TrailCam can be running.
 *
 * The saved login stays behind, because Windows ties it to this computer. So do old
 * backups and logs. What is packed holds exact locations: wipe the drive afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { inspect } from './backup.mjs';

export const NAME = 'TrailCam for home';
const MARK = 'packed-for-home.txt';
const DATA = ['photos', 'tiles', 'plan.json', 'photos.jsonl', 'cameras.raw.json', 'cameras.csv'];
const ALSO = ['.git', 'CLAUDE.local.md', 'recognition', 'collar-data'];

export function pack(to, { from = import.meta.dirname, data = path.join(from, 'spypoint-data'), files = null } = {}) {
  if (!fs.existsSync(to)) throw new Error(`there is no ${to} here. Is the drive plugged in?`);
  const place = path.join(to, NAME), part = place + '.part';
  // Only a folder this made is ever replaced.
  if (fs.existsSync(place) && !fs.existsSync(path.join(place, MARK))) throw new Error(`${place} is already there and was not made by this, so it was left alone.`);
  fs.rmSync(part, { recursive: true, force: true });
  const own = files ?? execFileSync('git', ['ls-files', '-z'], { cwd: from }).toString().split('\0').filter(Boolean);
  const copy = (rel, a = from, b = part) => {
    const src = path.join(a, rel); if (!fs.existsSync(src)) return;
    fs.mkdirSync(path.dirname(path.join(b, rel)), { recursive: true });
    fs.cpSync(src, path.join(b, rel), { recursive: true });
  };
  for (const f of [...own, ...ALSO]) copy(f);
  const out = path.join(part, 'spypoint-data'); fs.mkdirSync(out, { recursive: true });
  for (const f of DATA) copy(f, data, out);
  // A database in use cannot simply be copied: recent changes sit in a file beside it.
  const db = new DatabaseSync(path.join(data, 'trailcam.db'), { readOnly: true });
  try { db.exec('PRAGMA busy_timeout = 10000;'); db.exec(`VACUUM INTO '${path.join(out, 'trailcam.db').replace(/'/g, "''")}'`); } finally { db.close(); }
  const counts = inspect(path.join(out, 'trailcam.db'));
  const photos = fs.readdirSync(path.join(out, 'photos'), { recursive: true }).filter(f => /\.jpe?g$/i.test(f)).length;
  if (photos < counts.photos) console.warn(`  ${counts.photos - photos} photo file(s) are missing here too, and could not be packed.`);
  fs.writeFileSync(path.join(part, MARK), `Packed ${new Date().toISOString()}\r\n`);
  fs.rmSync(place, { recursive: true, force: true });
  fs.renameSync(part, place);
  return { place, counts, photos };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2]) throw new Error('say where, for example: node pack-home.mjs E:\\');
    const r = pack(path.resolve(process.argv[2]));
    console.log(`  Ready: ${r.place}\n  ${r.photos} photo files, ${r.counts.visits} visits, ${r.counts.bucks} named deer, ${r.counts.stands} stands.`);
    console.log('  On the other computer, open that folder and double-click setup-home.');
  } catch (err) { console.error('  ' + err.message); process.exit(1); }
}
