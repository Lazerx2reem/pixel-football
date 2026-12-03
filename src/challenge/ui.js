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
//                        ENTER goes on; at the end, once the result is up, ENTER - RETRY, ESC - BACK)
//     drawTarget(r, m)   the HUD's target line (drawn before drawHud, so the markers stay on top)
//     drawPause(r)       the pause panel;  drawResult(r, m, clock)   the result panel and its toast
//     pause()            paused from outside (the tab hidden)
//     paused, screen, ui, challenge (the one playing), edits
//   }
// A challenge is never a match in the records: matchDone stores its stars (only a better result)
// and CHALLENGER (3 stars), nothing else. The in-match calls are allocation-free (the strings are
// the challenge's prebuilt lines and constants; liveStars reads the match).

import { UI, OK_GUARD } from '../input.js';
import { drawToast } from '../ui.js';
import { ST } from '../sim/defs.js';
import { matchOver } from '../sim/match.js';
import { loadRecords, storeRecords, recordChallenge, challengeStars, dailyBest, achievement } from '../records.js';
import { loadEdits, club } from '../teams/teams.js';
import { TEAM_CLUBS } from '../teams/data.js';
import { CHALLENGES, DAILY_ID, utcDate, validDate, dailyChallenge, endState, starsFor, liveStars } from './logic.js';
import { drawChallengeList, drawChallengeBrief, drawTargetLine, drawChallengePause, drawChallengeResult, PAUSE_N } from './screens.js';

export const RESULT_DELAY = 1.6;       // seconds of match over before the result panel (as main.js)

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

  function updateMatch(m) {
    if (matchOver(m)) {
      if (m.stateT <= RESULT_DELAY) return null;
      // OK from OK_GUARD after the panel shows (1b: a shot pressed at the whistle does not skip it)
      if (m.stateT >= RESULT_DELAY + OK_GUARD && input.takeOk()) { blip(true); return 'retry'; }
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
    drawChallengeResult(r, m, u, clock);
    if (u.toast) drawToast(r, u.toast);
  }

  function pause() { u.paused = true; u.pauseIdx = 0; }

  return {
    open, update, draw, begin, matchDone, updateMatch, drawTarget, drawPause, drawResult, pause,
    get paused() { return u.paused; },
    get screen() { return u.screen; },
    get challenge() { return u.playing; },
    get edits() { return u.edits; },
    get ui() { return u; },
  };
}
