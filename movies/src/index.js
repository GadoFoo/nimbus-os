// Nimbus Movies API (Cloudflare Worker). Docs: /movies-api/ on the site, and MOVIES.md in the repository.
import { ApiError, ATTRIBUTION, BROWSER_TTL, TTL, VERSION, cached, edgeKey, errorBody, fail, intParam, json, movieId, now, ok, query, region } from './lib.js';
import { METADATA, metadataProvider } from './providers/index.js';
import { archiveSources, justwatchSources } from './sources/index.js';
import { IDENT, MAX_FREE_PAGES, archiveHealth, archiveSource, freeCatalog, playback, subtitles } from './sources/archive.js';
import { slug } from './providers/tmdb.js';

const BASE = '/api/movies';

// Sites allowed to call the API from a browser. Same-origin requests from the Nimbus site always work.
const ORIGINS = [
  /^https:\/\/(www\.)?cleverlearning-nimbusmath\.org$/,
  /^https:\/\/(www\.)?cleverlearning-mathnimbus\.org$/,
  /^https:\/\/([a-z0-9-]+\.)?nimbus-os\.pages\.dev$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
];
const allowedOrigin = o => ORIGINS.some(r => r.test(o));

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const cors = origin && allowedOrigin(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : { vary: 'Origin' };
    try {
      // Browsers on other sites can't use this API: it serves Nimbus OS, it isn't a public data feed.
      if (origin && !allowedOrigin(origin) && origin !== url.origin) fail(403, 'forbidden_origin', 'This API only serves the Nimbus OS website.');
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, HEAD, OPTIONS', 'access-control-max-age': '86400' } });
      }
      if (request.method !== 'GET' && request.method !== 'HEAD') fail(405, 'method_not_allowed', 'The Nimbus Movies API is read-only. Use GET.');
      if (!url.pathname.startsWith(BASE)) fail(404, 'not_found', 'Unknown endpoint. See /api/movies for the list.');
      const path = url.pathname.slice(BASE.length).replace(/\/+$/, '') || '/';

      await rateLimit(env, request, path);
      const { data, meta, ttl } = await route(path, url, request, env, ctx);
      const res = json(ok(data, meta), 200, {
        ...cors,
        'cache-control': ttl ? `public, max-age=${Math.min(ttl, BROWSER_TTL)}` : 'no-store',
        ...(meta && meta.cache ? { 'x-nimbus-cache': meta.cache } : {}),
      });
      return request.method === 'HEAD' ? new Response(null, res) : res;
    } catch (e) {
      const { status, body } = errorBody(e);
      return json(body, status, { ...cors, 'cache-control': 'no-store', ...(status === 429 ? { 'retry-after': '60' } : {}) });
    }
  },

  // Daily housekeeping: TMDB allows caching for at most 6 months, so anything fetched 150+ days ago is
  // deleted; list/search pages that expired over a week ago are dropped too.
  async scheduled(event, env) {
    const t = now();
    await env.DB.prepare('DELETE FROM entries WHERE fetched < ?1').bind(t - 150 * 86400).run();
    await env.DB.prepare("DELETE FROM entries WHERE kind != 'movie' AND expires < ?1").bind(t - 7 * 86400).run();
  },
};

async function rateLimit(env, request, path) {
  if (path === '/health' || path === '/') return;
  const key = request.headers.get('cf-connecting-ip') || 'local';
  const checks = [env.RL];
  if (path === '/search') checks.push(env.RL_SEARCH);
  for (const rl of checks) {
    if (!rl || typeof rl.limit !== 'function') continue;
    const { success } = await rl.limit({ key });
    if (!success) fail(429, 'rate_limited', 'Too many requests. Wait a minute and try again.');
  }
}

async function genresOf(env, ctx, p) {
  return (await cached(env, ctx, { key: `genres:${p.id}`, kind: 'genres', ttl: TTL.genres, provider: p.id }, () => p.genres(env))).value;
}
const listMeta = (r, c) => ({ page: r.page, total_pages: r.total_pages, total_results: r.total_results, per_page: 20, cache: c.cache, fetched_at: iso(c.fetched) });
const iso = t => new Date(t * 1000).toISOString();

