// Unit test of online play's pure parts (docs/specs/phase6-9-online.md): the snapshot layout
// (src/online/snap.js), the host's writer and the guest's reader of the protocol 2 fields
// (co-op's second human, the shoot-out and a penalty in a match, fouls) on real matches, the
// guest's checks of an untrusted snapshot, the protocol check in src/online/net.js with a
// fake WebSocket, the guest's delay (gs.delay: starts 0.1 s on the LAN, 0.15 s through the cloud, then follows the jitter), and
// net.js's connection (docs/specs/phase7-online-anywhere.md): which relay it tries in which
// order, the role in the URL, the keep-alive ping and the round trip. No browser, no server,
// no sockets.
//
//   node tools/snap_test.mjs          (npm run test:snap)

import { createMatch, stepMatch, makeInputSlot, stageFoul } from '../src/sim/match.js';
import { PK, PK_HIST } from '../src/sim/pens.js';
import { ST } from '../src/sim/defs.js';
import {
  createHostSnap, createGuestSnaps, applyExtra, pkFirst, K_SNAP, S_KIND, S_MID, S_HT, S_FRAME,
  SNAP_FLOATS, EV_MAX, EV_F, PKH_N, X_TIME, X_HALF, X_STATET, X_HALFSEC, X_LASTGOAL, X_SEL0, X_SEL1, X_CHG0, X_CHGV0,
  X_CHG1, X_CHGV1, X_SHOTS0, X_SHOTS1, X_SAVES0, X_SAVES1, X_GN, X_GTEAM, X_GSCORER, X_GOG, X_GMIN, X_GCHIP,
  X_FLAGS, X_RPROG, X_SEL0B, X_CHG0B, X_CHGV0B, X_OWNER, X_SHOT, X_PKF, X_PSC0, X_PSC1, X_PKPH, X_PKN,
  X_PKKT, X_PKTK, X_PKKP, X_PKAIM, X_PKEND, X_PKT0, X_PKT1, X_PKH, X_RKIND, X_FOUL0, X_FOUL1, X_EVN, X_EV,
  DELAY, DELAY_CLOUD, DELAY_MIN, DELAY_MAX, DELAY_MARGIN, JIT_N, SNAP_HZ,
} from '../src/online/snap.js';
import { K_RB, K_STATE, BITS_STATE } from '../src/online/rollback.js';
import { createNet, PROTOCOL, ROLE, RELAY_URL, PING, PING_LOBBY, PING_MATCH, relayList, roleUrl, pageAddress } from '../src/online/net.js';
import { FRAME_FLOATS } from '../src/replay.js';

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

// ---- 1. the layout -------------------------------------------------------------------------
{
  const X = [X_TIME, X_HALF, X_STATET, X_HALFSEC, X_LASTGOAL, X_SEL0, X_SEL1, X_CHG0, X_CHGV0, X_CHG1, X_CHGV1,
    X_SHOTS0, X_SHOTS1, X_SAVES0, X_SAVES1, X_GN, X_GTEAM, X_GSCORER, X_GOG, X_GMIN, X_GCHIP, X_FLAGS, X_RPROG,
    X_SEL0B, X_CHG0B, X_CHGV0B, X_OWNER, X_SHOT, X_PKF, X_PSC0, X_PSC1, X_PKPH, X_PKN, X_PKKT, X_PKTK, X_PKKP,
    X_PKAIM, X_PKEND, X_PKT0, X_PKT1];
  for (let i = 0; i < 2 * PKH_N; i++) X.push(X_PKH + i);
  X.push(X_RKIND, X_FOUL0, X_FOUL1, X_EVN);
  const first = S_FRAME + FRAME_FLOATS;
  let contiguous = true;
  for (let i = 0; i < X.length; i++) if (X[i] !== first + i) contiguous = false;
  check('layout: the extras follow the frame one after another with no gap or overlap, then the event count and the events',
    contiguous && X_EV === X_EVN + 1 && SNAP_FLOATS === X_EV + EV_MAX * EV_F && new Set(X).size === X.length,
    `extras ${X.length}, X_EV ${X_EV}, SNAP_FLOATS ${SNAP_FLOATS}`);
  check('layout: a snapshot is 136 floats (544 bytes) with no events and 256 at most (1 KB)', X_EV === 136 && SNAP_FLOATS === 256, `${X_EV} / ${SNAP_FLOATS}`);
  check('pkFirst: the HUD\'s window of the latest five kicks', pkFirst(0, 0) === 0 && pkFirst(5, 4) === 0 && pkFirst(6, 5) === 1 && pkFirst(7, 8) === 3 && pkFirst(40, 40) === 35);
  check('the protocol is 8 (Phase 5\'s build was 1, 6.9\'s 2, 7.2 rollback\'s 3; v32\'s keepers and v32.1\'s club mapping change the match; 7 the input delay and the direct link; 8 the slower stamina bar and the countries, team ids 0-31)', PROTOCOL === 8);
}

