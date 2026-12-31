// ONLINE (the title's ONLINE row; docs/specs/phase5-reach.md 5.2, docs/specs/phase6-9-online.md): the
// lobby before an online match.
//
//   createOnlineUi({ input, sfx, net }) -> {
//     open(diff, weather)   the ONLINE menu (HOST / JOIN / BACK); diff: the title's difficulty
//                           (the CPU-run players), weather: the WEATHER setting the match-up
//                           starts on
//     update()              once per frame on SCREEN.ONLINE -> null | 'title' |
//                           { host: { home, away, weather, time, diff, cage, coop } }  (host: kick off)
//                           { guest: <the host's start message> }          (guest: kick off)
//     draw(r, clock)        once per frame on SCREEN.ONLINE
//     left(lost)            show OPPONENT LEFT (or CONNECTION LOST), then the title
//     version(v)            show UPDATE THE GAME ON BOTH COMPUTERS (the other side's protocol v,
//                           0: none) and leave the room
//     screen                'menu' | 'host' | 'join' | 'mode' | 'pick' | 'wait' | 'vs' | 'left' | 'version'
//     ui                    the UI context (drawing, tests); ui.code: the code being typed (JOIN)
//     edits                 the clubs both players pick from (the host's own edits)
//   }
//
// Lobby messages (JSON, passed on by the relay - the LAN server or the cloud one; net.js sends
// and checks { t: 'hi', v } first):
//   host -> guest  { t: 'hello', v, edits, diff }   the host's protocol, clubs (src/teams/teams.js
//                                                   text) and title difficulty (the CPU's level)
//                  { t: 'mode', coop, done }        VERSUS (coop false) / TOGETHER VS CPU, on every
//                                                   change; done: chosen, the picks follow
//                  { t: 'pick', id, role }          the host's club (role 0); TOGETHER: also the
//                                                   CPU's club (role 1)
//                  { t: 'vs', weather, time, pitch }   the match-up's choices (on every change)
//                  { t: 'start', v, mid, home, away, diff, seed, weather, time, half, cage, coop,
//                    pens, fouls }                  (main.js; cage true: weather CLEAR, time INDOOR)
//   guest -> host  { t: 'pick', id, role: 1 }       VERSUS: the guest's club
// A pick's id (and start's home / away) is a team 0..31: a club (the host's edits) or a country
// (src/teams/nations.js; the same on both sides); each side checks the range (since PROTOCOL 8).
// After the guest joins the host chooses the mode (the guest's screen follows the choice). VERSUS:
// the host picks first (the guest waits), then the guest. TOGETHER VS CPU: the host picks both
// clubs, theirs and the CPU's (the guest sees each pick). Then both see the match-up; only the
// host changes the weather / time / pitch and kicks off. ESC anywhere in the lobby leaves (the
// other player sees OPPONENT LEFT). A message from the other side that is not exactly what this
// step expects leaves the room (the title). Another protocol, or none (an older build): UPDATE
// THE GAME ON BOTH COMPUTERS on every screen that can show it (net.js; a host whose guest says
// nothing for HI_WAIT s takes it as an older build). Drawing is in screens.js (the picks and the
// match-up are the team screens' own: src/teams/screens.js drawPick / drawVs with kind 'online').

import { UI } from '../input.js';
import { C } from '../palette.js';
import * as T from '../teams/teams.js';
import { WX_CHOICES, TIME_CHOICES, PITCH_CHOICES, VS_ROWS, vsStep, pickPages, pickPage } from '../teams/screens.js';
import { TEAM_N } from '../teams/data.js';
import { ROLE } from './net.js';
import { drawOnline } from './screens.js';

export const ONLINE_ROWS = [
  { id: 'host', label: 'HOST A MATCH', help: 'GET A CODE AND GIVE IT TO YOUR FRIEND' },
  { id: 'join', label: 'JOIN A MATCH', help: 'TYPE THE CODE YOUR FRIEND\'S SCREEN SHOWS' },
  { id: 'back', label: 'BACK', help: 'BACK TO THE TITLE' },
];
export const CODE_LEN = 4;
const LEFT_TIME = 4;            // s on OPPONENT LEFT before the title
const MSG_TIME = 2.5;
export const HI_WAIT = 3;       // s: a guest that has sent no 'hi' by now is an older build

function now() { return typeof performance !== 'undefined' ? performance.now() / 1000 : 0; }

