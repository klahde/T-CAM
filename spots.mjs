/**
 * spots.mjs — places worth looking at for a stand or a camera.
 *
 * This is the second time the program has done this. The first suggester was
 * taken out (docs/design.md section 14) because it proposed places from the
 * shape of the ground alone, and nothing a camera recorded chose them. What is
 * different here is that order:
 *
 *   - Nothing is suggested until there are 30 days of a camera watching.
 *   - A STAND needs deer evidence: a camera of yours near it, with enough
 *     watched hours and deer on it. No camera near means it is not a stand idea,
 *     it is a camera idea.
 *   - A place must be inside a parcel your own pins stand on, back from its edge,
 *     and clear of mapped buildings and roads. If the parcels could not be read,
 *     nothing is suggested at all.
 *   - It only ever proposes. You add it, or say no and it does not come back.
 *
 * The weights on terrain are a hunter's rules of thumb, not measurements, and are
 * kept below what the cameras can contribute for that reason.
 */

import { activity } from './activity.mjs';
import { camerasFor } from './patterns.mjs';
import { allStands, allMarkers, allFields, allTerrainGrids, distanceM } from './db.mjs';
import { terrainFeatures } from './terrain-features.mjs';
import { huntableFromFacing } from './coverage.mjs';
import { bearing } from './routes.mjs';
import { compassOf } from './evidence.mjs';
import { pointInRings, parcelAt } from './parcels.mjs';
import { groundsFrom, resolveHomeGround } from './grounds.mjs';
import { builtUpNear, distanceToPath, BUILDING_STANDOFF_M, ROAD_STANDOFF_M } from './builtup.mjs';
import { fact, saveFact } from './history.mjs';

export const MIN_DAYS = 30;
/** A camera further off than this says nothing about a place. */
export const EVIDENCE_M = 450;
const EDGE_M = 30;                       // back from the property line
const TOGETHER_M = 60;                   // features this close are one place
const DAY = 86400000;
const yards = m => Math.round(m / 0.9144 / 10) * 10;

const KINDS = {
  saddle: { pts: 15, say: 'a saddle, the low spot where crossing a ridge costs a deer least' },
  scrape: { pts: 12, say: 'a scrape you marked' },
  trail: { pts: 12, say: 'a trail you marked' },
  bench: { pts: 10, say: 'a bench, a level shelf on a slope' },
  rub: { pts: 10, say: 'a rub you marked' },
  edge: { pts: 10, say: 'the edge of a crop field' },
  draw: { pts: 8, say: 'the head of a draw' },
  water: { pts: 6, say: 'water you marked' },
};

/** Days on which at least one camera is known to have been watching. */
export const watchedDays = db =>
  db.prepare("SELECT COUNT(DISTINCT day) n FROM camera_days WHERE state = 'live'").get().n;

const pinsOf = db => [
  ...camerasFor(db).map(c => ({ id: c.id, kind: 'camera', lat: c.lat, lng: c.lng })),
  ...allStands(db).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng))
    .map(s => ({ id: s.id, kind: 'stand', lat: s.lat, lng: s.lng })),
];

/**
 * Look up the property lines, buildings and roads, and keep them.
 *
 * Asked again monthly, or when a pin moves. Only the outline is kept: whose name
 * is on the deed is nobody's business here. `terrain` fetches elevation for a
 * ground that has none yet; it is passed in because the server owns that code.
 */
export async function refreshGround(db, { now = Date.now(), lookup = parcelAt, built = builtUpNear,
  terrain = null } = {}) {
  const pins = pinsOf(db);
  if (!pins.length) return null;
  const pinned = pins.map(p => p.lat.toFixed(4) + ',' + p.lng.toFixed(4)).sort().join(' ');
  const held = fact(db, 'spot-ground');
  if (held && held.pinned === pinned && held.built && !held.missed && now - Date.parse(held.at) < 30 * DAY) return held;

  const rings = [], areas = [];
  let missed = false;
  for (const g of groundsFrom(pins)) {
    const ids = { camera: new Set(g.ids.camera), stand: new Set(g.ids.stand) };
    const mine = pins.filter(p => ids[p.kind].has(p.id));
    const keys = new Set();
    // The lookup takes eight at a time.
    for (let i = 0; i < mine.length; i += 8) {
      const r = await resolveHomeGround({ lookup, stands: mine.slice(i, i + 8) });
      missed ||= r.sawFailure;
      for (const p of r.home) {
        const key = JSON.stringify(p.rings?.[0]?.[0] ?? null);
        if (!p.rings || keys.has(key)) continue;
        keys.add(key);
        rings.push(p.rings);
      }
    }
    const lats = mine.map(p => p.lat), lngs = mine.map(p => p.lng);
    const mid = { lat: (Math.min(...lats) + Math.max(...lats)) / 2, lng: (Math.min(...lngs) + Math.max(...lngs)) / 2 };
    areas.push({ ...mid, radiusM: Math.min(1500, Math.max(400, ...mine.map(p => distanceM(mid.lat, mid.lng, p.lat, p.lng) + 300))) });
  }
  // Half an answer would call the other half "not yours". Keep the old one.
  if (missed && held?.rings?.length) return held;

  let found = { buildings: [], roads: [] };
  try {
    for (const a of areas) {
      // Rounded to about a hundred yards: enough to ask, less than where a camera is.
      const b = await built(Math.round(a.lat * 1000) / 1000, Math.round(a.lng * 1000) / 1000, a.radiusM + 400);
      found.buildings.push(...b.buildings); found.roads.push(...b.roads);
    }
  } catch { found = null; }
  if (terrain) for (const a of areas) { try { await terrain(a); } catch { /* field edges and sign still work */ } }

  const out = { pinned, at: new Date(now).toISOString(), missed, rings, built: found };
  if (rings.length) saveFact(db, 'spot-ground', out);
  return out;
}

