/*
 * Nimbus Social client: Nimbus Accounts, the Reviews panel every window gets, and the shared core that
 * Nimbus Chat (chat.js) and Nimbus Multiplayer (mp.js) use. Loaded by desktop.html on demand; nothing here
 * runs for people who never open these apps or sign in.
 *
 * Talks to the nimbus-social Worker at /api/social (same origin). The session cookie is HttpOnly; this file only
 * keeps a "signed in as" hint in localStorage so the desktop knows whether to start the live connection.
 */
const V = '1';   // bump with chat.js / mp.js changes (cache key for the lazy imports below)
const API = '/api/social';
const HINT = 'nimbus.social.user';

export function init(host) {
  const { esc, toast, openApp } = host;
  injectCSS();

  /* ---------------- API ---------------- */
  class ApiError extends Error { constructor(m, code, status, field) { super(m); this.code = code; this.status = status; this.field = field; } }
  async function api(method, path, body, opts = {}) {
    const headers = { 'x-nimbus': '1' };
    let payload;
    if (opts.raw) { payload = opts.raw; headers['content-type'] = opts.type || 'application/octet-stream'; }
    else if (body !== undefined) { payload = JSON.stringify(body); headers['content-type'] = 'application/json'; }
    let r;
    try { r = await fetch(API + path, { method, headers, body: payload, credentials: 'same-origin' }); }
    catch { throw new ApiError('Can’t reach the Nimbus server. Check your connection and try again.', 'offline', 0); }
    let data = null;
    if ((r.headers.get('content-type') || '').includes('json')) data = await r.json().catch(() => null);
    if (!data) throw new ApiError(r.status === 404 || r.status === 503 ? 'Nimbus accounts aren’t available on this server.' : 'The Nimbus server sent an unexpected answer. Try again.', 'unavailable', r.status);
    if (!r.ok || data.ok === false) {
      if (r.status === 401 && data.error === 'signed_out' && core.me) setMe(null);
      throw new ApiError(data.message || 'Something went wrong.', data.error, r.status, data.field);
    }
    return data;
  }

  /* ---------------- signed-in state ---------------- */
  const listeners = new Set();
  const core = {
    host, api, esc, me: null, ready: null, V,
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    emit(ev) { for (const fn of [...listeners]) try { fn(ev); } catch (e) { console.error(e); } },
    avatar, timeAgo, clock, dayLabel, stars, btnBusy, formError, signedOutView, modal, menu, unread: 0,
  };
  function setMe(u) {
    const was = core.me && core.me.id;
    core.me = u;
    try { u ? localStorage.setItem(HINT, JSON.stringify({ id: u.id, username: u.username })) : localStorage.removeItem(HINT); } catch {}
    host.setUser && host.setUser(u ? { name: u.displayName, avatar: avatar(u, 46) } : null);
    if (!u) { hubStop(); core.unread = 0; host.setBadge && host.setBadge('chat', 0); }
    else if (was !== u.id) { hubStart(); refreshUnread(); }
    core.emit({ t: 'me', user: u });
  }
  core.setMe = setMe;
  core.ready = api('GET', '/me').then(d => setMe(d.user), e => { core.unavailable = e.code === 'unavailable' || e.code === 'social_unavailable' ? e.message : null; setMe(null); });

  /* ---------------- live hub (chat + notifications) ---------------- */
  let ws = null, wsTimer = 0, retry = 0, pingT = 0, hbT = 0;
  function hubStart() {
    if (ws || !core.me) return;
    clearTimeout(wsTimer);
    const sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + API + '/hub');
    ws = sock;
    sock.onopen = () => {
      retry = 0; core.connected = true; core.emit({ t: 'connection', up: true });
      pingT = setInterval(() => { try { sock.send('{"t":"ping"}'); } catch {} }, 40000);
      hbT = setInterval(() => { try { sock.send('{"t":"hb"}'); } catch {} }, 240000);
      refreshUnread();
    };
    sock.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } if (m.t === 'pong') return; onHub(m); };
    sock.onclose = e => {
      clearInterval(pingT); clearInterval(hbT);
      if (ws === sock) ws = null;
      core.connected = false; core.emit({ t: 'connection', up: false });
      if (e.code === 4001) { core.ready = api('GET', '/me').then(d => setMe(d.user), () => setMe(null)); return; }   // signed out elsewhere
      if (core.me) wsTimer = setTimeout(hubStart, Math.min(30000, 1000 * 2 ** retry++) + Math.random() * 500);
    };
  }
  function hubStop() { clearTimeout(wsTimer); if (ws) { const s = ws; ws = null; try { s.close(1000); } catch {} } }
  addEventListener('online', () => { if (core.me && !ws) { retry = 0; hubStart(); } });

  function onHub(m) {
    core.emit(m);
    if (m.t === 'msg' && m.from) {
      const chatOpen = host.W.some(w => w.id === 'chat' && !w.min) && core.chatFocus === m.message.conv && document.hasFocus();
      if (!chatOpen) {
        core.unread++; host.setBadge && host.setBadge('chat', core.unread);
        const invite = m.message.kind === 'invite';
        toast(invite ? `${m.from.displayName} invited you to play` : `Message from ${m.from.displayName}`,
          invite ? `${m.message.body?.name || 'A game'}: click to join.` : previewText(m.message.body),
          avatar(m.from, 40), () => invite && m.message.body?.code ? openApp('mp', { join: m.message.body.code }) : openApp('chat', { with: m.from.username }));
      }
    }
    if (m.t === 'read' || m.t === 'cleared') refreshUnread();
  }
  let unreadT = 0;
  function refreshUnread() {
    clearTimeout(unreadT);
    unreadT = setTimeout(() => {
      if (!core.me) return;
      api('GET', '/chat/convs').then(d => {
        core.unread = d.convs.reduce((a, c) => a + c.unread, 0);
        host.setBadge && host.setBadge('chat', core.unread);
        core.emit({ t: 'convs', convs: d.convs });
      }).catch(() => {});
    }, 150);
  }
  core.refreshUnread = refreshUnread;

  /* ---------------- apps ---------------- */
  const lazy = {};
  const load = name => lazy[name] || (lazy[name] = import(new URL(`./${name}.js?v=${V}`, import.meta.url).href).catch(e => { lazy[name] = null; throw e; }));
  const mount = (name, fn) => (body, win, arg) => {
    body.innerHTML = `<div class="sx-center sx-dim">Loading…</div>`;
    load(name).then(m => m[fn](core, body, win, arg)).catch(() => { body.innerHTML = `<div class="sx-center"><div><b>Couldn’t load ${esc(win.A.n)}</b><p class="sx-dim">Check your connection, then close and reopen it.</p></div></div>`; });
  };

  return {
    core,
    accounts: (body, win, arg) => accountsApp(core, body, win, arg),
    chat: mount('chat', 'chatApp'),
    multiplayer: mount('mp', 'multiplayerApp'),
    reviews: win => reviewsPanel(core, win),
  };
}

