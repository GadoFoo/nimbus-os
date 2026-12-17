'use strict';
/*
 * Nimbus OS server — hosts the desktop and a lightweight web proxy so websites
 * open inside the Browser window on any device. No dependencies: Node 18+.
 *
 *   node server.js                 → http://localhost:8080
 *   PORT=3000 node server.js       → choose a port
 *   ACCESS_KEY=secret node server.js → only people with the key can use the proxy
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const net = require('net');
const crypto = require('crypto');
const dns = require('dns').promises;
const { Readable } = require('stream');

const PORT = +process.env.PORT || 8080;
const KEY = process.env.ACCESS_KEY || '';
const TOKEN = KEY ? crypto.createHash('sha256').update('nimbus:' + KEY).digest('hex').slice(0, 20) : '';
const PREFIX = KEY ? `/p/${TOKEN}/` : '/p/';
const MAX_REWRITE = 15 * 1024 * 1024;

/* ---------- static page (cached + pre-compressed) ---------- */
const INDEX_FILE = path.join(__dirname, 'index.html');
let page, pageGz, pageMtime = 0;
function loadPage() {
  const st = fs.statSync(INDEX_FILE);
  if (st.mtimeMs !== pageMtime) {
    page = fs.readFileSync(INDEX_FILE);
    pageGz = zlib.gzipSync(page, { level: 9 });
    pageMtime = st.mtimeMs;
  }
}

/* ---------- safety: never proxy to private / local networks ---------- */
function privateIP(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const l = ip.toLowerCase();
  if (l.startsWith('::ffff:')) return privateIP(l.slice(7));
  return l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80');
}
const dnsCache = new Map();
async function hostAllowed(host) {
  if (net.isIP(host)) return !privateIP(host);
  if (/^localhost$|\.local$|\.internal$/i.test(host)) return false;
  const hit = dnsCache.get(host);
  if (hit && hit.t > Date.now()) return hit.ok;
  let ok = false;
  try { const r = await dns.lookup(host, { all: true }); ok = r.length > 0 && r.every(x => !privateIP(x.address)); } catch { ok = false; }
  dnsCache.set(host, { ok, t: Date.now() + 60000 });
  if (dnsCache.size > 5000) dnsCache.clear();
  return ok;
}

/* ---------- URL rewriting ---------- */
const SKIP = /^(data:|blob:|javascript:|mailto:|tel:|about:|#)/i;
function prox(u, base) {
  if (u == null) return u;
  const t = u.trim();
  if (!t || SKIP.test(t) || t.startsWith(PREFIX)) return u;
  let a;
  try { a = new URL(t.replace(/&amp;/g, '&'), base); } catch { return u; }
  if (a.protocol !== 'http:' && a.protocol !== 'https:') return u;
  return PREFIX + a.href.replace(/&/g, '&amp;');
}
const proxPlain = (u, base) => { const r = prox(u, base); return r == null ? r : r.replace(/&amp;/g, '&'); };

function rewriteCSS(css, base) {
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, q, u) => `url(${q}${proxPlain(u, base)}${q})`)
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, q, u) => `@import ${q}${proxPlain(u, base)}${q}`);
}

