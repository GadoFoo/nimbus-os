/*
 * Nimbus Movies API (/api/movies/*): a free-to-watch movie catalog. Runs inside the Pages worker
 * (dist/_worker.js/), so it deploys with the site and needs no separate Worker, database or secret.
 *
 * Two free sources, no TMDB, no Nepu, no scraping:
 *   Classics  the Internet Archive (archive.org), below
 *   Modern    full films posted by studios on their official YouTube channels (cloudflare/modern-movies.js)
 *
 * Classics: the Internet Archive (archive.org).
 *   Catalog   archive.org advanced search over the Feature Films collection
 *   Details   archive.org metadata API
 *   Posters   archive.org item thumbnails (archive.org/services/img/{id})
 *   Playback  the Archive's own MP4 files, streamed by the browser straight from archive.org
 *
 * Only films that are genuinely free to watch are listed: items in the Archive's Feature Films collection
 * that are marked public domain (Public Domain Mark, CC0 or the Archive's public-domain licence), released
 * in 1977 or earlier (Creative Commons claims on studio films, and "public domain" uploads of recent films,
 * are not trustworthy, so neither is listed), and that have a browser-playable MP4. Every rule is checked
 * again on the item itself before a details page or the player is served, so an id can't be used to reach
 * any other Archive item.
 *
 * Responses: { success: true, data, meta? , attribution } or { success: false, error: { code, message } }.
 * Cached in Cloudflare's edge cache (Cache API) per endpoint; browsers may reuse responses for 5 minutes.
 */

import { modernRoute, modernHealth } from './modern-movies.js';

const IA = 'https://archive.org';
const VERSION = '2.1.0';
const PER_PAGE = 30;
const MAX_PAGES = 100;
const LATEST_YEAR = 1977;
// US public domain: everything published in 1930 or earlier. Films from 1931-1977 are public domain only if
// their copyright lapsed, which the Archive can't verify; recent uploads of such films are often mislabeled
// studio films (e.g. Universal's Frankenstein and Dracula, uploaded 2023-2025 "public domain"). So they're
// listed only when the item has been on the Archive since before TRUSTED_BEFORE, i.e. it has stood for a
// decade in a curated collection where infringing uploads are taken down.
const PD_THROUGH = 1930;
const TRUSTED_BEFORE = '2016-01-01';

export const IDENT = /^[A-Za-z0-9][\w.-]{2,99}$/;
export const PD_LICENSE = /^https?:\/\/(www\.)?creativecommons\.org\/(publicdomain\/(mark|zero)\/|licenses\/publicdomain\/?)/i;
// Nimbus OS is used by students: exploitation and adult films are left out even when they're public domain.
const UNSUITABLE = /\b(nudis[mt]s?|nudity|nude|naked|sex|sexy|sexploitation|erotic\w*|porn\w*|altersporno|stag films?|burlesque|striptease|concentration camps?|atrocit(y|ies))\b/i;
// Bundles of several films, and trailers, aren't single movies.
const NOT_A_FILM = /\b(trailers?|compilation|trilogy|quadrilogy|anthology|double feature|triple feature|collection of)\b/i;

const CATALOG = [
  'mediatype:(movies)',
  'collection:(feature_films)',
  'licenseurl:(*publicdomain*)',
  `(year:[1890 TO ${PD_THROUGH}] OR (year:[${PD_THROUGH + 1} TO ${LATEST_YEAR}] AND addeddate:[* TO ${TRUSTED_BEFORE}]))`,
  'format:("h.264" OR "512Kb MPEG4" OR "MPEG4" OR "h.264 IA")',
  '-title:(trailer OR trailers OR compilation OR trilogy OR quadrilogy OR anthology)',
  '-subject:(nudism OR nudist OR nudity OR sexploitation OR erotic OR porn OR pornography OR stag OR burlesque OR striptease)',
].join(' AND ').replace(/ AND -/g, ' -');

