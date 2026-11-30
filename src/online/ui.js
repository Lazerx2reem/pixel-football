// ONLINE (EXTRAS -> ONLINE; docs/specs/phase5-reach.md, 5.2): the lobby before an online match.
//
//   createOnlineUi({ input, sfx, net }) -> {
//     open(diff, weather)   the ONLINE menu (HOST / JOIN / BACK); diff: the title's difficulty
//                           (the CPU-run team-mates), weather: the WEATHER setting the match-up
//                           starts on
//     update()              once per frame on SCREEN.ONLINE -> null | 'extras' | 'title' |
//                           { host: { home, away, weather, time, diff, cage } }  (host: kick off)
//                           { guest: <the host's start message> }          (guest: kick off)
//     draw(r, clock)        once per frame on SCREEN.ONLINE
//     left(lost)            show OPPONENT LEFT (or CONNECTION LOST), then the title
//     screen                'menu' | 'host' | 'join' | 'pick' | 'wait' | 'vs' | 'left'
//     ui                    the UI context (drawing, tests); ui.code: the code being typed (JOIN)
//     edits                 the clubs both players pick from (the host's own edits)
//   }
//
// Lobby messages (JSON, passed on by the server):
//   host -> guest  { t: 'hello', edits }            the host's clubs (src/teams/teams.js text)
//                  { t: 'pick', id }                the host's club
//                  { t: 'vs', weather, time, pitch }   the match-up's choices (on every change)
//                  { t: 'start', mid, home, away, diff, seed, weather, time, half, cage }   (main.js;
//                                                   cage true: weather CLEAR, time INDOOR)
//   guest -> host  { t: 'pick', id }                the guest's club
// The host picks first (the guest waits), then the guest, then both see the match-up; only the
// host changes the weather / time / pitch and kicks off. ESC anywhere in the lobby leaves (the other
// player sees OPPONENT LEFT). Drawing is in screens.js (the picks and the match-up are the team
// screens' own: src/teams/screens.js drawPick / drawVs with kind 'online').

import { UI } from '../input.js';
import { C } from '../palette.js';
import * as T from '../teams/teams.js';
import { WX_CHOICES, TIME_CHOICES, PITCH_CHOICES, VS_ROWS, vsStep } from '../teams/screens.js';
import { ROLE } from './net.js';
import { drawOnline } from './screens.js';

export const ONLINE_ROWS = [
  { id: 'host', label: 'HOST A MATCH', help: 'GET A CODE AND GIVE IT TO YOUR FRIEND' },
  { id: 'join', label: 'JOIN A MATCH', help: 'TYPE THE CODE YOUR FRIEND\'S SCREEN SHOWS' },
  { id: 'back', label: 'BACK', help: 'BACK TO EXTRAS' },
];
export const CODE_LEN = 4;
const LEFT_TIME = 4;            // s on OPPONENT LEFT before the title
const MSG_TIME = 2.5;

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
    wait: '', lost: false, leftAt: 0,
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

  // ---- menu ---------------------------------------------------------------------------------
  function updMenu(k) {
    u.sel = step(u.sel, ONLINE_ROWS.length, k);
    if (k.back) { blip(false); return 'extras'; }
    if (!k.ok) return null;
    blip(true);
    const id = ONLINE_ROWS[u.sel].id;
    if (id === 'back') return 'extras';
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
      net.send({ t: 'hello', edits: T.encodeEdits(u.edits), diff: u.diff });
      toPick(0);
    }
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
      u.wait = 'host'; go('wait');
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
    if (k.left || k.right) { u.league ^= 1; blip(false); }
    u.row = step(u.row, 8, k);
    if (k.back) { blip(false); leave(); return null; }
    if (!k.ok) return null;
    blip(true);
    const id = u.league * 8 + u.row;
    u.last[u.role] = id;
    u.picks[u.role] = id;
    net.send({ t: 'pick', id });
    if (u.role === 0) { u.wait = 'guest'; go('wait'); }
    else toVs();
    return null;
  }

  // ---- waiting for the other player ------------------------------------------------------------
  function updWait(k) {
    if (k.back) { blip(false); leave(); return null; }
    if (u.guest) {
      const h = take('hello');
      if (h) {
        const e = typeof h.edits === 'string' ? T.decodeEdits(h.edits) : null;
        u.edits = e || T.defaultEdits();
        u.diff = Number.isInteger(h.diff) && h.diff >= 0 && h.diff < T.LEVELS.length ? h.diff : T.DEFAULT_LEVEL;
      }
      const p = take('pick');
      if (p && u.edits && validId(p.id)) { u.picks[0] = p.id; u.wait = ''; blip(true); toPick(1); }
    } else {
      const p = take('pick');
      if (p && validId(p.id)) { u.picks[1] = p.id; blip(true); toVs(); sendVs(); }
    }
    return null;
  }
  function validId(id) { return Number.isInteger(id) && id >= 0 && id < 16; }

  // ---- match-up -----------------------------------------------------------------------------
  function toVs() {
    const h = u.picks[0], a = u.picks[1];
    u.vs = { spec: T.matchSpec(u.edits, h, a, [true, true], u.diff, 1), clubs: [T.club(u.edits, h), T.club(u.edits, a)] };
    u.vsRow = 0;
    go('vs');
  }
  function sendVs() { net.send({ t: 'vs', weather: WX_CHOICES[u.weather], time: TIME_CHOICES[u.time], pitch: PITCH_CHOICES[u.pitch] }); }
  function updVs(k) {
    if (k.back) { blip(false); leave(); return null; }
    if (u.guest) {
      for (let m = take('vs'); m; m = take('vs')) {
        const w = WX_CHOICES.indexOf(m.weather), t = TIME_CHOICES.indexOf(m.time), p = PITCH_CHOICES.indexOf(m.pitch);
        if (w >= 0) u.weather = w;
        if (t >= 0) u.time = t;
        u.pitch = p >= 0 ? p : 0;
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
    return { host: { home: u.picks[0], away: u.picks[1], weather: WX_CHOICES[u.weather], time: TIME_CHOICES[u.time], diff: u.diff, cage: u.pitch === 1 } };
  }

  // ---- the other player left ------------------------------------------------------------------
  function updLeft(k) {
    if (k.ok || k.back || u.now - u.leftAt > LEFT_TIME) { blip(false); return 'title'; }
    return null;
  }

  function take(t) { return net.take(t); }

  // ---- api ----------------------------------------------------------------------------------
  function open(diff, weather) {
    net.leave();
    u.diff = Number.isInteger(diff) && diff >= 0 && diff < T.LEVELS.length ? diff : T.DEFAULT_LEVEL;
    const wd = Math.max(0, WX_CHOICES.indexOf(typeof weather === 'string' ? weather.toUpperCase() : 'RANDOM'));
    if (wd !== u.wxDef) { u.wxDef = wd; u.weather = wd; }
    u.picks[0] = -1; u.picks[1] = -1; u.vs = null; u.msg = '';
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

  const UPD = { menu: updMenu, host: updHost, join: updJoin, pick: updPick, wait: updWait, vs: updVs, left: updLeft };

  function update() {
    u.now = now();
    const k = keys();
    // the other player went (or the server did) while paired: OPPONENT LEFT
    const inLobby = u.screen === 'pick' || u.screen === 'wait' || u.screen === 'vs';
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
    open, update, draw, left,
    get screen() { return u.screen; },
    get ui() { return u; },
    get edits() { return u.edits; },
  };
}
