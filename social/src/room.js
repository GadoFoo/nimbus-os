import { DurableObject } from 'cloudflare:workers';
import { GAMES, rng } from './games/index.js';
import { bannedWord, maskSwears, cleanText } from './lib.js';

// GameRoom: one Durable Object per multiplayer room. It owns the only real copy of the game: players send actions,
// the room checks them with the game's rules, applies them and sends each player their own view (hidden cards stay
// hidden). Clients never send game state. State is saved after every change, so it survives restarts.
//
// Disconnects: a player who drops keeps their seat for 90 seconds and can reconnect; after that they forfeit a
// two-player game (or leave a card/blackjack table). A room nobody is connected to is deleted after 10 minutes.
const GRACE_MS = 90_000, WAIT_SEAT_MS = 30_000, EMPTY_MS = 10 * 60_000, MAX_SOCKETS = 24, MAX_SEATS_EVER = 16;
const now = () => Date.now();

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
    ctx.blockConcurrencyWhile(async () => { this.s = (await ctx.storage.get('s')) || null; });
  }
  get game() { return GAMES[this.s.game]; }
  gctx() { return { rng, now: now() }; }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/init') {
      if (this.s) return Response.json({ ok: false }, { status: 409 });
      const b = await request.json();
      this.s = { code: b.code, game: b.game, public: !!b.public, host: b.host.id, created: now(), active: now(), seats: [], status: 'waiting', g: null,
        rematch: [], chat: [], result: null, games: 0, listed: '' };
      await this.commit();
      return Response.json({ ok: true });
    }
    if (!this.s) return Response.json({ ok: false, error: 'not_found', message: 'That room has closed.' }, { status: 404 });
    if (url.pathname === '/ws') {
      if (this.ctx.getWebSockets().length >= MAX_SOCKETS) return Response.json({ ok: false, error: 'full', message: 'This room is full.' }, { status: 409 });
      const me = { uid: +request.headers.get('x-uid'), username: request.headers.get('x-username'), name: decodeURIComponent(request.headers.get('x-name') || ''), avatar: JSON.parse(request.headers.get('x-avatar') || '{}') };
      this.seatFor(me);
      // Tables (blackjack) open as soon as someone sits down; turn-based games wait for the host's Start.
      if (this.game.endless && this.s.status === 'waiting' && this.s.seats.length >= this.game.min) this.startGame();
      const pair = new WebSocketPair(), [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ['u' + me.uid]);
      server.serializeAttachment({ uid: me.uid });
      this.s.active = now();
      const seat = this.s.seats.find(p => p.uid === me.uid && !p.left);
      if (seat) { seat.connected = true; seat.discAt = 0; Object.assign(seat, { name: me.name, avatar: me.avatar }); }
      await this.commit();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/info') return Response.json(this.summary());
    return new Response('not found', { status: 404 });
  }

  // Seat a newcomer if there's room (or they already have a seat); otherwise they watch.
  seatFor(me) {
    const s = this.s, g = this.game;
    if (s.seats.some(p => p.uid === me.uid && !p.left)) return;
    const active = s.seats.filter(p => !p.left).length;
    if (active >= g.max) return;
    if (s.status === 'waiting') { s.seats.push(this.newSeat(me)); return; }
    if (g.lateJoin && s.status === 'playing') {
      let i = s.seats.findIndex(p => p.left);
      if (i < 0) { if (s.seats.length >= MAX_SEATS_EVER) return; i = s.seats.length; s.seats.push(null); }
      s.seats[i] = this.newSeat(me);
      g.join(s.g, i, this.gctx());
    }
  }
  newSeat(me) { return { uid: me.uid, username: me.username, name: me.name, avatar: me.avatar, connected: true, discAt: 0, left: false, wins: 0 }; }

  startGame() {
    const s = this.s, g = this.game;
    s.seats = s.seats.filter(p => !p.left);
    s.g = g.init(s.seats.length, this.gctx());
    s.status = 'playing'; s.result = null; s.rematch = []; s.games++;
  }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 2000) return;
    let m; try { m = JSON.parse(raw); } catch { return; }
    const { uid } = ws.deserializeAttachment() || {};
    const s = this.s; if (!s || !uid) return;
    const seatIdx = s.seats.findIndex(p => p && p.uid === uid && !p.left);
    const err = message => ws.send(JSON.stringify({ t: 'error', message }));
    // Simple flood control per connection.
    const t = now(); ws._win = ws._win && t - ws._win.t < 5000 ? ws._win : { t, n: 0 };
    if (++ws._win.n > 25) return err('Slow down a little.');
    s.active = t;
    try {
      if (m.t === 'start') {
        if (uid !== s.host) return err('Only the host can start the game.');
        if (s.status !== 'waiting') return err('The game has already started.');
        if (s.seats.filter(p => !p.left).length < this.game.min) return err(`Waiting for at least ${this.game.min} players.`);
        this.startGame();
      } else if (m.t === 'act') {
        if (s.status !== 'playing') return err('The game isn’t running.');
        if (seatIdx < 0) return err('You’re watching this game.');
        this.game.act(s.g, seatIdx, m.a || {}, this.gctx());
        this.checkOver();
      } else if (m.t === 'rematch') {
        if (s.status !== 'finished' || seatIdx < 0) return;
        if (!s.rematch.includes(uid)) s.rematch.push(uid);
        const players = s.seats.filter(p => !p.left);
        if (players.length >= this.game.min && players.every(p => s.rematch.includes(p.uid))) {
          if (this.game.max === 2) s.seats = players.reverse();   // swap colors / who goes first
          this.startGame();
        }
      } else if (m.t === 'leave') {
        this.leave(uid);
        try { ws.close(1000, 'Left the room'); } catch {}
      } else if (m.t === 'chat') {
        const text = cleanText(m.text, 200);
        if (!text) return;
        if (bannedWord(text)) return err('That message isn’t allowed here.');
        const who = s.seats.find(p => p && p.uid === uid);
        s.chat.push({ name: who ? who.name : 'Spectator', uid, text: maskSwears(text), at: t });
        s.chat = s.chat.slice(-30);
      } else return;
    } catch (e) { return err(e.message || 'That action isn’t allowed.'); }
    await this.commit();
  }

  checkOver() {
    const s = this.s, r = this.game.result(s.g);
    if (!r) return;
    s.status = 'finished'; s.result = r; s.rematch = [];
    for (const w of r.winners) if (s.seats[w]) s.seats[w].wins++;
  }

  leave(uid) {
    const s = this.s, i = s.seats.findIndex(p => p && p.uid === uid && !p.left);
    if (i < 0) return;
    if (s.status === 'waiting') s.seats.splice(i, 1);
    else {
      s.seats[i].left = true; s.seats[i].connected = false;
      if (s.status === 'playing') { this.game.leave(s.g, i, this.gctx()); this.checkOver(); }
    }
    if (uid === s.host) { const next = s.seats.find(p => p && !p.left); if (next) s.host = next.uid; }
  }

  async webSocketClose(ws, code) {
    try { ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000); } catch {}
    await this.dropped(ws);
  }
  async webSocketError(ws) { await this.dropped(ws); }
  async dropped(ws) {
    const s = this.s; if (!s) return;
    const { uid } = ws.deserializeAttachment() || {};
    const still = this.ctx.getWebSockets('u' + uid).some(w => w !== ws && w.readyState === WebSocket.OPEN);
    const seat = s.seats.find(p => p && p.uid === uid && !p.left);
    if (seat && !still) { seat.connected = false; seat.discAt = now(); }
    await this.commit();
  }

  async alarm() {
    const s = this.s; if (!s) return;
    const t = now(), g = this.game;
    if (s.status === 'playing' && g.tick && g.tick(s.g, this.gctx())) this.checkOver();
    for (const p of s.seats) {
      if (!p || p.left || p.connected || !p.discAt) continue;
      if (s.status === 'waiting' && t - p.discAt > WAIT_SEAT_MS) this.leave(p.uid);
      else if (s.status !== 'waiting' && t - p.discAt > GRACE_MS) this.leave(p.uid);
    }
    const open = this.ctx.getWebSockets().filter(w => w.readyState === WebSocket.OPEN).length;
    if (!open && t - s.active > EMPTY_MS) return this.destroy();
    await this.commit();
  }

  async destroy() {
    for (const ws of this.ctx.getWebSockets()) try { ws.close(4004, 'Room closed'); } catch {}
    await this.env.DB.prepare('DELETE FROM rooms WHERE code = ?1').bind(this.s.code).run();
    this.s = null;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  summary() {
    const s = this.s, g = this.game;
    return { code: s.code, game: s.game, name: g.name, public: s.public, status: s.status, players: s.seats.filter(p => p && !p.left).length, max: g.max, min: g.min };
  }

  // Save, tell everyone, keep the lobby row and the next alarm current.
  async commit() {
    const s = this.s; if (!s) return;
    await this.ctx.storage.put('s', s);
    this.broadcast();
    const sum = this.summary(), host = s.seats.find(p => p && p.uid === s.host);
    const key = JSON.stringify([sum.players, sum.status, s.host]);
    if (key !== s.listed || now() - (s.listedAt || 0) > 5 * 60_000) {
      s.listed = key; s.listedAt = now();
      await this.env.DB.prepare(`INSERT INTO rooms (code, game, public, host, host_name, players, max, status, created, updated)
          VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
          ON CONFLICT(code) DO UPDATE SET host = ?4, host_name = ?5, players = ?6, status = ?8, updated = ?10`)
        .bind(s.code, s.game, s.public ? 1 : 0, s.host, host ? host.name : '', sum.players, sum.max, s.status, Math.floor(s.created / 1000), Math.floor(now() / 1000)).run();
      await this.ctx.storage.put('s', s);
    }
    const times = [s.active + EMPTY_MS + 1000];
    const d = s.status === 'playing' && this.game.deadline && this.game.deadline(s.g);
    if (d) times.push(d + 50);
    for (const p of s.seats) if (p && !p.left && !p.connected && p.discAt) times.push(p.discAt + (s.status === 'waiting' ? WAIT_SEAT_MS : GRACE_MS) + 100);
    await this.ctx.storage.setAlarm(Math.max(now() + 500, Math.min(...times)));
  }

  broadcast() {
    const s = this.s, g = this.game;
    const room = {
      code: s.code, game: s.game, name: g.name, public: s.public, status: s.status, host: s.host, min: g.min, max: g.max, games: s.games,
      seats: s.seats.map(p => p && { uid: p.uid, username: p.username, name: p.name, avatar: p.avatar, connected: p.connected, left: p.left, wins: p.wins, rematch: s.rematch.includes(p.uid) }),
      chat: s.chat, result: s.result, watchers: 0,
    };
    const sockets = this.ctx.getWebSockets();
    room.watchers = new Set(sockets.map(w => (w.deserializeAttachment() || {}).uid).filter(u => !s.seats.some(p => p && p.uid === u && !p.left))).size;
    for (const ws of sockets) {
      const { uid } = ws.deserializeAttachment() || {};
      const seat = s.seats.findIndex(p => p && p.uid === uid && !p.left);
      const msg = { t: 'state', now: now(), you: { uid, seat: seat < 0 ? null : seat }, room, game: s.g ? g.view(s.g, seat < 0 ? null : seat) : null, turn: s.g && s.status === 'playing' ? g.turnOf(s.g) : null };
      try { ws.send(JSON.stringify(msg)); } catch {}
    }
  }
}
