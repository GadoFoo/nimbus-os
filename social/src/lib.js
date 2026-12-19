// Shared helpers for the Nimbus Social Worker: responses, crypto, sessions, rate limits, validation, moderation.

export const now = () => Math.floor(Date.now() / 1000);

export class HttpError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
export const fail = (status, code, message, extra) => { throw new HttpError(status, code, message, extra); };

const SEC_HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
};
export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...SEC_HEADERS, ...headers } });
}
export function errorResponse(e) {
  if (e instanceof HttpError) return json({ ok: false, error: e.code, message: e.message, ...(e.extra || {}) }, e.status, e.status === 429 && e.extra?.retryAfter ? { 'retry-after': String(e.extra.retryAfter) } : {});
  console.error('unhandled', e && e.stack || e);
  return json({ ok: false, error: 'server_error', message: 'Something went wrong on the Nimbus server. Try again.' }, 500);
}

export async function readJSON(request, max = 16384) {
  const len = +(request.headers.get('content-length') || 0);
  if (len > max) fail(413, 'too_large', 'That request is too large.');
  const text = await request.text();
  if (text.length > max) fail(413, 'too_large', 'That request is too large.');
  try { const v = JSON.parse(text || '{}'); if (v && typeof v === 'object' && !Array.isArray(v)) return v; } catch {}
  fail(400, 'bad_json', 'The request was not valid.');
}

/* ---------------- crypto ---------------- */
const enc = new TextEncoder();
export const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
export const randomToken = (bytes = 32) => b64u(crypto.getRandomValues(new Uint8Array(bytes)));
export async function sha256hex(s) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
}
// PBKDF2-SHA256. 100,000 iterations is the most the Workers runtime allows.
const PBKDF2_ITER = 100000;
async function pbkdf2(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256));
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-sha256$${PBKDF2_ITER}$${b64u(salt)}$${b64u(await pbkdf2(password, salt, PBKDF2_ITER))}`;
}
const DUMMY = 'pbkdf2-sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
// Constant-time check. With stored = null (unknown user) it still does the full hash, so timing doesn't reveal which usernames exist.
export async function verifyPassword(password, stored) {
  const [alg, iter, salt, hash] = (stored || DUMMY).split('$');
  if (alg !== 'pbkdf2-sha256') return false;
  const got = await pbkdf2(password, unb64u(salt), +iter), want = unb64u(hash);
  if (got.length !== want.length) return false;
  const same = crypto.subtle.timingSafeEqual ? crypto.subtle.timingSafeEqual(got, want) : got.every((b, i) => b === want[i]);
  return !!stored && same;
}

/* ---------------- sessions ---------------- */
const DAY = 86400;
export const SESSION_SHORT = DAY / 2;   // "Remember me" off: 12 hours, cookie ends with the browser
export const SESSION_LONG = 30 * DAY;   // "Remember me" on: 30 days, extended while in use
export const cookieName = url => url.protocol === 'https:' ? '__Host-nimbus_s' : 'nimbus_s';
export function sessionCookie(url, token, maxAge) {
  const parts = [`${cookieName(url)}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict'];
  if (url.protocol === 'https:') parts.push('Secure');
  if (maxAge !== undefined) parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}
