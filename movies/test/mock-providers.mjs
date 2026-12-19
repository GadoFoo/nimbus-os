// Local stand-in for TMDB and the Internet Archive, used only by the tests (wrangler dev with
// TMDB_BASE/IA_BASE pointing here). Responses follow the providers' documented shapes.
// Run: node test/mock-providers.mjs [port]   (default 8799)
import http from 'node:http';

const PORT = +(process.argv[2] || 8799);
export const calls = [];
const GENRES = [{ id: 28, name: 'Action' }, { id: 12, name: 'Adventure' }, { id: 35, name: 'Comedy' }, { id: 18, name: 'Drama' },
  { id: 27, name: 'Horror' }, { id: 878, name: 'Science Fiction' }, { id: 10751, name: 'Family' }];
const M = (id, title, date, genres, extra = {}) => ({ id, title, original_title: title, overview: `${title} overview.`, release_date: date,
  genre_ids: genres, poster_path: `/p${id}.jpg`, backdrop_path: `/b${id}.jpg`, popularity: 100 + id / 10, vote_average: 7.25, vote_count: 900,
  original_language: 'en', adult: false, ...extra });
const MOVIES = [
  M(550, 'Fight Club', '1999-10-15', [18]),
  M(603, 'The Matrix', '1999-03-30', [28, 878]),
  M(19, 'Metropolis', '1927-01-10', [18, 878]),
  M(1001, 'New Release', new Date(Date.now() - 10 * 864e5).toISOString().slice(0, 10), [35]),
  M(666, 'Hidden Adult', '2001-01-01', [18], { adult: true }),
  M(3085, 'His Girl Friday', '1940-01-18', [35]),
  M(10331, 'Night of the Living Dead', '1968-10-04', [27]),
];
const page = (results, p) => ({ page: p, results, total_pages: 3, total_results: 60 });

function tmdb(u, res, auth) {
  if (auth !== 'Bearer test-token' && u.searchParams.get('api_key') !== 'test-key') return send(res, 401, { status_code: 7, status_message: 'Invalid API key' });
  const p = +(u.searchParams.get('page') || 1), path = u.pathname.replace(/^\/3/, '');
  if (path === '/genre/movie/list') return send(res, 200, { genres: GENRES });
  if (path === '/trending/movie/week') return send(res, 200, page(MOVIES, p));
  if (path === '/movie/popular') return send(res, 200, page([...MOVIES].reverse(), p));
  if (path === '/search/movie') {
    const q = (u.searchParams.get('query') || '').toLowerCase();
    if (q === 'boom') return send(res, 500, { status_message: 'internal' });
    return send(res, 200, page(MOVIES.filter(m => m.title.toLowerCase().includes(q)), p));
  }
  if (path === '/discover/movie') {
    const g = u.searchParams.get('with_genres'), money = u.searchParams.get('with_watch_monetization_types');
    if (money && !u.searchParams.get('watch_region')) return send(res, 422, { status_message: 'watch_region required' });
    const list = money === 'free|ads' ? MOVIES.filter(m => m.id === 3085 || m.id === 10331) : money === 'flatrate' ? MOVIES.filter(m => m.id === 550) : MOVIES;
    return send(res, 200, page(list.filter(m => !g || m.genre_ids.includes(+g)), p));
  }
  const m = path.match(/^\/movie\/(\d+)$/);
  if (m) {
    const mv = MOVIES.find(x => x.id === +m[1]);
    if (!mv) return send(res, 404, { status_code: 34, status_message: 'The resource you requested could not be found.' });
    const { genre_ids, ...rest } = mv;
    return send(res, 200, {
      ...rest, genres: GENRES.filter(g => genre_ids.includes(g.id)), runtime: 139, tagline: 'Mock tagline', status: 'Released',
      imdb_id: 'tt0137523', homepage: 'javascript:alert(1)',
      credits: { cast: [{ id: 819, name: 'Edward Norton', character: 'Narrator', order: 0, profile_path: '/en.jpg' }, { id: 287, name: 'Brad Pitt', character: 'Tyler Durden', order: 1, profile_path: null }],
        crew: [{ id: 7467, name: 'David Fincher', job: 'Director', department: 'Directing', profile_path: '/df.jpg' }, { id: 1, name: 'Grip Person', job: 'Grip', department: 'Crew' }] },
      images: { posters: [{ file_path: '/p1.jpg', width: 1000, height: 1500, iso_639_1: 'en' }], backdrops: [{ file_path: '/b1.jpg', width: 1920, height: 1080, iso_639_1: null }], logos: [] },
      release_dates: { results: [{ iso_3166_1: 'US', release_dates: [{ certification: '' }, { certification: 'R' }] }, { iso_3166_1: 'GB', release_dates: [{ certification: '18' }] }] },
      videos: { results: [{ site: 'YouTube', key: 'qtRKdVHc-cE', type: 'Trailer', name: 'Official Trailer', official: true }, { site: 'Vimeo', key: 'x', type: 'Trailer' }, { site: 'YouTube', key: 'bad key<script>', type: 'Trailer' }] },
      recommendations: { page: 1, results: [MOVIES[1], MOVIES[4], { ...MOVIES[2], poster_path: null }, MOVIES[5]] },
      'watch/providers': { results: {
        US: { link: 'https://www.themoviedb.org/movie/550-fight-club/watch?locale=US', flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/nf.jpg', display_priority: 1 }],
          rent: [{ provider_id: 2, provider_name: 'Apple TV', logo_path: '/atv.jpg', display_priority: 3 }, { provider_id: 10, provider_name: 'Amazon Video', logo_path: '/az.jpg', display_priority: 2 }],
          buy: [{ provider_id: 10, provider_name: 'Amazon Video', logo_path: '/az.jpg', display_priority: 2 }, { provider_id: 999, provider_name: 'Obscure Flix', logo_path: '/of.jpg', display_priority: 9 }] },
        GB: { link: 'https://www.themoviedb.org/movie/550-fight-club/watch?locale=GB', buy: [{ provider_id: 10, provider_name: 'Amazon Video', logo_path: '/az.jpg', display_priority: 2 }] },
      } },
    });
  }
  send(res, 404, { status_code: 34 });
}