// ---- helpers -------------------------------------------------------------------------------------
// a match like the online host's (versus: both sides human; coop: P2 team 0's second human)
function hostMatch(coop, extra) {
  const a = makeInputSlot(), b = makeInputSlot();
  const o = Object.assign({ mode: coop ? '1p' : '2p', difficulty: 'normal', seed: 4242, ctrl0: a, ctrl1: coop ? null : b, feel: true, halfSeconds: 4 }, extra || {});
  if (coop) o.ctrl0b = b;
  return createMatch(o);
}
// one snapshot of host match m, through the guest's ring, applied to shadow g (the host's
// write, the push and gs.apply as main.js does them; the guest's clock is left out: the pair
// shown is this snapshot, held)
function relay(m, g, hs, gs, mid) {
  hs.mid = mid; hs.ht += 1 / 30; hs.flags = 0; hs.prog = 0;
  const v = hs.write(m, m);
  const copy = new Float32Array(v);         // what the socket delivers
  gs.push(copy);
  gs.a = gs.n - 1; gs.b = gs.n - 1; gs.t = 0;
  gs.apply(g);
  return copy;
}
function stepTo(m, pred, max) { let n = 0; while (!pred(m) && n++ < max) stepMatch(m); return pred(m); }

// ---- 2. a co-op shoot-out on the guest's shadow ---------------------------------------------------
{
  const m = hostMatch(true, { pens: true });
  const g = hostMatch(true, { pens: true });
  const hs = createHostSnap(), gs = createGuestSnaps();
  gs.reset(1);
  // level at full time: into the shoot-out
  let n = 0;
  while (m.state !== ST.PENS && n++ < 40000) {
    m.skip = true;
    if (m.half === 2 && m.state === ST.PLAY && m.time < 0.5) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
    stepMatch(m);
  }
  relay(m, g, hs, gs, 1);
  const pensDueSeen = m.state === ST.PENS;
  // a few kicks in, mid-kick
  stepTo(m, (x) => x.state !== ST.PENS || (x.pk.n >= 3 && x.pk.phase === PK.AIM), 20000);
  relay(m, g, hs, gs, 1);
  const pk = m.pk, gp = g.pk;
  const same = gp.phase === pk.phase && gp.n === pk.n && gp.kt === pk.kt && gp.taker.gi === pk.taker.gi && gp.keeper.gi === pk.keeper.gi &&
    gp.humanT === pk.humanT && gp.humanK === pk.humanK && gp.whoT === pk.whoT && gp.whoK === pk.whoK && gp.end === pk.end &&
    gp.taken[0] === pk.taken[0] && gp.taken[1] === pk.taken[1] && Math.abs(gp.aimY - pk.aimY) < 1e-6 && g.state === ST.PENS &&
    g.pensScore[0] === m.pensScore[0] && g.pensScore[1] === m.pensScore[1];
  const k0 = pkFirst(pk.taken[0], pk.taken[1]);
  let hist = true;
  for (let t = 0; t < 2; t++) for (let i = 0; i < PKH_N; i++) if (gp.hist[t * PK_HIST + k0 + i] !== pk.hist[t * PK_HIST + k0 + i]) hist = false;
  const h2 = g.teams[0].h2.selected === m.teams[0].h2.selected && g.teams[0].selected === m.teams[0].selected;
  check('co-op shoot-out: the guest\'s shadow gets m.pk as the HUD reads it (phase, kicks, kicking side, taker, keeper, humans on duty, P1/P2, aim, end, taken, the shown results, the score)',
    pensDueSeen && same && hist && h2, JSON.stringify({ n: pk.n, kt: pk.kt, taker: pk.taker.gi, whoT: pk.whoT, whoK: pk.whoK, gTaker: gp.taker.gi, taken: pk.taken }));
  // to the end of the shoot-out
  stepTo(m, (x) => x.state === ST.FULLTIME && x.pensDone, 60000);
  relay(m, g, hs, gs, 1);
  check('co-op shoot-out: decided on the host -> FULLTIME with pensDone and the shoot-out score on the guest (pensDue gone: matchOver there)',
    m.pensDone && g.pensDone && !g.pensDue && g.state === ST.FULLTIME && g.pensScore[0] === m.pensScore[0] && g.pensScore[1] === m.pensScore[1] && g.pensScore[0] !== g.pensScore[1],
    `host ${m.pensScore} guest ${g.pensScore}`);
}

