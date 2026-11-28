// Club teams UI (teams spec section 4): the team pickers for 1 PLAYER / 2 PLAYERS, the
// match-up screen, the TEAMS menu, the squad screen and the name entry.
//
//   createTeamsUi({ input, sfx, storage, target }) -> {
//     open(kind, diff)  kind '1p' | '2p' | 'teams'; diff 0..4 (the title's difficulty row,
//                       T.LEVELS; anything else -> T.DEFAULT_LEVEL).
//                       Loads the edits (defaults when missing or corrupt).
//     update()          once per frame on SCREEN.TEAMS -> null | 'title' |
//                       { match: { home, away, humans: [bool, bool] } }  (kick-off; main.js
//                       builds the matchSpec with its own seed)
//     draw(r, clock)    once per frame on SCREEN.TEAMS, after scene.draw(match, 1)
//     screen            'pick' | 'vs' | 'squad' | 'name'
//     ui                the UI context (cursors, messages, confirm) for drawing and tests
//     edits             the current edits (src/teams/teams.js format)
//   }
//
// Creating the object does nothing (no storage access); open() loads. Every change is saved
// at once (storeEdits). Navigation: UP/DOWN/LEFT/RIGHT/OK/BACK only; BACK goes back one step
// (first pick -> title). RESET TEAM and a keeper/outfield swap open a NO / YES confirm with
// NO selected (BACK = NO). The cursor on each pick starts on the club last picked for that
// role in this session. Drawing is in screens.js.
//
// Text entry: main.js keeps input.textMode on exactly while screen === 'name'. input.js
// types letters, space, ' and - only; `target` (window) is used for one extra keydown
// listener that adds the digits, '&' and '.' a club name may hold, while a club name is
// being typed.

import { UI } from '../input.js';
import { C } from '../palette.js';
import { overall, slotOverall, SLOT_POS } from '../career/model.js';
import { dispName } from '../career/flow.js';
import * as T from './teams.js';
import { drawTeams } from './screens.js';

