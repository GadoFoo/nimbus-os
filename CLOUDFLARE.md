# Hosting Nimbus OS on Cloudflare Pages + Render

Nimbus OS is split across two hosts:

| What | Where | Why |
|---|---|---|
| Desktop (`index.html`), Game Library catalog, game files, covers, Scramjet client files, `sw.js` | **Cloudflare Pages** (CDN) | Static files: served from Cloudflare's edge, no cold start |
| `/p/…` classic proxy, `/nimbus-proxy/status`, `/nimbus-proxy/unlock`, `/wisp/` WebSocket | **Render** (`server.js`) | Needs a real Node.js server: Pages cannot run one |

The browser only ever talks to the Pages address. A small Pages worker (`cloudflare/_worker.js` → `dist/_worker.js`)
forwards the backend routes to Render, so the page, the proxy, the Scramjet service worker, the Wisp WebSocket and the
access-key cookie all stay on one origin. No CORS setup is needed and nothing in the frontend has to know Render's address.
Static files never reach the worker or Render: `dist/_routes.json` sends them straight to the CDN.

```
browser ──► Cloudflare Pages ──┬─ /, /ntp/*, icons, /arcade/*, /seraph/*, /scramjet/*, /controller/*, /libcurl/*, /sw.js ─► CDN (static)
                               └─ everything else ─► _worker.js ─┬─ /p/*, /nimbus-proxy/*, /wisp/ ─► Render (server.js)
                                                                 ├─ any path requested by a proxied page (Referer under /p/) ─► Render
                                                                 ├─ /api/social/* ─► Worker nimbus-social (service binding SOCIAL)
                                                                 ├─ /api/movies/* ─► Nimbus Movies API, inside _worker.js (movies-api.js, modern-movies.js) ─► archive.org, youtube.com/oembed
                                                                 └─ anything else ─► static 404 (no Render wake-up)
```

Accounts, reviews, Nimbus Chat and Nimbus Multiplayer run on their own Worker (`social/`, with D1 and Durable
Objects), not on Render. See [SOCIAL.md](SOCIAL.md) for setup. The `SOCIAL` binding in `wrangler.toml` stays
commented out until that Worker is deployed, because Pages won't deploy with a binding to a missing Worker.

The Nimbus Movies API runs inside the Pages worker itself (`cloudflare/movies-api.js` and `cloudflare/modern-movies.js`, built into `dist/_worker.js/`). Optional build variable: `YOUTUBE_API_KEY` (secret) refreshes the modern movie catalog on each build; see [MOVIES.md](MOVIES.md).
It needs no binding, database or secret: its only source is the Internet Archive. See [MOVIES.md](MOVIES.md).

## Settings for the Cloudflare Pages project

| Setting | Value |
|---|---|
| Framework preset | None |
| Build command | `npm run build:pages` |
| Build output directory | `dist` |
| Root directory | *(leave empty: repository root)* |
| Production branch | `main` (or `cloudflare-pages-migration` to try it first) |

Cloudflare installs the npm dependencies automatically before the build (they provide the Scramjet client files).
The build takes a few seconds and produces about 3,300 files / 300 MB.

## Environment variables

| Name | Where | Value | Required |
|---|---|---|---|
| `BACKEND_URL` | `wrangler.toml` `[vars]` (already set) | `https://nimbus-os-lwoz.onrender.com` | yes (already set) |
| `EDGE_SECRET` | Cloudflare Pages **Secret** *and* Render environment | the same long random string on both | recommended |
| `NODE_VERSION` | Cloudflare Pages build variable | `22` | optional (the default build image already uses Node 22) |
| `ACCESS_KEY` | Render (unchanged) | your existing key, if you use one | optional, as before |

**Why `EDGE_SECRET`:** once traffic goes through Cloudflare, every request reaches Render from Cloudflare's network.
The worker passes the visitor's real IP in a header signed with `EDGE_SECRET`, and `server.js` only trusts it when the
secret matches, so the per-visitor limits (`RATE_LIMIT`, `WISP_PER_IP`) keep applying to each visitor rather than to
everyone at once. Generate one with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Because `wrangler.toml` is in the repository, Cloudflare treats it as the source of truth for plain variables
(change `BACKEND_URL` there, not in the dashboard). Secrets such as `EDGE_SECRET` are still set in the dashboard.

## Step by step: connect GitHub to Cloudflare Pages

