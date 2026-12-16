/**
 * sync-now.mjs — check the cameras because somebody opened the app.
 *
 * The server has no login of its own and does not want one. It asks Windows to run
 * the same scheduled task that checks every hour (Sync-TrailCam.ps1), which does
 * nothing if it is already running.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

export const TASK = 'TrailCam daily sync';
/** Opening page after page must not ask SpyPoint again and again. */
export const EVERY_MIN = 10;

const modified = f => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };
/** A refused login waits for a new one, or the account gets locked. */
export const refused = (out, login = path.join(import.meta.dirname, '.credentials.xml')) => modified(path.join(out, 'login-refused')) > modified(login);

/** `run` starts the task and says whether it did. Null where there is none to start. */
export function syncer({ out, run = null, now = Date.now } = {}) {
  let asked = 0;
  return {
    state: db => ({ at: db.prepare('SELECT MAX(observed_at) at FROM camera_days WHERE source IS NULL').get().at, photos: db.prepare('SELECT COUNT(*) n FROM photos').get().n }),
    async start(db) {
      const last = Math.max(asked, Date.parse(this.state(db).at) || 0);
      if (!run || refused(out) || now() - last < EVERY_MIN * 60000) return false;
      asked = now();
      return run();
    },
  };
}

export const runTask = () => new Promise(done => execFile('schtasks.exe', ['/run', '/tn', TASK], { windowsHide: true }, err => done(!err)));
