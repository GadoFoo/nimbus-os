# Nimbus Movies

**Nimbus Movies** is the Nimbus OS app for watching free movies. Every film in it is genuinely free and plays right in the app. It has two libraries:

- **Modern:** recent films that their studios and distributors (Lionsgate, Hallmark, FilmRise, Popcornflix, Gravitas, Magnolia and others) have posted **in full, for free, on their own official YouTube channels**. They play in YouTube's embedded player inside Nimbus. YouTube may show ads.
- **Classics:** public-domain feature films (1977 or earlier) from the Internet Archive, streamed from the Archive's own MP4 files, with no ads.

There are no rentals, purchases, subscriptions or accounts, and the app uses **no TMDB**, no unofficial uploads and no scraping.

The **Nimbus Movies API** (`/api/movies/*`) serves it. It runs inside the Pages worker (`cloudflare/movies-api.js` and `cloudflare/modern-movies.js`, copied to `dist/_worker.js/` by the build), so it deploys with the site and needs no separate Worker, database or binding.

```
browser ──► Cloudflare Pages (project nimbus-os)
              │  static: desktop, /movies/movies.js (the app), /movies/modern-catalog.json, /movies-api/ (docs + status)
              │  dist/_worker.js/index.js: /api/movies/*  ──►  movies-api.js  (classics)
              │                                                │    └─ archive.org: advanced search + metadata API
              │                                                └─ modern-movies.js  (modern)
              │                                                     ├─ modern-catalog.json (built by scripts/sync-modern-movies.mjs)
              │                                                     └─ youtube.com/oembed: is the video still up and embeddable?
              │                                                Cache API (edge cache, per data centre) for both
              │
browser ──► youtube-nocookie.com  (modern films play in YouTube's own player)
browser ──► archive.org           (classic posters and MP4s)
```

## Why not Nepu, and why not brand-new blockbusters

Nepu (nepu.io) has no authorized integration: every request, including `/api`, gets a Cloudflare bot challenge, and there is no public API or partner programme. It is one of a network of unlicensed streaming sites. Films still in theaters or on paid services aren't free anywhere legitimate; sites that show them for free are streaming pirated copies. Nimbus Movies lists only films whose rights holders let anyone watch them for free.

## Modern library

### Where it comes from

`scripts/sync-modern-movies.mjs` builds `public/movies/modern-catalog.json` from:

- **YouTube Data API v3:** the uploads of each official channel in `CHANNELS` (in the script), then every video's length, embed permission, region and age restrictions.
- **Wikidata** (CC0): release year, genres, director, cast and US rating, matched by title and year (or runtime). Titles that could be more than one film stay unmatched rather than guessed.

Only channels run by a studio or distributor are listed in `CHANNELS`. Fan channels and aggregators whose owner can't be confirmed (for example "Movie Central") are left out. Add a channel only after confirming who runs it.

### What's listed

A video is listed only when it is:

- on one of those official channels;
- **public, embeddable**, not age-restricted, not blocked in the US, not live;
- **an hour to four hours long**, and not a trailer, clip, preview, compilation, marathon or episode;
- not adult material (Nimbus OS is used by students). Films rated NC-17 or X on Wikidata are left out. R-rated films are listed with their rating shown.

The same film on two channels is listed once (the more watched upload).

### Checked again before it plays

Before a modern film's details page or player is served, the API asks YouTube's oEmbed endpoint whether the video is **still up**, **still embeddable**, and **still on the official channel** it was listed from. If not, the details page says why ("taken down from YouTube", "the studio doesn't allow this film to play outside YouTube right now") and there is no Watch button. If YouTube's player itself refuses (error 100/101/150), the app shows that message and an **Open on YouTube** link. It never shows a fake player.

### Keeping it fresh

The catalog is rebuilt on every Cloudflare Pages build when the build has a `YOUTUBE_API_KEY` variable (**Settings → Variables and Secrets**, type *Secret*, for Production and Preview). Without the key, or if YouTube fails during the build, the committed `public/movies/modern-catalog.json` is deployed as it is.

To refresh it without a code change, use a **deploy hook** (Pages → Settings → Builds → Deploy hooks) and call it on a schedule (for example a daily `curl -X POST <hook URL>` from any scheduler). Rebuilding the catalog uses a few hundred of the free 10,000 daily API units.

To rebuild it locally:

```powershell
$env:YOUTUBE_API_KEY = '<your key>'; node scripts/sync-modern-movies.mjs
```

`--check` prints the result without writing the file.

### Getting a YouTube Data API key

1. Go to <https://console.cloud.google.com/>, create a project (any name).
2. **APIs & Services → Library → YouTube Data API v3 → Enable.**
3. **APIs & Services → Credentials → Create credentials → API key.**
4. Restrict it: **API restrictions → YouTube Data API v3** only. (It is used only by the build and your computer, never sent to browsers.)

## Classic library

An Internet Archive item is listed only when it is:

