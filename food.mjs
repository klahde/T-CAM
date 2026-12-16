/**
 * food.mjs — what there is for a deer to eat, on your ground and around it.
 *
 * Two free federal maps, asked about the property and half a mile round it:
 *
 *   USDA Cropland Data Layer: what each 10 m square grew, every year. It is read
 *   from satellite pictures, so corn and soybeans are told apart well and hay,
 *   alfalfa and pasture poorly. Where you have outlined a field yourself, your
 *   word is used and the satellite's is not.
 *
 *   USFS BIGMAP: how much of each kind of tree stands on each 30 m square, worked
 *   out from satellite pictures and thousands of measured plots, as of 2018. It
 *   is right about a woods and can be wrong about a tree, so it is only ever
 *   shown as a share of the woods.
 *
 * Neither sees an acorn, an apple tree in a fence row, a shrub under the canopy,
 * or whether a crop is still standing. Nothing here changes how a sit or a stand
 * is scored. Sources for what deer eat, and when: docs/deer-evidence.md, section 8.
 */

import { deflateSync, inflateSync } from 'node:zlib';
import { toAlbers } from './cropscan.mjs';
import { fact, saveFact } from './history.mjs';
import { allFields, allStands } from './db.mjs';
import { octantOf } from './patterns.mjs';
import { pngFrom } from './offline.mjs';

const CDL = 'https://pdi.scinet.usda.gov/image/rest/services/CDL_WM/ImageServer';
const TREES = 'https://imagery.geoplatform.gov/iipp/rest/services/Vegetation/USFS_FIA_BIGMAP_AboveGroundBiomass/ImageServer';
const AGENT = 'trailcam (personal hunting tool; github.com/KS-Three/TrailCam)';
const FACT = 'food', DAY = 86400000, MARGIN = 800, CELL = 10, TREE = 30;
const ACRE = 4046.86, PATCH = 0.5;

/** By the Forest Service's species number. `food` is what the tree gives a deer. */
export const SPECIES = [
  [802, 'White oak', 'acorn'], [823, 'Bur oak', 'acorn'], [804, 'Swamp white oak', 'acorn'], [833, 'Red oak', 'acorn'],
  [837, 'Black oak', 'acorn'], [809, 'Northern pin oak', 'acorn'],
  [746, 'Quaking aspen', 'aspen'], [743, 'Bigtooth aspen', 'aspen'], [741, 'Balsam poplar', null],
  [316, 'Red maple', 'twigs'], [241, 'White cedar', 'cedar'], [762, 'Black cherry', 'fruit'], [763, 'Chokecherry', 'fruit'],
  [318, 'Sugar maple', null], [313, 'Boxelder', null], [951, 'Basswood', null], [375, 'Paper birch', null], [371, 'Yellow birch', null],
  [972, 'American elm', null], [975, 'Slippery elm', null], [544, 'Green ash', null], [543, 'Black ash', null], [541, 'White ash', null],
  [701, 'Ironwood', null], [402, 'Bitternut hickory', null], [407, 'Shagbark hickory', null], [261, 'Hemlock', null],
  [129, 'White pine', null], [125, 'Red pine', null], [105, 'Jack pine', null], [71, 'Tamarack', null],
  [94, 'White spruce', null], [95, 'Black spruce', null], [12, 'Balsam fir', null],
].map(([code, name, food]) => ({ code, name, food }));
export const GIVES = {
  acorn: 'Acorns in fall, and into winter in a good year', aspen: 'Young shoots in summer, twigs in winter',
  twigs: 'Twigs and buds in winter', cedar: 'The winter browse deer like best', fruit: 'Cherries in late summer',
};