// Genres: matched against the Archive's subject keywords (and title words where subjects are thin).
export const GENRES = [
  ['action', 'Action', 'action OR "martial arts" OR kung-fu'],
  ['adventure', 'Adventure', 'adventure OR swashbuckler OR jungle'],
  ['animation', 'Animation', 'animation OR animated OR cartoon OR cartoons'],
  ['comedy', 'Comedy', 'comedy OR comedies OR slapstick'],
  ['crime', 'Crime', 'crime OR gangster OR gangsters OR heist'],
  ['documentary', 'Documentary', 'documentary OR documentaries'],
  ['drama', 'Drama', 'drama OR melodrama'],
  ['family', 'Family', 'family OR children OR kids'],
  ['fantasy', 'Fantasy', 'fantasy OR fairy'],
  ['film-noir', 'Film noir', 'noir OR "film noir"'],
  ['horror', 'Horror', 'horror OR monster OR monsters OR vampire OR zombie OR zombies'],
  ['musical', 'Musical', 'musical OR musicals'],
  ['mystery', 'Mystery', 'mystery OR detective OR whodunit OR sherlock'],
  ['romance', 'Romance', 'romance OR romantic'],
  ['science-fiction', 'Science fiction', '"science fiction" OR sci-fi OR scifi OR "sci fi" OR space OR alien OR aliens'],
  ['silent', 'Silent film', 'silent OR "silent film" OR "silent films"'],
  ['thriller', 'Thriller', 'thriller OR suspense'],
  ['war', 'War', 'war OR "world war" OR wwii OR "ww2"'],
  ['western', 'Western', 'western OR westerns OR cowboy OR cowboys'],
].map(([slug, name, q]) => ({
  slug, name, q,
  re: new RegExp('\\b(' + q.replace(/"/g, '').split(' OR ').map(w => w.replace(/[-]/g, '[- ]?').replace(/ /g, '\\s+')).join('|') + ')\\b', 'i'),
}));
const GENRE = Object.fromEntries(GENRES.map(g => [g.slug, g]));

const SORTS = {
  popular: 'downloads desc',
  trending: 'week desc',
  added: 'addeddate desc',
  rating: 'avg_rating desc',
  newest: 'year desc',
  oldest: 'year asc',
  title: 'titleSorter asc',
};

const TTL = { list: 3 * 3600, trending: 3600, added: 3600, search: 6 * 3600, movie: 24 * 3600, play: 24 * 3600, genres: 7 * 86400, health: 60 };
const BROWSER_TTL = 300;

export const ATTRIBUTION = {
  source: 'Internet Archive',
  url: 'https://archive.org/details/feature_films',
  notice: 'Films, posters and descriptions from the Internet Archive’s Feature Films collection. Every film listed is marked public domain there.',
};

/* ---------------- helpers ---------------- */
class ApiError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
const fail = (status, code, message, extra) => { throw new ApiError(status, code, message, extra); };

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers },
  });
}
const ok = (data, meta) => ({ success: true, data, ...(meta ? { meta } : {}), attribution: ATTRIBUTION });

export const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/^(the|a|an) /, '').trim();

// "Carnival of Souls (1962) Restored Public Domain Horror Classic" -> "Carnival of Souls"
// "I Bury the Living (1958) | Public Domain Horror Presentation"  -> "I Bury the Living"
export function cleanTitle(t) {
  let s = String(Array.isArray(t) ? t[0] : t || '').replace(/_/g, ' ');
  s = s.split(/\s+[|]\s+|\s+[–—]\s+|\s+-\s+(?=(full|public|classic|restored|feature|vintage|hd|colou?ri[sz]ed)\b)|\s+\+\s+/i)[0];
  s = s.replace(/\(\s*(1[89]|20)\d\d\s*\).*$/, ' ')
    .replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(full[- ]length movie|full movie|feature film|full film|ipod version|ipod|hd|720p|1080p|dvd quality|colou?ri[sz]ed|restored|remastered|public domain\b.*)$/gi, ' ')
    .replace(/\b(ipod( and flash)?( video)? versions?|flash video versions?|full movie|720p|1080p)\b/gi, ' ')
    .replace(/\s+[-–|:]\s*(18|19|20)\d\d\s*$/, '').replace(/[\s\-–|:,.]+$/, '').replace(/\s+/g, ' ').trim();
  return s || String(Array.isArray(t) ? t[0] : t || '').trim();
}