// ---- 3. co-op: P2's selection and charge ----------------------------------------------------------
{
  const m = hostMatch(true), g = hostMatch(true);
  const hs = createHostSnap(), gs = createGuestSnaps();
  gs.reset(7);
  stepTo(m, (x) => x.state === ST.PLAY, 2000);
  const t0 = m.teams[0];
  t0.h2.selected = 2; t0.selected = 4;
  const q = t0.players[2];
  q.charging = true; q.charge = 0.625;
  m.ball.owner = q; m.ball.shotId = 17;
  relay(m, g, hs, gs, 7);
  const gq = g.teams[0].players[2];
  check('co-op: P2\'s (the guest\'s) player and its charge, the ball\'s owner and shot reach the shadow',
    g.teams[0].h2.selected === 2 && g.teams[0].selected === 4 && gq.charging && Math.abs(gq.charge - 0.625) < 1e-6 && g.ball.owner === gq && g.ball.shotId === 17,
    `h2 ${g.teams[0].h2.selected} charge ${gq.charge} owner ${g.ball.owner && g.ball.owner.gi}`);
  m.ball.owner = null;
  relay(m, g, hs, gs, 7);
  // versus: no second human (-1), the field is left alone on the guest
  const v = hostMatch(false), vg = hostMatch(false);
  const vs = createHostSnap(), vgs = createGuestSnaps();
  vgs.reset(2);
  const snap = relay(v, vg, vs, vgs, 2);
  check('versus: no second human (X_SEL0B -1, no charge); the owner cleared on the guest when the host\'s ball has none',
    snap[X_SEL0B] === -1 && snap[X_CHG0B] === 0 && g.ball.owner === null && snap[X_PKPH] === -1, `${snap[X_SEL0B]} ${snap[X_PKPH]}`);
}

// ---- 4. fouls: a free kick and a penalty in a match ---------------------------------------------
{
  const m = hostMatch(false, { fouls: true, halfSeconds: 60 }), g = hostMatch(false, { fouls: true, halfSeconds: 60 });
  const hs = createHostSnap(), gs = createGuestSnaps();
  gs.reset(3);
  // a free kick (team 0 fouled), then a penalty (team 1 fouled in team 0's area)
  const force = (pen, ti) => {
    for (let tries = 0; tries < 60; tries++) {
      stepTo(m, (x) => x.state === ST.PLAY, 2000);
      stageFoul(m, pen, ti);
      for (let k = 0; k < 20 && m.state === ST.PLAY; k++) stepMatch(m);
      if (m.state === ST.DEAD && m.restart.kind !== 0) return true;
    }
    return false;
  };
  const fk = force(false, 0);
  relay(m, g, hs, gs, 3);
  const fkOk = g.state === ST.DEAD && g.restart.kind === m.restart.kind && g.fouls[0] === m.fouls[0] && g.fouls[1] === m.fouls[1];
  check('fouls: a free kick - DEAD with the restart\'s kind (the FREE KICK call) and both sides\' foul counts on the guest',
    fk && m.restart.kind === 1 && fkOk, `kind ${m.restart.kind}/${g.restart.kind} fouls ${m.fouls}/${g.fouls}`);
  const pen = force(true, 1);
  relay(m, g, hs, gs, 3);
  const kind = g.restart.kind;
  stepTo(m, (x) => x.state === ST.PENALTY && x.pk.phase === PK.AIM, 2000);
  relay(m, g, hs, gs, 3);
  check('fouls: a penalty - the PENALTY call, then ST.PENALTY on the guest with the set piece\'s m.pk (the guest\'s side kicks at the goal team 0 defends, a human taker)',
    pen && kind === 2 && g.state === ST.PENALTY && g.pk.phase === PK.AIM && g.pk.kt === 1 && g.pk.end === m.pk.end && g.pk.end === -1 &&
    g.pk.taker.gi === m.pk.taker.gi && g.pk.keeper.gi === 0 && g.pk.humanT && g.pk.humanK,
    `state ${g.state} kt ${g.pk.kt} end ${g.pk.end} taker ${g.pk.taker.gi} humanT ${g.pk.humanT}`);
  // the strike: PLAY with the ball in flight (pk.flight) on the guest too
  m.teams[1].ctrl.shoot = true;
  stepMatch(m); stepMatch(m);
  m.teams[1].ctrl.shoot = false;
  stepTo(m, (x) => x.state !== ST.PENALTY, 900);
  relay(m, g, hs, gs, 3);
  check('fouls: the kick struck - PLAY with the flight flag and the shot\'s id on the guest (the penalty commentary reads them)',
    m.state === ST.PLAY && m.pk.flight && g.pk.flight && g.ball.shotId === m.ball.shotId && m.ball.shotId === m.pk.shot,
    `flight ${m.pk.flight}/${g.pk.flight} shot ${g.ball.shotId}/${m.pk.shot}`);
}