async function movie(env, ctx, id) {
  const p = metadataProvider(env);
  const c = await cached(env, ctx, { key: `movie2:${p.id}:${id}`, kind: 'movie', ttl: TTL.movie, provider: p.id }, async () => {
    const m = await p.movie(env, id);
    if (!m) fail(404, 'not_found', 'There’s no movie with that id.');
    return m;
  });
  return c;
}
async function sourcesFor(env, ctx, m, reg) {
  const arch = await cached(env, ctx, { key: `archive2:${m.id}`, kind: 'sources', ttl: 7 * 86400, provider: 'archive' }, () => archiveSources(env, m));
  return [...arch.value, ...justwatchSources(m, reg)];
}
// One word for how a film can be watched in a region, best option first. The app shows it as a label.
//   free (Nimbus Movies can play it, or a service offers it free), free_with_ads, subscription, rent_or_buy,
//   unavailable (no service offers it in this country).
export function availability(sources) {
  const has = o => sources.some(s => s.offers.includes(o));
  const playable = sources.find(s => s.playable);
  const status = playable || has('free') ? 'free' : has('free_with_ads') ? 'free_with_ads' : has('subscription') ? 'subscription'
    : has('rent') || has('buy') ? 'rent_or_buy' : 'unavailable';
  return { status, playable: !!playable, play_id: playable ? playable.play_id : null };
}

// Free-library items link their TMDB id to the Archive item they were matched from, so the details page
// offers the same film the library showed (instead of searching the Archive again).
async function seedArchive(env, ctx, items) {
  if (!items.length) return;
  const t = now();
  const stmt = env.DB.prepare(`INSERT INTO entries (key, kind, body, provider, fetched, expires) VALUES (?1, 'sources', ?2, 'archive', ?3, ?4)
    ON CONFLICT (key) DO UPDATE SET body = excluded.body, fetched = excluded.fetched, expires = excluded.expires`);
  ctx.waitUntil((async () => {
    try { await env.DB.batch(items.map(m => stmt.bind(`archive2:${m.id}`, JSON.stringify([archiveSource(m.free.identifier, m.free.license)]), t, t + TTL.free))); }
    catch (e) { console.error('d1 seed', e); }
    if (typeof caches !== 'undefined') await Promise.all(items.map(m => caches.default.delete(edgeKey(`archive2:${m.id}`)).catch(() => {})));
  })());
}

// The full movie record, shaped for the region the visitor is in.
function present(m, reg, sources) {
  const { watch_providers, content_ratings, genre_ids, ...rest } = m;
  return {
    ...rest,
    availability: availability(sources),
    content_rating: content_ratings?.[reg] || content_ratings?.US || null,
    content_rating_region: content_ratings?.[reg] ? reg : content_ratings?.US ? 'US' : null,
    streaming: { region: reg, available: sources.length > 0, regions_with_providers: Object.keys(watch_providers || {}).sort() },
    sources,
  };
}