/* =============================== shared UI helpers =============================== */
const GLYPHS = {
  star: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" fill="#fff"/>',
  bolt: '<path d="M13.5 2.5L5.5 13.5h5l-1 8 8-11h-5z" fill="#fff"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.6 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" fill="#fff"/>',
  leaf: '<path d="M5 19c0-8 5-13.5 14-14-.4 9-6 14-14 14zm0 0l7-7" fill="#fff" stroke="#fff" stroke-width="1.2" stroke-linecap="round"/>',
  moon: '<path d="M15.5 3.5a8.5 8.5 0 1 0 5 13.5 7 7 0 0 1-5-13.5z" fill="#fff"/>',
  planet: '<circle cx="12" cy="12" r="5.5" fill="#fff"/><ellipse cx="12" cy="12" rx="10" ry="3.2" fill="none" stroke="#fff" stroke-width="1.6" transform="rotate(-20 12 12)"/>',
  music: '<path d="M9 17.5V6l10-2v11.5" fill="none" stroke="#fff" stroke-width="2"/><circle cx="7" cy="17.5" r="2.5" fill="#fff"/><circle cx="17" cy="15.5" r="2.5" fill="#fff"/>',
  pi: '<path d="M5 7h14M9 7v11M15 7v9.5a1.5 1.5 0 0 0 2.5 1" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/>',
};
export const GLYPH_NAMES = ['initials', ...Object.keys(GLYPHS)];
function initialsOf(s) { return String(s || '?').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toUpperCase() || '?'; }
// Avatar markup for a public user object. Never trusts user text: names are escaped, picture URLs are our own API paths.
function avatar(u, size = 36, extra = '') {
  const a = (u && u.avatar) || {}, h = Number.isInteger(a.h) ? a.h : 250, s = size;
  const dot = extra === 'online' ? `<i class="sx-dot on"></i>` : extra === 'offline' ? `<i class="sx-dot"></i>` : '';
  if (a.img && /^\/api\/social\/avatar\/\d+\?v=\d+$/.test(a.img)) return `<span class="sx-av" style="width:${s}px;height:${s}px"><img src="${a.img}" alt="" loading="lazy">${dot}</span>`;
  const inner = a.g && GLYPHS[a.g] ? `<svg viewBox="0 0 24 24" width="${Math.round(s * .55)}" height="${Math.round(s * .55)}">${GLYPHS[a.g]}</svg>`
    : `<b style="font-size:${Math.round(s * .38)}px">${escHTML(initialsOf(u && (u.displayName || u.username)))}</b>`;
  return `<span class="sx-av" style="width:${s}px;height:${s}px;background:linear-gradient(135deg,hsl(${h} 70% 52%),hsl(${(h + 40) % 360} 75% 42%))">${inner}${dot}</span>`;
}
const escHTML = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
function timeAgo(t) {
  const d = Date.now() / 1000 - t;
  if (d < 60) return 'just now';
  if (d < 3600) return Math.floor(d / 60) + ' min ago';
  if (d < 86400) return Math.floor(d / 3600) + ' h ago';
  if (d < 7 * 86400) return Math.floor(d / 86400) + ' d ago';
  return new Date(t * 1000).toLocaleDateString([], { month: 'short', day: 'numeric', year: d > 300 * 86400 ? 'numeric' : undefined });
}
const clock = t => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function dayLabel(t) {
  const d = new Date(t * 1000), today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : d.toLocaleDateString([], { weekday: diff < 7 ? 'long' : undefined, month: 'long', day: 'numeric' });
}
function stars(n, size = 14) {
  let out = '';
  for (let i = 1; i <= 5; i++) {
    const fill = n >= i ? 1 : n > i - 1 ? n - (i - 1) : 0, id = 'g' + Math.random().toString(36).slice(2, 8);
    out += `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><defs><linearGradient id="${id}"><stop offset="${fill * 100}%" stop-color="#fbbf24"/><stop offset="${fill * 100}%" stop-color="rgba(255,255,255,.18)"/></linearGradient></defs><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z" fill="url(#${id})"/></svg>`;
  }
  return `<span class="sx-stars" role="img" aria-label="${Math.round(n * 10) / 10} out of 5 stars">${out}</span>`;
}
function previewText(body) { return typeof body === 'string' ? body.replace(/[*`~_]/g, '').slice(0, 90) : 'Sent an invite'; }
async function btnBusy(btn, fn) {
  if (btn.disabled) return;
  const label = btn.innerHTML; btn.disabled = true; btn.classList.add('busy');
  try { return await fn(); } finally { btn.disabled = false; btn.classList.remove('busy'); btn.innerHTML = label; }
}
function formError(form, e) {
  form.querySelectorAll('.sx-ferr').forEach(x => x.remove());
  form.querySelectorAll('.bad').forEach(x => x.classList.remove('bad'));
  const field = e.field && form.querySelector(`[name="${e.field}"]`);
  const box = document.createElement('div'); box.className = 'sx-ferr'; box.setAttribute('role', 'alert'); box.textContent = e.message;
  if (field) { field.classList.add('bad'); field.closest('label, .sx-field')?.after(box); field.focus(); }
  else form.querySelector('.sx-actions')?.before(box) || form.append(box);
}
function signedOutView(core, body, what) {
  const { esc } = core;
  body.innerHTML = `<div class="sx-center"><div class="sx-gate">
    <div class="sx-gate-ic">${core.host.I.accounts}</div>
    <h2>Sign in to use ${esc(what)}</h2>
    <p>${core.unavailable ? esc(core.unavailable) : 'Nimbus accounts are optional. Everything else in Nimbus OS works without one.'}</p>
    ${core.unavailable ? '' : '<button class="btn pri" data-open-accounts>Sign in or create an account</button>'}
  </div></div>`;
  body.querySelector('[data-open-accounts]')?.addEventListener('click', () => core.host.openApp('accounts'));
}
// Small in-window dialog. Resolves with the clicked button's value (or null).
function modal(win, html, { wide } = {}) {
  return new Promise(res => {
    const el = document.createElement('div'); el.className = 'sx-modal';
    el.innerHTML = `<div class="sx-sheet${wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
    win.el.append(el);
    const done = v => { el.classList.add('out'); setTimeout(() => el.remove(), 140); res(v); };
    el.addEventListener('click', e => { if (e.target === el) done(null); const b = e.target.closest('[data-v]'); if (b && !b.disabled && !(b.type === 'submit' && b.closest('form'))) done(b.dataset.v); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } });
    el.querySelector('form')?.addEventListener('submit', e => { e.preventDefault(); done(Object.fromEntries(new FormData(e.target))); });
    setTimeout(() => (el.querySelector('[autofocus]') || el.querySelector('button, input, textarea'))?.focus(), 30);
  });
}
// Popup menu anchored to a button. items: [{label, value, danger}]
function menu(anchor, items) {
  return new Promise(res => {
    document.querySelectorAll('.sx-menu').forEach(m => m.remove());
    const m = document.createElement('div'); m.className = 'sx-menu'; m.setAttribute('role', 'menu');
    m.innerHTML = items.map(i => i ? `<button role="menuitem" data-v="${escHTML(i.value)}"${i.danger ? ' class="danger"' : ''}>${escHTML(i.label)}</button>` : '<hr>').join('');
    document.body.append(m);
    const r = anchor.getBoundingClientRect();
    m.style.top = Math.min(innerHeight - m.offsetHeight - 8, r.bottom + 4) + 'px';
    m.style.left = Math.max(8, Math.min(innerWidth - m.offsetWidth - 8, r.right - m.offsetWidth)) + 'px';
    const close = v => { m.remove(); removeEventListener('pointerdown', away, true); res(v); };
    const away = e => { if (!m.contains(e.target)) close(null); };
    setTimeout(() => addEventListener('pointerdown', away, true));
    m.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) close(b.dataset.v); });
    m.addEventListener('keydown', e => { if (e.key === 'Escape') close(null); });
    m.querySelector('button')?.focus();
  });
}
export const REPORT_REASONS = [['spam', 'Spam'], ['harassment', 'Harassment or bullying'], ['hate', 'Hate or slurs'], ['inappropriate', 'Inappropriate content'], ['impersonation', 'Pretending to be someone else'], ['other', 'Something else']];
export function reportDialog(core, win, what) {
  return modal(win, `<form><h3>Report ${core.esc(what)}</h3><p class="sx-dim">Reports go to the Nimbus moderators. The person won’t know who reported them.</p>
    <div class="sx-radios">${REPORT_REASONS.map(([v, l], i) => `<label><input type="radio" name="reason" value="${v}"${i ? '' : ' checked'}> ${l}</label>`).join('')}</div>
    <label class="sx-field"><span>Details (optional)</span><textarea name="note" maxlength="500" rows="3" placeholder="What happened?"></textarea></label>
    <div class="sx-actions"><button type="button" class="btn" data-v="">Cancel</button><button class="btn pri" type="submit">Send report</button></div></form>`);
}

