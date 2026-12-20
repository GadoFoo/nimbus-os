#!/usr/bin/env node
/*
 * Smoke test for a Cloudflare Pages build of Nimbus OS.
 *
 *   npm run build:pages
 *   npm start                                    (backend on :8080, stands in for Render)
 *   npx wrangler pages dev dist --port 8788 --binding BACKEND_URL=http://127.0.0.1:8080
 *   node scripts/check-pages.mjs http://127.0.0.1:8788
 *
 * Or against a real deployment:  node scripts/check-pages.mjs https://<project>.pages.dev
 * Checks every catalog game and cover, caching headers, MIME types, legacy paths, and that
 * backend routes (status, /p/ proxy, referer fallback, /wisp/ WebSocket) reach the backend.
 */
const BASE = (process.argv[2] || 'http://127.0.0.1:8788').replace(/\/$/, '');
const SKIP_NET = process.argv.includes('--no-external');
let failures = 0, passes = 0;
const ok = (cond, msg) => { if (cond) passes++; else { failures++; console.log('  FAIL ' + msg); } };
const get = (p, init = {}) => fetch(BASE + p, { redirect: 'manual', ...init });

async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const it = items[i++]; await fn(it); } }));
}

console.log('Checking ' + BASE);

// 1. Desktop page
let r = await get('/');
ok(r.status === 200, `/ -> ${r.status}`);
ok(/text\/html/.test(r.headers.get('content-type')), '/ content-type ' + r.headers.get('content-type'));
ok(/no-cache/.test(r.headers.get('cache-control') || ''), '/ cache-control ' + r.headers.get('cache-control'));
const html = await r.text();
ok(/<title>Nimbus Math<\/title>/.test(html) && html.includes('/ntp/math.js'), '/ is not the Nimbus Math page');
{ const v = (html.match(/MATH_V = '([^']+)'/) || [])[1]; const mr = await get('/ntp/math.js?v=' + v); const src = await mr.text();
  ok(v && mr.status === 200 && src.includes('export function mountNimbusMath'), '/ntp/math.js?v=' + v + ' -> ' + mr.status); }
{ const lr = await get('/ntp/learn.js?v=5'); const ls = await lr.text();
  ok(lr.status === 200 && /javascript/.test(lr.headers.get('content-type') || '') && ls.includes('export function createLearn'), '/ntp/learn.js -> ' + lr.status); }
r = await get('/desktop');
ok(r.status === 200 && (/max-age=300/.test(r.headers.get('cache-control') || '') || r.headers.get('etag')), `/desktop -> ${r.status} ${r.headers.get('cache-control')}`);
const desk = await r.text();
ok(desk.includes('Game Library') && /<title>New Tab<\/title>/.test(desk), '/desktop does not look like the Nimbus OS desktop');

// 1b. New Tab page files: Nimbus Math, icons, manifest (served from the CDN, not the worker)
for (const [p, type] of [['/ntp/math.js', /javascript/], ['/favicon.ico', /image\/(x-icon|vnd\.microsoft\.icon)/], ['/favicon.svg', /image\/svg\+xml/],
  ['/apple-touch-icon.png', /image\/png/], ['/math-icon.svg', /image\/svg\+xml/], ['/math-icon.ico', /image\/(x-icon|vnd\.microsoft\.icon)/], ['/math-icon-192.png', /image\/png/], ['/site.webmanifest', /manifest\+json|application\/json/]]) {
  const fr = await get(p);
  ok(fr.status === 200 && type.test(fr.headers.get('content-type') || ''), `${p} -> ${fr.status} ${fr.headers.get('content-type')}`);
  await fr.arrayBuffer().catch(() => {});
}

// 1c. Nimbus Movies: app code, API docs/status pages, and the API answering as JSON (503 until it's set up)
for (const [p, type, has] of [['/movies/movies.js?v=4', /javascript/, 'export function init'], ['/movies-api/', /text\/html/, 'Nimbus Movies API'],
  ['/movies-api/status', /text\/html/, 'Nimbus Movies API status'], ['/movies-api/docs.js', /javascript/, '/api/movies/health']]) {
  const fr = await get(p); const t = await fr.text();
  ok(fr.status === 200 && type.test(fr.headers.get('content-type') || '') && t.includes(has), `${p} -> ${fr.status} ${fr.headers.get('content-type')}`);
}
ok(desk.includes("import('/movies/movies.js?v=4')"), '/desktop does not load Nimbus Movies');
{ const ar = await get('/api/movies/health'); const ab = await ar.json().catch(() => null);
  ok(ab && (ar.status === 200 ? ab.success === true : ar.status === 503 && ab.success === false), `/api/movies/health -> ${ar.status} ${JSON.stringify(ab).slice(0, 120)}`);
  console.log(`  movies API: ${ar.status === 200 ? ab.data.status : ab?.error?.code || ar.status}`); }

// 2. Catalog
r = await get('/arcade/catalog.json');
ok(r.status === 200, `catalog -> ${r.status}`);
ok(/max-age=300/.test(r.headers.get('cache-control') || ''), 'catalog cache-control ' + r.headers.get('cache-control'));
const catalog = await r.json();
const games = catalog.games || [];
ok(games.length > 0, 'catalog has no games');
console.log(`  catalog: ${games.length} games`);

