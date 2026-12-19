// Nimbus Social Worker: the API behind Nimbus Accounts, app reviews, Nimbus Chat and Nimbus Multiplayer.
// Every route lives under /api/social/. The Pages site forwards those requests here through a service binding.
import {
  now, fail, json, errorResponse, readJSON, HttpError, hashPassword, verifyPassword, createSession, loadSession, sessionCookie, clearCookie,
  SESSION_SHORT, SESSION_LONG, limit, clientIP, checkUsername, checkDisplayName, checkPassword, skeleton, avatarPreset, publicUser, moderate,
  cleanText, bannedWord, safeJSON,
} from './lib.js';
import { GAMES } from './games/index.js';
export { UserHub } from './hub.js';
export { GameRoom } from './room.js';

const PREFIX = '/api/social';
const APP_RE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ONLINE_WINDOW = 600;   // "online" flag older than this (no heartbeat) counts as offline
const REPORT_REASONS = ['spam', 'harassment', 'hate', 'inappropriate', 'impersonation', 'other'];

/* ---------------- routing ---------------- */
const routes = [];
const route = (method, pattern, handler, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), handler, opts });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(PREFIX + '/')) return json({ ok: false, error: 'not_found' }, 404);
    const path = url.pathname.slice(PREFIX.length);
    try {
      guard(request, url);
      for (const r of routes) {
        if (r.method !== request.method && !(r.method === 'GET' && request.method === 'HEAD')) continue;
        const m = path.match(r.re); if (!m) continue;
        const c = await context(request, env, ctx, url, m.groups || {});
        const res = await r.handler(c);
        if (c.session?.refresh && !res.webSocket) res.headers.append('set-cookie', c.session.refresh);
        return res;
      }
      fail(404, 'not_found', 'Unknown API route.');
    } catch (e) { return errorResponse(e); }
  },
  // Hourly housekeeping.
  async scheduled(event, env) {
    const t = now();
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires < ?1').bind(t),
      env.DB.prepare('DELETE FROM rate WHERE reset < ?1').bind(t),
      env.DB.prepare('DELETE FROM rooms WHERE updated < ?1').bind(t - 3 * 3600),
      env.DB.prepare('UPDATE users SET online = 0 WHERE online = 1 AND last_seen < ?1').bind(t - ONLINE_WINDOW),
    ]);
  },
};