// The Archive's descriptions are HTML written by uploaders: keep the text only.
export function plainText(html, max) {
  let s = String(Array.isArray(html) ? html.join('\n') : html || '')
    .replace(/<\s*(br|\/p|\/div|\/li)\s*\/?>/gi, '\n').replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, '\'').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => { const c = +n; return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : ' '; })
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (max && s.length > max) s = s.slice(0, max).replace(/\s+\S*$/, '') + '…';
  return s;
}

// "69 min", "84 min.", "01:22:59", "01:23'10", "1h 8m" -> minutes
export function minutes(r) {
  const s = String(Array.isArray(r) ? r[0] : r || '').trim();
  if (!s) return null;
  let m;
  if ((m = s.match(/^(\d{1,2})[:h ]\s*(\d{1,2})[:'m ]\s*(\d{1,2})?/i))) return (+m[1]) * 60 + (+m[2]) + (m[3] && +m[3] >= 30 ? 1 : 0) || null;
  if ((m = s.match(/(\d{1,3})\s*(min|minutes|mins|m)\b/i))) return +m[1] || null;
  if ((m = s.match(/^(\d{1,3})$/))) return +m[1] || null;
  return null;
}

const licenseName = u => /publicdomain\/zero/i.test(u) ? 'CC0 (public domain)' : 'Public domain';
const yearOf = (y, t) => { const n = parseInt(Array.isArray(y) ? y[0] : y, 10); if (n >= 1880 && n <= 2100) return n; const m = String(t || '').match(/\((18|19|20)\d\d\)/); return m ? +m[0].slice(1, 5) : null; };
const subjects = s => [].concat(s || []).flatMap(x => String(x).split(/\s*[;,]\s*/)).map(x => x.trim()).filter(Boolean);
const genresOf = (subs, title) => { const t = subs.join(' | '); return GENRES.filter(g => g.re.test(t)).map(g => g.name).slice(0, 4); };
const suitable = (title, subs) => !UNSUITABLE.test(String(title || '')) && !UNSUITABLE.test(subs.join(' ')) && !NOT_A_FILM.test(String(title || ''));
export const poster = id => `${IA}/services/img/${encodeURIComponent(id)}`;

function card(d) {
  const subs = subjects(d.subject), title = cleanTitle(d.title);
  const avg = parseFloat(d.avg_rating), n = parseInt(d.num_reviews, 10) || 0;
  return {
    id: d.identifier,
    title,
    year: yearOf(d.year, d.title),
    poster: poster(d.identifier),
    description: plainText(d.description, 300) || null,
    genres: genresOf(subs, title),
    runtime: minutes(d.runtime),
    rating: n && avg ? { average: Math.round(avg * 10) / 10, count: n, scale: 5 } : null,
    views: parseInt(d.downloads, 10) || 0,
    license_name: licenseName(d.licenseurl),
    free: true,
    playable: true,
  };
}

async function upstream(url, timeout = 9000) {
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(timeout), headers: { 'user-agent': 'NimbusMovies/2.0 (+https://cleverlearning-nimbusmath.org/movies-api/)' } }); }
  catch { fail(503, 'provider_unavailable', 'The Internet Archive didn’t answer in time. Try again shortly.'); }
  if (r.status === 404) return null;
  if (r.status === 429) fail(503, 'provider_busy', 'The Internet Archive is busy right now. Try again in a few seconds.');
  if (!r.ok) { console.error('archive status', r.status, url); fail(503, 'provider_unavailable', 'The Internet Archive is having trouble right now. Try again shortly.'); }
  try { return await r.json(); } catch { fail(503, 'provider_unavailable', 'The Internet Archive sent an unexpected answer. Try again shortly.'); }
}

const FIELDS = ['identifier', 'title', 'year', 'addeddate', 'description', 'subject', 'licenseurl', 'avg_rating', 'num_reviews', 'downloads', 'runtime'];
async function search(q, { page = 1, rows = PER_PAGE, sort } = {}) {
  const u = new URL(IA + '/advancedsearch.php');
  u.searchParams.set('q', q);
  for (const f of FIELDS) u.searchParams.append('fl[]', f);
  for (const s of [].concat(sort || [])) u.searchParams.append('sort[]', s);
  u.searchParams.set('rows', String(rows));
  u.searchParams.set('page', String(page));
  u.searchParams.set('output', 'json');
  const d = await upstream(u.toString());
  if (!d?.response) fail(503, 'provider_unavailable', 'The Internet Archive sent an unexpected answer. Try again shortly.');
  return d.response;
}

// One page of films: duplicates (the Archive often has several uploads of one film) and unsuitable items removed.
async function listPage(q, sort, page, { exclude } = {}) {
  const r = await search(q, { page, sort: [sort, 'downloads desc'].filter((s, i, a) => s && a.indexOf(s) === i) });
  const seen = new Set(), data = [];
  for (const d of r.docs || []) {
    if (!IDENT.test(d.identifier || '') || d.identifier === exclude || !PD_LICENSE.test(String(d.licenseurl || ''))) continue;
    const subs = subjects(d.subject);
    if (!suitable(d.title, subs)) continue;
    const m = card(d);
    if (!m.title || !m.year || m.year > LATEST_YEAR || (m.year > PD_THROUGH && !(String(d.addeddate || '9999') < TRUSTED_BEFORE))) continue;
    const k = norm(m.title) + '|' + (m.year || '');
    if (seen.has(k)) continue;
    seen.add(k);
    data.push(m);
  }
  const total = r.numFound || 0;
  return { data, meta: { page, per_page: PER_PAGE, total_results: total, total_pages: Math.max(1, Math.min(Math.ceil(total / PER_PAGE), MAX_PAGES)) } };
}

/* ---------------- validation ---------------- */
function intParam(url, name, { min, max, def }) {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === '') return def;
  if (!/^\d{1,4}$/.test(raw) || +raw < min || +raw > max) fail(400, 'invalid_parameter', `"${name}" must be a whole number from ${min} to ${max}.`, { parameter: name });
  return +raw;
}
function ident(raw) {
  let id;
  try { id = decodeURIComponent(raw || ''); } catch { id = ''; }
  if (!IDENT.test(id)) fail(400, 'invalid_id', 'Movie ids are Internet Archive identifiers, like his_girl_friday.');
  return id;
}
function searchText(url) {
  const q = (url.searchParams.get('q') || '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q) fail(400, 'missing_parameter', 'Add a search term: /api/movies/search?q=title', { parameter: 'q' });
  if (q.length > 100) fail(400, 'invalid_parameter', 'Keep searches under 100 characters.', { parameter: 'q' });
  return q;
}
// Words for the Archive's Lucene query: letters and digits only, so no query syntax can be injected.
const terms = q => norm(q).split(' ').filter(w => w.length > 0 && !/^(and|or|not|to)$/.test(w)).slice(0, 8);

/* ---------------- the films themselves ---------------- */
async function metadata(id) {
  const d = await upstream(`${IA}/metadata/${encodeURIComponent(id)}`);
  if (!d || !d.metadata || d.is_dark) fail(404, 'not_found', 'That film isn’t in the Nimbus Movies library.');
  return d;
}

// Checks one Archive item against every rule of the free library. Returns the reason it fails, or null.
function rejectReason(m) {
  const cols = [].concat(m.collection || []);
  if (m.mediatype !== 'movies' || !cols.includes('feature_films')) return 'not_in_library';
  if (!PD_LICENSE.test(String(m.licenseurl || ''))) return 'not_free';
  const y = yearOf(m.year || m.date, m.title);
  if (!y || y > LATEST_YEAR) return 'not_free';
  if (y > PD_THROUGH && !(String(m.addeddate || m.publicdate || '9999') < TRUSTED_BEFORE)) return 'not_free';
  if (!suitable([].concat(m.title)[0], subjects(m.subject))) return 'not_in_library';
  return null;
}

function playable(id, files) {
  const url = name => `${IA}/download/${encodeURIComponent(id)}/${String(name).split('/').map(encodeURIComponent).join('/')}`;
  // Every browser plays H.264 MP4. Prefer the Archive's H.264 copies, then its 512Kb MP4.
  const rank = f => (/^h\.264/i.test(f.format || '') ? 0 : /512kb/i.test(f.format || '') ? 1 : /^mpeg4$/i.test(f.format || '') ? 2 : 9);
  const videos = (files || []).filter(f => /\.mp4$/i.test(f.name || '') && rank(f) < 9 && !/(^|\/)(sample|trailer)/i.test(f.name))
    .map(f => ({ name: f.name, rank: rank(f), height: parseInt(f.height, 10) || null, size: parseInt(f.size, 10) || null, length: parseFloat(f.length) || null }))
    .sort((a, b) => a.rank - b.rank || (b.height || 0) - (a.height || 0) || (b.size || 0) - (a.size || 0));
  // Some films are uploaded in several parts (reel 1, reel 2...). Then the player gets the parts in order
  // (and plays them one after another) instead of a choice of quality.
  // A single file of 40 minutes or more is the whole film: offer it (and its other qualities, same length) only.
  const longest = Math.max(0, ...videos.map(v => v.length || 0));
  let pool = videos;
  if (longest >= 2400) pool = videos.filter(v => v.length && Math.abs(v.length - longest) / longest < 0.03);
  const best = pool.filter(v => v.rank === pool[0]?.rank && (!v.length || v.length >= 60));
  const parts = longest >= 2400 ? 1 : new Set(best.map(v => v.name.replace(/\.mp4$/i, '').replace(/[._-]?(512kb|h\.?264|ia)$/i, ''))).size;
  const sources = [];
  if (parts > 1) {
    best.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true })).slice(0, 12)
      .forEach((v, i) => sources.push({ label: `Part ${i + 1}`, url: url(v.name), type: 'video/mp4', height: v.height, size: v.size }));
  } else {
    const seen = new Set();
    for (const v of pool) {
      const k = v.height || `r${v.rank}`;
      if (seen.has(k) || sources.length >= 4) continue;
      seen.add(k);
      sources.push({ label: v.height ? `${v.height}p` : v.rank === 1 ? 'Low' : 'Standard', url: url(v.name), type: 'video/mp4', height: v.height, size: v.size });
    }
  }
  const subtitles = (files || []).filter(f => /\.(srt|vtt)$/i.test(f.name || '')).slice(0, 6).map((f, i) => ({
    path: `/api/movies/play/${encodeURIComponent(id)}/subtitles/${i}`,
    label: /\.asr\./i.test(f.name) ? 'English (auto-generated)' : (f.name.match(/[._-](en|eng|english|es|fr|de|it|pt)[._-]?[^/]*\.(srt|vtt)$/i)?.[1] || 'Subtitles').replace(/^(en|eng|english)$/i, 'English'),
    url: url(f.name), format: /\.vtt$/i.test(f.name) ? 'vtt' : 'srt',
  }));
  const duration = parts > 1 ? best.reduce((t, v) => t + (v.length || 0), 0) || null : (pool.find(v => v.length)?.length || null);
  return { sources, subtitles, parts, duration: duration ? Math.round(duration) : null };
}

