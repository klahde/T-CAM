/**
 * sort-photos.mjs — look at new photos and tag them.
 *
 *   node sort-photos.mjs
 *
 * On its own because looking takes about a third of a second a photo, and the app
 * has to keep answering while it happens. The daily run does the same thing.
 */
import { openDb } from './db.mjs';
import { sortPhotos } from './auto-tag.mjs';
import { updateVisitHeadings } from './travel.mjs';

const db = openDb(process.env.TRAILCAM_OUT || 'spypoint-data');
try {
  const r = await sortPhotos(db, { out: process.env.TRAILCAM_OUT || 'spypoint-data' });
  if (r.looked) updateVisitHeadings(db);
  console.log(`Looked at ${r.looked} photo(s), tagged ${r.tagged} visit(s)${r.ready ? '' : '. The recognition files are missing: run node get-recognition.mjs'}`);
} finally { db.close(); }
process.exit();