/** What a square can be, in the order the map numbers them. `patch` is what a nearest one is looked for. */
export const KINDS = [
  { key: 'none', label: 'Nothing to speak of' },
  { key: 'corn', label: 'Corn', color: [242, 193, 46], patch: true },
  { key: 'soybeans', label: 'Soybeans', color: [60, 170, 60], patch: true },
  { key: 'alfalfa', label: 'Alfalfa or clover', color: [160, 95, 215], patch: true },
  { key: 'grass', label: 'Hay or pasture', color: [205, 228, 160], patch: true },
  { key: 'other', label: 'Other crops', color: [190, 140, 100], patch: true },
  { key: 'acorn', label: 'Woods with plenty of oak', color: [226, 90, 30], patch: true },
  { key: 'aspen', label: 'Woods, mostly aspen', color: [40, 190, 205], patch: true },
  { key: 'woods', label: 'Other woods', color: [25, 85, 55] },
  { key: 'wet', label: 'Marsh or brush', color: [95, 130, 190] },
];
const K = Object.fromEntries(KINDS.map((k, i) => [k.key, i]));
/** The crops you can pick for a field, and which of the above each is. */
const MINE = { corn: 'corn', soybeans: 'soybeans', alfalfa: 'alfalfa', clover: 'alfalfa', pasture: 'grass', other: 'other' };

export function kindOfClass(name) {
  const c = String(name ?? '').toLowerCase();
  if (!c || /develop|open water|background|barren|fallow|idle|ice/.test(c)) return K.none;
  if (/forest|woody wetland|christmas/.test(c)) return K.woods;
  if (/herbaceous wetland|shrub/.test(c)) return K.wet;
  // Before corn and beans: a double crop is named for both, and this year's is the second.
  const last = c.startsWith('dbl crop') ? c.split('/').at(-1) : c;
  if (/corn/.test(last)) return K.corn;
  if (/soybean/.test(last)) return K.soybeans;
  if (/alfalfa/.test(last) && !/non alfalfa/.test(last)) return K.alfalfa;
  if (/clover/.test(last)) return K.alfalfa;
  if (/grass|pasture|hay|sod/.test(last)) return K.grass;
  return K.other;
}

const inRing = (r, x, y) => {
  let on = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = r[i], [c, d] = r[j];
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) on = !on;
  }
  return on;
};
// A hole in a parcel is ground inside an even number of its rings.
const inParcel = (rings, x, y) => rings.reduce((on, r) => on !== inRing(r, x, y), false);
const flat = ring => ring.map(([lng, lat]) => { const a = toAlbers(lat, lng); return [a.x, a.y]; });

/** A box round each piece of ground, joined where they overlap, on the tree map's 30 m steps. */
export function boxesFor(parcels) {
  const boxes = parcels.map(rings => {
    const p = rings.flat(), xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    const down = v => Math.floor(v / TREE) * TREE, up = v => Math.ceil(v / TREE) * TREE;
    return [down(Math.min(...xs) - MARGIN), down(Math.min(...ys) - MARGIN), up(Math.max(...xs) + MARGIN), up(Math.max(...ys) + MARGIN)];
  });
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const [a, b] = [boxes[i], boxes[j]];
      if (a[0] > b[2] || b[0] > a[2] || a[1] > b[3] || b[1] > a[3]) continue;
      boxes[i] = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
      boxes.splice(j, 1); i = -1; break;
    }
  }
  return boxes;
}

/** An uncompressed, one-band TIFF, which is all that is asked for. Anything else is refused. */
export function readTiff(b) {
  const le = b[0] === 0x49, u16 = o => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = o => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
  if (b.length < 8 || u16(2) !== 42) throw new Error('the map service did not send a picture');
  const t = {}, at = u32(4);
  for (let i = 0; i < u16(at); i++) {
    const e = at + 2 + i * 12, type = u16(e + 2), n = u32(e + 4), size = { 3: 2, 4: 4 }[type];
    if (!size || n > 1e5) continue;
    const from = n * size > 4 ? u32(e + 8) : e + 8;
    t[u16(e)] = Array.from({ length: n }, (_, j) => (type === 3 ? u16(from + j * 2) : u32(from + j * 4)));
  }
  const w = t[256]?.[0], h = t[257]?.[0], bits = t[258]?.[0], float = t[339]?.[0] === 3;
  if (!w || !h || (t[259]?.[0] ?? 1) !== 1 || !((bits === 8 && !float) || (bits === 32 && float))) throw new Error('the map service sent a kind of picture this cannot read');
  const tw = t[322]?.[0] ?? w, th = t[323]?.[0] ?? t[278]?.[0] ?? h, starts = t[324] ?? t[273], across = Math.ceil(w / tw), px = bits / 8;
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = starts[Math.floor(y / th) * across + Math.floor(x / tw)] + ((y % th) * tw + x % tw) * px;
      out[y * w + x] = px === 1 ? b[o] : le ? b.readFloatLE(o) : b.readFloatBE(o);
    }
  }
  return { w, h, data: out };
}

