// Headless playtest of TRAINING (docs/specs/phase3-3-training.md section 6): serves the folder
// with `python3 -m http.server` on port 8153 and drives EXTRAS -> TRAINING in Chromium via
// Playwright: the menu (rows, bests, help, BACK), the tutorial with every step completed by
// scripted input through the real keyboard path (keys held / latched in __pf.input before each
// tick, as a keyboard would), its prompts (keyboard keys; a pad's buttons once a pad was used),
// the pause menu (SKIP STEP / QUIT), GRADUATE; every drill started from the menu, scored by
// scripted input and ended, its result panel (score, best, NEW BEST!, ENTER - AGAIN /
// ESC - BACK) and the records it writes (and does not: no match records); every frame
// palette-exact, menus at 400x225 with no overlapping text, the drill HUD at 320x180 with no
// overlapping text either; no per-frame allocation in a drill. Screenshots of each screen.
// Goal replays and weather are off (init scripts).
//
//   node tools/playtest_training.mjs [outDir]        (default .playtest/training)
//
// Menus are driven with real key presses (each waits for two game frames); simulated time runs
// inside page.evaluate with __pf.step(n).

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIELD } from '../src/config.js';
import * as L from '../src/training/logic.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/training'));
const PORT = 8153;
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const URL = BASE + '?debug=1';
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

// The scripted player, installed in the page: app.tickHook sets the keys for the coming tick
// (input.down held, input.latch pressed since the last tick) from the session's state, and
// input.tick() folds them into the slot as it does real key presses. Keys: WASD 0..3, SPACE 8,
// J 9, K 10 (SPRINT's extra key; left Shift is its default since 6.1b), L 28.
function installDriver(G) {
  const dn = __pf.input.down, la = __pf.input.latch;
  const st = { on: false, n: 0, step: -1, kind: -1, wp: 0, phase: -1 };
  window.__drv = st;
  const GAME = [0, 1, 2, 3, 8, 9, 10, 28];
  function steer(p, x, y, dead) {
    const dx = x - p.x, dy = y - p.y, d = dead || 3;
    if (dx > d) dn[3] = 1; else if (dx < -d) dn[1] = 1;
    if (dy > d) dn[2] = 1; else if (dy < -d) dn[0] = 1;
  }
  __pf.app.tickHook = (m) => {
    if (!st.on) return;                 // (off: the real keyboard's keys are left alone)
    for (const k of GAME) dn[k] = 0;
    if (__pf.app.paused) return;
    const s = __pf.training.session;
    if (s.done) return;
    if (s.kind !== st.kind || s.step !== st.step) { st.kind = s.kind; st.step = s.step; st.n = 0; st.wp = 0; }
    const t0 = m.teams[0], p = t0.players[t0.selected], b = m.ball, n = st.n++ % 120;
    if (s.kind === 0) {
      if (s.phase !== 0) return;
      const q = t0.players[4];
      switch (s.step) {
        case 0: steer(p, s.spot[0], s.spot[1], 1); break;                                   // MOVE
        case 1: dn[3] = 1; dn[10] = 1; break;                                                // SPRINT: D + K held
        case 2: steer(p, q.x, q.y); if (n === 10 && b.owner === p) la[8] = 1; break;         // PASS: SPACE
        case 3: steer(p, G.x1, G.cy - 20); if (n > 10 && n < 13) dn[9] = 1; break;           // SHOOT: tap J
        case 4: steer(p, G.x1, G.cy); if (n > 10 && n < 50) dn[9] = 1; break;                // CURL: hold J
        case 5: steer(p, b.x, b.y, 1); if (Math.hypot(p.x - b.x, p.y - b.y) < 20 && n % 10 === 0) la[10] = 1; break;   // TACKLE: K
        case 6: steer(p, G.x1, G.cy); if (n > 10 && n < 40) { dn[28] = 1; dn[9] = 1; } break; // CHIP: L + J
        case 7:                                                                              // THROUGH: hold L, tap SPACE
          if (b.owner === p) { steer(p, q.x, q.y); if (n > 10 && n < 20) dn[28] = 1; if (n === 15) la[8] = 1; } else dn[3] = 1;
          break;
        default: if (b.owner === p && n === 10) la[28] = 1; dn[3] = 1; break;               // ONE-TWO: tap L, run on
      }
      return;
    }
    if (s.kind === 1) {                                         // gallery: at goal, J held a moment
      const k = st.n % 90;
      steer(p, G.x1, G.cy + (st.n % 180 < 90 ? -22 : 22));
      if (b.owner === p && k > 20 && k < 40) dn[9] = 1;
      return;
    }
    if (s.kind === 2) {                                         // gates: line it up, then SPACE
      if (b.owner !== p) return;
      const q = t0.players[t0.selected === 3 ? 4 : 3], g = s.gate;
      const gx = (g[0] + g[2]) / 2, gy = (g[1] + g[3]) / 2;
      const dx = gx - q.x, dy = gy - q.y, d = Math.hypot(dx, dy) || 1;
      const tx = gx + dx / d * 40, ty = gy + dy / d * 40;
      if (Math.hypot(tx - p.x, ty - p.y) > 5) steer(p, tx, ty, 2);
      else { steer(p, q.x, q.y); if (st.n % 15 === 0) la[8] = 1; }
      return;
    }
    if (s.kind === 3) {                                         // slalom: the waypoints
      const w = G.route[Math.min(st.wp, G.route.length - 1)];
      if (st.wp >= G.route.length) return;
      steer(p, w[0], w[1], 2);
      if (Math.hypot(w[0] - p.x, w[1] - p.y) < 8) st.wp++;
      return;
    }
    const pk = m.pk;                                            // penalty practice
    if (!pk) return;
    const k = st.n % 90;
    if (pk.kt === 0) { dn[3] = 1; if (st.n % 200 < 100) dn[0] = 1; else dn[2] = 1; if (k > 30 && k < 60) dn[9] = 1; }
    else if (pk.phase !== 0 && st.n % 50 === 0) { la[8] = 1; dn[st.n % 100 < 50 ? 0 : 2] = 1; }
  };
}

