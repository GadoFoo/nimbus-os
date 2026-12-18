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
browser ──► Cloudflare Pages ──┬─ /, /arcade/*, /scramjet/*, /controller/*, /libcurl/*, /sw.js ─► CDN (static)
                               └─ everything else (/p/*, /nimbus-proxy/*, /wisp/) ─► _worker.js ─► Render (server.js)
```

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
| `/arcade/catalog.json` | 5 minutes, then served stale while refreshing |
| Covers | 7 days |
| Game files (`/arcade/truffled/*`, `/arcade/ckv/*`) | 1 day, then revalidated with the ETag (no re-download if unchanged) |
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

## Pre-existing problems found during testing (not caused by the migration)

These fail the same way on the current Render server. They were left unmodified, as requested:

- **Truffled "1" and "2048"** reference `/games/<name>/style/*.css`, and those files are not in the repository, so they render unstyled.
- **CKV entries whose inner page is empty or missing:** 2048Game, Aichatbot, Breakingthebank, Bulletforce, Drawclimber,
  Fireboyandwatergirl2, Fireboyandwatergirl3, Fnafpizzasim, Fnafworld, Onlyup, Pleasedonttouchanything, Soccerrandom,
  Thebindingofisaacwrathofthelambeternal, Threegoblets.
- CKV pages include a third-party Google Analytics tag (`G-LM67KGEJRK`) that does not belong to you.