const MSG_TIME = 2.5;
const NAME_MAX = { club: 16, code: 3, player: 9 };
const NAME_CHARS = { club: /^[A-Z0-9 &.-]$/, code: /^[A-Z]$/, player: /^[A-Z '-]$/ };
const EXTRA_CHARS = /^[0-9&.]$/;
// Rows under the squad list, in order.
export const SQUAD_OPTS = ['tactic', 'auto', 'rename', 'code', 'player', 'reset'];

function now() { return typeof performance !== 'undefined' ? performance.now() / 1000 : 0; }
function clone(x) { return JSON.parse(JSON.stringify(x)); }

export function createTeamsUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;

  const u = {
    screen: 'pick', kind: '1p', diff: T.DEFAULT_LEVEL, edits: null,
    role: 0, picks: [-1, -1], league: 0, row: 0,
    last: { p1: 0, opp: 1, p2: 1, teams: 0 },     // cursor memory per role (this session)
    vs: null,                                    // { spec, clubs: [club, club] } on 'vs'
    club: -1, squadBack: 'pick', squadRows: [], sel: 0, mark: -1, renaming: false,
    name: null,                                  // { kind, id, idx, text, why } on 'name'
    confirm: null,
    msg: '', msgTint: 0, msgUntil: 0, msgSticky: false, now: 0,
  };

  // ---- helpers ------------------------------------------------------------------------------
  function blip(hi) { if (sfx) sfx.blip(!!hi); }
  function say(text, tint) { u.msg = text; u.msgTint = tint === undefined ? C.YELLOW : tint; u.msgUntil = now() + MSG_TIME; }
  function bad(text) { say(text, C.SALMON); blip(false); }
  function good(text) { say(text, C.G5); }
  function keepMsg() { u.msgSticky = true; }
  function save() {
    const ok = T.storeEdits(storage, u.edits);
    if (!ok) { say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON); keepMsg(); }
    return ok;
  }
  function ask(lines, yes) { u.confirm = { lines, yes, sel: 0 }; blip(false); }
  function go(screen) {
    u.screen = screen;
    if (u.msgSticky) u.msgSticky = false;
    else u.msg = '';
    if (screen === 'name') input.takeChars();
  }
  function keys() {
    return {
      up: input.take(UI.UP), down: input.take(UI.DOWN), left: input.take(UI.LEFT),
      right: input.take(UI.RIGHT), ok: input.take(UI.OK), back: input.take(UI.BACK),
    };
  }
  function step(sel, n, k) {
    if (n <= 0) return 0;
    if (k.up) { blip(false); return (sel + n - 1) % n; }
    if (k.down) { blip(false); return (sel + 1) % n; }
    return sel;
  }

  // Digits, '&' and '.' for a club name (input.js text mode drops them).
  if (opts.target && opts.target.addEventListener) {
    opts.target.addEventListener('keydown', (e) => {
      if (!input.textMode || u.screen !== 'name' || !u.name || u.name.kind !== 'club') return;
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      if (typeof e.key === 'string' && EXTRA_CHARS.test(e.key)) input.chars += e.key;
    });
  }

  // ---- pick ---------------------------------------------------------------------------------
  function roleKey() {
    if (u.kind === 'teams') return 'teams';
    if (u.role === 0) return 'p1';
    return u.kind === '1p' ? 'opp' : 'p2';
  }
  function toPick(role) {
    u.role = role;
    const id = u.last[roleKey()];
    u.league = id >> 3;
    u.row = id & 7;
    go('pick');
  }
  function pickedId() { return u.league * 8 + u.row; }
  function updPick(k) {
    if (k.left || k.right) { u.league ^= 1; blip(false); }
    u.row = step(u.row, 8, k);
    if (k.back) {
      blip(false);
      if (u.kind !== 'teams' && u.role === 1) { toPick(0); return null; }
      return 'title';
    }
    if (!k.ok) return null;
    blip(true);
    const id = pickedId();
    u.last[roleKey()] = id;
    if (u.kind === 'teams') { toSquad(id, 'pick'); return null; }
    u.picks[u.role] = id;
    if (u.role === 0) toPick(1);
    else toVs();
    return null;
  }

  // ---- vs -----------------------------------------------------------------------------------
  function humans() { return [true, u.kind === '2p']; }
  function toVs() {
    const h = u.picks[0], a = u.picks[1];
    u.vs = { spec: T.matchSpec(u.edits, h, a, humans(), u.diff, 1), clubs: [T.club(u.edits, h), T.club(u.edits, a)] };
    go('vs');
  }
  function updVs(k) {
    if (k.back) { blip(false); toPick(1); return null; }
    if (k.left) { blip(true); toSquad(u.picks[0], 'vs'); return null; }
    if (k.right && u.kind === '2p') { blip(true); toSquad(u.picks[1], 'vs'); return null; }
    if (!k.ok) return null;
    blip(true);
    return { match: { home: u.picks[0], away: u.picks[1], humans: humans() } };
  }

  // ---- squad --------------------------------------------------------------------------------
  function toSquad(id, back) {
    u.club = id;
    u.squadBack = back;
    u.mark = -1;
    u.renaming = false;
    u.sel = 0;
    buildSquad();
    go('squad');
  }
  function buildSquad() {
    const c = T.club(u.edits, u.club), P = c.players, rows = [];
    for (let s = 0; s < 5; s++) rows.push({ kind: 'p', i: c.lineup[s], slot: s });
    const bench = [];
    for (let i = 0; i < 8; i++) if (c.lineup.indexOf(i) < 0) bench.push(i);
    bench.sort((a, b) => (P[a].pos - P[b].pos) || (overall(P[b]) - overall(P[a])) || (a - b));
    for (const i of bench) rows.push({ kind: 'p', i, slot: -1 });
    for (const o of SQUAD_OPTS) rows.push({ kind: o });
    u.squadRows = rows;
    u.squad = c;
    if (u.sel >= rows.length) u.sel = rows.length - 1;
  }
  // Where each of the two marked players would play after the swap (slot, or -1 = bench):
  // each takes the other's place.
  function swapSlots(lineup, a, b) {
    return [{ i: a, slot: lineup.indexOf(b) }, { i: b, slot: lineup.indexOf(a) }];
  }
  function doSwap(a, b) {
    const c = u.squad, P = c.players, after = swapSlots(c.lineup, a, b);
    const r = T.swap(u.edits, u.club, a, b);
    if (!r.ok) { bad(r.why); buildSquad(); return; }
    buildSquad();
    if (!save()) return;
    const off = after.filter(x => x.slot >= 0 && SLOT_POS[x.slot] !== P[x.i].pos);
    if (off.length) {
      say('LINE-UP CHANGED - ' + (off.length > 1 ? 'BOTH' : dispName(P[off[0].i])) + ' OUT OF POSITION', C.SALMON);
      blip(false);
    } else { good('LINE-UP CHANGED'); blip(true); }
  }
  function updSquad(k) {
    buildSquad();
    const rows = u.squadRows;
    if (u.renaming) {
      // only the player rows while picking whom to rename
      u.sel = step(u.sel, 8, k);
      if (k.back) { blip(false); u.renaming = false; u.sel = rows.length - SQUAD_OPTS.length + SQUAD_OPTS.indexOf('player'); return null; }
      if (k.ok) { blip(true); u.renaming = false; toName('player', rows[u.sel].i); }
      return null;
    }
    u.sel = step(u.sel, rows.length, k);
    const rw = rows[u.sel];
    if (k.back) {
      blip(false);
      if (u.mark >= 0) { u.mark = -1; return null; }
      if (u.squadBack === 'vs') toVs();
      else toPick(0);
      return null;
    }
    const c = u.squad, P = c.players;
    if (rw.kind === 'p') {
      if (!k.ok) return null;
      if (u.mark < 0) { u.mark = rw.i; blip(true); return null; }
      if (u.mark === rw.i) { u.mark = -1; blip(false); return null; }
      const a = u.mark, b = rw.i;
      u.mark = -1;
      // A keeper outfield or an outfielder in goal is asked first (NO selected); an
      // outfielder in goal is the question when both apply.
      let q = null;
      const after = swapSlots(c.lineup, a, b);
      for (const x of after) {
        const p = P[x.i];
        if (x.slot === 0 && p.pos !== 0) q = 'PLAY ' + dispName(p) + ' IN GOAL (OVR ' + slotOverall(p, 0) + ')?';
      }
      for (const x of after) {
        const p = P[x.i];
        if (!q && x.slot > 0 && p.pos === 0) q = 'PLAY ' + dispName(p) + ' OUTFIELD (OVR ' + slotOverall(p, x.slot) + ')?';
      }
      if (q) ask([q, 'HE IS OUT OF POSITION THERE.'], () => doSwap(a, b));
      else doSwap(a, b);
      return null;
    }
    if (rw.kind === 'tactic') {
      if (k.left || k.right || k.ok) {
        const r = T.setTactic(u.edits, u.club, (c.tactic + (k.left ? 2 : 1)) % 3);
        if (r.ok) { save(); blip(false); } else bad(r.why);
      }
      return null;
    }
    if (!k.ok) return null;
    u.mark = -1;
    if (rw.kind === 'auto') {
      const r = T.pickBest(u.edits, u.club);
      if (!r.ok) bad(r.why);
      else if (save()) { good('BEST FIVE PICKED'); blip(true); }
    } else if (rw.kind === 'rename') { blip(true); toName('club', -1); }
    else if (rw.kind === 'code') { blip(true); toName('code', -1); }
    else if (rw.kind === 'player') { blip(true); u.renaming = true; u.sel = 0; }
    else if (rw.kind === 'reset') {
      ask(['RESET ' + c.name + '?', 'NAMES, CODE, LINE-UP AND TACTIC GO BACK.'], () => {
        const r = T.resetClub(u.edits, u.club);
        buildSquad();
        if (!r.ok) bad(r.why);
        else if (save()) good('TEAM RESET');
      });
    }
    return null;
  }

  // ---- name entry ---------------------------------------------------------------------------
  function toName(kind, idx) {
    const c = T.club(u.edits, u.club);
    const text = kind === 'club' ? c.name : kind === 'code' ? c.code : c.players[idx].name;
    u.name = { kind, id: u.club, idx, text, why: '' };
    nameCheck();
    go('name');
  }
  // Why the text would be refused now ('' when the action would accept it): the action's
  // own reason, made specific for the two edge rules it folds into a general one.
  function nameCheck() {
    const n = u.name, t = n.kind === 'code' ? n.text : n.text.trim();
    if (!t.length) { n.why = n.kind === 'code' ? 'THE CODE IS EMPTY' : 'THE NAME IS EMPTY'; return; }
    n.why = apply(clone(u.edits), t).why;
    if (!n.why) return;
    if (n.kind === 'club' && /^[^A-Z0-9]|[^A-Z0-9]$/.test(t)) n.why = 'START AND END WITH A LETTER OR DIGIT';
    else if (n.kind === 'player') n.why = 'SPACES, - AND \' ONLY BETWEEN LETTERS';
  }
  function apply(e, t) {
    const n = u.name;
    if (n.kind === 'club') return T.renameClub(e, n.id, t);
    if (n.kind === 'code') return T.setCode(e, n.id, t);
    return T.renamePlayer(e, n.id, n.idx, t);
  }
  function updName(k) {
    const n = u.name, max = NAME_MAX[n.kind], ok = NAME_CHARS[n.kind];
    const ch = input.takeChars();
    let changed = false;
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (c === '\b') { n.text = n.text.slice(0, -1); changed = true; }
      else if (!ok.test(c) || (c === ' ' && (n.text.length === 0 || n.text.endsWith(' ')))) continue;
      else if (n.text.length >= max) bad(max + ' LETTERS MAX');
      else { n.text += c; changed = true; }
    }
    if (changed) { nameCheck(); if (u.msgTint === C.SALMON && u.msg !== max + ' LETTERS MAX') u.msg = ''; }
    if (k.back) { blip(false); u.name = null; go('squad'); return null; }
    if (!k.ok) return null;
    const t = n.kind === 'code' ? n.text : n.text.trim();
    if (!t.length) { bad(n.why); return null; }
    const r = apply(u.edits, t);
    if (!r.ok) { bad(r.why); return null; }
    blip(true);
    u.name = null;
    buildSquad();
    if (save()) { good(n.kind === 'club' ? 'TEAM RENAMED' : n.kind === 'code' ? 'CODE CHANGED' : 'PLAYER RENAMED'); keepMsg(); }
    go('squad');
    return null;
  }

  // ---- confirm ------------------------------------------------------------------------------
  function updConfirm(k) {
    const c = u.confirm;
    if (k.up || k.down || k.left || k.right) { c.sel ^= 1; blip(false); }
    if (k.back) { u.confirm = null; blip(false); return; }
    if (k.ok) {
      u.confirm = null;
      if (c.sel === 1) { blip(true); c.yes(); } else blip(false);
    }
  }

  // ---- api ----------------------------------------------------------------------------------
  function open(kind, diff) {
    u.kind = kind === '2p' || kind === 'teams' ? kind : '1p';
    u.diff = Number.isInteger(diff) && diff >= 0 && diff < T.LEVELS.length ? diff : T.DEFAULT_LEVEL;
    u.edits = T.loadEdits(storage);
    u.picks[0] = -1; u.picks[1] = -1;
    u.confirm = null; u.name = null; u.vs = null; u.msg = ''; u.msgSticky = false;
    toPick(0);
  }

  const UPD = { pick: updPick, vs: updVs, squad: updSquad, name: updName };

  function update() {
    u.now = now();
    if (!u.edits) return 'title';
    const k = keys();
    if (u.confirm) { updConfirm(k); return null; }
    const fn = UPD[u.screen];
    return fn ? fn(k) || null : null;
  }

  function draw(r, clock) {
    u.now = now();
    drawTeams(r, u, clock);
  }

  return {
    open, update, draw,
    get screen() { return u.screen; },
    get ui() { return u; },
    get edits() { return u.edits; },
  };
}