async function ask(fetchImpl, url, query, as) {
  // Both stall now and then and answer at once when asked again.
  for (let go = 0; ; go++) {
    try {
      const r = await fetchImpl(url + '?' + new URLSearchParams(query), { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error(`the map service answered HTTP ${r.status}`);
      return as === 'json' ? await r.json() : Buffer.from(await r.arrayBuffer());
    } catch (err) { if (go === 2) throw err; }
  }
}
async function picture(fetchImpl, service, box, cell, rule, extra) {
  const w = Math.round((box[2] - box[0]) / cell), h = Math.round((box[3] - box[1]) / cell);
  const got = readTiff(await ask(fetchImpl, service + '/exportImage', { bbox: box.join(','), bboxSR: 5070, imageSR: 5070, size: `${w},${h}`, format: 'tiff',
    interpolation: 'RSP_NearestNeighbor', compression: 'None', renderingRule: JSON.stringify({ rasterFunction: rule }), f: 'image', ...extra }));
  if (got.w !== w || got.h !== h) throw new Error('the map service sent the wrong size of picture');
  return got.data;
}
const pack = a => deflateSync(Buffer.from(a.buffer, a.byteOffset, a.byteLength)).toString('base64');
const unpack = (s, T) => { const b = inflateSync(Buffer.from(s, 'base64')); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };

/**
 * Fetch what is missing or old. Trees once for a piece of ground, since that map
 * is not remade; crops monthly, which is how the next season's turns up. The tree
 * service is slow, so what has arrived is kept and the next sync asks for the rest;
 * until then the woods are simply woods.
 */
export async function refreshFood(db, { fetchImpl = fetch, now = Date.now() } = {}) {
  const parcels = (fact(db, 'spot-ground')?.rings ?? []).map(rings => rings.map(flat));
  if (!parcels.length) return null;
  const held = fact(db, FACT), boxes = boxesFor(parcels), same = held && JSON.stringify(held.areas.map(a => a.box)) === JSON.stringify(boxes);
  const fresh = same && now - Date.parse(held.at) < 30 * DAY;
  if (fresh && held.treesDone) return null;

  let areas = held?.areas;
  if (!fresh) {
    const table = await ask(fetchImpl, CDL + '/rasterAttributeTable', { f: 'json' }, 'json');
    const names = {};
    for (const { attributes: a } of table.features ?? []) names[a.Value ?? a.VALUE] = a.Class_Names ?? a.Class_Name ?? a.CLASS_NAME;
    if (!Object.values(names).includes('Corn')) throw new Error('the crop map did not say what its numbers mean');
    areas = [];
    const newest = new Date(now).getUTCFullYear() - 1;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i], area = { box, crops: {}, trees: same ? held.areas[i].trees : {} };
      for (let y = newest; y > newest - 4 && Object.keys(area.crops).length < 3; y--) {
        const codes = await picture(fetchImpl, CDL, box, CELL, 'None', { pixelType: 'U8', mosaicRule: JSON.stringify({ where: `Year=${y}` }) });
        // A season not out yet is a blank picture, not an error.
        if (codes.some(v => v > 0)) area.crops[y] = pack(Uint8Array.from(codes, v => kindOfClass(names[v])));
      }
      if (!Object.keys(area.crops).length) throw new Error('the crop map was blank here');
      areas.push(area);
    }
  }
  const save = treesDone => saveFact(db, FACT, { at: fresh ? held.at : new Date(now).toISOString(), treesDone, areas });
  if (!(same && held.treesDone)) {
    save(false);
    const rules = (await ask(fetchImpl, TREES, { f: 'json' }, 'json')).rasterFunctionInfos.map(r => r.name);
    for (const area of areas) {
      for (const code of [0, ...SPECIES.map(s => s.code)]) {
        if (area.trees[code]) continue;
        const rule = rules.find(r => r.startsWith(`SPCD_${String(code).padStart(4, '0')}_`));
        if (!rule) { if (code) continue; throw new Error('the tree map has no total'); }
        const tons = await picture(fetchImpl, TREES, area.box, TREE, rule, { pixelType: 'F32' });
        // Hundredths of a ton an acre. A missing square comes back as a huge negative.
        area.trees[code] = pack(Uint16Array.from(tons, v => (v > 0 && v < 600 ? Math.round(v * 100) : 0)));
        save(false);
      }
    }
  }
  save(true);
  return `crops to ${Math.max(...areas.flatMap(a => Object.keys(a.crops).map(Number)))}, ${Object.keys(areas[0].trees).length - 1} kinds of tree`;
}

