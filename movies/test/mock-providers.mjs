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
    const g = u.searchParams.get('with_genres');
    return send(res, 200, page(MOVIES.filter(m => !g || m.genre_ids.includes(+g)), p));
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

function archive(u, res) {
  const q = u.searchParams.get('q') || '';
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
  if (u.pathname === '/advancedsearch.php') return archive(u, res);
  tmdb(u, res, req.headers.authorization);
}).listen(PORT, '127.0.0.1', () => console.log('mock providers on', PORT));
