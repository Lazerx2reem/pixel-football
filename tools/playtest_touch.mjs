// Headless playtest of the touch controls (docs/specs/phase5-reach.md 5.1): serves the folder
// with `python3 -m http.server` on port 8155 and plays the game in Chromium through Playwright as
// a phone (hasTouch, isMobile, landscape 844x390 at 2x; then a 16:9 667x375 phone, where the
// letterbox bars are too narrow and the controls sit over the pitch corners). Touches go
// through the DevTools protocol (Input.dispatchTouchEvent: real touch events, several fingers).
//
// Checks: the controls hidden before the first touch and shown after (a key hides them, the next
// touch shows them); the menus tapped and swiped from the title through 1 PLAYER, both picks and
// the match-up into a match, the BACK button; the stick moves the player; every button sets its
// slot field (held and pressed); stick + buttons at once; SKILL + SHOOT; a charged shot by
// holding SHOOT; the pause button, the pause panel's prompts and the result panel's; the hidden
// <input> for a club name (the phone keyboard's input events into the name); touch prompts in
// the tutorial; every frame palette-exact (the view, and the canvas with the overlay); menu
// layout with the BACK button; no per-frame allocation with the controls on; a goal replay
// skipped by a touch held 0.5 s (not by a tap, nor by a finger down from before it).
// Goal replays and weather are off (init scripts) except in the replay checks.
//
//   node tools/playtest_touch.mjs [outDir]        (default .playtest/touch)

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { ROW, extrasRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/touch'));
const PORT = 8155;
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
const f1 = (x) => (typeof x === 'number' ? x.toFixed(1) : String(x));

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

// In the page: view <-> CSS conversions, the touch hit regions, the canvas checked against the
// palette (with the CRT effect off the canvas is exact: palette colours and the black bars).
function installHelpers() {
  window.__tc = {
    // match view (320x180, the bars outside it) -> CSS pixels
    match(x, y) {
      const r = __pf.renderer, c = r.canvas, rc = c.getBoundingClientRect(), k = rc.width / c.width;
      return { x: rc.left + (r.vx + x * r.scale) * k, y: rc.top + (r.vy + y * r.scale) * k };
    },
    // the view presented last (menu or title / match) -> CSS pixels
    shown(x, y) {
      const r = __pf.renderer, c = r.canvas, rc = c.getBoundingClientRect(), k = rc.width / c.width;
      return { x: rc.left + (r.viewX + x * r.viewScale) * k, y: rc.top + (r.viewY + y * r.viewScale) * k };
    },
  };
}
async function hits(page) {
  return page.evaluate(async () => {
    const { HIT } = await import('./src/ui.js');
    const out = [];
    for (let i = 0; i < HIT.n; i++) {
      out.push({ i, x: HIT.x[i], y: HIT.y[i], w: HIT.w[i], h: HIT.h[i], kind: HIT.kind[i], a: HIT.a[i], sel: HIT.sel[i] });
    }
    return out;
  });
}
// Renders now and reads the canvas (same task): pixels that are neither a palette colour nor the
// black letterbox, and how many non-black pixels lie in the side bars (the overlay there).
function canvasCheck(page) {
  return page.evaluate(async () => {
    const { PAL_U8 } = await import('./src/palette.js');
    const set = new Set([0]);
    for (let i = 0; i < 32; i++) set.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
    const r = __pf.renderer, fx = r.fx;
    r.fx = false;
    __pf.render();
    const f = r.readCanvas();
    r.fx = fx;
    let off = 0, bars = 0;
    const offs = [];
    const vx = r.menuMode ? r.mvx : r.vx;
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const o = (y * f.w + x) * 4, c = (f.data[o] << 16) | (f.data[o + 1] << 8) | f.data[o + 2];
        if (!set.has(c)) { off++; if (offs.length < 4) offs.push(`${x},${y}:#${c.toString(16).padStart(6, '0')}`); }
        if (c !== 0 && (x < vx || x >= f.w - vx)) bars++;
      }
    }
    return { off, bars, w: f.w, h: f.h, vx, offs: offs.join(' ') };
  });
}