// Same-origin only. State-changing requests must also carry the X-Nimbus header (a page on another site can't
// add it without a CORS preflight, which this API never grants), and pages shown through the web proxy
// (/p/...) can't use the API even though they share the origin.
function guard(request, url) {
  const origin = request.headers.get('origin'), site = request.headers.get('sec-fetch-site');
  if (origin && origin !== url.origin) fail(403, 'bad_origin', 'Requests must come from Nimbus OS itself.');
  if (site && !['same-origin', 'none'].includes(site)) fail(403, 'bad_origin', 'Requests must come from Nimbus OS itself.');
  const ref = request.headers.get('referer');
  if (ref) { try { const r = new URL(ref); if (r.origin !== url.origin || /^\/(p|scramjet|service)\//.test(r.pathname)) fail(403, 'bad_origin', 'Requests must come from Nimbus OS itself.'); } catch (e) { if (e instanceof HttpError) throw e; } }
  const ws = (request.headers.get('upgrade') || '').toLowerCase() === 'websocket';
  if (ws && !origin) fail(403, 'bad_origin', 'Requests must come from Nimbus OS itself.');
  if (!['GET', 'HEAD'].includes(request.method) && request.headers.get('x-nimbus') !== '1') fail(403, 'csrf', 'Missing request header.');
}

async function context(request, env, ctx, url, params) {
  const c = { request, env, ctx, url, params, ip: clientIP(request), session: null };
  c.session = await loadSession(env, request, url);
  c.user = c.session?.user || null;
  c.auth = () => { if (!c.user) fail(401, 'signed_out', 'Sign in to Nimbus Accounts first.'); return c.user; };
  c.body = () => readJSON(request);
  return c;
}

const ok = (data = {}, headers) => json({ ok: true, ...data }, 200, headers);
const isOnline = u => !!u.online && now() - u.last_seen < ONLINE_WINDOW;
const me = u => publicUser(u, { bio: u.bio, created: u.created });
const hub = (env, uid) => env.HUB.get(env.HUB.idFromName('u:' + uid));
function push(c, uid, payload) {
  c.ctx.waitUntil(hub(c.env, uid).fetch('https://hub/push', { method: 'POST', body: JSON.stringify(payload) }).catch(() => {}));
}
async function userByName(env, username) {
  if (typeof username !== 'string' || !/^[A-Za-z0-9_]{1,20}$/.test(username)) return null;
  return env.DB.prepare('SELECT * FROM users WHERE username = ?1').bind(username).first();
}
async function blockedEither(env, a, b) {
  return !!(await env.DB.prepare('SELECT 1 FROM blocks WHERE (blocker = ?1 AND blocked = ?2) OR (blocker = ?2 AND blocked = ?1) LIMIT 1').bind(a, b).first());
}
const moderators = env => new Set(String(env.MODERATORS || '').toLowerCase().split(/[\s,]+/).filter(Boolean));
const isMod = (env, u) => !!u && moderators(env).has(u.username.toLowerCase());

/* =============================== ACCOUNTS =============================== */
route('GET', '/me', async c => ok({ user: c.user ? { ...me(c.user), moderator: isMod(c.env, c.user) } : null }));

route('GET', '/username/:name', async c => {
  await limit(c.env, 'uname:' + c.ip, 60, 60);
  const name = decodeURIComponent(c.params.name), bad = checkUsername(name);
  if (bad) return ok({ available: false, reason: bad });
  const taken = await c.env.DB.prepare('SELECT 1 FROM users WHERE ukey = ?1 OR username = ?2').bind(skeleton(name), name).first();
  return ok({ available: !taken, reason: taken ? 'That username is taken (or looks too much like one that is).' : null });
});

route('POST', '/register', async c => {
  const b = await c.body();
  const username = String(b.username || '').trim(), uErr = checkUsername(username);
  if (uErr) fail(400, 'bad_username', uErr, { field: 'username' });
  const pErr = checkPassword(b.password, username);
  if (pErr) fail(400, 'bad_password', pErr, { field: 'password' });
  const d = checkDisplayName(b.displayName || username);
  if (d.error) fail(400, 'bad_display_name', d.error, { field: 'displayName' });
  if (d.key !== skeleton(username) && await c.env.DB.prepare('SELECT 1 FROM users WHERE ukey = ?1').bind(d.key).first())
    fail(400, 'bad_display_name', 'That display name looks like another user’s username.', { field: 'displayName' });
  const avatar = JSON.stringify(avatarPreset(b.avatar || { h: Math.floor(Math.random() * 360), g: 'initials' }));
  // Counted only once the request is valid, so typos don't use it up. Schools share one IP, so this is per network, generous.
  await limit(c.env, 'register:' + c.ip, 20, 3600, 'Too many new accounts from this network. Try again later.');
  const pass = await hashPassword(b.password);
  let user;
  try {
    user = await c.env.DB.prepare(`INSERT INTO users (username, ukey, display_name, pass, avatar, created, last_seen) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) RETURNING *`)
      .bind(username, skeleton(username), d.value, pass, avatar, now()).first();
  } catch (e) {
    if (/UNIQUE/i.test(String(e.message))) fail(409, 'taken', 'That username is taken.', { field: 'username' });
    throw e;
  }
  const s = await createSession(c.env, user.id, !!b.remember);
  return ok({ user: me(user) }, { 'set-cookie': sessionCookie(c.url, s.token, s.remember ? SESSION_LONG : undefined) });
});

route('POST', '/login', async c => {
  const b = await c.body();
  const username = String(b.username || '').trim().slice(0, 40), password = String(b.password || '');
  await limit(c.env, 'login-ip:' + c.ip, 120, 600, 'Too many sign-in attempts. Wait a few minutes and try again.');
  await limit(c.env, 'login-user:' + username.toLowerCase(), 10, 900, 'Too many sign-in attempts for this account. Wait 15 minutes and try again.');
  const user = /^[A-Za-z0-9_]{1,20}$/.test(username) ? await userByName(c.env, username) : null;
  if (!(await verifyPassword(password, user?.pass)) || !user) fail(401, 'bad_login', 'That username and password don’t match.');
  const s = await createSession(c.env, user.id, !!b.remember);
  return ok({ user: { ...me(user), moderator: isMod(c.env, user) } }, { 'set-cookie': sessionCookie(c.url, s.token, s.remember ? SESSION_LONG : undefined) });
});

route('POST', '/logout', async c => {
  if (c.session) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?1').bind(c.session.sid).run();
    c.ctx.waitUntil(hub(c.env, c.user.id).fetch('https://hub/close?sid=' + c.session.sid).catch(() => {}));
  }
  return ok({}, { 'set-cookie': clearCookie(c.url) });
});

route('POST', '/logout-all', async c => {
  const u = c.auth();
  await c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1').bind(u.id).run();
  c.ctx.waitUntil(hub(c.env, u.id).fetch('https://hub/close').catch(() => {}));
  return ok({}, { 'set-cookie': clearCookie(c.url) });
});

route('POST', '/me/profile', async c => {
  const u = c.auth(), b = await c.body();
  await limit(c.env, 'profile:' + u.id, 20, 3600);
  const sets = {};
  if ('displayName' in b) {
    const d = checkDisplayName(b.displayName);
    if (d.error) fail(400, 'bad_display_name', d.error, { field: 'displayName' });
    if (d.key !== skeleton(u.username) && await c.env.DB.prepare('SELECT 1 FROM users WHERE ukey = ?1 AND id != ?2').bind(d.key, u.id).first())
      fail(400, 'bad_display_name', 'That display name looks like another user’s username.', { field: 'displayName' });
    sets.display_name = d.value;
  }
  if ('bio' in b) {
    const bio = cleanText(b.bio, 161);
    if (bio.length > 160) fail(400, 'too_long', 'Keep your bio under 160 characters.', { field: 'bio' });
    if (bio && bannedWord(bio)) fail(400, 'blocked_content', 'Your bio contains language that isn’t allowed.', { field: 'bio' });
    sets.bio = bio;
  }
  if ('avatar' in b) sets.avatar = JSON.stringify(avatarPreset(b.avatar));
  const keys = Object.keys(sets);
  if (keys.length) await c.env.DB.prepare(`UPDATE users SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE id = ?1`).bind(u.id, ...keys.map(k => sets[k])).run();
  const fresh = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(u.id).first();
  return ok({ user: { ...me(fresh), moderator: isMod(c.env, fresh) } });
});

// Profile picture: a small image the client has already resized (max 48 KB). The type is taken from the file's
// first bytes, not from what the browser says, and the picture is served back with a no-script policy.
route('PUT', '/me/avatar', async c => {
  const u = c.auth();
  await limit(c.env, 'avatar:' + u.id, 10, 3600);
  const buf = new Uint8Array(await c.request.arrayBuffer());
  if (buf.length < 64 || buf.length > 49152) fail(400, 'bad_image', 'Use a picture smaller than 48 KB (Nimbus shrinks it for you).');
  if (!imageType(buf)) fail(400, 'bad_image', 'Use a PNG, JPEG or WebP picture.');
  await c.env.DB.prepare('UPDATE users SET avatar_img = ?2, avatar_ver = avatar_ver + 1 WHERE id = ?1').bind(u.id, buf).run();
  const fresh = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(u.id).first();
  return ok({ user: me(fresh) });
});
route('DELETE', '/me/avatar', async c => {
  const u = c.auth();
  await c.env.DB.prepare('UPDATE users SET avatar_img = NULL, avatar_ver = 0 WHERE id = ?1').bind(u.id).run();
  const fresh = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(u.id).first();
  return ok({ user: me(fresh) });
});
function imageType(b) {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return null;
}
route('GET', '/avatar/:id', async c => {
  const row = /^\d+$/.test(c.params.id) && await c.env.DB.prepare('SELECT avatar_img FROM users WHERE id = ?1').bind(+c.params.id).first();
  if (!row || !row.avatar_img) return new Response('Not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  const buf = new Uint8Array(row.avatar_img);
  return new Response(buf, { headers: { 'content-type': imageType(buf) || 'application/octet-stream', 'cache-control': 'public, max-age=86400, immutable',
    'content-security-policy': "default-src 'none'; sandbox", 'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin' } });
});

route('POST', '/me/password', async c => {
  const u = c.auth(), b = await c.body();
  await limit(c.env, 'pw:' + u.id, 5, 900, 'Too many attempts. Wait 15 minutes.');
  const row = await c.env.DB.prepare('SELECT pass FROM users WHERE id = ?1').bind(u.id).first();
  if (!(await verifyPassword(String(b.current || ''), row.pass))) fail(401, 'bad_password', 'Your current password isn’t right.', { field: 'current' });
  const err = checkPassword(b.next, u.username);
  if (err) fail(400, 'bad_password', err, { field: 'next' });
  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE users SET pass = ?2 WHERE id = ?1').bind(u.id, await hashPassword(b.next)),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?1 AND id != ?2').bind(u.id, c.session.sid),   // sign out everywhere else
  ]);
  c.ctx.waitUntil(hub(c.env, u.id).fetch('https://hub/close?except=' + c.session.sid).catch(() => {}));
  return ok();
});