async function play(id) {
  const d = await metadata(id), m = d.metadata, why = rejectReason(m);
  if (why) fail(403, 'not_playable', 'That item isn’t a free film in the Nimbus Movies library, so it can’t be played here.');
  const p = playable(id, d.files);
  if (!p.sources.length) fail(404, 'not_playable', 'The Internet Archive has no browser-playable copy of this film right now.');
  return {
    id, title: cleanTitle(m.title), year: yearOf(m.year || m.date, m.title),
    license: m.licenseurl, license_name: licenseName(m.licenseurl),
    duration: p.duration, sources: p.sources, subtitles: p.subtitles, multi_part: p.parts > 1,
    details_url: `${IA}/details/${id}`, embed_url: `${IA}/embed/${id}`,
    poster: poster(id),
    attribution: 'Film hosted by the Internet Archive (archive.org).',
  };
}

async function details(id) {
  const d = await metadata(id), m = d.metadata, why = rejectReason(m);
  if (why) fail(404, 'not_found', 'That film isn’t in the Nimbus Movies library. Only films that are free to watch are listed.');
  const subs = subjects(m.subject), title = cleanTitle(m.title), year = yearOf(m.year || m.date, m.title);
  const p = playable(id, d.files);
  const genres = genresOf(subs, title);
  const people = k => [].concat(m[k] || []).flatMap(x => String(x).split(/\s*[;]\s*/)).map(s => plainText(s, 80)).filter(Boolean).slice(0, 12);
  const runtime = minutes(m.runtime) || (p.duration ? Math.round(p.duration / 60) : null);
  // More like this: the most watched free films sharing its first genre (or, failing that, the library's most watched).
  const g = GENRES.find(x => x.name === genres[0]);
  let related = [];
  try { related = (await listPage(g ? `${CATALOG} AND subject:(${g.q})` : CATALOG, 'downloads desc', 1, { exclude: id })).data.filter(x => norm(x.title) !== norm(title)).slice(0, 16); }
  catch { related = []; }
  // A real poster or cover, when the uploader included one (the item thumbnail is a small video frame).
  const art = (d.files || []).filter(f => /\.(jpe?g|png)$/i.test(f.name || '') && !/(\.thumbs\/|__ia_thumb|_thumb\.|screenshot)/i.test(f.name)
    && (parseInt(f.size, 10) || 0) > 15000 && (parseInt(f.size, 10) || 0) < 6e6)
    .sort((a, b) => (/poster|cover|folder|front/i.test(b.name) - /poster|cover|folder|front/i.test(a.name)) || (parseInt(b.size, 10) - parseInt(a.size, 10)))[0];
  const artUrl = art ? `${IA}/download/${encodeURIComponent(id)}/${String(art.name).split('/').map(encodeURIComponent).join('/')}` : null;
  return {
    id, title, year,
    artwork: artUrl,
    original_title: [].concat(m.title)[0] !== title ? [].concat(m.title)[0] : null,
    description: plainText(m.description, 4000) || null,
    poster: poster(id),
    genres,
    subjects: subs.slice(0, 12),
    runtime,
    language: [].concat(m.language || [])[0] || null,
    color: [].concat(m.color || [])[0] || null,
    sound: [].concat(m.sound || [])[0] || null,
    directors: people('director'),
    cast: people('contributor').length ? people('contributor') : people('starring'),
    creators: people('creator'),
    rating: null,
    added: m.addeddate || m.publicdate || null,
    license: m.licenseurl, license_name: licenseName(m.licenseurl),
    archive_url: `${IA}/details/${id}`,
    availability: p.sources.length
      ? { status: 'free', label: 'Free · Plays in Nimbus', playable: true }
      : { status: 'unavailable', label: 'No playable copy right now', playable: false },
    playback: { sources: p.sources, subtitles: p.subtitles, multi_part: p.parts > 1, duration: p.duration },
    related,
  };
}

