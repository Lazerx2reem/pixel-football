// Online play, the connection (docs/specs/phase5-reach.md, 5.2; docs/specs/phase7-online-anywhere.md):
// one WebSocket to a relay, opened by HOST or JOIN and closed on leaving. This is the only file
// that talks to a relay. Two kinds, the same protocol (the role in the URL):
//   - the LAN server, server/server.mjs (npm run server): the page's own /ws;
//   - the cloud relay, relay/ (a Cloudflare Worker): RELAY_URL (window.__pfRelay in tests).
// Tried in that order: the page's own /ws only when the page is http(s) and not on GitHub Pages
// (*.github.io has no relay), then the cloud; a socket that closes before it ever opened moves
// on to the next. None left: status 'noserver'.
//   ws(s)://<relay>/ws?host           -> {t:'room', code, urls}
//   ws(s)://<relay>/ws?join=ABCD      -> {t:'joined'} (the host gets {t:'guest'}) or {t:'nojoin', why}
// Keep-alive: exactly {"t":"ping"} as soon as the socket opens, then every PING_LOBBY ms (not
// paired, or in the lobby) or PING_MATCH ms (net.inMatch), from a timer, never per frame; the
// relay answers {"t":"pong"} itself and never passes a ping on. net.rtt is the latest round trip.
//
//   const net = createNet()
//   net.host() / net.join(code)   connect and ask for a room / join one
//   net.leave()                   close the connection (the relay tells the other player)
//   net.send(obj)                 a lobby message (JSON) to the other player
//   net.sendBin(view)             a binary message (a Float32Array view) to the other player
//   net.inbox                     the other player's lobby messages, oldest first
//   net.take(t)                   the oldest inbox message of type t, taken out (others stay), or null
//   net.role                      ROLE.NONE / HOST / GUEST
//   net.status                    'idle' | 'connecting' | 'room' (hosting, code shown) | 'paired' |
//                                 'noserver' (no relay reachable: net.triedLan / net.triedCloud
//                                 say which were tried) |
//                                 'refused' (why: 'NO ROOM' | 'FULL' | 'BUSY') | 'closed' |
//                                 'version' (the other side runs another build: the room is left)
//   net.protocol                  this build's protocol number (PROTOCOL; a test may change it)
//   net.peerV                     the other side's: -1 not known yet, 0 none (an older build), else
//                                 its number (equal to net.protocol once paired and checked)
//   net.versionFail(v)            the other side's version v is not ours: leave the room ('version')
//   net.code, net.urls            the room's code; the addresses the LAN server can be opened at
//                                 (the cloud's: none)
//   net.viaCloud                  connected through the cloud relay (not the page's own server)
//   net.triedLan, net.triedCloud  this connection tried the page's own /ws / a cloud relay
//   net.rtt                       the latest ping round trip in ms (-1 until known)
//   net.inMatch                   set by main.js while an online match runs (pings every 20 s)
//   net.peerLeft                  the other player left (or the connection was lost) once paired
//   net.remote                    host: the guest's input (snap.js createRemoteInput)
//   net.snaps                     guest: the received snapshots (snap.js createGuestSnaps)
//   net.rb                        a rollback match's session (rollback.js; set by main.js, else
//                                 null): both sides' K_RB inputs and the host's K_STATE go to it
//   net.desyncs                   rollback: desyncs seen this connection (the host's state sent)
// The message handlers may allocate (they run per message, not per frame).
//
// The protocol check (docs/specs/phase6-9-online.md): as soon as the two are paired, each side
// sends { t: 'hi', v: PROTOCOL } (the host on 'guest', the guest on 'joined'), so it is the first
// message the other side gets from it. The first message from the other side must be that 'hi'
// with the same number; anything else first (Phase 5's build, protocol 1, sends no 'hi') or
// another number is a mismatch: the room is left at once and status is 'version' (the lobby
// says UPDATE THE GAME ON BOTH COMPUTERS). Nothing else from the other build is taken in: no
// lobby message reaches the inbox and no binary message is read until the check has passed.
// (A host whose guest sends nothing at all, an old build waiting for the host's pick, gives up
// after HI_WAIT: src/online/ui.js.) The 'hello' and 'start' messages carry the number too.

import { createRemoteInput, createGuestSnaps, K_SNAP, K_INPUT } from './snap.js';
import { K_RB, K_STATE } from './rollback.js';

export const ROLE = { NONE: 0, HOST: 1, GUEST: 2 };
// The online protocol: bump it whenever a message or the snapshot layout changes, or the match
// itself plays differently (both computers run it under rollback) (Phase 5's build was 1; 6.9
// added the check, co-op, shoot-outs and fouls; 7.2 rollback, its messages; v32 keepers that save
// long shots, docs/specs/keeper-long-shots.md; v32.1 the clubs' aim and the attacking tactic,
// src/career/model.js MAP).
export const PROTOCOL = 5;

