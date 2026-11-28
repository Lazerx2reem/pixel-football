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
      two: __pf.input.twoPlayer, text: __pf.input.textMode, lock: [m.teams[0].lock, m.teams[1].lock],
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
  // Title row -> Enter.
  R.title = async (row) => {
    const menu = await page.evaluate(() => __pf.app.menu);
    await R.press('ArrowDown', (row - menu + 6) % 6);
    const at = await page.evaluate(() => __pf.app.menu);
    await R.press('Enter');
    return at === row;
  };
  // In a picker: move the cursor to club id (league tab, then row).
  R.pickTo = async (id) => {
    const u = await R.ui();
    if (u.league !== id >> 3) await R.press('ArrowRight');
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
    const at = await R.title(4);
    const u = await R.ui();
    R.check('title row 5 TEAMS opens the picker (TEAMS - PICK A CLUB); nothing written',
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
    // ESC back to the picker (cursor on the club), ESC to the title
    await R.press('Escape');
    const pk = await R.ui();
    await R.press('Escape');
    const tt = await page.evaluate(() => __pf.app.screen);
    R.check('squad ESC -> TEAMS picker on that club; ESC -> title', pk.screen === 'pick' && pk.league === 0 && pk.row === 0 && tt === 0);
  }
  const edited = await R.saved();

  // ---- reload: edits persist ---------------------------------------------------------------
  await reload();
  {
    await R.title(4);
    const e = await R.edits();
    R.check('edits persist across a reload', JSON.stringify(e) === JSON.stringify(edited));
    await R.pal('teams-pick-edited');
    await R.press('Escape');
  }

  // ---- 1 PLAYER: pick, pick (ESC back), vs, squad from vs, kick-off ------------------------
  {
    // title difficulty: HARD
    await R.press('ArrowDown', ((2 - (await page.evaluate(() => __pf.app.menu))) + 6) % 6);
    await R.press('ArrowRight');
    const diff = await page.evaluate(() => __pf.app.diff);
    await R.title(0);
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
    await R.press('Enter');
    await R.frames(10);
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
    const coastCode = TEAM_CLUBS[10].code;
    R.check('1P: HUD codes in the club chips, scorer names from the edits, kits painted with the club colours',
      mi.info[0] === `CAZ/${mi.chips[0]}` && mi.info[1] === `${coastCode}/${mi.chips[1]}` && mi.pname.some((n) => / TEST-XABC$/.test(n)) &&
      mi.homeShirt && mi.sheets.every((n) => n > 20) && (await R.kitHash()) !== bootKits, `info ${mi.info}; sheets ${mi.sheets}`);
    await R.pal('1p-match');
    await R.toResult();
    await R.pal('1p-result');
    await R.press('Enter');
    await R.frames(4);
    const re = await R.matchInfo();
    R.check('rematch: same clubs, sides and difficulty, new seed, kits still painted',
      re.ok && re.home === 0 && re.away === 10 && re.diff === 'hard' && re.seed !== mi.seed && re.ctrl0 && re.noCtrl1 && re.sheets.every((n) => n > 20) &&
      (await page.evaluate(() => __pf.match.score[0] + __pf.match.score[1] === 0)));
    await R.toResult();
    await R.press('Escape');
    await R.frames(4);
    const back2 = await page.evaluate(() => ({ s: __pf.app.screen, mode: __pf.match.mode, info: __pf.match.info.map((x) => x.name).join() }));
    R.check('result ESC -> title with the default kits back', back2.s === 0 && back2.mode === 'demo' && back2.info === 'BLUES,REDS' && (await R.kitHash()) === bootKits);
  }

  // ---- 2 PLAYERS: P1 pick, P2 pick (mirror), squads from vs, kick-off, pause, quit -----------
  {
    await R.title(1);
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
    await R.press('Enter');
    await R.frames(10);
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

  // ---- corrupt teams save -> defaults, no errors -------------------------------------------
  {
    await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"clubs":[{"name":"X"}]'), KEY);
    await reload();
    await R.title(4);
    const e = await R.edits();
    const raw = await page.evaluate((k) => localStorage.getItem(k), KEY);
    R.check('a corrupt teams save loads as the defaults (left untouched until a change)',
      JSON.stringify(e) === JSON.stringify(D) && raw === '{"v":1,"clubs":[{"name":"X"}]');
    await R.pal('teams-pick-defaults');
    await R.press('Escape');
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
