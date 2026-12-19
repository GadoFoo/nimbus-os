// End-to-end tests for the Nimbus Movies API against a running Worker (wrangler dev) whose providers point
// at test/mock-providers.mjs. Usage: node test/api.test.mjs [workerBase] [mockBase]
const W = process.argv[2] || 'http://127.0.0.1:8790';
const MOCK = process.argv[3] || 'http://127.0.0.1:8799';
let pass = 0, failN = 0;
const ok = (c, m, extra) => { if (c) pass++; else { failN++; console.log('FAIL', m, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : ''); } };
const get = async (p, h = {}) => { const r = await fetch(W + p, { headers: h }); let b = null; try { b = await r.json(); } catch {} return { s: r.status, h: r.headers, b }; };
const mockCalls = async () => (await (await fetch(MOCK + '/__calls')).json()).calls;
const isMovieBase = m => typeof m.id === 'string' && typeof m.title === 'string' && 'poster' in m && m.rating && 'average' in m.rating;
const isMovie = m => typeof m.id === 'string' && typeof m.title === 'string' && 'release_year' in m && 'poster' in m && Array.isArray(m.genres) && m.rating && 'average' in m.rating;

// Index and health
let r = await get('/api/movies');
ok(r.s === 200 && r.b.success && r.b.data.endpoints.length === 15, 'index lists endpoints', r.b);
r = await get('/api/movies/health');
ok(r.s === 200 && r.b.data.status === 'operational' && r.b.data.checks.database.status === 'ok' && r.b.data.checks.providers[0].status === 'ok', 'health operational', r.b);
ok(r.h.get('cache-control') === 'no-store', 'health not cached by browsers');
ok(r.b.data.checks.playback?.status === 'ok' && r.b.data.checks.playback.name === 'Internet Archive', 'health reports playback source', r.b.data.checks);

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
  ['/api/movies/discover', 'missing_parameter'], ['/api/movies/discover?availability=rent', 'invalid_parameter'], ['/api/movies/free?page=0', 'invalid_parameter'],
  ['/api/movies/free?page=201', 'invalid_parameter'], ['/api/movies/play/a', 'invalid_id'], ['/api/movies/play/..%2F..%2Fetc', 'invalid_id'], ['/api/movies/550/recs', 'not_found'], ['/api/movies/discover?genre=polka', 'invalid_parameter'], ['/api/movies/discover?genre=action&sort=x', 'invalid_parameter'],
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
ok(d.trailers.length === 1 && d.trailers[0].url === 'https://www.youtube.com/watch?v=qtRKdVHc-cE' && d.trailers[0].key === 'qtRKdVHc-cE', 'only valid YouTube trailers', d.trailers);
ok(d.availability.status === 'subscription' && d.availability.playable === false && d.availability.play_id === null, 'availability label: subscription', d.availability);
ok(d.recommendations.map(x => x.id).join() === '603,3085' && d.recommendations.every(isMovieBase), 'recommendations: no adult, posters only', d.recommendations);
ok(d.language === 'en' && d.rating.average === 7.3 && typeof d.popularity === 'number', 'language, rating, popularity');
ok(d.streaming.available && d.streaming.region === 'US' && d.streaming.regions_with_providers.join() === 'GB,US', 'streaming summary', d.streaming);
ok(!('watch_providers' in d) && !('genre_ids' in d), 'internal fields hidden');
r = await get('/api/movies/550?region=GB');
ok(r.b.data.content_rating === '18' && r.b.data.sources[0].provider === 'Amazon Video' && r.b.data.sources[0].offers.join() === 'buy', 'region GB');
r = await get('/api/movies/550', { 'cf-ipcountry': 'GB' });
ok(r.s === 200, 'country header accepted');
r = await get('/api/movies/999999');
ok(r.s === 404 && r.b.error.code === 'not_found', 'unknown movie 404', r.b);

r = await get('/api/movies/550?region=JP');
ok(r.b.data.availability.status === 'unavailable' && r.b.data.sources.length === 0, 'availability label: unavailable in JP', r.b.data.availability);
r = await get('/api/movies/550/recommendations');
ok(r.s === 200 && r.b.data.length === 2 && r.b.data[0].title === 'The Matrix', 'recommendations endpoint', r.b.data);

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
ok(r.s === 200 && s.length === 1 && s[0].provider === 'Internet Archive' && s[0].url === 'https://archive.org/details/Metropolis1927' && s[0].url_type === 'title' && s[0].offers.join() === 'free' && s[0].license.includes('publicdomain'), 'public-domain Archive source: its own page (strict title, licence required)', s);
ok(s[0].playable === true && s[0].play_id === 'Metropolis1927' && s[0].license_name === 'Public domain', 'Archive source is playable in Nimbus', s[0]);
ok(r.b.meta.availability.status === 'free' && r.b.meta.availability.play_id === 'Metropolis1927', 'sources meta: availability', r.b.meta);

