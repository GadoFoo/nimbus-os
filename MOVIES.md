# Nimbus Movies

**Nimbus Movies** is the Nimbus OS app for watching free movies. Every film in it is a public-domain feature film from the Internet Archive and plays right in the app. There are no rentals, purchases, subscriptions, ads or accounts, and the app uses **no TMDB** and no other movie database.

The **Nimbus Movies API** (`/api/movies/*`) serves it. It runs inside the Pages worker (`cloudflare/movies-api.js`, copied to `dist/_worker.js/movies-api.js` by the build), so it deploys with the site and needs no separate Worker, database, binding or secret.

```
browser ──► Cloudflare Pages (project nimbus-os)
              │  static: desktop, /movies/movies.js (the app), /movies-api/ (docs + status page)
              │  dist/_worker.js/index.js: /api/movies/*  ──►  movies-api.js
              │                                                ├─ Cache API (edge cache, per data centre)
              │                                                └─ archive.org: advanced search + metadata API
              │
browser ──► archive.org  (posters are the Archive's item thumbnails; the player streams the Archive's own MP4 files)
```

## Why not Nepu

The brief was to use Nepu (nepu.io) if it offers an authorized integration. It doesn't: in December 2026 every request to nepu.io, including `/api`, gets a Cloudflare bot challenge (HTTP 403), and there is no public API, developer documentation or partner programme. Nepu is one of a network of unlicensed streaming sites, so there is no authorized way to use its catalog or streams. Nimbus Movies is an independent platform with its own catalog and only free, legal sources. It uses no Nepu code, data, branding or streams.

## What's in the library (and what isn't)

An Internet Archive item is listed only when it is:

- in the **Feature Films** collection (`feature_films`), media type `movies`;
- marked **public domain** on the Archive (Public Domain Mark, CC0 or the Archive's public-domain licence). Creative Commons claims aren't accepted: an uploader can't put a studio's film under their own licence, and checks found recent studio films uploaded "under CC BY";
- released in **1977 or earlier**. Uploads of recent films wrongly marked public domain are left out (checks found a 2025 film among recent uploads);
- available as a **browser-playable MP4** (H.264 or MPEG-4);
- not adult or exploitation material (Nimbus OS is used by students), not a trailer, not a bundle of several films.

That is about **5,600 films**. Several uploads of the same film are merged into one (the most watched). The details page and the player check every rule again on the item itself, so an id can't be used to reach any other Archive item.

## What the app does

- **Home:** a rotating feature (this week's most watched), Continue watching, Trending this week, Most popular, Recently added, Top rated, and genre rows (Comedy, Horror, Film noir, Science fiction, Westerns, Mystery, Silent classics, Adventure). Rows load as they scroll into view.
- **Browse:** the whole library by 19 genres, by decade (1910s–1970s), sorted by popularity, trending, rating, recently added, newest, oldest or title.
- **Search** (top bar, or press `/`): all words in the title; if nothing matches, descriptions, keywords and credits.
- **Details:** artwork, year, runtime, colour/sound, genres, full description, director and cast where the Archive lists them, keywords, **More like this**, **My list**, and a link to the film on archive.org.
- **Watch:** every film has a working Watch button. The player streams the Archive's own MP4 (quality choice), plays films that exist only in parts one part after another, shows the Archive's subtitles (converted to WebVTT), and resumes where you stopped (Continue watching). If no MP4 plays in the browser, it falls back to the Archive's official embedded player. If a film has no playable copy at all, the app says so; it never shows a fake player.
- **My list** and **Continue watching** are kept in this browser (`localStorage`).

## Endpoints

| Endpoint | What it returns | Edge cache |
|---|---|---|
| `GET /api/movies` | Index of endpoints | 1 h |
| `GET /api/movies/trending?page=` | Most watched this week | 1 h |
| `GET /api/movies/popular?page=` | Most watched of all time | 3 h |
| `GET /api/movies/latest?page=` | Recently added to the library | 1 h |
| `GET /api/movies/top?page=` | Highest rated (3+ Archive reviews) | 3 h |
| `GET /api/movies/genres` | 19 genres (slug, name) | 7 days |
| `GET /api/movies/browse?genre=&decade=&sort=&page=` | By genre and/or decade; sort `popular`, `trending`, `added`, `rating`, `newest`, `oldest`, `title` | 3 h |
| `GET /api/movies/search?q=&page=` | Title search, then full-text | 6 h |
| `GET /api/movies/movie/{id}` | Details, playback, related films | 24 h |
| `GET /api/movies/play/{id}` | Playable MP4s (qualities or parts), subtitles, licence | 24 h |
| `GET /api/movies/play/{id}/subtitles/{n}` | One subtitle track as WebVTT | 24 h |
| `GET /api/movies/health` | Status, library size, Archive latency | never |

`{id}` is the Internet Archive identifier (e.g. `his_girl_friday`). Every response is `{ "success": true, "data", "meta", "attribution" }` or `{ "success": false, "error": { "code", "message" } }`. Full reference: `/movies-api/`.

## Security

- **No secrets.** The Archive's APIs are public, so nothing secret exists in the code, the Worker or the browser.
- **Not a proxy.** The API answers only the endpoints above and only calls `archive.org` with fixed paths. Ids must match the Archive's identifier format; search text reaches the Archive as letters and digits only (no query syntax); `page`, `decade`, `genre` and `sort` are validated. Other paths are 404, other methods 405.
- **Edge cache keys** only include the parameters each endpoint uses, so junk parameters can't flood the cache.
- **Errors** are generic and never include stack traces or upstream responses.
- **Output safety:** the app escapes all text, only loads images and video from `archive.org`, only embeds the Archive's own player, and opens links with `rel="noopener"`.
- **Subtitles:** only files listed in that item's own metadata are fetched, after the library checks, and their size is capped.

## Cloudflare

- Nothing to set up: deploying the Pages site deploys the API. `wrangler.toml` no longer has a `MOVIES` binding.
- The old **`nimbus-movies` Worker** (TMDB-based, with its D1 database `nimbus-movies` and the `TMDB_TOKEN` secret) is no longer used once this is merged. After the merge is live you can delete it in the Cloudflare dashboard (Workers & Pages → nimbus-movies → Settings → Delete), and the D1 database too. Delete it only **after** the new site is deployed: until then the live site still uses it.
- **R2: not used, on purpose.** Nimbus Movies hosts no files; films stream from archive.org.

## Local preview

```powershell
npm run build:pages
npx wrangler@4 pages dev dist --port 8788
```

Then open `http://localhost:8788/desktop` and start Nimbus Movies, or call `http://localhost:8788/api/movies/trending`.