// The cloud relay's WebSocket URL, ending in /ws (wss://<worker>.workers.dev/ws), filled in
// after the relay is deployed (README: relay/). Empty: no cloud relay.
export const RELAY_URL = 'wss://floodlight-fives-relay.floodlight-fives.workers.dev/ws';
export const PING = '{"t":"ping"}';
export const PING_LOBBY = 5000, PING_MATCH = 20000;     // ms between pings: lobby / match

function pageLoc(loc) { return loc || (typeof location !== 'undefined' ? location : null); }

// The page's own /ws ('' when the page is not http(s), e.g. a file).
export function serverUrl(loc) {
  const l = pageLoc(loc);
  if (!l || (l.protocol !== 'http:' && l.protocol !== 'https:') || !l.host) return '';
  return (l.protocol === 'https:' ? 'wss://' : 'ws://') + l.host + '/ws';
}

// The cloud relay: window.__pfRelay when it is a string (tests: never the real relay), else RELAY_URL.
export function cloudUrl() {
  const o = typeof globalThis !== 'undefined' ? globalThis.__pfRelay : undefined;
  return typeof o === 'string' ? o : RELAY_URL;
}

// The relays to try, in order: [{ url, cloud }]. The page's own /ws unless the page is on
// GitHub Pages (static files, no relay), then the cloud relay if there is one.
export function relayList(loc, cloud) {
  const out = [];
  const l = pageLoc(loc), own = serverUrl(l);
  if (own && !/\.github\.io$/i.test(l.hostname || '')) out.push({ url: own, cloud: false });
  const c = cloud === undefined ? cloudUrl() : cloud;
  if (typeof c === 'string' && c) out.push({ url: c, cloud: true });
  return out;
}

// A relay URL with the role: ?host or ?join=CODE.
export function roleUrl(base, role, code) {
  return base + (base.indexOf('?') >= 0 ? '&' : '?') + (role === ROLE.HOST ? 'host' : 'join=' + encodeURIComponent(code));
}

// The game's address for the host's lobby through the cloud: host + path, upper case, a
// trailing index.html and / dropped (LAZERX2REEM.GITHUB.IO/PIXEL-FOOTBALL); '' without a page.
export function pageAddress(loc) {
  const l = pageLoc(loc);
  if (!l || !l.host) return '';
  let p = l.pathname || '';
  if (/\/index\.html$/i.test(p)) p = p.slice(0, -10);
  while (p.endsWith('/')) p = p.slice(0, -1);
  return (l.host + p).toUpperCase();
}

