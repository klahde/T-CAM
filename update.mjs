/**
 * update.mjs — put the newest version of the app on this computer.
 *
 *   node update.mjs            update now
 *   node update.mjs --check    only say whether there is one
 *
 * It comes from one place, the owner's own GitHub page, over https, and only when
 * somebody asks. Before anything is replaced, the new version is started on a copy
 * of the database and asked for its pages. If it cannot do that, nothing changes.
 *
 * Photos, the login and the recognition models are never touched. The database is
 * copied to spypoint-data/backups first, and the old app to spypoint-data/previous-app.
 *
 * Only a copy made by pack-home.mjs updates itself: where the app is being worked
 * on, this would write over the work.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { headCommit } from './build-stamp.mjs';
import { untar } from './get-recognition.mjs';

const REPO = 'klahde/T-CAM', BRANCH = 'claude/photo-context-and-buck-ranking';
const HERE = import.meta.dirname, NOTE = 'updated-to.json', SHA = /^[0-9a-f]{40}$/;
/** Set up for one computer, so an update leaves it alone. */
const KEEP = new Set(['Start-TrailCam.ps1']);
const PAGES = ['/', '/review', '/bucks', '/reports', '/plan'];

const note = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, NOTE), 'utf8')); } catch { return null; } };
/** An update leaves git's own record behind, so its note counts until git moves on. */
export function installed(dir = HERE) {
  const git = headCommit(dir)?.sha ?? null, n = note(dir);
  return n && n.git === git && SHA.test(n.sha) ? n.sha : git;
}
export const canUpdate = (dir = HERE) => fs.existsSync(path.join(dir, 'packed-for-home.txt'));

export async function newest({ get = fetch } = {}) {
  const r = await get(`https://api.github.com/repos/${REPO}/commits/${encodeURIComponent(BRANCH)}`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'TrailCam' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 429 ? 'GitHub is busy. Try again in an hour' : `GitHub answered ${r.status}`);
  const j = await r.json();
  if (!SHA.test(j.sha)) throw new Error('GitHub did not say which version is newest');
  return { sha: j.sha, what: String(j.commit?.message ?? '').split('\n')[0].slice(0, 120), at: j.commit?.committer?.date ?? null };
}

export async function check({ dir = HERE, get } = {}) {
  if (!canUpdate(dir)) return { can: false };
  const now = installed(dir), n = await newest({ get });
  return { can: true, now, ...n, ready: n.sha !== now };
}

