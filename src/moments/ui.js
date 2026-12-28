// MOMENTS (title -> MOMENTS, docs/specs/phase8-2-moments.md): the list, the brief, and everything
// around a scene while it plays (the HUD, pause, the result and its rows, the best stars).
//
//   createMomentsUi({ input, sfx, storage, now? }) -> {
//     open(i?)           the list (reads the best stars, and the day's Moment from the UTC date
//                        now); i: select that scene's brief at once (NEXT from a result). The
//                        selection is kept from the last visit.
//     update()           once per frame on the list / brief -> null | 'title' | { play: scene }
//     draw(r, clock)     the list or the brief (400x225)
//     begin(m, scene)    a scene's match was created (main.js startMoment): the session starts
//     tick(m)            once per sim tick (also while frozen, when main.js does not step the
//                        match): logic.js tickMoment; at the end the best stars are saved (once)
//     frozen()           the opening picture holds: main.js does not step the match
//     updateMatch(m)     once per frame in a scene -> null | 'retry' | 'next' | 'list'. ESC
//                        pauses (RESUME / RETRY / QUIT TO MOMENTS, Q quits); R (UI.RETRY: when no
//                        binding uses it) retries at any time; at the end, once the result is up,
//                        UP / DOWN choose NEXT, RETRY, SHARE or LIST and ENTER does it, ESC lists
//     sharing()          input.onActivate is the result panel's SHARE hook and the panel takes it
//                        now (main.js keeps the hook only then; never during play)
//     drawMatch(r, m, scene)   the HUD over the pitch (320x180; screens.js drawMomentHud)
//     pause()            paused from outside (the tab hidden)
//     paused, over, session, scene (the one playing), index, ui
//   }
// A moment is never a match: nothing goes into the records, only its best stars
// (src/moments/save.js, a better result only). The in-scene calls are allocation-free.
//
// The day's Moment (logic.js dailyMoment): the row above the story, u.sel = DAILY_SEL, always open,
// new at midnight UTC (opts.now() gives the time in ms; Date.now by default). Its stars are the
// day's alone and it keeps a day streak (save.js recordDaily), counted for the scene's own date:
// a scene still open when the day turns counts for the day it was made for. Its result has no
// NEXT; SHARE sends the day, the stars and the streak (share.js dailyMomentLine).
//
// The result (after RESULT_DELAY s of the big word): NEXT is selected when a star was won (the next
// scene is open then), RETRY otherwise; NEXT opens the next scene's brief. SHARE (a star or more)
// works as in CHALLENGES (src/challenge/ui.js): a browser shares only inside the user's own event,
// so while the panel takes OK input.onActivate is set; ENTER (SPACE, J) with SHARE selected, or a
// tap on the SHARE row, shares from the key press / touchend itself (src/share.js momentLine), and
// that press does nothing else. A pad's A says PRESS ENTER OR TAP TO SHARE. A share that ends after
// the panel went is ignored (the panel's token).

import { UI, OK_GUARD } from '../input.js';
import { MOMENTS, STAR_MAX, createMoment, beginMoment, tickMoment, buildHints, unlocked, END, dailyMoment, utcDate } from './logic.js';
import { loadBest, saveBest, totalStars, loadDaily, recordDaily, dailyStars, dailyStreak } from './save.js';
import { drawMomentsList, drawMomentsBrief, drawMomentHud, PAUSE_N, RES_Y, RES_PITCH, RES_HIT_X, RES_HIT_W } from './screens.js';
import { share, momentLine, dailyMomentLine } from '../share.js';
import { C } from '../palette.js';

export const RESULT_DELAY = 0.7;                 // s of the big word before the result panel
const RESULT_OK = RESULT_DELAY + OK_GUARD;      // ... and before it takes ENTER (ENTER shoots)
export const RES_NEXT = 0, RES_RETRY = 1, RES_SHARE = 2, RES_LIST = 3;
const RES_N = 4;
export const SHARE_NONE = 0, SHARE_COPIED = 1, SHARE_SHARED = 2, SHARE_FAILED = 3, SHARE_PAD = 4;
export const SHARE_MSG_TIME = 4;
export const DAILY_SEL = -1;                     // u.sel on the day's Moment (the row above the story)

