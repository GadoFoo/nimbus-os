import { DurableObject } from 'cloudflare:workers';
import { now } from './lib.js';

// UserHub: one Durable Object per signed-in user, holding that user's live WebSockets (one per open desktop tab).
// The Worker pushes chat messages and notifications here; the hub relays them to every tab. Uses the WebSocket
// Hibernation API, so an idle connection costs nothing while no message is moving.
// Online status: users.online is set when the first tab connects and cleared when the last one closes; tabs send a
// heartbeat every few minutes so last_seen stays fresh (the API treats "online" older than 10 minutes as offline).
const MAX_SOCKETS = 8;

export class UserHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/ws') {
      const uid = +request.headers.get('x-uid'), sid = request.headers.get('x-sid');
      const open = this.ctx.getWebSockets();
      if (open.length >= MAX_SOCKETS) try { open[0].close(4000, 'Opened in too many tabs'); } catch {}
      const pair = new WebSocketPair(), [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, [sid]);
      server.serializeAttachment({ uid, sid });
      await this.ctx.storage.put('uid', uid);
      await this.env.DB.prepare('UPDATE users SET online = 1, last_seen = ?2 WHERE id = ?1').bind(uid, now()).run();
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname === '/push') {
      const body = await request.text();
      for (const ws of this.ctx.getWebSockets()) try { ws.send(body); } catch {}
      return new Response('ok');
    }
    if (url.pathname === '/close') {   // sign-out, password change or account deletion
      const sid = url.searchParams.get('sid'), except = url.searchParams.get('except');
      for (const ws of sid ? this.ctx.getWebSockets(sid) : this.ctx.getWebSockets()) {
        if (except && ws.deserializeAttachment()?.sid === except) continue;
        try { ws.close(4001, 'Signed out'); } catch {}
      }
      return new Response('ok');
    }
    return new Response('not found', { status: 404 });
  }

  async webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > 200) return;
    if (message === '{"t":"hb"}') {
      const uid = ws.deserializeAttachment()?.uid;
      if (uid) await this.env.DB.prepare('UPDATE users SET online = 1, last_seen = ?2 WHERE id = ?1').bind(uid, now()).run();
    }
  }
  async webSocketClose(ws, code) {
    try { ws.close(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 ? code : 1000); } catch {}
    await this.wentAway(ws);
  }
  async webSocketError(ws) { await this.wentAway(ws); }
  async wentAway(ws) {
    const left = this.ctx.getWebSockets().filter(w => w !== ws && w.readyState === WebSocket.OPEN).length;
    if (left) return;
    const uid = await this.ctx.storage.get('uid');
    if (uid) await this.env.DB.prepare('UPDATE users SET online = 0, last_seen = ?2 WHERE id = ?1').bind(uid, now()).run();
  }
}
