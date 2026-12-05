// Test of the cloud relay (relay/room.js, docs/specs/phase7-online-anywhere.md): the Worker's
// fetch and the Room Durable Object under Node, with a fake env.ROOM namespace, a fake ctx per
// room (acceptWebSocket, getWebSockets, getTags, setWebSocketAutoResponse, the storage alarm)
// and fake WebSocketPair / WebSocket ends. No network.
//
//   node tools/relay_test.mjs                                 (npm run test:relay)
//   node tools/relay_test.mjs --live ws://127.0.0.1:8787/ws   the same pairing / relay / ping /
//        leave flow against a running relay (cd relay && npm run dev), as the game's page
//        (Origin https://lazerx2reem.github.io). Never point it at a relay you do not run.

import { createRelay, CODE_LETTERS, CODE_RE, MAX_MESSAGE, LOBBY_MS, HOST_TRIES, PING, PONG, PAGES_ORIGIN, originOk } from '../relay/room.js';

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const bytesEqual = (a, b) => {
  if (!(a instanceof ArrayBuffer) || !(b instanceof ArrayBuffer) || a.byteLength !== b.byteLength) return false;
  const x = new Uint8Array(a), y = new Uint8Array(b);
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
};
const randomBuf = (n) => { const a = new Uint8Array(n); for (let i = 0; i < n; i++) a[i] = (i * 131 + 7 + (i >> 8)) & 255; return a.buffer; };

const liveAt = process.argv.indexOf('--live');
if (liveAt >= 0) await live(process.argv[liveAt + 1]);
else await unit();

console.log(`\n${passed}/${passed + failed} checks passed${failed ? `, ${failed} FAILED` : ''}.`);
process.exit(failed ? 1 : 0);

