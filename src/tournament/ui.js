// TOURNAMENT UI (docs/specs/phase3-1-tournament.md section 4; the NATIONS CUP,
// docs/specs/phase8-3-countries.md): every tournament screen, its navigation and the hand-off
// to main.js. Drawing is in screens.js, the rules in logic.js.
//
// Two cups (logic CUPS): the SUMMER CUP with the 16 clubs and the NATIONS CUP with the 16
// countries, each saved under its own key. TOURNAMENT opens on the choice of cup ('cups': each
// with its saved cup in a line); ENTER opens that cup's hub (its own CONTINUE / NEW CUP), whose
// BACK returns to the choice. The cup counts its teams 0..15 (picks, the cup's ids); the team id
// is u.base + that (0 for the clubs, 16 for the countries), passed to the logic as `base`.
//
//   createTournamentUi({ input, sfx, storage }) -> {
//     open(diff)        enter the choice of cup (loads both cups and the TEAMS edits); diff 0..4
//                       is the title's DIFFICULTY row, used by NEW CUP
//     update()          once per frame on SCREEN.TOURNAMENT -> null | 'title' | { match: x }
//                       x = logic.matchFor(...) (spec, mode '1p' | '2p' | 'coop', p2, p1Side,
//                       swap, ko, round, fi); the cup is saved with `live` set before it returns
//     draw(r, clock)    once per frame on SCREEN.TOURNAMENT
//     matchDone(m)      the played match is over (matchOver: full time with no shoot-out to
//                       come, or the shoot-out played): its result goes in (a played shoot-out
//                       verbatim) and the cup is saved, once. -> new achievement ids
//     abandoned(m)      SIM TO FULL TIME, or the page closing: the rest simulated from where the
//                       match is (a shoot-out under way or to come: simulated), saved. -> ids
//     afterMatch()      the result panel's OK: the next human match of the round, or the rest of
//                       the round simulated and its results shown
//     state             the cup chosen (or null)
//     screen            'cups' | 'hub' | 'players' | 'pick' | 'cup' | 'prematch' | 'champion' |
//                       'match'
//     ui                the UI context (cursors, pages, messages, confirm) for drawing and tests
//   }
//
// Creating the object does nothing (no storage access). Navigation: UP/DOWN/LEFT/RIGHT/OK/BACK
// only. On the cup screen LEFT/RIGHT switch GROUPS / FIXTURES / BRACKET, UP/DOWN pick the round
// shown on FIXTURES, ENTER does the round's action (PLAY, SIMULATE ROUND, NEXT ROUND,
// CHAMPIONS) and BACK returns to the hub (the cup stays saved). NEW CUP over a saved cup asks
// NO / YES (NO selected). Long actions (simulating a round, recovering a match the page closed
// on) draw one 'PLAYING THE ROUND...' frame first and run on the next.

import { UI } from '../input.js';
import { C } from '../palette.js';
import * as Teams from '../teams/teams.js';
import * as Records from '../records.js';
import * as L from './logic.js';
import { drawTournament, PAGES, PLAYER_ROWS } from './screens.js';

const MSG_TIME = 2.5;
export { PAGES, PLAYER_ROWS };

function now() { return typeof performance !== 'undefined' ? performance.now() / 1000 : 0; }
function rnd(n) { return Math.floor(Math.random() * n); }

