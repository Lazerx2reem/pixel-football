// Phase 1 playtest (title EXTRAS, settings, match stats, commentary, records, achievements):
// serves the folder with `python3 -m http.server`, drives the game in Chromium via
// Playwright and checks the new screens and their wiring. The suite runs twice: with the
// generated players (?debug=1) and with the code-drawn ones (?debug=1&procedural). Every
// screen is checked palette-exact and screenshotted.
//
//   node tools/playtest_extras.mjs [outDir]       (default .playtest/extras)
//
// Simulated time is stepped inside page.evaluate with __pf.step(n); keyboard presses (each
// waiting for two game frames) drive the menus and the result screen. Career states are
// built in Node with src/career/flow.js and loaded through localStorage + CONTINUE.

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { ROW, TITLE_N, toTitleRow, setTitleRow, toExtrasRow, extrasRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as F from '../src/career/flow.js';
import { encode, SAVE_KEY } from '../src/career/save.js';
import { FIRST_NAMES } from '../src/career/data.js';
import { RECORDS_KEY, defaultRecords } from '../src/records.js';
import { SETTINGS_KEY, defaultSettings } from '../src/settings.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/extras'));
const PORT = 8149;
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const RUNS = [{ tag: 'generated', query: '?debug=1' }, { tag: 'procedural', query: '?debug=1&procedural' }];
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

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

// ---- career states, built in Node ----------------------------------------------------------------
function careerStates() {
  const manager = F.newCareer({ seed: 9100, mode: 'manager', difficulty: 1, club: 2 });
  const pro = F.newCareer({ seed: 9200, mode: 'player', difficulty: 1, club: 7, pro: { first: FIRST_NAMES[0], name: 'TESTER', pos: 2, look: 3 } });
  // season-1 review with the league and the cup won: the first seed from 9104 that wins both (9105
  // for a while with the team AI of priority items 2/4/7/8, 9104 again with PAS's pass pace). A sim
  // change reshuffles the seasons, so it searches on (about 2 s a season) rather than failing on a
  // seed that no longer wins.
  let champs = null, champsWon = false;
  for (let seed = 9104; seed < 9164 && !champsWon; seed++) {
    champs = F.newCareer({ seed, mode: 'manager', difficulty: 1, club: 0 });
    while (champs.phase === 'season') F.playRound(champs, null);
    const h = champs.history[champs.history.length - 1];
    champsWon = h.wonLeague === 1 && h.wonCup === 1;
  }
  return { manager: encode(manager), pro: encode(pro), champs: encode(champs), champsWon };
}

// ---- page helpers --------------------------------------------------------------------------------
function makeRun(page, tag) {
  const R = { page, tag, shot: 0, pals: [] };
  R.check = (s, ok, d) => check(`[${tag}] ${s}`, ok, d);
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
  // (the frame presented now: 400x225 on the extras / team / career screens, 320x180 on the
  // title and in a match; plus the menu layout check, tools/frame_check.mjs)
  R.pal = async (label) => {
    const r = await frameRecord(page, label);
    R.pals.push(r);
    await page.screenshot({ path: resolve(OUT, `${tag}-${String(R.shot++).padStart(2, '0')}-${label}.png`) });
    return r;
  };
  R.ex = () => page.evaluate(() => {
    const u = __pf.extras.ui;
    return { app: __pf.app.screen, screen: u.screen, sel: u.sel, setSel: u.setSel, setTop: u.setTop, achSel: u.achSel, achTop: u.achTop,
      msg: u.msg && u.now < u.msgUntil ? u.msg : '', settings: JSON.parse(JSON.stringify(__pf.settings)) };
  });
  R.records = () => page.evaluate(() => __pf.records());
  R.raw = (k) => page.evaluate((key) => localStorage.getItem(key), k);
  // Title row (a ROW value, tools/menu_rows.mjs) -> Enter.
  R.title = async (row) => {
    const at = await toTitleRow(page, R.press, row);
    await R.press('Enter');
    return at === row;
  };
  // EXTRAS menu row (an EXTRAS_ROWS id: 'training', 'records', 'settings' ...) -> Enter.
  R.extras = async (id) => {
    await toExtrasRow(page, R.press, id);
    await R.press('Enter');
    return (await R.ex()).screen;
  };
  // A goal for team 0 in the first half, put in by its no. 5 (credited, so the log has a name).
  R.goal = () => page.evaluate(() => {
    const { ST } = __pf, m = __pf.match, b = m.ball;
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
    const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
    const p = m.teams[0].players[4];
    b.owner = null; b.x = b.px = 470; b.y = b.py = 192; b.z = 0; b.vx = 300; b.vy = 0; b.vz = 0; b.spin = 0;
    b.out = false; b.inGoal = 0; b.lastTouch = p; m.teams[0].lastTouch = p; b.shotId++;
    const n0 = __pf.commentary.count;
    g = 0; while (m.state !== ST.GOAL && g++ < 240) __pf.step(1);
    __pf.step(20);
    return { goal: m.state === ST.GOAL, line: __pf.commentary.line, active: __pf.commentary.active, said: __pf.commentary.count > n0,
      name: m.pname ? m.pname[4] : '', score: Array.from(m.score) };
  });
  // To the result panel: full time, then 100 ticks (the panel shows after 1.6 s), two frames
  // so handleUi has run the full-time branch.
  R.toResult = async () => {
    const r = await page.evaluate(() => {
      const { ST } = __pf; const inp = __pf.input; inp.down.fill(0); inp.latch.fill(0);
      let g = 0;
      while (__pf.match.state !== ST.FULLTIME && g++ < 40000) { __pf.match.skip = true; __pf.step(1); }
      __pf.step(100);
      return __pf.match.state === ST.FULLTIME;
    });
    await R.frames(2);
    return r;
  };
  // the result panel takes OK only from 2.0 s after full time (main.js RESULT_OK: 1.6 s + 1b's
  // OK_GUARD), and an early press is dropped: wait for it (a loaded machine runs few frames)
  R.okReady = () => page.waitForFunction(() => __pf.match.stateT >= 2.02, null, { timeout: 8000 }).catch(() => {});
  R.result = () => page.evaluate(() => {
    const s = __pf.stats, m = __pf.match;
    return { recorded: __pf.app.recorded, page: __pf.app.resultPage, toasts: __pf.app.toasts.slice(), ready: s.ready,
      pct: Array.from(s.pct), poss: Array.from(s.poss), potm: s.potm, rating: s.potmRating, score: Array.from(m.score),
      shots: Array.from(m.shots), onTarget: Array.from(s.onTarget), passes: Array.from(s.passes), passOk: Array.from(s.passOk),
      screen: __pf.app.screen, mode: __pf.app.mode, ticker: __pf.app.ticker };
  });
  R.statsOk = (r) => r.ready && r.pct[0] + r.pct[1] === 100 && r.pct[0] >= 0 && r.pct[1] >= 0 && r.poss[0] + r.poss[1] > 0 && r.potm >= 0 &&
    r.rating >= 30 && r.rating <= 100 && r.onTarget[0] <= r.shots[0] && r.onTarget[1] <= r.shots[1] && r.passOk[0] <= r.passes[0] && r.passOk[1] <= r.passes[1];
  // career helpers (as in playtest_career)
  R.waitScreen = async (s, timeout = 8000) => {
    try {
      await page.waitForFunction((x) => __pf.app.screen === 2 && __pf.career.screen === x && !__pf.career.ui.pending, s, { timeout });
      return true;
    } catch (e) { return false; }
  };
  R.waitGuard = () => page.waitForFunction(() => {
    const u = __pf.career.ui;
    return u.screen !== u.guardScreen || performance.now() / 1000 >= u.guardUntil + 0.05;
  }, null, { timeout: 3000 }).catch(() => {});
  R.hubGo = async (id) => {
    await R.waitGuard();
    const h = await page.evaluate(() => ({ items: __pf.career.ui.hubItems.map((x) => x.id), sel: __pf.career.ui.sel.hub }));
    const t = h.items.indexOf(id);
    if (t < 0) throw new Error(`hub has no ${id}: ${h.items.join(',')}`);
    await R.press('ArrowDown', (t - h.sel + h.items.length) % h.items.length);
    await R.press('Enter');
  };
  // Load a career save and kick off its next fixture through the menus.
  R.careerMatch = async (save, reload) => {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, save]);
    await reload();
    await R.title(ROW.CAREER);
    await R.waitScreen('root');
    await R.press('Enter');                       // CONTINUE
    const hub = await R.waitScreen('hub');
    await R.hubGo('play');
    const pm = await R.waitScreen('prematch');
    await R.waitGuard();
    await R.press('Enter', 1, 150);
    await page.waitForFunction(() => __pf.app.screen === 1, null, { timeout: 5000 }).catch(() => {});
    return hub && pm && (await page.evaluate(() => __pf.app.screen === 1 && __pf.app.mode === 'career'));
  };
  return R;
}