// ---- 5. an untrusted snapshot -------------------------------------------------------------------
{
  const errs = [];
  let guarded = true, ranges = true;
  let seed = 99;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const junk = () => { const r = rnd(); return r < 0.1 ? NaN : r < 0.2 ? -1 : r < 0.3 ? 1e9 : r < 0.4 ? -1e9 : r < 0.5 ? 3.7 : (rnd() * 40 - 10) | 0; };
  for (let k = 0; k < 400; k++) {
    const coop = (k & 1) === 0, withPk = (k & 2) === 0;
    const g = hostMatch(coop, withPk ? { pens: true, fouls: true } : {});
    const R = new Float32Array(SNAP_FLOATS);
    for (let i = 0; i < R.length; i++) R[i] = junk();
    R[S_KIND] = K_SNAP;
    // half the time a state that needs m.pk
    g.state = (k & 4) === 0 ? ST.PENS : ST.PENALTY;
    try { applyExtra(g, R, 0); } catch (e) { errs.push(e.message); continue; }
    const pk = g.pk;
    if ((g.state === ST.PENS || g.state === ST.PENALTY) && (pk === null || pk.taker === null)) guarded = false;
    if (pk !== null && pk.taker !== null) {
      if (!(pk.kt === 0 || pk.kt === 1) || !(pk.whoT === 0 || pk.whoT === 1) || !(pk.whoK === 0 || pk.whoK === 1)) ranges = false;
      if (!(pk.taken[0] >= 0 && pk.taken[0] <= 255) || !(pk.aimY >= -1 && pk.aimY <= 1) || g.players.indexOf(pk.taker) < 0 || g.players.indexOf(pk.keeper) < 0) ranges = false;
    }
    const h2 = g.teams[0].h2.selected;
    if (!(h2 >= 0 && h2 < 5) || !(g.restart.kind >= 0 && g.restart.kind <= 2)) ranges = false;
    if (g.ball.owner !== null && g.players.indexOf(g.ball.owner) < 0) ranges = false;
    if (!g.pens && (g.pensDue || g.pensDone)) ranges = false;
  }
  check('an untrusted snapshot (400 of junk: NaN, huge, negative, fractional): applied without a throw', errs.length === 0, errs.slice(0, 2).join(' | '));
  check('...a PENS / PENALTY state is never left on a match with no usable m.pk (it shows as a dead ball)', guarded);
  check('...indexes and counts stay in range (kicking side, P1/P2, taken, aim, taker / keeper / owner are the match\'s players, the restart kind, pensDue only with pens)', ranges);
  // a short message is refused by push (as before)
  const gs = createGuestSnaps();
  gs.reset(5);
  const short = new Float32Array(X_EV - 1); short[S_KIND] = K_SNAP; short[S_MID] = 5;
  const lying = new Float32Array(X_EV); lying[S_KIND] = K_SNAP; lying[S_MID] = 5; lying[X_EVN] = 3;   // claims 3 events, has none
  const other = new Float32Array(X_EV); other[S_KIND] = K_SNAP; other[S_MID] = 4;
  check('push: a snapshot shorter than the extras, one claiming events it lacks, or another match\'s, is dropped',
    !gs.push(short) && !gs.push(lying) && !gs.push(other) && gs.n === 0);
}