export const clearCookie = url => sessionCookie(url, '', 0);
export function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}
export async function createSession(env, userId, remember) {
  const token = randomToken(32), t = now(), ttl = remember ? SESSION_LONG : SESSION_SHORT;
  await env.DB.prepare('INSERT INTO sessions (id, user_id, created, expires, remember, seen) VALUES (?1, ?2, ?3, ?4, ?5, ?3)')
    .bind(await sha256hex(token), userId, t, t + ttl, remember ? 1 : 0).run();
  return { token, ttl, remember };
}
// Returns { user, sid } or null. Extends "remember me" sessions at most once a day.
export async function loadSession(env, request, url) {
  const token = readCookie(request, cookieName(url));
  if (!token || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const sid = await sha256hex(token), t = now();
  const row = await env.DB.prepare(`SELECT s.id AS sid, s.expires, s.remember, s.seen, u.id, u.username, u.display_name, u.avatar, u.avatar_ver, u.bio,
      u.created, u.muted_until, u.strikes FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?1`).bind(sid).first();
  if (!row) return null;
  if (row.expires <= t) { await env.DB.prepare('DELETE FROM sessions WHERE id = ?1').bind(sid).run(); return null; }
  let refresh = null;
  if (t - row.seen > DAY) {
    const expires = row.remember ? t + SESSION_LONG : row.expires;
    await env.DB.prepare('UPDATE sessions SET seen = ?2, expires = ?3 WHERE id = ?1').bind(sid, t, expires).run();
    if (row.remember) refresh = sessionCookie(url, token, SESSION_LONG);
  }
  return { sid, refresh, user: row };
}

/* ---------------- rate limits (fixed window, stored in D1) ---------------- */
export async function limit(env, key, max, windowSec, message = 'You’re doing that too often. Wait a moment and try again.') {
  const t = now();
  const r = await env.DB.prepare(`INSERT INTO rate (k, n, reset) VALUES (?1, 1, ?2)
      ON CONFLICT(k) DO UPDATE SET n = CASE WHEN reset <= ?3 THEN 1 ELSE n + 1 END, reset = CASE WHEN reset <= ?3 THEN ?2 ELSE reset END
      RETURNING n, reset`).bind(key, t + windowSec, t).first();
  if (r.n > max) fail(429, 'rate_limited', message, { retryAfter: Math.max(1, r.reset - t) });
}
export const clientIP = request => request.headers.get('cf-connecting-ip') || '0.0.0.0';

/* ---------------- validation ---------------- */
export const USERNAME_RE = /^[a-z0-9_]{3,20}$/i;
const RESERVED = ['admin', 'administrator', 'mod', 'moderator', 'nimbus', 'nimbusos', 'system', 'support', 'staff', 'official', 'root', 'owner',
  'help', 'security', 'deleteduser', 'deleted', 'anonymous', 'null', 'undefined', 'everyone', 'here', 'dealer', 'cloudflare', 'teacher', 'principal'];
// Folds lookalikes so "Adm1n", "ADMIN" and "a_d_m_i_n" all compare equal.
export function skeleton(s) {
  return String(s).normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[0@4]/g, c => ({ 0: 'o', '@': 'a', 4: 'a' })[c]).replace(/[1!|]/g, 'l').replace(/3/g, 'e').replace(/[5$]/g, 's').replace(/7/g, 't')
    .replace(/[^a-z0-9]/g, '').replace(/i/g, 'l').replace(/rn/g, 'm').replace(/vv/g, 'w');
}
export function checkUsername(name) {
  if (typeof name !== 'string' || !USERNAME_RE.test(name)) return 'Use 3–20 letters, numbers or underscores.';
  const k = skeleton(name);
  if (RESERVED.some(r => k === skeleton(r) || (r.length >= 5 && k.includes(skeleton(r))))) return 'That username is reserved.';
  if (bannedWord(name)) return 'Choose a different username.';
  return null;
}
export function cleanText(s, max) {
  return String(s ?? '').normalize('NFC')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')   // control, zero-width, bidi overrides
    .replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}
export function checkDisplayName(name) {
  const d = cleanText(name, 40).replace(/\s+/g, ' ');
  if (d.length < 1 || d.length > 32) return { error: 'Display names are 1–32 characters.' };
  const k = skeleton(d);
  if (!k) return { error: 'Use at least one letter or number.' };
  if (RESERVED.some(r => skeleton(r).length >= 4 && k.includes(skeleton(r)))) return { error: 'Display names can’t look like staff or system accounts.' };
  if (bannedWord(d)) return { error: 'Choose a different display name.' };
  return { value: d, key: k };
}
export function checkPassword(pw, username) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Use at least 8 characters.';
  if (pw.length > 128) return 'Use at most 128 characters.';
  if (username && pw.toLowerCase().includes(String(username).toLowerCase())) return 'Don’t use your username in your password.';
  if (/^(.)\1+$/.test(pw) || ['password', 'password1', '12345678', '123456789', 'qwertyui', 'iloveyou', 'nimbusos1', '11111111', 'abcdefgh', 'letmein1'].includes(pw.toLowerCase())) return 'That password is too easy to guess.';
  return null;
}
export function avatarPreset(a) {
  const h = Number.isInteger(a?.h) && a.h >= 0 && a.h < 360 ? a.h : 250;
  const g = typeof a?.g === 'string' && /^[a-z]{2,12}$/.test(a.g) ? a.g : 'initials';
  return { h, g };
}
export function publicUser(u, extra = {}) {
  return {
    id: u.id, username: u.username, displayName: u.display_name,
    avatar: { ...avatarPreset(safeJSON(u.avatar)), img: u.avatar_ver ? `/api/social/avatar/${u.id}?v=${u.avatar_ver}` : null },
    ...extra,
  };
}
export function safeJSON(s, d = {}) { try { return JSON.parse(s); } catch { return d; } }