const PD = 'http://creativecommons.org/licenses/publicdomain/';
// Free-library search: a realistic mix the Worker must filter (unsuitable, unlicensed, unknown to TMDB, duplicates).
const FREE_DOCS = [
  { identifier: 'his_girl_friday', title: 'His Girl Friday', year: '1940', licenseurl: PD, subject: 'romance;comedy', downloads: 1339523 },
  { identifier: 'sex_madness', title: 'Sex Madness', year: '1938', licenseurl: PD, downloads: 3734677 },
  { identifier: 'night_of_the_living_dead', title: 'Night of the Living Dead (1968) [HD]', year: '1968', licenseurl: 'https://creativecommons.org/publicdomain/mark/1.0/', downloads: 900000 },
  { identifier: 'nolicense_film', title: 'The Matrix', year: '1999', licenseurl: 'http://example.com/all-rights-reserved', downloads: 800000 },
  { identifier: 'unknown_film', title: 'A Film TMDB Never Heard Of', year: '1931', licenseurl: PD, downloads: 700000 },
  { identifier: 'Metropolis1927', title: 'Metropolis', year: '1927', licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/', downloads: 600000 },
  { identifier: 'metropolis_copy', title: 'Metropolis', year: '1927', licenseurl: PD, downloads: 500000 },
  { identifier: 'bad id<script>', title: 'Metropolis', year: '1927', licenseurl: PD },
];
const META = {
  his_girl_friday: { metadata: { mediatype: 'movies', title: 'His Girl Friday', year: '1940', licenseurl: PD, collection: ['feature_films'] }, files: [
    { name: 'his_girl_friday.asr.srt', format: 'SubRip', source: 'original' },
    { name: 'his_girl_friday.mp4', format: 'h.264', source: 'derivative', size: '575274912', height: '480', length: '5504.57' },
    { name: 'his_girl_friday.ogv', format: 'Ogg Video', height: '304' },
    { name: 'his_girl_friday_512kb.mp4', format: '512Kb MPEG4', size: '401207987', height: '240', length: '5504.52' },
    { name: 'his_girl_friday.avi', format: 'Cinepack' } ] },
  closed_film: { metadata: { mediatype: 'movies', title: 'Closed', licenseurl: '' }, files: [{ name: 'closed.mp4', format: 'h.264' }] },
  pd_audio: { metadata: { mediatype: 'audio', title: 'Audio', licenseurl: PD }, files: [] },
  no_video: { metadata: { mediatype: 'movies', title: 'No video', licenseurl: PD }, files: [{ name: 'x.ogv', format: 'Ogg Video' }] },
};

function archive(u, res) {
  if (u.pathname.startsWith('/metadata/')) return send(res, 200, META[decodeURIComponent(u.pathname.slice(10))] || {});
  const q = u.searchParams.get('q') || '';
  if (q.startsWith('identifier:')) return send(res, 200, { response: { numFound: 1, docs: [{ identifier: 'his_girl_friday' }] } });
  if (q.includes('licenseurl:*creativecommons.org*')) {
    const pg = +(u.searchParams.get('page') || 1);
    return send(res, 200, { response: { numFound: 85, docs: pg === 1 ? FREE_DOCS : [] } });
  }
  const docs = /Metropolis/.test(q) ? [
    { identifier: 'Metropolis1927', title: 'Metropolis', year: '1927', licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/' },
    { identifier: 'metropolis-remix', title: 'Metropolis Remix', year: '1927', licenseurl: 'http://creativecommons.org/publicdomain/mark/1.0/' },
    { identifier: 'Metropolis_nolicense', title: 'Metropolis', year: '1927' },
  ] : [];
  send(res, 200, { response: { numFound: docs.length, docs } });
}

function send(res, status, body) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/__calls') return send(res, 200, { calls: calls.length, list: calls.slice(-50) });
  calls.push(u.pathname + u.search);
  if (u.pathname === '/advancedsearch.php' || u.pathname.startsWith('/metadata/')) return archive(u, res);
  if (u.pathname === '/download/his_girl_friday/his_girl_friday.asr.srt') {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\nHello <font color="red">there</font> <i>Hildy</i>\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,250\r\nSecond line\r\n');
  }
  tmdb(u, res, req.headers.authorization);
}).listen(PORT, '127.0.0.1', () => console.log('mock providers on', PORT));
