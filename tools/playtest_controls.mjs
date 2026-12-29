// Phase 6.1 playtest: the CONTROLS screen (EXTRAS -> SETTINGS -> CONTROLS), the key bindings
// (src/keys.js, floodlight-fives.keys.v1) and everything that follows them: the keys a match
// reads (src/input.js), the hints (title help, training prompts, team screens) and gamepad
// rumble (VIBRATION). First the bindings' logic under Node (decoder, refusals, swaps, the extra
// keys), then the game in Chromium: serves the folder with `python3 -m http.server` on 8159.
// Phase 6.1b (docs/specs/phase6-1b-easier-keys.md): the easier defaults (ENTER shoots and both
// Shifts sprint in 1-player play, left Shift is P1's SPRINT) and the in-match OK guard (a shot
// pressed as half time, the result or a replay appears does not skip it).
//
//   node tools/playtest_controls.mjs [outDir]       (default .playtest/controls)
//
// Keyboard presses (each waiting for two game frames) drive the screens; matches are stepped
// with __pf.step(n) right after a real key goes down or up (input.tick() reads the keys then).

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { ROW, toExtrasRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as K from '../src/keys.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/controls'));
const PORT = 8159;
const URL = `http://127.0.0.1:${PORT}/index.html?debug=1`;
mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const f1 = (x) => x.toFixed(1);

