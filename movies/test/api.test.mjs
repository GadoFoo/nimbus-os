// End-to-end tests for the Nimbus Movies API against a running Worker (wrangler dev) whose providers point
// at test/mock-providers.mjs. Usage: node test/api.test.mjs [workerBase] [mockBase]
const W = process.argv[2] || 'http://127.0.0.1:8790';
const MOCK = process.argv[3] || 'http://127.0.0.1:8799';
let pass = 0, failN = 0;
const ok = (c, m, extra) => { if (c) pass++; else { failN++; console.log('FAIL', m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };
const get = async (p, h = {}) => { const r = await fetch(W + p, { headers: h }); let b = null; try { b = await r.json(); } catch {} return { s: r.status, h: r.headers, b }; };
const mockCalls = async () => (await (await fetch(MOCK + '/__calls')).json()).calls;
const isMovie = m => typeof m.id === 'string' && typeof m.title === 'string' && 'release_year' in m && 'poster' in m && Array.isArray(m.genres) && m.rating && 'average' in m.rating;

// Index and health
let r = await get('/api/movies');
ok(r.s === 200 && r.b.success && r.b.data.endpoints.length === 11, 'index lists endpoints', r.b);
r = await get('/api/movies/health');
ok(r.s === 200 && r.b.data.status === 'operational' && r.b.data.checks.database.status === 'ok' && r.b.data.checks.providers[0].status === 'ok', 'health operational', r.b);
ok(r.h.get('cache-control') === 'no-store', 'health not cached by browsers');

// Envelope and attribution on every success
r = await get('/api/movies/trending');
ok(r.s === 200 && r.b.success === true && Array.isArray(r.b.data), 'trending ok', r.b);
ok(r.b.attribution?.data?.notice?.includes('not endorsed or certified by TMDB') && r.b.attribution.watch_providers.name === 'JustWatch', 'attribution present');
ok(r.b.data.every(isMovie), 'trending items normalized', r.b.data[0]);
ok(!r.b.data.some(m => m.id === '666'), 'adult titles filtered out');
ok(r.b.data[0].poster === 'https://image.tmdb.org/t/p/w500/p550.jpg' && r.b.data[0].poster_thumb.includes('/w185/'), 'poster URLs built', r.b.data[0]);
ok(r.b.data.find(m => m.id === '603').genres.join() === 'Action,Science Fiction', 'genre ids mapped to names');
ok(r.b.meta.page === 1 && r.b.meta.total_pages === 3 && r.b.meta.per_page === 20, 'pagination meta', r.b.meta);
ok(/max-age=300/.test(r.h.get('cache-control')), 'browser cache header', r.h.get('cache-control'));

// Caching: the second identical request must not reach the provider
let before = await mockCalls();
r = await get('/api/movies/trending');
ok(['edge', 'db'].includes(r.h.get('x-nimbus-cache')), 'second trending served from cache', r.h.get('x-nimbus-cache'));
ok(await mockCalls() === before, 'no provider call on cache hit');

r = await get('/api/movies/popular?page=2');
ok(r.s === 200 && r.b.meta.page === 2 && r.b.data[0].id === '666' === false, 'popular page 2', r.b.meta);
r = await get('/api/movies/latest');
ok(r.s === 200 && r.b.data.length > 0, 'latest ok');

// Validation
for (const [p, code] of [['/api/movies/popular?page=0', 'invalid_parameter'], ['/api/movies/popular?page=501', 'invalid_parameter'], ['/api/movies/popular?page=abc', 'invalid_parameter'],
  ['/api/movies/search', 'missing_parameter'], ['/api/movies/search?q=%20%20', 'missing_parameter'], ['/api/movies/search?q=' + 'a'.repeat(101), 'invalid_parameter'],
  ['/api/movies/discover', 'missing_parameter'], ['/api/movies/discover?genre=polka', 'invalid_parameter'], ['/api/movies/discover?genre=action&sort=x', 'invalid_parameter'],
  ['/api/movies/abc', 'invalid_id'], ['/api/movies/0', 'invalid_id'], ['/api/movies/1;DROP%20TABLE%20entries', 'invalid_id'], ['/api/movies/550/sources?region=USA', 'invalid_parameter'],
  ['/api/movies/550/bogus', 'not_found'], ['/api/movies/search?q=x&year=99', 'invalid_parameter']]) {
  r = await get(p);
  ok(r.s >= 400 && r.s < 500 && r.b.success === false && r.b.error.code === code && typeof r.b.error.message === 'string', `rejects ${p.slice(0, 60)}`, r.b);
}

// Search (also checks the text is cleaned and cached)
r = await get('/api/movies/search?q=matrix');
ok(r.s === 200 && r.b.data.length === 1 && r.b.data[0].title === 'The Matrix' && r.b.meta.query === 'matrix', 'search finds title', r.b);
before = await mockCalls();
r = await get('/api/movies/search?q=%20MATRIX%20');
ok(r.s === 200 && r.b.data[0]?.id === '603' && await mockCalls() === before, 'search normalized + cached', r.b.meta);
r = await get('/api/movies/search?q=' + encodeURIComponent("' OR 1=1 --<script>"));
ok(r.s === 200 && r.b.data.length === 0, 'injection-looking search is just text');
r = await get('/api/movies/search?q=boom');
ok(r.s === 503 && r.b.error.code === 'provider_unavailable' && !/stack|Error:|at /.test(JSON.stringify(r.b)), 'provider failure gives safe 503', r.b);

// Genres and discover
r = await get('/api/movies/genres');
ok(r.s === 200 && r.b.data.some(g => g.slug === 'science-fiction' && g.id === 878), 'genres with slugs', r.b.data);
r = await get('/api/movies/discover?genre=science-fiction&sort=rating');
ok(r.s === 200 && r.b.data.every(m => m.genres.includes('Science Fiction')) && r.b.meta.genre.id === 878 && r.b.meta.sort === 'rating', 'discover by slug', r.b.meta);
r = await get('/api/movies/discover?genre=28');
ok(r.s === 200 && r.b.data.every(m => m.genres.includes('Action')), 'discover by id');

// Movie details
r = await get('/api/movies/550?region=US');
const d = r.b.data;
ok(r.s === 200 && d.id === '550' && d.title === 'Fight Club' && d.release_year === 1999 && d.runtime === 139, 'movie details', d);
ok(d.director === 'David Fincher' && d.cast[0].name === 'Edward Norton' && d.cast[1].photo === null, 'director and cast');
ok(d.content_rating === 'R' && d.content_rating_region === 'US', 'content rating for region', d.content_rating);
ok(d.homepage === null, 'unsafe homepage link dropped');
ok(d.trailers.length === 1 && d.trailers[0].url === 'https://www.youtube.com/watch?v=qtRKdVHc-cE' && !('embed_url' in d.trailers[0]), 'only valid YouTube trailers, links only', d.trailers);
ok(d.language === 'en' && d.rating.average === 7.3 && typeof d.popularity === 'number', 'language, rating, popularity');
ok(d.streaming.available && d.streaming.region === 'US' && d.streaming.regions_with_providers.join() === 'GB,US', 'streaming summary', d.streaming);
ok(!('watch_providers' in d) && !('genre_ids' in d), 'internal fields hidden');
r = await get('/api/movies/550?region=GB');
ok(r.b.data.content_rating === '18' && r.b.data.sources[0].provider === 'Amazon Video' && r.b.data.sources[0].offers.join() === 'buy', 'region GB');
r = await get('/api/movies/550', { 'cf-ipcountry': 'GB' });
ok(r.s === 200, 'country header accepted');
r = await get('/api/movies/999999');
ok(r.s === 404 && r.b.error.code === 'not_found', 'unknown movie 404', r.b);

r = await get('/api/movies/550/images');
ok(r.s === 200 && r.b.data.posters[0].large === 'https://image.tmdb.org/t/p/w780/p1.jpg' && r.b.data.backdrops[0].width === 1920, 'images', r.b.data);
r = await get('/api/movies/550/cast');
ok(r.s === 200 && r.b.data.cast.length === 2 && r.b.data.crew.length === 1 && r.b.data.crew[0].job === 'Director', 'cast and crew (crew filtered)', r.b.data.crew);

// Sources: real data only
r = await get('/api/movies/550/sources?region=US');
let s = r.b.data.sources;
ok(r.s === 200 && s.map(x => x.provider).join() === 'Netflix,Amazon Video,Apple TV,Obscure Flix', 'one entry per provider, best offer first, then JustWatch order', s.map(x => x.provider));
ok(s[0].offers.join() === 'subscription' && s[1].offers.join() === 'rent,buy' && s[3].offers.join() === 'buy', 'offers merged per provider', s.map(x => x.offers));
ok(s[0].url === 'https://www.netflix.com/search?q=Fight%20Club' && s[0].url_type === 'search', 'Netflix: official search for the title', s[0]);
ok(s[1].url === 'https://www.primevideo.com/search/ref=atv_nb_sr?phrase=Fight%20Club' && s[2].url.startsWith('https://tv.apple.com/search?term='), 'Amazon and Apple official URLs');
ok(s[3].url === null && s[3].url_type === null, 'unknown provider: no URL, no button');
ok(s.every(x => !('playback_url' in x) && !('embed_url' in x) && !('embeddable' in x) && x.logo.startsWith('https://image.tmdb.org/') && x.availability === 'available' && x.regions[0] === 'US'), 'no playback or embed fields; logos present');
ok(r.b.data.watch_page_url.startsWith('https://www.themoviedb.org/'), 'TMDB where-to-watch page in data');
r = await get('/api/movies/550/sources?region=JP');
ok(r.s === 200 && Array.isArray(r.b.data.sources) && r.b.data.sources.length === 0 && r.b.data.watch_page_url === null, 'no sources → empty array');
r = await get('/api/movies/19/sources?region=JP');
s = r.b.data.sources;
ok(r.s === 200 && s.length === 1 && s[0].provider === 'Internet Archive' && s[0].url === 'https://archive.org/details/Metropolis1927' && s[0].url_type === 'title' && s[0].offers.join() === 'free' && !('embed_url' in s[0]) && s[0].license.includes('publicdomain'), 'public-domain Archive source: its own page, no embed (strict title, licence required)', s);

// CORS and methods
r = await get('/api/movies/trending', { origin: 'https://evil.example' });
ok(r.s === 403 && r.b.error.code === 'forbidden_origin' && !r.h.get('access-control-allow-origin'), 'foreign origin refused');
r = await get('/api/movies/trending', { origin: 'https://www.cleverlearning-nimbusmath.org' });
ok(r.s === 200 && r.h.get('access-control-allow-origin') === 'https://www.cleverlearning-nimbusmath.org', 'Nimbus origin allowed');
let p = await fetch(W + '/api/movies/trending', { method: 'POST', body: '{}' });
ok(p.status === 405, 'POST refused');
p = await fetch(W + '/api/movies/trending', { method: 'OPTIONS', headers: { origin: 'https://nimbus-os.pages.dev', 'access-control-request-method': 'GET' } });
ok(p.status === 204 && p.headers.get('access-control-allow-methods').includes('GET'), 'preflight');
r = await get('/api/movies/trending');
ok(r.h.get('x-content-type-options') === 'nosniff', 'nosniff header');
r = await get('/elsewhere');
ok(r.s === 404 && r.b.success === false, 'not an open proxy: other paths 404');

// Rate limit last (it uses up this IP's search budget for a minute)
let limited = null;
for (let i = 0; i < 40 && !limited; i++) { const x = await get('/api/movies/search?q=rl' + i); if (x.s === 429) limited = x; }
ok(limited && limited.b.error.code === 'rate_limited' && limited.h.get('retry-after') === '60', 'search rate limit');

console.log(`\n${pass} passed, ${failN} failed`);
process.exitCode = failN ? 1 : 0;