/** The held maps as one grid of kinds per area, with your own fields laid over the satellite's guess. */
export function foodGrid(db) {
  const held = fact(db, FACT);
  if (!held) return null;
  const parcels = (fact(db, 'spot-ground')?.rings ?? []).map(rings => rings.map(flat));
  const fields = allFields(db).map(f => ({ crop: K[MINE[f.crop] ?? 'other'], ring: flat(f.points) }));
  const food = Object.fromEntries(SPECIES.map(s => [s.code, s.food]));
  const areas = held.areas.map(a => {
    const w = (a.box[2] - a.box[0]) / CELL, h = (a.box[3] - a.box[1]) / CELL, tw = (a.box[2] - a.box[0]) / TREE, step = TREE / CELL;
    const year = Math.max(...Object.keys(a.crops).map(Number)), kinds = unpack(a.crops[year], Uint8Array);
    const trees = Object.fromEntries(Object.entries(held.treesDone ? a.trees : { 0: pack(new Uint16Array(tw * h / step)) }).map(([c, s]) => [c, unpack(s, Uint16Array)]));
    const sum = what => { const t = new Uint32Array(trees[0].length); for (const c in trees) if (food[c] === what) trees[c].forEach((v, i) => { t[i] += v; }); return t; };
    const oak = sum('acorn'), aspen = sum('aspen'), mine = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x, ax = a.box[0] + (x + 0.5) * CELL, ay = a.box[3] - (y + 0.5) * CELL, t = Math.floor(y / step) * tw + Math.floor(x / step);
        if (parcels.some(p => inParcel(p, ax, ay))) mine[i] = 1;
        const own = fields.find(f => inRing(f.ring, ax, ay));
        if (own) kinds[i] = own.crop;
        // At least two tons an acre: a share of next to nothing is not a woods.
        else if (kinds[i] === K.woods && trees[0][t] >= 200) {
          if (oak[t] >= 0.3 * trees[0][t]) kinds[i] = K.acorn;
          else if (aspen[t] >= 0.4 * trees[0][t]) kinds[i] = K.aspen;
        }
      }
    }
    return { box: a.box, w, h, tw, year, kinds, mine, trees };
  });
  return { at: held.at, areas };
}

/** Patches of at least half an acre, so a stray square of "corn" in a yard is not a field. */
function patches({ kinds, w, h }) {
  const size = new Uint32Array(w * h), seen = new Uint8Array(w * h);
  for (let s = 0; s < kinds.length; s++) {
    if (seen[s] || !KINDS[kinds[s]].patch) continue;
    const list = [s]; seen[s] = 1;
    for (let n = 0; n < list.length; n++) {
      const i = list[n], x = i % w, beside = [];
      if (x > 0) beside.push(i - 1);
      if (x < w - 1) beside.push(i + 1);
      if (i >= w) beside.push(i - w);
      if (i < w * (h - 1)) beside.push(i + w);
      for (const j of beside) if (!seen[j] && kinds[j] === kinds[s]) { seen[j] = 1; list.push(j); }
    }
    for (const i of list) size[i] = list.length;
  }
  return size;
}

