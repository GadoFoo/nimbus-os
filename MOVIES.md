# Nimbus Movies

**Nimbus Movies** is the Nimbus OS app for discovering movies, seeing where each one can be watched legally, and watching free films right in the app. The **Nimbus Movies API** serves it. It runs as its own Cloudflare Worker, **`nimbus-movies`** (folder `movies/`). The Pages site forwards `/api/movies/*` to it, so the browser only ever talks to the Nimbus site and the TMDB key stays on the server.

```
browser ──► Cloudflare Pages (project nimbus-os)
              │  static: desktop, /movies/movies.js (the app), /movies-api/ (docs + status page)
              │  dist/_worker.js: /api/movies/*  ──service binding "MOVIES"──►  Worker nimbus-movies
              │                                                                ├─ Cache API (edge cache, per data centre)
              │                                                                ├─ D1 "nimbus-movies" (DB): shared cache of normalized data
              │                                                                ├─ Rate limiting bindings RL, RL_SEARCH
              │                                                                └─ calls TMDB (metadata, JustWatch availability)
              │                                                                   and the Internet Archive (public-domain films)
              │
browser ──► archive.org  (the app's player streams free films' MP4 files straight from the Internet Archive)
browser ──► youtube-nocookie.com  (official trailers, YouTube's own embedded player)
```

## What the app does

