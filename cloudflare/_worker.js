/*
 * Cloudflare Pages "advanced mode" worker (copied to dist/_worker.js by the build): forwards
 * Nimbus OS backend traffic to the Node.js server on Render.
 *
 * Why _worker.js and not a functions/ folder: Pages Functions route requests with path-to-regexp,
 * which does not match paths containing "//", and every classic-proxy address does
 * (/p/https://example.com/). Those requests would fall through to a 404. A _worker.js receives
 * every request that _routes.json sends it, unchanged.
 *
 * Static files (the desktop, game library, covers, games, Scramjet client files) never reach this
 * code: dist/_routes.json excludes them, so Cloudflare's CDN serves them directly. What arrives
 * here is what needs Node.js:
 *   /p/...                  classic rewriting proxy
 *   /nimbus-proxy/status    proxy status (+ access-key state)
 *   /nimbus-proxy/unlock    access-key unlock (sets the nimbus_key cookie)
 *   /wisp/                  WebSocket relay used by Scramjet (the fast engine)
 *   "/x" from a proxied page e.g. "/api/x" requested by a page shown through /p/ (its Referer is
 *                           under /p/), which server.js redirects back into /p/, exactly as before
 * Any other path is answered from the static files (env.ASSETS), so a missing file is a fast 404
 * from Cloudflare instead of a trip to Render.
 *
 * Because the browser only ever talks to the Pages origin, cookies, the service worker, the Wisp
 * WebSocket and the proxy's relative URLs all keep working unchanged: no CORS setup is needed.
 *
 * Environment variables (wrangler.toml [vars] or the Pages dashboard):
 *   BACKEND_URL   Render service URL. Default: https://nimbus-os-lwoz.onrender.com
 *   EDGE_SECRET   optional secret, set to the same value on Render, so Render can trust the
 *                 visitor IP this function sends (keeps per-visitor rate limits working).
 *
 * Nimbus Accounts, reviews, Nimbus Chat and Nimbus Multiplayer (/api/social/*) are served by a separate
 * Worker, "nimbus-social" (social/ in this repository), reached through the service binding SOCIAL
 * (wrangler.toml [[services]]). The request is handed over unchanged, WebSocket upgrades included, so
 * cookies stay first-party. See SOCIAL.md.
 *
 * The Nimbus Movies API (/api/movies/*) is another Worker, "nimbus-movies" (movies/ in this repository),
 * reached through the service binding MOVIES. It holds the movie-data API key; the browser never sees it.
 * See MOVIES.md.
 */
const DEFAULT_BACKEND = 'https://nimbus-os-lwoz.onrender.com';

// Hop-by-hop and Cloudflare-added headers that must not be forwarded as-is.
const DROP = ['host', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'cf-worker', 'x-real-ip',
  'x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'x-nimbus-edge', 'x-nimbus-client-ip'];

async function forward(request, env) {
  const backend = new URL(env.BACKEND_URL || DEFAULT_BACKEND);
  const url = new URL(request.url);
  // Build the target by string concatenation on the backend origin: new URL(path, base) would
  // read a path starting with "//" as a different host.
  const target = backend.origin + url.pathname + url.search;

  const headers = new Headers(request.headers);
  for (const h of DROP) headers.delete(h);
  const ip = request.headers.get('cf-connecting-ip');
  if (ip) {
    headers.set('x-forwarded-for', ip);
    headers.set('x-nimbus-client-ip', ip);
  }
  if (env.EDGE_SECRET) headers.set('x-nimbus-edge', env.EDGE_SECRET);
  headers.set('x-forwarded-host', url.host);
  headers.set('x-forwarded-proto', url.protocol.replace(':', ''));

  const init = { method: request.method, headers, redirect: 'manual' };
  if (request.method !== 'GET' && request.method !== 'HEAD') init.body = request.body;

  try {
    // For "Upgrade: websocket" requests (Wisp) this returns the 101 response with the backend
    // socket attached, and returning it connects the browser straight through.
    return await fetch(target, init);
  } catch (err) {
    const wantsHTML = (request.headers.get('accept') || '').includes('text/html');
    const msg = 'The Nimbus server on Render did not respond. It may still be starting up (free Render services sleep when idle); try again in a minute.';
    return wantsHTML
      ? new Response(`<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Server starting</title><body style="font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#222;text-align:center;padding:20px"><div><h1 style="font-weight:400;font-size:24px;margin:0 0 8px">Nimbus server unavailable</h1><p style="color:#555;max-width:440px">${msg}</p></div>`,
        { status: 502, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
      : new Response(JSON.stringify({ ok: false, error: 'backend_unavailable', message: msg }),
        { status: 502, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
}

// Paths only the Node.js server can answer.
const BACKEND = /^\/(p|nimbus-proxy|wisp)\//;

// server.js only redirects an unknown "/x" when the request came from a classic-proxy page
// (Referer under /p/): it sends it back to the site that page belongs to.
function fromProxiedPage(request, url) {
  const ref = request.headers.get('referer');
  if (!ref) return false;
  try {
    const r = new URL(ref);
    return r.origin === url.origin && r.pathname.startsWith('/p/');
  } catch {
    return false;
  }
}

async function social(request, env) {
  if (env.SOCIAL && typeof env.SOCIAL.fetch === 'function') {
    try { return await env.SOCIAL.fetch(request); } catch (e) { /* Worker missing or failing: answer like it isn't set up */ }
  }
  return new Response(JSON.stringify({ ok: false, error: 'social_unavailable', message: 'Nimbus accounts aren’t set up on this server yet.' }),
    { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

async function movies(request, env) {
  if (env.MOVIES && typeof env.MOVIES.fetch === 'function') {
    try { return await env.MOVIES.fetch(request); } catch (e) { /* Worker missing or failing: answer like it isn't set up */ }
  }
  return new Response(JSON.stringify({ success: false, error: { code: 'service_unavailable', message: 'Nimbus Movies isn’t set up on this server yet.' } }),
    { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
}

export default {
  fetch(request, env) {
    const url = new URL(request.url);
    // Pages shown through the classic proxy share this origin; their requests never reach the social API.
    if (url.pathname.startsWith('/api/social/') && !fromProxiedPage(request, url)) return social(request, env);
    if ((url.pathname === '/api/movies' || url.pathname.startsWith('/api/movies/')) && !fromProxiedPage(request, url)) return movies(request, env);
    if (BACKEND.test(url.pathname) || fromProxiedPage(request, url)) return forward(request, env);
    // Anything else is a static file. A game page that asks for a file of its original website
    // (say /js/main.js) gets Cloudflare's 404 at once instead of waiting for Render to wake up:
    // games load such scripts in <head>, so that wait used to hold the whole game back.
    return env.ASSETS.fetch(request);
  },
};