/** The nearest patch of each food to a place, within reach. */
function nearest(g, size, lat, lng, reach) {
  const p = toAlbers(lat, lng), best = {}, need = PATCH * ACRE / CELL ** 2;
  const cx = (p.x - g.box[0]) / CELL, cy = (g.box[3] - p.y) / CELL, r = Math.ceil(reach / CELL);
  if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h) return null;
  for (let y = Math.max(0, Math.floor(cy) - r); y <= Math.min(g.h - 1, Math.floor(cy) + r); y++) {
    for (let x = Math.max(0, Math.floor(cx) - r); x <= Math.min(g.w - 1, Math.floor(cx) + r); x++) {
      const i = y * g.w + x, k = g.kinds[i];
      if (size[i] < need) continue;
      const dx = (x + 0.5 - cx) * CELL, dy = (cy - y - 0.5) * CELL, m = Math.hypot(dx, dy);
      if (m <= reach && (!best[k] || m < best[k].metres)) best[k] = { metres: m, deg: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
    }
  }
  return Object.entries(best).map(([k, b]) => ({ key: KINDS[k].key, label: KINDS[k].label, yards: b.metres < CELL ? 0 : Math.round(b.metres * 1.09361 / 10) * 10, toward: octantOf(b.deg) }))
    .sort((a, b) => a.yards - b.yards);
}

/** What deer lean on by month, and which of the kinds above that is. Sources in docs/deer-evidence.md, section 8. */
export function seasonOf(month) {
  if (month === 12 || month <= 3) return { name: 'Winter', foods: ['corn', 'soybeans', 'acorn', 'aspen'], trees: ['cedar', 'twigs', 'aspen', 'acorn'],
    says: 'Twigs and buds are most of what a deer finds now. Where the snow is shallow they also dig for spilled corn, beans and leftover acorns.' };
  if (month <= 5) return { name: 'Spring', foods: ['grass', 'alfalfa'], trees: [],
    says: 'New green growth is nearly all they eat. Open ground greens up before the woods do, so hay, pasture and alfalfa come first.' };
  if (month <= 8) return { name: 'Summer', foods: ['soybeans', 'alfalfa', 'aspen'], trees: ['aspen', 'fruit'],
    says: 'Leaves: beans, alfalfa, young aspen shoots and whatever is growing low in the woods.' };
  return { name: 'Fall', foods: ['acorn', 'corn', 'soybeans', 'alfalfa'], trees: ['acorn'],
    says: 'Acorns first. In a good acorn year deer leave the field edges for the oaks. In a poor one the crops matter more.' };
}

