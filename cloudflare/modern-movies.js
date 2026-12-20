/*
 * Nimbus Movies "Modern": recent films that studios and distributors post in full, for free, on their own
 * official YouTube channels. Part of the Nimbus Movies API (cloudflare/movies-api.js routes here).
 *
 * The catalog is public/movies/modern-catalog.json, built by scripts/sync-modern-movies.mjs from the YouTube
 * Data API (official channels only; public, embeddable, not age-restricted, an hour or longer) and Wikidata.
 * Before a film's details or player are served, YouTube's oEmbed endpoint is asked whether the video is still
 * up and still allows embedding, and that it still belongs to the channel it was listed from. Films play in
 * YouTube's own embedded player (youtube-nocookie.com), where YouTube may show ads. No TMDB, no scraping.
 *
 * Ids are "yt-" + the YouTube video id, e.g. yt-dQw4w9WgXcQ.
 */

export const YT_ID = /^yt-([A-Za-z0-9_-]{11})$/;
const CATALOG_PATH = '/movies/modern-catalog.json';
const MEMO_MS = 10 * 60 * 1000;
const PER_PAGE = 30;
const SORTS = ['popular', 'newest', 'oldest', 'added', 'title', 'longest', 'shortest'];
const slug = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/^(the|a|an) /, '').trim();

export const MODERN_ATTRIBUTION = {
  source: 'Official studio and distributor channels on YouTube',
  notice: 'Films posted in full by their studios and distributors on their own YouTube channels. They play in YouTube’s player, which may show ads. Details from YouTube and Wikidata.',
};

const thumb = (f, size) => `https://i.ytimg.com/vi/${f.video}/${size === 'big' ? ({ maxres: 'maxresdefault', sd: 'sddefault' }[f.thumb] || 'hqdefault') : 'mqdefault'}.jpg`;
const short = (s, n) => (s && s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s || null);

/* ---------------- the catalog ---------------- */
let memo = { at: 0, cat: null, pending: null };
async function load(env, origin) {
  if (memo.cat && Date.now() - memo.at < MEMO_MS) return memo.cat;
  if (!memo.pending) {
    memo.pending = (async () => {
      const req = new Request(origin + CATALOG_PATH);
      const r = env && env.ASSETS ? await env.ASSETS.fetch(req) : await fetch(req);
      if (!r.ok) throw new Error('catalog ' + r.status);
      const c = await r.json();
      const films = (c.films || []).filter(f => f && YT_ID.test(f.id) && f.video === f.id.slice(3) && f.title);
      for (const f of films) {
        f._n = norm(f.title);
        f._p = norm([f.cast, f.directors].flat().join(' '));
        f._d = norm(f.description || '');
        f._g = (f.genres || []).map(slug);
        f._t = Date.parse(f.published) || 0;
      }
      const cat = { ...c, films, byId: new Map(films.map(f => [f.id, f])), channels: c.channels || [] };
      memo = { at: Date.now(), cat, pending: null };
      return cat;
    })().catch(e => { memo.pending = null; throw e; });
  }
  return memo.pending;
}

export function modernCard(f) {
  return {
    id: f.id, title: f.title, year: f.year || null,
    poster: thumb(f), backdrop: thumb(f, 'big'),
    description: short(f.description, 300),
    genres: f.genres || [], runtime: f.runtime || null, rating: null,
    certification: f.certification || null,
    views: f.views || 0,
    source: 'youtube', channel: f.channel?.name || null,
    license_name: 'Free with ads', free: true, playable: true,
  };
}

