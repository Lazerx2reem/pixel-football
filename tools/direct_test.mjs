// Online play's direct link (docs/specs/phase8-5-online-direct.md), Node only: no browser, no
// server, no sockets. A fake relay (two WebSockets, a latency), a fake RTCPeerConnection (offer,
// answer, candidates, one data channel; a latency, loss, a dead path) and a fake clock.
//   1. src/online/rtc.js: the link's signalling, its channel (unordered, no retransmits), sending
//      (not when its buffer is full or it is closed), closing, malformed signalling, no WebRTC;
//   2. src/online/net.js: the players' round trip by both paths, the signalling through the relay
//      (never in the game's inbox), which path carries the inputs, doubt (the acknowledgements
//      stop: both paths until a ping comes back), a dead link closed and tried again, a link that
//      never opens, a side without WebRTC, the link switched off, a link slower than the relay,
//      another build, leaving, and what still goes through the relay in a match;
//   3. two real rollback sessions over both paths: the direct link lost mid-match and restored;
//      the two matches end identical.
//
//   node tools/direct_test.mjs        (npm run test:direct)

import { createMatch, makeInputSlot } from '../src/sim/match.js';
import { DT } from '../src/config.js';
import { makePad, padTick, optsFor } from './rollback_modes.mjs';
import { createSession, clockRate, leadRate, K_RB, K_STATE, ROLLBACK_MAX } from '../src/online/rollback.js';
import { createNet, ROLE, PROTOCOL, K_PING, K_PONG, PEER_PING, PEER_PING_MATCH, PEER_PING_FAST, DIRECT_SLACK, DIRECT_DROP, DIRECT_DEAD, RELAY_CHECK, OFFER_MIN, ACK_IDLE, RTC_WAIT, RTC_RETRY, RTC_STEADY, PING } from '../src/online/net.js';
import { createLink, iceConfig, ICE_SERVERS, BUFFER_MAX } from '../src/online/rtc.js';

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

// ---- a fake clock and timers (each timer runs at its own time, in order) ----------------------------
let clock = 1000, seq = 0;
let timers = [];
const realST = globalThis.setTimeout, realCT = globalThis.clearTimeout;
globalThis.setTimeout = (fn, ms) => { const t = { fn, at: clock + (ms > 0 ? ms : 0), on: true, seq: seq++ }; timers.push(t); return t; };
globalThis.clearTimeout = (t) => { if (t) t.on = false; };
function advance(ms) {
  const end = clock + ms;
  for (;;) {
    let due = null;
    for (const t of timers) if (t.on && t.at <= end && (due === null || t.at < due.at || (t.at === due.at && t.seq < due.seq))) due = t;
    if (due === null) break;
    if (due.at > clock) clock = due.at;
    due.on = false;
    due.fn();
  }
  clock = end;
  if (timers.length > 4000) timers = timers.filter((t) => t.on);
}
const flush = () => new Promise((r) => setImmediate(r));
async function run(ms, step) {
  const st = step || 5;
  for (let t = 0; t < ms; t += st) { advance(st); await flush(); }
}
const live = (tag) => timers.filter((t) => t.on && (!tag || t.tag === tag)).length;
let rs = 12345;
const rnd = () => { rs = (Math.imul(rs, 1103515245) + 12345) | 0; return ((rs >>> 8) & 0xffff) / 65536; };
const bytes = (v) => (v instanceof ArrayBuffer ? v.slice(0) : v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength));
const kindOf = (buf) => new Float32Array(buf, 0, 1)[0];

// ---- a fake relay: the room's two sockets (relay/room.js's protocol), lat ms each way ---------------
function makeRelay(lat) {
  const R = { lat, host: null, guest: null, text: [], bin: [], pings: 0 };
  R.WS = class {
    constructor(url) {
      this.url = url; this.readyState = 0; this.role = /[?&]host/.test(url) ? 'host' : 'guest';
      R[this.role] = this;
      setTimeout(() => this.opened(), 1);
    }
    opened() {
      if (this.readyState !== 0) return;
      this.readyState = 1;
      if (this.onopen) this.onopen();
      if (this.role === 'host') this.deliver(JSON.stringify({ t: 'room', code: 'ACDE', urls: [] }));
      else { this.deliver(JSON.stringify({ t: 'joined', code: 'ACDE' })); if (R.host) R.host.deliver(JSON.stringify({ t: 'guest' })); }
    }
    deliver(d) { if (this.readyState === 1 && this.onmessage) this.onmessage({ data: d }); }
    send(d) {
      if (this.readyState !== 1) throw new Error('not open');
      if (d === PING) { R.pings++; setTimeout(() => this.deliver('{"t":"pong"}'), R.lat / 2); return; }
      const peer = this.role === 'host' ? R.guest : R.host;
      const data = typeof d === 'string' ? d : bytes(d);
      (typeof d === 'string' ? R.text : R.bin).push({ from: this.role, data, at: clock });
      if (!peer || peer.readyState !== 1) return;
      setTimeout(() => peer.deliver(data), R.lat);
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      const peer = this.role === 'host' ? R.guest : R.host;
      if (peer && peer.readyState === 1) setTimeout(() => { peer.deliver('{"t":"left"}'); peer.readyState = 3; if (peer.onclose) peer.onclose({ code: 1000 }); }, R.lat);
    }
  };
  R.signals = () => R.text.map((x) => JSON.parse(x.data)).filter((m) => m.t === 'rtc');
  R.binKinds = (from, since) => R.bin.filter((x) => (!from || x.from === from) && x.at >= (since || 0)).map((x) => kindOf(x.data));
  return R;
}