export function createOnlineUi(opts) {
  const input = opts.input, sfx = opts.sfx, net = opts.net;

  const u = {
    screen: 'menu', sel: 0, rows: ONLINE_ROWS,
    code: '',                     // JOIN: the code being typed
    kind: 'online', guest: false, // for the team screens' drawPick / drawVs
    edits: null, diff: T.DEFAULT_LEVEL, role: 0, league: 0, row: 0, picks: [-1, -1],
    last: [0, 1], vs: null, vsRow: 0, weather: 0, time: 0, wxDef: -1,
    pitch: 0,                     // PITCH_CHOICES index (the host's; the guest's copy follows it)
    coop: false,                  // TOGETHER VS CPU chosen (the host's; the guest's copy follows it)
    hostCoop: false,              // the host's last mode, the next room's first choice
    wait: '', lost: false, leftAt: 0,
    pairedAt: 0,                  // host: when the guest joined (HI_WAIT)
    peerV: -1, myV: 0,            // the version screen: the other side's protocol (0 none), ours
    net, msg: '', msgTint: 0, msgUntil: 0, now: 0,
  };

  function blip(hi) { if (sfx) sfx.blip(!!hi); }
  function say(text, tint) { u.msg = text; u.msgTint = tint === undefined ? C.YELLOW : tint; u.msgUntil = now() + MSG_TIME; }
  function go(screen) { u.screen = screen; u.msg = ''; if (screen === 'join') input.takeChars(); }
  function keys() {
    return {
      up: input.take(UI.UP), down: input.take(UI.DOWN), left: input.take(UI.LEFT),
      right: input.take(UI.RIGHT), ok: input.take(UI.OK), back: input.take(UI.BACK),
    };
  }
  function step(sel, n, k) {
    if (k.up) { blip(false); return (sel + n - 1) % n; }
    if (k.down) { blip(false); return (sel + 1) % n; }
    return sel;
  }
  function leave() { net.leave(); go('menu'); }
  // A message that is not what this step expects (another build gone wrong, or a bad actor):
  // leave the room for the title, as main.js does with a malformed start.
  function bad() { net.leave(); return 'title'; }
  function bool(v) { return v === true || v === false; }

  // ---- menu ---------------------------------------------------------------------------------
  function updMenu(k) {
    u.sel = step(u.sel, ONLINE_ROWS.length, k);
    if (k.back) { blip(false); return 'title'; }
    if (!k.ok) return null;
    blip(true);
    const id = ONLINE_ROWS[u.sel].id;
    if (id === 'back') return 'title';
    if (id === 'host') { u.guest = false; u.edits = T.loadEdits(opts.storage || null); net.host(); go('host'); }
    else { u.guest = true; u.code = ''; go('join'); }
    return null;
  }

  // ---- host: the code, waiting for a friend ---------------------------------------------------
  function updHost(k) {
    if (k.back) { blip(false); leave(); return null; }
    if ((net.status === 'noserver' || net.status === 'closed' || net.status === 'refused') && k.ok) { blip(false); leave(); return null; }
    const m = take('guest');
    if (m) {
      blip(true);
      u.pairedAt = u.now;
      net.send({ t: 'hello', v: net.protocol, edits: T.encodeEdits(u.edits), diff: u.diff });
      u.coop = u.hostCoop;
      go('mode');
      sendMode(false);
    }
    return null;
  }

  // ---- the mode: VERSUS / TOGETHER VS CPU (the host chooses; the guest's copy follows) ----------
  function sendMode(done) { net.send({ t: 'mode', coop: u.coop, done }); }
  function updMode(k) {
    if (k.back) { blip(false); leave(); return null; }
    if (u.guest) {
      for (let m = take('mode'); m; m = take('mode')) {
        if (!bool(m.coop) || !bool(m.done)) return bad();
        u.coop = m.coop;
        if (m.done) { u.picks[0] = -1; u.picks[1] = -1; u.wait = 'pick'; go('wait'); return null; }
      }
      return null;
    }
    if (k.up || k.down || k.left || k.right) { u.coop = !u.coop; blip(false); sendMode(false); }
    if (!k.ok) return null;
    blip(true);
    u.hostCoop = u.coop;
    sendMode(true);
    u.picks[0] = -1; u.picks[1] = -1;
    toPick(0);
    return null;
  }

  // ---- join: type the code -------------------------------------------------------------------
  function updJoin(k) {
    const busy = net.status === 'connecting' || net.status === 'paired';
    if (k.back) {
      blip(false);
      if (net.role !== ROLE.NONE) { net.leave(); return null; }    // stop trying; keep the code
      go('menu');
      return null;
    }
    const ch = input.takeChars();
    if (!busy) {
      let changed = false;
      for (let i = 0; i < ch.length; i++) {
        const c = ch[i];
        if (c === '\b') { u.code = u.code.slice(0, -1); changed = true; }
        else if (/^[A-Z]$/.test(c) && u.code.length < CODE_LEN) { u.code += c; changed = true; }
      }
      if (changed && net.role !== ROLE.NONE) net.leave();             // a new try clears the last answer
    }
    if (net.status === 'paired') {
      u.wait = 'hello'; u.coop = false; go('wait');
      return null;
    }
    if (!k.ok || busy) return null;
    if (u.code.length !== CODE_LEN) { say('THE CODE HAS 4 LETTERS', C.SALMON); blip(false); return null; }
    blip(true);
    net.join(u.code);
    return null;
  }

  // ---- picks ------------------------------------------------------------------------------------
  function toPick(role) {
    u.role = role;
    const id = u.last[role];
    u.league = id >> 3; u.row = id & 7;
    go('pick');
  }
  function updPick(k) {
    if (k.left || k.right) { u.league = pickPage(u.league, k, pickPages(u.kind)); blip(false); }
    u.row = step(u.row, 8, k);
    if (k.back) { blip(false); leave(); return null; }
    if (!k.ok) return null;
    blip(true);
    const id = u.league * 8 + u.row;
    u.last[u.role] = id;
    u.picks[u.role] = id;
    net.send({ t: 'pick', id, role: u.role });
    if (u.guest) toVs();                                      // VERSUS: the guest's club
    else if (u.role === 1) { toVs(); sendVs(); }              // TOGETHER: the CPU's club
    else if (u.coop) toPick(1);                               // TOGETHER: then the CPU's
    else { u.wait = 'guest'; go('wait'); }                    // VERSUS: the guest's turn
    return null;
  }

  // ---- waiting for the other player ------------------------------------------------------------
  // guest: 'hello' (connected, the host's clubs to come), 'pick' (the host picks its club, or in
  // TOGETHER yours, then the CPU's); host: 'guest' (VERSUS: the guest picks)
  function updWait(k) {
    if (k.back) { blip(false); leave(); return null; }
    if (u.guest && u.wait === 'hello') {
      const h = take('hello');
      if (!h) return null;
      if (h.v !== net.protocol) { version(Number.isInteger(h.v) ? h.v : 0); return null; }
      const e = typeof h.edits === 'string' ? T.decodeEdits(h.edits) : null;
      if (!e || !(Number.isInteger(h.diff) && h.diff >= 0 && h.diff < T.LEVELS.length)) return bad();
      u.edits = e;
      u.diff = h.diff;
      go('mode');
      return null;
    }
    const p = take('pick');
    if (!p) return null;
    if (u.guest) {
      // the host's picks: its club (role 0), then in TOGETHER the CPU's (role 1)
      const role = u.picks[0] < 0 ? 0 : 1;
      if (!validId(p.id) || p.role !== role || (role === 1 && !u.coop)) return bad();
      u.picks[role] = p.id;
      blip(true);
      if (role === 1) toVs();
      else if (!u.coop) { u.wait = ''; toPick(1); }
    } else {
      if (!validId(p.id) || p.role !== 1 || u.coop) return bad();
      u.picks[1] = p.id; blip(true); toVs(); sendVs();
    }
    return null;
  }
  // a team: the 16 clubs (the host's edits) or the 16 countries (since PROTOCOL 8)
  function validId(id) { return Number.isInteger(id) && id >= 0 && id < TEAM_N; }

  // ---- match-up -----------------------------------------------------------------------------
  function toVs() {
    const h = u.picks[0], a = u.picks[1];
    u.vs = { spec: T.matchSpec(u.edits, h, a, u.coop ? [2, 0] : [true, true], u.diff, 1), clubs: [T.club(u.edits, h), T.club(u.edits, a)] };
    u.vsRow = 0;
    go('vs');
  }
  function sendVs() { net.send({ t: 'vs', weather: WX_CHOICES[u.weather], time: TIME_CHOICES[u.time], pitch: PITCH_CHOICES[u.pitch] }); }
  function updVs(k) {
    if (k.back) { blip(false); leave(); return null; }
    if (u.guest) {
      for (let m = take('vs'); m; m = take('vs')) {
        const w = WX_CHOICES.indexOf(m.weather), t = TIME_CHOICES.indexOf(m.time), p = PITCH_CHOICES.indexOf(m.pitch);
        if (w < 0 || t < 0 || p < 0) return bad();
        u.weather = w; u.time = t; u.pitch = p;
      }
      const s = take('start');
      if (s) return { guest: s };
      return null;
    }
    if (k.up || k.down) { u.vsRow = vsStep(u, k); blip(false); }
    const row = VS_ROWS[u.vsRow];
    if (row !== 'kickoff' && (k.left || k.right)) {
      const d = k.left ? -1 : 1;
      if (row === 'weather') u.weather = (u.weather + d + WX_CHOICES.length) % WX_CHOICES.length;
      else if (row === 'time') u.time = (u.time + d + TIME_CHOICES.length) % TIME_CHOICES.length;
      else u.pitch = (u.pitch + d + PITCH_CHOICES.length) % PITCH_CHOICES.length;
      blip(false);
      sendVs();
    }
    if (!k.ok) return null;
    blip(true);
    return { host: { home: u.picks[0], away: u.picks[1], weather: WX_CHOICES[u.weather], time: TIME_CHOICES[u.time], diff: u.diff, cage: u.pitch === 1, coop: u.coop } };
  }

  // ---- the other player left ------------------------------------------------------------------
  function updLeft(k) {
    if (k.ok || k.back || u.now - u.leftAt > LEFT_TIME) { blip(false); return 'title'; }
    return null;
  }

  // ---- another build on the other computer: until a key, then the ONLINE menu ------------------
  function updVersion(k) {
    if (k.ok || k.back) { blip(false); go('menu'); }
    return null;
  }

  function take(t) { return net.take(t); }

  // ---- api ----------------------------------------------------------------------------------
  function open(diff, weather) {
    net.leave();
    u.diff = Number.isInteger(diff) && diff >= 0 && diff < T.LEVELS.length ? diff : T.DEFAULT_LEVEL;
    const wd = Math.max(0, WX_CHOICES.indexOf(typeof weather === 'string' ? weather.toUpperCase() : 'RANDOM'));
    if (wd !== u.wxDef) { u.wxDef = wd; u.weather = wd; }
    u.picks[0] = -1; u.picks[1] = -1; u.vs = null; u.msg = ''; u.coop = false;
    u.sel = 0;
    go('menu');
  }

  // The other player left, or the connection was lost (from any lobby screen, or a match).
  function left(lost) {
    u.lost = !!lost;
    u.leftAt = now();
    net.leave();
    go('left');
  }

  // The other computer runs another build (v: its protocol, 0 none): say so, leave the room.
  function version(v) {
    u.peerV = Number.isInteger(v) && v >= 0 ? v : 0;
    u.myV = net.protocol;
    net.leave();
    go('version');
    blip(false);
  }

  const UPD = { menu: updMenu, host: updHost, join: updJoin, mode: updMode, pick: updPick, wait: updWait, vs: updVs, left: updLeft, version: updVersion };

  function update() {
    u.now = now();
    const k = keys();
    // another build on the other computer (net.js found it), or a host's guest that has said
    // nothing (no 'hi') for HI_WAIT s since it joined: an older build
    if (net.status === 'version') { version(net.peerV); return null; }
    const inLobby = u.screen === 'mode' || u.screen === 'pick' || u.screen === 'wait' || u.screen === 'vs';
    if (inLobby && !u.guest && net.status === 'paired' && net.peerV < 0 && u.now - u.pairedAt > HI_WAIT) { version(0); return null; }
    // the other player went (or the server did) while paired: OPPONENT LEFT
    if (inLobby && (net.peerLeft || net.status === 'closed' || net.status === 'idle')) {
      left(!net.peerLeft);
      return null;
    }
    const fn = UPD[u.screen];
    return fn ? fn(k) || null : null;
  }

  function draw(r, clock) {
    u.now = now();
    drawOnline(r, u, clock);
  }

  return {
    open, update, draw, left, version,
    get screen() { return u.screen; },
    get ui() { return u; },
    get edits() { return u.edits; },
  };
}