// ---- 6. the protocol check (net.js, a fake WebSocket) --------------------------------------------
{
  class FakeWS {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closed = false; FakeWS.last = this; }
    send(d) { this.sent.push(d); }
    close() { this.closed = true; this.readyState = 3; }
    open() { this.readyState = 1; this.onopen && this.onopen(); }
    msg(o) { this.onmessage && this.onmessage({ data: typeof o === 'string' || o instanceof ArrayBuffer ? o : JSON.stringify(o) }); }
  }
  const sentJson = (ws) => ws.sent.filter((d) => typeof d === 'string').map((d) => JSON.parse(d));
  const mk = () => createNet({ WebSocket: FakeWS, url: 'ws://127.0.0.1:1/ws' });
  const snapBin = () => { const a = new Float32Array(X_EV); a[S_KIND] = K_SNAP; a[S_MID] = 1; a[S_HT] = 0.5; return a.buffer; };

  // a guest and a host of the same build
  {
    const n = mk();
    n.join('ABCD');
    const ws = FakeWS.last;
    ws.open();
    ws.msg({ t: 'joined', code: 'ABCD' });
    const hi = sentJson(ws).find((m) => m.t === 'hi');
    n.snaps.reset(1);
    ws.msg(snapBin());                       // before the host's hi: not read
    const before = n.snaps.got;
    ws.msg({ t: 'hi', v: PROTOCOL });
    ws.msg({ t: 'hello', v: PROTOCOL, edits: 'x', diff: 2 });
    ws.msg(snapBin());
    check('guest: says hi with its protocol as soon as it is paired; the host\'s hi (the same number) passes the check; lobby messages then reach the inbox',
      hi && hi.v === PROTOCOL && n.status === 'paired' && n.peerV === PROTOCOL && n.inbox.length === 1 && n.inbox[0].t === 'hello' && !ws.closed, JSON.stringify(n.inbox));
    check('guest: a snapshot before the check is not read, one after it is', before === 0 && n.snaps.got === 1, `${before} ${n.snaps.got}`);
    // rollback (7.2): K_RB / K_STATE go to net.rb (an Int32Array over the whole message), only when set
    const got = [];
    const rbBin = (k) => { const b = new ArrayBuffer(48); new Float32Array(b, 0, 1)[0] = k; new Int32Array(b)[1] = 9; return b; };
    ws.msg(rbBin(K_RB));                     // no session: dropped
    n.rb = { receive(i) { got.push(i); } };
    ws.msg(rbBin(K_RB)); ws.msg(rbBin(K_STATE)); ws.msg(snapBin());
    check('rollback messages (K_RB, K_STATE) go to net.rb as an Int32Array over the message (none without a session); snapshots still go to net.snaps',
      got.length === 2 && got[0] instanceof Int32Array && got[0].length === 12 && got[0][1] === 9 && got[1][0] === BITS_STATE && n.snaps.got === 2, `${got.length} ${n.snaps.got}`);
    n.leave();
    check('...leave() drops the session (net.rb null)', n.rb === null);
  }
  // another protocol number
  {
    const n = mk();
    n.join('ABCD');
    const ws = FakeWS.last;
    ws.open();
    ws.msg({ t: 'joined', code: 'ABCD' });
    ws.msg({ t: 'hi', v: PROTOCOL + 1 });
    ws.msg({ t: 'hello', v: PROTOCOL + 1, edits: 'x', diff: 2 });
    check(`another protocol (the host's hi says ${PROTOCOL + 1}): status version, peerV ${PROTOCOL + 1}, the socket closed, nothing in the inbox`,
      n.status === 'version' && n.peerV === PROTOCOL + 1 && ws.closed && n.inbox.length === 0, `${n.status} ${n.peerV}`);
    n.leave();
    check('...leave() clears it (idle, peerV -1)', n.status === 'idle' && n.peerV === -1);
  }
  // an older build: no hi, its first message is hello (a guest) or pick (a host's guest)
  {
    const n = mk();
    n.join('ABCD');
    const ws = FakeWS.last;
    ws.open();
    ws.msg({ t: 'joined', code: 'ABCD' });
    ws.msg({ t: 'hello', edits: 'x', diff: 2 });
    const g = { s: n.status, v: n.peerV, closed: ws.closed };
    const h = mk();
    h.host();
    const hw = FakeWS.last;
    hw.open();
    hw.msg({ t: 'room', code: 'WXYZ', urls: [] });
    hw.msg({ t: 'guest' });
    const hhi = sentJson(hw).find((m) => m.t === 'hi');
    hw.msg({ t: 'pick', id: 3 });
    check('an older build (no hi; protocol 1): a guest whose host\'s first message is hello, a host whose guest\'s first is pick - both version, peerV 0, the room left',
      g.s === 'version' && g.v === 0 && g.closed && h.role === ROLE.HOST && hhi && hhi.v === PROTOCOL && h.status === 'version' && h.peerV === 0 && hw.closed,
      JSON.stringify({ g, h: [h.status, h.peerV] }));
    // a hi with a bad number, a later hi ignored
    const b = mk();
    b.join('ABCD');
    const bw = FakeWS.last;
    bw.open();
    bw.msg({ t: 'joined', code: 'ABCD' });
    bw.msg({ t: 'hi', v: '2' });
    const c = mk();
    c.join('ABCD');
    const cw = FakeWS.last;
    cw.open();
    cw.msg({ t: 'joined', code: 'ABCD' });
    cw.msg({ t: 'hi', v: PROTOCOL });
    cw.msg({ t: 'hi', v: 9 });
    check('a hi whose number is not an integer is a mismatch (peerV 0); a second hi after the check is ignored',
      b.status === 'version' && b.peerV === 0 && c.status === 'paired' && c.peerV === PROTOCOL && c.inbox.length === 0);
  }
}

// ---- 7. the guest's delay (gs.delay drives advance) ---------------------------------------------
{
  // snapshots 1/30 s apart, host times 0 .. 1; after advance the guest clock is gs.delay behind
  const feed = (delay) => {
    const gs = createGuestSnaps();
    gs.reset(1);
    if (delay !== undefined) gs.delay = delay;
    for (let i = 0; i <= 30; i++) { const a = new Float32Array(X_EV); a[S_KIND] = K_SNAP; a[S_MID] = 1; a[S_HT] = i / 30; gs.push(a); }
    gs.advance(1 / 60);
    return gs;
  };
  const lan = feed(), cloud = feed(DELAY_CLOUD);
  check('the guest\'s delay: DELAY 0.1 s is the default (LAN), DELAY_CLOUD 0.15 s; gs.delay drives advance (the clock that far behind the newest snapshot)',
    DELAY === 0.1 && DELAY_CLOUD === 0.15 && lan.delay === 0.1 && Math.abs(lan.gt - 0.9) < 1e-6 && Math.abs(cloud.gt - 0.85) < 1e-6 &&
    cloud.a === Math.floor(0.85 * 30) && lan.a === Math.floor(0.9 * 30 + 1e-9),
    `lan gt ${lan.gt.toFixed(4)} a ${lan.a}, cloud gt ${cloud.gt.toFixed(4)} a ${cloud.a}`);
  // reset keeps the session's delay (it is set once when the guest's match starts)
  cloud.reset(2);
  check('...reset (a rematch) keeps the session\'s gs.delay', cloud.delay === DELAY_CLOUD);
}