export function createTournamentUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;

  const u = {
    screen: 'cups', cup: null, edits: null, diff: Teams.DEFAULT_LEVEL,
    cups: [null, null], cupSel: 0,               // both saved cups; the choice's cursor
    which: 0, base: 0, name: L.CUPS[0].name,     // the cup chosen: CUPS index, team id base
    hubItems: [], hubSel: 0,
    players: 0,                                  // PLAYER_ROWS index (kept this session)
    kind: '1p', role: 0, picks: [-1, -1], league: 0, row: 0,
    last: [0, 9],                                // the pick cursors (this session; the cup's
    lasts: [[0, 9], [0, 9]],                     // own pair, the cup's ids)
    page: 0, shown: 0, after: false,             // cup screen: PAGES index, round on FIXTURES,
                                                 // a round just completed (its results shown)
    pre: null,                                   // the prematch: logic.matchFor(...)
    live: null,                                  // the match being played (logic.matchFor)
    doneRound: -1,                               // the round its commit completed, or -1
    confirm: null, pending: null,
    msg: '', msgTint: 0, msgUntil: 0, msgSticky: false, now: 0,
  };

  // ---- helpers ------------------------------------------------------------------------------
  function blip(hi) { if (sfx) sfx.blip(!!hi); }
  function say(text, tint) { u.msg = text; u.msgTint = tint === undefined ? C.YELLOW : tint; u.msgUntil = now() + MSG_TIME; }
  function bad(text) { say(text, C.SALMON); blip(false); }
  function keepMsg() { u.msgSticky = true; }
  function save() {
    if (!u.cup) return false;
    u.cups[u.which] = u.cup;
    const ok = L.storeCup(storage, u.cup, L.CUPS[u.which].key);
    if (!ok) { say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON); keepMsg(); }
    return ok;
  }
  function ask(lines, yes) { u.confirm = { lines, yes, sel: 0 }; blip(false); }
  function busy(text, fn) { u.pending = { text, fn, drawn: false }; }
  function go(screen) {
    u.screen = screen;
    if (u.msgSticky) u.msgSticky = false;
    else u.msg = '';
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

  // TOURNAMENT WINNERS once a human team has won the final of either cup (idempotent). -> new ids
  function award() {
    const c = u.cup;
    if (!c || L.champion(c) < 0 || L.humanOf(c, L.champion(c)) < 0) return [];
    try {
      const rec = Records.loadRecords(storage);
      const res = Records.recordTournament(rec, { won: true });
      if (res.newAchievements.length) Records.storeRecords(storage, rec);
      return res.newAchievements;
    } catch (e) { return []; }
  }

  // ---- the choice of cup ---------------------------------------------------------------------
  // rows: the cups (CUPS order), then BACK
  function toCups() { u.cupSel = u.which; go('cups'); }
  function updCups(k) {
    u.cupSel = step(u.cupSel, L.CUPS.length + 1, k);
    if (k.back) { blip(false); return 'title'; }
    if (!k.ok) return null;
    blip(true);
    if (u.cupSel >= L.CUPS.length) return 'title';
    choose(u.cupSel);
    u.hubSel = 0;
    toHub();
    return null;
  }
  function choose(k) {
    u.which = k;
    u.base = L.CUPS[k].base;
    u.name = L.CUPS[k].name;
    u.cup = u.cups[k];
    u.last = u.lasts[k];
  }

  // ---- hub ----------------------------------------------------------------------------------
  function buildHub() {
    const items = [];
    if (u.cup) items.push({ id: 'continue', t: 'CONTINUE' });
    items.push({ id: 'new', t: 'NEW CUP' }, { id: 'back', t: 'BACK' });
    u.hubItems = items;
    if (u.hubSel >= items.length) u.hubSel = 0;
  }
  function toHub() { buildHub(); go('hub'); }
  function updHub(k) {
    u.hubSel = step(u.hubSel, u.hubItems.length, k);
    if (k.back) { blip(false); toCups(); return null; }
    if (!k.ok) return null;
    blip(true);
    const id = u.hubItems[u.hubSel].id;
    if (id === 'back') { toCups(); return null; }
    if (id === 'new') {
      if (u.cup) ask(['START A NEW CUP?', 'THE SAVED CUP WILL BE LOST.'], toPlayers);
      else toPlayers();
    } else if (id === 'continue') {
      if (u.cup.live >= 0) {
        busy('PLAYING THE MATCH...', () => {
          L.recoverLive(u.cup, u.edits, u.base);
          const ok = save();
          award();
          toCup(1);
          if (ok) say('MATCH ABANDONED - RESULT SIMULATED', C.ORANGE);
        });
      } else toCup(u.cup.round >= L.ROUNDS ? 2 : 1);
    }
    return null;
  }

  // ---- setup: players, then the team pick(s) (the cup's ids: two pages of 8) -------------------
  function toPlayers() { go('players'); }
  function updPlayers(k) {
    u.players = step(u.players, PLAYER_ROWS.length, k);
    if (k.back) { blip(false); toHub(); return null; }
    if (!k.ok) return null;
    blip(true);
    u.kind = PLAYER_ROWS[u.players].kind;
    u.picks[0] = -1; u.picks[1] = -1;
    toPick(0);
    return null;
  }
  function toPick(role) {
    u.role = role;
    const id = u.last[role];
    u.league = id >> 3;
    u.row = id & 7;
    go('pick');
  }
  function updPick(k) {
    if (k.left || k.right) { u.league ^= 1; blip(false); }
    u.row = step(u.row, 8, k);
    if (k.back) {
      blip(false);
      if (u.role === 1) toPick(0); else toPlayers();
      return null;
    }
    if (!k.ok) return null;
    const id = u.league * 8 + u.row;
    if (u.role === 1 && id === u.picks[0]) { bad(u.base ? 'P1 HAS THAT COUNTRY - PICK ANOTHER' : 'P1 HAS THAT CLUB - PICK ANOTHER'); return null; }
    blip(true);
    u.last[u.role] = id;
    u.picks[u.role] = id;
    if (u.kind === 'vs' && u.role === 0) { toPick(1); return null; }
    createCup();
    return null;
  }
  function createCup() {
    const seed = ((Date.now() & 0x7fffffff) ^ rnd(0x7fffffff)) | 0 || 1;
    const cup = L.newCup({ seed, kind: u.kind, clubs: [u.picks[0], u.kind === 'vs' ? u.picks[1] : -1], diff: u.diff });
    if (!cup) { bad('COULD NOT START THE CUP'); return; }
    u.cup = cup;
    const ok = save();                           // (u.cups too)
    u.hubSel = 0;
    toCup(0);
    // said on the cup screen itself (a save error, sticky, stays instead)
    if (ok) say('THE DRAW IS MADE', C.G5);
  }

  // ---- the cup: GROUPS / FIXTURES / BRACKET --------------------------------------------------
  function toCup(page) {
    u.page = page;
    u.after = false;
    u.shown = Math.min(u.cup.round, L.ROUNDS - 1);
    go('cup');
  }
  // The round's action, as the footer says it: 'play' | 'sim' | 'next' | 'champion'.
  function action() {
    const c = u.cup;
    if (u.after) return c.round >= L.ROUNDS ? 'champion' : 'next';
    if (c.round >= L.ROUNDS) return 'champion';
    return L.nextHuman(c) >= 0 ? 'play' : 'sim';
  }
  function simRound() {
    busy('PLAYING THE ROUND...', () => {
      const done = u.cup.round;
      if (L.completeRound(u.cup, u.edits, null, u.base)) {
        save();
        award();
        u.after = true;
        u.shown = done;
        u.page = 1;
      }
    });
  }
  function updCup(k) {
    const c = u.cup;
    if (k.left || k.right) { u.page = (u.page + (k.left ? PAGES.length - 1 : 1)) % PAGES.length; blip(false); }
    if (u.page === 1 && (k.up || k.down)) {
      const last = Math.min(c.round, L.ROUNDS - 1);
      u.shown = Math.max(0, Math.min(last, u.shown + (k.up ? -1 : 1)));
      blip(false);
    }
    if (k.back) { blip(false); toHub(); return null; }
    if (!k.ok) return null;
    blip(true);
    const a = action();
    if (a === 'champion') { go('champion'); return null; }
    if (a === 'next') { u.after = false; u.shown = c.round; u.page = 1; return null; }
    if (a === 'sim') { simRound(); return null; }
    const fi = L.nextHuman(c), x = L.matchFor(c, u.edits, fi, u.base);
    if (!x) { bad('NO MATCH TO PLAY'); return null; }
    u.pre = x;
    go('prematch');
    return null;
  }

  // ---- prematch -------------------------------------------------------------------------------
  function updPrematch(k) {
    if (k.back) { blip(false); u.pre = null; go('cup'); return null; }
    if (!k.ok) return null;
    const c = u.cup, x = u.pre;
    if (!L.kickOff(c, x.fi)) { bad('NO MATCH TO PLAY'); go('cup'); return null; }
    save();
    blip(true);
    u.live = x;
    u.pre = null;
    go('match');
    return { match: x };
  }

  // ---- the match's result --------------------------------------------------------------------
  function commit(m, abandon) {
    const c = u.cup;
    if (!c || c.live < 0 || !u.live) return [];
    const r0 = c.round;
    L.commitPlayed(c, u.edits, m, abandon, u.base);
    u.doneRound = c.round > r0 ? r0 : -1;
    u.live = null;
    save();
    return award();
  }
  function matchDone(m) { return commit(m, false); }
  function abandoned(m) { return commit(m, true); }
  // Back from the result panel (or SIM TO FULL TIME): the next human match of this round, or
  // the rest of the round simulated and its results on FIXTURES.
  function afterMatch() {
    const c = u.cup;
    toCup(1);
    if (!c) return;
    if (u.doneRound >= 0) {
      // the round completed at the commit (nothing left to simulate): show its results
      u.after = true;
      u.shown = u.doneRound;
      u.doneRound = -1;
    } else if (L.nextHuman(c) < 0 && c.round < L.ROUNDS) simRound();
  }

  // ---- champion -------------------------------------------------------------------------------
  function updChampion(k) {
    if (k.ok || k.back) { blip(k.ok); toHub(); }
    return null;
  }

  // ---- confirm --------------------------------------------------------------------------------
  function updConfirm(k) {
    const c = u.confirm;
    if (k.up || k.down || k.left || k.right) { c.sel ^= 1; blip(false); }
    if (k.back) { u.confirm = null; blip(false); return; }
    if (k.ok) {
      u.confirm = null;
      if (c.sel === 1) { blip(true); c.yes(); } else blip(false);
    }
  }

  // ---- api ------------------------------------------------------------------------------------
  function open(diff) {
    u.diff = Number.isInteger(diff) && diff >= 0 && diff < Teams.LEVELS.length ? diff : Teams.DEFAULT_LEVEL;
    u.edits = Teams.loadEdits(storage);
    for (let k = 0; k < L.CUPS.length; k++) u.cups[k] = L.loadCup(storage, L.CUPS[k].key);
    choose(u.which);
    u.confirm = null; u.pending = null; u.pre = null; u.live = null;
    u.msg = ''; u.msgSticky = false;
    u.hubSel = 0;
    toCups();
  }

  const UPD = { cups: updCups, hub: updHub, players: updPlayers, pick: updPick, cup: updCup, prematch: updPrematch, champion: updChampion };

  function update() {
    u.now = now();
    if (u.pending) {
      if (u.pending.drawn) { const fn = u.pending.fn; u.pending = null; fn(); }
      return null;
    }
    if (!u.edits) return 'title';
    const k = keys();
    if (u.confirm) { updConfirm(k); return null; }
    if ((u.screen === 'cup' || u.screen === 'prematch' || u.screen === 'champion') && !u.cup) { toHub(); return null; }
    const fn = UPD[u.screen];
    return fn ? fn(k) || null : null;
  }

  function draw(r, clock) {
    u.now = now();
    drawTournament(r, u, clock);
    if (u.pending) u.pending.drawn = true;
  }

  return {
    open, update, draw, matchDone, abandoned, afterMatch,
    get state() { return u.cup; },
    get screen() { return u.screen; },
    get ui() { return u; },
    get edits() { return u.edits; },
  };
}