function clientScript(realURL) {
  // Runs inside every proxied page before its own scripts.
  return `<script>(function(){var R=${JSON.stringify(realURL).replace(/</g, '\\u003c')},P=${JSON.stringify(PREFIX)};
function px(u){try{if(u==null)return u;u=String(u);if(/^(data:|blob:|javascript:|about:|#)/i.test(u)||u.indexOf(P)===0||u.indexOf(location.origin+P)===0)return u;var a=new URL(u,R);if(!/^https?:$/.test(a.protocol))return u;return P+a.href}catch(e){return u}}
try{var f=window.fetch;if(f)window.fetch=function(i,o){try{if(typeof i==='string'||i instanceof URL)i=px(i);else if(i&&i.url&&i.url.indexOf(location.origin+P)!==0)i=new Request(px(i.url),i)}catch(e){}return f.call(this,i,o)}}catch(e){}
try{var xo=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u){arguments[1]=px(u);return xo.apply(this,arguments)}}catch(e){}
try{if(navigator.sendBeacon){var sb=navigator.sendBeacon.bind(navigator);navigator.sendBeacon=function(u,d){return sb(px(u),d)}}}catch(e){}
try{var wo=window.open;window.open=function(u,t,o){if(u){location.href=px(u);return null}return wo.call(window,u,t,o)}}catch(e){}
try{['pushState','replaceState'].forEach(function(k){var h=history[k];history[k]=function(s,t,u){if(u!=null)u=px(u);var r=h.call(history,s,t,u);tell();return r}})}catch(e){}
try{[[window.HTMLImageElement,'src'],[window.HTMLScriptElement,'src'],[window.HTMLLinkElement,'href'],[window.HTMLIFrameElement,'src'],[window.HTMLSourceElement,'src'],[window.HTMLMediaElement,'src'],[window.HTMLFormElement,'action'],[window.HTMLAnchorElement,'href']].forEach(function(p){if(!p[0])return;var d=Object.getOwnPropertyDescriptor(p[0].prototype,p[1]);if(d&&d.set)Object.defineProperty(p[0].prototype,p[1],{get:d.get,set:function(v){d.set.call(this,px(v))},configurable:true,enumerable:d.enumerable})});
var sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(n,v){if(/^(src|href|action|poster|formaction)$/i.test(n))v=px(v);return sa.call(this,n,v)}}catch(e){}
try{document.cookie}catch(e){var jar={};Object.defineProperty(document,'cookie',{get:function(){return Object.keys(jar).map(function(k){return k+'='+jar[k]}).join('; ')},set:function(v){var kv=String(v).split(';')[0],i=kv.indexOf('=');if(i>0)jar[kv.slice(0,i).trim()]=kv.slice(i+1)},configurable:true})}
function mem(){var s={};return{getItem:function(k){return k in s?s[k]:null},setItem:function(k,v){s[k]=String(v)},removeItem:function(k){delete s[k]},clear:function(){s={}},key:function(i){return Object.keys(s)[i]||null},get length(){return Object.keys(s).length}}}
['localStorage','sessionStorage'].forEach(function(k){try{window[k].length}catch(e){try{Object.defineProperty(window,k,{value:mem(),configurable:true})}catch(e2){}}});
function cur(){var p=location.pathname+location.search+location.hash;return p.indexOf(P)===0?p.slice(P.length):R}
function tell(){try{if(parent!==window)parent.postMessage({nimbus:1,url:cur(),title:document.title},'*')}catch(e){}}
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');var n=px(h);if(n!==h)a.setAttribute('href',n);if(a.target&&a.target!=='_self')a.target='_self'},true);
document.addEventListener('submit',function(e){var f=e.target;if(f&&f.getAttribute){var a=f.getAttribute('action');if(a)f.setAttribute('action',px(a));if(f.target)f.target='_self'}},true);
addEventListener('DOMContentLoaded',tell);addEventListener('load',tell);addEventListener('hashchange',tell);addEventListener('popstate',tell);
addEventListener('message',function(e){if(e.source!==parent||!e.data||!e.data.nimbusCmd)return;var c=e.data.nimbusCmd;if(c==='back')history.back();else if(c==='fwd')history.forward();else if(c==='reload')location.reload()});
})();</script>`;
}

