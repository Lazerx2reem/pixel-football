// Headless playtest of MOMENTS (docs/specs/phase8-2-moments.md): serves the folder with
// `python3 -m http.server` on port 8167 (127.0.0.1 only) and drives the title -> MOMENTS in Chromium
// via Playwright: the list (three chapters, STARS n/36, the second scene LOCKED and saying what
// opens it), a brief (story, targets, the key hint), a scene (the opening picture frozen 0.6 s, then
// live), a fail (the big word, the result panel with RETRY selected) and RETRY with one key press, R
// at any time, the pause panel, a win (a goal put in: 3 stars, NEW BEST!, NEXT selected) and NEXT to
// the next brief, SHARE (copied: the clipboard is a fake, nothing leaves the page; the hook never
// set during play), ESC back to the title with MOMENTS selected, the best stars surviving a reload;
// every scene's opening picture; a phone (rows tapped, a scene played, RETRY tapped); every frame
// palette-exact, menus at 400x225 and the scene view at 320x180 with no overlapping text; no
// per-frame allocation in a scene played in real time. Screenshots of each.
//
//   node tools/playtest_moments.mjs [outDir]        (default .playtest/moments)
//
// Short by design (under a minute): menus are driven with real key presses, the scenes are stepped
// through window.__pf (simulated time).

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { ROW, toTitleRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../src/share.js';
import { MOMENTS, END_WORD } from '../src/moments/logic.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/moments'));
const PORT = 8167;
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const URL = BASE + '?debug=1';
const MOMENTS_SCREEN = 9, MATCH_SCREEN = 1, TITLE_SCREEN = 0;
const N = MOMENTS.length;          // 11 scenes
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
  R.press = async (key, n = 1, ms = 40) => {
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
  // The frame now: palette, size and (menus) layout via frame_check; on the 320x180 scene view the
  // layout log is checked here. A screenshot.
  R.pal = async (label, noLayout) => {
    const r = await frameRecord(page, (tag ? tag + '-' : '') + label);
    R.pals.push(r);
    if (!r.menu && !noLayout) {
      const lay = await page.evaluate(() => __pf.layout());
      R.hud.push({ label, issues: layoutIssues(lay.items, lay.w, lay.h), texts: lay.items.filter((x) => x.k === 't').length });
    }
    const file = resolve(OUT, `${tag ? tag + '-' : ''}${String(R.shot++).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path: file });
    R.files.push(file);
    return r;
  };
  R.st = () => page.evaluate(() => {
    const mo = __pf.moments, u = mo.ui, s = mo.session, m = __pf.match;
    return {
      app: __pf.app.screen, menu: __pf.app.menu, mode: __pf.app.mode, moment: __pf.app.moment ? __pf.app.moment.id : null,
      screen: mo.screen, sel: u.sel, best: Array.from(u.best), open: Array.from(u.open), total: u.total, msg: u.msg,
      frozen: mo.frozen(), freeze: s.freeze, t: s.t, over: s.over, why: s.why, stars: s.stars, pt: s.pt, paused: u.paused, pauseIdx: u.pauseIdx,
      resSel: u.resSel, resOk: Array.from(u.resOk), newBest: u.newBest, shareMsg: u.shareMsg, hook: __pf.input.onActivate !== null,
      ballX: m.ball.x, ballY: m.ball.y, mtime: m.time, recorded: __pf.app.recorded, stored: localStorage.getItem('floodlight-fives.moments.v1'),
      today: u.today, daily: u.daily ? u.daily.title : null, dayStars: u.dayStars, dayStreak: u.dayStreak, isDaily: u.isDaily, streakUp: u.streakUp,
    };
  });
  return R;
}

// In the page: step until the scene is over (nobody touches anything), then on past the big word.
function stepToResult(extra) {
  const mo = __pf.moments;
  let g = 0;
  while (!mo.over && g++ < 3000) __pf.step(1);
  __pf.step(extra);
  return { over: mo.over, why: mo.session.why, pt: mo.session.pt };
}
// In the page: past the opening picture, then a goal for us (the ball sent into the goal we attack,
// the keeper moved aside), stepped until the scene sees it.
function goalNow() {
  const mo = __pf.moments, m = __pf.match, b = m.ball, t0 = m.teams[0];
  let g = 0;
  while (mo.frozen() && g++ < 200) __pf.step(1);
  __pf.step(6);
  const gx = 512, p = t0.players[3];
  const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
  b.owner = null; b.x = b.px = gx - 30; b.y = b.py = 200; b.z = 0; b.vx = 300; b.vy = 0; b.vz = 0; b.spin = 0;
  b.out = false; b.inGoal = 0; b.lastTouch = p; t0.lastTouch = p; b.shotId++;
  g = 0; while (!mo.over && g++ < 240) __pf.step(1);
  __pf.step(60);
  return { over: mo.over, why: mo.session.why, stars: mo.session.stars };
}
// In the page: a fake clipboard (logged in window.__shareLog; nothing leaves the page), no share sheet.
function fakeShare() {
  window.__shareLog = [];
  Object.defineProperty(navigator, 'clipboard', { value: { writeText(t) { __shareLog.push(t); return Promise.resolve(); } }, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0, configurable: true });
}

async function main(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  // The day is fixed (noon UTC on 30 Dec 2026: the day's Moment is BREAKAWAY) and the clock still
  // runs; window.__day moves it on by whole days.
  await ctx.addInitScript(() => {
    const base = Date.UTC(2026, 11, 30, 12), t0 = performance.now();
    window.__day = 0;
    Date.now = () => base + window.__day * 86400000 + (performance.now() - t0);
  });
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
  const rec0 = await page.evaluate(() => JSON.stringify(__pf.records()));

  // ---- title -> MOMENTS: the list, a lock -----------------------------------------------------------
  await toTitleRow(page, R.press, ROW.MOMENTS);
  await R.pal('title', true);      // (the title's own layout is not this suite's)
  await R.press('Enter');
  const s0 = await R.st();
  const tl = await R.texts();
  await R.pal('list');
  check('the title\'s MOMENTS row opens the list: three chapters, eleven scenes, STARS 0/33, only the first open',
    s0.app === MOMENTS_SCREEN && s0.screen === 'list' && s0.total === 0 && s0.open.join('') === '10000000000' &&
    ['THE PARK', 'THE CLUB', 'THE FINAL', '0/9', '0/12', 'STARS 0/33', 'LOCKED'].concat(MOMENTS.map((sc) => sc.name)).every((w) => tl.includes(w)), `screen ${s0.app}/${s0.screen}, open ${s0.open.join('')}`);
  await R.press('ArrowDown');
  const l1 = await R.texts();
  await R.press('Enter');
  const s1 = await R.st();
  check('a locked scene says what opens it and does not open', s1.screen === 'list' && s1.sel === 1 && s1.msg.includes('WIN A STAR IN ONE ON ONE') &&
    l1.includes('LOCKED: WIN A STAR IN ONE ON ONE TO OPEN IT'), s1.msg);
  await R.press('ArrowUp');
  await R.press('Enter');
  const bt = await R.texts();
  await R.pal('brief-one-on-one');
  const s2 = await R.st();
  check('the brief: two story lines, the three targets, the key hint, ENTER - PLAY', s2.screen === 'brief' &&
    ['SUNDAY MORNING', 'SCORE WITHIN 10 SECONDS', 'DO IT ALL YOURSELF: NO PASSES', ' - SPRINT   ', ' - SHOOT', 'ENTER - PLAY'].every((w) => bt.includes(w)), bt.slice(0, 160));

  // ---- a scene: the freeze, a fail, RETRY ------------------------------------------------------------
  await page.evaluate(() => { __pf.app.profile = false; });
  await R.press('Enter');
  const fz = await page.evaluate(() => {
    const mo = __pf.moments, m = __pf.match, x = m.ball.x, y = m.ball.y, f = mo.session.freeze;
    return { frozen: mo.frozen(), f, x, y, id: __pf.app.moment.id, screen: __pf.app.screen, hook: __pf.input.onActivate !== null, mt: m.time };
  });
  await R.pal('scene-01-opening');
  const fz2 = await page.evaluate(() => {
    const mo = __pf.moments, m = __pf.match, x = m.ball.x;
    let n = 0;
    while (mo.frozen() && n < 100) { __pf.step(1); n++; }
    const still = m.ball.x === x;
    __pf.step(20);
    return { n, still, live: !mo.frozen() && mo.session.t > 0, moved: m.ball.x !== x, mt: m.time };
  });
  check('ENTER plays: the scene opens frozen (0.6 s, nothing moves), then goes live; the match clock never runs; no share hook in play',
    fz.screen === MATCH_SCREEN && fz.id === 'one-on-one' && fz.frozen && fz.f > 0.4 && fz2.still && fz2.live && fz2.mt === fz.mt && !fz.hook,
    `freeze ${f1(fz.f)} s left at the first frame, ${fz2.n} ticks still; live ${fz2.live}`);
  const r1 = await page.evaluate(stepToResult, 70);
  const sF = await R.st();
  const ft = await R.texts();
  // (the selected row's own words blink, a quarter of a second on and off: wait for a frame with them)
  const retryDrawn = await page.waitForFunction(() => __pf.layout().items.some((x) => x.k === 't' && x.s === 'ENTER - RETRY'), null, { timeout: 3000 }).then(() => true, () => false);
  await R.pal('result-fail');
  // (left alone, ONE ON ONE ends LOST IT, TIME UP or now and then THEY SCORED, by the seed)
  check('left alone it fails: the end word, the result panel, no stars, RETRY selected, NEXT and SHARE not usable, nothing in the records',
    r1.over && sF.stars === 0 && sF.resSel === 1 && sF.resOk.join('') === '0101' && retryDrawn && ft.includes('NO STARS') &&
    ['LOST IT', 'TIME UP', 'THEY SCORED'].includes(END_WORD[r1.why]) && ft.includes(END_WORD[r1.why]) && JSON.stringify(await page.evaluate(() => __pf.records())) === rec0, `why ${r1.why}, rows ${sF.resOk.join('')}, sel ${sF.resSel}`);
  const m0 = await page.evaluate(() => { window.__m0 = __pf.match; return true; });
  await R.press('Enter');
  const sR = await R.st();
  const newM = await page.evaluate(() => __pf.match !== window.__m0);
  check('RETRY: one key press and the scene starts again (a new match, frozen for its 0.6 s, so playing again in under 1 s)',
    m0 && newM && sR.app === MATCH_SCREEN && !sR.over && sR.freeze > 0.3 && sR.freeze <= 0.6 && sR.moment === 'one-on-one', `freeze ${f1(sR.freeze)}`);
  await page.evaluate(() => { __pf.step(60); window.__m0 = __pf.match; });
  await R.press('KeyR');
  const rR = await page.evaluate(() => ({ fresh: __pf.match !== window.__m0, frozen: __pf.moments.frozen() }));
  check('R retries at any time in a scene (not bound to anything by default)', rR.fresh && rR.frozen);

  // ---- pause ----------------------------------------------------------------------------------------
  await page.evaluate(() => { __pf.step(50); });
  await R.press('Escape');
  const pT = await R.texts();
  await R.pal('pause');
  const sP = await R.st();
  await R.press('Escape');
  const sP2 = await R.st();
  check('ESC pauses (RESUME / RETRY / QUIT TO MOMENTS), ESC resumes', sP.paused && pT.includes('QUIT TO MOMENTS') && !sP2.paused);

  // ---- a win: 3 stars, NEW BEST!, NEXT, SHARE --------------------------------------------------------
  await page.evaluate(fakeShare);
  await page.evaluate(() => { window.__m0 = __pf.match; });
  const w = await page.evaluate(goalNow);
  const sW = await R.st();
  const wt = await R.texts();
  await R.pal('result-win');
  check('a goal within 10 s with no pass: 3 stars, NEW BEST!, NEXT selected, all four rows usable; the best stored at once',
    w.over && w.why === 1 && w.stars === 3 && sW.newBest && sW.resSel === 0 && sW.resOk.join('') === '1111' &&
    wt.includes('3 STARS!') && wt.includes('NEW BEST!') && JSON.parse(sW.stored).stars['one-on-one'] === 3,
    `why ${w.why}, stars ${w.stars}, new best ${sW.newBest}, sel ${sW.resSel}, rows ${sW.resOk.join('')}, stored ${sW.stored}`);
  await page.evaluate(() => { __pf.step(30); });
  await R.frames(2);
  const hk = await R.st();
  await R.press('ArrowDown', 2);
  await R.press('Enter');
  await R.frames(4);
  const sS = await R.st();
  const log = await page.evaluate(() => window.__shareLog.slice());
  const shared = await R.texts();
  await R.pal('result-shared');
  const want = S.shareText(S.momentLine('ONE ON ONE', 3));
  check('SHARE (ENTER on it): the line copied from the key press itself (fake clipboard), COPIED said, the panel stays; the hook only on the panel',
    hk.hook && log.length === 1 && log[0] === want && sS.shareMsg === 1 && sS.over && shared.includes('COPIED - PASTE IT TO A FRIEND') &&
    await page.evaluate(() => __pf.match === window.__m0), `${JSON.stringify(log)}`);
  await R.press('ArrowUp', 2);
  await R.press('Enter');
  const sN = await R.st();
  const nt = await R.texts();
  check('NEXT opens the next scene\'s brief (GIVE AND GO, open now); the hook is gone', sN.app === MOMENTS_SCREEN && sN.screen === 'brief' && sN.sel === 1 && nt.includes('GIVE AND GO') && !sN.hook,
    `${sN.app}/${sN.screen}/${sN.sel}`);
  await R.press('Escape');
  const lt = await R.texts();
  await R.pal('list-after');
  const sL = await R.st();
  await R.press('Escape');
  const sT = await R.st();
  check('the list shows the stars (STARS 3/33) and GIVE AND GO open; ESC goes back to the title with MOMENTS selected',
    sL.screen === 'list' && sL.total === 3 && sL.open.join('') === '11000000000' && lt.includes('STARS 3/33') && lt.includes('3/9') && sT.app === TITLE_SCREEN && sT.menu === ROW.MOMENTS,
    `total ${sL.total}, title row ${sT.menu}`);

  // ---- every scene's opening picture ------------------------------------------------------------------
  const pics = [];
  for (let i = 0; i < N; i++) {
    const s = await page.evaluate(async (k) => {
      const L = await import('./src/moments/logic.js');
      __pf.startMoment(L.MOMENTS[k]);
      __pf.step(1);
      return { id: __pf.app.moment.id, frozen: __pf.moments.frozen() };
    }, i);
    await R.pal(`scene-${String(i + 1).padStart(2, '0')}-${s.id}`);
    pics.push(s);
  }
  check('every scene opens on its own picture, frozen', pics.length === N && pics.every((p) => p.frozen) && new Set(pics.map((p) => p.id)).size === N);

  // ---- no per-frame allocation in a scene played in real time -----------------------------------------
  {
    // Warm-up off the clock (as the other suites): every scene stepped to its end several times with
    // random keys held on the human side (moves, passes, shots, sprints, skills) and a render every
    // 4 ticks, the end word and the result panel drawn; then ROUND THE BLOCK (the fridge does not
    // move or tackle: we keep the ball) played with the keyboard in real time.
    // On GitHub's machines (CI set; no graphics card, a frame drawn in software) the warm-up's
    // 100 000 frames take over half an hour, and the check is a speed check there, never counted
    // (tools/ci_suite.mjs): a tenth of the warm-up.
    const WARM = process.env.CI ? 12 : 120;
    await page.evaluate(async (WARM) => {
      __pf.app.profile = false;
      const L = await import('./src/moments/logic.js');
      const dn = __pf.input.down, la = __pf.input.latch;
      let seed = 4242;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      for (let k = 0; k < WARM; k++) {
        __pf.startMoment(L.MOMENTS[(k * 5) % L.MOMENTS.length]);
        let g = 0;
        while (!__pf.moments.over && g++ < 900) {
          if (g % 15 === 0) {
            dn[0] = dn[1] = dn[2] = dn[3] = 0;
            if (rnd() < 0.85) dn[(rnd() * 4) | 0] = 1;
            dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
            dn[10] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[10] = 1;
            const sk = dn[28];
            dn[28] = rnd() < 0.2 ? 1 : 0; if (dn[28] && !sk) la[28] = 1;
            if (rnd() < 0.2) la[8] = 1;
          }
          __pf.drive(1, 1000 / 60);      // the game's own frame: input, ticks, the scene, its HUD
        }
        dn.fill(0); la.fill(0);
        __pf.drive(80, 1000 / 60);       // the big word, the result panel
      }
      __pf.startMoment(L.momentById('round-the-block'));
    }, WARM);
    // and a few seconds in real time with real keys before measuring
    for (const k of ['KeyS', 'KeyW', 'KeyS', 'KeyW', 'KeyS', 'KeyW']) { await page.keyboard.down(k); await sleep(400); await page.keyboard.up(k); }
    await page.evaluate(() => { __pf.startMoment(__pf.app.moment); });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const windows = [];
    for (let i = 0; i < 8; i++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      for (const k of ['KeyS', 'KeyW', 'KeyS']) { await page.keyboard.down(k); await sleep(400); await page.keyboard.up(k); }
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
      const all = [...mine.entries()].sort((x, y) => y[1] - x[1]).filter(([k]) => !isEvent(k));
      const hot = all.reduce((t, e) => t + e[1], 0), mom = all.filter(([k]) => k.startsWith('moments/')).reduce((t, e) => t + e[1], 0);
      windows.push({ frames: Math.max(1, fr1 - fr0), hot, mom, top: all.slice(0, 3), momTop: all.filter(([k]) => k.startsWith('moments/')) });
      await page.evaluate(() => { __pf.startMoment(__pf.app.moment); });
    }
    await cdp.detach();
    for (const [i, win] of windows.entries()) {
      console.log(`      scene window ${i + 1}: ${win.frames} frames, game loop ${win.hot} B (${f1(win.hot / win.frames)} B/frame)`);
      for (const [k, v] of win.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
      for (const [k, v] of win.momTop) console.log(`        ${String(v).padStart(7)} B  ${k} (moments)`);
    }
    // (the best window, as the other suites: V8 optimises the frame loop some seconds into real play, and
    // until then it boxes numbers everywhere, in an ordinary match far more than in a scene)
    const best = Math.min(...windows.map((x) => x.hot / x.frames)), mom = Math.min(...windows.map((x) => x.mom));
    check('no per-frame allocation in a scene played in real time (the HUD drawn every frame)', best < 32 && mom === 0,
      `best window ${f1(best)} B/frame (pass under 32); src/moments/ at best ${mom} B`);
  }

  // ---- the day's Moment ------------------------------------------------------------------------------
  {
    const toDay = async () => { for (let i = 0; i < 12 && (await R.st()).sel !== -1; i++) await R.press('ArrowUp'); };
    await page.evaluate(() => { __pf.toMoments(0); });
    await R.frames(3);
    await R.press('Escape');                     // (toMoments(0) opens ONE ON ONE's brief: back to the list, on its row)
    const a0 = await R.st();
    await R.press('ArrowUp');
    const a1 = await R.st();
    const lt = await R.texts();
    await R.pal('daily-list');
    await R.press('ArrowUp');
    const a2 = await R.st();
    await R.press('ArrowDown');
    const a3 = await R.st();
    check('the day\'s Moment is the row above the story (DAILY - 30 DEC, BREAKAWAY, NEW, no stars): UP from ONE ON ONE selects it, UP again wraps to THE FINAL, DOWN comes back',
      a0.screen === 'list' && a0.sel === 0 && a1.sel === -1 && a2.sel === N - 1 && a3.sel === -1 && a1.today === '2026-12-30' && a1.daily === 'BREAKAWAY' && a1.dayStars === 0 && a1.dayStreak === 0 &&
      ['DAILY - 30 DEC', 'BREAKAWAY', 'NEW', 'ONE NEW MOMENT A DAY, THE SAME FOR EVERYONE. START A STREAK.'].every((w) => lt.includes(w)), `sel ${a0.sel} ${a1.sel} ${a2.sel} ${a3.sel}, ${a1.today} ${a1.daily}`);
    await R.press('Enter');
    const b0 = await R.st();
    const bt2 = await R.texts();
    await R.pal('daily-brief');
    check('its brief: the date, TODAY - BREAKAWAY, two story lines, three targets, NO STAR YET, DAY STREAK 0, new at midnight UTC',
      b0.screen === 'brief' && b0.sel === -1 && ['DAILY - 30 DEC', 'TODAY - BREAKAWAY', 'SCORE', 'NO STAR YET', 'DAY STREAK', 'A NEW ONE EVERY DAY AT MIDNIGHT UTC, THE SAME FOR EVERYONE', 'ENTER - PLAY'].every((w) => bt2.includes(w)),
      bt2.slice(0, 200));
    await R.press('Enter');
    const p0 = await R.st();
    const w = await page.evaluate(goalNow);
    const r0 = await R.st();
    const rt2 = await R.texts();
    await R.pal('daily-result');
    const st0 = JSON.parse(r0.stored);
    check('played and won: a star or more, DAY STREAK 1 on the result, no NEXT (RETRY, SHARE and LIST usable), the day stored beside the story\'s stars, nothing in the records',
      p0.app === MATCH_SCREEN && p0.moment === 'daily' && p0.isDaily && w.over && w.stars > 0 && r0.streakUp && r0.dayStreak === 1 && r0.dayStars === w.stars && r0.resOk.join('') === '0111' &&
      rt2.includes('DAY STREAK') && rt2.includes('DAILY - 30 DEC') && st0.daily && st0.daily.last === '2026-12-30' && st0.daily.stars === w.stars && st0.daily.streak === 1 && st0.daily.best === 1 &&
      st0.stars['one-on-one'] === 3 && JSON.stringify(await page.evaluate(() => __pf.records())) === rec0, `stars ${w.stars}, rows ${r0.resOk.join('')}, stored ${r0.stored}`);
    await page.evaluate(() => { __pf.toMoments(-1); });
    await R.frames(3);
    const c0 = await R.st();
    const ct = await R.texts();
    check('back on the list: the day\'s row still selected, its stars shown, NEW gone, the streak under the list; the story\'s total unchanged',
      c0.screen === 'list' && c0.sel === -1 && c0.dayStars === w.stars && !ct.split(' | ').includes('NEW') && ct.includes('DAY STREAK: 1 - YOUR LONGEST: 1. A NEW MOMENT EVERY DAY.') && c0.total === a0.total, ct.slice(0, 160));
    // the next day: another Moment, NEW again, the streak still standing; a day missed ends it
    await page.evaluate(() => { window.__day = 1; __pf.toMoments(-1); });
    await R.frames(3);
    const n1 = await R.st();
    const nt1 = await R.texts();
    await R.pal('daily-next-day');
    await page.evaluate(() => { window.__day = 3; __pf.toMoments(-1); });
    await R.frames(3);
    const n3 = await R.st();
    check('the next day (31 Dec): another Moment (PICKPOCKET), NEW, no stars, the streak still 1; two days later it is gone and the longest stays stored',
      n1.today === '2026-12-31' && n1.daily === 'PICKPOCKET' && n1.dayStars === 0 && n1.dayStreak === 1 && nt1.includes('DAILY - 31 DEC') && nt1.split(' | ').includes('NEW') &&
      n3.today === '2027-01-02' && n3.dayStars === 0 && n3.dayStreak === 0 && JSON.parse(n3.stored).daily.best === 1, `${n1.today} ${n1.daily} streak ${n1.dayStreak}; ${n3.today} streak ${n3.dayStreak}`);
    await page.evaluate(() => { window.__day = 0; __pf.toMoments(-1); });
    await R.frames(3);
    await toDay();
  }

  // ---- the best stars survive a reload ---------------------------------------------------------------
  const before = (await R.st()).best.join('');
  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => { __pf.toMoments(-1); });
  await R.frames(2);
  const sRl = await R.st();
  check('the best stars survive a reload (as before it, ONE ON ONE 3, GIVE AND GO open); moments never counted as matches',
    sRl.best.join('') === before && sRl.best[0] === 3 && sRl.open[1] === 1 && JSON.stringify(await page.evaluate(() => __pf.records())) === rec0, `best ${before} -> ${sRl.best.join('')}`);

  // ---- palette, sizes, layout, errors -----------------------------------------------------------------
  frameSummary(R.pals, check);
  const bad = R.pals.filter((p) => p.off > 0);
  check(`every frame palette-exact (${R.pals.length} frames)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  const hb = R.hud.filter((h) => h.issues.length);
  check(`no overlapping or out-of-frame text on the scene view (${R.hud.length} frames)`, hb.length === 0,
    hb.map((h) => `${h.label}: ${h.issues.slice(0, 2).join('; ')}`).join(' | '));
  check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
}

// ---- a phone: rows tapped, a scene, RETRY tapped -------------------------------------------------------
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
  const at = (x, y) => page.evaluate(([a, b]) => {
    const r = __pf.renderer, c = r.canvas, rc = c.getBoundingClientRect(), k = rc.width / c.width;
    return { x: rc.left + (r.viewX + a * r.viewScale) * k, y: rc.top + (r.viewY + b * r.viewScale) * k };
  }, [x, y]);
  const tap = async (p) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y, id: 1 }] });
    await sleep(40);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await R.frames(10);
  };
  const hits = () => page.evaluate(async () => {
    const { HIT } = await import('./src/ui.js');
    __pf.render();
    const out = [];
    for (let i = 0; i < HIT.n; i++) out.push({ x: HIT.x[i], y: HIT.y[i], w: HIT.w[i], h: HIT.h[i], kind: HIT.kind[i], a: HIT.a[i], sel: HIT.sel[i] });
    return out;
  });
  const mid = (h) => at(h.x + h.w / 2, h.y + h.h / 2);
  await tap(await at(160, 90));
  await page.evaluate(() => { __pf.toMoments(-1); });
  await R.frames(3);
  // (the rows: the day's Moment, then the eleven; ONE ON ONE is the selected one)
  const rows = (await hits()).filter((h) => h.kind === 0);
  await tap(await mid(rows.find((h) => h.sel) || rows[1]));
  const b1 = await R.st();
  await R.pal('brief-touch');
  const play = (await hits()).find((h) => h.kind === 3 && h.a === 4);
  if (play) await tap(await mid(play));
  const p1 = await R.st();
  const mode = await page.evaluate(() => __pf.touchMode() === __pf.TOUCH.PLAY);
  await page.evaluate(stepToResult, 70);
  await R.frames(2);
  await R.pal('result-touch');
  const rt = (await hits()).find((h) => h.kind === 0 && h.sel);
  await page.evaluate(() => { window.__m0 = __pf.match; });
  if (rt) await tap(await mid(rt));
  const p2 = await R.st();
  const fresh = await page.evaluate(() => __pf.match !== window.__m0);
  check('a phone: a tap on the selected first row opens its brief, ENTER - PLAY tapped plays (the touch controls on the pitch), RETRY tapped on the result plays again',
    rows.length === N + 1 && rows[1].sel === 1 && b1.screen === 'brief' && !!play && p1.app === MATCH_SCREEN && p1.moment === 'one-on-one' && mode && !!rt && fresh && p2.app === MATCH_SCREEN && !p2.over,
    `rows ${rows.length}, ${b1.screen}, play ${!!play}, ${p1.app}, retry ${!!rt}/${fresh}`);
  const bad = R.pals.filter((p) => p.off > 0 || !p.sizeOk);
  const hb = R.hud.filter((h) => h.issues.length);
  check('a phone: palette-exact, the right sizes, no overlapping text', bad.length === 0 && hb.length === 0 && errors.length === 0,
    bad.map((p) => `${p.label} ${p.off} ${p.w}x${p.h}`).concat(hb.map((h) => h.issues[0]), errors).join(', '));
  await ctx.close();
}

const T0 = Date.now();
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
  console.error('playtest_moments crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed in ${((Date.now() - T0) / 1000).toFixed(0)} s; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