async function route(path, url, request, env, ctx) {
  if (path === '/') {
    return { ttl: 3600, data: {
      name: 'Nimbus Movies API', version: VERSION, docs: '/movies-api/', status: '/movies-api/status',
      endpoints: ['/trending', '/popular', '/latest', '/search?q=', '/genres', '/discover?genre=&availability=', '/free', '/play/{archive_id}', '/play/{archive_id}/subtitles/{n}',
        '/{id}', '/{id}/images', '/{id}/cast', '/{id}/sources', '/{id}/recommendations', '/health'].map(e => BASE + e),
    } };
  }
  if (path === '/health') return { ttl: 0, data: await health(env, ctx) };

  if (path === '/genres') {
    const p = metadataProvider(env);
    const c = await cached(env, ctx, { key: `genres:${p.id}`, kind: 'genres', ttl: TTL.genres, provider: p.id }, () => p.genres(env));
    return { ttl: TTL.genres, data: c.value, meta: { count: c.value.length, cache: c.cache, fetched_at: iso(c.fetched) } };
  }
  if (path === '/trending' || path === '/popular' || path === '/latest') {
    const which = path.slice(1), page = intParam(url, 'page', { min: 1, max: 500, def: 1 }), p = metadataProvider(env);
    const g = await genresOf(env, ctx, p);
    const c = await cached(env, ctx, { key: `list:${p.id}:${which}:${page}`, kind: 'list', ttl: TTL[which], provider: p.id }, () => p.list(env, which, page, g));
    return { ttl: TTL[which], data: c.value.results, meta: listMeta(c.value, c) };
  }
  if (path === '/search') {
    const q = query(url), page = intParam(url, 'page', { min: 1, max: 500, def: 1 });
    const year = intParam(url, 'year', { min: 1874, max: new Date().getFullYear() + 5, def: undefined });
    const p = metadataProvider(env), g = await genresOf(env, ctx, p);
    const key = `search:${p.id}:${q.toLowerCase()}:${year || ''}:${page}`;
    const c = await cached(env, ctx, { key, kind: 'search', ttl: TTL.search, provider: p.id }, () => p.search(env, q, page, year, g));
    return { ttl: TTL.search, data: c.value.results, meta: { query: q, ...listMeta(c.value, c) } };
  }
  if (path === '/discover') {
    const raw = (url.searchParams.get('genre') || '').trim().toLowerCase();
    const avail = (url.searchParams.get('availability') || '').trim().toLowerCase();
    const MONEY = { free: 'free|ads', subscription: 'flatrate' };
    if (avail && !MONEY[avail]) fail(400, 'invalid_parameter', '"availability" must be free or subscription.', { parameter: 'availability' });
    if (!raw && !avail) fail(400, 'missing_parameter', 'Choose a genre: /api/movies/discover?genre=action (see /api/movies/genres), or an availability.', { parameter: 'genre' });
    const p = metadataProvider(env), g = await genresOf(env, ctx, p);
    const genre = raw ? g.find(x => String(x.id) === raw || x.slug === slug(raw)) : null;
    if (raw && !genre) fail(400, 'invalid_parameter', 'Unknown genre. Use an id or name from /api/movies/genres.', { parameter: 'genre', allowed: g.map(x => x.slug) });
    const sorts = { popular: 'popularity.desc', rating: 'vote_average.desc', newest: 'primary_release_date.desc' };
    const sortName = (url.searchParams.get('sort') || 'popular').toLowerCase();
    if (!sorts[sortName]) fail(400, 'invalid_parameter', '"sort" must be popular, rating or newest.', { parameter: 'sort' });
    const page = intParam(url, 'page', { min: 1, max: 500, def: 1 });
    const reg = avail ? region(url, request, env) : null;
    const key = `discover:${p.id}:${genre ? genre.id : '-'}:${sortName}:${page}${avail ? `:${avail}:${reg}` : ''}`;
    const ttl = avail ? TTL.availability : TTL.discover;
    const c = await cached(env, ctx, { key, kind: 'discover', ttl, provider: p.id },
      () => p.discover(env, genre ? genre.id : null, page, sorts[sortName], g, avail ? { region: reg, monetization: MONEY[avail] } : {}));
    return { ttl, data: c.value.results, meta: { genre, sort: sortName, ...(avail ? { availability: avail, region: reg } : {}), ...listMeta(c.value, c) } };
  }

  // The free library: openly licensed films Nimbus Movies plays itself (Internet Archive), matched to TMDB.
  if (path === '/free') {
    const page = intParam(url, 'page', { min: 1, max: MAX_FREE_PAGES, def: 1 }), p = metadataProvider(env);
    const g = await genresOf(env, ctx, p);
    const c = await cached(env, ctx, { key: `free:v1:${page}`, kind: 'list', ttl: TTL.free, provider: 'archive' }, () => freeCatalog(env, p, g, page));
    if (c.cache === 'miss') await seedArchive(env, ctx, c.value.results);
    return { ttl: TTL.free, data: c.value.results, meta: { ...listMeta(c.value, c), source: 'Internet Archive', per_page: undefined, scanned: c.value.scanned } };
  }

  // Playable files for one Internet Archive film (only public domain / Creative Commons items).
  const play = path.match(/^\/play\/([^/]+)(?:\/subtitles\/(\d{1,2}))?$/);
  if (play) {
    let ident = '';
    try { ident = decodeURIComponent(play[1]); } catch {}
    if (!IDENT.test(ident)) fail(400, 'invalid_id', 'That isn’t an Internet Archive identifier.');
    const c = await cached(env, ctx, { key: `play:${ident}`, kind: 'play', ttl: TTL.play, provider: 'archive' }, () => playback(env, ident));
    if (play[2] !== undefined) {
      const sc = await cached(env, ctx, { key: `subs:${ident}:${+play[2]}`, kind: 'play', ttl: TTL.play, provider: 'archive' }, () => subtitles(env, c.value, +play[2]));
      return { ttl: TTL.play, data: sc.value, meta: { cache: sc.cache, fetched_at: iso(sc.fetched) } };
    }
    return { ttl: TTL.play, data: c.value, meta: { cache: c.cache, fetched_at: iso(c.fetched) } };
  }

  const m = path.match(/^\/([^/]+)(?:\/(images|cast|sources|recommendations))?$/);
  if (!m) fail(404, 'not_found', 'Unknown endpoint. See /api/movies for the list.');
  const id = movieId(m[1]), reg = region(url, request, env);
  const c = await movie(env, ctx, id);
  const meta = { cache: c.cache, fetched_at: iso(c.fetched) };
  const mv = c.value;
  if (m[2] === 'images') return { ttl: TTL.movie, data: { id: mv.id, title: mv.title, poster: mv.poster, backdrop: mv.backdrop, ...mv.images }, meta };
  if (m[2] === 'recommendations') return { ttl: TTL.movie, data: mv.recommendations || [], meta };
  if (m[2] === 'cast') return { ttl: TTL.movie, data: { id: mv.id, title: mv.title, directors: mv.directors, cast: mv.cast, crew: mv.crew }, meta };
  const sources = await sourcesFor(env, ctx, mv, reg);
  if (m[2] === 'sources') {
    return { ttl: 12 * 3600, data: { id: mv.id, title: mv.title, region: reg, sources, watch_page_url: mv.watch_providers?.[reg]?.link || null },
      meta: { ...meta, availability: availability(sources), regions_with_providers: Object.keys(mv.watch_providers || {}).sort(),
        note: 'url opens the provider: the film’s own page (url_type "title"), the provider’s search for the title ("search") or its homepage ("homepage"). url is null when no official address is known.' } };
  }
  return { ttl: TTL.movie, data: present(mv, reg, sources), meta };
}

