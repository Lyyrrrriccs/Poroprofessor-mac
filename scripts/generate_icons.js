const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const rootDir = path.resolve(__dirname, '..');
const assetsDir = path.join(rootDir, 'assets');
fs.mkdirSync(assetsDir, { recursive: true });

// Minimal pure-Node PNG encoder (RGBA 8-bit)
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = width * 4;
  const raw = Buffer.alloc((rowStride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (rowStride + 1)] = 0; // filter none
    rgba.copy(raw, y * (rowStride + 1) + 1, y * rowStride, (y + 1) * rowStride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function sdRoundedBox(px, py, bx, by, r) {
  const dx = Math.abs(px) - bx + r;
  const dy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / Math.max(1e-8, bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function blendPixel(buf, idx, r, g, b, a) {
  const sa = clamp01(a);
  if (sa <= 0) return;
  const da = buf[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  buf[idx] = Math.round((r * sa + buf[idx] * da * (1 - sa)) / outA);
  buf[idx + 1] = Math.round((g * sa + buf[idx + 1] * da * (1 - sa)) / outA);
  buf[idx + 2] = Math.round((b * sa + buf[idx + 2] * da * (1 - sa)) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

// Signed distance to 6-arm Hextech snowflake crest
function sdCrestSnowflake(px, py, scale) {
  let d = 1e9;
  const armLen = 0.255 * scale;
  const branchPos = 0.145 * scale;
  const branchLen = 0.085 * scale;
  const thick = 0.022 * scale;
  const branchThick = 0.017 * scale;

  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3 - Math.PI / 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const ex = ca * armLen;
    const ey = sa * armLen;
    d = Math.min(d, sdSegment(px, py, 0, 0, ex, ey) - thick);

    const bx = ca * branchPos;
    const by = sa * branchPos;
    for (const sgn of [-1, 1]) {
      const ba = ang + sgn * 0.72;
      d = Math.min(
        d,
        sdSegment(px, py, bx, by, bx + Math.cos(ba) * branchLen, by + Math.sin(ba) * branchLen) - branchThick
      );
    }

    // Small outer diamond tip
    const tipX = ca * (armLen + 0.032 * scale);
    const tipY = sa * (armLen + 0.032 * scale);
    d = Math.min(d, Math.hypot(px - tipX, py - tipY) - 0.024 * scale);
  }
  return d;
}

// Signed distance to outer Hextech octagon/hexagon ring
function sdHexRing(px, py, radius, thickness) {
  const k = Math.sqrt(3);
  let x = Math.abs(px);
  let y = Math.abs(py);
  const dot = 2 * Math.min((-k * 0.5) * x + 0.5 * y, 0);
  x -= dot * (-k * 0.5);
  y -= dot * 0.5;
  const clamped = Math.max(-radius / k, Math.min(radius / k, x));
  const dist = Math.hypot(x - clamped, y - radius) * Math.sign(y - radius);
  return Math.abs(dist) - thickness;
}

function renderAppIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.6 / size;

  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size - 0.5;
      const idx = (y * size + x) * 4;

      // Squircle / rounded macOS icon card
      const dCard = sdRoundedBox(nx, ny, 0.435, 0.435, 0.115);
      const cardAlpha = 1 - smoothstep(-aa, aa, dCard);
      if (cardAlpha <= 0) continue;

      // Deep midnight-navy radial gradient background
      const distCenter = Math.hypot(nx, ny + 0.06);
      const bgT = clamp01(distCenter / 0.62);
      const bgR = lerp(19, 7, bgT);
      const bgG = lerp(34, 11, bgT);
      const bgB = lerp(58, 22, bgT);
      blendPixel(rgba, idx, bgR, bgG, bgB, cardAlpha);

      // Subtle cyan aura behind snowflake
      const aura = Math.exp(-Math.pow(distCenter / 0.28, 2)) * 0.42;
      blendPixel(rgba, idx, 10, 200, 185, aura * cardAlpha);

      // Soft gold glow near bottom rim
      const goldRimGlow = Math.exp(-Math.pow(Math.hypot(nx, ny - 0.36) / 0.32, 2)) * 0.2;
      blendPixel(rgba, idx, 200, 170, 110, goldRimGlow * cardAlpha);

      // Inner dark bezel border
      const dBezel = Math.abs(dCard + 0.018) - 0.0085;
      const bezelAlpha = 1 - smoothstep(-aa, aa, dBezel);
      if (bezelAlpha > 0) {
        const gt = clamp01((nx + ny) + 0.5);
        blendPixel(
          rgba,
          idx,
          lerp(245, 166, gt),
          lerp(214, 128, gt),
          lerp(144, 68, gt),
          bezelAlpha * 0.92 * cardAlpha
        );
      }

      // Inner hairline cyan ring
      const dHex = sdHexRing(nx, ny, 0.34, 0.009);
      const hexAlpha = 1 - smoothstep(-aa, aa, dHex);
      if (hexAlpha > 0) {
        blendPixel(rgba, idx, 10, 200, 185, hexAlpha * 0.65 * cardAlpha);
      }

      // Outer gold diamond accent vertices around hexagon
      for (let i = 0; i < 6; i++) {
        const ang = (i * Math.PI) / 3 - Math.PI / 2;
        const vx = Math.cos(ang) * 0.388;
        const vy = Math.sin(ang) * 0.388;
        const dv = Math.abs(nx - vx) + Math.abs(ny - vy) - 0.018;
        const va = 1 - smoothstep(-aa, aa, dv);
        if (va > 0) {
          blendPixel(rgba, idx, 240, 210, 140, va * 0.95 * cardAlpha);
        }
      }

      // Soft shadow beneath snowflake
      const dShadow = sdCrestSnowflake(nx, ny - 0.016, 1.0);
      const shadowAlpha = (1 - smoothstep(-0.025, 0.035, dShadow)) * 0.48;
      if (shadowAlpha > 0) {
        blendPixel(rgba, idx, 2, 6, 14, shadowAlpha * cardAlpha);
      }

      // Main crisp Hextech Snowflake (cyan-to-ice-white gradient with gold core)
      const dFlake = sdCrestSnowflake(nx, ny, 1.0);
      const flakeAlpha = 1 - smoothstep(-aa, aa, dFlake);
      if (flakeAlpha > 0) {
        const radT = clamp01(distCenter / 0.28);
        const fr = lerp(240, 28, radT);
        const fg = lerp(252, 224, radT);
        const fb = lerp(255, 210, radT);
        blendPixel(rgba, idx, fr, fg, fb, flakeAlpha * cardAlpha);
      }

      // Center Hextech Gold gem
      const dGem = Math.abs(nx) + Math.abs(ny) - 0.068;
      const gemAlpha = 1 - smoothstep(-aa, aa, dGem);
      if (gemAlpha > 0) {
        const gt = clamp01((nx + ny) * 5 + 0.5);
        blendPixel(
          rgba,
          idx,
          lerp(255, 198, gt),
          lerp(232, 148, gt),
          lerp(168, 66, gt),
          gemAlpha * cardAlpha
        );
      }
      const dCore = Math.abs(nx) + Math.abs(ny) - 0.032;
      const coreAlpha = 1 - smoothstep(-aa, aa, dCore);
      if (coreAlpha > 0) {
        blendPixel(rgba, idx, 255, 252, 240, coreAlpha * cardAlpha);
      }
    }
  }
  return rgba;
}

function renderTrayTemplateIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const aa = 1.25 / size;
  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size - 0.5;
      const idx = (y * size + x) * 4;
      const d = sdCrestSnowflake(nx, ny, 1.48);
      const a = 1 - smoothstep(-aa, aa, d);
      if (a > 0) {
        // Pure black RGB with alpha for macOS template image
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = Math.round(clamp01(a) * 255);
      }
    }
  }
  return rgba;
}

