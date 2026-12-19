#!/usr/bin/env node
/*
 * Regenerates the site icons in public/.
 *
 *   Nimbus Math (the homepage, before "redirect"):
 *     math-icon.svg, math-icon.ico, math-icon-180.png, math-icon-192.png, math-icon-512.png
 *   New Tab (the desktop page, after "redirect"): a generic grey tile with a white circle
 *     favicon.svg, favicon.ico, apple-touch-icon.png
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

// Nimbus Math: solid blue tile, white + − × =
const MATH = (r = 14) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="${r}" fill="#2563eb"/><g fill="none" stroke="#fff" stroke-width="4.6" stroke-linecap="round"><path d="M21 13.5v14M14 20.5h14M36 20.5h14M16.3 37.8l9.4 9.4M25.7 37.8l-9.4 9.4M36 38.8h14M36 46.2h14"/></g></svg>`;
// New Tab: light grey tile, white disc, grey ring.
const TAB = (r = 12) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="${r}" fill="#bdc1c6"/><circle cx="32" cy="32" r="21" fill="#fff"/><circle cx="32" cy="32" r="8.5" fill="none" stroke="#bdc1c6" stroke-width="4"/></svg>`;

function findBrowser() {
  const c = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  const hit = c.find(p => fs.existsSync(p));
  if (!hit) { console.error('Chrome/Edge not found; set CHROME_PATH.'); process.exit(1); }
  return hit;
}
const browser = await chromium.launch({ executablePath: findBrowser() });
const page = await browser.newPage();
async function png(svg, size) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
}
async function ico(svg, file) {
  const sizes = [16, 32, 48], pngs = [];
  for (const s of sizes) pngs.push(await png(svg, s));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let off = head.length;
  pngs.forEach((b, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(sizes[i], e); head.writeUInt8(sizes[i], e + 1); head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(b.length, e + 8); head.writeUInt32LE(off, e + 12); off += b.length;
  });
  fs.writeFileSync(path.join(OUT, file), Buffer.concat([head, ...pngs]));
}
const write = (f, d) => { fs.writeFileSync(path.join(OUT, f), d); console.log('wrote public/' + f); };

write('math-icon.svg', MATH() + '\n');
await ico(MATH(12), 'math-icon.ico'); console.log('wrote public/math-icon.ico');
write('math-icon-180.png', await png(MATH(0), 180)); // iOS rounds the corners itself
write('math-icon-192.png', await png(MATH(), 192));
write('math-icon-512.png', await png(MATH(), 512));

write('favicon.svg', TAB() + '\n');
await ico(TAB(10), 'favicon.ico'); console.log('wrote public/favicon.ico');
write('apple-touch-icon.png', await png(TAB(0), 180));
await browser.close();
