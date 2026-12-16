/**
 * recognize.mjs — look at each photo once, on this computer, and remember what was in it.
 *
 * Two models, fetched by get-recognition.mjs. MegaDetector says where the animals
 * are. SigLIP 2 turns each one, cut out and made larger, into a list of numbers
 * that auto-tag.mjs compares with the animals you tagged. This file decides
 * nothing: it only looks. Without the models the app still runs, and auto-tag.mjs
 * goes by the camera's own words.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import { decodeJpeg } from './jpeg.mjs';
import { HOME, missing } from './get-recognition.mjs';
import { HASH_W, HASH_H, dhashHex } from './phash.mjs';
import { setPhotoPhash } from './db.mjs';

/** Changed when what is stored would come out differently, so every photo is looked at again. */
export const LOOK = 'mdv6-c/siglip2-b16-int8/2';
/** Surer than this and it is an animal worth reading. */
export const SURE = 0.4;

/** One part of a picture at a new size, as the rows of red, then green, then blue. Outside it, the edge is repeated. */
export function resize({ w, h, data }, [x0, y0, x1, y1], W, H, scale = v => v / 255) {
  const out = new Float32Array(3 * W * H), sx = (x1 - x0) / W, sy = (y1 - y0) / H, nx = Math.max(1, Math.ceil(sx)), ny = Math.max(1, Math.ceil(sy));
  const at = (x, y, c) => data[(Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 3 + c];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const sum = [0, 0, 0];
    for (let a = 0; a < ny; a++) for (let b = 0; b < nx; b++) {
      const fx = x0 + (x + (b + 0.5) / nx) * sx - 0.5, fy = y0 + (y + (a + 0.5) / ny) * sy - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), dx = fx - ix, dy = fy - iy;
      for (let c = 0; c < 3; c++) sum[c] += (at(ix, iy, c) * (1 - dx) + at(ix + 1, iy, c) * dx) * (1 - dy) + (at(ix, iy + 1, c) * (1 - dx) + at(ix + 1, iy + 1, c) * dx) * dy;
    }
    for (let c = 0; c < 3; c++) out[c * W * H + y * W + x] = scale(sum[c] / (nx * ny));
  }
  return out;
}

/** The finder wants a 640 square: the picture is fitted into it with gray above and below. */
export function square(img, size = 640) {
  const k = Math.min(size / img.w, size / img.h), w = Math.round(img.w * k), h = Math.round(img.h * k), px = Math.floor((size - w) / 2), py = Math.floor((size - h) / 2);
  const small = resize(img, [0, 0, img.w, img.h], w, h), data = new Float32Array(3 * size * size).fill(114 / 255);
  for (let c = 0; c < 3; c++) for (let y = 0; y < h; y++) data.set(small.subarray(c * w * h + y * w, c * w * h + (y + 1) * w), c * size * size + (y + py) * size + px);
  return { data, back: ([a, b, c, d]) => [(a - px) / k, (b - py) / k, (c - px) / k, (d - py) / k] };
}

const overlap = (a, b) => {
  const i = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1])), area = q => (q[2] - q[0]) * (q[3] - q[1]);
  return i / (area(a) + area(b) - i || 1);
};
/** One box for each animal, surest first. */
export const distinct = list => [...list].sort((a, b) => b.sure - a.sure).filter((x, i, all) => !all.slice(0, i).some(y => y.kind === x.kind && overlap(x.box, y.box) > 0.5));

/**
 * Boxes cut to the picture, without those that are mostly outside it. On every
 * photo the finder takes the gray bar under the picture for a vehicle.
 */
export const inside = (list, { w, h }) => list.map(a => ({ ...a, was: a.box, box: [Math.max(0, a.box[0]), Math.max(0, a.box[1]), Math.min(w, a.box[2]), Math.min(h, a.box[3])] }))
  .filter(({ box: [a, b, c, d], was: [p, q, r, s] }) => c > a && d > b && (c - a) * (d - b) > 0.5 * (r - p) * (s - q)).map(({ was, ...a }) => a);

