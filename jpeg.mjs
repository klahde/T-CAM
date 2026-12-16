/**
 * jpeg.mjs — a trail camera's JPEG, as pixels, with nothing installed.
 *
 * Baseline, Huffman-coded, which is what cameras write. A progressive one throws
 * and that photo is simply not looked at.
 */
const ZIG = Uint8Array.from([0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63]);
const COS = Float32Array.from({ length: 64 }, (_, i) => { const x = i >> 3, u = i & 7; return (u ? 1 : Math.SQRT1_2) * Math.cos((2 * x + 1) * u * Math.PI / 16) / 2; });

/** Every 16-bit look-ahead straight to its symbol and length. */
function table(counts, symbols) {
  const t = new Uint16Array(65536); let code = 0, k = 0;
  for (let len = 1; len <= 16; len++, code <<= 1) {
    for (let i = 0; i < counts[len - 1]; i++, code++) t.fill(symbols[k++] << 5 | len, code << 16 - len, code + 1 << 16 - len);
  }
  return t;
}

export function decodeJpeg(buf, { maxPixels = 60e6 } = {}) {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error('not a JPEG');
  const quant = [], dc = [], ac = []; let frame = null, every = 0, p = 2;
  for (;;) {
    while (p < buf.length && buf[p] !== 0xff) p++;
    while (buf[p] === 0xff) p++;
    const m = buf[p++]; if (m === undefined || m === 0xd9) throw new Error('the JPEG has no picture in it');
    if (m === 1 || (m >= 0xd0 && m <= 0xd7)) continue;
    const end = p + buf.readUInt16BE(p); let q = p + 2; if (end > buf.length) throw new Error('the JPEG is cut short');
    if (m === 0xdb) while (q < end) { const b = buf[q++], t = quant[b & 15] = new Float32Array(64); for (let i = 0; i < 64; i++) { t[ZIG[i]] = b >> 4 ? buf.readUInt16BE(q) : buf[q]; q += b >> 4 ? 2 : 1; } }
    else if (m === 0xc4) while (q < end) { const b = buf[q++], n = buf.subarray(q, q += 16), total = n.reduce((a, c) => a + c, 0); (b >> 4 ? ac : dc)[b & 15] = table(n, buf.subarray(q, q += total)); }
    else if (m === 0xc0 || m === 0xc1) {
      if (buf[q] !== 8) throw new Error('not an 8-bit JPEG');
      frame = { h: buf.readUInt16BE(q + 1), w: buf.readUInt16BE(q + 3), parts: [] };
      if (!frame.w || !frame.h || frame.w * frame.h > maxPixels) throw new Error('a JPEG of that size is not read');
      for (let i = 0; i < buf[q + 5]; i++) { const o = q + 6 + i * 3; frame.parts.push({ id: buf[o], hs: buf[o + 1] >> 4, vs: buf[o + 1] & 15, q: buf[o + 2] }); }
      if (![1, 3].includes(frame.parts.length)) throw new Error('a JPEG with those colors is not read');
    } else if (m > 0xc0 && m < 0xd0 && m !== 0xc8 && m !== 0xcc) throw new Error('that kind of JPEG is not read');
    else if (m === 0xdd) every = buf.readUInt16BE(q);
    else if (m === 0xda) {
      if (!frame || buf[q] !== frame.parts.length) throw new Error('that kind of JPEG is not read');
      for (let i = 0; i < buf[q]; i++) { const c = frame.parts.find(x => x.id === buf[q + 1 + i * 2]); if (!c) throw new Error('the JPEG is damaged'); c.dc = dc[buf[q + 2 + i * 2] >> 4]; c.ac = ac[buf[q + 2 + i * 2] & 15]; }
      p = end; break;
    }
    p = end;
  }
  const { w, h, parts } = frame;
  if (parts.length === 1) parts[0].hs = parts[0].vs = 1;
  const H = Math.max(...parts.map(c => c.hs)), V = Math.max(...parts.map(c => c.vs)), across = Math.ceil(w / (8 * H)), down = Math.ceil(h / (8 * V));
  for (const c of parts) { if (!c.dc || !c.ac || !quant[c.q]) throw new Error('the JPEG is damaged'); c.stride = across * c.hs * 8; c.out = new Uint8ClampedArray(c.stride * down * c.vs * 8); c.last = 0; }

  let bits = 0, have = 0, over = 0;
  const fill = () => { while (have <= 16) { let b = buf[p]; if (b === 0xff) { if (buf[p + 1] === 0) p += 2; else { b = 0; over++; } } else if (b === undefined) { b = 0; over++; } else p++; bits = (bits << 8 | b) & 0xffffff | 0; have += 8; } if (over > 4096) throw new Error('the JPEG is cut short'); };
  const symbol = t => { fill(); const e = t[bits >> have - 16 & 0xffff], n = e & 31; if (!n) throw new Error('the JPEG is damaged'); have -= n; return e >> 5; };
  const value = n => { if (!n) return 0; fill(); const v = bits >> have - n & (1 << n) - 1; have -= n; return v < 1 << n - 1 ? v - (1 << n) + 1 : v; };
  const coef = new Float32Array(64), mid = new Float32Array(64);
  const block = (c, x0, y0) => {
    coef.fill(0); const q = quant[c.q]; c.last += value(symbol(c.dc)); coef[0] = c.last * q[0]; let flat = true;
    for (let k = 1; k < 64; k++) { const s = symbol(c.ac), r = s >> 4, n = s & 15; if (!n) { if (r < 15) break; k += 15; continue; } k += r; if (k > 63) throw new Error('the JPEG is damaged'); const z = ZIG[k]; coef[z] = value(n) * q[z]; flat = false; }
    if (flat) { const v = coef[0] / 8 + 128; for (let y = 0; y < 8; y++) c.out.fill(v, (y0 + y) * c.stride + x0, (y0 + y) * c.stride + x0 + 8); return; }
    for (let v = 0; v < 8; v++) for (let x = 0; x < 8; x++) { let s = 0; for (let u = 0; u < 8; u++) s += coef[v * 8 + u] * COS[x * 8 + u]; mid[v * 8 + x] = s; }
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { let s = 0; for (let v = 0; v < 8; v++) s += mid[v * 8 + x] * COS[y * 8 + v]; c.out[(y0 + y) * c.stride + x0 + x] = s + 128; }
  };
  for (let n = 0; n < across * down; n++) {
    if (every && n && n % every === 0) {
      bits = have = 0; while (p < buf.length && !(buf[p] === 0xff && buf[p + 1] >= 0xd0 && buf[p + 1] <= 0xd7)) p++;
      p += 2; for (const c of parts) c.last = 0;
    }
    const mx = n % across, my = Math.floor(n / across);
    for (const c of parts) for (let v = 0; v < c.vs; v++) for (let u = 0; u < c.hs; u++) block(c, (mx * c.hs + u) * 8, (my * c.vs + v) * 8);
  }
  const data = new Uint8ClampedArray(w * h * 3), [Y, B, R] = parts;
  for (let y = 0, o = 0; y < h; y++) for (let x = 0; x < w; x++, o += 3) {
    const l = Y.out[Math.floor(y * Y.vs / V) * Y.stride + Math.floor(x * Y.hs / H)];
    if (!B) { data[o] = data[o + 1] = data[o + 2] = l; continue; }
    const cb = B.out[Math.floor(y * B.vs / V) * B.stride + Math.floor(x * B.hs / H)] - 128, cr = R.out[Math.floor(y * R.vs / V) * R.stride + Math.floor(x * R.hs / H)] - 128;
    data[o] = l + 1.402 * cr; data[o + 1] = l - 0.344136 * cb - 0.714136 * cr; data[o + 2] = l + 1.772 * cb;
  }
  return { w, h, data };
}
