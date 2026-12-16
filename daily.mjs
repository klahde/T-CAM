/**
 * daily.mjs — what happens after each sync, once the photos and forecast are in.
 *
 *   node daily.mjs                    photo tags, weather history, property lines, backup, alerts
 *   node daily.mjs --quick            photo tags and alerts only
 *   node daily.mjs --failed "why"     the sync did not finish; say so in the app
 *
 * Each part stands alone: a weather archive having a bad day must not cost you
 * the day's recommendation. New alerts are printed one to a line, as "ALERT
 * title | body", which the sync script turns into a Windows notification.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { openDb } from './db.mjs';
import { updateHistory, updateTrust, fact, saveFact } from './history.mjs';
import { backUp } from './backup.mjs';
import { refreshGround } from './spots.mjs';
import { refreshFood } from './food.mjs';
import { updateAlerts } from './alerts.mjs';
import { pushAll } from './push.mjs';
import { sortPhotos } from './auto-tag.mjs';
import { updateVisitHeadings } from './travel.mjs';
import { rankSits, terrainFor } from './serve.mjs';

const out = process.env.TRAILCAM_OUT || 'spypoint-data';
const quick = process.argv[2] === '--quick';
const failed = process.argv[2] === '--failed' ? process.argv[3] || 'No reason was given.' : null;
const db = openDb(out);
const step = async (name, run) => {
  try { const said = await run(); if (said) console.log(`${name}: ${said}`); }
  catch (err) { console.log(`${name}: ${err.message}`); }
};
try {
  // Also after a failed sync: photos that did arrive are still worth sorting.
  await step('Photos', async () => {
    const r = await sortPhotos(db, { out });
    updateVisitHeadings(db);
    return `${r.looked} looked at${r.failed ? `, ${r.failed} could not be read` : ''}${r.off ? '; automatic tags are off' : `, ${r.changed} visit(s) tagged`}${r.ready ? '' : '; the recognition files are missing, run node get-recognition.mjs'}`;
  });
  if (!failed && !quick) {
    await step('Weather history', async () => { const r = await updateHistory(db); return r.note ?? `${r.days} day(s) updated`; });
    await step('Forecast check', async () => { await updateTrust(db); });
    await step('Property lines', async () => {
      const g = await refreshGround(db, { terrain: a => terrainFor(db, { lat: a.lat, lng: a.lng, radiusM: a.radiusM, spacingM: 10 }) });
      return g && `${g.rings.length} parcel(s)${g.built ? '' : '; buildings and roads not checked'}`;
    });
    await step('Deer food', () => refreshFood(db));
  }
  // Also after a failed sync: the day's tagging is worth keeping either way.
  if (!quick) await step('Backup', async () => {
    const r = await backUp({ out }), places = fact(db, 'backups') ?? {};
    for (const d of r.done) places[d.place] = { at: new Date().toISOString(), photos: d.counts.photos, error: null };
    for (const f of r.failed) places[f.place] = { ...places[f.place], error: f.error };
    // A drive not seen for a month is no longer where the backups go.
    for (const [k, v] of Object.entries(places)) if (r.done.length && !(Date.now() - Date.parse(v.at) < 30 * 86400000)) delete places[k];
    if (Object.keys(places).length) saveFact(db, 'backups', places);
    return [...r.done.map(d => `${d.place} (${d.photos.added} new photo file(s))`), ...r.failed.map(f => `FAILED ${f.place}: ${f.error}`)].join('; ') || 'no backup folder on any drive';
  });
  await step('Alerts', async () => {
    const plan = await fs.readFile(path.join(out, 'plan.json'), 'utf8').then(JSON.parse).catch(() => null);
    const fresh = updateAlerts(db, { plan, rank: rankSits, syncFailed: failed });
    for (const a of fresh) console.log(`ALERT ${a.title} | ${a.body}`);
    const r = await pushAll(db, fresh);
    return r && `${r.sent} sent to your phone${r.failed.length ? `; ${r.failed.length} not sent: ${r.failed[0]}` : ''}`;
  });
} finally { db.close(); }