async function subtitle(id, index) {
  const p = await play(id), s = p.subtitles[index];
  if (!s) fail(404, 'not_found', 'That film has no such subtitle track.');
  let r;
  try { r = await fetch(s.url, { signal: AbortSignal.timeout(9000) }); } catch { fail(503, 'provider_unavailable', 'The Internet Archive didn’t answer in time. Try again shortly.'); }
  if (!r.ok) fail(503, 'provider_unavailable', 'The subtitles couldn’t be fetched from the Internet Archive.');
  return { label: s.label, vtt: toVtt((await r.text()).slice(0, 3e6), s.format) };
}
export function toVtt(text, format) {
  const t = String(text).replace(/^\uFEFF/, '').replace(/\r/g, '');
  const ts = /(\d{1,2}):(\d\d):(\d\d)[,.](\d{1,3})/g;
  const body = format === 'vtt' ? t.replace(/^WEBVTT[^\n]*\n+/, '')
    : t.replace(ts, (_, h, m, x, f) => `${h.padStart(2, '0')}:${m}:${x}.${f.padEnd(3, '0')}`).replace(/^\d+\n(?=\d\d:\d\d)/gm, '');
  return 'WEBVTT\n\n' + body.replace(/<(?!\/?[biu]>)[^>\n]*>/g, '').trim() + '\n';
}

