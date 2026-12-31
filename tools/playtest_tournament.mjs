// Headless playtest of the SUMMER CUP (docs/specs/phase3-1-tournament.md section 6) and the
// NATIONS CUP (docs/specs/phase8-3-countries.md): serves the
// folder with `python3 -m http.server` on port 8151, drives the title's TOURNAMENT row, the
// choice of cup, the hub,
// the setup (all three player choices), the GROUPS / FIXTURES / BRACKET pages, the prematch and
// played cup matches (short halves via the __pf.app.cupHalf test hook) in Chromium via
// Playwright, and checks the wiring: live flag, commit at match over, the round's other results,
// pause -> SIM TO FULL TIME, a reload mid-match (pagehide commit, and a live save recovered), a
// knockout draw going to a played shoot-out, VERSUS (P2's match, P1 v P2), co-op, the champion
// screen and TOURNAMENT WINNERS; then a NATIONS CUP (a country picked, its own key, a final
// won). Goal replays and weather are off (init scripts).
//
//   node tools/playtest_tournament.mjs [outDir]        (default .playtest/tournament)
//
// Menus are driven with real key presses (each waits for two game frames); simulated time runs
// inside page.evaluate with __pf.step(n).

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { ROW, TITLE_N, TITLE_ROWS, toTitleRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as L from '../src/tournament/logic.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/tournament'));
const PORT = 8151;
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const URL = BASE + '?debug=1';
const KEY = L.TOURNAMENT_KEY;
const HALF = 4;                 // seconds per half in the played cup matches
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