route('POST', '/me/delete', async c => {
  const u = c.auth(), b = await c.body();
  await limit(c.env, 'pw:' + u.id, 5, 900, 'Too many attempts. Wait 15 minutes.');
  const row = await c.env.DB.prepare('SELECT pass FROM users WHERE id = ?1').bind(u.id).first();
  if (!(await verifyPassword(String(b.password || ''), row.pass))) fail(401, 'bad_password', 'That password isn’t right.', { field: 'password' });
  // Cascades: sessions, reviews, conversations and messages, blocks and reports by this user.
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM reports WHERE kind = 'user' AND target = ?1").bind(u.id),
    c.env.DB.prepare('DELETE FROM users WHERE id = ?1').bind(u.id),
  ]);
  c.ctx.waitUntil(hub(c.env, u.id).fetch('https://hub/close').catch(() => {}));
  return ok({}, { 'set-cookie': clearCookie(c.url) });
});

/* =============================== USERS =============================== */
route('GET', '/users/search', async c => {
  const u = c.auth();
  await limit(c.env, 'search:' + u.id, 60, 60);
  const q = String(c.url.searchParams.get('q') || '').trim().replace(/^@/, '');
  if (q.length < 2) return ok({ users: [] });
  const like = q.replace(/[\\%_]/g, '\\$&') + '%';
  const rows = await c.env.DB.prepare(`SELECT id, username, display_name, avatar, avatar_ver, online, last_seen FROM users
      WHERE (username LIKE ?1 ESCAPE '\\' OR display_name LIKE ?1 ESCAPE '\\') AND id != ?2
      AND id NOT IN (SELECT blocker FROM blocks WHERE blocked = ?2) ORDER BY (username LIKE ?1 ESCAPE '\\') DESC, length(username) LIMIT 15`).bind(like, u.id).all();
  return ok({ users: rows.results.map(r => publicUser(r, { online: isOnline(r) })) });
});