/* ---------------- routing ---------------- */
const INDEX = {
  name: 'Nimbus Movies API', version: VERSION,
  description: 'Free-to-watch films: public-domain classics from the Internet Archive, and modern films posted in full by their studios on YouTube.',
  endpoints: {
    'GET /api/movies/trending?page=': 'Most watched this week',
    'GET /api/movies/popular?page=': 'Most watched of all time',
    'GET /api/movies/latest?page=': 'Recently added to the library',
    'GET /api/movies/top?page=': 'Highest rated by Archive reviewers',
    'GET /api/movies/genres': 'Genres',
    'GET /api/movies/browse?genre=&decade=&sort=&page=': 'By genre and/or decade; sort popular, trending, added, rating, newest, oldest, title',
    'GET /api/movies/search?q=&page=': 'Search titles (then descriptions)',
    'GET /api/movies/movie/{id}': 'Details, playback and related films',
    'GET /api/movies/play/{id}': 'Playable MP4s and subtitles of one film',
    'GET /api/movies/play/{id}/subtitles/{n}': 'One subtitle track as WebVTT',
    'GET /api/movies/modern?sort=&genre=&decade=&page=': 'Modern films; sort popular, newest, oldest, added, title, longest, shortest',
    'GET /api/movies/modern/genres': 'Genres of the modern films',
    'GET /api/movies/modern/channels': 'The official studio channels modern films come from',
    'GET /api/movies/modern/search?q=&page=': 'Search modern films by title, cast and director',
    'GET /api/movies/movie/yt-{videoId}': 'Details of a modern film (checked with YouTube first)',
    'GET /api/movies/play/yt-{videoId}': 'The YouTube video to play (checked with YouTube first)',
    'GET /api/movies/health': 'Status',
  },
};

