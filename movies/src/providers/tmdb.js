// TMDB metadata adapter. Turns TMDB responses into the Nimbus Movies format, so the rest of the API never
// sees provider-specific shapes. Terms: https://www.themoviedb.org/api-terms-of-use (non-commercial use with
// attribution; cache at most 6 months; where-to-watch data must be credited to JustWatch).
import { fail, upstream } from '../lib.js';

const API = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const img = (path, size) => (path ? IMG + size + path : null);

export const tmdb = {
  id: 'tmdb',
  name: 'TMDB',
  configured: env => !!(env.TMDB_TOKEN || env.TMDB_API_KEY),

  async call(env, path, params = {}) {
    if (!this.configured(env)) fail(503, 'provider_not_configured', 'The movie data provider isn’t set up on this server yet.');
    const base = env.TMDB_BASE || API;   // TMDB_BASE only exists in local tests (a mock server)
    const u = new URL(base + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v));
    const headers = { accept: 'application/json' };
    // TMDB offers two credentials: the long "API Read Access Token" (sent as a Bearer header) and the short
    // 32-character "API Key" (sent as ?api_key=). Accept either in either secret, since they're easy to mix up.
    const cred = String(env.TMDB_TOKEN || env.TMDB_API_KEY).trim();
    if (/^[0-9a-f]{32}$/i.test(cred)) u.searchParams.set('api_key', cred);
    else headers.authorization = 'Bearer ' + cred;
    return upstream(u.toString(), { headers }, { name: 'TMDB' });
  },

  async genres(env) {
    const d = await this.call(env, '/genre/movie/list', { language: 'en-US' });
    return (d?.genres || []).map(g => ({ id: g.id, name: g.name, slug: slug(g.name) }));
  },

  // Lists: one TMDB page = 20 movies. TMDB serves at most 500 pages.
  async list(env, which, page, genres) {
    const today = new Date().toISOString().slice(0, 10);
    const from = new Date(Date.now() - 75 * 864e5).toISOString().slice(0, 10);
    const d = which === 'trending' ? await this.call(env, '/trending/movie/week', { page, language: 'en-US' })
      : which === 'popular' ? await this.call(env, '/movie/popular', { page, language: 'en-US' })
      // "Recently released": theatrical or digital release in the last 75 days, newest first, enough votes to be real.
      : await this.call(env, '/discover/movie', { page, language: 'en-US', include_adult: false, sort_by: 'primary_release_date.desc',
        'primary_release_date.gte': from, 'primary_release_date.lte': today, 'vote_count.gte': 10, with_release_type: '2|3|4' });
    return page_(d, genres);
  },
  async search(env, q, page, year, genres) {
    return page_(await this.call(env, '/search/movie', { query: q, page, include_adult: false, language: 'en-US', primary_release_year: year }), genres);
  },
  // genreId may be null when filtering by availability only. monetization ('free|ads', 'flatrate') limits results
  // to films JustWatch lists as offered that way in `region`.
  async discover(env, genreId, page, sort, genres, { region, monetization } = {}) {
    return page_(await this.call(env, '/discover/movie', { with_genres: genreId, page, include_adult: false, language: 'en-US',
      sort_by: sort, 'vote_count.gte': sort === 'vote_average.desc' ? 300 : monetization ? 50 : 20,
      ...(monetization ? { watch_region: region, with_watch_monetization_types: monetization } : {}) }), genres);
  },

  // Everything about one movie in a single TMDB request (append_to_response).
  async movie(env, id) {
    const d = await this.call(env, `/movie/${id}`, {
      language: 'en-US', append_to_response: 'credits,images,release_dates,videos,watch/providers,recommendations',
      include_image_language: 'en,null',
    });
    if (!d || d.adult) return null;
    const crew = d.credits?.crew || [];
    const directors = crew.filter(c => c.job === 'Director').map(person);
    const ratings = {};
    for (const r of d.release_dates?.results || []) {
      const c = (r.release_dates || []).map(x => x.certification).find(Boolean);
      if (c) ratings[r.iso_3166_1] = c;
    }
    const watch = {};
    for (const [cc, w] of Object.entries(d['watch/providers']?.results || {})) {
      const kinds = {};
      for (const k of ['flatrate', 'free', 'ads', 'rent', 'buy']) if (w[k]?.length) kinds[k] = w[k].map(p => ({ id: p.provider_id, name: p.provider_name, logo: img(p.logo_path, 'w92'), priority: p.display_priority }));
      if (Object.keys(kinds).length) watch[cc] = { link: safeLink(w.link), ...kinds };
    }
    return {
      ...base(d),
      genres: (d.genres || []).map(g => g.name),
      genre_ids: (d.genres || []).map(g => g.id),
      tagline: d.tagline || null,
      runtime: d.runtime || null,
      status: d.status || null,
      budget: d.budget || null,
      revenue: d.revenue || null,
      homepage: safeLink(d.homepage),
      imdb_id: /^tt\d+$/.test(d.imdb_id || '') ? d.imdb_id : null,
      content_ratings: ratings,
      directors,
      director: directors[0]?.name || null,
      cast: (d.credits?.cast || []).slice(0, 30).map(c => ({ ...person(c), character: c.character || null, order: c.order })),
      crew: crew.filter(c => ['Director', 'Screenplay', 'Writer', 'Producer', 'Original Music Composer', 'Director of Photography', 'Editor'].includes(c.job))
        .slice(0, 30).map(c => ({ ...person(c), job: c.job, department: c.department })),
      images: {
        posters: (d.images?.posters || []).slice(0, 20).map(i => image(i, 'w342', 'w780')),
        backdrops: (d.images?.backdrops || []).slice(0, 20).map(i => image(i, 'w780', 'w1280')),
        logos: (d.images?.logos || []).slice(0, 5).map(i => image(i, 'w300', 'w500')),
      },
      // Official trailers on YouTube. The app plays them with YouTube's own embedded player.
      trailers: (d.videos?.results || []).filter(v => v.site === 'YouTube' && /^[\w-]{11}$/.test(v.key) && ['Trailer', 'Teaser'].includes(v.type))
        .sort((a, b) => (b.official - a.official) || (a.type === 'Trailer' ? -1 : 1)).slice(0, 4)
        .map(v => ({ name: v.name, type: v.type, official: !!v.official, site: 'YouTube', key: v.key,
          url: `https://www.youtube.com/watch?v=${v.key}` })),
      watch_providers: watch,
      // "More like this": TMDB's recommendations for this film.
      recommendations: (d.recommendations?.results || []).filter(m => !m.adult && m.poster_path).slice(0, 20).map(base),
    };
  },
};