function downsampleRgba(src, srcSize, dstSize) {
  const dst = Buffer.alloc(dstSize * dstSize * 4);
  const scale = srcSize / dstSize;
  for (let dy = 0; dy < dstSize; dy++) {
    const y0 = Math.floor(dy * scale);
    const y1 = Math.min(srcSize, Math.max(y0 + 1, Math.ceil((dy + 1) * scale)));
    for (let dx = 0; dx < dstSize; dx++) {
      const x0 = Math.floor(dx * scale);
      const x1 = Math.min(srcSize, Math.max(x0 + 1, Math.ceil((dx + 1) * scale)));
      let r = 0, g = 0, b = 0, a = 0, count = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const si = (sy * srcSize + sx) * 4;
          const sa = src[si + 3] / 255;
          r += src[si] * sa;
          g += src[si + 1] * sa;
          b += src[si + 2] * sa;
          a += sa;
          count++;
        }
      }
      const di = (dy * dstSize + dx) * 4;
      if (a > 0 && count > 0) {
        dst[di] = Math.round(r / a);
        dst[di + 1] = Math.round(g / a);
        dst[di + 2] = Math.round(b / a);
        dst[di + 3] = Math.round((a / count) * 255);
      }
    }
  }
  return dst;
}

function buildIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(pngEntries.length, 4);

  const dirEntries = [];
  let offset = 6 + pngEntries.length * 16;
  const payloads = [];

  for (const { size, buf } of pngEntries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(buf.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    payloads.push(buf);
    offset += buf.length;
  }

  return Buffer.concat([header, ...dirEntries, ...payloads]);
}

