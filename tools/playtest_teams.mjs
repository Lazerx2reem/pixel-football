// Headless playtest of the club-team screens (teams spec section 5): serves the folder with
// `python3 -m http.server`, drives the team pickers, match-up, TEAMS menu, squad and name
// screens in Chromium via Playwright, and checks the match wiring. The whole suite runs
// twice: with the generated players (?debug=1) and with the code-drawn ones
// (?debug=1&procedural).
//
//   node tools/playtest_teams.mjs [outDir]        (default .playtest/teams)
//
// Menus are driven with real key presses (each waits for two game frames); simulated time
// runs inside page.evaluate with __pf.step(n).

import { chromium } from 'playwright';
import { frameRecord, frameSummary } from './frame_check.mjs';
import { ROW, toTitleRow, setTitleRow, toExtrasRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as T from '../src/teams/teams.js';
import { TEAM_CLUBS } from '../src/teams/data.js';
import { C } from '../src/palette.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/teams'));
const PORT = 8145;
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const RUNS = [{ tag: 'generated', query: '?debug=1' }, { tag: 'procedural', query: '?debug=1&procedural' }];
const KEY = T.TEAMS_KEY;
mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

function makeRun(page, tag) {
  const R = { page, tag, shot: 0, pals: [] };
  R.check = (s, ok, d) => check(`[${tag}] ${s}`, ok, d);
  // Each press is seen on its own frame: wait for two game frames after it.
  R.press = async (key, n = 1, ms = 50) => {
    for (let i = 0; i < n; i++) {
      const f0 = await page.evaluate(() => (window.__pf ? __pf.app.frames : -1)).catch(() => -1);
      await page.keyboard.press(key);
      if (f0 >= 0) await page.waitForFunction((f) => !window.__pf || __pf.app.frames >= f + 2, f0, { timeout: 5000 }).catch(() => {});
      await sleep(ms);
    }
  };
  // Typed text (text mode): the characters queue up; wait for two frames to take them.
  R.type = async (s) => {
    const f0 = await page.evaluate(() => __pf.app.frames);
    await page.keyboard.type(s, { delay: 15 });
    await page.waitForFunction((f) => __pf.app.frames >= f + 2, f0, { timeout: 5000 });
  };
  R.frames = async (n) => {
    const f0 = await page.evaluate(() => __pf.app.frames);
    await page.waitForFunction((f) => __pf.app.frames >= f, f0 + n, { timeout: 10000 });
  };
  R.boot = () => page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 15000 });
  R.ui = () => page.evaluate(() => {
    const u = __pf.teams.ui;
    return {
      app: __pf.app.screen, screen: u.screen, kind: u.kind, role: u.role, league: u.league, row: u.row,
      picks: u.picks.slice(), sel: u.sel, mark: u.mark, renaming: u.renaming, diff: u.diff,
      msg: u.msg && u.now < u.msgUntil ? u.msg : '', msgTint: u.msgTint, confirm: u.confirm ? { lines: u.confirm.lines.slice(), sel: u.confirm.sel } : null,
      name: u.name ? { kind: u.name.kind, text: u.name.text, why: u.name.why, idx: u.name.idx } : null,
      text: __pf.input.textMode, club: u.club, rows: u.squadRows.map((x) => (x.kind === 'p' ? x.i : x.kind)),
    };
  });
  R.edits = () => page.evaluate(() => JSON.parse(JSON.stringify(__pf.teams.edits)));
  // The match-up rows (phase 2.4, PITCH 6.4): screen, row, weather, time and pitch names.
  R.vs = () => page.evaluate(async () => {
    const { WX_CHOICES, TIME_CHOICES, PITCH_CHOICES } = await import('./src/teams/screens.js');
    const u = __pf.teams.ui;
    return { screen: u.screen, row: u.vsRow, weather: WX_CHOICES[u.weather], time: TIME_CHOICES[u.time], pitch: PITCH_CHOICES[u.pitch] };
  });
  // The cursor rows the frame drawn now registered for taps (src/ui.js HIT; touch.js reads them),
  // as their y, and the texts drawn.
  R.hitRows = () => page.evaluate(async () => {
    const { HIT, HIT_ROW } = await import('./src/ui.js');
    __pf.render();
    const ys = [];
    for (let i = 0; i < HIT.n; i++) if (HIT.kind[i] === HIT_ROW) ys.push(HIT.y[i]);
    return ys;
  });
  R.texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
  // This match's weather: conditions, engine multipliers, scene look, pitch texture (and the cage:
  // the engine option, the scene's look).
  R.wx = () => page.evaluate(() => {
    const c = __pf.weather.cond, m = __pf.match, S = __pf.scene;
    return { w: c ? c.weather : 'none', t: c ? c.time : 'none', grip: m.grip, speed: m.speed, wind: Math.hypot(m.windX, m.windY),
      pKind: S.pKind, pCount: S.pCount, amb: Array.from(S.amb).map((v) => +v.toFixed(3)), pitch: __pf.weather.pitch, seed: __pf.app.teamSpec ? __pf.app.teamSpec.seed : -1,
      cage: m.cage, sceneCage: S.cage, teamsCage: __pf.app.teams ? __pf.app.teams.cage : null };
  });
  R.saved = () => page.evaluate((k) => { const s = localStorage.getItem(k); return s === null ? null : JSON.parse(s); }, KEY);
  // Palette-exact check of what is on screen now (+ screenshot).
  // (the frame presented now: 400x225 on the team screens, 320x180 in a match; plus the
  // menu layout check, tools/frame_check.mjs)
  R.pal = async (label) => {
    const r = await frameRecord(page, label);
    R.pals.push(r);
    await page.screenshot({ path: resolve(OUT, `${tag}-${String(R.shot++).padStart(2, '0')}-${label}.png`) });
    return r;
  };
  // Atlas pixels + KIT arrays (the default kits, or not).
  R.kitHash = () => page.evaluate(() => {
    const fnv = (u8, h = 0x811c9dc5) => { for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619); } return h >>> 0; };
    const c = __pf.atlasCanvas;
    const K = __pf.KIT, kit = {};
    for (const k of Object.keys(K).sort()) if (ArrayBuffer.isView(K[k])) kit[k] = Array.from(K[k]);
    return fnv(c.getContext('2d').getImageData(0, 0, c.width, c.height).data) + ':' + JSON.stringify(kit);
  });
  // The club match on now: spec vs match vs painted atlas.
  R.matchInfo = () => page.evaluate(async () => {
    const { PAL_U8 } = await import('./src/palette.js');
    const { TEAM_CLUBS } = await import('./src/teams/data.js');
    const app = __pf.app, sp = app.teamSpec, m = __pf.match;
    if (!sp) return { ok: false };
    const ctx = __pf.atlasCanvas.getContext('2d'), K = __pf.KIT;
    // painted sheets: home outfield (1), home keeper (0), away outfield (6), away keeper (5)
    const sheets = [1, 0, 6, 5].map((i) => {
      const c = K.cell[i], d = ctx.getImageData(K.x[i], K.y[i], 12 * c, 3 * c).data;
      const s = sp.kits[i].shirt, rr = PAL_U8[s * 3], gg = PAL_U8[s * 3 + 1], bb = PAL_U8[s * 3 + 2];
      let n = 0;
      for (let j = 0; j < d.length; j += 4) if (d[j + 3] === 255 && d[j] === rr && d[j + 1] === gg && d[j + 2] === bb) n++;
      return n;
    });
    const hk = TEAM_CLUBS[sp.home].kit, ak = TEAM_CLUBS[sp.away].kit, aa = TEAM_CLUBS[sp.away].alt;
    return {
      ok: true, screen: app.screen, mode: m.mode, appMode: app.mode, diff: m.difficulty, home: sp.home, away: sp.away, seed: sp.seed,
      info: m.info.map((x) => x.name + '/' + x.chip), pname: m.pname ? m.pname.slice() : null,
      ctrl0: m.teams[0].ctrl === __pf.input.slots[0], ctrl1: m.teams[1].ctrl === __pf.input.slots[1], noCtrl1: m.teams[1].ctrl === null,
      two: __pf.input.twoPlayer, text: __pf.input.textMode, lock: [m.teams[0].lock, m.teams[1].lock], feel: m.feel,
      skill: [JSON.stringify(m.teams[0].skill), JSON.stringify(m.teams[1].skill)],
      sheets, homeShirt: sp.kits[1].shirt === hk.shirt, awayShirt: sp.kits[6].shirt, awayKit: ak.shirt, awayAlt: aa.shirt,
      chips: [hk.chip, sp.kits[6].shirt === aa.shirt ? aa.chip : ak.chip],
    };
  });
  R.toResult = () => page.evaluate(() => {
    const { ST } = __pf; const inp = __pf.input; inp.down.fill(0); inp.latch.fill(0);
    let g = 0;
    while (__pf.match.state !== ST.FULLTIME && g++ < 40000) { __pf.match.skip = true; __pf.step(1); }
    __pf.step(120);
    return __pf.match.state === ST.FULLTIME;
  });
  // Title row (a ROW value, tools/menu_rows.mjs) -> Enter.
  R.title = async (row) => {
    const at = await toTitleRow(page, R.press, row);
    await R.press('Enter');
    return at === row;
  };
  // Title -> EXTRAS -> TEAMS (the club picker). True when EXTRAS opened and the cursor reached TEAMS.
  R.teams = async () => {
    await setTitleRow(page, ROW.EXTRAS);
    await R.frames(1);
    await R.press('Enter');
    const ex = await page.evaluate(() => __pf.app.screen === 4);
    const sel = await toExtrasRow(page, R.press, 'teams');
    await R.press('Enter');
    return ex && sel === await page.evaluate(() => __pf.extras.ui.rows.findIndex((r) => r.id === 'teams'));
  };
  // From EXTRAS (back out of TEAMS) to the title.
  R.extrasOut = async () => {
    if (await page.evaluate(() => __pf.app.screen === 4)) await R.press('Escape');
  };
  // In a picker: move the cursor to team id (page, then row): TEAMS has the two leagues, the
  // match pickers four pages (the leagues, NATIONS 1/2, NATIONS 2/2), RIGHT wrapping.
  R.pickTo = async (id) => {
    const u = await R.ui(), pages = u.kind === 'teams' ? 2 : 4;
    if (u.league !== id >> 3) await R.press('ArrowRight', ((id >> 3) - u.league + pages) % pages);
    const u2 = await R.ui();
    await R.press('ArrowDown', ((id & 7) - u2.row + 8) % 8);
    const u3 = await R.ui();
    return u3.league * 8 + u3.row === id;
  };
  // In the squad: cursor to row index i.
  R.rowTo = async (i) => {
    const u = await R.ui();
    await R.press('ArrowDown', (i - u.sel + u.rows.length) % u.rows.length);
    return (await R.ui()).sel === i;
  };
  return R;
}

