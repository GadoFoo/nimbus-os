// Internet Archive: the films Nimbus Movies can play itself.
//
// Only items in the Archive's Feature Films collection whose uploader marked them public domain or Creative
// Commons are used. Those licences allow anyone to stream the film, so the app plays the Archive's own MP4 files
// (served by archive.org, never copied to Cloudflare) in its built-in player. Everything else in Nimbus Movies
// links out to the official service that carries it.
//
//  - freeCatalog(): one page of the free library. Archive items are matched to TMDB (strict title + year) so
//    they get proper posters, genres and a details page; items TMDB doesn't know, or marks adult, are left out.
//  - playback(): the playable files of one Archive item, re-checked against its licence every time.
import { fail, upstream } from '../lib.js';

export const LICENSE_OK = /^https?:\/\/(www\.)?creativecommons\.org\/(publicdomain|licenses)\//i;
export const IDENT = /^[A-Za-z0-9][\w.-]{2,99}$/;
export const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/^(the|a|an) /, '').trim();

// Nimbus OS is used by students: exploitation films, and atrocity footage with graphic posters, are left out of
// the free library even when they're public domain. (Search and details still find them through TMDB, which
// filters adult titles.)
const UNSUITABLE = /\b(nudis[mt]s?|nudity|sex|sexploitation|erotic\w*|porn\w*|stag film|burlesque|striptease|concentration camps?|atrocit(y|ies))\b/i;
const PER_PAGE = 40;          // 1 Archive request + up to 40 TMDB searches stays under the 50-subrequest limit
export const MAX_FREE_PAGES = 200;

const base = env => env.IA_BASE || 'https://archive.org';
const licenseName = u => /publicdomain\/zero/i.test(u) ? 'CC0 (public domain)' : /publicdomain/i.test(u) ? 'Public domain'
  : (m => m ? `CC ${m[1].toUpperCase()}${m[2] ? ' ' + m[2] : ''}` : 'Creative Commons')(String(u).match(/licenses\/([a-z-]+)\/?([\d.]+)?/i));

// "His Girl Friday (1940) [HD]" -> "His Girl Friday"
export function cleanTitle(t) {
  return String(t || '').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ')
    .replace(/\b(full (length )?movie|feature film|full film|hd|720p|1080p|colori[sz]ed|restored|remastered)\b/gi, ' ')
    .replace(/\s+[-–|:]\s*(19|20)\d\d\s*$/, '').replace(/[\s\-–|:,.]+$/, '').replace(/\s+/g, ' ').trim();
}

export function archiveSource(identifier, license) {
  return {
    provider: 'Internet Archive',
    provider_id: `archive:${identifier}`,
    logo: null,
    offers: ['free'],
    url: `https://archive.org/details/${identifier}`,
    url_type: 'title',
    availability: 'available',
    regions: null,                         // no known restrictions
    license,
    license_name: licenseName(license),
    playable: true,                        // Nimbus Movies can play it: GET /api/movies/play/{play_id}
    play_id: identifier,
    data_source: 'Internet Archive',
  };
}

async function search(env, q, fields, { rows, page, sort } = {}) {
  const u = new URL(base(env) + '/advancedsearch.php');
  u.searchParams.set('q', q);
  for (const f of fields) u.searchParams.append('fl[]', f);
  if (sort) u.searchParams.append('sort[]', sort);
  u.searchParams.set('rows', String(rows || 10));
  u.searchParams.set('page', String(page || 1));
  u.searchParams.set('output', 'json');
  return upstream(u.toString(), {}, { name: 'Internet Archive', timeout: 8000 });
}

