#!/usr/bin/env node
/*
 * Builds the Cloudflare Pages output folder (dist/) for Nimbus OS.
 *
 *   npm run build:pages      -> dist/  (deploy this folder to Cloudflare Pages)
 *   npm run rights:report    -> CLOUDFLARE_RIGHTS_REVIEW.md only, no build
 *
 * What goes into dist/ (the same URLs server.js serves today):
 *   /index.html                      <- index.html (Nimbus Math home page)
 *   /desktop                         <- desktop.html (Nimbus OS desktop, opened by typing "redirect")
 *   /ntp/...                         <- public/ntp/ (Nimbus Math, loaded by the New Tab page)
 *   /social/...                      <- public/social/ (Nimbus Accounts, Chat, Multiplayer; loaded on demand)
 *   /movies/...                      <- public/movies/ (Nimbus Movies app; loaded on demand)
 *   /movies-api/...                  <- public/movies-api/ (Nimbus Movies API docs and status page)
 *   /favicon.ico, /favicon.svg, /apple-touch-icon.png, /icon-*.png, /site.webmanifest  <- public/
 *   /arcade/catalog.json             <- public/arcade/catalog.json (minus excluded titles)
 *   /arcade/truffled/...             <- Nimbus-Truffled-Games/public/arcade/truffled/
 *   /arcade/truffled-covers/...      <- Nimbus-Truffled-Games/public/arcade/truffled-covers/
 *   /arcade/ckv/...                  <- Nimbus-CKV-games/ckv-main/ckv/
 *   /arcade/ckv-covers/...           <- Nimbus-CKV-games/ckv-main/covers/
 *   /sw.js, /scramjet/, /controller/, /libcurl/   <- Scramjet client files from node_modules
 *   /seraph/storage/ruffle/          <- Ruffle (Flash emulator) from node_modules/@ruffle-rs/ruffle;
 *                                       Truffled Flash games load it from this path
 *   _headers, _redirects, _routes.json, 404.html, _worker.js/  <- Cloudflare Pages config (cloudflare/; _worker.js/ = _worker.js + movies-api.js + modern-movies.js)
 *
 * Everything else (the /p/ proxy, /nimbus-proxy/*, the /wisp/ WebSocket) is forwarded to the
 * Render backend by dist/_worker.js (from cloudflare/_worker.js). Source files are only read, never modified.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { findMissingFiles } from './check-games.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'dist');
const require = createRequire(import.meta.url);
const REPORT_ONLY = process.argv.includes('--report');

// Cloudflare Pages limits (free plan): https://developers.cloudflare.com/pages/platform/limits/
const MAX_FILES = 20000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;

// Design/source files that browsers never request. Skipping them only saves upload size.
const SKIP_EXT = new Set(['.psd', '.tps']);
const SKIP_NAMES = new Set(['.gitignore', 'gitignore', '.DS_Store', 'Thumbs.db']);

// Extensions Cloudflare Pages serves with a correct Content-Type out of the box.
const KNOWN_EXT = new Set(['.html', '.htm', '.js', '.mjs', '.cjs', '.css', '.less', '.json', '.map', '.webmanifest', '.manifest',
  '.png', '.jpg', '.jpeg', '.jfif', '.gif', '.webp', '.avif', '.svg', '.ico', '.bmp', '.wasm', '.mp3', '.ogg', '.wav', '.m4a',
  '.mp4', '.webm', '.woff', '.woff2', '.ttf', '.otf', '.eot', '.xml', '.txt', '.md', '.csv', '.data', '.bin', '.swf', '.zip']);

// File types Cloudflare Pages does not recognise but browsers need typed correctly. The build adds
// an exact-path Content-Type rule to _headers for each such file.
const MIME_FIX = { '.jfif': 'image/jpeg', '.pjpeg': 'image/jpeg', '.pjp': 'image/jpeg', '.less': 'text/css; charset=utf-8',
  '.unityweb': 'application/octet-stream', '.data': 'application/octet-stream' };
const MAX_HEADER_RULES = 100;
const typeFixes = [];   // [urlPath, contentType]

const COLLECTIONS = [
  { url: '/arcade/truffled/', src: 'Nimbus-Truffled-Games/public/arcade/truffled' },
  { url: '/arcade/truffled-covers/', src: 'Nimbus-Truffled-Games/public/arcade/truffled-covers' },
  { url: '/arcade/ckv/', src: 'Nimbus-CKV-games/ckv-main/ckv' },
  { url: '/arcade/ckv-covers/', src: 'Nimbus-CKV-games/ckv-main/covers' },
];

const SCRAMJET = [
  { url: '/scramjet/', pkg: '@mercuryworkshop/scramjet' },
  { url: '/controller/', pkg: '@mercuryworkshop/scramjet-controller' },
  { url: '/libcurl/', pkg: '@mercuryworkshop/libcurl-transport' },
];

const fail = msg => { console.error('\n[build:pages] ERROR: ' + msg + '\n'); process.exit(1); };
const rel = p => path.relative(ROOT, p).split(path.sep).join('/');

/* ---------------- catalog + rights review ---------------- */
const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/arcade/catalog.json'), 'utf8'));
const rights = JSON.parse(fs.readFileSync(path.join(ROOT, 'cloudflare/excluded-games.json'), 'utf8'));
const titleKey = name => String(name).toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(webport|game)$/, '') || String(name).toLowerCase();
const isWebport = g => /web\s*port/i.test(g.name) || /webport/i.test(g.url);
const allow = new Set((rights.allow || []).map(titleKey));
const rules = (rights.rules || []).map(r => ({ reason: r.reason, res: r.patterns.map(p => new RegExp(p)) }));

