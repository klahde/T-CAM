/**
 * A tiny JPEG with a real EXIF block, for anything that reads a camera's clock.
 * Invented contents; `salt` makes two of them different files.
 */
export function cameraJpeg({ clock = '2026:12:20 06:40:00', offset = '-06:00', model = 'FLEX-M2', salt = '', size = 0 } = {}) {
  const strings = [];
  const entry = (tag, text) => ({ tag, text });
  const build = (entries, at, sub = null) => {
    const n = entries.length + (sub ? 1 : 0);
    const head = Buffer.alloc(2 + n * 12 + 4);
    head.writeUInt16LE(n, 0);
    let data = at + head.length, e = 2;
    for (const { tag, text } of entries) {
      const b = Buffer.from(text + '\0', 'latin1');
      head.writeUInt16LE(tag, e); head.writeUInt16LE(2, e + 2); head.writeUInt32LE(b.length, e + 4);
      if (b.length <= 4) b.copy(head, e + 8);
      else { head.writeUInt32LE(data, e + 8); strings.push([data, b]); data += b.length; }
      e += 12;
    }
    if (sub) {
      head.writeUInt16LE(0x8769, e); head.writeUInt16LE(4, e + 2); head.writeUInt32LE(1, e + 4);
      head.writeUInt32LE(data, e + 8);
    }
    return { head, at, end: data };
  };
  const main = build([entry(0x10f, 'Spypoint'), entry(0x110, model)], 8, true);
  const exif = build([...(clock ? [entry(0x9003, clock)] : []), ...(offset ? [entry(0x9011, offset)] : [])], main.end);
  const tiff = Buffer.alloc(exif.end);
  tiff.write('II', 0, 'latin1'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4);
  main.head.copy(tiff, main.at); exif.head.copy(tiff, exif.at);
  for (const [at, b] of strings) b.copy(tiff, at);
  const app1 = Buffer.alloc(10);
  app1.writeUInt16BE(0xffe1, 0); app1.writeUInt16BE(tiff.length + 8, 2); app1.write('Exif\0\0', 4, 'latin1');
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app1, tiff,
    Buffer.from([0xff, 0xda, 0, 2]), Buffer.from(salt), Buffer.alloc(size), Buffer.from([0xff, 0xd9])]);
}
