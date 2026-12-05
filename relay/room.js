// Floodlight Fives online relay (docs/specs/phase7-online-anywhere.md): a Cloudflare Worker and
// one Durable Object per room, on the WebSocket Hibernation API. This file is the whole logic,
// with no cloudflare:* import, so it loads under Node (tools/relay_test.mjs): the runtime's
// classes come in through createRelay(rt). relay/worker.js passes the Workers runtime's own.
//
// The game's side is server/server.mjs's, exactly (src/online/net.js talks to both):
//   GET /ws?host        -> {"t":"room","code":"ABCD","urls":[]}
//   GET /ws?join=ABCD   -> {"t":"joined","code":"ABCD"}, and the host gets {"t":"guest"};
//                          or {"t":"nojoin","why":"NO ROOM"|"FULL"|"BUSY"}, then the socket closes
//   once paired, every text and binary message passes to the other side unchanged;
//   either side leaving or dropping: the other gets {"t":"left"}, and both sockets close.
//   {"t":"ping"} is answered {"t":"pong"} (the runtime's auto-response: the object is not
//   woken) and is never passed on.
// The role is in the URL because the Worker picks the room (the Durable Object named by the
// code) before the socket opens. A room keeps nothing in memory: the sockets and their tags
// ('host' / 'guest') are the runtime's, so a room woken from hibernation carries on as before.
//
// Guards: an Origin allowlist (the game's GitHub Pages site and local pages); messages over
// 256 KB dropped, and anything sent before the pair is complete; a host alone for 30 minutes
// is closed (a storage alarm, the only storage write: one set, one delete per room). Nothing
// about the players or their messages is logged or stored.

export const CODE_LETTERS = 'ACDEFGHJKMNPRTWXYZ';    // server/server.mjs's: no B/8, I/1, L, O/Q/0, S/5, U/V
export const CODE_RE = /^[ACDEFGHJKMNPRTWXYZ]{4}$/;
export const MAX_MESSAGE = 256 * 1024;               // bytes: larger messages are dropped
export const LOBBY_MS = 30 * 60 * 1000;              // a host alone this long is closed
export const HOST_TRIES = 8;                         // codes tried for a new room before BUSY
export const PING = '{"t":"ping"}', PONG = '{"t":"pong"}';
export const PAGES_ORIGIN = 'https://lazerx2reem.github.io';
const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;
const LEFT = '{"t":"left"}';
const OPEN = 1;                                      // WebSocket readyState
// The Worker tells the room the role and the code in these headers (only the Worker can
// reach a Durable Object, so they cannot come from a client).
export const H_ROLE = 'X-Relay-Role', H_CODE = 'X-Relay-Code';

// Pages that may use the relay: the game's site, and any page on this computer (development).
// A non-browser client can send any Origin; this only stops other websites borrowing it.
export function originOk(o) {
  return o === PAGES_ORIGIN || (typeof o === 'string' && LOCAL_ORIGIN.test(o));
}

// An integer 0..n-1 (n <= 256) from the platform's crypto, without modulo bias.
function cryptoInt(n) {
  const b = new Uint8Array(1), lim = 256 - (256 % n);
  do crypto.getRandomValues(b); while (b[0] >= lim);
  return b[0] % n;
}

// A room code: 4 letters from CODE_LETTERS. rand(n) -> an integer 0..n-1.
export function newCode(rand) {
  const r = rand || cryptoInt;
  let s = '';
  for (let i = 0; i < 4; i++) s += CODE_LETTERS[r(CODE_LETTERS.length)];
  return s;
}

// UTF-8 length of a string, without encoding it.
function utf8Bytes(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xe000 ? 2 : 3;   // a surrogate pair: 2 + 2
  }
  return n;
}
function tooBig(m) {
  if (typeof m === 'string') return m.length > MAX_MESSAGE || (m.length * 3 > MAX_MESSAGE && utf8Bytes(m) > MAX_MESSAGE);
  return !m || m.byteLength > MAX_MESSAGE;
}

function send(ws, m) { try { ws.send(m); } catch (e) { /* gone */ } }
function close(ws) { try { ws.close(1000); } catch (e) { /* gone */ } }
function firstOpen(list) {
  for (let i = 0; i < list.length; i++) if (list[i].readyState === OPEN) return list[i];
  return null;
}