function makeRun(page, cdp, tag) {
  const R = { page, pals: [], files: [], shot: 0 };
  R.frames = async (n) => {
    const f0 = await page.evaluate(() => __pf.app.frames);
    await page.waitForFunction((f) => __pf.app.frames >= f, f0 + n, { timeout: 15000 });
  };
  R.boot = () => page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 20000 });
  R.texts = () => page.evaluate(() => __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | '));
  R.pal = async (label) => {
    const r = await frameRecord(page, tag + '-' + label);
    R.pals.push(r);
    const file = resolve(OUT, `${tag}-${String(R.shot++).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path: file });
    R.files.push(file);
    return r;
  };
  // fingers (CSS pixels): the active set is sent whole each time, as the protocol wants
  const active = new Map();
  const pts = () => [...active.entries()].map(([id, p]) => ({ x: p.x, y: p.y, id }));
  R.down = async (id, p) => { active.set(id, { x: p.x, y: p.y }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts() }); };
  R.move = async (id, p) => { active.set(id, { x: p.x, y: p.y }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts() }); };
  R.up = async () => { active.clear(); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); };
  R.tap = async (p) => { await R.down(1, p); await sleep(40); await R.up(); await R.frames(3); };
  // a swipe from p by (dx, dy) CSS pixels in a few moves
  R.swipe = async (p, dx, dy) => {
    await R.down(1, p);
    for (let k = 1; k <= 4; k++) { await R.move(1, { x: p.x + dx * k / 4, y: p.y + dy * k / 4 }); await sleep(16); }
    await R.up();
    await R.frames(4);
  };
  R.m = (x, y) => page.evaluate(([a, b]) => __tc.match(a, b), [x, y]);
  R.v = (x, y) => page.evaluate(([a, b]) => __tc.shown(a, b), [x, y]);
  // the centre of a hit region (CSS)
  R.at = (h) => R.v(h.x + h.w / 2, h.y + h.h / 2);
  R.hits = () => hits(page);
  // tap the n-th row region of axis `axis` (draw order), or the selected one (n = 'sel')
  R.tapRow = async (n, axis = 0) => {
    const H = (await R.hits()).filter((h) => h.kind !== 3 && h.a === axis);
    const h = n === 'sel' ? H.find((x) => x.sel) : H[n];
    if (!h) throw new Error(`no row ${n} (axis ${axis}) among ${H.length}`);
    await R.tap(await R.at(h));
    await R.frames(12);          // the seek takes a frame a step
  };
  R.tapKey = async (action) => {
    const h = (await R.hits()).find((x) => x.kind === 3 && x.a === action);
    if (!h) throw new Error(`no key ${action}`);
    await R.tap(await R.at(h));
  };
  return R;
}

const UI = { UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3, OK: 4, BACK: 5, PAUSE: 6, QUIT: 11 };
const ESC = 100;

async function newPage(browser, vp, dpr) {
  const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, hasTouch: true, isMobile: true });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  const errors = [], badRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => badRequests.push(r.url() + ' ' + (r.failure() ? r.failure().errorText : '')));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(r.url() + ' ' + r.status()); });
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp, errors, badRequests };
}

// The match, past the kick-off, with the selected player and the ball in midfield.
async function toPlay(page) {
  await page.waitForFunction(() => __pf.match.state === 1, null, { timeout: 10000 });
}

async function phone(browser) {
  const { ctx, page, cdp, errors, badRequests } = await newPage(browser, { width: 844, height: 390 }, 2);
  const R = makeRun(page, cdp, 'phone');
  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await page.goto(URL);
  await R.boot();
  await page.evaluate(installHelpers);

  // ---- before the first touch -------------------------------------------------------------------
  {
    const meta = await page.evaluate(() => ({
      vp: document.querySelector('meta[name=viewport]').content,
      ta: getComputedStyle(document.getElementById('game')).touchAction,
    }));
    check('the page: viewport meta (device width, no zoom) and touch-action none on the canvas',
      /width=device-width/.test(meta.vp) && /user-scalable=no/.test(meta.vp) && meta.ta === 'none', `${meta.vp}; ${meta.ta}`);
    await R.frames(3);
    const t0 = await R.texts();
    await R.pal('title-before-first-touch');
    await page.evaluate(() => __pf.start('1p', 'normal'));
    await R.frames(20);
    const st = await page.evaluate(() => ({ vis: __pf.touch.visible, on: __pf.touch.pad.on, el: document.querySelectorAll('input').length }));
    const cv = await canvasCheck(page);
    await R.pal('match-before-first-touch');
    check('before the first touch: no controls (the bars stay black, the pad is off, no BACK on the title, no hidden input made)',
      !st.vis && !st.on && cv.bars === 0 && cv.vx > 0 && !/BACK/.test(t0) && st.el === 0,
      `visible ${st.vis}, pad ${st.on}, ${cv.bars} lit bar px (bars ${cv.vx} px wide), inputs ${st.el}`);
    await page.evaluate(() => __pf.title());
    await R.frames(3);
  }

  // ---- the title: swipe and tap; 1 PLAYER -> picks -> match-up -> match ----------------------------
  {
    const m0 = await page.evaluate(() => __pf.app.menu);
    // a swipe down the middle of the screen: DOWN; then up: UP
    const c = await R.v(160, 120);
    await R.swipe(c, 0, 40);
    const m1 = await page.evaluate(() => ({ menu: __pf.app.menu, vis: __pf.touch.visible }));
    await R.swipe(c, 0, -40);
    const m2 = await page.evaluate(() => __pf.app.menu);
    // a long swipe: a step per 16 view px after the first
    await R.swipe(c, 0, 120);
    const m3 = await page.evaluate(() => __pf.app.menu);
    check('first touch shows the controls; on the title a swipe down is DOWN, up is UP, a long swipe several steps',
      m0 === 0 && m1.vis && m1.menu === 1 && m2 === 0 && m3 >= 3, `menu ${m0} -> ${m1.menu} -> ${m2} -> ${m3}`);
    // a tap on the EXTRAS row (its hit region): the cursor goes there; a tap on 1 PLAYER moves it back
    await R.tapRow(ROW.EXTRAS);
    const a = await page.evaluate(() => ({ menu: __pf.app.menu, screen: __pf.app.screen }));
    await R.pal('title-tapped');
    await R.tapRow(ROW.ONE);
    const b = await page.evaluate(() => ({ menu: __pf.app.menu, screen: __pf.app.screen }));
    check('title: a tap on a row moves the cursor there (EXTRAS, then 1 PLAYER), the screen stays',
      a.menu === ROW.EXTRAS && a.screen === 0 && b.menu === ROW.ONE && b.screen === 0, `${JSON.stringify(a)} ${JSON.stringify(b)}`);
    // tap the selected row: ENTER
    const hs = (await R.hits()).find((h) => h.kind !== 3 && h.a === 0 && h.sel);
    await R.tap(await R.at(hs));
    await R.frames(4);
    const p = await page.evaluate(() => ({ screen: __pf.app.screen, ts: __pf.teams.screen, kind: __pf.teams.ui.kind, role: __pf.teams.ui.role, row: __pf.teams.ui.row, league: __pf.teams.ui.league }));
    const t = await R.texts();
    await R.pal('pick-with-back');
    check('a tap on the selected row is ENTER: 1 PLAYER opens the team pick; the menu header has the BACK button',
      p.screen === 3 && p.ts === 'pick' && p.kind === '1p' && p.role === 0 && /< BACK/.test(t), `${JSON.stringify(p)}`);
    // pick: tap row 3 (cursor there), swipe right (league), swipe left (back), tap it again (ENTER)
    await R.tapRow(3);
    const q1 = await page.evaluate(() => ({ row: __pf.teams.ui.row, role: __pf.teams.ui.role }));
    // (30 CSS px = 20 view px at this menu scale: one step; a toggle, so one step only)
    await R.swipe(await R.v(200, 120), 30, 0);
    const lg1 = await page.evaluate(() => __pf.teams.ui.league);
    await R.swipe(await R.v(200, 120), -30, 0);
    const lg2 = await page.evaluate(() => __pf.teams.ui.league);
    // the league tab: a tap on the other tab switches; a tap on the chosen tab does nothing
    const tabs = (await R.hits()).filter((h) => h.kind === 1 && h.a === 1);
    await R.tap(await R.at(tabs[1]));
    await R.frames(6);
    const lg3 = await page.evaluate(() => ({ league: __pf.teams.ui.league, role: __pf.teams.ui.role }));
    await R.tap(await R.at(tabs[1]));
    await R.frames(6);
    const lg4 = await page.evaluate(() => ({ league: __pf.teams.ui.league, role: __pf.teams.ui.role, screen: __pf.teams.screen }));
    await R.tap(await R.at(tabs[0]));
    await R.frames(6);
    check('pick: a tap on a club row moves the cursor (no pick yet); swipes left / right change the league; a tap on a league tab switches to it, on the chosen tab does nothing',
      q1.row === 3 && q1.role === 0 && lg1 === 1 && lg2 === 0 && lg3.league === 1 && lg3.role === 0 && lg4.league === 1 && lg4.role === 0 && lg4.screen === 'pick',
      `row ${q1.row}, leagues ${lg1} ${lg2} ${lg3.league} ${lg4.league}, role ${lg4.role}`);
    await R.tapRow('sel');
    const q2 = await page.evaluate(() => ({ role: __pf.teams.ui.role, picks: __pf.teams.ui.picks.slice() }));
    await R.tapRow(5);
    await R.tapRow('sel');
    const q3 = await page.evaluate(() => ({ screen: __pf.teams.screen, picks: __pf.teams.ui.picks.slice() }));
    // BACK button (ESC): the match-up goes back to the second pick
    await R.tapKey(ESC);
    const q4 = await page.evaluate(() => ({ screen: __pf.teams.screen, role: __pf.teams.ui.role }));
    await R.tapRow('sel');
    const q5 = await page.evaluate(() => __pf.teams.screen);
    await R.pal('match-up');
    check('pick: a second tap picks (first pick, then the opponent), the match-up opens; the BACK button goes back a step',
      q2.role === 1 && q2.picks[0] === 3 && q3.screen === 'vs' && q3.picks[1] === 5 && q4.screen === 'pick' && q4.role === 1 && q5 === 'vs',
      `${JSON.stringify(q2)} ${JSON.stringify(q3)} ${JSON.stringify(q4)} ${q5}`);
    // match-up: tap WEATHER (moves), its RIGHT arrow (changes), then KICK OFF twice (move, ENTER)
    await R.tapRow(1);
    const w0 = await page.evaluate(() => ({ row: __pf.teams.ui.vsRow, wx: __pf.teams.ui.weather }));
    await R.tapKey(UI.RIGHT);
    const w1 = await page.evaluate(() => __pf.teams.ui.weather);
    // PITCH (the fourth row): CAGE locks WEATHER and TIME (no tap regions), GRASS brings them back
    const rowsN = async () => (await R.hits()).filter((h) => h.kind !== 3 && h.a === 0).length;
    await R.tapRow(3);
    const p0 = await page.evaluate(() => ({ row: __pf.teams.ui.vsRow, pitch: __pf.teams.ui.pitch }));
    await R.tapKey(UI.RIGHT);
    await R.frames(4);
    const p1 = await page.evaluate(() => __pf.teams.ui.pitch), n1 = await rowsN();
    await R.pal('match-up-cage');
    await R.tapRow(0);
    const p2 = await page.evaluate(() => __pf.teams.ui.vsRow);
    await R.tapRow(1);
    const p3 = await page.evaluate(() => __pf.teams.ui.vsRow);
    await R.tapKey(UI.LEFT);
    await R.frames(4);
    const p4 = await page.evaluate(() => __pf.teams.ui.pitch), n4 = await rowsN();
    check('match-up: a tap on PITCH selects it, > picks the CAGE (WEATHER and TIME locked: 2 tap rows, taps skip them), < back to GRASS (4 rows)',
      p0.row === 3 && p0.pitch === 0 && p1 === 1 && n1 === 2 && p2 === 0 && p3 === 3 && p4 === 0 && n4 === 4,
      `${JSON.stringify(p0)} -> ${p1} rows ${n1}; kickoff ${p2}, pitch ${p3}; ${p4} rows ${n4}`);
    await R.tapRow(0);
    await R.tapRow('sel');
    await R.frames(5);
    const k = await page.evaluate(() => ({ screen: __pf.app.screen, mode: __pf.app.mode, vis: __pf.touch.visible, bars: __pf.touch.bars }));
    check('match-up: a tap on WEATHER selects it, its > arrow changes it; KICK OFF tapped twice kicks off the 1 PLAYER match',
      w0.row === 1 && w1 === (w0.wx + 1) % 5 && k.screen === 1 && k.mode === '1p' && k.vis, `${JSON.stringify(w0)} -> ${w1}; ${JSON.stringify(k)}`);
  }

  // ---- on the pitch ------------------------------------------------------------------------------
  {
    await toPlay(page);
    const L = await page.evaluate(() => ({ bars: __pf.touch.bars, side: __pf.touch.side, bx: Array.from(__pf.touch.bx), by: Array.from(__pf.touch.by), rest: Array.from(__pf.touch.rest), on: __pf.touch.pad.on }));
    const cv = await canvasCheck(page);
    await R.pal('match-bars');
    check('in a match with wide letterbox bars (51 px a side) the controls are drawn in the bars; the canvas is palette-exact with them',
      L.bars && L.on && cv.bars > 2000 && cv.off === 0 && L.bx.every((x) => x >= 320) && L.rest[0] < 0,
      `bars ${L.bars}, ${cv.bars} lit bar px, ${cv.off} off-palette px, buttons x ${L.bx.join(',')}`);
    // the stick: thumb down in the left bar, slide right
    const x0 = await page.evaluate(() => { const t = __pf.match.teams[0]; return t.players[t.selected].x; });
    const s0 = await R.m(L.rest[0], L.rest[1]);
    await R.down(1, s0);
    await R.move(1, { x: s0.x + 12, y: s0.y });
    await R.move(1, { x: s0.x + 60, y: s0.y + 2 });
    await sleep(700);
    const mid = await page.evaluate(() => ({ mx: __pf.slot.mx, my: __pf.slot.my, knob: Array.from(__pf.touch.sv) }));
    const cvs = await canvasCheck(page);
    await R.pal('match-stick');
    await R.up();
    await R.frames(3);
    const x1 = await page.evaluate(() => { const t = __pf.match.teams[0]; return t.players[t.selected].x; });
    const rel = await page.evaluate(() => ({ mx: __pf.touch.pad.mx, my: __pf.touch.pad.my }));
    check('the stick: a thumb in the left bar slid right runs the player right (full speed past 14 px; the knob clamped to the 20 px radius)',
      mid.mx > 0.95 && Math.abs(mid.my) < 0.2 && x1 > x0 + 20 && Math.abs(Math.hypot(mid.knob[2] - mid.knob[0], mid.knob[3] - mid.knob[1]) - 20) < 0.01 && rel.mx === 0 && cvs.off === 0,
      `slot mx ${f1(mid.mx)} my ${f1(mid.my)}, x ${f1(x0)} -> ${f1(x1)}, knob ${f1(Math.hypot(mid.knob[2] - mid.knob[0], mid.knob[3] - mid.knob[1]))} px out; released ${rel.mx}; ${cvs.off} off-palette px ${cvs.offs}`);
    // the dead zone
    await R.down(1, s0);
    await R.move(1, { x: s0.x + 4, y: s0.y + 2 });
    await R.frames(3);
    const dz = await page.evaluate(() => ({ mx: __pf.touch.pad.mx, my: __pf.touch.pad.my }));
    await R.up();
    check('the stick: a small slide (2 view px) is inside the dead zone', dz.mx === 0 && dz.my === 0, `${dz.mx}, ${dz.my}`);

    // each button: held -> its slot field, the first tick -> its pressed flag
    await page.evaluate(() => {
      window.__pr = { pass: 0, shoot: 0, sprint: 0, skill: 0 };
      __pf.app.tickHook = () => {
        const s = __pf.slot;
        if (s.passPressed) __pr.pass++; if (s.shootPressed) __pr.shoot++; if (s.sprintPressed) __pr.sprint++; if (s.skillPressed) __pr.skill++;
      };
    });
    const names = ['pass', 'shoot', 'sprint', 'skill'];
    const got = [];
    for (let b = 0; b < 4; b++) {
      const c = await R.m(L.bx[b] + 19, L.by[b] + 10);
      await R.down(1, c);
      await R.frames(4);
      const s = await page.evaluate(() => { const s = __pf.slot; return { pass: s.pass, shoot: s.shoot, sprint: s.sprint, skill: s.skill, held: Array.from(__pf.touch.held) }; });
      const cvb = b === 1 ? await canvasCheck(page) : null;
      if (b === 1) await R.pal('match-button-held');
      await R.up();
      await R.frames(4);
      const pr = await page.evaluate(() => Object.assign({}, __pr));
      const after = await page.evaluate(() => { const s = __pf.slot; return s.pass || s.shoot || s.sprint || s.skill; });
      got.push({ b: names[b], held: s[names[b]], others: names.filter((n, i) => i !== b && s[n]).length, pressed: pr[names[b]], after, off: cvb ? cvb.off : 0 });
      await page.evaluate(() => { for (const k in __pr) __pr[k] = 0; });
    }
    check('each button sets its slot field while held (PASS, SHOOT, SPRINT, SKILL) and its pressed flag on the first tick; nothing else; released after',
      got.every((g) => g.held && g.others === 0 && g.pressed >= 1 && !g.after && g.off === 0),
      got.map((g) => `${g.b}: held ${g.held}, others ${g.others}, pressed ${g.pressed}, after ${g.after}`).join('; '));
    // several fingers: stick + SKILL + SHOOT at once
    await page.evaluate(() => { __pf.app.tickHook = null; });
    await R.down(1, s0);
    await R.move(1, { x: s0.x, y: s0.y - 40 });
    await R.down(2, await R.m(L.bx[3] + 19, L.by[3] + 10));
    await R.down(3, await R.m(L.bx[1] + 19, L.by[1] + 10));
    await R.frames(4);
    const mt = await page.evaluate(() => { const s = __pf.slot; return { my: s.my, skill: s.skill, shoot: s.shoot, pass: s.pass }; });
    await R.up();
    await R.frames(3);
    check('several fingers at once: the stick (up) with SKILL and SHOOT held (the chip: SKILL + SHOOT)',
      mt.my < -0.95 && mt.skill && mt.shoot && !mt.pass, JSON.stringify(mt));

    // a charged shot: the ball at the player's feet, stick right, SHOOT held then let go
    const before = await page.evaluate(() => {
      const m = __pf.match, t = m.teams[0], p = t.players[t.selected], b = m.ball;
      for (let i = 1; i < 5; i++) { const o = m.teams[1].players[i]; o.x = o.px = 500; o.y = o.py = 100 + i * 36; o.vx = o.vy = 0; }
      p.x = p.px = 300; p.y = p.py = 192; p.kickCd = 0; p.state = 0;
      b.x = b.px = 304; b.y = b.py = 192; b.z = 0; b.vx = b.vy = b.vz = 0; b.owner = p; b.lastTouch = p; b.out = false; b.inGoal = 0;
      return m.shots[0];
    });
    await R.down(1, s0);
    await R.move(1, { x: s0.x + 40, y: s0.y });
    await R.down(2, await R.m(L.bx[1] + 19, L.by[1] + 10));
    await sleep(450);
    const ch = await page.evaluate(() => { const m = __pf.match, t = m.teams[0], p = t.players[t.selected]; return { charge: p.charge, has: m.ball.owner === p }; });
    await R.up();
    await sleep(200);
    const end = await page.evaluate(() => __pf.match.shots[0]);
    check('holding SHOOT charges (as on a pad) and letting go shoots', ch.has && ch.charge > 0.2 && end === before + 1,
      `charge ${f1(ch.charge)} while held, shots ${before} -> ${end}`);

    // the pause button; the pause panel's prompts
    await R.tap(await R.m(236, 10));
    await R.frames(3);
    const pz = await page.evaluate(() => ({ paused: __pf.app.paused, mode: __pf.touchMode(), on: __pf.touch.pad.on }));
    const cvp = await canvasCheck(page);
    await R.pal('match-paused');
    // the panel's rows tap (6.6a / 6.6b): RESUME, TACTIC, SUBS, QUIT TO TITLE; TACTIC tapped selects it, tapped
    // again cycles it (still paused); RESUME tapped, then tapped again, resumes with that tactic
    const nRows = (await R.hits()).filter((h) => h.kind !== 3 && h.a === 0).length;
    const tq = () => page.evaluate(() => ({ p: __pf.app.paused, i: __pf.app.pauseIdx, k: __pf.app.tacPick }));
    await R.tapRow(1); const tq1 = await tq();
    await R.tapRow('sel'); const tq2 = await tq();
    await R.tapRow(0);
    await R.tapRow('sel');
    await R.frames(3);
    const res = await page.evaluate(() => ({ p: __pf.app.paused, cur: __pf.match.tactics.cur[0], same: __pf.match.teams[0].skill === __pf.match.tactics.sets[0][2] }));
    check('the pause button (top centre, beside the scoreboard) pauses; no controls on the pause panel; its rows tap (TACTIC: select, then cycle); RESUME tapped resumes with the tactic',
      pz.paused && pz.mode === 0 && !pz.on && cvp.bars === 0 && nRows === 4 && tq1.p && tq1.i === 1 && tq1.k === 1 && tq2.p && tq2.i === 1 && tq2.k === 2 && !res.p && res.cur === 2 && res.same,
      `paused ${pz.paused}, mode ${pz.mode}, lit bar px ${cvp.bars}, rows ${nRows}, ${JSON.stringify([tq1, tq2, res])}`);

    // a key hides the controls, the next touch shows them
    await page.keyboard.down('KeyD'); await sleep(60); await page.keyboard.up('KeyD');
    await R.frames(3);
    const hid = await page.evaluate(() => ({ vis: __pf.touch.visible, on: __pf.touch.pad.on }));
    const cvh = await canvasCheck(page);
    await R.tap(await R.m(240, 100));
    await R.frames(3);
    const back = await page.evaluate(() => ({ vis: __pf.touch.visible, on: __pf.touch.pad.on }));
    check('a key hides the controls (bars black again); the next touch brings them back',
      !hid.vis && !hid.on && cvh.bars === 0 && back.vis && back.on, `after key ${JSON.stringify(hid)} (${cvh.bars} lit bar px), after touch ${JSON.stringify(back)}`);
  }

  // ---- a goal replay (phase 6, quicker replays): a touch held 0.5 s anywhere skips it ------------
  // A tap does not; a finger already down as the goal goes in (on the stick) counts only once
  // lifted and put down again. The hint says HOLD TO SKIP, over a bar that fills while it is held.
  {
    await page.evaluate(() => {
      const { ST } = __pf, F = 1000 / 60;
      __pf.replay.off = false;
      // a fresh 1 PLAYER match and a goal for the human side (with `finger` the stick is held
      // through it), then frames until its replay is `el` s in
      window.__tGoal = (el) => {
        __pf.start('1p', 'normal', { seed: 5 });
        const m = __pf.match, b = m.ball;
        let g = 0;
        const toPlay = () => { while (m.state !== ST.PLAY && g++ < 4000) { m.skip = true; __pf.step(1); } };
        toPlay();
        for (let k = 0; k < 260 && g < 4000; k++) { __pf.step(1); toPlay(); }
        const dir = m.teams[0].side, gx = dir > 0 ? 512 : 64;
        for (let t = 0; t < 2; t++) for (let i = 1; i < 5; i++) { const o = m.teams[t].players[i]; o.x = o.px = 288 - dir * (t ? 90 : 10); o.y = o.py = 100 + i * 40; o.vx = o.vy = 0; }
        const kp = m.teams[1].players[0]; kp.kickCd = 3; kp.y = kp.py = 150;
        b.owner = null; b.x = b.px = gx - dir * 42; b.y = b.py = 192; b.z = b.pz = 0; b.vx = 300 * dir; b.vy = 0; b.vz = 0; b.spin = 0;
        b.out = false; b.inGoal = 0; b.lastTouch = m.teams[0].players[4]; b.shotId++;
        g = 0; while (m.state !== ST.GOAL && g++ < 240) __pf.step(1);
        g = 0; while (!__pf.replay.active && g++ < 300) __pf.drive(1, F);
        const r = __pf.replay.r;
        while (__pf.replay.active && r.elapsed < el - 1e-9 && g++ < 1000) __pf.drive(1, F);
        return __pf.replay.active;
      };
      // the frame drawn now as a PNG, 4x, base64
      window.__grabPng = () => {
        __pf.scene.alpha = 1; __pf.render();
        const f = __pf.renderer.readFrame(), w = f.w, h = f.h, px = new Uint8ClampedArray(w * h * 4);
        for (let y = 0; y < h; y++) px.set(f.data.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
        const t = document.createElement('canvas'); t.width = w; t.height = h; t.getContext('2d').putImageData(new ImageData(px, w, h), 0, 0);
        const cv = document.createElement('canvas'); cv.width = w * 4; cv.height = h * 4;
        const c2 = cv.getContext('2d'); c2.imageSmoothingEnabled = false; c2.drawImage(t, 0, 0, w * 4, h * 4);
        return cv.toDataURL('image/png').split(',')[1];
      };
    });
    // the hint, with nothing held; then a tap 0.5 s in
    const on = await page.evaluate(() => __tGoal(0.5));
    const st0 = await page.evaluate(() => ({ mode: __pf.touchMode(), vis: __pf.touch.visible }));
    const tx = await R.texts();
    const hp = await R.pal('replay-hint-touch');
    const L0 = await page.evaluate(() => __pf.layout());
    const iss = layoutIssues(L0.items, L0.w, L0.h);
    const cvr = await canvasCheck(page);
    await R.tap(await R.m(160, 90));
    await R.frames(10);
    const tap = await page.evaluate(() => ({ active: __pf.replay.active, skipT: __pf.app.skipT, holds: __pf.touch.holds }));
    // a finger held: the frame is grabbed as the hold passes 0.2 s (its bar part filled), then the
    // finger stays until the replay ends
    await R.down(1, await R.m(160, 90));
    const e0 = await page.evaluate(() => __pf.replay.r.elapsed);
    const grab = await page.waitForFunction(() => {
      if (!__pf.replay.active) return { ended: true };
      if (__pf.app.skipT < 0.2) return false;
      const L = __pf.layout();
      const bar = L.items.filter((i) => i.k === 'g' && i.s === 'bar' && i.y > 150).map((i) => [i.x, i.y, i.w]);
      return { st: __pf.app.skipT, holds: __pf.touch.holds, bar, png: __grabPng() };
    }, null, { polling: 'raf', timeout: 5000 }).then((h) => h.jsonValue()).catch(() => ({ timeout: true }));
    if (grab.png) writeFileSync(resolve(OUT, 'phone-replay-hold-touch.png'), Buffer.from(grab.png, 'base64'));
    const ended = await page.waitForFunction(() => !__pf.replay.active, null, { timeout: 5000 }).then(() => true).catch(() => false);
    const e1 = await page.evaluate(() => __pf.replay.r.elapsed);
    await R.up();
    await R.frames(3);
    const after = await page.evaluate(() => ({ paused: __pf.app.paused, screen: __pf.app.screen, mode: __pf.touchMode(), holds: __pf.touch.holds }));
    check('goal replay with touch: the hint says HOLD TO SKIP (palette-exact, clear of the HUD, no controls drawn); a tap does not skip it',
      on && st0.mode === 2 && st0.vis && /HOLD TO SKIP/.test(tx) && hp.off === 0 && cvr.off === 0 && cvr.bars === 0 && iss.length === 0 &&
      tap.active && tap.skipT === 0 && tap.holds === 0, `${JSON.stringify(st0)}; '${tx}'; ${hp.off} / ${cvr.off} off-palette px, ${cvr.bars} lit bar px; ${iss.join('; ')}; tap ${JSON.stringify(tap)}`);
    check('goal replay with touch: a finger held anywhere fills the bar (grabbed at 0.2 s) and skips it after 0.5 s; play goes on, not paused',
      grab.holds === 1 && grab.st >= 0.2 && grab.bar && grab.bar.length === 1 && grab.bar[0][2] === 12 * 6 && ended && e1 - e0 > 0.2 && e1 - e0 < 1.2 &&
      !after.paused && after.screen === 1 && after.mode === 1 && after.holds === 0,
      `grab ${JSON.stringify({ st: grab.st, holds: grab.holds, bar: grab.bar, ended: grab.ended, timeout: grab.timeout })}; held ${(e1 - e0).toFixed(2)} s of replay; ${JSON.stringify(after)}`);
    // a thumb on the stick as the goal goes in, still down in the replay: not a hold; lifted and
    // put down again: a hold
    await page.evaluate(() => { __pf.start('1p', 'normal', { seed: 5 }); });
    await toPlay(page);
    const rest = await page.evaluate(() => Array.from(__pf.touch.rest));
    await R.down(1, await R.m(rest[0], rest[1]));
    await R.frames(3);
    const stick = await page.evaluate(() => __pf.touch.stick);
    const st1 = await page.evaluate(() => { const ok = __tGoal(0); __pf.drive(60, 1000 / 60); return { ok, active: __pf.replay.active, skipT: __pf.app.skipT, holds: __pf.touch.holds, el: __pf.replay.r.elapsed }; });
    await R.up();
    await R.frames(2);
    const mid = await page.evaluate(() => __pf.replay.active);
    await R.down(1, await R.m(160, 90));
    const ended2 = await page.waitForFunction(() => !__pf.replay.active, null, { timeout: 5000 }).then(() => true).catch(() => false);
    await R.up();
    await R.frames(3);
    await page.evaluate(() => { __pf.replay.off = true; });
    check('goal replay with touch: a thumb on the stick from before the goal does not count (1 s into the replay); lifted and put down again it skips',
      stick >= 0 && st1.ok && st1.active && st1.skipT === 0 && st1.holds === 0 && st1.el > 0.95 && mid && ended2, `stick ${stick}; ${JSON.stringify(st1)}; still on after the lift ${mid}; skipped ${ended2}`);
  }

  // ---- no per-frame allocation with the controls on (a thumb on the stick) -----------------------
  {
    const prof0 = await page.evaluate(() => { const p = __pf.app.profile; __pf.app.profile = false; return p; });
    // Warm the JIT first, off the clock, as the main suite does (see its note on boxed numbers
    // in unoptimised code): five matches of sim ticks with the touch pad mashed (an analogue
    // stick, the four buttons) and the overlay drawn with every few frames.
    await page.evaluate(() => {
      const p = __pf.touch.pad;
      let seed = 4242;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      for (let k = 0; k < 5; k++) {
        __pf.start('1p', 'normal'); let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {
            const a = rnd() * 6.283, m = rnd() < 0.15 ? 0 : 0.3 + rnd() * 0.7;
            p.mx = Math.cos(a) * m; p.my = Math.sin(a) * m;
            const was = [p.pass, p.shoot, p.sprint, p.skill];
            p.pass = rnd() < 0.2; p.shoot = rnd() < 0.25; p.sprint = rnd() < 0.4; p.skill = rnd() < 0.2;
            if (p.pass && !was[0]) p.passLatch = true;
            if (p.shoot && !was[1]) p.shootLatch = true;
            if (p.sprint && !was[2]) p.sprintLatch = true;
            if (p.skill && !was[3]) p.skillLatch = true;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      p.mx = 0; p.my = 0; p.pass = p.shoot = p.sprint = p.skill = false;
      p.passLatch = p.shootLatch = p.sprintLatch = p.skillLatch = false;
    });
    await page.evaluate(() => __pf.start('1p', 'normal'));
    await toPlay(page);
    const L = await page.evaluate(() => Array.from(__pf.touch.rest));
    const s0 = await R.m(L[0], L[1]);
    // warm-up: a few seconds with the thumb going round the stick
    await R.down(1, s0);
    for (let i = 0; i < 100; i++) { await R.move(1, { x: s0.x + 40 * Math.cos(i / 6), y: s0.y + 40 * Math.sin(i / 6) }); await sleep(50); }
    await R.move(1, { x: s0.x + 30, y: s0.y - 10 });
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)') || k.startsWith('touch.js:_start') ||
      k.startsWith('touch.js:_move') || k.startsWith('touch.js:_end') || k.startsWith('touch.js:(anon)');
    const windows = [];
    const cdp2 = await page.context().newCDPSession(page);
    await cdp2.send('HeapProfiler.enable');
    for (let i = 0; i < 3; i++) {
      await cdp2.send('HeapProfiler.collectGarbage');
      await cdp2.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await sleep(4000);
      const prof = await cdp2.send('HeapProfiler.stopSampling');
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
      const all = [...mine.entries()].filter(([k]) => !isEvent(k)).sort((x, y) => y[1] - x[1]);
      const hot = all.reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      windows.push({ frames, hot, perFrame: hot / frames, top: all.slice(0, 4) });
    }
    await cdp2.detach();
    const st = await page.evaluate(() => ({ vis: __pf.touch.visible, on: __pf.touch.pad.on, stick: __pf.touch.stick, screen: __pf.app.screen }));
    await R.up();
    await page.evaluate((p) => { __pf.app.profile = p; }, prof0);
    for (const [i, w] of windows.entries()) {
      console.log(`      window ${i + 1}: ${w.frames} frames, game loop ${w.hot} B (${f1(w.perFrame)} B/frame)`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rates = windows.map((x) => x.perFrame).sort((x, y) => x - y);
    check('no per-frame allocation with the touch controls on (a 1 PLAYER match, a thumb on the stick)',
      rates[0] < 32 && st.vis && st.on && st.stick >= 0 && st.screen === 1,
      `B/frame over three windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32`);
  }

  // ---- half time and the result panel --------------------------------------------------------------
  {
    await page.evaluate(() => { __pf.start('1p', 'normal', { halfSeconds: 3 }); });
    await page.evaluate(() => { let g = 0; while (__pf.match.state !== 4 && g++ < 60 * 30) __pf.step(1); });     // ST.HALFTIME
    await R.frames(3);
    // OK skips the break from 0.4 s into it (6.1b: a shot pressed at the whistle does not)
    await page.evaluate(() => { let g = 0; while (__pf.match.state === 4 && __pf.match.stateT < 0.45 && g++ < 60) __pf.step(1); });
    const ht = await page.evaluate(() => ({ st: __pf.match.state, mode: __pf.touchMode() }));
    await R.tap(await R.m(160, 77));
    await R.frames(2);
    const sk = await page.evaluate(() => __pf.match.skip);
    // (ENTER skips the break once it is 0.6 s old)
    await R.frames(60);
    const ht2 = await page.evaluate(() => __pf.match.state);
    check('half time: a tap on the HALF TIME panel goes on (ENTER)', ht.st === 4 && ht.mode === 1 && sk && ht2 !== 4, `state ${ht.st}, skip ${sk} -> ${ht2}`);
    await page.evaluate(() => { let g = 0; while (!(__pf.match.state === 5 && __pf.match.stateT > 2) && g++ < 60 * 60) __pf.step(1); });
    await R.frames(3);
    const rs = await page.evaluate(() => ({ st: __pf.match.state, mode: __pf.touchMode() }));
    await R.pal('result');
    await R.tapKey(UI.RIGHT);
    const pg = await page.evaluate(() => __pf.app.resultPage);
    await R.swipe(await R.m(160, 90), -30, 0);   // 15 view px: one step
    const pg2 = await page.evaluate(() => __pf.app.resultPage);
    await R.tapKey(ESC);
    await R.frames(3);
    const ti = await page.evaluate(() => __pf.app.screen);
    check('result panel: LEFT/RIGHT - STATS tapped and a swipe flip the page; ESC - TITLE tapped goes to the title',
      rs.st === 5 && rs.mode === 0 && pg === 1 && pg2 === 0 && ti === 0, `state ${rs.st}, mode ${rs.mode}, pages ${pg} ${pg2}, screen ${ti}`);
  }

  // ---- a club name: the hidden input ----------------------------------------------------------------
  {
    // title -> EXTRAS -> TEAMS -> pick -> squad -> RENAME TEAM -> name (the eight EXTRAS rows by taps)
    await R.tapRow(ROW.EXTRAS);
    await R.tapRow('sel');
    const tRow = await extrasRow(page, 'teams');
    await R.tapRow(tRow);
    const tSel = await page.evaluate(() => ({ sel: __pf.extras.ui.sel, n: __pf.extras.ui.rows.length }));
    await R.tapRow('sel');
    await R.frames(4);
    const a = await page.evaluate(() => ({ screen: __pf.app.screen, ts: __pf.teams.screen, kind: __pf.teams.ui.kind }));
    await R.tapRow('sel');
    const sq = await page.evaluate(() => ({ ts: __pf.teams.screen, club: __pf.teams.ui.club, rows: __pf.teams.ui.squadRows.map((x) => x.kind) }));
    const ri = sq.rows.indexOf('rename');
    await R.tapRow(ri);
    const sel = await page.evaluate(() => __pf.teams.ui.sel);
    await R.tapRow('sel');
    const n0 = await page.evaluate(() => ({ ts: __pf.teams.screen, text: __pf.teams.ui.name ? __pf.teams.ui.name.text : null, tm: __pf.input.textMode, act: document.activeElement.tagName }));
    // the field: focus the hidden input
    const fld = (await R.hits()).find((h) => h.kind === 2);
    await R.tap(await R.at(fld));
    const f = await page.evaluate(() => ({ act: document.activeElement.tagName, val: document.activeElement.value, vis: __pf.touch.visible }));
    // the phone keyboard: input events (no key events)
    await page.keyboard.insertText('xy');
    await R.frames(3);
    const n1 = await page.evaluate(() => __pf.teams.ui.name.text);
    await page.evaluate(() => { const el = document.activeElement; el.value = el.value.slice(0, -1); el.dispatchEvent(new Event('input')); });
    await R.frames(3);
    const n2 = await page.evaluate(() => ({ text: __pf.teams.ui.name.text, val: document.activeElement.value, vis: __pf.touch.visible }));
    await R.pal('name-entry-keyboard');
    await R.tapKey(UI.OK);                 // ENTER - SAVE in the footer
    await R.frames(4);
    const n3 = await page.evaluate(() => ({ ts: __pf.teams.screen, name: __pf.teams.ui.squad.name, act: document.activeElement.tagName, tm: __pf.input.textMode }));
    check('EXTRAS (8 rows) -> TEAMS -> pick -> squad by taps; a tap on RENAME TEAM then on it again opens the name screen (text mode on)',
      tSel.n === 8 && tSel.sel === tRow && a.screen === 3 && a.ts === 'pick' && a.kind === 'teams' && sq.ts === 'squad' && ri > 0 && sel === ri && n0.ts === 'name' && n0.tm && n0.act !== 'INPUT',
      `EXTRAS ${JSON.stringify(tSel)}; ${JSON.stringify(a)} squad ${sq.ts} rename row ${ri} sel ${sel}; ${JSON.stringify(n0)}`);
    check('a tap on the name field focuses a hidden <input> holding the name (the phone keyboard opens); its input events type into the name, a deletion is a backspace',
      f.act === 'INPUT' && f.val === n0.text && f.vis && n1 === n0.text + 'XY' && n2.text === n0.text + 'X' && n2.vis,
      `focus ${f.act} "${f.val}", typed "${n1}", deleted "${n2.text}" (field "${n2.val}")`);
    check('ENTER - SAVE tapped saves the name; leaving the name screen takes the focus off the hidden input (the keyboard closes)',
      n3.ts === 'squad' && n3.name === n0.text + 'X' && n3.act !== 'INPUT' && !n3.tm, JSON.stringify(n3));
    await R.tapKey(ESC);
    await R.frames(3);
    await R.tapKey(ESC);
    await R.frames(3);
    const back = await page.evaluate(() => ({ screen: __pf.app.screen, row: __pf.extras.ui.rows[__pf.extras.ui.sel].id }));
    check('the BACK button out of TEAMS returns to EXTRAS with TEAMS selected', back.screen === 4 && back.row === 'teams', JSON.stringify(back));
  }

  // ---- extras: settings rows by tap; the arrows -----------------------------------------------------
  {
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.EXTRAS);
    await R.frames(3);
    await R.tapRow('sel');
    const ex = await page.evaluate(() => ({ screen: __pf.app.screen, es: __pf.extras.screen }));
    await R.tapRow(await extrasRow(page, 'settings'));
    await R.tapRow('sel');
    const s0 = await page.evaluate(() => ({ es: __pf.extras.screen, sel: __pf.extras.ui.setSel, rep: __pf.extras.settings.replays }));
    await R.tapRow(4);          // REPLAYS
    const s1 = await page.evaluate(() => __pf.extras.ui.setSel);
    await R.tapKey(UI.LEFT);
    const s2 = await page.evaluate(() => __pf.extras.settings.replays);
    await R.tapKey(UI.RIGHT);
    const s3 = await page.evaluate(() => __pf.extras.settings.replays);
    await R.pal('settings');
    await R.tapKey(ESC);
    await R.frames(3);
    const s4 = await page.evaluate(() => __pf.extras.screen);
    check('EXTRAS -> SETTINGS by taps; a tap selects REPLAYS, its < and > change it; the BACK button returns to the menu',
      ex.screen === 4 && ex.es === 'menu' && s0.es === 'settings' && s1 === 4 && s2 !== s0.rep && s3 === s0.rep && s4 === 'menu',
      `${JSON.stringify(ex)} ${JSON.stringify(s0)} sel ${s1} replays ${s0.rep} -> ${s2} -> ${s3}, back ${s4}`);
    // RECORDS registers no rows: a tap anywhere is ENTER (back to the menu)
    await page.evaluate((r) => { __pf.extras.ui.sel = r; }, await extrasRow(page, 'records'));
    await R.frames(2);
    await R.tapRow('sel');
    const r0 = await page.evaluate(() => __pf.extras.screen);
    await R.pal('records');
    await R.tap(await R.v(200, 120));
    await R.frames(3);
    const r1 = await page.evaluate(() => __pf.extras.screen);
    check('a screen with no rows (RECORDS): a tap anywhere is ENTER', r0 === 'records' && r1 === 'menu', `${r0} -> ${r1}`);
  }

  // ---- the tutorial's prompts name the touch buttons ------------------------------------------------
  {
    await page.evaluate(() => __pf.startTraining(0));
    await R.frames(5);
    const t = await R.texts();
    await R.pal('tutorial-touch');
    check('TRAINING with the touch controls on: the tutorial prompt names them (LEFT THUMB ON THE STICK)', /LEFT THUMB ON THE STICK/.test(t), t.slice(0, 120));
    await page.evaluate(() => __pf.toTraining());
  }

  const bad = R.pals.filter((p) => p.off > 0);
  check(`phone: every frame palette-exact (${R.pals.length} frames)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  check('phone: zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  check('phone: zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
  return R;
}

// A 16:9 phone (667x375 at 2x): the match fills the screen at 4x, bars of 6 px: the controls go
// over the pitch's bottom corners.
async function narrow(browser) {
  const { ctx, page, cdp, errors, badRequests } = await newPage(browser, { width: 667, height: 375 }, 2);
  const R = makeRun(page, cdp, 'narrow');
  await page.goto(URL);
  await R.boot();
  await page.evaluate(installHelpers);
  await page.evaluate(() => __pf.start('1p', 'normal'));
  await toPlay(page);
  await R.tap(await R.m(240, 100));                 // shows the controls (nothing there)
  await R.frames(3);
  const L = await page.evaluate(() => ({ vis: __pf.touch.visible, bars: __pf.touch.bars, bx: Array.from(__pf.touch.bx), by: Array.from(__pf.touch.by), rest: Array.from(__pf.touch.rest), vx: __pf.renderer.vx, scale: __pf.renderer.scale }));
  const cv = await canvasCheck(page);
  await R.pal('match-corners');
  check('16:9 phone (bars 6 px): the controls go over the pitch corners (buttons bottom right, the stick bottom left), palette-exact',
    L.vis && !L.bars && L.bx.every((x) => x >= 200 && x + 38 <= 320) && L.by.every((y) => y >= 100 && y + 20 <= 180) && L.rest[0] > 0 && cv.off === 0,
    `scale ${L.scale}, bar ${L.vx} device px, buttons ${L.bx.join(',')} / ${L.by.join(',')}, stick at ${L.rest.join(',')}, ${cv.off} off-palette px`);
  // the stick there
  const x0 = await page.evaluate(() => { const t = __pf.match.teams[0]; return t.players[t.selected].x; });
  const s0 = await R.m(L.rest[0], L.rest[1]);
  await R.down(1, s0);
  await R.move(1, { x: s0.x + 60, y: s0.y });
  await sleep(600);
  await R.pal('match-corners-stick');
  await R.up();
  const x1 = await page.evaluate(() => { const t = __pf.match.teams[0]; return t.players[t.selected].x; });
  // the commentary strip is not drawn under the corner buttons
  const tk = await page.evaluate(() => { __pf.render(); return { ticker: __pf.app.ticker, active: __pf.commentary.active }; });
  check('corners: the stick runs the player; no commentary strip under the buttons', x1 > x0 + 20 && !tk.ticker, `x ${f1(x0)} -> ${f1(x1)}, ticker ${tk.ticker}`);
  // a drill: the prompt panel stays at the top, clear of the controls
  await page.evaluate(() => __pf.startTraining(1));
  await R.frames(5);
  const d = await page.evaluate(() => ({ top: __pf.training.ui.promptTop, touch: __pf.training.ui.touch }));
  await R.pal('drill-corners');
  check('corners: in a drill the prompt panel sits at the top, clear of the buttons', d.top && d.touch === 2, JSON.stringify(d));
  // a menu: the BACK button and the layout
  await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.CAREER);
  await R.frames(3);
  await R.tapRow('sel');
  await R.pal('career-root');
  const bad = R.pals.filter((p) => p.off > 0);
  check(`narrow: every frame palette-exact (${R.pals.length} frames)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  check('narrow: zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  check('narrow: zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
  return R;
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
const runs = [];
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  runs.push(await phone(browser));
  runs.push(await narrow(browser));
  frameSummary(runs.flatMap((r) => r.pals), check);
} catch (e) {
  failed++;
  console.error('playtest_touch crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