async function route(url, env) {
  const parts = url.pathname.replace(/^\/api\/movies\/?/, '').split('/').filter(Boolean);
  const [a, b, c, d] = parts;
  const page = () => intParam(url, 'page', { min: 1, max: MAX_PAGES, def: 1 });
  if (!a) return { ttl: 3600, body: ok(INDEX) };
  const modern = await modernRoute(parts, url, { env, fail, intParam, searchText });
  if (modern) return modern;
  if (a === 'health' && !b) {
    const t = Date.now();
    const [r, m] = await Promise.all([search(CATALOG, { rows: 0 }), modernHealth(env, url.origin)]);
    return { ttl: TTL.health, body: ok({ status: 'operational', provider: 'Internet Archive', library_size: r.numFound || 0, latency_ms: Date.now() - t, version: VERSION, modern: m }) };
  }
  if (a === 'genres' && !b) return { ttl: TTL.genres, body: ok(GENRES.map(g => ({ slug: g.slug, name: g.name }))) };
  if (['trending', 'popular', 'latest', 'top'].includes(a) && !b) {
    const sort = { trending: SORTS.trending, popular: SORTS.popular, latest: SORTS.added, top: SORTS.rating }[a];
    const q = a === 'top' ? `${CATALOG} AND num_reviews:[3 TO 100000]` : CATALOG;
    const r = await listPage(q, sort, page());
    return { ttl: a === 'trending' || a === 'latest' ? TTL.trending : TTL.list, body: ok(r.data, r.meta) };
  }
  if (a === 'browse' && !b) {
    const gs = url.searchParams.get('genre') || '', sortK = url.searchParams.get('sort') || 'popular';
    if (gs && !GENRE[gs]) fail(400, 'invalid_parameter', `Unknown genre "${gs.slice(0, 30)}". See /api/movies/genres.`, { parameter: 'genre' });
    if (!SORTS[sortK]) fail(400, 'invalid_parameter', `"sort" must be one of ${Object.keys(SORTS).join(', ')}.`, { parameter: 'sort' });
    const decade = intParam(url, 'decade', { min: 1890, max: 1970, def: 0 });
    if (decade && decade % 10) fail(400, 'invalid_parameter', '"decade" must be a decade, like 1940.', { parameter: 'decade' });
    let q = CATALOG;
    if (gs) q += ` AND subject:(${GENRE[gs].q})`;
    if (decade) q += ` AND year:[${decade} TO ${decade + 9}]`;
    const r = await listPage(q, SORTS[sortK], page());
    return { ttl: TTL.list, body: ok(r.data, { ...r.meta, genre: gs || null, decade: decade || null, sort: sortK }) };
  }
  if (a === 'search' && !b) {
    const q = searchText(url), w = terms(q), p = page();
    if (!w.length) return { ttl: TTL.search, body: ok([], { page: 1, total_pages: 1, total_results: 0, query: q }) };
    const words = w.map(x => /^\d+$/.test(x) ? x : x + (x.length > 3 ? '*' : '')).join(' AND ');
    // Titles first; if no title matches, search descriptions, subjects and credits too.
    let r = await listPage(`${CATALOG} AND title:(${words})`, 'downloads desc', p);
    let matched = 'title';
    if (p === 1 && !r.data.length) { r = await listPage(`${CATALOG} AND (${w.join(' AND ')})`, 'downloads desc', 1); matched = 'text'; }
    return { ttl: TTL.search, body: ok(r.data, { ...r.meta, query: q, matched }) };
  }
  if (a === 'movie' && b && !c) return { ttl: TTL.movie, body: ok(await details(ident(b))) };
  if (a === 'play' && b && !c) return { ttl: TTL.play, body: ok(await play(ident(b))) };
  if (a === 'play' && b && c === 'subtitles' && d !== undefined && parts.length === 4) {
    if (!/^\d$/.test(d)) fail(400, 'invalid_parameter', 'Subtitle tracks are numbered from 0.');
    return { ttl: TTL.play, body: ok(await subtitle(ident(b), +d)) };
  }
  fail(404, 'not_found', 'No such endpoint. See /api/movies for the list.');
}

