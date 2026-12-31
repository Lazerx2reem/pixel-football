// Online play, the connection (docs/specs/phase5-reach.md, 5.2; docs/specs/phase7-online-anywhere.md;
// docs/specs/phase8-5-online-direct.md): one WebSocket to a relay, opened by HOST or JOIN and
// closed on leaving, and - once the two are paired - a direct link between the two browsers for
// the match's input messages (src/online/rtc.js), the relay carrying its signalling. This is the
// only file that talks to a relay. Two kinds, the same protocol (the role in the URL):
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
//   net.send(obj)                 a lobby message (JSON) to the other player (the relay)
//   net.sendBin(view)             a binary message (a Float32Array view) to the other player (the relay)
//   net.sendRb(view)              a rollback input message: by the direct link when it is in use,
//                                 else (or as well, while that link is in doubt) by the relay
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
//   net.rtt                       the latest ping round trip to the relay in ms (-1 until known)
//   net.peerRtt                   the round trip between the two players in ms, by the path the
//                                 inputs take (the median of the last five; -1 until known);
//                                 net.relayRtt / net.directRtt: each path's
//   net.direct                    the inputs go by the direct link now (net.shaky: and by the relay
//                                 too, until the link answers a ping again)
//   net.rtc                       the direct link: 'off' (not paired, or a guest not offered one
//                                 yet) | 'none' (no WebRTC on one side, or switched off) |
//                                 'trying' | 'open' | 'failed'
//   net.inMatch                   set by main.js while an online match runs (pings every 20 s)
//   net.peerLeft                  the other player left (or the connection was lost) once paired
//   net.remote                    host: the guest's input (snap.js createRemoteInput)
//   net.snaps                     guest: the received snapshots (snap.js createGuestSnaps)
//   net.rb                        a rollback match's session (rollback.js; set by main.js, else
//                                 null): both sides' K_RB inputs and the host's K_STATE go to it
//   net.desyncs                   rollback: desyncs seen this connection (the host's state sent)
// The message handlers and the timers may allocate (they run per message, not per frame);
// sendRb, called every frame of a match, does not.
//
// The round trip between the players (peer pings): K_PING / K_PONG, 8 bytes, [kind, id] as two
// float32, answered by the other side's net.js on the path they came by (the relay passes them on
// like any binary message). From a timer: every PEER_PING ms in the lobby (the first few of a
// path quicker), every PEER_PING_MATCH ms in a match - and not through the relay at all while
// the direct link carries the inputs.
//
// The direct link: the host offers one as soon as the protocol check has passed (RTC_WAIT to
// open, then up to RTC_RETRY.length more tries - counted afresh after a link that carried the
// inputs for RTC_STEADY); signalling is { t: 'rtc', n, k, ... } through
// the relay, never put in the inbox. It carries the inputs once it is open and two pings have
// come back, unless its round trip is DIRECT_SLACK worse than the relay's; a link that turns
// DIRECT_DROP worse than the relay (checked through the relay every RELAY_CHECK while a match
// runs on the link, and measured afresh before anything is decided: a home network having a bad
// moment slows both paths) hands the inputs back to it and stays open, to be taken again when
// it is not. The relay's socket stays open all match (the lobby and control messages, the host's full
// state, the other player leaving), and both sides take an input message from either path. The
// link is in doubt when the other side's acknowledgements stop for ACK_IDLE ticks or a send
// fails: the inputs then go by both until a ping sent since comes back. Nothing heard on it for
// DIRECT_DEAD: it is closed.
// The other player's browser writes every signalling field and every byte on the link: sizes,
// counts and the order of things are checked here and in rtc.js, and what the relay alone says
// ('room', 'guest', 'joined', 'nojoin') is only taken while it can be the relay's.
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
import { createLink, iceConfig, rtcClass } from './rtc.js';