// TMDB → Archive (used on details pages): strict title + year match, licensed items only.
export async function archiveSources(env, movie) {
  if (!movie.release_year || movie.release_year > new Date().getFullYear() - 20) return [];   // only older films can plausibly be free
  const title = String(movie.title).replace(/["\\()[\]{}:^~*?!]/g, ' ').trim();
  if (!title) return [];
  let d;
  try { d = await search(env, `title:("${title}") AND mediatype:(movies) AND collection:(feature_films)`, ['identifier', 'title', 'year', 'licenseurl']); }
  catch { return []; }   // optional source: never fail the request
  const want = norm(movie.title);
  const x = (d?.response?.docs || []).find(x =>
    IDENT.test(x.identifier || '') && norm(cleanTitle(x.title)) === want &&
    Math.abs((parseInt(x.year, 10) || 0) - movie.release_year) <= 1 && LICENSE_OK.test(x.licenseurl || ''));
  return x ? [archiveSource(x.identifier, x.licenseurl)] : [];
}

// Archive → TMDB (used to build the free library). Returns the TMDB movie or null.
async function matchTmdb(env, provider, genres, doc) {
  const title = cleanTitle(doc.title), year = parseInt(doc.year, 10);
  if (!title || !year || title.length > 100) return null;
  let r;
  try { r = await provider.search(env, title, 1, undefined, genres); } catch { return null; }
  const want = norm(title);
  const hits = (r.results || []).filter(m => m.poster && m.release_year && Math.abs(m.release_year - year) <= 1 &&
    (norm(m.title) === want || norm(m.original_title) === want));
  hits.sort((a, b) => Math.abs(a.release_year - year) - Math.abs(b.release_year - year) || b.rating.count - a.rating.count);
  return hits[0] || null;
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

// One page of the free library, most watched first. Every item is a normal movie object plus `free`.
export async function freeCatalog(env, provider, genres, page) {
  const q = 'collection:(feature_films) AND mediatype:(movies) AND licenseurl:*creativecommons.org* AND year:[1890 TO 2030]'
    + ' -subject:(nudism OR nudist OR nudity OR sexploitation OR erotic OR exploitation)';
  const d = await search(env, q, ['identifier', 'title', 'year', 'licenseurl', 'subject', 'downloads'],
    { rows: PER_PAGE, page, sort: 'downloads desc' });
  const docs = (d?.response?.docs || []).filter(x => IDENT.test(x.identifier || '') && LICENSE_OK.test(x.licenseurl || '') &&
    !UNSUITABLE.test(x.title || '') && !UNSUITABLE.test([].concat(x.subject || []).join(' ')));
  const matched = await pool(docs, 6, x => matchTmdb(env, provider, genres, x));
  const seen = new Set(), results = [];
  docs.forEach((x, i) => {
    const m = matched[i];
    if (!m || seen.has(m.id)) return;
    seen.add(m.id);
    results.push({ ...m, free: { provider: 'Internet Archive', identifier: x.identifier, license: x.licenseurl, license_name: licenseName(x.licenseurl), playable: true } });
  });
  const total = d?.response?.numFound || 0;
  return { results, page, total_pages: Math.min(Math.ceil(total / PER_PAGE), MAX_FREE_PAGES), total_results: total, scanned: docs.length };
}

// The playable files of one Archive item. The licence and media type are checked on the item itself, so an id
// can't be used to play anything that isn't openly licensed.
export async function playback(env, identifier) {
  const d = await upstream(`${base(env)}/metadata/${encodeURIComponent(identifier)}`, {}, { name: 'Internet Archive', timeout: 8000 });
  const m = d?.metadata;
  if (!m || d.is_dark) fail(404, 'not_found', 'That film isn’t on the Internet Archive.');
  const license = String(m.licenseurl || '');
  if (m.mediatype !== 'movies' || !LICENSE_OK.test(license)) fail(403, 'not_playable', 'That item isn’t openly licensed, so Nimbus Movies can’t play it.');
  const files = d.files || [];
  const url = name => `https://archive.org/download/${encodeURIComponent(identifier)}/${String(name).split('/').map(encodeURIComponent).join('/')}`;
  // Browsers play H.264 MP4 everywhere. Prefer the Archive's H.264 copies, then its 512Kb MP4.
  const rank = f => (/h\.?264/i.test(f.format || '') ? 0 : /512kb/i.test(f.format || '') ? 1 : /mpeg4/i.test(f.format || '') ? 2 : 9);
  const videos = files.filter(f => /\.mp4$/i.test(f.name || '') && rank(f) < 9 && !/(^|\/)(sample|trailer)/i.test(f.name))
    .map(f => ({ name: f.name, rank: rank(f), height: parseInt(f.height, 10) || null, size: parseInt(f.size, 10) || null, length: parseFloat(f.length) || null }))
    .sort((a, b) => a.rank - b.rank || (b.height || 0) - (a.height || 0));
  const seen = new Set(), sources = [];
  for (const v of videos) {
    const k = v.height || `r${v.rank}`;
    if (seen.has(k) || sources.length >= 4) continue;
    seen.add(k);
    sources.push({ label: v.height ? `${v.height}p` : v.rank === 1 ? 'Low' : 'Standard', url: url(v.name), type: 'video/mp4', height: v.height, size: v.size });
  }
  if (!sources.length) fail(404, 'not_playable', 'The Internet Archive has no browser-playable copy of this film.');
  const subtitles = files.filter(f => /\.(srt|vtt)$/i.test(f.name || '')).slice(0, 6).map((f, i) => ({
    path: `/api/movies/play/${encodeURIComponent(identifier)}/subtitles/${i}`,   // WebVTT, ready for a <track>
    label: /\.asr\./i.test(f.name) ? 'English (auto-generated)' : (f.name.match(/[._-](en|eng|english|es|fr|de|it|pt)[._-]?[^/]*\.(srt|vtt)$/i)?.[1] || 'Subtitles').replace(/^(en|eng|english)$/i, 'English'),
    url: url(f.name), format: /\.vtt$/i.test(f.name) ? 'vtt' : 'srt',
  }));
  const duration = videos.find(v => v.length)?.length || null;
  const year = parseInt(m.year || m.date, 10) || null;
  return {
    identifier,
    title: cleanTitle([].concat(m.title)[0]) || identifier,
    year,
    description: null,
    duration: duration ? Math.round(duration) : null,
    poster: `https://archive.org/services/img/${encodeURIComponent(identifier)}`,
    license, license_name: licenseName(license),
    details_url: `https://archive.org/details/${identifier}`,
    embed_url: `https://archive.org/embed/${identifier}`,
    sources,
    subtitles,
    attribution: 'Film hosted by the Internet Archive (archive.org).',
  };
}

// One subtitle file of a playable film, as WebVTT. archive.org doesn't send CORS headers for subtitle files, so
// the browser can't read them itself. Only files listed in the film's own metadata are fetched.
export async function subtitles(env, play, index) {
  const s = play.subtitles?.[index];
  if (!s) fail(404, 'not_found', 'That film has no such subtitle track.');
  const u = s.url.replace(/^https:\/\/archive\.org/, base(env));
  let r;
  try { r = await fetch(u, { signal: AbortSignal.timeout(8000) }); } catch { fail(503, 'provider_unavailable', 'The Internet Archive didn’t answer in time. Try again shortly.'); }
  if (!r.ok) fail(503, 'provider_unavailable', 'The subtitles couldn’t be fetched from the Internet Archive.');
  const text = (await r.text()).slice(0, 3e6);
  return { label: s.label, vtt: toVtt(text, s.format) };
}
export function toVtt(text, format) {
  const t = String(text).replace(/^\uFEFF/, '').replace(/\r/g, '');
  // SRT timestamps: "0:01:02,5" or "00:01:02,950" -> "00:01:02.500" / "00:01:02.950" (the Archive's own files vary).
  const ts = /(\d{1,2}):(\d\d):(\d\d)[,.](\d{1,3})/g;
  const body = format === 'vtt' ? t.replace(/^WEBVTT[^\n]*\n+/, '')
    : t.replace(ts, (_, h, m, x, f) => `${h.padStart(2, '0')}:${m}:${x}.${f.padEnd(3, '0')}`).replace(/^\d+\n(?=\d\d:\d\d)/gm, '');
  // Cue text only keeps <b>, <i>, <u>.
  return 'WEBVTT\n\n' + body.replace(/<(?!\/?[biu]>)[^>\n]*>/g, '').trim() + '\n';
}

export async function archiveHealth(env) {
  const t = Date.now();
  await search(env, 'identifier:(his_girl_friday)', ['identifier'], { rows: 1 });
  return { latency_ms: Date.now() - t };
}
