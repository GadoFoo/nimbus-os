// DEV ONLY: a TMDB-shaped stand-in backed by an already-deployed Nimbus Movies API, so the app can be previewed
// locally with real posters and data without a TMDB key. Never used in production.
//
//   node test/replay-tmdb.mjs [port] [nimbusApiBase]      default 8798, https://nimbus-os.pages.dev/api/movies
//   then run the Worker with .dev.vars:  TMDB_TOKEN=test-token  TMDB_BASE=http://127.0.0.1:8798/3   (no IA_BASE: real archive.org)
//
// It converts Nimbus responses back into TMDB's shapes. Responses are cached on disk (test/.replay-cache.json) and
// requests are spaced out to stay inside the deployed API's rate limits. Things the deployed API can't answer
// (availability filters, recommendations on older deployments) come back empty or approximated from genres.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = +(process.argv[2] || 8798);
const BASE = (process.argv[3] || 'https://nimbus-os.pages.dev/api/movies').replace(/\/$/, '');
const CACHE = path.join(path.dirname(fileURLToPath(import.meta.url)), '.replay-cache.json');
let cache = {};
try { cache = JSON.parse(fs.readFileSync(CACHE, 'utf8')); } catch {}
let dirty = false;
setInterval(() => { if (dirty) { fs.writeFileSync(CACHE, JSON.stringify(cache)); dirty = false; } }, 2000).unref();

// Space requests: searches 2.2 s apart (30/min limit), everything else 0.6 s (120/min).
const lanes = { search: Promise.resolve(), other: Promise.resolve() };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function nimbus(p) {
  if (cache[p]) return cache[p];
  const lane = p.startsWith('/search') ? 'search' : 'other';
  const turn = lanes[lane].then(() => sleep(lane === 'search' ? 2200 : 600));
  lanes[lane] = turn;
  await turn;
  if (cache[p]) return cache[p];
  for (let a = 0; a < 3; a++) {
    const r = await fetch(BASE + p);
    if (r.status === 429) { await sleep(20000); continue; }
    const b = await r.json();
    if (b.success) { cache[p] = b; dirty = true; }
    return b;
  }
  return { success: false };
}

const tail = u => (typeof u === 'string' ? u.replace(/^https:\/\/image\.tmdb\.org\/t\/p\/\w+/, '') : null);
let genreMap = null;
async function genres() {
  if (!genreMap) { const b = await nimbus('/genres'); genreMap = b.success ? b.data : []; }
  return genreMap;
}
async function toTmdb(m) {
  const g = await genres();
  return { id: +m.id, title: m.title, original_title: m.original_title || m.title, overview: m.description || '', release_date: m.release_date || '',
    poster_path: tail(m.poster), backdrop_path: tail(m.backdrop), popularity: m.popularity || 0, vote_average: m.rating?.average || 0,
    vote_count: m.rating?.count || 0, original_language: m.language || 'en', adult: false,
    genre_ids: (m.genres || []).map(n => g.find(x => x.name === n)?.id).filter(Boolean) };
}
async function list(p) {
  const b = await nimbus(p);
  if (!b.success) return { page: 1, results: [], total_pages: 0, total_results: 0 };
  return { page: b.meta.page, results: await Promise.all(b.data.map(toTmdb)), total_pages: b.meta.total_pages, total_results: b.meta.total_results };
}
async function details(id) {
  const b = await nimbus(`/${id}?region=US`);
  if (!b.success) return null;
  const m = b.data, g = await genres();
  const KIND = { subscription: 'flatrate', free: 'free', free_with_ads: 'ads', rent: 'rent', buy: 'buy' };
  const us = { link: 'https://www.themoviedb.org/' };
  for (const s of m.sources || []) {
    if (!s.provider_id?.startsWith('justwatch:')) continue;
    for (const o of s.offers) (us[KIND[o]] ||= []).push({ provider_id: +s.provider_id.slice(10), provider_name: s.provider, logo_path: tail(s.logo), display_priority: 1 });
  }
  let recs = m.recommendations;
  if (!recs) {
    const gid = g.find(x => x.name === m.genres?.[0])?.id;
    recs = gid ? (await nimbus(`/discover?genre=${gid}`)).data?.filter(x => x.id !== m.id) || [] : [];
  }
  return {
    ...(await toTmdb({ ...m, genres: [] })),
    genres: (m.genres || []).map(n => g.find(x => x.name === n)).filter(Boolean),
    runtime: m.runtime, tagline: m.tagline, status: m.status, imdb_id: m.imdb_id, homepage: m.homepage,
    credits: { cast: (m.cast || []).map(c => ({ id: c.id, name: c.name, character: c.character, order: c.order, profile_path: tail(c.photo) })),
      crew: (m.crew || []).map(c => ({ id: c.id, name: c.name, job: c.job, department: c.department, profile_path: tail(c.photo) })) },
    images: { posters: [], backdrops: [], logos: [] },
    release_dates: { results: m.content_rating ? [{ iso_3166_1: m.content_rating_region || 'US', release_dates: [{ certification: m.content_rating }] }] : [] },
    videos: { results: (m.trailers || []).map(t => ({ site: 'YouTube', key: t.key, type: t.type, name: t.name, official: t.official })) },
    'watch/providers': { results: Object.keys(us).length > 1 ? { US: us } : {} },
    recommendations: { results: await Promise.all((recs || []).slice(0, 20).map(toTmdb)) },
  };
}

const send = (res, s, b) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), p = u.pathname.replace(/^\/3/, ''), page = u.searchParams.get('page') || 1;
    if (p === '/genre/movie/list') return send(res, 200, { genres: (await genres()).map(({ id, name }) => ({ id, name })) });
    if (p === '/trending/movie/week') return send(res, 200, await list(`/trending?page=${page}`));
    if (p === '/movie/popular') return send(res, 200, await list(`/popular?page=${page}`));
    if (p === '/search/movie') {
      const q = (u.searchParams.get('query') || '').toLowerCase().replace(/\s+/g, ' ').trim(), y = u.searchParams.get('primary_release_year');
      return send(res, 200, await list(`/search?q=${encodeURIComponent(q)}${y ? `&year=${y}` : ''}&page=${page}`));
    }
    if (p === '/discover/movie') {
      if (u.searchParams.get('with_watch_monetization_types')) return send(res, 200, { page: 1, results: [], total_pages: 0, total_results: 0 });
      if (u.searchParams.get('primary_release_date.gte')) return send(res, 200, await list(`/latest?page=${page}`));
      const sort = { 'vote_average.desc': 'rating', 'primary_release_date.desc': 'newest' }[u.searchParams.get('sort_by')] || 'popular';
      return send(res, 200, await list(`/discover?genre=${u.searchParams.get('with_genres')}&sort=${sort}&page=${page}`));
    }
    const m = p.match(/^\/movie\/(\d+)$/);
    if (m) { const d = await details(m[1]); return d ? send(res, 200, d) : send(res, 404, { status_code: 34 }); }
    send(res, 404, { status_code: 34 });
  } catch (e) { console.error(e); send(res, 500, { status_message: 'replay error' }); }
}).listen(PORT, '127.0.0.1', () => console.log(`TMDB replay on ${PORT} -> ${BASE}`));