export const ROLE = { NONE: 0, HOST: 1, GUEST: 2 };
// The online protocol: bump it whenever a message or the snapshot layout changes, or the match
// itself plays differently (both computers run it under rollback) (Phase 5's build was 1; 6.9
// added the check, co-op, shoot-outs and fouls; 7.2 rollback, its messages; v32 keepers that save
// long shots, docs/specs/keeper-long-shots.md; v32.1 the clubs' aim and the attacking tactic,
// src/career/model.js MAP; 6 was the countries build's before its release and never went out; 7 the
// input delay, the wider window and the direct link, docs/specs/phase8-5-online-direct.md; 8 the
// stamina bar that drains more slowly (v34.2: the match plays differently) and the countries
// (v35, docs/specs/phase8-3-countries.md: team ids 0..31 in 'pick' and 'start')).
export const PROTOCOL = 8;

// The cloud relay's WebSocket URL, ending in /ws (wss://<worker>.workers.dev/ws), filled in
// after the relay is deployed (README: relay/). Empty: no cloud relay.
export const RELAY_URL = 'wss://floodlight-fives-relay.floodlight-fives.workers.dev/ws';
export const PING = '{"t":"ping"}';
export const PING_LOBBY = 5000, PING_MATCH = 20000;     // ms between pings: lobby / match
// the players' round trip and the direct link
export const K_PING = 5, K_PONG = 6;                    // binary kinds (snap.js: 1, 2; rollback.js: 3, 4)
export const PEER_PING = 1000, PEER_PING_MATCH = 2000;  // ms between peer pings: lobby / match
export const PEER_PING_FAST = 250, PEER_FAST_N = 5;     // a path's first pings, and while the link is in doubt
export const DIRECT_SLACK = 15;                         // ms the direct link may be slower than the relay to be taken
export const DIRECT_DROP = 45;                          // ms slower than the relay: the inputs go back to the relay
export const RELAY_CHECK = 10000;                       // ms between the relay's pings while a match runs on the link
export const RELAY_FRESH = 3;                           // new round trips of the relay's before the link is given up for it
export const OFFER_MIN = 2000;                          // ms between two offers a guest takes
export const DIRECT_DEAD = 6000;                        // ms with nothing heard on the direct link: closed
export const ACK_IDLE = 8;                              // ticks (or sends) without a new acknowledgement: in doubt
export const RTC_WAIT = 10000;                          // ms for a direct link to open
export const RTC_RETRY = [3000, 10000, 30000];          // ms before each further try
export const RTC_STEADY = 60000;                        // ms a link carried the inputs: after it, the tries start again
const DIRECT_MAX = 4096;                                // bytes: a larger message on the direct link is dropped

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
  // the direct link: o.RTC a RTCPeerConnection class (tests; null: none), o.ice its servers
  const RTCP = o.RTC !== undefined ? o.RTC : rtcClass();
  const net = {
    role: ROLE.NONE, status: 'idle', why: '', code: '', urls: [], peerLeft: false,
    inbox: [], ws: null, opened: false,
    protocol: PROTOCOL, peerV: -1,
    viaCloud: false, triedLan: false, triedCloud: false, rtt: -1, inMatch: false,
    remote: createRemoteInput(), snaps: createGuestSnaps(), rb: null, desyncs: 0,
    received: 0, sentBin: 0, pings: 0,
    peerRtt: -1, relayRtt: -1, directRtt: -1,
    direct: false, shaky: false, rtc: 'off', rtcTries: 0, doubts: 0,
    sentDirect: 0, sentRelay: 0, recvDirect: 0, recvRelay: 0,      // input messages, by path
    host() { open(ROLE.HOST, ''); },
    join(code) { open(ROLE.GUEST, code); },
    leave, send, sendBin, sendRb, take, versionFail,
  };
  let pingTimer = null, pingAt = 0;
  // the players' round trip, per path (0 the relay, 1 the direct link): the pings out (by id), the
  // last five round trips
  function mkPath() { return { id: 0, ids: new Int32Array(16).fill(-1), at: new Float64Array(16), last: new Float64Array(5), n: 0, rtt: -1, pings: 0 }; }
  const path = [mkPath(), mkPath()];
  const pingBuf = new Float32Array(2), pongBuf = new Float32Array(2), sorted = new Float64Array(5);
  let peerTimer = null, peerMs = 0;
  // the direct link (rtc.js), its try's number, the timer of its wait or of the next try
  let link = null, linkN = 0, rtcTimer = null;
  let heard = 0, heardSeen = 0, quiet = 0;         // messages heard on it; ms with none
  // the acknowledgement last seen, this side's tick then, sends since, doubt raised for it; the
  // ping id when doubt began
  let ackSeen = 0, ackCur = 0, ackIdle = 0, ackTold = false, shakyId = 0;
  let takenAt = 0;                                 // when the link was taken for the inputs
  let relayQuiet = 0;                              // ms since the relay's last ping (a match on the link)
  let suspect = false, suspectN = 0;               // the link looks slower than the relay: its pongs then
  let offerAt = -1e9;                              // guest: when the last offer was taken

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
    net.rtcTries = 0; net.doubts = 0; net.sentDirect = 0; net.sentRelay = 0; net.recvDirect = 0; net.recvRelay = 0;
    linkN = 0; offerAt = -1e9;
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
      stopPeer();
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
      if (a[0] === K_RB || a[0] === K_STATE) {
        if (a[0] === K_RB) net.recvRelay++;
        if (net.rb !== null) net.rb.receive(new Int32Array(d));
      } else if (a[0] === K_PING) gotPing(0, a[1]);
      else if (a[0] === K_PONG) gotPong(0, a[1]);
      else if (a[0] === K_INPUT && net.role === ROLE.HOST) net.remote.take(a);
      else if (a[0] === K_SNAP && net.role === ROLE.GUEST) net.snaps.push(a);
      return;
    }
    let m = null;
    try { m = JSON.parse(d); } catch (e) { m = null; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    switch (m.t) {
      // (the relay's own, each once and in its place: the other player's page could send the
      // same words later, and they are passed on like any message)
      case 'room':
        if (net.role !== ROLE.HOST || net.status !== 'connecting') return;
        net.code = typeof m.code === 'string' ? m.code : ''; net.urls = Array.isArray(m.urls) ? m.urls.filter((u) => typeof u === 'string').slice(0, 4) : []; net.status = 'room'; return;
      case 'guest': if (net.status !== 'room') return; net.status = 'paired'; net.peerV = -1; sayHi(); net.inbox.push(m); return;
      case 'joined': if (net.role !== ROLE.GUEST || net.status !== 'connecting') return; net.status = 'paired'; net.peerV = -1; sayHi(); return;
      case 'nojoin': if (net.role !== ROLE.GUEST || net.status !== 'connecting') return; net.status = 'refused'; net.why = typeof m.why === 'string' ? m.why : 'NO ROOM'; return;
      case 'left': net.peerLeft = true; net.status = 'closed'; return;
      case 'pong': return;                  // (a pong in another spelling: the relay's, never the peer's)
      default:
        if (net.status !== 'paired') return;
        if (net.peerV < 0) {
          // the other side's first message: its 'hi' (anything else first: an older build)
          const v = m.t === 'hi' && Number.isInteger(m.v) && m.v > 0 ? m.v : 0;
          if (v !== net.protocol) versionFail(v);
          else { net.peerV = v; checked(); }
          return;
        }
        if (m.t === 'rtc') { onRtc(m); return; }       // the direct link's signalling: never the game's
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
    stopPeer();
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
    stopPeer();
    if (ws !== null) {
      ws.onopen = null; ws.onmessage = null; ws.onclose = null;
      try { ws.close(1000); } catch (e) { /* gone */ }
    }
    net.role = ROLE.NONE; net.status = 'idle'; net.code = ''; net.why = ''; net.peerLeft = false;
    net.inbox.length = 0; net.opened = false; net.peerV = -1; net.inMatch = false; net.rtt = -1;
    net.rb = null;
  }

  // ---- the players' round trip ---------------------------------------------------------------
  function relayBin(view) {
    const ws = net.ws;
    if (ws === null || ws.readyState !== 1) return false;
    try { ws.send(view); } catch (e) { return false; }
    return true;
  }
  function resetPath(P) { P.ids.fill(-1); P.n = 0; P.rtt = -1; P.pings = 0; }

  // A ping on path p (its id and the time kept until its pong).
  function sendPing(p) {
    const P = path[p];
    P.id = (P.id + 1) & 0xffff;
    pingBuf[0] = K_PING; pingBuf[1] = P.id;
    if (!(p === 1 ? link !== null && link.send(pingBuf) : relayBin(pingBuf))) return;
    const i = P.id & 15;
    P.ids[i] = P.id; P.at[i] = now();
    P.pings++;
  }
  // The other side's ping: answered on the path it came by.
  function gotPing(p, id) {
    pongBuf[0] = K_PONG; pongBuf[1] = id;
    if (p === 1) { if (link !== null) link.send(pongBuf); } else relayBin(pongBuf);
  }
  // A pong: that path's round trip (the median of its last five).
  function gotPong(p, id) {
    const P = path[p], i = id & 15;
    if (!(id >= 0) || P.ids[i] !== id) return;      // (an empty slot holds -1)
    P.ids[i] = -1;
    const ms = now() - P.at[i];
    if (!(ms >= 0 && ms < 60000)) return;
    P.last[P.n % 5] = ms; P.n++;
    const k = P.n < 5 ? P.n : 5;
    for (let j = 0; j < k; j++) sorted[j] = P.last[j];
    for (let j = 1; j < k; j++) { const v = sorted[j]; let q = j - 1; while (q >= 0 && sorted[q] > v) { sorted[q + 1] = sorted[q]; q--; } sorted[q + 1] = v; }
    P.rtt = Math.round(sorted[k >> 1]);
    // the direct link answered a ping sent since it came into doubt: proven both ways again
    if (p === 1 && net.shaky) { const d = (id - shakyId) & 0xffff; if (d !== 0 && d < 0x8000) net.shaky = false; }
    choose();
  }

  // Which path carries the inputs: the direct link once it is open and two of its pings are
  // back, unless it is DIRECT_SLACK slower than the relay (then it stays open, and is taken as
  // soon as it is not). Once taken it is kept until it closes, or until it has turned
  // DIRECT_DROP slower than the relay (both the median of five pings): the relay carries the
  // inputs again, and the link, still open, is taken back by the first rule. The relay's number
  // may be old by then (a match on the link pings it every RELAY_CHECK only), and what slows the
  // link is most often a player's own network, which slows the relay's path as much: so the
  // relay is first measured afresh, RELAY_FRESH pings at the quick rate (the median's majority),
  // and the link is given up only if it is still that much slower. net.peerRtt: the round trip
  // of the path in use.
  function choose() {
    const r = path[0], d = path[1];
    const up = link !== null && link.open;
    if (!up) { net.direct = false; net.shaky = false; suspect = false; }
    else if (!net.direct) {
      suspect = false;
      if (d.n >= 2 && (r.rtt < 0 || d.rtt <= r.rtt + DIRECT_SLACK)) { net.direct = true; net.shaky = false; ackIdle = 0; ackTold = false; takenAt = now(); relayQuiet = 0; }
    } else if (d.n >= 5 && r.n >= 5 && d.rtt > r.rtt + DIRECT_DROP) {
      if (!suspect) { suspect = true; suspectN = r.n; sendPing(0); schedulePeer(PEER_PING_FAST); }
      else if (r.n - suspectN >= RELAY_FRESH) { suspect = false; net.direct = false; net.shaky = false; }
    } else suspect = false;
    net.relayRtt = r.rtt; net.directRtt = d.rtt;
    net.peerRtt = net.direct ? d.rtt : r.rtt;
  }

  // The protocol check has passed: the round trip from now on, and the host's direct link.
  function checked() {
    stopPeer();
    schedulePeer(0);
    if (RTCP === null || iceServers() === null) net.rtc = 'none';
    if (net.role === ROLE.HOST) rtcTry();
  }

  function schedulePeer(ms) {
    if (peerTimer !== null) clearTimeout(peerTimer);
    peerMs = ms;
    peerTimer = setTimeout(peerTick, ms);
  }
  function peerTick() {
    peerTimer = null;
    if (net.status !== 'paired' || net.peerV !== net.protocol) return;
    if (link !== null && link.open) {
      // nothing heard on the direct link for DIRECT_DEAD: closed (the relay carries on)
      if (heard !== heardSeen) { heardSeen = heard; quiet = 0; } else quiet += peerMs;
      if (quiet >= DIRECT_DEAD) linkDown(false);
      else sendPing(1);
    }
    // the relay: while the direct link carries a match's inputs only every RELAY_CHECK (next to
    // nothing goes through it then; enough to see the link turn worse than it), unless the link
    // looks the slower of the two just now (choose)
    if (!(net.inMatch && net.direct && !net.shaky) || suspect) { relayQuiet = 0; sendPing(0); }
    else if ((relayQuiet += peerMs) >= RELAY_CHECK) { relayQuiet = 0; sendPing(0); }
    const fast = net.shaky || suspect || path[0].pings < PEER_FAST_N || (link !== null && link.open && path[1].pings < PEER_FAST_N);
    schedulePeer(fast ? PEER_PING_FAST : net.inMatch ? PEER_PING_MATCH : PEER_PING);
  }
  // Not paired any more (leaving, the relay gone, another build): no pings, no direct link.
  function stopPeer() {
    if (peerTimer !== null) { clearTimeout(peerTimer); peerTimer = null; }
    closeLink();
    resetPath(path[0]);
    net.rtc = 'off';
    net.peerRtt = -1; net.relayRtt = -1; net.directRtt = -1;
  }

  // ---- the direct link -------------------------------------------------------------------------
  function iceServers() { return o.ice !== undefined ? o.ice : iceConfig(); }

  // Host: a try (the first as soon as the two are checked, the next ones after a failure).
  function rtcTry() {
    rtcTimer = null;
    if (net.status !== 'paired' || net.peerV !== net.protocol || net.role !== ROLE.HOST) return;
    if (RTCP === null || iceServers() === null) { net.rtc = 'none'; return; }
    net.rtcTries++;
    openLink(true, linkN + 1);
  }

  function openLink(offerer, n) {
    closeLink();
    choose();
    linkN = n;
    const l = createLink({
      RTC: RTCP, ice: iceServers(), offerer,
      signal: (m) => { if (link === l) { m.t = 'rtc'; m.n = n; send(m); } },
      onOpen: () => { if (link === l) linkOpen(); },
      onClose: () => { if (link === l) linkDown(false); },
      onData: (d) => { if (link === l) onDirect(d); },
    });
    if (l.dead) { net.rtc = 'none'; if (!offerer) send({ t: 'rtc', k: 'no', n }); return; }
    link = l;
    net.rtc = 'trying';
    rtcTimer = setTimeout(() => { rtcTimer = null; if (link === l && !l.open) linkDown(false); }, RTC_WAIT);
  }

  function linkOpen() {
    if (rtcTimer !== null) { clearTimeout(rtcTimer); rtcTimer = null; }
    net.rtc = 'open';
    resetPath(path[1]);
    quiet = 0; heardSeen = heard;
    sendPing(1);
    schedulePeer(PEER_PING_FAST);
  }

  // The direct link closed, failed, never opened or went quiet (told: the other side said so):
  // the relay carries the inputs (it never stopped being read). The host tries again, a few times
  // (a link that had carried the inputs for RTC_STEADY was a good one: the count starts again).
  function linkDown(told) {
    const had = link !== null, n = linkN;
    if (net.role === ROLE.HOST && net.direct && now() - takenAt >= RTC_STEADY) net.rtcTries = 1;
    closeLink();
    net.rtc = 'failed';
    choose();
    if (had && !told) send({ t: 'rtc', k: 'bye', n });
    if (net.role === ROLE.HOST && net.status === 'paired' && net.rtcTries >= 1 && net.rtcTries <= RTC_RETRY.length) {
      rtcTimer = setTimeout(rtcTry, RTC_RETRY[net.rtcTries - 1]);
    }
  }

  function closeLink() {
    if (rtcTimer !== null) { clearTimeout(rtcTimer); rtcTimer = null; }
    const l = link;
    link = null;
    if (l !== null) l.close();
    net.direct = false; net.shaky = false; suspect = false;
    resetPath(path[1]);
  }

  // The direct link's signalling from the other side: { t: 'rtc', n (the try), k: 'offer' |
  // 'answer' | 'ice' | 'no' (no WebRTC there: no more tries) | 'bye' (it closed its end) }.
  function onRtc(m) {
    const n = Number.isInteger(m.n) ? m.n : -1;
    if (m.k === 'offer') {
      // (a newer try only, and not more often than a host's retries come: every offer taken is a
      // new connection made here)
      if (net.role !== ROLE.GUEST || n <= linkN) return;
      if (RTCP === null || iceServers() === null) { net.rtc = 'none'; send({ t: 'rtc', k: 'no', n }); return; }
      const t = now();
      if (t - offerAt < OFFER_MIN) return;
      offerAt = t;
      openLink(false, n);
      if (link !== null) link.take(m);
      return;
    }
    if (m.k === 'no') {
      if (net.role === ROLE.HOST) { closeLink(); net.rtc = 'none'; choose(); }
      return;
    }
    if (link === null || n !== linkN) return;
    if (m.k === 'bye') linkDown(true);
    else link.take(m);
  }

  // A message on the direct link: an input message, a ping or its pong (nothing else goes by it).
  function onDirect(d) {
    if (!(d instanceof ArrayBuffer) || d.byteLength < 8 || d.byteLength > DIRECT_MAX || (d.byteLength & 3) !== 0) return;
    if (net.status !== 'paired' || net.peerV !== net.protocol) return;
    heard++;
    const a = new Float32Array(d, 0, 2);
    if (a[0] === K_RB) { net.recvDirect++; if (net.rb !== null) net.rb.receive(new Int32Array(d)); }
    else if (a[0] === K_PING) gotPing(1, a[1]);
    else if (a[0] === K_PONG) gotPong(1, a[1]);
  }

  // The direct link is in doubt: the inputs go by the relay too, and a ping goes out now (its
  // pong ends the doubt).
  function doubt() {
    if (net.shaky) return;
    net.shaky = true; net.doubts++;
    shakyId = path[1].id;
    sendPing(1);
    schedulePeer(PEER_PING_FAST);
  }

  // The rollback session's input message (a frame's, or a resend). By the direct link when it is
  // in use; by the relay otherwise, and as well while the link is in doubt: the other side's
  // acknowledgements have not moved for ACK_IDLE ticks of this side (or that many sends, when no
  // tick is stepped) with inputs owed, or a send failed (the link's buffer full, or it is
  // closing). Ticks, not frames: a screen at 30 Hz steps two a frame, and the window is in
  // ticks. Doubt is raised once per stuck acknowledgement (a pong ends it; the other side not
  // stepping does not start it again). Both sides take an input from either path, so nothing is
  // lost by sending it twice. No allocation (doubt, once per spell, aside).
  function sendRb(view) {
    const ws = net.ws;
    if (ws === null || ws.readyState !== 1 || net.status !== 'paired') return false;
    if (net.direct) {
      const s = net.rb;
      if (s !== null) {
        if (s.peerAck !== ackSeen) { ackSeen = s.peerAck; ackCur = s.cur; ackIdle = 0; ackTold = false; }
        else if (!ackTold && s.cur + s.delay > ackSeen && (++ackIdle >= ACK_IDLE || s.cur - ackCur >= ACK_IDLE)) { ackTold = true; doubt(); }
      }
      if (link.send(view)) {
        net.sentDirect++;
        if (!net.shaky) return true;
      } else doubt();
    }
    ws.send(view);
    net.sentRelay++; net.sentBin++;
    return true;
  }

  return net;
}