// ---- a fake RTCPeerConnection: one data channel between an offerer and an answerer ------------------
function makeRtc(lat) {
  // (drop[0]: the offerer's way to the answerer is dead, drop[1]: the other way; openFirst: the
  // answerer is handed its channel already open, with no open event)
  const X = { lat, jit: 0, loss: 0, blocked: false, throws: false, openFirst: false, drop: [false, false], pcs: [], sent: [0, 0], got: [0, 0] };
  class Channel {
    constructor(pc, label, opts) { this.pc = pc; this.label = label; this.opts = opts; this.readyState = 'connecting'; this.bufferedAmount = 0; this.peer = null; this.binaryType = 'blob'; }
    send(v) {
      if (this.readyState !== 'open') throw new Error('InvalidStateError');
      const dir = this.pc.offerer ? 0 : 1;
      X.sent[dir]++;
      if (X.drop[dir] || (X.loss > 0 && rnd() < X.loss)) return;
      const data = bytes(v), peer = this.peer;
      setTimeout(() => { if (peer.readyState === 'open' && peer.onmessage) { X.got[dir]++; peer.onmessage({ data }); } }, X.lat + rnd() * X.jit);
    }
    // (the other end hears of it only while this end's way to it is alive: over a dead path
    // nothing says the channel closed)
    close() {
      if (this.readyState === 'closed') return;
      this.readyState = 'closed';
      const p = this.peer;
      if (p && p.readyState !== 'closed' && !X.drop[this.pc.offerer ? 0 : 1]) { p.readyState = 'closed'; setTimeout(() => { if (p.onclose) p.onclose(); }, 1); }
    }
  }
  X.PC = class {
    constructor(cfg) {
      if (X.throws) throw new Error('no WebRTC');
      this.cfg = cfg; this.id = X.pcs.length; X.pcs.push(this);
      this.connectionState = 'new'; this.localDescription = null; this.remoteId = -1; this.cands = []; this.ch = null;
      this.offerer = false; this.closed = false; this.connected = false;
    }
    createDataChannel(label, opts) { this.offerer = true; this.ch = new Channel(this, label, opts); return this.ch; }
    createOffer() { return Promise.resolve({ type: 'offer', sdp: 'o' + this.id }); }
    createAnswer() { return Promise.resolve({ type: 'answer', sdp: 'a' + this.id }); }
    setLocalDescription(d) {
      this.localDescription = d;
      setTimeout(() => {
        if (this.closed || !this.onicecandidate) return;
        const c = 'c' + this.id;
        this.onicecandidate({ candidate: { candidate: c, sdpMid: '0', sdpMLineIndex: 0, toJSON() { return { candidate: c, sdpMid: '0', sdpMLineIndex: 0 }; } } });
        this.onicecandidate({ candidate: null });
      }, 2);
      return Promise.resolve();
    }
    setRemoteDescription(d) {
      if (typeof d.sdp !== 'string' || !/^[oa]\d+$/.test(d.sdp)) return Promise.reject(new Error('bad sdp'));
      this.remoteId = Number(d.sdp.slice(1));
      connect();
      return Promise.resolve();
    }
    addIceCandidate(c) { this.cands.push(c.candidate); connect(); return Promise.resolve(); }
    close() { this.closed = true; this.connectionState = 'closed'; if (this.ch) this.ch.close(); }
  };
  function connect() {
    if (X.blocked) return;
    for (const A of X.pcs) {
      if (!A.offerer || A.connected || A.closed || A.remoteId < 0) continue;
      const B = X.pcs[A.remoteId];
      if (!B || B.closed || B.remoteId !== A.id || A.cands.indexOf('c' + B.id) < 0 || B.cands.indexOf('c' + A.id) < 0) continue;
      A.connected = B.connected = true;
      setTimeout(() => {
        if (A.closed || B.closed) return;
        const cb = new Channel(B, A.ch.label, A.ch.opts);
        B.ch = cb; cb.peer = A.ch; A.ch.peer = cb;
        if (X.openFirst) cb.readyState = 'open';
        if (B.ondatachannel) B.ondatachannel({ channel: cb });
        A.ch.readyState = cb.readyState = 'open';
        A.connectionState = B.connectionState = 'connected';
        if (A.ch.onopen) A.ch.onopen();
        if (cb.onopen && !X.openFirst) cb.onopen();
      }, X.lat * 3);
    }
  }
  X.kick = connect;
  return X;
}

// ---- 1. rtc.js ---------------------------------------------------------------------------------------
{
  const X = makeRtc(8);
  const sig = [[], []], opened = [0, 0], closedN = [0, 0], data = [[], []];
  let A = null, B = null;
  A = createLink({ RTC: X.PC, ice: [{ urls: 'stun:x' }], offerer: true, signal: (m) => { sig[0].push(m); B && B.take(JSON.parse(JSON.stringify(m))); },
    onOpen: () => opened[0]++, onClose: () => closedN[0]++, onData: (d) => data[0].push(d) });
  B = createLink({ RTC: X.PC, ice: [{ urls: 'stun:x' }], offerer: false, signal: (m) => { sig[1].push(m); A.take(JSON.parse(JSON.stringify(m))); },
    onOpen: () => opened[1]++, onClose: () => closedN[1]++, onData: (d) => data[1].push(d) });
  const early = A.send(new Float32Array([1, 2]));
  await run(200);
  const ch = X.pcs[0].ch;
  check('rtc: the offerer makes one channel, unordered with no retransmits; the offer, the answer and each side\'s candidate pass as signalling; both open',
    ch.label === 'rb' && ch.opts.ordered === false && ch.opts.maxRetransmits === 0 && ch.binaryType === 'arraybuffer' && X.pcs[1].ch.binaryType === 'arraybuffer' &&
    sig[0][0].k === 'offer' && sig[0][0].sdp === 'o0' && sig[1][0].k === 'answer' && sig[1][0].sdp === 'a1' &&
    sig[0].filter((m) => m.k === 'ice').length === 1 && sig[1].filter((m) => m.k === 'ice').length === 1 &&
    A.open && B.open && opened[0] === 1 && opened[1] === 1 && early === false && X.pcs[0].cfg.iceServers[0].urls === 'stun:x',
    JSON.stringify(sig[0].map((m) => m.k)) + ' ' + JSON.stringify(sig[1].map((m) => m.k)));
  const v = new Int32Array([7, 8, 9, 10]);
  const s1 = A.send(v.subarray(1, 3)), s2 = B.send(new Float32Array([5, 6]));
  await run(50);
  const gotB = data[1].length === 1 ? Array.from(new Int32Array(data[1][0])) : [], gotA = data[0].length === 1 ? Array.from(new Float32Array(data[0][0])) : [];
  check('rtc: a view\'s own bytes arrive as an ArrayBuffer on the other side, both ways',
    s1 && s2 && gotB.join() === '8,9' && gotA.join() === '5,6' && data[1][0] instanceof ArrayBuffer, `${gotB} / ${gotA}`);
  ch.bufferedAmount = BUFFER_MAX + 1;
  const full = A.send(v), sentBefore = X.sent[0];
  ch.bufferedAmount = 0;
  const again = A.send(v);
  check(`rtc: a message is not sent while more than ${BUFFER_MAX} bytes wait in the channel (send says so), and is once it has drained`,
    full === false && A.full === 1 && again === true && X.sent[0] === sentBefore + 1);
  // malformed signalling: ignored (no throw, nothing changes)
  let threw = false;
  try { A.take(null); A.take('x'); A.take({ k: 'ice', c: null }); A.take({ k: 'ice', c: { candidate: 7 } }); A.take({ k: 'answer', sdp: 'a1' }); A.take({ k: 'offer', sdp: 'o9' }); B.take({ k: 'offer', sdp: 5 }); B.take({ k: 'ice', c: { candidate: 'x'.repeat(5000) } }); } catch (e) { threw = true; }
  await run(20);
  check('rtc: malformed or repeated signalling is ignored (no error, the link stays open)', !threw && A.open && B.open && closedN[0] === 0 && closedN[1] === 0 && X.pcs[0].cands.length === 1);
  B.close();
  await run(20);
  const afterClose = A.send(v);
  check('rtc: one side closes: the other is told once (onClose), the closer is not; neither sends any more',
    closedN[0] === 1 && closedN[1] === 0 && !A.open && !B.open && afterClose === false && B.send(v) === false && X.pcs[0].closed && X.pcs[1].closed);
  // candidates before the description: kept, added once it is set
  const Y = makeRtc(5);
  const C = createLink({ RTC: Y.PC, ice: [], offerer: false, signal: () => {}, onOpen: () => {}, onClose: () => {}, onData: () => {} });
  C.take({ k: 'ice', c: { candidate: 'c0', sdpMid: '0', sdpMLineIndex: 0 } });
  const before = Y.pcs[0].cands.length;
  C.take({ k: 'offer', sdp: 'o0' });
  await run(20);
  check('rtc: a candidate that arrives before the other side\'s description waits, and is added once it is set', before === 0 && Y.pcs[0].cands.join() === 'c0');
  // ...and a link takes 64 candidates in all (before or after the description), not as many as
  // the other side cares to send
  for (let i = 0; i < 200; i++) C.take({ k: 'ice', c: { candidate: 'x' + i, sdpMid: '0', sdpMLineIndex: 0 } });
  await run(20);
  check('rtc: a link takes 64 of the other side\'s candidates in all, however many are sent', Y.pcs[0].cands.length === 64, `${Y.pcs[0].cands.length} added of 201 sent`);
  C.close();
  // the answerer handed its channel already open (no open event to come): open, once
  {
    const V = makeRtc(5); V.openFirst = true;
    let P = null, Q = null, po = 0, qo = 0;
    P = createLink({ RTC: V.PC, ice: [], offerer: true, signal: (m) => { Q && Q.take(JSON.parse(JSON.stringify(m))); }, onOpen: () => po++, onClose: () => {}, onData: () => {} });
    Q = createLink({ RTC: V.PC, ice: [], offerer: false, signal: (m) => { P.take(JSON.parse(JSON.stringify(m))); }, onOpen: () => qo++, onClose: () => {}, onData: () => {} });
    await run(100);
    check('rtc: an answerer handed its channel already open (no open event follows) is open all the same, told once', P.open && Q.open && po === 1 && qo === 1, `opens ${po}/${qo}`);
    P.close(); Q.close();
  }
  // no WebRTC: dead at once
  const Z = makeRtc(5); Z.throws = true;
  let zc = 0;
  const D = createLink({ RTC: Z.PC, ice: [], offerer: true, signal: () => {}, onOpen: () => {}, onClose: () => zc++, onData: () => {} });
  check('rtc: a browser that cannot make a connection: the link is dead at once (no onClose, send false)', D.dead === true && D.open === false && D.send(v) === false && zc === 0);
  const d0 = iceConfig();
  globalThis.__pfIce = []; const d1 = iceConfig();
  globalThis.__pfIce = false; const d2 = iceConfig();
  delete globalThis.__pfIce;
  check('rtc: the servers are public STUN ones (an address lookup, no game data); window.__pfIce replaces them (tests: [] none, false no direct link)',
    d0 === ICE_SERVERS && ICE_SERVERS.every((s) => [].concat(s.urls).every((u) => /^stun:/.test(u))) && Array.isArray(d1) && d1.length === 0 && d2 === null);
}