/** Open both models. Null when they have not been fetched. */
export async function openEyes({ home = HOME } = {}) {
  if (missing(home).length) return null;
  const ort = await import(pathToFileURL(path.join(home, 'engine/node_modules/onnxruntime-web/dist/ort.node.min.mjs')));
  ort.env.wasm.numThreads = Math.min(8, Math.max(1, os.availableParallelism() >> 1));
  const open = f => ort.InferenceSession.create(path.join(home, f));
  const finder = await open('finder/pkg/MDV6-mit-yolov9-c/1/model.onnx'), reader = await open('reader/vision_int8.onnx');
  return async img => {
    const s = square(img), got = await finder.run({ images: new ort.Tensor('float32', s.data, [1, 3, 640, 640]) }), d = got.output0.data, all = [];
    for (let i = 0; i + 5 < d.length; i += 6) if (d[i + 4] >= SURE) all.push({ box: s.back(d.subarray(i, i + 4)), sure: d[i + 4], kind: ['animal', 'person', 'vehicle'][d[i + 5]] });
    const seen = distinct(inside(all, img));
    for (const a of seen.filter(x => x.kind === 'animal')) {
      const [x0, y0, x1, y1] = a.box, r = Math.max(x1 - x0, y1 - y0) * 0.6, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      const v = (await reader.run({ pixel_values: new ort.Tensor('float32', resize(img, [cx - r, cy - r, cx + r, cy + r], 224, 224, q => q / 127.5 - 1), [1, 3, 224, 224]) })).pooler_output.data;
      const n = Math.hypot(...v); a.read = Float32Array.from(v, q => q / n);
    }
    return seen;
  };
}

/** Keep what was seen. A photo that cannot be read is written down too, so it is not tried every day. */
export function keepLook(db, photoId, seen, error = null) {
  const reads = (seen ?? []).filter(a => a.read);
  const blob = reads.length ? Buffer.concat(reads.map(a => Buffer.from(a.read.buffer, a.read.byteOffset, a.read.byteLength))) : null;
  db.prepare(`INSERT INTO photo_looks (photo_id, look, seen, reads, error, at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (photo_id) DO UPDATE SET look = excluded.look, seen = excluded.seen, reads = excluded.reads, error = excluded.error, at = excluded.at`)
    .run(photoId, LOOK, seen ? JSON.stringify(seen.map(({ box, sure, kind }) => ({ box: box.map(Math.round), sure: Math.round(sure * 100) / 100, kind }))) : null, blob, error, new Date().toISOString());
}

/** What was seen in these photos, with the numbers for each animal put back beside it. */
export function looksFor(db, visitId) {
  return db.prepare(`SELECT p.id, l.seen, l.reads FROM photos p LEFT JOIN photo_looks l ON l.photo_id = p.id AND l.look = ? WHERE p.visit_id = ? ORDER BY p.taken_at, p.id`).all(LOOK, visitId).map(r => {
    if (!r.seen) return { id: r.id, seen: null };
    const seen = JSON.parse(r.seen), n = seen.filter(a => a.kind === 'animal').length;
    if (r.reads && n) { const all = new Float32Array(Uint8Array.from(r.reads).buffer), each = all.length / n; let i = 0; for (const a of seen) if (a.kind === 'animal') a.read = all.subarray(i * each, ++i * each); }
    return { id: r.id, seen };
  });
}

const gray = img => { const s = resize(img, [0, 0, img.w, img.h], HASH_W, HASH_H, v => v), n = HASH_W * HASH_H; return Array.from({ length: n }, (_, i) => 0.299 * s[i] + 0.587 * s[n + i] + 0.114 * s[2 * n + i]); };

/** Every saved photo not looked at yet. Also its fingerprint, which used to wait for someone to open it in Review. */
export async function lookAtPhotos(db, { out, eyes = openEyes } = {}) {
  const todo = db.prepare(`SELECT p.id, p.file_path, p.phash, l.photo_id IS NOT NULL AS done FROM photos p LEFT JOIN photo_looks l ON l.photo_id = p.id AND l.look = ?
    WHERE p.file_path IS NOT NULL AND (l.photo_id IS NULL OR (p.phash IS NULL AND l.error IS NULL)) ORDER BY p.taken_at DESC`).all(LOOK);
  if (!todo.length) return { looked: 0, failed: 0, ready: true };
  // Fingerprints need no model, so they are made either way.
  const look = await eyes();
  let looked = 0, failed = 0;
  for (const p of todo) {
    let file;
    // Not on disk right now is not the same as unreadable: it is tried again next time.
    try { file = fs.readFileSync(path.join(out, 'photos', p.file_path)); } catch { continue; }
    try {
      const img = decodeJpeg(file);
      if (look && !p.done) { keepLook(db, p.id, await look(img)); looked++; }
      if (!p.phash) setPhotoPhash(db, p.id, dhashHex(gray(img)));
    } catch (err) { if (look) keepLook(db, p.id, null, err.message); failed++; }
  }
  return { looked, failed, ready: Boolean(look) };
}