const toEdge = (p, rings) => Math.min(...rings.map(ring =>
  distanceToPath(p, ring.map(([lng, lat]) => ({ lat, lng }))) ?? Infinity));

/** Why a place is ruled out, or null when it is not. */
export function ruledOut(p, ground) {
  const home = ground.rings.find(rings => pointInRings(rings, p.lng, p.lat));
  if (!home) return 'not your ground';
  // Two of your own parcels side by side share a line that is not an edge.
  const others = ground.rings.filter(r => r !== home);
  if (toEdge(p, home) < EDGE_M && !others.some(r => toEdge(p, r) < EDGE_M)) return 'too near the line';
  for (const b of ground.built?.buildings ?? []) if (distanceToPath(p, b.path) <= BUILDING_STANDOFF_M) return 'building';
  for (const r of ground.built?.roads ?? []) if (distanceToPath(p, r.path) <= ROAD_STANDOFF_M) return 'road';
  return null;
}

const shapes = new Map();               // the ground does not move, and the maths is slow
function features(db) {
  const out = [];
  for (const g of allTerrainGrids(db)) {
    const key = [g.id, g.fetchedAt, g.west, g.south].join('|');
    if (!shapes.has(key)) {
      const t = terrainFeatures(g);
      shapes.set(key, [...t.saddles, ...t.benches,
        ...t.drainages.filter(d => d.dropFt >= 6).map(d => ({ kind: 'draw', lng: d.path[0][0], lat: d.path[0][1] }))]
        .map(f => ({ kind: f.kind, lat: f.lat, lng: f.lng })));
    }
    out.push(...shapes.get(key));
  }
  for (const m of allMarkers(db)) if (KINDS[m.kind] && m.kind !== 'edge') out.push({ kind: m.kind, lat: m.lat, lng: m.lng });
  for (const f of allFields(db)) {
    const ring = (f.points ?? []).map(([lng, lat]) => ({ lat, lng }));
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length], long = distanceM(a.lat, a.lng, b.lat, b.lng);
      const n = Math.max(1, Math.round(long / 60));
      for (let k = 0; k < n; k++) out.push({ kind: 'edge', lat: a.lat + (b.lat - a.lat) * k / n, lng: a.lng + (b.lng - a.lng) * k / n });
    });
  }
  return out.filter(f => Number.isFinite(f.lat) && Number.isFinite(f.lng));
}

/** The share of fall days whose main wind suits a stand facing this way. */
export function fallWindShare(db, deg) {
  const ok = new Set(huntableFromFacing(deg));
  const days = db.prepare(`SELECT wind_dir w FROM history_days
    WHERE substr(day, 6, 2) IN ('09', '10', '11') AND wind_dir IS NOT NULL`).all();
  return days.length >= 60 ? days.filter(d => ok.has(compassOf(d.w))).length / days.length : null;
}