/* =============================== Nimbus Accounts =============================== */
function accountsApp(core, body, win) {
  const { esc, api } = core;
  body.classList.add('sx-app');
  let view = 'profile';
  const off = core.on(ev => { if (ev.t === 'me') render(); });
  win.cl.push(off);
  core.ready.then(render);
  body.innerHTML = `<div class="sx-center sx-dim">Loading…</div>`;

  function render() {
    if (core.unavailable && !core.me) { body.innerHTML = `<div class="sx-center"><div class="sx-gate"><div class="sx-gate-ic">${core.host.I.accounts}</div><h2>Accounts aren’t available here</h2><p>${esc(core.unavailable)}</p></div></div>`; return; }
    if (!core.me) return renderAuth('signin');
    renderSignedIn();
  }

  /* ---- sign in / create account ---- */
  function renderAuth(mode) {
    win.title('Nimbus Accounts');
    body.innerHTML = `<div class="sx-auth">
      <aside class="sx-auth-art">
        <div class="sx-auth-logo">${core.host.I.accounts}</div>
        <h2>One account for Nimbus OS</h2>
        <ul>
          <li>${tick()}<span>Chat with friends in <b>Nimbus Chat</b></span></li>
          <li>${tick()}<span>Play chess, Connect Four, Color Clash and blackjack in <b>Nimbus Multiplayer</b></span></li>
          <li>${tick()}<span>Rate and review any app</span></li>
        </ul>
        <p>Optional. Games, Nimbus Math and everything else work without an account.</p>
      </aside>
      <section class="sx-auth-form">
        <div class="sx-seg" role="tablist"><button role="tab" data-mode="signin" aria-selected="${mode === 'signin'}">Sign in</button><button role="tab" data-mode="signup" aria-selected="${mode === 'signup'}">Create account</button></div>
        ${mode === 'signin' ? `<form class="sx-form" data-f="signin" novalidate>
          <label class="sx-field"><span>Username</span><input name="username" autocomplete="username" autocapitalize="off" spellcheck="false" required maxlength="20"></label>
          <label class="sx-field"><span>Password</span><input name="password" type="password" autocomplete="current-password" required maxlength="128"></label>
          <label class="sx-check"><input type="checkbox" name="remember" checked> Keep me signed in on this device</label>
          <div class="sx-actions"><button class="btn pri sx-wide" type="submit">Sign in</button></div>
        </form>` : `<form class="sx-form" data-f="signup" novalidate>
          <label class="sx-field"><span>Username</span><input name="username" autocomplete="username" autocapitalize="off" spellcheck="false" required maxlength="20" placeholder="letters, numbers, _"></label>
          <div class="sx-hint" data-uname>3–20 letters, numbers or underscores. This can’t be changed later.</div>
          <label class="sx-field"><span>Display name</span><input name="displayName" autocomplete="nickname" maxlength="32" placeholder="How your name appears (optional)"></label>
          <label class="sx-field"><span>Password</span><input name="password" type="password" autocomplete="new-password" required maxlength="128"></label>
          <div class="sx-meter"><i></i></div>
          <label class="sx-field"><span>Confirm password</span><input name="confirm" type="password" autocomplete="new-password" required maxlength="128"></label>
          <label class="sx-check"><input type="checkbox" name="remember" checked> Keep me signed in on this device</label>
          <p class="sx-fine">Be kind. Accounts that harass others or post slurs are muted or removed. Don’t use your real full name or share personal details.</p>
          <div class="sx-actions"><button class="btn pri sx-wide" type="submit">Create account</button></div>
        </form>`}
      </section></div>`;
    body.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => renderAuth(b.dataset.mode));
    const form = body.querySelector('form');
    setTimeout(() => form.username.focus(), 50);
    if (mode === 'signup') {
      const hint = body.querySelector('[data-uname]'); let t = 0, seq = 0;
      form.username.addEventListener('input', () => {
        clearTimeout(t); const v = form.username.value.trim(), my = ++seq;
        hint.className = 'sx-hint';
        if (!v) { hint.textContent = '3–20 letters, numbers or underscores. This can’t be changed later.'; return; }
        if (!/^[A-Za-z0-9_]{3,20}$/.test(v)) { hint.className = 'sx-hint bad'; hint.textContent = 'Use 3–20 letters, numbers or underscores.'; return; }
        hint.textContent = 'Checking…';
        t = setTimeout(() => api('GET', '/username/' + encodeURIComponent(v)).then(d => {
          if (my !== seq) return;
          hint.className = 'sx-hint ' + (d.available ? 'good' : 'bad');
          hint.textContent = d.available ? `@${v} is available` : d.reason;
        }).catch(e => { if (my === seq) hint.textContent = e.message; }), 350);
      });
      const meter = body.querySelector('.sx-meter i');
      form.password.addEventListener('input', () => { const s = strength(form.password.value); meter.style.width = s * 25 + '%'; meter.dataset.s = s; });
    }
    form.addEventListener('submit', e => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form)), btn = form.querySelector('[type=submit]');
      if (mode === 'signup' && f.password !== f.confirm) return formError(form, { message: 'The passwords don’t match.', field: 'confirm' });
      btnBusy(btn, async () => {
        try {
          const d = mode === 'signin'
            ? await api('POST', '/login', { username: f.username.trim(), password: f.password, remember: !!f.remember })
            : await api('POST', '/register', { username: f.username.trim(), password: f.password, displayName: f.displayName.trim() || f.username.trim(), remember: !!f.remember });
          core.setMe(d.user);
          core.host.toast(mode === 'signin' ? 'Signed in' : 'Account created', `Welcome${mode === 'signin' ? ' back' : ''}, ${d.user.displayName}.`, avatar(d.user, 40));
        } catch (err) { formError(form, err); }
      });
    });
  }
  const tick = () => '<svg viewBox="0 0 16 16" width="16" height="16"><circle cx="8" cy="8" r="8" fill="var(--acc)"/><path d="M4.5 8.2l2.3 2.3 4.7-4.8" fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function strength(p) { let s = 0; if (p.length >= 8) s++; if (p.length >= 12) s++; if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++; if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++; return p ? Math.max(1, s) : 0; }

  /* ---- signed in ---- */
  function renderSignedIn() {
    const u = core.me;
    win.title('Nimbus Accounts: ' + u.displayName);
    const nav = [['profile', 'Profile'], ['security', 'Password & security'], ['blocked', 'Blocked people'], ...(u.moderator ? [['mod', 'Moderation']] : [])];
    body.innerHTML = `<div class="sx-split">
      <nav class="sx-side">
        <div class="sx-me">${avatar(u, 56)}<div><b>${esc(u.displayName)}</b><small>@${esc(u.username)}</small></div></div>
        ${nav.map(([k, l]) => `<button class="sx-nav${view === k ? ' on' : ''}" data-v="${k}">${l}</button>`).join('')}
        <div class="sx-grow"></div>
        <button class="sx-nav" data-signout>Sign out</button>
      </nav>
      <section class="sx-main"></section></div>`;
    body.querySelectorAll('.sx-nav[data-v]').forEach(b => b.onclick = () => { view = b.dataset.v; renderSignedIn(); });
    body.querySelector('[data-signout]').onclick = async () => {
      try { await api('POST', '/logout'); } catch {}
      core.setMe(null); core.host.toast('Signed out', 'You’re signed out of Nimbus Accounts on this device.', core.host.I.accounts);
    };
    const main = body.querySelector('.sx-main');
    ({ profile, security, blocked, mod: moderation })[view](main);
  }

  function profile(main) {
    const u = core.me; let draft = { ...u.avatar };
    main.innerHTML = `<h2>Profile</h2><p class="sx-dim">This is what other people see in chat, reviews and games. Member since ${new Date(u.created * 1000).toLocaleDateString([], { month: 'long', year: 'numeric' })}.</p>
      <div class="sx-card sx-avedit">
        <div class="sx-avprev">${avatar({ ...u, avatar: draft }, 96)}</div>
        <div class="sx-avctl">
          <div class="sx-lbl">Avatar</div>
          <div class="sx-glyphs">${GLYPH_NAMES.map(g => `<button data-g="${g}" title="${g}" aria-label="Avatar symbol: ${g}">${g === 'initials' ? '<b>Aa</b>' : `<svg viewBox="0 0 24 24" width="18" height="18">${GLYPHS[g].replace(/#fff/g, 'currentColor')}</svg>`}</button>`).join('')}</div>
          <label class="sx-hue"><span class="sx-lbl">Color</span><input type="range" min="0" max="359" value="${draft.h}" aria-label="Avatar color"></label>
          <div class="sx-row"><button class="btn" data-upload>Upload a picture</button>${u.avatar.img ? '<button class="btn" data-rmimg>Remove picture</button>' : ''}<button class="btn pri" data-saveav>Save avatar</button></div>
        </div>
      </div>
      <form class="sx-card sx-form" novalidate>
        <label class="sx-field"><span>Display name</span><input name="displayName" maxlength="32" value="${esc(u.displayName)}"></label>
        <label class="sx-field"><span>About you</span><textarea name="bio" maxlength="160" rows="3" placeholder="A line about yourself (optional)">${esc(u.bio || '')}</textarea></label>
        <div class="sx-hint">Your username, <b>@${esc(u.username)}</b>, can’t be changed. Display names can’t copy someone else’s username or look like staff.</div>
        <div class="sx-actions"><button class="btn pri" type="submit">Save profile</button></div>
      </form>`;
    const prev = main.querySelector('.sx-avprev'), redraw = () => { prev.innerHTML = avatar({ ...u, avatar: { ...draft, img: draft.img } }, 96); main.querySelectorAll('[data-g]').forEach(b => b.classList.toggle('on', b.dataset.g === draft.g)); };
    redraw();
    main.querySelectorAll('[data-g]').forEach(b => b.onclick = () => { draft = { ...draft, g: b.dataset.g, img: null }; redraw(); });
    main.querySelector('input[type=range]').oninput = e => { draft = { ...draft, h: +e.target.value, img: null }; redraw(); };
    main.querySelector('[data-saveav]').onclick = e => btnBusy(e.currentTarget, async () => {
      try {
        let d = await api('POST', '/me/profile', { avatar: { h: draft.h, g: draft.g } });
        if (u.avatar.img && !draft.img) d = await api('DELETE', '/me/avatar');
        core.setMe({ ...core.me, ...d.user }); core.host.toast('Avatar saved', 'Your new avatar is live.', avatar(d.user, 40));
      } catch (err) { core.host.toast('Couldn’t save', err.message, core.host.I.accounts); }
    });
    main.querySelector('[data-upload]').onclick = e => {
      const pick = document.createElement('input'); pick.type = 'file'; pick.accept = 'image/png,image/jpeg,image/webp,image/gif';
      pick.onchange = () => pick.files[0] && btnBusy(e.target, async () => {
        try {
          const blob = await shrink(pick.files[0]);
          const d = await api('PUT', '/me/avatar', undefined, { raw: blob, type: blob.type });
          core.setMe({ ...core.me, ...d.user });
          core.host.toast('Picture uploaded', 'Your profile picture is live.', avatar(d.user, 40));
        } catch (err) { core.host.toast('Couldn’t upload', err.message, core.host.I.accounts); }
      });
      pick.click();
    };
    main.querySelector('[data-rmimg]')?.addEventListener('click', e => btnBusy(e.currentTarget, async () => {
      const d = await api('DELETE', '/me/avatar'); core.setMe({ ...core.me, ...d.user });
    }));
    const form = main.querySelector('form');
    form.addEventListener('submit', e => {
      e.preventDefault();
      btnBusy(form.querySelector('[type=submit]'), async () => {
        try {
          const d = await api('POST', '/me/profile', { displayName: form.displayName.value, bio: form.bio.value });
          core.setMe({ ...core.me, ...d.user }); core.host.toast('Profile saved', 'Your changes are live.', avatar(d.user, 40));
        } catch (err) { formError(form, err); }
      });
    });
  }
  // Square-crop and resize to 160 px WebP (JPEG fallback) so uploads stay tiny.
  async function shrink(file) {
    if (file.size > 15 * 1024 * 1024) throw new Error('That picture is too large.');
    const img = await createImageBitmap(file).catch(() => { throw new Error('That file isn’t a picture Nimbus can read.'); });
    const s = Math.min(img.width, img.height), c = document.createElement('canvas'); c.width = c.height = 160;
    c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 160, 160);
    for (const [type, q] of [['image/webp', .85], ['image/webp', .7], ['image/jpeg', .8], ['image/jpeg', .6]]) {
      const b = await new Promise(r => c.toBlob(r, type, q));
      if (b && b.size <= 48000 && b.type === type) return b;
    }
    throw new Error('Couldn’t make that picture small enough. Try another one.');
  }

  function security(main) {
    main.innerHTML = `<h2>Password & security</h2>
      <form class="sx-card sx-form" data-f="pw" novalidate><h3>Change password</h3>
        <label class="sx-field"><span>Current password</span><input name="current" type="password" autocomplete="current-password" maxlength="128"></label>
        <label class="sx-field"><span>New password</span><input name="next" type="password" autocomplete="new-password" maxlength="128"></label>
        <label class="sx-field"><span>Confirm new password</span><input name="confirm" type="password" autocomplete="new-password" maxlength="128"></label>
        <div class="sx-hint">Changing your password signs you out on every other device.</div>
        <div class="sx-actions"><button class="btn pri" type="submit">Change password</button></div></form>
      <div class="sx-card"><h3>Sign out everywhere</h3><p class="sx-dim">Ends every session of this account, including this one. Use it if you signed in on a shared or school computer.</p>
        <div class="sx-actions"><button class="btn" data-all>Sign out everywhere</button></div></div>
      <form class="sx-card sx-form sx-danger" data-f="del" novalidate><h3>Delete account</h3>
        <p class="sx-dim">Permanently deletes your account, profile, reviews, conversations and messages you sent. This can’t be undone.</p>
        <label class="sx-field"><span>Password</span><input name="password" type="password" autocomplete="current-password" maxlength="128"></label>
        <label class="sx-check"><input type="checkbox" name="sure"> I understand this permanently deletes my account</label>
        <div class="sx-actions"><button class="btn sx-btn-danger" type="submit">Delete my account</button></div></form>`;
    const pw = main.querySelector('[data-f=pw]');
    pw.addEventListener('submit', e => {
      e.preventDefault();
      if (pw.next.value !== pw.confirm.value) return formError(pw, { message: 'The new passwords don’t match.', field: 'confirm' });
      btnBusy(pw.querySelector('[type=submit]'), async () => {
        try { await api('POST', '/me/password', { current: pw.current.value, next: pw.next.value }); pw.reset(); core.host.toast('Password changed', 'Other devices were signed out.', core.host.I.accounts); }
        catch (err) { formError(pw, err); }
      });
    });
    main.querySelector('[data-all]').onclick = e => btnBusy(e.currentTarget, async () => {
      try { await api('POST', '/logout-all'); core.setMe(null); core.host.toast('Signed out everywhere', 'Every session of your account has ended.', core.host.I.accounts); }
      catch (err) { core.host.toast('Couldn’t sign out', err.message, core.host.I.accounts); }
    });
    const del = main.querySelector('[data-f=del]');
    del.addEventListener('submit', e => {
      e.preventDefault();
      if (!del.sure.checked) return formError(del, { message: 'Tick the box to confirm.', field: 'sure' });
      btnBusy(del.querySelector('[type=submit]'), async () => {
        try { await api('POST', '/me/delete', { password: del.password.value }); core.setMe(null); core.host.toast('Account deleted', 'Your Nimbus account and its data were deleted.', core.host.I.accounts); }
        catch (err) { formError(del, err); }
      });
    });
  }

  async function blocked(main) {
    main.innerHTML = `<h2>Blocked people</h2><p class="sx-dim">Blocked people can’t message you or find you in search, and their reviews are hidden from you.</p><div class="sx-list"><div class="sx-dim">Loading…</div></div>`;
    const list = main.querySelector('.sx-list');
    try {
      const d = await api('GET', '/blocks');
      list.innerHTML = d.users.length ? d.users.map(x => `<div class="sx-li">${avatar(x, 36)}<div class="sx-grow"><b>${esc(x.displayName)}</b><small>@${esc(x.username)}</small></div><button class="btn" data-unblock="${esc(x.username)}">Unblock</button></div>`).join('')
        : '<div class="sx-empty">You haven’t blocked anyone.</div>';
      list.querySelectorAll('[data-unblock]').forEach(b => b.onclick = () => btnBusy(b, async () => { await api('DELETE', `/users/${encodeURIComponent(b.dataset.unblock)}/block`); blocked(main); }));
    } catch (e) { list.innerHTML = `<div class="sx-empty">${esc(e.message)}</div>`; }
  }

  async function moderation(main) {
    main.innerHTML = `<h2>Moderation</h2><p class="sx-dim">Open reports, most-reported first. Reviews with 3 reports are hidden automatically; people reported by 3 others in a day are muted for an hour until you decide.</p><div class="sx-list"><div class="sx-dim">Loading…</div></div>`;
    const list = main.querySelector('.sx-list');
    try {
      const d = await api('GET', '/mod/reports');
      if (!d.items.length) { list.innerHTML = '<div class="sx-empty">No open reports. Nice.</div>'; return; }
      list.innerHTML = d.items.map((it, i) => {
        const s = it.subject;
        const what = !s ? '<i>Already deleted</i>' : it.kind === 'review' ? `Review of <b>${esc(s.app)}</b> by @${esc(s.username)} (${s.rating}★${s.hidden ? ', hidden' : ''}): “${esc(s.body)}”`
          : it.kind === 'message' ? `Message from @${esc(s.username)}: “${esc(s.body)}”` : `User @${esc(s.username)} (${esc(s.display_name)})${s.bio ? `: “${esc(s.bio)}”` : ''}`;
        const acts = it.kind === 'review' ? [['remove', 'Delete review'], ['restore', 'Restore']] : it.kind === 'message' ? [['remove', 'Remove message']] : [['mute', 'Mute 24 h'], ['ban', 'Delete account']];
        return `<div class="sx-card sx-report"><div class="sx-rp-h"><span class="sx-tag">${it.kind}</span><b>${it.count} report${it.count > 1 ? 's' : ''}</b><span class="sx-dim">${esc(it.reasons.join(', '))} · ${timeAgo(it.latest)}</span></div>
          <p>${what}</p>${it.notes.trim() && it.notes.trim() !== '|' ? `<p class="sx-dim">Notes: ${esc(it.notes)}</p>` : ''}
          <div class="sx-row">${acts.map(([a, l]) => `<button class="btn${a === 'ban' ? ' sx-btn-danger' : ''}" data-i="${i}" data-a="${a}">${l}</button>`).join('')}<button class="btn" data-i="${i}" data-a="dismiss">Dismiss</button></div></div>`;
      }).join('');
      list.querySelectorAll('[data-a]').forEach(b => b.onclick = () => btnBusy(b, async () => {
        const it = d.items[+b.dataset.i];
        if (b.dataset.a === 'ban' && await modal(win, `<h3>Delete this account?</h3><p class="sx-dim">@${esc(it.subject?.username || '')} and everything they posted will be deleted. This can’t be undone.</p><div class="sx-actions"><button class="btn" data-v="">Cancel</button><button class="btn sx-btn-danger" data-v="yes">Delete account</button></div>`) !== 'yes') return;
        await api('POST', '/mod/action', { kind: it.kind, target: it.target, action: b.dataset.a }); moderation(main);
      }));
    } catch (e) { list.innerHTML = `<div class="sx-empty">${esc(e.message)}</div>`; }
  }
}