export function createMomentsUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;
  const now = typeof opts.now === 'function' ? opts.now : Date.now;
  const s = createMoment();
  const u = {
    screen: 'list',            // 'list' | 'brief'
    sel: 0,                    // the selected scene (0..MOMENTS.length - 1), or DAILY_SEL
    best: loadBest(storage), open: new Uint8Array(MOMENTS.length), total: 0,
    // the day's Moment: the UTC date it is for, its scene (null: none could be made), what is
    // stored (save.js), today's best stars and the streak that stands today
    today: '', daily: null, day: loadDaily(storage), dayStars: 0, dayStreak: 0,
    msg: '', msgTint: 0, msgUntil: 0, now: 0,
    pad: false, touch: 0,      // the last device (the brief's key hint); touch: main.js, each frame
    // in a scene
    idx: -1, paused: false, pauseIdx: 0, recorded: false, newBest: false, resBest: 0,
    isDaily: false, streakUp: false,       // the scene playing is the day's; its result made the streak longer
    resultDelay: RESULT_DELAY,
    // the result rows: which can be used (1) and the selected one (RES_*); SHARE: under way, its
    // message (SHARE_*) and when it was first drawn (-1: not yet), the panel's token, the line
    resOk: new Uint8Array(RES_N), resSel: RES_RETRY,
    sharingNow: false, shareMsg: SHARE_NONE, shareAt: -1, shareTok: 0, lastLine: '',
  };

  function blip(hi) { if (sfx) sfx.blip(!!hi); }

  function reread() {
    u.best = loadBest(storage);
    for (let i = 0; i < MOMENTS.length; i++) u.open[i] = unlocked(u.best, i) ? 1 : 0;
    u.total = totalStars(u.best);
    const today = utcDate(now());
    if (today !== u.today || u.daily === null) { u.today = today; u.daily = dailyMoment(today); }
    u.day = loadDaily(storage);
    u.dayStars = dailyStars(u.day, u.today);
    u.dayStreak = dailyStreak(u.day, u.today);
  }

  // The selected scene (the day's, or one of the story's).
  function cur() { return u.sel === DAILY_SEL ? u.daily : MOMENTS[u.sel]; }

  // ---- the list and the brief -------------------------------------------------------------------
  function open(i) {
    reread();
    u.screen = 'list';
    u.msg = '';
    if (i !== undefined && i >= 0 && i < MOMENTS.length) u.sel = i;
    if (!(u.sel >= 0 && u.sel < MOMENTS.length) && !(u.sel === DAILY_SEL && u.daily !== null)) u.sel = 0;
    if (i !== undefined && u.sel >= 0 && u.open[u.sel]) brief();
  }

  function brief() {
    buildHints();          // the keyboard hints from the keys bound now
    u.screen = 'brief';
  }

  function update() {
    const n = MOMENTS.length;
    u.pad = input.lastPad === true;
    if (u.screen === 'brief') {
      if (input.take(UI.BACK)) { blip(false); u.screen = 'list'; return null; }
      if (input.take(UI.OK)) { blip(true); return { play: cur() }; }
      return null;
    }
    // the rows: the day's Moment (DAILY_SEL, when there is one), then the story's, wrapping
    const lo = u.daily !== null ? DAILY_SEL : 0;
    if (input.take(UI.UP)) { u.sel = u.sel <= lo ? n - 1 : u.sel - 1; blip(false); u.msg = ''; }
    if (input.take(UI.DOWN)) { u.sel = u.sel >= n - 1 ? lo : u.sel + 1; blip(false); u.msg = ''; }
    if (input.take(UI.BACK)) { blip(false); return 'title'; }
    if (input.take(UI.OK)) {
      if (u.sel === DAILY_SEL || u.open[u.sel]) { blip(true); brief(); }
      else { blip(false); u.msg = 'LOCKED - WIN A STAR IN ' + MOMENTS[u.sel - 1].name + ' FIRST'; u.msgTint = C.SALMON; u.msgUntil = u.now + 2.5; }
    }
    return null;
  }

  function draw(r, clock) {
    u.now = clock;
    if (u.screen === 'brief') drawMomentsBrief(r, u);
    else drawMomentsList(r, u);
  }

  // ---- a scene ------------------------------------------------------------------------------------
  function begin(m, scene) {
    u.idx = MOMENTS.indexOf(scene);
    u.isDaily = u.idx < 0;
    u.sel = u.isDaily ? DAILY_SEL : u.idx;
    u.paused = false; u.pauseIdx = 0;
    u.recorded = false; u.newBest = false; u.streakUp = false;
    u.resBest = u.isDaily ? dailyStars(u.day, scene.date) : u.best[u.idx];
    u.resSel = RES_RETRY; u.resOk.fill(0);
    u.sharingNow = false; u.shareMsg = SHARE_NONE; u.shareAt = -1; u.shareTok++;
    beginMoment(s, m, scene);
  }

  function tick(m) {
    tickMoment(s, m);
    if (s.over && !u.recorded) record();
  }

  function frozen() { return s.freeze > 0 && !s.over; }

  // The end: the best stars (a better result only), the result rows, the sound.
  function record() {
    u.recorded = true;
    const i = u.idx, n = s.stars;
    if (u.isDaily) { recordDay(n); return; }
    if (n > u.best[i]) {
      u.best[i] = n;
      u.newBest = true;
      saveBest(storage, u.best, u.day);
      for (let k = 0; k < MOMENTS.length; k++) u.open[k] = unlocked(u.best, k) ? 1 : 0;
      u.total = totalStars(u.best);
    }
    u.resBest = u.best[i];
    u.resOk[RES_NEXT] = i + 1 < MOMENTS.length && u.open[i + 1] ? 1 : 0;
    u.resOk[RES_RETRY] = 1;
    u.resOk[RES_SHARE] = n > 0 ? 1 : 0;
    u.resOk[RES_LIST] = 1;
    u.resSel = n > 0 && u.resOk[RES_NEXT] ? RES_NEXT : RES_RETRY;
    if (sfx && s.why !== END.GOAL) sfx.whistle(1, false);
  }

  // The day's Moment at its end: the day's best stars and the streak, for the scene's own date.
  // No NEXT. RETRY is selected until all three stars are won, then LIST.
  function recordDay(n) {
    const date = s.scene.date, was = dailyStars(u.day, date), run = dailyStreak(u.day, date);
    if (recordDaily(u.day, date, n)) saveBest(storage, u.best, u.day);
    u.resBest = dailyStars(u.day, date);
    u.newBest = u.resBest > was;
    u.streakUp = dailyStreak(u.day, date) > run;
    u.dayStars = dailyStars(u.day, u.today);
    u.dayStreak = dailyStreak(u.day, u.today);
    u.resOk[RES_NEXT] = 0;
    u.resOk[RES_RETRY] = 1;
    u.resOk[RES_SHARE] = n > 0 ? 1 : 0;
    u.resOk[RES_LIST] = 1;
    u.resSel = u.resBest >= STAR_MAX ? RES_LIST : RES_RETRY;
    if (sfx && s.why !== END.GOAL) sfx.whistle(1, false);
  }

  // The result panel takes OK (and so SHARE's hook) from RESULT_OK; SHARE needs a star.
  function shareOpen() { return s.scene !== null && s.over && !u.paused && s.stars > 0 && s.pt >= RESULT_OK; }

  function updateMatch(m) {
    u.pad = input.lastPad === true;
    const res = stepUi();
    // SHARE's press-time hook: only while the result panel can share, never in play
    if (res === null && shareOpen()) input.onActivate = activate;
    else if (input.onActivate === activate) input.onActivate = null;
    return res;
  }

  function sharing() { return input.onActivate === activate && shareOpen(); }

  function say(msg) { u.shareMsg = msg; u.shareAt = -1; }

  // input.onActivate on the result panel (see src/challenge/ui.js activate): a key press with
  // SHARE selected, or a tap on the SHARE row, shares now and is handled (true); any other tap
  // goes the usual way (false).
  function activate(x, y) {
    if (s.scene === null || s.stars <= 0) return false;
    if (x === undefined) {
      if (u.resSel !== RES_SHARE || input.ui[UI.UP] || input.ui[UI.DOWN]) return false;
    } else {
      const sy = RES_Y + RES_SHARE * RES_PITCH - 1;
      if (!(x >= RES_HIT_X && x < RES_HIT_X + RES_HIT_W && y >= sy && y < sy + RES_PITCH)) return false;
    }
    u.resSel = RES_SHARE;
    input.dropOk();
    if (!u.sharingNow) startShare();
    return true;
  }

  function startShare() {
    const tok = u.shareTok;
    const line = u.isDaily ? dailyMomentLine(s.scene.date, s.stars, dailyStreak(u.day, s.scene.date)) : momentLine(MOMENTS[u.idx].name, s.stars);
    u.lastLine = line;
    u.sharingNow = true;
    say(SHARE_NONE);
    blip(true);
    share(line).then((r) => {
      if (tok !== u.shareTok) return;
      u.sharingNow = false;
      say(r === 'copied' ? SHARE_COPIED : r === 'shared' ? SHARE_SHARED : r === 'failed' ? SHARE_FAILED : SHARE_NONE);
    });
  }

  // The next usable result row from `from` in direction d (+1 / -1).
  function nextRow(from, d) {
    let i = from;
    for (let k = 0; k < RES_N; k++) {
      i = (i + d + RES_N) % RES_N;
      if (u.resOk[i]) return i;
    }
    return from;
  }

  function stepUi() {
    // R: again, at any time (a fresh start: the press is dropped from the new scene)
    if (input.take(UI.RETRY)) { blip(true); u.paused = false; input.dropOk(); return 'retry'; }
    if (s.over) {
      if (s.pt < RESULT_DELAY) return null;
      if (input.take(UI.UP)) { u.resSel = nextRow(u.resSel, -1); blip(false); }
      if (input.take(UI.DOWN)) { u.resSel = nextRow(u.resSel, 1); blip(false); }
      if (s.pt >= RESULT_OK && input.takeOk()) {
        const r = u.resSel;
        if (r === RES_SHARE) {
          // reached here: not a key press or a tap (those share in their own event): a pad's A
          blip(false);
          if (!u.sharingNow) say(SHARE_PAD);
          return null;
        }
        blip(true);
        return r === RES_NEXT ? 'next' : r === RES_LIST ? 'list' : 'retry';
      }
      if (input.take(UI.BACK) || input.take(UI.QUIT)) { blip(false); return 'list'; }
      return null;
    }
    if (u.paused) {
      if (input.take(UI.UP)) { u.pauseIdx = (u.pauseIdx + PAUSE_N - 1) % PAUSE_N; blip(false); }
      if (input.take(UI.DOWN)) { u.pauseIdx = (u.pauseIdx + 1) % PAUSE_N; blip(false); }
      const pz = input.take(UI.PAUSE), ok = input.takeOk(), q = input.take(UI.QUIT);
      input.take(UI.BACK);
      if (q) { blip(true); u.paused = false; return 'list'; }
      // PAUSE first: a pad's START sets both PAUSE and OK, and must only resume
      if (pz) { u.paused = false; blip(true); return null; }
      if (!ok) return null;
      blip(true);
      u.paused = false;
      if (u.pauseIdx === 1) return 'retry';
      if (u.pauseIdx === 2) return 'list';
      return null;
    }
    if (input.take(UI.PAUSE)) { u.paused = true; u.pauseIdx = 0; blip(false); input.take(UI.BACK); input.take(UI.OK); }
    return null;
  }

  function drawMatch(r, m, scene) {
    // SHARE's message: up for SHARE_MSG_TIME s from the frame it is first drawn
    if (u.shareMsg !== SHARE_NONE) {
      if (u.shareAt < 0) u.shareAt = scene.clock;
      else if (scene.clock - u.shareAt >= SHARE_MSG_TIME) u.shareMsg = SHARE_NONE;
    }
    drawMomentHud(r, m, scene, s, u);
  }

  function pause() { if (!s.over) { u.paused = true; u.pauseIdx = 0; } }

  return {
    open, update, draw, begin, tick, frozen, updateMatch, sharing, drawMatch, pause,
    get paused() { return u.paused; },
    get over() { return s.over; },
    get session() { return s; },
    get scene() { return s.scene; },
    get index() { return u.idx; },
    get screen() { return u.screen; },
    get ui() { return u; },
  };
}