// ================================================================================================
// Unit: the relay's logic over fakes of the Workers runtime
// ================================================================================================
async function unit() {
  // ---- fakes ------------------------------------------------------------------------------------
  // Runtime events (a socket's message or close reaching the room) run later, in order, as in
  // the runtime: flush() runs them all.
  const queue = [];
  const later = (fn) => queue.push(fn);
  async function flush() { while (queue.length) await queue.shift()(); }

  const COPY = (m) => (m instanceof ArrayBuffer ? m.slice(0) : m);

  // One end of a fake WebSocketPair. The test holds the client end (the browser); the relay
  // holds the server end. server.mode: '' (not accepted), 'plain' (accept()), 'hib'
  // (ctx.acceptWebSocket: its events go to the room object that is current at the time).
  class End {
    constructor() {
      this.readyState = 1; this.other = null; this.client = false; this.mode = '';
      this.got = []; this.closeCode = 0; this.att = null; this.tags = null; this.ctx = null;
    }
    accept() { this.mode = 'plain'; }
    serializeAttachment(v) { this.att = JSON.parse(JSON.stringify(v)); }
    deserializeAttachment() { return this.att; }
    send(m) {
      if (this.readyState !== 1) throw new TypeError('send on a closed WebSocket');
      const to = this.other;
      if (!this.client) { to.got.push(COPY(m)); return; }
      // the browser sends: the auto-response answers a ping without waking the room
      const s = to;
      if (s.mode !== 'hib') return;
      const ctx = s.ctx;
      if (typeof m === 'string' && ctx.auto && m === ctx.auto.getRequest()) { ctx.autoAnswered++; s.send(ctx.auto.getResponse()); return; }
      const data = COPY(m);
      later(() => ctx.room().webSocketMessage(s, data));
    }
    close(code) {
      if (this.readyState !== 1) return;              // already closing / closed: ignored
      this.readyState = 3;
      const to = this.other;
      if (!this.client) {
        // the relay closes: the browser sees it and replies (the runtime then calls webSocketClose)
        to.closeCode = code || 1005; to.readyState = 3;
        if (this.mode === 'hib') { const ctx = this.ctx; later(() => ctx.room().webSocketClose(this, code || 1005, '', true)); }
        return;
      }
      // the browser closes (leaves): the runtime replies at once (web_socket_auto_reply_to_close)
      to.readyState = 3; to.closeCode = code || 1005;
      if (to.mode === 'hib') { const ctx = to.ctx; later(() => ctx.room().webSocketClose(to, code || 1005, '', true)); }
    }
    // the connection drops (no close frame)
    drop() {
      this.readyState = 3;
      const s = this.other;
      s.readyState = 3;
      if (s.mode === 'hib') { const ctx = s.ctx; later(() => ctx.room().webSocketError(s, new Error('dropped'))); }
    }
    json() { return this.got.filter((m) => typeof m === 'string').map((m) => JSON.parse(m)); }
    bins() { return this.got.filter((m) => m instanceof ArrayBuffer); }
  }
  class WebSocketPair {
    constructor() {
      const c = new End(), s = new End();
      c.client = true; c.other = s; s.other = c;
      this[0] = c; this[1] = s;
    }
  }
  class WebSocketRequestResponsePair {
    constructor(req, res) { this.req = req; this.res = res; }
    getRequest() { return this.req; }
    getResponse() { return this.res; }
  }
  class Response {
    constructor(body, init) {
      const i = init || {};
      this.body = body; this.status = i.status || 200; this.webSocket = i.webSocket || null;
      this.headers = new Headers(i.headers || {});
    }
  }

  function makeCtx(ns, name) {
    const ctx = {
      name, sockets: [], auto: null, alarm: null, writes: 0, autoAnswered: 0,
      room: () => ns.objs.get(name).room,
      acceptWebSocket(ws, tags) {
        if (ws.mode) throw new Error('already accepted');
        ws.mode = 'hib'; ws.tags = (tags || []).slice(); ws.ctx = ctx; ctx.sockets.push(ws);
      },
      getWebSockets(tag) { return ctx.sockets.filter((w) => w.readyState !== 3 && (tag === undefined || w.tags.includes(tag))); },
      getTags(ws) { if (ws.ctx !== ctx) throw new Error('not accepted here'); return ws.tags.slice(); },
      setWebSocketAutoResponse(p) { ctx.auto = p || null; },
      storage: {
        async setAlarm(t) { ctx.alarm = t; ctx.writes++; },
        async deleteAlarm() { if (ctx.alarm !== null) ctx.writes++; ctx.alarm = null; },
        async getAlarm() { return ctx.alarm; },
      },
    };
    return ctx;
  }

  // The env.ROOM namespace: one object per name, made on first use. hibernate(name) puts a
  // fresh Room over the same sockets (what the runtime does after evicting the object).
  function makeEnv(Room) {
    const env = {};
    const ns = {
      objs: new Map(), fetches: 0, wakes: 0,
      idFromName(name) { return { name }; },
      get(id) { return { fetch: async (req) => { ns.fetches++; return obj(id.name).room.fetch(req); } }; },
      hibernate(name) { const o = ns.objs.get(name); o.room = new Room(o.ctx, env); ns.wakes++; },
    };
    function obj(name) {
      let o = ns.objs.get(name);
      if (!o) { o = { ctx: makeCtx(ns, name), room: null }; ns.objs.set(name, o); o.room = new Room(o.ctx, env); }
      return o;
    }
    env.ROOM = ns;
    return env;
  }

  // a relay over the fakes; codes: scripted room codes (else the real crypto)
  function setup(codes) {
    const rt = { WebSocketPair, WebSocketRequestResponsePair, Response, Request, Headers };
    if (codes) {
      const q = [...codes.join('')];
      rt.random = (n) => { const c = q.length ? q.shift() : 'A'; return CODE_LETTERS.indexOf(c) % n; };
    }
    const relay = createRelay(rt);
    let wsMsgs = 0;
    class Room extends relay.Room {
      async webSocketMessage(ws, m) { wsMsgs++; return super.webSocketMessage(ws, m); }
    }
    const env = makeEnv(Room);
    const req = (path, headers, method) => new Request('https://relay.test' + path, {
      method: method || 'GET',
      headers: Object.assign({ Origin: PAGES_ORIGIN, Upgrade: 'websocket', Connection: 'Upgrade' }, headers || {}),
    });
    const go = async (path, headers, method) => { const r = await relay.fetch(req(path, headers, method), env); await flush(); return r; };
    const host = async () => { const r = await go('/ws?host'); return { r, c: r.webSocket, code: r.webSocket ? (r.webSocket.json()[0] || {}).code : '' }; };
    const join = async (code) => { const r = await go('/ws?join=' + encodeURIComponent(code)); return { r, c: r.webSocket }; };
    return { relay, env, ns: env.ROOM, go, host, join, msgs: () => wsMsgs, Room };
  }

  // nothing about the players is logged: every console call during the unit run is counted
  const logged = [];
  const saved = { log: console.log, error: console.error, warn: console.warn, info: console.info, debug: console.debug };
  const quiet = () => { for (const k of ['error', 'warn', 'info', 'debug']) console[k] = (...a) => logged.push(k + ' ' + a.join(' ')); };
  quiet();

  // ---- 1. a host gets a room ----------------------------------------------------------------------
  {
    const T = setup();
    const { r, c, code } = await T.host();
    const first = c ? c.json()[0] : null;
    const o = T.ns.objs.get(code);
    check('host: GET /ws?host upgrades (101) and the first message is {t:room, code, urls: []}, a 4-letter code from server.mjs\'s set',
      r.status === 101 && first && first.t === 'room' && CODE_RE.test(first.code) && Array.isArray(first.urls) && first.urls.length === 0 &&
      CODE_LETTERS === 'ACDEFGHJKMNPRTWXYZ', JSON.stringify(first));
    const s = o && o.ctx.sockets[0];
    check('host: the room is the Durable Object named by the code; its socket is hibernatable, tagged host, the code in its attachment; the ping auto-response is set',
      o && o.ctx.sockets.length === 1 && s.mode === 'hib' && s.tags.join() === 'host' && s.att && s.att.code === code &&
      o.ctx.auto && o.ctx.auto.getRequest() === PING && o.ctx.auto.getResponse() === PONG, `${code} ${s && s.mode} ${s && s.tags}`);
    check('host: the lobby alarm is set 30 minutes ahead', o && o.ctx.alarm !== null && Math.abs(o.ctx.alarm - (Date.now() + LOBBY_MS)) < 5000, `${o && o.ctx.alarm}`);
    const codes = new Set();
    for (let i = 0; i < 40; i++) codes.add((await T.host()).code);
    check('host: codes come from the platform\'s crypto (40 rooms, 40 valid codes, nearly all different)',
      [...codes].every((x) => CODE_RE.test(x)) && codes.size >= 38, `${codes.size} different`);
  }

  // ---- 2. pairing, relaying, ping -----------------------------------------------------------------
  {
    const T = setup(['RTWX', 'RTWX']);
    const H = await T.host();
    const o = T.ns.objs.get(H.code);
    // before pairing: a binary and a text message from the waiting host go nowhere
    H.c.send(randomBuf(64));
    H.c.send('{"t":"early"}');
    await flush();
    const wokeEarly = T.msgs();
    // a ping before pairing: answered by the auto-response, the room not woken
    H.c.send(PING);
    await flush();
    const pongEarly = H.c.got[H.c.got.length - 1] === PONG && T.msgs() === wokeEarly;
    const G = await T.join(H.code.toLowerCase());
    const gj = G.c.json(), hj = H.c.json();
    check('join: GET /ws?join=code (any case) -> the guest gets {t:joined, code}, the host {t:guest}; the guest socket is tagged guest; the lobby alarm is cleared',
      G.r.status === 101 && gj[0] && gj[0].t === 'joined' && gj[0].code === H.code && hj[hj.length - 1].t === 'guest' &&
      o.ctx.getWebSockets('guest').length === 1 && o.ctx.alarm === null, JSON.stringify(gj));
    check('before pairing: the waiting host\'s binary (and text) is dropped - the guest never gets it',
      G.c.bins().length === 0 && G.c.json().length === 1 && wokeEarly === 2, `guest got ${G.c.got.length}`);
    check('ping before pairing: {"t":"ping"} answered {"t":"pong"} by the auto-response, without waking the room', pongEarly);

    // text and binary, both ways, byte for byte
    const hTxt = '{"t":"hello","v":2,"edits":"' + 'é'.repeat(50) + '","diff":2}';
    const gTxt = '{"t":"pick","id":10,"role":1}';
    const snap = new Float32Array(256); for (let i = 0; i < snap.length; i++) snap[i] = Math.sin(i) * 1000;
    const inp = new Float32Array([2, 0.5, -1, 3, 1, 0, 0, 0]);
    const big = randomBuf(200000);
    H.c.send(hTxt); H.c.send(snap.buffer); H.c.send(big);
    G.c.send(gTxt); G.c.send(inp.buffer);
    await flush();
    const gRecv = G.c.got.slice(1), hRecv = H.c.got.slice(H.c.got.length - 2);
    check('paired: text and binary pass both ways unchanged, byte for byte (a 1 KB snapshot, a 200 KB binary, UTF-8 text; the guest\'s input)',
      gRecv.length === 3 && gRecv[0] === hTxt && bytesEqual(gRecv[1], snap.buffer) && bytesEqual(gRecv[2], big) &&
      hRecv.length === 2 && hRecv[0] === gTxt && bytesEqual(hRecv[1], inp.buffer),
      `guest got ${gRecv.length}, host got ${hRecv.length}`);

    // a ping while paired: answered, never forwarded, the room not woken
    const nG = G.c.got.length, nH = H.c.got.length, m0 = T.msgs(), a0 = o.ctx.autoAnswered;
    H.c.send(PING); G.c.send(PING);
    await flush();
    check('ping while paired: each side gets {"t":"pong"}, the other side nothing; answered by the auto-response pair, the room not woken',
      H.c.got.length === nH + 1 && H.c.got[nH] === PONG && G.c.got.length === nG + 1 && G.c.got[nG] === PONG &&
      T.msgs() === m0 && o.ctx.autoAnswered === a0 + 2, `host +${H.c.got.length - nH} guest +${G.c.got.length - nG}`);
    // the fallback (a ping that reaches webSocketMessage): answered to the sender, not forwarded
    const hostSock = o.ctx.getWebSockets('host')[0];
    const nG2 = G.c.got.length, nH2 = H.c.got.length;
    await o.room.webSocketMessage(hostSock, PING);
    check('...and a ping that reaches the room itself is answered to the sender and not forwarded',
      H.c.got.length === nH2 + 1 && H.c.got[nH2] === PONG && G.c.got.length === nG2);

    // oversize: dropped (binary and text, UTF-8 counted in bytes); exactly the limit passes
    const nG3 = G.c.got.length;
    H.c.send(randomBuf(MAX_MESSAGE + 1));
    H.c.send('x'.repeat(MAX_MESSAGE + 1));
    H.c.send('é'.repeat(MAX_MESSAGE / 2 + 1));          // 2 bytes each: over the limit in bytes
    H.c.send(randomBuf(MAX_MESSAGE));
    await flush();
    const after = G.c.got.slice(nG3);
    check('a message over 256 KB is dropped (binary, text, and text over in UTF-8 bytes); exactly 256 KB passes',
      after.length === 1 && after[0] instanceof ArrayBuffer && after[0].byteLength === MAX_MESSAGE, `passed ${after.length}`);

    // FULL: a third player
    const C = await T.join(H.code);
    check('FULL: a third player gets {t:nojoin, why:FULL} and its socket closes; the room keeps its two',
      C.r.status === 101 && C.c.json()[0] && C.c.json()[0].why === 'FULL' && C.c.json()[0].t === 'nojoin' && C.c.readyState === 3 &&
      C.c.closeCode === 1000 && o.ctx.getWebSockets().length === 2, JSON.stringify(C.c.json()));

    // simulated hibernation: a fresh Room over the same sockets still relays
    T.ns.hibernate(H.code);
    const nG4 = G.c.got.length, nH4 = H.c.got.length;
    H.c.send(snap.buffer); G.c.send(gTxt); H.c.send(PING);
    await flush();
    check('after hibernation (a fresh Room object over the same sockets): the pair still relays both ways; the auto-response is set again',
      T.ns.wakes === 1 && bytesEqual(G.c.got[nG4], snap.buffer) && G.c.got.length === nG4 + 1 &&
      H.c.got.length === nH4 + 2 && H.c.got.slice(nH4).includes(gTxt) && H.c.got.slice(nH4).includes(PONG) &&
      o.ctx.auto && o.ctx.auto.getRequest() === PING, `guest +${G.c.got.length - nG4} host +${H.c.got.length - nH4}`);

    // the guest leaves (after the hibernation): the host gets left, the room closes
    G.c.close(1001);
    await flush();
    const hl = H.c.json();
    check('the guest leaves: the host gets {t:left} and its socket is closed (1000); the room has no sockets and no alarm (free)',
      hl[hl.length - 1].t === 'left' && H.c.readyState === 3 && H.c.closeCode === 1000 && o.ctx.getWebSockets().length === 0 && o.ctx.alarm === null,
      `host closed ${H.c.closeCode}, sockets ${o.ctx.getWebSockets().length}`);
    check('storage: no write per message - one alarm set and one delete for the whole room', o.ctx.writes === 2, `${o.ctx.writes} writes`);
    // the code is free again: the same object takes a new host
    const again = await T.host();
    check('...and the same code can host a new room', again.code === 'RTWX' && again.r.status === 101 && o.ctx.getWebSockets('host').length === 1, again.code);
  }

  // ---- 3. the host leaves / drops -----------------------------------------------------------------
  {
    const T = setup();
    const H = await T.host();
    const G = await T.join(H.code);
    H.c.close(1000);
    await flush();
    const gl = G.c.json();
    const o = T.ns.objs.get(H.code);
    check('the host leaves: the guest gets {t:left} and is closed; the room is empty',
      gl[gl.length - 1].t === 'left' && G.c.readyState === 3 && o.ctx.getWebSockets().length === 0);
    const H2 = await T.host();
    const G2 = await T.join(H2.code);
    G2.c.drop();
    await flush();
    const hl = H2.c.json();
    const o2 = T.ns.objs.get(H2.code);
    check('the guest\'s connection drops (no close frame: webSocketError): the host gets {t:left} and is closed; the room is empty',
      hl[hl.length - 1].t === 'left' && H2.c.readyState === 3 && o2.ctx.getWebSockets().length === 0);
    // a host alone leaves: nobody to tell, the alarm goes
    const H3 = await T.host();
    const o3 = T.ns.objs.get(H3.code);
    H3.c.close(1000);
    await flush();
    check('a host alone leaves: the room is empty and its alarm deleted', o3.ctx.getWebSockets().length === 0 && o3.ctx.alarm === null);
  }

  // ---- 4. NO ROOM ----------------------------------------------------------------------------------
  {
    const T = setup();
    const before = T.ns.objs.size;
    const bad = [];
    for (const code of ['AB', 'ABCD', 'ACDE1', '', 'AC%20D', 'ÀCDE']) {
      const J = await T.join(code);
      const m = J.c && J.c.json()[0];
      if (!(J.r.status === 101 && m && m.t === 'nojoin' && m.why === 'NO ROOM' && J.c.readyState === 3)) bad.push(code);
    }
    const J0 = await T.go('/ws?join');
    const m0 = J0.webSocket && J0.webSocket.json()[0];
    check('NO ROOM: a malformed code (too short, a letter not in the set, too long, empty, others) is refused by the Worker, closed, no room object touched',
      bad.length === 0 && m0 && m0.why === 'NO ROOM' && T.ns.objs.size === before && T.ns.fetches === 0, `bad ${bad.join(',')} objects ${T.ns.objs.size}`);
    const U = await T.join('ZZZZ');
    const mu = U.c.json()[0];
    const oz = T.ns.objs.get('ZZZZ');
    check('NO ROOM: a well-formed code with no host -> {t:nojoin, why:NO ROOM}, then the socket closes; the room keeps no socket',
      mu && mu.t === 'nojoin' && mu.why === 'NO ROOM' && U.c.readyState === 3 && oz && oz.ctx.sockets.length === 0, JSON.stringify(mu));
  }

  // ---- 5. a taken code is retried; BUSY after 8 -----------------------------------------------------
  {
    const T = setup(['ACDE', 'ACDE', 'FGHJ']);
    const A = await T.host();
    const f0 = T.ns.fetches;
    const B = await T.host();
    check('a taken code is retried: the room answers 409 and the Worker tries a new code (ACDE taken -> FGHJ)',
      A.code === 'ACDE' && B.code === 'FGHJ' && T.ns.fetches - f0 === 2 && B.r.status === 101, `${A.code} ${B.code} tries ${T.ns.fetches - f0}`);
    const T2 = setup(Array(1 + HOST_TRIES).fill('KMNP'));
    const K = await T2.host();
    const f1 = T2.ns.fetches;
    const Z = await T2.host();
    const mz = Z.c.json()[0];
    check('BUSY: after 8 taken codes the Worker accepts a socket itself, sends {t:nojoin, why:BUSY} and closes it; the first room is untouched',
      K.code === 'KMNP' && T2.ns.fetches - f1 === HOST_TRIES && HOST_TRIES === 8 && Z.r.status === 101 && mz && mz.t === 'nojoin' && mz.why === 'BUSY' &&
      Z.c.readyState === 3 && T2.ns.objs.get('KMNP').ctx.getWebSockets().length === 1, `tries ${T2.ns.fetches - f1} ${JSON.stringify(mz)}`);
  }

  // ---- 6. the lobby alarm ---------------------------------------------------------------------------
  {
    const T = setup();
    const H = await T.host();
    const o = T.ns.objs.get(H.code);
    T.ns.hibernate(H.code);                         // the alarm wakes a fresh object
    await o.room.alarm();
    await flush();
    check('the lobby alarm closes a room that only has a host (after hibernation too): its socket closed, the room empty, the alarm gone',
      H.c.readyState === 3 && o.ctx.getWebSockets().length === 0 && o.ctx.alarm === null, `${H.c.readyState} ${o.ctx.getWebSockets().length}`);
    const H2 = await T.host();
    const G2 = await T.join(H2.code);
    const o2 = T.ns.objs.get(H2.code);
    await o2.room.alarm();                          // alarms are at-least-once: a late one
    await flush();
    H2.c.send('{"t":"still"}');
    await flush();
    check('...and an alarm that fires after the pair formed changes nothing (both open, still relaying)',
      H2.c.readyState === 1 && G2.c.readyState === 1 && G2.c.got[G2.c.got.length - 1] === '{"t":"still"}');
  }

  // ---- 7. the Worker's guards -----------------------------------------------------------------------
  {
    const T = setup();
    const st = async (path, headers, method) => (await T.go(path, headers, method)).status;
    const badO = [];
    for (const o of ['http://evil.example', 'https://lazerx2reem.github.io.evil.example', 'http://lazerx2reem.github.io',
      'https://other.github.io', 'http://localhost.evil.example', 'https://localhost:8000', 'null']) {
      if (await st('/ws?host', { Origin: o }) !== 403) badO.push(o);
    }
    const noOrigin = await T.relay.fetch(new Request('https://relay.test/ws?host', { headers: { Upgrade: 'websocket' } }), T.env);
    const elsewhere403 = await st('/anything', { Origin: 'http://evil.example' });
    check('a bad Origin gets 403, before anything else (another site, look-alikes, http for the Pages site, no Origin; also on other paths); no room touched',
      badO.length === 0 && noOrigin.status === 403 && elsewhere403 === 403 && T.ns.fetches === 0, badO.join(', '));
    const goodO = [];
    for (const o of [PAGES_ORIGIN, 'http://localhost:5173', 'http://127.0.0.1:8158', 'http://localhost', 'http://127.0.0.1:8787']) {
      if (!originOk(o) || await st('/ws?host', { Origin: o }) !== 101) goodO.push(o);
    }
    check('allowed Origins: the game\'s site (https://lazerx2reem.github.io) and http://localhost / 127.0.0.1 on any port', goodO.length === 0, goodO.join(', '));
    const noUp = await T.go('/ws?host', { Upgrade: '' });
    const noUp2 = await st('/ws?join=ACDE', { Upgrade: '' });
    const paths = [];
    for (const p of ['/', '/ws/', '/wsx', '/ws/x', '/index.html', '/ws?other=1', '/ws']) if (await st(p) !== 404) paths.push(p);
    const post = await st('/ws?host', {}, 'POST');
    check('/ws without Upgrade: websocket gets 426 (naming websocket); any other path, or /ws with no role, 404; a POST upgrade 405',
      noUp.status === 426 && noUp.headers.get('Upgrade') === 'websocket' && noUp2 === 426 && paths.length === 0 && post === 405,
      `${noUp.status} ${noUp2} ${paths.join(',')} ${post}`);
  }

  for (const k of Object.keys(saved)) if (k !== 'log') console[k] = saved[k];
  check('nothing about the players or messages is logged (no console output from the relay)', logged.length === 0, logged.slice(0, 2).join(' | '));
}