export function createNet(opts) {
  const o = opts || {};
  const WS = o.WebSocket || (typeof WebSocket !== 'undefined' ? WebSocket : null);
  const now = o.now || (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
  const net = {
    role: ROLE.NONE, status: 'idle', why: '', code: '', urls: [], peerLeft: false,
    inbox: [], ws: null, opened: false,
    protocol: PROTOCOL, peerV: -1,
    viaCloud: false, triedLan: false, triedCloud: false, rtt: -1, inMatch: false,
    remote: createRemoteInput(), snaps: createGuestSnaps(), rb: null, desyncs: 0,
    received: 0, sentBin: 0, pings: 0,
    host() { open(ROLE.HOST, ''); },
    join(code) { open(ROLE.GUEST, code); },
    leave, send, sendBin, take, versionFail,
  };
  let pingTimer = null, pingAt = 0;

  function take(t) {
    const q = net.inbox;
    for (let i = 0; i < q.length; i++) if (q[i].t === t) return q.splice(i, 1)[0];
    return null;
  }

  function open(role, code) {
    leave();
    net.role = role; net.status = 'connecting'; net.why = ''; net.code = role === ROLE.GUEST ? code : '';
    net.peerLeft = false; net.inbox.length = 0; net.opened = false; net.peerV = -1;
    net.viaCloud = false; net.triedLan = false; net.triedCloud = false; net.rtt = -1;
    net.remote.reset(); net.rb = null; net.desyncs = 0;
    // o.url: one relay (tests), o.cloud: whether it counts as the cloud one
    const list = o.url ? [{ url: o.url, cloud: !!o.cloud }] : relayList(o.location, o.cloudUrl);
    connect(list, 0, role, code);
  }

  // Relay i of the list; one that closes before it ever opened moves on to the next.
  function connect(list, i, role, code) {
    if (i >= list.length || !WS) { net.status = 'noserver'; return; }
    const r = list[i];
    if (r.cloud) net.triedCloud = true; else net.triedLan = true;
    let ws;
    try { ws = new WS(roleUrl(r.url, role, code)); } catch (e) { connect(list, i + 1, role, code); return; }
    ws.binaryType = 'arraybuffer';
    net.ws = ws;
    ws.onopen = () => {
      if (net.ws !== ws) return;
      net.opened = true;
      net.viaCloud = r.cloud;
      ping();
    };
    ws.onmessage = (e) => { if (net.ws === ws) onMessage(e.data); };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (net.ws !== ws) return;
      net.ws = null;
      stopPing();
      // never opened: no relay there (python's http.server, a closed port, no internet): the next
      if (!net.opened) { connect(list, i + 1, role, code); return; }
      if (net.status === 'paired') net.peerLeft = true;
      if (net.status !== 'refused') net.status = 'closed';
    };
  }

  // The keep-alive and the round trip: a ping now, the next in PING_LOBBY / PING_MATCH ms.
  function ping() {
    pingTimer = null;
    const ws = net.ws;
    if (ws === null || ws.readyState !== 1) return;
    try { ws.send(PING); } catch (e) { return; }
    pingAt = now();
    net.pings++;
    pingTimer = setTimeout(ping, net.inMatch ? PING_MATCH : PING_LOBBY);
  }
  function stopPing() {
    if (pingTimer !== null) { clearTimeout(pingTimer); pingTimer = null; }
    pingAt = 0;
  }

  function onMessage(d) {
    net.received++;
    // the relay's answer to a ping, before anything else: never the other side's first message
    if (d === '{"t":"pong"}') {
      if (pingAt > 0) { net.rtt = Math.max(0, Math.round(now() - pingAt)); pingAt = 0; }
      return;
    }
    if (typeof d !== 'string') {
      if (!(d instanceof ArrayBuffer) || d.byteLength < 8 || (d.byteLength & 3) !== 0) return;
      if (net.status !== 'paired' || net.peerV !== net.protocol) return;      // not checked: not read
      const a = new Float32Array(d);
      if (a[0] === K_RB || a[0] === K_STATE) { if (net.rb !== null) net.rb.receive(new Int32Array(d)); }
      else if (a[0] === K_INPUT && net.role === ROLE.HOST) net.remote.take(a);
      else if (a[0] === K_SNAP && net.role === ROLE.GUEST) net.snaps.push(a);
      return;
    }
    let m = null;
    try { m = JSON.parse(d); } catch (e) { m = null; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    switch (m.t) {
      case 'room': net.code = typeof m.code === 'string' ? m.code : ''; net.urls = Array.isArray(m.urls) ? m.urls.filter((u) => typeof u === 'string').slice(0, 4) : []; net.status = 'room'; return;
      case 'guest': net.status = 'paired'; net.peerV = -1; sayHi(); net.inbox.push(m); return;
      case 'joined': net.status = 'paired'; net.peerV = -1; sayHi(); return;
      case 'nojoin': net.status = 'refused'; net.why = typeof m.why === 'string' ? m.why : 'NO ROOM'; return;
      case 'left': net.peerLeft = true; net.status = 'closed'; return;
      case 'pong': return;                  // (a pong in another spelling: the relay's, never the peer's)
      default:
        if (net.status !== 'paired') return;
        if (net.peerV < 0) {
          // the other side's first message: its 'hi' (anything else first: an older build)
          const v = m.t === 'hi' && Number.isInteger(m.v) && m.v > 0 ? m.v : 0;
          if (v !== net.protocol) versionFail(v);
          else net.peerV = v;
          return;
        }
        if (m.t !== 'hi' && net.inbox.length < 64) net.inbox.push(m);
    }
  }

  function sayHi() { send({ t: 'hi', v: net.protocol }); }

  // The other side's protocol (v; 0: none, an older build) is not ours: leave the room now,
  // quietly (nothing more is read from it); status 'version' until leave().
  function versionFail(v) {
    const ws = net.ws;
    net.ws = null;
    stopPing();
    if (ws !== null) {
      ws.onopen = null; ws.onmessage = null; ws.onclose = null;
      try { ws.close(1000); } catch (e) { /* gone */ }
    }
    net.peerV = Number.isInteger(v) && v >= 0 ? v : 0;
    net.status = 'version';
    net.peerLeft = false;
    net.inbox.length = 0;
  }

  function send(obj) {
    const ws = net.ws;
    if (ws === null || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(obj)); return true; } catch (e) { return false; }
  }

  function sendBin(view) {
    const ws = net.ws;
    if (ws === null || ws.readyState !== 1 || net.status !== 'paired') return false;
    ws.send(view);
    net.sentBin++;
    return true;
  }

  function leave() {
    const ws = net.ws;
    net.ws = null;
    stopPing();
    if (ws !== null) {
      ws.onopen = null; ws.onmessage = null; ws.onclose = null;
      try { ws.close(1000); } catch (e) { /* gone */ }
    }
    net.role = ROLE.NONE; net.status = 'idle'; net.code = ''; net.why = ''; net.peerLeft = false;
    net.inbox.length = 0; net.opened = false; net.peerV = -1; net.inMatch = false; net.rtt = -1;
    net.rb = null;
  }

  return net;
}
