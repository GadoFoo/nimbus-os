/*
 * Finds deployed games that cannot start because files they load are not in this repository.
 *
 * Many Truffled entries were imported as just their small HTML page: the page loads a game file
 * (a Unity build, a Flash .swf, a WebAssembly module...) from its own folder, but that file was never
 * committed. Those games fail the same way on Render and on Cloudflare Pages. The build marks them in
 * the deployed catalog ("missing") so the Game Library can say so instead of opening a broken game, and
 * lists them in CLOUDFLARE_GAME_STATUS.md so the files can be added back.
 *
 * This is a static check of each game's entry page: script/embed/object/iframe sources plus file names
 * that appear as strings in inline scripts (Unity loaders, Ruffle player.load(...), etc.). It only counts
 * files a game cannot run without (code, Flash, WebAssembly, game data); a missing picture or font is not
 * reported. Files on other websites are not checked here (scripts/check-pages.mjs and a browser run do that).
 */
import fs from 'node:fs';
import path from 'node:path';

// Site-wide scripts of the original Truffled website (tab cloaking, panic key, analytics, theme).
// Games run without them, so their absence is not a reason to mark a game.
const SITE_CHROME = new Set(['/js/main.js', '/js/all.min.js', '/js/all.js', '/js/panic.js', '/js/cloak.js', '/js/theme.js', '/js/lib.js',
  '/cloak.js', '/assets/js.js', '/html/settings/js/index.js', '/assets/lib/include/navbar.js', '/vs/gameloader-helper.js', '/manifest.json']);
const CRITICAL = /\.(js|mjs|swf|wasm|data|unityweb|pck|zip|cch|gz|br|mem|unity3d|jsgz|datagz|memgz)(\.part\d+)?$/i;
const BUILD_JSON = /(^|\/)(build|release)\/[^/]+\.json$/i;
const isCritical = p => CRITICAL.test(p) || BUILD_JSON.test(p);

const strip = u => u.replace(/[?#].*$/, '');
const external = u => /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(u);

function filesUnder(dir, out = new Set()) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, out); else out.add(e.name.toLowerCase());
  }
  return out;
}

/**
 * @param {string} distDir   the built dist/ folder (or any folder laid out like the site)
 * @param {{name:string,url:string}[]} games  catalog entries (url = path on the site)
 * @returns {Map<object,string[]>}  game -> missing files (site paths); games with nothing missing are absent
 */
export function findMissingFiles(distDir, games) {
  const onDisk = u => {
    let p;
    try { p = decodeURIComponent(strip(u)); } catch { p = strip(u); }
    const f = path.join(distDir, ...p.split('/').filter(Boolean));
    return fs.existsSync(f) && (fs.statSync(f).isFile() || fs.existsSync(path.join(f, 'index.html')));
  };
  const result = new Map();
  for (const g of games) {
    let pageUrl = decodeURI(g.url);
    if (pageUrl.endsWith('/')) pageUrl += 'index.html';
    else if (!/\.html?$/i.test(pageUrl) && !onDisk(pageUrl)) pageUrl += '.html';
    const file = path.join(distDir, ...pageUrl.split('/').filter(Boolean));
    if (!fs.existsSync(file)) { result.set(g, [pageUrl]); continue; }
    const html = fs.readFileSync(file, 'utf8');
    const missing = new Set();
    if (html.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, '').length < 80) { result.set(g, [pageUrl + ' (empty page)']); continue; }

    const baseTag = (html.match(/<base\b[^>]*\bhref\s*=\s*["']([^"']*)["']/i) || [])[1];
    if (baseTag && external(baseTag)) continue;            // everything relative loads from another site
    const base = new URL(baseTag || pageUrl, 'https://site.invalid' + pageUrl);
    const gameDir = pageUrl.replace(/[^/]*$/, '');
    // For game folders (Truffled), a file name found anywhere in the folder counts as present: inline
    // scripts often build paths at run time ("Build" + "/x.loader.js").
    const names = gameDir.startsWith('/arcade/truffled/') ? filesUnder(path.join(distDir, ...gameDir.split('/').filter(Boolean))) : new Set();

    const check = (ref, loose) => {
      ref = ref.trim();
      if (!ref || external(ref) || /^(data|blob|javascript|about):/i.test(ref) || ref.includes('${') || ref.includes('+') || ref.startsWith('#')) return;
      const u = new URL(ref, base);
      if (u.origin !== 'https://site.invalid') return;
      const p = u.pathname;
      if (SITE_CHROME.has(p) || !isCritical(p) || /captcha/i.test(p) || p.startsWith('/cdn-cgi/')) return; // bot checks and Cloudflare's own helpers, not game files
      if (p.startsWith('/seraph/storage/ruffle/')) return;     // provided by the build (self-hosted Ruffle)
      if (onDisk(p)) return;
      if (loose && names.has(decodeURIComponent(p.split('/').pop()).toLowerCase())) return;
      missing.add(p);
    };
    // (["'])…\1 so an apostrophe inside a double-quoted URL ("The World's Hardest Game.swf") doesn't end it.
    for (const m of html.matchAll(/<(script|embed|iframe)\b[^>]*?\bsrc\s*=\s*(["'])(.*?)\2/gi)) check(m[3], false);
    for (const m of html.matchAll(/<object\b[^>]*?\bdata\s*=\s*(["'])(.*?)\1/gi)) check(m[2], false);
    for (const m of html.matchAll(/<param\b[^>]*name\s*=\s*["'](?:movie|src)["'][^>]*value\s*=\s*(["'])(.*?)\1/gi)) check(m[2], false);
    // File names written as strings inside inline scripts. Unity's template builds paths as
    // buildUrl + "/name.loader.js": resolve those against buildUrl, and skip them when buildUrl is
    // on another site.
    const buildUrl = (html.match(/\bbuildUrl\s*=\s*["'`]([^"'`]*)["'`]/) || [])[1];
    for (const s of html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)) {
      // (?!\s*:) skips object keys such as { 'game.data.unityweb': 17409938 } (file sizes, not requests).
      for (const m of s[1].matchAll(/["'`]([^"'`\s<>()]{1,200}?\.(?:swf|wasm|data|unityweb|pck|zip|cch|json|js)(?:\.part\d+)?)(?:\?[^"'`\s]*)?["'`](?!\s*:)/gi)) {
        let ref = m[1];
        if (/\.(json|js)$/i.test(ref) && !/(\.loader|\.framework|\.wasm|unityloader|build\/|release\/|\.json$)/i.test(ref)) continue; // ordinary script names in code are too ambiguous
        if (/\.json$/i.test(ref) && !BUILD_JSON.test('/' + ref.replace(/^\.?\//, ''))) continue;
        if (ref.startsWith('/') && !/\.swf$/i.test(ref)) {
          if (buildUrl === undefined || external(buildUrl)) continue;   // joined to a base we can't see, or to another site
          ref = (buildUrl ? buildUrl.replace(/\/$/, '') : '.') + ref;
        }
        check(ref, true);
      }
    }
    if (missing.size) result.set(g, [...missing]);
  }
  return result;
}
