// CHALLENGES (EXTRAS -> CHALLENGES, docs/specs/phase6-8-challenges.md): the list, the brief, and
// everything around a challenge match while it plays (the target line, pause, result, records).
//
//   createChallengeUi({ input, sfx, storage }) -> {
//     open()             the list (reads the records, the club edits and today's UTC date; writes
//                        nothing). The selection is kept from the last visit.
//     update()           once per frame on the list / brief -> null | 'extras' | { play: challenge }
//     draw(r, clock)     the list or the brief (400x225)
//     begin(m, ch)       a challenge's match was created (main.js startChallenge): it starts on it
//     matchDone(m)       the match is over (main.js recordFinished, once): the stars into the records
//     updateMatch(m)     once per frame while it plays -> null | 'retry' | 'list' (ESC pauses: the
//                        pause menu RESUME / RETRY / QUIT TO CHALLENGES, Q quits; at half time
//                        ENTER goes on; at the end, once the result is up, ENTER - RETRY, ESC - BACK,
//                        and with a star or more DOWN - SHARE, below)
//     sharing(m)         input.onActivate is the result panel's SHARE hook and the panel takes it
//                        now (main.js keeps the hook only then)
//     drawTarget(r, m)   the HUD's target line (drawn before drawHud, so the markers stay on top)
//     drawPause(r)       the pause panel;  drawResult(r, m, clock)   the result panel and its toast
//     pause()            paused from outside (the tab hidden)
//     paused, screen, ui, challenge (the one playing), edits
//   }
// A challenge is never a match in the records: matchDone stores its stars (only a better result)
// and CHALLENGER (3 stars), nothing else. The in-match calls are allocation-free (the strings are
// the challenge's prebuilt lines and constants; liveStars reads the match).
//
// SHARE (docs/specs/phase8-4-share.md): with 1 star or more the result panel has a second row,
// SHARE, under RETRY. RETRY stays selected, so ENTER retries as before; DOWN (UP) reaches SHARE.
// A browser shares only inside the user's own event, so while the panel takes OK,
// input.onActivate is set (as SAVES does): ENTER (SPACE, J) with SHARE selected, or a tap on the
// SHARE row, shares from the keydown / touchend itself (src/share.js), and that press does
// nothing else (no RETRY, no BACK, no shot). A pad's A is no such event: it says PRESS ENTER OR
// TAP TO SHARE. The panel then says COPIED - PASTE IT TO A FRIEND, SHARED or COULD NOT SHARE for
// a few seconds; a share sheet closed by the user says nothing. The hook is cleared as soon as
// the panel goes (main.js clears it too whenever sharing(m) is false).

import { UI, OK_GUARD } from '../input.js';
import { drawToast } from '../ui.js';
import { ST } from '../sim/defs.js';
import { matchOver } from '../sim/match.js';
import { loadRecords, storeRecords, recordChallenge, challengeStars, dailyBest, achievement } from '../records.js';
import { loadEdits, club } from '../teams/teams.js';
import { TEAM_CLUBS } from '../teams/data.js';
import { CHALLENGES, DAILY_ID, utcDate, validDate, dailyChallenge, endState, starsFor, liveStars } from './logic.js';
import { drawChallengeList, drawChallengeBrief, drawTargetLine, drawChallengePause, drawChallengeResult, PAUSE_N, SHARE_HIT } from './screens.js';
import { share, dailyLine, challengeLine } from '../share.js';

export const RESULT_DELAY = 1.6;       // seconds of match over before the result panel (as main.js)
// The result panel's rows (with a star or more), and what it says after SHARE (screens.js
// SHARE_MSG), for SHARE_MSG_TIME seconds.
export const RES_RETRY = 0, RES_SHARE = 1;
export const SHARE_NONE = 0, SHARE_COPIED = 1, SHARE_SHARED = 2, SHARE_FAILED = 3, SHARE_PAD = 4;
export const SHARE_MSG_TIME = 4;

