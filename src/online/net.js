// Online play, the connection (docs/specs/phase5-reach.md, 5.2): one WebSocket to the game
// server's /ws (server/server.mjs), opened by HOST or JOIN and closed on leaving.
//
//   const net = createNet()
//   net.host() / net.join(code)   connect and ask for a room / join one
//   net.leave()                   close the connection (the server tells the other player)
//   net.send(obj)                 a lobby message (JSON) to the other player
//   net.sendBin(view)             a binary message (a Float32Array view) to the other player
//   net.inbox                     the other player's lobby messages, oldest first
//   net.take(t)                   the oldest inbox message of type t, taken out (others stay), or null
//   net.role                      ROLE.NONE / HOST / GUEST
//   net.status                    'idle' | 'connecting' | 'room' (hosting, code shown) | 'paired' |
//                                 'noserver' (the page was not served by the game server) |
//                                 'refused' (why: 'NO ROOM' | 'FULL' | 'BUSY') | 'closed' |
//                                 'version' (the other side runs another build: the room is left)
//   net.protocol                  this build's protocol number (PROTOCOL; a test may change it)
//   net.peerV                     the other side's: -1 not known yet, 0 none (an older build), else
//                                 its number (equal to net.protocol once paired and checked)
//   net.versionFail(v)            the other side's version v is not ours: leave the room ('version')
//   net.code, net.urls            the room's code; the addresses the server can be opened at
//   net.peerLeft                  the other player left (or the connection was lost) once paired
//   net.remote                    host: the guest's input (snap.js createRemoteInput)
//   net.snaps                     guest: the received snapshots (snap.js createGuestSnaps)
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

export const ROLE = { NONE: 0, HOST: 1, GUEST: 2 };
// The online protocol: bump it whenever a message or the snapshot layout changes (Phase 5's
// build was 1; 6.9 added the check, co-op, shoot-outs and fouls).
export const PROTOCOL = 2;

export function serverUrl(loc) {
  const l = loc || (typeof location !== 'undefined' ? location : null);
  if (!l || (l.protocol !== 'http:' && l.protocol !== 'https:') || !l.host) return '';
  return (l.protocol === 'https:' ? 'wss://' : 'ws://') + l.host + '/ws';
}

export function createNet(opts) {
  const o = opts || {};
  const WS = o.WebSocket || (typeof WebSocket !== 'undefined' ? WebSocket : null);
  const net = {
    role: ROLE.NONE, status: 'idle', why: '', code: '', urls: [], peerLeft: false,
    inbox: [], ws: null, opened: false,
    protocol: PROTOCOL, peerV: -1,
    remote: createRemoteInput(), snaps: createGuestSnaps(),
    received: 0, sentBin: 0,
    host() { open(ROLE.HOST, ''); },
    join(code) { open(ROLE.GUEST, code); },
    leave, send, sendBin, take, versionFail,
  };

  function take(t) {
    const q = net.inbox;
    for (let i = 0; i < q.length; i++) if (q[i].t === t) return q.splice(i, 1)[0];
    return null;
  }

  function open(role, code) {
    leave();
    net.role = role; net.status = 'connecting'; net.why = ''; net.code = role === ROLE.GUEST ? code : '';
    net.peerLeft = false; net.inbox.length = 0; net.opened = false; net.peerV = -1;
    net.remote.reset();
    const url = o.url || serverUrl();
    if (!url || !WS) { net.status = 'noserver'; return; }
    let ws;
    try { ws = new WS(url); } catch (e) { net.status = 'noserver'; return; }
    ws.binaryType = 'arraybuffer';
    net.ws = ws;
    ws.onopen = () => {
      if (net.ws !== ws) return;
      net.opened = true;
      ws.send(JSON.stringify(role === ROLE.HOST ? { t: 'host' } : { t: 'join', code }));
    };
    ws.onmessage = (e) => { if (net.ws === ws) onMessage(e.data); };
    ws.onerror = () => {};
    ws.onclose = () => {
      if (net.ws !== ws) return;
      net.ws = null;
      // never opened: no game server behind this page (python's http.server, a file, ...)
      if (!net.opened) { net.status = 'noserver'; return; }
      if (net.status === 'paired') net.peerLeft = true;
      if (net.status !== 'refused') net.status = 'closed';
    };
  }

  function onMessage(d) {
    net.received++;
    if (typeof d !== 'string') {
      if (!(d instanceof ArrayBuffer) || d.byteLength < 8 || (d.byteLength & 3) !== 0) return;
      if (net.status !== 'paired' || net.peerV !== net.protocol) return;      // not checked: not read
      const a = new Float32Array(d);
      if (a[0] === K_INPUT && net.role === ROLE.HOST) net.remote.take(a);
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
    if (ws !== null) {
      ws.onopen = null; ws.onmessage = null; ws.onclose = null;
      try { ws.close(1000); } catch (e) { /* gone */ }
    }
    net.role = ROLE.NONE; net.status = 'idle'; net.code = ''; net.why = ''; net.peerLeft = false;
    net.inbox.length = 0; net.opened = false; net.peerV = -1;
  }

  return net;
}
