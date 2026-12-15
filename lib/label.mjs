// Number labels for contact-sheet tiles, drawn as small PNGs with a built-in 5×7 digit font.
// ffmpeg's drawtext filter needs a build with fonts (the Linux ffmpeg-static build has none),
// while overlaying a PNG works with every ffmpeg.
import { deflateSync, crc32 } from 'node:zlib';
import { existsSync } from 'node:fs';
import { mkdir, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';

const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11111', '00010', '00100', '00010', '00001', '10001', '01110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};
const SCALE = 4, PAD = 10, GAP = 4;

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
}

// White digits on a dark, slightly transparent box. Returns PNG bytes.
export function labelPng(text) {
  const digits = String(text).split('');
  const w = PAD * 2 + digits.length * 5 * SCALE + (digits.length - 1) * GAP;
  const h = PAD * 2 + 7 * SCALE;
  const px = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) px.writeUInt32BE(0x000000cc, i * 4); // black at 80%
  digits.forEach((d, n) => {
    const x0 = PAD + n * (5 * SCALE + GAP);
    FONT[d]?.forEach((row, ry) => [...row].forEach((bit, rx) => {
      if (bit !== '1') return;
      for (let dy = 0; dy < SCALE; dy++) for (let dx = 0; dx < SCALE; dx++) {
        px.writeUInt32BE(0xffffffff, ((PAD + ry * SCALE + dy) * w + x0 + rx * SCALE + dx) * 4);
      }
    }));
  });
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); // filter byte 0
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Path to the label image for a number, created once in dir.
export async function labelFile(dir, n) {
  const f = path.join(dir, `${n}.png`);
  if (!existsSync(f)) {
    await mkdir(dir, { recursive: true });
    const tmp = `${f}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    await writeFile(tmp, labelPng(n));
    await rename(tmp, f).catch(() => {}); // another process may have made it first
  }
  return f;
}