function exclusionReason(g) {
  const key = titleKey(g.name);
  if (allow.has(key)) return null;
  if (rights.excludeAllWebports && isWebport(g)) return rights.webportReason;
  for (const r of rules) if (r.res.some(re => re.test(key))) return r.reason;
  return null;
}
const excluded = new Map(); // game -> reason
for (const g of catalog.games) { const why = exclusionReason(g); if (why) excluded.set(g, why); }
// Keep both collections consistent: if a title is excluded as a web port in one collection,
// the same title in the other collection is excluded too.
const webportKeys = new Set([...excluded].filter(([, why]) => why === rights.webportReason).map(([g]) => titleKey(g.name)));
for (const g of catalog.games) {
  if (!excluded.has(g) && !allow.has(titleKey(g.name)) && webportKeys.has(titleKey(g.name))) excluded.set(g, rights.webportReason + ' (same title as an excluded web port)');
}
const included = catalog.games.filter(g => !excluded.has(g));

function writeReport() {
  const bySource = (list, s) => list.filter(g => g.source === s);
  const groups = new Map();
  for (const [g, why] of excluded) { const k = why.replace(/ \(same title.*$/, ''); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(g); }
  let md = `# Cloudflare Pages: game rights review\n\n` +
    `Generated by \`npm run rights:report\` from \`cloudflare/excluded-games.json\`. Do not edit by hand.\n\n` +
    `Nimbus OS should only publish games you own or have permission to distribute. The titles below are **not deployed to Cloudflare Pages** ` +
    `because they are recognisably commercial products, console ROMs or unofficial ports, where a redistribution licence is very unlikely. ` +
    `Their files are **untouched** in this repository (and are still served by the Render server and stored in GitHub, which you should review too).\n\n` +
    `If you do hold the rights or written permission for a title, add its key to \`allow\` in \`cloudflare/excluded-games.json\` and rebuild.\n\n` +
    `| | Truffled | CKV | Total |\n|---|---:|---:|---:|\n` +
    `| Catalog entries | ${bySource(catalog.games, 'Truffled').length} | ${bySource(catalog.games, 'CKV').length} | ${catalog.games.length} |\n` +
    `| Deployed to Pages | ${bySource(included, 'Truffled').length} | ${bySource(included, 'CKV').length} | ${included.length} |\n` +
    `| Held back for review | ${bySource([...excluded.keys()], 'Truffled').length} | ${bySource([...excluded.keys()], 'CKV').length} | ${excluded.size} |\n\n`;
  for (const [why, list] of groups) {
    md += `## ${why} (${list.length})\n\n| Title | Key | Collection | Path |\n|---|---|---|---|\n`;
    for (const g of list.sort((a, b) => a.name.localeCompare(b.name))) md += `| ${g.name.replace(/\|/g, '\\|')} | \`${titleKey(g.name)}\` | ${g.source} | \`${g.url}\` |\n`;
    md += '\n';
  }
  md += `## Deployed titles still need your confirmation\n\n` +
    `The remaining ${included.length} titles are mostly free browser / Flash-era games. They are still third-party works, so only keep ` +
    `them deployed if you have permission to distribute them; otherwise add their keys to a rule in \`cloudflare/excluded-games.json\`.\n\n` +
    `Note: most CKV entries are small wrapper pages that download the actual game from third-party CDNs (cdn.jsdelivr.net, ` +
    `rawcdn.githack.com, GitHub) and include a third-party Google Analytics tag (\`G-LM67KGEJRK\`) that is not yours. ` +
    `They were left unmodified as requested.\n`;
  fs.writeFileSync(path.join(ROOT, 'CLOUDFLARE_RIGHTS_REVIEW.md'), md);
  console.log(`[rights] ${excluded.size} titles held back, ${included.length} deployed -> CLOUDFLARE_RIGHTS_REVIEW.md`);
}

if (REPORT_ONLY) { writeReport(); process.exit(0); }

/* ---------------- work out which game files to leave out ---------------- */
// Truffled: one folder per game. Leave a folder out only if every catalog entry using it is excluded.
// CKV: single-page games in a shared folder. Leave out the entry page and its numbered sibling pages
// (e.g. pokemonemerald.html + pokemonemerald2.html), never shared asset folders.
const skipPaths = new Set();   // URL paths (files) or URL prefixes ending in '/'
const usedBy = new Map();
const dirOf = g => {
  const m = g.url.match(/^\/arcade\/truffled\/([^/]+)\//);
  return m ? '/arcade/truffled/' + m[1] + '/' : null;
};
for (const g of catalog.games) { const d = dirOf(g); if (d) { if (!usedBy.has(d)) usedBy.set(d, []); usedBy.get(d).push(g); } }
for (const [d, list] of usedBy) if (list.every(g => excluded.has(g))) skipPaths.add(d);
const keptUrls = new Set(included.map(g => decodeURI(g.url)));
const keptImages = new Set(included.map(g => g.image && decodeURI(g.image)).filter(Boolean));
const ckvDir = path.join(ROOT, 'Nimbus-CKV-games/ckv-main/ckv');
const ckvFiles = fs.readdirSync(ckvDir);
for (const g of excluded.keys()) {
  if (g.image && !keptImages.has(decodeURI(g.image))) skipPaths.add(decodeURI(g.image));
  const m = decodeURI(g.url).match(/^\/arcade\/ckv\/([^/]+)\.html$/);
  if (m) {
    const sibling = new RegExp('^' + m[1].toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\d*\\.html$');
    for (const f of ckvFiles) {
      const u = '/arcade/ckv/' + f;
      if (sibling.test(f.toLowerCase()) && !keptUrls.has(u)) skipPaths.add(u);
    }
  }
}
const skipped = urlPath => skipPaths.has(urlPath) || [...skipPaths].some(p => p.endsWith('/') && urlPath.startsWith(p));

/* ---------------- copy ---------------- */
let fileCount = 0, byteCount = 0, skippedFiles = 0, skippedBytes = 0;
const oversize = [], unknownExt = new Map();

function copyFile(src, dest) {
  const st = fs.statSync(src);
  if (st.size > MAX_FILE_BYTES) oversize.push(`${rel(src)} (${(st.size / 1048576).toFixed(1)} MiB)`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  fileCount++; byteCount += st.size;
  const ext = path.extname(src).toLowerCase();
  if (!KNOWN_EXT.has(ext)) unknownExt.set(ext || '(none)', (unknownExt.get(ext || '(none)') || 0) + 1);
}

function copyTree(srcDir, urlPrefix) {
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const src = path.join(srcDir, ent.name);
    const url = urlPrefix + ent.name + (ent.isDirectory() ? '/' : '');
    if (ent.isDirectory()) { if (skipped(url)) { skippedFiles += countFiles(src); continue; } copyTree(src, url); continue; }
    if (!ent.isFile()) continue;
    if (SKIP_NAMES.has(ent.name) || SKIP_EXT.has(path.extname(ent.name).toLowerCase()) || skipped(url)) {
      skippedFiles++; skippedBytes += fs.statSync(src).size; continue;
    }
    copyFile(src, path.join(OUT, ...url.split('/').filter(Boolean)));
    const fix = MIME_FIX[path.extname(ent.name).toLowerCase()];
    if (fix && !/octet-stream/.test(fix)) typeFixes.push([url, fix]);
  }
}
function countFiles(dir) {
  let n = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) n += countFiles(p); else { n++; skippedBytes += fs.statSync(p).size; }
  }
  return n;
}

// Cloudflare Pages serves "/x.html" at "/x" and "/x/index.html" at "/x/" (it 308-redirects the
// .html form). Point catalog entries straight at the final address so opening a game skips a redirect.
function prettyURL(u) {
  if (/\/index\.html$/i.test(u)) return u.replace(/index\.html$/i, '');
  if (/\.html$/i.test(u)) return u.replace(/\.html$/i, '');
  return u;
}

const t0 = Date.now();
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

copyFile(path.join(ROOT, 'index.html'), path.join(OUT, 'index.html'));
copyFile(path.join(ROOT, 'desktop.html'), path.join(OUT, 'desktop.html'));
// New Tab page: Nimbus Math module, site icons and the web app manifest.
copyTree(path.join(ROOT, 'public/ntp'), '/ntp/');
copyTree(path.join(ROOT, 'public/social'), '/social/');
// Nimbus Movies "Modern" catalog: refreshed from the official studio channels when the build has a
// YOUTUBE_API_KEY (Cloudflare Pages -> Settings -> Variables). Without one, or if YouTube fails,
// the committed public/movies/modern-catalog.json is deployed as it is.
if (process.env.YOUTUBE_API_KEY && !REPORT_ONLY) {
  try { const { syncModernMovies } = await import('./sync-modern-movies.mjs'); await syncModernMovies(); }
  catch (e) { console.warn(`Modern movie catalog not refreshed (${e.message}); deploying the committed one.`); }
}
copyTree(path.join(ROOT, 'public/movies'), '/movies/');          // Nimbus Movies app and modern catalog (loaded on demand)
copyTree(path.join(ROOT, 'public/movies-api'), '/movies-api/');  // Nimbus Movies API docs and status page
const ROOT_FILES = ['favicon.ico', 'favicon.svg', 'apple-touch-icon.png', 'math-icon.ico', 'math-icon.svg', 'math-icon-180.png', 'math-icon-192.png', 'math-icon-512.png', 'site.webmanifest'];
for (const f of ROOT_FILES) {
  if (!fs.existsSync(path.join(ROOT, 'public', f))) fail(`public/${f} is missing (regenerate icons with: node scripts/build-icons.mjs)`);
  copyFile(path.join(ROOT, 'public', f), path.join(OUT, f));
}
for (const c of COLLECTIONS) {
  const src = path.join(ROOT, c.src);
  if (!fs.existsSync(src)) fail(`Game folder missing: ${c.src}`);
  copyTree(src, c.url);
}

// Scramjet / Wisp client files. Only top-level files are served, exactly as server.js does.
for (const s of SCRAMJET) {
  // Same folder server.js serves from (node_modules/<pkg>/dist).
  const dir = path.join(ROOT, 'node_modules', ...s.pkg.split('/'), 'dist');
  if (!fs.existsSync(dir)) fail(`${s.pkg} is not installed (${rel(dir)} missing). Run "npm ci" (Cloudflare Pages does this automatically) before "npm run build:pages".`);
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.isFile() && /^[\w.-]+$/.test(ent.name) && !ent.name.startsWith('.') && !ent.name.endsWith('.d.ts')) copyFile(path.join(dir, ent.name), path.join(OUT, s.url.slice(1), ent.name));
  }
}
fs.writeFileSync(path.join(OUT, 'sw.js'), require(path.join(ROOT, 'lib/sw-source.js')));
fileCount++;

