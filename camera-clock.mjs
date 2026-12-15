/**
 * camera-clock.mjs — the camera's wall clock, turned into an instant.
 *
 * SpyPoint sends a photo's `originDate` and a camera's `lastUpdate` with a Z on
 * the end, and the Z is not true: both are what the camera's own clock read.
 * Found 2026-12-15 on 116 photos out of 116 — each matched the EXIF clock in its
 * own file to the second, that file said -06:00, and the server's receipt stamp
 * (`date`, which IS in UTC) came within minutes of the clock time
 * read as local. Taken at face value every photo was six hours early: a deer at
 * dusk was filed at noon, under noon's weather.
 *
 * The file's own offset decides where there is one, because it was right on the
 * day, either side of a clock change. Without it, this computer's time zone
 * stands in: the cameras are hunted from here.
 */

const STAMP = /^(\d{4})[-:](\d{2})[-:](\d{2})[T ](\d{2}):(\d{2}):(\d{2})/;
const OFFSET = /^([+-])(\d{2}):(\d{2})$/;

/** A camera clock reading → a true UTC ISO instant, or null when it is not one. */
export function clockToUtc(stamp, offset = null) {
  const m = STAMP.exec(String(stamp ?? ''));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null;
  const o = OFFSET.exec(offset ?? '');
  const ms = o
    ? Date.UTC(y, mo - 1, d, h, mi, s) - (o[1] === '-' ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3])) * 60000
    : new Date(y, mo - 1, d, h, mi, s).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * What a JPEG says about itself: the clock it was taken by, the offset of that
 * clock, and the camera. Only the head of the file is needed. Everything is
 * null when it is missing, and a damaged header is the same as a missing one.
 */
export function readExif(buf) {
  const out = { clock: null, offset: null, make: null, model: null };
  try {
    if (buf[0] !== 0xff || buf[1] !== 0xd8) return out;
    for (let i = 2; i + 4 < buf.length && buf[i] === 0xff && buf[i + 1] !== 0xda; i += 2 + buf.readUInt16BE(i + 2)) {
      if (buf[i + 1] !== 0xe1 || buf.toString('latin1', i + 4, i + 8) !== 'Exif') continue;
      const t = i + 10;
      const le = buf.toString('latin1', t, t + 2) === 'II';
      const u16 = o => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
      const u32 = o => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
      const tags = {};
      const ifd = at => {
        for (let k = 0, n = u16(t + at); k < n; k++) {
          const e = t + at + 2 + k * 12, count = u32(e + 4);
          if (u16(e) === 0x8769) { if (!tags.sub) { tags.sub = u32(e + 8); } continue; }
          if (u16(e + 2) !== 2 || count > 200) continue;
          const from = count <= 4 ? e + 8 : t + u32(e + 8);
          tags[u16(e)] = buf.toString('latin1', from, from + count).replace(/\0.*$/s, '').trim() || null;
        }
      };
      ifd(u32(t + 4));
      if (tags.sub) ifd(tags.sub);
      out.make = tags[0x10f] ?? null;
      out.model = tags[0x110] ?? null;
      out.clock = STAMP.test(tags[0x9003] ?? '') ? tags[0x9003] : STAMP.test(tags[0x132] ?? '') ? tags[0x132] : null;
      const zone = tags[0x9011] ?? tags[0x9010] ?? null;
      out.offset = OFFSET.test(zone ?? '') ? zone : null;
      return out;
    }
  } catch { /* truncated or malformed: whatever was read stands */ }
  return out;
}
