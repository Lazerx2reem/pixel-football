// Headless playtest of CHALLENGES (docs/specs/phase6-8-challenges.md section 7): serves the folder
// with `python3 -m http.server` on port 8163 (127.0.0.1 only) and drives EXTRAS -> CHALLENGES in
// Chromium via Playwright: the list (the daily first with today's date, the twelve, STARS n/36),
// the briefs, a challenge played (stepped through window.__pf, a goal put in, the end state
// forced), the target line in the HUD, the pause menu (RESUME / RETRY / QUIT TO CHALLENGES), the
// result panel (stars, NEW BEST!, CHALLENGER, ENTER - RETRY / ESC - BACK), the stars stored and
// shown in the list, RETRY, a worse result kept out, the daily (its best for the day only), the
// shoot-out hiding the target line, a challenge never counting in the match records; the list's
// rows tapped on a phone; SHARE on the result panel (docs/specs/phase8-4-share.md: the row under
// RETRY, the press-time hook, copied / could not share / a closed sheet / a pad's A, the daily's
// line, no row with no stars, a tap on a phone, the hook gone once play starts; navigator.share and
// the clipboard are fakes: nothing is shared); every frame palette-exact, menus at 400x225 with no overlapping text
// (tools/frame_check.mjs), the match view at 320x180 with no overlapping text either; no
// per-frame allocation in a challenge match. Screenshots of each screen. Goal replays and weather
// are off (init scripts; a challenge's own weather is not RANDOM, so it stays).
//
//   node tools/playtest_challenge.mjs [outDir]        (default .playtest/challenge)
//
// Menus are driven with real key presses (each waits for two game frames); simulated time runs
// inside page.evaluate with __pf.step(n).

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { ROW, toExtrasRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../src/challenge/logic.js';
import * as S from '../src/share.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/challenge'));
const PORT = 8163;
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const URL = BASE + '?debug=1';
const DATE = '2026-12-04';            // the daily used from here on (ui.testDate), after today's is checked
mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f1 = (x) => x.toFixed(1);

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