export function createChallengeUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;
  const u = {
    screen: 'list',           // 'list' | 'brief'
    sel: 0,                   // 0 the daily, 1..12 CHALLENGES
    rows: [], best: [], total: 0,
    date: '', testDate: '',   // today (UTC); testDate (tests): a date to use instead
    edits: null, codes: [],   // the user's club edits, and each club's code from them
    ch: null, chBest: 0, daily: false,     // the brief: the selected challenge, its best
    msg: '', msgTint: 0, msgUntil: 0, now: 0,
    // in a match
    playing: null, paused: false, pauseIdx: 0,
    recorded: false, stars: 0, bestWas: 0, resBest: 0, newBest: false, toast: '',
    // the result panel: the selected row (RES_*); SHARE: under way, its message (SHARE_*) and when
    // it was first drawn (-1: not yet; drawResult stamps it with the clock), the panel's token
    // (a share that ends after the panel went is ignored)
    resSel: RES_RETRY, sharingNow: false, shareMsg: SHARE_NONE, shareAt: -1, shareTok: 0, lastLine: '',
  };

  function blip(hi) { if (sfx) sfx.blip(!!hi); }

  // ---- the list and the brief -------------------------------------------------------------------
  function open() {
    let rec = null;
    try { rec = loadRecords(storage); } catch (e) { rec = null; }
    u.edits = loadEdits(storage);
    u.codes = [];
    for (let i = 0; i < TEAM_CLUBS.length; i++) {
      const c = club(u.edits, i);
      u.codes.push(c ? c.code : TEAM_CLUBS[i].code);
    }
    u.date = validDate(u.testDate) ? u.testDate : utcDate(Date.now());
    const daily = dailyChallenge(u.date);
    u.rows = daily ? [daily].concat(CHALLENGES) : CHALLENGES.slice();
    u.best = [];
    u.total = 0;
    for (let i = 0; i < u.rows.length; i++) {
      const ch = u.rows[i];
      const b = !rec ? 0 : ch.id === DAILY_ID ? dailyBest(rec, u.date) : challengeStars(rec, ch.id);
      u.best.push(b);
      if (ch.id !== DAILY_ID) u.total += b;
    }
    if (!(u.sel >= 0 && u.sel < u.rows.length)) u.sel = 0;
    u.screen = 'list';
    u.msg = '';
  }

  function brief(i) {
    u.ch = u.rows[i];
    u.chBest = u.best[i];
    u.daily = u.ch.id === DAILY_ID;
    u.screen = 'brief';
  }

  function update() {
    const n = u.rows.length;
    if (u.screen === 'brief') {
      if (input.take(UI.BACK)) { blip(false); u.screen = 'list'; return null; }
      if (input.take(UI.OK)) { blip(true); return { play: u.ch }; }
      return null;
    }
    if (input.take(UI.UP)) { u.sel = (u.sel + n - 1) % n; blip(false); }
    if (input.take(UI.DOWN)) { u.sel = (u.sel + 1) % n; blip(false); }
    if (input.take(UI.BACK)) { blip(false); return 'extras'; }
    if (input.take(UI.OK)) { blip(true); brief(u.sel); }
    return null;
  }

  function draw(r, clock) {
    u.now = clock;
    if (u.screen === 'brief') drawChallengeBrief(r, u);
    else drawChallengeList(r, u);
  }

  // ---- a challenge match ------------------------------------------------------------------------
  function begin(m, ch) {
    u.playing = ch; u.ch = ch;
    u.paused = false; u.pauseIdx = 0;
    u.recorded = false; u.stars = 0; u.newBest = false; u.toast = '';
    u.resSel = RES_RETRY; u.sharingNow = false; u.shareMsg = SHARE_NONE; u.shareAt = -1; u.shareTok++;
    let rec = null;
    try { rec = loadRecords(storage); } catch (e) { rec = null; }
    u.bestWas = !rec ? 0 : ch.id === DAILY_ID ? dailyBest(rec, ch.date) : challengeStars(rec, ch.id);
    u.resBest = u.bestWas;
  }

  // The match is over: its stars into the records (once; a better result only).
  function matchDone(m) {
    if (u.recorded || u.playing === null) return;
    u.recorded = true;
    const ch = u.playing;
    u.stars = starsFor(ch, endState(m, ch));
    if (u.stars > u.resBest) u.resBest = u.stars;
    try {
      const rec = loadRecords(storage);
      const res = recordChallenge(rec, ch.id, u.stars, ch.date);
      storeRecords(storage, rec);
      u.newBest = res.best && u.stars > 0;
      u.resBest = ch.id === DAILY_ID ? dailyBest(rec, ch.date) : challengeStars(rec, ch.id);
      if (res.newAchievements.length) {
        const a = achievement(res.newAchievements[0]);
        if (a) u.toast = 'ACHIEVEMENT! ' + a.name;
      }
    } catch (e) { /* records never stop the game */ }
  }

  // The result panel takes OK (and so SHARE's hook) from OK_GUARD after it shows; SHARE needs a star.
  function shareOpen(m) {
    return u.playing !== null && !u.paused && u.stars > 0 && matchOver(m) && m.stateT >= RESULT_DELAY + OK_GUARD;
  }

  function updateMatch(m) {
    const res = stepMatchUi(m);
    // SHARE's press-time hook: only while the result panel can share, never in play
    if (res === null && shareOpen(m)) input.onActivate = activate;
    else if (input.onActivate === activate) input.onActivate = null;
    return res;
  }

  function sharing(m) { return input.onActivate === activate && shareOpen(m); }

  function say(msg) { u.shareMsg = msg; u.shareAt = -1; }

  // input.onActivate on the result panel: called inside a key press (no arguments: ENTER, SPACE or
  // J) or a menu tap's touchend (its view x, y). A press with SHARE selected (and no cursor move
  // waiting) or a tap on the SHARE row shares now and is handled (true): no UI edge, so no RETRY;
  // the key is let go as far as play is concerned. Any other tap makes RETRY the selection (a tap
  // on RETRY retries, as before) and goes the usual way (false).
  function activate(x, y) {
    if (u.playing === null || u.stars <= 0) return false;
    if (x === undefined) {
      if (u.resSel !== RES_SHARE || input.ui[UI.UP] || input.ui[UI.DOWN]) return false;
    } else if (!(x >= SHARE_HIT[0] && x < SHARE_HIT[0] + SHARE_HIT[2] && y >= SHARE_HIT[1] && y < SHARE_HIT[1] + SHARE_HIT[3])) {
      u.resSel = RES_RETRY;
      return false;
    }
    u.resSel = RES_SHARE;
    input.dropOk();
    if (!u.sharingNow) startShare();
    return true;
  }

  // The share itself (src/share.js), started inside the user's event; its outcome is said when it
  // comes, if this panel is still up.
  function startShare() {
    const ch = u.playing, tok = u.shareTok;
    const line = ch.id === DAILY_ID ? dailyLine(ch.date, u.stars) : challengeLine(ch.name, u.stars);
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

  function stepMatchUi(m) {
    if (matchOver(m)) {
      if (m.stateT <= RESULT_DELAY) return null;
      const up = input.take(UI.UP), down = input.take(UI.DOWN);
      if ((up || down) && u.stars > 0) { u.resSel = u.resSel === RES_RETRY ? RES_SHARE : RES_RETRY; blip(false); }
      // OK from OK_GUARD after the panel shows (1b: a shot pressed at the whistle does not skip it)
      if (m.stateT >= RESULT_DELAY + OK_GUARD && input.takeOk()) {
        if (u.resSel !== RES_SHARE || u.stars <= 0) { blip(true); return 'retry'; }
        // SHARE reached here: not from a key press or a tap (those share in their own event, see
        // activate), so a pad's A: a browser will not share for it
        blip(false);
        if (!u.sharingNow) say(SHARE_PAD);
        return null;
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
    if (input.take(UI.PAUSE)) { u.paused = true; u.pauseIdx = 0; blip(false); input.take(UI.BACK); input.take(UI.OK); return null; }
    if (m.state === ST.HALFTIME && m.stateT >= OK_GUARD && input.takeOk()) m.skip = true;
    return null;
  }

  // The target line: not in or before a shoot-out, nor once the match is over.
  function drawTarget(r, m) {
    const ch = u.playing;
    if (ch === null || m.state === ST.PENS || m.pensDue || m.state === ST.FULLTIME) return;
    drawTargetLine(r, ch, liveStars(ch, m));
  }

  function drawPause(r) { drawChallengePause(r, u); }

  function drawResult(r, m, clock) {
    if (u.playing === null) return;
    // SHARE's message: up for SHARE_MSG_TIME s from the frame it is first drawn
    if (u.shareMsg !== SHARE_NONE) {
      if (u.shareAt < 0) u.shareAt = clock;
      else if (clock - u.shareAt >= SHARE_MSG_TIME) u.shareMsg = SHARE_NONE;
    }
    drawChallengeResult(r, m, u, clock);
    if (u.toast) drawToast(r, u.toast);
  }

  function pause() { u.paused = true; u.pauseIdx = 0; }

  return {
    open, update, draw, begin, matchDone, updateMatch, sharing, drawTarget, drawPause, drawResult, pause,
    get paused() { return u.paused; },
    get screen() { return u.screen; },
    get challenge() { return u.playing; },
    get edits() { return u.edits; },
    get ui() { return u; },
  };
}