// Ruffle, the open-source Flash emulator (MIT / Apache-2.0). Truffled's Flash games load it from
// /seraph/storage/ruffle/ruffle.js, a path of the original Truffled website that was never in this repository.
const RUFFLE = path.join(ROOT, 'node_modules', '@ruffle-rs', 'ruffle');
if (!fs.existsSync(path.join(RUFFLE, 'ruffle.js'))) fail('@ruffle-rs/ruffle is not installed. Run "npm ci" before "npm run build:pages".');
for (const ent of fs.readdirSync(RUFFLE, { withFileTypes: true })) {
  if (ent.isFile() && /\.(js|wasm)$|^LICENSE/.test(ent.name)) copyFile(path.join(RUFFLE, ent.name), path.join(OUT, 'seraph', 'storage', 'ruffle', ent.name));
}

// Games whose own files are not in the repository (they fail on Render too). The Game Library marks them.
// Two sources: a static look at each game page, and files a real browser saw missing
// (cloudflare/game-status.json, written by scripts/audit-games.mjs), re-checked here so added files clear the mark.
const broken = findMissingFiles(OUT, included);
const statusFile = path.join(ROOT, 'cloudflare/game-status.json');
const seenMissing = fs.existsSync(statusFile) ? JSON.parse(fs.readFileSync(statusFile, 'utf8')).missing || {} : {};
for (const g of included) {
  const files = seenMissing[prettyURL(g.url)] || seenMissing[g.url];
  const still = (files || []).filter(f => !fs.existsSync(path.join(OUT, ...f.split('/').filter(Boolean))));
  if (still.length) broken.set(g, [...new Set([...(broken.get(g) || []), ...still])]);
}