async function runSuite(browser, run) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });   // no goal replays (phase 2.3) in this suite
  const page = await ctx.newPage();
  const errors = [], badRequests = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => badRequests.push(r.url() + ' ' + (r.failure() ? r.failure().errorText : '')));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(r.url() + ' ' + r.status()); });
  const R = makeRun(page, run.tag);
  const URL = BASE + run.query;
  const reload = async () => { await page.goto(URL); await R.boot(); };

  // ---- boot --------------------------------------------------------------------------------
  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await reload();
  const ls0 = await page.evaluate(() => localStorage.length);
  R.check('boots to the title; boot writes nothing to localStorage', (await page.evaluate(() => __pf.app.screen === 0)) && ls0 === 0, `entries ${ls0}`);
  const bootKits = await R.kitHash();
  await R.pal('title');

  // ---- TEAMS menu -> picker -> squad -------------------------------------------------------
  const D = T.defaultEdits();
  {
    const at = await R.teams();
    const u = await R.ui();
    R.check('EXTRAS -> TEAMS opens the picker (TEAMS - PICK A CLUB); nothing written',
      at && u.app === 3 && u.screen === 'pick' && u.kind === 'teams' && u.league === 0 && u.row === 0 && (await R.saved()) === null, JSON.stringify(u).slice(0, 120));
    await R.pal('teams-pick');
    await R.press('ArrowRight');
    const u2 = await R.ui();
    await R.pal('teams-pick-coast');
    await R.press('ArrowLeft');
    const u3 = await R.ui();
    R.check('picker: LEFT/RIGHT switch league, the row is kept', u2.league === 1 && u2.row === 0 && u3.league === 0);
    await R.press('Enter');
    const s = await R.ui();
    R.check('picker ENTER opens the squad of that club (five, bench, 6 option rows)',
      s.screen === 'squad' && s.club === 0 && s.rows.length === 14 && s.rows.slice(0, 5).join() === '0,1,2,3,4' && s.rows.slice(8).join() === 'tactic,auto,rename,code,player,reset',
      s.rows.join());
    await R.pal('squad');
  }

  // ---- squad: swaps, keeper confirm, tactic, auto-pick, reset ------------------------------
  {
    // plain swap of the two defenders: no question
    await R.rowTo(1); await R.press('Enter');
    const mk = await R.ui();
    await R.pal('squad-marked');
    await R.rowTo(2); await R.press('Enter');
    const a = await R.ui(), sv = await R.saved();
    R.check('squad: ENTER marks, ENTER on another swaps (DF<->DF: no question), saved at once',
      mk.mark === 1 && !a.confirm && a.rows.slice(0, 5).join() === '0,2,1,3,4' && /^LINE-UP CHANGED$/.test(a.msg) && sv && sv.clubs[0].lineup.join() === '0,2,1,3,4',
      `msg ${a.msg}; lineup ${a.rows.slice(0, 5)}`);
    // keeper (slot 0) with the bench defender: PLAY X IN GOAL (OVR n)? with NO selected
    const benchDf = a.rows.slice(5, 8).find((i) => i === 6);
    await R.rowTo(0); await R.press('Enter');
    await R.rowTo(a.rows.indexOf(benchDf)); await R.press('Enter');
    const q = await R.ui();
    await R.pal('confirm-in-goal');
    await R.press('Enter');                                  // NO
    const no = await R.ui();
    R.check('squad: an outfielder into goal asks PLAY X IN GOAL (OVR n)? with NO selected; NO changes nothing',
      q.confirm && /^PLAY [A-Z]\. [A-Z' -]+ IN GOAL \(OVR \d+\)\?$/.test(q.confirm.lines[0]) && q.confirm.sel === 0 &&
      no.rows.slice(0, 5).join() === '0,2,1,3,4' && !no.confirm, q.confirm ? q.confirm.lines.join(' / ') : 'no confirm');
    await R.rowTo(0); await R.press('Enter');
    await R.rowTo(no.rows.indexOf(benchDf)); await R.press('Enter');
    await R.press('ArrowRight'); await R.press('Enter');     // YES
    const yes = await R.ui(), sv2 = await R.saved();
    await R.pal('squad-out-of-position');
    R.check('squad: YES swaps; the salmon message says OUT OF POSITION; saved',
      yes.rows[0] === 6 && yes.rows.slice(0, 5).indexOf(0) < 0 && /OUT OF POSITION$/.test(yes.msg) && yes.msgTint === C.SALMON && sv2.clubs[0].lineup[0] === 6,
      `msg ${yes.msg} tint ${yes.msgTint}; lineup ${yes.rows.slice(0, 5)}`);
    // tactic
    await R.rowTo(8);
    await R.press('ArrowRight'); const t2 = (await R.saved()).clubs[0].tactic;
    await R.press('ArrowLeft'); await R.press('ArrowLeft'); const t0 = (await R.saved()).clubs[0].tactic;
    await R.press('Enter'); const t1 = (await R.saved()).clubs[0].tactic;
    R.check('squad: TACTIC changes with LEFT/RIGHT/ENTER and is saved', t2 === 2 && t0 === 0 && t1 === 1, `${t2} ${t0} ${t1}`);
    // auto-pick
    const want = await page.evaluate(async () => {
      const T = await import('./src/teams/teams.js');
      const e = JSON.parse(JSON.stringify(__pf.teams.edits)); T.pickBest(e, 0); return e.clubs[0].lineup.join();
    });
    await R.rowTo(9); await R.press('Enter');
    const ap = await R.ui();
    R.check('squad: AUTO-PICK picks the best five (GK in goal) and saves', ap.rows.slice(0, 5).join() === want && (await R.saved()).clubs[0].lineup.join() === want && ap.msg === 'BEST FIVE PICKED',
      `${ap.rows.slice(0, 5)} want ${want}`);
    // storage blocked: the change is kept in memory, the message says so
    await page.evaluate(() => { window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error('blocked'); }; });
    await R.rowTo(8); await R.press('ArrowRight');
    const blk = await R.ui();
    await R.pal('squad-save-blocked');
    await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
    R.check('squad: a failed save shows COULD NOT SAVE (STORAGE BLOCKED)', blk.msg === 'COULD NOT SAVE (STORAGE BLOCKED)' && blk.msgTint === C.SALMON, blk.msg);
    // reset (confirm NO / YES)
    await R.rowTo(13); await R.press('Enter');
    const rq = await R.ui();
    await R.pal('confirm-reset');
    await R.press('Escape');
    const rno = await R.edits();
    await R.press('Enter'); await R.press('ArrowDown'); await R.press('Enter');
    const rs = await R.edits(), sv3 = await R.saved();
    R.check('squad: RESET TEAM asks (NO selected, ESC = NO), YES restores the club and saves',
      rq.confirm && rq.confirm.sel === 0 && /^RESET /.test(rq.confirm.lines[0]) && JSON.stringify(rno.clubs[0]) !== JSON.stringify(D.clubs[0]) &&
      JSON.stringify(rs.clubs[0]) === JSON.stringify(D.clubs[0]) && JSON.stringify(sv3.clubs[0]) === JSON.stringify(D.clubs[0]));
  }

  // ---- name entry: club name, code, player ---------------------------------------------------
  {
    const state0 = await page.evaluate(() => ({ m: __pf.sfx.muted, fx: __pf.renderer.fx, dbg: __pf.app.showDebug, fs: !!document.fullscreenElement }));
    await R.rowTo(10);
    const textBefore = (await R.ui()).text;
    await R.press('Enter');
    const n0 = await R.ui();
    await R.pal('name-club');
    R.check('RENAME TEAM opens the name screen with the current name; text mode on only there',
      !textBefore && n0.screen === 'name' && n0.name.kind === 'club' && n0.name.text === D.clubs[0].name && n0.text === true);
    await R.press('Backspace', 16);
    const empty = await R.ui();
    await R.press('Enter');
    const emptyOk = await R.ui();
    await R.pal('name-club-empty');
    await R.type('mtf');
    const mtf = await R.ui();
    const st = await page.evaluate(() => ({ m: __pf.sfx.muted, fx: __pf.renderer.fx, dbg: __pf.app.showDebug, fs: !!document.fullscreenElement }));
    R.check('name: empty refused; M T F type letters and do nothing else (sound, CRT, fullscreen)',
      empty.name.text === '' && empty.name.why === 'THE NAME IS EMPTY' && emptyOk.screen === 'name' && mtf.name.text === 'MTF' &&
      JSON.stringify(st) === JSON.stringify(state0), `${JSON.stringify(st)} vs ${JSON.stringify(state0)}`);
    await R.press('Backspace', 3);
    await R.type("NEW TOWN 1&2 F'C.");                       // ' is not allowed in a club name
    const t1 = await R.ui();
    await R.pal('name-club-invalid');
    await R.press('Enter');
    const t1b = await R.ui();
    R.check('name: digits, & and . can be typed; \' is ignored; a name ending in . is refused with a reason',
      t1.name.text === 'NEW TOWN 1&2 FC.' && t1.name.why === 'START AND END WITH A LETTER OR DIGIT' && t1b.screen === 'name' && t1b.msgTint === C.SALMON, `${t1.name.text} / ${t1.name.why}`);
    await R.press('Backspace');
    await R.type('XY');
    const lim = await R.ui();
    R.check('name: 16 characters max (an extra key shows 16 LETTERS MAX)', lim.name.text === 'NEW TOWN 1&2 FCX' && lim.msg === '16 LETTERS MAX', `${lim.name.text} / ${lim.msg}`);
    await R.press('Backspace');
    await R.press('Enter');
    const done = await R.ui(), sv = await R.saved();
    R.check('name: ENTER saves a valid name and returns to the squad; text mode off',
      done.screen === 'squad' && !done.text && sv.clubs[0].name === 'NEW TOWN 1&2 FC' && done.msg === 'TEAM RENAMED');
    await R.pal('squad-renamed');
    // ESC cancels
    await R.press('Enter');
    await R.type('ZZ');
    await R.press('Escape');
    const esc = await R.ui();
    R.check('name: ESC cancels', esc.screen === 'squad' && !esc.text && (await R.edits()).clubs[0].name === 'NEW TOWN 1&2 FC');

    // code
    await R.rowTo(11); await R.press('Enter');
    await R.pal('name-code');
    await R.press('Backspace', 3);
    await R.type('ca1s');
    const c1 = await R.ui();
    await R.pal('name-code-taken');
    await R.press('Enter');
    const c1b = await R.ui();
    await R.press('Backspace');
    await R.type('ZQ');
    const c2 = await R.ui();
    await R.press('Enter');
    const c3 = await R.ui(), svc = await R.saved();
    R.check('code: letters only, a code in use is refused (CODE ALREADY IN USE), 3 LETTERS MAX, ENTER saves',
      c1.name.text === 'CAS' && c1.name.why === 'CODE ALREADY IN USE' && c1b.screen === 'name' && c2.name.text === 'CAZ' && c2.msg === '3 LETTERS MAX' &&
      c3.screen === 'squad' && svc.clubs[0].code === 'CAZ', `${c1.name.text}/${c1.name.why} ${c2.name.text}/${c2.msg}`);

    // player
    await R.rowTo(12); await R.press('Enter');
    const rn = await R.ui();
    await R.press('ArrowDown', 3);
    await R.pal('squad-rename-player');
    const who = (await R.ui()).rows[3];
    await R.press('Enter');
    const p0 = await R.ui();
    await R.pal('name-player');
    await R.press('Backspace', 9);
    await R.type('test-');
    const p1 = await R.ui();
    await R.type('xabcd');
    const p2 = await R.ui();
    await R.press('Enter');
    const p3 = await R.ui(), svp = await R.saved();
    R.check('RENAME PLAYER: pick a player row, then the surname entry (career rules, 9 LETTERS MAX); saved',
      rn.renaming && rn.sel === 0 && p0.screen === 'name' && p0.name.kind === 'player' && p0.name.idx === who && p1.name.why !== '' &&
      p2.name.text === 'TEST-XABC' && p2.msg === '9 LETTERS MAX' && p3.screen === 'squad' && svp.clubs[0].names[who] === 'TEST-XABC',
      `${p1.name.text}/${p1.name.why} ${p2.name.text}/${p2.msg}`);
    // ESC back to the picker (cursor on the club), ESC to EXTRAS (on TEAMS), ESC to the title
    await R.press('Escape');
    const pk = await R.ui();
    await R.press('Escape');
    const ex = await page.evaluate(() => ({ s: __pf.app.screen, row: __pf.extras.ui.rows[__pf.extras.ui.sel].id }));
    await R.press('Escape');
    const tt = await page.evaluate(() => __pf.app.screen);
    R.check('squad ESC -> TEAMS picker on that club; ESC -> EXTRAS on TEAMS; ESC -> title',
      pk.screen === 'pick' && pk.league === 0 && pk.row === 0 && ex.s === 4 && ex.row === 'teams' && tt === 0, `${JSON.stringify(ex)}, then screen ${tt}`);
  }
  const edited = await R.saved();

  // ---- reload: edits persist ---------------------------------------------------------------
  await reload();
  {
    await R.teams();
    const e = await R.edits();
    R.check('edits persist across a reload', JSON.stringify(e) === JSON.stringify(edited));
    await R.pal('teams-pick-edited');
    await R.press('Escape');
    await R.extrasOut();
  }

  // ---- 1 PLAYER: pick, pick (ESC back), vs, squad from vs, kick-off ------------------------
  {
    // title difficulty: HARD
    await toTitleRow(page, R.press, ROW.DIFF);
    await R.press('ArrowRight');
    const diff = await page.evaluate(() => __pf.app.diff);
    await R.title(ROW.ONE);
    const a = await R.ui();
    await R.pal('1p-pick-you');
    await R.press('Enter');
    const b = await R.ui();
    await R.pal('1p-pick-opponent');
    await R.press('Escape');
    const c = await R.ui();
    R.check('1P: PLAYER 1 pick -> PICK THE OPPONENT; ESC goes back one step',
      a.screen === 'pick' && a.kind === '1p' && a.role === 0 && b.role === 1 && b.picks[0] === 0 && c.screen === 'pick' && c.role === 0 && diff === 3);
    await R.press('Enter');
    await R.pickTo(10);
    await R.press('Enter');
    const v = await R.ui();
    const vs = await page.evaluate(() => { const x = __pf.teams.ui.vs; return { info: x.spec.info.map((i) => i.name), names: x.spec.names.slice(), clubs: x.clubs.map((k) => k.name) }; });
    await R.pal('1p-vs');
    await R.press('Escape');
    const back = await R.ui();
    R.check('1P: match-up shows the edited club (name, code, renamed player); ESC returns to the opponent pick on the same club',
      v.screen === 'vs' && v.picks.join() === '0,10' && vs.clubs[0] === 'NEW TOWN 1&2 FC' && vs.info[0] === 'CAZ' && vs.names.some((n) => / TEST-XABC$/.test(n)) &&
      back.screen === 'pick' && back.role === 1 && back.league === 1 && back.row === 2, JSON.stringify(vs));
    await R.press('Enter');
    await R.press('ArrowLeft');
    const sq = await R.ui();
    await R.pal('1p-vs-squad');
    await R.rowTo(8); await R.press('ArrowRight');           // tactic changed from the match-up
    await R.press('Escape');
    const v2 = await R.ui();
    const vt = await page.evaluate(() => __pf.teams.ui.vs.spec.tactics.slice());
    await R.press('ArrowRight');                               // 1P: RIGHT does nothing
    const v3 = await R.ui();
    R.check('1P: LEFT opens your squad, ESC returns to the match-up rebuilt; RIGHT does nothing',
      sq.screen === 'squad' && sq.club === 0 && v2.screen === 'vs' && vt[0] === (edited.clubs[0].tactic + 1) % 3 && v3.screen === 'vs');
    // Weather, time and pitch rows (phase 2.4, 6.4): UP/DOWN move between KICK OFF, WEATHER, TIME
    // and PITCH; on WEATHER / TIME / PITCH, LEFT/RIGHT change the value (no squad); on KICK OFF the
    // squad shortcut works.
    const w0 = await R.vs();
    await R.press('ArrowDown');
    const w1 = await R.vs();
    await R.press('ArrowLeft');                                // RANDOM wraps to WINDY
    const w2 = await R.vs();
    await R.press('ArrowRight', 3);                            // -> RANDOM -> CLEAR -> RAIN
    const w3 = await R.vs();
    const wText = await R.texts();
    await R.pal('1p-vs-weather');
    await R.press('ArrowDown');
    await R.press('ArrowRight', 2);                            // TIME: RANDOM -> NIGHT -> DUSK
    const w4 = await R.vs();
    await R.pal('1p-vs-time');
    await R.press('ArrowDown');                                // PITCH (GRASS)
    const w5p = await R.vs();
    const gText = await R.texts();
    await R.press('ArrowDown');                                // wraps to KICK OFF
    const w5 = await R.vs();
    await R.press('ArrowUp');                                  // wraps to PITCH
    const w6 = await R.vs();
    await R.press('ArrowDown');
    await R.press('ArrowLeft');                                // KICK OFF row: LEFT opens the squad
    const sq2 = await R.ui();
    await R.press('Escape');
    const w7 = await R.vs();
    R.check('1P match-up rows: UP/DOWN KICK OFF / WEATHER / TIME / PITCH (wrapping); LEFT/RIGHT change WEATHER (RANDOM CLEAR RAIN SNOW WINDY) and TIME (RANDOM NIGHT DUSK DAY) there; PITCH starts on GRASS; the squad shortcut still works on KICK OFF; the choice is kept',
      w0.row === 0 && w0.weather === 'RANDOM' && w0.time === 'RANDOM' && w0.pitch === 'GRASS' && w1.row === 1 && w2.screen === 'vs' && w2.weather === 'WINDY' && w3.weather === 'RAIN' &&
      w4.row === 2 && w4.time === 'DUSK' && w5p.row === 3 && w5p.pitch === 'GRASS' && w5.row === 0 && w6.row === 3 && sq2.screen === 'squad' && sq2.club === 0 && w7.screen === 'vs' && w7.row === 0 &&
      w7.weather === 'RAIN' && w7.time === 'DUSK' && /WEATHER/.test(wText) && /RAIN/.test(wText) && /THE BALL SKIDS ON/.test(wText) && /KICK OFF/.test(wText) &&
      /PITCH/.test(gText) && /GRASS/.test(gText) && /OUTDOORS - THROW-INS, CORNERS/.test(gText),
      JSON.stringify([w0, w2, w3, w4, w5p, w7]));
    // PITCH CAGE (phase 6.4): WEATHER and TIME show INDOOR and are locked (UP/DOWN skip them, no
    // tap rows); the squad shortcut still works; GRASS again brings the weather / time back.
    const hr0 = await R.hitRows();
    await R.press('ArrowUp');                                  // KICK OFF wraps to PITCH
    await R.press('ArrowRight');                               // GRASS -> CAGE
    const c1 = await R.vs();
    const cText = await R.texts();
    const hr1 = await R.hitRows();
    await R.pal('1p-vs-cage');
    await R.press('ArrowUp');                                  // PITCH -> KICK OFF (TIME, WEATHER skipped)
    const c2 = await R.vs();
    await R.press('ArrowDown');                                // KICK OFF -> PITCH (WEATHER, TIME skipped)
    const c3 = await R.vs();
    await R.press('ArrowDown');                                // wraps to KICK OFF
    await R.press('ArrowLeft');                                // the squad shortcut
    const sq3 = await R.ui();
    await R.press('Escape');
    const c4 = await R.vs();
    await R.pal('1p-vs-cage-kickoff');
    await R.press('ArrowUp'); await R.press('ArrowLeft');      // PITCH: CAGE -> GRASS
    const c5 = await R.vs();
    const c5Text = await R.texts();
    await R.press('ArrowDown');                                // back to KICK OFF
    const c6 = await R.vs();
    R.check('1P match-up PITCH CAGE: WEATHER and TIME show INDOOR (hints), locked: UP/DOWN skip them and they take no taps; the squad shortcut still works; GRASS brings back RAIN / DUSK',
      c1.row === 3 && c1.pitch === 'CAGE' && /INDOOR/.test(cText) && /NO RAIN, SNOW OR WIND INSIDE/.test(cText) && /UNDER THE HALL LIGHTS/.test(cText) &&
      /INDOORS - THE WALLS KEEP IT IN/.test(cText) && !/THE BALL SKIDS ON/.test(cText) && hr0.length === 4 && hr1.length === 2 &&
      c2.row === 0 && c3.row === 3 && sq3.screen === 'squad' && sq3.club === 0 && c4.screen === 'vs' && c4.row === 0 && c4.pitch === 'CAGE' &&
      c5.pitch === 'GRASS' && c5.weather === 'RAIN' && c5.time === 'DUSK' && /THE BALL SKIDS ON/.test(c5Text) && c6.row === 0,
      JSON.stringify({ c1, hr0, hr1, c2: c2.row, c3: c3.row, sq3: sq3.screen, c4, c5 }));
    await R.press('Enter');
    await R.frames(10);
    const mwx = await R.wx();
    const mi = await R.matchInfo();
    const prof = await page.evaluate(async (d) => {
      const T = await import('./src/teams/teams.js');
      const e = __pf.teams.edits;
      const s = T.matchSpec(e, 0, 10, [true, false], d, 1), s0 = T.matchSpec(e, 0, 10, [true, false], 0, 1);
      return { p0: JSON.stringify(s.profiles[0]), p1: JSON.stringify(s.profiles[1]), easy1: JSON.stringify(s0.profiles[1]) };
    }, diff);
    R.check('1P kick-off: club match, human team 0 only, difficulty HARD reaches the CPU profile',
      mi.ok && mi.screen === 1 && mi.mode === '1p' && mi.diff === 'hard' && mi.ctrl0 && mi.noCtrl1 && !mi.two && !mi.text && mi.lock.join() === '-1,-1' &&
      mi.skill[0] === prof.p0 && mi.skill[1] === prof.p1 && prof.p1 !== prof.easy1, JSON.stringify({ mode: mi.mode, diff: mi.diff }));
    R.check('1P kick-off: the feel option is on (jockeying CPU, quick passes, receive assist)', mi.feel === true, `m.feel ${mi.feel}`);
    const coastCode = TEAM_CLUBS[10].code;
    R.check('1P: HUD codes in the club chips, scorer names from the edits, kits painted with the club colours',
      mi.info[0] === `CAZ/${mi.chips[0]}` && mi.info[1] === `${coastCode}/${mi.chips[1]}` && mi.pname.some((n) => / TEST-XABC$/.test(n)) &&
      mi.homeShirt && mi.sheets.every((n) => n > 20) && (await R.kitHash()) !== bootKits, `info ${mi.info}; sheets ${mi.sheets}`);
    R.check('1P kick-off carries the match-up\'s RAIN at DUSK: engine grip / speed, rain particles, warm dark ambient, muddy pitch',
      mwx.w === 'RAIN' && mwx.t === 'DUSK' && mwx.grip < 1 && mwx.speed < 1 && mwx.wind === 0 && mwx.pKind === 1 && mwx.pCount > 0 && mwx.amb[0] > mwx.amb[2] && mwx.pitch === 'M',
      JSON.stringify(mwx));
    await R.pal('1p-match');
    await R.toResult();
    await R.pal('1p-result');
    await R.press('Enter');
    await R.frames(4);
    const rwx = await R.wx();
    const re = await R.matchInfo();
    R.check('rematch: same clubs, sides and difficulty, new seed, kits still painted',
      re.ok && re.home === 0 && re.away === 10 && re.diff === 'hard' && re.seed !== mi.seed && re.ctrl0 && re.noCtrl1 && re.sheets.every((n) => n > 20) &&
      rwx.w === 'RAIN' && rwx.t === 'DUSK' &&
      (await page.evaluate(() => __pf.match.score[0] + __pf.match.score[1] === 0)));
    await R.toResult();
    await R.press('Escape');
    await R.frames(4);
    const back2 = await page.evaluate(() => ({ s: __pf.app.screen, mode: __pf.match.mode, info: __pf.match.info.map((x) => x.name).join() }));
    R.check('result ESC -> title with the default kits back', back2.s === 0 && back2.mode === 'demo' && back2.info === 'BLUES,REDS' && (await R.kitHash()) === bootKits);
  }

  // ---- 1 PLAYER in the cage (phase 6.4): PITCH CAGE kicks off an indoor match (CLEAR under the
  //      hall's lights, whatever the weather / time rows hold); the rematch keeps it; the session
  //      remembers it; co-op and 2P friendlies take it too ------------------------------------
  {
    await R.title(ROW.ONE);
    await R.press('Enter');                                    // your club (0), then the opponent (10)
    await R.press('Enter');
    const v0 = await R.vs();
    await R.press('ArrowUp');                                  // KICK OFF wraps to PITCH
    await R.press('ArrowRight');                               // CAGE
    const v1 = await R.vs();
    await R.press('Enter');                                    // kick off from the PITCH row
    await R.frames(10);
    const cw = await R.wx();
    const ci = await R.matchInfo();
    const st = await page.evaluate(() => { __pf.step(240); return { s: __pf.match.state, cage: __pf.match.cage }; });
    await R.pal('1p-cage-match');
    R.check('1P PITCH CAGE kicks off the indoor cage: createMatch cage on, CLEAR / INDOOR (no rain, wind or particles, neutral grip and speed) though the rows hold RAIN / DUSK, the cage pitch and look',
      v0.screen === 'vs' && v0.pitch === 'GRASS' && v1.row === 3 && v1.pitch === 'CAGE' && v1.weather === 'RAIN' && ci.ok && ci.home === 0 && ci.away === 10 && ci.mode === '1p' &&
      cw.cage === true && cw.sceneCage === true && cw.teamsCage === true && cw.w === 'CLEAR' && cw.t === 'INDOOR' && cw.grip === 1 && cw.speed === 1 && cw.wind === 0 &&
      cw.pKind === 0 && cw.pCount === 0 && cw.pitch === 'C' && st.cage === true, JSON.stringify({ v1, cw }));
    await R.toResult();
    await R.press('Enter');                                    // rematch
    await R.frames(4);
    const rw = await R.wx();
    const ri = await R.matchInfo();
    R.check('cage rematch: the same clubs, in the cage again (CLEAR / INDOOR, cage pitch)',
      ri.ok && ri.home === 0 && ri.away === 10 && ri.seed !== ci.seed && rw.cage === true && rw.sceneCage === true && rw.t === 'INDOOR' && rw.pitch === 'C', JSON.stringify(rw));
    await R.toResult();
    await R.press('Escape');
    await R.frames(4);
    const tw = await R.wx();
    await R.title(ROW.ONE);
    await R.press('Enter'); await R.press('Enter');
    const v2 = await R.vs();
    await R.press('ArrowUp'); await R.press('ArrowLeft');      // back to GRASS for the rest of the suite
    const v3 = await R.vs();
    await R.press('Escape'); await R.press('Escape'); await R.press('Escape');
    const back = await page.evaluate(() => __pf.app.screen);
    // co-op and 2P friendlies (the same kick-off path, startTeams)
    const two = await page.evaluate(() => {
      const out = [];
      for (const humans of [[2, 0], [true, true]]) {
        __pf.startTeams({ home: 5, away: 12, humans, cage: true });
        out.push({ mode: __pf.app.mode, cage: __pf.match.cage, scene: __pf.scene.cage, t: __pf.weather.cond.time, pitch: __pf.weather.pitch });
      }
      __pf.title();
      return out;
    });
    R.check('the title is grass again (the attract match: no cage); the session remembers CAGE on the match-up; co-op and 2P friendlies play in the cage too',
      tw.cage === false && tw.sceneCage === false && tw.pitch === '' && v2.pitch === 'CAGE' && v3.pitch === 'GRASS' && back === 0 &&
      two[0].mode === 'coop' && two[1].mode === '2p' && two.every((x) => x.cage && x.scene && x.t === 'INDOOR' && x.pitch === 'C'),
      JSON.stringify({ tw: [tw.cage, tw.sceneCage, tw.pitch], v2: v2.pitch, two }));
  }

  // ---- 2 PLAYERS: P1 pick, P2 pick (mirror), squads from vs, kick-off, pause, quit -----------
  {
    // 2 PLAYERS opens the VERSUS / TOGETHER VS CPU choice (phase 3.2); VERSUS is the 2P match.
    await R.title(ROW.TWO);
    const md = await R.ui();
    const mdc = await page.evaluate(() => __pf.teams.ui.mode);
    await R.pal('2p-mode');
    await R.press('Enter');
    const a0 = await R.ui();
    await R.press('Escape');
    const md2 = await R.ui();
    await R.press('Enter');
    R.check('2 PLAYERS: the VERSUS / TOGETHER VS CPU choice first (cursor on VERSUS); ENTER -> PLAYER 1 pick; ESC on that pick returns to the choice',
      md.screen === 'mode' && mdc === 0 && a0.screen === 'pick' && a0.kind === '2p' && a0.role === 0 && md2.screen === 'mode',
      JSON.stringify({ md: md.screen, mdc, a0: a0.screen, k: a0.kind, md2: md2.screen }));
    const a = await R.ui();
    await R.pal('2p-pick-p1');
    await R.pickTo(3);
    await R.press('Enter');
    const b = await R.ui();
    await R.pickTo(3);
    await R.pal('2p-pick-p2');
    await R.press('Enter');
    const v = await R.ui();
    const vs = await page.evaluate(() => { const s = __pf.teams.ui.vs.spec; return { home: s.home, away: s.away, k1: s.kits[1].shirt, k6: s.kits[6].shirt }; });
    await R.pal('2p-vs-mirror');
    R.check('2P: PLAYER 1 / PLAYER 2 picks; the same club twice is a mirror match, away in its alt kit',
      a.kind === '2p' && a.role === 0 && b.role === 1 && v.screen === 'vs' && vs.home === 3 && vs.away === 3 &&
      vs.k1 === TEAM_CLUBS[3].kit.shirt && vs.k6 === TEAM_CLUBS[3].alt.shirt);
    await R.press('ArrowRight');
    const s1 = await R.ui();
    await R.press('Escape');
    await R.press('ArrowLeft');
    const s0 = await R.ui();
    await R.press('Escape');
    const v2 = await R.ui();
    R.check('2P: RIGHT opens player 2\'s squad, LEFT player 1\'s, ESC back to the match-up',
      s1.screen === 'squad' && s1.club === 3 && s0.screen === 'squad' && s0.club === 3 && v2.screen === 'vs');
    // RANDOM weather and time (the session kept RAIN / DUSK): picked from the match seed at
    // kick-off (the suite's RANDOM -> CLEAR NIGHT hook off for this match)
    const v4 = await R.vs();
    await R.press('ArrowDown'); await R.press('ArrowLeft', 2);   // RAIN -> CLEAR -> RANDOM
    await R.press('ArrowDown'); await R.press('ArrowLeft', 2);   // DUSK -> NIGHT -> RANDOM
    const v5 = await R.vs();
    await R.pal('2p-vs-random');
    await page.evaluate(() => { __pf.weather.off = false; });
    await R.press('Enter');
    await R.frames(10);
    await page.evaluate(() => { __pf.weather.off = true; });
    const rnd = await R.wx();
    const want = await page.evaluate(async (seed) => (await import('./src/weather.js')).pickWeather(seed), rnd.seed);
    R.check('2P match-up: the session kept RAIN / DUSK; RANDOM / RANDOM is picked from the match seed at kick-off (ENTER from the TIME row)',
      v4.weather === 'RAIN' && v4.time === 'DUSK' && v5.weather === 'RANDOM' && v5.time === 'RANDOM' && v5.row === 2 &&
      rnd.w === want.weather && rnd.t === want.time && ['CLEAR', 'RAIN', 'SNOW', 'WINDY'].includes(rnd.w), JSON.stringify({ v4, v5, rnd, want }));
    const mi = await R.matchInfo();
    const hp = await page.evaluate(async () => {
      const T = await import('./src/teams/teams.js');
      const s = T.matchSpec(__pf.teams.edits, 3, 3, [true, true], __pf.app.diff, 1);
      return [JSON.stringify(s.profiles[0]), JSON.stringify(s.profiles[1])];
    });
    R.check('2P kick-off: both sides human (both slots, two-player keys, human profiles), mirror kits painted',
      mi.ok && mi.mode === '2p' && mi.ctrl0 && mi.ctrl1 && mi.two && mi.skill[0] === hp[0] && mi.skill[1] === hp[1] &&
      mi.awayShirt === mi.awayAlt && mi.sheets.every((n) => n > 20), JSON.stringify(mi.sheets));
    await R.pal('2p-match');
    // player 2's arrows move team 1 (2P keys)
    const x0 = await page.evaluate(() => { __pf.step(200); const t = __pf.match.teams[1]; return t.players[t.selected].x; });
    await page.keyboard.down('ArrowLeft'); await R.frames(30); await page.keyboard.up('ArrowLeft');
    const x1 = await page.evaluate(() => { const t = __pf.match.teams[1]; return t.players[t.selected].x; });
    R.check('2P: arrows drive player 2', x1 < x0 - 10, `${x0.toFixed(1)} -> ${x1.toFixed(1)}`);
    await R.press('Escape');
    await R.pal('2p-pause');
    await R.press('KeyQ');
    await R.frames(4);
    R.check('2P: pause, Q -> title with the default kits back', (await page.evaluate(() => __pf.app.screen === 0 && !__pf.input.twoPlayer)) && (await R.kitHash()) === bootKits);
  }

  // ---- the NATIONS pages (phase 8.3): a country v a club, a country's squad to look at only ----
  {
    const texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    const saved0 = JSON.stringify(await R.saved());
    await R.title(ROW.ONE);
    await R.press('ArrowRight', 2);
    const n1 = await R.ui();
    const t1 = await texts();
    await R.pal('pick-nations-1');
    await R.press('ArrowRight');
    const n2 = await R.ui();
    const t2 = await texts();
    await R.pal('pick-nations-2');
    await R.press('ArrowRight');
    const n0 = await R.ui();
    R.check('NATIONS: RIGHT from COAST LEAGUE -> NATIONS 1/2 (SPAIN first, COUNTRY) -> NATIONS 2/2 (NIGERIA last) -> wraps to COUNTY LEAGUE',
      n1.league === 2 && /NATIONS 1\/2/.test(t1) && /COUNTRY/.test(t1) && /SPAIN/.test(t1) && n2.league === 3 && /NATIONS 2\/2/.test(t2) && /NIGERIA/.test(t2) && n0.league === 0,
      `${n1.league} ${n2.league} ${n0.league}`);
    await R.pickTo(25);                                        // MOROCCO
    await R.press('Enter');
    await R.pickTo(1);                                         // v a club
    await R.press('Enter');
    const v = await R.ui();
    const vs = await page.evaluate(() => { const s = __pf.teams.ui.vs.spec; return { home: s.home, away: s.away, info: s.info.map((i) => i.name).join() }; });
    await R.pal('vs-country-club');
    await R.press('ArrowLeft');                                // your squad: a country's
    const sq = await R.ui();
    const st = await texts();
    await R.pal('squad-country');
    await R.press('ArrowDown'); await R.press('Enter');
    const no = await R.ui();
    await R.press('Escape');
    const back = await R.ui();
    R.check('a country v a club: MOROCCO (25) v the club 1, codes MOR / CAS; the country\'s squad is 8 players to look at (no options), ENTER says COUNTRIES CANNOT BE EDITED, the TEAMS save unchanged',
      v.screen === 'vs' && vs.home === 25 && vs.away === 1 && vs.info === 'MOR,CAS' && sq.screen === 'squad' && sq.club === 25 && sq.rows.length === 8 &&
      /COUNTRIES CANNOT BE EDITED/.test(st) && no.msg === 'COUNTRIES CANNOT BE EDITED' && back.screen === 'vs' && JSON.stringify(await R.saved()) === saved0,
      JSON.stringify({ vs, rows: sq.rows, msg: no.msg }));
    await R.press('Escape');                                   // the opponent's pick
    await R.pickTo(31);                                        // NIGERIA
    await R.press('Enter');
    const v2 = await page.evaluate(() => { const s = __pf.teams.ui.vs.spec; return { home: s.home, away: s.away, info: s.info.map((i) => i.name).join() }; });
    await R.pal('vs-country-country');
    await R.press('Enter');
    await R.frames(10);
    const mi = await R.matchInfo();
    R.check('a country v a country (MOROCCO v NIGERIA) kicks off with both teams\' kits painted',
      v2.home === 25 && v2.away === 31 && v2.info === 'MOR,NGA' && mi.ok && mi.screen === 1 && mi.home === 25 && mi.away === 31 && mi.sheets.every((n) => n > 20),
      JSON.stringify(v2));
    await page.evaluate(() => { __pf.title(); __pf.app.menu = 0; });
    await R.frames(4);
  }

  // ---- 2 PLAYERS -> TOGETHER VS CPU (co-op, phase 3.2): pick, pick, match-up, kick-off -------
  {
    const texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.title(ROW.TWO);
    const m0 = await R.ui();
    const c0 = await page.evaluate(() => __pf.teams.ui.mode);
    await R.press('ArrowDown');
    const c1 = await page.evaluate(() => __pf.teams.ui.mode);
    const mText = await texts();
    await R.pal('coop-mode');
    await R.press('Enter');
    const a = await R.ui();
    const aText = await texts();
    await R.pal('coop-pick-you');
    await R.pickTo(5);
    await R.press('Enter');
    const b = await R.ui();
    const bText = await texts();
    await R.pal('coop-pick-cpu');
    await R.pickTo(12);
    await R.press('Enter');
    const v = await R.ui();
    const vText = await texts();
    const vs = await page.evaluate(() => { const s = __pf.teams.ui.vs.spec; return { home: s.home, away: s.away, humans: s.humans.join(), mate: s.mateLevel, diff: s.difficulty }; });
    await R.pal('coop-vs');
    R.check('TOGETHER VS CPU: choice (cursor kept on VERSUS, DOWN to TOGETHER) -> PICK YOUR TEAM -> PICK THE CPU TEAM -> match-up P1 + P2 v CPU',
      m0.screen === 'mode' && c0 === 0 && c1 === 1 && /TOGETHER VS CPU/.test(mText) && /VERSUS/.test(mText) &&
      a.screen === 'pick' && a.kind === 'coop' && a.role === 0 && /TOGETHER - PICK YOUR TEAM/.test(aText) &&
      b.role === 1 && /TOGETHER - PICK THE CPU TEAM/.test(bText) && v.screen === 'vs' && v.picks.join() === '5,12' &&
      /P1 \+ P2/.test(vText) && /CPU/.test(vText) && vs.humans === '2,0',
      JSON.stringify({ c0, c1, kind: a.kind, picks: v.picks, vs }));
    // ESC walks back: match-up -> CPU pick -> your pick -> the choice (cursor still on TOGETHER)
    await R.press('Escape'); const e1 = await R.ui();
    await R.press('Escape'); const e2 = await R.ui();
    await R.press('Escape'); const e3 = await R.ui();
    const c3 = await page.evaluate(() => __pf.teams.ui.mode);
    R.check('co-op: ESC walks back match-up -> CPU pick -> your pick -> the choice (TOGETHER kept)',
      e1.screen === 'pick' && e1.role === 1 && e2.screen === 'pick' && e2.role === 0 && e3.screen === 'mode' && c3 === 1,
      JSON.stringify([e1.screen + e1.role, e2.screen + e2.role, e3.screen, c3]));
    await R.press('Enter'); await R.press('Enter'); await R.press('Enter');
    const v2 = await R.ui();
    await R.press('Enter');
    await R.frames(10);
    const mi = await R.matchInfo();
    const co = await page.evaluate(() => { const t = __pf.match.teams[0]; return { h2: t.h2.ctrl === __pf.input.slots[1], s: [t.selected, t.h2.selected] }; });
    const pr = await page.evaluate(async (d) => {
      const T = await import('./src/teams/teams.js');
      const s = T.matchSpec(__pf.teams.edits, 5, 12, [2, 0], d, 1);
      return [JSON.stringify(s.profiles[0]), JSON.stringify(s.profiles[1])];
    }, vs.diff);
    R.check('co-op kick-off: app mode coop, engine 1P with P2 as ctrl0b on the home club, CPU away; two-player keys; feel on; profiles from matchSpec [2, 0]',
      v2.screen === 'vs' && mi.ok && mi.screen === 1 && mi.appMode === 'coop' && mi.mode === '1p' && mi.ctrl0 && mi.noCtrl1 && co.h2 && co.s[0] !== co.s[1] &&
      mi.two && mi.feel === true && mi.lock.join() === '-1,-1' && mi.home === 5 && mi.away === 12 && mi.skill[0] === pr[0] && mi.skill[1] === pr[1] && mi.sheets.every((n) => n > 20),
      JSON.stringify({ appMode: mi.appMode, mode: mi.mode, two: mi.two, h2: co.h2, sel: co.s, home: mi.home, away: mi.away }));
    await R.pal('coop-match');
    // both keyboards: W moves P1's player up, the down arrow P2's player down
    // Auto-switch may hand either human a different player mid-window (the ball is live), which
    // would measure a player nobody drove: retry (up to 4 tries) until both selections held.
    let y0, d1 = 0, d2 = 0, held = false, tries = 0;
    await page.evaluate(() => __pf.step(200));
    while (!held && tries++ < 4) {
      y0 = await page.evaluate(() => { const t = __pf.match.teams[0]; return { s1: t.selected, s2: t.h2.selected, y: t.players.map((p) => p.y) }; });
      await page.keyboard.down('KeyW'); await page.keyboard.down('ArrowDown');
      await R.frames(30);
      await page.keyboard.up('KeyW'); await page.keyboard.up('ArrowDown');
      const y1 = await page.evaluate(() => { const t = __pf.match.teams[0]; return { s1: t.selected, s2: t.h2.selected, y: t.players.map((p) => p.y) }; });
      held = y1.s1 === y0.s1 && y1.s2 === y0.s2;
      d1 = y1.y[y0.s1] - y0.y[y0.s1]; d2 = y1.y[y0.s2] - y0.y[y0.s2];
      if (!held) await R.frames(20);
    }
    R.check('co-op: WASD drives P1\'s player and the arrows P2\'s, at the same time', held && d1 < -8 && d2 > 8, `P1 #${y0.s1} dy ${d1.toFixed(1)}, P2 #${y0.s2} dy ${d2.toFixed(1)}, selections held ${held} after ${tries} tries`);
    await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      while (m.state !== ST.FULLTIME && g++ < 40000) { if (m.score[0] < m.score[1] + 2) m.score[0] = m.score[1] + 2; m.skip = true; __pf.step(1); }
    });
    await R.toResult();
    const rText = await texts();
    await R.pal('coop-result');
    R.check('co-op result: the 1P verdict (YOU WIN!)', /YOU WIN!/.test(rText), rText.slice(0, 120));
    await R.press('Escape');
    await R.frames(4);
    R.check('co-op: result ESC -> title, two-player keys off, default kits back',
      (await page.evaluate(() => __pf.app.screen === 0 && !__pf.input.twoPlayer && __pf.app.mode === 'demo')) && (await R.kitHash()) === bootKits);
  }

  // ---- corrupt teams save -> defaults, no errors -------------------------------------------
  {
    await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"clubs":[{"name":"X"}]'), KEY);
    await reload();
    await R.teams();
    const e = await R.edits();
    const raw = await page.evaluate((k) => localStorage.getItem(k), KEY);
    R.check('a corrupt teams save loads as the defaults (left untouched until a change)',
      JSON.stringify(e) === JSON.stringify(D) && raw === '{"v":1,"clubs":[{"name":"X"}]');
    await R.pal('teams-pick-defaults');
    await R.press('Escape');
    await R.extrasOut();
    // the career save is unaffected by all of this
    R.check('no career save written by the team screens', (await page.evaluate(() => Object.keys(localStorage).filter((k) => k.indexOf('career') >= 0).length)) === 0);
  }

  // ---- palette + errors --------------------------------------------------------------------
  const bad = R.pals.filter((p) => p.off > 0);
  R.check(`every screen palette-exact (${R.pals.length} screens)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  frameSummary(R.pals, R.check);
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
  for (const run of RUNS) await runSuite(browser, run);
} catch (e) {
  failed++;
  console.error('playtest_teams crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