const list = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).map(f => path.relative(dir, path.join(f.parentPath, f.name)).split(path.sep).join('/'));
const freePort = () => new Promise((yes, no) => { const s = net.createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => yes(port)); }); });
const snapshot = (from, to) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.rmSync(to, { force: true });
  const db = new DatabaseSync(from, { readOnly: true }); try { db.exec('PRAGMA busy_timeout = 10000;'); db.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`); } finally { db.close(); } };

/** Start the new version on a copy of the data and ask for its pages. */
export async function trial(stage, data, { waitMs = 60000 } = {}) {
  const out = path.join(stage, 'spypoint-data'), port = await freePort(); snapshot(path.join(data, 'trailcam.db'), path.join(out, 'trailcam.db'));
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'serve.mjs', '--host', '127.0.0.1', '--port', String(port), '--out', out], { cwd: stage, env: { ...process.env, TRAILCAM_TRIAL: '1' }, stdio: 'ignore', windowsHide: true });
  let ended = false; const gone = new Promise(r => { child.once('exit', () => { ended = true; r(); }); child.once('error', () => { ended = true; r(); }); });
  try {
    const at = p => fetch(`http://127.0.0.1:${port}${p}`, { signal: AbortSignal.timeout(20000) });
    for (const until = Date.now() + waitMs; ;) {
      if (ended) throw new Error('it would not start');
      if (await at('/api/health').then(r => r.ok, () => false)) break;
      if (Date.now() > until) throw new Error('it took too long to start');
      await new Promise(r => setTimeout(r, 300));
    }
    for (const p of PAGES) { const r = await at(p); await r.arrayBuffer(); if (!r.ok) throw new Error(`its ${p} page did not open`); }
  } finally { child.kill(); await gone; fs.rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

/** Put the files in place. Anything going wrong puts the old ones back. */
export function swap(stage, dir, sha, kept) {
  const fresh = list(stage).filter(f => !KEEP.has(f)), has = new Set(fresh), git = headCommit(dir)?.sha ?? null;
  // What an earlier update brought and this one no longer has. Nothing else is ever removed.
  const old = (note(dir)?.files ?? []).filter(f => !has.has(f) && !KEEP.has(f));
  const change = [...fresh, ...old], had = new Set(change.filter(f => fs.existsSync(path.join(dir, f))));
  fs.rmSync(kept, { recursive: true, force: true });
  const copy = (a, b) => { fs.mkdirSync(path.dirname(b), { recursive: true }); fs.writeFileSync(b, fs.readFileSync(a)); };
  for (const f of had) copy(path.join(dir, f), path.join(kept, f));
  try {
    for (const f of fresh) copy(path.join(stage, f), path.join(dir, f));
    for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
    fs.writeFileSync(path.join(dir, NOTE), JSON.stringify({ sha, git, at: new Date().toISOString(), files: fresh }));
  } catch (err) {
    for (const f of change) { if (had.has(f)) copy(path.join(kept, f), path.join(dir, f)); else fs.rmSync(path.join(dir, f), { force: true }); }
    throw err;
  }
  return { changed: fresh.length, removed: old.length };
}

let busy = false;
export async function update({ dir = HERE, data = path.join(dir, 'spypoint-data'), get = fetch, say = () => {} } = {}) {
  if (!canUpdate(dir)) throw new Error('this copy is not one that updates itself');
  if (busy) throw new Error('an update is already under way');
  busy = true; const stage = path.join(data, 'next-app');
  try {
    const n = await newest({ get });
    if (n.sha === installed(dir)) return { ...n, updated: false };
    say('Fetching the new version');
    const r = await get(`https://codeload.github.com/${REPO}/tar.gz/${n.sha}`, { signal: AbortSignal.timeout(120000) });
    if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(stage, { recursive: true });
    untar(Buffer.from(await r.arrayBuffer()), stage);
    if (!fs.existsSync(path.join(stage, 'serve.mjs'))) throw new Error('what came down is not TrailCam');
    say('Trying it on a copy of your data');
    try { await trial(stage, data); } catch (err) { throw new Error(`the new version did not pass its check (${err.message}), so nothing was changed`); }
    snapshot(path.join(data, 'trailcam.db'), path.join(data, 'backups', 'before-update.db'));
    say('Putting it in place');
    return { ...n, updated: true, ...swap(stage, dir, n.sha, path.join(data, 'previous-app')) };
  } finally { busy = false; fs.rmSync(stage, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

/** End the running app, if it is ours. Run-App.ps1 starts it again by itself. */
const restart = () => new Promise(done => process.platform !== 'win32' ? done() : execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  "$c = Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $p = Get-CimInstance Win32_Process -Filter \"ProcessId=$($c.OwningProcess)\"; if ($p.CommandLine -match 'serve\\.mjs') { Stop-Process -Id $p.ProcessId } }"], { windowsHide: true }, () => done()));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.includes('--check')) { const c = await check(); console.log(!c.can ? 'This copy does not update itself.' : c.ready ? `There is a new version: ${c.what}` : 'You have the newest version.'); }
    else {
      const r = await update({ say: t => console.log('  ' + t + '...') });
      if (!r.updated) console.log('  You have the newest version.');
      else {
        console.log('  Backing up...');
        await new Promise(done => spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'backup.mjs'], { cwd: HERE, stdio: 'inherit' }).once('exit', done).once('error', done));
        await restart(); console.log('\n  Updated. TrailCam starts again by itself in about 20 seconds.');
      }
    }
  } catch (err) { console.error('  Not updated: ' + err.message + '.'); process.exitCode = 1; }
}