// Catalog for the Pages copy: excluded titles removed, URLs pointed at their final Pages address.
const pagesCatalog = { ...catalog, games: included.map(g => ({ ...g, url: prettyURL(g.url), ...(broken.has(g) ? { missing: 1 } : {}) })) };
fs.writeFileSync(path.join(OUT, 'arcade/catalog.json'), JSON.stringify(pagesCatalog));
fileCount++;

// Check every catalog entry and cover actually exists in dist/ before deploying.
const missing = [];
const exists = u => fs.existsSync(path.join(OUT, ...decodeURI(u).split('/').filter(Boolean)));
for (const g of included) {
  if (!exists(g.url)) missing.push(`game  ${g.name}: ${g.url}`);
  if (g.image && !exists(g.image)) missing.push(`cover ${g.name}: ${g.image}`);
}

// Cloudflare Pages config files.
for (const f of ['_headers', '_redirects', '404.html']) { fs.copyFileSync(path.join(ROOT, 'cloudflare', f), path.join(OUT, f)); }
// The Pages worker is a directory (dist/_worker.js/index.js + its modules) so it can import the movies API.
fs.mkdirSync(path.join(OUT, '_worker.js'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'cloudflare', '_worker.js'), path.join(OUT, '_worker.js', 'index.js'));
for (const f of ['movies-api.js', 'modern-movies.js']) fs.copyFileSync(path.join(ROOT, 'cloudflare', f), path.join(OUT, '_worker.js', f));
const baseRules = fs.readFileSync(path.join(OUT, '_headers'), 'utf8').split(/\r?\n/).filter(l => l.startsWith('/')).length;
if (baseRules + typeFixes.length > MAX_HEADER_RULES) fail(`_headers would have ${baseRules + typeFixes.length} rules; Cloudflare Pages allows ${MAX_HEADER_RULES}.`);
if (typeFixes.length) {
  // _headers matches the URL-encoded request path, so encode spaces etc.
  fs.appendFileSync(path.join(OUT, '_headers'), '\n# Generated by scripts/build-pages.mjs: correct types for file extensions Pages does not know.\n' +
    typeFixes.map(([u, t]) => `${encodeURI(u)}\n  ! Content-Type\n  Content-Type: ${t}\n`).join(''));
}
// Requests matching "exclude" are served straight from the CDN and never run the Function.
// Everything else (/p/*, /nimbus-proxy/*, /wisp/*, ...) runs _worker.js -> Render.
fs.writeFileSync(path.join(OUT, '_routes.json'), JSON.stringify({
  version: 1,
  include: ['/*'],
  exclude: ['/', '/index.html', '/desktop', '/desktop.html', '/arcade/*', '/truffled/*', '/covers/*', '/scramjet/*', '/controller/*', '/libcurl/*', '/seraph/*', '/ntp/*', '/social/*', '/movies/*', '/movies-api/*',
    '/sw.js', '/404.html', ...ROOT_FILES.map(f => '/' + f)],
}, null, 2));
fileCount += 5;