function makeRun(page, tag) {
  const R = { page, shot: 0, pals: [], hud: [], files: [] };
  R.check = check;
  R.press = async (key, n = 1, ms = 50) => {
    for (let i = 0; i < n; i++) {
      const f0 = await page.evaluate(() => (window.__pf ? __pf.app.frames : -1)).catch(() => -1);
      await page.keyboard.press(key);
      if (f0 >= 0) await page.waitForFunction((f) => !window.__pf || __pf.app.frames >= f + 2, f0, { timeout: 5000 }).catch(() => {});
      await sleep(ms);
    }
  };
  R.frames = async (n) => {
    const f0 = await page.evaluate(() => __pf.app.frames);
    await page.waitForFunction((f) => __pf.app.frames >= f, f0 + n, { timeout: 15000 });
  };
  R.boot = () => page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 20000 });
  R.texts = () => page.evaluate(() => __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | '));
  // in the lit half of the blinking prompts (floor(time * 2) odd)
  R.litTexts = () => page.evaluate(() => {
    __pf.app.time = Math.floor(__pf.app.time) + 0.75;
    return __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | ');
  });
  // The frame now: palette, size and (menus) layout via frame_check; on the 320x180 match view
  // the layout log is checked here too (frame_check checks menu screens only). A screenshot.
  R.pal = async (label) => {
    const r = await frameRecord(page, (tag ? tag + '-' : '') + label);
    R.pals.push(r);
    if (!r.menu) {
      const lay = await page.evaluate(() => __pf.layout());
      R.hud.push({ label, issues: layoutIssues(lay.items, lay.w, lay.h), texts: lay.items.filter((x) => x.k === 't').length });
    }
    const file = resolve(OUT, `${tag ? tag + '-' : ''}${String(R.shot++).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path: file });
    R.files.push(file);
    return r;
  };
  // the challenge UI and the match now
  R.st = () => page.evaluate(() => {
    const c = __pf.challenge, u = c.ui, m = __pf.match;
    return {
      app: __pf.app.screen, mode: __pf.app.mode, chal: __pf.app.challenge ? __pf.app.challenge.id : null, screen: c.screen, sel: u.sel,
      rows: u.rows.map((x) => x.id), names: u.rows.map((x) => x.name), best: u.best.slice(), total: u.total, date: u.date,
      paused: u.paused, pauseIdx: u.pauseIdx, recorded: u.recorded, stars: u.stars, newBest: u.newBest, resBest: u.resBest, toast: u.toast,
      score: [m.score[0], m.score[1]], half: m.half, time: m.time, state: m.state, info: m.info ? m.info.map((x) => x.name).join('-') : '',
      appRecorded: __pf.app.recorded,
    };
  });
  R.records = () => page.evaluate(() => __pf.records());
  // the hit regions registered by the last render (src/ui.js HIT)
  R.hits = () => page.evaluate(async () => {
    const { HIT } = await import('./src/ui.js');
    __pf.render();
    const out = [];
    for (let i = 0; i < HIT.n; i++) out.push({ x: HIT.x[i], y: HIT.y[i], w: HIT.w[i], h: HIT.h[i], kind: HIT.kind[i], a: HIT.a[i], sel: HIT.sel[i] });
    return out;
  });
  return R;
}

// In the page: play on to live play, then a goal for team 0 (the ball sent into the goal it
// attacks, past a keeper moved aside), stepped until it counts.
function goalForUs() {
  const { ST } = __pf, m = __pf.match, b = m.ball, t0 = m.teams[0];
  let g = 0;
  while (m.state !== ST.PLAY && g++ < 900) { m.skip = true; __pf.step(1); }
  const gx = t0.side > 0 ? 512 : 64, p = t0.players[3];
  const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
  b.owner = null; b.x = b.px = gx - t0.side * 40; b.y = b.py = 192; b.z = 0; b.vx = t0.side * 300; b.vy = 0; b.vz = 0; b.spin = 0;
  b.out = false; b.inGoal = 0; b.lastTouch = p; t0.lastTouch = p; b.shotId++;
  g = 0; while (m.state !== ST.GOAL && g++ < 240) __pf.step(1);
  __pf.step(30);
  const gl = m.glog;
  return { goal: m.state === ST.GOAL, score: [m.score[0], m.score[1]], n: gl.n, team: gl.team[0], min: gl.min[0], scorer: m.pname ? m.pname[gl.scorer[0]] : '' };
}

// In the page: the end state forced (the score set, the clock run down in live play), then on
// past full time to the result panel (it shows 1.6 s after, OK from 2.0 s; a shoot-out if one is due is played
// out by stepping when `pens`). score: [a, b] or null to keep it.
function endWith(score) {
  const { ST } = __pf, m = __pf.match, inp = __pf.input;
  inp.down.fill(0); inp.latch.fill(0);
  let g = 0;
  while (m.state !== ST.PLAY && g++ < 900) { m.skip = true; __pf.step(1); }
  if (score) { m.score[0] = score[0]; m.score[1] = score[1]; }
  m.time = 0.25;
  g = 0;
  while (m.state !== ST.FULLTIME && g++ < 3000) { m.skip = true; __pf.step(1); }
  __pf.step(126);     // 2.1 s: the panel shows from 1.6 s and takes OK from 2.0 s (1b's OK_GUARD)
  return { full: m.state === ST.FULLTIME, score: [m.score[0], m.score[1]] };
}

// In the page: fakes for the clipboard and the share sheet (nothing leaves the page). Each call is
// logged in window.__shareLog; window.__shareMode says how they answer (clip: 'ok' | 'no'; share:
// 'ok' or the error's name; touch: navigator.maxTouchPoints).
function fakeShare() {
  window.__shareLog = [];
  window.__shareMode = { clip: 'ok', share: 'ok', touch: navigator.maxTouchPoints };
  const clip = {
    writeText(t) {
      __shareLog.push(['clip', t]);
      return __shareMode.clip === 'ok' ? Promise.resolve() : Promise.reject(new DOMException('refused', 'NotAllowedError'));
    },
  };
  Object.defineProperty(navigator, 'clipboard', { value: clip, configurable: true });
  Object.defineProperty(navigator, 'share', {
    value: (d) => {
      __shareLog.push(['share', d.text]);
      return __shareMode.share === 'ok' ? Promise.resolve() : Promise.reject(new DOMException('closed', __shareMode.share));
    },
    configurable: true,
  });
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => __shareMode.touch, configurable: true });
}
// In the page: the result panel's SHARE state.
function shareState() {
  const u = __pf.challenge.ui, m = __pf.match, inp = __pf.input;
  return {
    sel: u.resSel, msg: u.shareMsg, busy: u.sharingNow, hook: inp.onActivate !== null, sharing: __pf.challenge.sharing(m),
    log: window.__shareLog ? __shareLog.slice() : [], same: m === window.__m0, app: __pf.app.screen, over: m.state === __pf.ST.FULLTIME,
    chal: __pf.app.challenge ? __pf.app.challenge.id : null, ok: inp.ui[4], enterLatch: inp.latch[17], enterDown: inp.down[17],
  };
}
const MSG_COPIED = 'COPIED - PASTE IT TO A FRIEND', MSG_FAILED = 'COULD NOT SHARE', MSG_PAD = 'PRESS ENTER OR TAP TO SHARE';

async function main(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  const errors = [], badRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => badRequests.push(r.url() + ' ' + (r.failure() ? r.failure().errorText : '')));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(r.url() + ' ' + r.status()); });
  const R = makeRun(page, '');

  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await page.goto(URL);
  await R.boot();
  const rec0 = await R.records();

  // ---- EXTRAS -> CHALLENGES: the list, today's daily ------------------------------------------------
  {
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.EXTRAS);
    await R.frames(2);
    await R.press('Enter');                       // EXTRAS
    await toExtrasRow(page, R.press, 'challenges');
    const help = await page.evaluate(() => __pf.extras.ui.rows[__pf.extras.ui.sel].help);
    await R.press('Enter');                       // CHALLENGES
    const today = L.utcDate(Date.now());
    const s = await R.st();
    const t = await R.texts();
    R.check('EXTRAS -> CHALLENGES opens the list (app screen 8): the daily first, named for today\'s UTC date, then the twelve; STARS 0/36; ENTER / UP/DOWN / ESC prompts',
      s.app === 8 && s.screen === 'list' && s.rows.length === 13 && s.rows[0] === 'daily' && s.names[0] === L.dailyName(today) && s.date === today &&
      s.rows.slice(1).join(',') === L.CHALLENGE_IDS.join(',') && s.total === 0 && t.includes('STARS 0/36') && t.includes('ESC - BACK') && t.includes('ENTER - SEE IT') &&
      !/COMING SOON/.test(help),
      `${s.names[0]} (today ${today}); ${s.names.slice(1, 4).join(', ')}...; help "${help}"`);
    // the rest of the run uses a fixed date
    await page.evaluate((d) => { __pf.challenge.ui.testDate = d; __pf.challenge.open(); }, DATE);
    await R.frames(2);
    await R.pal('challenge-list');
    const hits = await R.hits();
    const rows = hits.filter((h) => h.kind === 0);
    R.check('the list\'s rows are tap targets (hitRow): 13 rows, the selected one flagged, BACK / ENTER prompt keys',
      rows.length === 13 && rows.filter((h) => h.sel).length === 1 && rows[0].sel === 1 && hits.some((h) => h.kind === 3 && h.a === 100) && hits.some((h) => h.kind === 3 && h.a === 4),
      `${rows.length} rows, ${hits.length} regions`);
  }

  // ---- the briefs ---------------------------------------------------------------------------------
  {
    await R.press('ArrowDown');
    await R.press('Enter');
    const s = await R.st();
    const t = await R.texts();
    const c = L.CHALLENGES[0];
    R.check('ENTER on LATE SHOW opens its brief: the situation, the match-up (HOL (YOU) V MAR, ROOKIE, the start, the pitch), the three star targets, NOT PLAYED YET, ENTER - PLAY',
      s.screen === 'brief' && s.app === 8 && t.includes('LATE SHOW') && t.includes(c.brief[0]) && t.includes('HOL') && t.includes('MAR') && t.includes('ROOKIE') &&
      t.includes(L.startText(c)) && t.includes('GRASS - CLEAR - NIGHT') && c.goals.every((g) => t.includes(g[0])) && t.includes('NOT PLAYED YET') && t.includes('ENTER - PLAY'),
      t.slice(0, 160));
    await R.pal('challenge-brief');
    // more briefs for the frame checks: DOWN TO FOUR (4 V 5), IN THE CAGE, SPOT KICKS (penalties)
    const seen = [];
    for (const [id, want] of [['down-to-four', '4 V 5'], ['in-the-cage', 'THE CAGE - INDOORS'], ['spot-kicks', 'PENALTIES']]) {
      await R.press('Escape');
      const sel = await page.evaluate(() => __pf.challenge.ui.sel);
      const to = L.CHALLENGE_IDS.indexOf(id) + 1;
      await R.press('ArrowDown', (to - sel + 13) % 13);
      await R.press('Enter');
      const tt = await R.texts();
      seen.push(tt.includes(want) && tt.includes(L.challengeById(id).name));
      await R.pal('challenge-brief-' + id);
    }
    await R.press('Escape');
    const back = await R.st();
    R.check('the briefs of DOWN TO FOUR (4 V 5), IN THE CAGE (indoors) and SPOT KICKS (penalties) show their rules; ESC goes back to the list',
      seen.every(Boolean) && back.screen === 'list' && back.app === 8, JSON.stringify(seen));
  }

  // ---- play LATE SHOW: the target line, a goal, the end, the result -----------------------------------
  {
    const sel = await page.evaluate(() => __pf.challenge.ui.sel);
    await R.press('ArrowDown', (1 - sel + 13) % 13);
    await R.press('Enter');
    await R.press('Enter');                       // PLAY
    await R.frames(3);
    const s = await R.st();
    const live = await page.evaluate(() => { let g = 0; while (__pf.match.state !== __pf.ST.PLAY && g++ < 600) __pf.step(1); return __pf.match.state; });
    await R.frames(2);
    const t = await R.texts();
    R.check('PLAY starts the challenge: a 1 PLAYER match HOL v MAR at 0-1 in the second half, 50 s on the clock; the target line DRAW FOR 1 STAR under the scoreboard',
      s.app === 1 && s.mode === '1p' && s.chal === 'late-show' && s.score.join('-') === '0-1' && s.half === 2 && Math.abs(s.time - 50) < 0.01 && s.info === 'HOL-MAR' &&
      t.includes('DRAW FOR 1 STAR') && live === 1,
      `${s.info} ${s.score.join('-')} half ${s.half} time ${f1(s.time)}; ${t.slice(0, 120)}`);
    await R.pal('challenge-target');
    const g1 = await page.evaluate(goalForUs);
    await R.frames(2);
    const t1 = await R.texts();
    await R.pal('challenge-goal');
    await page.evaluate(() => { let g = 0; while (__pf.match.state !== __pf.ST.PLAY && g++ < 900) __pf.step(1); });
    await R.frames(2);
    const t2 = await R.texts();
    R.check('a goal: 1-1, GOAL! for HOL with its scorer and minute in the log (the starting goals have none: the HUD names him), and the target line moves on: WIN FOR 2 STARS',
      g1.goal && g1.score.join('-') === '1-1' && t1.includes('GOAL!') && /HOL/.test(t1) && g1.n === 1 && g1.team === 0 && g1.min >= 66 && g1.min <= 67 && !!g1.scorer &&
      t2.includes('WIN FOR 2 STARS') && !t2.includes('DRAW FOR 1 STAR'),
      `${g1.score.join('-')}, ${g1.scorer} ${g1.min}'; ${t1.slice(0, 100)}`);
    // the end: 3-1, a win by two
    const e = await page.evaluate(endWith, [3, 1]);
    await R.frames(3);
    const r = await R.st();
    const lt = await R.litTexts();
    await R.pal('challenge-result');
    const rec = await R.records();
    R.check('the result: 3-1, 3 STARS!, NEW BEST!, ACHIEVEMENT! CHALLENGER, ENTER - RETRY / ESC - BACK',
      e.full && r.recorded && r.appRecorded && r.stars === 3 && r.newBest && r.resBest === 3 && r.toast === 'ACHIEVEMENT! CHALLENGER' &&
      lt.includes('3 STARS!') && lt.includes('NEW BEST!') && lt.includes('ENTER - RETRY') && lt.includes('ESC - BACK') && lt.includes('LATE SHOW') && lt.includes('ACHIEVEMENT! CHALLENGER'),
      `${e.score.join('-')} stars ${r.stars} best ${r.resBest}; ${lt.slice(0, 160)}`);
    const hits = await R.hits();
    R.check('the stars are stored (late-show 3, CHALLENGER unlocked), and not as a match: the match records unchanged; the result\'s RETRY / BACK are tap targets',
      rec.challenges.stars['late-show'] === 3 && rec.ach.includes('challenger') && JSON.stringify(rec.modes) === JSON.stringify(rec0.modes) &&
      rec.scorers.length === 0 && rec.run.best === 0 && rec.cleanSheets === 0 && rec.biggest === null && rec.most === null &&
      hits.some((h) => h.kind === 3 && h.a === 4) && hits.some((h) => h.kind === 3 && h.a === 100),
      `${JSON.stringify(rec.challenges)}; 1p played ${rec.modes['1p'].p}`);
    // SHARE: the row under RETRY; RETRY stays selected
    await page.evaluate(fakeShare);
    await page.evaluate(() => { window.__m0 = __pf.match; });
    const want = S.shareText(S.challengeLine('LATE SHOW', 3));
    const s0 = await page.evaluate(shareState);
    const st0 = await R.litTexts();
    const shareHit = hits.find((h) => h.kind === 3 && h.a === 1);
    R.check('SHARE (3 stars): a row under ENTER - RETRY, RETRY still selected; the press-time hook is set on the panel; the SHARE row is a tap target',
      s0.sel === 0 && s0.hook && s0.sharing && st0.includes('ENTER - RETRY') && /\| SHARE \|/.test(st0) && st0.includes('ESC - BACK') && !!shareHit,
      `sel ${s0.sel}, hook ${s0.hook}; ${st0.slice(st0.indexOf('ENTER - RETRY'), st0.indexOf('ENTER - RETRY') + 60)}`);
    await R.press('ArrowDown');
    const s1 = await page.evaluate(shareState);
    const st1 = await R.litTexts();
    await R.pal('challenge-result-share');
    await R.press('Enter');
    await R.frames(3);
    const s2 = await page.evaluate(shareState);
    const st2 = await R.texts();
    await R.pal('challenge-result-copied');
    R.check('DOWN selects SHARE (ENTER - SHARE); ENTER there copies the line and the address (a desktop: the clipboard), says COPIED - PASTE IT TO A FRIEND, and does nothing else: no RETRY, no OK left over, ENTER let go for play',
      s1.sel === 1 && st1.includes('ENTER - SHARE') && /\| RETRY \|/.test(st1) && s2.log.length === 1 && s2.log[0][0] === 'clip' && s2.log[0][1] === want &&
      st2.includes(MSG_COPIED) && s2.same && s2.app === 1 && s2.chal === 'late-show' && s2.over && s2.ok === 0 && s2.enterLatch === 0 && s2.sel === 1 && s2.hook,
      `${JSON.stringify(s2.log)}; same match ${s2.same}, app ${s2.app}; msg ${s2.msg}`);
    await page.evaluate(() => { __shareMode.clip = 'no'; });
    await R.press('Enter');
    await R.frames(3);
    const s3 = await page.evaluate(shareState);
    const st3 = await R.texts();
    await R.pal('challenge-result-failed');
    R.check('a refused clipboard says COULD NOT SHARE (still on the panel)', s3.log.length === 2 && st3.includes(MSG_FAILED) && !st3.includes(MSG_COPIED) && s3.same && s3.over,
      `${s3.log.length} calls; msg ${s3.msg}`);
    // a touch device: the share sheet, closed by the user = cancelled: nothing said
    await page.evaluate(() => { __shareMode.touch = 5; __shareMode.share = 'AbortError'; });
    await R.press('Enter');
    await R.frames(3);
    const s4 = await page.evaluate(shareState);
    const st4 = await R.litTexts();
    R.check('a touch device uses the share sheet; closing it (AbortError) is a cancel: nothing said, still on the panel with SHARE selected',
      s4.log.length === 3 && s4.log[2][0] === 'share' && s4.log[2][1] === want && s4.msg === 0 && !s4.busy && !st4.includes(MSG_FAILED) && !st4.includes(MSG_COPIED) &&
      st4.includes('ENTER - SHARE') && s4.same && s4.over,
      `${JSON.stringify(s4.log[2])}; msg ${s4.msg}`);
    // a pad's A (no user event: the UI edge alone) does not share, and says how to
    await page.evaluate(() => { __shareMode.touch = 0; __shareMode.clip = 'ok'; __pf.input.ui[4] = 1; });
    await R.frames(3);
    const s5 = await page.evaluate(shareState);
    const st5 = await R.texts();
    await R.pal('challenge-result-pad');
    R.check('a pad\'s A on SHARE (not a user event) shares nothing and says PRESS ENTER OR TAP TO SHARE; no RETRY',
      s5.log.length === 3 && st5.includes(MSG_PAD) && s5.same && s5.over && s5.app === 1,
      `${s5.log.length} calls; msg ${s5.msg}`);
    // back to RETRY (UP), as the rest of the run expects
    await R.press('ArrowUp');
    // RETRY
    await R.press('Enter');
    await R.frames(3);
    const a = await R.st();
    R.check('ENTER - RETRY: the same challenge again from its start (0-1, 50 s, nothing recorded yet)',
      a.app === 1 && a.chal === 'late-show' && a.score.join('-') === '0-1' && Math.abs(a.time - 50) < 0.01 && !a.recorded && !a.appRecorded && a.stars === 0,
      `${a.chal} ${a.score.join('-')} ${f1(a.time)}`);
    const h0 = await page.evaluate(() => ({ hook: __pf.input.onActivate !== null, same: __pf.match === window.__m0 }));
    await page.evaluate(() => { let g = 0; while (__pf.match.state !== __pf.ST.PLAY && g++ < 600) __pf.step(1); });
    await R.frames(3);
    const h1 = await page.evaluate(() => __pf.input.onActivate !== null);
    R.check('the SHARE hook is gone as soon as RETRY starts the match, and stays gone in play', !h0.hook && !h0.same && !h1, `at the retry ${h0.hook}, in play ${h1}`);
    // the pause menu: RESUME / RETRY / QUIT TO CHALLENGES
    await page.evaluate(() => { let g = 0; while (__pf.match.state !== __pf.ST.PLAY && g++ < 600) __pf.step(1); });
    await R.press('Escape');
    const p = await R.st();
    const pt = await R.texts();
    await R.pal('challenge-pause');
    await R.press('ArrowDown', 2);
    await R.press('Enter');
    const q = await R.st();
    const qt = await R.texts();
    await R.pal('challenge-list-stars');
    R.check('ESC pauses (RESUME / RETRY / QUIT TO CHALLENGES); QUIT goes back to the list, on LATE SHOW, now with its 3 stars: STARS 3/36',
      p.paused && pt.includes('RESUME') && pt.includes('RETRY') && pt.includes('QUIT TO CHALLENGES') && q.app === 8 && q.screen === 'list' && q.sel === 1 &&
      q.best[1] === 3 && q.total === 3 && qt.includes('STARS 3/36') && q.chal === null,
      `paused ${p.paused}; back ${q.app}/${q.screen} sel ${q.sel} best ${q.best[1]} total ${q.total}`);
    // a worse result: 1 star, no NEW BEST, the 3 kept; RESUME and Q on the way
    await R.press('Enter'); await R.press('Enter');
    await R.frames(2);
    await R.press('Escape');
    await R.press('Enter');                        // RESUME
    const res = await R.st();
    await page.evaluate(endWith, [1, 1]);
    await R.frames(3);
    const w = await R.st();
    const wt = await R.litTexts();
    const rec2 = await R.records();
    R.check('RESUME goes on; a worse result (1-1, 1 STAR) is no new best: YOUR BEST: 3 STARS, the stored 3 kept, the next target shown',
      !res.paused && res.app === 1 && w.stars === 1 && !w.newBest && w.resBest === 3 && wt.includes('1 STAR') && wt.includes('YOUR BEST: 3 STARS') && !wt.includes('NEW BEST!') &&
      wt.includes('WIN FOR 2 STARS') && rec2.challenges.stars['late-show'] === 3 && w.toast === '',
      `stars ${w.stars}, best ${w.resBest}; ${wt.slice(0, 120)}`);
    await R.press('Escape');
    const b = await R.st();
    R.check('ESC - BACK from the result goes to the list', b.app === 8 && b.screen === 'list', `${b.app}/${b.screen}`);
  }

  // ---- the daily ------------------------------------------------------------------------------------
  {
    const d = L.dailyChallenge(DATE);
    const sel = await page.evaluate(() => __pf.challenge.ui.sel);
    await R.press('ArrowUp', sel);
    await R.press('Enter');
    const t = await R.texts();
    await R.pal('challenge-daily-brief');
    R.check(`the daily's brief: ${d.name}, TODAY'S CHALLENGE, its situation and targets`,
      t.includes(d.name) && t.includes('TODAY\'S CHALLENGE') && t.includes(d.brief[0]) && d.goals.every((g) => t.includes(g[0])) && t.includes(L.startText(d)),
      t.slice(0, 160));
    await R.press('Enter');
    await R.frames(3);
    const s = await R.st();
    await page.evaluate(() => { let g = 0; while (__pf.match.state !== __pf.ST.PLAY && g++ < 600) __pf.step(1); });
    await R.frames(2);
    const tt = await R.texts();
    await R.pal('challenge-daily-target');
    // a 1-star end: the first rule just met
    const r0 = d.rules[0], s0 = d.start.score;
    const end = r0.k === 'scored' ? [s0[0] + r0.n, s0[1]] : r0.k === 'margin' ? [s0[1] + r0.n, s0[1]] : [s0[0], s0[1]];
    await page.evaluate(endWith, end);
    await R.frames(3);
    const r = await R.st();
    const lt = await R.litTexts();
    await R.pal('challenge-daily-result');
    const rec = await R.records();
    R.check(`the daily plays from its start (${d.start.score.join('-')}, ${L.ordinal(d.minute)} minute) with its target line; a 1-star end is stored for the day`,
      s.app === 1 && s.chal === 'daily' && s.score.join('-') === d.start.score.join('-') && tt.includes(d.lines[0]) && r.stars >= 1 && r.newBest &&
      lt.includes(d.name) && rec.challenges.daily.date === DATE && rec.challenges.daily.best === r.stars,
      `end ${end.join('-')} -> ${r.stars} stars; ${JSON.stringify(rec.challenges.daily)}`);
    // SHARE the daily: its own line (the date and the stars, nothing else)
    await page.evaluate(() => { __shareLog.length = 0; __shareMode.clip = 'ok'; __shareMode.touch = 0; });
    await R.press('ArrowDown');
    await R.press('Enter');
    await R.frames(3);
    const ds = await page.evaluate(shareState);
    const dt = await R.texts();
    const dwant = S.shareText(S.dailyLine(DATE, r.stars));
    R.check(`SHARE on the daily's result copies its line: ${JSON.stringify(dwant)}`,
      ds.log.length === 1 && ds.log[0][1] === dwant && dt.includes(MSG_COPIED) && ds.app === 1 && ds.over, JSON.stringify(ds.log));
    await R.press('Escape');
    const l = await R.st();
    const lh = await page.evaluate(() => __pf.input.onActivate !== null);
    R.check('back on the list: the daily shows the day\'s stars; the twelve\'s total leaves the daily out; ESC from SHARE goes back (the hook gone)',
      l.app === 8 && l.best[0] === r.stars && l.total === 3 && !lh,
      `daily ${l.best[0]}, total ${l.total}, hook ${lh}`);
    // a new day: another challenge, no stars yet; the old day's best is not shown for it
    await page.evaluate(() => { __pf.challenge.ui.testDate = '2026-12-05'; __pf.challenge.open(); });
    await R.frames(2);
    const n = await R.st();
    await R.pal('challenge-list-next-day');
    R.check('the next day: DAILY - 5 DEC with no stars, the twelve\'s stars kept', n.names[0] === 'DAILY - 5 DEC' && n.best[0] === 0 && n.best[1] === 3 && n.total === 3,
      `${n.names[0]} ${n.best[0]}`);
    await page.evaluate((dd) => { __pf.challenge.ui.testDate = dd; __pf.challenge.open(); }, DATE);
    await R.frames(2);
  }

  // ---- no stars: no SHARE ------------------------------------------------------------------------------
  {
    await page.evaluate(() => { __pf.startChallenge(__pf.challenge.ui.rows[1]); });
    await R.frames(2);
    await page.evaluate(endWith, [0, 3]);
    await R.frames(3);
    await R.press('ArrowDown');
    const z = await page.evaluate(shareState);
    const zt = await R.litTexts();
    await R.pal('challenge-result-nostars');
    R.check('a result with no stars has no SHARE row (DOWN does nothing; no hook): ENTER - RETRY / ESC - BACK as before',
      z.over && z.sel === 0 && !z.hook && !/SHARE/.test(zt) && zt.includes('NO STARS') && zt.includes('ENTER - RETRY') && zt.includes('ESC - BACK'),
      `sel ${z.sel}, hook ${z.hook}; ${zt.slice(zt.indexOf('NO STARS'), zt.indexOf('NO STARS') + 90)}`);
    await R.press('Escape');
  }

  // ---- the shoot-out hides the target line ------------------------------------------------------------
  {
    await page.evaluate(() => { __pf.startChallenge(__pf.challenge.ui.rows[11]); });
    await R.frames(2);
    const id = await page.evaluate(() => __pf.app.challenge.id);
    await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match;
      let g = 0;
      while (m.state !== ST.PLAY && g++ < 600) __pf.step(1);
      m.time = 0.25;
      g = 0;
      while (m.state !== ST.PENS && g++ < 2000) { m.skip = true; __pf.step(1); }
      __pf.step(30);
    });
    await R.frames(2);
    const t = await R.texts();
    await R.pal('challenge-pens');
    R.check('SPOT KICKS level at full time: a shoot-out, and the target line is hidden while it is on (the tally plate in its place)',
      id === 'spot-kicks' && t.includes('PENALTIES') && !/FOR \d STARS?/.test(t), t.slice(0, 140));
    // Q quits from the pause menu
    await R.press('Escape');
    await R.press('KeyQ');
    const q = await R.st();
    R.check('Q in the pause menu quits to the list', q.app === 8 && q.screen === 'list', `${q.app}/${q.screen}`);
  }

  // ---- never a match in the records -----------------------------------------------------------------
  {
    const rec = await R.records();
    R.check('after every challenge played here, the match records are as they were (modes, run, clean sheets, scorers, biggest, most, shoot-outs)',
      JSON.stringify(rec.modes) === JSON.stringify(rec0.modes) && JSON.stringify(rec.run) === JSON.stringify(rec0.run) && rec.cleanSheets === rec0.cleanSheets &&
      rec.scorers.length === 0 && rec.biggest === null && rec.most === null && JSON.stringify(rec.shootouts) === JSON.stringify(rec0.shootouts),
      JSON.stringify(rec.modes['1p']));
  }

  // ---- no per-frame allocation in a challenge match --------------------------------------------------
  {
    // Warm-up off the clock (as tools/playtest.mjs): challenge matches stepped to full time with
    // pad-mashing on the human side and a render every 8 ticks (the target line, the HUD; four
    // against five in most), then the result panel drawn; then DOWN TO FOUR (a whole half, four
    // against five: the player sitting out parked again after every tick) played with the
    // keyboard in real time and measured in three windows.
    const prof0 = await page.evaluate(() => { const p = __pf.app.profile; __pf.app.profile = false; return p; });
    await page.evaluate(() => {
      const dn = __pf.input.down, la = __pf.input.latch;
      let seed = 12345;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const rows = __pf.challenge.ui.rows;
      for (const k of [3, 4, 3, 9, 3, 1]) {
        __pf.startChallenge(rows[k]); let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {
            dn[0] = dn[1] = dn[2] = dn[3] = 0;
            if (rnd() < 0.85) { dn[(rnd() * 4) | 0] = 1; if (rnd() < 0.4) dn[(rnd() * 4) | 0] = 1; }
            dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
            dn[10] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[10] = 1;
            const sk = dn[28];
            dn[28] = rnd() < 0.25 ? 1 : 0; if (dn[28] && !sk) la[28] = 1;
            if (rnd() < 0.25) la[8] = 1;
            // on the ball: passes and shots of his own (the engine's human-pass and shot code is
            // event code, run a few times a minute: warmed here so it is optimised when measured)
            const m = __pf.match, t0 = m.teams[0];
            if (m.ball.owner === t0.players[t0.selected]) { if (rnd() < 0.5) la[8] = 1; else if (rnd() < 0.4) { dn[9] = 1; la[9] = 1; } }
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
        for (let i = 0; i < 120; i++) { __pf.step(1); if ((i & 3) === 0) __pf.render(); }
      }
      dn.fill(0); la.fill(0);
      __pf.startChallenge(rows[3]);
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = keys[i % 4];
        await page.keyboard.down(k);
        if (i % 3 === 0) await page.keyboard.press('Space');
        if (i % 4 === 1) { await page.keyboard.down('KeyJ'); await sleep(250); await page.keyboard.up('KeyJ'); }
        if (i % 4 === 3) await page.keyboard.press('KeyK');
        await sleep(i % 4 === 1 ? 250 : 500);
        await page.keyboard.up(k);
      }
    };
    await play(36);
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const windows = [];
    for (let i = 0; i < 3; i++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await play(12);
      const prof = await cdp.send('HeapProfiler.stopSampling');
      const fr1 = await page.evaluate(() => __pf.app.frames);
      const mine = new Map();
      (function walk(n) {
        const cf = n.callFrame;
        if (cf.url.includes('/src/') && n.selfSize > 0) {
          const key = `${cf.url.split('/src/')[1]}:${cf.functionName || '(anon)'}:${cf.lineNumber + 1}`;
          mine.set(key, (mine.get(key) || 0) + n.selfSize);
        }
        for (const c of n.children || []) walk(c);
      })(prof.profile.head);
      const all = [...mine.entries()].sort((x, y) => y[1] - x[1]);
      const hotBytes = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      const chalBytes = all.filter(([k]) => k.startsWith('challenge/')).reduce((t, e) => t + e[1], 0);
      windows.push({ frames, hotBytes, chalBytes, perFrame: hotBytes / frames, top: all.filter(([k]) => !isEvent(k)).slice(0, 4) });
    }
    await cdp.detach();
    const st = await page.evaluate(() => ({ chal: __pf.app.challenge ? __pf.app.challenge.id : null, app: __pf.app.screen, state: __pf.match.state, score: [__pf.match.score[0], __pf.match.score[1]] }));
    await page.evaluate((p) => { __pf.app.profile = p; }, prof0);
    for (const [i, win] of windows.entries()) {
      console.log(`      challenge window ${i + 1}: ${win.frames} frames, game loop ${win.hotBytes} B (${f1(win.perFrame)} B/frame)`);
      for (const [k, v] of win.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rates = windows.map((x) => x.perFrame).sort((x, y) => x - y);
    const chal = windows.reduce((t, w) => t + w.chalBytes, 0);
    R.check('no per-frame allocations in a challenge match (DOWN TO FOUR, played with the keyboard in real time; the target line drawn and the player sitting out parked every frame)',
      rates[0] < 32 && chal === 0 && st.chal === 'down-to-four' && st.app === 1,
      `B/frame over three windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32; src/challenge/ sampled ${chal} B in all three; ${st.score.join('-')} so far`);
    await page.evaluate(() => __pf.toChallenges());
  }

  // ---- palette, sizes, layout, errors -----------------------------------------------------------------
  const bad = R.pals.filter((p) => p.off > 0);
  R.check(`every screen palette-exact (${R.pals.length} screens)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  frameSummary(R.pals, R.check);
  const hb = R.hud.filter((h) => h.issues.length);
  R.check(`no overlapping or out-of-frame text on the challenge match view (${R.hud.length} frames, ${R.hud.reduce((t, h) => t + h.texts, 0)} text boxes)`,
    hb.length === 0 && R.hud.every((h) => h.texts > 0), hb.map((h) => `${h.label}: ${h.issues.slice(0, 3).join('; ')}`).join(' | '));
  R.check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  R.check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
  return R.files;
}

// ---- a phone: the list's rows tapped ---------------------------------------------------------------------
async function phone(browser) {
  const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const R = makeRun(page, 'phone');
  await page.goto(URL);
  await R.boot();
  const cdp = await ctx.newCDPSession(page);
  // the menu view (400x225) -> CSS pixels
  const at = (x, y) => page.evaluate(([a, b]) => {
    const r = __pf.renderer, c = r.canvas, rc = c.getBoundingClientRect(), k = rc.width / c.width;
    return { x: rc.left + (r.viewX + a * r.viewScale) * k, y: rc.top + (r.viewY + b * r.viewScale) * k };
  }, [x, y]);
  const tap = async (p) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
    await sleep(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await R.frames(14);
  };
  // a first tap shows the touch controls; then to the list
  await tap(await at(200, 112));
  await page.evaluate((d) => { __pf.challenge.ui.testDate = d; __pf.challenge.open(); __pf.app.screen = 8; }, DATE);
  await R.frames(3);
  const rows = (await R.hits()).filter((h) => h.kind === 0);
  const h3 = rows[3];
  await tap(await at(h3.x + h3.w / 2, h3.y + h3.h / 2));
  const s1 = await R.st();
  await R.pal('challenge-list-touch');
  await tap(await at(h3.x + h3.w / 2, h3.y + h3.h / 2));
  const s2 = await R.st();
  const back = (await R.hits()).find((h) => h.kind === 3 && h.a === 100);
  if (back) await tap(await at(back.x + back.w / 2, back.y + back.h / 2));
  const s3 = await R.st();
  check('a phone: tapping a row of the list selects it, tapping it again opens its brief, the BACK button goes back to the list',
    rows.length === 13 && s1.sel === 3 && s1.screen === 'list' && s2.screen === 'brief' && !!back && s3.screen === 'list' && errors.length === 0,
    `rows ${rows.length}; sel ${s1.sel}/${s1.screen} -> ${s2.screen} -> ${s3.screen}${errors.length ? '; ' + errors[0] : ''}`);
  const pals = R.pals.filter((p) => p.off > 0 || !p.menu);
  check('a phone: the list with the touch controls is palette-exact and laid out at 400x225', pals.length === 0, pals.map((p) => `${p.label} ${p.off} ${p.w}x${p.h}`).join(', '));

  // SHARE tapped on a phone: the share sheet (a fake), from the tap's own touchend
  {
    await page.evaluate(fakeShare);
    await page.evaluate(() => { __pf.startChallenge(__pf.challenge.ui.rows[1]); });
    await R.frames(2);
    await page.evaluate(endWith, [3, 1]);
    await R.frames(3);
    await page.evaluate(() => { window.__m0 = __pf.match; });
    const want = S.shareText(S.challengeLine('LATE SHOW', 3));
    const hs = await R.hits();
    const sh = hs.find((h) => h.kind === 3 && h.a === 1), rt = hs.find((h) => h.kind === 3 && h.a === 4);
    if (sh) await tap(await at(sh.x + sh.w / 2, sh.y + sh.h / 2));
    const p1 = await page.evaluate(shareState);
    const pt1 = await R.texts();
    const n0 = R.pals.length;
    await R.pal('challenge-result-shared-touch');
    await page.evaluate(() => { __shareMode.share = 'AbortError'; });
    if (sh) await tap(await at(sh.x + sh.w / 2, sh.y + sh.h / 2));
    const p2 = await page.evaluate(shareState);
    check('a phone: a tap on SHARE opens the share sheet from the tap itself (SHARED), the panel stays (no RETRY); a second tap, the sheet closed: nothing said',
      !!sh && p1.log.length === 1 && p1.log[0][0] === 'share' && p1.log[0][1] === want && pt1.includes('SHARED') && p1.same && p1.over && p1.sel === 1 &&
      p2.log.length === 2 && p2.msg === 0 && p2.same && p2.over,
      `${JSON.stringify(p1.log)}; msg ${p1.msg} then ${p2.msg}; same ${p1.same}/${p2.same}`);
    if (rt) await tap(await at(rt.x + rt.w / 2, rt.y + rt.h / 2));
    const p3 = await page.evaluate(shareState);
    check('a phone: a tap on RETRY (SHARE selected) retries: a new match, the hook gone', !!rt && !p3.same && !p3.over && !p3.hook && p3.chal === 'late-show' && p3.log.length === 2,
      `same ${p3.same}, over ${p3.over}, hook ${p3.hook}`);
    const tp = R.pals.slice(n0).filter((p) => p.off > 0 || p.menu);
    const hb = R.hud.filter((h) => h.issues.length);
    check('a phone: the result panel with SHARED is palette-exact at 320x180 with no overlapping text', tp.length === 0 && hb.length === 0,
      tp.map((p) => `${p.label} ${p.off}`).concat(hb.map((h) => h.issues[0])).join(', '));
  }
  await ctx.close();
  return R.files;
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  await main(browser);
  await phone(browser);
} catch (e) {
  failed++;
  console.error('playtest_challenge crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