// Operational status. The provider check is cached for a minute so status pages can't hammer TMDB.
async function health(env, ctx) {
  const started = Date.now(), checks = {};
  try {
    const r = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(fetched) AS last FROM entries').first();
    checks.database = { status: 'ok', cached_entries: r.n, last_fetch: r.last ? iso(r.last) : null };
  } catch (e) { checks.database = { status: 'down', message: 'Database unavailable' }; }
  checks.cache = { status: typeof caches !== 'undefined' ? 'ok' : 'unavailable' };
  const providers = [];
  for (const p of METADATA) {
    if (!p.configured(env)) { providers.push({ id: p.id, name: p.name, status: 'not_configured' }); continue; }
    try {
      const c = await cached(env, ctx, { key: `health:${p.id}`, kind: 'health', ttl: TTL.health, provider: p.id }, async () => {
        const t = Date.now(); await p.genres(env); return { latency_ms: Date.now() - t, checked: now() };
      });
      providers.push({ id: p.id, name: p.name, status: 'ok', latency_ms: c.value.latency_ms, checked_at: iso(c.value.checked) });
    } catch (e) { providers.push({ id: p.id, name: p.name, status: 'down', message: e instanceof ApiError ? e.message : 'Unreachable' }); }
  }
  checks.providers = providers;
  // Playback source (optional: when it's down the app still works, it just can't play free films).
  try {
    const c = await cached(env, ctx, { key: 'health:archive', kind: 'health', ttl: TTL.health, provider: 'archive' }, () => archiveHealth(env));
    checks.playback = { id: 'archive', name: 'Internet Archive', status: 'ok', latency_ms: c.value.latency_ms };
  } catch (e) { checks.playback = { id: 'archive', name: 'Internet Archive', status: 'down' }; }
  const anyProvider = providers.some(p => p.status === 'ok');
  const status = checks.database.status !== 'ok' ? 'down' : !anyProvider ? (providers.every(p => p.status === 'not_configured') ? 'not_configured' : 'degraded') : 'operational';
  return { status, version: VERSION, time: new Date().toISOString(), response_ms: Date.now() - started, checks, attribution: ATTRIBUTION };
}