/* =============================== Reviews panel (any window) =============================== */
function reviewsPanel(core, win) {
  const { esc, api } = core;
  const existing = win.el.querySelector('.sx-rv');
  if (existing) {
    existing.classList.add('out'); setTimeout(() => existing.remove(), 160); win.el.querySelector('.tb .rv')?.classList.remove('on');
    if (win._rvW && !win.max) { win.el.style.width = win._rvW; } win._rvW = null;
    return;
  }
  // Small windows (Calculator) grow while the panel is open so it doesn't cover everything.
  if (!win.max && win.el.offsetWidth < 440) { win._rvW = win.el.style.width; win.el.style.width = Math.min(440, innerWidth - win.el.offsetLeft - 8) + 'px'; }
  const app = win.id, name = win.A.n;
  const el = document.createElement('aside'); el.className = 'sx-rv'; el.setAttribute('aria-label', 'Reviews of ' + name);
  win.el.append(el); win.el.querySelector('.tb .rv')?.classList.add('on');
  let data = null, editing = false, offset = 0;
  const close = () => reviewsPanel(core, win);
  el.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  const off = core.on(ev => { if (ev.t === 'me') load(); });
  win.cl.push(off);
  load();

  async function load(more) {
    if (!more) { offset = 0; el.innerHTML = head() + '<div class="sx-center sx-dim">Loading reviews…</div>'; wire(); }
    try {
      await core.ready;
      const d = await api('GET', `/apps/${encodeURIComponent(app)}/reviews?offset=${offset}`);
      if (more && data) { data.reviews.push(...d.reviews); data.more = d.more; } else data = d;
      offset = data.reviews.length;
      render();
    } catch (e) { el.innerHTML = head() + `<div class="sx-center"><p class="sx-dim">${esc(e.message)}</p></div>`; wire(); }
  }
  function head() { return `<header class="sx-rv-h"><div><small>Reviews</small><b>${esc(name)}</b></div><button class="sx-x" data-close aria-label="Close reviews" title="Close">✕</button></header>`; }
  function wire() { el.querySelector('[data-close]').onclick = close; }
  function render() {
    const d = data, mine = d.mine, max = Math.max(1, ...d.histogram);
    el.innerHTML = head() + `<div class="sx-rv-b">
      <div class="sx-rv-sum">
        <div class="sx-rv-avg"><b>${d.average ?? '–'}</b>${stars(d.average || 0, 16)}<small>${d.count ? `${d.count} review${d.count === 1 ? '' : 's'}` : 'No reviews yet'}</small></div>
        <div class="sx-rv-hist">${[5, 4, 3, 2, 1].map(n => `<div><span>${n}</span><i><em style="width:${(d.histogram[n - 1] / max) * 100}%"></em></i><small>${d.histogram[n - 1]}</small></div>`).join('')}</div>
      </div>
      <div class="sx-rv-mine">${!core.me ? `<p class="sx-dim">${core.unavailable ? esc(core.unavailable) : 'Sign in to rate and review this app.'}</p>${core.unavailable ? '' : '<button class="btn pri" data-signin>Sign in to write a review</button>'}`
        : mine && !editing ? `<div class="sx-lbl">Your review${mine.hidden ? ' <span class="sx-tag warn">Hidden after reports</span>' : ''}</div>${reviewCard(mine)}<div class="sx-row"><button class="btn" data-edit>Edit</button><button class="btn" data-del>Delete</button></div>`
        : form(mine)}</div>
      <div class="sx-rv-list">${d.reviews.filter(r => !r.mine).map(reviewCard).join('') || (d.count ? '' : `<div class="sx-empty">Be the first to review ${esc(name)}.</div>`)}</div>
      ${d.more ? '<button class="btn sx-wide" data-more>Show more reviews</button>' : ''}
    </div>`;
    wire();
    el.querySelector('[data-signin]')?.addEventListener('click', () => core.host.openApp('accounts'));
    el.querySelector('[data-edit]')?.addEventListener('click', () => { editing = true; render(); });
    el.querySelector('[data-more]')?.addEventListener('click', e => btnBusy(e.currentTarget, () => load(true)));
    el.querySelector('[data-del]')?.addEventListener('click', async () => {
      if (await modal(win, `<h3>Delete your review?</h3><p class="sx-dim">Your rating and review of ${esc(name)} will be removed.</p><div class="sx-actions"><button class="btn" data-v="">Cancel</button><button class="btn sx-btn-danger" data-v="yes">Delete</button></div>`) !== 'yes') return;
      try { await api('DELETE', `/apps/${encodeURIComponent(app)}/review`); editing = false; load(); } catch (e) { core.host.toast('Couldn’t delete', e.message, core.host.I.accounts); }
    });
    el.querySelectorAll('[data-report]').forEach(b => b.onclick = async () => {
      const v = await menu(b, [{ label: 'Report review', value: 'report' }]);
      if (v !== 'report') return;
      if (!core.me) return core.host.openApp('accounts');
      const f = await reportDialog(core, win, 'this review'); if (!f || !f.reason) return;
      try { await api('POST', `/reviews/${b.dataset.report}/report`, f); core.host.toast('Report sent', 'Thanks. A moderator will take a look.', core.host.I.accounts); }
      catch (e) { core.host.toast('Couldn’t report', e.message, core.host.I.accounts); }
    });
    const f = el.querySelector('form.sx-rv-form');
    if (f) {
      let rating = mine ? mine.rating : 0;
      const pick = f.querySelector('.sx-pick'), paint = n => pick.querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i < n));
      paint(rating);
      pick.querySelectorAll('button').forEach((b, i) => { b.onclick = () => { rating = i + 1; paint(rating); }; b.onmouseenter = () => paint(i + 1); });
      pick.onmouseleave = () => paint(rating);
      const ta = f.querySelector('textarea'), cnt = f.querySelector('.sx-count');
      ta.oninput = () => { cnt.textContent = `${ta.value.length}/1000`; };
      f.querySelector('[data-cancel]')?.addEventListener('click', () => { editing = false; render(); });
      f.addEventListener('submit', e => {
        e.preventDefault();
        if (!rating) return formError(f, { message: 'Choose a star rating.' });
        btnBusy(f.querySelector('[type=submit]'), async () => {
          try { await api('PUT', `/apps/${encodeURIComponent(app)}/review`, { rating, body: ta.value }); editing = false; load(); core.host.toast('Review posted', `Thanks for reviewing ${name}.`, core.host.I.accounts); }
          catch (err) { formError(f, err); }
        });
      });
    }
  }
  function form(mine) {
    return `<form class="sx-rv-form" novalidate><div class="sx-lbl">${mine ? 'Edit your review' : 'Rate this app'}</div>
      <div class="sx-pick" role="group" aria-label="Star rating">${[1, 2, 3, 4, 5].map(n => `<button type="button" aria-label="${n} star${n > 1 ? 's' : ''}"><svg viewBox="0 0 24 24" width="26" height="26"><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3-4.6-4.4 6.3-.9z"/></svg></button>`).join('')}</div>
      <label class="sx-field"><textarea name="body" maxlength="1000" rows="4" placeholder="What do you like? What could be better?">${core.esc(mine ? mine.body : '')}</textarea></label>
      <div class="sx-row"><small class="sx-count sx-dim">${mine ? mine.body.length : 0}/1000</small><span class="sx-grow"></span>${mine ? '<button type="button" class="btn" data-cancel>Cancel</button>' : ''}<button class="btn pri" type="submit">${mine ? 'Save' : 'Post review'}</button></div>
      <div class="sx-actions"></div></form>`;
  }
  function reviewCard(r) {
    return `<article class="sx-review">${avatar(r.user, 34)}<div class="sx-grow"><div class="sx-rv-top"><b>${esc(r.user.displayName)}</b><small class="sx-dim">@${esc(r.user.username)}</small>${r.mine ? '' : `<button class="sx-more" data-report="${r.id}" aria-label="More options">⋯</button>`}</div>
      <div class="sx-rv-meta">${stars(r.rating, 13)}<small class="sx-dim">${timeAgo(r.updated)}${r.updated !== r.created ? ' · edited' : ''}</small></div><p>${esc(r.body)}</p></div></article>`;
  }
}

/* =============================== styles =============================== */
function injectCSS() {
  if (document.getElementById('sx-css')) return;
  const s = document.createElement('style'); s.id = 'sx-css';
  s.textContent = `
.sx-app,.sx-rv,.sx-modal,.sx-menu{white-space:normal}
.sx-app{display:flex;flex-direction:column;-webkit-user-select:text;user-select:text}
.sx-center{display:grid;place-items:center;height:100%;padding:24px;text-align:center}
.sx-dim{color:var(--mu)}.sx-grow{flex:1}
.sx-av{position:relative;display:inline-grid;place-items:center;flex:none;border-radius:50%;color:#fff;overflow:visible;box-shadow:inset 0 0 0 1px rgba(255,255,255,.12)}
.sx-av img{width:100%;height:100%;border-radius:50%;object-fit:cover;display:block}
.sx-av b{font-weight:650;letter-spacing:.3px;line-height:1}
.sx-dot{position:absolute;right:-1px;bottom:-1px;width:28%;height:28%;min-width:9px;min-height:9px;border-radius:50%;background:#6b7391;border:2px solid var(--pane2)}
.sx-dot.on{background:var(--ok)}
.sx-stars{display:inline-flex;gap:1px;vertical-align:middle}
.sx-gate{max-width:380px}.sx-gate h2{margin:14px 0 6px;font-size:20px}.sx-gate p{color:var(--mu);margin:0 0 18px}
.sx-gate-ic{width:64px;height:64px;margin:0 auto}.sx-gate-ic svg{width:64px;height:64px}
.btn.busy{opacity:.65;pointer-events:none}
.btn:disabled{opacity:.5;cursor:default}
.sx-btn-danger{background:color-mix(in srgb,var(--bad) 85%,#000)!important;color:#fff!important;border-color:transparent!important}
.sx-wide{width:100%}
.sx-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.sx-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}
.sx-lbl{font-size:12px;font-weight:600;color:var(--mu);text-transform:uppercase;letter-spacing:.6px;margin-bottom:8px}
.sx-tag{display:inline-block;font-size:11px;font-weight:600;padding:1px 8px;border-radius:999px;background:var(--hov2);color:var(--tx);text-transform:capitalize}
.sx-tag.warn{background:rgba(251,191,36,.16);color:#fbbf24;text-transform:none;letter-spacing:0}
.sx-empty{color:var(--mu);text-align:center;padding:28px 10px}
.sx-form{display:flex;flex-direction:column;gap:12px}
.sx-field{display:flex;flex-direction:column;gap:6px}
.sx-field>span{font-size:13px;font-weight:600;color:var(--tx)}
.sx-field input,.sx-field textarea,.sx-input{background:rgba(255,255,255,.05);border:1px solid var(--line2);border-radius:10px;padding:9px 12px;outline:0;color:var(--tx);resize:vertical;transition:border-color .15s,box-shadow .15s}
.sx-field input:focus,.sx-field textarea:focus,.sx-input:focus{border-color:var(--acl);box-shadow:0 0 0 3px color-mix(in srgb,var(--acc) 25%,transparent)}
.sx-field .bad{border-color:var(--bad)}
.sx-ferr{color:#fda4af;background:rgba(244,63,94,.1);border:1px solid rgba(244,63,94,.3);border-radius:9px;padding:8px 11px;font-size:13px}
.sx-hint{font-size:12.5px;color:var(--mu);margin-top:-4px}.sx-hint.good{color:var(--ok)}.sx-hint.bad{color:#fda4af}
.sx-check{display:flex;align-items:center;gap:8px;font-size:13.5px;color:var(--mu);cursor:pointer}
.sx-check input,.sx-radios input{accent-color:var(--acc);width:16px;height:16px}
.sx-radios{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;margin:6px 0 10px}.sx-radios label{display:flex;gap:8px;align-items:center;font-size:13.5px;cursor:pointer}
.sx-fine{font-size:12px;color:var(--dim);margin:0}
.sx-meter{height:4px;border-radius:4px;background:var(--hov2);overflow:hidden;margin-top:-6px}
.sx-meter i{display:block;height:100%;width:0;background:var(--bad);transition:width .2s,background .2s}
.sx-meter i[data-s="2"]{background:#f59e0b}.sx-meter i[data-s="3"]{background:#84cc16}.sx-meter i[data-s="4"]{background:var(--ok)}
.sx-seg{display:flex;background:rgba(255,255,255,.05);border:1px solid var(--line);border-radius:11px;padding:3px;margin-bottom:18px}
.sx-seg button{flex:1;height:34px;border-radius:8px;font-weight:600;color:var(--mu);font-size:13.5px}
.sx-seg button[aria-selected=true]{background:var(--hov2);color:var(--tx);box-shadow:0 1px 2px rgba(0,0,0,.3)}
.sx-card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:16px 18px;margin-bottom:14px}
.sx-card h3{margin:0 0 4px;font-size:15px}
.sx-danger{border-color:rgba(244,63,94,.28)}
/* accounts */
.sx-auth{display:flex;min-height:100%}
.sx-auth-art{flex:0 0 42%;padding:34px 30px;background:radial-gradient(120% 80% at 0% 0%,color-mix(in srgb,var(--acc) 28%,transparent),transparent 60%),linear-gradient(160deg,rgba(255,255,255,.04),transparent);border-right:1px solid var(--line);display:flex;flex-direction:column}
.sx-auth-logo{width:54px;height:54px}.sx-auth-logo svg{width:54px;height:54px}
.sx-auth-art h2{font-size:22px;line-height:1.25;margin:18px 0 16px;letter-spacing:-.2px}
.sx-auth-art ul{list-style:none;padding:0;margin:0 0 auto;display:grid;gap:12px}
.sx-auth-art li{display:flex;gap:10px;align-items:flex-start;color:var(--tx);font-size:13.5px}.sx-auth-art li svg{flex:none;margin-top:2px}
.sx-auth-art p{color:var(--mu);font-size:12.5px;margin:22px 0 0}
.sx-auth-form{flex:1;padding:30px 34px;max-width:460px;margin:0 auto;align-self:center;width:100%}
.sx-split{display:flex;height:100%}
.sx-side{width:220px;flex:none;border-right:1px solid var(--line);padding:16px 10px;display:flex;flex-direction:column;gap:2px;background:rgba(255,255,255,.015)}
.sx-me{display:flex;gap:11px;align-items:center;padding:4px 8px 16px}.sx-me b{display:block;font-size:14px}.sx-me small{color:var(--mu)}
.sx-nav{text-align:left;padding:9px 12px;border-radius:9px;color:var(--mu);font-size:13.5px;font-weight:500}
.sx-nav:hover{background:var(--hov);color:var(--tx)}.sx-nav.on{background:var(--hov2);color:var(--tx);box-shadow:inset 3px 0 0 var(--acc)}
.sx-main{flex:1;overflow:auto;padding:24px 28px}
.sx-main h2{margin:0 0 4px;font-size:20px}.sx-main>p{margin:0 0 18px}
.sx-avedit{display:flex;gap:22px;align-items:center}
.sx-avctl{flex:1}
.sx-glyphs{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}
.sx-glyphs button{width:36px;height:36px;border-radius:10px;border:1px solid var(--line2);display:grid;place-items:center;color:var(--mu);font-size:12px}
.sx-glyphs button:hover{background:var(--hov);color:var(--tx)}.sx-glyphs button.on{border-color:var(--acl);background:color-mix(in srgb,var(--acc) 22%,transparent);color:#fff}
.sx-hue{display:block;margin-bottom:14px}
.sx-hue input{width:100%;-webkit-appearance:none;appearance:none;height:10px;border-radius:10px;background:linear-gradient(90deg,hsl(0 70% 50%),hsl(60 70% 50%),hsl(120 70% 45%),hsl(180 70% 45%),hsl(240 70% 55%),hsl(300 70% 50%),hsl(359 70% 50%));outline:0}
.sx-hue input::-webkit-slider-thumb{-webkit-appearance:none;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 4px rgba(0,0,0,.5)}
.sx-list{display:flex;flex-direction:column;gap:6px}
.sx-li{display:flex;gap:12px;align-items:center;padding:9px 12px;border-radius:11px;background:var(--card);border:1px solid var(--line)}.sx-li b{display:block}.sx-li small{color:var(--mu)}
.sx-report p{margin:8px 0;word-break:break-word}.sx-rp-h{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
/* modal + menu */
.sx-modal{position:absolute;inset:40px 0 0;z-index:30;display:grid;place-items:center;background:rgba(5,7,15,.55);animation:sxfade .14s;border-radius:0 0 var(--r) var(--r)}
.sx-modal.out{opacity:0;transition:opacity .14s}
.sx-sheet{width:min(420px,calc(100% - 28px));max-height:calc(100% - 28px);overflow:auto;background:var(--pane2);border:1px solid var(--line2);border-radius:16px;padding:20px 22px;box-shadow:0 24px 60px rgba(0,0,0,.5);animation:sxpop .18s cubic-bezier(.2,.9,.3,1.2)}
.sx-sheet.wide{width:min(560px,calc(100% - 28px))}
.sx-sheet h3{margin:0 0 6px;font-size:17px}.sx-sheet p{margin:0 0 14px}
.sx-menu{position:fixed;z-index:100000;min-width:180px;background:var(--pane2);border:1px solid var(--line2);border-radius:12px;padding:5px;box-shadow:0 18px 40px rgba(0,0,0,.5);animation:sxpop .14s}
.sx-menu button{display:block;width:100%;text-align:left;padding:8px 12px;border-radius:8px;font-size:13.5px}.sx-menu button:hover,.sx-menu button:focus{background:var(--hov2);outline:0}
.sx-menu .danger{color:#fb7185}.sx-menu hr{border:0;border-top:1px solid var(--line);margin:4px 2px}
@keyframes sxfade{from{opacity:0}}@keyframes sxpop{from{opacity:0;transform:scale(.96) translateY(4px)}}
/* reviews panel */
.tb .rv{color:inherit}.tb .rv svg{width:14px!important;height:14px!important}.tb .rv.on{background:color-mix(in srgb,var(--acc) 30%,transparent);color:#fff}
.sx-rv,.sx-sheet,.sx-menu{background:linear-gradient(var(--pane2),var(--pane2)),#151929!important}
.sx-rv{position:absolute;top:40px;right:0;bottom:0;width:min(380px,100%);z-index:25;background:var(--pane2);border-left:1px solid var(--line2);box-shadow:-18px 0 40px rgba(0,0,0,.35);display:flex;flex-direction:column;animation:sxslide .2s cubic-bezier(.2,.8,.2,1);border-radius:0 0 var(--r) 0;-webkit-user-select:text;user-select:text}
.win.max .sx-rv{border-radius:0}
.sx-rv.out{transform:translateX(30px);opacity:0;transition:.16s}
@keyframes sxslide{from{transform:translateX(30px);opacity:0}}
.sx-rv-h{display:flex;align-items:center;justify-content:space-between;padding:14px 16px 10px;border-bottom:1px solid var(--line)}
.sx-rv-h small{display:block;color:var(--mu);font-size:11.5px;text-transform:uppercase;letter-spacing:.6px;font-weight:600}.sx-rv-h b{font-size:16px}
.sx-x{width:30px;height:30px;border-radius:8px;color:var(--mu)}.sx-x:hover{background:var(--hov2);color:var(--tx)}
.sx-rv-b{flex:1;overflow:auto;padding:14px 16px 18px;display:flex;flex-direction:column;gap:14px}
.sx-rv-sum{display:flex;gap:16px;align-items:center;padding:12px 14px;border-radius:14px;background:var(--card);border:1px solid var(--line)}
.sx-rv-avg{display:flex;flex-direction:column;align-items:center;gap:3px;min-width:96px}.sx-rv-avg b{font-size:34px;font-weight:650;line-height:1}.sx-rv-avg small{color:var(--mu);font-size:12px}
.sx-rv-hist{flex:1;display:grid;gap:4px}.sx-rv-hist div{display:flex;align-items:center;gap:7px;font-size:11.5px;color:var(--mu)}
.sx-rv-hist i{flex:1;height:6px;border-radius:6px;background:var(--hov2);overflow:hidden}.sx-rv-hist em{display:block;height:100%;background:#fbbf24;border-radius:6px}
.sx-rv-hist small{width:18px;text-align:right}
.sx-rv-mine{padding:2px 0}
.sx-rv-form{display:flex;flex-direction:column;gap:10px}
.sx-pick{display:flex;gap:4px}.sx-pick button{color:rgba(255,255,255,.2);transition:transform .1s,color .1s}.sx-pick button svg path{fill:currentColor}
.sx-pick button.on{color:#fbbf24}.sx-pick button:hover{transform:scale(1.12)}
.sx-review{display:flex;gap:11px;padding:12px 0;border-top:1px solid var(--line)}.sx-rv-mine .sx-review{border:0;padding-top:0}
.sx-review p{margin:5px 0 0;white-space:pre-wrap;word-break:break-word;font-size:13.5px}
.sx-rv-top{display:flex;align-items:baseline;gap:7px}.sx-rv-top b{font-size:13.5px}
.sx-rv-meta{display:flex;gap:8px;align-items:center;margin-top:2px}
.sx-more{margin-left:auto;width:26px;height:22px;border-radius:6px;color:var(--mu);line-height:1}.sx-more:hover{background:var(--hov2);color:var(--tx)}
@media (max-width:640px){
 .sx-auth{flex-direction:column}.sx-auth-art{flex:none;border-right:0;border-bottom:1px solid var(--line);padding:20px}.sx-auth-art ul,.sx-auth-art p{display:none}.sx-auth-art h2{margin:10px 0 0;font-size:18px}
 .sx-auth-form{padding:20px}
 .sx-split{flex-direction:column}.sx-side{width:auto;flex-direction:row;overflow-x:auto;border-right:0;border-bottom:1px solid var(--line);padding:8px}.sx-me,.sx-side .sx-grow{display:none}.sx-nav{white-space:nowrap}
 .sx-main{padding:16px}.sx-avedit{flex-direction:column;align-items:flex-start}.sx-radios{grid-template-columns:1fr}
}`;
  document.head.append(s);
}
