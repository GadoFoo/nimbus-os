#!/usr/bin/env node
/*
 * Regenerates the site icons in public/ from the artwork below:
 *   favicon.ico (16/32/48), icon-192.png, icon-512.png, icon-maskable-512.png, apple-touch-icon.png
 * public/favicon.svg is hand-written (it adapts to light and dark tab strips) and is not touched.
 *
 *   node scripts/build-icons.mjs
 *
 * Needs Google Chrome or Microsoft Edge installed (rendered with playwright-core, a devDependency).
 * The output is committed, so neither Render nor Cloudflare Pages runs this.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public');

// Keep in step with public/favicon.svg.
const GLYPH = 'M3.6 9.2a3 3 0 0 1 3-3h18.8a3 3 0 0 1 3 3v13.6a3 3 0 0 1-3 3H6.6a3 3 0 0 1-3-3z M3.6 11.6h24.8 M13 6.6v4.8M16 15v7M12.5 18.5h7';

// Tab-strip icon: transparent, mid-grey glyph that reads on both light and dark tab strips.
const tabIcon = (stroke, width) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="${GLYPH}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Home-screen / bookmark tile: dark rounded tile with a light glyph. `pad` shrinks the glyph (maskable safe zone).
const tile = (radius, pad) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b2f3a"/><stop offset="1" stop-color="#16181f"/></linearGradient></defs>
    <rect width="512" height="512" rx="${radius}" fill="url(#g)"/>
    <g transform="translate(${256 - (512 - 2 * pad) / 2} ${256 - (512 - 2 * pad) / 2}) scale(${(512 - 2 * pad) / 32})">
      <path d="${GLYPH}" fill="none" stroke="#e8eaed" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </g></svg>`;

const jobs = [
  { file: 'icon-192.png', size: 192, svg: tile(96, 104) },
  { file: 'icon-512.png', size: 512, svg: tile(96, 104) },
  { file: 'icon-maskable-512.png', size: 512, svg: tile(0, 150) },
  { file: 'apple-touch-icon.png', size: 180, svg: tile(0, 104) }, // iOS rounds the corners itself
];
const icoSizes = [16, 32, 48];

function findBrowser() {
  const c = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const hit = c.find(p => fs.existsSync(p));
  if (!hit) { console.error('Chrome/Edge not found; set CHROME_PATH.'); process.exit(1); }
  return hit;
}

const browser = await chromium.launch({ executablePath: findBrowser() });
const page = await browser.newPage();
async function render(svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}

for (const j of jobs) {
  fs.writeFileSync(path.join(OUT, j.file), await render(j.svg, j.size));
  console.log('wrote public/' + j.file);
}

// favicon.ico with PNG-encoded entries (supported by every current browser).
const pngs = [];
for (const s of icoSizes) pngs.push(await render(tabIcon('#80868b', s <= 16 ? 2.9 : 2.5), s));
const header = Buffer.alloc(6 + 16 * pngs.length);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
let offset = header.length;
pngs.forEach((png, i) => {
  const s = icoSizes[i], e = 6 + 16 * i;
  header.writeUInt8(s, e); header.writeUInt8(s, e + 1); header.writeUInt8(0, e + 2); header.writeUInt8(0, e + 3);
  header.writeUInt16LE(1, e + 4); header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(png.length, e + 8); header.writeUInt32LE(offset, e + 12);
  offset += png.length;
});
fs.writeFileSync(path.join(OUT, 'favicon.ico'), Buffer.concat([header, ...pngs]));
console.log('wrote public/favicon.ico (' + icoSizes.join(', ') + ')');
await browser.close();
