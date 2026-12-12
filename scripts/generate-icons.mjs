import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ICONS_DIR = path.resolve(__dirname, '../extension/icons');

// CRC32 table for valid PNG chunks
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Signed distance to a shield shape centered at (0, 0) in normalized [-1, 1] coords
function shieldSDF(nx, ny) {
  const ax = Math.abs(nx);
  if (ny < -0.78) return -0.78 - ny;
  // Top rounded shoulders -> tapered bottom tip
  const top = -0.76;
  const shoulderY = -0.20;
  const tipY = 0.84;

  let halfWidth;
  if (ny <= shoulderY) {
    // Slightly curved top edge
    const t = clamp((ny - top) / (shoulderY - top), 0, 1);
    halfWidth = 0.72 + 0.04 * Math.sin(t * Math.PI * 0.5);
  } else {
    const t = clamp((ny - shoulderY) / (tipY - shoulderY), 0, 1);
    halfWidth = 0.76 * (1 - Math.pow(t, 1.45));
  }

  // Top curve dip slightly in the center? Keep flat-ish rounded shield top
  const topEdge = top + 0.06 * (ax * ax);
  const dx = ax - halfWidth;
  const dyTop = topEdge - ny;
  const dyBot = ny - tipY;

  if (ny < topEdge) {
    return Math.max(dx, dyTop);
  }
  if (ny > tipY) {
    return Math.hypot(ax, ny - tipY);
  }
  return Math.max(dx, dyTop, dyBot);
}

// Distance from point (px, py) to segment (ax, ay)-(bx, by)
function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq === 0 ? 0 : clamp((wx * vx + wy * vy) / lenSq, 0, 1);
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function blendPixel(buf, idx, r, g, b, a) {
  const alpha = clamp(a, 0, 1);
  if (alpha <= 0) return;
  const inv = 1 - alpha;
  const oldA = buf[idx + 3] / 255;
  const outA = alpha + oldA * inv;
  if (outA <= 0) return;
  buf[idx] = Math.round((r * alpha + buf[idx] * oldA * inv) / outA);
  buf[idx + 1] = Math.round((g * alpha + buf[idx + 1] * oldA * inv) / outA);
  buf[idx + 2] = Math.round((b * alpha + buf[idx + 2] * oldA * inv) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 2.2 / size; // anti-aliasing radius in normalized coords

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Normalized coordinates [-1, 1]
      const nx = ((x + 0.5) / size) * 2 - 1;
      const ny = ((y + 0.5) / size) * 2 - 1;
      const idx = (y * size + x) * 4;

      // Rounded-square dark backdrop for crisp contrast on both light/dark toolbars
      const cornerR = 0.34;
      const boxLimit = 0.90 - cornerR;
      const qx = Math.max(Math.abs(nx) - boxLimit, 0);
      const qy = Math.max(Math.abs(ny) - boxLimit, 0);
      const boxDist = Math.hypot(qx, qy) - cornerR;
      const bgAlpha = 1 - smoothstep(-aa, aa, boxDist);

      if (bgAlpha > 0) {
        const grad = clamp((nx + ny + 2) / 4, 0, 1);
        const bgR = 17 + grad * 13;
        const bgG = 24 + grad * 15;
        const bgB = 46 + grad * 28;
        blendPixel(rgba, idx, bgR, bgG, bgB, bgAlpha);
      }

      // Shield body with indigo -> cyan gradient
      const sDist = shieldSDF(nx * 1.06, (ny - 0.02) * 1.06);
      const shieldAlpha = 1 - smoothstep(-aa, aa, sDist);
      if (shieldAlpha > 0) {
        const t = clamp((nx * 0.55 + ny * 0.45 + 1) / 2, 0, 1);
        const r = Math.round(99 * (1 - t) + 6 * t);
        const g = Math.round(102 * (1 - t) + 182 * t);
        const b = Math.round(241 * (1 - t) + 212 * t);
        blendPixel(rgba, idx, r, g, b, shieldAlpha);

        // Subtle inner highlight border
        const innerAlpha = smoothstep(-aa, aa, sDist + 0.08) * shieldAlpha * 0.25;
        if (innerAlpha > 0) {
          blendPixel(rgba, idx, 255, 255, 255, innerAlpha);
        }
      }

      // White filter/check glyph inside shield
      const d1 = distToSegment(nx, ny, -0.28, 0.01, -0.06, 0.24);
      const d2 = distToSegment(nx, ny, -0.06, 0.24, 0.33, -0.22);
      const checkDist = Math.min(d1, d2) - 0.085;
      const checkAlpha = 1 - smoothstep(-aa, aa, checkDist);
      if (checkAlpha > 0) {
        blendPixel(rgba, idx, 248, 250, 252, checkAlpha * 0.96);
      }
    }
  }

  return encodePNG(size, size, rgba);
}

fs.mkdirSync(ICONS_DIR, { recursive: true });
for (const size of [16, 48, 128]) {
  const png = renderIcon(size);
  const outPath = path.join(ICONS_DIR, `icon${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${png.length} bytes)`);
}