// ---- 7b. the adaptive delay (gs.adapt: it follows the measured jitter) ----------------------------
{
  // snapshots 1/60 s apart arriving at host time + 40 ms + a jitter (a fixed pseudo-random spread)
  const run = (spread, n, start = DELAY_CLOUD, spike = -1) => {
    const gs = createGuestSnaps();
    gs.reset(1); gs.delay = start; gs.adapt = true;
    let seed = 7;
    for (let i = 0; i < n; i++) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      const ht = i / 60, j = (seed / 0x7fffffff) * spread + (i === spike ? 0.12 : 0);
      const a = new Float32Array(X_EV); a[S_KIND] = K_SNAP; a[S_MID] = 1; a[S_HT] = ht;
      gs.push(a, 1000 + ht + 0.04 + j);
    }
    return gs;
  };
  const off = createGuestSnaps(); off.reset(1); off.delay = DELAY_CLOUD;
  for (let i = 0; i < 300; i++) { const a = new Float32Array(X_EV); a[S_KIND] = K_SNAP; a[S_MID] = 1; a[S_HT] = i / 60; off.push(a, 5 + i); }
  check('adaptive delay: off unless gs.adapt (the delay set stays, however the snapshots arrive)', off.delay === DELAY_CLOUD && off.jitter === 0);
  const calm = run(0.005, 600), rough = run(0.06, 600), wild = run(0.5, 600);
  check('adaptive delay: a calm link (5 ms jitter) comes down from 0.15 s to the floor-ish (jitter + 1/60 s + margin)',
    calm.delay < 0.04 && calm.delay >= DELAY_MIN && Math.abs(calm.delay - Math.max(DELAY_MIN, calm.jitter + 1 / 60 + DELAY_MARGIN)) < 1e-9,
    `delay ${calm.delay.toFixed(4)} jitter ${calm.jitter.toFixed(4)}`);
  check('adaptive delay: a rough link (60 ms jitter) settles near 60 + 17 + 12 ms; a wild one is capped at DELAY_MAX',
    rough.delay > 0.08 && rough.delay < 0.095 && wild.delay === DELAY_MAX,
    `rough ${rough.delay.toFixed(4)} wild ${wild.delay.toFixed(4)}`);
  const sp = run(0.005, 130, DELAY_MIN, 125);
  check('adaptive delay: a late snapshot (a 120 ms spike) raises it at once', sp.delay > 0.13, `${sp.delay.toFixed(4)}`);
  const after = run(0.005, 125 + JIT_N + 60, DELAY_MIN, 125);
  check('adaptive delay: ...and once the spike is out of the window it comes down slowly (about 20 ms a second), not at once',
    after.delay < sp.delay && after.delay > 0.1, `${after.delay.toFixed(4)}`);
  // the guest clock follows: after a calm second the shown point is delay behind the newest
  const g = createGuestSnaps(); g.reset(1); g.delay = DELAY_CLOUD; g.adapt = true;
  for (let i = 0; i < 180; i++) {
    const a = new Float32Array(X_EV); a[S_KIND] = K_SNAP; a[S_MID] = 1; a[S_HT] = i / 60;
    g.push(a, 1000 + i / 60 + 0.04 + (i % 3) * 0.002);
    g.advance(1 / 60);
  }
  const newest = 179 / 60;
  check('adaptive delay: the guest clock follows the lower delay (within a frame of newest - delay); the pair interpolates',
    Math.abs(g.gt - (newest - g.delay)) < 1 / 60 && g.b === g.a + 1 && g.t >= 0 && g.t <= 1,
    `gt ${g.gt.toFixed(4)} want ${(newest - g.delay).toFixed(4)} a ${g.a} b ${g.b}`);
  g.reset(2);
  check('adaptive delay: reset (a rematch) forgets the measured lags but keeps the delay reached', g.lagN === 0 && g.jitter === 0 && g.delay < DELAY_CLOUD && g.delay > DELAY_MIN, `${g.delay}`);
  check('60 snapshots a second; the ring holds more than DELAY_MAX of them', SNAP_HZ === 60);
}

