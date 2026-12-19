#!/usr/bin/env node
/*
 * Opens every deployed game in a real (headless) Chrome and records the files each game asks its
 * own folder for but does not get (HTTP 404). Some games build file names at run time, which the
 * build's static check (scripts/check-games.mjs) cannot see; this catches those.
 *
 *   npm run build:pages && npm run preview:pages      (in another terminal; or use the live site)
 *   npm run audit:games -- http://127.0.0.1:8788      (default: https://nimbus-os.pages.dev)
 *
 * Options: --source=Truffled|CKV (default Truffled), --wait=12000 (ms per game), --jobs=6
 * Needs Chrome or Edge installed (set CHROME=path\to\chrome.exe if it isn't found).
 *
 * Writes cloudflare/game-status.json. The build re-checks every file listed there and only marks a
 * game while at least one of its files is still absent, so adding the files clears the mark.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => (args.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const BASE = (args.find(a => /^https?:/.test(a)) || 'https://nimbus-os.pages.dev').replace(/\/$/, '');
const SOURCE = opt('source', 'Truffled'), WAIT = +opt('wait', 12000), JOBS = +opt('jobs', 6);
const CRITICAL = /\.(js|mjs|swf|wasm|data|unityweb|pck|zip|cch|gz|br|json|mem|bin)(\.part\d+)?$/i;

let chromium;
try { ({ chromium } = await import('playwright-core')); } catch {
  console.error('playwright-core is missing: run "npm install" first.'); process.exit(1);
}
const exe = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
if (!exe) { console.error('No Chrome or Edge found. Set CHROME to its path.'); process.exit(1); }

const catalog = await (await fetch(BASE + '/arcade/catalog.json')).json();
const games = catalog.games.filter(g => g.source === SOURCE);
console.log(`Checking ${games.length} ${SOURCE} games on ${BASE} (${WAIT / 1000}s each, ${JOBS} at a time)…`);

const browser = await chromium.launch({ executablePath: exe, headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--mute-audio'] });
const found = {};
let next = 0, done = 0;
async function worker() {
  while (next < games.length) {
    const g = games[next++];
    const folder = decodeURI(g.url).replace(/[^/]*$/, '');
    const ctx = await browser.newContext({ viewport: { width: 960, height: 600 } });
    const page = await ctx.newPage();
    const miss = new Set();
    page.on('response', r => {
      if (r.status() !== 404) return;
      const u = new URL(r.url());
      if (u.origin !== BASE) return;
      const p = decodeURIComponent(u.pathname);
      if (p.startsWith(folder) && CRITICAL.test(p)) miss.add(p);
    });
    try {
      await page.goto(BASE + g.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForTimeout(WAIT);
    } catch { /* slow or broken page: record what we saw */ }
    if (miss.size) found[g.url] = [...miss].sort();
    await ctx.close().catch(() => {});
    if (++done % 25 === 0) console.log(`  ${done}/${games.length}`);
  }
}
await Promise.all(Array.from({ length: JOBS }, worker));
await browser.close();

// Pages serves "/x.html" at "/x": store the repository path so the build can look the files up.
const statusFile = path.join(ROOT, 'cloudflare/game-status.json');
const prev = fs.existsSync(statusFile) ? JSON.parse(fs.readFileSync(statusFile, 'utf8')) : {};
const missing = { ...(prev.missing || {}) };
for (const g of games) delete missing[g.url];
Object.assign(missing, found);
fs.writeFileSync(statusFile, JSON.stringify({
  about: 'Files deployed games requested from their own folder and did not get (HTTP 404), seen by scripts/audit-games.mjs in Chrome. The build re-checks them; a game is only marked while a listed file is still absent.',
  checked: new Date().toISOString().slice(0, 10), base: BASE, missing,
}, null, 1) + '\n');
console.log(`${Object.keys(found).length} of ${games.length} ${SOURCE} games asked for files that are not there -> cloudflare/game-status.json`);
