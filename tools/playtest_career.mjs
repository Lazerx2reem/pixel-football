// Headless career-mode playtest (spec v2 section 8): serves the folder with
// `python3 -m http.server`, drives the career UI in Chromium via Playwright and checks the
// integration of section 7. The whole suite runs twice: with the generated players
// (?debug=1) and with the code-drawn ones (?debug=1&procedural).
//
//   node tools/playtest_career.mjs [outDir]       (default .playtest/career)
//
// Everything about simulated time happens inside one page.evaluate with __pf.input.down /
// latch and __pf.step(n); keyboard presses (with short waits) are only used for menus.
// Late screens (season review with offers, career summary) are built in Node with
// src/career/flow.js, injected through localStorage and loaded with CONTINUE.

import { chromium } from 'playwright';
import { frameRecord, frameSummary, layoutIssues } from './frame_check.mjs';
import { ROW, toTitleRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as F from '../src/career/flow.js';
import * as STORY from '../src/career/story.js';
import { SCENE } from '../src/career/story_defs.js';
import { encode, SAVE_KEY, UNSEEN_KEY } from '../src/career/save.js';
import { FIRST_NAMES } from '../src/career/data.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/career'));
const PORT = 8139;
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
const clone = (x) => JSON.parse(JSON.stringify(x));

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${BASE}`); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

// First differing path between two JSON values (for failure details).
function firstDiff(a, b, path = '$') {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) {
    return `${path}: ${String(JSON.stringify(a)).slice(0, 70)} vs ${String(JSON.stringify(b)).slice(0, 70)}`;
  }
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of keys) { const d = firstDiff(a[k], b[k], `${path}.${k}`); if (d) return d; }
  return `${path}: same content, different key order`;
}

// ---- late states, built in Node ----------------------------------------------------------
// pro season-1 review with transfer offers; manager season-5 review; manager career 'done'.
function buildLateStates() {
  const t0 = Date.now();
  let proReview = null;
  for (let k = 0; k < 6 && !proReview; k++) {
    const s = F.newCareer({ seed: 4242 + k * 101, mode: 'player', difficulty: 1, club: 7,
      pro: { first: FIRST_NAMES[0], name: 'TESTER', pos: 2, look: 3 } });
    while (s.phase === 'season') F.playRound(s, null);
    if (s.offers.length > 0) proReview = s;
  }
  const m = F.newCareer({ seed: 777001, mode: 'manager', difficulty: 1, club: 3 });
  let mgrReview5 = null;
  for (let g = 0; g < 200 && m.phase !== 'done'; g++) {
    if (m.phase === 'season') F.playRound(m, null);
    else if (m.season === 5) { mgrReview5 = clone(m); F.nextSeason(m, -1); }
    else F.nextSeason(m, -1);
  }
  // manager mid-season (round 12) with auto-rotate off: tired starters, a full stats page
  let mgrMid = null;
  for (let k = 0; k < 6 && !mgrMid; k++) {
    const s = F.newCareer({ seed: 515151 + k * 37, mode: 'manager', difficulty: 1, club: 1 });
    F.setAutoRotate(s, 0);
    while (s.phase === 'season' && s.round < 12) F.playRound(s, null);
    if (s.phase === 'season' && F.tiredStarters(s) > 0) mgrMid = s;
  }
  // manager at the first cup round (QF, round 4): a played cup tie (shoot-out checks)
  const cupTie = F.newCareer({ seed: 616161, mode: 'manager', difficulty: 1, club: 2 });
  while (cupTie.round < 4) F.playRound(cupTie, null);
  // Phase 4: a manager mid-season with an injured starter, an injured and a suspended bench
  // player (squad tags, the refused swap, the match cover, the academy upgrade)
  const mgrInj = F.newCareer({ seed: 828282, mode: 'manager', difficulty: 1, club: 4 });
  F.closeWindow(mgrInj);
  for (let i = 0; i < 3; i++) F.playRound(mgrInj, null);
  {
    const c = mgrInj.clubs[4], P = mgrInj.players;
    for (const pid of c.squad) { P[pid].inj = 0; P[pid].ban = 0; P[pid].fit = 100; }
    const bench = c.squad.filter((pid) => c.lineup.indexOf(pid) < 0 && P[pid].pos !== 0);
    P[c.lineup[3]].inj = 2; P[bench[0]].inj = 3; P[bench[1]].ban = 1;
    const add = Math.max(0, 400 - c.budget);
    c.budget += add; mgrInj.ledger.start += add;
  }
  // a manager season-1 review with three contracts to renew and three prospects
  let mgrReview1 = null;
  for (let k = 0; k < 6 && !mgrReview1; k++) {
    const s = F.newCareer({ seed: 838383 + k, mode: 'manager', difficulty: 1, club: 5 });
    for (const pid of s.clubs[5].squad.slice(1, 4)) s.players[pid].con = 1;
    while (s.phase === 'season') F.playRound(s, null);
    if (s.review.renewals.length === 3 && s.academy.prospects.length === 3 && s.clubs[5].squad.length === 8 &&
      s.review.renewals.every((x) => x.fee <= s.clubs[5].budget / 3)) mgrReview1 = s;
  }
  // a pro whose next match is the first against his rival's club since the rivalry began (THE
  // RIVAL plays before it; the bus ride is taken as had: these rounds were simulated)
  let proRival = null;
  for (let k = 0; k < 3 && !proRival; k++) {
    const s = F.newCareer({ seed: 909090 + k * 13, mode: 'player', difficulty: 1, club: 7,
      pro: { first: FIRST_NAMES[1], name: 'RIVALSON', pos: 2, look: 2 } });
    s.story.seen[SCENE.BUS] = 1;
    for (let i = 0; i < 16 && s.phase === 'season' && !proRival; i++) {
      const b = STORY.preMatch(s);
      if (b && b.id === SCENE.RIVAL) proRival = s; else F.playRound(s, null);
    }
  }
  return { proReview, mgrReview5, mgrMid, mgrDone: m.phase === 'done' ? m : null, cupTie, mgrInj, mgrReview1, proRival, ms: Date.now() - t0 };
}

// ---- page helpers ----------------------------------------------------------------------
function makeRun(page, tag) {
  const R = { page, tag, shot: 0, pals: [], screens: new Set() };
  const name = (s) => `[${tag}] ${s}`;
  R.check = (s, ok, d) => check(name(s), ok, d);

  // Each press is seen on its own frame: wait for two game frames after it (on a loaded
  // machine two presses inside one slow frame would count as one).
  R.press = async (key, n = 1, ms = 70) => {
    for (let i = 0; i < n; i++) {
      const f0 = await page.evaluate(() => (window.__pf ? __pf.app.frames : -1)).catch(() => -1);
      await page.keyboard.press(key);
      if (f0 >= 0) await page.waitForFunction((f) => !window.__pf || __pf.app.frames >= f + 2, f0, { timeout: 5000 }).catch(() => {});
      await sleep(ms);
    }
  };
  // The story's scenes and front pages (docs/specs/career-story.md) are shown only in the block
  // that turns them on (R.beats(true)): every other block walks the menus without them, with the
  // story itself (the phone, state.story) left on. A page load puts the choice back.
  R.beatsOn = false;
  R.beats = async (on) => {
    R.beatsOn = on;
    await page.evaluate((on) => {
      const u = __pf.career.ui;
      if (!window.__storyReal) window.__storyReal = u.S;
      u.S = on ? window.__storyReal : Object.assign({}, window.__storyReal, { nextBeat: () => null, preMatch: () => null });
    }, on);
  };
  R.boot = async () => {
    await page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 15000 });
    await R.beats(R.beatsOn);
  };
  // Scenes and front pages on the way to a screen: each is checked (palette, layout) a moment in
  // and left with OK. Returns whether the screen was reached; R.beatsSeen lists what was shown.
  R.beatsSeen = [];
  // The awards night: every part is checked a moment in and left with OK (the opening, the
  // nominees and the envelope would also end by themselves); a speech that is owed is given, the
  // first of the three. R.nightSeen lists the parts shown ('noms0', 'win0', ...), R.nightCats how
  // many awards the night had.
  R.nightSeen = [];
  R.nightCats = 0;
  R.passNight = async () => {
    const where = () => page.evaluate(() => {
      const n = __pf.career.ui.nt;
      return __pf.app.screen === 2 && __pf.career.screen === 'night' && n ? { at: n.part + (n.cat >= 0 ? n.cat : ''), cats: n.view.cats.length } : null;
    });
    for (let i = 0; i < 24; i++) {
      const a = await where();
      if (!a) break;
      R.nightCats = a.cats;
      await sleep(650);                                  // past the moment a part cannot be left
      const b = await where();
      if (!b || b.at !== a.at) continue;                 // (it ended by itself meanwhile)
      await R.pal('night-' + a.at);
      R.nightSeen.push(a.at);
      await R.press('Enter', 1, 150);
    }
  };
  R.passBeats = async (want) => {
    for (let i = 0; i < 8; i++) {
      await page.waitForFunction((w) => __pf.app.screen === 1 || (__pf.app.screen === 2 && !__pf.career.ui.pending && ['scene', 'page', 'night', w].includes(__pf.career.screen)),
        want, { timeout: 8000 }).catch(() => {});
      const b = await page.evaluate(() => {
        const u = __pf.career.ui, s = __pf.app.screen === 2 ? __pf.career.screen : '';
        return s === 'scene' && u.sc ? 'scene-' + u.sc.id : s === 'page' && u.pg ? 'page-' + u.pg.page.k : s === 'night' && u.nt ? 'night' : '';
      });
      if (!b) break;
      if (b === 'night') { await R.passNight(); R.beatsSeen.push(b); continue; }
      await sleep(900);                                  // past the moment a beat cannot be left
      await R.pal(b);
      R.beatsSeen.push(b);
      await R.press('Enter', 1, 150);
    }
    return want === 'match' ? page.evaluate(() => __pf.app.screen === 1) : R.waitScreen(want);
  };
  R.screen = () => page.evaluate(() => ({ app: __pf.app.screen, career: __pf.career.screen, paused: __pf.app.paused, mode: __pf.app.mode }));
  R.waitScreen = async (s, timeout = 8000) => {
    try {
      await page.waitForFunction((x) => __pf.app.screen === 2 && __pf.career.screen === x && !__pf.career.ui.pending, s, { timeout });
      return true;
    } catch (e) { return false; }
  };
  // OK is ignored for 0.5 s after entering the report, the hub from a report, or the pre-match.
  R.waitGuard = async () => {
    await page.waitForFunction(() => {
      const u = __pf.career.ui;
      return u.screen !== u.guardScreen || performance.now() / 1000 >= u.guardUntil + 0.05;
    }, null, { timeout: 3000 });
  };
  // Palette-exact check of what is on screen now (+ screenshot).
  // (the frame presented now: 400x225 on the career screens, 320x180 on the title and in a
  // match; plus the menu layout check, tools/frame_check.mjs)
  R.pal = async (label) => {
    const r = await frameRecord(page, label);
    r.screen = await page.evaluate(() => (__pf.app.screen === 2 ? __pf.career.screen : __pf.app.screen === 1 ? 'match' : 'title'));
    R.pals.push(r);
    R.screens.add(label);
    await page.screenshot({ path: resolve(OUT, `${tag}-${String(R.shot++).padStart(2, '0')}-${label}.png`) });
    return r;
  };
  // Boot hashes: atlas canvas pixels, KIT arrays, a 600-tick 1-player run (idle pad).
  R.hashes = () => page.evaluate(() => {
    const fnv = (u8, h = 0x811c9dc5) => { for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619); } return h >>> 0; };
    const c = __pf.atlasCanvas;
    const atlas = fnv(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
    const K = __pf.KIT, kit = {};
    for (const k of Object.keys(K).sort()) if (ArrayBuffer.isView(K[k])) kit[k] = Array.from(K[k]);
    const inp = __pf.input;
    inp.down.fill(0); inp.latch.fill(0);
    __pf.start('1p', 'normal', { seed: 4711 });
    __pf.step(600);
    const m = __pf.match, v = [];
    for (const t of m.teams) for (const p of t.players) v.push(p.x, p.y, p.vx, p.vy, p.state);
    const b = m.ball;
    v.push(b.x, b.y, b.z, b.vx, b.vy, b.vz, m.score[0], m.score[1], m.state, m.time, m.teams[0].selected);
    const sim = fnv(new Uint8Array(new Float64Array(v).buffer));
    const fine = v.every(Number.isFinite);
    __pf.title();
    return { atlas, kit: JSON.stringify(kit), sim, fine };
  });
  // Title -> CAREER -> root.
  R.toCareer = async () => {
    const m3 = await toTitleRow(page, R.press, ROW.CAREER);
    await R.press('Enter');
    const ok = await R.waitScreen('root');
    return m3 === ROW.CAREER && ok;
  };
  R.rootIds = () => page.evaluate(() => __pf.career.ui.rootItems.map((x) => x.id));
  // Hub: move the cursor to an entry and press Enter.
  R.hubGo = async (id) => {
    await R.waitGuard();
    const h = await page.evaluate(() => ({ items: __pf.career.ui.hubItems.map((x) => x.id), sel: __pf.career.ui.sel.hub }));
    const t = h.items.indexOf(id);
    if (t < 0) throw new Error(`hub has no ${id}: ${h.items.join(',')}`);
    await R.press('ArrowDown', (t - h.sel + h.items.length) % h.items.length);
    const sel = await page.evaluate(() => __pf.career.ui.sel.hub);
    if (sel !== t) throw new Error(`hub cursor at ${sel}, wanted ${t} (${id})`);
    await R.press('Enter');
  };
  R.stateJson = () => page.evaluate(() => JSON.stringify(__pf.career.state));
  R.saved = () => page.evaluate((k) => { const s = localStorage.getItem(k); return s === null ? null : JSON.parse(s); }, SAVE_KEY);
  // Report (1 or 2 pages) -> hub (or review / summary).
  R.reportToHub = async (palLabel) => {
    await R.waitGuard();
    if (palLabel) await R.pal(palLabel + '-p1');
    const pages = await page.evaluate(() => (__pf.career.state.report.fixture ? 2 : 1));
    for (let i = 0; i < pages; i++) {
      await R.press('Enter', 1, 120);
      if (palLabel && i === 0 && pages === 2) await R.pal(palLabel + '-p2');
    }
    return R.beatsOn ? R.passBeats('hub') : R.waitScreen('hub');
  };
  // Match-start checks + kits painted with the club colours.
  R.matchStarted = () => page.evaluate(async (key) => {
    const { PAL_U8 } = await import('./src/palette.js');
    const u = __pf.career.ui, sp = u.liveSpec, app = __pf.app, m = __pf.match;
    if (!sp) return { ok: false, why: 'no liveSpec' };
    const side = app.side, t = m.teams[side], o = m.teams[1 - side];
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    // painted sheets: home outfield (1), home keeper (0), away outfield (6), away keeper (5)
    const ctx = __pf.atlasCanvas.getContext('2d'), K = __pf.KIT;
    const sheets = [1, 0, 6, 5].map((i) => {
      const c = K.cell[i], d = ctx.getImageData(K.x[i], K.y[i], 12 * c, 3 * c).data;
      const s = sp.kits[i].shirt, rr = PAL_U8[s * 3], gg = PAL_U8[s * 3 + 1], bb = PAL_U8[s * 3 + 2];
      let n = 0;
      for (let j = 0; j < d.length; j += 4) if (d[j + 3] === 255 && d[j] === rr && d[j + 1] === gg && d[j + 2] === bb) n++;
      return n;
    });
    return {
      side, human: sp.human, home: sp.home, away: sp.away, lock: sp.lock.slice(), pids: sp.pids.slice(),
      appScreen: app.screen, mode: app.mode, cscreen: __pf.career.screen, matchMode: m.mode,
      ctrlOk: t.ctrl === __pf.slot && o.ctrl === null, twoPlayer: __pf.input.twoPlayer,
      keepFocus: __pf.scene.keepFocus, teamLock: t.lock, oppLock: o.lock, feel: m.feel,
      live: saved && saved.live, stateLive: __pf.career.state.live, round: __pf.career.state.round, sheets,
    };
  }, SAVE_KEY);
  // Run to match over (full time, and a cup tie's shoot-out if level) and past the result
  // delay; return the score.
  R.runToResult = () => page.evaluate(() => {
    const { ST } = __pf; const inp = __pf.input; inp.down.fill(0); inp.latch.fill(0);
    let g = 0;
    while ((__pf.match.state !== ST.FULLTIME || __pf.match.pensDue) && g++ < 80000) { if (__pf.match.state === ST.HALFTIME) __pf.match.skip = true; __pf.step(1); }
    __pf.step(120);
    return { ft: __pf.match.state === ST.FULLTIME, stateT: __pf.match.stateT, score: Array.from(__pf.match.score) };
  });
  return R;
}

// ---- the suite (one URL variant) ------------------------------------------------------
async function runSuite(browser, run, late) {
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

  // ---- boot, clean storage ---------------------------------------------------------------
  await page.goto(URL);
  await R.boot();
  await page.evaluate(() => localStorage.clear());
  await reload();
  const ls0 = await page.evaluate(() => localStorage.length);
  R.check('boots to title, boot writes nothing to localStorage', (await page.evaluate(() => __pf.app.screen === 0 && __pf.match.mode === 'demo')) && ls0 === 0,
    `localStorage entries after boot: ${ls0}; external art ${await page.evaluate(() => __pf.app.externalArt)}`);
  const boot = await R.hashes();
  R.check('boot hashes recorded (atlas, KIT, 600-tick 1p run)', boot.fine, `atlas ${boot.atlas.toString(16)}, sim ${boot.sim.toString(16)}`);
  const sameAsBoot = (h) => h.atlas === boot.atlas && h.kit === boot.kit && h.sim === boot.sim;
  const hashDetail = (h) => `atlas ${h.atlas === boot.atlas ? 'same' : 'DIFFERENT'}, KIT ${h.kit === boot.kit ? 'same' : 'DIFFERENT'}, 600-tick 1p run ${h.sim === boot.sim ? 'same' : 'DIFFERENT'}`;

  // ---- title -> CAREER -> new manager career through the menus -----------------------------
  await R.pal('title');
  const inCareer = await R.toCareer();
  const root0 = await R.rootIds();
  const ls1 = await page.evaluate(() => localStorage.length);
  R.check('title -> CAREER opens the root (no save: NEW CAREER, BACK; nothing written)',
    inCareer && root0.join() === 'new,back' && ls1 === 0, `root ${root0.join(',')}, storage entries ${ls1}`);
  await R.pal('root');
  await R.press('Enter');
  let wizOk = await R.waitScreen('wiz-type');
  await R.pal('wiz-type');
  await R.press('Enter'); wizOk = wizOk && await R.waitScreen('wiz-diff');
  await R.pal('wiz-diff');
  await R.press('Enter'); wizOk = wizOk && await R.waitScreen('wiz-club');
  await R.press('ArrowDown', 2);                      // club 2
  await R.pal('wiz-club');
  await R.press('Enter'); wizOk = wizOk && await R.waitScreen('wiz-confirm');
  await R.pal('wiz-confirm');
  await R.press('Enter'); wizOk = wizOk && await R.waitScreen('hub');
  const st0 = JSON.parse(await R.stateJson());
  const sv0 = await R.saved();
  R.check('wizard -> new manager career -> hub (autosaved)',
    wizOk && st0.mode === 'manager' && st0.userClub === 2 && st0.season === 1 && st0.round === 0 && st0.phase === 'season' && st0.window === 1 && sv0 !== null && JSON.stringify(sv0) === JSON.stringify(st0),
    `mode ${st0.mode}, club ${st0.userClub}, season ${st0.season}, round ${st0.round}, window ${st0.window}, saved ${sv0 !== null}`);
  await R.pal('hub');

  // Node vs browser: same seed and choices -> identical state.
  const node = F.newCareer({ seed: st0.seed, mode: 'manager', difficulty: st0.difficulty, club: st0.userClub });
  const nd0 = firstDiff(node, st0);
  R.check('Node vs browser: newCareer gives identical state JSON', nd0 === null, `seed ${st0.seed}${nd0 ? '; first difference ' + nd0 : ''}`);

  // ---- every hub screen ----------------------------------------------------------------
  let swapped = null, rotateWas = -1;            // squad actions, mirrored on the Node state
  {
    const seen = [];
    const visit = async (id, screen, extra) => {
      await R.hubGo(id);
      const ok = await R.waitScreen(screen);
      seen.push(`${screen}${ok ? '' : '(MISSING)'}`);
      await R.pal(screen);
      if (extra) await extra();
      await R.press('Escape');
      return ok && await R.waitScreen('hub');
    };
    let ok = true;
    ok = await visit('squad', 'squad', async () => {
      await R.press('ArrowRight');
      const c = await R.waitScreen('card'); seen.push(`card${c ? '' : '(MISSING)'}`); ok = ok && c;
      await R.pal('card');
      await R.press('Escape'); ok = ok && await R.waitScreen('squad');
      // Keeper <-> defender: asked first (NO selected); YES swaps and warns in salmon.
      const sq = () => page.evaluate(async () => {
        const { C } = await import('./src/palette.js');
        const u = __pf.career.ui, s = __pf.career.state;
        return { sel: u.sel.squad, mark: u.mark, lineup: s.clubs[s.userClub].lineup.slice(), confirm: u.confirm ? { sel: u.confirm.sel, l0: u.confirm.lines[0] } : null,
          msg: u.msg, salmon: u.msgTint === C.SALMON, rows: u.squadRows.map((r) => r.kind), rotate: s.autoRotate };
      });
      const q0 = await sq();
      await R.press('ArrowUp', q0.sel);                 // row 0: the keeper
      await R.press('Enter'); await R.press('ArrowDown'); await R.press('Enter');
      const q1 = await sq();
      await R.pal('squad-gk-confirm');
      await R.press('Enter');                            // NO
      const q2 = await sq();
      await R.press('Enter'); await R.press('ArrowUp'); await R.press('Enter');   // mark the DF, onto the GK
      const q3 = await sq();
      await R.press('ArrowRight'); await R.press('Enter');                        // YES
      const q4 = await sq();
      await R.pal('squad-out-of-position');
      swapped = [q0.lineup[1], q0.lineup[0]];
      // AUTO-ROTATE row: OFF then ON again; AUTO-PICK restores the best five.
      const ri = q4.rows.indexOf('rotate'), ai = q4.rows.indexOf('auto');
      await R.press('ArrowDown', ri - q4.sel);
      await R.press('ArrowRight');
      const q5 = await sq();
      await R.pal('squad-rotate-off');
      await R.press('ArrowRight');
      const q6 = await sq();
      await R.press('ArrowDown', ai - ri); await R.press('Enter');
      const q7 = await sq();
      const goal = /^PLAY .* IN GOAL \(OVR \d+\)\?$/;
      R.check('squad: keeper swap asks "PLAY X IN GOAL (OVR n)?" with NO selected; NO keeps, YES swaps with a salmon OUT OF POSITION message',
        q1.confirm && q1.confirm.sel === 0 && goal.test(q1.confirm.l0) && !q2.confirm && q2.lineup.join() === q0.lineup.join() &&
        q3.confirm && goal.test(q3.confirm.l0) && q4.lineup[0] === q0.lineup[1] && q4.lineup[1] === q0.lineup[0] && /OUT OF POSITION/.test(q4.msg) && q4.salmon,
        `ask '${q1.confirm && q1.confirm.l0}' sel ${q1.confirm && q1.confirm.sel}; after NO ${q2.lineup.join()}; after YES ${q4.lineup.join()} '${q4.msg}'`);
      R.check('squad: AUTO-ROTATE row toggles state.autoRotate; AUTO-PICK picks the best five', ri > 0 && q5.rotate === 1 - q4.rotate && q6.rotate === q4.rotate && /BEST FIVE/.test(q7.msg),
        `rows ${q4.rows.slice(-3).join(',')}, autoRotate ${q4.rotate} -> ${q5.rotate} -> ${q6.rotate}, then '${q7.msg}'`);
      rotateWas = q4.rotate;
    }) && ok;
    ok = await visit('table', 'table') && ok;
    ok = await visit('fixtures', 'fixtures') && ok;
    ok = await visit('cup', 'cup') && ok;
    ok = await visit('stats', 'stats') && ok;
    ok = await visit('transfers', 'transfers', async () => {
      for (let i = 1; i < 7; i++) { await R.press('ArrowRight'); await R.pal(`transfers-tab${i}`); }
      // back to ALL; DOWN into the list; RIGHT opens the card, Esc returns to the same row;
      // LEFT goes back up to the tab bar.
      await R.press('ArrowRight');
      const t0 = await page.evaluate(() => ({ tab: __pf.career.ui.tab, sel: __pf.career.ui.tSel }));
      await R.press('ArrowDown', 3);
      const t1 = await page.evaluate(() => ({ sel: __pf.career.ui.tSel, pid: __pf.career.ui.tList[__pf.career.ui.tSel] }));
      await R.pal('transfers-row');
      await R.press('ArrowRight');
      const card = await R.waitScreen('card');
      const cardPid = await page.evaluate(() => __pf.career.ui.cardPid);
      await R.pal('transfers-card');
      await R.press('Escape');
      const back = await R.waitScreen('transfers');
      const t2 = await page.evaluate(() => __pf.career.ui.tSel);
      // the dimmed rows: every row whose check fails is drawn dim and ENTER on it only says why
      const dim = await page.evaluate(async () => {
        const { transferCheck, TABS } = await import('./src/career/screens.js');
        const u = __pf.career.ui, s = __pf.career.state;
        const i = u.tList.findIndex((it) => !transferCheck(s, TABS[u.tab], it).ok);
        return { i, why: i >= 0 ? transferCheck(s, TABS[u.tab], u.tList[i]).why : '' };
      });
      let dimOk = true, dimMsg = 'no refused row on this tab';
      if (dim.i >= 0) {
        const cur = await page.evaluate(() => __pf.career.ui.tSel);
        const n = await page.evaluate(() => __pf.career.ui.tList.length);
        // one press at a time, waiting for the cursor to move (two presses inside one slow
        // frame count once)
        for (let g = 0, at = cur; at !== dim.i && g < n + 2; g++) {
          await page.keyboard.press('ArrowDown');
          await page.waitForFunction((a) => __pf.career.ui.tSel !== a, at, { timeout: 2000 }).catch(() => {});
          at = await page.evaluate(() => __pf.career.ui.tSel);
        }
        await R.pal('transfers-refused');
        await R.press('Enter');
        const r = await page.evaluate(() => ({ c: !!__pf.career.ui.confirm, msg: __pf.career.ui.msg, sel: __pf.career.ui.tSel }));
        dimOk = !r.c && r.msg === dim.why && r.sel === dim.i;
        dimMsg = `row ${dim.i}: '${r.msg}' (why '${dim.why}'), confirm ${r.c}`;
      }
      await R.press('ArrowLeft');
      const t3 = await page.evaluate(() => __pf.career.ui.tSel);
      R.check('transfers: tab bar first (LEFT/RIGHT tabs), DOWN to rows, RIGHT = card and back, refused rows say why, LEFT = tab bar',
        t0.tab === 0 && t0.sel === -1 && t1.sel === 2 && card && cardPid === t1.pid && back && t2 === 2 && dimOk && t3 === -1,
        `tab ${t0.tab} sel ${t0.sel} -> ${t1.sel}, card ${cardPid === t1.pid}, back on row ${t2}; ${dimMsg}; LEFT -> ${t3}`);
    }) && ok;
    R.check('hub -> squad, card, table, fixtures, cup, stats, transfers (all tabs) and back', ok, seen.join(' '));
  }
  if (swapped) { F.swapLineup(node, swapped[0], swapped[1]); F.setAutoRotate(node, 1 - rotateWas); F.setAutoRotate(node, rotateWas); F.pickBest(node); }

  // ---- QUICK SIM (confirm: NO default) + Node equality after one QUICK SIM ------------------
  {
    await R.hubGo('sim');
    await sleep(80);
    const c1 = await page.evaluate(() => { const c = __pf.career.ui.confirm; return c ? c.sel : -1; });
    await R.pal('confirm-quicksim');
    await R.press('Enter');                             // NO is selected: nothing happens
    const afterNo = await page.evaluate(() => ({ c: !!__pf.career.ui.confirm, round: __pf.career.state.round }));
    await R.hubGo('sim');
    await R.press('ArrowDown');
    await R.press('Enter');
    const rep = await R.waitScreen('report');
    const s1 = JSON.parse(await R.stateJson());
    R.check('QUICK SIM: confirm opens on NO, YES plays the round -> report, round +1',
      c1 === 0 && !afterNo.c && afterNo.round === 0 && rep && s1.round === 1 && s1.report && s1.report.fixture && s1.report.fixture.played === 0,
      `confirm sel ${c1}, after NO round ${afterNo.round}, report ${rep}, round ${s1.round}`);
    F.playRound(node, null);
    const nd1 = firstDiff(node, s1);
    R.check('Node vs browser: identical state JSON after one QUICK SIM', nd1 === null, nd1 ? 'first difference ' + nd1 : `${JSON.stringify(s1).length} chars equal`);
    R.check('report -> hub', await R.reportToHub('report-sim'));
  }

  // ---- played fixtures: one home, one away -----------------------------------------------
  const playFixture = async (label, opts = {}) => {
    await R.hubGo('play');
    const pm = await R.waitScreen('prematch');
    await R.pal(`prematch-${label}`);
    await R.waitGuard();
    await R.press('Enter', 1, 150);
    if (R.beatsOn) await R.passBeats('match');           // (THE BUS, THE TUNNEL)
    await page.waitForFunction(() => __pf.app.screen === 1, null, { timeout: 5000 }).catch(() => {});
    const s = await R.matchStarted();
    return { pm, s };
  };
  const sideOfRound = () => page.evaluate(async () => {
    const F = await import('./src/career/flow.js');
    const sp = F.matchSpec(__pf.career.state);
    return sp ? sp.human : -1;
  });
  const covered = [false, false];
  let fixtures = 0;
  for (let guard = 0; guard < 6 && !(covered[0] && covered[1]); guard++) {
    const side = await sideOfRound();
    if (side < 0 || covered[side]) {
      await R.hubGo('sim'); await R.press('ArrowDown'); await R.press('Enter');
      await R.waitScreen('report'); await R.reportToHub(null);
      continue;
    }
    const label = side === 0 ? 'home' : 'away';
    const round0 = await page.evaluate(() => __pf.career.state.round);
    const { pm, s } = await playFixture(label);
    R.check(`${label} fixture: pre-match -> career match (ctrl on the human side only, live=1 saved, kits painted)`,
      pm && s.appScreen === 1 && s.mode === 'career' && s.cscreen === 'match' && s.side === side && s.human === side && s.ctrlOk &&
      !s.twoPlayer && s.keepFocus === false && s.teamLock === -1 && s.live === 1 && s.stateLive === 1 && s.sheets.every((n) => n > 0),
      `side ${s.side}, ${s.home} v ${s.away}, live saved ${s.live}, shirt px in sheets 1/0/6/5: ${s.sheets.join('/')}, keepFocus ${s.keepFocus}`);
    R.check(`${label} fixture: the played career match has the feel option on`, s.feel === true, `m.feel ${s.feel}`);
    // The human side moves (right, then left), all in one evaluate.
    const mv = await page.evaluate(() => {
      const { ST } = __pf; const inp = __pf.input, m = __pf.match, side = __pf.app.side;
      inp.down.fill(0); inp.latch.fill(0);
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
      const run = (key, n) => {
        let dx = 0; inp.down[key] = 1; inp.down[10] = 1;          // direction + sprint (K)
        for (let i = 0; i < n; i++) {
          const t = m.teams[side], p = t.players[t.selected], x0 = p.x;
          __pf.step(1);
          dx += p.x - x0;
        }
        inp.down[key] = 0; inp.down[10] = 0;
        return dx;
      };
      const right = run(3, 45);                                   // D
      __pf.step(10);
      const left = run(1, 45);                                    // A
      return { play: m.state === ST.PLAY || m.state === ST.DEAD || m.state === ST.GOAL, right, left };
    });
    R.check(`${label} fixture: the human side moves with input.down (D then A)`, mv.right > 20 && mv.left < -20,
      `selected player dx +${mv.right.toFixed(1)} px (D), ${mv.left.toFixed(1)} px (A)`);
    await R.pal(`match-${label}`);
    const res = await R.runToResult();
    await sleep(100);
    await R.pal(`result-${label}`);
    // The result went into the career on the first full-time frame (before any key):
    // round +1, live 0 saved, the report's shoot-out is what the result panel shows.
    const atFt = await page.evaluate((key) => {
      const s = __pf.career.state, f = s.report && s.report.fixture, sv = JSON.parse(localStorage.getItem(key));
      return { app: __pf.app.screen, committed: __pf.app.committed, round: s.round, live: s.live, savedLive: sv.live, savedRound: sv.round,
        played: f ? f.played : -1, hg: f ? f.hg : -1, ag: f ? f.ag : -1, pens: f && f.pens ? f.pens.join('-') : '',
        panelPens: __pf.app.pens0 >= 0 ? __pf.app.pens0 + '-' + __pf.app.pens1 : '', cscreen: __pf.career.screen };
    }, SAVE_KEY);
    R.check(`${label} fixture: the result is committed at full time (round +1, live 0 saved, report = match score, panel pens = report pens)`,
      res.ft && atFt.app === 1 && atFt.committed && atFt.round === round0 + 1 && atFt.live === 0 && atFt.savedLive === 0 && atFt.savedRound === round0 + 1 &&
      atFt.played === 1 && atFt.hg === res.score[0] && atFt.ag === res.score[1] && atFt.pens === atFt.panelPens && atFt.cscreen === 'report',
      `round ${round0} -> ${atFt.round} (saved ${atFt.savedRound}, live ${atFt.savedLive}), report ${atFt.hg}-${atFt.ag} vs match ${res.score.join('-')}, pens '${atFt.pens}' panel '${atFt.panelPens}'`);
    await R.press('Escape', 1, 200);
    await R.press('KeyQ', 1, 200);
    await R.press('Backspace', 1, 200);
    const afterEsc = await page.evaluate((key) => ({
      app: __pf.app.screen, st: __pf.match.state, mode: __pf.app.mode, paused: __pf.app.paused,
      round: __pf.career.state.round, live: JSON.parse(localStorage.getItem(key)).live,
    }), SAVE_KEY);
    R.check(`${label} fixture: Esc / Q / Backspace on the career result do nothing`,
      res.ft && afterEsc.app === 1 && afterEsc.st === 5 && afterEsc.mode === 'career' && !afterEsc.paused && afterEsc.round === round0 + 1 && afterEsc.live === 0,
      `screen ${afterEsc.app}, match state ${afterEsc.st}, paused ${afterEsc.paused}, round ${afterEsc.round}, score ${res.score.join('-')}`);
    await R.press('Enter', 1, 50);
    const rep = await R.waitScreen('report');
    // OK guard on the report (pressed well inside 0.5 s of entering it)
    await R.press('Enter', 1, 60);
    const guardPage = await page.evaluate(() => __pf.career.ui.page);
    const after = await page.evaluate((key) => {
      const s = __pf.career.state, f = s.report && s.report.fixture;
      return { round: s.round, live: s.live, savedLive: JSON.parse(localStorage.getItem(key)).live, played: f ? f.played : -1,
        hg: f ? f.hg : -1, ag: f ? f.ag : -1, results: s.results.length, app: __pf.app.screen, mode: __pf.app.mode, keep: __pf.scene.keepFocus };
    }, SAVE_KEY);
    const h2 = await page.evaluate(() => {
      const fnv = (u8, h = 0x811c9dc5) => { for (let i = 0; i < u8.length; i++) { h ^= u8[i]; h = Math.imul(h, 16777619); } return h >>> 0; };
      const c = __pf.atlasCanvas; return fnv(c.getContext('2d').getImageData(0, 0, c.width, c.height).data);
    });
    R.check(`${label} fixture: Enter -> report, round +1 once, score kept, live 0 saved, default kits back`,
      rep && after.round === round0 + 1 && after.results === round0 + 1 && after.live === 0 && after.savedLive === 0 && after.played === 1 &&
      after.hg === res.score[0] && after.ag === res.score[1] && after.app === 2 && after.mode === 'demo' && h2 === boot.atlas && guardPage === 0,
      `round ${round0} -> ${after.round}, report ${after.hg}-${after.ag} vs match ${res.score.join('-')}, atlas ${h2 === boot.atlas ? 'restored' : 'NOT restored'}, early Enter ignored ${guardPage === 0}`);
    R.check(`${label} fixture: report -> hub`, await R.reportToHub(`report-${label}`));
    covered[side] = true; fixtures++;
  }
  R.check('a home and an away fixture were played', covered[0] && covered[1], `played ${fixtures}`);

  // ---- pause -> SIM TO FULL TIME --------------------------------------------------------
  {
    const round0 = await page.evaluate(() => __pf.career.state.round);
    await playFixture('pause');
    await page.evaluate(() => {
      const { ST } = __pf; const inp = __pf.input; inp.down.fill(0); inp.latch.fill(0);
      let g = 0; while (__pf.match.state !== ST.PLAY && g++ < 900) __pf.step(1);
      __pf.step(300);
    });
    await R.press('Escape', 1, 150);
    const p1 = await page.evaluate(() => ({ p: __pf.app.paused, i: __pf.app.pauseIdx, t: __pf.app.ticks }));
    await R.pal('pause-menu');
    await sleep(200);
    const t2 = await page.evaluate(() => __pf.app.ticks);
    // the rows (6.6a / 6.6b): RESUME, TACTIC, SUBS, SIM TO FULL TIME; frame_check on the panel. DOWN to
    // TACTIC, ENTER cycles it (still paused); DOWN to SUBS, DOWN to SIM, DOWN wraps to RESUME; ENTER
    // resumes with the pick.
    const lay = () => page.evaluate(() => __pf.layout());
    const L0 = await lay();
    const rows0 = L0.items.filter((i) => i.k === 't').map((i) => i.s).join('|');
    const iss0 = layoutIssues(L0.items, L0.w, L0.h);
    await R.press('ArrowDown');
    const tc0 = await page.evaluate(() => ({ i: __pf.app.pauseIdx, k: __pf.app.tacPick, side: __pf.match.tactics.cpu[0] === 0 ? 0 : 1 }));
    await R.pal('pause-menu-tactic');
    await R.press('Enter', 1, 100);
    const tc1 = await page.evaluate(() => ({ p: __pf.app.paused, i: __pf.app.pauseIdx, k: __pf.app.tacPick }));
    await R.press('ArrowDown');
    const subsIdx = await page.evaluate(() => ({ i: __pf.app.pauseIdx, row: __pf.app.pRows[__pf.app.pauseIdx] }));
    await R.press('ArrowDown');
    const simIdx = await page.evaluate(() => __pf.app.pauseIdx);
    const L1 = await lay();
    const iss1 = layoutIssues(L1.items, L1.w, L1.h);
    await R.pal('pause-menu-sim');
    await R.press('ArrowDown');
    const wrap = await page.evaluate(() => __pf.app.pauseIdx);
    await R.press('Enter', 1, 150);                      // RESUME
    const p2 = await page.evaluate(() => ({ p: __pf.app.paused, s: __pf.app.screen }));
    const tc2 = await page.evaluate((t) => ({ cur: __pf.match.tactics.cur[t], same: __pf.match.teams[t].skill === __pf.match.tactics.sets[t][__pf.match.tactics.cur[t]], stamina: __pf.match.stamina }), tc0.side);
    R.check('career pause rows: RESUME, TACTIC, SUBS, SIM TO FULL TIME (no QUIT); TACTIC cycles on ENTER without resuming, applies on RESUME; UP / DOWN wrap; frame_check clean',
      /PAUSED\|RESUME\|(>\|<\|)?TACTIC\|(DEFENSIVE|BALANCED|ATTACKING)\|SUBS\|SIM TO FULL TIME/.test(rows0) && !/QUIT/.test(rows0) && iss0.length === 0 && iss1.length === 0 &&
      tc0.i === 1 && tc1.p && tc1.i === 1 && tc1.k === (tc0.k + 1) % 3 && subsIdx.i === 2 && subsIdx.row === 2 && simIdx === 3 && wrap === 0 && !p2.p && tc2.cur === tc1.k && tc2.same && tc2.stamina,
      `${rows0}; ${JSON.stringify({ tc0, tc1, subsIdx, simIdx, wrap, tc2 })}; ${iss0.concat(iss1).slice(0, 3).join('; ')}`);
    // A pad's START sets PAUSE and OK in the same frame: with SIM TO FULL TIME selected it
    // must only resume (PAUSE is read first), and the menu reopens on RESUME.
    await R.press('Escape', 1, 150);
    await R.press('ArrowUp');                            // wraps to SIM TO FULL TIME
    const idxStart = await page.evaluate(() => __pf.app.pauseIdx);
    await page.evaluate(() => { __pf.input.ui[6] = 1; __pf.input.ui[4] = 1; });   // UI.PAUSE + UI.OK
    await sleep(150);
    const p3 = await page.evaluate(() => ({ p: __pf.app.paused, s: __pf.app.screen, i: __pf.app.pauseIdx, round: __pf.career.state.round }));
    await R.press('Escape', 1, 150);
    const idxReopen = await page.evaluate(() => __pf.app.pauseIdx);
    await R.press('ArrowUp');                            // SIM TO FULL TIME
    const idx = await page.evaluate(() => __pf.app.pauseIdx);
    const minute = await page.evaluate(() => {
      const m = __pf.match, hs = m.halfSeconds;
      return Math.min(90, Math.max(0, Math.floor((hs - m.time) / hs * 45) + (m.half === 2 ? 45 : 0)));
    });
    await R.press('Enter', 1, 50);
    const rep = await R.waitScreen('report');
    const a = await page.evaluate(() => {
      const f = __pf.career.state.report.fixture;
      return { paused: __pf.app.paused, app: __pf.app.screen, round: __pf.career.state.round, live: __pf.career.state.live,
        played: f ? f.played : -1, simFrom: f ? f.simFrom : -1 };
    });
    R.check('pause menu: RESUME / SIM TO FULL TIME (sim frozen while paused, RESUME resumes)',
      p1.p && p1.i === 0 && t2 === p1.t && !p2.p && p2.s === 1 && idx === 3, `paused ${p1.p}, ticks ${p1.t} -> ${t2}, resumed ${!p2.p}`);
    R.check('pause menu: PAUSE + OK together (pad START) on SIM TO FULL TIME resumes; menu reopens on RESUME',
      idxStart === 3 && !p3.p && p3.s === 1 && p3.i === 0 && p3.round === round0 && idxReopen === 0,
      `index before ${idxStart}, paused after ${p3.p}, screen ${p3.s}, round ${p3.round}, reopened on ${idxReopen}`);
    R.check("pause -> SIM TO FULL TIME ends on the report with app.paused false, round +1, played 2 from the minute reached",
      rep && a.paused === false && a.app === 2 && a.round === round0 + 1 && a.live === 0 && a.played === 2 && a.simFrom === minute,
      `report ${rep}, paused ${a.paused}, round ${round0} -> ${a.round}, played ${a.played}, simFrom ${a.simFrom} (minute ${minute})`);
    await R.waitGuard();
    await R.pal('report-simulated-rest');
    await R.reportToHub(null);
  }

  // ---- save -> SAVE AND EXIT -> boot hashes, 1p still starts -> reload -> CONTINUE equals ------
  {
    const before = await R.stateJson();
    await R.hubGo('save');
    await sleep(150);
    const sv = await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY);
    const tScreen = await page.evaluate(() => __pf.app.screen);
    R.check('SAVE AND EXIT -> title with the state saved', tScreen === 0 && sv === before, `screen ${tScreen}, saved equals state ${sv === before}`);
    const h = await R.hashes();
    R.check('after SAVE AND EXIT the boot hashes match again', sameAsBoot(h), hashDetail(h));
    await toTitleRow(page, R.press, ROW.ONE);
    // 1 PLAYER now goes through the team pickers and the match-up (teams spec): ENTER x4
    await R.press('Enter', 3);
    await R.press('Enter', 1, 300);
    const p1 = await page.evaluate(() => ({ s: __pf.app.screen, mode: __pf.match.mode, c0: !!__pf.match.teams[0].ctrl, c1: !!__pf.match.teams[1].ctrl,
      keep: __pf.scene.keepFocus, text: __pf.input.textMode, lock: __pf.match.teams[0].lock }));
    R.check('the existing 1-player mode still starts', p1.s === 1 && p1.mode === '1p' && p1.c0 && !p1.c1 && !p1.keep && !p1.text && p1.lock === -1, JSON.stringify(p1));
    await R.press('Escape', 1, 150); await R.press('KeyQ', 1, 250);
    await reload();
    await R.toCareer();
    const ids = await R.rootIds();
    await R.pal('root-saved');
    await R.press('Enter');
    const hub = await R.waitScreen('hub');
    const after = await R.stateJson();
    const d = firstDiff(JSON.parse(before), JSON.parse(after));
    R.check('save -> reload -> CONTINUE gives identical state JSON', ids[0] === 'continue' && hub && after === before,
      `root ${ids.join(',')}${d ? '; first difference ' + d : ''}${!d && after !== before ? '; key order differs' : ''}`);
  }

  // ---- reload mid-match: pagehide commits the result (rest simulated from the minute) -------
  // ---- a save left live (crash: no pagehide) -> CONTINUE -> recovered + MATCH ABANDONED -----
  {
    const round0 = await page.evaluate(() => __pf.career.state.round);
    await playFixture('reload');
    await page.evaluate(() => { const inp = __pf.input; inp.down.fill(0); inp.latch.fill(0); __pf.step(400); });
    const liveSave = await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY);
    const minute = await page.evaluate(() => {
      const m = __pf.match, hs = m.halfSeconds;
      return Math.min(90, Math.max(0, Math.floor((hs - m.time) / hs * 45) + (m.half === 2 ? 45 : 0)));
    });
    const score = await page.evaluate(() => Array.from(__pf.match.score));
    await reload();
    const sv0 = await R.saved();
    const f0 = sv0 && sv0.report && sv0.report.fixture;
    R.check('reload mid-match: pagehide committed the fixture (live 0 saved, round +1, played 2 from the minute reached)',
      JSON.parse(liveSave).live === 1 && sv0 && sv0.live === 0 && sv0.round === round0 + 1 && f0 && f0.played === 2 && f0.simFrom === minute &&
      f0.hg >= score[0] && f0.ag >= score[1],
      `saved live ${sv0 && sv0.live}, round ${round0} -> ${sv0 && sv0.round}, played ${f0 && f0.played}, simFrom ${f0 && f0.simFrom} (minute ${minute}), ${score.join('-')} at the reload -> ${f0 && f0.hg}-${f0 && f0.ag}`);
    await R.toCareer();
    const ids0 = await R.rootIds();
    await R.press('Enter');
    // the report of the committed match was never seen: CONTINUE shows it first, once
    const rep0 = await R.waitScreen('report');
    const rep0Fix = await page.evaluate(() => { const f = __pf.career.state.report && __pf.career.state.report.fixture; return f ? f.played : -1; });
    const hub0 = rep0 && await R.reportToHub(null);
    const s0 = JSON.parse(await R.stateJson());
    const unseen0 = await page.evaluate(() => localStorage.getItem('floodlight-fives.career.unseen'));
    R.check('after the pagehide commit: CONTINUE -> that match report (played 2), then hub; same state as saved; report shown once',
      ids0[0] === 'continue' && rep0 && rep0Fix === 2 && hub0 && JSON.stringify(s0) === JSON.stringify(sv0) && unseen0 === null,
      `root ${ids0.join(',')}, report ${rep0} (played ${rep0Fix}), hub ${hub0}, unseen flag ${unseen0}`);
    await R.press('Escape', 1, 200);                 // hub BACK: save, career root
    const backRoot = await page.evaluate(() => ({ app: __pf.app.screen, c: __pf.career.screen }));
    await R.pal('root-after-hub-esc');
    await R.press('Escape', 1, 200);                 // root BACK: title
    const backTitle = await page.evaluate(() => __pf.app.screen);
    R.check('hub Esc saves and returns to the career root; root Esc -> title', backRoot.app === 2 && backRoot.c === 'root' && backTitle === 0,
      `hub Esc -> screen ${backRoot.app}/${backRoot.c}, root Esc -> screen ${backTitle}`);

    // A save still marked live (the page died without pagehide): CONTINUE recovers it.
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, liveSave]);
    await reload();
    await R.toCareer();
    const ids = await R.rootIds();
    await R.press('Enter');
    const rep = await R.waitScreen('report');
    const s = JSON.parse(await R.stateJson());
    const sv = await R.saved();
    await R.pal('report-abandoned');
    const NEWS = 'MATCH ABANDONED - RESULT SIMULATED';
    R.check('save left live -> CONTINUE -> round advanced + MATCH ABANDONED news',
      ids[0] === 'continue' && rep && s.round === round0 + 1 && s.live === 0 && sv.live === 0 && sv.round === round0 + 1 &&
      s.news.includes(NEWS) && s.report.news.includes(NEWS) && s.report.fixture && s.report.fixture.played === 0,
      `round ${round0} -> ${s.round}, news has it ${s.news.includes(NEWS)}, report.news ${s.report.news.includes(NEWS)}`);
    await R.reportToHub(null);
    await R.hubGo('save');
    await sleep(150);
    const t = await page.evaluate(() => __pf.app.screen);
    const sv2 = await R.saved();
    R.check('SAVE AND EXIT -> title, saved', t === 0 && sv2 !== null && sv2.round === round0 + 1);
  }

  // ---- pro career --------------------------------------------------------------------------
  {
    await R.toCareer();
    await R.press('ArrowDown');                        // NEW CAREER (CONTINUE is first)
    await R.press('Enter');
    const conf = await page.evaluate(() => { const c = __pf.career.ui.confirm; return c ? c.sel : -1; });
    await R.pal('confirm-new-career');
    await R.press('ArrowDown'); await R.press('Enter');
    let ok = await R.waitScreen('wiz-type');
    await R.press('ArrowDown');                        // PRO
    const mode = await page.evaluate(() => __pf.career.ui.wiz.mode);
    await R.press('Enter'); ok = ok && await R.waitScreen('wiz-diff');
    await R.press('Enter'); ok = ok && await R.waitScreen('wiz-pos');
    await R.pal('wiz-pos');
    await R.press('Enter'); ok = ok && await R.waitScreen('wiz-look');
    await R.press('ArrowRight', 2);
    await R.pal('wiz-look');
    await R.press('Enter'); ok = ok && await R.waitScreen('wiz-name');
    await sleep(80);
    await R.pal('wiz-name');
    R.check('NEW CAREER over a save asks first (NO selected); wizard -> PRO -> name step', conf === 0 && mode === 'player' && ok, `confirm sel ${conf}, mode ${mode}`);

    const toggles = () => page.evaluate(() => ({ muted: __pf.sfx.muted, fx: __pf.renderer.fx, fs: !!document.fullscreenElement, dbg: __pf.app.showDebug,
      text: __pf.input.textMode, name: __pf.career.ui.wiz.name, screen: __pf.career.screen, row: __pf.career.ui.wiz.nameRow,
      down: Array.from(__pf.input.down).reduce((a, b) => a + b, 0) }));
    const t0 = await toggles();
    await R.press('Backspace', 12, 40);
    await page.keyboard.type('MTF', { delay: 50 }); await sleep(100);
    const t1 = await toggles();
    await R.press('Backspace', 3, 40);
    await page.keyboard.type('ZO HILL-Y', { delay: 50 }); await sleep(100);
    const t2 = await toggles();
    const same = (a) => a.muted === t0.muted && a.fx === t0.fx && a.fs === t0.fs && a.dbg === t0.dbg && a.screen === 'wiz-name' && a.row === 0 && a.text;
    R.check("typing on the name screen ('MTF', then 'ZO HILL-Y') leaves mute / CRT / fullscreen untouched",
      t0.text && same(t1) && same(t2) && t1.name === 'MTF' && t2.name === 'ZO HILL-Y',
      `name '${t1.name}' then '${t2.name}', muted ${t0.muted}->${t2.muted}, fx ${t0.fx}->${t2.fx}, fullscreen ${t0.fs}->${t2.fs}, screen ${t2.screen}, row ${t2.row}`);
    await page.keyboard.type('X', { delay: 50 }); await sleep(100);
    const t3 = await page.evaluate(() => ({ name: __pf.career.ui.wiz.name, msg: __pf.career.ui.msg }));
    await R.pal('wiz-name-max');
    R.check("a 10th letter is refused with '9 LETTERS MAX'", t3.name === 'ZO HILL-Y' && t3.msg === '9 LETTERS MAX', `name '${t3.name}', message '${t3.msg}'`);
    await R.press('ArrowDown', 2);
    await R.press('Enter');
    ok = await R.waitScreen('wiz-proclub');
    const textOff = await page.evaluate(() => __pf.input.textMode);
    await R.pal('wiz-proclub');
    await R.press('Enter'); ok = ok && await R.waitScreen('wiz-confirm');
    await R.pal('wiz-confirm-pro');
    // The story from here to the end of this block: THE SIGNING opens the career.
    await R.beats(true);
    R.beatsSeen.length = 0;
    await R.press('Enter');
    const signed = await R.passBeats('hub');
    ok = ok && signed;
    const s = JSON.parse(await R.stateJson());
    const pro = s.players[s.proId];
    {
      const sv = await R.saved();
      R.check('story: a new pro career opens on THE SIGNING (scene 1), then the hub; shown once and saved so',
        signed && R.beatsSeen.join() === 'scene-1' && s.story.beats.length === 0 && s.story.seen[1] === 1 << s.userClub && sv !== null && JSON.stringify(sv.story) === JSON.stringify(s.story),
        `shown ${R.beatsSeen.join(',') || 'nothing'}, beats waiting ${s.story.beats.length}, seen ${s.story.seen.join('')}`);
    }
    R.check('pro career created: name ZO HILL-Y, weak club, text mode off after the name step',
      ok && !textOff && s.mode === 'player' && pro && pro.name === 'ZO HILL-Y' && s.clubs[s.userClub].lineup.includes(s.proId),
      `club ${s.userClub}, pro ${pro ? pro.first + ' ' + pro.name : 'none'}, text mode after ${textOff}`);
    await R.pal('hub-pro');
    // The phone: the hub's row, the list, a message, a reply, the scrapbook.
    {
      const hub = await page.evaluate(() => ({ ids: __pf.career.ui.hubItems.map((x) => x.id), unread: __pf.career.ui.unread, n: __pf.career.state.story.msgs.length }));
      await R.hubGo('phone');
      const ph = await R.waitScreen('phone');
      await R.pal('phone');
      let msg = false, sent = null, back = false;
      if (hub.n > 0) {
        await R.press('Enter');
        msg = await R.waitScreen('msg');
        await R.pal('msg');
        const v = await page.evaluate(() => { const u = __pf.career.ui, v = u.ph.list.find((x) => x.i === u.ph.i); return v ? { open: v.open, replies: v.replies.length, unread: __pf.career.ui.unread } : null; });
        if (v && v.open && v.replies === 2) {
          await R.waitGuard();
          await R.press('Enter');
          await sleep(120);
          await R.pal('msg-answered');
          sent = await page.evaluate((k) => {
            const m = __pf.career.state.story.msgs, last = m[m.length - 1], sv = JSON.parse(localStorage.getItem(k));
            return { pick: last.pick, st: last.st, saved: JSON.stringify(sv.story) === JSON.stringify(__pf.career.state.story), screen: __pf.career.screen };
          }, SAVE_KEY);
        }
        await R.waitGuard();
        await R.press('Escape');
        back = await R.waitScreen('phone');
      }
      await R.press('ArrowRight');
      const tab = await page.evaluate(() => __pf.career.ui.ph.tab);
      await R.pal('scrapbook');
      await R.press('ArrowRight');
      const tab2 = await page.evaluate(() => __pf.career.ui.ph.tab);
      await R.pal('awards');
      await R.press('Escape');
      const home = await R.waitScreen('hub');
      R.check('story: the hub has a PHONE row; the phone lists the messages, one opens, a reply is sent and saved, the scrapbook and awards tabs, back to the hub',
        hub.ids.includes('phone') && ph && tab === 1 && tab2 === 2 && home && (hub.n === 0 || (msg && back && (sent === null || (sent.pick === 0 && sent.st === 1 && sent.saved && sent.screen === 'msg')))),
        `rows ${hub.ids.join(',')}; tabs ${tab},${tab2}; messages ${hub.n}, unread ${hub.unread}; reply ${sent ? JSON.stringify(sent) : 'none to send'}`);
    }
    await R.hubGo('pro');
    const proScr = await R.waitScreen('pro');
    await R.pal('pro');
    await R.press('Escape');
    R.check('MY PRO screen opens and returns', proScr && await R.waitScreen('hub'));

    // Pro match: lock, call for pass, kits, keepFocus. THE BUS plays before it: the scene paints
    // its own cast into the kit sheets, and the match must paint its two clubs over that.
    R.beatsSeen.length = 0;
    const { pm, s: ms } = await playFixture('pro');
    {
      const st = await page.evaluate(() => __pf.career.state.story);
      R.check('story: THE BUS (scene 3) plays between KICK OFF and the first match, once', R.beatsSeen.join() === 'scene-3' && st.seen[3] === 1 && ms.appScreen === 1,
        `shown ${R.beatsSeen.join(',') || 'nothing'}, seen ${st.seen.join('')}, in the match ${ms.appScreen === 1}`);
    }
    const proSlotOk = ms.lock[ms.side] >= 0 && ms.pids[ms.side * 5 + ms.lock[ms.side]] === s.proId;
    R.check('pro match starts: lock on the pro, keepFocus true, kits painted with club shirts',
      pm && ms.appScreen === 1 && ms.ctrlOk && proSlotOk && ms.teamLock === ms.lock[ms.side] && ms.oppLock === -1 && ms.keepFocus === true && ms.sheets.every((n) => n > 0),
      `side ${ms.side}, lock ${ms.teamLock}, keepFocus ${ms.keepFocus}, shirt px in sheets 1/0/6/5: ${ms.sheets.join('/')}`);
    const lk = await page.evaluate(async () => {
      const { ST, PS, ACT, PSTAT, PSTAT_N } = await import('./src/sim/defs.js');
      const { WORLD_W, VIEW_W } = await import('./src/config.js');
      const CAM_MAX_X = WORLD_W - VIEW_W;
      const inp = __pf.input, m = __pf.match, S = __pf.scene, side = __pf.app.side, t = m.teams[side], pro = t.players[t.lock];
      inp.down.fill(0); inp.latch.fill(0);
      let lockBad = 0, ticks = 0, keepBad = 0, keepWorst = 0, keepTicks = 0;
      const watch = () => {
        ticks++;
        if (t.selected !== t.lock) lockBad++;
        if (!S.keepFocus) keepBad++;
        const fx = pro.x - S.cx;
        if (m.state === ST.PLAY) {
          keepTicks++;
          const miss = Math.max(0, (40 - fx) * (S.cx > 0.01 ? 1 : 0), (fx - (VIEW_W - 40)) * (S.cx < CAM_MAX_X - 0.01 ? 1 : 0));
          if (miss > 0.01) { keepBad++; keepWorst = Math.max(keepWorst, miss); }
        }
      };
      const step = () => { if (m.state === ST.HALFTIME) m.skip = true; __pf.step(1); watch(); };
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) step();
      // 1) lock: pass presses while the opponents or nobody have the ball never switch
      for (let i = 0; i < 1200; i++) { if (i % 25 === 0) inp.latch[8] = 1; step(); }
      // 2) call for pass (as engine_test (g)): the press tick sets team.call (the AI has already
      //    thought that tick); if after it a mate owns the ball (NORMAL, not shooting) and the pro
      //    is NORMAL and > 14 px away, the next tick plays the pass to the pro and clears the call.
      const qual = (o) => m.state === ST.PLAY && o !== null && o.team === t && o !== pro && o.state === PS.NORMAL &&
        o.ai.act !== ACT.SHOOT && pro.state === PS.NORMAL && Math.hypot(pro.x - o.x, pro.y - o.y) > 14;
      let calls = 0, ok = 0, bad = 0, unclear = 0, cool = 0; const badWhy = [];
      for (let i = 0; i < 20000 && ok < 6 && m.state !== ST.FULLTIME; i++) {
        if (cool > 0 || !qual(m.ball.owner)) { cool--; step(); continue; }
        cool = 40;
        inp.latch[8] = 1; step();                                  // the press tick
        const o = m.ball.owner;
        if (!qual(o) || t.call <= 0) { unclear++; continue; }
        calls++;
        const gi = o.team.idx * 5 + o.idx, passes = m.pstat[gi * PSTAT_N + PSTAT.PASSES];
        step();                                                    // the next tick serves it
        const passed = m.pstat[gi * PSTAT_N + PSTAT.PASSES] === passes + 1;
        // served: the carrier passed and the call was used; the target is the pro, or already
        // cleared because someone took the ball on that same tick (a pass to another mate would
        // still name that mate)
        if (passed && t.call === 0 && (m.passTarget === pro || m.passTarget === null)) ok++;
        else { bad++; if (badWhy.length < 3) badWhy.push(`passes +${m.pstat[gi * PSTAT_N + PSTAT.PASSES] - passes}, target ${m.passTarget === pro ? 'pro' : m.passTarget ? 'mate ' + m.passTarget.idx : 'none'}, call ${t.call.toFixed(2)}, dist ${Math.hypot(pro.x - o.x, pro.y - o.y).toFixed(0)}`); }
      }
      return { ticks, lockBad, keepBad, keepWorst, keepTicks, calls, ok, bad, unclear, badWhy, lock: t.lock, sel: t.selected };
    });
    R.check('pro match: selected === lock on every tick (pass presses never switch)', lk.lockBad === 0 && lk.ticks > 1000,
      `${lk.ticks} ticks, ${lk.lockBad} with selected !== lock`);
    R.check('pro match: call for pass produces a pass to the pro', lk.ok >= 3 && lk.bad === 0,
      `${lk.calls} qualifying calls: ${lk.ok} served with a pass to the pro on the next tick, ${lk.bad} not served, ${lk.unclear} presses not qualifying after the press tick${lk.badWhy.length ? '; ' + lk.badWhy.join('; ') : ''}`);
    R.check('pro match: keepFocus true during play, camera keeps the pro >= 40 px from the sides', lk.keepBad === 0,
      `${lk.keepTicks} PLAY ticks, ${lk.keepBad} violations, worst ${lk.keepWorst.toFixed(1)} px`);
    await R.pal('match-pro');
    // Substitutions (6.6b) in lock mode: the pause menu has SUBS (RESUME, TACTIC, SUBS, SIM); ENTER
    // on it is refused with THE MANAGER MAKES THE SUBS, the panel stays shut and
    // nothing is queued; the manager (the CPU) makes that side's subs. The bench sheets are painted.
    {
      await R.press('Escape', 1, 150);
      const rows = await page.evaluate(() => Array.from(__pf.app.pRows.slice(0, __pf.app.pRowsN)));
      await R.press('ArrowDown', rows.indexOf(2));
      const sel = await page.evaluate(() => __pf.app.pRows[__pf.app.pauseIdx]);
      await R.press('Enter', 1, 120);
      const lr = await page.evaluate(() => {
        const m = __pf.match, side = __pf.app.side, b = m.bench, sp = __pf.app.careerSpec;
        const ctx = __pf.atlasCanvas.getContext('2d'), K = __pf.KIT;
        const painted = sp.benchKits.map((k, j) => {
          if (!k) return -1;
          const i = 10 + j, c = K.cell[i], d = ctx.getImageData(K.x[i], K.y[i], 12 * c, 3 * c).data;
          let n = 0;
          for (let q = 0; q < d.length; q += 4) if (d[q + 3] === 255) n++;
          return n;
        });
        return { p: __pf.app.paused, open: __pf.app.subsOpen, msg: __pf.app.subMsg, qn: b.qn[side], cpu: b.cpu[side], keep: b.keep[side], lock: m.teams[side].lock,
          text: __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'), painted };
      });
      await R.pal('pause-subs-refused');
      await R.press('Escape', 1, 150);
      R.check('pro (lock mode): SUBS in the pause menu, refused with THE MANAGER MAKES THE SUBS (still paused, no panel, nothing queued); the manager makes that side\'s subs, never the pro\'s; bench sheets painted',
        rows.join() === '0,1,2,3' && sel === 2 && lr.p && !lr.open && lr.qn === 0 && lr.cpu === 1 && lr.keep === lr.lock && /THE MANAGER MAKES THE SUBS/.test(lr.text) && lr.painted.every((n) => n !== 0),
        `rows ${rows.join()}, ${JSON.stringify(Object.assign({}, lr, { text: lr.text.slice(-80) }))}`);
    }
    await R.runToResult();
    await sleep(100);
    await R.pal('result-pro');
    await R.press('Enter', 1, 50);
    const rep = await R.waitScreen('report');
    const k2 = await page.evaluate(() => ({ keep: __pf.scene.keepFocus, xp: __pf.career.state.report.xp }));
    R.check('pro match over: report, keepFocus false after', rep && k2.keep === false, `keepFocus ${k2.keep}, xp +${k2.xp}`);
    R.beatsSeen.length = 0;
    const hubAfter = await R.reportToHub('report-pro');
    {
      const st = await page.evaluate(() => __pf.career.state.story);
      R.check('story: after the report every scene and front page the match brought is shown, then the hub; none left waiting',
        hubAfter && st.beats.length === 0 && st.played === 1, `shown ${R.beatsSeen.join(',') || 'nothing'}; messages ${st.msgs.length}, pages kept ${st.book.length}`);
    }
    await R.beats(false);
    await R.hubGo('save');
    await sleep(150);
    const h = await R.hashes();
    R.check('after SAVE AND EXIT (pro) the boot hashes match again', sameAsBoot(h), hashDetail(h));
  }

  // ---- corrupt saves -> no CONTINUE, nothing written, no errors -----------------------------
  {
    const e0 = errors.length;
    const good = await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY);
    const g = JSON.parse(good);
    const variants = [
      ['not json', 'this is not json {'],
      ['truncated', good.slice(0, Math.floor(good.length / 2))],
      ['empty object', '{}'],
      ['player id', JSON.stringify(Object.assign(clone(g), { players: g.players.map((p, i) => (i === 0 ? Object.assign({}, p, { id: 5 }) : p)) }))],
      ['budget 1e999', JSON.stringify(g).replace(/"budget":\d+/, '"budget":1e999')],
      ['budget -1', JSON.stringify(g).replace(/"budget":\d+/, '"budget":-1')],
      ['round string', JSON.stringify(Object.assign(clone(g), { round: '3' }))],
    ];
    const bad = [];
    for (let i = 0; i < variants.length; i++) {
      const [nm, text] = variants[i];
      await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, text]);
      if (i === 0) await reload();                      // boot with a bad save: logs nothing, writes nothing
      await R.toCareer();
      const ids = await R.rootIds();
      const still = await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY);
      if (ids.join() !== 'new,back' || still !== text) bad.push(`${nm}: root ${ids.join(',')}${still !== text ? ', storage rewritten' : ''}`);
      if (i === 0) await R.pal('root-corrupt');
      await R.press('Escape', 1, 150);
    }
    R.check('corrupt saves -> no CONTINUE, storage untouched, zero errors', bad.length === 0 && errors.length === e0,
      `${variants.length} variants${bad.length ? '; ' + bad.join(' | ') : ''}${errors.length > e0 ? '; errors: ' + errors.slice(e0, e0 + 3).join(' | ') : ''}`);
  }

  // ---- late screens from Node-built states ---------------------------------------------------
  const inject = async (state) => {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [SAVE_KEY, encode(state)]);
    await reload();
    await R.toCareer();
    return R.rootIds();
  };

  // ---- a played cup tie that ends level: the shoot-out (phase 2.1) ---------------------------
  // Forced level in the last second; app.committed stays false through the pause before the
  // shoot-out and the shoot-out itself (handleUi runs on real frames in between), and becomes
  // true at match over with the report's pens = the shoot-out played.
  const toLevelCupTie = async (label) => {
    await inject(late.cupTie);
    await R.press('Enter');
    await R.waitScreen('hub');
    const { s } = await playFixture(label);
    const ft = await page.evaluate(() => {
      const { ST } = __pf; const inp = __pf.input; inp.down.fill(0); inp.latch.fill(0);
      const m = __pf.match; let g = 0;
      while (m.state !== ST.FULLTIME && g++ < 40000) {
        if (m.state === ST.HALFTIME) m.skip = true;
        if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
        __pf.step(1);
      }
      return { pens: m.pens, due: m.pensDue, state: m.state, round: __pf.career.state.round };
    });
    await sleep(200);
    ft.committedAtFt = await page.evaluate(() => __pf.app.committed);
    return { s, ft };
  };
  if (late.cupTie) {
    const { s, ft } = await toLevelCupTie('cup');
    await page.evaluate(() => { const { ST } = __pf; let g = 0; while (__pf.match.state !== ST.PENS && g++ < 2000) __pf.step(1); __pf.step(70); });
    await sleep(250);
    const mid = await page.evaluate(() => ({ st: __pf.match.state, committed: __pf.app.committed, live: __pf.career.state.live, n: __pf.match.pk.n }));
    await R.pal('cup-shootout');
    const end = await page.evaluate(() => {
      const { ST } = __pf; const m = __pf.match; let g = 0, committed = 0;
      while ((m.state !== ST.FULLTIME || m.pensDue) && g++ < 80000) { __pf.step(1); if (__pf.app.committed) committed++; }
      __pf.step(120);
      return { done: m.pensDone, pens: Array.from(m.pensScore), committedInSteps: committed };
    });
    await sleep(250);
    const res = await page.evaluate(() => {
      const st = __pf.career.state, f = st.report && st.report.fixture;
      return { committed: __pf.app.committed, round: st.round, live: st.live, played: f ? f.played : -1, pens: f && f.pens ? f.pens.slice() : null,
        panel: [__pf.app.pens0, __pf.app.pens1], hg: f ? f.hg : -1, ag: f ? f.ag : -1 };
    });
    const text = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.pal('cup-shootout-result');
    R.check('cup tie forced level: FULLTIME with the shoot-out due -> PENS; not committed before or during the shoot-out',
      s.appScreen === 1 && ft.pens && ft.due && ft.state === 5 && !ft.committedAtFt && mid.st === 6 && !mid.committed && mid.live === 1 && end.committedInSteps === 0,
      `pens option ${ft.pens}, due ${ft.due}, committed at FULLTIME ${ft.committedAtFt}, in PENS ${mid.committed} (state ${mid.st}, live ${mid.live})`);
    R.check('cup tie: committed at match over with the played shoot-out (report pens = m.pensScore = result panel)',
      end.done && res.committed && res.round === ft.round + 1 && res.live === 0 && res.played === 1 && res.hg === res.ag &&
      JSON.stringify(res.pens) === JSON.stringify(end.pens) && JSON.stringify(res.panel) === JSON.stringify(end.pens) &&
      /PENALTIES/.test(text) && /YOU (WIN|LOSE)/.test(text),
      `shoot-out ${end.pens.join('-')}, report pens ${res.pens && res.pens.join('-')}, panel ${res.panel.join('-')}, round ${ft.round} -> ${res.round}`);
    await R.press('Enter', 1, 50);
    await R.waitScreen('report');
    await R.waitGuard();
    await R.reportToHub(null);

    // SIM SHOOT-OUT from the pause menu, mid shoot-out: a simulated shoot-out is committed
    const b = await toLevelCupTie('cup-sim');
    await page.evaluate(() => { const { ST } = __pf; let g = 0; while (__pf.match.state !== ST.PENS && g++ < 2000) __pf.step(1); __pf.step(40); });
    await R.press('Escape', 1, 150);
    const ptext = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await R.press('ArrowDown');
    await R.pal('pause-sim-shootout');
    await R.press('Enter', 1, 50);
    const rep = await R.waitScreen('report');
    const sim = await page.evaluate(() => {
      const st = __pf.career.state, f = st.report && st.report.fixture;
      return { round: st.round, live: st.live, played: f ? f.played : -1, pens: f && f.pens ? f.pens.slice() : null, hg: f ? f.hg : -1, ag: f ? f.ag : -1, paused: __pf.app.paused };
    });
    R.check('cup tie: pause in the shoot-out reads SIM SHOOT-OUT (no TACTIC row); choosing it commits a simulated shoot-out (played 1, level score kept)',
      /SIM SHOOT-OUT/.test(ptext) && !/SIM TO FULL TIME/.test(ptext) && !/TACTIC/.test(ptext) && rep && !sim.paused && sim.round === b.ft.round + 1 && sim.live === 0 && sim.played === 1 &&
      sim.hg === sim.ag && Array.isArray(sim.pens) && sim.pens[0] !== sim.pens[1],
      `pause rows '${ptext}', report ${sim.hg}-${sim.ag} pens ${sim.pens && sim.pens.join('-')}, played ${sim.played}`);
    await R.waitGuard();
    await R.reportToHub(null);
  }
  if (late.mgrMid) {
    const ids = await inject(late.mgrMid);
    await R.press('Enter');
    const hub = await R.waitScreen('hub');
    const tired = F.tiredStarters(late.mgrMid);
    await R.pal('hub-tired');
    await R.hubGo('sim');
    await sleep(80);
    const conf = await page.evaluate(() => { const c = __pf.career.ui.confirm; return c ? c.lines.join(' | ') : ''; });
    await R.pal('confirm-quicksim-tired');
    await R.press('Escape');
    R.check('late: mid-season, auto-rotate off -> hub warns of tired starters, QUICK SIM confirm mentions them',
      ids[0] === 'continue' && hub && tired > 0 && conf.includes(tired + (tired > 1 ? ' STARTERS ARE TIRED' : ' STARTER IS TIRED')),
      `tired ${tired}, confirm '${conf}'`);
    for (const [id, scr] of [['stats', 'stats'], ['squad', 'squad'], ['table', 'table'], ['fixtures', 'fixtures']]) {
      await R.hubGo(id);
      await R.waitScreen(scr);
      await R.pal(`mid-${scr}`);
      await R.press('Escape');
      await R.waitScreen('hub');
    }
    await R.hubGo('play');
    await R.waitScreen('prematch');
    await R.pal('mid-prematch');
    await R.press('ArrowLeft');
    const sq = await R.waitScreen('squad');
    await R.press('Escape');
    const pm = await R.waitScreen('prematch');
    await R.press('Escape');
    const hb = await R.waitScreen('hub');
    R.check('pre-match: LEFT opens the squad, Esc returns to the pre-match, Esc again to the hub', sq && pm && hb);
    await R.press('Escape', 1, 150);
  } else R.check('late: Node built a mid-season state with tired starters', false, 'no seed produced one');
  // ---- Phase 4: squad tags, the refused swap, the match cover, the academy upgrade ------------
  if (late.mgrInj) {
    const L0 = late.mgrInj, uc = L0.userClub;
    const ids = await inject(L0);
    await R.press('Enter');
    const hub = await R.waitScreen('hub');
    await R.hubGo('squad');
    await R.waitScreen('squad');
    await R.pal('squad-tags');
    const texts = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s));
    const want = ['INJ 2', 'INJ 3', 'BAN 1', 'CON'];
    R.check('squad: INJ n / BAN n tags on the unavailable players and a CON column (manager)', ids[0] === 'continue' && hub && want.every((w) => texts.includes(w)),
      `found ${want.filter((w) => texts.includes(w)).join(', ')}`);
    // mark the injured bench player, then ENTER on a starter: refused at once, line-up kept
    const P = L0.players, club = L0.clubs[uc];
    const injB = club.squad.find((pid) => P[pid].inj === 3);
    const q0 = await page.evaluate((pid) => ({ rows: __pf.career.ui.squadRows.map((r) => r.pid), sel: __pf.career.ui.sel.squad }), injB);
    const ri = q0.rows.indexOf(injB);
    await R.press('ArrowDown', ri - q0.sel);
    await R.press('Enter');
    await R.press('ArrowUp', ri - 4);
    await R.press('Enter');
    const q1 = await page.evaluate(() => { const u = __pf.career.ui, s = __pf.career.state; return { msg: u.msg, mark: u.mark, confirm: !!u.confirm, lineup: s.clubs[s.userClub].lineup.slice() }; });
    await R.pal('squad-refused');
    const name = F.dispName(P[injB]);
    R.check('squad: an injured player cannot come into the five (refused with "<NAME> IS INJURED", no question, line-up unchanged)',
      ri > 4 && q1.msg === name + ' IS INJURED' && !q1.confirm && q1.mark === -1 && q1.lineup.join() === club.lineup.join(), `row ${ri}, '${q1.msg}', confirm ${q1.confirm}`);
    await R.press('Escape');
    await R.waitScreen('hub');
    // ACADEMY: UPGRADE asks (NO selected), YES pays $150K into ledger.academy
    await R.hubGo('academy');
    const ac = await R.waitScreen('academy');
    await R.pal('academy');
    await R.press('Enter');
    const c0 = await page.evaluate(() => (__pf.career.ui.confirm ? __pf.career.ui.confirm.sel : -1));
    await R.pal('academy-confirm');
    await R.press('ArrowRight'); await R.press('Enter');
    const a1 = JSON.parse(await R.stateJson());
    await R.pal('academy-upgraded');
    const sv = await R.saved();
    R.check('hub ACADEMY: UPGRADE asks with NO selected; YES pays $150K (ledger.academy), level 2, saved',
      ac && c0 === 0 && a1.academy.level === 2 && a1.ledger.academy === 150 && a1.clubs[uc].budget === club.budget - 150 && sv && sv.academy.level === 2,
      `confirm ${c0}, level ${a1.academy.level}, ledger.academy ${a1.ledger.academy}, budget ${club.budget} -> ${a1.clubs[uc].budget}`);
    await R.press('Escape');
    await R.waitScreen('hub');
    // QUICK SIM with the injured starter: covered for the match, the report says who played
    await R.hubGo('sim');
    await sleep(80);
    await R.press('ArrowDown'); await R.press('Enter');
    const rep = await R.waitScreen('report');
    const s2 = JSON.parse(await R.stateJson());
    const injS = club.lineup[3];
    const node = clone(L0); F.upgradeAcademy(node); F.playRound(node, null);
    const d = firstDiff(node, s2);
    const cover = s2.report.news.find((n) => / INJURED - .* PLAYS$/.test(n));
    R.check('QUICK SIM with an injured starter: he is covered for the match, the report says who plays; equals Node',
      rep && s2.report.fixture && s2.report.fixture.pids.indexOf(injS) < 0 && !!cover && d === null, `'${cover}'${d ? '; first difference ' + d : ''}`);
    await R.reportToHub('report-cover');
    await R.press('Escape', 1, 150);
  } else R.check('late: Node built the injured-squad state', false);
  if (late.mgrReview1) {
    const L1 = late.mgrReview1, uc = L1.userClub, P = L1.players;
    const ids = await inject(L1);
    await R.press('Enter');
    const rv = await R.waitScreen('review');
    const pg0 = await page.evaluate(() => ({ pages: __pf.career.ui.reviewPages.slice(), page: __pf.career.ui.page }));
    await R.pal('review-renewals');
    const xs = L1.review.renewals.map((x) => clone(x));
    // RENEW the first (NO selected first; YES pays)
    await R.press('Enter');
    const c0 = await page.evaluate(() => (__pf.career.ui.confirm ? __pf.career.ui.confirm.sel : -1));
    await R.press('ArrowRight'); await R.press('Enter');
    const s1 = JSON.parse(await R.stateJson());
    R.check('review: manager pages start RENEWALS, ACADEMY; RENEW asks (NO selected), YES pays the fee into ledger.fees, 2-3 seasons',
      ids[0] === 'continue' && rv && pg0.pages.join() === 'renewals,academy,table,awards,dev,retired,offers' && pg0.page === 0 && c0 === 0 &&
      s1.review.renewals.length === 2 && s1.ledger.fees === xs[0].fee && s1.clubs[uc].budget === L1.clubs[uc].budget - xs[0].fee && s1.players[xs[0].pid].con >= 2,
      `pages ${pg0.pages.join('>')}, confirm ${c0}, pending ${s1.review.renewals.length}, fees ${s1.ledger.fees}`);
    // a reload mid-review keeps the pending choices
    const sv1 = await page.evaluate((k) => localStorage.getItem(k), SAVE_KEY);
    await reload();
    await R.toCareer();
    await R.press('Enter');
    const rv2 = await R.waitScreen('review');
    const back = await page.evaluate(() => ({ s: JSON.stringify(__pf.career.state), pg: __pf.career.ui.reviewPages[__pf.career.ui.page] }));
    R.check('review: a reload mid-review resumes on RENEWALS with the undecided contracts (state = save)',
      rv2 && back.pg === 'renewals' && back.s === sv1 && JSON.parse(back.s).review.renewals.length === 2, `page ${back.pg}`);
    // RELEASE the next; the last cannot go (the squad is down to 7)
    await R.press('ArrowRight'); await R.press('Enter');
    await R.press('ArrowRight'); await R.press('Enter');
    const s2 = JSON.parse(await R.stateJson());
    await R.pal('review-renewals-done');
    await R.press('Enter');
    const r3 = await page.evaluate(() => ({ msg: __pf.career.ui.msg, confirm: !!__pf.career.ui.confirm, col: __pf.career.ui.renCol }));
    await R.pal('review-renewals-refused');
    R.check('review: RELEASE frees him (free agent); the next RELEASE below 7 players is refused with the reason',
      s2.players[xs[1].pid].club === -1 && s2.review.renewals.length === 1 && s2.clubs[uc].squad.length === 7 && r3.col === 1 && !r3.confirm && r3.msg === 'YOU MUST KEEP 7 PLAYERS',
      `club ${s2.players[xs[1].pid].club}, squad ${s2.clubs[uc].squad.length}, '${r3.msg}'`);
    // CONTINUE with one undecided: asked first
    await R.press('ArrowDown'); await R.press('Enter');
    const c4 = await page.evaluate(() => (__pf.career.ui.confirm ? __pf.career.ui.confirm.lines[0] : ''));
    await R.press('ArrowRight'); await R.press('Enter');
    const ap = await page.evaluate(() => __pf.career.ui.reviewPages[__pf.career.ui.page]);
    await R.pal('review-academy');
    const pr = L1.academy.prospects.slice();
    await R.press('Enter');
    const c5 = await page.evaluate(() => (__pf.career.ui.confirm ? __pf.career.ui.confirm.lines[0] : ''));
    await R.press('ArrowRight'); await R.press('Enter');
    const s5 = JSON.parse(await R.stateJson());
    await R.pal('review-academy-promoted');
    R.check('review: CONTINUE with an undecided contract asks first; ACADEMY intake of 3 -> PROMOTE asks, YES: he joins on 3 seasons, the others go',
      /1 CONTRACT NOT DECIDED/.test(c4) && ap === 'academy' && /^PROMOTE /.test(c5) && s5.players[pr[0]].club === uc && s5.players[pr[0]].con === 3 &&
      s5.academy.prospects.length === 0 && s5.clubs[uc].squad.length === 8, `'${c4}', '${c5}', prospects left ${s5.academy.prospects.length}`);
    // on through the review: the money lines show RENEWALS; STAY -> season 2 = Node
    await R.press('Enter');                       // CONTINUE -> table
    await R.press('Enter');                       // -> awards
    const aw = await page.evaluate(() => __pf.career.ui.reviewPages[__pf.career.ui.page]);
    await R.pal('review-awards-money');
    const texts = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s));
    R.check('review awards: the money lines include RENEWALS (-fee) and ACADEMY', aw === 'awards' && texts.includes('RENEWALS') && texts.includes('-$' + xs[0].fee + 'K') && texts.includes('ACADEMY'),
      `page ${aw}`);
    for (let g = 0; g < 4; g++) {
      const pg = await page.evaluate(() => __pf.career.ui.reviewPages[__pf.career.ui.page]);
      if (pg === 'offers') break;
      await R.press('Enter', 1, 100);
    }
    await R.pal('review-offers-manager');
    await R.press('Enter');
    const hub = await R.waitScreen('hub');
    const s6 = JSON.parse(await R.stateJson());
    const node = clone(L1);
    F.renewContract(node, xs[0].pid); F.releaseContract(node, xs[1].pid); F.promoteProspect(node, 0); F.nextSeason(node, -1);
    const d = firstDiff(node, s6);
    R.check('review: STAY -> season 2 hub (the undecided contract settled); equals Node', hub && s6.season === 2 && d === null,
      `season ${s6.season}${d ? '; first difference ' + d : ''}`);
    await R.press('Escape', 1, 150);
  } else R.check('late: Node built a manager review with three renewals', false);
  // The rival and the awards (docs/specs/career-rival-awards.md), with the story's beats on.
  if (late.proRival) {
    await R.beats(true);
    R.beatsSeen.length = 0;
    await inject(late.proRival);
    await R.press('Enter');
    const hub = await R.passBeats('hub');
    const w = await page.evaluate(() => { const u = __pf.career.ui, w = u.S.world(u.state), st = u.state.story; return { rival: w.rival, club: w.rivalClubNow, pid: st.rival, seen: st.seen.slice() }; });
    const before = R.beatsSeen.length;
    await R.hubGo('play');
    const pm = await R.waitScreen('prematch');
    await R.waitGuard();
    await R.press('Enter', 1, 150);
    const inMatch = await R.passBeats('match');
    const after = await page.evaluate((k) => { const sv = JSON.parse(localStorage.getItem(k)); return { seen: __pf.career.state.story.seen.slice(), saved: sv ? sv.story.seen.slice() : null }; }, SAVE_KEY);
    R.check('story: THE RIVAL (scene 9) plays between KICK OFF and the first match against the rival\'s club, once, saved',
      hub && pm && inMatch && R.beatsSeen.slice(before).join() === 'scene-' + SCENE.RIVAL && w.seen[SCENE.RIVAL] === 0 && after.seen[SCENE.RIVAL] === 1 &&
      w.pid >= 0 && w.club >= 0 && typeof w.rival === 'string' && w.rival.length > 0,
      `rival ${w.rival} (player ${w.pid}, club ${w.club}); shown ${R.beatsSeen.slice(before).join(',') || 'nothing'}, seen ${w.seen[SCENE.RIVAL]} -> ${after.seen[SCENE.RIVAL]}, in the match ${inMatch}`);
    await R.beats(false);
    // (leaving a match that is under way finishes it and saves: let that happen now, so that the
    // next state put into the storage is not written over when the page goes; and its report,
    // marked as not yet seen, belongs to this career, not to the next state)
    await reload();
    await page.evaluate((k) => localStorage.removeItem(k), UNSEEN_KEY);
  } else R.check('late: Node built a pro one match from his rival', false, 'no seed met the rival\'s club');
  if (late.proReview) {
    await R.beats(true);
    R.beatsSeen.length = 0; R.nightSeen.length = 0; R.nightCats = 0;
    await inject(late.proReview);
    await R.press('Enter');
    const rv = await R.passBeats('review');
    const want = STORY.night(late.proReview);
    const st = await page.evaluate((k) => {
      const s = __pf.career.state, sv = JSON.parse(localStorage.getItem(k));
      return { beats: s.story.beats.length, saved: sv !== null && JSON.stringify(sv.story) === JSON.stringify(s.story), shelf: __pf.career.ui.S.shelf(s).length };
    }, SAVE_KEY);
    const parts = R.nightSeen, n = want ? want.cats.length : 0;
    let all = parts[0] === 'open';
    for (let c = 0; c < n; c++) all = all && parts.includes('noms' + c) && parts.includes('win' + c);
    R.check('story: the awards night plays before the season review (the opening, then the nominees and the winner of each award), once, saved',
      rv && n > 0 && R.nightCats === n && R.beatsSeen.includes('night') && R.beatsSeen.filter((b) => b === 'night').length === 1 && all && st.beats === 0 && st.saved,
      `awards ${n} (${want ? want.cats.map((c) => c.title).join(', ') : 'no night'}); parts ${parts.join(' ') || 'none'}; shown ${R.beatsSeen.join(',') || 'nothing'}; beats waiting ${st.beats}; saved ${st.saved}; on the shelf ${st.shelf}`);
    await R.beats(false);
  }
  if (late.proReview) {
    const ids = await inject(late.proReview);
    await R.press('Enter');
    const rv = await R.waitScreen('review');
    const pages = await page.evaluate(() => __pf.career.ui.reviewPages.slice());
    const seen = [];
    for (let i = 0; i < pages.length; i++) {
      const pg = await page.evaluate(() => __pf.career.ui.reviewPages[__pf.career.ui.page]);
      seen.push(pg);
      await R.pal(`review-${pg}`);
      if (pg === 'offers') break;
      await R.press('Enter', 1, 100);
    }
    const off = await page.evaluate(() => ({ sel: __pf.career.ui.sel.offers, n: __pf.career.state.offers.length, page: __pf.career.ui.reviewPages[__pf.career.ui.page] }));
    R.check('late: season-1 review with offers (Node-built, injected) -> CONTINUE -> review pages, cursor on STAY',
      ids[0] === 'continue' && rv && off.page === 'offers' && off.n > 0 && off.sel === off.n,
      `root ${ids.join(',')}, pages ${seen.join('>')}, offers ${off.n}, cursor ${off.sel}`);
    await R.press('Enter');                               // STAY
    const hub = await R.waitScreen('hub');
    const s = JSON.parse(await R.stateJson());
    const sv = await R.saved();
    const nd = clone(late.proReview); F.nextSeason(nd, -1);
    const d = firstDiff(nd, s);
    R.check('late: STAY -> season 2 hub, saved; equals Node nextSeason(-1)', hub && s.season === 2 && s.phase === 'season' && sv && sv.season === 2 && d === null,
      `season ${s.season}, phase ${s.phase}${d ? '; first difference ' + d : ''}`);
    await R.pal('hub-season2');
    await R.hubGo('pro');
    const proOk = await R.waitScreen('pro');
    await R.pal('pro-season2');
    await R.press('Escape');
    R.check('late: MY PRO in season 2 (skill points to spend) opens and returns', proOk && await R.waitScreen('hub'));
    await R.press('Escape', 1, 150);
  } else R.check('late: Node built a season-1 review with offers', false, 'no seed produced offers');
  if (late.mgrReview5) {
    const ids = await inject(late.mgrReview5);
    await R.press('Enter');
    const rv = await R.waitScreen('review');
    const pages = await page.evaluate(() => __pf.career.ui.reviewPages.slice());
    for (let i = 0; i < pages.length; i++) {
      const pg = await page.evaluate(() => __pf.career.ui.reviewPages[__pf.career.ui.page]);
      await R.pal(`review5-${pg}`);
      await R.press('Enter', 1, 120);
    }
    const sum = await R.waitScreen('summary');
    const s = JSON.parse(await R.stateJson());
    const d = late.mgrDone ? firstDiff(late.mgrDone, s) : 'no Node done state';
    R.check('late: season-5 review (no offers page) -> summary, phase done, equals Node', ids[0] === 'continue' && rv && pages.join() === 'table,awards,end' && sum && s.phase === 'done' && d === null,
      `pages ${pages.join('>')}, phase ${s.phase}${d ? '; first difference ' + d : ''}`);
    await R.pal('summary');
    await R.press('Enter');
    const back = await R.waitScreen('root');
    const ids2 = await R.rootIds();
    R.check('late: summary -> root shows VIEW SUMMARY', back && ids2[0] === 'summary', `root ${ids2.join(',')}`);
    await R.press('Escape', 1, 150);
  }
  if (late.mgrDone) {
    const ids = await inject(late.mgrDone);
    await R.pal('root-done');
    await R.press('Enter');
    const sum = await R.waitScreen('summary');
    const lg = await page.evaluate(() => __pf.career.ui.legacy);
    await R.pal('summary-injected');
    R.check("late: phase 'done' (Node-built, injected) -> VIEW SUMMARY -> summary with a legacy grade", ids[0] === 'summary' && sum && lg && /^[SABCD]$/.test(lg.grade),
      `root ${ids.join(',')}, grade ${lg && lg.grade}`);
    await R.press('Enter'); await R.waitScreen('root');
    await R.press('Escape', 1, 200);
    const h = await R.hashes();
    R.check('after leaving the career (late screens) the boot hashes match again', sameAsBoot(h), hashDetail(h));
  }

  // ---- palette summary ------------------------------------------------------------------
  {
    const offs = R.pals.filter((p) => p.off > 0 || p.used < 3);
    R.check(`every screen palette-exact (${R.pals.length} screens)`, offs.length === 0,
      offs.length ? offs.map((p) => `${p.label}: ${p.off} off-palette px, ${p.used} colours`).join(' | ') : `${R.pals.map((p) => p.label).join(' ')}`);
    const need = ['root', 'wiz-type', 'wiz-diff', 'wiz-club', 'wiz-confirm', 'wiz-pos', 'wiz-look', 'wiz-name', 'wiz-proclub', 'hub', 'squad', 'card',
      'table', 'fixtures', 'cup', 'stats', 'transfers', 'pro', 'confirm-quicksim', 'prematch-home', 'prematch-away', 'match-home', 'result-home', 'pause-menu', 'pause-menu-tactic', 'pause-menu-sim',
      'report-home-p1', 'report-home-p2', 'review-table', 'review-awards', 'review-dev', 'review-retired', 'review-offers', 'review5-end', 'summary',
      'squad-gk-confirm', 'squad-out-of-position', 'squad-rotate-off', 'transfers-row', 'transfers-card', 'report-simulated-rest', 'root-after-hub-esc',
      'wiz-name-max', 'hub-tired', 'confirm-quicksim-tired', 'mid-stats', 'mid-prematch', 'review5-awards',
      'squad-tags', 'squad-refused', 'academy', 'academy-confirm', 'academy-upgraded', 'report-cover-p1', 'report-cover-p2', 'review-renewals',
      'review-renewals-done', 'review-renewals-refused', 'review-academy', 'review-academy-promoted', 'review-awards-money', 'review-offers-manager'];
    frameSummary(R.pals, R.check);
    const miss = need.filter((n) => !R.screens.has(n));
    R.check('screen coverage', miss.length === 0, miss.length ? 'not reached: ' + miss.join(', ') : `${need.length} required screens reached`);
  }

  R.check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  R.check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  await ctx.close();
}

// ---- main --------------------------------------------------------------------------------
const T0 = Date.now();
const late = buildLateStates();
console.log(`      Node-built late states in ${late.ms} ms (pro review offers: ${late.proReview ? late.proReview.offers.length : 0})`);
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling'],
  });
  for (const run of RUNS) {
    console.log(`\n---- ${run.tag} (${run.query}) ----`);
    try { await runSuite(browser, run, late); } catch (e) { check(`[${run.tag}] suite ran to the end`, false, String(e && e.stack || e).split('\n').slice(0, 3).join(' / ')); }
  }
} catch (e) {
  failed++;
  console.error('playtest_career crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed in ${((Date.now() - T0) / 1000).toFixed(0)} s; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
