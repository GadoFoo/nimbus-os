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
const https = require('https');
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
// The Nimbus OS desktop. Opened from Nimbus Math (index.html) by typing "redirect".
const DESKTOP_FILE = path.join(__dirname, 'desktop.html');
const pages = new Map(); // file -> { mtime, raw, gz, etag }
function getPage(file) {
  const st = fs.statSync(file); let p = pages.get(file);
  if (!p || p.mtime !== st.mtimeMs) {
    const raw = fs.readFileSync(file);
    p = { mtime: st.mtimeMs, raw, gz: zlib.gzipSync(raw, { level: 9 }), etag: '"' + st.size.toString(36) + '-' + Math.round(st.mtimeMs).toString(36) + '"' };
    pages.set(file, p);
  }
  return p;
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
// One cached DNS lookup per host, used both to check the address and to connect,
// so a site can't swap in a private address between the check and the request.
const dnsCache = new Map();
async function resolveHost(host) {
  const hit = dnsCache.get(host);
  if (hit && hit.t > Date.now()) return hit.r;
  let r = null;
  try { const a = await dns.lookup(host, { all: true }); if (a.length && a.every(x => !privateIP(x.address))) r = a; } catch {}
  if (dnsCache.size > 5000) dnsCache.clear();
  dnsCache.set(host, { r, t: Date.now() + (r ? 300000 : 30000) });
  return r;
}
async function hostAllowed(host) {
  if (net.isIP(host)) return !privateIP(host);
  if (/^localhost$|\.local$|\.internal$/i.test(host)) return false;
  return !!(await resolveHost(host));
}
function safeLookup(host, opts, cb) {
  if (typeof opts === 'function') { cb = opts; opts = {}; }
  resolveHost(host).then(r => {
    if (!r) return cb(Object.assign(new Error('blocked address'), { code: 'ENOTFOUND' }));
    if (opts.all) return cb(null, r);
    const a = (opts.family && r.find(x => x.family === opts.family)) || r[0];
    cb(null, a.address, a.family);
  }, cb);
}
// Reuse connections to sites instead of opening a new one for every file.
const agentOpts = { keepAlive: true, keepAliveMsecs: 15000, maxSockets: 128, maxFreeSockets: 32, scheduling: 'lifo', lookup: safeLookup };
const AGENTS = { 'http:': new http.Agent(agentOpts), 'https:': new https.Agent(agentOpts) };

/* ---------- memory cache for images, scripts, styles and fonts ---------- */
const CACHE_MAX = (+process.env.CACHE_MB || 64) * 1048576, ITEM_MAX = 3 * 1048576;
const cache = new Map(); let cacheSize = 0;
function cacheGet(k) {
  const e = cache.get(k);
  if (!e) return null;
  cache.delete(k);
  if (e.exp < Date.now()) { cacheSize -= e.body.length; return null; }
  cache.set(k, e); return e;
}
function cachePut(k, e) {
  if (!e.body.length || e.body.length > ITEM_MAX) return;
  const old = cache.get(k);
  if (old) { cacheSize -= old.body.length; cache.delete(k); }
  cache.set(k, e); cacheSize += e.body.length;
  while (cacheSize > CACHE_MAX) { const [fk, fe] = cache.entries().next().value; cache.delete(fk); cacheSize -= fe.body.length; }
}
function freshFor(h) {
  const cc = String(h['cache-control'] || '').toLowerCase();
  if (/no-store|no-cache|private/.test(cc) || /\*|cookie/i.test(h.vary || '')) return 0;
  const m = cc.match(/(?:^|[\s,])(?:s-maxage|max-age)=(\d+)/);
  if (m) return Math.min(+m[1], 3600) * 1000;
  if (h.expires) { const t = Date.parse(h.expires) - Date.now(); return t > 0 ? Math.min(t, 3600000) : 0; }
  return h['last-modified'] || h.etag ? 300000 : 0;
}

/* ---------- URL rewriting ---------- */
// Proxy addresses are written "/p/https:/site/..." (one slash after the scheme): paths containing
// "//" are not routed reliably by CDNs such as Cloudflare, which merge or refuse empty segments.
// fixScheme() below turns them back into normal URLs, and the old "//" form is still accepted.
const slim = href => href.replace(/^(https?):\/\//i, '$1:/');
const SKIP = /^(data:|blob:|javascript:|mailto:|tel:|about:|#)/i;
function prox(u, base) {
  if (u == null) return u;
  const t = u.trim();
  if (!t || SKIP.test(t) || t.startsWith(PREFIX)) return u;
  let a;
  try { a = new URL(t.replace(/&amp;/g, '&'), base); } catch { return u; }
  if (a.protocol !== 'http:' && a.protocol !== 'https:') return u;
  return PREFIX + slim(a.href).replace(/&/g, '&amp;');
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
function px(u){try{if(u==null)return u;u=String(u);if(/^(data:|blob:|javascript:|about:|#)/i.test(u)||u.indexOf(P)===0||u.indexOf(location.origin+P)===0)return u;var a=new URL(u,R);if(!/^https?:$/.test(a.protocol))return u;return P+a.href.replace(/^(https?):\\/\\//i,'$1:/')}catch(e){return u}}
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
function cur(){var p=location.pathname+location.search+location.hash;return p.indexOf(P)===0?p.slice(P.length).replace(/^(https?):\\/(?!\\/)/i,'$1://'):R}
function tell(){try{if(parent!==window)parent.postMessage({nimbus:1,url:cur(),title:document.title},'*')}catch(e){}}
document.addEventListener('click',function(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');var n=px(h);if(n!==h)a.setAttribute('href',n);if(a.target&&a.target!=='_self')a.target='_self'},true);
function rl(u){try{var a=new URL(u,location.href).href,o=location.origin+P;return a.indexOf(o)===0?a.slice(o.length).replace(/^(https?):\\/(?!\\/)/i,'$1://'):a}catch(e){return u}}
function fn(u){try{return decodeURIComponent(new URL(rl(u)).pathname.split('/').pop())}catch(e){return ''}}
function sv(u,n){if(!u||parent===window)return;try{if(/^(blob:|data:)/i.test(u))fetch(u).then(function(r){return r.blob()}).then(function(b){parent.postMessage({nimbusSave:1,name:n||'',blob:b},'*')});else parent.postMessage({nimbusDownload:1,url:rl(u),name:n||''},'*')}catch(e){}}
addEventListener('click',function(e){if(e.defaultPrevented)return;var a=e.target&&e.target.closest&&e.target.closest('a[download]');if(!a||!a.href)return;e.preventDefault();sv(a.href,a.getAttribute('download')||fn(a.href))});
try{var ac=HTMLAnchorElement.prototype.click,de=EventTarget.prototype.dispatchEvent;HTMLAnchorElement.prototype.click=function(){if(!this.isConnected&&this.hasAttribute('download')){sv(this.href,this.getAttribute('download')||fn(this.href));return}return ac.apply(this,arguments)};
HTMLAnchorElement.prototype.dispatchEvent=function(ev){if(ev&&ev.type==='click'&&!this.isConnected&&this.hasAttribute('download')){sv(this.href,this.getAttribute('download')||fn(this.href));return true}return de.call(this,ev)}}catch(e){}
var MN=null;function mh(){if(MN){MN.remove();MN=null}}
addEventListener('contextmenu',function(e){if(e.shiftKey||e.defaultPrevented||parent===window)return;var t=e.target;if(!t||!t.closest)return;
var it=[],im=t.closest('img,picture'),md=t.closest('video,audio'),a=t.closest('a[href]');if(im&&im.tagName==='PICTURE')im=im.querySelector('img');
if(im){var s=im.currentSrc||im.src;if(s)it.push(['Save image to Nimbus',function(){sv(s,fn(s))}])}
if(md){var m=md.currentSrc||md.src;if(m&&!/^blob:/i.test(m))it.push(['Save '+(md.tagName==='VIDEO'?'video':'audio')+' to Nimbus',function(){sv(m,fn(m))}])}
if(a&&!/^(javascript:|mailto:|tel:|#)/i.test(a.getAttribute('href')||''))it.push(['Save link to Nimbus',function(){sv(a.href,a.getAttribute('download')||fn(a.href))}]);
if(!it.length)return;e.preventDefault();mh();
var h=document.createElement('div'),sr=h.attachShadow({mode:'closed'});
sr.innerHTML='<style>.m{position:fixed;z-index:2147483647;font:13.5px/1.2 "Segoe UI",system-ui,sans-serif;background:#f2f2f2;color:#111;border:1px solid #ccc;padding:4px 0;min-width:220px;box-shadow:2px 3px 12px rgba(0,0,0,.3);animation:a .1s ease-out;transform-origin:0 0}@keyframes a{from{opacity:0;transform:scale(.95)}}button{display:block;width:100%;text-align:left;padding:8px 26px;border:0;background:none;font:inherit;color:inherit;cursor:pointer}button:hover{background:#dadada}p{margin:4px 0 2px;padding:4px 26px 2px;border-top:1px solid #d6d6d6;color:#777;font-size:11.5px}</style><div class="m" role="menu"></div>';
var mm=sr.querySelector('.m');it.forEach(function(x){var b=document.createElement('button');b.textContent=x[0];b.onclick=function(){mh();x[1]()};mm.appendChild(b)});
var hp=document.createElement('p');hp.textContent='Shift + right-click for the normal menu';mm.appendChild(hp);
document.documentElement.appendChild(h);MN=h;
mm.style.left=Math.max(0,Math.min(e.clientX,innerWidth-mm.offsetWidth-4))+'px';mm.style.top=Math.max(0,Math.min(e.clientY,innerHeight-mm.offsetHeight-4))+'px'});
addEventListener('pointerdown',function(e){if(MN&&e.target!==MN)mh()},true);addEventListener('scroll',mh,true);addEventListener('blur',mh);addEventListener('keydown',function(e){if(e.key==='Escape')mh()},true);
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
const gzipOK = req => /\bgzip\b/.test(req.headers['accept-encoding'] || '');
function compress(req, res, headers, buf, cb) {
  if (gzipOK(req) && buf.length > 1024) {
    zlib.gzip(buf, { level: 4 }, (err, gz) => {
      if (!err) { headers['content-encoding'] = 'gzip'; headers.vary = 'Accept-Encoding'; buf = gz; }
      headers['content-length'] = buf.length; res.writeHead(res.statusCode, headers); res.end(buf);
      if (cb) cb(buf, headers);
    });
  } else { headers['content-length'] = buf.length; res.writeHead(res.statusCode, headers); res.end(buf); if (cb) cb(buf, headers); }
}
// Ask sites only for compression this browser can read, so compressed files pass straight through.
function negotiate(req) {
  const a = String(req.headers['accept-encoding'] || '').toLowerCase();
  return ['gzip', 'deflate', 'br'].filter(e => new RegExp('\\b' + e + '\\b').test(a)).join(', ');
}
function decode(buf, enc) {
  enc = String(enc || '').trim().toLowerCase();
  return new Promise((ok, bad) => {
    const done = (e, b) => e ? bad(e) : ok(b);
    if (enc === 'gzip' || enc === 'x-gzip') zlib.gunzip(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH }, done);
    else if (enc === 'br') zlib.brotliDecompress(buf, done);
    else if (enc === 'deflate') zlib.inflate(buf, (e, b) => e ? zlib.inflateRaw(buf, done) : ok(b));
    else ok(buf);
  });
}
function readAll(stream, limit) {
  return new Promise((ok, bad) => {
    const parts = []; let n = 0;
    stream.on('data', c => { n += c.length; if (n > limit) { stream.destroy(); bad(new Error('too big')); } else parts.push(c); });
    stream.on('end', () => ok(Buffer.concat(parts)));
    stream.on('error', bad);
  });
}
function upstream(url, method, headers, body) {
  return new Promise((ok, bad) => {
    const r = (url.protocol === 'https:' ? https : http).request(url, { method, headers, agent: AGENTS[url.protocol], timeout: 25000 }, ok);
    r.on('timeout', () => r.destroy(new Error('timeout')));
    r.on('error', bad);
    if (body) body.pipe(r); else r.end();
  });
}
// Files that a browser would download instead of showing.
function isDownload(h, type) {
  if (/^\s*attachment/i.test(h['content-disposition'] || '')) return true;
  if (!type) return false;
  return !/^(text\/|image\/|video\/|audio\/|multipart\/|application\/(pdf|json|xml|xhtml\+xml|javascript|ecmascript|ld\+json|rss\+xml|atom\+xml|manifest\+json|x-mpegurl|vnd\.apple\.mpegurl|dash\+xml|x-javascript))/.test(type);
}
function fileName(h, url) {
  const cd = String(h['content-disposition'] || '');
  let n = '';
  const star = cd.match(/filename\*\s*=\s*[\w-]*'[^']*'([^;]+)/i);
  if (star) { try { n = decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch {} }
  if (!n) { const m = cd.match(/filename\s*=\s*("([^"]*)"|[^;]+)/i); if (m) n = (m[2] ?? m[1]).trim(); }
  if (!n) { try { n = decodeURIComponent(url.pathname.split('/').pop()); } catch {} }
  return n.replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').slice(0, 150) || 'download';
}
function downloadStub(real, name) {
  const d = JSON.stringify({ url: real, name }).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Saving to Downloads</title>
<body style="margin:0;font:15px/1.5 system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;color:#333;text-align:center;padding:20px">
<div><svg width="56" height="56" viewBox="0 0 48 48" style="display:block;margin:0 auto 10px"><path d="M4 12a3 3 0 0 1 3-3h12l4 4h18a3 3 0 0 1 3 3v3H4z" fill="#e8a317"/><path d="M4 18h40v20a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3z" fill="#ffc83d"/><path d="M24 22v12M19 29.5l5 5 5-5" fill="none" stroke="#1f5fa8" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
<p>Saving <b id="n"></b> to your Nimbus Downloads…</p></div>
<script>(function(){var d=${d};document.getElementById('n').textContent=d.name;try{parent.postMessage({nimbusDownload:1,stub:1,url:d.url,name:d.name},'*')}catch(e){}
addEventListener('message',function(e){if(e.source===parent&&e.data&&e.data.nimbusCmd==='back')history.back()})})()</script>`;
}
const COMPRESSIBLE = /^(text\/|application\/(javascript|x-javascript|json|ld\+json|xml|manifest\+json|wasm)|image\/svg\+xml)/;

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

  const dest = req.headers['sec-fetch-dest'] || '';
  const nav = dest === 'iframe' || dest === 'document';
  const enc = negotiate(req);
  const cacheable = req.method === 'GET' && !req.headers.range && !nav;
  const key = enc + '|' + url.href;
  if (cacheable) {
    const hit = cacheGet(key);
    if (hit) { res.writeHead(hit.status, { ...hit.headers, 'content-length': hit.body.length, 'x-nimbus-cache': 'hit' }); return res.end(hit.body); }
  }

  const headers = { 'user-agent': req.headers['user-agent'] || 'Mozilla/5.0', 'accept-encoding': enc || 'identity' };
  for (const h of PASS_REQ) if (req.headers[h]) headers[h] = req.headers[h];
  const ref = realFromReferer(req);
  if (ref) headers.referer = ref.href;
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  if (hasBody) {
    headers.origin = (ref || url).origin;
    if (req.headers['content-length']) headers['content-length'] = req.headers['content-length'];
    else headers['transfer-encoding'] = 'chunked';
  }

  let up;
  try { up = await upstream(url, req.method, headers, hasBody ? req : null); }
  catch (e) { return errorPage(res, 502, 'Couldn\'t reach this site', `${escHTML(url.hostname)} didn't respond. It may be down, or the address may be wrong.`); }
  res.on('close', () => { if (!up.complete) up.destroy(); });
  up.on('error', () => res.destroy());

  const h = up.headers, status = up.statusCode;
  const out = {};
  for (const k in h) if (!DROP_RES.has(k)) out[k] = h[k];
  out['access-control-allow-origin'] = '*';
  if (out.location) out.location = proxPlain(String(out.location), url);
  res.statusCode = status;

  const type = String(h['content-type'] || '').toLowerCase();
  const len = +(h['content-length'] || 0);
  const upEnc = String(h['content-encoding'] || '').trim().toLowerCase();
  const isHTML = type.includes('text/html');
  const isCSS = type.includes('text/css');
  const bodyless = req.method === 'HEAD' || status === 204 || status === 304;

  // A link that downloads a file: tell Nimbus to save it in Downloads instead of showing it.
  if (nav && req.method === 'GET' && status === 200 && !isHTML && isDownload(h, type)) {
    up.destroy();
    return send(res, 200, downloadStub(url.href, fileName(h, url)), 'text/html; charset=utf-8');
  }

  if ((isHTML || isCSS) && !bodyless && len <= MAX_REWRITE) {
    let buf;
    try { buf = await decode(await readAll(up, MAX_REWRITE), upEnc); }
    catch { return errorPage(res, 502, 'Couldn\'t load this page', 'The site sent something Nimbus couldn\'t read. Try reloading.'); }
    const cs = (type.match(/charset=([\w-]+)/) || [])[1] || 'utf-8';
    let text;
    try { text = new TextDecoder(cs).decode(buf); } catch { text = buf.toString('utf8'); }
    const body = isHTML ? rewriteHTML(text, url.href) : rewriteCSS(text, url.href);
    out['content-type'] = (isHTML ? 'text/html' : 'text/css') + '; charset=utf-8';
    if (isHTML) out['cache-control'] = 'no-store';
    const ttl = isCSS && cacheable && status === 200 ? freshFor(h) : 0;
    return compress(req, res, out, Buffer.from(body), ttl ? (b, hd) => cachePut(key, { status, headers: { ...hd }, body: b, exp: Date.now() + ttl }) : null);
  }

  // Everything else streams straight through, still compressed if the site compressed it.
  let src = up;
  if (upEnc) { out['content-encoding'] = upEnc; if (len) out['content-length'] = len; }
  else if (!bodyless && gzipOK(req) && COMPRESSIBLE.test(type) && (len === 0 || len > 1024)) {
    src = up.pipe(zlib.createGzip({ level: 4 }));
    out['content-encoding'] = 'gzip'; out.vary = 'Accept-Encoding';
  } else if (len) out['content-length'] = len;
  res.writeHead(status, out);
  if (bodyless) { up.resume(); return res.end(); }

  const ttl = cacheable && status === 200 && len > 0 && len <= ITEM_MAX ? freshFor(h) : 0;
  if (ttl) {
    const parts = [];
    src.on('data', c => parts.push(c));
    src.on('end', () => { const b = Buffer.concat(parts); delete out['content-length']; cachePut(key, { status, headers: out, body: b, exp: Date.now() + ttl }); });
  }
  src.on('error', () => res.destroy());
  src.pipe(res);
}

/* ---------- Advanced mode: Scramjet service-worker proxy + Wisp relay ---------- */
// Scramjet runs in the visitor's browser and sends traffic through a Wisp WebSocket on this
// server. It handles complex apps (Xbox Cloud Gaming, GeForce NOW) that page rewriting can't.
const NM = path.join(__dirname, 'node_modules', '@mercuryworkshop');
const ASSET_DIRS = {
  '/scramjet/': path.join(NM, 'scramjet', 'dist'),
  '/controller/': path.join(NM, 'scramjet-controller', 'dist'),
  '/libcurl/': path.join(NM, 'libcurl-transport', 'dist'),
};
let wisp = null;
try {
  wisp = require('@mercuryworkshop/wisp-js/server').server;
  const wl = require('@mercuryworkshop/wisp-js/server').logging; wl.set_level(wl.WARN);
  Object.assign(wisp.options, { allow_udp_streams: false, allow_private_ips: false, allow_loopback_ips: false, stream_limit_total: 400 });
} catch { wisp = null; }
const ADVANCED = !!wisp && Object.values(ASSET_DIRS).every(d => fs.existsSync(d));
const assetCache = new Map();
const MIME = { '.js': 'application/javascript; charset=utf-8', '.mjs': 'application/javascript; charset=utf-8', '.wasm': 'application/wasm', '.map': 'application/json' };
function serveAsset(req, res, dir, name) {
  if (!/^[\w.-]+$/.test(name) || name.startsWith('.')) return false;
  const file = path.join(dir, name);
  let a = assetCache.get(file);
  if (!a) {
    if (!fs.existsSync(file)) return false;
    const raw = fs.readFileSync(file);
    a = { raw, gz: zlib.gzipSync(raw, { level: 9 }), type: MIME[path.extname(name)] || 'application/octet-stream',
      etag: '"' + require('crypto').createHash('sha1').update(raw).digest('base64url').slice(0, 16) + '"' };
    assetCache.set(file, a);
  }
  // no-cache + ETag: browsers keep their copy but check it's current, so updates reach everyone at once.
  if (req.headers['if-none-match'] === a.etag) { res.writeHead(304, { etag: a.etag, 'cache-control': 'no-cache' }); return res.end(), true; }
  const gz = gzipOK(req);
  res.writeHead(200, { 'content-type': a.type, 'cache-control': 'no-cache', etag: a.etag, vary: 'Accept-Encoding',
    'content-length': (gz ? a.gz : a.raw).length, ...(gz ? { 'content-encoding': 'gzip' } : {}) });
  res.end(req.method === 'HEAD' ? undefined : gz ? a.gz : a.raw);
  return true;
}
const SW_JS = require('./lib/sw-source.js');
const wispOpen = new Map();
const WISP_PER_IP = +process.env.WISP_PER_IP || 12;
// When the site is served through Cloudflare Pages, every request reaches Render from Cloudflare's
// network. The Pages Function passes the visitor's real address in x-nimbus-client-ip, signed with
// the shared EDGE_SECRET, so the per-visitor limits below keep working. Without EDGE_SECRET set,
// nothing changes from before.
const EDGE_SECRET = process.env.EDGE_SECRET || '';
const EDGE_HASH = EDGE_SECRET ? crypto.createHash('sha256').update(EDGE_SECRET).digest() : null;
function fromEdge(req) {
  const s = req.headers['x-nimbus-edge'];
  return !!(EDGE_HASH && typeof s === 'string' && crypto.timingSafeEqual(crypto.createHash('sha256').update(s).digest(), EDGE_HASH));
}
function clientIP(req) {
  if (req.headers['x-nimbus-client-ip'] && fromEdge(req)) return String(req.headers['x-nimbus-client-ip']).trim();
  return String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

/* ---------- rate limit (keeps an open proxy from being overloaded) ---------- */
const RATE = +process.env.RATE_LIMIT || 900;          // proxied requests per visitor per minute
const hits = new Map();
setInterval(() => hits.clear(), 60000).unref();
function limited(req) {
  const ip = clientIP(req);
  const n = (hits.get(ip) || 0) + 1;
  hits.set(ip, n);
  return n > RATE;
}


/* ---------- bundled browser-game assets ---------- */
const PUBLIC_DIR = path.join(__dirname, 'public');
const STATIC_TYPES = {
  '.html':'text/html; charset=utf-8','.htm':'text/html; charset=utf-8',
  '.js':'application/javascript; charset=utf-8','.mjs':'application/javascript; charset=utf-8',
  '.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8',
  '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp',
  '.gif':'image/gif','.svg':'image/svg+xml','.ico':'image/x-icon',
  '.wasm':'application/wasm','.mp3':'audio/mpeg','.ogg':'audio/ogg','.wav':'audio/wav',
  '.mp4':'video/mp4','.webm':'video/webm','.woff':'font/woff','.woff2':'font/woff2',
  '.ttf':'font/ttf','.data':'application/octet-stream','.bin':'application/octet-stream',
  '.unityweb':'application/octet-stream','.xml':'application/xml','.txt':'text/plain; charset=utf-8',
  '.webmanifest':'application/manifest+json; charset=utf-8'
};
// Site icons and the web app manifest, served from public/ at the site root.
const ROOT_FILES = new Set(['/favicon.ico', '/favicon.svg', '/apple-touch-icon.png', '/math-icon.ico', '/math-icon.svg', '/math-icon-180.png',
  '/math-icon-192.png', '/math-icon-512.png', '/site.webmanifest']);
function servePublic(req, res) {
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); } catch { return false; }

  // Keep the catalog URLs stable while serving the game collections from their
  // actual repository folders. Render runs server.js from the repository root.
  const roots = [
    ['/arcade/truffled/', path.join(__dirname, 'Nimbus-Truffled-Games', 'public', 'arcade', 'truffled')],
    ['/arcade/truffled-covers/', path.join(__dirname, 'Nimbus-Truffled-Games', 'public', 'arcade', 'truffled-covers')],
    ['/arcade/ckv-covers/', path.join(__dirname, 'Nimbus-CKV-games', 'ckv-main', 'covers')],
    ['/arcade/ckv/', path.join(__dirname, 'Nimbus-CKV-games', 'ckv-main', 'ckv')],
    ['/arcade/', path.join(PUBLIC_DIR, 'arcade')],
    // New Tab page: Nimbus Math (public/ntp/math.js).
    ['/ntp/', path.join(PUBLIC_DIR, 'ntp')],
    ['/social/', path.join(PUBLIC_DIR, 'social')],
    ['/movies/', path.join(PUBLIC_DIR, 'movies')],
    ['/movies-api/', path.join(PUBLIC_DIR, 'movies-api')],
    // Ruffle (Flash emulator, npm @ruffle-rs/ruffle): Truffled's Flash games load it from this path.
    ['/seraph/storage/ruffle/', path.join(__dirname, 'node_modules', '@ruffle-rs', 'ruffle')]
  ];
  // Older catalog aliases are retained for compatibility.
  if (pathname.startsWith('/truffled/')) pathname = '/arcade/truffled/' + pathname.slice('/truffled/'.length);
  else if (pathname.startsWith('/covers/')) pathname = '/arcade/truffled-covers/' + pathname.slice('/covers/'.length);

  let file = null;
  if (ROOT_FILES.has(pathname) && fs.existsSync(path.join(PUBLIC_DIR, pathname.slice(1)))) file = path.join(PUBLIC_DIR, pathname.slice(1));
  for (const [prefix, root] of file ? [] : roots) {
    if (!pathname.startsWith(prefix)) continue;
    const relative = pathname.slice(prefix.length);
    const candidate = path.resolve(root, relative);
    if (candidate !== root && !candidate.startsWith(root + path.sep)) return false;
    try { if (fs.statSync(candidate).isFile()) { file = candidate; break; } } catch {}
  }
  if (!file) return false;

  const st = fs.statSync(file);
  const type = STATIC_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const headers = { 'content-type': type, 'x-content-type-options': 'nosniff', 'accept-ranges': 'bytes',
    'cache-control': /\.(html?|json)$/i.test(file) || pathname.startsWith('/ntp/') || pathname.startsWith('/social/') || pathname.startsWith('/movies') ? 'no-cache'
      : ROOT_FILES.has(pathname) ? 'public, max-age=86400' : 'public, max-age=604800, immutable' };
  const range = req.headers.range;
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (m) {
      let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
      let end = m[2] && m[1] ? Number(m[2]) : st.size - 1;
      if (start <= end && start < st.size) {
        end = Math.min(end, st.size - 1);
        headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
        headers['content-length'] = end - start + 1;
        res.writeHead(206, headers);
        if (req.method === 'HEAD') return res.end(), true;
        fs.createReadStream(file, { start, end }).pipe(res);
        return true;
      }
      res.writeHead(416, { 'content-range': `bytes */${st.size}` }); res.end(); return true;
    }
  }
  headers['content-length'] = st.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end(), true;
  fs.createReadStream(file).pipe(res);
  return true;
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
      return send(res, 200, JSON.stringify(unlocked(req) ? { ok: true, prefix: PREFIX, advanced: ADVANCED } : { ok: false, locked: true }), 'application/json');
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
    const pq = u.split('?')[0];
    const pageFile = pq === '/' || pq === '/index.html' ? INDEX_FILE : pq === '/desktop' || pq === '/desktop.html' ? DESKTOP_FILE : null;
    if (pageFile) {
      const p = getPage(pageFile);
      if (req.headers['if-none-match'] === p.etag) { res.writeHead(304, { etag: p.etag, 'cache-control': 'no-cache' }); return res.end(); }
      const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', etag: p.etag, vary: 'Accept-Encoding', ...(gz ? { 'content-encoding': 'gzip' } : {}) });
      return res.end(gz ? p.gz : p.raw);
    }
    if (servePublic(req, res)) return;
    if (ADVANCED) {
      if (u === '/sw.js') return send(res, 200, SW_JS, 'application/javascript; charset=utf-8', { 'cache-control': 'no-cache' });
      const q = u.split('?')[0];
      for (const pre in ASSET_DIRS) if (q.startsWith(pre) && serveAsset(req, res, ASSET_DIRS[pre], q.slice(pre.length))) return;
    }
    // A proxied page asked for "/something" — send it to the site it came from.
    const ref = realFromReferer(req);
    if (ref) {
      res.writeHead(307, { location: PREFIX + slim(new URL(u, ref.origin).href), 'cache-control': 'no-store' });
      return res.end();
    }
    errorPage(res, 404, 'Not found', 'Nothing lives at this address.');
  } catch (e) {
    if (!res.headersSent) errorPage(res, 500, 'Something went wrong', 'Try again in a moment.');
    else res.destroy();
  }
});
server.on('upgrade', (req, socket, head) => {
  if (!ADVANCED || !req.url.startsWith('/wisp/') || !unlocked(req)) return socket.destroy();
  const ip = clientIP(req), n = wispOpen.get(ip) || 0;
  if (n >= WISP_PER_IP) return socket.destroy();
  wispOpen.set(ip, n + 1);
  socket.once('close', () => { const m = (wispOpen.get(ip) || 1) - 1; if (m > 0) wispOpen.set(ip, m); else wispOpen.delete(ip); });
  try { wisp.routeRequest(req, socket, head); } catch { socket.destroy(); }
});
server.keepAliveTimeout = 65000;
server.listen(PORT, () => {
  console.log(`Nimbus OS is running at http://localhost:${PORT}`);
  console.log(ADVANCED ? 'Advanced mode (Scramjet) is ready.' : 'Advanced mode is off — run "npm install" to enable it.');
  if (KEY) console.log('Access key is ON — the Browser app will ask for it once per device.');
});