export function suggestSpots(db, { now = Date.now() } = {}) {
  const watched = watchedDays(db);
  const base = { watched, need: MIN_DAYS, stands: [], cameras: [], move: null, notes: [] };
  if (watched < MIN_DAYS) return { ...base, status: 'waiting' };
  const ground = fact(db, 'spot-ground');
  if (!ground?.rings?.length) return { ...base, status: 'no-ground' };

  const cams = camerasFor(db), stands = allStands(db).filter(s => Number.isFinite(s.lat) && Number.isFinite(s.lng));
  const beds = allMarkers(db).filter(m => m.kind === 'bed');
  const ask = conditions => new Map(activity(db, { who: 'deer', source: 'yours', range: 'all', conditions, now })
    .cameras.map(c => [c.id, c]));
  const all = ask([]), light = ask(['light:dawn', 'light:day', 'light:dusk']);
  // Deer you could have shot at, where there are any. A camera that is busy only
  // at night is a poor reason to sit there.
  const anyLight = [...light.values()].some(c => c.rate > 0);
  const seen = cams.map(c => ({ ...c, rate: (anyLight ? light : all).get(c.id).rate })).filter(c => c.rate !== null);
  const best = Math.max(0, ...seen.map(c => c.rate));
  const no = db.prepare('SELECT key FROM spot_answers').all().map(r => r.key.split(/[:,]/))
    .map(([type, a, o]) => ({ type, lat: Number(a), lng: Number(o) }));
  const answered = (type, p) => no.some(n => n.type === type && distanceM(p.lat, p.lng, n.lat, n.lng) < TOGETHER_M);
  const keyOf = (type, p) => `${type}:${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;

  const places = features(db);
  const out = { stands: [], cameras: [] };
  let dropped = 0;
  for (const p of places) {
    const why = ruledOut(p, ground);
    if (why) { if (why === 'building' || why === 'road') dropped++; continue; }
    if (beds.some(b => distanceM(p.lat, p.lng, b.lat, b.lng) < 100)) continue;       // never on top of where they sleep
    const kinds = [...new Set(places.filter(q => distanceM(p.lat, p.lng, q.lat, q.lng) <= TOGETHER_M).map(q => q.kind))]
      .sort((a, b) => KINDS[b].pts - KINDS[a].pts).slice(0, 3);
    const shape = kinds.reduce((n, k, i) => n + KINDS[k].pts / (i + 1), 0), reasons = kinds.map(k => KINDS[k].say);
    const off = cams.map(c => distanceM(p.lat, p.lng, c.lat, c.lng)).sort((a, b) => a - b)[0] ?? null;
    const busy = seen.filter(c => c.rate > 0).map(c => ({ c, m: distanceM(p.lat, p.lng, c.lat, c.lng) }));

    const proof = busy.filter(x => x.m <= EVIDENCE_M)
      .map(x => ({ ...x, pts: 40 * (x.c.rate / best) * (1 - x.m / 600) })).sort((a, b) => b.pts - a.pts)[0];
    if (proof && !answered('stand', p) && !stands.some(s => distanceM(p.lat, p.lng, s.lat, s.lng) < 100)) {
      const facing = proof.m >= 40 ? Math.round(bearing(p.lat, p.lng, proof.c.lat, proof.c.lng)) % 360 : null;
      const share = facing === null ? null : fallWindShare(db, facing);
      out.stands.push({ key: keyOf('stand', p), type: 'stand', lat: p.lat, lng: p.lng, facing,
        facingName: facing === null ? null : compassOf(facing), windShare: share,
        winds: facing === null ? [] : huntableFromFacing(facing),
        score: shape + proof.pts + (share === null ? 0 : 15 * share),
        reasons: [`${yards(proof.m)} yards from ${proof.c.name}, which gets ${proof.c.rate.toFixed(1)} deer visits per 100 ${anyLight ? 'daylight ' : ''}hours`, ...reasons],
        unknown: anyLight ? null : 'Every deer so far came in the dark, so this says where they go, not when you would see one.' });
    }
    if (off !== null && off >= 200 && !answered('camera', p)) {
      const pull = busy.filter(x => x.m <= 600).sort((a, b) => b.c.rate - a.c.rate)[0];
      out.cameras.push({ key: keyOf('camera', p), type: 'camera', lat: p.lat, lng: p.lng,
        score: shape + (pull ? 10 * pull.c.rate / best : 0),
        reasons: [...reasons, `no camera within ${yards(off)} yards, so nothing is known here yet`,
          ...(pull ? [`${pull.c.name}, ${yards(pull.m)} yards off, is getting deer`] : [])], unknown: null });
    }
  }
  const spread = (list, gap) => {
    const keep = [];
    for (const s of list.sort((a, b) => b.score - a.score)) {
      if (keep.length < 3 && keep.every(k => distanceM(k.lat, k.lng, s.lat, s.lng) >= gap)) keep.push(s);
    }
    return keep;
  };
  // A camera that has watched for weeks and seen next to nothing has answered its
  // question, and is the one to move. Judged on every hour, not only daylight.
  const rows = [...all.values()].filter(c => c.rate !== null && c.hours >= 300).sort((a, b) => a.rate - b.rate);
  const top = Math.max(0, ...rows.map(c => c.rate));
  const move = rows.length > 1 && top > 0 && rows[0].rate <= top * 0.25
    ? { id: rows[0].id, name: rows[0].name, visits: rows[0].countedVisits, hours: rows[0].hours } : null;

  const notes = [];
  if (!best) notes.push('No deer you have tagged on a watched day yet, so there is nothing to base a stand on.');
  if (!ground.built) notes.push('Buildings and roads could not be checked. Look at the satellite picture before walking to any of these.');
  else if (!ground.built.buildings.length) notes.push('No buildings are mapped here, which usually means nobody has drawn them, so check the satellite picture.');
  if (dropped) notes.push(`${dropped} place${dropped === 1 ? ' was' : 's were'} left out for being close to a building or a road.`);
  if (ground.missed) notes.push('Some of your property lines could not be read, so part of your ground may be missing.');
  if (!places.length) notes.push('No terrain, fields or sign to work from yet. Press Terrain on the map, or mark what you find.');
  // One place, one idea: where a stand is suggested, a camera is not as well.
  const sits = spread(out.stands, 150);
  const eyes = spread(out.cameras.filter(c => !sits.some(s => distanceM(s.lat, s.lng, c.lat, c.lng) < 60)), 200);
  return { ...base, status: 'ready', stands: sits, cameras: eyes, move, notes };
}