function rewriteHTML(html, base) {
  const baseTag = html.match(/<base\s[^>]*href\s*=\s*["']?([^"'\s>]+)/i);
  if (baseTag) { try { base = new URL(baseTag[1], base).href; } catch {} }
  html = html
    .replace(/<base\s[^>]*>/gi, '')
    .replace(/<meta[^>]+http-equiv\s*=\s*["']?content-security-policy[^>]*>/gi, '')
    .replace(/\s(integrity|nonce)\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/(\s)(href|src|action|poster|formaction|data-src|background)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi,
      (m, sp, attr, d, s, bare) => {
        const v = d ?? s ?? bare;
        return `${sp}${attr}="${prox(v, base).replace(/"/g, '&quot;')}"`;
      })
    .replace(/(\s)(srcset|imagesrcset)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (m, sp, attr, d, s) => {
      const v = (d ?? s).split(',').map(part => {
        const p = part.trim().split(/\s+/);
        if (p[0]) p[0] = prox(p[0], base);
        return p.join(' ');
      }).join(', ');
      return `${sp}${attr}="${v}"`;
    })
    .replace(/(<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*?url=)([^"'>]+)/gi,
      (m, pre, u) => pre + prox(u, base));
  html = html
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, css, b) => a + rewriteCSS(css, base) + b)
    .replace(/(\sstyle\s*=\s*")([^"]*url\([^"]*)(")/gi, (m, a, css, b) => a + rewriteCSS(css.replace(/&quot;/g, '"'), base).replace(/"/g, '&quot;') + b);
  const inject = `<meta name="referrer" content="unsafe-url">` + clientScript(base);
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, h => h + inject);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, h => h + inject);
  return inject + html;
}

/* ---------- helpers ---------- */
function send(res, code, body, type = 'text/plain; charset=utf-8', extra = {}) {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra });
  res.end(body);
}
function errorPage(res, code, title, msg) {
  send(res, code, `<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<body style="font:16px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0;color:#222;text-align:center;padding:20px">
<div><h1 style="font-weight:400;font-size:24px;margin:0 0 8px">${title}</h1><p style="color:#555;max-width:440px">${msg}</p></div>`, 'text/html; charset=utf-8');
}
const escHTML = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
function cookies(req) {
  const o = {};
  (req.headers.cookie || '').split(';').forEach(c => { const i = c.indexOf('='); if (i > 0) o[c.slice(0, i).trim()] = decodeURIComponent(c.slice(i + 1).trim()); });
  return o;
}
const unlocked = req => !KEY || cookies(req).nimbus_key === TOKEN;
function realFromReferer(req) {
  const r = req.headers.referer;
  if (!r) return null;
  try {
    const u = new URL(r);
    const p = u.pathname + u.search;
    if (!p.startsWith(PREFIX)) return null;
    return new URL(fixScheme(p.slice(PREFIX.length)));
  } catch { return null; }
}
const fixScheme = s => s.replace(/^(https?):\/(?!\/)/i, '$1://');
function compress(req, res, headers, buf) {
  if (/\bgzip\b/.test(req.headers['accept-encoding'] || '') && buf.length > 1024) {
    zlib.gzip(buf, { level: 5 }, (err, gz) => {
      if (err) { headers['content-length'] = buf.length; res.writeHead(res.statusCode, headers); return res.end(buf); }
      headers['content-encoding'] = 'gzip'; headers['content-length'] = gz.length; headers.vary = 'Accept-Encoding';
      res.writeHead(res.statusCode, headers); res.end(gz);
    });
  } else { headers['content-length'] = buf.length; res.writeHead(res.statusCode, headers); res.end(buf); }
}

/* ---------- the proxy ---------- */
const DROP_RES = new Set(['content-security-policy', 'content-security-policy-report-only', 'x-frame-options',
  'strict-transport-security', 'content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive',
  'set-cookie', 'alt-svc', 'report-to', 'nel', 'cross-origin-opener-policy', 'cross-origin-embedder-policy',
  'cross-origin-resource-policy', 'permissions-policy', 'clear-site-data', 'origin-agent-cluster']);
const PASS_REQ = ['accept', 'accept-language', 'range', 'content-type', 'if-none-match', 'if-modified-since', 'cache-control'];

async function proxy(req, res, target) {
  let url;
  try { url = new URL(fixScheme(target)); } catch { return errorPage(res, 400, 'That address doesn\'t look right', 'Check the web address and try again.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return errorPage(res, 400, 'Not supported', 'Only http and https pages can be opened.');
  if (!(await hostAllowed(url.hostname))) return errorPage(res, 403, 'Can\'t open this address', 'This server only opens public websites, not local or private network addresses.');

  const headers = { 'user-agent': req.headers['user-agent'] || 'Mozilla/5.0', 'accept-encoding': 'gzip, deflate, br' };
  for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h];
  const ref = realFromReferer(req);
  if (ref) headers.referer = ref.href;
  if (req.method !== 'GET' && req.method !== 'HEAD') headers.origin = (ref || url).origin;

  let up;
  try {
    up = await fetch(url, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : Readable.toWeb(req),
      duplex: 'half',
      redirect: 'manual',
      signal: AbortSignal.timeout(25000),
    });
  } catch (e) {
    return errorPage(res, 502, 'Couldn\'t reach this site', `${escHTML(url.hostname)} didn't respond. It may be down, or the address may be wrong.`);
  }

  const out = {};
  up.headers.forEach((v, k) => { if (!DROP_RES.has(k)) out[k] = v; });
  out['access-control-allow-origin'] = '*';
  if (out.location) out.location = prox(out.location, url).replace(/&amp;/g, '&');
  res.statusCode = up.status;

  const type = (up.headers.get('content-type') || '').toLowerCase();
  const len = +(up.headers.get('content-length') || 0);
  const isHTML = type.includes('text/html');
  const isCSS = type.includes('text/css');

  if ((isHTML || isCSS) && req.method !== 'HEAD' && len <= MAX_REWRITE && up.body) {
    const buf = Buffer.from(await up.arrayBuffer());
    const cs = (type.match(/charset=([\w-]+)/) || [])[1] || 'utf-8';
    let text;
    try { text = new TextDecoder(cs).decode(buf); } catch { text = buf.toString('utf8'); }
    const body = isHTML ? rewriteHTML(text, url.href) : rewriteCSS(text, url.href);
    out['content-type'] = (isHTML ? 'text/html' : 'text/css') + '; charset=utf-8';
    if (isHTML) out['cache-control'] = 'no-store';
    return compress(req, res, out, Buffer.from(body));
  }

  res.writeHead(up.status, out);
  if (!up.body || req.method === 'HEAD') return res.end();
  Readable.fromWeb(up.body).on('error', () => res.destroy()).pipe(res);
}

/* ---------- rate limit (keeps an open proxy from being overloaded) ---------- */
const RATE = +process.env.RATE_LIMIT || 900;          // proxied requests per visitor per minute
const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();
function limited(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  const n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  return n > RATE;
}

/* ---------- server ---------- */
const server = http.createServer(async (req, res) => {
  try {
    const u = req.url;
    if (u.startsWith('/p/')) {
      if (limited(req)) return send(res, 429, 'Too many requests — wait a minute and try again.', 'text/plain; charset=utf-8', { 'retry-after': '60' });
      if (KEY) {
        if (!u.startsWith(PREFIX)) return errorPage(res, 403, 'Locked', 'Unlock Nimbus with your access key first.');
        return await proxy(req, res, u.slice(PREFIX.length));
      }
      return await proxy(req, res, u.slice(3));
    }
    if (u === '/nimbus-proxy/status') {
      return send(res, 200, JSON.stringify(unlocked(req) ? { ok: true, prefix: PREFIX } : { ok: false, locked: true }), 'application/json');
    }
    if (u === '/nimbus-proxy/unlock' && req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 2000) req.destroy(); });
      req.on('end', () => {
        let k = '';
        try { k = JSON.parse(body).key || ''; } catch {}
        const ok = KEY && crypto.timingSafeEqual(crypto.createHash('sha256').update(String(k)).digest(), crypto.createHash('sha256').update(KEY).digest());
        if (!ok) return send(res, 401, JSON.stringify({ ok: false }), 'application/json');
        const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
        send(res, 200, JSON.stringify({ ok: true, prefix: PREFIX }), 'application/json',
          { 'set-cookie': `nimbus_key=${TOKEN}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${secure}` });
      });
      return;
    }
    if (u === '/' || u === '/index.html' || u.startsWith('/?') || u.startsWith('/index.html?')) {
      loadPage();
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', vary: 'Accept-Encoding', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
      return res.end(gz ? pageGz : page);
    }
    if (u === '/favicon.ico') return send(res, 204, '');
    // A proxied page asked for "/something" — send it to the site it came from.
    const ref = realFromReferer(req);
    if (ref) {
      res.writeHead(307, { location: PREFIX + new URL(u, ref.origin).href, 'cache-control': 'no-store' });
      return res.end();
    }
    errorPage(res, 404, 'Not found', 'Nothing lives at this address.');
  } catch (e) {
    if (!res.headersSent) errorPage(res, 500, 'Something went wrong', 'Try again in a moment.');
    else res.destroy();
  }
});
server.keepAliveTimeout = 65000;
server.listen(PORT, () => {
  console.log(`Nimbus OS is running at http://localhost:${PORT}`);
  if (KEY) console.log('Access key is ON — the Browser app will ask for it once per device.');
});
