# Nimbus OS + Game Library

This build adds the Truffled and CKV browser-game collections to the Nimbus OS desktop.

## Run locally
- Install Node.js 18 or newer.
- Run `npm install`.
- Run `npm start`.
- Open `http://localhost:8080`.

## Game Library
Open the **Game Library** from the dock, the desktop, the launcher (cloud button) or the search box. It includes:
- A home page with a daily featured game, "Jump back in", favorites and daily picks, plus a "Jump back in" desktop widget.
- Search across both game collections (press `/` in the library, or type in the dock's search box).
- Filter by Truffled or CKV; sort the full list by name or shuffle.
- Launch browser games in an embedded player with fullscreen, reload and open-in-new-tab.
- Favorites (heart on a card, or right-click it) and recently played.
- Flash games run through Ruffle, served from `/seraph/storage/ruffle/`.
- Games whose files are missing from the repository are marked and kept out of the featured rows; see
  [CLOUDFLARE_GAME_STATUS.md](CLOUDFLARE_GAME_STATUS.md) and `npm run audit:games`.
- A Cloud Gaming tab with links/embedded attempts for Xbox Cloud Gaming, GeForce NOW, and Amazon Luna.

The bundled browser games are served from `public/arcade`. Do not remove that folder when deploying.

## Cloud gaming note
The cloud tab does not host game streams. Actual PC/console streaming is supplied by each provider and may require an account, subscription, supported region, and controller. Providers can block iframe embedding; use **Open service** if an embedded player is refused. Nimbus cannot bypass provider sign-in or iframe restrictions.

## Deploy
**Recommended: Cloudflare Pages + Render.** Cloudflare Pages serves the desktop, game library and game files from its CDN (build command `npm run build:pages`, output directory `dist`), and the Render service keeps running `server.js` for the proxy, Scramjet/Wisp and the access key. See [CLOUDFLARE.md](CLOUDFLARE.md) for the full setup and [CLOUDFLARE_RIGHTS_REVIEW.md](CLOUDFLARE_RIGHTS_REVIEW.md) for the games held back from the CDN.

**Render only (unchanged):** deploy the complete project folder to a Node.js host such as Railway or Render. Use `npm install` as the build command and `npm start` as the start command. Make sure the host has enough disk space for the bundled game assets (approximately 436 MB before compression).

## Existing Nimbus features
The original Nimbus desktop and proxy server are retained. `ACCESS_KEY` can still be set as an environment variable to protect proxy access.