export const slug = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function safeLink(u) { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' ? x.toString() : null; } catch { return null; } }
function person(c) { return { id: c.id, name: c.name, photo: img(c.profile_path, 'w185') }; }
function image(i, small, large) {
  return { small: img(i.file_path, small), large: img(i.file_path, large), original: img(i.file_path, 'original'), width: i.width, height: i.height, language: i.iso_639_1 || null };
}
function base(m) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(m.release_date || '') ? m.release_date : null;
  return {
    id: String(m.id),
    title: m.title || m.original_title || 'Untitled',
    original_title: m.original_title || null,
    description: m.overview || null,
    release_date: date,
    release_year: date ? +date.slice(0, 4) : null,
    language: m.original_language || null,
    poster: img(m.poster_path, 'w500'),
    poster_thumb: img(m.poster_path, 'w185'),
    backdrop: img(m.backdrop_path, 'w1280'),
    backdrop_thumb: img(m.backdrop_path, 'w780'),
    popularity: typeof m.popularity === 'number' ? Math.round(m.popularity * 10) / 10 : null,
    rating: { average: typeof m.vote_average === 'number' ? Math.round(m.vote_average * 10) / 10 : null, count: m.vote_count || 0 },
    source_ids: { tmdb: m.id },
  };
}
function page_(d, genres) {
  const names = new Map((genres || []).map(g => [g.id, g.name]));
  const results = (d?.results || []).filter(m => !m.adult).map(m => ({ ...base(m), genres: (m.genre_ids || []).map(id => names.get(id)).filter(Boolean) }));
  return { results, page: d?.page || 1, total_pages: Math.min(d?.total_pages || 0, 500), total_results: d?.total_results || 0 };
}
