#!/usr/bin/env node
// Measures how tall the ink inside a rectangle of a screenshot really is, so a smoke test can tell a
// card body that hugs its content from one that was stretched to the viewport (issue #27 N3).
//
// Usage: node png-ink-height.mjs <screenshot.png> <x> <y> <width> <height>
// Prints JSON: {height, inkTop, inkBottom, inkHeight} — rows are relative to <y>.
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';

const [file, xs, ys, ws, hs] = process.argv.slice(2);
const x0 = Number(xs);
const y0 = Number(ys);
const w = Number(ws);
const h = Number(hs);

const buffer = readFileSync(file);
if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('not a png');

let offset = 8;
let width = 0;
let height = 0;
let colorType = 0;
let bitDepth = 0;
const idat = [];
while (offset < buffer.length) {
  const length = buffer.readUInt32BE(offset);
  const type = buffer.toString('ascii', offset + 4, offset + 8);
  const data = buffer.subarray(offset + 8, offset + 8 + length);
  if (type === 'IHDR') {
    width = data.readUInt32BE(0);
    height = data.readUInt32BE(4);
    bitDepth = data[8];
    colorType = data[9];
  } else if (type === 'IDAT') {
    idat.push(data);
  } else if (type === 'IEND') {
    break;
  }
  offset += 12 + length;
}

if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
  throw new Error(`unsupported png: bitDepth=${bitDepth} colorType=${colorType}`);
}
const channels = colorType === 6 ? 4 : 3;
const raw = inflateSync(Buffer.concat(idat));
const stride = width * channels;
const pixels = Buffer.alloc(height * stride);

let source = 0;
for (let row = 0; row < height; row += 1) {
  const filter = raw[source];
  source += 1;
  const rowStart = row * stride;
  for (let i = 0; i < stride; i += 1) {
    const value = raw[source + i];
    const left = i >= channels ? pixels[rowStart + i - channels] : 0;
    const up = row > 0 ? pixels[rowStart - stride + i] : 0;
    const upLeft = row > 0 && i >= channels ? pixels[rowStart - stride + i - channels] : 0;
    let out;
    if (filter === 0) out = value;
    else if (filter === 1) out = value + left;
    else if (filter === 2) out = value + up;
    else if (filter === 3) out = value + ((left + up) >> 1);
    else if (filter === 4) {
      const p = left + up - upLeft;
      const pa = Math.abs(p - left);
      const pb = Math.abs(p - up);
      const pc = Math.abs(p - upLeft);
      out = value + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft);
    } else {
      throw new Error(`unknown png filter ${filter}`);
    }
    pixels[rowStart + i] = out & 0xff;
  }
  source += stride;
}

const at = (x, y) => {
  const start = y * stride + x * channels;
  return [pixels[start], pixels[start + 1], pixels[start + 2]];
};

// The card sits on its own paper colour: take the most common colour of the region as background.
const counts = new Map();
for (let y = y0; y < Math.min(height, y0 + h); y += 4) {
  for (let x = x0; x < Math.min(width, x0 + w); x += 4) {
    const key = at(x, y).join(',');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
}
const background = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);

let inkTop = -1;
let inkBottom = -1;
for (let y = y0; y < Math.min(height, y0 + h); y += 1) {
  let ink = false;
  for (let x = x0; x < Math.min(width, x0 + w); x += 1) {
    const [r, g, b] = at(x, y);
    if (
      Math.abs(r - background[0]) + Math.abs(g - background[1]) + Math.abs(b - background[2]) > 60
    ) {
      ink = true;
      break;
    }
  }
  if (ink) {
    if (inkTop < 0) inkTop = y - y0;
    inkBottom = y - y0;
  }
}

console.log(
  JSON.stringify({
    height: h,
    inkTop,
    inkBottom,
    inkHeight: inkTop < 0 ? 0 : inkBottom - inkTop + 1,
  }),
);