function buildIcns(pngBySize) {
  // Modern macOS ICNS container storing PNG payloads directly (supported since OS X 10.7+)
  const spec = [
    ['icp4', 16],
    ['icp5', 32],
    ['ic11', 32],  // 16x16@2x
    ['icp6', 64],
    ['ic12', 64],  // 32x32@2x
    ['ic07', 128],
    ['ic13', 256], // 128x128@2x
    ['ic08', 256],
    ['ic14', 512], // 256x256@2x
    ['ic09', 512],
    ['ic10', 1024] // 512x512@2x
  ];
  const chunks = [];
  let totalLen = 8;
  for (const [osType, size] of spec) {
    const png = pngBySize[size];
    if (!png) continue;
    const hdr = Buffer.alloc(8);
    hdr.write(osType, 0, 4, 'ascii');
    hdr.writeUInt32BE(8 + png.length, 4);
    chunks.push(hdr, png);
    totalLen += 8 + png.length;
  }
  const fileHdr = Buffer.alloc(8);
  fileHdr.write('icns', 0, 4, 'ascii');
  fileHdr.writeUInt32BE(totalLen, 4);
  return Buffer.concat([fileHdr, ...chunks]);
}

function main() {
  console.log('🎨 Generating PoroMac icons...');
  const masterSize = 1024;
  const masterRgba = renderAppIcon(masterSize);

  const pngBySize = {};
  const sizes = [1024, 512, 256, 128, 64, 48, 32, 16];
  for (const s of sizes) {
    const rgba = s === masterSize ? masterRgba : downsampleRgba(masterRgba, masterSize, s);
    pngBySize[s] = encodePng(s, s, rgba);
  }

  // Main PNG icon
  fs.writeFileSync(path.join(assetsDir, 'icon.png'), pngBySize[1024]);

  // Windows ICO (16, 32, 48, 64, 128, 256)
  const icoBuf = buildIco([16, 32, 48, 64, 128, 256].map((s) => ({ size: s, buf: pngBySize[s] })));
  fs.writeFileSync(path.join(assetsDir, 'icon.ico'), icoBuf);

  // Tray icons
  fs.writeFileSync(path.join(assetsDir, 'tray.png'), pngBySize[32]);
  fs.writeFileSync(path.join(assetsDir, 'trayTemplate.png'), encodePng(18, 18, renderTrayTemplateIcon(18)));
  fs.writeFileSync(path.join(assetsDir, 'trayTemplate@2x.png'), encodePng(36, 36, renderTrayTemplateIcon(36)));

  // macOS ICNS (pure Node container)
  const iconsetDir = path.join(assetsDir, 'PoroMac.iconset');
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  const icnsPath = path.join(assetsDir, 'icon.icns');
  fs.writeFileSync(icnsPath, buildIcns(pngBySize));

  console.log('✅ Icons generated in', assetsDir);
}

main();