export function foodReport(db, { now = Date.now() } = {}) {
  const g = foodGrid(db);
  if (!g) return { status: fact(db, 'spot-ground')?.rings?.length ? 'waiting' : 'no-ground' };
  const count = [new Float64Array(KINDS.length), new Float64Array(KINDS.length)], wood = [{}, {}], near = [];
  let mineAll = 0;
  for (const a of g.areas) {
    const size = patches(a), step = TREE / CELL;
    a.kinds.forEach((k, i) => { count[a.mine[i]][k] += CELL ** 2 / ACRE; mineAll += a.mine[i]; });
    const th = a.trees[0].length / a.tw;
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < a.tw; x++) {
        const at = a.mine[(y * step + 1) * a.w + x * step + 1], i = y * a.tw + x;
        for (const c in a.trees) wood[at][c] = (wood[at][c] ?? 0) + a.trees[c][i];
      }
    }
    for (const s of allStands(db)) { const n = nearest(a, size, s.lat, s.lng, 400); if (n && !near.some(x => x.id === s.id)) near.push({ id: s.id, name: s.name, foods: n }); }
  }
  const round = n => (n < 10 ? Math.round(n * 2) / 2 : Math.round(n));
  const total = t => wood[0][t] + wood[1][t];
  // Under an acre that you did not outline is the neighbour's crop lapping over the line.
  const own = new Set(allFields(db).map(f => MINE[f.crop] ?? 'other'));
  const month = Number(new Date(now).toLocaleDateString('en-US', { timeZone: 'America/Chicago', month: 'numeric' }));
  return {
    status: 'ready', year: Math.max(...g.areas.map(a => a.year)), season: seasonOf(month), acres: Math.round(mineAll * CELL ** 2 / ACRE),
    fields: allFields(db).length,
    land: KINDS.map((k, i) => ({ key: k.key, label: k.label, color: k.color, mine: count[1][i] < 1 && !own.has(k.key) ? 0 : round(count[1][i]), around: round(count[0][i]) }))
      .filter(k => k.key !== 'none' && (k.mine >= PATCH || k.around >= PATCH)),
    trees: SPECIES.map(s => ({ name: s.name, food: s.food, gives: GIVES[s.food] ?? null,
      mine: wood[1][0] ? (wood[1][s.code] ?? 0) / wood[1][0] : null, around: wood[0][0] ? (wood[0][s.code] ?? 0) / wood[0][0] : null }))
      .filter(s => total(0) && ((s.mine ?? 0) >= 0.03 || (s.around ?? 0) >= 0.03)).sort((a, b) => (b.mine ?? 0) - (a.mine ?? 0)),
    stands: near,
    map: g.areas.map((a, i) => ({ url: `/api/food/${i}.png?v=${Date.parse(g.at)}`, ...boundsOf(a) })),
  };
}

// The box is square to the crop map, not to north, so the picture covers all four corners.
function boundsOf(a) {
  a.corners ??= [[0, 1], [0, 3], [2, 1], [2, 3]].map(([i, j]) => fromAlbers(a.box[i], a.box[j]));
  const lats = a.corners.map(c => c.lat), lngs = a.corners.map(c => c.lng);
  return { south: Math.min(...lats), north: Math.max(...lats), west: Math.min(...lngs), east: Math.max(...lngs) };
}
/** The other way round by closing in on it. Only ever used for a corner. */
export function fromAlbers(x, y) {
  let lat = 44, lng = -90;
  for (let i = 0; i < 30; i++) {
    const p = toAlbers(lat, lng), e = 1e-5, dLat = toAlbers(lat + e, lng), dLng = toAlbers(lat, lng + e);
    const a = (dLng.x - p.x) / e, b = (dLat.x - p.x) / e, c = (dLng.y - p.y) / e, d = (dLat.y - p.y) / e, q = a * d - b * c, X = x - p.x, Y = y - p.y;
    lng += (d * X - b * Y) / q; lat += (a * Y - c * X) / q;
  }
  return { lat, lng };
}

/** One area as a picture that lies flat on the map, about a pixel to every 5 m. */
export function foodPng(db, index) {
  const a = foodGrid(db)?.areas[index];
  if (!a) return null;
  const b = boundsOf(a), W = a.w * 2, my = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360)), top = my(b.north), low = my(b.south);
  const H = Math.round(W * (top - low) / ((b.east - b.west) * Math.PI / 180)), px = Buffer.alloc(H * (W * 4 + 1));
  for (let y = 0; y < H; y++) {
    const lat = (Math.atan(Math.exp(top - (y + 0.5) / H * (top - low))) - Math.PI / 4) * 360 / Math.PI;
    for (let x = 0; x < W; x++) {
      const p = toAlbers(lat, b.west + (x + 0.5) / W * (b.east - b.west)), c = Math.floor((p.x - a.box[0]) / CELL), r = Math.floor((a.box[3] - p.y) / CELL);
      const k = c >= 0 && r >= 0 && c < a.w && r < a.h ? KINDS[a.kinds[r * a.w + c]] : null;
      if (k?.color) { const o = y * (W * 4 + 1) + 1 + x * 4; px.set(k.color, o); px[o + 3] = 165; }
    }
  }
  return pngFrom(W, H, px, 6);
}