// ---- 8. net.js: which relay, the role in the URL, ping and pong ------------------------------------
{
  const L = (href) => new URL(href);
  const pages = 'https://lazerx2reem.github.io/pixel-football/';
  check('RELAY_URL is the deployed cloud relay (wss, workers.dev, /ws)', /^wss:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/ws$/.test(RELAY_URL), RELAY_URL);
  const a = relayList(L(pages), 'wss://relay.example/ws');
  const b = relayList(L('http://192.168.1.23:8090/'), 'wss://relay.example/ws');
  const c = relayList(L('http://127.0.0.1:8158/index.html?debug=1'), '');
  const d = relayList(L(pages), '');
  const f = relayList(L('file:///game/index.html'), 'wss://relay.example/ws');
  check('which relay: GitHub Pages - the cloud only (no own /ws); the LAN server\'s page - its own /ws first, then the cloud; no cloud set - the own /ws only; a file page - the cloud',
    a.length === 1 && a[0].cloud && a[0].url === 'wss://relay.example/ws' &&
    b.length === 2 && !b[0].cloud && b[0].url === 'ws://192.168.1.23:8090/ws' && b[1].cloud &&
    c.length === 1 && c[0].url === 'ws://127.0.0.1:8158/ws' && d.length === 0 && f.length === 1 && f[0].cloud,
    JSON.stringify({ a, b, c, d, f }));
  globalThis.__pfRelay = 'ws://127.0.0.1:9/ws';
  const t1 = relayList(L(pages));
  globalThis.__pfRelay = '';
  const t2 = relayList(L(pages));
  delete globalThis.__pfRelay;
  check('the cloud is window.__pfRelay when it is a string (tests; \'\' means none), else RELAY_URL',
    t1.length === 1 && t1[0].url === 'ws://127.0.0.1:9/ws' && t2.length === 0 && relayList(L(pages)).length === (RELAY_URL ? 1 : 0));
  check('the role in the URL: ?host, ?join=CODE',
    roleUrl('wss://r.example/ws', ROLE.HOST, '') === 'wss://r.example/ws?host' && roleUrl('ws://h:1/ws', ROLE.GUEST, 'ACDE') === 'ws://h:1/ws?join=ACDE');
  check('the address the host\'s friend opens (cloud): host + path, upper case, index.html and the trailing / dropped',
    pageAddress(L(pages)) === 'LAZERX2REEM.GITHUB.IO/PIXEL-FOOTBALL' && pageAddress(L(pages + 'index.html')) === 'LAZERX2REEM.GITHUB.IO/PIXEL-FOOTBALL' &&
    pageAddress(L('http://127.0.0.1:8158/index.html?debug=1')) === '127.0.0.1:8158', pageAddress(L(pages)));

  // a fake WebSocket that records every socket; a fake clock and fake timers
  const made = [];
  class WS {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; this.closed = false; made.push(this); }
    send(d) { this.sent.push(d); }
    close() { this.closed = true; this.readyState = 3; }
    open() { this.readyState = 1; this.onopen && this.onopen(); }
    fail() { this.readyState = 3; this.onclose && this.onclose({ code: 1006 }); }
    msg(o) { this.onmessage && this.onmessage({ data: typeof o === 'string' || o instanceof ArrayBuffer ? o : JSON.stringify(o) }); }
  }
  let clock = 1000;
  const timers = [];
  const realST = globalThis.setTimeout, realCT = globalThis.clearTimeout;
  globalThis.setTimeout = (fn, ms) => { const t = { fn, at: clock + ms, on: true }; timers.push(t); return t; };
  globalThis.clearTimeout = (t) => { if (t) t.on = false; };
  const tick = (ms) => {
    clock += ms;
    for (let k = 0; k < 100; k++) {
      const due = timers.filter((t) => t.on && t.at <= clock).sort((x, y) => x.at - y.at)[0];
      if (!due) break;
      due.on = false; due.fn();
    }
  };
  const live = () => timers.filter((t) => t.on).length;
  const mk = (loc, cloud) => createNet({ WebSocket: WS, location: L(loc), cloudUrl: cloud, now: () => clock });
  try {
    // the LAN server's page: its own /ws first, the role in the URL, no in-band role message
    made.length = 0;
    const n = mk('http://192.168.1.23:8090/', 'wss://relay.example/ws');
    n.host();
    const w0 = made[0];
    w0.open();
    check('the LAN server\'s page: HOST opens its own /ws?host (the role in the URL); the first message is exactly {"t":"ping"}; no in-band role message; viaCloud false',
      made.length === 1 && w0.url === 'ws://192.168.1.23:8090/ws?host' && w0.sent.length === 1 && w0.sent[0] === PING &&
      !w0.sent.some((x) => /"t":"(host|join)"/.test(x)) && n.viaCloud === false && n.triedLan && !n.triedCloud, JSON.stringify(w0.sent));
    // the pong: the round trip, never the peer's first message
    tick(48);
    w0.msg({ t: 'room', code: 'WXYZ', urls: ['http://192.168.1.23:8090'] });
    w0.msg('{"t":"pong"}');
    const rtt = n.rtt;
    w0.msg({ t: 'guest' });
    w0.msg('{"t":"pong"}');                        // a pong now (no ping out): ignored
    w0.msg({ t: 'hi', v: PROTOCOL });
    check('pong: net.rtt is the round trip (48 ms; -1 before); a pong after pairing is not the other side\'s first message - its hi still passes the check',
      rtt === 48 && n.status === 'paired' && n.peerV === PROTOCOL && n.inbox.length === 1 && n.inbox[0].t === 'guest', `rtt ${rtt} peerV ${n.peerV}`);
    // the cadence: every 5 s in the lobby, every 20 s in a match
    const p0 = w0.sent.filter((x) => x === PING).length;
    tick(PING_LOBBY);
    const p1 = w0.sent.filter((x) => x === PING).length;
    tick(PING_LOBBY);
    const p2 = w0.sent.filter((x) => x === PING).length;
    n.inMatch = true;
    tick(PING_LOBBY);                              // the lobby's timer ends; the next is 20 s off
    const p3 = w0.sent.filter((x) => x === PING).length;
    tick(PING_MATCH - 1);
    const p4 = w0.sent.filter((x) => x === PING).length;
    tick(1);
    const p5 = w0.sent.filter((x) => x === PING).length;
    check('pings: one on opening, then every 5 s in the lobby, every 20 s in a match (timers, nothing per frame)',
      PING_LOBBY === 5000 && PING_MATCH === 20000 && p0 === 1 && p1 === 2 && p2 === 3 && p3 === 4 && p4 === 4 && p5 === 5, `${p0} ${p1} ${p2} ${p3} ${p4} ${p5}`);
    n.leave();
    tick(60000);
    check('leaving stops the ping timer (no ping after leave, no timer left); inMatch and rtt cleared',
      w0.sent.filter((x) => x === PING).length === 5 && live() === 0 && n.inMatch === false && n.rtt === -1 && n.status === 'idle');

    // a python page (own /ws fails) with a cloud: the cloud next, the guest's code in its URL
    made.length = 0;
    const g = mk('http://127.0.0.1:8158/index.html', 'ws://127.0.0.1:8157/ws');
    g.join('ACDE');
    made[0].fail();                                // closed before it opened: the next relay
    const w1 = made[1];
    w1 && w1.open();
    w1 && w1.msg({ t: 'joined', code: 'ACDE' });
    check('a socket that closes before it opened moves on: the page\'s own /ws, then the cloud (/ws?join=ACDE); viaCloud true; the guest says hi once paired',
      made.length === 2 && made[0].url === 'ws://127.0.0.1:8158/ws?join=ACDE' && w1.url === 'ws://127.0.0.1:8157/ws?join=ACDE' &&
      g.viaCloud === true && g.triedLan && g.triedCloud && g.status === 'paired' && w1.sent[0] === PING && JSON.parse(w1.sent[1]).t === 'hi',
      made.map((w) => w.url).join(' '));
    g.leave();
    // the cloud's refusal: nojoin, then the socket closes - status stays refused (no next relay)
    made.length = 0;
    const r = mk('https://lazerx2reem.github.io/pixel-football/', 'wss://relay.example/ws');
    r.join('ZZZZ');
    made[0].open();
    made[0].msg({ t: 'nojoin', why: 'NO ROOM' });
    made[0].fail();
    check('GitHub Pages: only the cloud is tried; its nojoin then close leaves status refused (NO ROOM), nothing else tried',
      made.length === 1 && made[0].url === 'wss://relay.example/ws?join=ZZZZ' && r.status === 'refused' && r.why === 'NO ROOM' && !r.triedLan && r.triedCloud);
    // none reachable
    made.length = 0;
    const z = mk('http://127.0.0.1:8158/', 'ws://127.0.0.1:9/ws');
    z.host();
    made[0].fail();
    made[1].fail();
    const z2 = mk('https://lazerx2reem.github.io/pixel-football/', '');
    z2.host();
    check('no relay reachable: noserver once every relay closed unopened (both tried); GitHub Pages with no cloud set: noserver at once, nothing tried',
      z.status === 'noserver' && z.triedLan && z.triedCloud && made.length === 2 && z2.status === 'noserver' && !z2.triedLan && !z2.triedCloud && live() === 0,
      `${z.status} ${z2.status}`);
    // connected through the cloud and then lost: closed (the screens say check your internet)
    made.length = 0;
    const q = mk('https://lazerx2reem.github.io/pixel-football/', 'wss://relay.example/ws');
    q.host();
    made[0].open();
    made[0].msg({ t: 'room', code: 'ACDE', urls: [] });
    made[0].fail();
    check('through the cloud, then the connection drops: closed (viaCloud stays true for the screens), the ping timer stopped',
      q.status === 'closed' && q.viaCloud === true && q.code === 'ACDE' && live() === 0);
  } finally {
    globalThis.setTimeout = realST; globalThis.clearTimeout = realCT;
  }
}

console.log(`\n${passed}/${passed + failed} checks passed${failed ? `, ${failed} FAILED` : ''}.`);
process.exit(failed ? 1 : 0);