// ---- the bindings' logic (Node) ---------------------------------------------------------------
{
  const d = K.defaultKeys();
  check('defaults: P1 W S A D / SPACE / J / L-SHIFT / L, P2 the arrows / , / . / / / ;; the key is floodlight-fives.keys.v1',
    same(d.p1, ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'KeyJ', 'ShiftLeft', 'KeyL']) &&
    same(d.p2, ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Comma', 'Period', 'Slash', 'Semicolon']) && K.KEYS_KEY === 'floodlight-fives.keys.v1');
  // labels and hints at the defaults: 1-player hints say ENTER / SHIFT, 2-player hints J / L-SHIFT
  K.setBindings(K.defaultKeys());
  check('labels at the defaults: 1-player SHOOT ENTER and SPRINT SHIFT, 2-player J and L-SHIFT; SPACE / , ; move WASD / ARROWS; the title help (the short form: ENTER SHOOT - SHIFT SPRINT - L SKILL) and key lines',
    K.keyLabel(0, 'shoot') === 'ENTER' && K.keyLabel(0, 'sprint') === 'SHIFT' && K.keyLabel(0, 'shoot', true) === 'J' && K.keyLabel(0, 6, true) === 'L-SHIFT' &&
    K.keyLabel(0, 4) === 'SPACE' && K.keyLabel(0, 4, true) === 'SPACE' && K.keyLabel(1, 'pass') === ',' && K.keyLabel(1, 'sprint', true) === '/' &&
    K.keyLabel(0, 'move') === 'WASD' && K.keyLabel(1, 'move') === 'ARROWS' &&
    same(K.titleHelp(), ['WASD/ARROWS MOVE - SPACE PASS/SWITCH', 'ENTER SHOOT - SHIFT SPRINT - L SKILL']) && K.titleHelp().every((l) => l.length <= 37) &&
    K.keysLine(0) === 'WASD SPACE ENTER SHIFT L' && K.keysLine(0, true) === 'WASD SPACE J L-SHIFT L' && K.keysLine(1, true) === 'ARROWS , . / ;' && K.arrowsToo(),
    JSON.stringify([K.titleHelp(), K.keysLine(0), K.keysLine(0, true)]));
  // the extras: live while the action keeps its default and no binding of a player in the match uses the key
  const e = K.defaultKeys();
  const ex0 = [K.liveCodes(e, 0, 4, true), K.liveCodes(e, 0, 5, false), K.liveCodes(e, 0, 5, true), K.liveCodes(e, 0, 6, false), K.liveCodes(e, 0, 6, true),
    K.liveCodes(e, 1, 6, true), K.liveCodes(e, 0, 0, false), K.liveCodes(e, 0, 0, true)];
  let most = 0;
  for (let p = 0; p < 2; p++) for (let a = 0; a < K.NA; a++) for (const two of [false, true]) most = Math.max(most, K.liveCodes(e, p, a, two).length);
  K.bindKey(e, 0, 7, 'KeyC');                // SKILL on C: C no longer passes
  const ex1 = K.liveCodes(e, 0, 4, true);
  K.bindKey(e, 0, 5, 'KeyX');                // SHOOT off its default: V and ENTER no longer shoot
  const ex2 = [K.liveCodes(e, 0, 5, false), K.liveCodes(e, 0, 5, true)];
  const e2 = K.defaultKeys(); K.bindKey(e2, 1, 0, 'KeyI');   // P2 UP on I: the up arrow is free, P1 gets it in 1P only
  const ex3 = [K.liveCodes(e2, 0, 0, false), K.liveCodes(e2, 0, 0, true)];
  const e3 = K.defaultKeys(); K.bindKey(e3, 1, 4, 'KeyK');   // P2 PASS on K: K sprints for P1 in 1 player only
  const ex4 = [K.liveCodes(e3, 0, 6, false), K.liveCodes(e3, 0, 6, true)];
  const e4 = K.defaultKeys(); K.bindKey(e4, 0, 7, 'ShiftRight');   // P1 SKILL on R-SHIFT: it no longer sprints
  const ex5 = K.liveCodes(e4, 0, 6, false);
  check('extra keys: C (pass), V (shoot), K and B (sprint) for P1 and R-SHIFT for P2 in every mode; in 1 player P1 also ENTER / numpad ENTER (shoot), R-SHIFT (sprint), the arrows; at most MAX_LIVE (4) keys an action; an extra goes when its action is rebound or a binding takes the key',
    same(ex0, [['Space', 'KeyC'], ['KeyJ', 'KeyV', 'Enter', 'NumpadEnter'], ['KeyJ', 'KeyV'], ['ShiftLeft', 'KeyK', 'KeyB', 'ShiftRight'], ['ShiftLeft', 'KeyK', 'KeyB'],
      ['Slash', 'ShiftRight'], ['KeyW', 'ArrowUp'], ['KeyW']]) && most === K.MAX_LIVE && K.MAX_LIVE === 4 &&
    same(ex1, ['Space']) && same(ex2, [['KeyX'], ['KeyX']]) && same(ex3, [['KeyW', 'ArrowUp'], ['KeyW']]) &&
    same(ex4, [['ShiftLeft', 'KeyK', 'KeyB', 'ShiftRight'], ['ShiftLeft', 'KeyB']]) && same(ex5, ['ShiftLeft', 'KeyK', 'KeyB']), JSON.stringify([ex0, ex1, ex2, ex3, ex4, ex5]));
  // the labels follow: a rebound key shows its own name in every hint; SHIFT only while right Shift sprints too
  const lab = (b) => { K.setBindings(b); return [K.keyLabel(0, 'shoot'), K.keyLabel(0, 'shoot', true), K.keyLabel(0, 'sprint'), K.keyLabel(0, 'sprint', true), K.titleHelp()[1]]; };
  const lx = K.defaultKeys(); K.bindKey(lx, 0, 5, 'KeyX'); K.bindKey(lx, 0, 6, 'KeyK');
  const l1 = lab(lx), l2 = lab(e4);
  K.setBindings(K.defaultKeys());
  check('labels per mode: SHOOT on X and SPRINT on K show X and K in 1- and 2-player hints; with R-SHIFT taken by SKILL the 1-player SPRINT is L-SHIFT (the title help drops SKILL to stay within 37)',
    same(l1, ['X', 'X', 'K', 'K', 'X SHOOT - K SPRINT/TACKLE - L SKILL']) && same(l2, ['ENTER', 'J', 'L-SHIFT', 'L-SHIFT', 'ENTER SHOOT - L-SHIFT SPRINT']),
    JSON.stringify([l1, l2]));
  // the CONTROLS screen's line: the extras that work, in every mode and in 1 player only
  const xn = [K.extraNames(d, 0, 5), K.extraNames(d, 0, 6), K.extraNames(d, 0, 0), K.extraNames(d, 1, 6), K.extraNames(e3, 0, 6), K.extraNames(lx, 0, 5)];
  check('extraNames: P1 SHOOT V (+ ENTER in 1 player), P1 SPRINT K, B (+ R-SHIFT in 1 player), P1 UP the up arrow in 1 player, P2 SPRINT R-SHIFT; P2 on K moves it to 1 player; none off the default',
    same(xn, [{ all: ['V'], one: ['ENTER'] }, { all: ['K', 'B'], one: ['R-SHIFT'] }, { all: [], one: ['UP'] }, { all: ['R-SHIFT'], one: [] },
      { all: ['B'], one: ['K', 'R-SHIFT'] }, { all: [], one: [] }]), JSON.stringify(xn));
  // refusals and swaps
  const b = K.defaultKeys();
  const reserved = ['Escape', 'Enter', 'NumpadEnter', 'Backspace', 'KeyM', 'KeyT', 'KeyF', 'KeyQ', 'KeyP', 'Backquote'].map((c) => K.bindKey(b, 0, 5, c));
  const odd = ['Tab', 'CapsLock', 'MetaLeft', 'ControlLeft', 'F5', '', 'IntlBackslash'].map((c) => K.bindKey(b, 0, 5, c));
  const unchanged = same(b, K.defaultKeys());
  const sw1 = K.bindKey(b, 0, 6, 'KeyL');    // P1 SPRINT on L (P1 SKILL's): they swap (SKILL gets L-SHIFT)
  const sw2 = K.bindKey(b, 0, 0, 'ArrowUp');  // P1 UP on the up arrow (P2 UP's): they swap
  const okNew = K.bindKey(b, 1, 4, 'Numpad0');
  check('bindKey: ESC, ENTER, BACKSPACE, M, T, F, Q, P and the backquote refused with what they do; keys that cannot be bound refused; nothing changes on a refusal',
    reserved.every((r) => !r.ok && r.why.length > 0) && reserved[4].why === 'M TURNS THE SOUND ON/OFF' && odd.every((r) => !r.ok && r.why === 'THAT KEY CANNOT BE USED') && unchanged,
    reserved.map((r) => r.why).join(' / '));
  check('bindKey: a key in use swaps (the same player: SPRINT <-> SKILL; the other player: P1 UP takes the up arrow, P2 UP gets W); a free key binds',
    sw1.ok && same(sw1.swap, { p: 0, a: 7, code: 'ShiftLeft' }) && b.p1[6] === 'KeyL' && b.p1[7] === 'ShiftLeft' &&
    sw2.ok && same(sw2.swap, { p: 1, a: 0, code: 'KeyW' }) && b.p1[0] === 'ArrowUp' && b.p2[0] === 'KeyW' && okNew.ok && okNew.swap === null && b.p2[4] === 'Numpad0' &&
    new Set(b.p1.concat(b.p2)).size === 16, JSON.stringify(b));
  // the decoder
  const enc = K.encodeKeys(b);
  const bads = ['', '{', 'null', '[]', '{"v":2}', '{"v":1,"p1":[]}', '{"v":1,"p3":[]}', '{"v":1,"p1":"KeyW"}',
    '{"v":1,"p1":["KeyW","KeyS","KeyA","KeyD","Space","KeyJ","KeyK","KeyM"]}',
    '{"v":1,"p1":["KeyW","KeyS","KeyA","KeyD","Space","KeyJ","KeyK","KeyK"]}',
    '{"v":1,"p1":["KeyW","KeyS","KeyA","KeyD","Space","KeyJ","KeyK","Comma"]}',
    '{"v":1,"p1":["KeyW","KeyS","KeyA","KeyD","Space","KeyJ","KeyK",7]}', '{"v":1,"p1":["KeyW","KeyS","KeyA","KeyD","Space","KeyJ","KeyK","Tab"]}',
    'x'.repeat(3000)];
  const res = bads.map((t) => K.decodeKeys(t));
  const p1Only = K.decodeKeys('{"v":1,"p1":["KeyI","KeyK","KeyJ","KeyL","Space","KeyX","KeyB","KeyN"]}');
  // a save of the old defaults (SPRINT on K) loads as it is: custom keys, so SPRINT's extras are off, SHOOT's still on
  const old = K.decodeKeys('{"v":1,"p1":["KeyW","KeyS","KeyA","KeyD","Space","KeyJ","KeyK","KeyL"],"p2":["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Comma","Period","Slash","Semicolon"]}');
  const st = new Map();
  const storage = { getItem: (k) => (st.has(k) ? st.get(k) : null), setItem: (k, v) => { st.set(k, String(v)); } };
  const thrower = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const stored = K.storeKeys(storage, b);
  check('decodeKeys: a round trip; anything malformed, reserved, unknown or used twice -> null; a missing player takes the defaults; the old defaults (K sprint) load as custom keys; load / store with corrupt, blocked or no storage -> the defaults',
    same(K.decodeKeys(enc), b) && res.every((x) => x === null) && same(K.decodeKeys('{"v":1}'), K.defaultKeys()) &&
    p1Only && p1Only.p1[5] === 'KeyX' && same(p1Only.p2, K.defaultKeys().p2) && stored && same(K.loadKeys(storage), b) &&
    old && old.p1[6] === 'KeyK' && same(K.liveCodes(old, 0, 6, false), ['KeyK']) && same(K.liveCodes(old, 0, 5, false), ['KeyJ', 'KeyV', 'Enter', 'NumpadEnter']) &&
    same(K.loadKeys(thrower), K.defaultKeys()) && K.storeKeys(thrower, b) === false && same(K.loadKeys(null), K.defaultKeys()),
    res.map((x) => (x ? 'obj' : 'null')).join(','));
  // fuzz: never throws, never returns a bad set
  let seed = 77, bad = 0;
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const all = K.KEY_LIST.map((x) => x[0]);
  for (let i = 0; i < 3000; i++) {
    const a = enc.split('');
    const n = 1 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) a[Math.floor(rnd() * a.length)] = String.fromCharCode(32 + Math.floor(rnd() * 95));
    let t = a.join('');
    if (i % 3 === 0) t = enc.replace(b.p1[Math.floor(rnd() * 8)], all[Math.floor(rnd() * all.length)]);
    try {
      const x = K.decodeKeys(t);
      if (x && !(x.p1.length === 8 && x.p2.length === 8 && new Set(x.p1.concat(x.p2)).size === 16 && x.p1.concat(x.p2).every((c) => K.keyName(c) && !K.RESERVED[c]))) bad++;
    } catch (e) { bad++; }
  }
  check('decodeKeys fuzz: 3000 mutated saves never throw and never give a bad set', bad === 0, `${bad} bad`);
  K.setBindings(K.defaultKeys());
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(URL); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

// ---- the game --------------------------------------------------------------------------------------
async function runSuite(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  const errors = [], badRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('requestfailed', (r) => badRequests.push(r.url()));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(`${r.status()} ${r.url()}`); });

  const R = { shot: 0, pals: [] };
  R.press = async (key, n = 1, ms = 60) => {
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
  R.reload = async () => { await page.reload(); await R.boot(); };
  R.pal = async (label) => {
    const r = await frameRecord(page, label);
    R.pals.push(r);
    await page.screenshot({ path: resolve(OUT, `${String(R.shot++).padStart(2, '0')}-${label}.png`) });
    return r;
  };
  R.texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
  // frame_check's layout problems on this frame (any view size) that involve text matching re
  R.issues = async (re) => {
    const L = await page.evaluate(() => __pf.layout());
    return layoutIssues(L.items, L.w, L.h).filter((x) => re.test(x));
  };
  R.ex = () => page.evaluate(() => {
    const u = __pf.extras.ui;
    return { app: __pf.app.screen, screen: u.screen, row: u.ctlRow, col: u.ctlCol, waiting: u.waiting, capture: __pf.input.capture,
      keys: u.keys ? { p1: u.keys.p1.slice(), p2: u.keys.p2.slice() } : null, msg: u.msg && u.now < u.msgUntil ? u.msg : '' };
  });
  R.raw = () => page.evaluate(() => localStorage.getItem('floodlight-fives.keys.v1'));
  // the key table input.tick() reads: [mode][player][action] -> key codes (names of the indices)
  R.table = () => page.evaluate(async () => {
    const t = __pf.input.bind;
    return Array.from(t);
  });
  // Title -> EXTRAS -> SETTINGS -> CONTROLS (the keys)
  R.toControls = async () => {
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.EXTRAS);
    await R.frames(2);
    await R.press('Enter');
    await toExtrasRow(page, R.press, 'settings');
    await R.press('Enter');
    await R.press('ArrowUp');                     // COMMENTARY -> CONTROLS (UP wraps)
    await R.press('Enter');
    return (await R.ex()).screen;
  };
  // the CONTROLS cursor to (row, col)
  R.cell = async (row, col) => {
    const u = await R.ex();
    await R.press('ArrowDown', (row - u.row + 10) % 10);
    if (row < 8 && (await R.ex()).col !== col) await R.press('ArrowRight');
  };
  // Enter on (row, col), then the key `code`
  R.bind = async (row, col, code) => {
    await R.cell(row, col);
    await R.press('Enter');
    const w = await R.ex();
    await R.press(code);
    return { w, after: await R.ex() };
  };
  // A match: player 1's (team 0's) selected player on the ball in open play, the opponents away,
  // every key up.
  R.prep = () => page.evaluate(async () => {
    const { takeBall } = await import('./src/sim/match.js');
    const m = __pf.match, { ST } = __pf;
    let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
    const t = m.teams[0], p = t.players[t.selected];
    p.x = p.px = 300; p.y = p.py = 190;
    for (const q of m.teams[1].players) if (!q.keeper) { q.x = q.px = 120; q.kickCd = 2; }
    takeBall(m, p); p.kickCd = 0;
    __pf.input.down.fill(0); __pf.input.latch.fill(0);
    __pf.step(1);
    return { owner: m.ball.owner === p, shots: m.shots[0] };
  });
  // `code` held for 20 ticks (the slots and the charge then), released, 30 ticks on (the shots)
  R.hold = async (code) => {
    await page.keyboard.down(code);
    const a = await page.evaluate(() => {
      __pf.step(20);
      const t = __pf.match.teams[0], p = t.players[t.selected];
      return { shoot: __pf.slot.shoot, p2shoot: __pf.slot2.shoot, charging: p.charging, owner: __pf.match.ball.owner === p };
    });
    await page.keyboard.up(code);
    const b = await page.evaluate(() => { __pf.step(30); return { shots: __pf.match.shots[0] }; });
    return { a, b };
  };
  // D and `code` held 20 ticks from R.prep: sprinting? (P1's and P2's slots), his speed, and the
  // run and sprint speeds he would have (with the ball or not)
  R.sprint = async (code) => {
    await R.prep();
    await page.keyboard.down('KeyD');
    await page.keyboard.down(code);
    const r = await page.evaluate(async () => {
      const { PLAYER } = await import('./src/config.js');
      __pf.step(20);
      const m = __pf.match, t = m.teams[0], p = t.players[t.selected], has = m.ball.owner === p;
      const k = t.skill.speed * p.spd * p.sta * m.speed;      // p.sta: fatigue (6.6a), 1 when off
      return { sprint: __pf.slot.sprint, p2: __pf.slot2.sprint, v: Math.round(Math.hypot(p.vx, p.vy) * 10) / 10,
        run: Math.round(PLAYER.run * k * (has ? PLAYER.ballRunMul : 1) * 10) / 10, want: Math.round(PLAYER.sprint * k * (has ? PLAYER.ballSprintMul : 1) * 10) / 10 };
    });
    await page.keyboard.up(code);
    await page.keyboard.up('KeyD');
    await page.evaluate(() => __pf.step(1));
    return r;
  };

  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await R.reload();

  // ---- 6.1b: the hints at the defaults (1 player: ENTER, SHIFT; 2 players: J, L-SHIFT) ----------
  {
    await page.evaluate(() => __pf.title());
    await R.frames(3);
    const title = (await R.texts()).split('|');
    const iss = await R.issues(/SHOOT|SPRINT|MOVE/);
    await R.pal('title-defaults');
    // the tutorial's SPRINT and SHOOT steps, the shooting gallery
    await page.evaluate(() => __pf.startTraining(0));
    await page.evaluate(async () => { const L = await import('./src/training/logic.js'); __pf.training.session.step = L.STEP.SPRINT; });
    await R.frames(3);
    const tSprint = await R.texts();
    iss.push(...await R.issues(/SHIFT|SPRINT/));
    await R.pal('training-sprint-defaults');
    await page.evaluate(async () => { const L = await import('./src/training/logic.js'); __pf.training.session.step = L.STEP.SHOOT; });
    await R.frames(3);
    const tShoot = await R.texts();
    iss.push(...await R.issues(/ENTER|SHOOT/));
    await R.pal('training-shoot-defaults');
    await page.evaluate(() => __pf.startTraining(1));
    await R.frames(4);
    const gal = await R.texts();
    iss.push(...await R.issues(/ENTER|SHOOT/));
    await R.pal('training-gallery-defaults');
    await page.evaluate(() => __pf.toTraining());
    await R.frames(2);
    // 2 PLAYERS: the mode screen names both players' 2-player keys
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.TWO);
    await R.frames(2);
    await R.press('Enter');
    const two = await R.texts();
    await R.pal('two-players-defaults');
    await R.press('Escape');
    check('1-player hints at the defaults say ENTER and SHIFT: the title help (WASD/ARROWS MOVE - SPACE PASS/SWITCH, ENTER SHOOT - SHIFT SPRINT - L SKILL), the tutorial (HOLD SHIFT - SPRINT, TAP ENTER - SHOOT), the gallery (ENTER - SHOOT (HOLD TO CHARGE)); the 2 PLAYERS screen: P1 WASD SPACE J L-SHIFT L',
      title.includes('WASD/ARROWS MOVE - SPACE PASS/SWITCH') && title.includes('ENTER SHOOT - SHIFT SPRINT - L SKILL') &&
      tSprint.includes('HOLD SHIFT - SPRINT') && tShoot.includes('TAP ENTER - SHOOT') && gal.includes('ENTER - SHOOT (HOLD TO CHARGE)') &&
      two.includes('P1 WASD SPACE J L-SHIFT L  -  P2 ARROWS , . / ;'),
      `${title.filter((x) => /MOVE|SHOOT/.test(x)).join(' / ')} || ${tSprint.slice(0, 80)} || ${two.slice(0, 120)}`);
    check('frame_check on the 320x180 frames whose hints changed (the title help, the tutorial and gallery prompts): no overlap, nothing off screen',
      iss.length === 0, iss.slice(0, 4).join(' | '));
  }

  // ---- 6.1b: a 1P match at the defaults ---------------------------------------------------------
  {
    await page.evaluate(() => __pf.start('1p', 'normal', { seed: 321 }));
    await R.frames(2);
    const sh = {};
    for (const code of ['Enter', 'NumpadEnter', 'KeyJ', 'KeyV']) { const p = await R.prep(); sh[code] = { p, h: await R.hold(code) }; }
    const shot = (x) => x.p.owner && x.h.a.shoot && x.h.a.charging && x.h.b.shots === x.p.shots + 1;
    check('1P match at the defaults: ENTER and the numpad ENTER shoot (held: charging; released: the shot leaves the foot); J and V still do',
      Object.values(sh).every(shot), JSON.stringify(sh));
    const sp = {};
    for (const code of ['ShiftLeft', 'ShiftRight', 'KeyK', 'KeyB']) sp[code] = await R.sprint(code);
    check('1P: left SHIFT and right SHIFT sprint (the player at the sprint speed, not the run speed); K and B still do',
      Object.values(sp).every((x) => x.sprint && x.v > x.run * 1.2 && Math.abs(x.v - x.want) < 3), JSON.stringify(sp));
    // the pause panel (its rows, 6.6a / 6.6b: RESUME, TACTIC, SUBS, QUIT TO TITLE): ENTER on RESUME resumes,
    // and that press (held on) does not charge or shoot
    const p0 = await R.prep();
    await R.press('Escape');
    await R.frames(2);
    const pz = await page.evaluate(() => __pf.app.paused);
    const pt = await R.texts();
    const pIss = await R.issues(/RESUME|QUIT|PAUSED/);
    await R.pal('pause-1p');
    await page.keyboard.down('Enter');
    await page.waitForFunction(() => !__pf.app.paused, null, { timeout: 5000 }).catch(() => {});
    const held = await page.evaluate(() => {
      __pf.step(20);
      const t = __pf.match.teams[0], p = t.players[t.selected];
      return { paused: __pf.app.paused, shoot: __pf.slot.shoot, charging: p.charging, owner: __pf.match.ball.owner === p };
    });
    await page.keyboard.up('Enter');
    const shots = await page.evaluate(() => { __pf.step(30); return __pf.match.shots[0]; });
    check('pause panel (RESUME selected): ENTER resumes; the press that resumed, held on, neither charges nor shoots',
      p0.owner && pz && /RESUME\|(>\|<\|)?TACTIC\|BALANCED\|SUBS\|QUIT TO TITLE/.test(pt) && pIss.length === 0 && !held.paused && held.owner && !held.shoot && !held.charging && shots === p0.shots,
      JSON.stringify({ pz, held, shots, before: p0.shots, pIss }));
  }

  // ---- 6.1b: a 2P match at the defaults ---------------------------------------------------------
  {
    await page.evaluate(() => __pf.start('2p', 'normal', { seed: 654 }));
    await R.frames(2);
    const p1 = await R.prep();
    const ent = await R.hold('Enter');
    const p2 = await R.prep();
    const jj = await R.hold('KeyJ');
    check('2P match at the defaults: ENTER does not shoot (for either player); J shoots for P1',
      p1.owner && !ent.a.shoot && !ent.a.p2shoot && !ent.a.charging && ent.b.shots === p1.shots && p2.owner && jj.a.shoot && !jj.a.p2shoot && jj.b.shots === p2.shots + 1,
      JSON.stringify({ p1, ent, p2, jj }));
    const sp = {};
    for (const code of ['ShiftLeft', 'ShiftRight', 'KeyK']) sp[code] = await R.sprint(code);
    const L = sp.ShiftLeft, Rt = sp.ShiftRight, Kk = sp.KeyK;
    check('2P: left SHIFT sprints for P1 only; right SHIFT is P2\'s sprint (P1 runs at his run speed); K still sprints for P1',
      L.sprint && !L.p2 && L.v > L.run * 1.2 && !Rt.sprint && Rt.p2 && Rt.v < Rt.run * 1.1 && Kk.sprint && !Kk.p2 && Kk.v > Kk.run * 1.2, JSON.stringify(sp));
  }

  // ---- 6.1b: OK in a match - a press as half time, the result or a replay appears does not skip it
  // Frames are run with __pf.drive (deterministic times) and the keys are window key events, as
  // the browser sends them.
  {
    await page.evaluate(() => __pf.start('1p', 'normal', { seed: 99, halfSeconds: 3 }));
    await R.frames(2);
    const ht = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match, F = 1000 / 60;
      const key = (type) => window.dispatchEvent(new KeyboardEvent(type, { code: 'Enter', key: 'Enter' }));
      __pf.input.down.fill(0); __pf.input.latch.fill(0);
      let g = 0; while (m.state !== ST.HALFTIME && g++ < 60 * 30) __pf.step(1);
      // ENTER pressed as the whistle blows (a shot on its way), then held through the break
      key('keydown');
      __pf.drive(12, F);
      const early = { st: m.state, skip: m.skip, t: m.stateT };
      __pf.drive(30, F);
      const held = { st: m.state, skip: m.skip, t: m.stateT };
      key('keyup');
      // a fresh press 0.7 s in: the break ends; ENTER held on is not a shot at the kick-off
      key('keydown');
      __pf.drive(2, F);
      const skip = { st: m.state, half: m.half };
      __pf.drive(20, F);
      const t = m.teams[0], p = t.players[t.selected];
      const after = { shoot: __pf.slot.shoot, charging: p.charging };
      key('keyup');
      return { early, held, skip, after };
    });
    check('half time: ENTER pressed as the whistle blows and held does not skip the break (0.2 s, 0.7 s in); a fresh press then does, and held on it does not shoot in the second half',
      ht.early.st === 4 && !ht.early.skip && ht.held.st === 4 && !ht.held.skip && ht.held.t > 0.6 && ht.skip.half === 2 && ht.skip.st !== 4 &&
      !ht.after.shoot && !ht.after.charging, JSON.stringify(ht));
    const ft = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match, F = 1000 / 60;
      const key = (type) => window.dispatchEvent(new KeyboardEvent(type, { code: 'Enter', key: 'Enter' }));
      let g = 0; while (m.state !== ST.FULLTIME && g++ < 60 * 30) { m.skip = true; __pf.step(1); }
      window.__pfOld = m;                         // kept by identity: a property added to the match would change its shape (and deopt the sim)
      // ENTER pressed at the final whistle and held
      key('keydown');
      g = 0; while (m.stateT < 1.75 && g++ < 400) __pf.drive(1, F);
      const whistle = { same: __pf.match === m, st: m.state, t: m.stateT, screen: __pf.app.screen };
      key('keyup');
      // a fresh press as the result panel has just appeared (1.75 s; it shows from 1.6 s)
      key('keydown');
      __pf.drive(2, F);
      const early = { same: __pf.match === m, st: m.state, t: m.stateT };
      g = 0; while (m.stateT < 2.6 && g++ < 400) __pf.drive(1, F);
      const held = { same: __pf.match === m, st: m.state, t: m.stateT };
      key('keyup');
      // a fresh press 1 s into the panel: the rematch
      key('keydown');
      __pf.drive(2, F);
      const re = { same: __pf.match === m, tag: __pf.match === window.__pfOld, st: __pf.match.state, screen: __pf.app.screen };
      key('keyup');
      window.__pfOld = null;
      return { whistle, early, held, re };
    });
    await R.frames(2);
    check('result panel: ENTER pressed at the final whistle and held, or pressed as the panel appears (1.75 s), does not skip it; a fresh press 1 s in plays the rematch',
      ft.whistle.same && ft.whistle.st === 5 && ft.early.same && ft.early.st === 5 && ft.held.same && ft.held.st === 5 && ft.held.t >= 2.6 &&
      !ft.re.same && !ft.re.tag && ft.re.st !== 5 && ft.re.screen === 1, JSON.stringify(ft));
    // a goal replay (phase 6, quicker replays): a tap does not skip it, a 0.5 s hold does; ENTER
    // pressed as it starts (its first 0.4 s) or held from before it counts only once pressed again
    await page.evaluate(() => {
      const { ST } = __pf, F = 1000 / 60;
      window.__ckey = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code }));
      // a fresh match of `mode`, a goal for team 0 (`before()` runs as it goes in), then frames
      // until its replay is `el` s in
      window.__rpGoal = (mode, el, before) => {
        __pf.replay.off = false;
        __pf.start(mode, 'normal', { seed: 5 });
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
        const goal = m.state === ST.GOAL;
        if (before) before();
        g = 0; while (!__pf.replay.active && g++ < 300) __pf.drive(1, F);
        const r = __pf.replay.r;
        while (__pf.replay.active && r.elapsed < el - 1e-9 && g++ < 1000) __pf.drive(1, F);
        return goal && __pf.replay.active;
      };
      // `code` held for at most n frames, or until the replay ends: the frames it took
      window.__holdKey = (code, n) => {
        __ckey('keydown', code);
        let f = 0;
        while (__pf.replay.active && f < n) { __pf.drive(1, F); f++; }
        __ckey('keyup', code); __pf.drive(1, F);
        return f;
      };
    });
    const rp = await page.evaluate(() => {
      const F = 1000 / 60, r = __pf.replay.r;
      const on = __rpGoal('1p', 0);
      const e0 = r.elapsed;
      __ckey('keydown', 'Enter'); __pf.drive(3, F);
      const early = { active: __pf.replay.active, at: e0, skipT: __pf.app.skipT };
      __pf.drive(27, F); __ckey('keyup', 'Enter'); __pf.drive(1, F);
      const late = { active: __pf.replay.active, at: r.elapsed, skipT: __pf.app.skipT };
      __ckey('keydown', 'Enter'); __pf.drive(3, F); __ckey('keyup', 'Enter'); __pf.drive(20, F);
      const tap = { active: __pf.replay.active, skipT: __pf.app.skipT };
      __ckey('keydown', 'Enter');
      let n = 0;
      while (__pf.replay.active && n < 60) { __pf.drive(1, F); n++; }
      __pf.drive(20, F);                           // held on into play: no shot
      const t = __pf.match.teams[0], p = t.players[t.selected];
      const hold = { active: __pf.replay.active, frames: n, shoot: __pf.slot.shoot, charging: !!p.charging, paused: __pf.app.paused };
      __ckey('keyup', 'Enter');
      // ENTER held as the goal goes in (a shot charging), on into the replay
      const on2 = __rpGoal('1p', 0, () => __ckey('keydown', 'Enter'));
      __pf.drive(60, F);
      const stale = { on: on2, active: __pf.replay.active, skipT: __pf.app.skipT, at: r.elapsed };
      __ckey('keyup', 'Enter');
      __pf.replay.off = true;
      return { on, early, late, tap, hold, stale };
    });
    check('goal replay: ENTER pressed as it starts (its first 0.4 s) is let go, held on to 0.5 s it does not skip; a tap 0.5 s in does not; a 0.5 s hold does (and is no shot); held from before the goal it does not count (1 s)',
      rp.on && rp.early.at < 0.1 && rp.early.active && rp.late.active && rp.late.skipT === 0 && rp.late.at >= 0.5 && rp.tap.active && rp.tap.skipT === 0 &&
      !rp.hold.active && Math.abs(rp.hold.frames - 30) <= 1 && !rp.hold.shoot && !rp.hold.charging && !rp.hold.paused &&
      rp.stale.on && rp.stale.active && rp.stale.skipT === 0 && rp.stale.at > 0.95, JSON.stringify(rp));
    // which keys skip: in 1 player ENTER, the numpad's ENTER, SPACE (PASS), J and C (his PASS
    // extra); not K (SPRINT) or D (move); in 2 players also P2's PASS (,), not his SHOOT (.)
    const which = await page.evaluate(() => {
      const out = {};
      for (const [mode, code] of [['1p', 'NumpadEnter'], ['1p', 'Space'], ['1p', 'KeyJ'], ['1p', 'KeyC'], ['1p', 'KeyK'], ['1p', 'KeyD'],
        ['2p', 'Comma'], ['2p', 'Space'], ['2p', 'Enter'], ['2p', 'Period']]) {
        const on = __rpGoal(mode, 0.5);
        const f = __holdKey(code, 45);
        out[mode + ' ' + code] = on ? (__pf.replay.active ? 'no' : f) : 'no replay';
        __pf.replay.end();
      }
      __pf.replay.off = true;
      return out;
    });
    const skips = (k) => typeof which[k] === 'number' && Math.abs(which[k] - 30) <= 1;
    check('goal replay: held 0.5 s, NUMPAD ENTER, SPACE, J and C (P1 PASS) skip it in 1P, K and D do not; in 2P P2\'s PASS (,), SPACE and ENTER skip, P2\'s SHOOT (.) does not',
      skips('1p NumpadEnter') && skips('1p Space') && skips('1p KeyJ') && skips('1p KeyC') && which['1p KeyK'] === 'no' && which['1p KeyD'] === 'no' &&
      skips('2p Comma') && skips('2p Space') && skips('2p Enter') && which['2p Period'] === 'no', JSON.stringify(which));
    // the hints: 1 player HOLD ENTER - SKIP, 2 players HOLD SPACE OR ENTER - SKIP (screenshots)
    const hint1 = await page.evaluate(() => __rpGoal('1p', 0.5));
    const h1 = await R.texts(), h1p = await R.pal('replay-hint-1p'), h1i = await R.issues(/HOLD/);
    await page.evaluate(() => __pf.replay.end());
    const hint2 = await page.evaluate(() => __rpGoal('2p', 0.5));
    const h2 = await R.texts(), h2p = await R.pal('replay-hint-2p'), h2i = await R.issues(/HOLD/);
    await page.evaluate(() => { __pf.replay.end(); __pf.replay.off = true; });
    check('goal replay hints: HOLD ENTER - SKIP in 1P, HOLD SPACE OR ENTER - SKIP in 2P; palette-exact, clear of the HUD',
      hint1 && hint2 && /\|HOLD ENTER - SKIP\|/.test('|' + h1 + '|') && /\|HOLD SPACE OR ENTER - SKIP\|/.test('|' + h2 + '|') && h1p.off === 0 && h2p.off === 0 &&
      h1i.length === 0 && h2i.length === 0, `${h1} / ${h2}; ${h1p.off} + ${h2p.off} off-palette px; ${h1i.concat(h2i).join('; ')}`);
    // a pad: A held 0.5 s skips, a tap of A does not, nor B (SHOOT) held; A held from before the
    // goal counts only once let go; START skips at once; the hint says HOLD A - SKIP
    await page.evaluate(() => {
      const btn = () => ({ pressed: false, value: 0 });
      window.__fakePads = [{ index: 0, id: 'fake', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn) }];
      navigator.getGamepads = () => window.__fakePads;
      __pf.input.pads = 1;
    });
    const pad = await page.evaluate(() => {
      const F = 1000 / 60, b = window.__fakePads[0].buttons, r = __pf.replay.r;
      const btnFrames = (i, n) => { b[i].pressed = true; let f = 0; while (__pf.replay.active && f < n) { __pf.drive(1, F); f++; } b[i].pressed = false; __pf.drive(1, F); return f; };
      const on = __rpGoal('1p', 0.5);
      btnFrames(0, 2); __pf.drive(10, F);
      const tap = { active: __pf.replay.active, last: __pf.input.lastPad };
      btnFrames(1, 45);
      const shootHeld = __pf.replay.active;
      const hold = btnFrames(0, 45);
      const holdOk = !__pf.replay.active;
      // A held as the goal goes in, on into the replay
      const on2 = __rpGoal('1p', 0, () => { b[0].pressed = true; });
      __pf.drive(60, F);
      const stale = { active: __pf.replay.active, skipT: __pf.app.skipT, at: r.elapsed };
      b[0].pressed = false; __pf.drive(2, F);
      const again = btnFrames(0, 45);
      const againOk = !__pf.replay.active;
      // START (button 9): at once
      const on3 = __rpGoal('1p', 0.5);
      const st = btnFrames(9, 1);
      const start = { active: __pf.replay.active, frames: st, paused: __pf.app.paused };
      __pf.replay.off = true;
      return { on, tap, shootHeld, hold, holdOk, on2, stale, again, againOk, on3, start };
    });
    check('goal replay, a pad: a tap of A and B held do not skip; A held 0.5 s does; A held from before the goal counts only once let go and pressed again; START skips at once (no pause)',
      pad.on && pad.tap.active && pad.tap.last && pad.shootHeld && pad.holdOk && Math.abs(pad.hold - 30) <= 1 && pad.on2 && pad.stale.active && pad.stale.skipT === 0 &&
      pad.stale.at > 0.95 && pad.againOk && Math.abs(pad.again - 30) <= 1 && pad.on3 && !pad.start.active && pad.start.frames === 1 && !pad.start.paused, JSON.stringify(pad));
    // the pad's hint, and its bar filling (A held: the frame grabbed as the hold passes 0.2 s)
    const hintP = await page.evaluate(() => { const ok = __rpGoal('1p', 0.5); window.__fakePads[0].buttons[1].pressed = true; __pf.drive(2, 1000 / 60); window.__fakePads[0].buttons[1].pressed = false; __pf.drive(2, 1000 / 60); return ok && __pf.input.lastPad; });
    const hp = await R.texts(), hpp = await R.pal('replay-hint-pad'), hpi = await R.issues(/HOLD/);
    const barP = await page.evaluate(() => {
      const F = 1000 / 60, b = window.__fakePads[0].buttons;
      b[0].pressed = true;
      let f = 0;
      while (__pf.replay.active && __pf.app.skipT < 0.25 && f++ < 40) __pf.drive(1, F);
      const L = __pf.layout();
      const bar = L.items.filter((i) => i.k === 'g' && i.s === 'bar' && i.y > 150).map((i) => [i.x, i.y, i.w]);
      const st = __pf.app.skipT;
      b[0].pressed = false; __pf.drive(1, F);
      return { active: __pf.replay.active, st, bar, after: __pf.app.skipT };
    });
    await page.evaluate(() => { __pf.replay.end(); __pf.replay.off = true; __pf.input.pads = 0; window.__fakePads = []; });
    check('goal replay hint with a pad: HOLD A - SKIP, palette-exact, clear of the HUD; A held fills its bar and letting go empties it',
      hintP && /\|HOLD A - SKIP\|/.test('|' + hp + '|') && hpp.off === 0 && hpi.length === 0 && barP.active && barP.st >= 0.25 && barP.bar.length === 1 &&
      barP.bar[0][2] === 13 * 6 && barP.after === 0, `${hp}; ${hpp.off} off-palette px; ${hpi.join('; ')}; ${JSON.stringify(barP)}`);
    // the shoot-out: the human taker shoots with ENTER; it does nothing else there
    await page.evaluate(() => { __pf.settings.drawPens = true; __pf.start('1p', 'normal', { seed: 77, halfSeconds: 3 }); });
    const pk0 = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      __pf.input.down.fill(0); __pf.input.latch.fill(0);
      while (m.state !== ST.FULLTIME && g++ < 40000) {
        m.skip = true;
        if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
        __pf.step(1);
      }
      g = 0; while (!(m.state === ST.PENS && m.pk.kt === 0 && m.pk.phase === 0) && g++ < 6000) __pf.step(1);
      window.__pfOld = m;
      return { pens: m.state === ST.PENS };
    });
    await page.waitForFunction(() => __pf.match.pk && __pf.match.pk.kt === 0 && __pf.match.pk.phase === 1, null, { timeout: 5000 }).catch(() => {});
    const taken0 = await page.evaluate(() => ({ n: __pf.match.pk.taken[0], humanT: __pf.match.pk.humanT }));
    await page.keyboard.down('Enter');
    await sleep(400);
    const mid = await page.evaluate(() => ({ charging: __pf.match.pk.taker.charging, ch: __pf.match.pk.taker.charge }));
    await page.keyboard.up('Enter');
    await page.waitForFunction((n) => __pf.match.pk.taken[0] > n || __pf.match.state !== __pf.ST.PENS, taken0.n, { timeout: 5000 }).catch(() => {});
    const pk1 = await page.evaluate(() => ({ n: __pf.match.pk.taken[0], same: __pf.match === window.__pfOld, paused: __pf.app.paused, screen: __pf.app.screen }));
    await page.evaluate(() => { window.__pfOld = null; __pf.settings.drawPens = false; __pf.title(); });
    await R.frames(2);
    check('shoot-out: the human taker charges with ENTER held and strikes on release (the kick taken); ENTER does nothing else there (the same match, not paused)',
      pk0.pens && taken0.humanT && mid.charging && mid.ch > 0.1 && pk1.n === taken0.n + 1 && pk1.same && !pk1.paused && pk1.screen === 1,
      JSON.stringify({ pk0, taken0, mid, pk1 }));
  }

  // ---- prio 1: T (a pad's BACK) opens TACTIC and SUBS -------------------------------------------
  // A CPU match: the kick-off line names the key; T pauses on TACTIC, the match stands still, a
  // tactic picked applies when T closes it again; co-op the same; 2 PLAYERS (no tactics or subs)
  // says so and does not pause; a pad's BACK opens and closes it; T never touches the scanlines.
  {
    const fx0 = await page.evaluate(() => __pf.renderer.fx);
    const toPlay = () => page.evaluate(() => { const m = __pf.match, { ST } = __pf; let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1); return m.state === ST.PLAY; });
    const st = () => page.evaluate(() => {
      const a = __pf.app, m = __pf.match;
      return { paused: a.paused, row: a.paused ? a.pRows[a.pauseIdx] : -1, tick: m.tick, tac: m.tactics ? m.tactics.cur[0] : -1, pick: a.tacPick, fx: __pf.renderer.fx };
    });
    await page.evaluate(() => __pf.start('1p', 'normal', { seed: 901 }));
    await R.frames(2);
    const ko = await R.texts(), koPal = await R.pal('team-hint-kickoff'), koIss = await R.issues(/TACTIC AND SUBS/);
    await toPlay();
    await R.press('KeyT');
    const t1 = await st(), txt1 = await R.texts();
    await R.pal('team-key-pause-tactic');
    await R.frames(6);
    const t1b = await st();
    await R.press('ArrowRight');
    await R.press('KeyT');
    await R.frames(2);
    const t2 = await st();
    check('T in a 1 PLAYER match: the kick-off says T - TACTIC AND SUBS; T pauses on the TACTIC row (the match stands still); RIGHT picks ATTACKING; T again resumes with it applied; the scanlines untouched',
      /\|T - TACTIC AND SUBS\|/.test('|' + ko + '|') && koPal.off === 0 && koIss.length === 0 &&
      t1.paused && t1.row === 1 && /PAUSED/.test(txt1) && /TACTIC/.test(txt1) && /SUBS/.test(txt1) && t1b.tick === t1.tick &&
      !t2.paused && t2.tac === 2 && t2.fx === fx0 && t1.fx === fx0, JSON.stringify({ t1, t1b, t2, off: koPal.off, koIss }));
    // co-op: the same menu
    await page.evaluate(() => __pf.start('coop', 'normal', { seed: 902 }));
    await R.frames(2);
    await toPlay();
    await R.press('KeyT');
    const c1 = await st();
    await R.press('KeyT');
    const c2 = await st();
    check('T in co-op opens the pause menu on TACTIC, and closes it', c1.paused && c1.row === 1 && !c2.paused, JSON.stringify({ c1, c2 }));
    // 2 PLAYERS versus: no TACTIC or SUBS - a line says so, no pause
    await page.evaluate(() => __pf.start('2p', 'normal', { seed: 903 }));
    await R.frames(2);
    const ko2 = await R.texts();
    await toPlay();
    await R.press('KeyT');
    const v1 = await st(), vt = await R.texts(), vPal = await R.pal('team-key-2p-none'), vIss = await R.issues(/NO TACTICS/);
    check('T in 2 PLAYERS: NO TACTICS OR SUBS IN THIS MATCH at the bottom (palette-exact, clear of the HUD), no pause; no kick-off hint there',
      !v1.paused && /NO TACTICS OR SUBS IN THIS MATCH/.test(vt) && vPal.off === 0 && vIss.length === 0 && !/TACTIC AND SUBS/.test(ko2) && v1.fx === fx0,
      JSON.stringify({ v1, off: vPal.off, vIss }));
    // a pad's BACK (standard button 8): opens it on TACTIC, and closes it; the kick-off names BACK
    const padT = await page.evaluate(() => {
      const btn = () => ({ pressed: false, value: 0 });
      window.__fakePads = [{ index: 0, id: 'fake', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn) }];
      navigator.getGamepads = () => window.__fakePads;
      __pf.input.pads = 1;
      const F = 1000 / 60, b = window.__fakePads[0].buttons, a = __pf.app;
      __pf.start('1p', 'normal', { seed: 904 });
      b[8].pressed = true; __pf.drive(1, F); b[8].pressed = false; __pf.drive(1, F);   // a press: lastPad
      const r = { pausedKO: a.paused };
      if (a.paused) { b[8].pressed = true; __pf.drive(1, F); b[8].pressed = false; __pf.drive(1, F); }
      r.hint = __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).includes('BACK - TACTIC AND SUBS');
      const m = __pf.match, { ST } = __pf; let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
      b[8].pressed = true; __pf.drive(1, F); b[8].pressed = false; __pf.drive(2, F);
      r.open = a.paused; r.row = a.paused ? a.pRows[a.pauseIdx] : -1;
      b[8].pressed = true; __pf.drive(1, F); b[8].pressed = false; __pf.drive(2, F);
      r.closed = !a.paused; r.screen = a.screen;
      __pf.input.pads = 0; window.__fakePads = [];
      return r;
    });
    check("a pad's BACK button opens the pause menu on TACTIC and closes it (the kick-off line says BACK - TACTIC AND SUBS)",
      padT.hint && padT.open && padT.row === 1 && padT.closed && padT.screen === 1, JSON.stringify(padT));
    await page.evaluate(() => __pf.title());
    await R.frames(2);
    // the pad was the last device used: the title shows its buttons; a key press brings player 1's keys back
    const tp = (await R.texts()).split('|');
    await R.press('ArrowDown');
    await R.press('ArrowUp');
    const tk = (await R.texts()).split('|');
    check("after a pad's press the title shows the pad's buttons, and a key press brings player 1's keys back",
      tp.includes('STICK MOVE - A PASS - LB SWITCH') && tp.includes('B SHOOT - RT SPRINT - X CHIP/TACKLE') && !tp.includes('WASD/ARROWS MOVE - SPACE PASS/SWITCH') &&
      tk.includes('WASD/ARROWS MOVE - SPACE PASS/SWITCH') && !tk.includes('STICK MOVE - A PASS - LB SWITCH'), tp.slice(-4).join('|') + ' -> ' + tk.slice(-4).join('|'));
  }

  // ---- the CONTROLS screen ---------------------------------------------------------------------
  {
    const t0 = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s));
    const sc = await R.toControls();
    const u = await R.ex();
    const tx = await R.texts();
    await R.pal('controls');
    const ls = await page.evaluate(() => localStorage.getItem('floodlight-fives.keys.v1'));
    check('EXTRAS -> SETTINGS -> CONTROLS: UP DOWN LEFT RIGHT PASS SHOOT SPRINT SKILL with P1 and P2 keys (the defaults), RESET TO DEFAULTS and BACK; opening writes nothing',
      sc === 'controls' && u.row === 0 && u.col === 0 && !u.waiting && same(u.keys, { p1: K.DEFAULT_KEYS[0], p2: K.DEFAULT_KEYS[1] }) &&
      ['UP', 'DOWN', 'LEFT', 'RIGHT', 'PASS', 'SHOOT', 'SPRINT', 'SKILL', 'PLAYER 1', 'PLAYER 2', 'RESET TO DEFAULTS', 'BACK', 'W', 'SPACE', 'J', 'L-SHIFT', ',', ';'].every((s) => tx.split('|').includes(s)) &&
      ls === null && t0.includes('WASD/ARROWS MOVE - SPACE PASS/SWITCH') && t0.includes('ENTER SHOOT - SHIFT SPRINT - L SKILL'), tx.slice(0, 200));
    // navigation: DOWN wraps over the 10 rows, LEFT/RIGHT the column
    await R.press('ArrowUp');
    const up = await R.ex();
    await R.press('ArrowDown');
    await R.press('ArrowRight');
    const right = await R.ex();
    await R.pal('controls-p2-column');
    await R.press('ArrowLeft');
    check('CONTROLS: UP from UP wraps to BACK, RIGHT/LEFT move between the P1 and P2 columns', up.row === 9 && right.row === 0 && right.col === 1 && (await R.ex()).col === 0,
      `${up.row} ${right.row}/${right.col}`);
    // the line under the table: the default and the extra keys (in every mode, in 1 player only)
    const line = async (row, col) => { await R.cell(row, col); return (await R.texts()).split('|'); };
    const iShoot = await line(5, 0);
    const iSprint = await line(6, 0);
    await R.pal('controls-p1-sprint');
    const iUp = await line(0, 0);
    const iPass = await line(4, 0);
    const iP2 = await line(6, 1);
    await R.press('ArrowLeft');
    const iReset = await line(8, 0);
    await R.cell(0, 0);
    const want = ['P1 SHOOT - DEFAULT J - V TOO, ENTER IN 1 PLAYER', 'P1 SPRINT - DEFAULT L-SHIFT - K AND B TOO, R-SHIFT IN 1 PLAYER', 'P1 UP - DEFAULT W - IN 1 PLAYER UP WORKS TOO',
      'P1 PASS - DEFAULT SPACE - C WORKS TOO', 'P2 SPRINT - DEFAULT / - R-SHIFT WORKS TOO', 'DEFAULTS: P1 WASD SPACE J L-SHIFT L  -  P2 ARROWS , . / ;'];
    const got = [iShoot, iSprint, iUp, iPass, iP2, iReset];
    check('CONTROLS at the defaults: the line names the extras: P1 SHOOT V TOO, ENTER IN 1 PLAYER; P1 SPRINT K AND B TOO, R-SHIFT IN 1 PLAYER; the arrows, C, P2\'s R-SHIFT; the RESET row the new defaults',
      want.every((w, i) => got[i].includes(w)), got.map((g, i) => g.find((x) => x.startsWith(want[i].slice(0, 8))) || '?').join(' | '));

    // rebind P1 SHOOT to X
    const r1 = await R.bind(5, 0, 'KeyX');
    await R.pal('controls-bound-x');
    const raw1 = JSON.parse(await R.raw());
    check('P1 SHOOT: ENTER waits for a key (capture on, PRESS A KEY - ESC CANCELS), X binds it: shown, saved at once, P1 SHOOT IS X',
      r1.w.waiting && r1.w.capture && !r1.after.waiting && !r1.after.capture && r1.after.keys.p1[5] === 'KeyX' && raw1.p1[5] === 'KeyX' && r1.after.msg === 'P1 SHOOT IS X',
      JSON.stringify(r1.after));
  }

  // ---- refusals, cancel and swaps ------------------------------------------------------------
  {
    await R.cell(4, 0);                        // P1 PASS
    await R.press('Enter');
    const tw = await R.texts();
    await R.pal('controls-waiting');
    const before = await R.ex();
    const st0 = await page.evaluate(() => ({ muted: __pf.sfx.muted, fx: __pf.renderer.fx, debug: __pf.app.showDebug, full: !!document.fullscreenElement }));
    const refused = [];
    for (const code of ['KeyM', 'KeyT', 'KeyF', 'KeyQ', 'KeyP', 'Backquote', 'Enter', 'Backspace', 'Tab', 'CapsLock']) {
      await R.press(code);
      const u = await R.ex();
      refused.push({ code, msg: u.msg, waiting: u.waiting, p1: u.keys.p1[4] });
      if (code === 'KeyM') await R.pal('controls-refused-m');
    }
    const st1 = await page.evaluate(() => ({ muted: __pf.sfx.muted, fx: __pf.renderer.fx, debug: __pf.app.showDebug, full: !!document.fullscreenElement, screen: __pf.app.screen }));
    const want = ['M TURNS THE SOUND ON/OFF', 'T OPENS TACTIC AND SUBS', 'F IS FULLSCREEN', 'Q QUITS TO THE TITLE', 'P PAUSES', 'BACKQUOTE SHOWS FRAME TIMES',
      'ENTER CONFIRMS IN MENUS', 'BACKSPACE GOES BACK IN MENUS', 'THAT KEY CANNOT BE USED', 'THAT KEY CANNOT BE USED'];
    check('refusals: M, T, F, Q, P, the backquote, ENTER, BACKSPACE each say what they do (+ PICK ANOTHER KEY), keys that cannot be bound say so; still waiting, nothing bound or saved',
      before.waiting && /PRESS A KEY - ESC CANCELS/.test(tw) && refused.every((r, i) => r.msg === want[i] + ' - PICK ANOTHER KEY' && r.waiting && r.p1 === 'Space') &&
      JSON.parse(await R.raw()).p1[4] === 'Space', refused.map((r) => `${r.code}: ${r.msg}`).join(' | '));
    check('while waiting the global keys do nothing else (M did not mute, T not the CRT look, ` not the overlay, F not fullscreen, Q / ESC not the title)',
      same(st0, { muted: st1.muted, fx: st1.fx, debug: st1.debug, full: st1.full }) && st1.screen === 4, `${JSON.stringify(st0)} ${JSON.stringify(st1)}`);
    await R.press('Escape');
    const esc = await R.ex();
    check('ESC cancels the wait: NOTHING CHANGED, the key kept, back on the screen (not to SETTINGS)',
      !esc.waiting && !esc.capture && esc.screen === 'controls' && esc.keys.p1[4] === 'Space' && esc.msg === 'NOTHING CHANGED', JSON.stringify(esc));
    // swap within P1: SPRINT on L (SKILL's) -> SKILL gets L-SHIFT; and back (SPRINT on L-SHIFT, SKILL's now)
    const s1 = await R.bind(6, 0, 'KeyL');
    await R.pal('controls-swapped');
    const s2 = await R.bind(6, 0, 'ShiftLeft');
    // P1 UP on the up arrow (P2's): P2 UP gets W; then back
    const s3 = await R.bind(0, 0, 'ArrowUp');
    const s4 = await R.bind(0, 0, 'KeyW');
    check('a key in use swaps: P1 SPRINT <- L gives P1 SKILL L-SHIFT (SWAPPED: P1 SKILL IS NOW L-SHIFT); P1 UP <- the up arrow gives P2 UP W; and back',
      s1.after.keys.p1[6] === 'KeyL' && s1.after.keys.p1[7] === 'ShiftLeft' && s1.after.msg === 'SWAPPED: P1 SKILL IS NOW L-SHIFT' &&
      s2.after.keys.p1[6] === 'ShiftLeft' && s2.after.keys.p1[7] === 'KeyL' && s3.after.keys.p1[0] === 'ArrowUp' && s3.after.keys.p2[0] === 'KeyW' &&
      s3.after.msg === 'SWAPPED: P2 UP IS NOW W' && s4.after.keys.p1[0] === 'KeyW' && s4.after.keys.p2[0] === 'ArrowUp',
      `${s1.after.msg} / ${s3.after.msg}`);
    // a P2 key: P2 PASS on U
    const p2 = await R.bind(4, 1, 'KeyU');
    const raw = JSON.parse(await R.raw());
    check('P2 PASS rebound to U (P2 column), saved', p2.after.keys.p2[4] === 'KeyU' && raw.p2[4] === 'KeyU' && raw.p1[5] === 'KeyX' && p2.after.msg === 'P2 PASS IS U', JSON.stringify(raw));
    await R.cell(5, 0);
    await R.pal('controls-custom');
  }

  // ---- the hints follow the keys ---------------------------------------------------------------
  {
    await page.evaluate(() => __pf.title());
    await R.frames(3);
    const title = await R.texts();
    await R.pal('title-rebound');
    // a training drill's prompt (the shooting gallery) and the tutorial's SHOOT step
    await page.evaluate(() => __pf.startTraining(1));
    await R.frames(4);
    const drill = await R.texts();
    await R.pal('training-gallery-rebound');
    await page.evaluate(() => __pf.startTraining(0));
    await page.evaluate(async () => { const L = await import('./src/training/logic.js'); __pf.training.session.step = L.STEP.SHOOT; });
    await R.frames(3);
    const tut = await R.texts();
    await page.evaluate(() => __pf.toTraining());
    await R.frames(2);
    // the 2 PLAYERS mode screen names both players' keys
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.TWO);
    await R.frames(2);
    await R.press('Enter');
    const two = await R.texts();
    await R.pal('two-players-keys');
    await R.press('Escape');
    check('the hints show the new keys: title help (X SHOOT; no ENTER), the gallery prompt (X - SHOOT), the tutorial (TAP X - SHOOT), the 2 PLAYERS screen (P1 ... X ... P2 ... U ...)',
      /\|WASD\/ARROWS MOVE - SPACE PASS\/SWITCH\|/.test('|' + title + '|') && title.includes('X SHOOT - SHIFT SPRINT - L SKILL') && !title.includes('J SHOOT') && !title.includes('ENTER SHOOT') &&
      drill.includes('X - SHOOT (HOLD TO CHARGE)') && tut.includes('TAP X - SHOOT') && two.includes('P1 WASD SPACE X L-SHIFT L  -  P2 ARROWS U . / ;'),
      `${title.slice(0, 160)} || ${drill.slice(0, 80)}`);
  }

  // ---- a 1P match: the new key shoots, the old one does not ------------------------------------
  {
    await page.evaluate(() => __pf.start('1p', 'normal', { seed: 321 }));
    await R.frames(2);
    const p0 = await R.prep();
    const j = await R.hold('KeyJ');
    const p1 = await R.prep();
    const x = await R.hold('KeyX');
    const p2 = await R.prep();
    const v = await R.hold('KeyV');              // V: SHOOT's extra goes with its default
    const p3 = await R.prep();
    const en = await R.hold('Enter');            // ENTER: the 1-player extra goes with it too
    check('1P match: X (the new P1 SHOOT) charges and shoots; J (the old key), V and ENTER (the extras: SHOOT is off its default) do nothing',
      p0.owner && !j.a.shoot && !j.a.charging && j.b.shots === p0.shots && p1.owner && x.a.shoot && x.a.charging && x.b.shots === p1.shots + 1 &&
      p2.owner && !v.a.shoot && !v.a.charging && v.b.shots === p2.shots && p3.owner && !en.a.shoot && !en.a.charging && en.b.shots === p3.shots,
      JSON.stringify({ p0, j, p1, x, p2, v, p3, en }));
    // movement and the arrows still work in 1P (P1's moves are the defaults); the old SPACE passes
    await page.keyboard.down('ArrowRight');
    const ar = await page.evaluate(() => { __pf.step(1); return __pf.slot.mx; });
    await page.keyboard.up('ArrowRight');
    await page.keyboard.down('KeyC');
    const cp = await page.evaluate(() => { __pf.step(1); return __pf.slot.pass; });
    await page.keyboard.up('KeyC');
    await page.evaluate(() => __pf.step(1));
    check('1P: the arrows still move P1 (its moves are the defaults), C still passes (PASS is the default)', ar === 1 && cp === true, `mx ${ar}, C pass ${cp}`);
  }

  // ---- a 2P match: P2's new PASS key ----------------------------------------------------------------
  {
    await page.evaluate(() => __pf.start('2p', 'normal', { seed: 654 }));
    await R.frames(2);
    const run = async (code) => {
      await page.evaluate(async () => {
        const { takeBall } = await import('./src/sim/match.js');
        const m = __pf.match, { ST } = __pf;
        let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
        const t = m.teams[1], p = t.players[t.selected];
        for (const q of m.teams[0].players) q.kickCd = 2;
        takeBall(m, p); p.kickCd = 0;
        window.__passer = p;
        __pf.input.down.fill(0); __pf.input.latch.fill(0);
        __pf.step(1);
      });
      await page.keyboard.down(code);
      const r = await page.evaluate(() => {
        __pf.step(1);
        const s = { pass: __pf.slot2.pass, pressed: __pf.slot2.passPressed, p1pass: __pf.slot.pass };
        __pf.step(12);
        s.left = __pf.match.ball.owner !== window.__passer;      // the ball has left the passer
        return s;
      });
      await page.keyboard.up(code);
      await page.evaluate(() => __pf.step(1));
      return r;
    };
    const u = await run('KeyU');
    const c = await run('Comma');
    await page.evaluate(() => { __pf.input.down.fill(0); });
    await page.keyboard.down('ArrowUp');
    const up = await page.evaluate(() => { __pf.step(1); return { p1: __pf.slot.my, p2: __pf.slot2.my }; });
    await page.keyboard.up('ArrowUp');
    await page.evaluate(() => __pf.step(1));
    check('2P match: U (the new P2 PASS) passes for P2 and not for P1; the old , does nothing; the up arrow moves P2 only',
      u.pass && u.pressed && !u.p1pass && u.left && !c.pass && !c.pressed && up.p2 === -1 && up.p1 === 0, JSON.stringify({ u, c, up }));
    await page.evaluate(() => __pf.title());
    await R.frames(2);
  }

  // ---- rumble: a fake pad with a vibrationActuator ----------------------------------------------------
  {
    await page.evaluate(() => {
      const calls = window.__rumbles = [];
      const btn = () => ({ pressed: false, value: 0 });
      const pad = { index: 0, id: 'fake', connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, btn),
        vibrationActuator: { type: 'dual-rumble', playEffect(type, o) { calls.push([type, o.duration, o.weakMagnitude, o.strongMagnitude]); return Promise.resolve('complete'); } } };
      window.__fakePads = [pad];
      navigator.getGamepads = () => window.__fakePads;
      __pf.input.pads = 1;
    });
    const kickBy = (human) => page.evaluate(async (h) => {
      const { takeBall } = await import('./src/sim/match.js');
      __pf.start('1p', 'normal', { seed: 777 });
      const m = __pf.match, { ST } = __pf;
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) { __pf.input.pollPads(); __pf.step(1); }
      const n0 = window.__rumbles.length;
      const t = m.teams[h ? 0 : 1], p = h ? t.players[t.selected] : t.players[3];
      for (const q of m.players) if (q !== p) q.kickCd = 3;
      if (!h) {
        // the CPU's forward in front of the human side's goal: it shoots at once
        const { FIELD } = await import('./src/config.js');
        p.x = p.px = FIELD.x0 + 50; p.y = p.py = FIELD.cy;
      }
      takeBall(m, p); p.kickCd = 0;
      __pf.input.pollPads();
      // the human: X (his SHOOT, 1-player table) held then released: a shot
      if (h) {
        const sk = __pf.input.bind[5 * __pf.input.kpa];
        __pf.input.down[sk] = 1; __pf.step(10); __pf.input.down[sk] = 0; __pf.step(4);
        return { calls: window.__rumbles.slice(n0), shots: m.shots[0], kicked: true };
      }
      // the CPU plays on: the rumbles of the tick its first kick happens in
      for (let i = 0; i < 900; i++) {
        const c0 = window.__rumbles.length;
        __pf.step(1);
        const ev = m.ev, lt = m.ball.lastTouch;
        let kick = false;
        for (let k = 0; k < ev.n; k++) if (ev.type[k] === 1) kick = true;     // EV.KICK
        if (kick && lt !== null && lt.team === m.teams[1]) return { calls: window.__rumbles.slice(c0), shots: m.shots[0], kicked: true, tick: i, lt: lt.gi };
      }
      return { calls: window.__rumbles.slice(n0), shots: m.shots[0], kicked: false };
    }, human);
    const hk = await kickBy(true);
    const ck = await kickBy(false);
    // a goal for the human's side
    const goal = await page.evaluate(() => {
      const m = __pf.match, b = m.ball, { ST } = __pf;
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
      const n0 = window.__rumbles.length;
      const p = m.teams[0].players[4], k = m.teams[1].players[0];
      k.kickCd = 3; k.y = k.py = 150;
      b.owner = null; b.x = b.px = 470; b.y = b.py = 192; b.z = 0; b.vx = 300; b.vy = 0; b.vz = 0; b.spin = 0;
      b.out = false; b.inGoal = 0; b.lastTouch = p; m.teams[0].lastTouch = p; b.shotId++;
      g = 0; while (m.state !== ST.GOAL && g++ < 240) { __pf.input.pollPads(); __pf.step(1); }
      return { goal: m.state === ST.GOAL, calls: window.__rumbles.slice(n0).filter((c) => c[1] >= 400) };
    });
    // VIBRATION off: nothing; a pad whose playEffect throws, or with no actuator: nothing, no error
    await page.evaluate(() => { __pf.input.vibration = false; });
    const off = await kickBy(true);
    await page.evaluate(() => { __pf.input.vibration = true; window.__fakePads[0].vibrationActuator.playEffect = () => { throw new Error('no rumble'); }; });
    const thr = await kickBy(true);
    await page.evaluate(() => { delete window.__fakePads[0].vibrationActuator; });
    const none = await kickBy(true);
    check('rumble: the human\'s kick plays a short weak dual-rumble on his pad; a CPU kick none; a goal for his side a long one',
      hk.calls.length >= 1 && hk.calls.every((c) => c[0] === 'dual-rumble') && hk.calls.some((c) => c[1] === 70 && c[2] === 0.35 && c[3] === 0) &&
      ck.kicked && ck.calls.length === 0 && goal.goal && goal.calls.length === 1 && goal.calls[0][1] === 450, JSON.stringify({ hk, ck, goal }));
    check('rumble: VIBRATION OFF plays nothing; a pad whose playEffect throws, or without an actuator, changes nothing and throws nothing',
      off.calls.length === 0 && off.shots >= 0 && thr.calls.length === 0 && none.calls.length === 0, JSON.stringify({ off: off.calls, thr: thr.calls, none: none.calls }));
    await page.evaluate(() => { __pf.input.pads = 0; window.__fakePads = []; __pf.title(); });
    await R.frames(2);
  }

  // ---- no per-frame allocation in a match with custom bindings -----------------------------------
  {
    // P1 SPRINT on R-SHIFT too (by the screen), so the match reads three rebound keys
    await R.toControls();
    await R.bind(6, 0, 'ShiftRight');
    const kb = await R.ex();
    await page.evaluate(() => __pf.title());
    await R.frames(2);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await page.evaluate(() => { __pf.teams.open('1p', 2); __pf.startTeams({ home: 0, away: 1, humans: [true, false], diff: 2 }); });
    await R.frames(2);
    // warm-up, as npm test's: five matches of sim ticks with random mashing of the BOUND keys
    await page.evaluate(() => {
      const dn = __pf.input.down, la = __pf.input.latch, t = __pf.input.bind, kpa = __pf.input.kpa;
      const key = (a) => t[a * kpa];                // 1-player table, player 1, the action's key
      let seed = 12345;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const club = __pf.app.teams;
      for (let k = 0; k < 5; k++) {
        __pf.startTeams(club); let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {
            for (let a = 0; a < 4; a++) dn[key(a)] = 0;
            if (rnd() < 0.85) { dn[key((rnd() * 4) | 0)] = 1; if (rnd() < 0.4) dn[key((rnd() * 4) | 0)] = 1; }
            dn[key(5)] = rnd() < 0.2 ? 1 : 0; if (dn[key(5)]) la[key(5)] = 1;
            dn[key(6)] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[key(6)] = 1;
            const sk = dn[key(7)];
            dn[key(7)] = rnd() < 0.25 ? 1 : 0; if (dn[key(7)] && !sk) la[key(7)] = 1;
            if (rnd() < 0.25) la[key(4)] = 1;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      dn.fill(0); la.fill(0);
      __pf.startTeams(club);
    });
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = keys[i % 4];
        await page.keyboard.down(k);
        if (i % 6 === 0) { await page.keyboard.down('KeyL'); await page.keyboard.press('Space'); await page.keyboard.up('KeyL'); }
        else if (i % 3 === 0) await page.keyboard.press('Space');
        if (i % 4 === 1) {
          const chip = i % 8 === 1;
          if (chip) await page.keyboard.down('KeyL');
          await page.keyboard.down('KeyX'); await sleep(250); await page.keyboard.up('KeyX');
          if (chip) await page.keyboard.up('KeyL');
        }
        if (i % 4 === 2) await page.keyboard.press('KeyL');
        if (i % 4 === 3) await page.keyboard.press('ShiftRight');
        await sleep(i % 4 === 1 ? 250 : 500);
        await page.keyboard.up(k);
      }
    };
    await play(24);
    await page.evaluate(() => { __pf.startTeams(__pf.app.teams); });
    await sleep(1500);
    await page.evaluate(() => { __pf.app.profile = false; });
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const windows = [];
    let shots0 = await page.evaluate(() => __pf.match.shots[0]);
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
      windows.push({ frames, hotBytes, perFrame: hotBytes / frames, top: all.slice(0, 4) });
    }
    const shots1 = await page.evaluate(() => __pf.match.shots[0]);
    for (const [i, w] of windows.entries()) {
      console.log(`      window ${i + 1}: ${w.frames} frames, game loop ${w.hotBytes} B (${f1(w.perFrame)} B/frame)`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rates = windows.map((x) => x.perFrame).sort((a, b) => a - b);
    check('no per-frame allocations in a club match with custom bindings (X shoot, R-SHIFT sprint; the method and threshold of npm test: best of three 6 s windows under 32 B/frame)',
      rates[0] < 32 && kb.keys.p1[5] === 'KeyX' && kb.keys.p1[6] === 'ShiftRight' && shots1 >= shots0,
      `B/frame best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; keys ${kb.keys.p1.join(',')}; shots ${shots0} -> ${shots1}`);
    await cdp.detach();
    await page.evaluate(() => __pf.title());
    await R.frames(2);
  }

  // ---- the bindings survive a reload; RESET; corrupt storage -----------------------------------------
  {
    await R.reload();
    const kept = await page.evaluate(async () => {
      const K = await import('./src/keys.js');
      return { p1: K.currentKeys().p1, help: K.titleHelp() };
    });
    check('the bindings survive a reload (read at boot; the title help follows them, dropping /TACKLE to fit R-SHIFT)',
      kept.p1[5] === 'KeyX' && kept.p1[6] === 'ShiftRight' && kept.help[1] === 'X SHOOT - R-SHIFT SPRINT - L SKILL', JSON.stringify(kept));
    await R.frames(3);
    await R.pal('title-rebound-long');
    await R.toControls();
    await R.cell(8, 0);
    await R.pal('controls-reset-row');
    await R.press('Enter');
    const rs = await R.ex();
    const raw = JSON.parse(await R.raw());
    await R.pal('controls-reset');
    await R.press('Enter');
    const again = await R.ex();
    const tbl = await page.evaluate(async () => {
      const K = await import('./src/keys.js');
      return { help: K.titleHelp(), cur: K.currentKeys() };
    });
    check('RESET TO DEFAULTS: every key back (shown, saved, in the game, the title help the default one); again says they are the defaults already',
      same(rs.keys, { p1: K.DEFAULT_KEYS[0], p2: K.DEFAULT_KEYS[1] }) && rs.msg === 'KEYS RESET TO THE DEFAULTS' && same(raw.p1, K.DEFAULT_KEYS[0]) && same(raw.p2, K.DEFAULT_KEYS[1]) &&
      same(tbl.cur.p1, K.DEFAULT_KEYS[0]) && same(tbl.help, ['WASD/ARROWS MOVE - SPACE PASS/SWITCH', 'ENTER SHOOT - SHIFT SPRINT - L SKILL']) && again.msg === 'THE KEYS ARE THE DEFAULTS ALREADY',
      `${rs.msg} / ${again.msg}`);
    // BACK row -> SETTINGS
    await R.cell(9, 0);
    await R.press('Enter');
    const bk = await page.evaluate(() => ({ s: __pf.extras.screen, sel: __pf.extras.ui.setSel }));
    check('the BACK row returns to SETTINGS (on CONTROLS, the last of its 13 rows)', bk.s === 'settings' && bk.sel === 12, JSON.stringify(bk));
    // corrupt storage -> defaults, left untouched until a change
    const defTable = await R.table();
    const bads = ['{', '{"v":1,"p1":["KeyW","KeyS","KeyA","KeyD","Space","KeyJ","KeyK","KeyM"]}', '{"v":1,"p1":["KeyX","KeyS","KeyA","KeyD","Space","KeyX","KeyK","KeyL"]}', '"KeyX"'];
    const outs = [];
    for (const bad of bads) {
      await page.evaluate((b) => localStorage.setItem('floodlight-fives.keys.v1', b), bad);
      await R.reload();
      const o = await page.evaluate(async () => {
        const K = await import('./src/keys.js');
        return { cur: K.currentKeys(), raw: localStorage.getItem('floodlight-fives.keys.v1') };
      });
      outs.push({ def: same(o.cur.p1, K.DEFAULT_KEYS[0]) && same(o.cur.p2, K.DEFAULT_KEYS[1]), untouched: o.raw === bad, table: same(await R.table(), defTable) });
    }
    await R.toControls();
    await R.pal('controls-corrupt-defaults');
    const cu = await R.ex();
    check('corrupt key storage (bad JSON, a reserved key, a key twice, the wrong shape) loads the defaults (the game\'s key table too), left untouched until a change; no errors',
      outs.every((o) => o.def && o.untouched && o.table) && same(cu.keys, { p1: K.DEFAULT_KEYS[0], p2: K.DEFAULT_KEYS[1] }), JSON.stringify(outs));
    // blocked storage: the change still applies, COULD NOT SAVE
    await page.evaluate(() => { window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error('blocked'); }; });
    const bl = await R.bind(7, 1, 'KeyO');
    await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
    const cur = await page.evaluate(async () => (await import('./src/keys.js')).currentKeys());
    check('blocked storage: the new key works for this session and the screen says COULD NOT SAVE (STORAGE BLOCKED)',
      bl.after.msg === 'COULD NOT SAVE (STORAGE BLOCKED)' && cur.p2[7] === 'KeyO' && bl.after.keys.p2[7] === 'KeyO', bl.after.msg);
    await R.cell(8, 0);
    await R.press('Enter');
    await R.press('Escape'); await R.press('Escape'); await R.press('Escape');
  }

  const bad = R.pals.filter((p) => p.off > 0);
  check(`every screen palette-exact (${R.pals.length} screens)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  frameSummary(R.pals, check);
  check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  await runSuite(browser);
} catch (e) {
  failed++;
  console.error('playtest_controls crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
