import { deflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = join(root, 'site');
const config = JSON.parse(readFileSync(join(siteDir, 'site.json'), 'utf8'));

const BANNED = [
  'leverage',
  'seamless',
  'robust',
  'delve',
  'synergy',
  'game-changer',
  'game changer',
  'cutting-edge',
  'cutting edge',
  'next-gen',
  'world-class',
  'best-in-class',
  'holistic',
  'streamline',
  'revolutionary',
  'paradigm',
  'empower',
  'ecosystem',
  'foster',
  'turnkey',
  'unleash',
];

const GLYPHS = {
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  W: ['10001', '10001', '10001', '10101', '10101', '10101', '01010'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
};

function assertClean(label, text) {
  if (text.includes('\u2014') || text.includes('\u2013') || text.includes('&mdash;')) {
    throw new Error(`${label} contains an em dash or en dash`);
  }
  const lower = text.toLowerCase();
  for (const term of BANNED) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}`, 'i').test(lower)) {
      throw new Error(`${label} contains banned buzzword ${term}`);
    }
  }
}

function esc(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([length, typeBuf, data, crc]);
}

function renderCard(width, height) {
  const pixels = Buffer.alloc(width * height * 3);
  const bg = [7, 18, 23];
  const cyan = [6, 182, 212];
  const ice = [207, 250, 254];
  const text = [231, 246, 248];
  const muted = [159, 184, 192];

  function setPixel(x, y, color) {
    const px = Math.round(x);
    const py = Math.round(y);
    if (px < 0 || py < 0 || px >= width || py >= height) return;
    const offset = (py * width + px) * 3;
    pixels[offset] = color[0];
    pixels[offset + 1] = color[1];
    pixels[offset + 2] = color[2];
  }

  function fill(color) {
    for (let i = 0; i < pixels.length; i += 3) {
      pixels[i] = color[0];
      pixels[i + 1] = color[1];
      pixels[i + 2] = color[2];
    }
  }

  function fillRect(x, y, w, h, color) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    for (let py = y0; py < y0 + h; py += 1) {
      for (let px = x0; px < x0 + w; px += 1) setPixel(px, py, color);
    }
  }

  function drawDisc(cx, cy, radius, color) {
    const r = Math.ceil(radius);
    for (let y = -r; y <= r; y += 1) {
      for (let x = -r; x <= r; x += 1) {
        if (x * x + y * y <= radius * radius) setPixel(cx + x, cy + y, color);
      }
    }
  }

  function drawRing(cx, cy, radius, thickness, color) {
    const outer = radius + thickness / 2;
    const inner = radius - thickness / 2;
    const r = Math.ceil(outer);
    for (let y = -r; y <= r; y += 1) {
      for (let x = -r; x <= r; x += 1) {
        const dist = Math.hypot(x, y);
        if (dist <= outer && dist >= inner) setPixel(cx + x, cy + y, color);
      }
    }
  }

  function drawText(value, x, y, scale, color) {
    let cursor = x;
    for (const char of value) {
      const glyph = GLYPHS[char];
      if (!glyph) throw new Error(`missing glyph for ${char}`);
      glyph.forEach((row, rowIndex) => {
        for (let col = 0; col < row.length; col += 1) {
          if (row[col] === '1') {
            fillRect(cursor + col * scale, y + rowIndex * scale, scale, scale, color);
          }
        }
      });
      cursor += 6 * scale;
    }
    return cursor - x - scale;
  }

  fill(bg);
  drawRing(600, 230, 118, 14, cyan);
  drawRing(600, 230, 78, 4, [34, 211, 238]);
  drawDisc(600, 230, 12, ice);
  for (let i = 0; i <= 150; i += 1) {
    const y = 230 - i;
    drawDisc(600, y, 3, [34, 211, 238]);
  }

  const title = 'AEGIS OS';
  const titleScale = 8;
  const titleWidth = title.length * 6 * titleScale - titleScale;
  drawText(title, Math.round((width - titleWidth) / 2), 400, titleScale, text);

  const byline = 'ALAN WOODYARD';
  const bylineScale = 4;
  const bylineWidth = byline.length * 6 * bylineScale - bylineScale;
  drawText(byline, Math.round((width - bylineWidth) / 2), 490, bylineScale, muted);
  fillRect(460, 548, 280, 4, cyan);

  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    pixels.copy(raw, row + 1, y * width * 3, (y + 1) * width * 3);
  }
  return raw;
}

function png(width, height, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

if (config.owner !== 'Alan Woodyard') {
  throw new Error('site owner must be Alan Woodyard');
}
if (config.imageWidth !== 1200 || config.imageHeight !== 630) {
  throw new Error('social card must be 1200 by 630');
}

const pageUrl = new URL(config.publicUrl);
const imageUrl = config.imageUrl
  ? new URL(config.imageUrl).href
  : new URL(config.image, pageUrl).href;
const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(config.name)}</title>
  <meta name="description" content="${esc(config.description)}">
  <meta name="author" content="${esc(config.owner)}">
  <link rel="author" href="${esc(config.ownerUrl)}">
  <link rel="canonical" href="${esc(pageUrl.href)}">
  <meta property="og:title" content="${esc(config.name)}">
  <meta property="og:description" content="${esc(config.description)}">
  <meta property="og:type" content="website">
  <meta property="og:url" content="${esc(pageUrl.href)}">
  <meta property="og:site_name" content="${esc(config.name)}">
  <meta property="og:image" content="${esc(imageUrl)}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="${config.imageWidth}">
  <meta property="og:image:height" content="${config.imageHeight}">
  <meta property="og:image:alt" content="${esc(config.imageAlt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(config.name)}">
  <meta name="twitter:description" content="${esc(config.description)}">
  <meta name="twitter:image" content="${esc(imageUrl)}">
  <meta name="twitter:image:alt" content="${esc(config.imageAlt)}">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="site.css">
</head>
<body>
  <main>
    <h1>${esc(config.name)}</h1>
    <p>${esc(config.description)}</p>
    <p>Maintained by <a href="${esc(config.ownerUrl)}">${esc(config.owner)}</a>.</p>
    <div class="links">
      <a href="${esc(config.repository)}">GitHub repository</a>
      <a href="${esc(config.ownerUrl)}">${esc(config.owner)}</a>
    </div>
  </main>
</body>
</html>
`;

assertClean('site/index.html', html);
assertClean('site/site.json', JSON.stringify(config));

const image = png(config.imageWidth, config.imageHeight, renderCard(config.imageWidth, config.imageHeight));
if (image.readUInt32BE(16) !== 1200 || image.readUInt32BE(20) !== 630) {
  throw new Error('encoded PNG header is not 1200 by 630');
}

writeFileSync(join(siteDir, 'index.html'), html);
writeFileSync(join(siteDir, config.image), image);
console.log(`wrote site/index.html and site/${config.image} (${config.imageWidth}x${config.imageHeight})`);