/* ---------------- moderation ---------------- */
// Slurs and threats are refused outright; ordinary swear words are masked. Matching is on a
// folded copy of the text so spacing and character swaps ("k y s", "f4g") don't get around it.
const SLURS = ['nigger', 'nigga', 'faggot', 'fagot', 'retard', 'tranny', 'kike', 'chink', 'spic', 'wetback', 'beaner', 'gook', 'coon', 'dyke', 'raghead', 'towelhead'];
const THREATS = [/\bk\s*y\s*s\b/i, /kill\s*(your|ur)\s*self/i, /go\s+die\b/i, /\bi('?ll| will)\s+(kill|hurt)\s+(you|u)\b/i, /hang\s*(your|ur)\s*self/i];
const SWEARS = ['fuck', 'shit', 'bitch', 'cunt', 'dick', 'pussy', 'whore', 'slut', 'bastard', 'asshole', 'porn', 'nude', 'nudes', 'sex'];
// Short slurs only match as whole words ("spic" but not "spice"); longer ones also match with the letters spaced out.
export function bannedWord(text) {
  const folded = String(text).normalize('NFKD').toLowerCase().replace(/[0@4]/g, c => ({ 0: 'o', '@': 'a', 4: 'a' })[c]).replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[5$]/g, 's');
  const words = ' ' + folded.replace(/[^a-z]+/g, ' ').trim() + ' ', flat = folded.replace(/[^a-z]/g, '');
  const plural = w => [w, w + 's', w + 'z', w + 'es'];
  if (SLURS.some(w => plural(w).some(p => words.includes(' ' + p + ' ')) || (w.length >= 6 && flat.includes(w)))) return true;
  return THREATS.some(re => re.test(folded));
}
export function maskSwears(text) {
  return text.replace(/[A-Za-z]+/g, w => SWEARS.some(s => w.toLowerCase() === s || (s.length >= 4 && w.toLowerCase().startsWith(s))) ? w[0] + '*'.repeat(w.length - 1) : w);
}
const LINK_RE = /\bhttps?:\/\/|\bwww\.|\b[a-z0-9-]+\.(com|net|org|io|gg|xyz|ru|tk|ly|me|co|app|link|site|online|top)\b/gi;
// Returns cleaned text or throws. Records a strike and mutes repeat offenders for 15 minutes.
export async function moderate(env, user, raw, { max, field = 'message', allowLinks = 2 }) {
  if (user.muted_until > now()) fail(403, 'muted', `You can’t post right now because of earlier messages that broke the rules. Try again in ${Math.ceil((user.muted_until - now()) / 60)} min.`);
  const text = cleanText(raw, max + 1);
  if (!text) fail(400, 'empty', `Write a ${field} first.`);
  if (text.length > max) fail(400, 'too_long', `Keep your ${field} under ${max} characters.`);
  if (bannedWord(text)) {
    const strikes = (user.strikes || 0) + 1;
    await env.DB.prepare('UPDATE users SET strikes = ?2, muted_until = ?3 WHERE id = ?1').bind(user.id, strikes, strikes % 3 === 0 ? now() + 900 : 0).run();
    fail(400, 'blocked_content', `That ${field} contains language that isn’t allowed on Nimbus (slurs, threats or harassment). It wasn’t sent.`);
  }
  const links = (text.match(LINK_RE) || []).length;
  if (links > allowLinks) fail(400, 'spam', `Too many links. Include at most ${allowLinks}.`);
  if (links && now() - user.created < 600) fail(400, 'spam', 'New accounts can post links after 10 minutes.');
  if (/(.)\1{14,}/.test(text) || (text.length > 40 && text.replace(/[^A-Z]/g, '').length / text.replace(/[^A-Za-z]/g, '').length > .85)) fail(400, 'spam', 'That looks like spam. Try writing it normally.');
  return maskSwears(text);
}
