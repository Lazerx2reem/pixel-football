// Career UI (spec 6): every career screen, its navigation and the hand-off to main.js.
//
//   createCareerUi({ input, sfx, storage, story, paint }) -> {
//     open()            enter the career root (loads the save; call when CAREER is chosen)
//     update()          once per frame on SCREEN.CAREER -> null | 'title' | { match: spec }
//     draw(r, clock)    once per frame on SCREEN.CAREER, after scene.draw(match, 1)
//     matchDone(m)      the played match is over (matchOver: full time with no shoot-out to
//                       come, or the shoot-out played): playRound + save (once; main.js calls
//                       it on the first such frame, before the result panel). A played
//                       shoot-out (m.pensDone) goes in as opts.pens.
//     abandoned(m)      SIM TO FULL TIME, or the page closing mid-match: playRound with the
//                       rest simulated from the current minute + save (once). In or before a
//                       shoot-out (90 minutes played): the shoot-out is simulated instead.
//     afterMatch()      the result panel's OK: re-arm the report's OK guard (navigation only)
//     state             the career state (or null)
//     screen            a stable string per screen ('root', 'hub', 'report', ...)
//   }
//
// story: the story API (story.js's exports) a test may pass in place of the real one. paint(specs):
// main.js paints a scene's kit specs on the player sheets (none: a scene keeps the sheets as they are).
//
// Creating the object does nothing (no storage access); open() loads. All UI-only state
// (cursors, pages, marks, messages) lives here, never in the career state: the save
// validator rejects extra fields. Drawing is in screens.js.
//
// Navigation uses UP/DOWN/LEFT/RIGHT/OK/BACK only. BACK: wizard step -> previous step,
// first step -> root, root -> title, hub -> SAVE AND EXIT, read-only screens return.
// After entering the report, the hub (from a report) or the pre-match screen, OK is
// ignored for 0.5 s. QUICK SIM, BUY, ACCEPT BID, SELL NOW, accepting an offer and NEW
// CAREER over a save open a NO / YES confirm with NO selected (BACK = NO). Long actions
// (a round, recovering an abandoned match) draw one 'PLAYING THE ROUND...' frame and run
// on the next frame.
//
// The story (docs/specs/career-story.md, career-rival-awards.md; story_ui.js has its screens: phone,
// msg, page, scene, night): the scenes, front pages and awards night waiting are shown by playBeats before the hub, the review or the
// summary (after the report, a new career, a new season, a loaded save), and the scene before a
// match between KICK OFF and the match.

import { UI } from '../input.js';
import { C } from '../palette.js';
import { CLUBS, FIRST_NAMES, SURNAMES } from './data.js';
import { overall, slotOverall, SLOT_POS, TACTICS_ENABLED } from './model.js';
import * as F from './flow.js';
import { load, store, UNSEEN_KEY } from './save.js';
import * as STORY from './story.js';
import { createStoryUi } from './story_ui.js';
import { drawScreen, TABS, transferCheck, tiredCount } from './screens.js';
import { ST } from '../sim/defs.js';
import { skipPens } from '../sim/pens.js';

const GUARD = 0.5;              // seconds OK is ignored after entering report / hub / pre-match
const MSG_TIME = 2.5;
const ATTRS = ['pac', 'sho', 'pas', 'def'];
const NAME_MAX = 9;

function now() { return typeof performance !== 'undefined' ? performance.now() / 1000 : 0; }
function rnd(n) { return Math.floor(Math.random() * n); }
function clone(x) { return JSON.parse(JSON.stringify(x)); }