1. **Render first.** Merge this branch into `main` (Render auto-deploys `main`), or point the Render service at the
   `cloudflare-pages-migration` branch. The updated `server.js` must be live on Render. It writes proxy links in the form
   Cloudflare can route (see "Proxy address format" below). In Render → your service → **Environment**, add
   `EDGE_SECRET` = your random string, then save (Render redeploys).
2. Cloudflare dashboard → **Workers & Pages** → **Create** → **Pages** tab → **Connect to Git**.
3. Authorise GitHub if asked and pick the **GadoFoo/nimbus-os** repository.
4. Project name: **`nimbus-os`**. This must match `name` in `wrangler.toml`; if you choose another name, change it there too.
5. Production branch: `main` (or `cloudflare-pages-migration` for a trial deploy).
6. Build settings: Framework preset **None**, Build command **`npm run build:pages`**, Build output directory **`dist`**.
7. **Save and Deploy**. When the build finishes you get `https://nimbus-os.pages.dev` (or similar).
8. Project → **Settings** → **Variables and Secrets** → **Add** → type **Secret**, name `EDGE_SECRET`, the same value as
   on Render → Save. Then **Deployments** → latest deployment → **Retry deployment** so it takes effect.
9. Optional: **Custom domains** → add your own domain.

## Manual checks in the Cloudflare dashboard

