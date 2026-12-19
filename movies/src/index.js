// Nimbus Movies API (Cloudflare Worker). Docs: /movies-api/ on the site, and MOVIES.md in the repository.
import { ApiError, ATTRIBUTION, BROWSER_TTL, TTL, VERSION, cached, errorBody, fail, intParam, json, movieId, now, ok, query, region } from './lib.js';
import { METADATA, metadataProvider } from './providers/index.js';
import { archiveSources, justwatchSources } from './sources/index.js';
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
  const c = await cached(env, ctx, { key: `movie:${p.id}:${id}`, kind: 'movie', ttl: TTL.movie, provider: p.id }, async () => {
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
// The full movie record, shaped for the region the visitor is in.
function present(m, reg, sources) {
  const { watch_providers, content_ratings, genre_ids, ...rest } = m;
  return {
    ...rest,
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
      endpoints: ['/trending', '/popular', '/latest', '/search?q=', '/genres', '/discover?genre=', '/{id}', '/{id}/images', '/{id}/cast', '/{id}/sources', '/health'].map(e => BASE + e),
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
    if (!raw) fail(400, 'missing_parameter', 'Choose a genre: /api/movies/discover?genre=action (see /api/movies/genres).', { parameter: 'genre' });
    const p = metadataProvider(env), g = await genresOf(env, ctx, p);
    const genre = g.find(x => String(x.id) === raw || x.slug === slug(raw));
    if (!genre) fail(400, 'invalid_parameter', 'Unknown genre. Use an id or name from /api/movies/genres.', { parameter: 'genre', allowed: g.map(x => x.slug) });
    const sorts = { popular: 'popularity.desc', rating: 'vote_average.desc', newest: 'primary_release_date.desc' };
    const sortName = (url.searchParams.get('sort') || 'popular').toLowerCase();
    if (!sorts[sortName]) fail(400, 'invalid_parameter', '"sort" must be popular, rating or newest.', { parameter: 'sort' });
    const page = intParam(url, 'page', { min: 1, max: 500, def: 1 });
    const c = await cached(env, ctx, { key: `discover:${p.id}:${genre.id}:${sortName}:${page}`, kind: 'discover', ttl: TTL.discover, provider: p.id },
      () => p.discover(env, genre.id, page, sorts[sortName], g));
    return { ttl: TTL.discover, data: c.value.results, meta: { genre, sort: sortName, ...listMeta(c.value, c) } };
  }

  const m = path.match(/^\/([^/]+)(?:\/(images|cast|sources))?$/);
  if (!m) fail(404, 'not_found', 'Unknown endpoint. See /api/movies for the list.');
  const id = movieId(m[1]), reg = region(url, request, env);
  const c = await movie(env, ctx, id);
  const meta = { cache: c.cache, fetched_at: iso(c.fetched) };
  const mv = c.value;
  if (m[2] === 'images') return { ttl: TTL.movie, data: { id: mv.id, title: mv.title, poster: mv.poster, backdrop: mv.backdrop, ...mv.images }, meta };
  if (m[2] === 'cast') return { ttl: TTL.movie, data: { id: mv.id, title: mv.title, directors: mv.directors, cast: mv.cast, crew: mv.crew }, meta };
  const sources = await sourcesFor(env, ctx, mv, reg);
  if (m[2] === 'sources') {
    return { ttl: 12 * 3600, data: { id: mv.id, title: mv.title, region: reg, sources, watch_page_url: mv.watch_providers?.[reg]?.link || null },
      meta: { ...meta, regions_with_providers: Object.keys(mv.watch_providers || {}).sort(),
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
  const anyProvider = providers.some(p => p.status === 'ok');
  const status = checks.database.status !== 'ok' ? 'down' : !anyProvider ? (providers.every(p => p.status === 'not_configured') ? 'not_configured' : 'degraded') : 'operational';
  return { status, version: VERSION, time: new Date().toISOString(), response_ms: Date.now() - started, checks, attribution: ATTRIBUTION };
}