/* ---------------- is it still up? ---------------- */
// YouTube oEmbed: 200 = public and embeddable, 401/403 = embedding turned off, 404 = removed or private.
async function stillUp(f, cat) {
  let r;
  try {
    r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + f.video)}`, { signal: AbortSignal.timeout(6000), headers: { 'user-agent': 'NimbusMovies/2.1 (+https://cleverlearning-nimbusmath.org/movies-api/)' } });
  } catch { return { ok: true, verified: false }; }
  if (r.status === 401 || r.status === 403) return { ok: false, reason: 'The studio no longer allows this film to be played outside YouTube.' };
  if (r.status === 404 || r.status === 400) return { ok: false, reason: 'This film has been taken down from YouTube.' };
  if (!r.ok) return { ok: true, verified: false };
  const o = await r.json().catch(() => null);
  // The video must still be on the official channel it was listed from.
  const handle = (cat.channels.find(c => c.id === f.channel?.id)?.handle || '').toLowerCase();
  const author = String(o?.author_url || '').toLowerCase();
  if (handle && author && !author.endsWith('/' + handle) && !author.includes('/channel/' + f.channel.id.toLowerCase())) {
    return { ok: false, reason: 'This video is no longer on the studio’s official channel.' };
  }
  return { ok: true, verified: true };
}

/* ---------------- routes ---------------- */
function pageOf(list, page) {
  const total = list.length, pages = Math.max(1, Math.ceil(total / PER_PAGE));
  return { data: list.slice((page - 1) * PER_PAGE, page * PER_PAGE).map(modernCard), meta: { page, per_page: PER_PAGE, total_results: total, total_pages: pages } };
}
const order = {
  popular: (a, b) => b.views - a.views,
  newest: (a, b) => (b.year || 0) - (a.year || 0) || b.views - a.views,
  oldest: (a, b) => (a.year || 9999) - (b.year || 9999) || b.views - a.views,
  added: (a, b) => b._t - a._t,
  title: (a, b) => a._n.localeCompare(b._n),
  longest: (a, b) => b.runtime - a.runtime,
  shortest: (a, b) => a.runtime - b.runtime,
};

export function searchModern(cat, q) {
  const w = norm(q).split(' ').filter(Boolean).slice(0, 8);
  if (!w.length) return [];
  const all = norm(q), re = w.map(x => new RegExp('(^| )' + x.replace(/[^a-z0-9]/g, '') + (x.length > 2 ? '' : '( |$)')));
  const scored = [];
  for (const f of cat.films) {
    let s = 0;
    if (f._n === all) s = 1000;
    else if (f._n.startsWith(all)) s = 600;
    else if (re.every(r => r.test(f._n))) s = 400;
    else if (re.every(r => r.test(f._n + ' ' + f._p))) s = 200;
    else if (w.length > 1 && re.every(r => r.test(f._n + ' ' + f._p + ' ' + f._d))) s = 50;
    if (s) scored.push([s + Math.log10(1 + f.views), f]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map(x => x[1]);
}

// Returns { ttl, body } like the classic routes, or null when the path isn't a modern one.
export async function modernRoute(parts, url, h) {
  const [a, b, c] = parts;
  const isModernId = x => YT_ID.test(x || '');
  if (a !== 'modern' && !((a === 'movie' || a === 'play') && isModernId(b) && !c)) return null;
  let cat;
  try { cat = await load(h.env, url.origin); }
  catch (e) { console.error('modern catalog', e && e.message); h.fail(503, 'catalog_unavailable', 'The modern movie list couldn’t be loaded. Try again shortly.'); }
  const ok = (data, meta) => ({ success: true, data, ...(meta ? { meta } : {}), attribution: MODERN_ATTRIBUTION });

  if (a === 'modern' && !b) {
    const sort = url.searchParams.get('sort') || 'popular', g = url.searchParams.get('genre') || '';
    if (!SORTS.includes(sort)) h.fail(400, 'invalid_parameter', `"sort" must be one of ${SORTS.join(', ')}.`, { parameter: 'sort' });
    if (g && !/^[a-z-]{2,30}$/.test(g)) h.fail(400, 'invalid_parameter', 'Unknown genre. See /api/movies/modern/genres.', { parameter: 'genre' });
    const decade = h.intParam(url, 'decade', { min: 1950, max: 2030, def: 0 });
    if (decade && decade % 10) h.fail(400, 'invalid_parameter', '"decade" must be a decade, like 2010.', { parameter: 'decade' });
    let list = cat.films;
    if (g) list = list.filter(f => f._g.includes(g));
    if (decade) list = list.filter(f => f.year >= decade && f.year < decade + 10);
    const r = pageOf([...list].sort(order[sort]), h.intParam(url, 'page', { min: 1, max: 500, def: 1 }));
    return { ttl: 1800, body: ok(r.data, { ...r.meta, sort, genre: g || null, decade: decade || null, generated_at: cat.generated_at }) };
  }
  if (a === 'modern' && b === 'genres' && !c) {
    const n = new Map();
    for (const f of cat.films) for (const g of f.genres || []) n.set(g, (n.get(g) || 0) + 1);
    return { ttl: 3600, body: ok([...n].filter(([, k]) => k >= 3).sort((x, y) => x[0].localeCompare(y[0])).map(([name, count]) => ({ slug: slug(name), name, count }))) };
  }
  if (a === 'modern' && b === 'channels' && !c) {
    return { ttl: 3600, body: ok(cat.channels.filter(x => x.films > 0).map(x => ({ id: x.id, name: x.name, owner: x.owner, films: x.films, url: `https://www.youtube.com/channel/${x.id}` }))) };
  }
  if (a === 'modern' && b === 'search' && !c) {
    const q = h.searchText(url);
    const r = pageOf(searchModern(cat, q), h.intParam(url, 'page', { min: 1, max: 500, def: 1 }));
    return { ttl: 1800, body: ok(r.data, { ...r.meta, query: q }) };
  }
  if (a === 'movie' || a === 'play') {
    const f = cat.byId.get(b);
    if (!f) h.fail(404, 'not_found', 'That film isn’t in the Nimbus Movies library.');
    const up = await stillUp(f, cat);
    if (a === 'play') {
      if (!up.ok) h.fail(410, 'not_playable', up.reason);
      return { ttl: 1800, body: ok({
        id: f.id, title: f.title, year: f.year, duration: f.seconds || null,
        player: 'youtube', video: f.video, embed_host: 'https://www.youtube-nocookie.com',
        watch_url: `https://www.youtube.com/watch?v=${f.video}`,
        channel: f.channel, verified: up.verified, captions: !!f.captions,
        license_name: 'Free with ads', notice: 'Plays in YouTube’s player. YouTube may show ads.',
      }) };
    }
    const g = f._g[0];
    const related = cat.films.filter(x => x !== f && (g ? x._g.includes(g) : true)).sort(order.popular).slice(0, 16).map(modernCard);
    return { ttl: 1800, body: ok({
      ...modernCard(f),
      description: f.description || null,
      directors: f.directors || [], cast: f.cast || [],
      added: f.published || null,
      wikidata_url: f.wikidata ? `https://www.wikidata.org/wiki/${f.wikidata}` : null,
      watch_url: `https://www.youtube.com/watch?v=${f.video}`,
      channel: f.channel, channel_url: `https://www.youtube.com/channel/${f.channel.id}`,
      availability: up.ok
        ? { status: 'free_with_ads', label: 'Free with ads · Plays in Nimbus', playable: true }
        : { status: 'unavailable', label: up.reason, playable: false },
      playback: { player: 'youtube', video: f.video, duration: f.seconds || null, captions: !!f.captions },
      related,
    }) };
  }
  h.fail(404, 'not_found', 'No such endpoint. See /api/movies for the list.');
}

export async function modernHealth(env, origin) {
  try { const c = await load(env, origin); return { films: c.films.length, channels: c.channels.filter(x => x.films > 0).length, updated: c.generated_at || null }; }
  catch { return { films: 0, channels: 0, updated: null, error: 'catalog_unavailable' }; }
}