// ---- 2. net.js -------------------------------------------------------------------------------------------
// Two nets through the fake relay; o: { relayLat, rtcLat, hostRtc, guestRtc (null: none), ice, guestProtocol }
async function pair(o) {
  const R = makeRelay(o.relayLat), X = makeRtc(o.rtcLat === undefined ? 8 : o.rtcLat);
  if (o.blocked) X.blocked = true;
  const mk = (rtc) => createNet({ WebSocket: R.WS, url: 'ws://relay.test/ws', cloud: true, now: () => clock, RTC: rtc === undefined ? X.PC : rtc, ice: o.ice === undefined ? [] : o.ice });
  const H = mk(o.hostRtc), G = mk(o.guestRtc);
  if (o.guestProtocol) G.protocol = o.guestProtocol;
  H.host();
  await run(10);
  G.join('ACDE');
  await run(o.settle === undefined ? 3000 : o.settle);
  return { R, X, H, G };
}
// a stand-in for the rollback session: what sendRb reads, and the input messages received
function fakeRb() { return { cur: 0, delay: 2, peerAck: 0, got: 0, receive() { this.got++; return true; } }; }
const rbMsg = new Int32Array(14); new Float32Array(rbMsg.buffer, 0, 1)[0] = K_RB;
const stMsg = new Float32Array(16); stMsg[0] = K_STATE;

