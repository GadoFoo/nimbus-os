// Where to watch. Availability comes only from real data, and every Watch URL is an official provider address:
//  1. JustWatch availability (via TMDB): which services carry the movie in a country, and how (subscription,
//     free, rent, buy). JustWatch doesn't publish links to the film's page on each service, so the Watch URL is
//     the provider's own search for the title where it has a public search page, otherwise its official
//     homepage (see PROVIDERS). Providers we don't have an official address for get url: null (no button).
//  2. Internet Archive: films whose uploader marked them public domain or Creative Commons. Their URL is the
//     film's own archive.org page.
// Nothing is played or embedded here, and nothing is scraped or invented. No source: an empty array.
import { upstream } from '../lib.js';

const OFFER = { flatrate: 'subscription', free: 'free', ads: 'free_with_ads', rent: 'rent', buy: 'buy' };
const ORDER = ['free', 'free_with_ads', 'subscription', 'rent', 'buy'];
const q = t => encodeURIComponent(t);

// Official addresses, matched on JustWatch's provider name. `search` is used only where the service has a
// public search page that takes the title in the URL; otherwise `home`. Channels sold through Amazon or Apple
// open on Prime Video or Apple TV, where they're bought.
export const PROVIDERS = [
  [/amazon channel$/i, { home: 'https://www.primevideo.com/', search: t => `https://www.primevideo.com/search/ref=atv_nb_sr?phrase=${q(t)}` }],
  [/apple tv channel$/i, { home: 'https://tv.apple.com/', search: t => `https://tv.apple.com/search?term=${q(t)}` }],
  [/^netflix/i, { home: 'https://www.netflix.com/', search: t => `https://www.netflix.com/search?q=${q(t)}` }],
  [/^(amazon prime video|amazon video|prime video)/i, { home: 'https://www.primevideo.com/', search: t => `https://www.primevideo.com/search/ref=atv_nb_sr?phrase=${q(t)}` }],
  [/^apple tv/i, { home: 'https://tv.apple.com/', search: t => `https://tv.apple.com/search?term=${q(t)}` }],
  [/^youtube/i, { home: 'https://www.youtube.com/movies', search: t => `https://www.youtube.com/results?search_query=${q(t)}` }],
  [/^google play/i, { home: 'https://play.google.com/store/movies', search: t => `https://play.google.com/store/search?q=${q(t)}&c=movies` }],
  [/^tubi/i, { home: 'https://tubitv.com/', search: t => `https://tubitv.com/search/${q(t)}` }],
  [/^plex/i, { home: 'https://watch.plex.tv/', search: t => `https://watch.plex.tv/search?q=${q(t)}` }],
  [/^crunchyroll/i, { home: 'https://www.crunchyroll.com/', search: t => `https://www.crunchyroll.com/search?q=${q(t)}` }],
  [/^(the )?criterion channel/i, { home: 'https://www.criterionchannel.com/', search: t => `https://www.criterionchannel.com/search?q=${q(t)}` }],
  [/^mubi/i, { home: 'https://mubi.com/', search: t => `https://mubi.com/en/search/films?query=${q(t)}` }],
  [/^the roku channel/i, { home: 'https://therokuchannel.roku.com/', search: t => `https://therokuchannel.roku.com/search/${q(t)}` }],
  [/^disney/i, { home: 'https://www.disneyplus.com/' }],
  [/^hulu/i, { home: 'https://www.hulu.com/' }],
  [/^(hbo )?max\b/i, { home: 'https://www.hbomax.com/' }],
  [/^paramount/i, { home: 'https://www.paramountplus.com/' }],
  [/^peacock/i, { home: 'https://www.peacocktv.com/' }],
  [/^(fandango at home|vudu)/i, { home: 'https://athome.fandango.com/' }],
  [/^pluto/i, { home: 'https://pluto.tv/' }],
  [/^kanopy/i, { home: 'https://www.kanopy.com/' }],
  [/^hoopla/i, { home: 'https://www.hoopladigital.com/' }],
  [/^starz/i, { home: 'https://www.starz.com/' }],
  [/^mgm/i, { home: 'https://www.mgmplus.com/' }],
  [/^amc/i, { home: 'https://www.amcplus.com/' }],
  [/^shudder/i, { home: 'https://www.shudder.com/' }],
  [/^fubo/i, { home: 'https://www.fubo.tv/' }],
  [/^philo/i, { home: 'https://www.philo.com/' }],
  [/^sling/i, { home: 'https://www.sling.com/' }],
  [/^spectrum/i, { home: 'https://watch.spectrum.net/' }],
  [/^flixfling/i, { home: 'https://www.flixfling.com/' }],
  [/^fx ?now|^fx\b/i, { home: 'https://www.fxnetworks.com/' }],
  [/^vix\b/i, { home: 'https://vix.com/' }],
  [/^tnt\b/i, { home: 'https://www.tntdrama.com/' }],
  [/^tbs\b/i, { home: 'https://www.tbs.com/' }],
  [/^tru ?tv/i, { home: 'https://www.trutv.com/' }],
  [/^screambox/i, { home: 'https://www.screambox.com/' }],
  [/^shout/i, { home: 'https://watch.shout-tv.com/' }],
  [/^cineverse/i, { home: 'https://www.cineverse.com/' }],
  [/^fawesome/i, { home: 'https://fawesome.tv/' }],
  [/^flixhouse/i, { home: 'https://www.flixhouse.com/' }],
];

export function officialUrl(providerName, title) {
  const hit = PROVIDERS.find(([re]) => re.test(providerName || ''));
  if (!hit) return { url: null, url_type: null };
  const p = hit[1];
  return p.search ? { url: p.search(title), url_type: 'search' } : { url: p.home, url_type: 'homepage' };
}

export function justwatchSources(movie, region) {
  const w = movie.watch_providers?.[region];
  if (!w) return [];
  // One entry per provider, listing every way it offers the film.
  const byId = new Map();
  for (const kind of ['free', 'ads', 'flatrate', 'rent', 'buy']) for (const p of w[kind] || []) {
    let e = byId.get(p.id);
    if (!e) {
      const { url, url_type } = officialUrl(p.name, movie.title);
      e = { provider: p.name, provider_id: `justwatch:${p.id}`, logo: p.logo, offers: [], url, url_type,
        availability: 'available', regions: [region], data_source: 'JustWatch', priority: p.priority ?? 999 };
      byId.set(p.id, e);
    }
    const o = OFFER[kind];
    if (!e.offers.includes(o)) e.offers.push(o);
  }
  return [...byId.values()]
    .map(e => ({ ...e, offers: ORDER.filter(o => e.offers.includes(o)) }))
    .sort((a, b) => ORDER.indexOf(a.offers[0]) - ORDER.indexOf(b.offers[0]) || a.priority - b.priority)
    .map(({ priority, ...e }) => e);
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
  const want = norm(movie.title);
  const x = (d?.response?.docs || []).find(x =>
    /^[\w.-]{3,100}$/.test(x.identifier || '') && norm(x.title) === want &&
    Math.abs((parseInt(x.year, 10) || 0) - movie.release_year) <= 1 && LICENSE_OK.test(x.licenseurl || ''));
  if (!x) return [];
  return [{
    provider: 'Internet Archive',
    provider_id: `archive:${x.identifier}`,
    logo: null,
    offers: ['free'],
    url: `https://archive.org/details/${x.identifier}`,
    url_type: 'title',
    availability: 'available',
    regions: null,                         // no known restrictions
    license: x.licenseurl,
    data_source: 'Internet Archive',
  }];
}