/* ---------------- report ---------------- */
writeReport();
function writeGameStatus() {
  const list = [...broken].sort(([a], [b]) => a.source.localeCompare(b.source) || a.name.localeCompare(b.name));
  const cell = s => String(s).replace(/\|/g, '\\|');
  let md = '# Game status: games with files missing from this repository\n\n' +
    'Generated by `npm run build:pages` (scripts/check-games.mjs). Do not edit by hand.\n\n' +
    `These ${list.length} deployed games load files from their own folder that were never committed to this repository ` +
    '(usually the game itself: a Unity build, a Flash .swf or a WebAssembly module), so they fail the same way on Render. ' +
    'The Game Library labels them "Files missing" and keeps them out of its featured rows. Add the missing files to the ' +
    "game's folder (only if you have the rights to host them) and rebuild; the game is then listed normally again.\n\n" +
    '| Game | Collection | Page | Missing (first 3) |\n|---|---|---|---|\n';
  for (const [g, files] of list) md += `| ${cell(g.name)} | ${g.source} | \`${g.url}\` | ${files.slice(0, 3).map(f => '`' + cell(f) + '`').join('<br>')}${files.length > 3 ? `<br>+${files.length - 3} more` : ''} |\n`;
  fs.writeFileSync(path.join(ROOT, 'CLOUDFLARE_GAME_STATUS.md'), md);
  console.log(`[games] ${list.length} deployed games have files missing from the repository -> CLOUDFLARE_GAME_STATUS.md`);
}
writeGameStatus();
const mb = n => (n / 1048576).toFixed(1) + ' MiB';
console.log(`[build:pages] ${fileCount} files, ${mb(byteCount)} -> dist/  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
console.log(`[build:pages] left out ${skippedFiles} files (${mb(skippedBytes)}): held-back titles and design source files (.psd/.tps)`);
console.log(`[build:pages] catalog: ${included.length} of ${catalog.games.length} games`);
if (unknownExt.size) console.warn('[build:pages] note: uncommon file types (served as application/octet-stream): ' + [...unknownExt].map(([e, n]) => `${e}×${n}`).join(', '));
if (missing.length) {
  console.warn(`[build:pages] WARNING: ${missing.length} catalog paths have no file (these are also missing on Render):`);
  missing.slice(0, 50).forEach(m => console.warn('   ' + m));
}
if (oversize.length) fail(`Cloudflare Pages rejects files over 25 MiB:\n   ${oversize.join('\n   ')}`);
if (fileCount > MAX_FILES) fail(`dist/ has ${fileCount} files; Cloudflare Pages allows ${MAX_FILES} per deployment.`);