{
  const { R, X, H, G } = await pair({ relayLat: 60 });
  const sg = R.signals();
  check('paired: the host offers a direct link once the protocol check has passed; its signalling goes through the relay as { t: \'rtc\' } and never reaches the game\'s inbox',
    H.rtc === 'open' && G.rtc === 'open' && sg.length >= 4 && sg[0].k === 'offer' && sg[0].n === 1 && sg.some((m) => m.k === 'answer') && sg.filter((m) => m.k === 'ice').length === 2 &&
    R.text.findIndex((x) => /"rtc"/.test(x.data)) > R.text.findIndex((x) => /"hi"/.test(x.data)) &&
    H.inbox.length === 1 && H.inbox[0].t === 'guest' && G.inbox.length === 0 && H.rtcTries === 1 && X.pcs.length === 2,
    `${H.rtc}/${G.rtc} signals ${sg.map((m) => m.k).join(',')} inbox ${H.inbox.map((m) => m.t)}/${G.inbox.map((m) => m.t)}`);
  check('the round trip between the players, by each path (the median of the last five): 120 ms through the relay, 16 ms direct; the direct link is taken and net.peerRtt is its',
    H.relayRtt === 120 && G.relayRtt === 120 && H.directRtt === 16 && G.directRtt === 16 && H.direct && G.direct && H.peerRtt === 16 && G.peerRtt === 16 && !H.shaky && !G.shaky,
    `relay ${H.relayRtt}/${G.relayRtt} direct ${H.directRtt}/${G.directRtt} peer ${H.peerRtt}/${G.peerRtt}`);
  // the lobby's pings: both paths, about one a second each
  const b0 = R.bin.length, x0 = X.sent[0];
  await run(5000);
  const relayPings = R.bin.slice(b0).filter((x) => kindOf(x.data) === K_PING).length, relayPongs = R.bin.slice(b0).filter((x) => kindOf(x.data) === K_PONG).length;
  check(`the lobby: a ping each way about every ${PEER_PING} ms on both paths, each answered on the path it came by`,
    relayPings >= 8 && relayPings <= 12 && relayPongs === relayPings && X.sent[0] - x0 >= 8 && X.sent[0] - x0 <= 12, `relay ${relayPings} pings ${relayPongs} pongs in 5 s; direct ${X.sent[0] - x0} from the host`);

  // a match: the inputs by the direct link, the state and the lobby by the relay
  const sh = fakeRb(), sgst = fakeRb();
  H.rb = sh; G.rb = sgst; H.inMatch = true; G.inMatch = true;
  await run(2500);                           // (the lobby's last timers run out)
  const b1 = R.bin.length, t1 = R.text.length, x1 = X.sent.slice();
  for (let f = 0; f < 600; f++) {
    sh.cur++; sgst.cur++; sh.peerAck = sh.cur; sgst.peerAck = sgst.cur;      // (acknowledged at once)
    H.sendRb(rbMsg); G.sendRb(rbMsg);
    advance(1000 / 60); if (f % 10 === 0) await flush();
  }
  H.sendBin(stMsg); H.send({ t: 'pause', on: true });
  await run(300);
  const relayBin = R.bin.slice(b1).map((x) => kindOf(x.data));
  const rbPings = relayBin.filter((k) => k === K_PING).length, rbPongs = relayBin.filter((k) => k === K_PONG).length;
  check(`a match on the direct link: every input message goes by it (600 each way, all received); through the relay in those 10 s: the host's state, a control message, one ping each way (every ${RELAY_CHECK} ms: is the link still the better path) and no input`,
    H.sentDirect === 600 && G.sentDirect === 600 && H.sentRelay === 0 && G.sentRelay === 0 && sgst.got === 600 + 1 && sh.got === 600 && H.recvDirect === 600 && G.recvDirect === 600 &&
    relayBin.filter((k) => k === K_STATE).length === 1 && relayBin.filter((k) => k === K_RB).length === 0 && rbPings >= 1 && rbPings <= 2 && rbPongs === rbPings && relayBin.length === 1 + rbPings + rbPongs &&
    R.text.length === t1 + 1 && G.inbox.some((m) => m.t === 'pause') && X.sent[0] - x1[0] >= 600 + 8 && X.sent[0] - x1[0] <= 600 + 12,
    `direct ${H.sentDirect}/${G.sentDirect} relay ${H.sentRelay}/${G.sentRelay} got ${sh.got}/${sgst.got}; through the relay: ${relayBin.length} binary (kind ${relayBin.join(',')}), ` +
    `${R.text.length - t1} text; direct messages from the host ${X.sent[0] - x1[0]} (the inputs, and a ping and a pong every ${PEER_PING_MATCH} ms)`);

  // doubt: the acknowledgements stop while inputs are owed
  const d0 = H.doubts;
  let firstRelay = -1;
  for (let f = 0; f < ACK_IDLE + 4; f++) {
    sh.cur++;                                // (peerAck stays)
    H.sendRb(rbMsg);
    if (firstRelay < 0 && H.sentRelay > 0) firstRelay = f + 1;
    if (f < ACK_IDLE + 3) advance(1);        // (well inside a round trip: no pong yet)
  }
  const shakyNow = H.shaky, relayNow = H.sentRelay;
  await run(100);                            // the pong of the ping sent at that moment
  const cleared = !H.shaky;
  const r2 = H.sentRelay;
  for (let f = 0; f < 60; f++) { sh.cur++; H.sendRb(rbMsg); advance(1000 / 60); if (f % 10 === 0) await flush(); }
  check(`doubt: no new acknowledgement for ${ACK_IDLE} frames with inputs owed: the inputs go by the relay too (from that frame), a ping goes out at once, and its pong ends the doubt; ` +
    'acknowledgements still stuck (the other side is not stepping) do not start it again',
    firstRelay === ACK_IDLE && shakyNow && relayNow === 5 && H.doubts === d0 + 1 && cleared && H.sentRelay === r2 && H.direct,
    `first by the relay at frame ${firstRelay}; in doubt ${shakyNow}, by the relay ${relayNow}; cleared ${cleared}; later by the relay ${H.sentRelay - r2}`);
  sh.peerAck = sh.cur; H.sendRb(rbMsg);      // (acknowledged again)
  await run(50);

  // the direct path dies both ways: doubt, the relay carries on, the link is closed, the host tries again
  X.drop[0] = X.drop[1] = true;
  const got0 = sgst.got, tries0 = H.rtcTries, rel0 = H.sentRelay;
  let frames = 0, shakyAt = -1, downAt = -1;
  const t0 = clock;
  while (clock - t0 < DIRECT_DEAD + 2000) {
    sh.cur++; sgst.cur++;                    // (no acknowledgement arrives by the dead link; the relay's would: here none at all)
    H.sendRb(rbMsg); G.sendRb(rbMsg);
    frames++;
    if (shakyAt < 0 && H.shaky) shakyAt = frames;
    if (downAt < 0 && H.rtc === 'failed') downAt = clock - t0;
    advance(1000 / 60); if (frames % 6 === 0) await flush();
  }
  await run(200);
  const byRelay = sgst.got - got0;
  check(`the direct path dies: in doubt after ${ACK_IDLE} frames, every input from then on reaches the other side by the relay; nothing heard for ${DIRECT_DEAD} ms: the link is closed ` +
    '(the relay carries on alone) and the other side told',
    shakyAt === ACK_IDLE && byRelay === frames - ACK_IDLE + 1 && downAt > DIRECT_DEAD - 600 && downAt <= DIRECT_DEAD + 600 && !H.direct && !G.direct && H.rtc === 'failed' && G.rtc === 'failed' &&
    R.signals().filter((m) => m.k === 'bye' && m.n === 1).length >= 1 && H.peerRtt === 120,
    `in doubt at frame ${shakyAt}; ${byRelay} of ${frames} by the relay; closed after ${Math.round(downAt)} ms; ${R.signals().filter((m) => m.k === 'bye').length} bye; peerRtt ${H.peerRtt}`);
  X.drop[0] = X.drop[1] = false;
  await run(RTC_RETRY[0] + 1500);
  const sg2 = R.signals();
  check(`the host tries again ${RTC_RETRY[0]} ms later (a new offer, try 2): the link is back, measured and taken; the guest never offers`,
    H.rtcTries === tries0 + 1 && sg2.some((m) => m.k === 'offer' && m.n === 2) && H.rtc === 'open' && G.rtc === 'open' && H.direct && G.direct && H.directRtt === 16 &&
    R.text.filter((x) => x.from === 'guest' && /"offer"/.test(x.data)).length === 0, `${H.rtc}/${G.rtc} tries ${H.rtcTries} direct ${H.direct}/${G.direct}`);

  // a link that held for RTC_STEADY, then dies: the tries are counted afresh (the next after the
  // first wait, and the pair is not left on the relay for good by a few drops in a long evening)
  {
    await run(RTC_STEADY + 2000, 50);
    const held = H.direct && G.direct && H.rtcTries === tries0 + 1;
    X.drop[0] = X.drop[1] = true;
    await run(DIRECT_DEAD + 2500, 50);
    const down = !H.direct && H.rtc === 'failed', triesDown = H.rtcTries;
    X.drop[0] = X.drop[1] = false;
    await run(RTC_RETRY[0] + 1500);
    check(`a link that carried the inputs for ${RTC_STEADY / 1000} s, then dies: the tries are counted afresh - the next one ${RTC_RETRY[0]} ms later (not ${RTC_RETRY[1]}), and the link is back`,
      held && down && triesDown === 1 && H.rtcTries === 2 && H.rtc === 'open' && G.rtc === 'open' && H.direct && G.direct,
      `held ${held}, down ${down} with tries ${triesDown}, then tries ${H.rtcTries}, ${H.rtc}/${G.rtc}, direct ${H.direct}/${G.direct}`);
  }

  // ---- the link's finer points (the same pair, its link open and in use) ----
  {
    const pcOf = (off) => X.pcs.filter((q) => !q.closed && q.offerer === off).pop();
    const say = (N, o) => N.ws.onmessage({ data: JSON.stringify(o) });          // as if the relay passed it on
    const ackAll = () => { sh.peerAck = sh.cur; sgst.peerAck = sgst.cur; H.sendRb(rbMsg); G.sendRb(rbMsg); };
    const play = async (ms) => { const n = Math.round(ms * 60 / 1000); for (let f = 0; f < n; f++) { sh.cur++; sgst.cur++; ackAll(); advance(1000 / 60); if (f % 6 === 0) await flush(); } };
    ackAll(); await run(600);
    let hch = pcOf(true).ch;

    // a send that fails (the channel's buffer is full): that input goes by the relay, and the link is in doubt until it answers a ping
    const r0 = H.sentRelay, dz = H.doubts, gz = sgst.got;
    hch.bufferedAmount = BUFFER_MAX + 1;
    sh.cur++; const sentOk = H.sendRb(rbMsg);
    const shakyFull = H.shaky, byRelayFull = H.sentRelay - r0;
    hch.bufferedAmount = 0;
    await run(PEER_PING_FAST + 150);
    check('a send the link refuses (its buffer full): that input goes by the relay instead, the link is in doubt, and a ping answered once it has drained ends the doubt',
      sentOk === true && shakyFull && byRelayFull === 1 && H.doubts === dz + 1 && sgst.got === gz + 1 && !H.shaky && H.direct, `in doubt ${shakyFull}, by the relay ${byRelayFull}, got ${sgst.got - gz}, cleared ${!H.shaky}`);
    ackAll(); await run(100);

    // only a ping sent since the doubt began ends it: one that was already out when it began proves nothing
    {
      const kinds = [];
      const send0 = hch.send.bind(hch);
      hch.send = (v) => { kinds.push(kindOf(bytes(v))); return send0(v); };
      let guard = 0;
      while (kinds.indexOf(K_PING) < 0 && guard++ < 5000) advance(1);       // (the host's next regular ping, just sent)
      hch.bufferedAmount = BUFFER_MAX + 1;                                     // (doubt now; its own ping cannot go)
      sh.cur++; H.sendRb(rbMsg);
      hch.bufferedAmount = 0;
      const began = H.shaky;
      advance(X.lat * 2 + 2);                                                  // (the old ping's pong is back)
      const stillAfterOld = H.shaky;
      await run(PEER_PING_FAST + 150);
      hch.send = send0;
      check('doubt ends only on a ping sent since it began: the pong of one already on its way does not end it, the next one does',
        guard < 5000 && began && stillAfterOld && !H.shaky, `a ping seen ${guard < 5000}, in doubt ${began}, after the old pong ${stillAfterOld}, after a new one ${H.shaky}`);
      ackAll(); await run(100);
    }

    // what arrives on the link is the other player's to write: wrong sizes, a pong nobody asked for
    {
      const rtt0 = H.directRtt, got0 = sh.got, rd0 = H.recvDirect;
      const junk = (n, kind) => { const b = new ArrayBuffer(n); if (n >= 4) new Float32Array(b, 0, 1)[0] = kind; return b; };
      let threw = false;
      try {
        for (let i = 0; i < 3; i++) hch.onmessage({ data: new Float32Array([K_PONG, -1]).buffer });
        hch.onmessage({ data: new Float32Array([K_PONG, NaN]).buffer });
        hch.onmessage({ data: new Float32Array([K_PONG, 70000.5]).buffer });
        hch.onmessage({ data: junk(4, K_RB) }); hch.onmessage({ data: junk(6, K_RB) }); hch.onmessage({ data: junk(8192, K_RB) }); hch.onmessage({ data: 'text' }); hch.onmessage({ data: null });
      } catch (e) { threw = true; }
      await run(50);
      check('the link takes only what it should: a pong nobody asked for (id -1, as an empty slot holds; NaN; a fraction) changes no round trip, and a message of a wrong size, too large or not binary is dropped',
        !threw && H.directRtt === rtt0 && sh.got === got0 && H.recvDirect === rd0 && H.direct && !H.shaky, `round trip ${rtt0} -> ${H.directRtt}, inputs taken ${sh.got - got0}`);
    }

    // a screen at 30 Hz steps two ticks a frame: doubt after ACK_IDLE ticks, not that many frames
    {
      ackAll(); await run(100);
      const r1 = H.sentRelay; let first = -1;
      for (let f = 1; f <= ACK_IDLE; f++) { sh.cur += 2; H.sendRb(rbMsg); if (first < 0 && H.sentRelay > r1) first = f; advance(1); }
      await run(100);
      check(`doubt is counted in ticks: a side stepping two ticks a frame (a 30 Hz screen) is in doubt after ${ACK_IDLE} ticks without an acknowledgement, its ${ACK_IDLE / 2}th frame`,
        first === ACK_IDLE / 2 && !H.shaky, `first by the relay at frame ${first}`);
      ackAll(); await run(100);
    }

    // the link turns slower than the relay: the relay carries the inputs, the link stays open and is taken back
    {
      const tries = H.rtcTries, pcs = X.pcs.length;
      X.lat = 150;                                                            // (300 ms round trip; the relay's is 120)
      await play(16000);
      const slow = { direct: H.direct, gDirect: G.direct, rtc: H.rtc, peer: H.peerRtt, dir: H.directRtt };
      const r2 = H.sentRelay, d2 = H.sentDirect;
      await play(1000);
      const viaRelay = H.sentRelay - r2, viaDirect = H.sentDirect - d2;
      X.lat = 8;
      await play(16000);
      const r3 = H.sentRelay, d3 = H.sentDirect;
      await play(1000);
      check(`a link that turns more than ${DIRECT_DROP} ms slower than the relay (300 ms against 120): the inputs go back to the relay, the link stays open (no new connection, no try used); ` +
        'quick again, it is taken back',
        !slow.direct && !slow.gDirect && slow.rtc === 'open' && slow.peer === 120 && slow.dir === 300 && viaRelay === 60 && viaDirect === 0 &&
        H.direct && G.direct && H.peerRtt === 16 && H.sentRelay - r3 === 0 && H.sentDirect - d3 === 60 && H.rtcTries === tries && X.pcs.length === pcs,
        `slow: direct ${slow.direct}/${slow.gDirect}, ${slow.rtc}, round trip in use ${slow.peer} (the link's ${slow.dir}), ${viaRelay} of 60 by the relay; then direct ${H.direct}/${G.direct}, ${H.peerRtt} ms, ${H.sentDirect - d3} of 60 by the link`);
    }

    // both paths slow at once (a home network's bad moment): the relay's last number, from before, says
    // the link is far the slower - measured afresh it is not, and the link is kept
    {
      const pcs = X.pcs.length, r4 = H.sentRelay, d4 = H.sentDirect, was = H.relayRtt;
      X.lat = 150; R.lat = 200;                                              // (the link 300 ms, the relay 400)
      await play(16000);
      const kept = H.direct && G.direct, viaRelay = H.sentRelay - r4, fresh = H.relayRtt, dir = H.directRtt;
      X.lat = 8; R.lat = 60;
      await play(8000);
      check(`both paths turn slow together (the link 300 ms, the relay 400, its last reading ${was}): the relay is measured afresh before the link is given up, and it is kept - every input still by the link`,
        was < 200 && kept && viaRelay === 0 && H.sentDirect - d4 === 1440 && fresh === 400 && dir === 300 && H.direct && G.direct && X.pcs.length === pcs,
        `kept ${kept}, by the relay ${viaRelay}, by the link ${H.sentDirect - d4} of 1440; the relay measured again: ${fresh} ms (the link ${dir})`);
    }

    // the relay's own words from the other player's page (it passes anything on): not taken once paired
    {
      const tries = H.rtcTries, pcs = X.pcs.length, inbox = H.inbox.length;
      say(H, { t: 'guest' }); say(H, { t: 'hi', v: PROTOCOL }); say(H, { t: 'room', code: 'ZZZZ', urls: ['http://x'] }); say(H, { t: 'joined' }); say(H, { t: 'nojoin', why: 'FULL' });
      say(G, { t: 'joined' }); say(G, { t: 'room', code: 'ZZZZ', urls: [] }); say(G, { t: 'guest' }); say(G, { t: 'nojoin', why: 'FULL' });
      await run(200);
      check('the relay\'s own words (room, guest, joined, nojoin) sent by the other player\'s page once paired change nothing: no second offer, no new connection, the room and the inbox as they were',
        H.status === 'paired' && G.status === 'paired' && H.rtcTries === tries && X.pcs.length === pcs && H.inbox.length === inbox && H.code === 'ACDE' && H.urls.length === 0 && H.peerV === PROTOCOL && H.direct && G.direct,
        `${H.status}/${G.status} tries ${H.rtcTries} connections ${X.pcs.length} code ${H.code}`);
    }

    // the other side says it closed its end (bye): this side closes at once, and does not say so back
    {
      const n = R.signals().filter((m) => m.k === 'offer').pop().n;
      const gb = () => R.text.filter((x) => x.from === 'guest' && /"bye"/.test(x.data)).length;
      const g0 = gb(), tries = H.rtcTries;
      say(G, { t: 'rtc', k: 'bye', n: n - 1 });                                // (an older try's: nothing)
      const stale = G.rtc === 'open' && G.direct;
      say(G, { t: 'rtc', k: 'bye', n });
      const atOnce = G.rtc === 'failed' && !G.direct;
      await run(500);
      const hostDown = H.rtc === 'failed' && !H.direct;
      await run(RTC_RETRY[tries - 1] + 1500);
      check(`a bye for the link in use closes this side at once (one for an older try does nothing) and is not answered with one; the host, its channel closed under it, tries again ${RTC_RETRY[tries - 1]} ms later`,
        stale && atOnce && gb() === g0 && hostDown && H.rtcTries === tries + 1 && H.direct && G.direct, `stale ignored ${stale}, closed at once ${atOnce}, byes from the guest +${gb() - g0}, tries ${H.rtcTries}`);
    }

    // the browser reports the connection failed
    {
      const tries = H.rtcTries, hpc = pcOf(true);
      hpc.connectionState = 'failed'; hpc.onconnectionstatechange();
      const atOnce = H.rtc === 'failed' && !H.direct;
      await run(500);
      const told = G.rtc === 'failed' && !G.direct;
      await run(RTC_RETRY[tries - 1] + 1500);
      check('the browser says the connection failed: the link is given up at once, the other side told, the relay carries on and the host tries again',
        atOnce && told && H.rtcTries === tries + 1 && H.direct && G.direct, `at once ${atOnce}, the guest told ${told}, tries ${H.rtcTries}`);
    }

    // signalling for another try, or too soon: nothing is made of it
    {
      await run(OFFER_MIN + 100);                                              // (so that it is the try's number that stops the first ones)
      const n = R.signals().filter((m) => m.k === 'offer').pop().n, pcs = X.pcs.length, gpc = pcOf(false), cands = gpc.cands.length;
      say(G, { t: 'rtc', k: 'offer', n, sdp: 'o0' }); say(G, { t: 'rtc', k: 'offer', n: n - 1, sdp: 'o0' }); say(G, { t: 'rtc', k: 'offer', n: -5, sdp: 'o0' }); say(G, { t: 'rtc', k: 'offer', sdp: 'o0' });
      say(G, { t: 'rtc', k: 'ice', n: n - 1, c: { candidate: 'zz', sdpMid: '0', sdpMLineIndex: 0 } });
      say(H, { t: 'rtc', k: 'answer', n: n - 1, sdp: 'a1' }); say(H, { t: 'rtc', k: 'offer', n: n + 1, sdp: 'o0' });
      await run(100);
      const quiet = X.pcs.length === pcs && gpc.cands.length === cands && G.rtc === 'open' && H.rtc === 'open' && G.direct && H.direct;
      say(G, { t: 'rtc', k: 'offer', n: n + 1, sdp: 'o0' });                   // (a newer try: taken)
      const taken = X.pcs.length === pcs + 1 && gpc.closed && G.rtc === 'trying';
      say(G, { t: 'rtc', k: 'offer', n: n + 2, sdp: 'o0' });                   // (newer still, but a host's retries are never this close)
      await run(50);
      check(`an offer for the same or an older try makes no connection (nor does a late candidate or answer change the link in use); a newer one is a new try: one connection made, ` +
        `the old one closed; another within ${OFFER_MIN} ms of it is not taken`,
        quiet && taken && X.pcs.length === pcs + 1, `untouched ${quiet}; a newer one taken ${taken}; connections ${pcs} -> ${X.pcs.length}`);
    }
  }

  // leaving: everything stops
  H.leave();
  await run(500);
  check('leaving: the link is closed on both sides, the other player is told by the relay, no timer is left on either',
    H.status === 'idle' && H.rtc === 'off' && !H.direct && H.peerRtt === -1 && G.peerLeft && G.status === 'closed' && G.rtc === 'off' && !G.direct && live() === 0 &&
    X.pcs.every((p) => p.closed), `${H.status}/${G.status} rtc ${H.rtc}/${G.rtc} timers ${live()}`);
}
{
  // the link is taken on its second pong, not its first (one quick answer is not a measurement)
  const { X, H, G } = await pair({ relayLat: 60, settle: 0 });
  let guard = 0;
  while (H.rtc !== 'open' && guard++ < 400) await run(5, 1);
  await run(X.lat * 2 + 20, 1);
  const one = { rtc: H.rtc, direct: H.direct, dir: H.directRtt, peer: H.peerRtt };
  await run(PEER_PING_FAST + 60, 1);
  check('the direct link is taken for the inputs on its second pong, not its first: open and measured once, it is not yet in use',
    guard < 400 && one.rtc === 'open' && one.direct === false && one.dir === 16 && H.direct && G.direct && H.peerRtt === 16, `after one pong: ${JSON.stringify(one)}; after two: direct ${H.direct}`);
  H.leave(); await run(300);
}
{
  // a link that never opens (the routers allow no path): the wait, three more tries, then the relay for good
  const { R, X, H, G } = await pair({ relayLat: 40, blocked: true, settle: 500 });
  const states = [];
  let total = RTC_WAIT + 1000;
  for (const r of RTC_RETRY) total += r + RTC_WAIT;
  const sh = fakeRb(), sgst = fakeRb();
  H.rb = sh; G.rb = sgst;
  let sent = 0;
  for (let t = 0; t < total + 5000; t += 100) {
    await run(100, 20);
    states.push(H.rtcTries);
    sh.cur++; sh.peerAck = sh.cur; H.sendRb(rbMsg); sent++;
  }
  await run(200);
  const offers = R.signals().filter((m) => m.k === 'offer').map((m) => m.n);
  check(`a link that never opens: given up after ${RTC_WAIT / 1000} s, tried ${RTC_RETRY.length} more times (after ${RTC_RETRY.map((x) => x / 1000).join(', ')} s), then no more; ` +
    'the relay carries every input meanwhile and after; no timer of the link is left',
    H.rtcTries === 1 + RTC_RETRY.length && offers.join() === '1,2,3,4' && H.rtc === 'failed' && G.rtc === 'failed' && !H.direct && H.sentDirect === 0 && H.sentRelay === sent && sgst.got === sent &&
    X.pcs.every((p) => p.closed) && H.peerRtt === 80,
    `tries ${H.rtcTries}, offers ${offers.join()}, rtc ${H.rtc}/${G.rtc}, by the relay ${H.sentRelay}/${sent}, got ${sgst.got}`);
  H.leave(); await run(200);
}
{
  // a guest without WebRTC: it says so, the host stops trying
  const { R, X, H, G } = await pair({ relayLat: 40, guestRtc: null });
  const n0 = R.signals().length;
  check('a guest whose browser has no WebRTC: it answers the offer with a no, and the host does not try again; the relay\'s round trip stands',
    H.rtc === 'none' && G.rtc === 'none' && H.rtcTries === 1 && R.signals().filter((m) => m.k !== 'ice').map((m) => m.k).join() === 'offer,no' && !H.direct && H.peerRtt === 80 && G.peerRtt === 80 &&
    X.pcs.length === 1 && X.pcs[0].closed, `${H.rtc}/${G.rtc} signals ${R.signals().map((m) => m.k).join()}`);
  await run(RTC_RETRY[0] + RTC_WAIT + 2000, 50);
  check('...and none later either', H.rtcTries === 1 && R.signals().length === n0 && X.pcs.length === 1);
  H.leave(); await run(200);
}
{
  // a host without WebRTC, and the link switched off (window.__pfIce false): nothing is offered
  const a = await pair({ relayLat: 40, hostRtc: null });
  const b = await pair({ relayLat: 40, ice: null });
  check('a host whose browser has no WebRTC, or the direct link switched off: nothing is offered, no connection is made, the relay carries the match',
    a.H.rtc === 'none' && a.R.signals().length === 0 && a.X.pcs.length === 0 && a.H.peerRtt === 80 && b.H.rtc === 'none' && b.R.signals().length === 0 && b.X.pcs.length === 0 && b.G.peerRtt === 80,
    `${a.H.rtc} ${b.H.rtc}`);
  a.H.leave(); b.H.leave(); await run(200);
}
{
  // a direct link slower than the relay (the LAN server next to both): open, measured, not taken
  const { R, X, H, G } = await pair({ relayLat: 2, rtcLat: 30 });
  const sh = fakeRb(), sgst = fakeRb();
  H.rb = sh; G.rb = sgst;
  for (let f = 0; f < 30; f++) { sh.cur++; sh.peerAck = sh.cur; H.sendRb(rbMsg); }
  await run(50);
  const slow = { rtc: H.rtc, direct: H.direct, peer: H.peerRtt, d: H.directRtt, r: H.relayRtt, viaRelay: H.sentRelay, got: sgst.got };
  X.lat = 4;                                  // (the path gets better: its round trip 8 ms)
  await run(6000);
  check(`a direct link more than ${DIRECT_SLACK} ms slower than the relay (60 ms against 4): open and measured but not taken (the inputs by the relay); taken once it is not (8 ms)`,
    slow.rtc === 'open' && slow.direct === false && slow.peer === 4 && slow.d === 60 && slow.r === 4 && slow.viaRelay === 30 && slow.got === 30 && H.direct && G.direct && H.peerRtt === 8,
    `${JSON.stringify(slow)} then direct ${H.direct} peer ${H.peerRtt}`);
  H.leave(); await run(200);
}
{
  // another build: nothing of the link is sent to it
  const { R, X, H, G } = await pair({ relayLat: 40, guestProtocol: PROTOCOL + 1 });
  check('another build on the other side: the room is left at once (version); no ping, no offer and no connection was ever made for it',
    H.status === 'version' && G.status === 'version' && R.signals().length === 0 && R.bin.length === 0 && X.pcs.length === 0 && H.rtc === 'off' && live() === 0,
    `${H.status}/${G.status} signals ${R.signals().length} binary ${R.bin.length} timers ${live()}`);
}
{
  // a match that stays on the relay: its pings slow down
  const { R, X, H, G } = await pair({ relayLat: 40, ice: null });
  H.inMatch = true; G.inMatch = true;
  await run(1500);
  const b0 = R.bin.length;
  await run(20000, 20);
  const pings = R.bin.slice(b0).filter((x) => kindOf(x.data) === K_PING).length;
  check(`a match on the relay: a ping each way every ${PEER_PING_MATCH} ms (the round trip stays known: the next match's input delay)`, pings >= 18 && pings <= 22 && H.peerRtt === 80, `${pings} in 20 s`);
  H.leave(); await run(200);
}