function makeRun(page) {
  const R = { page, shot: 0, pals: [] };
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
  R.ui = () => page.evaluate(() => {
    const u = __pf.tournament.ui, c = u.cup;
    return {
      app: __pf.app.screen, screen: u.screen, page: u.page, shown: u.shown, after: u.after, kind: u.kind, role: u.role,
      players: u.players, hubSel: u.hubSel, cupSel: u.cupSel, which: u.which, base: u.base, hub: u.hubItems.map((x) => x.id), picks: u.picks.slice(), league: u.league, row: u.row,
      msg: u.msg && u.now < u.msgUntil ? u.msg : '', confirm: u.confirm ? { lines: u.confirm.lines.slice(), sel: u.confirm.sel } : null,
      pending: !!u.pending, pre: u.pre ? { fi: u.pre.fi, mode: u.pre.mode, p2: u.pre.p2, ko: u.pre.ko, swap: u.pre.swap, p1Side: u.pre.p1Side } : null,
      round: c ? c.round : -1, live: c ? c.live : -2,
    };
  });
  R.saved = () => page.evaluate((k) => { const s = localStorage.getItem(k); return s === null ? null : JSON.parse(s); }, KEY);
  // A footer message hides the footer prompt until it times out (2.5 s): end it now.
  R.quiet = async () => { await page.evaluate(() => { __pf.tournament.ui.msgUntil = 0; }); await R.frames(2); };
  // The texts on screen now (layout log).
  R.texts = () => page.evaluate(() => __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | '));
  // The same in the lit half of the result prompts' blink (floor(time * 2) odd; the render
  // sets scene.clock from app.time).
  R.litTexts = () => page.evaluate(() => {
    __pf.app.time = Math.floor(__pf.app.time) + 0.75;
    return __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | ');
  });
  R.pal = async (label) => {
    const r = await frameRecord(page, label);
    R.pals.push(r);
    await page.screenshot({ path: resolve(OUT, `${String(R.shot++).padStart(2, '0')}-${label}.png`) });
    return r;
  };
  // Wait (frames) until the tournament UI is idle on a screen.
  R.waitIdle = async () => {
    for (let i = 0; i < 100; i++) {
      const u = await R.ui();
      if (!u.pending) return u;
      await R.frames(2);
    }
    return R.ui();
  };
  // Title row (a ROW value, tools/menu_rows.mjs) -> Enter.
  R.title = async (row) => {
    const at = await toTitleRow(page, R.press, row);
    await R.press('Enter');
    return at === row;
  };
  // Title TOURNAMENT -> the choice of cup -> cup k's hub (0 SUMMER CUP, 1 NATIONS CUP).
  R.cup = async (k = 0) => {
    const at = await R.title(ROW.CUP);
    const sel = await page.evaluate(() => __pf.tournament.ui.cupSel);
    await R.press('ArrowDown', (k - sel + 3) % 3);
    await R.press('Enter');
    return at;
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
  // The match on now.
  R.match = () => page.evaluate(() => {
    const m = __pf.match, app = __pf.app, I = __pf.input;
    return {
      screen: app.screen, mode: app.mode, cup: app.cup, engine: m.mode, half: m.halfSeconds, feel: m.feel, pens: m.pens, fouls: m.fouls !== null,
      two: I.twoPlayer, hudSide: app.hudSide, home: app.teamSpec ? app.teamSpec.home : -1, away: app.teamSpec ? app.teamSpec.away : -1,
      ctrl0: m.teams[0].ctrl === I.slots[0] ? 'P1' : m.teams[0].ctrl === I.slots[1] ? 'P2' : m.teams[0].ctrl === null ? '-' : '?',
      ctrl1: m.teams[1].ctrl === I.slots[0] ? 'P1' : m.teams[1].ctrl === I.slots[1] ? 'P2' : m.teams[1].ctrl === null ? '-' : '?',
      ctrl0b: m.teams[0].h2.ctrl === I.slots[1] ? 'P2' : m.teams[0].h2.ctrl === null ? '-' : '?',
      cond: __pf.weather.cond ? __pf.weather.cond.weather + '/' + __pf.weather.cond.time : 'none',
    };
  });
  // Play the cup match to match over (no input). force [s0, s1]: set the engine score just before
  // the final whistle (a level knockout then goes to its shoot-out). Then a few frames, so the
  // commit (first frame of match over) has run.
  R.playOut = async (force, pensShot) => {
    const r = await page.evaluate((f) => {
      const { ST } = __pf; const inp = __pf.input; inp.down.fill(0); inp.latch.fill(0);
      const m = __pf.match;
      let g = 0;
      if (f) {
        while (!(m.half === 2 && m.state === ST.PLAY && m.time < 0.1) && g++ < 40000) { m.skip = true; __pf.step(1); }
        m.score[0] = f[0]; m.score[1] = f[1];
      }
      g = 0;
      while (m.state !== ST.FULLTIME && g++ < 40000) { m.skip = true; __pf.step(1); }
      return { due: m.pensDue, s: [m.score[0], m.score[1]] };
    }, force || null);
    if (pensShot) {
      // into the shoot-out, the human's first kick aimed
      await page.evaluate(() => {
        const { ST } = __pf, m = __pf.match;
        let g = 0;
        while (!(m.state === ST.PENS && m.pk.humanT && m.pk.phase === 1 && m.pk.t > 0.3) && g++ < 20000) __pf.step(1);
      });
      await R.frames(2);
      await R.pal(pensShot);
    }
    await page.evaluate(() => {
      const m = __pf.match;
      let g = 0;
      while (!(m.state === __pf.ST.FULLTIME && !m.pensDue) && g++ < 60000) __pf.step(1);
      __pf.step(120);
    });
    await R.frames(4);
    const after = await page.evaluate(() => ({
      over: __pf.match.state === __pf.ST.FULLTIME && !__pf.match.pensDue, committed: __pf.app.committed, recorded: __pf.app.recorded,
      pensDone: __pf.match.pensDone, pens: [__pf.match.pensScore[0], __pf.match.pensScore[1]], s: [__pf.match.score[0], __pf.match.score[1]],
      toasts: __pf.app.toasts.slice(),
    }));
    return Object.assign(r, after);
  };
  // Put a cup in storage: a seeded cup played (humans win every match, a fast stand-in for the
  // rest) up to `round`, the first seed from seed0 on which want(cup) holds. o.base 16: a
  // NATIONS CUP (stored under its key).
  R.inject = (o) => page.evaluate(async (o) => {
    const L = await import('./src/tournament/logic.js');
    const T = await import('./src/teams/teams.js');
    const { Rng } = await import('./src/sim/rng.js');
    const E = T.defaultEdits();
    const sim = (e, cup, h, a, seed) => { const r = new Rng(seed ^ 0x1234567); return [Math.floor(r.next() * 4), Math.floor(r.next() * 4)]; };
    for (let seed = o.seed0; seed < o.seed0 + 500; seed++) {
      const c = L.newCup({ seed, kind: o.kind, clubs: o.clubs, diff: 2 });
      let ok = true;
      while (c.round < o.round && ok) {
        const played = {};
        L.fixtures(c, c.round).forEach((f, fi) => {
          if (!L.isHumanFixture(c, f)) return;
          const a = L.humanOf(c, f[0]), b = L.humanOf(c, f[1]);
          played[fi] = a >= 0 && b >= 0 ? { hg: 1, ag: 0 } : a >= 0 ? { hg: 2, ag: 0 } : { hg: 0, ag: 2 };
        });
        ok = L.playRound(c, E, { played, sim });
      }
      if (!ok || c.round !== o.round) continue;
      const fx = L.fixtures(c, c.round), fi = L.nextHuman(c);
      if (fi < 0) continue;
      const x = L.matchFor(c, E, fi, o.base || 0);
      if (o.want === 'meet' && x.mode !== '2p') continue;
      if (o.want === 'swap' && !x.swap) continue;
      if (o.want === 'home' && x.swap) continue;
      localStorage.setItem(o.base ? L.NATIONS_KEY : L.TOURNAMENT_KEY, L.encodeCup(c));
      return { seed, fi, fixture: fx[fi], swap: x.swap, mode: x.mode, p1Side: x.p1Side };
    }
    return null;
  }, o);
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
  const reload = async () => { await page.goto(URL); await R.boot(); await page.evaluate((h) => { __pf.app.cupHalf = h; }, HALF); };
  const toHub = async () => { await page.evaluate(() => { __pf.title(); __pf.app.menu = 0; }); await R.frames(2); return R.cup(0); };

  // ---- boot + the title --------------------------------------------------------------------
  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await reload();
  {
    const rows = [];
    await R.press('ArrowUp'); rows.push(await page.evaluate(() => __pf.app.menu));
    await R.press('ArrowDown'); rows.push(await page.evaluate(() => __pf.app.menu));
    rows.push(await toTitleRow(page, R.press, ROW.CUP));
    await sleep(300);
    const lay = await page.evaluate(() => __pf.layout());
    const texts = lay.items.filter((x) => x.k === 't');
    const order = TITLE_ROWS.map((r) => (texts.find((x) => x.s === r.label) || { y: -1 }).y);
    const issues = layoutIssues(lay.items, lay.w, lay.h).filter((s) => !/outside the frame: "(M SOUND|T CRT)/.test(s));
    const help = texts.filter((x) => /WASD|SHOOT/.test(x.s)).map((x) => x.y);
    R.check(`title: ${TITLE_N} rows (TOURNAMENT right after CAREER), wrapping; rows and the two help lines inside the panel, no overlap`,
      rows.join() === [TITLE_N - 1, 0, ROW.CUP].join() && ROW.CUP === ROW.CAREER + 1 && order.every((y, i) => y > 0 && (i === 0 || y > order[i - 1])) && issues.length === 0 &&
      help.length === 2 && help[0] > order[TITLE_N - 1] + 8 && help[1] + 8 < 171,
      `rows ${rows.join()}, y ${order.join()}, help ${help.join()}${issues.length ? ', ' + issues.join('; ') : ''}`);
    await R.pal('title');
  }

  // ---- the choice of cup, then the hub ------------------------------------------------------
  {
    await R.press('Enter');
    const c0 = await R.ui();
    const ct = await R.texts();
    await R.pal('cups-empty');
    R.check('title TOURNAMENT -> the choice: SUMMER CUP / NATIONS CUP / BACK, each NO SAVED CUP, the cursor on SUMMER CUP',
      c0.app === 5 && c0.screen === 'cups' && c0.cupSel === 0 && /WHICH CUP\?/.test(ct) && /SUMMER CUP/.test(ct) && /NATIONS CUP/.test(ct) &&
      /THE 16 COUNTRIES/.test(ct) && (ct.match(/NO SAVED CUP/g) || []).length === 2, ct.slice(0, 200));
    await R.press('Enter');
    const u = await R.ui();
    R.check('SUMMER CUP -> its hub (NEW CUP / BACK, no cup); nothing written',
      u.app === 5 && u.screen === 'hub' && u.which === 0 && u.base === 0 && u.hub.join() === 'new,back' && (await page.evaluate(() => localStorage.length)) === 0, JSON.stringify(u.hub));
    await R.pal('hub-empty');
    await R.press('Escape');
    const h1 = await R.ui();
    await R.press('Enter');
    await R.press('ArrowDown'); await R.press('Enter');
    const h2 = await R.ui();
    await R.press('Escape');
    const t1 = await page.evaluate(() => __pf.app.screen);
    await R.title(ROW.CUP);
    await R.press('ArrowDown', 2); await R.press('Enter');
    const t2 = await page.evaluate(() => __pf.app.screen);
    R.check('hub: ESC and BACK go to the choice of cup; there ESC and BACK go to the title',
      h1.screen === 'cups' && h2.screen === 'cups' && t1 === 0 && t2 === 0, `${h1.screen} ${h2.screen} ${t1} ${t2}`);
  }

  // ---- setup: the three player choices -------------------------------------------------------
  {
    await R.cup(0);
    await R.press('Enter');                       // NEW CUP
    const u0 = await R.ui();
    await R.pal('setup-1-player');
    await R.press('ArrowDown');
    const u1 = await R.ui();
    await R.pal('setup-versus');
    await R.press('ArrowDown');
    const u2 = await R.ui();
    await R.pal('setup-together');
    await R.press('ArrowDown');
    const u3 = await R.ui();
    const txt = await R.texts();
    R.check('setup: 1 PLAYER / 2 PLAYERS - VERSUS / 2 PLAYERS - TOGETHER, wrapping, with the CPU difficulty',
      u0.screen === 'players' && u0.players === 0 && u1.players === 1 && u2.players === 2 && u3.players === 0 &&
      /2 PLAYERS - VERSUS/.test(txt) && /2 PLAYERS - TOGETHER/.test(txt) && /CPU CLUBS PLAY ON/.test(txt) && /NORMAL/.test(txt), txt.slice(0, 160));
    await R.press('Escape');
    R.check('setup: ESC -> hub', (await R.ui()).screen === 'hub');
  }

  // ---- 1 PLAYER: pick, the draw, the three pages --------------------------------------------------
  let club1 = 9;
  {
    await R.press('Enter');                        // NEW CUP (players, row kept: 1 PLAYER)
    await R.press('Enter');
    const u = await R.ui();
    const at = await R.pickTo(club1);
    await R.pal('pick-1p');
    await R.press('Enter');
    const u2 = await R.waitIdle();
    const sv = await R.saved();
    const dec = sv && L.decodeCup(JSON.stringify(sv));
    R.check('1 PLAYER: pick a club -> the draw is made and saved (a valid cup: 1p, that club, the title difficulty), GROUPS page',
      u.screen === 'pick' && u.kind === '1p' && at && u2.screen === 'cup' && u2.page === 0 && !!dec && dec.kind === '1p' && dec.clubs[0] === club1 &&
      dec.clubs[1] === -1 && dec.diff === 2 && dec.round === 0 && dec.live === -1, JSON.stringify(u2).slice(0, 160));
    await R.pal('groups-draw');
    await R.press('ArrowRight');
    const f = await R.ui();
    await R.pal('fixtures-md1');
    await R.press('ArrowRight');
    const b = await R.ui();
    await R.pal('bracket-empty');
    await R.press('ArrowRight');
    const g = await R.ui();
    await R.press('ArrowLeft');
    const b2 = await R.ui();
    await R.quiet();
    const ftxt = await R.texts();
    R.check('cup pages: LEFT/RIGHT cycle GROUPS -> FIXTURES -> BRACKET -> GROUPS; the footer offers ENTER - PLAY',
      f.page === 1 && b.page === 2 && g.page === 0 && b2.page === 2 && /ENTER - PLAY/.test(ftxt), `${f.page}${b.page}${g.page}${b2.page}`);
  }

  // ---- a played group match: prematch, kick-off (live), match over, the round's results -----------------
  {
    await R.press('ArrowRight');                   // GROUPS -> FIXTURES (from BRACKET)
    await R.press('Enter');
    const u = await R.ui();
    const ptxt = await R.texts();
    await R.pal('prematch-1p');
    await R.press('Escape');
    const back = await R.ui();
    await R.press('Enter');
    const rec0 = await page.evaluate(() => __pf.records().modes['1p']);
    await R.press('Enter');                        // KICK OFF
    await R.frames(3);
    const mi = await R.match();
    const sv = await R.saved();
    R.check('prematch (ESC back to the cup) -> KICK OFF: a 1P cup match on P1\'s keys, the human club home (team 0), feel on, fouls on (FOULS ON), no shoot-out in the groups; the cup saved with live set',
      u.screen === 'prematch' && /KICK OFF/.test(ptxt) && back.screen === 'cup' && mi.screen === 1 && mi.cup && mi.mode === '1p' && mi.engine === '1p' &&
      mi.ctrl0 === 'P1' && mi.ctrl1 === '-' && mi.home === club1 && mi.feel && mi.fouls && !mi.pens && !mi.two && mi.half === HALF && mi.cond === 'CLEAR/NIGHT' &&
      sv.live === u.pre.fi, JSON.stringify(mi) + ' live ' + sv.live);
    await page.evaluate(() => { const { ST } = __pf; let g = 0; while (__pf.match.state !== ST.PLAY && g++ < 600) __pf.step(1); __pf.step(60); });
    await R.frames(2);
    await R.pal('match-1p');
    const r = await R.playOut();
    const sv2 = await R.saved();
    const res = sv2.cur[u.pre.fi];
    await page.evaluate(() => { __pf.match.stateT = 2; });
    await R.frames(2);
    const rtxt = await R.litTexts();
    await R.pal('result-1p');
    const rec1 = await page.evaluate(() => __pf.records().modes['1p']);
    R.check('match over: the result goes into the cup at once (played, fixture order, live cleared); the result panel says ENTER - CONTINUE (no rematch); 1P records +1',
      r.over && r.committed && sv2.live === -1 && res && res.how === 1 && res.hg + res.ag === r.s[0] + r.s[1] && sv2.round === 0 &&
      /ENTER - CONTINUE/.test(rtxt) && !/REMATCH/.test(rtxt) && rec1.p === rec0.p + 1, JSON.stringify(res) + ' ' + rtxt.slice(0, 80));
    await R.press('Escape');
    const stay = await page.evaluate(() => __pf.app.screen);
    await R.press('Enter');
    const u2 = await R.waitIdle();
    const sv3 = await R.saved();
    const ft = await R.texts();
    await R.pal('round-results');
    R.check('result ESC does nothing; ENTER -> the cup: the rest of MATCHDAY 1 simulated, its results on FIXTURES (ENTER - NEXT ROUND), saved',
      stay === 1 && u2.app === 5 && u2.screen === 'cup' && u2.page === 1 && u2.after && u2.shown === 0 && sv3.round === 1 &&
      sv3.results[0].every((x) => x && Number.isInteger(x.hg)) && /NEXT ROUND/.test(ft) && /MATCHDAY 1 COMPLETE/.test(ft), JSON.stringify(u2).slice(0, 120));
    await R.press('Enter');
    const u3 = await R.ui();
    await R.press('ArrowUp');
    const u4 = await R.ui();
    await R.pal('fixtures-md1-results');
    await R.press('ArrowDown');
    await R.press('ArrowLeft');
    await R.pal('groups-md1');
    R.check('NEXT ROUND -> MATCHDAY 2 fixtures; UP/DOWN browse the rounds', !u3.after && u3.shown === 1 && u4.shown === 0);
  }

  // ---- pause -> SIM TO FULL TIME --------------------------------------------------------------------
  {
    await R.press('Enter');                       // prematch
    await R.press('Enter');                       // kick off
    await page.evaluate(() => { const { ST } = __pf; let g = 0; while (__pf.match.state !== ST.PLAY && g++ < 900) __pf.step(1); __pf.step(200); });
    await R.press('Escape', 1, 150);
    const p = await page.evaluate(() => ({ p: __pf.app.paused, i: __pf.app.pauseIdx }));
    const ptxt0 = await R.texts();
    await R.press('ArrowUp');                     // wraps to SIM TO FULL TIME (RESUME, TACTIC, SUBS, SIM: 6.6a / 6.6b)
    const pi = await page.evaluate(() => __pf.app.pauseIdx);
    const ptxt = await R.texts();
    await R.pal('pause-sim');
    const rec0 = await page.evaluate(() => __pf.records().modes['1p'].p);
    await R.press('Enter', 1, 100);
    const u = await R.waitIdle();
    const sv = await R.saved();
    const rec1 = await page.evaluate(() => __pf.records().modes['1p'].p);
    const hum = sv.results[1].find((x) => x.h === club1 || x.a === club1);
    R.check('pause: RESUME / TACTIC / SUBS / SIM TO FULL TIME (UP wraps to it) -> the rest simulated (how 2), the round completed, back to its results; the match counts in the records',
      p.p && /RESUME \| (> \| < \| )?TACTIC \| (DEFENSIVE|BALANCED|ATTACKING) \| SUBS \| SIM TO FULL TIME/.test(ptxt0) && pi === 3 && /SIM TO FULL TIME/.test(ptxt) && u.app === 5 && u.screen === 'cup' && u.after && sv.round === 2 && hum && hum.how === 2 && rec1 === rec0 + 1 && sv.live === -1,
      `${JSON.stringify(hum)} round ${sv.round}; rows '${ptxt0.slice(ptxt0.indexOf('PAUSED'))}', cursor ${pi}`);
    await R.pal('results-after-sim');
    await R.press('Enter');                       // NEXT ROUND
  }

  // ---- reload mid-match: the pagehide commit, and a live save recovered --------------------------------------
  {
    await R.press('Enter');                       // prematch MD3
    await R.press('Enter');                       // kick off
    await page.evaluate(() => { const { ST } = __pf; let g = 0; while (__pf.match.state !== ST.PLAY && g++ < 900) __pf.step(1); __pf.step(200); });
    const liveText = await page.evaluate((k) => localStorage.getItem(k), KEY);
    const live = JSON.parse(liveText);
    await reload();
    const sv = await R.saved();
    const fi = live.live;
    R.check('reload mid-match: pagehide commits synchronously (the rest simulated, how 2, live cleared)',
      live.live >= 0 && sv.live === -1 && sv.cur[fi] && sv.cur[fi].how === 2 && sv.round === 2, `live ${live.live}, ${JSON.stringify(sv.cur[fi])}`);
    // a save still live (the page died without pagehide): CONTINUE simulates that match as played
    await page.evaluate(([k, t]) => localStorage.setItem(k, t), [KEY, liveText]);
    await reload();
    await R.cup(0);
    const hub = await R.ui();
    await R.pal('hub-live');
    await R.press('Enter');                       // CONTINUE
    const u = await R.waitIdle();
    const sv2 = await R.saved();
    await R.pal('recovered');
    R.check('a live save: the hub says a match was left; CONTINUE simulates it as played (how 3), MATCH ABANDONED - RESULT SIMULATED',
      hub.hub.join() === 'continue,new,back' && u.screen === 'cup' && sv2.live === -1 && sv2.cur[fi] && sv2.cur[fi].how === 3 && /MATCH ABANDONED - RESULT SIMULATED/.test(u.msg),
      JSON.stringify(sv2.cur[fi]) + ' ' + u.msg);
    // finish the group stage: SIMULATE ROUND (the human's match is in)
    await R.quiet();
    const t = await R.texts();
    await R.press('Enter');
    const u2 = await R.waitIdle();
    const sv3 = await R.saved();
    R.check('SIMULATE ROUND completes the round once the human match is in; GROUP STAGE over (round 3)', /SIMULATE ROUND/.test(t) && u2.after && sv3.round === 3, `round ${sv3.round}`);
    await R.press('ArrowLeft');
    await R.pal('groups-final');
    await R.press('ArrowRight', 2);
    await R.pal('bracket-qf');
  }

  // ---- a knockout draw -> a played shoot-out --------------------------------------------------------
  {
    // a semi-final with the human club away (a group winner is the home side in a quarter-final)
    const inj = await R.inject({ seed0: 100, kind: '1p', clubs: [3, -1], round: 4, want: 'swap' });
    await reload();
    await R.cup(0);
    await R.press('Enter');                       // CONTINUE
    await R.waitIdle();
    await R.press('Enter');                       // prematch
    const u = await R.ui();
    const ptxt = await R.texts();
    await R.pal('prematch-sf');
    await R.press('Enter');
    await R.frames(3);
    const mi = await R.match();
    const so0 = await page.evaluate(() => __pf.records().shootouts.p);
    const r = await R.playOut([1, 1], 'shootout');
    const sv = await R.saved();
    const res = sv.cur[inj.fi];
    await page.evaluate(() => { __pf.match.stateT = 2; });
    await R.frames(2);
    const rtxt = await R.litTexts();
    await R.pal('shootout-result');
    const so1 = await page.evaluate(() => __pf.records().shootouts.p);
    const want = inj.swap ? [r.pens[1], r.pens[0]] : r.pens;
    R.check('a knockout (the human club away: engine home, swapped back): prematch LEVEL AT FULL TIME: PENALTIES; level at full time -> a played shoot-out; its score goes into the cup verbatim',
      !!inj && u.pre.ko && u.pre.swap && /PENALTIES/.test(ptxt) && mi.pens && mi.home === 3 && r.due && r.pensDone && r.committed &&
      res && res.hg === 1 && res.ag === 1 && JSON.stringify(res.pens) === JSON.stringify(want) && res.how === 1 && /PENALTIES/.test(rtxt) && so1 === so0 + 1,
      `${JSON.stringify(inj)} res ${JSON.stringify(res)} played ${r.pens}`);
    await R.press('Enter');
    const u2 = await R.waitIdle();
    const sv2 = await R.saved();
    await R.press('ArrowRight');
    await R.pal('bracket-after-sf');
    R.check('after the shoot-out: the semi-finals completed, the final drawn', u2.after && sv2.round === 5 && sv2.results[4].length === 2 && L.fixtures(sv2, 5).length === 1);
  }

  // ---- VERSUS: P2's match on P2's keys, and P1 v P2 ----------------------------------------------------
  {
    await toHub();
    await R.press('ArrowDown');                   // NEW CUP (CONTINUE is first)
    await R.press('Enter');
    const conf = await R.ui();
    await R.pal('new-cup-confirm');
    await R.press('Enter');                       // NO
    const no = await R.ui();
    await R.press('Enter');
    await R.press('ArrowRight');                  // YES
    await R.press('Enter');
    const yes = await R.ui();
    R.check('NEW CUP over a saved cup asks NO / YES (NO selected): NO keeps it, YES starts the setup',
      conf.confirm && conf.confirm.sel === 0 && /NEW CUP/.test(conf.confirm.lines[0]) && !no.confirm && no.screen === 'hub' && yes.screen === 'players');
    await R.press('ArrowDown');                   // VERSUS
    await R.press('Enter');
    await R.pickTo(2);
    await R.press('Enter');
    const p2 = await R.ui();
    await R.pickTo(2);
    await R.press('Enter');                       // the same club: refused
    const same = await R.ui();
    await R.pal('pick-p2-taken');
    await R.pickTo(12);
    await R.press('Enter');
    const u = await R.waitIdle();
    const sv = await R.saved();
    R.check('VERSUS: P1 picks, P2 picks (P1\'s club refused: P1 HAS THAT CLUB); the clubs in different groups',
      p2.screen === 'pick' && p2.role === 1 && same.screen === 'pick' && /P1 HAS THAT CLUB/.test(same.msg) && u.screen === 'cup' &&
      sv.kind === 'vs' && sv.clubs[0] === 2 && sv.clubs[1] === 12 && sv.groups.findIndex((g) => g.includes(2)) !== sv.groups.findIndex((g) => g.includes(12)));
    await R.pal('groups-vs');
    await R.press('ArrowRight');
    await R.pal('fixtures-vs');
    // P1's match first
    await R.quiet();
    const t1 = await R.texts();
    await R.press('Enter'); await R.press('Enter');
    const m1 = await R.match();
    await R.playOut();
    await R.press('Enter');
    const u1 = await R.waitIdle();
    const t2 = await R.texts();
    await R.press('Enter');
    const pre2 = await R.ui();
    const ptxt = await R.texts();
    await R.pal('prematch-p2');
    await R.press('Enter');
    await R.frames(3);
    const m2 = await R.match();
    R.check('VERSUS: P1\'s match first (P1\'s keys alone), then P2\'S MATCH on P2\'s keys as the only human (two-player keys, P2\'s slot on team 0)',
      /PLAY P1'S MATCH/.test(t1) && m1.mode === '1p' && m1.ctrl0 === 'P1' && !m1.two && m1.home === 2 && !u1.after && /PLAY P2'S MATCH/.test(t2) &&
      pre2.pre.p2 && /P2'S MATCH/.test(ptxt) && m2.mode === '1p' && m2.ctrl0 === 'P2' && m2.two && m2.home === 12,
      JSON.stringify([m1, m2]).slice(0, 220));
    await R.playOut();
    await R.press('Enter');
    const u3 = await R.waitIdle();
    const sv3 = await R.saved();
    R.check('VERSUS: after both human matches the round completes', u3.after && sv3.round === 1 && sv3.results[0].filter((x) => x.how === 1).length === 2);
  }
  {
    // P1 v P2 in a knockout: a 2 PLAYERS match, P1's marker white whichever side he is
    const inj = await R.inject({ seed0: 1, kind: 'vs', clubs: [5, 13], round: 4, want: 'meet' });
    await reload();
    await R.cup(0);
    await R.press('Enter');
    await R.waitIdle();
    const t = await R.texts();
    await R.pal('fixtures-p1-v-p2');
    await R.press('Enter');
    await R.pal('prematch-p1-v-p2');
    await R.press('Enter');
    await R.frames(3);
    const m = await R.match();
    const p1Home = inj && inj.fixture[0] === 5;
    R.check('VERSUS: P1 v P2 in a knockout is a 2 PLAYERS match in fixture order (P1\'s keys drive P1\'s club; hudSide marks P1 white)',
      !!inj && /PLAY P1 V P2/.test(t) && m.mode === '2p' && m.engine === '2p' && m.two && m.home === inj.fixture[0] &&
      m.ctrl0 === (p1Home ? 'P1' : 'P2') && m.ctrl1 === (p1Home ? 'P2' : 'P1') && m.hudSide === (p1Home ? -1 : 1), JSON.stringify(inj) + ' ' + JSON.stringify(m));
    await R.pal('match-p1-v-p2');
    const r = await R.playOut([2, 0]);
    const sv = await R.saved();
    await page.evaluate(() => { __pf.match.stateT = 2; });
    await R.frames(2);
    const rt = await R.texts();
    R.check('P1 v P2: committed in fixture order; the result names the winner', r.committed && sv.cur[inj.fi] && sv.cur[inj.fi].hg === 2 && sv.cur[inj.fi].ag === 0 && / WIN!/.test(rt.replace(/ \| /g, ' ')), rt.slice(0, 100));
    await R.press('Enter');
    await R.waitIdle();
  }

  // ---- TOGETHER (co-op) ----------------------------------------------------------------------------------
  {
    await toHub();
    await R.press('ArrowDown'); await R.press('Enter');
    await R.press('ArrowRight'); await R.press('Enter');          // YES
    const pr = (await R.ui()).players;
    await R.press('ArrowDown', (2 - pr + 3) % 3); await R.press('Enter');   // TOGETHER
    const u = await R.ui();
    await R.pickTo(7);
    await R.pal('pick-together');
    await R.press('Enter');
    await R.waitIdle();
    await R.press('Enter');
    const ptxt = await R.texts();
    await R.pal('prematch-together');
    await R.press('Enter');
    await R.frames(3);
    const m = await R.match();
    const sv = await R.saved();
    R.check('TOGETHER: one club for both, a co-op cup match (both humans on team 0: P1 + ctrl0b P2)',
      u.kind === 'coop' && sv.kind === 'coop' && sv.clubs[0] === 7 && sv.clubs[1] === -1 && /P1 \+ P2/.test(ptxt) &&
      m.mode === 'coop' && m.ctrl0 === 'P1' && m.ctrl0b === 'P2' && m.ctrl1 === '-' && m.two && m.home === 7, JSON.stringify(m));
    await page.evaluate(() => { const { ST } = __pf; let g = 0; while (__pf.match.state !== ST.PLAY && g++ < 600) __pf.step(1); __pf.step(60); });
    await R.frames(2);
    await R.pal('match-together');
    const c0 = await page.evaluate(() => __pf.records().modes.coop.p);
    await R.playOut();
    const c1 = await page.evaluate(() => __pf.records().modes.coop.p);
    R.check('TOGETHER: the match counts in the CO-OP records', c1 === c0 + 1);
    await R.press('Enter');
    await R.waitIdle();
  }

  // ---- the final won: TOURNAMENT WINNERS, the champion screen ---------------------------------------
  {
    const inj = await R.inject({ seed0: 200, kind: '1p', clubs: [11, -1], round: 5, want: 'home' });
    await reload();
    const ach0 = await page.evaluate(() => __pf.records().ach.includes('tournament-winners'));
    await R.cup(0);
    await R.press('Enter');
    await R.waitIdle();
    await R.press('Enter'); await R.press('Enter');
    const r = await R.playOut([3, 0]);
    const sv = await R.saved();
    const ach1 = await page.evaluate(() => __pf.records().ach.includes('tournament-winners'));
    await page.evaluate(() => { __pf.match.stateT = 2.1; });
    await R.frames(2);
    await R.pal('final-won');
    R.check('the final won: the cup is over at the commit (round 6, champion the human club); TOURNAMENT WINNERS unlocked with its toast',
      !!inj && r.committed && sv.round === 6 && sv.cur.length === 0 && L.champion(sv) === 11 && !ach0 && ach1 && r.toasts.includes('ACHIEVEMENT! TOURNAMENT WINNERS'),
      JSON.stringify(r.toasts) + ' round ' + sv.round);
    await R.press('Enter');
    const u = await R.waitIdle();
    const t = await R.texts();
    await R.pal('final-results');
    await R.press('Enter');
    const c = await R.ui();
    const ct = await R.texts();
    await R.pal('champion');
    R.check('the cup screen offers ENTER - CHAMPIONS; the champion screen shows the winner, the final and YOUR CUP: CHAMPIONS',
      u.after && /CHAMPIONS/.test(t) && c.screen === 'champion' && /SUMMER CUP CHAMPIONS/.test(ct) && /CHAMPIONS/.test(ct) && /FINAL:/.test(ct), ct.slice(0, 200));
    await R.press('Escape');
    const h = await R.ui();
    const ht = await R.texts();
    await R.pal('hub-finished');
    await R.press('Enter');
    const again = await R.ui();
    R.check('champion -> hub (FINISHED - ... WON THE CUP); the finished cup stays viewable (CONTINUE -> BRACKET)',
      h.screen === 'hub' && /WON THE CUP/.test(ht) && again.screen === 'cup' && again.page === 2, ht.slice(0, 120));
    await R.pal('bracket-finished');
  }

  // ---- a knocked-out human: watch the rest ------------------------------------------------------------
  {
    // P1's club lost every group match (stored by hand), the cup at the quarter-finals
    const ok = await page.evaluate(async () => {
      const L = await import('./src/tournament/logic.js');
      const T = await import('./src/teams/teams.js');
      const E = T.defaultEdits();
      const c = L.newCup({ seed: 77, kind: '1p', clubs: [0, -1], diff: 2 });
      while (c.round < 3) {
        const played = {};
        L.fixtures(c, c.round).forEach((f, fi) => { if (L.isHumanFixture(c, f)) played[fi] = L.humanOf(c, f[0]) >= 0 ? { hg: 0, ag: 4 } : { hg: 4, ag: 0 }; });
        L.playRound(c, E, { played, sim: () => [1, 0] });
      }
      localStorage.setItem(L.TOURNAMENT_KEY, L.encodeCup(c));
      return L.finishOf(c, 0).out;
    });
    await reload();
    await R.cup(0);
    await R.press('Enter');
    await R.waitIdle();
    const t = await R.texts();
    await R.pal('out-watch');
    await R.press('Enter');
    const u = await R.waitIdle();
    const sv = await R.saved();
    R.check('knocked out in the groups: no match for the human, SIMULATE ROUND watches the rest round by round',
      ok && /YOU ARE OUT/.test(t) && /SIMULATE ROUND/.test(t) && u.after && sv.round === 4, t.slice(0, 160));
  }

  // ---- a corrupt save ---------------------------------------------------------------------------------
  {
    await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"seed":5,"kind":"1p"'), KEY);
    await reload();
    await R.cup(0);
    const u = await R.ui();
    await R.pal('hub-corrupt');
    R.check('a corrupt cup save: the hub shows NO SAVED CUP (NEW CUP / BACK), no errors', u.screen === 'hub' && u.hub.join() === 'new,back');
  }

  // ---- the NATIONS CUP: a country picked, its own key; a final won ---------------------------------
  {
    await page.evaluate(() => localStorage.clear());
    await page.evaluate((k) => localStorage.setItem(k, 'SUMMER'), KEY);   // the SUMMER CUP's key: never touched
    await reload();
    await R.cup(1);
    const h = await R.ui();
    const ht = await R.texts();
    await R.pal('nations-hub');
    await R.press('Enter');                       // NEW CUP
    const pt = await R.texts();
    await R.press('Enter');                       // 1 PLAYER
    const at = await R.pickTo(10);                // the cup's 10: ITALY (team 26)
    const pk = await R.texts();
    await R.pal('nations-pick');
    await R.press('Enter');
    const u = await R.waitIdle();
    const sv = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), L.NATIONS_KEY);
    R.check('NATIONS CUP: its hub (16 COUNTRIES), the help says COUNTRY, the pick NATIONS 1/2 and 2/2 with the countries; a cup saved under its own key (the cup\'s ids, ITALY 10), the SUMMER CUP\'s key untouched',
      h.screen === 'hub' && h.which === 1 && h.base === 16 && /NATIONS CUP/.test(ht) && /16 COUNTRIES/.test(ht) && /YOUR COUNTRY AGAINST 15 CPU COUNTRIES/.test(pt) &&
      at && /PICK YOUR COUNTRY/.test(pk) && /NATIONS 1\/2/.test(pk) && /NATIONS 2\/2/.test(pk) && /ITALY/.test(pk) && u.screen === 'cup' &&
      !!L.decodeCup(JSON.stringify(sv)) && sv.clubs[0] === 10 && (await page.evaluate((k) => localStorage.getItem(k), KEY)) === 'SUMMER', pk.slice(0, 200));
    await R.pal('nations-groups');
    await R.press('Enter');                       // prematch
    const pre = await R.texts();
    await R.pal('nations-prematch');
    await R.press('Enter');
    await R.frames(3);
    const mi = await R.match();
    R.check('NATIONS CUP: the prematch (ITALY, NATIONS CUP), then the match with team 26 at home',
      /ITALY/.test(pre) && /NATIONS CUP/.test(pre) && mi.screen === 1 && mi.cup && mi.home === 26 && mi.away >= 16 && mi.away < 32, `${mi.home} ${mi.away}`);
    // a final won: the champion screen says NATIONS CUP CHAMPIONS
    // (leaving the page with ITALY's match on saves that match into the cup, so the final is
    // planted from the title, after a reload, not over a live match)
    await reload();
    const inj = await R.inject({ seed0: 300, kind: '1p', clubs: [2, -1], round: 5, want: 'home', base: 16 });
    await reload();
    await R.cup(1);
    await R.press('Enter');                       // CONTINUE
    await R.waitIdle();
    await R.press('Enter'); await R.press('Enter');
    const r = await R.playOut([3, 0]);
    const sv2 = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), L.NATIONS_KEY);
    await page.evaluate(() => { __pf.match.stateT = 2.1; });
    await R.frames(2);
    await R.press('Enter');
    await R.waitIdle();
    await R.press('Enter');
    const c = await R.ui();
    const ct = await R.texts();
    await R.pal('nations-champion');
    await R.press('Escape');
    await R.press('Escape');
    const cups = await R.texts();
    await R.pal('cups-saved');
    R.check('NATIONS CUP final won: champion FRANCE (the cup\'s 2), NATIONS CUP CHAMPIONS; the choice shows FINISHED - FRA WON THE CUP',
      !!inj && r.committed && sv2.round === 6 && L.champion(sv2) === 2 && c.screen === 'champion' && /NATIONS CUP CHAMPIONS/.test(ct) && /FRANCE/.test(ct) &&
      /FINISHED - FRA WON THE CUP/.test(cups) && (await page.evaluate((k) => localStorage.getItem(k), KEY)) === 'SUMMER', ct.slice(0, 200));
  }

  // ---- palette + errors -----------------------------------------------------------------------------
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
  await main(browser);
} catch (e) {
  failed++;
  console.error('playtest_tournament crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
