// Generates minimal valid monochrome studio icons (PNG, ICO, ICNS) using only Node built-ins.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const iconsDir = path.resolve('src-tauri/icons');
fs.mkdirSync(iconsDir, { recursive: true });

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function makePng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const mid = size / 2;
  const pad = size * 0.14;
  const stroke = Math.max(1.5, size * 0.06);

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter none
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      const inBorder =
        x >= pad && x <= size - pad && y >= pad && y <= size - pad &&
        (x < pad + Math.max(1, size * 0.04) ||
          x > size - pad - Math.max(1, size * 0.04) ||
          y < pad + Math.max(1, size * 0.04) ||
          y > size - pad - Math.max(1, size * 0.04));

      // Impulse decay waveform silhouette inside the square
      const nx = (x - pad) / (size - 2 * pad);
      let inWave = false;
      if (nx > 0.08 && nx < 0.92) {
        const t = (nx - 0.08) / 0.84;
        const env = Math.exp(-3.4 * t) * (size * 0.28);
        const wave = Math.sin(t * Math.PI * 6.5) * env;
        const dist = Math.abs(y - (mid - wave));
        if (dist <= stroke * 0.72) inWave = true;
      }

      if (inWave) {
        raw[idx] = 244; raw[idx + 1] = 244; raw[idx + 2] = 245; raw[idx + 3] = 255;
      } else if (inBorder) {
        raw[idx] = 82; raw[idx + 1] = 82; raw[idx + 2] = 91; raw[idx + 3] = 255;
      } else {
        raw[idx] = 10; raw[idx + 1] = 10; raw[idx + 2] = 13; raw[idx + 3] = 255;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

const png32 = makePng(32);
const png128 = makePng(128);
const png256 = makePng(256);

fs.writeFileSync(path.join(iconsDir, '32x32.png'), png32);
fs.writeFileSync(path.join(iconsDir, '128x128.png'), png128);
fs.writeFileSync(path.join(iconsDir, '128x128@2x.png'), png256);
fs.writeFileSync(path.join(iconsDir, 'icon.png'), png256);

// Wrap 256x256 PNG inside a valid single-entry Windows ICO container
const icoHeader = Buffer.alloc(6 + 16);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type = icon
icoHeader.writeUInt16LE(1, 4); // count = 1
icoHeader[6] = 0; // 256px
icoHeader[7] = 0; // 256px
icoHeader[8] = 0;
icoHeader[9] = 0;
icoHeader.writeUInt16LE(1, 10); // planes
icoHeader.writeUInt16LE(32, 12); // bpp
icoHeader.writeUInt32LE(png256.length, 14);
icoHeader.writeUInt32LE(22, 18); // offset
fs.writeFileSync(path.join(iconsDir, 'icon.ico'), Buffer.concat([icoHeader, png256]));

// Wrap 256x256 PNG inside a valid macOS ICNS container (ic08)
const icnsEntry = Buffer.alloc(8);
icnsEntry.write('ic08', 0, 'ascii');
icnsEntry.writeUInt32BE(8 + png256.length, 4);
const icnsHeader = Buffer.alloc(8);
icnsHeader.write('icns', 0, 'ascii');
icnsHeader.writeUInt32BE(16 + png256.length, 4);
fs.writeFileSync(path.join(iconsDir, 'icon.icns'), Buffer.concat([icnsHeader, icnsEntry, png256]));

console.log('Generated Tauri icons in', iconsDir);