// ---- 3. two real sessions over both paths ----------------------------------------------------------------
// o.cut(X, on): the direct path's fault from 5 s for 8 s; o.guest30: the guest's screen at 30 Hz
// (a frame every other sixtieth, two ticks in each)
async function sessions(o) {
  const { R, X, H, G } = await pair({ relayLat: 100, rtcLat: 9 });
  X.jit = 6; X.loss = 0.02;
  const END = 1500;
  const mkPeer = (me, net) => {
    const s0 = makeInputSlot(), s1 = makeInputSlot();
    const m = createMatch(optsFor('online', 211, s0, s1));
    const ses = createSession({ m, me, slots: [s0, s1], mid: 5, delay: 2, now: () => clock });
    ses.timing = false;
    net.rb = ses; net.inMatch = true;
    return { me, net, m, ses, pad: makePad(211 * 13 + me * 7 + 1), src: makeInputSlot(), acc: 0, stall: 0, maxLead: 0, slow: 0 };
  };
  const P = [mkPeer(0, H), mkPeer(1, G)];
  const frame = (p, dt) => {
    const s = p.ses;
    s.update();
    const lead = s.cur - s.remoteN;
    if (lead > p.maxLead) p.maxLead = lead;
    const lr = leadRate(lead);
    if (lr < 1) p.slow++;
    p.acc += dt * clockRate(s.ahead) * lr;
    let steps = 0;
    while (p.acc >= DT && steps < 5) {
      if (s.cur >= END) { p.acc = 0; break; }
      if (!s.canStep()) { p.stall++; break; }
      padTick(p.pad, p.src); s.step(p.src); p.acc -= DT; steps++;
    }
    if (p.acc > DT) p.acc = DT;
    const v = s.message();
    if (v !== null) p.net.sendRb(v);
    const st = s.stateMessage();
    if (st !== null) p.net.sendBin(st);
  };
  const t0 = clock;
  let cut = false, back = false, n = 0;
  const mark = { cutStall: [0, 0], cutLead: [0, 0], relayAtCut: 0, directAtCut: 0, gRelayAtCut: 0, downAt: -1, gDownAt: -1 };
  const done = () => P.every((p) => p.ses.cur >= END && p.ses.remoteN >= END && !p.ses.pending) && !P[0].ses.stateDue;
  while (!done() && n < 6000) {
    const t = clock - t0;
    if (!cut && t >= 5000) {
      cut = true; o.cut(X, true); mark.relayAtCut = H.sentRelay; mark.directAtCut = H.sentDirect; mark.gRelayAtCut = G.sentRelay;
      P.forEach((p, i) => { mark.cutStall[i] = p.stall; p.maxLead = 0; });
    }
    if (cut && !back && t >= 5000 + DIRECT_DEAD + 2000) { back = true; o.cut(X, false); }
    if (cut && mark.downAt < 0 && H.rtc !== 'open') mark.downAt = t - 5000;
    if (cut && mark.gDownAt < 0 && G.rtc !== 'open') mark.gDownAt = t - 5000;
    frame(P[0], 1 / 60); advance(4 + rnd() * 3);
    if (!o.guest30) frame(P[1], 1 / 60); else if (n % 2 === 0) frame(P[1], 1 / 30);
    advance(1000 / 60 - 5.5);
    if (++n % 4 === 0) await flush();
    if (cut && clock - t0 < 6000) P.forEach((p, i) => { if (p.maxLead > mark.cutLead[i]) mark.cutLead[i] = p.maxLead; });
  }
  await run(200);
  const c = P[0].ses.codec, F = new Float64Array(c.size);
  c.save(P[0].m, F, 0); const hh = c.hash(F, 0);
  c.save(P[1].m, F, 0); const hg = c.hash(F, 0);
  const out = { R, X, H, G, P, END, hh, hg, mark, stallCut: [P[0].stall - mark.cutStall[0], P[1].stall - mark.cutStall[1]], secs: Math.round((clock - t0) / 100) / 10,
    tries: H.rtcTries, direct: [H.direct, G.direct], sentDirect: H.sentDirect, sentRelay: H.sentRelay, gSentRelay: G.sentRelay, doubts: [H.doubts, G.doubts] };
  H.leave(); await run(300);
  return out;
}
{
  const r = await sessions({ cut: (X, on) => { X.drop[0] = X.drop[1] = on; } });
  const P = r.P, mark = r.mark;
  check('two real sessions (delay 2) over a 200 ms relay and an 18-30 ms direct link losing 2%: the inputs go direct; the direct path is cut at 5 s for 8 s - the relay takes over ' +
    `within the window (a few frames\' wait at most), the link is closed, tried again and back by the end; the two matches end identical, no desync`,
    r.hh === r.hg && P[0].ses.desyncs === 0 && P[1].ses.desyncs === 0 && P[0].ses.cur === r.END && mark.directAtCut > 250 && mark.relayAtCut < 30 &&
    r.sentRelay - mark.relayAtCut > 300 && r.stallCut[0] < 40 && r.stallCut[1] < 40 && mark.cutLead[0] <= ROLLBACK_MAX && r.tries === 2 && r.direct[0] && r.direct[1] &&
    r.sentDirect - mark.directAtCut > 400,
    `host: direct ${r.sentDirect} relay ${r.sentRelay} (at the cut ${mark.directAtCut}/${mark.relayAtCut}), doubts ${r.doubts.join('/')}, tries ${r.tries}; ` +
    `stalled frames after the cut ${r.stallCut.join('/')}, furthest ahead in the second after it ${mark.cutLead.join('/')} ticks; rollbacks ${P[0].ses.rollbacks}/${P[1].ses.rollbacks} ` +
    `(max ${P[0].ses.maxRollback}/${P[1].ses.maxRollback}), ${r.secs} s for ${r.END} ticks`);
}
{
  // the path dead one way only (what the guest sends is lost, what the host sends arrives), the
  // guest's screen at 30 Hz: the guest goes on hearing the host, so it is the host that finds the
  // link silent and says so through the relay
  const r = await sessions({ cut: (X, on) => { X.drop[1] = on; }, guest30: true });
  const P = r.P, mark = r.mark;
  check('the direct path dead one way (the guest\'s messages lost) with the guest at 30 Hz: both put their inputs on the relay as well within the window, the host - hearing nothing - closes the link after ' +
    `${DIRECT_DEAD} ms and the guest on its word; tried again and back by the end; the two matches end identical, no desync`,
    r.hh === r.hg && P[0].ses.desyncs === 0 && P[1].ses.desyncs === 0 && P[0].ses.cur === r.END && P[1].ses.cur === r.END && mark.relayAtCut < 30 &&
    r.sentRelay - mark.relayAtCut > 300 && r.gSentRelay - mark.gRelayAtCut > 150 && r.stallCut[0] < 40 && r.stallCut[1] < 40 && mark.cutLead[0] <= ROLLBACK_MAX && mark.cutLead[1] <= ROLLBACK_MAX &&
    mark.downAt > DIRECT_DEAD - 600 && mark.downAt < DIRECT_DEAD + 1200 && mark.gDownAt >= mark.downAt && mark.gDownAt < mark.downAt + 600 && r.tries === 2 && r.direct[0] && r.direct[1],
    `by the relay after the cut: host ${r.sentRelay - mark.relayAtCut}, guest ${r.gSentRelay - mark.gRelayAtCut}; the link closed after ${Math.round(mark.downAt)} ms on the host, ${Math.round(mark.gDownAt)} on the guest; ` +
    `doubts ${r.doubts.join('/')}, tries ${r.tries}; stalled frames after the cut ${r.stallCut.join('/')}, furthest ahead in the second after it ${mark.cutLead.join('/')} ticks; ` +
    `rollbacks ${P[0].ses.rollbacks}/${P[1].ses.rollbacks} (max ${P[0].ses.maxRollback}/${P[1].ses.maxRollback}), ${r.secs} s for ${r.END} ticks`);
}

globalThis.setTimeout = realST; globalThis.clearTimeout = realCT;
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