// 3. Every game page and cover loads directly (no redirect hop), with the right type
const badGames = [], badCovers = [];
await pool(games, 24, async g => {
  const gr = await get(encodeURI(decodeURI(g.url)), { method: 'GET' });
  if (gr.status !== 200 || !/text\/html/.test(gr.headers.get('content-type') || '')) badGames.push(`${g.name} ${g.url} -> ${gr.status} ${gr.headers.get('content-type')} ${gr.headers.get('location') || ''}`);
  await gr.arrayBuffer().catch(() => {});
  if (g.image) {
    const ir = await get(encodeURI(decodeURI(g.image)), { method: 'HEAD' });
    if (ir.status !== 200 || !/^image\//.test(ir.headers.get('content-type') || '')) badCovers.push(`${g.name} ${g.image} -> ${ir.status} ${ir.headers.get('content-type')}`);
  }
});
ok(!badGames.length, `${badGames.length} games failed:\n    ` + badGames.slice(0, 20).join('\n    '));
ok(!badCovers.length, `${badCovers.length} covers failed:\n    ` + badCovers.slice(0, 20).join('\n    '));
console.log(`  games ok: ${games.length - badGames.length}/${games.length}, covers ok: ${games.filter(g => g.image).length - badCovers.length}/${games.filter(g => g.image).length}`);

// 4. Caching + MIME for game assets
const firstTruffled = games.find(g => g.url.startsWith('/arcade/truffled/'));
if (firstTruffled) {
  r = await get(encodeURI(decodeURI(firstTruffled.url)));
  ok(/max-age=86400/.test(r.headers.get('cache-control') || ''), 'game cache-control ' + r.headers.get('cache-control'));
  await r.arrayBuffer();
}
// Game scripts carry an ETag, so an unchanged file comes back as a 304 instead of a download.
// (Pages sends no ETag for HTML pages; those rely on max-age instead.)
const asset = '/arcade/truffled/2048/js/grid.js';
r = await get(asset);
const etag = r.headers.get('etag'); await r.arrayBuffer();
ok(r.status === 200 && !!etag, `${asset} -> ${r.status}, ETag ${etag}`);
if (etag) { const r2 = await get(asset, { headers: { 'if-none-match': etag } }); ok(r2.status === 304, 'revalidation did not return 304 but ' + r2.status); }
const cover = games.find(g => g.image);
if (cover) { r = await get(encodeURI(decodeURI(cover.image)), { method: 'HEAD' }); ok(/max-age=604800/.test(r.headers.get('cache-control') || ''), 'cover cache-control ' + r.headers.get('cache-control')); }
for (const [p, type] of [['/sw.js', 'javascript'], ['/scramjet/scramjet.js', 'javascript'], ['/controller/controller.api.js', 'javascript'],
  ['/controller/controller.sw.js', 'javascript'], ['/libcurl/index.js', 'javascript']]) {
  r = await get(p, { method: 'HEAD' });
  ok(r.status === 200 && (r.headers.get('content-type') || '').includes(type), `${p} -> ${r.status} ${r.headers.get('content-type')}`);
  ok(/no-cache/.test(r.headers.get('cache-control') || ''), `${p} cache-control ${r.headers.get('cache-control')}`);
}
r = await get('/arcade/truffled/vampiresurvivorswebport/index.html', { method: 'HEAD' });
ok(r.status === 404, 'held-back game should not be deployed, got ' + r.status);

// 5. Old .html address still works (redirects once to the clean address)
const ckv = games.find(g => g.url.startsWith('/arcade/ckv/'));
if (ckv) { r = await get(ckv.url + '.html', { method: 'HEAD' }); ok([301, 308].includes(r.status) && r.headers.get('location'), `${ckv.url}.html -> ${r.status}`); }

// 6. Legacy aliases served from the CDN
r = await get('/truffled/2048/', { method: 'HEAD' });
ok(r.status === 200, '/truffled/2048/ -> ' + r.status);
r = await get('/covers/2048.webp', { method: 'HEAD' });
ok(r.status === 200 && /image/.test(r.headers.get('content-type') || ''), '/covers/2048.webp -> ' + r.status);

// 7. Backend routes go through the Function to the Node server
r = await get('/nimbus-proxy/status', { headers: { 'cache-control': 'no-cache' } });
const status = r.status === 200 ? await r.json() : null;
ok(status && (status.ok || status.locked), 'nimbus-proxy/status -> ' + r.status);
console.log('  backend status: ' + JSON.stringify(status));
if (status && status.ok && !SKIP_NET) {
  r = await get(status.prefix + 'https:/example.com/', { headers: { 'sec-fetch-dest': 'iframe', accept: 'text/html' } });
  const body = await r.text();
  ok(r.status === 200 && body.includes('Example Domain') && body.includes('nimbus'), 'classic proxy /p/ -> ' + r.status);
  r = await get('/some/asset.js', { headers: { referer: BASE + status.prefix + 'https:/example.com/page' } });
  ok(r.status === 307 && (r.headers.get('location') || '').includes('/p/https:/example.com/some/asset.js'), 'referer fallback -> ' + r.status + ' ' + r.headers.get('location'));
}
if (status && status.advanced) {
  const ws = new WebSocket(BASE.replace(/^http/, 'ws') + '/wisp/');
  const opened = await new Promise(res => { ws.onopen = () => res(true); ws.onerror = () => res(false); setTimeout(() => res(false), 20000); });
  let gotData = false;
  if (opened) { ws.binaryType = 'arraybuffer'; gotData = await new Promise(res => { ws.onmessage = () => res(true); setTimeout(() => res(false), 5000); }); }
  ok(opened, 'Wisp WebSocket did not open through the Function');
  ok(gotData, 'Wisp server sent no initial frame');
  try { ws.close(); } catch {}
}

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
