// Generates the CC0 concrete texture used on the viaduct (public/textures/concrete.png).
// Tileable value noise + aggregate speckle + precast segment joints. Run: npm run textures
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'textures');
mkdirSync(out, { recursive: true });

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/** Periodic value noise on a size x size grid with the given lattice period. */
function valueNoise(size, period, seed) {
  const r = rng(seed);
  const lat = Array.from({ length: period * period }, () => r());
  const at = (x, y) => lat[((y % period) + period) % period * period + ((x % period) + period) % period];
  const f = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const gx = (x / size) * period; const gy = (y / size) * period;
    const x0 = Math.floor(gx); const y0 = Math.floor(gy);
    const sx = gx - x0; const sy = gy - y0;
    const ux = sx * sx * (3 - 2 * sx); const uy = sy * sy * (3 - 2 * sy);
    const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * ux;
    const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * ux;
    f[y * size + x] = a + (b - a) * uy;
  }
  return f;
}

export function concrete(size = 256) {
  const octaves = [[4, 0.5], [8, 0.25], [16, 0.14], [32, 0.08], [64, 0.05]].map(([p, w], k) => [valueNoise(size, p, 11 + k * 7), w]);
  const speck = rng(99);
  const rgb = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    let n = 0; for (const [f, w] of octaves) n += f[i] * w;
    n = n / 1.02 - 0.5; // ~[-0.5, 0.5]
    let v = 0.74 + n * 0.16;
    const sp = speck();
    if (sp > 0.985) v -= 0.12 * speck(); else if (sp < 0.01) v += 0.06;
    // precast segment joints every half texture (texture = 6 m => 3 m segments), along s (x axis)
    const jx = Math.min(x % (size / 2), size / 2 - (x % (size / 2)));
    if (jx < 1) v *= 0.72; else if (jx < 2) v *= 0.9;
    // faint formwork tie holes
    if ((x % 64 === 32 || x % 64 === 33) && (y % 64 === 20 || y % 64 === 21)) v *= 0.8;
    rgb[i * 3] = Math.max(0, Math.min(255, Math.round(v * 255 * 1.0)));
    rgb[i * 3 + 1] = Math.max(0, Math.min(255, Math.round(v * 255 * 0.995)));
    rgb[i * 3 + 2] = Math.max(0, Math.min(255, Math.round(v * 255 * 0.97)));
  }
  return { size, rgb };
}

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
export function encodePng(width, height, rgb) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) { raw[y * (width * 3 + 1)] = 0; Buffer.from(rgb.buffer, rgb.byteOffset + y * width * 3, width * 3).copy(raw, y * (width * 3 + 1) + 1); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { size, rgb } = concrete(256);
  const png = encodePng(size, size, rgb);
  writeFileSync(join(out, 'concrete.png'), png);
  console.log('concrete.png', png.length, 'bytes');
}
