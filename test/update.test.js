/** Updates: from one place, tried first, whole or not at all. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { openDb } from '../db.mjs';
import { buildStamp } from '../build-stamp.mjs';
import { update, check, installed, swap } from '../update.mjs';

const A = 'a'.repeat(40), B = 'b'.repeat(40);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'trailcam-update-'));
const put = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } };
const read = (dir, f) => fs.readFileSync(path.join(dir, f), 'utf8');
function tgz(files) {
  const parts = [];
  for (const [f, text] of Object.entries(files)) {
    const h = Buffer.alloc(512), body = Buffer.from(text); h.write('T-CAM-x/' + f, 0); h.write(body.length.toString(8).padStart(11, '0'), 124); h.write('0', 156);
    parts.push(h, body, Buffer.alloc((512 - body.length % 512) % 512));
  }
  return zlib.gzipSync(Buffer.concat([...parts, Buffer.alloc(1024)]));
}
const SERVER = "import http from 'node:http'; const a = process.argv; http.createServer((q, r) => { r.statusCode = q.url === BAD ? 500 : 200; r.end('{}'); }).listen(Number(a[a.indexOf('--port') + 1]), '127.0.0.1');";
const works = "const BAD = ''; " + SERVER, broken = "const BAD = '/bucks'; " + SERVER;
function camp() {
  const dir = tmp(); openDb(path.join(dir, 'spypoint-data')).close();
  put(dir, { '.git/HEAD': A, 'packed-for-home.txt': 'x', 'serve.mjs': 'old', 'mine.txt': 'mine', '.credentials.xml': 'secret', 'Start-TrailCam.ps1': 'local' });
  return dir;
}
const site = (sha, files) => { const asked = []; return Object.assign(async url => { asked.push(String(url));
  return String(url).includes('api.github.com') ? Response.json({ sha, commit: { message: 'Better\n\nmore', committer: { date: '2026-12-16' } } }) : new Response(tgz(files)); }, { asked }); };

test('an update is tried, swapped in, remembered, and leaves your own files alone', async () => {
  const dir = camp(), get = site(B, { 'serve.mjs': works, 'docs/new.md': 'n', 'Start-TrailCam.ps1': 'theirs' });
  const c = await check({ dir, get }); assert.deepEqual([c.ready, c.what, c.now], [true, 'Better', A]);
  const r = await update({ dir, get }); assert.equal(r.updated, true);
  assert.equal(read(dir, 'serve.mjs'), works); assert.equal(read(dir, 'docs/new.md'), 'n');
  assert.deepEqual(['mine.txt', '.credentials.xml', 'Start-TrailCam.ps1'].map(f => read(dir, f)), ['mine', 'secret', 'local']);
  assert.equal(read(dir, 'spypoint-data/previous-app/serve.mjs'), 'old'); assert.ok(fs.existsSync(path.join(dir, 'spypoint-data/backups/before-update.db')));
  assert.ok(!fs.existsSync(path.join(dir, 'spypoint-data/next-app')));
  assert.equal(installed(dir), B); assert.equal(buildStamp(dir).commit, B.slice(0, 7)); assert.equal((await update({ dir, get })).updated, false);
  assert.ok(get.asked.every(u => /^https:\/\/(api|codeload)\.github\.com\/(repos\/)?klahde\/T-CAM\//.test(u)), 'one place only');
  // A file only the last update brought goes when the next one does not have it.
  await update({ dir, get: site('c'.repeat(40), { 'serve.mjs': works }) }); assert.ok(!fs.existsSync(path.join(dir, 'docs/new.md'))); assert.equal(read(dir, 'mine.txt'), 'mine');
  put(dir, { '.git/HEAD': 'd'.repeat(40) }); assert.equal(installed(dir), 'd'.repeat(40), 'git moving on wins');
});

test('a version that does not work is not put in, nor anything where the app is worked on', async () => {
  const dir = camp();
  await assert.rejects(update({ dir, get: site(B, { 'serve.mjs': broken }) }), /did not pass its check .*nothing was changed/);
  await assert.rejects(update({ dir, get: site(B, { 'serve.mjs': 'process.exit(1)' }) }), /would not start/);
  await assert.rejects(update({ dir, get: site(B, { 'readme.md': 'x' }) }), /not TrailCam/);
  assert.equal(read(dir, 'serve.mjs'), 'old'); assert.equal(installed(dir), A);
  fs.rmSync(path.join(dir, 'packed-for-home.txt')); assert.deepEqual(await check({ dir }), { can: false }); await assert.rejects(update({ dir }), /not one that updates/);
});

test('an update stopped halfway puts the old files back', () => {
  const dir = camp(), stage = tmp(), kept = path.join(tmp(), 'kept'); put(stage, { 'a.mjs': 'new', 'serve.mjs': 'new' });
  fs.mkdirSync(path.join(dir, 'updated-to.json'));   // the last thing written cannot be
  assert.throws(() => swap(stage, dir, B, kept)); assert.equal(read(dir, 'serve.mjs'), 'old'); assert.ok(!fs.existsSync(path.join(dir, 'a.mjs')));
});