// rt: { WebSocketPair, WebSocketRequestResponsePair, Response, Request, Headers, random? }
// (default: the global ones). Returns { fetch(request, env), Room } - the Worker's fetch and
// the Durable Object class (env.ROOM is its namespace).
export function createRelay(rt) {
  const R = rt || globalThis;
  const rand = R.random || cryptoInt;

  function plain(status, text, headers) {
    return new R.Response(text, { status, headers: Object.assign({ 'Content-Type': 'text/plain; charset=utf-8' }, headers) });
  }
  function upgraded(client) { return new R.Response(null, { status: 101, webSocket: client }); }

  // A socket accepted only to say why it cannot join, then closed (never hibernatable, never
  // one of the room's).
  function refuse(why) {
    const pair = new R.WebSocketPair(), client = pair[0], server = pair[1];
    server.accept();
    server.send(JSON.stringify({ t: 'nojoin', why }));
    server.close(1000);
    return upgraded(client);
  }

  function toRoom(env, request, role, code) {
    const h = new R.Headers(request.headers);
    h.set(H_ROLE, role);
    h.set(H_CODE, code);
    const stub = env.ROOM.get(env.ROOM.idFromName(code));
    return stub.fetch(new R.Request(request.url, { method: 'GET', headers: h }));
  }

  // ---- the Worker -------------------------------------------------------------------------------
  async function fetch(request, env) {
    if (!originOk(request.headers.get('Origin'))) return plain(403, 'Forbidden');
    let url;
    try { url = new URL(request.url); } catch (e) { return plain(404, 'Not found'); }
    if (url.pathname !== '/ws') return plain(404, 'Not found');
    if (String(request.headers.get('Upgrade') || '').toLowerCase() !== 'websocket') {
      return plain(426, 'Expected a WebSocket', { Upgrade: 'websocket' });
    }
    if (request.method !== 'GET') return plain(405, 'Method not allowed', { Allow: 'GET' });
    const q = url.searchParams;
    if (q.has('host')) {
      // a new room: a code nobody holds (the room answers 409 when it already has a host)
      for (let i = 0; i < HOST_TRIES; i++) {
        const res = await toRoom(env, request, 'host', newCode(rand));
        if (res.status !== 409) return res;
      }
      return refuse('BUSY');
    }
    if (q.has('join')) {
      const code = String(q.get('join') || '').toUpperCase();
      if (!CODE_RE.test(code)) return refuse('NO ROOM');
      return toRoom(env, request, 'guest', code);
    }
    return plain(404, 'Not found');
  }

  // ---- the room (a Durable Object per code) ----------------------------------------------------
  class Room {
    constructor(ctx, env) {
      this.ctx = ctx;
      this.env = env;
      // the keep-alive: answered by the runtime without waking the object, never passed on
      ctx.setWebSocketAutoResponse(new R.WebSocketRequestResponsePair(PING, PONG));
    }

    async fetch(request) {
      const ctx = this.ctx, role = request.headers.get(H_ROLE), code = request.headers.get(H_CODE) || '';
      if (role === 'host') {
        if (ctx.getWebSockets().length > 0) return new R.Response(null, { status: 409 });   // taken (or closing)
        const pair = new R.WebSocketPair(), client = pair[0], server = pair[1];
        ctx.acceptWebSocket(server, ['host']);
        server.serializeAttachment({ code });
        server.send(JSON.stringify({ t: 'room', code, urls: [] }));
        await ctx.storage.setAlarm(Date.now() + LOBBY_MS);
        return upgraded(client);
      }
      if (role === 'guest') {
        const host = firstOpen(ctx.getWebSockets('host'));
        if (host === null) return refuse('NO ROOM');
        if (ctx.getWebSockets('guest').length > 0) return refuse('FULL');
        const pair = new R.WebSocketPair(), client = pair[0], server = pair[1];
        ctx.acceptWebSocket(server, ['guest']);
        server.serializeAttachment({ code });
        server.send(JSON.stringify({ t: 'joined', code }));
        send(host, JSON.stringify({ t: 'guest' }));
        await ctx.storage.deleteAlarm();
        return upgraded(client);
      }
      return plain(404, 'Not found');
    }

    // The other side of ws, if it is there and open (null before the pair is complete).
    peer(ws) {
      const tags = this.ctx.getTags(ws);
      return firstOpen(this.ctx.getWebSockets(tags.indexOf('host') >= 0 ? 'guest' : 'host'));
    }

    async webSocketMessage(ws, m) {
      if (m === PING) { send(ws, PONG); return; }   // (the auto-response normally answers it first)
      if (tooBig(m)) return;
      const p = this.peer(ws);
      if (p !== null) send(p, m);                   // not paired: dropped (text and binary)
    }

    async webSocketClose(ws) { await this.closeRoom(ws); }
    async webSocketError(ws) { await this.closeRoom(ws); }

    // ws left or dropped: the other side is told and closed; the room is free.
    async closeRoom(ws) {
      const ctx = this.ctx;
      close(ws);                                    // the reply to its close (ignored if already sent)
      const all = ctx.getWebSockets();
      for (let i = 0; i < all.length; i++) {
        const o = all[i];
        if (o === ws || o.readyState !== OPEN) continue;
        send(o, LEFT);
        close(o);
      }
      await ctx.storage.deleteAlarm();
    }

    // The lobby alarm: a host still alone is closed (a pair that formed meanwhile stays).
    async alarm() {
      const ctx = this.ctx;
      if (firstOpen(ctx.getWebSockets('guest')) !== null) return;
      const all = ctx.getWebSockets();
      for (let i = 0; i < all.length; i++) close(all[i]);
    }
  }

  return { fetch, Room };
}