- in the **Feature Films** collection (`feature_films`), media type `movies`;
- marked **public domain** on the Archive (Public Domain Mark, CC0 or the Archive's public-domain licence). Creative Commons claims aren't accepted;
- from **1930 or earlier**, or from 1931–1977 and on the Archive since before 2016 (recent "public domain" uploads of studio films such as Universal's *Frankenstein* and *Dracula* are mislabeled);
- available as a **browser-playable MP4**;
- not adult or exploitation material, not a trailer, not a bundle of several films.

That is about **2,600 films**. The details page and the player check every rule again on the item itself.

## What the app does

- **Home:** a rotating feature (the most watched modern films), Continue watching, Modern movies, New on Nimbus, Newest releases, modern genre rows (Action, Comedy, Thrillers, Family night, Horror, Romance, Drama, Documentaries), then the classics (trending, most popular, top rated, Film noir, Classic comedy, Classic horror, Westerns, Silent classics). Rows load as they scroll into view; empty modern rows are hidden.
- **Browse:** **Modern** or **Classics**, by genre and decade, sorted several ways.
- **Search** (top bar, or press `/`): modern films by title, cast and director, then classics.
- **Details:** year, runtime, rating, genres, description, director and cast, **More like this**, **My list**, and who posted the film (modern) or the Archive page (classics).
- **Watch:** modern films play in YouTube's embedded player (privacy-enhanced `youtube-nocookie.com`); classics in the built-in video player (quality choice, parts, subtitles). Both resume where you stopped.
- **My list** and **Continue watching** are kept in this browser (`localStorage`).

## Endpoints

| Endpoint | What it returns | Edge cache |
|---|---|---|
| `GET /api/movies` | Index of endpoints | 1 h |
| `GET /api/movies/modern?sort=&genre=&decade=&page=` | Modern films; sort `popular`, `newest`, `oldest`, `added`, `title`, `longest`, `shortest` | 30 min |
| `GET /api/movies/modern/genres` | Genres of modern films, with counts | 1 h |
| `GET /api/movies/modern/channels` | The official channels and how many films each has | 1 h |
| `GET /api/movies/modern/search?q=&page=` | Modern films by title, cast, director | 30 min |
| `GET /api/movies/movie/yt-{videoId}` | Details of a modern film, after the YouTube check | 30 min |
| `GET /api/movies/play/yt-{videoId}` | The video to play, after the YouTube check (410 if it can't play) | 30 min |
| `GET /api/movies/trending?page=` | Classics most watched this week | 1 h |
| `GET /api/movies/popular?page=` | Classics most watched of all time | 3 h |
| `GET /api/movies/latest?page=` | Classics recently added | 1 h |
| `GET /api/movies/top?page=` | Highest rated classics | 3 h |
| `GET /api/movies/genres` | 19 classic genres | 7 days |
| `GET /api/movies/browse?genre=&decade=&sort=&page=` | Classics by genre and/or decade | 3 h |
| `GET /api/movies/search?q=&page=` | Classic title search, then full text | 6 h |
| `GET /api/movies/movie/{id}` | Classic details, playback, related films | 24 h |
| `GET /api/movies/play/{id}` | Classic MP4s, subtitles, licence | 24 h |
| `GET /api/movies/play/{id}/subtitles/{n}` | One subtitle track as WebVTT | 24 h |
| `GET /api/movies/health` | Status, both library sizes, catalog date | never |

Every response is `{ "success": true, "data", "meta", "attribution" }` or `{ "success": false, "error": { "code", "message" } }`. Full reference: `/movies-api/`.

## Security

- **The YouTube key never reaches the site.** It is used only at build time (or on your computer) to build the catalog. The deployed worker calls only YouTube's public oEmbed endpoint, which needs no key.
- **Not a proxy.** The API answers only the endpoints above and calls only `archive.org` and `youtube.com/oembed` with fixed paths. Ids are validated (`yt-` + 11 characters, or an Archive identifier), and a modern id must be in the catalog. Search text is reduced to letters and digits.
- **Edge cache keys** only include the parameters each endpoint uses.
- **Errors** are generic and never include stack traces or upstream responses.
- **Output safety:** the app escapes all text, only loads images from `archive.org` and `i.ytimg.com`, only embeds YouTube's and the Archive's own players, and opens links with `rel="noopener"`.

## Cloudflare

- Deploying the Pages site deploys the API. Add the `YOUTUBE_API_KEY` build variable to keep the modern catalog fresh (optional).
- The old **`nimbus-movies` Worker** (TMDB-based, with its D1 database and `TMDB_TOKEN` secret) is no longer used. You can delete it in the Cloudflare dashboard, with its D1 database.
- **R2: not used.** Nimbus Movies hosts no films.

## Local preview

```powershell
npm run build:pages
npx wrangler@4 pages dev dist --port 8788
```

Then open `http://localhost:8788/desktop` and start Nimbus Movies, or call `http://localhost:8788/api/movies/modern`.