route('GET', '/users/:username', async c => {
  const viewer = c.auth();
  const u = await userByName(c.env, decodeURIComponent(c.params.username));
  if (!u) fail(404, 'no_user', 'There’s no user with that name.');
  const [reviews, blocked, blockedMe] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS n FROM reviews WHERE user_id = ?1 AND hidden = 0').bind(u.id).first(),
    c.env.DB.prepare('SELECT 1 FROM blocks WHERE blocker = ?1 AND blocked = ?2').bind(viewer.id, u.id).first(),
    c.env.DB.prepare('SELECT 1 FROM blocks WHERE blocker = ?2 AND blocked = ?1').bind(viewer.id, u.id).first(),
  ]);
  if (blockedMe) fail(404, 'no_user', 'There’s no user with that name.');
  return ok({ user: publicUser(u, { bio: u.bio, created: u.created, online: isOnline(u), lastSeen: u.last_seen, reviews: reviews.n, blocked: !!blocked, self: u.id === viewer.id }) });
});

route('POST', '/users/:username/block', async c => {
  const u = c.auth(), t = await userByName(c.env, decodeURIComponent(c.params.username));
  if (!t || t.id === u.id) fail(400, 'bad_user', 'You can’t block that user.');
  await c.env.DB.prepare('INSERT OR IGNORE INTO blocks (blocker, blocked, created) VALUES (?1, ?2, ?3)').bind(u.id, t.id, now()).run();
  return ok({ blocked: true });
});
route('DELETE', '/users/:username/block', async c => {
  const u = c.auth(), t = await userByName(c.env, decodeURIComponent(c.params.username));
  if (t) await c.env.DB.prepare('DELETE FROM blocks WHERE blocker = ?1 AND blocked = ?2').bind(u.id, t.id).run();
  return ok({ blocked: false });
});
route('GET', '/blocks', async c => {
  const u = c.auth();
  const rows = await c.env.DB.prepare('SELECT u.* FROM blocks b JOIN users u ON u.id = b.blocked WHERE b.blocker = ?1 ORDER BY b.created DESC LIMIT 200').bind(u.id).all();
  return ok({ users: rows.results.map(r => publicUser(r)) });
});