// ================================================================================================
// Live: a running relay (wrangler dev), through Node's own WebSocket and fetch
// ================================================================================================
async function live(wsUrl) {
  if (!wsUrl || !/^wss?:\/\//.test(wsUrl)) { console.log('usage: node tools/relay_test.mjs --live ws://127.0.0.1:8787/ws'); failed++; return; }
  if (typeof WebSocket !== 'function') { console.log('this Node has no WebSocket (Node 22 or later)'); failed++; return; }
  const httpBase = wsUrl.replace(/^ws/, 'http').replace(/\/ws$/, '');
  console.log(`live relay: ${wsUrl}`);

  // a client: Node's WebSocket with the game page's Origin (undici's headers option)
  function client(query, origin) {
    return new Promise((done) => {
      const c = { got: [], open: false, closed: false, closeCode: 0, error: false };
      let ws;
      try { ws = new WebSocket(wsUrl + query, { headers: { Origin: origin || PAGES_ORIGIN } }); } catch (e) { c.error = true; done(c); return; }
      ws.binaryType = 'arraybuffer';
      c.ws = ws;
      ws.onopen = () => { c.open = true; done(c); };
      ws.onmessage = (e) => c.got.push(e.data);
      ws.onerror = () => { c.error = true; if (!c.open) done(c); };
      ws.onclose = (e) => { c.closed = true; c.closeCode = e.code; if (!c.open) done(c); };
      c.json = () => c.got.filter((m) => typeof m === 'string').map((m) => JSON.parse(m));
      c.wait = async (pred, ms = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) { const m = c.got.find(pred); if (m !== undefined) return m; await sleep(15); }
        return undefined;
      };
      c.waitFrom = async (n, pred, ms = 3000) => {
        const t0 = Date.now();
        while (Date.now() - t0 < ms) { for (let i = n; i < c.got.length; i++) if (pred(c.got[i])) return c.got[i]; await sleep(15); }
        return undefined;
      };
      c.waitClosed = async (ms = 3000) => { const t0 = Date.now(); while (!c.closed && Date.now() - t0 < ms) await sleep(15); return c.closed; };
      // the relay closed this socket: its close frame has arrived (readyState CLOSING or CLOSED).
      // (wrangler dev's local proxy keeps the TCP connection about 10 s after the closing
      // handshake, so Node's close event comes late there; the game acts on {t:left} at once.)
      c.waitClosing = async (ms = 3000) => { if (!c.ws) return false; const t0 = Date.now(); while (c.ws.readyState < 2 && Date.now() - t0 < ms) await sleep(15); return c.ws.readyState >= 2; };
      setTimeout(() => { if (!c.open && !c.closed) { c.error = true; done(c); } }, 8000);
    });
  }
  const isJson = (t) => (m) => typeof m === 'string' && JSON.parse(m).t === t;

  // HTTP: the guards
  {
    const st = async (path, headers) => { try { return (await fetch(httpBase + path, { headers })).status; } catch (e) { return 'ERR ' + e.message; } };
    const bad = await st('/ws?host', { Origin: 'http://evil.example' });
    const none = await st('/ws?host', {});
    const noUp = await st('/ws?host', { Origin: PAGES_ORIGIN });
    const other = await st('/nope', { Origin: PAGES_ORIGIN });
    const evilWs = await client('?host', 'http://evil.example');
    check('live: a bad Origin 403 (and no Origin), a WebSocket from another site refused; /ws without Upgrade 426; another path 404',
      bad === 403 && none === 403 && !evilWs.open && noUp === 426 && other === 404, `${bad} ${none} ws-open ${evilWs.open} ${noUp} ${other}`);
  }

  // pairing, relaying, ping, FULL, NO ROOM, leaving
  const H = await client('?host');
  const room = H.open ? await H.wait(isJson('room')) : undefined;
  const code = room ? JSON.parse(room).code : '';
  check('live: GET /ws?host opens and gets {t:room} with a 4-letter code and urls []',
    H.open && room && CODE_RE.test(code) && JSON.parse(room).urls.length === 0, room || 'no room message');
  if (!code) return;
  // before pairing: the host's binary and text go nowhere; its ping is answered
  H.ws.send(randomBuf(32));
  H.ws.send('{"t":"early"}');
  H.ws.send(PING);
  const pong0 = await H.wait((m) => m === PONG);
  const G = await client('?join=' + code.toLowerCase());
  const joined = await G.wait(isJson('joined'));
  const guestMsg = await H.wait(isJson('guest'));
  check('live: a ping before pairing is answered {"t":"pong"}; GET /ws?join=code (any case) -> joined (with the code), and the host gets guest',
    pong0 === PONG && G.open && joined && JSON.parse(joined).code === code && guestMsg !== undefined, `${joined}`);
  await sleep(300);
  check('live: the host\'s binary and text from before pairing never reach the guest', G.got.length === 1, `guest got ${G.got.length}`);

  const hTxt = '{"t":"hello","v":2,"edits":"' + 'é'.repeat(40) + '","diff":2}';
  const snap = new Float32Array(256); for (let i = 0; i < snap.length; i++) snap[i] = Math.cos(i) * 500;
  const inp = new Float32Array([2, -0.5, 1, 5, 2, 0, 1, 0]);
  const big = randomBuf(200000);
  H.ws.send(hTxt); H.ws.send(snap.buffer); H.ws.send(big);
  G.ws.send('{"t":"pick","id":10,"role":1}'); G.ws.send(inp.buffer);
  const gotTxt = await G.wait((m) => m === hTxt);
  const t0 = Date.now();
  while (G.got.filter((m) => m instanceof ArrayBuffer).length < 2 && Date.now() - t0 < 4000) await sleep(15);
  const gb = G.got.filter((m) => m instanceof ArrayBuffer);
  const hTxt2 = await H.wait((m) => m === '{"t":"pick","id":10,"role":1}');
  const hb = await H.wait((m) => m instanceof ArrayBuffer);
  check('live: paired - text and binary pass both ways unchanged, byte for byte (UTF-8 text, a 1 KB snapshot, 200 KB, the guest\'s input)',
    gotTxt === hTxt && gb.length === 2 && bytesEqual(gb[0], snap.buffer) && bytesEqual(gb[1], big) && hTxt2 !== undefined && bytesEqual(hb, inp.buffer),
    `guest binaries ${gb.length}`);

  // ping while paired: answered, not forwarded; RTT
  const nG = G.got.length, nH = H.got.length;
  const p0 = performance.now();
  H.ws.send(PING);
  const pong1 = await H.waitFrom(nH, (m) => m === PONG);
  const rtt = performance.now() - p0;
  G.ws.send(PING);
  await sleep(400);
  const hostNew = H.got.slice(nH), guestNew = G.got.slice(nG);
  check('live: a ping while paired is answered {"t":"pong"} to the sender only, never passed on',
    pong1 === PONG && hostNew.filter((m) => m === PONG).length === 1 && hostNew.length === 1 && guestNew.length === 1 && guestNew[0] === PONG,
    `round trip ${Math.round(rtt)} ms; host got ${JSON.stringify(hostNew)}, guest got ${JSON.stringify(guestNew)}`);

  // oversize: dropped
  const nG2 = G.got.length;
  H.ws.send(randomBuf(MAX_MESSAGE + 1));
  H.ws.send('{"t":"after"}');
  const afterBig = await G.wait((m) => m === '{"t":"after"}');
  check('live: a message over 256 KB is dropped (the next one still passes)', afterBig !== undefined && G.got.length === nG2 + 1, `guest got ${G.got.length - nG2}`);

  // FULL and NO ROOM
  const C = await client('?join=' + code);
  const full = C.open ? await C.wait(isJson('nojoin')) : undefined;
  const cClosed = await C.waitClosing();
  const U = await client('?join=' + (code === 'ZZZZ' ? 'YYYY' : 'ZZZZ'));
  const nor = U.open ? await U.wait(isJson('nojoin')) : undefined;
  const uClosed = await U.waitClosing();
  const M = await client('?join=AB1');
  const mal = M.open ? await M.wait(isJson('nojoin')) : undefined;
  const mClosed = await M.waitClosing();
  check('live: a third player FULL, an unknown code NO ROOM, a malformed code NO ROOM - each {t:nojoin}, then the socket closes',
    full && JSON.parse(full).why === 'FULL' && cClosed && nor && JSON.parse(nor).why === 'NO ROOM' && uClosed && mal && JSON.parse(mal).why === 'NO ROOM' && mClosed,
    `${full} ${nor} ${mal}`);

  // the guest leaves: the host gets left and is closed
  G.ws.close(1000);
  const left = await H.wait(isJson('left'));
  const hClosed = await H.waitClosing();
  check('live: the guest leaves -> the host gets {t:left} and the relay closes its socket (the room closes)', left !== undefined && hClosed, `left ${!!left}, closing ${hClosed} (readyState ${H.ws.readyState})`);
  // the host leaves: the guest is told
  const H2 = await client('?host');
  const r2 = await H2.wait(isJson('room'));
  const G2 = await client('?join=' + (r2 ? JSON.parse(r2).code : 'ZZZZ'));
  await G2.wait(isJson('joined'));
  H2.ws.close(1000);
  const left2 = await G2.wait(isJson('left'));
  const g2Closed = await G2.waitClosing();
  check('live: the host leaves -> the guest gets {t:left} and the relay closes its socket', left2 !== undefined && g2Closed, `left ${!!left2}, closing ${g2Closed} (readyState ${G2.ws.readyState})`);
  const done = await G2.waitClosed(15000);
  check('live: ...and that close completes (code 1000)', done && G2.closeCode === 1000, `closed ${done} code ${G2.closeCode}`);
}
