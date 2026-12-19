// Shared helpers: JSON envelope, errors, validation, and the two-level cache (edge Cache API + D1).

export const VERSION = '1.0.0';
export const now = () => Math.floor(Date.now() / 1000);

export class ApiError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
export const fail = (status, code, message, extra) => { throw new ApiError(status, code, message, extra); };

export const ATTRIBUTION = {
  data: {
    name: 'TMDB',
    notice: 'This product uses the TMDB API but is not endorsed or certified by TMDB.',
    url: 'https://www.themoviedb.org/',
    logo: 'https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg',
  },
  watch_providers: { name: 'JustWatch', notice: 'Where-to-watch data provided by JustWatch.', url: 'https://www.justwatch.com/' },
};

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...headers,
    },
  });
}
export const ok = (data, meta) => ({ success: true, data, ...(meta ? { meta } : {}), attribution: ATTRIBUTION });

// Never leak internals: only ApiError messages reach the client; everything else is a generic 500.
export function errorBody(e) {
  if (e instanceof ApiError) return { status: e.status, body: { success: false, error: { code: e.code, message: e.message, ...(e.extra || {}) } } };
  console.error('internal error', e && e.stack || e);
  return { status: 500, body: { success: false, error: { code: 'internal_error', message: 'Something went wrong on our side. Try again.' } } };
}

/* ---------------- validation ---------------- */
export function intParam(url, name, { min, max, def }) {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return def;
  if (!/^\d{1,4}$/.test(raw)) fail(400, 'invalid_parameter', `"${name}" must be a whole number from ${min} to ${max}.`, { parameter: name });
  const n = +raw;
  if (n < min || n > max) fail(400, 'invalid_parameter', `"${name}" must be from ${min} to ${max}.`, { parameter: name });
  return n;
}
export function movieId(raw) {
  if (!/^[1-9]\d{0,8}$/.test(raw)) fail(400, 'invalid_id', 'Movie ids are positive whole numbers, like 550.');
  return raw;
}
// Search text: trimmed, control characters removed, collapsed spaces, 1-100 characters.
export function query(url) {
  const raw = url.searchParams.get('q');
  const q = (raw || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q) fail(400, 'missing_parameter', 'Add a search term: /api/movies/search?q=title', { parameter: 'q' });
  if (q.length > 100) fail(400, 'invalid_parameter', 'Keep searches under 100 characters.', { parameter: 'q' });
  return q;
}
export function region(url, request, env) {
  const raw = url.searchParams.get('region');
  if (raw !== null) {
    if (!/^[A-Za-z]{2}$/.test(raw)) fail(400, 'invalid_parameter', '"region" must be a two-letter country code, like US or GB.', { parameter: 'region' });
    return raw.toUpperCase();
  }
  const c = request.headers.get('cf-ipcountry');
  return c && /^[A-Z]{2}$/.test(c) && c !== 'XX' && c !== 'T1' ? c : (env.DEFAULT_REGION || 'US');
}

/* ---------------- cache ---------------- */
// TTLs in seconds, per kind of data. Browsers may reuse a response for at most BROWSER_TTL.
export const TTL = {
  trending: 3600, popular: 6 * 3600, latest: 3 * 3600, genres: 7 * 86400, discover: 6 * 3600,
  search: 6 * 3600, movie: 86400, health: 60, free: 7 * 86400, play: 7 * 86400, availability: 12 * 3600,
};
export const BROWSER_TTL = 300;
export const MAX_AGE = 150 * 86400;   // TMDB allows caching for at most 6 months

export const edgeKey = key => new Request('https://nimbus-movies.cache/' + encodeURIComponent(key));

/**
 * Returns { value, cache: 'edge'|'db'|'miss'|'stale', fetched }.
 * Looks in the edge cache, then D1, then calls fetcher(). When the provider fails and an expired copy
 * younger than MAX_AGE exists, that copy is served with cache: 'stale' instead of an error.
 */
export async function cached(env, ctx, { key, kind, ttl, provider }, fetcher) {
  const edge = typeof caches !== 'undefined' ? caches.default : null;
  if (edge) {
    const hit = await edge.match(edgeKey(key)).catch(() => null);
    if (hit) { const v = await hit.json(); return { value: v.value, cache: 'edge', fetched: v.fetched }; }
  }
  const t = now();
  let row = null;
  try { row = await env.DB.prepare('SELECT body, fetched, expires FROM entries WHERE key = ?1').bind(key).first(); } catch (e) { console.error('d1 read', e); }
  if (row && row.expires > t) {
    const value = JSON.parse(row.body);
    if (edge) ctx.waitUntil(edgePut(edge, key, value, row.fetched, Math.min(ttl, row.expires - t)));
    return { value, cache: 'db', fetched: row.fetched };
  }
  let value;
  try { value = await fetcher(); }
  catch (e) {
    if (row && t - row.fetched < MAX_AGE && (!(e instanceof ApiError) || e.status >= 500)) {
      return { value: JSON.parse(row.body), cache: 'stale', fetched: row.fetched };
    }
    throw e;
  }
  const body = JSON.stringify(value);
  ctx.waitUntil((async () => {
    try {
      await env.DB.prepare(`INSERT INTO entries (key, kind, body, provider, fetched, expires) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
        ON CONFLICT (key) DO UPDATE SET body = excluded.body, provider = excluded.provider, fetched = excluded.fetched, expires = excluded.expires`)
        .bind(key, kind, body, provider, t, t + ttl).run();
    } catch (e) { console.error('d1 write', e); }
    if (edge) await edgePut(edge, key, value, t, ttl);
  })());
  return { value, cache: 'miss', fetched: t };
}
async function edgePut(edge, key, value, fetched, ttl) {
  if (ttl <= 0) return;
  try {
    await edge.put(edgeKey(key), new Response(JSON.stringify({ value, fetched }), {
      headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${ttl}` },
    }));
  } catch (e) { console.error('edge put', e); }
}

// Fetch with a timeout and turn provider failures into clean API errors.
export async function upstream(url, init = {}, { name, timeout = 7000 } = {}) {
  let r;
  try { r = await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) }); }
  catch (e) { fail(503, 'provider_unavailable', `${name} didn’t answer in time. Try again shortly.`); }
  if (r.status === 404) return null;
  if (r.status === 401 || r.status === 403) { console.error(name, 'auth failed', r.status); fail(503, 'provider_unavailable', `${name} rejected our credentials. The site owner needs to check the API key.`); }
  if (r.status === 429) fail(503, 'provider_busy', `${name} is busy right now. Try again in a few seconds.`);
  if (!r.ok) { console.error(name, 'status', r.status); fail(503, 'provider_unavailable', `${name} is having trouble right now. Try again shortly.`); }
  return r.json();
}
