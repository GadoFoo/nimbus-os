'use strict';
// The Scramjet service worker served at /sw.js. Shared by server.js (Render) and
// scripts/build-pages.mjs (Cloudflare Pages) so both hosts serve the exact same file.
module.exports = `importScripts("/controller/controller.sw.js");
addEventListener("fetch", e => { if ($scramjetController.shouldRoute(e)) e.respondWith($scramjetController.route(e)); });
`;
