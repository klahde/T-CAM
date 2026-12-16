/**
 * daily.mjs — what happens after each sync, once the photos and forecast are in.
 *
 *   node daily.mjs                    weather history, property lines, alerts
 *   node daily.mjs --failed "why"     the sync did not finish; say so in the app
 *
 * Each part stands alone: a weather archive having a bad day must not cost you
 * the day's recommendation. New alerts are printed one to a line, as "ALERT
 * title | body", which the sync script turns into a Windows notification.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { openDb } from './db.mjs';
import { updateHistory, updateTrust } from './history.mjs';
import { refreshGround } from './spots.mjs';
import { updateAlerts } from './alerts.mjs';
import { rankSits, terrainFor } from './serve.mjs';

const out = process.env.TRAILCAM_OUT || 'spypoint-data';
const failed = process.argv[2] === '--failed' ? process.argv[3] || 'No reason was given.' : null;
const db = openDb(out);
const step = async (name, run) => {
  try { const said = await run(); if (said) console.log(`${name}: ${said}`); }
  catch (err) { console.log(`${name}: ${err.message}`); }
};
try {
  if (!failed) {
    await step('Weather history', async () => { const r = await updateHistory(db); return r.note ?? `${r.days} day(s) updated`; });
    await step('Forecast check', async () => { await updateTrust(db); });
    await step('Property lines', async () => {
      const g = await refreshGround(db, { terrain: a => terrainFor(db, { lat: a.lat, lng: a.lng, radiusM: a.radiusM, spacingM: 10 }) });
      return g && `${g.rings.length} parcel(s)${g.built ? '' : '; buildings and roads not checked'}`;
    });
  }
  await step('Alerts', async () => {
    const plan = await fs.readFile(path.join(out, 'plan.json'), 'utf8').then(JSON.parse).catch(() => null);
    for (const a of updateAlerts(db, { plan, rank: rankSits, syncFailed: failed })) console.log(`ALERT ${a.title} | ${a.body}`);
  });
} finally { db.close(); }
