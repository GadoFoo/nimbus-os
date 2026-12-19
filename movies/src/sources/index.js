// Where-to-watch sources. Only two kinds of data become sources, and both are real:
//  1. JustWatch availability (via TMDB): which services carry the movie in a country. JustWatch gives no
//     direct playback links, so playback_url is null and watch_page_url points to TMDB's "where to watch"
//     page, which links on to each service. Nothing is invented.
//  2. Internet Archive: films whose uploader marked them public domain or Creative Commons. Those can be
//     played and embedded legally, so they get a real playback_url and embed_url.
// No other sites are searched or scraped. If neither has anything, sources is an empty array.
import { upstream } from '../lib.js';

const TYPE = { flatrate: 'subscription', free: 'free', ads: 'free_with_ads', rent: 'rent', buy: 'buy' };
const ORDER = ['free', 'ads', 'flatrate', 'rent', 'buy'];

export function justwatchSources(movie, region) {
  const w = movie.watch_providers?.[region];
  if (!w) return [];
  const out = [];
  for (const kind of ORDER) for (const p of w[kind] || []) {
    out.push({
      provider: p.name,
      provider_id: `justwatch:${p.id}`,
      type: TYPE[kind],
      logo: p.logo,
      playback_url: null,
      watch_page_url: w.link,
      embeddable: false,
      embed_url: null,
      quality: null,                       // not published by JustWatch
      availability: 'available',
      regions: [region],
      data_source: 'JustWatch',
    });
  }
  return out;
}

// Internet Archive: strict match on title and year, and only public-domain or Creative Commons items.
const LICENSE_OK = /^https?:\/\/(www\.)?creativecommons\.org\/(publicdomain|licenses)\//i;
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').replace(/^(the|a|an) /, '').trim();

export async function archiveSources(env, movie) {
  if (!movie.release_year || movie.release_year > new Date().getFullYear() - 20) return [];   // only older films can plausibly be free
  const title = String(movie.title).replace(/["\\()[\]{}:^~*?!]/g, ' ').trim();
  if (!title) return [];
  const u = new URL((env.IA_BASE || 'https://archive.org') + '/advancedsearch.php');
  u.searchParams.set('q', `title:("${title}") AND mediatype:(movies) AND collection:(feature_films)`);
  for (const f of ['identifier', 'title', 'year', 'licenseurl']) u.searchParams.append('fl[]', f);
  u.searchParams.set('rows', '10');
  u.searchParams.set('output', 'json');
  let d;
  try { d = await upstream(u.toString(), {}, { name: 'Internet Archive', timeout: 5000 }); } catch { return []; }   // optional source: never fail the request
  const want = norm(movie.title), seen = new Set();
  return (d?.response?.docs || []).filter(x =>
    /^[\w.-]{3,100}$/.test(x.identifier || '') && norm(x.title) === want &&
    Math.abs((parseInt(x.year, 10) || 0) - movie.release_year) <= 1 && LICENSE_OK.test(x.licenseurl || '') && !seen.has(x.identifier) && seen.add(x.identifier),
  ).slice(0, 2).map(x => ({
    provider: 'Internet Archive',
    provider_id: `archive:${x.identifier}`,
    type: 'free',
    logo: null,
    playback_url: `https://archive.org/details/${x.identifier}`,
    watch_page_url: `https://archive.org/details/${x.identifier}`,
    embeddable: true,
    embed_url: `https://archive.org/embed/${x.identifier}`,
    quality: null,
    availability: 'available',
    regions: null,                         // no known restrictions
    license: x.licenseurl,
    data_source: 'Internet Archive',
  }));
}