async function fileReport(c, kind, target, b) {
  const u = c.auth();
  await limit(c.env, 'report:' + u.id, 20, 3600, 'You’ve sent a lot of reports. Try again later.');
  const reason = REPORT_REASONS.includes(b.reason) ? b.reason : 'other';
  const note = cleanText(b.note, 500);
  const r = await c.env.DB.prepare('INSERT OR IGNORE INTO reports (kind, target, reporter, reason, note, created) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
    .bind(kind, target, u.id, reason, note, now()).run();
  return r.meta.changes > 0;
}
route('POST', '/users/:username/report', async c => {
  const u = c.auth(), t = await userByName(c.env, decodeURIComponent(c.params.username));
  if (!t || t.id === u.id) fail(400, 'bad_user', 'You can’t report that user.');
  const fresh = await fileReport(c, 'user', t.id, await c.body());
  // Automatic safety net: 3 different people reporting someone within a day mutes them for an hour until a moderator looks.
  if (fresh) {
    const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM reports WHERE kind = 'user' AND target = ?1 AND status = 'open' AND created > ?2").bind(t.id, now() - 86400).first();
    if (n.n >= 3) await c.env.DB.prepare('UPDATE users SET muted_until = MAX(muted_until, ?2) WHERE id = ?1').bind(t.id, now() + 3600).run();
  }
  return ok({ reported: true });
});

/* =============================== REVIEWS =============================== */
const reviewOut = (r, viewer) => ({ id: r.id, rating: r.rating, body: r.body, created: r.created, updated: r.updated, hidden: !!r.hidden, mine: !!viewer && r.user_id === viewer.id,
  user: publicUser({ id: r.user_id, username: r.username, display_name: r.display_name, avatar: r.avatar, avatar_ver: r.avatar_ver }) });

route('GET', '/apps/:app/reviews', async c => {
  const app = c.params.app; if (!APP_RE.test(app)) fail(400, 'bad_app', 'Unknown app.');
  await limit(c.env, 'reviews-read:' + c.ip, 120, 60);
  const offset = Math.min(1000, Math.max(0, +c.url.searchParams.get('offset') || 0));
  const viewer = c.user;
  const [stats, list, mine] = await Promise.all([
    c.env.DB.prepare(`SELECT COUNT(*) AS n, AVG(rating) AS avg, SUM(rating = 5) AS s5, SUM(rating = 4) AS s4, SUM(rating = 3) AS s3, SUM(rating = 2) AS s2, SUM(rating = 1) AS s1
        FROM reviews WHERE app = ?1 AND hidden = 0`).bind(app).first(),
    c.env.DB.prepare(`SELECT r.*, u.username, u.display_name, u.avatar, u.avatar_ver FROM reviews r JOIN users u ON u.id = r.user_id
        WHERE r.app = ?1 AND r.hidden = 0 ${viewer ? 'AND r.user_id NOT IN (SELECT blocked FROM blocks WHERE blocker = ?3)' : 'AND ?3 IS NULL'}
        ORDER BY r.updated DESC LIMIT 20 OFFSET ?2`).bind(app, offset, viewer ? viewer.id : null).all(),
    viewer ? c.env.DB.prepare('SELECT r.*, u.username, u.display_name, u.avatar, u.avatar_ver FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.app = ?1 AND r.user_id = ?2').bind(app, viewer.id).first() : null,
  ]);
  return ok({
    app, count: stats.n, average: stats.n ? Math.round(stats.avg * 10) / 10 : null, histogram: [stats.s1 || 0, stats.s2 || 0, stats.s3 || 0, stats.s4 || 0, stats.s5 || 0],
    reviews: list.results.map(r => reviewOut(r, viewer)), mine: mine ? reviewOut(mine, viewer) : null, more: list.results.length === 20, signedIn: !!viewer,
  });
});

route('PUT', '/apps/:app/review', async c => {
  const u = c.auth(), app = c.params.app; if (!APP_RE.test(app)) fail(400, 'bad_app', 'Unknown app.');
  await limit(c.env, 'review:' + u.id, 15, 3600, 'You’ve written a lot of reviews recently. Try again later.');
  const b = await c.body();
  if (!Number.isInteger(b.rating) || b.rating < 1 || b.rating > 5) fail(400, 'bad_rating', 'Choose 1 to 5 stars.', { field: 'rating' });
  const body = await moderate(c.env, u, b.body, { max: 1000, field: 'review', allowLinks: 0 });
  if (body.length < 3) fail(400, 'too_short', 'Write a few words about the app.', { field: 'body' });
  const t = now();
  await c.env.DB.prepare(`INSERT INTO reviews (app, user_id, rating, body, created, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?5)
      ON CONFLICT(app, user_id) DO UPDATE SET rating = ?3, body = ?4, updated = ?5`).bind(app, u.id, b.rating, body, t).run();
  return ok();
});
route('DELETE', '/apps/:app/review', async c => {
  const u = c.auth(), app = c.params.app; if (!APP_RE.test(app)) fail(400, 'bad_app', 'Unknown app.');
  await c.env.DB.prepare('DELETE FROM reviews WHERE app = ?1 AND user_id = ?2').bind(app, u.id).run();
  return ok();
});
route('POST', '/reviews/:id/report', async c => {
  const u = c.auth(), id = +c.params.id;
  const r = Number.isInteger(id) && await c.env.DB.prepare('SELECT id, user_id FROM reviews WHERE id = ?1').bind(id).first();
  if (!r) fail(404, 'no_review', 'That review no longer exists.');
  if (r.user_id === u.id) fail(400, 'own_review', 'You can’t report your own review.');
  if (await fileReport(c, 'review', id, await c.body()))
    await c.env.DB.prepare('UPDATE reviews SET reports = reports + 1, hidden = CASE WHEN reports + 1 >= 3 THEN 1 ELSE hidden END WHERE id = ?1').bind(id).run();
  return ok({ reported: true });
});

/* =============================== CHAT =============================== */
const convSide = (conv, uid) => conv.a === uid ? 'a' : 'b';
async function convFor(c, id) {
  const u = c.auth();
  const conv = Number.isInteger(id) && await c.env.DB.prepare('SELECT * FROM convs WHERE id = ?1 AND (a = ?2 OR b = ?2)').bind(id, u.id).first();
  if (!conv) fail(404, 'no_conv', 'Conversation not found.');   // same answer whether it doesn't exist or isn't yours
  return conv;
}
const msgOut = m => ({ id: m.id, conv: m.conv, sender: m.sender, kind: m.kind, body: m.kind === 'invite' ? safeJSON(m.body, null) : m.body, created: m.created });

route('GET', '/chat/convs', async c => {
  const u = c.auth();
  const rows = await c.env.DB.prepare(`SELECT c.id, c.updated, c.last_msg,
        CASE WHEN c.a = ?1 THEN c.a_read ELSE c.b_read END AS my_read,
        u.id AS uid, u.username, u.display_name, u.avatar, u.avatar_ver, u.online, u.last_seen,
        m.body, m.kind, m.sender, m.created AS mcreated,
        (SELECT COUNT(*) FROM messages mm WHERE mm.conv = c.id AND mm.sender != ?1 AND mm.id > CASE WHEN c.a = ?1 THEN c.a_read ELSE c.b_read END) AS unread,
        EXISTS (SELECT 1 FROM blocks WHERE blocker = ?1 AND blocked = u.id) AS blocked
      FROM convs c JOIN users u ON u.id = CASE WHEN c.a = ?1 THEN c.b ELSE c.a END
      LEFT JOIN messages m ON m.id = c.last_msg
      WHERE c.id IN (SELECT id FROM convs WHERE a = ?1 UNION ALL SELECT id FROM convs WHERE b = ?1)
        AND c.last_msg > CASE WHEN c.a = ?1 THEN c.a_cleared ELSE c.b_cleared END
      ORDER BY c.updated DESC LIMIT 100`).bind(u.id).all();
  return ok({ convs: rows.results.map(r => ({
    id: r.id, updated: r.updated, unread: r.unread, blocked: !!r.blocked,
    with: publicUser({ id: r.uid, username: r.username, display_name: r.display_name, avatar: r.avatar, avatar_ver: r.avatar_ver }, { online: isOnline(r) }),
    last: r.body == null ? null : { kind: r.kind, body: r.kind === 'invite' ? safeJSON(r.body, null) : r.body, mine: r.sender === u.id, created: r.mcreated },
  })) });
});

route('GET', '/chat/with/:username', async c => {
  const u = c.auth(), t = await userByName(c.env, decodeURIComponent(c.params.username));
  if (!t || t.id === u.id) fail(404, 'no_user', 'There’s no user with that name.');
  if (await c.env.DB.prepare('SELECT 1 FROM blocks WHERE blocker = ?1 AND blocked = ?2').bind(t.id, u.id).first()) fail(404, 'no_user', 'There’s no user with that name.');
  const [a, b] = u.id < t.id ? [u.id, t.id] : [t.id, u.id];
  const conv = await c.env.DB.prepare('SELECT id FROM convs WHERE a = ?1 AND b = ?2').bind(a, b).first();
  return ok({ conv: conv ? conv.id : null, with: publicUser(t, { online: isOnline(t) }) });
});

route('GET', '/chat/convs/:id/messages', async c => {
  const u = c.auth(), conv = await convFor(c, +c.params.id), side = convSide(conv, u.id);
  const before = +c.url.searchParams.get('before') || 2 ** 53, cleared = conv[side + '_cleared'];
  const rows = await c.env.DB.prepare('SELECT * FROM messages WHERE conv = ?1 AND id > ?2 AND id < ?3 ORDER BY id DESC LIMIT 50').bind(conv.id, cleared, before).all();
  const other = await c.env.DB.prepare('SELECT * FROM users WHERE id = ?1').bind(side === 'a' ? conv.b : conv.a).first();
  const blocked = await c.env.DB.prepare('SELECT 1 FROM blocks WHERE blocker = ?1 AND blocked = ?2').bind(u.id, other.id).first();
  return ok({ messages: rows.results.reverse().map(msgOut), more: rows.results.length === 50, theirRead: conv[(side === 'a' ? 'b' : 'a') + '_read'],
    with: publicUser(other, { online: isOnline(other), lastSeen: other.last_seen }), blocked: !!blocked });
});

async function sendMessage(c, target, kind, body) {
  const u = c.auth();
  if (target.id === u.id) fail(400, 'self', 'You can’t message yourself.');
  if (await blockedEither(c.env, u.id, target.id)) fail(403, 'blocked', 'You can’t message this user.');
  await limit(c.env, 'msg-min:' + u.id, 20, 60, 'You’re sending messages too fast. Slow down.');
  await limit(c.env, 'msg-day:' + u.id, 600, 86400, 'You’ve hit today’s message limit.');
  const [a, b] = u.id < target.id ? [u.id, target.id] : [target.id, u.id];
  let conv = await c.env.DB.prepare('SELECT * FROM convs WHERE a = ?1 AND b = ?2').bind(a, b).first();
  if (!conv) {
    await limit(c.env, 'conv-new:' + u.id, now() - u.created < 86400 ? 5 : 15, 3600, 'You’ve started a lot of new conversations. Try again later.');
    conv = await c.env.DB.prepare('INSERT INTO convs (a, b, updated) VALUES (?1, ?2, ?3) ON CONFLICT(a, b) DO UPDATE SET updated = updated RETURNING *').bind(a, b, now()).first();
  }
  if (kind === 'text') {
    const dup = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE sender = ?1 AND body = ?2 AND created > ?3').bind(u.id, body, now() - 60).first();
    if (dup.n >= 2) fail(400, 'spam', 'You already sent that. Try saying something new.');
  }
  const t = now(), side = convSide(conv, u.id);
  const msg = await c.env.DB.prepare('INSERT INTO messages (conv, sender, kind, body, created) VALUES (?1, ?2, ?3, ?4, ?5) RETURNING *').bind(conv.id, u.id, kind, body, t).first();
  await c.env.DB.prepare(`UPDATE convs SET last_msg = ?2, updated = ?3, ${side}_read = ?2 WHERE id = ?1`).bind(conv.id, msg.id, t).run();
  const out = msgOut(msg);
  push(c, target.id, { t: 'msg', message: out, from: publicUser(u, { online: true }) });
  push(c, u.id, { t: 'msg', message: out, to: publicUser(target) });
  return out;
}
route('POST', '/chat/send', async c => {
  const u = c.auth(), b = await c.body();
  const target = await userByName(c.env, String(b.to || ''));
  if (!target) fail(404, 'no_user', 'There’s no user with that name.');
  const body = await moderate(c.env, u, b.body, { max: 2000, field: 'message', allowLinks: 2 });
  return ok({ message: await sendMessage(c, target, 'text', body) });
});
route('POST', '/chat/convs/:id/read', async c => {
  const u = c.auth(), conv = await convFor(c, +c.params.id), side = convSide(conv, u.id);
  await c.env.DB.prepare(`UPDATE convs SET ${side}_read = MAX(${side}_read, last_msg) WHERE id = ?1`).bind(conv.id).run();
  push(c, u.id, { t: 'read', conv: conv.id });
  push(c, side === 'a' ? conv.b : conv.a, { t: 'seen', conv: conv.id, upto: conv.last_msg });
  return ok();
});
// "Delete conversation" removes it from your list only; the other person keeps their copy.
route('POST', '/chat/convs/:id/clear', async c => {
  const u = c.auth(), conv = await convFor(c, +c.params.id), side = convSide(conv, u.id);
  await c.env.DB.prepare(`UPDATE convs SET ${side}_cleared = last_msg, ${side}_read = last_msg WHERE id = ?1`).bind(conv.id).run();
  push(c, u.id, { t: 'cleared', conv: conv.id });
  return ok();
});
route('POST', '/chat/messages/:id/report', async c => {
  const u = c.auth(), id = +c.params.id;
  const m = Number.isInteger(id) && await c.env.DB.prepare('SELECT m.id, m.sender FROM messages m JOIN convs c ON c.id = m.conv WHERE m.id = ?1 AND (c.a = ?2 OR c.b = ?2)').bind(id, u.id).first();
  if (!m || m.sender === u.id) fail(404, 'no_message', 'You can only report messages sent to you.');
  await fileReport(c, 'message', id, await c.body());
  return ok({ reported: true });
});

route('GET', '/hub', async c => {
  const u = c.auth();
  if ((c.request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') fail(426, 'upgrade', 'Expected a WebSocket.');
  const headers = new Headers(c.request.headers);
  headers.set('x-uid', String(u.id)); headers.set('x-sid', c.session.sid);
  return hub(c.env, u.id).fetch(new Request('https://hub/ws', { headers }));
});

route('GET', '/presence', async c => {
  c.auth();
  const ids = String(c.url.searchParams.get('ids') || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 50);
  if (!ids.length) return ok({ online: {} });
  const rows = await c.env.DB.prepare(`SELECT id, online, last_seen FROM users WHERE id IN (${ids.map((_, i) => '?' + (i + 1)).join(',')})`).bind(...ids).all();
  return ok({ online: Object.fromEntries(rows.results.map(r => [r.id, { online: isOnline(r), lastSeen: r.last_seen }])) });
});

/* =============================== MULTIPLAYER =============================== */
const room = (env, code) => env.ROOM.get(env.ROOM.idFromName('room:' + code));
const validCode = code => typeof code === 'string' && /^[A-Z2-9]{6}$/.test(code.toUpperCase()) ? code.toUpperCase() : null;
async function createRoom(c, game, isPublic) {
  const u = c.auth();
  if (!GAMES[game]) fail(400, 'bad_game', 'Unknown game.');
  await limit(c.env, 'room-new:' + u.id, 12, 600, 'You’ve opened a lot of rooms. Wait a few minutes.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map(b => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join('');
    const r = await room(c.env, code).fetch('https://room/init', { method: 'POST', body: JSON.stringify({ code, game, public: isPublic, host: { id: u.id, name: u.display_name } }) });
    if (r.ok) return code;
  }
  fail(500, 'room_failed', 'Couldn’t open a room. Try again.');
}
route('GET', '/rooms', async c => {
  await limit(c.env, 'rooms-list:' + c.ip, 120, 60);
  const game = c.url.searchParams.get('game');
  const rows = await c.env.DB.prepare(`SELECT code, game, host_name, players, max, status, updated FROM rooms
      WHERE public = 1 AND status != 'finished' AND players > 0 AND updated > ?1 ${GAMES[game] ? 'AND game = ?2' : 'AND ?2 IS NULL'}
      ORDER BY status = 'waiting' DESC, players < max DESC, updated DESC LIMIT 40`).bind(now() - 1800, GAMES[game] ? game : null).all();
  return ok({ rooms: rows.results.map(r => ({ code: r.code, game: r.game, name: GAMES[r.game]?.name, host: r.host_name, players: r.players, max: r.max, status: r.status })) });
});
route('POST', '/rooms', async c => {
  const b = await c.body();
  return ok({ code: await createRoom(c, b.game, b.public !== false) });
});
route('POST', '/rooms/quick', async c => {
  const u = c.auth(), b = await c.body();
  if (!GAMES[b.game]) fail(400, 'bad_game', 'Unknown game.');
  const open = await c.env.DB.prepare(`SELECT code FROM rooms WHERE public = 1 AND game = ?1 AND players < max AND players > 0 AND updated > ?2 AND host != ?3
      AND (status = 'waiting' OR ?4 = 1) AND host NOT IN (SELECT blocked FROM blocks WHERE blocker = ?3) AND host NOT IN (SELECT blocker FROM blocks WHERE blocked = ?3)
      ORDER BY players DESC, updated DESC LIMIT 1`).bind(b.game, now() - 600, u.id, GAMES[b.game].lateJoin ? 1 : 0).first();
  return ok({ code: open ? open.code : await createRoom(c, b.game, true), created: !open });
});
route('GET', '/rooms/:code', async c => {
  const code = validCode(c.params.code); if (!code) fail(404, 'no_room', 'Check the room code: it’s 6 letters and numbers.');
  await limit(c.env, 'room-peek:' + c.ip, 60, 60);
  const r = await room(c.env, code).fetch('https://room/info');
  if (!r.ok) fail(404, 'no_room', 'That room doesn’t exist or has closed.');
  return ok({ room: await r.json() });
});
route('GET', '/rooms/:code/ws', async c => {
  const u = c.auth(), code = validCode(c.params.code);
  if (!code) fail(404, 'no_room', 'That room doesn’t exist.');
  if ((c.request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') fail(426, 'upgrade', 'Expected a WebSocket.');
  await limit(c.env, 'room-ws:' + u.id, 40, 60);
  const headers = new Headers(c.request.headers);
  headers.set('x-uid', String(u.id)); headers.set('x-username', u.username); headers.set('x-name', encodeURIComponent(u.display_name));
  headers.set('x-avatar', JSON.stringify(publicUser(u).avatar));
  return room(c.env, code).fetch(new Request('https://room/ws', { headers }));
});
route('POST', '/rooms/:code/invite', async c => {
  const u = c.auth(), code = validCode(c.params.code), b = await c.body();
  if (!code) fail(404, 'no_room', 'That room doesn’t exist.');
  await limit(c.env, 'invite:' + u.id, 20, 600, 'You’ve sent a lot of invites. Wait a few minutes.');
  const r = await room(c.env, code).fetch('https://room/info');
  if (!r.ok) fail(404, 'no_room', 'That room has closed.');
  const info = await r.json(), target = await userByName(c.env, String(b.username || ''));
  if (!target) fail(404, 'no_user', 'There’s no user with that name.');
  return ok({ message: await sendMessage(c, target, 'invite', JSON.stringify({ code, game: info.game, name: info.name })) });
});

/* =============================== MODERATION =============================== */
// Moderators are the usernames listed in the MODERATORS variable (comma separated).
function needMod(c) { const u = c.auth(); if (!isMod(c.env, u)) fail(403, 'forbidden', 'Moderators only.'); return u; }
route('GET', '/mod/reports', async c => {
  needMod(c);
  const rows = await c.env.DB.prepare(`SELECT r.kind, r.target, COUNT(*) AS n, GROUP_CONCAT(DISTINCT r.reason) AS reasons, MAX(r.created) AS latest,
        GROUP_CONCAT(r.note, ' | ') AS notes FROM reports r WHERE r.status = 'open' GROUP BY r.kind, r.target ORDER BY n DESC, latest DESC LIMIT 100`).all();
  const items = [];
  for (const r of rows.results) {
    let subject = null;
    if (r.kind === 'review') subject = await c.env.DB.prepare('SELECT r.id, r.app, r.rating, r.body, r.hidden, u.username FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.id = ?1').bind(r.target).first();
    else if (r.kind === 'message') subject = await c.env.DB.prepare('SELECT m.id, m.body, m.created, u.username FROM messages m JOIN users u ON u.id = m.sender WHERE m.id = ?1').bind(r.target).first();
    else subject = await c.env.DB.prepare('SELECT id, username, display_name, bio, muted_until, strikes FROM users WHERE id = ?1').bind(r.target).first();
    items.push({ kind: r.kind, target: r.target, count: r.n, reasons: (r.reasons || '').split(','), notes: (r.notes || '').slice(0, 600), latest: r.latest, subject });
  }
  return ok({ items });
});
route('POST', '/mod/action', async c => {
  needMod(c);
  const b = await c.body(), target = +b.target, kind = b.kind;
  if (!['review', 'user', 'message'].includes(kind) || !Number.isInteger(target)) fail(400, 'bad_request', 'Bad request.');
  const DB = c.env.DB, stmts = [DB.prepare("UPDATE reports SET status = 'closed' WHERE kind = ?1 AND target = ?2").bind(kind, target)];
  if (b.action === 'remove' && kind === 'review') stmts.push(DB.prepare('DELETE FROM reviews WHERE id = ?1').bind(target));
  else if (b.action === 'remove' && kind === 'message') stmts.push(DB.prepare("UPDATE messages SET body = '[removed by a moderator]', kind = 'text' WHERE id = ?1").bind(target));
  else if (b.action === 'restore' && kind === 'review') stmts.push(DB.prepare('UPDATE reviews SET hidden = 0, reports = 0 WHERE id = ?1').bind(target));
  else if (b.action === 'mute' && kind === 'user') stmts.push(DB.prepare('UPDATE users SET muted_until = ?2 WHERE id = ?1').bind(target, now() + 86400));
  else if (b.action === 'ban' && kind === 'user') stmts.push(DB.prepare('DELETE FROM users WHERE id = ?1').bind(target));
  else if (b.action !== 'dismiss') fail(400, 'bad_action', 'Unknown action.');
  await DB.batch(stmts);
  if (b.action === 'ban') c.ctx.waitUntil(hub(c.env, target).fetch('https://hub/close').catch(() => {}));
  return ok();
});

route('GET', '/games', async () => ok({ games: Object.values(GAMES).map(g => ({ id: g.id, name: g.name, min: g.min, max: g.max })) }));
