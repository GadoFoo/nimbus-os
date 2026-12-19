// End-to-end test of the Nimbus Social API against a running Worker (local: npm run dev in social/).
//   node test/api.test.mjs [base]        base defaults to http://127.0.0.1:8787
// Uses fresh random usernames each run, so it can run against the same database repeatedly.
const BASE = (process.argv[2] || 'http://127.0.0.1:8787').replace(/\/$/, '');
const API = BASE + '/api/social';
const ORIGIN = new URL(BASE).origin;
let fails = 0, checks = 0;
const ok = (cond, msg, extra) => { checks++; if (!cond) { fails++; console.log('FAIL', msg, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : ''); } else if (process.env.VERBOSE) console.log('ok  ', msg); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const tag = Math.random().toString(36).slice(2, 6);
const APP = 'testapp-' + tag;   // fresh app id per run

class Client {
  constructor(name) { this.name = name; this.cookie = ''; }
  async req(method, path, body, { headers = {}, raw } = {}) {
    const h = { origin: ORIGIN, 'x-nimbus': '1', ...headers };
    if (this.cookie) h.cookie = this.cookie;
    let payload;
    if (raw) { payload = raw; } else if (body !== undefined) { payload = JSON.stringify(body); h['content-type'] = 'application/json'; }
    const r = await fetch(API + path, { method, headers: h, body: payload });
    const sc = r.headers.get('set-cookie');
    if (sc) { const m = sc.match(/^([^=]+)=([^;]*)/); this.cookie = m && m[2] ? `${m[1]}=${m[2]}` : ''; }
    const type = r.headers.get('content-type') || '';
    return { status: r.status, data: type.includes('json') ? await r.json() : null, headers: r.headers };
  }
  get(p, o) { return this.req('GET', p, undefined, o); }
  post(p, b, o) { return this.req('POST', p, b ?? {}, o); }
  put(p, b, o) { return this.req('PUT', p, b, o); }
  del(p, o) { return this.req('DELETE', p, undefined, o); }
  ws(path) {
    const url = API.replace(/^http/, 'ws') + path;
    const sock = new WebSocket(url, { headers: { origin: ORIGIN, cookie: this.cookie } });
    const inbox = [], history = [];
    let waiters = [];
    sock.onmessage = e => { const m = JSON.parse(e.data); inbox.push(m); history.push(m); waiters = waiters.filter(w => !w(m)); };
    const opened = new Promise((res, rej) => { sock.onopen = res; sock.onerror = () => rej(new Error('ws error ' + path)); });
    const wait = (pred, ms = 5000) => new Promise((res, rej) => {
      const hit = inbox.find(pred); if (hit) { inbox.splice(inbox.indexOf(hit), 1); return res(hit); }
      const t = setTimeout(() => { waiters = waiters.filter(w => w !== fn); rej(new Error('timeout waiting on ' + path)); }, ms);
      const fn = m => { if (!pred(m)) return false; clearTimeout(t); inbox.splice(inbox.indexOf(m), 1); res(m); return true; };
      waiters.push(fn);
    });
    const last = async (pred = () => true, ms = 400) => { await sleep(ms); for (let i = history.length - 1; i >= 0; i--) if (pred(history[i])) return history[i]; return null; };
    return { sock, opened, wait, last, inbox, send: m => sock.send(JSON.stringify(m)), close: () => sock.close() };
  }
}

const u = n => `${n}_${tag}`;
const A = new Client('alice'), B = new Client('bob'), C = new Client('carol'), M = new Client('mod');
const PW = 'violet-otter-42';

// ---------- accounts ----------
ok((await A.get('/me')).data.user === null, 'signed out by default');
ok((await A.get('/username/admin')).data.available === false, 'reserved username');
ok((await A.get('/username/' + u('alice'))).data.available === true, 'free username available');
ok((await A.post('/register', { username: u('alice'), password: 'password' })).data.error === 'bad_password', 'weak password rejected');
ok((await A.post('/register', { username: 'x', password: PW })).data.error === 'bad_username', 'short username rejected');
let r = await A.post('/register', { username: u('alice'), password: PW, displayName: 'Alice <b>A</b>', remember: true });
ok(r.status === 200 && r.data.user.username === u('alice'), 'register alice', r.data);
ok(/HttpOnly/.test(r.headers.get('set-cookie')) && /SameSite=Strict/.test(r.headers.get('set-cookie')) && /Max-Age=2592000/.test(r.headers.get('set-cookie')), 'session cookie flags (HttpOnly, SameSite, remember 30d)');
ok(r.data.user.displayName === 'Alice <b>A</b>', 'display name stored as plain text (escaped on output by the client)');
ok((await B.post('/register', { username: u('alice').toUpperCase(), password: PW })).status === 409 || (await B.get('/username/' + u('alice').toUpperCase())).data.available === false, 'case-insensitive unique usernames');
ok((await B.get('/username/' + u('a1ice'))).data.available === false, 'lookalike username (a1ice) blocked');
ok((await B.post('/register', { username: u('bob'), password: PW })).status === 200, 'register bob');
ok((await C.post('/register', { username: u('carol'), password: PW })).status === 200, 'register carol');
r = await M.post('/register', { username: 'mod_tester', password: PW });
if (r.status !== 200) r = await M.post('/login', { username: 'mod_tester', password: PW });
ok(r.status === 200, 'moderator account ready', r.data);

// CSRF / origin protections
ok((await A.post('/me/profile', { bio: 'x' }, { headers: { 'x-nimbus': '' } })).status === 403, 'missing X-Nimbus header rejected');
ok((await A.post('/me/profile', { bio: 'x' }, { headers: { origin: 'https://evil.example' } })).status === 403, 'foreign Origin rejected');
ok((await A.get('/me', { headers: { referer: ORIGIN + '/p/https://evil.example/' } })).status === 403, 'proxied-page referer rejected');

// login + throttling
const L = new Client('login');
ok((await L.post('/login', { username: u('alice'), password: 'nope-nope' })).status === 401, 'wrong password rejected');
ok((await L.post('/login', { username: u('nobody'), password: 'nope-nope' })).data.message === (await L.post('/login', { username: u('alice'), password: 'nope-nope2' })).data.message, 'same error for unknown user and wrong password');
r = await L.post('/login', { username: u('alice'), password: PW });
ok(r.status === 200 && !/Max-Age/.test(r.headers.get('set-cookie')), 'login without remember: browser-session cookie');
ok((await L.get('/me')).data.user.username === u('alice'), 'second session works');
let limited = false;
for (let i = 0; i < 12; i++) if ((await new Client('x').post('/login', { username: u('carol'), password: 'wrong-' + i })).status === 429) limited = true;
ok(limited, 'login attempts per account are rate limited');

// profile
ok((await A.post('/me/profile', { displayName: u('bob') })).data.error === 'bad_display_name', 'display name can’t copy another username');
ok((await A.post('/me/profile', { displayName: 'Nimbus Admin' })).data.error === 'bad_display_name', 'display name can’t look like staff');
r = await A.post('/me/profile', { displayName: 'Alice', bio: 'Math fan', avatar: { h: 120, g: 'star' } });
ok(r.data.user.displayName === 'Alice' && r.data.user.avatar.h === 120 && r.data.user.avatar.g === 'star' && r.data.user.bio === 'Math fan', 'profile updated', r.data);
const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const padded = new Uint8Array(200); padded.set(png);
r = await A.put('/me/avatar', undefined, { raw: padded, headers: { 'content-type': 'image/png' } });
ok(r.status === 200 && r.data.user.avatar.img, 'avatar upload', r.data);
const img = await fetch(BASE + r.data.user.avatar.img);
ok(img.status === 200 && img.headers.get('content-type') === 'image/png' && /sandbox/.test(img.headers.get('content-security-policy')), 'avatar served as PNG with sandbox CSP');
ok((await A.put('/me/avatar', undefined, { raw: new TextEncoder().encode('<svg onload=alert(1)>'.padEnd(100, ' ')), headers: { 'content-type': 'image/svg+xml' } })).status === 400, 'non-image avatar rejected');

// ---------- reviews ----------
ok((await new Client('anon').put(`/apps/${APP}/review`, { rating: 5, body: 'Nice' })).status === 401, 'anonymous review rejected');
ok((await A.put(`/apps/${APP}/review`, { rating: 5, body: 'Fast and clean calculator.' })).status === 200, 'alice reviews calc');
ok((await B.put(`/apps/${APP}/review`, { rating: 3, body: 'Does the job.' })).status === 200, 'bob reviews calc');
ok((await B.put(`/apps/${APP}/review`, { rating: 6, body: 'x' })).data.error === 'bad_rating', 'rating out of range rejected');
ok((await C.put(`/apps/${APP}/review`, { rating: 1, body: 'kys' })).data.error === 'blocked_content', 'threat in review blocked');
ok((await C.put(`/apps/${APP}/review`, { rating: 2, body: 'visit www.spam-site.xyz now' })).status === 400, 'links in reviews blocked');
r = await new Client('anon').get(`/apps/${APP}/reviews`);
ok(r.data.count === 2 && r.data.average === 4 && r.data.histogram[4] === 1 && r.data.histogram[2] === 1, 'average + count + histogram (public)', r.data);
ok((await A.put(`/apps/${APP}/review`, { rating: 4, body: 'Fast and clean. Wish it had history.' })).status === 200, 'edit own review');
r = await A.get(`/apps/${APP}/reviews`);
ok(r.data.mine && r.data.mine.rating === 4 && r.data.count === 2 && r.data.average === 3.5, 'edit replaces (no duplicate)', r.data);
const bobReview = (await B.get(`/apps/${APP}/reviews`)).data.mine;
ok((await B.post(`/reviews/${bobReview.id}/report`, { reason: 'spam' })).status === 400, 'can’t report own review');
for (const X of [A, C, M]) await X.post(`/reviews/${bobReview.id}/report`, { reason: 'inappropriate', note: 'test' });
r = await new Client('anon').get(`/apps/${APP}/reviews`);
ok(r.data.count === 1, '3 reports hide a review', r.data);
ok((await B.get(`/apps/${APP}/reviews`)).data.mine.hidden === true, 'author still sees their hidden review');
ok((await A.del(`/apps/${APP}/review`)).status === 200 && (await new Client('anon').get(`/apps/${APP}/reviews`)).data.count === 0, 'delete own review');
ok((await A.get('/apps/' + encodeURIComponent('../etc') + '/reviews')).status === 400, 'bad app id rejected');

// ---------- chat ----------
const bobHub = B.ws('/hub'); await bobHub.opened;
const aliceHub = A.ws('/hub'); await aliceHub.opened;
await sleep(300);
let pres = (await A.get('/users/' + u('bob'))).data.user;
ok(pres.online === true, 'bob shows online while connected', pres);
r = await A.post('/chat/send', { to: u('bob'), body: 'Hey **Bob**, want to play chess?' });
ok(r.status === 200, 'alice messages bob', r.data);
const firstMsg = r.data.message;
let pushed = await bobHub.wait(m => m.t === 'msg');
ok(pushed.message.body.includes('chess') && pushed.from.username === u('alice'), 'bob receives it live over the hub');
ok((await aliceHub.wait(m => m.t === 'msg')).to.username === u('bob'), 'alice’s other tabs get her own message');
let convs = (await B.get('/chat/convs')).data.convs;
ok(convs.length === 1 && convs[0].unread === 1 && convs[0].with.username === u('alice'), 'bob has 1 unread', convs);
const convId = convs[0].id;
ok((await C.get(`/chat/convs/${convId}/messages`)).status === 404, 'carol can’t read alice/bob conversation');
ok((await C.post(`/chat/convs/${convId}/read`)).status === 404, 'carol can’t mark it read');
ok((await C.post(`/chat/messages/${firstMsg.id}/report`, { reason: 'spam' })).status === 404, 'carol can’t report a message she didn’t receive');
await B.post(`/chat/convs/${convId}/read`);
ok((await B.get('/chat/convs')).data.convs[0].unread === 0, 'read clears unread');
ok((await aliceHub.wait(m => m.t === 'seen')).conv === convId, 'alice gets a seen receipt');
await B.post('/chat/send', { to: u('alice'), body: 'Sure! Send an invite.' });
let msgs = (await A.get(`/chat/convs/${convId}/messages`)).data.messages;
ok(msgs.length === 2 && msgs[1].sender !== msgs[0].sender, 'history in order');
await A.post('/chat/send', { to: u('bob'), body: 'same text' }); await A.post('/chat/send', { to: u('bob'), body: 'same text' });
ok((await A.post('/chat/send', { to: u('bob'), body: 'same text' })).data.error === 'spam', 'repeated message blocked as spam');
ok((await A.post('/chat/send', { to: u('bob'), body: 'you are a r e t a r d' })).data.error === 'blocked_content', 'slur blocked in chat');
ok((await A.post('/chat/send', { to: u('alice'), body: 'hi me' })).status === 400, 'can’t message yourself');
ok((await B.post(`/users/${u('alice')}/block`)).status === 200, 'bob blocks alice');
ok((await A.post('/chat/send', { to: u('bob'), body: 'hello?' })).status === 403, 'blocked: alice can’t message bob');
ok((await B.post('/chat/send', { to: u('alice'), body: 'hello?' })).status === 403, 'blocked works both ways');
ok((await A.get('/users/search?q=' + u('bob').slice(0, 5))).data.users.every(x => x.username !== u('bob')), 'blocker hidden from blocked user’s search');
ok((await B.get('/blocks')).data.users.some(x => x.username === u('alice')), 'block list');
await B.del(`/users/${u('alice')}/block`);
ok((await A.post('/chat/send', { to: u('bob'), body: 'back again' })).status === 200, 'unblock restores messaging');
ok((await B.post(`/users/${u('alice')}/report`, { reason: 'spam', note: 'test report' })).status === 200, 'report user');
ok((await B.post(`/chat/messages/${firstMsg.id}/report`, { reason: 'harassment' })).status === 200, 'report message');
await B.post(`/chat/convs/${convId}/clear`);
ok((await B.get('/chat/convs')).data.convs.length === 0, 'delete conversation hides it for bob');
ok((await A.get('/chat/convs')).data.convs.length === 1, '…but alice keeps her copy');
ok((await B.get(`/chat/convs/${convId}/messages`)).data.messages.length === 0, 'cleared history stays hidden for bob');
r = await A.get('/users/search?q=' + encodeURIComponent("' OR 1=1 --"));
ok(r.status === 200 && r.data.users.length === 0, 'SQL injection in search is inert');
let sent = 0, rl = false;
for (let i = 0; i < 25; i++) { const x = await C.post('/chat/send', { to: u('bob'), body: 'msg ' + i }); if (x.status === 429) { rl = true; break; } sent++; }
ok(rl && sent <= 20, 'message rate limit (20/min)', { sent });

// ---------- multiplayer: Connect Four ----------
r = await A.post('/rooms', { game: 'connect4', public: false });
const code = r.data.code;
ok(/^[A-Z2-9]{6}$/.test(code), 'private room created', r.data);
ok(!(await A.get('/rooms?game=connect4')).data.rooms.some(x => x.code === code), 'private room not listed');
const aRoom = A.ws(`/rooms/${code}/ws`); await aRoom.opened;
let st = await aRoom.wait(m => m.t === 'state');
ok(st.you.seat === 0 && st.room.status === 'waiting', 'host takes seat 0');
const bRoom = B.ws(`/rooms/${code}/ws`); await bRoom.opened;
st = await bRoom.wait(m => m.t === 'state' && m.you.seat === 1);
ok(st.room.seats.length === 2, 'bob joins by code');
const cRoom = C.ws(`/rooms/${code}/ws`); await cRoom.opened;
st = await cRoom.wait(m => m.t === 'state');
ok(st.you.seat === null, 'third person watches a 2-player game');
bRoom.send({ t: 'start' });
ok((await bRoom.wait(m => m.t === 'error')).message.includes('host'), 'only the host can start');
aRoom.send({ t: 'start' });
st = await aRoom.wait(m => m.t === 'state' && m.room.status === 'playing');
ok(st.turn === 0 && st.game.grid.length === 42, 'game starts, seat 0 to move');
bRoom.send({ t: 'act', a: { col: 3 } });
ok((await bRoom.wait(m => m.t === 'error')).message.includes('turn'), 'out-of-turn move rejected by the server');
cRoom.send({ t: 'act', a: { col: 3 } });
ok((await cRoom.wait(m => m.t === 'error')).message.includes('watching'), 'spectator can’t move');
aRoom.send({ t: 'act', a: { col: 99 } });
ok(!!(await aRoom.wait(m => m.t === 'error')), 'invalid column rejected');
// disconnect + reconnect keeps the seat
bRoom.close(); await sleep(400);
st = await aRoom.last(m => m.t === 'state');
ok(st && st.room.seats[1].connected === false, 'drop shows as disconnected');
const bRoom2 = B.ws(`/rooms/${code}/ws`); await bRoom2.opened;
st = await bRoom2.wait(m => m.t === 'state');
ok(st.you.seat === 1 && st.room.seats[1].connected === true, 'reconnect returns to the same seat');
for (const [who, col] of [[aRoom, 0], [bRoom2, 1], [aRoom, 0], [bRoom2, 1], [aRoom, 0], [bRoom2, 1], [aRoom, 0]]) { who.send({ t: 'act', a: { col } }); await sleep(120); }
st = await aRoom.wait(m => m.t === 'state' && m.room.status === 'finished', 6000);
ok(st.room.result.winners[0] === 0 && st.game.line.length === 4, 'four in a row wins (validated on the server)', st.room.result);
const cView = await cRoom.last(m => m.t === 'state' && m.room.status === 'finished');
ok(cView && cView.room.result.winners[0] === 0, 'spectator sees the same result');
aRoom.send({ t: 'rematch' }); bRoom2.send({ t: 'rematch' });
st = await bRoom2.wait(m => m.t === 'state' && m.room.status === 'playing' && m.room.games === 2, 6000);
ok(st.you.seat === 0, 'rematch swaps who goes first');
// invite through chat
r = await A.post(`/rooms/${code}/invite`, { username: u('bob') });
ok(r.status === 200 && r.data.message.kind === 'invite', 'invite sent as a chat message');
pushed = await bobHub.wait(m => m.t === 'msg' && m.message.kind === 'invite');
ok(pushed.message.body.code === code && pushed.message.body.game === 'connect4', 'bob gets the invite live');
bRoom2.send({ t: 'leave' });
st = await aRoom.wait(m => m.t === 'state' && m.room.status === 'finished' && m.room.games === 2, 5000);
ok(st.room.result.winners[0] === 1 && /left/.test(st.room.result.text), 'leaving mid-game forfeits', st.room.result);
for (const s of [aRoom, cRoom]) s.close();

// ---------- chess over the wire ----------
r = await A.post('/rooms', { game: 'chess', public: true });
const chessCode = r.data.code;
const aC = A.ws(`/rooms/${chessCode}/ws`); await aC.opened; await aC.wait(m => m.t === 'state');
ok((await new Client('anon').get('/rooms?game=chess')).data.rooms.some(x => x.code === chessCode && x.players === 1), 'public room listed in the lobby with player count');
r = await B.post('/rooms/quick', { game: 'chess' });
ok(r.data.code === chessCode && !r.data.created, 'quick match finds the waiting public room', r.data);
const bC = B.ws(`/rooms/${chessCode}/ws`); await bC.opened; await bC.wait(m => m.t === 'state' && m.you.seat === 1);
aC.send({ t: 'start' });
st = await aC.wait(m => m.t === 'state' && m.room.status === 'playing');
ok(st.game.moves.length === 20, 'white gets 20 legal moves');
st = await bC.wait(m => m.t === 'state' && m.room.status === 'playing');
ok(st.game.moves.length === 0, 'black gets none on white’s turn');
aC.send({ t: 'act', a: { move: 'e2e5' } });
ok(/legal/.test((await aC.wait(m => m.t === 'error')).message), 'illegal chess move rejected by the server');
for (const [w, mv] of [[aC, 'f2f3'], [bC, 'e7e5'], [aC, 'g2g4'], [bC, 'd8h4']]) { w.send({ t: 'act', a: { move: mv } }); await sleep(150); }
st = await aC.wait(m => m.t === 'state' && m.room.status === 'finished', 6000);
ok(st.room.result.text === 'Checkmate' && st.room.result.winners[0] === 1 && st.game.history.at(-1) === 'Qh4#', 'checkmate detected over the wire', st.room.result);
aC.close(); bC.close();

// ---------- color clash ----------
r = await A.post('/rooms', { game: 'cards', public: false });
const cc = r.data.code;
const P = [A, B, C].map(X => X.ws(`/rooms/${cc}/ws`));
for (const p of P) { await p.opened; await sleep(150); }
P[0].send({ t: 'start' });
let views = [];
for (const p of P) views.push(await p.wait(m => m.t === 'state' && m.room.status === 'playing'));
ok(views.every(v => v.game.hand.length >= 7) && views[0].game.counts.length === 3, '3-player Color Clash deals 7 each');
ok(views[1].game.hand.every(c => !views[0].game.hand.some(d => d.id === c.id)), 'each player sees only their own hand');
let rounds = 0, done = false;
while (!done && rounds++ < 400) {
  const cur = views.find(v => v.turn === v.you.seat);
  if (!cur) break;
  const p = P[cur.you.seat], g = cur.game;
  if (g.playable.length) { const card = g.hand.find(c => c.id === g.playable[0]); p.send({ t: 'act', a: { play: card.id, color: card.c ? undefined : 'green' } }); }
  else if (g.drew === false) p.send({ t: 'act', a: { draw: true } });
  else p.send({ t: 'act', a: { pass: true } });
  await sleep(60);
  views = []; for (const q of P) views.push(await q.last(m => m.t === 'state', 40));
  done = views[0].room.status === 'finished';
}
ok(done && views[0].room.result.winners.length === 1, `Color Clash plays to a winner (${rounds} turns)`, views[0]?.room.result);
for (const p of P) p.close();

// ---------- blackjack ----------
r = await A.post('/rooms', { game: 'blackjack', public: true });
const bj = r.data.code;
const T = [A, B].map(X => X.ws(`/rooms/${bj}/ws`));
await T[0].opened; st = await T[0].wait(m => m.t === 'state' && m.room.status === 'playing');
ok(st.game.phase === 'bet' && st.game.seats[0].chips === 1000, 'blackjack table opens for bets with 1000 virtual points');
await T[1].opened; await T[1].wait(m => m.t === 'state' && m.you.seat === 1);
T[0].send({ t: 'act', a: { bet: 5000 } });
ok(/points/.test((await T[0].wait(m => m.t === 'error')).message), 'over-bet rejected');
T[0].send({ t: 'act', a: { bet: 100 } }); await sleep(150); T[1].send({ t: 'act', a: { bet: 50 } });
st = await T[0].wait(m => m.t === 'state' && m.game.phase !== 'bet', 5000);
ok(['play', 'done'].includes(st.game.phase), 'round deals once everyone bet');
if (st.game.phase === 'play') ok(st.game.dealer[1] === '??', 'dealer hole card hidden from players');
let guard = 0;
while (guard++ < 30) {
  st = await T[0].last(m => m.t === 'state', 250);
  if (st.game.phase !== 'play') break;
  const seat = st.game.turn, tot = st.game.seats[seat].total;
  if (process.env.VERBOSE) console.log('bj', st.game.phase, 'turn', seat, 'total', tot, 'errors', T.map(x => x.inbox.filter(m => m.t === 'error').map(m => m.message).join('/')));
  T[seat].send({ t: 'act', a: tot < 16 ? { hit: true } : { stand: true } });
}
st = st.game.phase === 'done' ? st : await T[0].wait(m => m.t === 'state' && m.game.phase === 'done', 5000);
ok(st.game.phase === 'done' && st.game.seats[0].result && st.game.seats[0].chips === 1000 + st.game.seats[0].delta, 'round settles points', st.game.seats[0]);
for (const p of T) p.close();

// ---------- moderation ----------
ok((await A.get('/mod/reports')).status === 403, 'non-moderator can’t open the report queue');
r = await M.get('/mod/reports');
ok(r.status === 200 && r.data.items.some(i => i.kind === 'review' && i.target === bobReview.id), 'moderator sees the reported review', r.data);
ok((await M.post('/mod/action', { kind: 'review', target: bobReview.id, action: 'restore' })).status === 200, 'moderator restores it');
ok((await new Client('anon').get(`/apps/${APP}/reviews`)).data.count === 1, 'restored review is visible again');

// ---------- password change, sign-out, delete ----------
const A2 = new Client('alice2'); await A2.post('/login', { username: u('alice'), password: PW });
ok((await A.post('/me/password', { current: 'wrong-pass', next: 'another-good-pass' })).status === 401, 'password change needs the current password');
ok((await A.post('/me/password', { current: PW, next: 'another-good-pass' })).status === 200, 'password changed');
ok((await A2.get('/me')).data.user === null, 'other sessions signed out after password change');
ok((await A.get('/me')).data.user !== null, 'current session kept');
ok((await A.post('/logout')).status === 200 && (await A.get('/me')).data.user === null, 'logout');
await A.post('/login', { username: u('alice'), password: 'another-good-pass' });
ok((await A.post('/me/delete', { password: 'nope' })).status === 401, 'delete needs the password');
ok((await A.post('/me/delete', { password: 'another-good-pass' })).status === 200, 'account deleted');
ok((await new Client('x').post('/login', { username: u('alice'), password: 'another-good-pass' })).status === 401, 'deleted account can’t sign in');
ok((await B.get('/users/' + u('alice'))).status === 404, 'deleted profile gone');
ok((await B.get('/chat/convs')).data.convs.every(c => c.with.username !== u('alice')), 'deleted user’s conversations removed');
bobHub.close(); aliceHub.close();
await sleep(500);
ok((await C.get('/users/' + u('bob'))).data.user.online === false, 'bob offline after closing the hub');

console.log(`${checks} checks, ${fails ? fails + ' FAILED' : 'all passed'}`);
process.exit(fails ? 1 : 0);
