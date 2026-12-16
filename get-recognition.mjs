/**
 * get-recognition.mjs — fetch what lets the app look at photos by itself.
 *
 *   node get-recognition.mjs            fetch whatever is missing
 *   node get-recognition.mjs --check    say what is here, fetch nothing
 *
 * Files come down once, from where they are published, and everything after that
 * runs on this computer: no photo is ever sent anywhere. Each file has to match
 * the fingerprint written here or it is thrown away. They live in recognition/,
 * which git ignores, because they are big and not ours to republish.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const HF = 'https://huggingface.co', NPM = 'https://registry.npmjs.org';
export const HOME = path.join(import.meta.dirname, 'recognition');
export const FILES = [
  { to: 'engine/ort-web.tgz', from: `${NPM}/onnxruntime-web/-/onnxruntime-web-1.31.1.tgz`, size: 34586352, sha256: 'bdccdb9fbb9ab537247c0c734e9b1d2b1b338b4f2a09faa58f0dc1cfa27c312c', unpack: 'engine/node_modules/onnxruntime-web', what: 'the engine (MIT)' },
  { to: 'engine/ort-common.tgz', from: `${NPM}/onnxruntime-common/-/onnxruntime-common-1.31.1.tgz`, size: 72322, sha256: '967acac0c2a22122461e526aeda07305da7289d94f276920d8a6919483f07bfc', unpack: 'engine/node_modules/onnxruntime-common', what: 'the engine (MIT)' },
  { to: 'finder/mdv6.zip', from: 'https://zenodo.org/api/records/24915993/files/camera_trap__detector__MDV6-mit-yolov9-c.zip/content', size: 26857812, sha256: '4d82944acfe7f938978da6d05869dcc288cc8673be88666ddb03d0ce3d2b0bd3', unpack: 'finder/pkg', what: 'MegaDetector V6, which finds animals (MIT)' },
  { to: 'reader/vision_int8.onnx', from: `${HF}/onnx-community/siglip2-base-patch16-224-ONNX/resolve/dedd1e35000301332db9d8d769b3c0f9d5af72ad/onnx/vision_model_int8.onnx`, size: 94553333, sha256: '0dd31785a2713f1113ef2272472165c69d580473dae38d7b47568ac587795e70', what: 'SigLIP 2, which reads what they are (Apache 2.0)' },
];

/** Files inside a .tgz, under one folder that is dropped. Nothing may land outside `into`. */
export function untar(tgz, into) {
  const b = zlib.gunzipSync(tgz), text = (o, n) => b.toString('utf8', o, o + n).replace(/\0.*$/s, '');
  for (let p = 0; p + 512 <= b.length && b[p];) {
    const size = parseInt(text(p + 124, 12).trim() || '0', 8), kind = text(p + 156, 1), pre = text(p + 345, 155);
    const name = (pre ? pre + '/' : '') + text(p, 100), body = b.subarray(p + 512, p + 512 + size);
    if (kind === '0' || kind === '') put(into, name.split('/').slice(1).join('/'), body);
    p += 512 + Math.ceil(size / 512) * 512;
  }
}

export function unzip(b, into) {
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  for (let n = b.readUInt16LE(e + 10), p = b.readUInt32LE(e + 16); n--;) {
    const how = b.readUInt16LE(p + 10), size = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nl), from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), body = b.subarray(from, from + size);
    if (!name.endsWith('/')) put(into, name, how === 8 ? zlib.inflateRawSync(body) : body);
    p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
}

function put(into, name, body) {
  const to = path.resolve(into, name);
  if (!name || !to.startsWith(path.resolve(into) + path.sep)) throw new Error('a file in that package points outside it');
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, body);
}

const sum = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const sized = f => { try { return fs.statSync(f).size; } catch { return 0; } };

/** Here already? By size, so asking costs nothing. The fingerprint is checked as it arrives. */
export const missing = (home = HOME) => FILES.filter(f => sized(path.join(home, f.to)) !== f.size || (f.unpack && !fs.existsSync(path.join(home, f.unpack))));

/** A slow site is asked to carry on from where it stopped, not to start again. */
async function fetchFile(f, home, say) {
  const to = path.join(home, f.to), part = to + '.part'; fs.mkdirSync(path.dirname(to), { recursive: true });
  for (let tries = 0, last = -1; sized(part) < f.size; tries = sized(part) > last ? 0 : tries + 1, last = sized(part)) {
    if (tries > 5) throw new Error(`could not fetch ${f.what}`);
    try {
      const have = sized(part), res = await fetch(f.from, { headers: have ? { Range: `bytes=${have}-` } : {} });
      if (!res.ok) throw new Error(`answered ${res.status}`);
      const out = fs.openSync(part, have && res.status === 206 ? 'a' : 'w');
      try { for await (const chunk of res.body) fs.writeSync(out, chunk); } finally { fs.closeSync(out); }
    } catch (err) { say(`  ${f.to}: ${err.message}, trying again`); await new Promise(r => setTimeout(r, 2000 * (tries + 1))); }
  }
  if (sum(part) !== f.sha256) { fs.rmSync(part); throw new Error(`${f.to} is not the file it should be, so it was thrown away`); }
  fs.renameSync(part, to);
}

export async function getAll({ home = HOME, say = console.log } = {}) {
  for (const f of missing(home)) {
    const to = path.join(home, f.to);
    if (sized(to) !== f.size) { say(`Fetching ${f.what}, ${Math.max(1, Math.round(f.size / 1e6))} MB`); await fetchFile(f, home, say); }
    else if (sum(to) !== f.sha256) { fs.rmSync(to); throw new Error(`${f.to} is not the file it should be, so it was thrown away. Run this again`); }
    if (f.unpack) (f.to.endsWith('.zip') ? unzip : untar)(fs.readFileSync(to), path.join(home, f.unpack));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const need = missing();
  if (process.argv.includes('--check')) console.log(need.length ? `Missing: ${need.map(f => f.to).join(', ')}` : 'Everything is here.');
  else { await getAll(); console.log('Everything is here. Photos are looked at after each sync.'); }
}