export function createCareerUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;

  const u = {
    S: opts.story || STORY, unread: 0,
    offerStr: null,
    screen: 'root', state: null, saved: null,
    sel: { root: 0, hub: 0, squad: 0, pro: 0, offers: 0, ren: 0, acad: 0 },
    renCol: 0, renDone: [], promoted: -1,       // season review: RENEW / RELEASE column, decisions shown
    rootItems: [], hubItems: [], squadRows: [],
    wiz: null, page: 0, reviewPages: [],
    mark: -1, cardPid: -1, cardBack: 'hub', squadBack: 'hub',
    tab: 0, tSel: -1, tPer: 10, tList: [],     // tSel -1: the cursor is on the tab bar
    preview: null, previewState: null, liveSpec: null, legacy: null,
    confirm: null, pending: null,
    msg: '', msgTint: 0, msgUntil: 0, msgSticky: false, saveFailed: false,
    guardUntil: 0, guardScreen: '', guardArm: false, now: 0,
  };

  // ---- helpers ------------------------------------------------------------------------------
  function blip(hi) { if (sfx) sfx.blip(!!hi); }
  function say(text, tint) { u.msg = text; u.msgTint = tint === undefined ? C.YELLOW : tint; u.msgUntil = now() + MSG_TIME; }
  function bad(text) { say(text, C.SALMON); blip(false); }
  function good(text) { say(text, C.G5); }
  // A message that survives the next screen change (shown on arrival).
  function keepMsg() { u.msgSticky = true; }
  function save() {
    if (!u.state) return false;
    const okk = store(storage, u.state);
    u.saveFailed = !okk;
    if (!okk) { say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON); keepMsg(); }
    return okk;
  }
  // A committed match whose report has not been shown yet (the page closed mid-match or on
  // the result panel): CONTINUE opens that report first. Kept beside the save (UNSEEN_KEY,
  // save.js), outside the validated state; losing it only skips the report.
  function setUnseen(on) {
    try { if (storage) { if (on) storage.setItem(UNSEEN_KEY, '1'); else storage.removeItem(UNSEEN_KEY); } } catch (e) { /* storage blocked */ }
  }
  function isUnseen() {
    try { return !!storage && storage.getItem(UNSEEN_KEY) === '1'; } catch (e) { return false; }
  }
  // OK guard for the screen entered next (report, hub from a report, pre-match).
  function guard() { u.guardUntil = now() + GUARD; u.guardArm = true; }
  function ask(lines, yes) { u.confirm = { lines, yes, sel: 0 }; blip(false); }
  function busy(text, fn) { u.pending = { text, fn, drawn: false }; }
  // Footer messages belong to the screen they were said on, unless kept for the arrival.
  function go(screen) {
    u.screen = screen;
    u.guardScreen = u.guardArm ? screen : '';
    u.guardArm = false;
    if (u.msgSticky) u.msgSticky = false;
    else u.msg = '';
    if (screen === 'wiz-name') input.takeChars();
  }

  function keys() {
    const k = {
      up: input.take(UI.UP), down: input.take(UI.DOWN), left: input.take(UI.LEFT),
      right: input.take(UI.RIGHT), ok: input.take(UI.OK), back: input.take(UI.BACK),
    };
    if (k.ok && u.screen === u.guardScreen && u.now < u.guardUntil) k.ok = false;
    return k;
  }
  function step(sel, n, k) {
    if (n <= 0) return 0;
    if (k.up) { blip(false); return (sel + n - 1) % n; }
    if (k.down) { blip(false); return (sel + 1) % n; }
    return sel;
  }

  // ---- root ---------------------------------------------------------------------------------
  function open() {
    u.saved = load(storage);
    u.state = null;
    u.confirm = null; u.pending = null; u.msg = '';
    buildRoot();
    u.sel.root = 0;
    go('root');
  }
  function buildRoot() {
    const items = [];
    if (u.saved) items.push(u.saved.phase === 'done' ? { id: 'summary', t: 'VIEW SUMMARY' } : { id: 'continue', t: 'CONTINUE' });
    items.push({ id: 'new', t: 'NEW CAREER' }, { id: 'back', t: 'BACK' });
    u.rootItems = items;
  }
  function updRoot(k) {
    u.sel.root = step(u.sel.root, u.rootItems.length, k);
    if (k.back) { blip(false); return 'title'; }
    if (!k.ok) return null;
    blip(true);
    const id = u.rootItems[u.sel.root].id;
    if (id === 'back') return 'title';
    if (id === 'new') {
      if (u.saved) ask(['START A NEW CAREER?', 'THE SAVED CAREER WILL BE LOST.'], startWizard);
      else startWizard();
    } else if (id === 'continue') {
      u.state = u.saved;
      if (u.state.live === 1) {
        busy('PLAYING THE ROUND...', () => {
          F.recoverLive(u.state);
          save();
          setUnseen(false);
          toReport();
        });
      } else if (isUnseen() && u.state.report) {
        setUnseen(false);
        toReport();
      } else enterState();
    } else if (id === 'summary') {
      u.state = u.saved;
      enterState();
    }
    return null;
  }
  // Where a loaded or advanced state belongs, after the story's waiting scenes, front pages and awards night.
  function enterState() { story.playBeats(land); }
  function land() {
    const s = u.state;
    if (s.phase === 'review') toReview();
    else if (s.phase === 'done') toSummary();
    else toHub(false);
  }

  // ---- wizard -------------------------------------------------------------------------------
  function startWizard() {
    const seed = ((Date.now() & 0x7fffffff) ^ rnd(0x7fffffff)) | 0 || 1;
    u.wiz = {
      seed, mode: 'manager', diff: 1, club: 0, pos: 2, look: rnd(8),
      first: FIRST_NAMES[rnd(FIRST_NAMES.length)], name: SURNAMES[rnd(SURNAMES.length)],
      nameRow: 0, confirmRow: 0, step: 0, steps: ['wiz-type', 'wiz-diff'], preview: null,
      proClubs: CLUBS.filter(c => c.stars <= 2).map(c => c.id),
    };
    setSteps();
    go('wiz-type');
  }
  function setSteps() {
    const w = u.wiz;
    w.steps = w.mode === 'manager'
      ? ['wiz-type', 'wiz-diff', 'wiz-club', 'wiz-confirm']
      : ['wiz-type', 'wiz-diff', 'wiz-pos', 'wiz-look', 'wiz-name', 'wiz-proclub', 'wiz-confirm'];
  }
  function wizNext() {
    const w = u.wiz;
    blip(true);
    w.step++;
    const sc = w.steps[w.step];
    if (sc === 'wiz-club') {
      if (!w.preview) w.preview = F.previewObjectives(w.seed);
      if (w.club < 0 || w.club > 7) w.club = 0;
    }
    if (sc === 'wiz-proclub' && w.proClubs.indexOf(w.club) < 0) w.club = w.proClubs[0];
    if (sc === 'wiz-confirm') w.confirmRow = 0;
    if (sc === 'wiz-name') w.nameRow = 0;
    go(sc);
  }
  function wizBack() {
    const w = u.wiz;
    blip(false);
    if (w.step === 0) { go('root'); return; }
    w.step--;
    go(w.steps[w.step]);
  }
  function updWizard(k) {
    const w = u.wiz, sc = u.screen;
    if (sc === 'wiz-name') return updName(k);
    if (k.back) { wizBack(); return null; }
    if (sc === 'wiz-type') {
      if (k.up || k.down || k.left || k.right) { w.mode = w.mode === 'manager' ? 'player' : 'manager'; setSteps(); blip(false); }
      if (k.ok) wizNext();
    } else if (sc === 'wiz-diff') {
      if (k.up || k.left) { w.diff = (w.diff + 2) % 3; blip(false); }
      if (k.down || k.right) { w.diff = (w.diff + 1) % 3; blip(false); }
      if (k.ok) wizNext();
    } else if (sc === 'wiz-club' || sc === 'wiz-proclub') {
      const ids = sc === 'wiz-club' ? [0, 1, 2, 3, 4, 5, 6, 7] : w.proClubs;
      let i = ids.indexOf(w.club);
      if (i < 0) i = 0;
      i = step(i, ids.length, k);
      w.club = ids[i];
      if (k.ok) wizNext();
    } else if (sc === 'wiz-pos') {
      if (k.up || k.down || k.left || k.right) { w.pos = w.pos === 2 ? 1 : 2; blip(false); }
      if (k.ok) wizNext();
    } else if (sc === 'wiz-look') {
      if (k.left || k.up) { w.look = (w.look + 7) % 8; blip(false); }
      if (k.right || k.down) { w.look = (w.look + 1) % 8; blip(false); }
      if (k.ok) wizNext();
    } else if (sc === 'wiz-confirm') {
      w.confirmRow = step(w.confirmRow, 2, k);
      if (k.ok) {
        if (w.confirmRow === 1) { wizBack(); return null; }
        blip(true);
        createCareer();
      }
    }
    return null;
  }
  function updName(k) {
    const w = u.wiz;
    // typing edits the name from any row
    const ch = input.takeChars();
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i];
      if (c === '\b') w.name = w.name.slice(0, -1);
      else if (!/^[A-Z '-]$/.test(c) || (c === ' ' && (w.name.length === 0 || w.name.endsWith(' ')))) continue;
      else if (w.name.length >= NAME_MAX) bad(NAME_MAX + ' LETTERS MAX');
      else w.name += c;
    }
    if (k.back) { wizBack(); return null; }
    w.nameRow = step(w.nameRow, 3, k);
    if (!k.ok) return null;
    if (w.nameRow === 1) {
      w.first = FIRST_NAMES[rnd(FIRST_NAMES.length)];
      w.name = SURNAMES[rnd(SURNAMES.length)];
      blip(true);
      return null;
    }
    const t = w.name.trim();
    if (!F.validSurname(t)) { bad('START AND END THE NAME WITH A LETTER'); return null; }
    w.name = t;
    wizNext();
    return null;
  }
  function createCareer() {
    const w = u.wiz;
    const o = { seed: w.seed, mode: w.mode, difficulty: w.diff, club: w.club };
    if (w.mode === 'player') o.pro = { first: w.first, name: w.name.trim(), pos: w.pos, look: w.look };
    let st = null;
    try { st = F.newCareer(o); } catch (e) { st = null; }
    if (!st) { bad('COULD NOT START THAT CAREER'); return; }
    u.state = st;
    u.saved = st;
    setUnseen(false);
    u.sel.hub = 0;
    save();
    enterState();
  }

  // ---- hub ----------------------------------------------------------------------------------
  function buildHub() {
    const s = u.state, items = [];
    u.unread = u.S.unread(s);
    const fi = F.userFixtureIndex(s, s.round);
    if (fi >= 0) items.push({ id: 'play', t: 'PLAY MATCH' }, { id: 'sim', t: 'QUICK SIM' });
    else items.push({ id: 'advance', t: 'ADVANCE' });
    items.push(s.mode === 'manager' ? { id: 'squad', t: 'SQUAD' } : { id: 'pro', t: 'MY PRO' });
    items.push({ id: 'table', t: 'TABLE' }, { id: 'fixtures', t: 'FIXTURES' }, { id: 'cup', t: 'CUP' }, { id: 'stats', t: 'STATS' }, { id: 'phone', t: 'PHONE' });
    if (s.mode === 'manager') items.push({ id: 'transfers', t: 'TRANSFERS' }, { id: 'academy', t: 'ACADEMY' });
    items.push({ id: 'save', t: 'SAVE AND EXIT' });
    // keep the cursor on the same entry when the list changes shape
    const prev = u.hubItems[u.sel.hub];
    u.hubItems = items;
    let i = prev ? items.findIndex(x => x.id === prev.id) : -1;
    if (i < 0) i = prev && (prev.id === 'play' || prev.id === 'sim' || prev.id === 'advance') ? 0 : Math.min(u.sel.hub, items.length - 1);
    u.sel.hub = i;
  }
  function toHub(fromReport) {
    if (fromReport) { u.hubItems = []; u.sel.hub = 0; }
    buildHub();
    if (fromReport) guard();
    go('hub');
  }
  function updHub(k) {
    const s = u.state;
    if (s.phase !== 'season') { enterState(); return null; }
    buildHub();
    u.sel.hub = step(u.sel.hub, u.hubItems.length, k);
    if (k.back) {
      // BACK saves and returns to the career root (root BACK goes on to the title).
      blip(false);
      const okk = save();
      open();
      if (!okk) say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON);
      return null;
    }
    if (!k.ok) return null;
    const id = u.hubItems[u.sel.hub].id;
    blip(true);
    switch (id) {
      case 'play':
        if (!toPrematch()) bad('NO MATCH THIS ROUND');
        break;
      case 'sim': {
        const l = ['QUICK SIM THIS MATCH?', 'THE RESULT IS FINAL.'];
        const tired = tiredCount(s);
        if (tired > 0) l.push(tired + (tired > 1 ? ' STARTERS ARE' : ' STARTER IS') + ' TIRED (AUTO-ROTATE OFF).');
        if (s.window === 1) l.push('THE TRANSFER WINDOW WILL CLOSE.');
        ask(l, runRound);
        break;
      }
      case 'advance': runRound(); break;
      case 'squad': toSquad('hub'); break;
      case 'pro': u.sel.pro = 0; go('pro'); break;
      case 'table': go('table'); break;
      case 'fixtures': go('fixtures'); break;
      case 'cup': go('cup'); break;
      case 'stats': go('stats'); break;
      case 'phone': story.toPhone(); break;
      case 'transfers': u.tab = 0; u.tSel = -1; buildTransfers(); go('transfers'); break;
      case 'academy': go('academy'); break;
      case 'save': save(); return 'title';
      default: break;
    }
    return null;
  }
  function runRound() {
    busy('PLAYING THE ROUND...', () => {
      const rep = F.playRound(u.state, null);
      save();
      if (rep) toReport(); else enterState();
    });
  }

  // ---- pre-match ----------------------------------------------------------------------------
  // Pre-match shows the line-ups as they will be at kick-off: the window closes then, so
  // preview it on a copy (closeWindow is deterministic from the career rng).
  function toPrematch() {
    const tmp = clone(u.state);
    F.closeWindow(tmp);
    const sp = F.matchSpec(tmp);
    if (!sp) return false;
    u.preview = sp; u.previewState = tmp;
    guard();
    go('prematch');
    return true;
  }
  // A pro's CONTROL row (docs/specs/career-control.md): LEFT / RIGHT (or UP / DOWN) switches
  // between only his own player and the whole team; the choice is saved with the career and the
  // preview rebuilt from it (the OK guard is not re-armed: the screen has not changed).
  function switchControl() {
    const r = F.setControl(u.state, u.state.pro.team === 1 ? 0 : 1);
    if (!r.ok) { bad(r.why); return; }
    blip(false);
    save();
    const tmp = clone(u.state);
    F.closeWindow(tmp);
    const sp = F.matchSpec(tmp);
    if (sp) { u.preview = sp; u.previewState = tmp; }
  }
  function updPrematch(k) {
    if (k.back) { blip(false); u.preview = null; u.previewState = null; toHub(false); return null; }
    if (k.left && u.state.mode === 'manager') {
      blip(true);
      u.preview = null; u.previewState = null;
      toSquad('prematch');
      return null;
    }
    if (u.state.mode === 'player' && (k.left || k.right || k.up || k.down)) { switchControl(); return null; }
    if (!k.ok) return null;
    // a scene first, if the story has one: nothing of the match is saved until it is over
    if (story.preMatch(kickOff)) { blip(true); return null; }
    return kickOff();
  }
  function kickOff() {
    const s = u.state;
    F.closeWindow(s);                      // window rounds: before matchSpec (no-op otherwise)
    const spec = F.matchSpec(s);
    if (!spec) { save(); toHub(false); bad('NO MATCH THIS ROUND'); return null; }
    s.live = 1;
    save();
    u.liveSpec = spec;
    u.preview = null; u.previewState = null;
    blip(true);
    go('match');
    return { match: spec };
  }

  // The played fixture is decided: playRound exactly once (state.live is 1 only between the
  // kick-off and this commit), then save. The report's shoot-out is what the result panel shows.
  function commit(m, opts) {
    const s = u.state;
    if (!s || s.live !== 1 || !u.liveSpec) return false;
    const rep = opts ? F.playRound(s, m || null, opts) : F.playRound(s, m || null);
    u.liveSpec = null;
    save();
    setUnseen(!!rep);
    if (rep) toReport(); else land();      // (no beats here: the match is still on screen)
    return true;
  }
  function matchDone(m) {
    if (m && m.pensDone) return commit(m, { pens: [m.pensScore[0], m.pensScore[1]] });
    return commit(m, null);
  }
  // SIM TO FULL TIME, or the page closing mid-match: the rest is simulated from the minute
  // the match had reached (playRound runs abandon() on an unfinished match).
  function abandoned(m) {
    if (m && (m.state === ST.FULLTIME || m.state === ST.PENS)) { skipPens(m); return commit(m, null); }
    if (!m) return commit(m, null);
    const hs = m.halfSeconds > 0 ? m.halfSeconds : 1;
    let min = Math.floor((hs - m.time) / hs * 45) + (m.half === 2 ? 45 : 0);
    if (!(min >= 0)) min = 0;
    if (min > 90) min = 90;
    return commit(m, { simFrom: min });
  }
  // The result panel's OK: the report was entered at full time; re-arm its OK guard.
  function afterMatch() {
    setUnseen(false);
    guard();
    go(u.screen);
    if (u.saveFailed) say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON);
  }

  // ---- report -------------------------------------------------------------------------------
  function toReport() {
    if (!u.state.report) { enterState(); return; }
    u.page = 0;
    guard();
    go('report');
  }
  function updReport(k) {
    const pages = u.state.report.fixture ? 2 : 1;
    if (k.back && u.page > 0) { u.page--; blip(false); return null; }
    if (!k.ok) return null;
    blip(true);
    if (u.page < pages - 1) { u.page++; return null; }
    setUnseen(false);
    return story.playBeats(() => {
      const s = u.state;
      if (s.phase === 'review') toReview();
      else if (s.phase === 'done') toSummary();
      else toHub(true);
      return null;
    });
  }

  // ---- squad --------------------------------------------------------------------------------
  function toSquad(back) {
    u.mark = -1;
    u.squadBack = back;
    buildSquad();
    go('squad');
  }
  function buildSquad() {
    const s = u.state, club = s.clubs[s.userClub], P = s.players;
    const rows = [];
    for (let i = 0; i < 5; i++) rows.push({ kind: 'p', pid: club.lineup[i], slot: i });
    const bench = club.squad.filter(pid => club.lineup.indexOf(pid) < 0);
    bench.sort((a, b) => (P[a].pos - P[b].pos) || (overall(P[b]) - overall(P[a])) || (a - b));
    for (const pid of bench) rows.push({ kind: 'p', pid, slot: -1 });
    if (TACTICS_ENABLED) rows.push({ kind: 'tactic' });
    if (typeof F.setAutoRotate === 'function') rows.push({ kind: 'rotate' });
    rows.push({ kind: 'auto' });
    u.squadRows = rows;
    if (u.sel.squad >= rows.length) u.sel.squad = rows.length - 1;
  }
  // Where each of the two marked players would play after swapLineup (slot, or -1 = bench):
  // each takes the other's place.
  function swapSlots(club, a, b) {
    return [{ pid: a, slot: club.lineup.indexOf(b) }, { pid: b, slot: club.lineup.indexOf(a) }];
  }
  // 'J. SMITH IS INJURED' for a player who cannot come in; other refusals as they are.
  function refusedSwap(why, a, b) {
    const s = u.state, club = s.clubs[s.userClub];
    const pid = club.lineup.indexOf(a) < 0 ? a : b;
    if (why === 'INJURED' || why === 'SUSPENDED') bad(F.dispName(s.players[pid]) + ' IS ' + why);
    else bad(why);
    buildSquad();
  }
  function doSwap(a, b) {
    const s = u.state, P = s.players, club = s.clubs[s.userClub];
    const after = swapSlots(club, a, b);
    const r = F.swapLineup(s, a, b);
    if (!r.ok) { refusedSwap(r.why, a, b); return; }
    save();
    const off = after.filter(x => x.slot >= 0 && SLOT_POS[x.slot] !== P[x.pid].pos);
    if (off.length) {
      say('LINE-UP CHANGED - ' + (off.length > 1 ? 'BOTH' : F.dispName(P[off[0].pid])) + ' OUT OF POSITION', C.SALMON);
      blip(false);
    }
    else { good('LINE-UP CHANGED'); blip(true); }
    buildSquad();
  }
  function updSquad(k) {
    const s = u.state;
    buildSquad();
    const rows = u.squadRows;
    u.sel.squad = step(u.sel.squad, rows.length, k);
    const rw = rows[u.sel.squad];
    if (k.back) {
      blip(false);
      if (u.mark >= 0) { u.mark = -1; return null; }
      if (u.squadBack === 'prematch' && toPrematch()) return null;
      toHub(false);
      return null;
    }
    if (rw.kind === 'p') {
      if (k.right) { blip(true); openCard(rw.pid, 'squad'); return null; }
      if (k.ok) {
        if (u.mark < 0) { u.mark = rw.pid; blip(true); }
        else if (u.mark === rw.pid) { u.mark = -1; blip(false); }
        else {
          const a = u.mark, b = rw.pid, P = s.players;
          u.mark = -1;
          // an injured or suspended player cannot come into the five: say so at once
          const chk = F.checkSwap(s, a, b);
          if (!chk.ok) { refusedSwap(chk.why, a, b); return null; }
          // A keeper outfield or an outfielder in goal is asked first (NO selected).
          // (an outfielder in goal is the question when both apply)
          let q = null;
          const after = swapSlots(s.clubs[s.userClub], a, b);
          for (const x of after) {
            const p = P[x.pid];
            if (x.slot === 0 && p.pos !== 0) q = 'PLAY ' + F.dispName(p) + ' IN GOAL (OVR ' + slotOverall(p, 0) + ')?';
          }
          for (const x of after) {
            const p = P[x.pid];
            if (!q && x.slot > 0 && p.pos === 0) q = 'PLAY ' + F.dispName(p) + ' OUTFIELD (OVR ' + slotOverall(p, x.slot) + ')?';
          }
          if (q) ask([q, 'HE IS OUT OF POSITION THERE.'], () => doSwap(a, b));
          else doSwap(a, b);
        }
      }
    } else if (rw.kind === 'tactic') {
      if (k.left || k.right || k.ok) {
        const t = (s.clubs[s.userClub].tactic + (k.left ? 2 : 1)) % 3;
        const r = F.setTactic(s, t);
        if (r.ok) { save(); blip(false); } else bad(r.why);
      }
    } else if (rw.kind === 'rotate') {
      if (k.left || k.right || k.ok) {
        const r = F.setAutoRotate(s, s.autoRotate ? 0 : 1);
        if (!r || r.ok !== false) { save(); blip(false); } else bad(r.why);
      }
    } else if (rw.kind === 'auto' && k.ok) {
      const r = F.pickBest(s);
      if (r.ok) { save(); good('BEST FIVE PICKED'); blip(true); } else bad(r.why);
      u.mark = -1;
    }
    return null;
  }

  function openCard(pid, back) { u.cardPid = pid; u.cardBack = back; go('card'); }
  function updCard(k) {
    if (k.ok || k.back) { blip(false); go(u.cardBack); }
    return null;
  }

  // ---- my pro -------------------------------------------------------------------------------
  function updPro(k) {
    u.sel.pro = step(u.sel.pro, 4, k);
    if (k.back) { blip(false); toHub(false); return null; }
    if (k.right) { blip(true); openCard(u.state.proId, 'pro'); return null; }
    if (k.ok) {
      const r = F.spendPoint(u.state, ATTRS[u.sel.pro]);
      if (r.ok) { save(); good('+1 ' + ATTRS[u.sel.pro].toUpperCase()); blip(true); } else bad(r.why);
    }
    return null;
  }

  // ---- read-only lists ----------------------------------------------------------------------
  function updReadOnly(k) {
    if (k.ok || k.back) { blip(false); toHub(false); }
    return null;
  }

  // ---- transfers ----------------------------------------------------------------------------
  function buildTransfers() {
    const s = u.state, P = s.players, uc = s.userClub, tab = TABS[u.tab];
    let list;
    if (tab === 'BIDS') list = s.bids.slice();
    else if (tab === 'SELL') {
      list = s.clubs[uc].squad.slice();
      list.sort((a, b) => (P[a].pos - P[b].pos) || (overall(P[b]) - overall(P[a])) || (a - b));
    } else {
      list = [];
      for (const p of P) {
        if (p.club === -2 || p.club === uc || p.id === s.proId) continue;
        if (tab === 'FREE' && p.club !== -1) continue;
        if ((tab === 'GK' && p.pos !== 0) || (tab === 'DF' && p.pos !== 1) || (tab === 'FW' && p.pos !== 2)) continue;
        list.push(p.id);
      }
      list.sort((a, b) => (overall(P[b]) - overall(P[a])) || (a - b));
    }
    u.tList = list;
    if (u.tSel >= list.length) u.tSel = list.length - 1;
    if (u.tSel < -1) u.tSel = -1;
  }
  // Cursor rows: -1 is the tab bar (LEFT/RIGHT switch tabs, ENTER/DOWN go to the list);
  // on a player row RIGHT opens his card and LEFT goes back up to the tab bar.
  function updTransfers(k) {
    const s = u.state;
    buildTransfers();
    if (k.back) { blip(false); toHub(false); return null; }
    if (u.tSel < 0) {
      if (k.left || k.right) {
        u.tab = (u.tab + (k.left ? TABS.length - 1 : 1)) % TABS.length;
        blip(false);
        buildTransfers();
        return null;
      }
      if (k.ok && u.tList.length) { u.tSel = 0; blip(false); return null; }
    } else {
      if (k.left) { u.tSel = -1; blip(false); return null; }
      if (k.right) {
        const it = u.tList[u.tSel];
        blip(true);
        openCard(TABS[u.tab] === 'BIDS' ? it.pid : it, 'transfers');
        return null;
      }
    }
    const n = u.tList.length;
    u.tSel = step(u.tSel + 1, n + 1, k) - 1;
    if (!k.ok || !n || u.tSel < 0) return null;
    const tab = TABS[u.tab], it = u.tList[u.tSel];
    const chk = transferCheck(s, tab, it);
    if (!chk.ok) { bad(chk.why); return null; }
    if (tab === 'BIDS') {
      const r = chk;
      const name = F.dispName(s.players[r.pid]);
      ask(['SELL ' + name + ' TO ' + CLUBS[r.club].code + '?', 'FEE $' + r.price + 'K'], () => {
        const i2 = s.bids.indexOf(it);
        const r2 = F.acceptBid(s, i2);
        if (r2.ok) { save(); good('SOLD ' + name + ' FOR $' + r2.price + 'K'); } else bad(r2.why);
        buildTransfers();
      });
    } else if (tab === 'SELL') {
      const r = chk;
      const name = F.dispName(s.players[it]);
      ask(['RELEASE ' + name + ' NOW?', 'YOU GET $' + r.price + 'K (70% OF VALUE)'], () => {
        const r2 = F.sellNow(s, it);
        if (r2.ok) { save(); good('RELEASED ' + name); } else bad(r2.why);
        buildTransfers();
      });
    } else {
      const r = chk;
      const p = s.players[it], name = F.dispName(p);
      const from = p.club >= 0 ? 'FROM ' + CLUBS[p.club].code : '(FREE AGENT)';
      ask(['BUY ' + name + ' ' + from + '?', 'PRICE $' + r.price + 'K - BUDGET $' + s.clubs[s.userClub].budget + 'K'], () => {
        const r2 = F.buyPlayer(s, it);
        if (r2.ok) { save(); good('SIGNED ' + name); } else bad(r2.why);
        buildTransfers();
      });
    }
    return null;
  }

  // ---- academy (hub) ------------------------------------------------------------------------
  function updAcademy(k) {
    const s = u.state;
    if (k.back) { blip(false); toHub(false); return null; }
    if (!k.ok) return null;
    const chk = F.checkUpgrade(s);
    if (!chk.ok) { bad(chk.why); return null; }
    ask(['UPGRADE THE ACADEMY TO LEVEL ' + chk.level + '?', 'COST $' + chk.price + 'K - BUDGET $' + s.clubs[s.userClub].budget + 'K'], () => {
      const r = F.upgradeAcademy(s);
      if (r.ok) { save(); good('ACADEMY UPGRADED - LEVEL ' + r.level); blip(true); } else bad(r.why);
    });
    return null;
  }

  // ---- season review ------------------------------------------------------------------------
  function toReview() {
    const s = u.state;
    // manager: the contracts and the academy intake come first, then the season itself
    u.reviewPages = s.season >= 5 ? ['table', 'awards', 'end']
      : s.mode === 'manager' ? ['renewals', 'academy', 'table', 'awards', 'dev', 'retired', 'offers']
        : ['table', 'awards', 'dev', 'retired', 'offers'];
    u.page = 0;
    u.sel.ren = 0; u.renCol = 0; u.renDone = []; u.promoted = -1; u.sel.acad = 0;
    u.offerStr = null;                  // offer strengths, worked out on the offers page
    u.sel.offers = s.offers.length;     // cursor starts on STAY
    go('review');
  }
  function updReview(k) {
    const s = u.state, pg = u.reviewPages[u.page];
    if (k.back) { if (u.page > 0) { u.page--; blip(false); } return null; }
    if (pg === 'renewals') return updRenewals(k);
    if (pg === 'academy') return updIntake(k);
    if (pg === 'offers') {
      u.sel.offers = step(u.sel.offers, s.offers.length + 1, k);
      if (!k.ok) return null;
      const i = u.sel.offers;
      if (i >= s.offers.length) { blip(true); finishSeason(-1); return null; }
      const of = s.offers[i];
      ask([(of.kind === 'job' ? 'BECOME MANAGER OF ' : 'JOIN ') + CLUBS[of.club].name + '?',
        of.kind === 'job' ? 'YOU LEAVE ' + CLUBS[s.userClub].code + ' FOR GOOD.' : 'WAGE $' + of.wage + 'K A WEEK.'], () => finishSeason(i));
      return null;
    }
    if (!k.ok) return null;
    blip(true);
    if (pg === 'end') { finishSeason(-1); return null; }
    u.page++;
    if (u.reviewPages[u.page] === 'offers') u.sel.offers = s.offers.length;
    return null;
  }
  function nextPage() {
    blip(true);
    u.page++;
    if (u.reviewPages[u.page] === 'offers') u.sel.offers = u.state.offers.length;
  }
  // RENEWALS: rows = the expiring players, then CONTINUE. LEFT/RIGHT pick RENEW or RELEASE;
  // ENTER asks (NO selected) and applies it at once (saved). CONTINUE with players still
  // undecided asks first: they leave when the next season starts.
  function updRenewals(k) {
    const s = u.state, list = s.review.renewals, n = list.length;
    if (u.sel.ren > n) u.sel.ren = n;
    u.sel.ren = step(u.sel.ren, n + 1, k);
    if (u.sel.ren < n && (k.left || k.right)) { u.renCol ^= 1; blip(false); }
    if (!k.ok) return null;
    if (u.sel.ren >= n) {
      if (!n) { nextPage(); return null; }
      ask([n + ' CONTRACT' + (n > 1 ? 'S' : '') + ' NOT DECIDED - CONTINUE?', (n > 1 ? 'THEY LEAVE' : 'HE LEAVES') + ' WHEN THE NEW SEASON STARTS.'], () => { u.page++; });
      return null;
    }
    const x = list[u.sel.ren], p = s.players[x.pid], name = F.dispName(p);
    if (u.renCol === 0) {
      const chk = F.checkRenew(s, x.pid);
      if (!chk.ok) { bad(chk.why); return null; }
      ask(['RENEW ' + name + '?', 'FEE $' + chk.price + 'K - BUDGET $' + s.clubs[s.userClub].budget + 'K'], () => {
        const r = F.renewContract(s, x.pid);
        if (!r.ok) { bad(r.why); return; }
        save(); u.offerStr = null;
        u.renDone.push({ pid: x.pid, t: 'RENEWED - ' + r.con + ' SEASONS', tint: C.G5 });
        good('RENEWED ' + name);
      });
    } else {
      const chk = F.checkRelease(s, x.pid);
      if (!chk.ok) { bad(chk.why); return null; }
      ask(['RELEASE ' + name + '?', 'HE LEAVES AS A FREE AGENT.'], () => {
        const r = F.releaseContract(s, x.pid);
        if (!r.ok) { bad(r.why); return; }
        save(); u.offerStr = null;
        u.renDone.push({ pid: x.pid, t: 'RELEASED', tint: C.SALMON });
        good('RELEASED ' + name);
      });
    }
    return null;
  }
  // ACADEMY intake: rows = the prospects, then CONTINUE. ENTER on a prospect asks to promote
  // him (the others go); RIGHT opens his card.
  function updIntake(k) {
    const s = u.state, pr = s.academy.prospects, n = pr.length;
    if (u.sel.acad > n) u.sel.acad = n;
    u.sel.acad = step(u.sel.acad, n + 1, k);
    if (k.right && u.sel.acad < n) { blip(true); openCard(pr[u.sel.acad], 'review'); return null; }
    if (!k.ok) return null;
    if (u.sel.acad >= n) { nextPage(); return null; }
    const i = u.sel.acad, p = s.players[pr[i]], name = F.dispName(p);
    const chk = F.checkPromote(s, i);
    if (!chk.ok) { bad(chk.why); return null; }
    ask(['PROMOTE ' + name + ' (AGE ' + p.age + ')?', 'A 3-SEASON CONTRACT. THE OTHERS LEAVE.'], () => {
      const r = F.promoteProspect(s, i);
      if (!r.ok) { bad(r.why); return; }
      save(); u.offerStr = null;
      u.promoted = r.pid; u.sel.acad = 0;
      good(name + ' JOINS THE SQUAD');
    });
    return null;
  }
  function finishSeason(i) {
    const r = F.nextSeason(u.state, i);
    if (!r.ok) { bad(r.why); return; }
    save();
    u.saved = u.state;
    u.sel.hub = 0; u.hubItems = [];
    enterState();
  }

  // ---- summary ------------------------------------------------------------------------------
  function toSummary() {
    u.legacy = F.legacy(u.state);
    go('summary');
  }
  function updSummary(k) {
    if (k.ok || k.back) { blip(false); open(); }
    return null;
  }

  // ---- confirm and pending ------------------------------------------------------------------
  function updConfirm(k) {
    const c = u.confirm;
    if (k.up || k.down || k.left || k.right) { c.sel ^= 1; blip(false); }
    if (k.back) { u.confirm = null; blip(false); return; }
    if (k.ok) {
      u.confirm = null;
      if (c.sel === 1) { blip(true); c.yes(); } else blip(false);
    }
  }

  const story = createStoryUi(u, { blip, bad, good, save, guard, go, step, toHub, now, paint: opts.paint || null });

  const UPD = {
    root: updRoot, hub: updHub, prematch: updPrematch, report: updReport, squad: updSquad,
    card: updCard, pro: updPro, table: updReadOnly, fixtures: updReadOnly, cup: updReadOnly,
    stats: updReadOnly, transfers: updTransfers, review: updReview, summary: updSummary, academy: updAcademy,
    ...story.UPD,
  };

  function update() {
    u.now = now();
    if (u.pending) {
      if (u.pending.drawn) { const fn = u.pending.fn; u.pending = null; fn(); }
      return null;
    }
    const k = keys();
    if (u.confirm) { updConfirm(k); return null; }
    if (u.screen.startsWith('wiz-')) return updWizard(k);
    const fn = UPD[u.screen];
    if (!fn) return null;
    if (!u.state && u.screen !== 'root') { open(); return null; }
    return fn(k) || null;
  }

  function draw(r, clock) {
    u.now = now();
    drawScreen(r, u, clock);
    if (u.pending) u.pending.drawn = true;
  }

  return {
    open, update, draw, matchDone, abandoned, afterMatch,
    get state() { return u.state; },
    get screen() { return u.screen; },
    get ui() { return u; },
  };
}