function makeRun(page) {
  const R = { page, shot: 0, pals: [], hud: [] };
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
    await page.waitForFunction((f) => __pf.app.frames >= f, f0 + n, { timeout: 10000 });
  };
  R.boot = () => page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 15000 });
  R.texts = () => page.evaluate(() => __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | '));
  // in the lit half of the blinking prompts (floor(time * 2) odd)
  R.litTexts = () => page.evaluate(() => {
    __pf.app.time = Math.floor(__pf.app.time) + 0.75;
    return __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | ');
  });
  // The frame now: palette, size and (menus) layout via frame_check; on the 320x180 drill view
  // the layout log is checked here too (frame_check checks menu screens only). A screenshot.
  R.pal = async (label) => {
    const r = await frameRecord(page, label);
    R.pals.push(r);
    if (!r.menu) {
      const lay = await page.evaluate(() => __pf.layout());
      R.hud.push({ label, issues: layoutIssues(lay.items, lay.w, lay.h), texts: lay.items.filter((x) => x.k === 't').length });
    }
    const file = resolve(OUT, `${String(R.shot++).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path: file });
    R.files.push(file);
    return r;
  };
  R.files = [];
  R.tr = () => page.evaluate(() => {
    const t = __pf.training, s = t.session, u = t.ui;
    return { app: __pf.app.screen, training: __pf.app.training, mode: __pf.app.mode, sel: u.sel, kind: s.kind, step: s.step, phase: s.phase,
      done: s.done, score: s.score, ok: Array.from(s.stepOk), paused: u.paused, pauseIdx: u.pauseIdx, best: u.best, newBest: u.newBest,
      toast: u.toast, saves: s.saves, kicks: s.kicks, misses: s.misses, t: s.t, recorded: u.recorded };
  });
  R.records = () => page.evaluate(() => __pf.records());
  return R;
}

async function main(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  const errors = [], badRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => badRequests.push(r.url() + ' ' + (r.failure() ? r.failure().errorText : '')));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(r.url() + ' ' + r.status()); });
  const R = makeRun(page);
  // the slalom's route: each cone on its side, out and back
  const route = [];
  for (let i = 0; i < L.SLALOM_N; i++) route.push([L.slalomConeX(i), FIELD.cy + L.slalomSide(i, true) * 14]);
  route.push([L.SLALOM_TURN + 10, FIELD.cy]);
  for (let i = L.SLALOM_N - 1; i >= 0; i--) route.push([L.slalomConeX(i), FIELD.cy + L.slalomSide(i, false) * 14]);
  route.push([L.SLALOM_START - 20, FIELD.cy]);
  const G = { x1: FIELD.x1, cy: FIELD.cy, route };

  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await page.goto(URL);
  await R.boot();
  await page.evaluate(installDriver, G);
  const drv = (on) => page.evaluate((v) => { window.__drv.on = v; __pf.input.down.fill(0); __pf.input.latch.fill(0); }, on);
  const rec0 = await R.records();

  // ---- EXTRAS -> TRAINING: the menu --------------------------------------------------------------
  const toTraining = async () => {
    await page.evaluate(() => { __pf.title(); __pf.app.menu = 6; });
    await R.frames(2);
    await R.press('Enter');                            // EXTRAS
    const sel = await page.evaluate(() => __pf.extras.ui.sel);
    await R.press('ArrowUp', sel);                     // TRAINING is the first row
    await R.press('Enter');
  };
  {
    await toTraining();
    const u = await R.tr();
    const t = await R.texts();
    await R.pal('training-menu');
    const lay = await page.evaluate(() => __pf.layout());
    const tx = lay.items.filter((x) => x.k === 't');
    const ys = L.DRILL_NAMES.concat(['BACK']).map((n) => (tx.find((x) => x.s === n) || { y: -1 }).y);
    const ls = await page.evaluate(() => localStorage.length);
    R.check('EXTRAS -> TRAINING: the menu (TUTORIAL, SHOOTING GALLERY, PASSING GATES, DRIBBLE SLALOM, PENALTY PRACTICE, BACK) in order, bests "-" with none yet, the help line; nothing written',
      u.app === 6 && u.sel === 0 && ys.every((y, i) => y > 0 && (i === 0 || y > ys[i - 1])) && (t.match(/ - /g) || []).length >= 1 &&
      /NINE STEPS/.test(t) && /ENTER - START/.test(t) && /ESC - BACK/.test(t) && ls === 0,
      `screen ${u.app}, rows y ${ys.join(',')}, storage ${ls}`);
    // UP/DOWN wrap and the help follows; BACK -> EXTRAS; ESC -> EXTRAS
    await R.press('ArrowUp');
    const w = await R.tr(), tw = await R.texts();
    await R.press('Enter');
    const back = await page.evaluate(() => ({ app: __pf.app.screen, screen: __pf.extras.screen }));
    await R.press('Enter');
    const again = await R.tr();
    await R.press('Escape');
    const esc = await page.evaluate(() => __pf.app.screen);
    R.check('TRAINING menu: UP from TUTORIAL wraps to BACK (BACK TO EXTRAS); BACK and ESC go back to the EXTRAS menu, ENTER on its TRAINING row comes back',
      w.sel === 5 && /BACK TO EXTRAS/.test(tw) && back.app === 4 && back.screen === 'menu' && again.app === 6 && esc === 4,
      `wrap ${w.sel}, back ${back.app}/${back.screen}, again ${again.app}, esc ${esc}`);
    await R.press('Enter');
  }

  // ---- the tutorial -------------------------------------------------------------------------------
  {
    // (the cursor is on BACK after the wrap above: DOWN wraps to TUTORIAL)
    let u = await R.tr();
    await R.press('ArrowDown', (6 - u.sel) % 6);
    await R.press('Enter');
    u = await R.tr();
    const m0 = await page.evaluate(() => ({ off: __pf.match.players.filter((p) => p.off).length, drill: __pf.match.drill && __pf.match.drill.kind, feel: __pf.match.feel,
      marks: __pf.scene.marks === __pf.training.session.marks, time: __pf.match.time }));
    R.check('TUTORIAL starts on the pitch: a training match (the opt-in drill, feel on), step 1 MOVE, only the players the step needs (9 off), its spot marked',
      u.app === 1 && u.training && u.mode === 'training' && u.kind === 0 && u.step === 0 && m0.drill === 'tutorial' && m0.feel && m0.off === 9 && m0.marks,
      JSON.stringify({ app: u.app, step: u.step, ...m0 }));
    // each step: its prompt (keyboard keys) on screen, then completed by the scripted keys
    // player 1's 1-player keys at the defaults (6.1b: ENTER shoots and SHIFT sprints in 1-player play)
    const KEYS = [/WASD - MOVE/, /HOLD SHIFT - SPRINT/, /TAP SPACE/, /TAP ENTER - SHOOT/, /HOLD ENTER, RELEASE/, /SHIFT NEAR HIM/, /HOLD L AND ENTER/, /HOLD L - TAP SPACE/, /TAP L - KEEP RUNNING/];
    const rows = [];
    let allOk = true, promptsOk = true;
    for (let st = 0; st < L.N_STEPS; st++) {
      await page.evaluate(() => __pf.step(20));
      await R.frames(2);
      const tx = await R.texts();
      await R.pal(`tutorial-${st + 1}-${L.STEP_NAMES[st].toLowerCase().replace(/[^a-z]+/g, '-')}`);
      if (!KEYS[st].test(tx) || !tx.includes(L.STEP_NAMES[st])) { promptsOk = false; rows.push(`${L.STEP_NAMES[st]} prompt: ${tx.slice(0, 120)}`); }
      await drv(true);
      const r = await page.evaluate((st) => {
        const s = __pf.training.session; let g = 0;
        while (s.step === st && s.phase === 0 && g++ < 60 * 60) __pf.step(1);
        return { ticks: g, phase: s.phase, ok: s.stepOk[st] };
      }, st);
      await drv(false);
      if (st === 0) { await R.frames(2); await R.pal('tutorial-done-tick'); }
      const ok = r.phase === 1 && r.ok === 1;
      if (!ok) allOk = false;
      rows.push(`${L.STEP_NAMES[st]} ${ok ? f1(r.ticks / 60) + ' s' : 'NOT DONE'}`);
      // the DONE! pause, then the next step (or the end)
      await page.evaluate(() => __pf.step(100));
    }
    R.check('tutorial: every step\'s prompt shows its real keyboard keys and the step name', promptsOk, rows.filter((x) => /prompt/.test(x)).join(' | '));
    R.check('tutorial: all nine steps completed by scripted keys (each with its tick and DONE!)', allOk, rows.filter((x) => !/prompt/.test(x)).join(', '));
    await page.evaluate(() => __pf.step(60));
    await R.frames(3);
    u = await R.tr();
    const t = await R.litTexts();
    await R.pal('tutorial-result');
    const rec = await R.records();
    R.check('tutorial over: the result (STEPS DONE 9/9, TUTORIAL COMPLETE!, ENTER - AGAIN, ESC - BACK) and ACHIEVEMENT! GRADUATE; GRADUATE in the records, no match counted',
      u.done && u.score === 9 && /STEPS DONE/.test(t) && /TUTORIAL COMPLETE!/.test(t) && /ENTER - AGAIN/.test(t) && /ESC - BACK/.test(t) &&
      /ACHIEVEMENT! GRADUATE/.test(t) && rec.ach.includes('graduate') && JSON.stringify(rec.modes) === JSON.stringify(rec0.modes),
      `${u.score}/9, toast ${u.toast}, ach ${rec.ach.join(',')}`);
    // ESC - BACK -> the menu, the tutorial row COMPLETE
    await R.press('Escape');
    const mu = await R.tr();
    const mt = await R.texts();
    await R.pal('training-menu-graduate');
    R.check('ESC from the result -> the TRAINING menu; TUTORIAL shows COMPLETE', mu.app === 6 && /COMPLETE/.test(mt), `screen ${mu.app}`);
  }

  // ---- pause: SKIP STEP / QUIT, pad prompts ---------------------------------------------------------
  {
    await page.evaluate(() => __pf.startTraining(0));
    await page.evaluate(() => __pf.step(30));
    await R.frames(2);
    await page.evaluate(() => { __pf.input.lastPad = true; });
    await R.frames(2);
    const padT = await R.texts();
    await R.pal('tutorial-pad-prompt');
    await page.evaluate(() => { __pf.input.lastPad = false; });
    await R.press('Escape');
    const p1 = await R.tr();
    const pt = await R.texts();
    await R.pal('tutorial-paused');
    const f0 = await page.evaluate(() => __pf.match.tick);
    await sleep(300);
    const f1t = await page.evaluate(() => __pf.match.tick);
    await R.press('ArrowDown');
    await R.press('Enter');                           // SKIP STEP
    const p2 = await R.tr();
    await R.press('Escape');                          // pause again
    await R.press('Escape');                          // ESC resumes
    const p3 = await R.tr();
    await R.press('Escape');
    await R.press('ArrowDown', 2);
    await R.press('Enter');                           // QUIT
    const p4 = await R.tr();
    const rec = await R.records();
    R.check('a pad in use: the prompt shows its buttons (STICK OR D-PAD - MOVE)', /STICK OR D-PAD - MOVE/.test(padT) && !/WASD/.test(padT), padT.slice(0, 100));
    R.check('tutorial ESC: paused (RESUME / SKIP STEP / QUIT, the match stopped); SKIP STEP -> step 2 untick\'d; ESC resumes; QUIT -> the TRAINING menu; nothing recorded',
      p1.paused && /RESUME/.test(pt) && /SKIP STEP/.test(pt) && /QUIT/.test(pt) && f1t === f0 && !p2.paused && p2.step === 1 && p2.ok[0] === 0 &&
      !p3.paused && p4.app === 6 && JSON.stringify(rec.drills) === JSON.stringify(rec0.drills),
      `paused ${p1.paused}, ticks ${f0} -> ${f1t}, after skip step ${p2.step} ok ${p2.ok[0]}, resumed ${!p3.paused}, quit -> ${p4.app}`);
  }

  // ---- the drills -----------------------------------------------------------------------------------
  const DR = [
    { kind: 1, tag: 'gallery', prompt: /SCORE AS MANY AS YOU CAN/, label: /GOALS/ },
    { kind: 2, tag: 'gates', prompt: /PASS THROUGH THE GATE/, label: /GATES PASSED/ },
    { kind: 3, tag: 'slalom', prompt: /WEAVE THROUGH THE CONES/, label: /TIME/ },
    { kind: 4, tag: 'pens', prompt: /PENALTIES/, label: /GOALS \+ SAVES/ },
  ];
  for (const d of DR) {
    const u0 = await R.tr();
    await R.press('ArrowDown', (d.kind - u0.sel + 6) % 6);
    await R.press('Enter');
    const u1 = await R.tr();
    await page.evaluate(() => __pf.step(40));
    await R.frames(2);
    const t1 = await R.texts();
    await R.pal(`${d.tag}-start`);
    await drv(true);
    const mid = await page.evaluate((k) => { __pf.step(k === 3 ? 240 : 900); const s = __pf.training.session; return { score: s.score, t: s.t, left: s.left }; }, d.kind);
    await R.frames(2);
    await R.pal(`${d.tag}-playing`);
    const r = await page.evaluate(() => {
      const s = __pf.training.session; let g = 0;
      while (!s.done && g++ < 60 * 400) __pf.step(1);
      const m = __pf.match;
      return { done: s.done, score: s.score, ticks: g, t: s.t, misses: s.misses, saves: s.saves, kicks: s.kicks, goals: m.score[0], shots: m.shots[0],
        time: m.time, half: m.half, state: m.state, pens: Array.from(m.pensScore), taken: m.pk ? Array.from(m.pk.taken) : null };
    });
    await drv(false);
    // the result panel shows 0.9 s after the end and takes ENTER from 1.3 s (6.1b: OK_GUARD)
    await page.evaluate(() => __pf.step(90));
    await R.frames(3);
    const u2 = await R.tr();
    const t2 = await R.litTexts();
    await R.pal(`${d.tag}-result`);
    const rec = await R.records();
    const best = rec.drills[d.tag];
    let scored;
    if (d.kind === 1) scored = r.score === r.goals && r.score > 3 && Math.abs(r.t - 60) < 0.02 && r.half === 1 && r.state === 3;
    else if (d.kind === 2) scored = r.score > 3 && Math.abs(r.t - 60) < 0.02;
    else if (d.kind === 3) scored = r.misses === 0 && r.score > 50 && r.score === Math.round(r.t * 10);
    else scored = r.kicks === 20 && r.taken[0] === 10 && r.taken[1] === 10 && r.score === r.pens[0] + r.saves;
    R.check(`${d.tag}: started from the menu with its prompt / HUD, scored by scripted keys, ended; the result shows the score, BEST and NEW BEST!; the best is stored`,
      u1.app === 1 && u1.kind === d.kind && d.prompt.test(t1) && r.done && scored && u2.recorded && u2.newBest && best === r.score &&
      d.label.test(t2) && /BEST/.test(t2) && /NEW BEST!/.test(t2) && /ENTER - AGAIN/.test(t2) && /ESC - BACK/.test(t2),
      `score ${r.score} (${d.kind === 1 ? r.goals + ' goals from ' + r.shots + ' shots' : d.kind === 3 ? f1(r.t) + ' s, ' + r.misses + ' missed' : d.kind === 4 ? r.pens[0] + ' scored + ' + r.saves + ' saved, ' + r.kicks + ' kicks' : 'gates'}; mid-way ${mid.score}; stored ${best}`);
    // ENTER - AGAIN: the same drill from the start; then ESC (pause) -> QUIT -> the menu, the best shown
    await R.press('Enter');
    const u3 = await R.tr();
    await R.press('Escape');
    const tp = await R.texts();
    await R.press('ArrowDown', 2);
    await R.press('Enter');
    const u4 = await R.tr();
    const mt = await R.texts();
    const shown = d.kind === 3 ? `BEST ${Math.floor(best / 10)}.${best % 10} S` : d.kind === 4 ? `BEST ${best}/20` : `BEST ${best}`;
    R.check(`${d.tag}: ENTER - AGAIN restarts it (score 0); its pause menu has RESTART; QUIT -> the menu, the row shows ${shown}`,
      u3.app === 1 && u3.kind === d.kind && u3.score === 0 && !u3.done && /RESTART/.test(tp) && u4.app === 6 && mt.includes(shown), `again ${u3.kind}/${u3.score}, menu ${u4.app}`);
  }
  await R.pal('training-menu-bests');
  {
    const rec = await R.records();
    R.check('training never counts as a match: the match records unchanged after the tutorial and four drills',
      JSON.stringify(rec.modes) === JSON.stringify(rec0.modes) && rec.scorers.length === 0 && rec.run.best === 0 && rec.shootouts.p === 0, JSON.stringify(rec.modes['1p']));
    // a worse run is no new best
    await page.evaluate(() => __pf.startTraining(1));
    await page.evaluate(() => { const s = __pf.training.session; let g = 0; while (!s.done && g++ < 60 * 70) __pf.step(1); __pf.step(70); });
    await R.frames(3);
    const u = await R.tr();
    const t = await R.litTexts();
    const r2 = await R.records();
    R.check('gallery with no goals: score 0, no NEW BEST!, the best kept', u.done && u.score === 0 && !u.newBest && !/NEW BEST!/.test(t) && r2.drills.gallery === rec.drills.gallery,
      `score ${u.score}, best ${r2.drills.gallery}`);
    await R.press('Escape');
  }

  // ---- no per-frame allocation in a drill ---------------------------------------------------------
  {
    // Warm-up (fast, in made-up time): six galleries and gates played whole by the scripted
    // driver through the game's own frame (__pf.drive: input, ticks, the drill, its HUD and
    // the result panel), so every path of a drill frame is optimised before it is measured.
    // (the per-frame work timer off first: its branch is part of the frame)
    const prof0 = await page.evaluate(() => { const p = __pf.app.profile; __pf.app.profile = false; return p; });
    await page.evaluate(() => {
      window.__drv.on = true;
      for (let k = 0; k < 6; k++) {
        __pf.startTraining(k & 1 ? 2 : 1);
        const s = __pf.training.session; let g = 0;
        while (!s.done && g++ < 70 * 60) __pf.drive(1, 1000 / 60);
        __pf.drive(90, 1000 / 60);
      }
      window.__drv.on = false;
      __pf.input.down.fill(0); __pf.input.latch.fill(0);
      __pf.startTraining(1);
    });
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    // real keys, real time: run in on goal for a second, shoot (a tap or a charged shot), as a
    // player would: ~1.4 s a shot. (Each shot and goal is an event, not a frame: the engine's
    // rarely run event code - doShoot, scoreGoal - is not optimised and boxes a few numbers per
    // call. The windows measure the frames around them.)
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = i % 2 ? 'KeyW' : 'KeyS';
        await page.keyboard.down('KeyD'); await page.keyboard.down(k);
        await sleep(i % 3 === 0 ? 700 : 950);
        await page.keyboard.down('KeyJ'); await sleep(i % 3 === 0 ? 400 : 120); await page.keyboard.up('KeyJ');
        await sleep(250);
        await page.keyboard.up(k); await page.keyboard.up('KeyD');
      }
    };
    await play(12);
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const windows = [];
    for (let i = 0; i < 3; i++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await play(5);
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
      windows.push({ frames, hotBytes, perFrame: hotBytes / frames, top: all.filter(([k]) => !isEvent(k)).slice(0, 4) });
    }
    await cdp.detach();
    const st = await page.evaluate(() => ({ kind: __pf.training.session.kind, done: __pf.training.session.done, score: __pf.training.session.score, app: __pf.app.screen }));
    await page.evaluate((p) => { __pf.app.profile = p; }, prof0);
    for (const [i, win] of windows.entries()) {
      console.log(`      gallery window ${i + 1}: ${win.frames} frames, game loop ${win.hotBytes} B (${f1(win.perFrame)} B/frame)`);
      for (const [k, v] of win.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rates = windows.map((x) => x.perFrame).sort((x, y) => x - y);
    R.check('no per-frame allocations in a drill (the shooting gallery, played with the keyboard in real time)', rates[0] < 32 && st.kind === 1 && st.app === 1,
      `B/frame over three windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32; ${st.score} goals so far`);
    await page.evaluate(() => __pf.toTraining());
  }

  // ---- palette, sizes, layout, errors ---------------------------------------------------------------
  const bad = R.pals.filter((p) => p.off > 0);
  R.check(`every screen palette-exact (${R.pals.length} screens)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  frameSummary(R.pals, R.check);
  const hb = R.hud.filter((h) => h.issues.length);
  R.check(`no overlapping or out-of-frame text on the drill / tutorial view (${R.hud.length} frames, ${R.hud.reduce((t, h) => t + h.texts, 0)} text boxes)`,
    hb.length === 0 && R.hud.every((h) => h.texts > 0), hb.map((h) => `${h.label}: ${h.issues.slice(0, 3).join('; ')}`).join(' | '));
  R.check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  R.check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  await main(browser);
} catch (e) {
  failed++;
  console.error('playtest_training crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