- **Home:** a rotating feature (a free film you can play now, then what's trending), then carousels: Continue watching, Free to watch now, Trending, Free on streaming services, Popular, New releases and genre rows. Rows below the fold load as they scroll into view.
- **Free:** the free library (public-domain / Creative Commons films), filterable by genre. Every film here plays in the app.
- **Browse:** every film in the catalog by genre, by availability (all, free to stream, on subscription) and sorted by popularity, rating or date.
- **Search** (top bar, or press `/`), **My list** (saved in the browser) and a details page for every film: backdrop, facts, cast, **availability label** (Free · Plays in Nimbus, Free with ads, Subscription, Rent or buy, Unavailable), **Where to watch** by country, **More like this**.
- **Watch button:** plays the film in the built-in player when it's free here; otherwise it opens the best official service (Watch on Pluto TV, Netflix…); if nowhere offers it, there is no Watch button, only the label and Where to watch.
- **Player:** HTML5 video with quality choice, subtitles (converted to WebVTT by the API), resume where you stopped (Continue watching), and a fallback to the Archive's own embedded player if no file plays. Trailers play in YouTube's embedded player.

## Why not Nepu

Nimbus Movies was meant to integrate Nepu first. It was checked in December 2026: nepu.io answers every request, including `/api`, `/docs`, `/developers`, `/terms` and `robots.txt`, with a Cloudflare bot challenge, and publishes no API, developer docs or partner programme. Nepu sites are part of a network of unlicensed streaming sites, so there is no authorized way to integrate them. Nimbus Movies is therefore an independent platform with its own catalog and only legal sources. It uses no Nepu code, data, branding or streams.

- **Base URL:** `https://<your site>/api/movies`, for example `https://cleverlearning-nimbusmath.org/api/movies`
- **Docs:** `/movies-api/` · **Status:** `/movies-api/status` · **Health JSON:** `/api/movies/health`

## Endpoints

| Endpoint | What it returns | Cached |
|---|---|---|
| `GET /api/movies/trending?page=` | Trending this week | 1 h |
| `GET /api/movies/popular?page=` | Popular now | 6 h |
| `GET /api/movies/latest?page=` | Released in the last 75 days | 3 h |
| `GET /api/movies/search?q=&year=&page=` | Title search | 6 h |
| `GET /api/movies/genres` | Genres with id, name, slug | 7 days |
| `GET /api/movies/discover?genre=&availability=&sort=&page=` | By genre and/or availability (`free`, `subscription` in the region); sort `popular`, `rating`, `newest` | 6 h / 12 h |
| `GET /api/movies/free?page=` | The free library: openly licensed Internet Archive films matched to TMDB | 7 days |
| `GET /api/movies/{id}?region=` | Full details, content rating, cast, trailers, sources, availability label, recommendations | 24 h |
| `GET /api/movies/{id}/images` | Posters, backdrops, logos | 24 h |
| `GET /api/movies/{id}/cast` | Directors, cast, key crew | 24 h |
| `GET /api/movies/{id}/sources?region=` | Where to watch legally; `[]` if nowhere | 12 h |
| `GET /api/movies/{id}/recommendations` | More like this (TMDB recommendations) | 24 h |
| `GET /api/movies/play/{archive_id}` | Playable MP4s, subtitles and licence of a free film | 7 days |
| `GET /api/movies/play/{archive_id}/subtitles/{n}` | One subtitle track as WebVTT | 7 days |
| `GET /api/movies/health` | Status of database, cache, providers | never |
| `GET /api/movies` | Index of endpoints | 1 h |

Every response is `{ "success": true, "data": …, "meta": …, "attribution": … }` or `{ "success": false, "error": { "code", "message" } }`. Full parameter, field and error reference: the docs page.

## Data sources and their terms

- **TMDB**: all metadata and images. Free for **non-commercial** use with attribution ([terms](https://www.themoviedb.org/api-terms-of-use)). If the site ever earns money (ads, paid features), TMDB requires a commercial agreement. TMDB data may be cached for at most 6 months: the Worker deletes copies older than 150 days every day.
- **JustWatch** (through TMDB's watch-providers data): which services carry a film in each country, and how (subscription, free, rent, buy). It must be credited to JustWatch. It contains **no links to the film's page on each service**. So each service's `url` is an official address from the table in `movies/src/sources/index.js`: the service's own search for the title where it has a public search page (`url_type: "search"`), otherwise its home page (`"homepage"`). A service not in that table gets `url: null`, and the app shows no Watch button for it.
- **Internet Archive**: films in its Feature Films collection whose uploader marked them public domain or Creative Commons (about 7,000), matched strictly to TMDB by title and year (±1). These are the **only films Nimbus Movies plays**: their licences allow anyone to stream them. The player streams the Archive's own MP4 files from archive.org; nothing is copied to Cloudflare. `/play` re-checks the licence and media type on the Archive item every time, so no other item can be played through it. The free library leaves out titles TMDB doesn't know or marks adult, exploitation films, and graphic atrocity footage (Nimbus OS is used by students); the word list is `UNSUITABLE` in `movies/src/sources/archive.js`.
- **YouTube**: official trailers listed by TMDB, played in YouTube's privacy-enhanced embed (`youtube-nocookie.com`).
- No other site is contacted. Nothing is scraped, and no availability, link or stream is invented. For every film that isn't openly licensed, **Watch** opens the official service's site in a new tab.
- To add or fix a service's address, edit `PROVIDERS` in `movies/src/sources/index.js`. Only use a `search` template after checking that the service's search page really takes the title from the URL.
- The required credits appear in every API response (`attribution`), on the docs page, at the bottom of each app page and in the app's About page.

To add another metadata provider, write an adapter like `movies/src/providers/tmdb.js` (same methods and output shapes) and add it to `METADATA` in `movies/src/providers/index.js`.

## Cloudflare resources

- **Workers:** the `nimbus-movies` Worker (API) and the Pages Function (`dist/_worker.js`) that forwards `/api/movies/*` to it. Credentials stay in the Worker.
- **D1:** shared cache of normalized data, including the free library pages, the TMDB ↔ Archive matches and the playback/subtitle lookups. No new tables: everything uses `entries`.
- **Cache API:** per-data-centre cache in front of D1.
- **R2: not used, on purpose.** Nimbus Movies hosts no files: free films stream from archive.org and posters come from TMDB's image CDN. Copying films into R2 would add storage and egress costs and make Nimbus a host of the films, with no benefit to viewers.

## Security

- **Secrets:** the TMDB key is a Worker secret (`TMDB_TOKEN` or `TMDB_API_KEY`). It never appears in frontend code or responses.
- **Not a proxy:** the API answers only the endpoints above and only ever calls TMDB and the Internet Archive with fixed paths. Other paths are 404, and other methods 405.
- **Validation:** movie ids must be numbers, `page` must be 1–500, `region` two letters, `genre` must exist and `sort` must be one of three words. Search text is cleaned and limited to 100 characters. D1 queries are parameterised.
- **CORS:** browsers may call the API only from the Nimbus domains (`cleverlearning-nimbusmath.org`, `cleverlearning-mathnimbus.org`, `*.nimbus-os.pages.dev`) and localhost. Any other site gets 403.
- **Rate limits:** per IP, 120 requests a minute, and 30 searches a minute within that.
- **Errors:** errors are generic and never include stack traces or provider responses. Details go to the Worker's logs.
- **Output safety:** the app escapes all text, only shows images from `image.tmdb.org`, only plays video from `archive.org` URLs, only embeds `youtube-nocookie.com` (trailer keys must be 11-character YouTube ids) and the Archive's own player, and only links out over https, with `rel="noopener noreferrer"`.
- **Not a file proxy:** `/play/…/subtitles/{n}` only fetches a subtitle file listed in that Archive item's own metadata, after the licence check, and caps its size.

## Setup (one time)

You need a free TMDB account and its API key (themoviedb.org → Settings → API). Use the **API Read Access Token** (the long one). Then, in a terminal signed in to Cloudflare (`npx wrangler@4 login`):

```powershell
cd movies
npx wrangler@4 d1 create nimbus-movies
```
1. **Database id:** copy the printed `database_id` into `movies/wrangler.toml`, replacing the zeros.
2. **Tables:**
   ```powershell
   npx wrangler@4 d1 migrations apply nimbus-movies --remote
   ```
3. **TMDB key:** paste the token when asked.
   ```powershell
   npx wrangler@4 secret put TMDB_TOKEN
   ```
4. **Deploy the Worker:**
   ```powershell
   npx wrangler@4 deploy
   ```
5. **Connect the site:** in the root `wrangler.toml`, remove the `# ` from the three `MOVIES` lines (`[[services]]`, `binding = "MOVIES"`, `service = "nimbus-movies"`). Commit and push. Do this only after step 4: Cloudflare refuses to deploy the site while the binding points at a Worker that doesn't exist.
6. **Check:** open `/movies-api/status`. It should say **Operational**.

### Bindings and variables

| Name | Where | What |
|---|---|---|
| `DB` | `movies/wrangler.toml` | D1 database `nimbus-movies` |
| `RL`, `RL_SEARCH` | `movies/wrangler.toml` | Workers rate limiting (120/min, 30/min) |
| `TMDB_TOKEN` (or `TMDB_API_KEY`) | Worker secret | TMDB credentials |
| `DEFAULT_REGION` | `movies/wrangler.toml` `[vars]` | Country used when the visitor's is unknown (default `US`) |
| `MOVIES` | root `wrangler.toml` | Pages → Worker service binding |
| `TMDB_BASE`, `IA_BASE` | `.dev.vars` only | Point the Worker at the local mock in tests. **Never set these in production.** |

Cron: daily at 04:23 UTC it deletes cached data older than 150 days, and list pages that expired over a week ago.

## Develop and test locally

```powershell
cd movies
npm run migrate:local
node test/mock-providers.mjs           # terminal 1: fake TMDB + Internet Archive on :8799
npx wrangler@4 dev --port 8790         # terminal 2: needs movies/.dev.vars (below)
node test/api.test.mjs                 # terminal 3: 99 end-to-end checks
```
`movies/.dev.vars` for the tests (git-ignored):
```
TMDB_TOKEN=test-token
TMDB_BASE=http://127.0.0.1:8799/3
IA_BASE=http://127.0.0.1:8799
```
To run the whole site against it: `node scripts/build-pages.mjs`, then `npx wrangler@4 pages dev dist --service MOVIES=nimbus-movies`.

### Preview with real data (no TMDB key needed)

`test/replay-tmdb.mjs` is a dev-only stand-in for TMDB that answers from an already-deployed Nimbus Movies API, so the app shows real posters locally. Use `.dev.vars` with `TMDB_TOKEN=test-token` and `TMDB_BASE=http://127.0.0.1:8798/3` and **no** `IA_BASE` (so the free library and player use the real archive.org), then:
```powershell
node test/replay-tmdb.mjs              # terminal 1 (caches in test/.replay-cache.json, git-ignored)
npx wrangler@4 dev --port 8790         # terminal 2
```
It spaces its requests to stay inside the deployed API's rate limits, so the first free-library page takes a few minutes to build. Availability filters come back empty through it (the deployed API can't answer them).