export async function handleMovies(request, env, ctx) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { allow: 'GET, HEAD, OPTIONS' } });
  if (request.method !== 'GET' && request.method !== 'HEAD') return json({ success: false, error: { code: 'method_not_allowed', message: 'Only GET is supported.' } }, 405, { allow: 'GET, HEAD, OPTIONS' });
  const edge = typeof caches !== 'undefined' ? caches.default : null;
  // Only the parameters each endpoint uses form the cache key, so junk parameters can't flood the cache.
  const keep = ['page', 'q', 'genre', 'decade', 'sort'].filter(k => url.searchParams.has(k)).map(k => `${k}=${encodeURIComponent(url.searchParams.get(k).toLowerCase())}`);
  const key = new Request(`https://nimbus-movies.cache/v4${url.pathname}?${keep.join('&')}`);
  if (edge && !url.pathname.endsWith('/health')) {
    const hit = await edge.match(key).catch(() => null);
    if (hit) { const h = new Headers(hit.headers); h.set('x-cache', 'HIT'); h.set('cache-control', `public, max-age=${BROWSER_TTL}`); h.delete('cdn-cache-control'); return new Response(hit.body, { status: hit.status, headers: h }); }
  }
  try {
    const { ttl, body } = await route(url, env);
    const res = json(body, 200, { 'cache-control': `public, max-age=${Math.min(ttl, BROWSER_TTL)}`, 'x-cache': 'MISS' });
    if (edge && ttl > 60) {
      const copy = new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': `public, max-age=${Math.min(ttl, BROWSER_TTL)}`, 'cdn-cache-control': `max-age=${ttl}` } });
      const put = edge.put(key, new Response(copy.body, { headers: { ...Object.fromEntries(copy.headers), 'cache-control': `public, max-age=${ttl}` } })).catch(() => {});
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(put);
    }
    return res;
  } catch (e) {
    if (e instanceof ApiError) return json({ success: false, error: { code: e.code, message: e.message, ...(e.extra || {}) } }, e.status, { 'cache-control': 'no-store' });
    console.error('movies api', e && e.stack || e);
    return json({ success: false, error: { code: 'internal_error', message: 'Something went wrong on our side. Try again.' } }, 500, { 'cache-control': 'no-store' });
  }
}