// Availability filters (JustWatch through TMDB discover)
r = await get('/api/movies/discover?availability=free&region=US');
ok(r.s === 200 && r.b.data.map(x => x.id).join() === '3085,10331' && r.b.meta.availability === 'free' && r.b.meta.region === 'US' && r.b.meta.genre === null, 'discover free with ads, no genre', r.b);
r = await get('/api/movies/discover?availability=subscription&genre=drama', { 'cf-ipcountry': 'GB' });
ok(r.s === 200 && r.b.data.map(x => x.id).join() === '550' && r.b.meta.region === 'GB', 'discover subscription + genre, region from country', r.b.meta);

// Free library (Internet Archive, matched to TMDB)
r = await get('/api/movies/free');
let f = r.b.data;
ok(r.s === 200 && f.map(x => x.title).join('|') === 'His Girl Friday|Night of the Living Dead|Metropolis', 'free library: licensed, suitable, known to TMDB, deduplicated', f.map(x => x.title));
ok(f.every(x => isMovieBase(x) && x.free.playable && x.free.provider === 'Internet Archive' && x.genres.length), 'free items are full movie objects', f[0]);
ok(f[0].free.identifier === 'his_girl_friday' && f[1].free.identifier === 'night_of_the_living_dead' && f[1].free.license_name === 'Public domain' && f[2].free.identifier === 'Metropolis1927', 'free items carry their Archive id and licence', f.map(x => x.free));
ok(r.b.meta.total_pages === 3 && r.b.meta.source === 'Internet Archive', 'free pagination', r.b.meta);
before = await mockCalls();
r = await get('/api/movies/free');
ok(['edge', 'db'].includes(r.h.get('x-nimbus-cache')) && await mockCalls() === before, 'free library cached');
await new Promise(res => setTimeout(res, 300));
r = await get('/api/movies/10331?region=JP');
ok(r.b.data.availability.status === 'free' && r.b.data.availability.play_id === 'night_of_the_living_dead' && r.b.data.sources[0].provider === 'Internet Archive', 'details reuse the library’s Archive match', r.b.data.availability);

// Playback (Internet Archive files, licence re-checked)
r = await get('/api/movies/play/his_girl_friday');
let pl = r.b.data;
ok(r.s === 200 && pl.sources.length === 2 && pl.sources[0].label === '480p' && pl.sources[0].url === 'https://archive.org/download/his_girl_friday/his_girl_friday.mp4' && pl.sources[1].label === '240p', 'playable MP4s, best first', pl.sources);
ok(pl.sources.every(x => x.type === 'video/mp4' && x.url.startsWith('https://archive.org/download/')), 'only archive.org MP4 URLs');
ok(pl.subtitles.length === 1 && pl.subtitles[0].label === 'English (auto-generated)' && pl.subtitles[0].format === 'srt', 'subtitles listed', pl.subtitles);
ok(pl.duration === 5505 && pl.license_name === 'Public domain' && pl.details_url === 'https://archive.org/details/his_girl_friday', 'play metadata', pl);
ok(pl.subtitles[0].path === '/api/movies/play/his_girl_friday/subtitles/0', 'subtitle path for the player', pl.subtitles[0]);
r = await get('/api/movies/play/his_girl_friday/subtitles/0');
ok(r.s === 200 && r.b.data.vtt === 'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello there <i>Hildy</i>\n\n00:00:04.000 --> 00:00:05.250\nSecond line\n', 'subtitles converted to WebVTT, tags stripped', r.b.data);
r = await get('/api/movies/play/his_girl_friday/subtitles/3');
ok(r.s === 404 && r.b.error.code === 'not_found', 'unknown subtitle track 404', r.b);
r = await get('/api/movies/play/closed_film/subtitles/0');
ok(r.s === 403 && r.b.error.code === 'not_playable', 'no subtitles for unlicensed items', r.b);
for (const [id, status, code] of [['closed_film', 403, 'not_playable'], ['pd_audio', 403, 'not_playable'], ['no_video', 404, 'not_playable'], ['does_not_exist', 404, 'not_found']]) {
  r = await get('/api/movies/play/' + id);
  ok(r.s === status && r.b.error.code === code, `play refuses ${id}`, r.b);
}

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
