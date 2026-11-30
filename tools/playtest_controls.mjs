// Phase 6.1 playtest: the CONTROLS screen (EXTRAS -> SETTINGS -> CONTROLS), the key bindings
// (src/keys.js, floodlight-fives.keys.v1) and everything that follows them: the keys a match
// reads (src/input.js), the hints (title help, training prompts, team screens) and gamepad
// rumble (VIBRATION). First the bindings' logic under Node (decoder, refusals, swaps, the extra
// keys), then the game in Chromium: serves the folder with `python3 -m http.server` on 8159.
//
//   node tools/playtest_controls.mjs [outDir]       (default .playtest/controls)
//
// Keyboard presses (each waiting for two game frames) drive the screens; matches are stepped
// with __pf.step(n) right after a real key goes down or up (input.tick() reads the keys then).

import { chromium } from 'playwright';
import { frameRecord, frameSummary } from './frame_check.mjs';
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
  check('defaults: P1 W S A D / SPACE / J / K / L, P2 the arrows / , / . / / / ;; the key is floodlight-fives.keys.v1',
    same(d.p1, ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'KeyJ', 'KeyK', 'KeyL']) &&
    same(d.p2, ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Comma', 'Period', 'Slash', 'Semicolon']) && K.KEYS_KEY === 'floodlight-fives.keys.v1');
  // labels and hints at the defaults: exactly the old fixed strings
  K.setBindings(K.defaultKeys());
  check('labels at the defaults: keyLabel J / SPACE / , ; move WASD / ARROWS; the title help and key lines are the old ones word for word',
    K.keyLabel(0, 'shoot') === 'J' && K.keyLabel(0, 4) === 'SPACE' && K.keyLabel(1, 'pass') === ',' && K.keyLabel(0, 'move') === 'WASD' && K.keyLabel(1, 'move') === 'ARROWS' &&
    same(K.titleHelp(), ['WASD/ARROWS MOVE - SPACE PASS/SWITCH', 'J SHOOT - K SPRINT/TACKLE - L SKILL']) &&
    K.keysLine(0) === 'WASD SPACE J K L' && K.keysLine(1) === 'ARROWS , . / ;' && K.arrowsToo(),
    JSON.stringify(K.titleHelp()));
  // the extras: live while the action keeps its default and no binding of a player in the match uses the key
  const e = K.defaultKeys();
  const ex0 = [K.liveCodes(e, 0, 4, true), K.liveCodes(e, 0, 5, false), K.liveCodes(e, 0, 6, true), K.liveCodes(e, 1, 6, true), K.liveCodes(e, 0, 0, false), K.liveCodes(e, 0, 0, true)];
  K.bindKey(e, 0, 7, 'KeyC');                // SKILL on C: C no longer passes
  const ex1 = K.liveCodes(e, 0, 4, true);
  K.bindKey(e, 0, 5, 'KeyX');                // SHOOT off its default: V no longer shoots
  const ex2 = K.liveCodes(e, 0, 5, false);
  const e2 = K.defaultKeys(); K.bindKey(e2, 1, 0, 'KeyI');   // P2 UP on I: the up arrow is free, P1 gets it in 1P only
  const ex3 = [K.liveCodes(e2, 0, 0, false), K.liveCodes(e2, 0, 0, true)];
  check('extra keys: C / V / B (P1) and R-SHIFT (P2) work too at the defaults, the arrows move P1 in 1 player only; an extra goes when its action is rebound or a binding takes the key',
    same(ex0, [['Space', 'KeyC'], ['KeyJ', 'KeyV'], ['KeyK', 'KeyB'], ['Slash', 'ShiftRight'], ['KeyW', 'ArrowUp'], ['KeyW']]) &&
    same(ex1, ['Space']) && same(ex2, ['KeyX']) && same(ex3, [['KeyW', 'ArrowUp'], ['KeyW']]), JSON.stringify([ex0, ex1, ex2, ex3]));
  // refusals and swaps
  const b = K.defaultKeys();
  const reserved = ['Escape', 'Enter', 'NumpadEnter', 'Backspace', 'KeyM', 'KeyT', 'KeyF', 'KeyQ', 'KeyP', 'Backquote'].map((c) => K.bindKey(b, 0, 5, c));
  const odd = ['Tab', 'CapsLock', 'MetaLeft', 'ControlLeft', 'F5', '', 'IntlBackslash'].map((c) => K.bindKey(b, 0, 5, c));
  const unchanged = same(b, K.defaultKeys());
  const sw1 = K.bindKey(b, 0, 6, 'KeyL');    // P1 SPRINT on L (P1 SKILL's): they swap
  const sw2 = K.bindKey(b, 0, 0, 'ArrowUp');  // P1 UP on the up arrow (P2 UP's): they swap
  const okNew = K.bindKey(b, 1, 4, 'Numpad0');
  check('bindKey: ESC, ENTER, BACKSPACE, M, T, F, Q, P and the backquote refused with what they do; keys that cannot be bound refused; nothing changes on a refusal',
    reserved.every((r) => !r.ok && r.why.length > 0) && reserved[4].why === 'M TURNS THE SOUND ON/OFF' && odd.every((r) => !r.ok && r.why === 'THAT KEY CANNOT BE USED') && unchanged,
    reserved.map((r) => r.why).join(' / '));
  check('bindKey: a key in use swaps (the same player: SPRINT <-> SKILL; the other player: P1 UP takes the up arrow, P2 UP gets W); a free key binds',
    sw1.ok && same(sw1.swap, { p: 0, a: 7, code: 'KeyK' }) && b.p1[6] === 'KeyL' && b.p1[7] === 'KeyK' &&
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
  const st = new Map();
  const storage = { getItem: (k) => (st.has(k) ? st.get(k) : null), setItem: (k, v) => { st.set(k, String(v)); } };
  const thrower = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const stored = K.storeKeys(storage, b);
  check('decodeKeys: a round trip; anything malformed, reserved, unknown or used twice -> null; a missing player takes the defaults; load / store with corrupt, blocked or no storage -> the defaults',
    same(K.decodeKeys(enc), b) && res.every((x) => x === null) && same(K.decodeKeys('{"v":1}'), K.defaultKeys()) &&
    p1Only && p1Only.p1[5] === 'KeyX' && same(p1Only.p2, K.defaultKeys().p2) && stored && same(K.loadKeys(storage), b) &&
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
    await page.evaluate(() => { __pf.title(); __pf.app.menu = 6; });
    await R.frames(2);
    await R.press('Enter');
    const sel = await page.evaluate(() => __pf.extras.ui.sel);
    await R.press('ArrowDown', (5 - sel + 7) % 7);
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

  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await R.reload();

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
      ['UP', 'DOWN', 'LEFT', 'RIGHT', 'PASS', 'SHOOT', 'SPRINT', 'SKILL', 'PLAYER 1', 'PLAYER 2', 'RESET TO DEFAULTS', 'BACK', 'W', 'SPACE', ',', ';'].every((s) => tx.split('|').includes(s)) &&
      ls === null && t0.includes('WASD/ARROWS MOVE - SPACE PASS/SWITCH') && t0.includes('J SHOOT - K SPRINT/TACKLE - L SKILL'), tx.slice(0, 200));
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
    const want = ['M TURNS THE SOUND ON/OFF', 'T SWITCHES THE CRT LOOK', 'F IS FULLSCREEN', 'Q QUITS TO THE TITLE', 'P PAUSES', 'BACKQUOTE SHOWS FRAME TIMES',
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
    // swap within P1: SPRINT on L (SKILL's) -> SKILL gets K; and back
    const s1 = await R.bind(6, 0, 'KeyL');
    await R.pal('controls-swapped');
    const s2 = await R.bind(6, 0, 'KeyK');
    // P1 UP on the up arrow (P2's): P2 UP gets W; then back
    const s3 = await R.bind(0, 0, 'ArrowUp');
    const s4 = await R.bind(0, 0, 'KeyW');
    check('a key in use swaps: P1 SPRINT <- L gives P1 SKILL K (SWAPPED: P1 SKILL IS NOW K); P1 UP <- the up arrow gives P2 UP W; and back',
      s1.after.keys.p1[6] === 'KeyL' && s1.after.keys.p1[7] === 'KeyK' && s1.after.msg === 'SWAPPED: P1 SKILL IS NOW K' &&
      s2.after.keys.p1[6] === 'KeyK' && s2.after.keys.p1[7] === 'KeyL' && s3.after.keys.p1[0] === 'ArrowUp' && s3.after.keys.p2[0] === 'KeyW' &&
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
    await page.evaluate(() => { __pf.title(); __pf.app.menu = 1; });
    await R.frames(2);
    await R.press('Enter');
    const two = await R.texts();
    await R.pal('two-players-keys');
    await R.press('Escape');
    check('the hints show the new keys: title help (X SHOOT), the gallery prompt (X - SHOOT), the tutorial (TAP X - SHOOT), the 2 PLAYERS screen (P1 ... X ... P2 ... U ...)',
      /\|WASD\/ARROWS MOVE - SPACE PASS\/SWITCH\|/.test('|' + title + '|') && title.includes('X SHOOT - K SPRINT/TACKLE - L SKILL') && !title.includes('J SHOOT') &&
      drill.includes('X - SHOOT (HOLD TO CHARGE)') && tut.includes('TAP X - SHOOT') && two.includes('P1 WASD SPACE X K L  -  P2 ARROWS U . / ;'),
      `${title.slice(0, 160)} || ${drill.slice(0, 80)}`);
  }

  // ---- a 1P match: the new key shoots, the old one does not ------------------------------------
  {
    await page.evaluate(() => __pf.start('1p', 'normal', { seed: 321 }));
    await R.frames(2);
    // the human's player on the ball, in open play
    const prep = () => page.evaluate(async () => {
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
    const hold = async (code) => {
      await page.keyboard.down(code);
      const a = await page.evaluate(() => { __pf.step(20); const t = __pf.match.teams[0], p = t.players[t.selected]; return { shoot: __pf.slot.shoot, charging: p.charging, owner: __pf.match.ball.owner === p }; });
      await page.keyboard.up(code);
      const b = await page.evaluate(() => { __pf.step(30); return { shots: __pf.match.shots[0], loose: __pf.match.ball.owner === null || __pf.match.ball.owner.team !== __pf.match.teams[0] }; });
      return { a, b };
    };
    const p0 = await prep();
    const j = await hold('KeyJ');
    const p1 = await prep();
    const x = await hold('KeyX');
    const p2 = await prep();
    const v = await hold('KeyV');                // V: SHOOT's extra goes with its default
    check('1P match: X (the new P1 SHOOT) charges and shoots; J (the old key) and V (the old extra) do nothing',
      p0.owner && !j.a.shoot && !j.a.charging && j.b.shots === p0.shots && p1.owner && x.a.shoot && x.a.charging && x.b.shots === p1.shots + 1 &&
      p2.owner && !v.a.shoot && !v.a.charging && v.b.shots === p2.shots, JSON.stringify({ p0, j, p1, x, v }));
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
        __pf.input.down[__pf.input.bind[5 * 2]] = 1; __pf.step(10); __pf.input.down[__pf.input.bind[5 * 2]] = 0; __pf.step(4);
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
    // P1 SPRINT on L-SHIFT too (by the screen), so the match reads three rebound keys
    await R.toControls();
    await R.bind(6, 0, 'ShiftLeft');
    const kb = await R.ex();
    await page.evaluate(() => __pf.title());
    await R.frames(2);
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await page.evaluate(() => { __pf.teams.open('1p', 2); __pf.startTeams({ home: 0, away: 1, humans: [true, false], diff: 2 }); });
    await R.frames(2);
    // warm-up, as npm test's: five matches of sim ticks with random mashing of the BOUND keys
    await page.evaluate(() => {
      const dn = __pf.input.down, la = __pf.input.latch, t = __pf.input.bind;
      const key = (a) => t[a * 2];                  // 1-player table, player 1, the action's key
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
        if (i % 4 === 3) await page.keyboard.press('ShiftLeft');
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
    check('no per-frame allocations in a club match with custom bindings (X shoot, L-SHIFT sprint; the method and threshold of npm test: best of three 6 s windows under 32 B/frame)',
      rates[0] < 32 && kb.keys.p1[5] === 'KeyX' && kb.keys.p1[6] === 'ShiftLeft' && shots1 >= shots0,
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
    check('the bindings survive a reload (read at boot; the title help follows them, dropping /TACKLE to fit L-SHIFT)',
      kept.p1[5] === 'KeyX' && kept.p1[6] === 'ShiftLeft' && kept.help[1] === 'X SHOOT - L-SHIFT SPRINT - L SKILL', JSON.stringify(kept));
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
    check('RESET TO DEFAULTS: every key back (shown, saved, in the game, the title help the old one); again says they are the defaults already',
      same(rs.keys, { p1: K.DEFAULT_KEYS[0], p2: K.DEFAULT_KEYS[1] }) && rs.msg === 'KEYS RESET TO THE DEFAULTS' && same(raw.p1, K.DEFAULT_KEYS[0]) && same(raw.p2, K.DEFAULT_KEYS[1]) &&
      same(tbl.cur.p1, K.DEFAULT_KEYS[0]) && same(tbl.help, ['WASD/ARROWS MOVE - SPACE PASS/SWITCH', 'J SHOOT - K SPRINT/TACKLE - L SKILL']) && again.msg === 'THE KEYS ARE THE DEFAULTS ALREADY',
      `${rs.msg} / ${again.msg}`);
    // BACK row -> SETTINGS
    await R.cell(9, 0);
    await R.press('Enter');
    const bk = await page.evaluate(() => ({ s: __pf.extras.screen, sel: __pf.extras.ui.setSel }));
    check('the BACK row returns to SETTINGS (on CONTROLS, the last of its 12 rows)', bk.s === 'settings' && bk.sel === 11, JSON.stringify(bk));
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