// ---- the suite (one URL variant) -------------------------------------------------------------------
async function runSuite(browser, run, cs) {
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

  // ---- boot, the title's rows, no commentary on the attract match --------------------------------
  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await reload();
  {
    const rows = [];
    await R.press('ArrowUp'); rows.push(await page.evaluate(() => __pf.app.menu));
    await R.pal('title-extras');
    await R.press('ArrowDown'); rows.push(await page.evaluate(() => __pf.app.menu));
    R.check(`title: ${TITLE_N} rows, UP from the first wraps to the last`, same(rows, [TITLE_N - 1, 0]), `rows ${rows.join(',')}`);
    // the attract match plays on for 2 s (with a goal forced into it): never commentated
    const demo = await page.evaluate(async () => {
      const m = __pf.match, b = m.ball, { ST } = __pf;
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
      const p = m.teams[0].players[4];
      b.owner = null; b.x = b.px = 470; b.y = b.py = 192; b.z = 0; b.vx = 300; b.vy = 0; b.vz = 0;
      b.lastTouch = p; m.teams[0].lastTouch = p; m.teams[1].players[0].kickCd = 3; m.teams[1].players[0].y = 150;
      let drawn = 0;
      for (let i = 0; i < 40; i++) { await new Promise((r) => requestAnimationFrame(r)); if (__pf.app.ticker) drawn++; }
      return { mode: __pf.app.mode, on: __pf.commentary.on, active: __pf.commentary.active, drawn, screen: __pf.app.screen };
    });
    R.check('the attract match on the title shows no commentary', demo.mode === 'demo' && demo.screen === 0 && !demo.on && !demo.active && demo.drawn === 0, JSON.stringify(demo));
    const ls = await page.evaluate(() => localStorage.length);
    R.check('boot writes nothing to localStorage', ls === 0, `${ls} entries`);
  }

  // ---- EXTRAS: menu, RECORDS, ACHIEVEMENTS, SETTINGS ------------------------------------------
  {
    await setTitleRow(page, ROW.ONE);
    const at = await R.title(ROW.EXTRAS);
    const a = await R.ex();
    await R.pal('extras-menu');
    // TRAINING (the first of eight rows): its own menu screen (app screen 6); ESC back to EXTRAS,
    // on TRAINING
    const rowsN = await page.evaluate(() => __pf.extras.ui.rows.map((r) => r.label).join(','));
    await R.extras('training');
    const trIn = await page.evaluate(() => ({ app: __pf.app.screen, sel: __pf.training.ui.sel }));
    await R.pal('training-menu');
    await R.press('Escape');
    const trOut = await R.ex();
    const trRow = await extrasRow(page, 'training');
    R.check('EXTRAS rows TRAINING, CHALLENGES, ONLINE, TEAMS, RECORDS, ACHIEVEMENTS, SETTINGS, SAVES; TRAINING opens the TRAINING menu, ESC back to EXTRAS on TRAINING',
      rowsN === 'TRAINING,CHALLENGES,ONLINE,TEAMS,RECORDS,ACHIEVEMENTS,SETTINGS,SAVES' && trIn.app === 6 && trIn.sel === 0 && trOut.app === 4 && trOut.screen === 'menu' && trOut.sel === trRow,
      `${rowsN}; in ${JSON.stringify(trIn)}; out ${trOut.app}/${trOut.screen}/${trOut.sel}`);
    // TEAMS (Phase 8.0, from the title): the club picker in TEAMS mode (app screen 3), ESC - BACK in
    // its footer; ESC back to EXTRAS with TEAMS selected
    await R.extras('teams');
    const tmIn = await page.evaluate(() => ({ app: __pf.app.screen, screen: __pf.teams.screen, kind: __pf.teams.ui.kind,
      foot: __pf.layout().items.some((i) => i.k === 't' && i.s === 'ESC - BACK') }));
    await R.pal('extras-teams');
    await R.press('Escape');
    const tmOut = await R.ex();
    const tmRow = await extrasRow(page, 'teams');
    R.check('EXTRAS -> TEAMS opens the club picker (TEAMS mode, ESC - BACK); ESC back to EXTRAS on TEAMS',
      tmIn.app === 3 && tmIn.screen === 'pick' && tmIn.kind === 'teams' && tmIn.foot && tmOut.app === 4 && tmOut.screen === 'menu' && tmOut.sel === tmRow && tmRow === await extrasRow(page, 'online') + 1,
      `in ${JSON.stringify(tmIn)}; out ${tmOut.app}/${tmOut.screen}/${tmOut.sel} (TEAMS is row ${tmRow})`);
    // ONLINE's help line (8.4): online play works from anywhere now (the cloud relay), not only on one Wi-Fi
    await toExtrasRow(page, R.press, 'online');
    const onHelp = await page.evaluate(() => __pf.extras.ui.rows[__pf.extras.ui.sel].help);
    const onText = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    R.check('EXTRAS: ONLINE\'s help line says it works anywhere (PLAY A FRIEND ANYWHERE, WITH A FOUR-LETTER CODE), not SAME WI-FI',
      onHelp === 'PLAY A FRIEND ANYWHERE, WITH A FOUR-LETTER CODE' && onText.includes(onHelp) && !/WI-FI/.test(onText), onHelp);
    // CHALLENGES (Phase 6.8): a real row now (PALE like the others, no longer the placeholder's
    // SLATE); ENTER opens the CHALLENGES list (app screen 8; tools/playtest_challenge.mjs), ESC back
    // to EXTRAS on CHALLENGES. SAVES (Phase 6.2) opens its own screen (tools/playtest_saves.mjs),
    // ESC back on SAVES; the eight rows and the help line do not overlap
    const chal = [];
    await toExtrasRow(page, R.press, 'challenges');
    chal.push(await page.evaluate(() => ({ help: __pf.extras.ui.rows[__pf.extras.ui.sel].help, soon: !!__pf.extras.ui.rows[__pf.extras.ui.sel].soon })));
    await R.press('Enter');
    chal.push(await page.evaluate(() => ({ app: __pf.app.screen, screen: __pf.challenge.screen, msg: __pf.extras.ui.msg })));
    await R.pal('extras-challenges-list');
    await R.press('Escape');
    let e = await R.ex();
    chal.push({ sel: e.sel, screen: e.screen, app: e.app });
    await toExtrasRow(page, R.press, 'saves');
    await R.press('Enter');
    e = await R.ex();
    await R.pal('extras-saves');
    await R.press('Escape');
    const savesOut = await R.ex();
    await toExtrasRow(page, R.press, 'settings');                         // the cursor off them: their tint
    const tints = await page.evaluate(async () => {
      const { PAL_U8, C } = await import('./src/palette.js');
      const L = __pf.layout(), f = __pf.renderer.readFrame();
      const rgb = (i) => (PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2];
      // the colours inside a text box (the frame's rows may be stored bottom-up: both tried, the
      // one where RECORDS shows its PALE text wins)
      const count = (name, flip) => {
        const it = L.items.find((x) => x.k === 't' && x.s === name);
        const n = { slate: 0, pale: 0 };
        if (!it) return n;
        for (let y = it.y; y < it.y + 7; y++) for (let x = it.x; x < it.x + it.w; x++) {
          const o = ((flip ? f.h - 1 - y : y) * f.w + x) * 4, c = (f.data[o] << 16) | (f.data[o + 1] << 8) | f.data[o + 2];
          if (c === rgb(C.SLATE)) n.slate++; else if (c === rgb(C.PALE)) n.pale++;
        }
        return n;
      };
      const flip = count('RECORDS', true).pale > count('RECORDS', false).pale;
      return { saves: count('SAVES', flip), chal: count('CHALLENGES', flip), rec: count('RECORDS', flip) };
    });
    R.check('EXTRAS: CHALLENGES opens the CHALLENGES list (no longer COMING SOON; its text PALE like the others), ESC back to EXTRAS on CHALLENGES; SAVES opens the SAVES screen, ESC back on SAVES',
      !chal[0].soon && !/COMING SOON/.test(chal[0].help) && chal[1].app === 8 && chal[1].screen === 'list' && chal[1].msg !== 'COMING SOON' &&
      chal[2].app === 4 && chal[2].screen === 'menu' && chal[2].sel === await extrasRow(page, 'challenges') &&
      e.app === 4 && e.screen === 'saves' && savesOut.screen === 'menu' && savesOut.sel === await extrasRow(page, 'saves') &&
      tints.saves && tints.saves.pale > 5 && tints.saves.slate === 0 && tints.chal.pale > 5 && tints.chal.slate === 0 && tints.rec.pale > 5,
      `${JSON.stringify(chal)} ${e.screen}/${savesOut.screen}/${savesOut.sel} ${JSON.stringify([tints.saves, tints.chal, tints.rec])}`);
    const s1 = await R.extras('records');
    await R.pal('records-empty');
    await R.press('Escape');
    const s2 = await R.extras('achievements');
    await R.pal('achievements-top');
    await R.press('ArrowDown', 12);
    const sc = await R.ex();
    await R.pal('achievements-scrolled');
    await R.press('Escape');
    const s3 = await R.extras('settings');
    await R.pal('settings');
    const ls = await page.evaluate(() => localStorage.length);
    R.check('title EXTRAS -> menu -> RECORDS / ACHIEVEMENTS (scrolls) / SETTINGS; ESC back to the menu; opening writes nothing',
      at && a.app === 4 && a.screen === 'menu' && s1 === 'records' && s2 === 'achievements' && s3 === 'settings' &&
      sc.achSel === 12 && sc.achTop === 5 && ls === 0, `screens ${s1},${s2},${s3}; achievements cursor ${sc.achSel} top ${sc.achTop}; storage ${ls}`);
    // COMMENTARY OFF / ON, saved at once
    await R.press('ArrowRight');
    const off = await R.ex();
    const raw1 = JSON.parse(await R.raw(SETTINGS_KEY));
    await R.pal('settings-commentary-off');
    await R.press('Enter');
    const on = await R.ex();
    await R.press('ArrowDown'); await R.press('ArrowLeft');
    const sp = await R.ex();
    const raw2 = JSON.parse(await R.raw(SETTINGS_KEY));
    await R.press('ArrowRight');
    const raw3 = JSON.parse(await R.raw(SETTINGS_KEY));
    R.check('SETTINGS: LEFT/RIGHT/ENTER change a value and save at once (COMMENTARY, STATS PAGE)',
      off.settings.commentary === false && raw1.commentary === false && on.settings.commentary === true && sp.settings.statsPage === 'off' &&
      raw2.statsPage === 'off' && raw3.statsPage === 'auto' && raw3.commentary === true, `${JSON.stringify(raw1)} ${JSON.stringify(raw2)} ${JSON.stringify(raw3)}`);
    // blocked storage
    await page.evaluate(() => { window.__setItem = Storage.prototype.setItem; Storage.prototype.setItem = function () { throw new Error('blocked'); }; });
    await R.press('ArrowRight');
    const bl = await R.ex();
    await R.pal('settings-blocked');
    await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
    await R.press('ArrowRight');
    const ok = await R.ex();
    const raw4 = JSON.parse(await R.raw(SETTINGS_KEY));
    R.check('SETTINGS: a failed save says COULD NOT SAVE (STORAGE BLOCKED); the next change saves',
      bl.msg === 'COULD NOT SAVE (STORAGE BLOCKED)' && bl.settings.statsPage === 'off' && raw3.statsPage === 'auto' && ok.msg === '' && raw4.statsPage === 'auto',
      `message '${bl.msg}', after '${ok.msg}'`);
    // AUTO-SWITCH: the third row, ON by default, saved at once
    await R.press('ArrowDown');
    const as0 = await R.ex();
    await R.press('ArrowRight');
    const as1 = await R.ex();
    const raw5 = JSON.parse(await R.raw(SETTINGS_KEY));
    await R.pal('settings-autoswitch-off');
    // SHOOT-OUTS: the fourth row, OFF by default, cycles and saves at once
    await R.press('ArrowDown');
    const so0 = await R.ex();
    await R.press('ArrowRight');
    const so1 = await R.ex();
    const rawS1 = JSON.parse(await R.raw(SETTINGS_KEY));
    const soText = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.pal('settings-shootouts-on');
    await R.press('Enter');
    const so2 = await R.ex();
    const rawS2 = JSON.parse(await R.raw(SETTINGS_KEY));
    // REPLAYS (phase 2.3): the fifth row, ON by default, cycles and saves at once
    await R.press('ArrowDown');
    const rp0 = await R.ex();
    await R.press('ArrowRight');
    const rp1 = await R.ex();
    const rawR1 = JSON.parse(await R.raw(SETTINGS_KEY));
    const rpText = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.pal('settings-replays-off');
    await R.press('Enter');
    const rp2 = await R.ex();
    const rawR2 = JSON.parse(await R.raw(SETTINGS_KEY));
    // WEATHER (phase 2.4): the sixth row, RANDOM by default; RIGHT x3 -> SNOW, saved at once
    await R.press('ArrowDown');
    const wx0 = await R.ex();
    await R.press('ArrowRight', 3);
    const wx1 = await R.ex();
    const rawW1 = JSON.parse(await R.raw(SETTINGS_KEY));
    const wxText = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.pal('settings-weather-snow');
    await R.press('ArrowDown');
    const wrap = await R.ex();
    R.check('SETTINGS: three rows; AUTO-SWITCH defaults ON, RIGHT turns it OFF and saves',
      as0.setSel === 2 && as0.settings.autoSwitch === true && as1.settings.autoSwitch === false && raw5.autoSwitch === false,
      `row ${as0.setSel}, ${JSON.stringify(raw5)}`);
    R.check('SETTINGS: SHOOT-OUTS (4th row) defaults OFF, RIGHT -> ON and ENTER -> OFF, each saved at once (help line shown)',
      so0.setSel === 3 && so0.settings.drawPens === false && so1.settings.drawPens === true && rawS1.drawPens === true &&
      so2.settings.drawPens === false && rawS2.drawPens === false && /SHOOT-OUTS/.test(soText) && /A DRAWN FRIENDLY GOES TO PENALTIES/.test(soText),
      `row ${so0.setSel}, ${JSON.stringify(rawS1)} -> ${JSON.stringify(rawS2)}`);
    R.check('SETTINGS: REPLAYS (5th row) defaults ON, RIGHT -> OFF and ENTER -> ON, each saved at once (help line shown)',
      rp0.setSel === 4 && rp0.settings.replays === true && rp1.settings.replays === false && rawR1.replays === false &&
      rp2.settings.replays === true && rawR2.replays === true && /REPLAYS/.test(rpText) && /SHOW A REPLAY AFTER EVERY GOAL/.test(rpText),
      `row ${rp0.setSel}, ${JSON.stringify(rawR1)} -> ${JSON.stringify(rawR2)}`);
    R.check('SETTINGS: WEATHER (6th row) defaults RANDOM, RIGHT x3 -> SNOW saved at once (help line shown); DOWN goes on to MUSIC',
      rp0.setSel === 4 && wx0.setSel === 5 && wx0.settings.weather === 'random' && wx1.settings.weather === 'snow' && rawW1.weather === 'snow' &&
      /WEATHER/.test(wxText) && /SNOW/.test(wxText) && /THE WEATHER A FRIENDLY STARTS ON/.test(wxText) && wrap.setSel === 6,
      `row ${wx0.setSel}, ${wx0.settings.weather} -> ${wx1.settings.weather}, saved ${rawW1.weather}`);

    // ---- SETTINGS scrolls (phase 6.1): thirteen rows (FOULS, 6.5; SCREEN EFFECTS, prio 1) in a window of seven
    // Every row reachable with DOWN (wrapping to COMMENTARY) and UP (wrapping to CONTROLS), and on
    // screen whenever it is selected; the rows shown are the window's; the arrows show when there
    // is more above / below.
    const ROWS = await page.evaluate(async () => (await import('./src/settings.js')).SETTINGS_SCREEN.map((r) => r.label));
    const view = () => page.evaluate(() => {
      const L = __pf.layout(), u = __pf.extras.ui;
      return { sel: u.setSel, top: u.setTop, vis: u.setVisible, texts: L.items.filter((x) => x.k === 't').map((x) => x.s),
        arrows: L.items.filter((x) => x.k === 'g' && x.s === 'arrow').map((x) => x.y) };
    });
    const walkBad = [];
    const seen = new Set();
    const look = (v, how) => {
      seen.add(v.sel);
      const shown = ROWS.filter((l) => v.texts.includes(l));
      const want = ROWS.slice(v.top, v.top + v.vis);
      const up = v.arrows.some((y) => y < 30), down = v.arrows.some((y) => y > 140);
      if (!(v.sel >= v.top && v.sel < v.top + v.vis) || !v.texts.includes(ROWS[v.sel]) || shown.join() !== want.join() ||
        up !== (v.top > 0) || down !== (v.top + v.vis < ROWS.length)) walkBad.push(`${how} sel ${v.sel} top ${v.top} shown ${shown.join('/')} arrows ${v.arrows}`);
    };
    look(await view(), 'start');
    for (let i = 0; i < ROWS.length; i++) { await R.press('ArrowDown'); look(await view(), 'down'); }
    const afterDown = await view();
    for (let i = 0; i < ROWS.length; i++) {
      await R.press('ArrowUp'); const v = await view(); look(v, 'up');
      if (v.sel === 0) await R.pal('settings-scrolled-top');
      if (v.sel === ROWS.length - 1) await R.pal('settings-scrolled-bottom');
    }
    R.check(`SETTINGS: ${ROWS.length} rows (COMMENTARY .. WEATHER, MUSIC, EFFECTS, CROWD, VIBRATION, FOULS, SCREEN EFFECTS, CONTROLS) in a scrolling window of 7: every row reachable both ways (wrapping), on screen when selected, the arrows when there is more`,
      ROWS.join() === 'COMMENTARY,STATS PAGE,AUTO-SWITCH,SHOOT-OUTS,REPLAYS,WEATHER,MUSIC,EFFECTS,CROWD,VIBRATION,FOULS,SCREEN EFFECTS,CONTROLS' &&
      walkBad.length === 0 && seen.size === ROWS.length && afterDown.sel === 6, walkBad.slice(0, 3).join(' | ') || `seen ${seen.size}`);

    // ---- MUSIC / EFFECTS / CROWD: stored and applied to the sound at once ------------------------
    const goRow = async (row) => { await R.press('ArrowDown', (row - (await R.ex()).setSel + ROWS.length) % ROWS.length); };
    const audio = async () => { await sleep(350); return page.evaluate(() => __pf.audio()); };
    const vg = await page.evaluate(async () => {
      const A = await import('./src/audio.js'), { AUDIO } = await import('./src/config.js');
      const g = []; for (let v = 0; v <= 10; v++) g.push(A.volumeGain(v));
      return { g, sfx: AUDIO.sfx, crowd: AUDIO.crowd, master: AUDIO.master };
    });
    const near = (a, b) => a !== null && Math.abs(a - b) < 1e-3;
    const a0 = await audio();
    R.check('sound at the default levels (MUSIC 6, EFFECTS 8, CROWD 8) is the old mix: effects bus at AUDIO.sfx, crowd bus 1 (the crowd at AUDIO.crowd), music bus at 0 dB - 6 dB; 0 is silent, 3 dB a step',
      a0.ctx && same(a0.vol, { music: 6, effects: 8, crowd: 8 }) && near(a0.sfx, vg.sfx) && near(a0.crowd, 1) && near(a0.music, 0.5 * vg.g[6]) && near(a0.master, vg.master) &&
      vg.g[0] === 0 && near(vg.g[8], 1) && near(vg.g[10], 1.9953) && near(vg.g[6], 0.5012) && vg.g.every((x, i) => i === 0 || x > vg.g[i - 1]),
      JSON.stringify(a0));
    await goRow(7); await R.press('ArrowLeft', 3);                           // EFFECTS 8 -> 5
    const e1 = await R.ex(), ae = await audio();
    await R.pal('settings-effects-5');
    await goRow(8); await R.press('ArrowRight', 3);                          // CROWD 8 -> 10, stays at 10
    const c1 = await R.ex(), ac1 = await audio();
    await R.press('ArrowLeft', 11);                                          // CROWD -> OFF (0), stays
    const c2 = await R.ex(), ac2 = await audio();
    await R.pal('settings-crowd-off');
    await goRow(6); await R.press('Enter', 5);                               // MUSIC 6 -> 7, 8, 9, 10, OFF (ENTER wraps)
    const m1 = await R.ex(), am1 = await audio();
    const rawV = JSON.parse(await R.raw(SETTINGS_KEY));
    R.check('MUSIC / EFFECTS / CROWD: LEFT/RIGHT change the level (stopping at OFF and 10), ENTER steps up and wraps; saved at once and the bus gains follow at once',
      e1.settings.effects === 5 && near(ae.sfx, vg.sfx * vg.g[5]) && c1.settings.crowd === 10 && near(ac1.crowd, vg.g[10]) &&
      c2.settings.crowd === 0 && near(ac2.crowd, 0) && m1.settings.music === 0 && near(am1.music, 0) &&
      rawV.effects === 5 && rawV.crowd === 0 && rawV.music === 0 && near(am1.sfx, vg.sfx * vg.g[5]),
      `effects ${e1.settings.effects} (${ae.sfx}), crowd ${c1.settings.crowd} (${ac1.crowd}) -> ${c2.settings.crowd} (${ac2.crowd}), music ${m1.settings.music} (${am1.music}); saved ${JSON.stringify(rawV)}`);
    // M mutes everything through the master gain; the levels stay
    await R.press('KeyM');
    const mu = await audio();
    await R.press('KeyM');
    const un = await audio();
    R.check('M still mutes everything (the master gain to 0, the buses unchanged) and back',
      mu.muted && near(mu.master, 0) && near(mu.sfx, vg.sfx * vg.g[5]) && !un.muted && near(un.master, vg.master), `${mu.master} / ${un.master}`);
    // ---- VIBRATION: stored, handed to the input ---------------------------------------------------
    await goRow(9);
    const vb0 = await R.ex(), vin0 = await page.evaluate(() => __pf.input.vibration);
    await R.press('ArrowRight');
    const vb1 = await R.ex(), vin1 = await page.evaluate(() => __pf.input.vibration), rawB = JSON.parse(await R.raw(SETTINGS_KEY));
    await R.pal('settings-vibration-off');
    await R.press('Enter');
    const vb2 = await R.ex(), vin2 = await page.evaluate(() => __pf.input.vibration), rawB2 = JSON.parse(await R.raw(SETTINGS_KEY));
    R.check('VIBRATION (10th row) defaults ON; RIGHT -> OFF and ENTER -> ON, saved at once and handed to the input (rumble on / off)',
      vb0.setSel === 9 && vb0.settings.vibration === true && vin0 === true && vb1.settings.vibration === false && vin1 === false && rawB.vibration === false &&
      vb2.settings.vibration === true && vin2 === true && rawB2.vibration === true, `${vb0.setSel} ${vin0} ${vin1} ${vin2}`);
    // ---- SCREEN EFFECTS (prio 1: T is the team key now): stored, handed to the renderer ---------
    await goRow(11);
    const fx0 = await R.ex(), rfx0 = await page.evaluate(() => __pf.renderer.fx);
    await R.press('KeyT');                     // T no longer toggles the effects (nor anything here)
    const rfxT = await page.evaluate(() => __pf.renderer.fx);
    await R.press('ArrowRight');
    const fx1 = await R.ex(), rfx1 = await page.evaluate(() => __pf.renderer.fx), rawX1 = JSON.parse(await R.raw(SETTINGS_KEY));
    const fxText = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.pal('settings-screen-effects-off');
    // a reload keeps it: the renderer starts with the effects off
    await page.reload(); await R.boot();
    const rfxR = await page.evaluate(() => ({ fx: __pf.renderer.fx, s: __pf.settings.screenFx }));
    await R.title(ROW.EXTRAS); await R.extras('settings'); await goRow(11);
    await R.press('Enter');
    const fx2 = await R.ex(), rfx2 = await page.evaluate(() => __pf.renderer.fx), rawX2 = JSON.parse(await R.raw(SETTINGS_KEY));
    R.check('SCREEN EFFECTS (12th row) defaults ON (scanlines and vignette on); T does not toggle it; RIGHT -> OFF saved and handed to the renderer at once, kept after a reload; ENTER -> ON',
      fx0.setSel === 11 && fx0.settings.screenFx === true && rfx0 === true && rfxT === true && fx1.settings.screenFx === false && rfx1 === false && rawX1.screenFx === false &&
      /SCREEN EFFECTS/.test(fxText) && /SCANLINES/.test(fxText) && rfxR.fx === false && rfxR.s === false &&
      fx2.settings.screenFx === true && rfx2 === true && rawX2.screenFx === true,
      `row ${fx0.setSel}, T ${rfxT}, off ${rfx1} ${JSON.stringify(rawX1)}, reload ${JSON.stringify(rfxR)}, on ${rfx2}`);
    // the levels back to the defaults; ENTER on CONTROLS opens the CONTROLS screen, ESC back
    await goRow(6); await R.press('ArrowRight', 6);
    await goRow(7); await R.press('ArrowRight', 3);
    await goRow(8); await R.press('ArrowRight', 8);
    const back6 = await R.ex(), aBack = await audio();
    await goRow(12); await R.press('Enter');
    const ctl = await R.ex();
    await R.pal('controls');
    await R.press('Escape');
    const ctlOut = await R.ex();
    R.check('levels back to 6 / 8 / 8 (the old mix again); CONTROLS (the last row) opens the CONTROLS screen, ESC goes back to SETTINGS on it',
      back6.settings.music === 6 && back6.settings.effects === 8 && back6.settings.crowd === 8 && near(aBack.sfx, vg.sfx) && near(aBack.crowd, 1) &&
      ctl.screen === 'controls' && ctlOut.screen === 'settings' && ctlOut.setSel === 12, `${ctl.screen} ${ctlOut.screen} ${ctlOut.setSel}`);
    await R.press('Escape');
    await R.press('Escape');
    R.check('ESC from the EXTRAS menu -> title', await page.evaluate(() => __pf.app.screen === 0));
    // the WEATHER setting seeds the match-up screen's weather (1 PLAYER from the title)
    await R.title(ROW.ONE);
    const wxVs = await page.evaluate(() => ({ s: __pf.app.screen, kind: __pf.teams.ui.kind, w: __pf.teams.ui.weather, t: __pf.teams.ui.time }));
    await R.press('Escape');
    await R.frames(2);
    R.check('the WEATHER setting (SNOW) is the match-up screen\'s starting weather; TIME starts RANDOM',
      wxVs.s === 3 && wxVs.kind === '1p' && wxVs.w === 3 && wxVs.t === 0 && (await page.evaluate(() => __pf.app.screen === 0)), JSON.stringify(wxVs));
    // AUTO-SWITCH reaches createMatch: OFF -> no team.autoSwitch, ON -> the human side's only
    await page.evaluate(() => { __pf.teams.open('1p', 2); __pf.startTeams({ home: 3, away: 9, humans: [true, false] }); });
    await R.frames(2);
    const mOff = await page.evaluate(() => ({ s: __pf.app.screen, a: __pf.match.teams.map((t) => t.autoSwitch) }));
    await page.evaluate(() => __pf.title());
    await R.frames(2);
    await R.title(ROW.EXTRAS);
    await R.extras('settings');
    await R.press('ArrowUp', 8); await R.press('ArrowLeft', 3);  // WEATHER back to RANDOM (UP wraps to CONTROLS, then up to it)
    const wxBack = await R.ex();
    await R.press('ArrowUp', 3); await R.press('ArrowRight');   // AUTO-SWITCH back ON (UP: REPLAYS, SHOOT-OUTS, AUTO-SWITCH)
    const asOn = await R.ex();
    await R.press('Escape'); await R.press('Escape');
    await page.evaluate(() => { __pf.teams.open('1p', 2); __pf.startTeams({ home: 3, away: 9, humans: [true, false] }); });
    await R.frames(2);
    const mOn = await page.evaluate(() => ({ s: __pf.app.screen, a: __pf.match.teams.map((t) => t.autoSwitch) }));
    await page.evaluate(() => { __pf.teams.open('2p', 2); __pf.startTeams({ home: 3, away: 9, humans: [true, true] }); });
    await R.frames(2);
    const m2p = await page.evaluate(() => __pf.match.teams.map((t) => t.autoSwitch));
    await page.evaluate(() => __pf.title());
    await R.frames(2);
    R.check('AUTO-SWITCH reaches the match: OFF -> team.autoSwitch not set; ON -> set for the human side (both in 2P)',
      mOff.s === 1 && mOff.a.join() === 'false,false' && asOn.settings.autoSwitch === true && wxBack.settings.weather === 'random' && mOn.s === 1 && mOn.a.join() === 'true,false' && m2p.join() === 'true,true',
      `off ${mOff.a}, on ${mOn.a}, 2p ${m2p}`);
    // the title's DIFFICULTY row is stored and survives a reload
    await toTitleRow(page, R.press, ROW.DIFF);
    await R.press('ArrowRight');
    const d1 = await page.evaluate(() => __pf.app.diff);
    const rawD = JSON.parse(await R.raw(SETTINGS_KEY));
    await reload();
    const d2 = await page.evaluate(() => ({ diff: __pf.app.diff, set: __pf.settings.difficulty, auto: __pf.settings.autoSwitch }));
    await toTitleRow(page, R.press, ROW.DIFF);
    await R.press('ArrowLeft');
    const d3 = JSON.parse(await R.raw(SETTINGS_KEY));
    await setTitleRow(page, ROW.ONE);
    R.check('title DIFFICULTY (5 levels): a change is saved and survives a reload',
      d1 === 3 && rawD.difficulty === 3 && d2.diff === 3 && d2.set === 3 && d2.auto === true && d3.difficulty === 2,
      `diff ${d1}, saved ${rawD.difficulty}, after reload ${JSON.stringify(d2)}, back ${d3.difficulty}`);
  }

  // ---- 1P club match: commentary, stats, records, rematch ----------------------------------------
  {
    const r0 = await R.records();
    await R.title(ROW.ONE);
    await R.press('Enter', 3);                // pick, pick, kick off from the match-up
    await page.waitForFunction(() => __pf.app.screen === 1, null, { timeout: 5000 }).catch(() => {});
    await R.frames(3);
    const ko = await page.evaluate(() => ({ line: __pf.commentary.line, ticker: __pf.app.ticker, mode: __pf.app.mode, club: !!__pf.app.teamSpec }));
    const gl = await R.goal();
    const p1 = await R.pal('commentary-1p');
    R.check('1P club match: KICK-OFF line at kick-off, then a goal line naming the scorer, drawn',
      ko.mode === '1p' && ko.club && /^KICK-OFF: /.test(ko.line) && ko.ticker && gl.goal && gl.said && gl.active && gl.line.indexOf(gl.name) >= 0 && p1.ticker,
      `'${ko.line}' then '${gl.line}'`);
    await R.press('Escape');
    const pz = await R.pal('pause-no-ticker');
    R.check('commentary hidden while paused', !pz.ticker);
    await R.press('Enter');
    const ok = await R.toResult();
    const res = await R.result();
    const r1 = await R.records();
    const p0 = await R.pal('result-1p');
    await R.press('ArrowRight');
    const pg1 = await R.result();
    const ps = await R.pal('stats-1p');
    R.check('1P: the result is recorded at full time (1 PLAYER played +1, saved), ticker hidden on the result',
      ok && res.recorded && r1.modes['1p'].p === r0.modes['1p'].p + 1 && JSON.parse(await R.raw(RECORDS_KEY)).modes['1p'].p === r1.modes['1p'].p && !p0.ticker,
      `played ${r0.modes['1p'].p} -> ${r1.modes['1p'].p}, score ${res.score.join('-')}`);
    R.check('1P: RIGHT opens the STATS page; possession adds up to 100; player of the match',
      res.page === 0 && pg1.page === 1 && R.statsOk(pg1), `possession ${pg1.pct.join('/')}, potm ${pg1.potm} (${pg1.rating / 10}), passes ${pg1.passOk.join(',')}/${pg1.passes.join(',')}`);
    await R.press('ArrowLeft');
    const back = await R.result();
    await R.press('ArrowRight');
    await R.okReady();
    await R.press('Enter');                   // rematch from the stats page
    await R.frames(2);
    const re = await page.evaluate(() => ({ s: __pf.app.screen, rec: __pf.app.recorded, page: __pf.app.resultPage, half: __pf.match.half, st: __pf.match.state, ready: __pf.stats.ready }));
    R.check('LEFT back to the result; ENTER on the stats page is still REMATCH (fresh stats, page 0)',
      back.page === 0 && re.s === 1 && !re.rec && re.page === 0 && re.half === 1 && re.st !== 5 && !re.ready, JSON.stringify(re));
    // quitting before full time records nothing
    await page.evaluate(() => __pf.step(600));
    await R.press('Escape');
    await R.press('KeyQ');
    await R.frames(3);
    const r2 = await R.records();
    R.check('a match quit from the pause menu before full time is not recorded', same(r1, r2) && (await page.evaluate(() => __pf.app.screen === 0)));
  }

  // ---- 2P mirror match: commentary, toasts, stats ----------------------------------------------
  {
    await page.evaluate(() => { __pf.teams.open('2p', 1); __pf.startTeams({ home: 3, away: 3, humans: [true, true] }); });
    await R.frames(3);
    const gl = await R.goal();
    const pc = await R.pal('commentary-2p');
    await R.toResult();
    const res = await R.result();
    const pt = await R.pal('toast-2p');
    const t1 = await page.evaluate(() => { const m = __pf.match; __pf.step(Math.max(0, Math.ceil((3.8 - m.stateT) * 60))); return Math.floor((m.stateT - 1.6) / 2); });
    await R.pal('toast-2p-second');
    await R.press('ArrowRight');
    const pg = await R.result();
    await R.pal('stats-2p');
    const rec = await R.records();
    R.check('2P (mirror) commentary line drawn', gl.goal && gl.said && pc.ticker, `'${gl.line}'`);
    R.check('2P: DERBY DAY and MIRROR MATCH unlock; ACHIEVEMENT! toasts one after another',
      same(res.toasts, ['ACHIEVEMENT! DERBY DAY', 'ACHIEVEMENT! MIRROR MATCH']) && rec.ach.includes('derby-day') && rec.ach.includes('mirror-match') && t1 === 1 && !pt.ticker,
      `toasts ${JSON.stringify(res.toasts)}`);
    R.check('2P: stats page, possession adds up to 100; 2 PLAYERS recorded', pg.page === 1 && R.statsOk(pg) && rec.modes['2p'].p === 1,
      `possession ${pg.pct.join('/')}, 2P played ${rec.modes['2p'].p}`);
    await R.press('Escape');
    await R.frames(2);
  }

  // ---- co-op club match (phase 3.2): recorded under CO-OP, TEAM PLAYERS -------------------------
  {
    const r0 = await R.records();
    await page.evaluate(() => { __pf.teams.open('coop', 1); __pf.startTeams({ home: 2, away: 7, humans: [2, 0] }); });
    await R.frames(3);
    const st = await page.evaluate(() => ({ mode: __pf.app.mode, h2: __pf.match.teams[0].h2.ctrl === __pf.input.slots[1] }));
    // two idle humans concede a lot: keep the home side 3 up until the whistle
    await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      while (m.state !== ST.FULLTIME && g++ < 40000) { if (m.score[0] < m.score[1] + 3) m.score[0] = m.score[1] + 3; m.skip = true; __pf.step(1); }
    });
    await R.toResult();
    const res = await R.result();
    await R.pal('result-coop');
    const r1 = await R.records();
    R.check('co-op: a win is recorded under CO-OP (not 1 PLAYER) and unlocks TEAM PLAYERS with its toast',
      st.mode === 'coop' && st.h2 && res.recorded && r1.modes.coop.p === r0.modes.coop.p + 1 && r1.modes.coop.w === r0.modes.coop.w + 1 &&
      r1.modes['1p'].p === r0.modes['1p'].p && r1.ach.includes('team-players') && res.toasts.includes('ACHIEVEMENT! TEAM PLAYERS'),
      `co-op ${JSON.stringify(r0.modes.coop)} -> ${JSON.stringify(r1.modes.coop)}, toasts ${JSON.stringify(res.toasts)}`);
    await R.press('Escape');
    await R.frames(2);
  }

  // ---- a plain 1P match (no names): fallback names; then COMMENTARY OFF and STATS PAGE OFF -----------
  {
    await page.evaluate(() => __pf.start('1p', 'hard', { seed: 99 }));
    const gl = await R.goal();
    await R.pal('commentary-plain-1p');
    R.check('a match without player names still gets lines (team + shirt number)', gl.goal && /BLUES NO\. 5/.test(gl.line), `'${gl.line}'`);
    await page.evaluate(() => __pf.title());
    await R.frames(2);
    await R.title(ROW.EXTRAS);
    await R.extras('settings');
    await R.press('ArrowRight');                  // COMMENTARY OFF
    await R.press('ArrowDown'); await R.press('ArrowRight');   // STATS PAGE OFF
    const set = await R.ex();
    await R.press('Escape'); await R.press('Escape');
    await page.evaluate(() => __pf.start('1p', 'normal', { seed: 98 }));
    const gl2 = await R.goal();
    let drawn = 0;
    for (let i = 0; i < 5; i++) { await R.frames(1); if (await page.evaluate(() => __pf.app.ticker)) drawn++; }
    const p = await R.pal('commentary-off');
    R.check('COMMENTARY OFF: no strip after a goal', set.settings.commentary === false && gl2.goal && drawn === 0 && !p.ticker, `drawn on ${drawn} frames`);
    await R.toResult();
    await R.press('ArrowRight');
    const res = await R.result();
    await R.pal('result-stats-off');
    R.check('STATS PAGE OFF: RIGHT on the result does nothing (and the match is still recorded)', set.settings.statsPage === 'off' && res.page === 0 && res.recorded);
    await R.press('Escape');
    await R.frames(2);
    await R.title(ROW.EXTRAS);
    await R.extras('settings');
    await R.press('ArrowLeft');
    await R.press('ArrowDown'); await R.press('ArrowLeft');
    const back = await R.ex();
    await R.press('Escape'); await R.press('Escape');
    R.check('settings back to ON / AUTO', back.settings.commentary === true && back.settings.statsPage === 'auto');
  }

  // ---- FOULS (phase 6.5): the last value row, above CONTROLS; ON by default ---------------------------
  // ON (the default): 1 PLAYER, 2 PLAYERS (versus and co-op) and a club match have fouls on; the title's
  // attract match and a training drill never. The row: its help line; RIGHT -> OFF, saved at once
  // (screenshot); OFF: a 1P friendly and a club match have fouls off (m.fouls null) and the stats
  // page has no FOULS row (with fouls on it has one, its text clear); ENTER -> ON again, saved.
  {
    const where = await page.evaluate(() => {
      const f = () => __pf.match.fouls !== null, r = { def: __pf.settings.fouls, demo: f() };
      __pf.start('1p', 'normal', { seed: 71 }); r.p1 = f();
      __pf.start('2p', 'normal', { seed: 72 }); r.p2 = f();
      __pf.start('coop', 'normal', { seed: 73 }); r.coop = f();
      __pf.teams.open('1p', 2); __pf.startTeams({ home: 3, away: 9, humans: [true, false] }); r.club = f();
      __pf.startTraining(1); r.training = f();
      __pf.title(); r.title = f();
      return r;
    });
    R.check('FOULS ON by default: fouls on in 1 PLAYER, 2 PLAYERS, co-op and a club match; never in the attract match or training',
      where.def === true && !where.demo && where.p1 && where.p2 && where.coop && where.club && !where.training && !where.title, JSON.stringify(where));
    // the stats page of a match with fouls on: the FOULS row, no text over text
    await page.evaluate(() => { __pf.teams.open('1p', 2); __pf.startTeams({ home: 3, away: 9, humans: [true, false] }); });
    await R.frames(2);
    await R.toResult();
    await R.press('ArrowRight');
    const sOn = await page.evaluate(() => { const L = __pf.layout(); return { page: __pf.app.resultPage, items: L.items, w: L.w, h: L.h, fouls: __pf.match.fouls === null ? null : Array.from(__pf.match.fouls) }; });
    await R.pal('stats-fouls-on');
    const tOn = sOn.items.filter((i) => i.k === 't').map((i) => i.s);
    const issOn = layoutIssues(sOn.items, sOn.w, sOn.h);
    R.check('stats page with fouls on: a FOULS row between INTERCEPTIONS and PLAYER OF THE MATCH, every text clear of the others and inside the frame',
      sOn.fouls !== null && sOn.page === 1 && tOn.includes('FOULS') && tOn.indexOf('FOULS') > tOn.indexOf('INTERCEPTIONS') && tOn.indexOf('FOULS') < tOn.indexOf('PLAYER OF THE MATCH') && issOn.length === 0,
      `fouls ${sOn.fouls === null ? 'off' : sOn.fouls.join('-')}; ${issOn.slice(0, 3).join('; ')}`);
    await R.press('Escape');
    await R.frames(2);
    // the row
    await R.title(ROW.EXTRAS);
    await R.extras('settings');
    const ROWS = await page.evaluate(async () => (await import('./src/settings.js')).SETTINGS_SCREEN.map((r) => r.label));
    const fi = ROWS.indexOf('FOULS');
    await R.press('ArrowDown', (fi - (await R.ex()).setSel + ROWS.length) % ROWS.length);
    const f0 = await R.ex();
    await R.press('ArrowRight');
    const f1 = await R.ex();
    const rawF1 = JSON.parse(await R.raw(SETTINGS_KEY));
    const fText = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.pal('settings-fouls-off');
    await R.press('Escape'); await R.press('Escape');
    const off = await page.evaluate(() => {
      const f = () => __pf.match.fouls !== null, r = {};
      __pf.start('1p', 'normal', { seed: 74 }); r.p1 = f();
      __pf.teams.open('1p', 2); __pf.startTeams({ home: 3, away: 9, humans: [true, false] }); r.club = f(); r.pk = __pf.match.pk === null;
      return r;
    });
    await R.frames(2);
    await R.toResult();
    await R.press('ArrowRight');
    const sOff = await page.evaluate(() => ({ page: __pf.app.resultPage, texts: __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s) }));
    await R.pal('stats-fouls-off');
    await R.press('Escape');
    await R.frames(2);
    await R.title(ROW.EXTRAS);
    await R.extras('settings');
    await R.press('ArrowDown', (fi - (await R.ex()).setSel + ROWS.length) % ROWS.length);
    await R.press('Enter');
    const f2 = await R.ex();
    const rawF2 = JSON.parse(await R.raw(SETTINGS_KEY));
    await R.press('Escape'); await R.press('Escape');
    R.check('SETTINGS: FOULS is above SCREEN EFFECTS and CONTROLS, ON by default, RIGHT -> OFF saved at once (help line shown); OFF: a 1P friendly and a club match without fouls, no FOULS row on the stats page; ENTER -> ON saved',
      fi === ROWS.length - 3 && ROWS[ROWS.length - 1] === 'CONTROLS' && f0.setSel === fi && f0.settings.fouls === true && f1.settings.fouls === false && rawF1.fouls === false &&
      /FOULS/.test(fText) && /FREE KICKS AND PENALTIES FOR LATE TACKLES/.test(fText) && !off.p1 && !off.club && off.pk &&
      sOff.page === 1 && !sOff.texts.includes('FOULS') && sOff.texts.includes('INTERCEPTIONS') && f2.settings.fouls === true && rawF2.fouls === true,
      `row ${fi} of ${ROWS.length}; ${JSON.stringify(rawF1)} -> ${JSON.stringify(rawF2)}; off ${JSON.stringify(off)}`);
  }

  // ---- career: manager and pro ---------------------------------------------------------------------
  {
    const r0 = await R.records();
    const started = await R.careerMatch(cs.manager, reload);
    const asMgr = await page.evaluate(() => __pf.match.teams.map((t) => t.autoSwitch).join() + '/' + __pf.app.side);
    const mgrFouls = await page.evaluate(() => __pf.match.fouls !== null);
    const gl = await R.goal();
    const pc = await R.pal('commentary-career-manager');
    await R.toResult();
    const res = await R.result();
    const pt = await R.pal('result-career-manager');
    await R.press('ArrowRight');
    const pg = await R.result();
    await R.pal('stats-career-manager');
    const r1 = await R.records();
    R.check('career manager: commentary line drawn; a played career match has fouls on (FOULS ON)', started && gl.goal && pc.ticker && mgrFouls, `'${gl.line}', fouls ${mgrFouls}`);
    R.check('career manager: recorded at full time (CAREER played +1), CAREER DEBUT toast, stats page',
      res.recorded && r1.modes.career.p === r0.modes.career.p + 1 && res.toasts.includes('ACHIEVEMENT! CAREER DEBUT') && pg.page === 1 && R.statsOk(pg) && !pt.ticker,
      `career played ${r0.modes.career.p} -> ${r1.modes.career.p}, toasts ${JSON.stringify(res.toasts)}, possession ${pg.pct.join('/')}`);
    await R.okReady();
    await R.press('Enter');
    const rep = await R.waitScreen('report');
    R.check('career: ENTER on the stats page goes on to the report as before', rep);

    const started2 = await R.careerMatch(cs.pro, reload);
    const gl2 = await R.goal();
    const pc2 = await R.pal('commentary-career-pro');
    const lock = await page.evaluate(() => __pf.match.teams[__pf.app.side].lock);
    const asPro = await page.evaluate(() => __pf.match.teams.map((t) => t.autoSwitch).join());
    await page.evaluate(() => __pf.step(200));
    await R.press('Escape');
    await R.press('ArrowUp');                     // wraps to SIM TO FULL TIME (RESUME, TACTIC / SUBS, SIM)
    await R.press('Enter');                       // SIM TO FULL TIME
    const rep2 = await R.waitScreen('report');
    const r2 = await R.records();
    R.check('career pro: commentary line drawn (lock mode)', started2 && lock >= 1 && gl2.goal && pc2.ticker, `'${gl2.line}'`);
    R.check('career AUTO-SWITCH: the manager\'s side gets it (setting ON); never in the pro\'s lock mode',
      (asMgr === 'true,false/0' || asMgr === 'false,true/1') && asPro === 'false,false', `manager ${asMgr}, pro ${asPro}`);
    R.check('career: a match simmed to full time from the pause menu is recorded', rep2 && r2.modes.career.p === r1.modes.career.p + 1,
      `career played ${r1.modes.career.p} -> ${r2.modes.career.p}`);
  }

  // ---- career season review: LEAGUE CHAMPIONS / CUP WINNERS ---------------------------------------
  {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, cs.champs]);
    const save0 = await R.raw(SAVE_KEY);
    await reload();
    await R.title(ROW.CAREER);
    await R.waitScreen('root');
    await R.press('Enter');
    const rv = await R.waitScreen('review');
    await R.frames(3);
    const rec = await R.records();
    const save1 = await R.raw(SAVE_KEY);
    R.check('career review with the league and cup won unlocks LEAGUE CHAMPIONS and CUP WINNERS (career save untouched)',
      cs.champsWon && rv && rec.ach.includes('league-champions') && rec.ach.includes('cup-winners') && save0 === save1, `unlocked ${rec.ach.join(',')}`);
    await R.pal('career-review');
  }

  // ---- persistence, the filled screens ------------------------------------------------------------------
  {
    const before = await R.records();
    const set0 = await page.evaluate(() => JSON.parse(JSON.stringify(__pf.settings)));
    await reload();
    const after = await R.records();
    const set1 = await page.evaluate(() => JSON.parse(JSON.stringify(__pf.settings)));
    R.check('records and settings persist across a reload', same(before, after) && same(set0, set1) && after.modes['1p'].p >= 2,
      `1P ${after.modes['1p'].p}, 2P ${after.modes['2p'].p}, career ${after.modes.career.p}, ${after.ach.length} achievements, ${after.scorers.length} scorers`);
    await R.title(ROW.EXTRAS);
    await R.extras('records');
    const recText = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    const so = after.shootouts || {};
    R.check('RECORDS: the BESTS box has a SHOOT-OUTS row (WON w OF p)', /SHOOT-OUTS/.test(recText) && recText.includes(`WON ${so.w} OF ${so.p}`),
      `shootouts ${JSON.stringify(so)}`);
    const cp = after.modes.coop;
    R.check('RECORDS: a CO-OP row between 1 PLAYER and CAREER (played and won counted)',
      /1 PLAYER\|.*CO-OP\|.*CAREER\|.*2 PLAYERS/.test(recText) && cp.p >= 1 && cp.w >= 1, `co-op ${JSON.stringify(cp)}`);
    await R.pal('records-filled');
    await R.press('Escape');
    await R.extras('achievements');
    await R.press('ArrowDown', 15);
    await R.pal('achievements-some');
    await R.press('Escape'); await R.press('Escape');
  }

  // ---- corrupt saves -> defaults, no errors ---------------------------------------------------------
  {
    const badR = '{"v":1,"modes":{"1p":', badS = '{"v":1,"commentary":"maybe"}';
    await page.evaluate(([a, b, c, d]) => { localStorage.setItem(a, b); localStorage.setItem(c, d); }, [RECORDS_KEY, badR, SETTINGS_KEY, badS]);
    await reload();
    const rec = await R.records();
    const set = await page.evaluate(() => JSON.parse(JSON.stringify(__pf.settings)));
    await R.title(ROW.EXTRAS);
    await R.extras('records');
    await R.pal('records-corrupt-defaults');
    await R.press('Escape');
    await R.extras('settings');
    const ex = await R.ex();
    await R.pal('settings-corrupt-defaults');
    const raws = [await R.raw(RECORDS_KEY), await R.raw(SETTINGS_KEY)];
    R.check('corrupt records / settings load as the defaults (left untouched until a change)',
      same(rec, defaultRecords()) && same(set, defaultSettings()) && same(ex.settings, defaultSettings()) && raws[0] === badR && raws[1] === badS);
    await R.press('Escape'); await R.press('Escape');
  }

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
  const cs = careerStates();
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  for (const run of RUNS) await runSuite(browser, run, cs);
} catch (e) {
  failed++;
  console.error('playtest_extras crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
