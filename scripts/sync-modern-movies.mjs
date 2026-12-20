#!/usr/bin/env node
/*
 * Builds the Nimbus Movies "Modern" catalog: full-length films that studios and distributors have
 * uploaded to their own official YouTube channels, free for anyone to watch (YouTube may show ads).
 *
 *   YOUTUBE_API_KEY=... node scripts/sync-modern-movies.mjs      -> public/movies/modern-catalog.json
 *   (or put YOUTUBE_API_KEY=... in the git-ignored .dev.vars file in the repo root)
 *   node scripts/sync-modern-movies.mjs --check                   -> prints what would change, writes nothing
 *
 * Sources (all official, none scraped, no TMDB):
 *   YouTube Data API v3  each channel's uploads, then every video's length, embed permission, region and
 *                        age restrictions (https://developers.google.com/youtube/v3)
 *   Wikidata             release year, genres, director, cast and US rating, matched by title and year
 *                        (CC0 data, https://www.wikidata.org)
 *
 * Only channels run by the film's studio or distributor are used (CHANNELS below), so every film is
 * shown with the rights holder's permission. A video is listed only if it is public, embeddable,
 * not age-restricted, not blocked in the US, an hour or longer, and not a trailer, clip or compilation.
 * The API checks again (YouTube oEmbed) before each film plays, so a video taken down later never plays.
 *
 * Quota: about 1 unit per 50 videos (playlistItems + videos), so a full sync uses a few hundred of the
 * free 10,000 units a day. Without a key the script exits without touching the existing catalog.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'movies', 'modern-catalog.json');
// The key comes from the environment (Cloudflare build variable) or, locally, from the git-ignored .dev.vars
// file in the repo root (a line YOUTUBE_API_KEY=...). It is never written anywhere else.
const KEY = process.env.YOUTUBE_API_KEY || (() => {
  try { return (fs.readFileSync(path.join(ROOT, '.dev.vars'), 'utf8').match(/^\s*YOUTUBE_API_KEY\s*=\s*"?([^"\r\n]+)"?/m) || [])[1]?.trim() || ''; } catch { return ''; }
})();
const CHECK = process.argv.includes('--check');
const UA = 'NimbusMoviesSync/1.0 (+https://cleverlearning-nimbusmath.org/movies-api/)';
const MAX_UPLOADS = 2500;          // per channel
const MIN_SECONDS = 60 * 60;       // feature length
const MAX_SECONDS = 4 * 60 * 60;   // longer is a marathon or a livestream recording

// Official channels of studios and distributors that post full movies for free. `owner` is who runs it.
// `genres` are hints for films Wikidata doesn't know. Add a channel only after confirming who runs it.
export const CHANNELS = [
  { id: 'UC9YHyj7QSkkSg2pjQ7M8Khg', name: 'Paramount Movies', owner: 'Paramount Pictures' },
  { id: 'UCJ6nMHaJPZvsJ-HmUmj1SeA', name: 'Lionsgate Movies', owner: 'Lionsgate' },
  { id: 'UCy2Tb3StbfsCrIEVMDsPkbw', name: 'MGM+', owner: 'Amazon MGM Studios' },
  { id: 'UC5fhIo2urh_iQff0gAhNMeQ', name: 'Hallmark Movies', owner: 'Hallmark Media', genres: ['Romance', 'Family'] },
  { id: 'UCUEBVx8KL_IHTJfWYv-J3DA', name: 'Great American Pure Flix', owner: 'Great American Media', genres: ['Family', 'Drama'] },
  { id: 'UCGAaCYNMYsl7Q0R7dDztG2g', name: 'Dove Channel', owner: 'Cinedigm (Cineverse)', genres: ['Family'] },
  { id: 'UCkL074VkFaNIJuhRa7TUEEQ', name: 'Midnight Pulp', owner: 'Cineverse' },
  { id: 'UCgXoKGcxCIjg2y1TyxXf_KA', name: 'Screambox', owner: 'Cineverse', genres: ['Horror'] },
  { id: 'UC2u3R3pjOiPZu4LtTlKkxdw', name: 'Maverick Movies', owner: 'Maverick Entertainment' },
  { id: 'UC8IHAQMuiJdY6ALuhG7iU8Q', name: 'FilmRise Movies', owner: 'FilmRise' },
  { id: 'UCD_Ah0rsXOjH6Z5fd7fufVg', name: 'FilmRise Family', owner: 'FilmRise', genres: ['Family'] },
  { id: 'UCU4BHh9Dwfd7-I_xTZ5037Q', name: 'FilmRise True Crime', owner: 'FilmRise', genres: ['Documentary', 'Crime'] },
  { id: 'UCVFYikepF-avelvuIaQ_lHA', name: 'Popcornflix', owner: 'Screen Media (Chicken Soup for the Soul)' },
  { id: 'UCKU6iJRsW9hrZkJhMh9ZgMw', name: 'Screen Media Films', owner: 'Screen Media' },
  { id: 'UCdeWC6322J4l-4YuoZM2p5g', name: 'Shout! Factory TV', owner: 'Shout! Studios' },
  { id: 'UCs7bXzvWKyNm5LPwDWoMGoA', name: 'Gravitas Movies', owner: 'Gravitas Ventures' },
  { id: 'UCNA4GL6KNIkaosWtJ9rfIVA', name: 'Magnolia Selects', owner: 'Magnolia Pictures' },
  { id: 'UC2iymls3S-p5rsTdCfRYaNw', name: 'Samuel Goldwyn Films', owner: 'Samuel Goldwyn Films' },
  { id: 'UC_kr2hND7WcVRBV2AaazGrQ', name: 'Vertical Entertainment', owner: 'Vertical' },
  { id: 'UCQShCYQdbXdRn2GIO5YFf3Q', name: 'Electric Entertainment', owner: 'Electric Entertainment' },
  { id: 'UCu4XcDBdnZkV6-5z2f16M0g', name: 'Real Stories', owner: 'Little Dot Studios', genres: ['Documentary'] },
];

// Same genres as the classic library (cloudflare/movies-api.js), matched against Wikidata genre names.
const GENRE_WORDS = [
  ['Action', /\b(action|martial arts|kung fu|superhero|heist)\b/i],
  ['Adventure', /\b(adventure|swashbuckler)\b/i],
  ['Animation', /\b(animat|cartoon|anime)/i],
  ['Comedy', /\b(comed|comedy|parody|satir|slapstick)/i],
  ['Crime', /\b(crime|gangster|heist|police|detective)\b/i],
  ['Documentary', /\b(documentar)/i],
  ['Drama', /\b(drama|melodrama)\b/i],
  ['Family', /\b(family|children|christmas|holiday|kids)\b/i],
  ['Fantasy', /\b(fantasy|fairy)\b/i],
  ['Horror', /\b(horror|slasher|zombie|vampire|monster|supernatural)\b/i],
  ['Musical', /\b(musical|music)\b/i],
  ['Mystery', /\b(mystery|whodunit|detective)\b/i],
  ['Romance', /\b(romance|romantic)\b/i],
  ['Science fiction', /\b(science fiction|sci-?fi|cyberpunk|dystopian|space)\b/i],
  ['Thriller', /\b(thriller|suspense|psychological)\b/i],
  ['War', /\b(war film|war|military)\b/i],
  ['Western', /\b(western)\b/i],
];
// Nimbus OS is used by students: nothing adult. NC-17/X ratings and age-restricted videos are left out.
const UNSUITABLE = /\b(nudis[mt]s?|nudity|nude|naked|sex|sexy|sexploitation|erotic\w*|porn\w*|stripper|striptease|xxx|onlyfans|brothel|hooker|pimp|virginity|seduc\w*|cougar hunting|lust)\b/i;
const MATURE = /(steamy|sensual|seductive|seduction|erotic|mistress|temptress|\baffair\b|one[- ]night stand|forbidden (love|desire|passion)|kinky|swinger|infidelity|cheating (wife|husband|spouse))/i;
const NOT_A_FILM = /(#shorts?\b|\btrailer\b|\bteaser\b|\bclip\b|\bscene\b|\bpreview\b|\bbehind the scenes\b|\bfeaturette\b|\binterview\b|\bmarathon\b|\ball night\b|\bcompilation\b|\bmovies? all\b|\bepisodes?\b|\bseason \d|\bs\d+\s*e\d+\b|\bpart \d+ of\b|\bdouble feature\b|\btriple feature\b|\bsoundtrack\b|\blive ?stream\b|\bnow streaming\b|\bwatch at home\b|\bon digital\b|\bin theaters\b|\bexclusive\b|\bsneak peek\b|\brecap\b|\bexplained\b|\breaction\b|\bgreatest\b|\bbest of\b|\btop \d+\b|\b\d+ hallmark\b|\b\d+ (holiday|christmas) (movies|romances)\b)/i;
// Several films in one video, mini-series parts, game streams, premieres and multi-hour compilations.
const BUNDLE = /(\b(2|two|3|three|double|both|4|four)\b[^|]{0,40}\b(movies|films|stories|mysteries|romances|features|love stories)\b|\bmovies in (one|1)\b|\b(full|free|romance|mystery|christmas|holiday|family|comedy|drama|thriller|horror|action)\s+(\w+\s+)?movies\b|\bcollection\b|\bcomplete (love )?(story|saga|series)\b|\bmini[- ]?series\b|\bpart (\d+|one|two|three)\s*$|[–-]\s*part \d+\b|\b\d+\s+hours? of\b|\blivestreams?\b|\bgameplay\b|\bplaythrough\b|\blet'?s play\b|\bbackward compatible\b|\breunion\b|\bpremiere\b|\bpremiera\b|\blive (din|from|at)\b|\bdouble (mystery|romance|feature)\b|\blive event\b|\bkick-?off\b|\bprogramming team\b|\bwith (the )?cast\b|\bpanel\b|\bq ?& ?a\b|\bpodcast\b|\bwebinar\b|\bsermon\b|\bconcert\b|\bback[- ]to[- ]back\b|\d\+? hours? of\b|\bdouble bill\b|\banniversary\b|\bcelebration\b|\byule ?log\b|\bafter ?show\b|\bfireplace\b|\bambien(ce|t)\b)/i;

/* ---------------- titles and text ---------------- */
// Labels uploaders put next to titles: "Full Movie", genres, "4K", "English Dub", cast lists...
const GENRE_WORD = /^(?:(?:full|free|new|cult|classic|award[- ]winning|feature|true|indie|holiday|christmas|family|romance|romantic|comedy|comedies|drama|dramas|action|thriller|thrillers|horror|sci[- ]?fi|science fiction|fantasy|mystery|mysteries|crime|documentary|docs?|war|western|adventure|animation|anime|animated|musical|biopic|sports?|inspirational|faith|teen|kids|martial arts|kung fu|psychological|supernatural|japanese|korean|chinese|hong kong|british|french|italian|spanish|bollywood|dark|black|romcom|rom[- ]com|suspense|disaster|survival|monster|creature|slasher|zombie|vampire|heist|spy|espionage|crime drama|true crime|mini[- ]series|dub|dubbed|english|english dub|subtitled|4k|hd|uhd|1080p|720p|movie|movies|film|films|full[- ]length|maverick|hallmark|full,? free)\b[\s,&/\-]*)+$/i;
const MARK = /^(?:(?:watch|free|full|new|official)[\s,]+){1,3}(?:[\w-]+\s+){0,4}(?:movie|film)s?\b|^full\b.*\b(movie|film)\b/i;
const NOISE = /^(starring|with|feat\.?|ft\.?|directed by)\b|^[^a-z]*$|\b(full (\w+ ){0,3}(movie|film)|free (\w+ ){0,3}movie)\b/i;
const NAMES = /^[A-Z][\w'.-]+ [A-Z][\w'.-]+((\s*,\s*|\s+(&|and)\s+)[A-Z][\w'.-]+ [A-Z][\w'.-]+)+$/;
const titleCase2 = t => (t === t.toUpperCase() && /[A-Z]{3}/.test(t) && t.includes(' ') ? titleCase(t) : t);
export function titleOf(raw, channel = '') {
  let s = String(raw || '').replace(/[\u{1F000}-\u{1FFFF}\u2600-\u27BF\uFE0F]/gu, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^((watch|free|full|new)\s+){1,2}(\w+\s+)?(movie|film)\s*[:\-|]\s*/i, '')
    .replace(/^[A-Z0-9 ',.-]{10,}[!?]+\s+(?=[A-Z][a-z])/, '');
  const year = (s.match(/\((19[3-9]\d|20[0-4]\d)\)/) || s.match(/\|\s*(19[5-9]\d|20[0-4]\d)\s*\|/) || [])[1];
  const chan = norm(channel);
  // "Title (Full Movie) Genre, Cast": the text before the bracket is the title.
  const br = s.match(/^([^|([]{2,80}?)\s*[([]\s*(free\s+)?full\b[^)\]]*[)\]]/i);
  if (br && !GENRE_WORD.test(br[1].trim())) return { title: titleCase2(br[1].replace(/^["'“‘]+|["'”’!]+$/g, '').trim()), year: year ? +year : null };
  // "Title [English Dub]": drop the bracket.
  s = s.replace(/\s*[([]\s*(free\s+)?full[^)\]]*[)\]]\s*/gi, ' | ').replace(/\s*\[[^\]]*\]\s*/g, ' ');
  const segs = s.split(/\s+[|•]\s+|\s*\|\s*|\s+I\s+(?=[A-Z])(?=.*\bFULL\b)|\s+[–—]\s+|\s+-\s+|\s*\/\/\s*/)
    .map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean)
    .filter(x => { const n = norm(x); return n && n !== chan && !(chan && n.startsWith(chan + ' ')) && !/^(midnight pulp|real stories|hallmark movies|maverick movies|filmrise|popcornflix|screambox|pure flix)\b/.test(n); });
  const clean = x => x.replace(/\((19|20)\d\d\)/g, '').replace(/^["'“‘]+|["'”’!]+$/g, '').replace(/\s+/g, ' ').trim();
  const label = x => GENRE_WORD.test(clean(x).replace(/[!.,]+$/, '')) || MARK.test(x) || /^(19|20)\d\d$/.test(x.trim());
  // Other title-like parts, for Wikidata to choose from when the first guess isn't a known film.
  const alts = () => segs.filter(x => !label(x) && !NOISE.test(x) && x.length <= 70 && x.split(' ').length <= 9).map(x => clean(x));
  const pick = t => {
    t = clean(t.replace(/\s*\(([^)]*)\)/g, (m, x) => (GENRE_WORD.test(x.trim()) || /\b(documentary|docuseries|award|emmy|oscar|bafta|nominated|winning|real stories|intense footage)\b/i.test(x) ? '' : m)));
    return { title: t === t.toUpperCase() && /[A-Z]{3}/.test(t) && t.includes(' ') ? titleCase(t) : t, year: year ? +year : null, alts: alts().filter(x => x !== t) };
  };
  // 1. A quoted title after a tagline: 'Can He Better His Life? - "Subspiral" - Full Free Maverick Movie'.
  const q = s.match(/["“]([^"”]{2,60})["”]/);
  if (q && segs.length > 1) return pick(q[1]);
  // 2. The part carrying the release year: "Detective Chinatown (2015) | COMEDY MYSTERY ACTION FULL MOVIE".
  const y = segs.find(x => /\((19|20)\d\d\)/.test(x) && !label(x.replace(/\((19|20)\d\d\)/, '')));
  if (y) return pick(y);
  // 3. The part right before the "full movie" marker or a genre label.
  const mark = segs.findIndex(label);
  // Several parts before it ("Logline | Title | Full Movie", "Title | Tagline? | Cast | Full Movie"): the first one
  // that isn't a tagline (long, or a question/exclamation) or a pair of actors' names.
  if (mark > 0) {
    const before = segs.slice(0, mark).filter(x => !label(x));
    // An all-caps part next to a normally written one is usually the star's name ("NICOLAS CAGE | Grand Isle | FULL MOVIE").
    const caps = x => x === x.toUpperCase() && /[A-Z]{3}/.test(x), mixed = before.some(x => !caps(x));
    const bad = x => (x.split(' ').length > 8) + /[?!]$/.test(x) + NAMES.test(x.trim()) + (mixed && caps(x));
    if (before.length) return pick(before.map((x, i) => [bad(x), i, x]).sort((a, b) => a[0] - b[0] || a[1] - b[1])[0][2]);
  }
  // 4. Otherwise the shortest sensible part (a long sentence is a tagline).
  const keep = segs.filter(x => !label(x) && !NOISE.test(x) && x.length <= 90);
  const t = (keep.length ? keep : segs).sort((a, b) => (a.split(' ').length > 9) - (b.split(' ').length > 9) || a.length - b.length)[0] || s;
  return pick(t.replace(/\s*[:,-]\s*(full|free|official)\b.*$/i, ''));
}
const titleCase = t => t.toLowerCase().replace(/(^|[\s(\-:'"])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/\b(A|An|The|And|Of|In|On|At|To|For|Or|By)\b(?!$)/g, (w, _, i) => (i ? w.toLowerCase() : w));
// YouTube descriptions carry links, hashtags, credits and "subscribe" lines: keep the synopsis.
export function synopsis(d) {
  const lines = String(d || '').replace(/\r/g, '').split('\n').map(l => l.trim());
  const out = [];
  for (const l of lines) {
    if (!l) { if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
    if (/https?:\/\/|www\.|#\w|@\w|subscribe|follow us|instagram|facebook|tiktok|twitter|merch|download|stream (more|it)|watch more|playlist|copyright|all rights reserved|©|℗|\bsponsor|\bsong\b|licensed|music by|subscription|learn more about|comment below|more movies|free on youtube|ad free|new releases|no limits|^\d{1,2}:\d\d/i.test(l)) { if (out.join('').length > 200) break; continue; }
    if (/^(starring|cast|director|directed by|written by|producers?|genre|rated|runtime|release(d)?|year|country|language)\b/i.test(l)) { if (out.join('').length > 120) break; continue; }
    // After the synopsis come credits ("Kris Gummerus, Rami Rusinen") and dates: short lines that aren't sentences.
    if (out.join('').length > 120 && l.length < 90 && !/[.!?…"”')]$/.test(l)) break;
    if (/^(19|20)\d\d\b.{0,20}$/.test(l)) continue;
    out.push(l);
    if (out.join(' ').length > 900) break;
  }
  const t = out.join('\n').replace(/\n{2,}/g, '\n\n').trim();
  return t.length > 900 ? t.slice(0, 900).replace(/\s+\S*$/, '') + '…' : t;
}
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').replace(/^(the|a|an) /, '').trim();
const isoSeconds = d => { const m = String(d || '').match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0; };

/* ---------------- YouTube Data API ---------------- */
async function yt(endpoint, params) {
  const u = new URL('https://www.googleapis.com/youtube/v3/' + endpoint);
  for (const [k, v] of Object.entries({ ...params, key: KEY })) u.searchParams.set(k, v);
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(u, { headers: { 'user-agent': UA } });
    const b = await r.json().catch(() => ({}));
    if (r.ok) return b;
    const reason = b?.error?.errors?.[0]?.reason || r.status;
    if ((r.status >= 500 || reason === 'rateLimitExceeded') && attempt < 3) { await new Promise(res => setTimeout(res, 1500 * (attempt + 1))); continue; }
    if (r.status === 404 || reason === 'playlistNotFound') return null;
    throw new Error(`YouTube API ${endpoint}: ${reason} ${b?.error?.message || ''}`.trim());
  }
}
async function channelInfo(ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const b = await yt('channels', { part: 'snippet,contentDetails,statistics', id: ids.slice(i, i + 50).join(','), maxResults: '50' });
    for (const c of b?.items || []) out.set(c.id, c);
  }
  return out;
}
async function uploads(playlist) {
  const ids = [];
  let token = '';
  do {
    const b = await yt('playlistItems', { part: 'contentDetails', playlistId: playlist, maxResults: '50', ...(token ? { pageToken: token } : {}) });
    if (!b) break;
    for (const it of b.items || []) if (it.contentDetails?.videoId) ids.push(it.contentDetails.videoId);
    token = b.nextPageToken || '';
  } while (token && ids.length < MAX_UPLOADS);
  return ids;
}
async function videos(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 50) {
    const b = await yt('videos', { part: 'snippet,contentDetails,status,statistics', id: ids.slice(i, i + 50).join(','), maxResults: '50' });
    out.push(...(b?.items || []));
  }
  return out;
}

// Why a video isn't a free, playable, suitable full movie (or null if it is).
export function rejectVideo(v) {
  const s = v.snippet || {}, c = v.contentDetails || {}, st = v.status || {};
  const secs = isoSeconds(c.duration);
  if (st.privacyStatus !== 'public' || st.uploadStatus !== 'processed') return 'not public';
  if (!st.embeddable) return 'embedding disabled';
  if (s.liveBroadcastContent && s.liveBroadcastContent !== 'none') return 'live';
  if (c.contentRating?.ytRating === 'ytAgeRestricted') return 'age-restricted';
  const rr = c.regionRestriction || {};
  if ((rr.blocked || []).includes('US') || (rr.allowed && !rr.allowed.includes('US'))) return 'blocked in the US';
  if (st.madeForKids === undefined) { /* fine */ }
  if (secs < MIN_SECONDS) return 'shorter than an hour';
  if (secs > MAX_SECONDS) return 'longer than four hours';
  const bare = String(s.title || '').replace(/\b(hallmark|paramount|maverick|filmrise|lionsgate) movies\b/gi, ' ');
  if (NOT_A_FILM.test(bare)) return 'not a single film';
  if (BUNDLE.test(bare)) return 'several films or a series';
  if (secs > 150 * 60 && / & |, /.test(bare) && /hallmark|pure flix|great american/i.test(s.channelTitle || '')) return 'several films or a series';
  if (UNSUITABLE.test(s.title || '') || UNSUITABLE.test(String(s.description || '').slice(0, 600)) || (s.tags || []).some(t => UNSUITABLE.test(t))) return 'unsuitable';
  // Affair and erotic thrillers: not for a site students use. (Popcornflix's "Edited for YouTube ad standards"
  // note is on almost every upload, so it isn't a signal.)
  if (MATURE.test(String(s.description || '').slice(0, 900)) || MATURE.test(s.title || '')) return 'unsuitable';
  // Several stories or episodes in one video.
  if (/back[- ]to[- ]back|\bepisodes? \d|\bseason \d+ episode|\bdouble bill\b|\btriple bill\b/i.test(String(s.description || '').slice(0, 600))) return 'several films or a series';
  return null;
}

/* ---------------- Wikidata ---------------- */
const FILM_TYPES = ['Q11424', 'Q24869', 'Q506240', 'Q93204', 'Q202866', 'Q17123180', 'Q229390', 'Q1054574', 'Q52162262', 'Q130232', 'Q157394', 'Q200092', 'Q188473', 'Q319221', 'Q1146335', 'Q842256', 'Q1200678', 'Q2484376', 'Q645928', 'Q20667187'];
async function sparql(q) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const r = await fetch('https://query.wikidata.org/sparql', { method: 'POST', headers: { 'user-agent': UA, accept: 'application/sparql-results+json', 'content-type': 'application/x-www-form-urlencoded' }, body: 'query=' + encodeURIComponent(q) });
    if (r.ok) return (await r.json()).results.bindings;
    if (r.status === 429 || r.status >= 500) { await new Promise(res => setTimeout(res, 3000 * (attempt + 1))); continue; }
    throw new Error('Wikidata ' + r.status);
  }
  return [];
}
// Films whose English title is one of `titles`, with year, runtime, genres, directors, cast and US rating.
export async function wikidata(titles) {
  const found = new Map();   // norm(title) -> [film]
  const uniq = [...new Set(titles.filter(t => t && t.length < 90))];
  for (let i = 0; i < uniq.length; i += 80) {
    const vals = uniq.slice(i, i + 80).map(t => JSON.stringify(t) + '@en').join(' ');
    const rows = await sparql(`SELECT ?item ?label ?desc (MIN(YEAR(?date)) AS ?year) (SAMPLE(?dur) AS ?mins) (SAMPLE(?mpaaL) AS ?mpaa)
      (GROUP_CONCAT(DISTINCT ?genreL; SEPARATOR="|") AS ?genres) (GROUP_CONCAT(DISTINCT ?dirL; SEPARATOR="|") AS ?dirs) WHERE {
        VALUES ?label { ${vals} } VALUES ?type { ${FILM_TYPES.map(t => 'wd:' + t).join(' ')} }
        ?item rdfs:label ?label; wdt:P31 ?type.
        OPTIONAL { ?item wdt:P577 ?date } OPTIONAL { ?item p:P2047/psn:P2047/wikibase:quantityAmount ?dur }
        OPTIONAL { ?item wdt:P1657 ?mpaa. ?mpaa rdfs:label ?mpaaL. FILTER(LANG(?mpaaL)="en") }
        OPTIONAL { ?item wdt:P136 ?g. ?g rdfs:label ?genreL. FILTER(LANG(?genreL)="en") }
        OPTIONAL { ?item wdt:P57 ?d. ?d rdfs:label ?dirL. FILTER(LANG(?dirL)="en") }
        OPTIONAL { ?item schema:description ?desc. FILTER(LANG(?desc)="en") }
      } GROUP BY ?item ?label ?desc`);
    for (const r of rows) {
      const f = { qid: r.item.value.split('/').pop(), label: r.label.value, year: r.year ? +r.year.value : null, minutes: r.mins ? Math.round(+r.mins.value / 60) : null,
        mpaa: r.mpaa?.value || null, genres: (r.genres?.value || '').split('|').filter(Boolean), directors: (r.dirs?.value || '').split('|').filter(Boolean), desc: r.desc?.value || '' };
      const k = norm(f.label);
      found.set(k, [...(found.get(k) || []), f]);
    }
    process.stdout.write('.');
  }
  // Cast (first billed), only for matched films: a second, smaller query.
  return found;
}
export async function castOf(qids) {
  const out = new Map();
  for (let i = 0; i < qids.length; i += 120) {
    const rows = await sparql(`SELECT ?item (GROUP_CONCAT(DISTINCT ?castL; SEPARATOR="|") AS ?cast) WHERE {
      VALUES ?item { ${qids.slice(i, i + 120).map(q => 'wd:' + q).join(' ')} }
      ?item p:P161 ?st. ?st ps:P161 ?c. ?c rdfs:label ?castL. FILTER(LANG(?castL)="en") } GROUP BY ?item`);
    for (const r of rows) out.set(r.item.value.split('/').pop(), r.cast.value.split('|').slice(0, 8));
  }
  return out;
}
// The Wikidata film for a video: same title; same year when the upload names one, else the one whose
// runtime matches the video. Ambiguous titles stay unmatched rather than guessed.
export function match(cands, { year, seconds }) {
  if (!cands?.length) return null;
  const mins = Math.round(seconds / 60);
  const fit = f => (!f.minutes || Math.abs(f.minutes - mins) <= 20);
  let pool = cands.filter(fit);
  if (year) pool = pool.filter(f => f.year && Math.abs(f.year - year) <= 1);
  if (pool.length === 1) return pool[0];
  if (year && pool.length > 1) { const exact = pool.filter(f => f.year === year); if (exact.length === 1) return exact[0]; }
  if (!year && pool.length > 1) { const close = pool.filter(f => f.minutes && Math.abs(f.minutes - mins) <= 6); if (close.length === 1) return close[0]; }
  return null;
}
export const genresFrom = (...texts) => { const t = texts.flat().join(' | '); return GENRE_WORDS.filter(([, re]) => re.test(t)).map(([n]) => n); };
const REJECT_RATINGS = /\b(NC-17|X)\b/;

/* ---------------- main ---------------- */
export async function syncModernMovies() {
  if (!KEY) {
    console.log('sync-modern-movies: YOUTUBE_API_KEY is not set, so the Modern catalog was left as it is.');
    return;
  }
  console.log(`Checking ${CHANNELS.length} official channels…`);
  const info = await channelInfo(CHANNELS.map(c => c.id));
  const films = [], reasons = {}, channels = [];
  for (const ch of CHANNELS) {
    const c = info.get(ch.id);
    if (!c) { console.log(`  ! ${ch.name}: channel not found, skipped`); continue; }
    const list = c.contentDetails?.relatedPlaylists?.uploads;
    const ids = list ? await uploads(list) : [];
    const vids = await videos(ids);
    let kept = 0;
    for (const v of vids) {
      const why = rejectVideo(v);
      if (why) { reasons[why] = (reasons[why] || 0) + 1; continue; }
      const s = v.snippet, t = titleOf(s.title, s.channelTitle);
      if (!t.title || t.title.length < 2) { reasons['no title'] = (reasons['no title'] || 0) + 1; continue; }
      films.push({ v, ch, title: t.title, alts: (t.alts || []).slice(0, 3), titleYear: t.year, seconds: isoSeconds(v.contentDetails.duration) });
      kept++;
    }
    channels.push({ id: ch.id, name: c.snippet.title, owner: ch.owner, handle: c.snippet.customUrl || null, uploads: ids.length, films: kept });
    console.log(`  ${c.snippet.title.padEnd(28)} ${String(ids.length).padStart(5)} uploads  ${String(kept).padStart(4)} full movies`);
  }
  console.log(`Matching ${films.length} films with Wikidata`);
  const wd = await wikidata(films.flatMap(f => [f.title, ...(f.alts || [])]));
  console.log('');
  for (const f of films) {
    f.wd = match(wd.get(norm(f.title)), { year: f.titleYear, seconds: f.seconds });
    // "NICOLAS CAGE | FULL MOVIE | Bad Lieutenant: Port of Call New Orleans": another part may be the real title.
    for (const a of f.alts || []) { if (f.wd) break; const m = match(wd.get(norm(a)), { year: f.titleYear, seconds: f.seconds }); if (m && m.minutes) f.wd = m; }   // an alternative counts only when the runtime confirms it
  }
  const cast = await castOf([...new Set(films.filter(f => f.wd).map(f => f.wd.qid))]);

  const out = [], seen = new Map();
  for (const f of films) {
    const s = f.v.snippet, w = f.wd;
    if (w?.mpaa && REJECT_RATINGS.test(w.mpaa)) { reasons['rated NC-17/X'] = (reasons['rated NC-17/X'] || 0) + 1; continue; }
    const year = w?.year || f.titleYear || null;
    const genres = [...new Set([...genresFrom(w?.genres || []), ...(w ? [] : genresFrom(s.title.replace(/\b(hallmark|maverick|filmrise|popcornflix) movies\b/gi, ''))), ...(f.ch.genres || [])])].slice(0, 4);
    const film = {
      id: 'yt-' + f.v.id, video: f.v.id, title: w?.label || f.title, year,
      yt_title: s.title,
      description: synopsis(s.description) || (w?.desc ? w.desc[0].toUpperCase() + w.desc.slice(1) + '.' : ''),
      genres, runtime: Math.round(f.seconds / 60), seconds: f.seconds,
      certification: w?.mpaa || null,
      directors: w?.directors?.slice(0, 4) || [], cast: (w && cast.get(w.qid)) || [],
      wikidata: w?.qid || null,
      channel: { id: f.ch.id, name: s.channelTitle, owner: f.ch.owner },
      published: s.publishedAt, views: +f.v.statistics?.viewCount || 0, likes: +f.v.statistics?.likeCount || 0,
      thumb: s.thumbnails?.maxres ? 'maxres' : s.thumbnails?.standard ? 'sd' : 'hq',
      captions: f.v.contentDetails.caption === 'true',
    };
    // The same film on two channels: keep the more watched upload.
    const k = norm(film.title) + '|' + (film.year || '');
    const prev = seen.get(k);
    if (prev && prev.views >= film.views) continue;
    if (prev) out.splice(out.indexOf(prev), 1);
    seen.set(k, film); out.push(film);
  }
  out.sort((a, b) => b.views - a.views);
  const catalog = { version: 1, generated_at: new Date().toISOString(), source: 'YouTube Data API v3 + Wikidata', channels, count: out.length, films: out };
  console.log(`\n${out.length} films (${out.filter(f => f.wikidata).length} matched on Wikidata).`);
  console.log('Left out:', Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', '));
  if (process.env.SYNC_DUMP) fs.writeFileSync(process.env.SYNC_DUMP, JSON.stringify(films.map(f => ({ ch: f.ch.name, raw: f.v.snippet.title, title: f.title, secs: f.seconds, tags: (f.v.snippet.tags || []).slice(0, 12) }))));
  if (CHECK) return;
  if (out.length < 20) throw new Error(`Only ${out.length} films found; keeping the existing catalog.`);
  fs.writeFileSync(OUT, JSON.stringify(catalog));
  console.log(`Wrote ${path.relative(ROOT, OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncModernMovies().catch(e => { console.error('sync-modern-movies failed:', e.message); process.exitCode = 1; });
}
