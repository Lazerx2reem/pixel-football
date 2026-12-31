// Online play, the direct link (docs/specs/phase8-5-online-direct.md): one WebRTC data channel
// between the two players' browsers, for the match's input messages only. This is the only file
// that talks to WebRTC; src/online/net.js owns the link (when one is tried, what goes over it,
// when it is given up) and passes its signalling through the relay.
//
// The channel is unordered and never retransmits (a late input is worth nothing; each input
// message repeats what the other side has not acknowledged: src/online/rollback.js). Everything
// that must arrive (the lobby, a pause, the host's full state) stays on the relay's socket.
//
// Finding a path: the browsers' own (ICE) with public STUN servers only, which tell a browser
// its public address and carry none of the game. Two players whose routers allow it (most home
// lines over IPv6, and most that give a home its own IPv4 address) connect; the rest stay on the
// relay. Each player's browser learns the other's public address, as in any direct connection.
//
//   const link = createLink({ RTC, ice, offerer, signal, onOpen, onClose, onData })
//     RTC       the RTCPeerConnection class (tests: a fake)
//     ice       the iceServers list
//     offerer   true: this side makes the channel and the offer (the host)
//     signal    (msg) -> a signalling message for the other side: { k: 'offer' | 'answer', sdp }
//               or { k: 'ice', c }
//     onOpen    () -> the channel is open
//     onClose   () -> it closed or failed (once, and never after link.close())
//     onData    (ArrayBuffer) -> a message from the other side
//   link.take(msg)   a signalling message from the other side
//   link.send(view)  a binary message; false when it is not open or its buffer is full (not sent)
//   link.close()     close it (no onClose)
//   link.open        the channel is open
//   link.dead        it could not be made at all (no WebRTC here)
// Nothing is allocated by send.

// Public STUN servers (an address lookup, no game data; no account).
export const ICE_SERVERS = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];
export const BUFFER_MAX = 16384;          // bytes waiting in the channel: over this a message is not sent
const SDP_MAX = 20000, CAND_MAX = 600;    // signalling from the other side: sizes taken
const CAND_N = 64;                        // ...and its candidates, per link

// The iceServers to use: window.__pfIce when it is an array (tests: [] reaches no server at all),
// null when it is false (tests: no direct link), else ICE_SERVERS.
export function iceConfig() {
  const o = typeof globalThis !== 'undefined' ? globalThis.__pfIce : undefined;
  if (o === false) return null;
  return Array.isArray(o) ? o : ICE_SERVERS;
}

// The browser's RTCPeerConnection, or null.
export function rtcClass() {
  return typeof RTCPeerConnection !== 'undefined' ? RTCPeerConnection : null;
}

export function createLink(o) {
  const link = { open: false, dead: false, closed: false, sent: 0, full: 0, take, send, close };
  let pc = null, ch = null, remoteSet = false, sdpTaken = false, ended = false, cands = 0;
  const waiting = [];                      // the other side's candidates, until its description is set

  function end() {
    if (ended) return;
    ended = true;
    link.open = false;
    shut();
    if (!link.closed) o.onClose();
  }
  function shut() {
    if (ch !== null) { ch.onopen = null; ch.onclose = null; ch.onerror = null; ch.onmessage = null; try { ch.close(); } catch (e) { /* gone */ } }
    if (pc !== null) {
      pc.onicecandidate = null; pc.ondatachannel = null; pc.onconnectionstatechange = null;
      try { pc.close(); } catch (e) { /* gone */ }
    }
  }
  function opened() { if (!ended && !link.open) { link.open = true; o.onOpen(); } }
  function wire(c) {
    ch = c;
    c.binaryType = 'arraybuffer';
    c.onopen = opened;
    c.onclose = end;
    c.onerror = end;
    c.onmessage = (e) => { if (!ended) o.onData(e.data); };
    if (c.readyState === 'open') opened();      // (handed over already open: no event to wait for)
  }
  function addCandidate(c) {
    if (c === null || typeof c !== 'object' || typeof c.candidate !== 'string' || c.candidate.length > CAND_MAX) return;
    pc.addIceCandidate(c).catch(() => {});
  }
  function described() {
    remoteSet = true;
    for (let i = 0; i < waiting.length; i++) addCandidate(waiting[i]);
    waiting.length = 0;
  }

  try {
    pc = new o.RTC({ iceServers: o.ice });
    pc.onicecandidate = (e) => { if (!ended && e.candidate) o.signal({ k: 'ice', c: typeof e.candidate.toJSON === 'function' ? e.candidate.toJSON() : e.candidate }); };
    pc.onconnectionstatechange = () => { const s = pc.connectionState; if (s === 'failed' || s === 'closed') end(); };
    if (o.offerer) {
      wire(pc.createDataChannel('rb', { ordered: false, maxRetransmits: 0 }));
      pc.createOffer().then((d) => pc.setLocalDescription(d))
        .then(() => { if (!ended) o.signal({ k: 'offer', sdp: pc.localDescription.sdp }); })
        .catch(end);
    } else {
      pc.ondatachannel = (e) => { if (!ended && ch === null) wire(e.channel); };
    }
  } catch (e) {
    link.dead = true; ended = true;
    shut();
    return link;
  }

  // A signalling message from the other side (anything malformed is ignored).
  function take(m) {
    if (ended || m === null || typeof m !== 'object') return;
    if (m.k === 'ice') {
      if (++cands > CAND_N) return;            // (a link needs a handful)
      if (remoteSet) addCandidate(m.c);
      else waiting.push(m.c);
      return;
    }
    // the other side's description: once
    if (typeof m.sdp !== 'string' || m.sdp.length > SDP_MAX || sdpTaken) return;
    if (m.k === 'offer' && !o.offerer) {
      sdpTaken = true;
      pc.setRemoteDescription({ type: 'offer', sdp: m.sdp })
        .then(() => { described(); return pc.createAnswer(); })
        .then((d) => pc.setLocalDescription(d))
        .then(() => { if (!ended) o.signal({ k: 'answer', sdp: pc.localDescription.sdp }); })
        .catch(end);
    } else if (m.k === 'answer' && o.offerer) {
      sdpTaken = true;
      pc.setRemoteDescription({ type: 'answer', sdp: m.sdp }).then(described).catch(end);
    }
  }

  function send(view) {
    if (!link.open) return false;
    if (ch.bufferedAmount > BUFFER_MAX) { link.full++; return false; }
    try { ch.send(view); } catch (e) { return false; }
    link.sent++;
    return true;
  }

  function close() {
    link.closed = true;
    end();
  }

  return link;
}