- **Settings → Builds:** build command `npm run build:pages`, output `dist`, root empty.
- **Settings → Variables and Secrets:** `EDGE_SECRET` present (Secret), for Production (and Preview if you use previews).
- **Settings → Functions → Compatibility date:** comes from `wrangler.toml` (`2025-09-01`); nothing to change.
- If you add a custom domain, **leave Rocket Loader off** for it. Rocket Loader rewrites scripts and can break the desktop
  and the games. "Always Use HTTPS" is fine (Scramjet's service worker needs HTTPS anyway).

## Verify a deployment

```powershell
node scripts/check-pages.mjs https://nimbus-os.pages.dev
```

It checks the desktop page, the catalog, **every** game page and cover, caching headers, MIME types, the legacy
`/truffled/` and `/covers/` paths, that held-back games are absent, and that `/nimbus-proxy/status`, the `/p/` proxy,
the referer fallback and the `/wisp/` WebSocket reach Render. The first run after Render has been idle can take up to a
minute while Render wakes up.

## Run the Pages build locally

```powershell
npm ci
npm run build:pages
npm start
```
In a second terminal (local backend instead of Render):
```powershell
npx wrangler@4 pages dev dist --port 8788 --binding BACKEND_URL=http://127.0.0.1:8080
```
Then open http://127.0.0.1:8788 and run `node scripts/check-pages.mjs http://127.0.0.1:8788`.

## Caching

| Path | Browser cache |
|---|---|
| `/`, `/index.html` | 5 minutes, then refreshed in the background (Pages sends no ETag for HTML, so `no-cache` would re-download it on every visit) |
| `/ntp/*` (Nimbus Math on the New Tab page) | 5 minutes, then refreshed in the background (same as the page) |
| `/favicon.ico`, `/favicon.svg`, `/apple-touch-icon.png`, `/icon-*.png`, `/site.webmanifest` | 1 day |
| `/arcade/catalog.json` | 5 minutes, then served stale while refreshing |
| Covers | 7 days |
| Game files (`/arcade/truffled/*`, `/arcade/ckv/*`) | 1 day, then revalidated with the ETag (no re-download if unchanged) |
| `/seraph/storage/ruffle/*` (Flash emulator) | 1 day, then revalidated |
| `/sw.js`, `/scramjet/*`, `/controller/*`, `/libcurl/*` | `no-cache`: kept in step with the Render server |

Cloudflare's own edge cache is purged on every deploy. Pages compresses text files (Brotli/gzip) automatically.
Correct `Content-Type`s are set for all file types in the library; the build adds explicit rules for the few
extensions Pages does not know (`.jfif` covers).

## Proxy address format

Classic proxy addresses are now written `/p/https:/example.com/` (one slash after `https:`) instead of
`/p/https://example.com/`. Cloudflare Pages does not route paths that contain `//` to the worker; they come back as 404.
`server.js` has always accepted both forms, the address bar still shows the normal `https://` address, and old
bookmarks with `//` still work when opened directly on Render.

## Limits and honest caveats

- **Render still sleeps.** The desktop and games now load instantly from Cloudflare, but the first proxied website after
  Render has been idle still waits for Render to start (up to about a minute on the free plan). Only a paid Render plan
  (or another always-on Node host; change `BACKEND_URL`) removes that.
- **Worker requests.** Each request to `/p/…`, `/nimbus-proxy/…` and each new `/wisp/` connection is one worker
  invocation. The Cloudflare free plan includes 100,000 per day. Static files (desktop, games, covers) never count.
  The fast engine (Scramjet) uses one long-lived WebSocket rather than a request per file, so it uses very few. If you
  outgrow the free allowance, the Workers Paid plan lifts it, and static hosting keeps working either way.
- **Pages limits.** 20,000 files per deployment and 25 MiB per file. The build fails with a clear message if either is
  exceeded. Today: about 3,300 files, largest 22.5 MiB (`vampiresurvivorswebport/vendors.bundle.js`, currently held back).
- **Game performance.** The CDN makes games download and start faster. It does not change in-game FPS, which depends on
  the visitor's device and browser.
- **CKV games load content from elsewhere.** Most CKV entries are small wrapper pages that pull the actual game from
  third-party CDNs (cdn.jsdelivr.net, rawcdn.githack.com, GitHub). Cloudflare speeds up the wrapper, not those downloads.

## Game rights review

Only games you own or have permission to distribute should be deployed. `cloudflare/excluded-games.json` lists rules for
titles that are recognisably commercial products, console ROMs or unofficial ports. Those are **left out of the Pages
build** (their files stay untouched in the repository) and listed in `CLOUDFLARE_RIGHTS_REVIEW.md`. If you do hold the
rights to one, add its key to `allow` and rebuild. Regenerate the report with `npm run rights:report`.

## Game status: what works and what can't

Every Truffled game was opened in a real headless Chrome on the live site. Three kinds of failure turned up:

1. **Fixed: Flash games without a Flash player.** About 20 Truffled Flash games load Ruffle (the open-source Flash
   emulator, MIT/Apache-2.0) from `/seraph/storage/ruffle/ruffle.js`, which never existed. The build now ships Ruffle
   from the `@ruffle-rs/ruffle` npm package to that path (and `server.js` serves it too). Hobo 1–7, Fancy Pants 3 and
   World's Hardest Game, among others, now run.
2. **Fixed: slow 404s.** Requests for files that don't exist (many games ask for `/js/main.js`) used to go through the
   worker to Render, so a game could stall for a minute while Render woke up just to get a 404. The worker now only
   forwards backend routes and requests made by proxied pages.
3. **Not fixable here: game files that are not in the repository.** Most Truffled folders contain only the HTML page;
   the SWF, Unity, Construct or Godot files it loads were never committed (on Render they fail the same way).
   `scripts/check-games.mjs` (at build time) and `npm run audit:games` (headless Chrome, writes
   `cloudflare/game-status.json`) list them in **`CLOUDFLARE_GAME_STATUS.md`**. Those games stay deployed, but the
   catalog marks them `missing: 1`: the library hides them from featured rows and from "All games" (a switch shows
   them), search lists them last with "Files missing", and the player warns before they start. If you have the files and
   the right to host them, copy them into the game's folder and rebuild: the mark clears itself.

A further set of games load their files from third-party CDNs that now refuse them (jsDelivr 403 for repositories
such as `genizy/*` and `gn-math/*`; e.g. Run 2, Vex 2, Super Smash Flash). Nimbus can't fix those without hosting
copies of the files, which needs your rights to them.

## Pre-existing problems found during testing (not caused by the migration)

These fail the same way on the current Render server. They were left unmodified, as requested:

- **Truffled "1" and "2048"** reference `/games/<name>/style/*.css`, and those files are not in the repository, so they render unstyled.
- **CKV entries whose inner page is empty or missing:** 2048Game, Aichatbot, Breakingthebank, Bulletforce, Drawclimber,
  Fireboyandwatergirl2, Fireboyandwatergirl3, Fnafpizzasim, Fnafworld, Onlyup, Pleasedonttouchanything, Soccerrandom,
  Thebindingofisaacwrathofthelambeternal, Threegoblets.
- CKV pages include a third-party Google Analytics tag (`G-LM67KGEJRK`) that does not belong to you.
