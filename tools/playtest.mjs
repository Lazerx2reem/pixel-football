// Headless playtest: serves the folder with `python3 -m http.server`, drives the
// game in Chromium via Playwright and checks the acceptance criteria.
//
//   node tools/playtest.mjs [outDir]
//
// Dev-only (Playwright is a devDependency); the game itself has no dependencies.

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { layoutIssues, frameRecord } from './frame_check.mjs';
import { ROW, TITLE_N, TITLE_ROWS, toTitleRow, setTitleRow, toExtrasRow, extrasRow } from './menu_rows.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest'));
const PORT = 8137;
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
let page = null;
// Each key press is seen on its own frame: wait for two game frames after it (on a loaded
// machine two presses inside one slow frame would count as one).
// ESC to open the pause menu, then wait until it is open: on a slow computer a fixed wait can be
// too short, and the next key then goes to the match and not to the menu.
async function pauseKey(ms = 150) {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__pf && __pf.app.paused, null, { timeout: 5000 }).catch(() => {});
  await sleep(ms);
}
async function press(key, n = 1, ms = 60) {
  for (let i = 0; i < n; i++) {
    const f0 = await page.evaluate(() => (window.__pf ? __pf.app.frames : -1)).catch(() => -1);
    await page.keyboard.press(key);
    if (f0 >= 0) await page.waitForFunction((f) => !window.__pf || __pf.app.frames >= f + 2, f0, { timeout: 5000 }).catch(() => {});
    await sleep(ms);
  }
}
// Title row `row` (ROW.ONE 1 PLAYER, ROW.TWO 2 PLAYERS) -> team pick -> pick -> match-up -> kick-off,
// with the clubs the pickers start on. Returns the team screens seen on the way. 2 PLAYERS opens
// the VERSUS / TOGETHER VS CPU choice first: `mode` is its row (0 VERSUS, 1 TOGETHER; the cursor
// is kept for the session, so it is moved there explicitly).
async function kickOffVia(row, mode = 0) {
  await toTitleRow(page, press, row);
  const seen = [];
  await press('Enter'); seen.push(await page.evaluate(() => __pf.app.screen === 3 && __pf.teams.screen));
  if (seen[0] === 'mode') {
    const cur = await page.evaluate(() => __pf.teams.ui.mode);
    if (cur !== mode) await press(mode > cur ? 'ArrowDown' : 'ArrowUp', Math.abs(mode - cur));
    await press('Enter'); seen.push(await page.evaluate(() => __pf.app.screen === 3 && __pf.teams.screen));
  }
  await press('Enter'); seen.push(await page.evaluate(() => __pf.app.screen === 3 && __pf.teams.screen));
  await press('Enter'); seen.push(await page.evaluate(() => __pf.app.screen === 3 && __pf.teams.screen));
  await press('Enter');
  return seen.join(',');
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/index.html`); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

function stats(arr) {
  const a = Array.from(arr).filter((v) => v > 0).sort((x, y) => x - y);
  const n = a.length || 1;
  return {
    avg: a.reduce((s, v) => s + v, 0) / n,
    p50: a[Math.floor(n * 0.5)] || 0, p95: a[Math.floor(n * 0.95)] || 0, p99: a[Math.floor(n * 0.99)] || 0,
    max: a[a.length - 1] || 0,
  };
}
const f1 = (v) => v.toFixed(2);
const inp2ok = (k) => k.ui === 0 && k.p2 && !k.p1 && !k.up;

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-precise-memory-info',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  // Goal replays (phase 2.3) are off for every page of this suite; the replay checks turn them
  // on for themselves (__pf.replay.off = false).
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  page = await ctx.newPage();
  const errors = [], warnings = [], badRequests = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
    else if (m.type() === 'warning') warnings.push(m.text());
  });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', (r) => badRequests.push(r.url() + ' ' + (r.failure() ? r.failure().errorText : '')));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(r.url() + ' ' + r.status()); });

  const t0 = Date.now();
  await page.goto(URL);
  await page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 15000 });
  const loadMs = Date.now() - t0;
  check('boots to title', await page.evaluate(() => __pf.app.screen === 0 && __pf.match.mode === 'demo'), `ready in ${loadMs} ms`);
  const bootFeel = await page.evaluate(() => __pf.match.feel);
  const glInfo = await page.evaluate(() => {
    const gl = __pf.renderer.gl;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  console.log('      renderer:', glInfo);

  await sleep(1500);
  await page.screenshot({ path: resolve(OUT, '01-title.png') });

  // ---- integer scaling at several window sizes -------------------------------
  // Two views: the title / match view (320x180) and the menu view (400x225, career / teams /
  // extras, the SUMMER CUP), each with its own integer scale and letterbox. Both are checked at every size.
  const toExtras = async () => {
    await setTitleRow(page, ROW.EXTRAS);
    await press('Enter');
    await page.waitForFunction(() => __pf.app.screen === 4, null, { timeout: 5000 }).catch(() => {});
  };
  const toTitle = async () => {
    await press('Escape');
    await page.waitForFunction(() => __pf.app.screen === 0, null, { timeout: 5000 }).catch(() => {});
  };
  const sizes = [[1280, 720], [1920, 1080], [1000, 700], [1366, 768], [700, 500], [333, 200], [250, 150]];
  const scaleCheck = async (VW, VH, what) => {
    for (const [w, h] of sizes) {
      await page.setViewportSize({ width: w, height: h });
      await sleep(250);
      const r = await page.evaluate(() => {
        const { renderer: R } = __pf;
        const gl = R.gl, W = R.canvas.width, H = R.canvas.height;
        const fx = R.fx; R.fx = false;
        __pf.scene.alpha = 1; __pf.render();                         // draw, then read the back buffer in the same task
        const px = new Uint8Array(W * H * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
        const f = R.readFrame();                                      // the view presented, at its own size
        R.fx = fx;
        const s = R.viewScale, vw = R.viewW, vh = R.viewH;
        // Every game pixel must be an exact s x s block of one colour, and the
        // letterbox must be black. Rows are bottom-up in both buffers.
        let bad = 0, outside = 0;
        const oy = H - R.viewY - vh * s;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const i = (y * W + x) * 4;
          const gx = Math.floor((x - R.viewX) / s), gy = Math.floor((y - oy) / s);
          if (gx < 0 || gy < 0 || gx >= vw || gy >= vh) { if (px[i] | px[i + 1] | px[i + 2]) outside++; continue; }
          const j = (gy * vw + gx) * 4;
          if (px[i] !== f.data[j] || px[i + 1] !== f.data[j + 1] || px[i + 2] !== f.data[j + 2]) bad++;
        }
        return { W, H, s, vw, vh, fw: f.w, fh: f.h, vx: R.viewX, vy: R.viewY, bad, outside };
      });
      const expect = Math.max(1, Math.floor(Math.min(w / VW, h / VH)));
      const fits = w >= VW && h >= VH;
      check(`integer scale ${w}x${h} (${what} ${VW}x${VH})`,
        r.W === w && r.H === h && r.vw === VW && r.vh === VH && r.fw === VW && r.fh === VH &&
          r.s === expect && Number.isInteger(r.s) && r.bad === 0 && (!fits || r.outside === 0),
        `backing ${r.W}x${r.H}, view ${r.vw}x${r.vh}, scale ${r.s}x, origin ${r.vx},${r.vy}, mismatched px ${r.bad}, letterbox px lit ${r.outside}`);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(250);
  };
  await scaleCheck(320, 180, 'title view');
  await toExtras();
  await scaleCheck(400, 225, 'menu view');
  await toTitle();
  // HiDPI: backing store must follow device pixels, not CSS pixels (both views).
  {
    const ctx2 = await browser.newContext({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 2 });
    await ctx2.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
    const p2 = await ctx2.newPage();
    await p2.goto(URL);
    await p2.waitForFunction(() => window.__pf && window.__pf.app.frames > 2);
    const r = await p2.evaluate(() => ({ W: __pf.renderer.canvas.width, H: __pf.renderer.canvas.height, s: __pf.renderer.scale, m: __pf.renderer.menuScale }));
    check('hidpi backing store (dpr 2, 800x500 css)', r.W === 1600 && r.H === 1000 && r.s === 5 && r.m === 4,
      `backing ${r.W}x${r.H}, scale ${r.s}x (title / match), ${r.m}x (menus)`);
    await ctx2.close();
  }
  await sleep(300);

  // ---- palette: every output pixel is one of the 32 colours -------------------
  const palCheck = () => page.evaluate(async () => {
    const { PAL_U8 } = await import('./src/palette.js');
    const set = new Set();
    for (let i = 0; i < 32; i++) set.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
    __pf.scene.alpha = 1; __pf.render();
    const f = __pf.renderer.readFrame();
    let off = 0; const used = new Set();
    for (let i = 0, n = f.w * f.h * 4; i < n; i += 4) {
      const c = (f.data[i] << 16) | (f.data[i + 1] << 8) | f.data[i + 2];
      if (!set.has(c)) off++; else used.add(c);
    }
    return { off, used: used.size, w: f.w, h: f.h };
  });
  {
    const r = await palCheck();
    check('output quantized to the 32-colour palette', r.off === 0 && r.w === 320 && r.h === 180,
      `${r.w}x${r.h}, ${r.used} palette colours on screen, ${r.off} off-palette px`);
  }

  // ---- view size switching: every presented frame has the size of its screen --------
  // Each game frame's screen and presented view size are logged from a requestAnimationFrame
  // callback of the test's own (the game's objects are left alone, so the allocation check
  // later is not disturbed); a menu frame at 320x180 (or a title / match frame at 400x225)
  // would be a frame of the wrong size on the way in or out. Part 1 here (title -> EXTRAS ->
  // title -> team pick -> title); part 2 logs the real kick-off below (title -> pick -> pick ->
  // match-up -> match).
  const viewLogOn = async () => {
    await page.evaluate(() => {
      const log = (window.__viewLog = []);
      let last = -1;
      window.__viewLogOn = true;
      const tick = () => {
        if (!window.__viewLogOn) return;
        const R = __pf.renderer, f = __pf.app.frames;
        if (f !== last) { last = f; log.push([__pf.app.screen, R.viewW, R.viewH]); }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // a few frames of the screen we start on, so the first switch is in the log
    await page.waitForFunction(() => window.__viewLog.length >= 3, null, { timeout: 5000 }).catch(() => {});
  };
  const viewLogOff = () => page.evaluate(() => {
    window.__viewLogOn = false;
    let wrong = 0, menus = 0, others = 0, switches = 0, prev = -1;
    for (const [sc, w, h] of window.__viewLog) {
      const menu = sc === 2 || sc === 3 || sc === 4 || sc === 5;
      if (menu) menus++; else others++;
      if (menu ? !(w === 400 && h === 225) : !(w === 320 && h === 180)) wrong++;
      if (prev >= 0 && w !== prev) switches++;
      prev = w;
    }
    return { n: window.__viewLog.length, wrong, menus, others, switches };
  });
  const views = [];
  {
    await viewLogOn();
    await toExtras();
    const pal = await palCheck();
    await toTitle();
    await setTitleRow(page, ROW.ONE);
    await press('Enter');                                   // 1 PLAYER -> team pick
    const pick = await page.evaluate(() => __pf.app.screen === 3);
    await press('Escape');                                  // ESC - TITLE
    await page.waitForFunction(() => __pf.app.screen === 0, null, { timeout: 5000 }).catch(() => {});
    await sleep(200);
    const r = await viewLogOff();
    r.pick = pick; views.push(r);
    check('menu view (EXTRAS) quantized to the 32-colour palette at 400x225', pal.off === 0 && pal.w === 400 && pal.h === 225,
      `${pal.w}x${pal.h}, ${pal.used} palette colours, ${pal.off} off-palette px`);
  }

  // ---- shimmer: scrolling by one pixel must shift the image by exactly one pixel
  {
    const r = await page.evaluate(() => {
      const { scene: S, renderer: R, match: m } = __pf;
      const grab = (cx, cy) => {
        S.cx = S.pcx = cx; S.cy = S.pcy = cy; S.shake = 0;
        S.alpha = 1; S.draw(m, 0);
        return R.readLit(new Uint8Array(320 * 180 * 4));
      };
      const diff = (a, b, dx, dy) => {
        // b was drawn with the camera moved by (dx, dy): b(x, y) must equal a(x + dx, y + dy).
        let n = 0;
        for (let y = 0; y < 180 - dy; y++) for (let x = 0; x < 320 - dx; x++) {
          // readPixels rows are bottom-up
          const ia = ((179 - (y + dy)) * 320 + (x + dx)) * 4, ib = ((179 - y) * 320 + x) * 4;
          if (a[ia] !== b[ib] || a[ia + 1] !== b[ib + 1] || a[ia + 2] !== b[ib + 2]) n++;
        }
        return n;
      };
      let worst = 0, intCam = true;
      for (const [cx, cy] of [[40, 60], [128, 86], [200, 120], [17, 3]]) {
        const a = grab(cx, cy);
        intCam = intCam && Number.isInteger(S.camX) && Number.isInteger(S.camY);
        worst = Math.max(worst, diff(a, grab(cx + 1, cy), 1, 0), diff(a, grab(cx, cy + 1), 0, 1), diff(a, grab(cx + 3, cy + 2), 3, 2));
      }
      // sub-pixel camera targets must still land on whole pixels
      const a = grab(100.2, 50.4), b = grab(100.45, 50.3);
      let same = true; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { same = false; break; }
      S.snap(m, null);
      return { worst, intCam, same };
    });
    check('no shimmer while the camera scrolls', r.worst === 0 && r.intCam && r.same,
      `pixels that changed under a pure scroll: ${r.worst}; whole-pixel camera: ${r.intCam}`);
  }

  // ---- frame time on the title screen ---------------------------------------
  await sleep(4600);
  {
    const r = await page.evaluate(() => ({ f: Array.from(__pf.frameMs), w: Array.from(__pf.workMs) }));
    const f = stats(r.f), w = stats(r.w);
    console.log(`      title: frame avg ${f1(f.avg)} ms p95 ${f1(f.p95)} max ${f1(f.max)} | work avg ${f1(w.avg)} ms p99 ${f1(w.p99)} max ${f1(w.max)}`);
    check('title: 60 fps', f.avg < 17.2 && f.p95 < 20, `avg ${f1(f.avg)} ms, p95 ${f1(f.p95)} ms`);
  }

  // ---- title -> match ---------------------------------------------------------
  {
    // the rows of src/titlemenu.js, in order: UP from the first wraps to the last, DOWN from
    // the last to the first
    const rows = [];
    await setTitleRow(page, 0);
    await press('ArrowUp'); rows.push(await page.evaluate(() => __pf.app.menu));        // wraps to the last
    await press('ArrowDown'); rows.push(await page.evaluate(() => __pf.app.menu));
    await press('ArrowDown', TITLE_N - 2); rows.push(await page.evaluate(() => __pf.app.menu));
    await press('ArrowDown'); rows.push(await page.evaluate(() => __pf.app.menu));
    await press('ArrowDown'); rows.push(await page.evaluate(() => __pf.app.menu));
    const want = [TITLE_N - 1, 0, TITLE_N - 2, TITLE_N - 1, 0].join();
    const shown = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s));
    const labels = TITLE_ROWS.map((t) => t.label);
    const inOrder = labels.every((l, i) => shown.indexOf(l) >= 0 && (i === 0 || shown.indexOf(l) > shown.indexOf(labels[i - 1])));
    check(`menu: ${TITLE_N} rows (${labels.join(', ')}), wrapping; no TEAMS row, no 5-A-SIDE line`,
      rows.join() === want && inOrder && !shown.includes('TEAMS') && !shown.some((t) => /5-A-SIDE/.test(t)), `rows ${rows.join()} (want ${want}); shown ${shown.join('|')}`);
  }
  {
    // The panel laid out from the number of rows: the title's own 8 (MOMENTS is one of them now),
    // and 7 (one row fewer, drawn through the test hook __pf.titleRows): every row and both help
    // lines inside the panel, under FIVES (y 76) and above the SOUND corner (171), no text over
    // text. (8 is all that fits: a ninth row needs the panel laid out again.)
    const res = [];
    for (const list of [null, TITLE_ROWS.filter((r) => r.id !== 'moments')]) {
      const r = await page.evaluate((list) => {
        __pf.titleRows(list);
        const L = __pf.layout();
        __pf.titleRows(null);
        return L;
      }, list);
      const t = r.items.filter((i) => i.k === 't'), body = t.filter((i) => i.y > 76 && i.y < 171);
      const n = list === null ? TITLE_N : list.length, top = Math.min(...body.map((i) => i.y)), bot = Math.max(...body.map((i) => i.y + i.h));
      const iss = layoutIssues(r.items, r.w, r.h).filter((x) => !/outside the frame/.test(x));
      const rowsDrawn = body.filter((i) => i.s !== '>' && i.s !== '<').length;
      res.push({ n, top, bot, rowsDrawn, iss });
    }
    check('title: the panel fits 7 and 8 rows (rows and help between FIVES and SOUND, no overlap)',
      res.every((x) => x.top >= 78 && x.bot <= 169 && x.rowsDrawn >= x.n + 2 && x.iss.length === 0),
      res.map((x) => `${x.n} rows: y ${x.top}..${x.bot}, ${x.rowsDrawn} texts${x.iss.length ? ', ' + x.iss.join('; ') : ''}`).join(' | '));
  }
  await toTitleRow(page, press, ROW.DIFF);
  {
    // 5 levels ROOKIE..EXPERT (default NORMAL), wrapping like the other rows
    const ds = [await page.evaluate(() => __pf.app.diff)];
    for (let i = 0; i < 3; i++) { await press('ArrowRight'); ds.push(await page.evaluate(() => __pf.app.diff)); }
    for (let i = 0; i < 5; i++) { await press('ArrowLeft'); ds.push(await page.evaluate(() => __pf.app.diff)); }
    check('menu: 5 difficulty levels, default NORMAL, wrapping', ds.join() === '2,3,4,0,4,3,2,1,0', `levels ${ds.join()}`);
  }
  while (await page.evaluate(() => __pf.app.diff) !== 1) await press('ArrowRight');   // EASY
  check('menu: difficulty selectable', await page.evaluate((d) => __pf.app.menu === d && __pf.app.diff === 1, ROW.DIFF));
  await toTitleRow(page, press, ROW.ONE);
  {
    await viewLogOn();
    const seen = await kickOffVia(ROW.ONE);
    await sleep(300);
    views.push(await viewLogOff());
    const [v1, v2] = views;
    const n = v1.n + v2.n, wrong = v1.wrong + v2.wrong;
    check('view size follows the screen: title -> EXTRAS -> title -> team pick -> title, and title -> pick -> match-up -> match; no frame at the wrong size',
      v1.pick && wrong === 0 && v1.menus > 0 && v2.menus > 0 && v1.others > 0 && v2.others > 0 && v1.switches >= 4 && v2.switches >= 2,
      `${n} frames (${v1.menus + v2.menus} menu, ${v1.others + v2.others} title / match), ${v1.switches} + ${v2.switches} size switches, wrong-size ${wrong}`);
    const r = await page.evaluate(() => ({ s: __pf.app.screen, mode: __pf.match.mode, d: __pf.match.difficulty,
      c0: !!__pf.match.teams[0].ctrl, c1: !!__pf.match.teams[1].ctrl, info: __pf.match.info.map((x) => x.name).join('-'), feel: __pf.match.feel }));
    check('title -> pick -> pick -> match-up -> match (1 player, easy, club teams)',
      seen === 'pick,pick,vs' && r.s === 1 && r.mode === '1p' && r.d === 'easy' && r.c0 && !r.c1 && r.info === 'BRK-CAS',
      `screens ${seen}; ${JSON.stringify(r)}`);
    check('feel option: on in the 1-player club match, off in the attract match', r.feel === true && bootFeel === false, `club ${r.feel}, attract ${bootFeel}`);
  }
  check('audio resumed on first input', await page.evaluate(() => !!__pf.sfx.ctx && __pf.sfx.ctx.state === 'running'));
  await sleep(700);
  await page.screenshot({ path: resolve(OUT, '02-kickoff.png') });
  await sleep(900);

  // Movement: hold D and check the controlled player runs right.
  {
    const x0 = await page.evaluate(() => { const t = __pf.match.teams[0]; return t.players[t.selected].x; });
    await page.keyboard.down('KeyD'); await page.keyboard.down('KeyK');
    await sleep(700);
    await page.screenshot({ path: resolve(OUT, '03-play.png') });
    await page.keyboard.up('KeyD'); await page.keyboard.up('KeyK');
    const x1 = await page.evaluate(() => { const t = __pf.match.teams[0]; return t.players[t.selected].x; });
    check('WASD moves the selected player', x1 > x0 + 20, `x ${f1(x0)} -> ${f1(x1)}`);
  }
  // Shooting: hold J to charge, release to shoot. The ball is placed at the selected
  // player's feet in midfield with the markers sent home, so the check cannot pass vacuously.
  {
    const before = await page.evaluate(() => {
      const m = __pf.match, t = m.teams[0], p = t.players[t.selected], b = m.ball;
      for (let i = 1; i < 5; i++) { const o = m.teams[1].players[i]; o.x = o.px = 500; o.y = o.py = 100 + i * 36; o.vx = o.vy = 0; }
      p.x = p.px = 300; p.y = p.py = 192; p.kickCd = 0; p.state = 0;
      b.x = b.px = 304; b.y = b.py = 192; b.z = 0; b.vx = b.vy = b.vz = 0; b.owner = p; b.lastTouch = p; b.out = false; b.inGoal = 0;
      return m.shots[0];
    });
    await page.keyboard.down('KeyD');
    await page.keyboard.down('KeyJ'); await sleep(450);
    const mid = await page.evaluate(() => { const m = __pf.match, t = m.teams[0], p = t.players[t.selected]; return { charge: p.charge, has: m.ball.owner === p }; });
    await page.keyboard.up('KeyJ'); await sleep(150);
    await page.keyboard.up('KeyD');
    await page.screenshot({ path: resolve(OUT, '04-shot.png') });
    const end = await page.evaluate(() => { const m = __pf.match, b = m.ball; return { shots: m.shots[0], sp: Math.hypot(b.vx, b.vy), loose: b.owner === null }; });
    check('J charges and shoots', mid.has && mid.charge > 0.2 && end.shots === before + 1,
      `charge ${f1(mid.charge)} while held, shots ${before} -> ${end.shots}, ball speed after release ${f1(end.sp)} px/s`);
  }
  // SKILL (phase 2.2): L reaches player 1's input slot (held, and pressed on its first tick)
  // and is no UI key; then a chip played through the real keyboard (L + J, D held) lifts the
  // ball high and slow.
  {
    const k = await page.evaluate(() => {
      const inp = __pf.input, s0 = inp.slots[0], s1 = inp.slots[1];
      inp.ui.fill(0);
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL', key: 'l' }));
      const ui = Array.from(inp.ui).reduce((a, v) => a + v, 0);
      inp.tick();
      const down = { skill: s0.skill, pressed: s0.skillPressed, other: s1.skill || s1.skillPressed };
      inp.tick();
      const held = { skill: s0.skill, pressed: s0.skillPressed };
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyL', key: 'l' }));
      inp.tick();
      return { ui, down, held, up: s0.skill || s0.skillPressed };
    });
    check('L is SKILL for player 1 (held + pressed on the first tick, then held only, cleared on release); no UI action',
      k.ui === 0 && k.down.skill && k.down.pressed && !k.down.other && k.held.skill && !k.held.pressed && !k.up, JSON.stringify(k));
    await page.evaluate(() => {
      const m = __pf.match, t = m.teams[0], p = t.players[t.selected], b = m.ball;
      for (let i = 1; i < 5; i++) { const o = m.teams[1].players[i]; o.x = o.px = 500; o.y = o.py = 100 + i * 36; o.vx = o.vy = 0; }
      p.x = p.px = 380; p.y = p.py = 192; p.vx = p.vy = 0; p.kickCd = 0; p.state = 0;
      b.x = b.px = 384; b.y = b.py = 192; b.z = 0; b.vx = b.vy = b.vz = 0; b.owner = p; b.lastTouch = p; b.out = false; b.inGoal = 0;
      window.__chipTrack = { on: true, z: 0, vh: 0, chip: false, kicked: false };
      const tr = window.__chipTrack;
      const f = () => {
        const bb = __pf.match.ball;
        if (bb.owner === null && !tr.kicked) { tr.kicked = true; tr.vh = Math.hypot(bb.vx, bb.vy); tr.chip = bb.chip; }
        if (tr.kicked && bb.z > tr.z) tr.z = bb.z;
        if (tr.on) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
    });
    const shots0 = await page.evaluate(() => __pf.match.shots[0]);
    await page.keyboard.down('KeyD');
    await page.keyboard.down('KeyL'); await page.keyboard.down('KeyJ'); await sleep(250);
    await page.keyboard.up('KeyJ'); await page.keyboard.up('KeyL');
    await sleep(500);
    await page.keyboard.up('KeyD');
    await page.screenshot({ path: resolve(OUT, '04b-chip.png') });
    await sleep(400);
    const c = await page.evaluate(() => { const t = window.__chipTrack; t.on = false; return { z: t.z, vh: t.vh, chip: t.chip, kicked: t.kicked, shots: __pf.match.shots[0] }; });
    check('L + J in a live match plays a chip: the ball goes up high and slow', c.kicked && c.chip && c.z > 20 && c.vh < 185 && c.shots === shots0 + 1,
      `peak ${f1(c.z)} px (keeper reach 20), horizontal ${f1(c.vh)} px/s (driven shots start at 185), shots ${shots0} -> ${c.shots}`);
  }
  // Pause / resume. The panel (6.6a) in a 1-player club match, where fatigue, tactics and subs are
  // on: RESUME, TACTIC, SUBS, QUIT TO TITLE; ENTER on RESUME resumes (and is no shot: 1b guard).
  {
    const on = await page.evaluate(() => ({ sta: __pf.match.stamina, tac: __pf.match.tactics !== null, bench: __pf.match.bench !== null && __pf.match.bench.n.join() }));
    check('1-player club match: fatigue, tactics and the bench on', on.sta && on.tac && on.bench === '3,3', JSON.stringify(on));
    await pauseKey(200);
    const t1 = await page.evaluate(() => ({ p: __pf.app.paused, t: __pf.app.ticks }));
    await sleep(400);
    const t2 = await page.evaluate(() => __pf.app.ticks);
    const L = await page.evaluate(() => __pf.layout());
    const rows = L.items.filter((i) => i.k === 't').map((i) => i.s).join('|');
    const iss = layoutIssues(L.items, L.w, L.h);
    await page.screenshot({ path: resolve(OUT, '05-pause.png') });
    check('pause panel (1 player): RESUME, TACTIC BALANCED, SUBS, QUIT TO TITLE; no overlapping or out-of-frame text',
      /PAUSED\|RESUME\|(>\|<\|)?TACTIC\|BALANCED\|SUBS\|QUIT TO TITLE/.test(rows) && !/SIM/.test(rows) && iss.length === 0, `${rows}; ${iss.slice(0, 3).join('; ')}`);
    const sh0 = await page.evaluate(() => __pf.match.shots[0]);
    await page.keyboard.press('Enter'); await sleep(200);
    const t3 = await page.evaluate(() => ({ p: __pf.app.paused, t: __pf.app.ticks, ch: __pf.match.teams[0].players[__pf.match.teams[0].selected].charge, sh: __pf.match.shots[0] }));
    check('pause freezes the sim, resume continues', t1.p && t2 === t1.t && !t3.p && t3.t > t2);
    check('ENTER on RESUME resumes without a shot', t3.sh === sh0 && !(t3.ch > 0), JSON.stringify(t3));
  }
  // TACTIC (6.6a): DOWN to the row; ENTER cycles it and does not resume, LEFT / RIGHT too; UP / DOWN
  // wrap. The pick applies when play resumes (PAUSE): team.skill is that profile of the side's three
  // (by identity), and the HUD notes "<TEAM> GO <TACTIC>".
  {
    const st = () => page.evaluate(() => {
      const m = __pf.match, tc = m.tactics;
      return { p: __pf.app.paused, i: __pf.app.pauseIdx, k: __pf.app.tacPick, cur: tc.cur[0], skill: tc.sets[0].indexOf(m.teams[0].skill) };
    });
    const s0 = await page.evaluate(() => ({ cur: __pf.match.tactics.cur[0], cpu: Array.from(__pf.match.tactics.cpu), skill: __pf.match.tactics.sets[0].indexOf(__pf.match.teams[0].skill) }));
    await pauseKey();
    const seq = [];
    await press('ArrowUp'); seq.push(await st());        // wraps to QUIT TO TITLE
    await press('ArrowDown'); seq.push(await st());      // RESUME
    await press('ArrowDown'); seq.push(await st());      // TACTIC
    await press('Enter'); seq.push(await st());          // ATTACKING, still paused
    await press('Enter'); seq.push(await st());          // DEFENSIVE
    await press('ArrowLeft'); seq.push(await st());      // ATTACKING
    const L = await page.evaluate(() => __pf.layout());
    const rows = L.items.filter((i) => i.k === 't').map((i) => i.s).join('|');
    const iss = layoutIssues(L.items, L.w, L.h);
    await page.screenshot({ path: resolve(OUT, '05b-pause-tactic.png') });
    const want = [[3, 1], [0, 1], [1, 1], [1, 2], [1, 0], [1, 2]];
    const seqOk = seq.every((s, j) => s.p && s.i === want[j][0] && s.k === want[j][1] && s.cur === 1 && s.skill === 1);
    check('pause: UP / DOWN wrap; ENTER and LEFT / RIGHT on TACTIC cycle it without resuming; nothing applies while paused',
      s0.cur === 1 && s0.skill === 1 && s0.cpu.join() === '0,1' && seqOk && /TACTIC\|ATTACKING/.test(rows) && iss.length === 0,
      `start ${JSON.stringify(s0)}; ${seq.map((s) => `${s.i}/${s.k}/${s.cur}${s.p ? '' : ' resumed'}`).join(' ')}; ${iss.slice(0, 2).join('; ')}`);
    await page.keyboard.press('Escape'); await sleep(120);
    const a = await page.evaluate(() => {
      const m = __pf.match, tc = m.tactics, L = __pf.layout();
      return { p: __pf.app.paused, cur: tc.cur[0], same: m.teams[0].skill === tc.sets[0][2],
        note: L.items.filter((i) => i.k === 't').map((i) => i.s).join('|') };
    });
    check('PAUSE resumes and applies the pick: team.skill is the ATTACKING profile; the HUD says BRK GO ATTACKING',
      !a.p && a.cur === 2 && a.same && /BRK\|GO\|ATTACKING/.test(a.note), JSON.stringify(a));
    await page.screenshot({ path: resolve(OUT, '05c-tactic-note.png') });
  }
  // SUBS (6.6b): the pause menu's SUBS row opens the panel (the five on the pitch with their
  // stamina, the bench); DOWN to the forward, ENTER: who comes on (the cursor on the first man who
  // can); the keeper is refused for him; the forward, ENTER: CONFIRM shows the call; ENTER queues it
  // (the panel stays, the pick listed). Palette-exact 320x180, layout clean, its rows tap (hitRow).
  // ESC steps back to the pause menu; P on the panel resumes, and no shot (1b guard). The sub is
  // made at the next stoppage (a free kick, forced): the newcomer's sheet (painted at kick-off in
  // the club's kit), name and the call on the HUD.
  {
    const S = () => page.evaluate(() => ({ p: __pf.app.paused, open: __pf.app.subsOpen, step: __pf.app.subStep, idx: __pf.app.subIdx, off: __pf.app.subOff, on: __pf.app.subOn,
      msg: __pf.app.subMsg, qn: __pf.match.bench.qn[0], qgi: __pf.match.bench.qgi[0], qin: __pf.match.bench.qin[0], made: __pf.match.bench.made[0] }));
    const texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    const B = await page.evaluate(() => { const b = __pf.match.bench; return { pos: Array.from(b.pos.slice(0, 3)), sheet: Array.from(b.sheet.slice(0, 3)), name: b.name.slice(10, 13), cpu: Array.from(b.cpu), off: __pf.match.pname[4] }; });
    await pauseKey();
    await press('ArrowDown', 2);
    const r0 = await page.evaluate(() => ({ i: __pf.app.pauseIdx, row: __pf.app.pRows[__pf.app.pauseIdx] }));
    await press('Enter');
    const s0 = await S();
    const L0 = await page.evaluate(async () => {
      const { HIT } = await import('./src/ui.js');
      const L = __pf.layout();
      const rows = [];
      for (let i = 0; i < HIT.n; i++) rows.push([HIT.kind[i], HIT.sel[i], HIT.y[i]]);
      return { L, rows };
    });
    const iss = layoutIssues(L0.L.items, L0.L.w, L0.L.h);
    const t0 = L0.L.items.filter((i) => i.k === 't').map((i) => i.s).join('|');
    const fr0 = await frameRecord(page, 'subs panel');
    await page.screenshot({ path: resolve(OUT, '05e-subs-panel.png') });
    const hitRows = L0.rows.filter((h) => h[0] === 0), hitKeys = L0.rows.filter((h) => h[0] === 3);
    check('SUBS row opens the panel: SUBSTITUTIONS, SUBS LEFT 3, the five ON THE PITCH with stamina bars, the BENCH; palette-exact 320x180, no overlapping text; 5 rows tap, the first selected; ENTER / ESC prompts',
      r0.i === 2 && r0.row === 2 && s0.p && s0.open && s0.step === 0 && s0.idx === 0 && /SUBSTITUTIONS\|SUBS LEFT\|#\|ON THE PITCH\|BENCH/.test(t0) && t0.includes(B.off) && B.name.every((n) => t0.includes(n)) &&
        L0.L.items.filter((i) => i.s === 'stamina').length === 5 && iss.length === 0 && fr0.off === 0 && fr0.sizeOk &&
        hitRows.length === 5 && hitRows[0][1] === 1 && hitRows.slice(1).every((h) => h[1] === 0) && hitKeys.length === 2,
      `row ${JSON.stringify(r0)}, ${JSON.stringify(s0)}; ${t0.slice(0, 160)}; off-palette ${fr0.off}, ${fr0.w}x${fr0.h}; hit rows ${hitRows.length} keys ${hitKeys.length}; ${iss.slice(0, 2).join('; ')}`);
    await press('ArrowDown', 4);                              // the forward in slot 4
    await press('Enter');                                     // who comes on?
    const s1 = await S();
    const k = B.pos.indexOf(0), f = B.pos.indexOf(2);
    await press('ArrowDown', (k - s1.idx + 3) % 3);           // to the keeper
    await press('Enter');
    const s2 = await S(), t2 = await texts();
    await press('ArrowDown', (f - k + 3) % 3);                // to the forward
    await press('Enter');                                     // CONFIRM
    const s3 = await S(), t3 = await texts();
    const call = `SUB: ${B.name[f]} ON, ${B.off} OFF`;
    await page.screenshot({ path: resolve(OUT, '05f-subs-confirm.png') });
    await press('Enter');                                     // queued
    const s4 = await S(), t4 = await texts();
    check('SUBS panel: pick the forward off, the keeper refused for him (A KEEPER ONLY FOR A KEEPER), the forward on; CONFIRM shows the call; ENTER queues it (ON AT THE NEXT STOPPAGE), still paused',
      s1.step === 1 && s1.off === 4 && s1.idx === B.pos.findIndex((x) => x !== 0) && s2.step === 1 && /A KEEPER ONLY FOR A KEEPER/.test(t2) &&
        s3.step === 2 && s3.on === 10 + f && t3.includes(call) && /CONFIRM/.test(t3) &&
        s4.p && s4.open && s4.step === 0 && s4.qn === 1 && s4.qgi === 4 && s4.qin === 10 + f && s4.made === 0 && /ON AT THE NEXT STOPPAGE/.test(t4) && t4.includes(call),
      `${JSON.stringify([s1, s2, s3, s4].map((x) => [x.step, x.idx, x.off, x.on, x.qn, x.msg]))}; call ${call}`);
    // ESC: back to the pause menu (still paused); SUBS again, then P resumes from the panel, no shot
    await press('Escape');
    const s5 = await S();
    await press('Enter');
    const s6 = await S();
    const sh0 = await page.evaluate(() => __pf.match.shots[0]);
    await press('KeyP', 1, 200);
    const s7 = await S();
    const t7 = await page.evaluate(() => ({ t: __pf.app.ticks, ch: __pf.match.teams[0].players[__pf.match.teams[0].selected].charge, sh: __pf.match.shots[0] }));
    await sleep(200);
    const t8 = await page.evaluate(() => __pf.app.ticks);
    check('SUBS panel: ESC steps back to the pause menu; P on the panel resumes play (no shot); the pick waits in the queue',
      !s5.open && s5.p && s6.open && s6.step === 0 && !s7.p && !s7.open && t8 > t7.t && t7.sh === sh0 && !(t7.ch > 0) && s7.qn === 1 && s7.made === 0,
      JSON.stringify({ s5: [s5.p, s5.open], s6: [s6.p, s6.open], s7: [s7.p, s7.open, s7.qn], t7, t8 }));
    // the next stoppage: a free kick (forced), then the restart makes the sub
    const sub = await page.evaluate(async () => {
      const { ST } = __pf, m = __pf.match, p = m.players[4];
      const fouled = __pf.forceFoul(false, 1);
      let g = 0, mid = 0;
      while (m.bench.made[0] === 0 && m.state !== ST.FULLTIME && g++ < 2000) { if (m.state === ST.HALFTIME) m.skip = true; __pf.step(1); }
      const spec = __pf.app.teamSpec, kit = spec.benchKits[p.sheet - 10] || null;   // (null: the sub was not made - the check fails, the suite goes on)
      const ctx = __pf.atlasCanvas.getContext('2d'), K = __pf.KIT, c = K.cell[p.sheet];
      const d = ctx.getImageData(K.x[p.sheet], K.y[p.sheet], 12 * c, 3 * c).data;
      const { PAL_U8 } = await import('./src/palette.js');
      const s = kit !== null ? kit.shirt : -1;
      let px = 0;
      for (let j = 0; s >= 0 && j < d.length; j += 4) if (d[j + 3] === 255 && d[j] === PAL_U8[s * 3] && d[j + 1] === PAL_U8[s * 3 + 1] && d[j + 2] === PAL_U8[s * 3 + 2]) px++;
      __pf.scene.snap(m, p);
      const L = __pf.layout();
      return { fouled, made: m.bench.made[0], same: m.players[4] === p, sheet: p.sheet, name: m.pname[4], sta: p.sta, state: m.state, px,
        text: L.items.filter((i) => i.k === 't').map((i) => i.s).join('|'), mid };
    });
    await page.screenshot({ path: resolve(OUT, '05g-sub-call.png') });
    check('the sub at the next stoppage (a free kick): same player object, the bench sheet (painted at kick-off in the club kit), his name; the HUD calls it',
      sub.made === 1 && sub.same && sub.sheet === B.sheet[f] && sub.name === B.name[f] && sub.px > 0 && sub.text.includes('BRK|' + call),
      `${JSON.stringify(Object.assign({}, sub, { text: sub.text.slice(0, 120) }))}`);
  }
  // The stamina bar (6.6a) over the human's selected player: full at the start, shorter after
  // a long sprint (K held, sim ticks run straight off until he is down to 0.97 or 120 s have gone;
  // auto-switch off until the bar has been read, so the selection stays on the one who sprints:
  // put back straight after the sprint, the play of the next moment could move it to a fresher
  // player before the bar was looked at), its fill the player's stamina. (0.97: about 35 s of sprinting at STAMINA.sprint 0.0010, as 0.95 was at the
  // faster drain before it.)
  {
    const bar = () => page.evaluate(() => {
      const m = __pf.match, t = m.teams[0], p = t.players[t.selected], L = __pf.layout();
      const g = L.items.filter((i) => i.s === 'stamina'), f = L.items.filter((i) => i.s === 'stamina-fill');
      const k = Math.min(1, Math.max(0, (p.sta - 0.85) / 0.15));
      return { n: g.length, fill: f.length ? f[0].w : -1, want: Math.round(7 * k), sta: p.sta };
    });
    const b0 = await bar();
    const run = await page.evaluate(() => {
      const dn = __pf.input.down, m = __pf.match, t = m.teams[0], as = t.autoSwitch;
      t.autoSwitch = false;
      let low = 1, i = 0;
      for (; i < 7200 && t.players[t.selected].sta > 0.97; i++) {
        dn[10] = 1;                                           // K: sprint
        dn[3] = ((i / 90) | 0) % 2 === 0 ? 1 : 0; dn[1] = 1 - dn[3];   // D / A in turn
        if (m.state === __pf.ST.HALFTIME) m.skip = true;
        __pf.step(1);
        for (const q of t.players) if (!q.keeper && q.sta < low) low = q.sta;
      }
      dn[10] = 0; dn[3] = 0; dn[1] = 0;
      return { low, ticks: i, as };
    });
    await sleep(100);
    const b1 = await bar();
    await page.screenshot({ path: resolve(OUT, '05d-stamina-bar.png') });
    await page.evaluate((as) => { __pf.match.teams[0].autoSwitch = as; }, run.as);
    check('stamina bar: one, over the selected player; full at the start, shorter after a long sprint, its fill the stamina',
      b0.n === 1 && b0.fill === 7 && b1.n === 1 && b1.fill === b1.want && b1.fill <= 6 && b1.sta < 0.975,
      `start ${JSON.stringify(b0)}, after ${JSON.stringify(b1)} (${run.ticks} ticks), lowest outfielder ${run.low.toFixed(3)}`);
  }
  // 50-50 feedback (prio item 3, src/possession.js). The tracker on this match, the ball and the
  // players put in place by hand (the sim is not stepped): a pass to a team-mate with nobody near
  // does not fire, nor one played with an opponent at the passer's side (the ball fast); a
  // turnover does (the winner is the new owner); a slow loose ball with both sides at it, kept by
  // the side that had it, does; a stoppage does not. Then live frames: the CPU's forward takes the
  // ball off the human's man: the HUD shows "<TEAM> BALL" and his name in the team colour, and the
  // ring at his feet, palette-exact; gone a second later.
  {
    const r = await page.evaluate(async () => {
      const { createPossession, trackPossession } = await import('./src/possession.js');
      const m = __pf.match, { ST } = __pf, b = m.ball;
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) { if (m.state === ST.HALFTIME) m.skip = true; __pf.step(1); }
      const pt = createPossession(); let f = 0;
      const tr = () => trackPossession(pt, m, ++f, f);
      const A = m.teams[0].players[3], A2 = m.teams[0].players[4], O = m.teams[1].players[3];
      for (const p of m.players) { p.x = p.px = 100 + p.gi * 30; p.y = p.py = 80; }
      A.x = A.px = 200; A.y = A.py = 200; A2.x = A2.px = 290; A2.y = A2.py = 200; O.x = O.px = 250; O.y = O.py = 280;
      const own = (p) => { b.owner = p; b.x = p.x + 4; b.y = p.y; b.z = 0; b.vx = 0; b.vy = 0; };
      const loose = (x, y, vx) => { b.owner = null; b.x = x; b.y = y; b.z = 0; b.vx = vx; b.vy = 0; };
      own(A); tr(); tr(); tr();
      loose(A.x + 8, A.y, 150); tr(); loose(A2.x - 8, A2.y, 60); tr(); own(A2); tr();
      const pass = { wins: pt.wins, who: pt.who };
      O.x = O.px = A2.x + 6; O.y = O.py = A2.y + 2;                 // pressed as he passes
      loose(A2.x + 7, A2.y, -170); tr();
      O.x = O.px = 250; O.y = O.py = 280;
      loose(A.x + 8, A.y, -50); tr(); own(A); tr();
      const pressed = { wins: pt.wins, who: pt.who };
      loose(A.x + 10, A.y, 80); tr(); own(O); tr();                  // a turnover
      const turn = { wins: pt.wins, who: pt.who === O };
      A.x = A.px = O.x - 6; A.y = A.py = O.y;                         // both at a slow loose ball
      loose(O.x + 1, O.y, 30); tr(); own(O); tr();
      const kept = { wins: pt.wins };
      loose(O.x + 3, O.y, 30); tr(); A.x = A.px = 400; own(A); tr();  // won back by team 0
      const back = { wins: pt.wins, who: pt.who === A };
      // a stoppage hands the ball over: no tag
      const st0 = m.state; m.state = ST.DEAD; own(O); tr(); m.state = st0; tr(); tr();
      const stop = { wins: pt.wins, who: pt.who };
      return { pass, pressed, turn, kept, back, stop };
    });
    check('50-50 tracker: no tag for a pass to a team-mate (nobody near, or pressed only as he kicked it); a turnover, a 50-50 kept and one won back each tag the new owner; a stoppage none',
      r.pass.wins === 0 && r.pass.who === null && r.pressed.wins === 0 && r.turn.wins === 1 && r.turn.who && r.kept.wins === 2 && r.back.wins === 3 && r.back.who && r.stop.wins === 3,
      JSON.stringify(r));
    // the HUD, live: a real turnover in running frames
    const live = await page.evaluate(async () => {
      const { takeBall } = await import('./src/sim/match.js');
      const m = __pf.match, { ST } = __pf, F = 1000 / 60;
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) { if (m.state === ST.HALFTIME) m.skip = true; __pf.step(1); }
      const t = m.teams[0], A = t.players[t.selected], O = m.teams[1].players[3];
      A.x = A.px = 260; A.y = A.py = 190; O.x = O.px = 300; O.y = O.py = 196;
      // (nobody else near: the tracker's check above left the human side's second forward a step
      // from where O stands now, and when he is not the selected player he tackles O at once: no
      // frame ever shows O with the ball. Which player is selected here depends on the play before.)
      for (const q of m.players) if (q !== A && q !== O) { q.x = q.px = 100 + q.gi * 30; q.y = q.py = 80; }
      for (const q of m.players) q.kickCd = 1;
      takeBall(m, A);
      __pf.drive(3, F);
      const w0 = __pf.poss.wins;
      takeBall(m, O);
      __pf.drive(4, F);
      window.__possO = O;                      // (a test-page global: the later check compares)
      __pf.scene.snap(m, O);
      const L = __pf.layout();
      return { w0, w1: __pf.poss.wins, who: __pf.poss.who === O, team: m.info[1].name, name: m.pname ? m.pname[O.gi] : '',
        text: L.items.filter((i) => i.k === 't').map((i) => i.s), ring: L.items.some((i) => i.s === 'poss-ring'), plate: L.items.some((i) => i.k === 't' && i.s === 'BALL' && i.y === 6) };
    });
    const pal = await palCheck();
    await page.screenshot({ path: resolve(OUT, '05h-fifty-fifty.png') });
    // (70 frames on: that tag is gone - no tag, or a newer win's own, the AI playing on)
    const later = await page.evaluate(() => {
      __pf.drive(70, 1000 / 60); const L = __pf.layout(), w = __pf.poss.who;
      return { who: w === null ? null : w === window.__possO ? 'same' : 'other', wins: __pf.poss.wins, plate: L.items.some((i) => i.k === 't' && i.s === 'BALL' && i.y === 6) };
    });
    check('50-50 HUD: a turnover in live frames shows "<TEAM> BALL" and the winner\'s name top left with the ring at his feet, palette-exact; gone after a second',
      live.w1 === live.w0 + 1 && live.who && live.text.includes(live.team) && live.text.includes('BALL') && (!live.name || live.text.includes(live.name)) &&
      live.ring && live.plate && pal.off === 0 && ((later.wins === live.w1 && later.who === null && !later.plate) || later.wins > live.w1), JSON.stringify(Object.assign({}, live, { text: live.text.slice(0, 8), off: pal.off, later })));
  }
  // The keeper's distribution (prio item 5): the human side's keeper given the ball in his hands in
  // live play. While he holds it the HUD draws the arrow to his planned receiver (its head by the
  // receiver's feet) and a power bar that grows; he passes to the receiver the arrow showed last; the
  // bar then shows the strength he gave it; palette-exact.
  {
    const r = await page.evaluate(async () => {
      const { takeBall } = await import('./src/sim/match.js');
      const m = __pf.match, { ST } = __pf, F = 1000 / 60;
      let g = 0; while (m.state !== ST.PLAY && g++ < 900) { if (m.state === ST.HALFTIME) m.skip = true; __pf.step(1); }
      const k = m.teams[0].players[0];
      for (const q of m.teams[1].players) if (!q.keeper) { q.x = q.px = k.x + 200 * m.teams[0].side; }
      k.holding = true; takeBall(m, k);
      const marks = () => { const L = __pf.layout(); return { a: L.items.find((i) => i.s === 'keeper-arrow'), p: L.items.find((i) => i.s === 'keeper-power') }; };
      __pf.drive(8, F);
      const plan0 = k.ai.passTo, m0 = marks();
      const q = plan0, cam = { x: __pf.scene.camX, y: __pf.scene.camY };
      const tip = m0.a ? Math.hypot(m0.a.x - (Math.round(q.x) - cam.x), m0.a.y - (Math.round(q.y) - cam.y)) : -1;
      __pf.drive(20, F);
      const m1 = marks();
      return { holding: m.ball.owner === k && k.holding, plan: plan0 ? plan0.gi : -1, tip, p0: m0.p ? m0.p.w : -1, p1: m1.p ? m1.p.w : -1, arrow1: !!m1.a };
    });
    const pal = await palCheck();
    await page.screenshot({ path: resolve(OUT, '05i-keeper-arrow.png') });
    const rel = await page.evaluate(async () => {
      const { takeBall } = await import('./src/sim/match.js');
      const m = __pf.match, k = m.teams[0].players[0], { ST } = __pf, F = 1000 / 60;
      // (the match runs on while the picture above is read: on a slow computer he has let go by
      // now. He is then given the ball again, as above, so the release is watched from its start.)
      if (m.ball.owner !== k) {
        let g = 0; while (m.state !== ST.PLAY && g++ < 900) { if (m.state === ST.HALFTIME) m.skip = true; __pf.step(1); }
        for (const q of m.teams[1].players) if (!q.keeper) { q.x = q.px = k.x + 200 * m.teams[0].side; }
        k.holding = true; takeBall(m, k);
        __pf.drive(8, F);
      }
      let last = k.ai.passTo, n = 0, seq = m.passSeq;
      while (m.ball.owner === k && m.state === ST.PLAY && n++ < 240) { last = k.ai.passTo; __pf.drive(1, F); }
      const L = __pf.layout(), p = L.items.find((i) => i.s === 'keeper-power');
      return { frames: n, passed: m.passSeq === seq + 1 && m.passFrom === k, to: m.passTarget ? m.passTarget.gi : -1, last: last ? last.gi : -1,
        bar: p ? p.w : -1, rel: __pf.keeperW.rel === k, arrow: L.items.some((i) => i.s === 'keeper-arrow') };
    });
    await page.screenshot({ path: resolve(OUT, '05j-keeper-release.png') });
    check('keeper distribution: holding the ball, an arrow to his planned receiver (head by his feet) and a power bar that grows; palette-exact; he passes to the receiver it showed; after the release the bar shows the strength, the arrow gone',
      r.holding && r.plan >= 0 && r.tip >= 0 && r.tip <= 8 && r.p1 > r.p0 && r.p1 > 0 && r.arrow1 && pal.off === 0 &&
      rel.passed && rel.to === rel.last && rel.bar > 0 && rel.rel && !rel.arrow,
      JSON.stringify({ r, off: pal.off, rel }));
  }
  // Mute toggles; T no longer toggles the scanlines (it is the team key in a match; the effect is
  // SETTINGS -> SCREEN EFFECTS, tools/playtest_extras.mjs).
  {
    await page.keyboard.press('KeyM'); await page.keyboard.press('KeyT'); await sleep(120);
    const a = await page.evaluate(() => ({ m: __pf.sfx.muted, fx: __pf.renderer.fx }));
    await page.keyboard.press('KeyM'); await page.keyboard.press('KeyT'); await sleep(120);
    const b = await page.evaluate(() => ({ m: __pf.sfx.muted, fx: __pf.renderer.fx }));
    check('M toggles the sound; T leaves the scanlines alone', a.m === true && a.fx === true && b.m === false && b.fx === true, JSON.stringify([a, b]));
  }

  // ---- frame time + allocations during live play ------------------------------
  {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    // Warm the JIT first, off the clock: five matches of sim ticks with random pad-mashing
    // on the human side and a few thousand draws, then 12 s of the same scripted play that
    // is measured afterwards. (Why: see the note above the allocation check below. Five, not
    // two: a function V8 deoptimises near the end of the warm-up - a branch seen for the first
    // time - stays unoptimised, boxing its numbers, for ~30 s or more of real-time play.)
    await page.evaluate(() => {
      const mode = __pf.app.mode, dn = __pf.input.down, la = __pf.input.latch;
      let seed = 12345;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const club = __pf.app.teams;
      for (let k = 0; k < 5; k++) {
        __pf.startTeams(club); let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {                 // keys: W A S D = 0..3, Space 8, J 9, K 10, L 28 (SKILL)
            dn[0] = dn[1] = dn[2] = dn[3] = 0;
            if (rnd() < 0.85) { dn[(rnd() * 4) | 0] = 1; if (rnd() < 0.4) dn[(rnd() * 4) | 0] = 1; }
            dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
            dn[10] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[10] = 1;
            const sk = dn[28];
            dn[28] = rnd() < 0.25 ? 1 : 0; if (dn[28] && !sk) la[28] = 1;
            if (rnd() < 0.25) la[8] = 1;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      dn.fill(0); la.fill(0);
      __pf.startTeams(club);
    });
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    // run around, pass, tackle, shoot, and the skill moves (L: through-balls, chips, one-twos):
    // 0.5 s per step
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = keys[i % 4];
        await page.keyboard.down(k);
        if (i % 6 === 0) { await page.keyboard.down('KeyL'); await page.keyboard.press('Space'); await page.keyboard.up('KeyL'); }
        else if (i % 3 === 0) await page.keyboard.press('Space');
        if (i % 4 === 1) {
          const chip = i % 8 === 1;
          if (chip) await page.keyboard.down('KeyL');
          await page.keyboard.down('KeyJ'); await sleep(250); await page.keyboard.up('KeyJ');
          if (chip) await page.keyboard.up('KeyL');
        }
        if (i % 4 === 2) await page.keyboard.press('KeyL');
        if (i % 4 === 3) await page.keyboard.press('KeyK');
        await sleep(i % 4 === 1 ? 250 : 500);
        await page.keyboard.up(k);
      }
    };
    await play(24);
    // the measured match has a sub made (6.6b): queued, then a forced free kick restarts play with it
    const subMade = await page.evaluate(async () => {
      const { queueSub } = await import('./src/sim/match.js');
      __pf.startTeams(__pf.app.teams);
      const m = __pf.match, f = Array.from(m.bench.pos.slice(0, 3)).indexOf(2);
      queueSub(m, 0, 4, 10 + f);
      __pf.forceFoul(false, 1);
      let g = 0;
      while (m.bench.made[0] === 0 && g++ < 600) __pf.step(1);
      return m.bench.made[0];
    });
    await sleep(1500);
    const club = await page.evaluate(() => ({ mode: __pf.match.mode, info: __pf.match.info.map((x) => x.name).join('-'), names: !!__pf.match.pname, fouls: __pf.match.fouls !== null, vs: __pf.match.stamina && __pf.match.tactics !== null }));
    club.subs = subMade;
    await page.evaluate(() => { __pf.frameMs.fill(0); __pf.app.profile = false; });

    // Three 6 s windows of live play. Sampled allocations are attributed to our own
    // source files; audio nodes and DOM key events are per sound / per key press, not per
    // frame, and are counted separately.
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const windows = [];
    for (let i = 0; i < 3; i++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await play(12);
      const prof = await cdp.send('HeapProfiler.stopSampling');
      const fr1 = await page.evaluate(() => __pf.app.frames);
      const mine = new Map(); let total = 0;
      (function walk(n) {
        const cf = n.callFrame;
        total += n.selfSize;
        if (cf.url.includes('/src/') && n.selfSize > 0) {
          const key = `${cf.url.split('/src/')[1]}:${cf.functionName || '(anon)'}:${cf.lineNumber + 1}`;
          mine.set(key, (mine.get(key) || 0) + n.selfSize);
        }
        for (const c of n.children || []) walk(c);
      })(prof.profile.head);
      const all = [...mine.entries()].sort((x, y) => y[1] - x[1]);
      const hotBytes = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
      const evBytes = all.filter(([k]) => isEvent(k)).reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      windows.push({ frames, hotBytes, evBytes, total, perFrame: hotBytes / frames, top: all.slice(0, 4) });
    }
    const fms = await page.evaluate(() => Array.from(__pf.frameMs));
    // JS work per frame, measured separately so the timer calls stay out of the samples above
    await page.evaluate(() => { __pf.workMs.fill(0); __pf.app.profile = true; });
    await play(4);
    const wms = await page.evaluate(() => Array.from(__pf.workMs));
    const f = stats(fms), w = stats(wms);
    console.log(`      match: frame avg ${f1(f.avg)} ms p95 ${f1(f.p95)} max ${f1(f.max)} | work avg ${f1(w.avg)} ms p99 ${f1(w.p99)} max ${f1(w.max)}`);
    check('match: 60 fps', f.avg < 17.2 && f.p95 < 20, `avg ${f1(f.avg)} ms, p95 ${f1(f.p95)} ms, work avg ${f1(w.avg)} ms`);

    for (const [i, win] of windows.entries()) {
      console.log(`      window ${i + 1}: ${win.frames} frames, game loop ${win.hotBytes} B (${f1(win.perFrame)} B/frame), sound/key events ${win.evBytes} B, whole page ${win.total} B`);
      for (const [k, v] of win.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    // What this can and cannot show. The game's source creates no objects, arrays, strings
    // or closures per frame, so once the engine has optimised the loop the sampler sees
    // well under one 16 B boxed number per frame. But V8 only keeps fractional numbers
    // off the heap in optimised code, and a function that runs once or twice per tick
    // takes a long time to (re)optimise at 60 Hz: for the first minutes of a session,
    // and for a while after a rare code path runs for the first time, such functions box
    // their arithmetic (a few hundred B/frame, collected by sub-millisecond scavenges).
    // No JavaScript source can prevent that. So the check is on the best window: an
    // allocation written into the frame loop would show up in every window.
    const rates = windows.map((x) => x.perFrame).sort((x, y) => x - y);
    check('no per-frame allocations in the hot path (optimised steady state, club match with fouls, fatigue and tactics on, a sub made, SKILL moves used)', rates[0] < 32 && club.mode === '1p' && club.info === 'BRK-CAS' && club.names && club.fouls && club.vs && club.subs === 1,
      `B/frame over three 6 s windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32 (two boxed numbers); measured in ${club.mode} ${club.info}, fouls ${club.fouls ? 'on' : 'off'}, fatigue + tactics ${club.vs ? 'on' : 'off'}, subs made ${club.subs}`);
    await cdp.detach();
  }

  // ---- half time, full time, result, rematch --------------------------------
  {
    const st = await page.evaluate(() => {
      const { ST } = __pf; let guard = 0;
      while (__pf.match.state !== ST.HALFTIME && guard++ < 20000) __pf.step(1);
      return { half: __pf.match.state === ST.HALFTIME, time: __pf.match.time };
    });
    await sleep(700);
    await page.screenshot({ path: resolve(OUT, '07-halftime.png') });
    check('half time reached after 90 s of play', st.half);
    // ENTER skips the break from 0.4 s into it (a shot pressed at the whistle does not)
    await page.waitForFunction(() => __pf.match.stateT >= 0.45, null, { timeout: 5000 }).catch(() => {});
    await page.keyboard.press('Enter');
    await sleep(900);
    check('half time skippable, second half starts', await page.evaluate(() => __pf.match.half === 2));
    const ft = await page.evaluate(() => {
      const { ST } = __pf; let guard = 0;
      // Put one past the keeper so the result is not 0-0, then run the half out.
      __pf.match.score[0] += 2;
      while (__pf.match.state !== ST.FULLTIME && guard++ < 30000) __pf.step(1);
      return { full: __pf.match.state === ST.FULLTIME, s: Array.from(__pf.match.score) };
    });
    await sleep(2200);
    await page.screenshot({ path: resolve(OUT, '08-result.png') });
    check('full time -> result screen', ft.full && await page.evaluate(() => __pf.match.stateT > 1.6), `score ${ft.s.join('-')}`);
    // the panel shows from 1.6 s and takes ENTER from 2.0 s (a shot at the whistle does not skip it)
    await page.waitForFunction(() => __pf.match.stateT >= 2.05, null, { timeout: 5000 }).catch(() => {});
    await press('Enter');
    await sleep(300);
    check('rematch starts a fresh match (same clubs and sides)', await page.evaluate(() =>
      __pf.app.screen === 1 && __pf.match.score[0] === 0 && __pf.match.score[1] === 0 && __pf.match.half === 1 && __pf.match.mode === '1p' && __pf.match.difficulty === 'easy' &&
      __pf.match.info[0].name === 'BRK' && __pf.match.info[1].name === 'CAS' && !!__pf.match.teams[0].ctrl && !__pf.match.teams[1].ctrl));
    // And back to the title from the next result screen.
    await page.evaluate(() => { const { ST } = __pf; let g = 0; __pf.match.skip = true; while (__pf.match.state !== ST.FULLTIME && g++ < 40000) { __pf.match.skip = true; __pf.step(1); } __pf.step(120); });
    await sleep(300);
    await page.keyboard.press('Escape');
    await sleep(300);
    check('result -> title', await page.evaluate(() => __pf.app.screen === 0 && __pf.match.mode === 'demo'));
  }

  // ---- goal celebration screenshot (forced position, real physics) -----------
  {
    await kickOffVia(ROW.ONE); await sleep(2000);
    const scored = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match, b = m.ball;
      let g = 0; while (m.state !== ST.PLAY && g++ < 600) __pf.step(1);
      // Strike the ball at the far goal from 40 px out with the keeper unable to react,
      // and let the normal ball physics and goal rule do the rest.
      const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
      b.owner = null; b.x = b.px = 470; b.y = b.py = 192; b.z = 0; b.vx = 300; b.vy = 0; b.vz = 0; b.spin = 0;
      b.out = false; b.inGoal = 0; b.lastTouch = m.teams[0].players[4]; b.shotId++;
      g = 0; while (m.state !== ST.GOAL && g++ < 240) __pf.step(1);
      return { goal: m.state === ST.GOAL, score: Array.from(m.score) };
    });
    check('a ball crossing the line scores and starts the celebration', scored.goal && scored.score[0] === 1 && scored.score[1] === 0, `score ${scored.score.join('-')}`);
    await sleep(900);
    await page.screenshot({ path: resolve(OUT, '09-goal.png') });
    const ko = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      while (m.state !== ST.KICKOFF && g++ < 600) __pf.step(1);
      return { ko: m.state === ST.KICKOFF, team: m.kickoffTeam, bx: m.ball.x, by: m.ball.y };
    });
    check('conceding side restarts from the centre spot', ko.ko && ko.team === 1 && ko.bx === 288 && ko.by === 192, `kickoff team ${ko.team}, ball ${ko.bx},${ko.by}`);
    // 1P: pause, UP (wraps to QUIT TO TITLE), ENTER: back to the title
    await pauseKey();
    await press('ArrowUp');
    const qrow = await page.evaluate(() => ({ p: __pf.app.paused, i: __pf.app.pauseIdx, row: __pf.app.pRows[__pf.app.pauseIdx] }));
    await press('Enter'); await sleep(200);
    check('1P pause: QUIT TO TITLE (UP from RESUME) goes to the title', qrow.p && qrow.i === 3 && qrow.row === 4 && await page.evaluate(() => __pf.app.screen === 0 && __pf.match.mode === 'demo'),
      JSON.stringify(qrow));
  }

  // ---- goal celebrations (6.7b, createMatch celebrate) ----------------------------------------
  // On in every match a human plays here (1P, 2P, co-op club matches; career and cup matches go
  // through the same builders), off in the attract match and in training. A goal forced in a 1P
  // club match (the ball struck at the empty goal from the scorer's feet, nobody able to touch it)
  // and the match stepped through the celebration: the run, the knee-slide and the group, each
  // palette-exact with the HUD clear and the camera on the scorer (screenshots 09b-09d); the
  // kick-off at MATCH.celebrateDelay; with replays on the celebration carries on after the replay;
  // no per-frame allocation while celebrations play (the method and threshold of the live-play check).
  {
    const club = { home: 0, away: 1, humans: [true, false], diff: 2 };
    const MS = 1000 / 60;
    await page.evaluate(async () => {
      const { PAL_U8 } = await import('./src/palette.js');
      const set = new Set();
      for (let i = 0; i < 32; i++) set.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
      window.__palSet = set;
      // to live play, then team 0's no. 5 strikes the ball at the goal it attacks from 70 px out
      // (his side's claim on it, so he is the scorer), nobody able to touch it; up to the goal
      window.__celGoal = () => {
        const { ST } = __pf, m = __pf.match, b = m.ball;
        let g = 0;
        while (m.state !== ST.PLAY && g++ < 4000) { m.skip = true; __pf.step(1); }
        const t0 = m.teams[0], dir = t0.side, gx = dir > 0 ? 512 : 64, p = t0.players[4];
        p.x = p.px = gx - dir * 70; p.y = p.py = 210; p.vx = p.vy = 0; p.state = 0;
        b.owner = null; b.x = b.px = p.x + 5 * dir; b.y = b.py = 210; b.z = b.pz = 0; b.vz = 0; b.spin = 0;
        const dx = gx + 6 * dir - b.x, dy = 192 - b.y, d = Math.hypot(dx, dy);
        b.vx = dx / d * 330; b.vy = dy / d * 330; b.out = false; b.inGoal = 0; b.shotId++;
        b.lastTouch = p; t0.lastTouch = p; t0.prevTouch = null; m.teams[1].lastTouch = null; m.teams[1].prevTouch = null;
        for (const q of m.players) q.kickCd = 3;
        g = 0; while (m.state !== ST.GOAL && g++ < 240) __pf.step(1);
        return { goal: m.state === ST.GOAL, who: m.cele.who === p, kind: m.cele.kind, tick: m.tick };
      };
      // steps until cond(m, scorer) (at most n ticks), then one render with the layout log and the
      // frame read back, in this same task: the scorer, his mates, the camera and the palette
      window.__celAt = (cond, n) => {
        const m = __pf.match, w = m.cele.who, S = __pf.scene;
        let g = 0;
        while (!cond(m, w) && g++ < n) __pf.step(1);
        S.alpha = 1;
        const L = __pf.layout();
        const f = __pf.renderer.readFrame();
        let off = 0;
        for (let i = 0, k = f.w * f.h * 4; i < k; i += 4) if (!window.__palSet.has((f.data[i] << 16) | (f.data[i + 1] << 8) | f.data[i + 2])) off++;
        const t0 = m.teams[0], cx = Math.min(Math.max(w.x - 160, 0), 256);
        return {
          ok: cond(m, w), t: m.stateT, state: m.state, cel: w.cel, ws: w.state, frame: w.frame, v: Math.hypot(w.vx, w.vy),
          sx: w.x - S.camX, sy: w.y - S.camY, follow: S._cel && Math.abs(S._tx - cx) < 1e-6,
          ring: t0.players.filter((q) => q !== w && q.idx > 0 && q.state === 5 && Math.hypot(q.x - w.x, q.y - w.y) < 18).length,
          walking: m.teams[1].players.filter((q) => q.idx > 0 && q.state === 0 && Math.hypot(q.vx, q.vy) > 10).length,
          off, items: L.items, w: L.w, h: L.h,
        };
      };
    });

    // on / off by mode
    const modes = await page.evaluate((c) => {
      const r = {};
      __pf.startTeams(c); r.club = __pf.match.cele.on;
      __pf.start('2p', 'normal'); r.two = __pf.match.cele.on;
      __pf.start('coop', 'normal'); r.coop = __pf.match.cele.on;
      __pf.startTraining(1); r.training = __pf.match.cele.on;
      __pf.title(); r.demo = __pf.match.cele.on;
      return r;
    }, club);
    check('celebrations: on in 1P / 2P / co-op club matches, off in the attract match and in training',
      modes.club && modes.two && modes.coop && !modes.training && !modes.demo, JSON.stringify(modes));

    // the run, the knee-slide, the group: screenshots, each from a goal of its own (the real frame
    // loop goes on stepping the match between the check and the screenshot: a few ticks, well
    // inside each moment)
    await page.evaluate((c) => { if (!__pf.teams.edits) __pf.teams.open('1p', 2); __pf.startTeams(c); }, club);
    await sleep(300);
    let g = null;
    const look = async (name, fn, n) => {
      const r = await page.evaluate(([c, src, n]) => {
        __pf.startTeams(c);
        const g = __celGoal(), r = __celAt(new Function('m', 'w', src), n);
        r.g = g;
        return r;
      }, [club, fn, n]);
      await page.screenshot({ path: resolve(OUT, name) });
      r.issues = layoutIssues(r.items, r.w, r.h); delete r.items;
      g = r.g;
      return r;
    };
    const onScreen = (r) => r.sx >= 12 && r.sx <= 308 && r.sy >= 20 && r.sy <= 178 && r.follow;
    const run = await look('09b-cele-run.png', 'return m.stateT >= 0.7;', 120);
    const slide = await look('09c-cele-slide.png', 'return w.cel === 1 && w.stateT >= 0.15;', 200);
    const group = await look('09d-cele-group.png', 'return m.stateT >= 4.0;', 300);
    const f1r = (r) => `t ${r.t.toFixed(2)} s, scorer state ${r.ws} cel ${r.cel} frame ${r.frame} v ${r.v.toFixed(0)}, on screen at ${r.sx.toFixed(0)},${r.sy.toFixed(0)}, ${r.off} off-palette px, ${r.issues.length} layout issues`;
    check('celebrations: a goal in a 1P club match: the scorer runs toward the corner at sprint speed, the camera on him (screenshot 09b)',
      run.g.goal && run.g.who && run.g.kind === 0 && slide.g.goal && group.g.goal && run.ok && run.ws === 0 && run.v > 80 && onScreen(run) && run.off === 0 && run.issues.length === 0, f1r(run));
    check('celebrations: the knee-slide (the slide frame), the camera on him (screenshot 09c)',
      slide.ok && slide.ws === 5 && slide.cel === 1 && slide.frame === 8 && onScreen(slide) && slide.off === 0 && slide.issues.length === 0, f1r(slide));
    check('celebrations: the group: the scorer hopping (CELE frames), team-mates hopping round him, the conceding side walking back (screenshot 09d)',
      group.ok && group.ws === 5 && group.cel === 0 && group.frame >= 10 && group.ring >= 1 && onScreen(group) && group.off === 0 && group.issues.length === 0,
      `${f1r(group)}, ${group.ring} mates hopping within 18 px, ${group.walking} conceding players walking`);
    const ko = await page.evaluate((t) => {
      const { ST } = __pf, m = __pf.match;
      let g = 0; while (m.state === ST.GOAL && g++ < 600) __pf.step(1);
      return { ko: m.state === ST.KICKOFF, ticks: m.tick - t, who: m.cele.who === null, cel: m.players.every((p) => p.cel === 0 && p.state === 0) };
    }, g.tick);
    const want = await page.evaluate(async () => (await import('./src/config.js')).MATCH.celebrateDelay);
    check('celebrations: the kick-off at MATCH.celebrateDelay, everyone back on his feet', ko.ko && Math.abs(ko.ticks - want * 60) <= 1 && ko.who && ko.cel,
      `kick-off ${ko.ticks} ticks after the goal (celebrateDelay ${want} s)`);

    // with replays on: the replay starts in the goal state (REPLAY.startDelay, as without
    // celebrations), the match frozen; after it the celebration carries on to the slide and the hops
    const rp = await page.evaluate(([c, ms]) => {
      const { ST } = __pf, R = __pf.replay;
      R.off = false;
      __pf.startTeams(c);
      const g = __celGoal(), m = __pf.match, w = m.cele.who;
      let f = 0;
      while (!R.active && f++ < 400) __pf.drive(1, ms);
      const at = { active: R.active, state: m.state, t: m.stateT, x: w.x, y: w.y };
      for (let i = 0; i < 30 && R.active; i++) __pf.drive(1, ms);
      const frozen = w.x === at.x && w.y === at.y && m.stateT === at.t;
      R.end();
      let slid = false, hopped = false;
      f = 0;
      while (m.state === ST.GOAL && f++ < 600) { __pf.drive(1, ms); if (w.cel === 1) slid = true; if (w.state === 5 && w.cel === 0) hopped = true; }
      R.off = true;
      return { goal: g.goal, at, frozen, slid, hopped, ko: m.state === ST.KICKOFF, ticks: m.tick - g.tick };
    }, [club, MS]);
    check('celebrations with replays on: the replay starts in the goal state with the match frozen; after it the celebration carries on (the knee-slide, the hops) to the kick-off at celebrateDelay',
      rp.goal && rp.at.active && rp.at.state === 2 && rp.at.t < want && rp.frozen && rp.slid && rp.hopped && rp.ko && Math.abs(rp.ticks - want * 60) <= 1,
      `replay from stateT ${rp.at.t.toFixed(2)} s, frozen ${rp.frozen}, then slide ${rp.slid}, hops ${rp.hopped}, kick-off ${rp.ticks} ticks after the goal`);

    // no per-frame allocation while celebrations play
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await page.evaluate(([c]) => {
      // warm the JIT off the clock: whole celebrations stepped and drawn, between stretches of play
      __pf.startTeams(c);
      for (let k = 0; k < 10; k++) {
        __celGoal();
        let g = 0;
        while (__pf.match.state === __pf.ST.GOAL && g++ < 600) { __pf.step(1); __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        for (let i = 0; i < 300; i++) { __pf.match.skip = true; __pf.step(1); if ((i & 7) === 0) __pf.render(); }
        if (__pf.match.half === 2 && __pf.match.time < 30) __pf.startTeams(c);
      }
    }, [club]);
    // ...then three whole celebrations in the real loop: the warm-up above never runs main.js's
    // runFrame, which (with the scene and HUD code inlined in it) otherwise meets the goal state's
    // branches first inside a window, deoptimises and boxes its numbers (~500 B/frame, measured).
    for (let k = 0; k < 3; k++) {
      await page.evaluate((c) => { if (__pf.match.half === 2 && __pf.match.time < 30) __pf.startTeams(c); __celGoal(); }, club);
      await sleep(5200);
    }
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const wins = [];
    for (let i = 0; i < 3; i++) {
      await page.evaluate((c) => { if (__pf.match.half === 2 && __pf.match.time < 30) __pf.startTeams(c); __celGoal(); }, club);
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      // (one counter per window: an earlier window's loop stops at its next frame, as its generation is past)
      await page.evaluate(() => { const gen = window.__celGen = (window.__celGen || 0) + 1; window.__celF = 0; const t = () => { if (window.__celGen !== gen) return; if (__pf.match.state === __pf.ST.GOAL) window.__celF++; requestAnimationFrame(t); }; requestAnimationFrame(t); });
      await sleep(4000);
      const prof = await cdp.send('HeapProfiler.stopSampling');
      const fr1 = await page.evaluate(() => __pf.app.frames);
      const cf = await page.evaluate(() => { window.__celGen++; return window.__celF; });
      const mine = new Map();
      (function walk(n) {
        const c = n.callFrame;
        if (c.url.includes('/src/') && n.selfSize > 0) {
          const key = `${c.url.split('/src/')[1]}:${c.functionName || '(anon)'}:${c.lineNumber + 1}`;
          mine.set(key, (mine.get(key) || 0) + n.selfSize);
        }
        for (const ch of n.children || []) walk(ch);
      })(prof.profile.head);
      const all = [...mine.entries()].sort((x, y) => y[1] - x[1]);
      const hot = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      wins.push({ frames, cf, perFrame: hot / frames, top: all.slice(0, 3) });
    }
    await cdp.detach();
    for (const [i, w] of wins.entries()) {
      console.log(`      celebration window ${i + 1}: ${w.frames} frames (${w.cf} in the goal state), ${f1(w.perFrame)} B/frame`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const cr = wins.map((x) => x.perFrame).sort((x, y) => x - y);
    const cfs = wins.reduce((s, w) => s + w.cf, 0), cfAll = wins.reduce((s, w) => s + w.frames, 0);
    check('celebrations: no per-frame allocations while they play (optimised steady state, 1P club match)', cr[0] < 32 && cfs > cfAll * 0.8,
      `B/frame over three 4 s windows: best ${f1(cr[0])}, median ${f1(cr[1])}, worst ${f1(cr[2])}; pass = best under 32; ${cfs}/${cfAll} frames in the goal state`);
    await page.evaluate(() => __pf.title());
  }

  // ---- 2 players --------------------------------------------------------------
  {
    await sleep(200);
    const seen = await kickOffVia(ROW.TWO, 0); await sleep(1800);
    const ok = seen === 'mode,pick,pick,vs' &&await page.evaluate(() => __pf.match.mode === '2p' && !!__pf.match.teams[0].ctrl && !!__pf.match.teams[1].ctrl && __pf.input.twoPlayer);
    const feel2 = await page.evaluate(() => __pf.match.feel);
    const x0 = await page.evaluate(() => { const t = __pf.match.teams[1]; return t.players[t.selected].x; });
    await page.keyboard.down('ArrowLeft'); await sleep(600); await page.keyboard.up('ArrowLeft');
    const x1 = await page.evaluate(() => { const t = __pf.match.teams[1]; return t.players[t.selected].x; });
    await page.screenshot({ path: resolve(OUT, '10-two-player.png') });
    check('2 players: arrows drive player two', ok && x1 < x0 - 15, `p2 x ${f1(x0)} -> ${f1(x1)}`);
    check('2 players: the feel option is on', feel2 === true, `m.feel ${feel2}`);
    const k2 = await page.evaluate(() => {
      const inp = __pf.input, s0 = inp.slots[0], s1 = inp.slots[1];
      inp.ui.fill(0);
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Semicolon', key: ';' }));
      const ui = Array.from(inp.ui).reduce((a, v) => a + v, 0);
      inp.tick();
      const r = { ui, p2: s1.skill && s1.skillPressed, p1: s0.skill || s0.skillPressed };
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Semicolon', key: ';' }));
      inp.tick();
      r.up = s1.skill || s1.skillPressed;
      return r;
    });
    check('2 players: ; is SKILL for player two only; no UI action', inp2ok(k2), JSON.stringify(k2));
    await pauseKey();
    const off2 = await page.evaluate(() => ({ sta: __pf.match.stamina, tac: __pf.match.tactics, sel: __pf.match.teams.map((t) => t.players[t.selected].sta),
      rows: __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|') }));
    check('2 players: no fatigue, no tactics; the pause panel is RESUME, QUIT TO TITLE', !off2.sta && off2.tac === null && off2.sel.every((x) => x === 1) &&
      /PAUSED\|RESUME\|(>\|<\|)?QUIT TO TITLE/.test(off2.rows) && !/TACTIC/.test(off2.rows), JSON.stringify(off2));
    await page.keyboard.press('KeyQ'); await sleep(250);
    check('pause -> quit to title', await page.evaluate(() => __pf.app.screen === 0));
  }

  // ---- co-op (phase 3.2): 2 PLAYERS -> TOGETHER VS CPU ------------------------------------------
  {
    await sleep(200);
    const texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    await toTitleRow(page, press, ROW.TWO);
    await press('Enter');
    // The choice screen; the cursor is still on VERSUS from the match above (kept this session).
    const c0 = await page.evaluate(() => ({ screen: __pf.app.screen === 3 && __pf.teams.screen, mode: __pf.teams.ui.mode }));
    await press('ArrowDown');
    const c1 = await page.evaluate(() => ({ mode: __pf.teams.ui.mode }));
    await page.screenshot({ path: resolve(OUT, '15-coop-choice.png') });
    const choiceFr = await frameRecord(page, 'choice');
    const choiceText = await texts();
    check('2 PLAYERS opens the VERSUS / TOGETHER VS CPU choice (cursor kept, palette-exact, no overlaps)',
      c0.screen === 'mode' && c0.mode === 0 && c1.mode === 1 && /VERSUS/.test(choiceText) && /TOGETHER VS CPU/.test(choiceText) &&
      choiceFr.off === 0 && choiceFr.sizeOk && choiceFr.issues.length === 0,
      `screen ${c0.screen}, cursor ${c0.mode} -> ${c1.mode}, ${choiceFr.w}x${choiceFr.h}, ${choiceFr.off} off-palette px, issues ${JSON.stringify(choiceFr.issues.slice(0, 3))}`);
    await press('Enter');
    const p0 = await page.evaluate(() => ({ screen: __pf.teams.screen, kind: __pf.teams.ui.kind }));
    const p0Text = await texts();
    const p0Fr = await frameRecord(page, 'coop pick 1');
    await press('Enter');
    const p1Text = await texts();
    const p1Fr = await frameRecord(page, 'coop pick 2');
    await press('Enter');
    const vsScreen = await page.evaluate(() => __pf.teams.screen);
    await page.screenshot({ path: resolve(OUT, '16-coop-matchup.png') });
    const vsText = await texts();
    const vsFr = await frameRecord(page, 'coop match-up');
    check('TOGETHER: pick your team -> pick the CPU team -> match-up (P1 + P2 v CPU; palette-exact, no overlaps)',
      p0.screen === 'pick' && p0.kind === 'coop' && /TOGETHER - PICK YOUR TEAM/.test(p0Text) && /TOGETHER - PICK THE CPU TEAM/.test(p1Text) &&
      vsScreen === 'vs' && /P1 \+ P2/.test(vsText) && /CPU/.test(vsText) &&
      [p0Fr, p1Fr, vsFr].every((f) => f.off === 0 && f.sizeOk && f.issues.length === 0),
      `screens pick(${p0.kind}) / vs ${vsScreen}; issues ${JSON.stringify([p0Fr, p1Fr, vsFr].flatMap((f) => f.issues).slice(0, 3))}`);
    await press('Enter');
    await sleep(1800);
    const st = await page.evaluate(() => {
      const m = __pf.match, t = m.teams[0];
      return { app: __pf.app.mode, mode: m.mode, two: __pf.input.twoPlayer, feel: m.feel, c1: t.ctrl === __pf.slot, c2: t.h2.ctrl === __pf.slot2,
        cpu: m.teams[1].ctrl === null, humans: __pf.app.teams && __pf.app.teams.humans.join(','), s1: t.selected, s2: t.h2.selected };
    });
    check('co-op kick-off: one club, P1 on slot 1 and P2 on slot 2, the CPU opposite; feel on',
      st.app === 'coop' && st.mode === '1p' && st.two && st.feel === true && st.c1 && st.c2 && st.cpu && st.humans === '2,0' && st.s1 !== st.s2,
      JSON.stringify(st));

    // The two markers: render with and without P2 / both humans; what changes over each player
    // is his marker (and its 1 / 2), P1's WHITE, P2's YELLOW.
    await page.screenshot({ path: resolve(OUT, '17-coop-hud.png') });
    const mk = await page.evaluate(async () => {
      const { PAL_U8, C } = await import('./src/palette.js');
      const rgb = (i) => (PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2];
      const W = rgb(C.WHITE), Y = rgb(C.YELLOW);
      const m = __pf.match, t = m.teams[0], sc = __pf.scene;
      const shot = () => { sc.alpha = 1; __pf.render(); return __pf.renderer.readFrame(); };
      const all = shot();
      const c2 = t.h2.ctrl; t.h2.ctrl = null;
      const one = shot();
      const c1 = t.ctrl; t.ctrl = null;
      const none = shot();
      t.ctrl = c1; t.h2.ctrl = c2;
      __pf.render();
      const camX = sc.camX, camY = sc.camY, w = all.w, h = all.h;
      // count changed pixels by colour in a box around a player's head
      const box = (p, A, B) => {
        const cx = Math.round(p.x) - camX, cy = Math.round(p.y) - camY;
        let white = 0, yellow = 0, n = 0;
        for (let y = cy - 48; y < cy; y++) for (let x = cx - 6; x < cx + 14; x++) {
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const i = ((h - 1 - y) * w + x) * 4;
          const a = (A.data[i] << 16) | (A.data[i + 1] << 8) | A.data[i + 2];
          const b = (B.data[i] << 16) | (B.data[i + 1] << 8) | B.data[i + 2];
          if (a === b) continue;
          n++; if (a === W) white++; if (a === Y) yellow++;
        }
        return { n, white, yellow };
      };
      const p1 = t.players[t.selected], p2 = t.players[t.h2.selected];
      return { p1: box(p1, one, none), p2: box(p2, all, one), gap: Math.hypot(p1.x - p2.x, p1.y - p2.y) };
    });
    check('co-op HUD: a WHITE marker over P1\'s player and a YELLOW one over P2\'s',
      mk.p1.white >= 6 && mk.p1.yellow === 0 && mk.p2.yellow >= 6 && mk.p2.white === 0,
      `P1 box ${JSON.stringify(mk.p1)}, P2 box ${JSON.stringify(mk.p2)}, players ${f1(mk.gap)} px apart`);
    {
      const r = await palCheck();
      check('co-op match palette-exact', r.off === 0, `${r.used} palette colours, ${r.off} off-palette px`);
    }

    // Both keyboards at once: W drives P1's player up, the down arrow P2's down.
    const pos = () => page.evaluate(() => { const t = __pf.match.teams[0]; return { s1: t.selected, s2: t.h2.selected, y: t.players.map((p) => p.y) }; });
    const a0 = await pos();
    await page.keyboard.down('KeyW'); await page.keyboard.down('ArrowDown');
    await sleep(350);
    const mid = await page.evaluate(() => {
      const t = __pf.match.teams[0];
      return { m1: __pf.slot.my, m2: __pf.slot2.my, v1: t.players[t.selected].vy, v2: t.players[t.h2.selected].vy };
    });
    await sleep(350);
    await page.keyboard.up('KeyW'); await page.keyboard.up('ArrowDown');
    const a1 = await pos();
    const d1 = a1.y[a0.s1] - a0.y[a0.s1], d2 = a1.y[a0.s2] - a0.y[a0.s2];
    check('co-op: both keyboards at once, each moves its own player (W up for P1, down arrow down for P2)',
      mid.m1 === -1 && mid.m2 === 1 && mid.v1 < -20 && mid.v2 > 20 && d1 < -15 && d2 > 15,
      `slots my ${mid.m1} / ${mid.m2}, vy ${f1(mid.v1)} / ${f1(mid.v2)}, P1 #${a0.s1} dy ${f1(d1)}, P2 #${a0.s2} dy ${f1(d2)} (now #${a1.s1} / #${a1.s2})`);

    // Camera: the human carrier when either human has the ball, else the midpoint of the two.
    const cam = await page.evaluate(() => {
      const m = __pf.match, t = m.teams[0], sc = __pf.scene, dn = __pf.input.down, la = __pf.input.latch;
      let seed = 777, ticks = 0, bad = 0, carry = 0, midp = 0, notP1 = 0;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const mid = { x: 0, y: 0 };
      for (let g = 0; g < 2400; g++) {
        if (g % 20 === 0) {                 // both humans: WASD/Space/J and arrows/,/.
          dn.fill(0);
          dn[(rnd() * 4) | 0] = 1; dn[4 + ((rnd() * 4) | 0)] = 1;
          if (rnd() < 0.3) la[8] = 1; if (rnd() < 0.3) la[14] = 1;
          if (rnd() < 0.15) { dn[9] = 1; la[9] = 1; } if (rnd() < 0.15) { dn[15] = 1; la[15] = 1; }
        }
        __pf.step(1);
        if (m.state !== __pf.ST.PLAY) continue;
        ticks++;
        const a = t.players[t.selected], b = t.players[t.h2.selected], o = m.ball.owner;
        const tx = sc._tx, ty = sc._ty;
        let f;
        if (o === a || o === b) { f = o; carry++; } else { mid.x = (a.x + b.x) / 2; mid.y = (a.y + b.y) / 2; f = mid; midp++; }
        sc._target(m, f);
        if (Math.abs(sc._tx - tx) > 1e-9 || Math.abs(sc._ty - ty) > 1e-9) bad++;
        sc._target(m, a);
        if (Math.abs(sc._tx - tx) > 0.5 || Math.abs(sc._ty - ty) > 0.5) notP1++;
        sc._tx = tx; sc._ty = ty;
      }
      dn.fill(0); la.fill(0);
      return { ticks, bad, carry, midp, notP1 };
    });
    check('co-op camera: aims at the human carrier, else at the midpoint of the two humans (not P1 alone)',
      cam.ticks > 600 && cam.bad === 0 && cam.carry > 0 && cam.midp > 0 && cam.notP1 > 0,
      `${cam.ticks} PLAY ticks: ${cam.carry} on a human carrier, ${cam.midp} on the midpoint, ${cam.bad} off the rule, ${cam.notP1} differ from P1's own focus`);

    // No per-frame allocation in co-op (same method and threshold as the club match above).
    // The warm-up is longer than the club match's (five matches, not two): a function that V8
    // deoptimises near the end of a warm-up (a branch seen for the first time) runs boxed for
    // the next ~30 s or more of real-time play before it is optimised again, and co-op's two
    // humans have more first-time branches to get through. Both humans' sprints are latched
    // too (a sprint press is the tackle branch of humanCmd: never latched, the first real
    // K / Slash press deoptimised humanCmd during the windows).
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await page.evaluate(() => {
      const dn = __pf.input.down, la = __pf.input.latch, club = __pf.app.teams;
      let seed = 4242;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      const P1 = [0, 1, 2, 3, 8, 9, 10, 28], P2 = [4, 5, 6, 7, 14, 15, 16, 29];
      for (let k = 0; k < 5; k++) {
        __pf.startTeams(club); let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) for (const K of [P1, P2]) {
            for (let j = 0; j < 4; j++) dn[K[j]] = 0;
            if (rnd() < 0.85) dn[K[(rnd() * 4) | 0]] = 1;
            dn[K[5]] = rnd() < 0.2 ? 1 : 0; if (dn[K[5]]) la[K[5]] = 1;
            dn[K[6]] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[K[6]] = 1;
            const sk = dn[K[7]]; dn[K[7]] = rnd() < 0.25 ? 1 : 0; if (dn[K[7]] && !sk) la[K[7]] = 1;
            if (rnd() < 0.25) la[K[4]] = 1;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      dn.fill(0); la.fill(0);
      __pf.startTeams(club);
    });
    const K1 = ['KeyD', 'KeyS', 'KeyA', 'KeyW'], K2 = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
    // both humans run, pass, shoot, sprint and use SKILL: 0.5 s per step
    const play2 = async (n) => {
      for (let i = 0; i < n; i++) {
        const k1 = K1[i % 4], k2 = K2[i % 4];
        await page.keyboard.down(k1); await page.keyboard.down(k2);
        if (i % 3 === 0) { await page.keyboard.press('Space'); await page.keyboard.press('Comma'); }
        if (i % 4 === 1) {
          await page.keyboard.down('KeyJ'); await page.keyboard.down('Period'); await sleep(250);
          await page.keyboard.up('KeyJ'); await page.keyboard.up('Period');
        }
        if (i % 4 === 2) { await page.keyboard.press('KeyL'); await page.keyboard.press('Semicolon'); }
        if (i % 4 === 3) { await page.keyboard.press('KeyK'); await page.keyboard.press('Slash'); }
        await sleep(i % 4 === 1 ? 250 : 500);
        await page.keyboard.up(k1); await page.keyboard.up(k2);
      }
    };
    await play2(24);
    // The per-frame work timer off, as for the club match's windows (its two performance.now()
    // calls are two heap numbers a frame, ~20 B/frame in runFrame; the club match's check
    // leaves it on after measuring the work time).
    const prof0 = await page.evaluate(() => { const p = __pf.app.profile; __pf.startTeams(__pf.app.teams); __pf.app.profile = false; return p; });
    await sleep(1500);
    const cm = await page.evaluate(() => ({ app: __pf.app.mode, c2: __pf.match.teams[0].h2.ctrl === __pf.slot2 }));
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const windows = [];
    for (let i = 0; i < 3; i++) {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await play2(12);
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
    await page.evaluate((p) => { __pf.app.profile = p; }, prof0);
    for (const [i, win] of windows.entries()) {
      console.log(`      co-op window ${i + 1}: ${win.frames} frames, game loop ${win.hotBytes} B (${f1(win.perFrame)} B/frame)`);
      for (const [k, v] of win.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rates = windows.map((x) => x.perFrame).sort((x, y) => x - y);
    check('co-op: no per-frame allocations in the hot path (both keyboards, SKILL moves used)', rates[0] < 32 && cm.app === 'coop' && cm.c2,
      `B/frame over three 6 s windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32; mode ${cm.app}`);
    await cdp.detach();

    // Full time: the 1P verdict (YOU WIN!), recorded under CO-OP with TEAM PLAYERS unlocked.
    const rec0 = await page.evaluate(() => { const r = __pf.records(); return { coop: r.modes.coop, ach: r.ach.slice() }; });
    const ft = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      __pf.input.down.fill(0); __pf.input.latch.fill(0);
      // two idle humans concede a lot: keep the home side 3 up until the whistle
      while (m.state !== ST.FULLTIME && g++ < 40000) {
        if (m.score[0] < m.score[1] + 3) m.score[0] = m.score[1] + 3;
        m.skip = true; __pf.step(1);
      }
      __pf.step(120);
      return { full: m.state === ST.FULLTIME, s: Array.from(m.score) };
    });
    await sleep(400);
    await page.screenshot({ path: resolve(OUT, '18-coop-result.png') });
    const resText = await texts();
    const rec1 = await page.evaluate(() => { const r = __pf.records(); return { coop: r.modes.coop, ach: r.ach.slice() }; });
    const won = ft.s[0] > ft.s[1];
    check('co-op result: YOU WIN! as in 1P; counted under CO-OP; TEAM PLAYERS unlocked',
      ft.full && won && /YOU WIN!/.test(resText) && rec1.coop.p === rec0.coop.p + 1 && rec1.coop.w === rec0.coop.w + 1 && rec1.ach.includes('team-players'),
      `score ${ft.s.join('-')}, co-op ${JSON.stringify(rec0.coop)} -> ${JSON.stringify(rec1.coop)}, team-players ${rec1.ach.includes('team-players')}`);
    await page.keyboard.press('Escape'); await sleep(300);
    check('co-op result -> title', await page.evaluate(() => __pf.app.screen === 0));
  }

  // ---- SKILL keys in text entry (phase 2.2): EXTRAS -> TEAMS -> squad -> RENAME TEAM ---------------
  {
    await sleep(200);
    await toTitleRow(page, press, ROW.EXTRAS);
    await press('Enter');          // EXTRAS
    await toExtrasRow(page, press, 'teams');
    await press('Enter');          // TEAMS: the club picker
    await press('Enter');          // the squad
    const sel = await page.evaluate(() => __pf.teams.ui.sel);
    await press('ArrowDown', (10 - sel + 14) % 14);
    const row = await page.evaluate(() => __pf.teams.ui.squadRows[__pf.teams.ui.sel].kind);
    await press('Enter');          // RENAME TEAM: the name screen, text mode on
    const n0 = await page.evaluate(() => ({ screen: __pf.teams.ui.screen, text: __pf.teams.ui.name && __pf.teams.ui.name.text, mode: __pf.input.textMode }));
    await press('Backspace', 20);
    await press('KeyL'); await press('Semicolon'); await press('KeyL');
    const n1 = await page.evaluate(() => ({ text: __pf.teams.ui.name && __pf.teams.ui.name.text, down: __pf.input.down[28] + __pf.input.down[29], s: __pf.input.slots[0].skill }));
    await press('Escape'); await press('Escape'); await press('Escape');
    // ESC out of TEAMS goes back to EXTRAS, TEAMS selected; ESC again to the title
    const back = await page.evaluate(() => ({ screen: __pf.app.screen, row: __pf.extras.ui.rows[__pf.extras.ui.sel].id }));
    await press('Escape');
    const title = await page.evaluate(() => __pf.app.screen);
    check('name entry: L types L, ; is swallowed, neither reaches the game; ESC from TEAMS -> EXTRAS (TEAMS selected)',
      row === 'rename' && n0.screen === 'name' && n0.mode === true && n1.text === 'LL' && n1.down === 0 && !n1.s && back.screen === 4 && back.row === 'teams' && title === 0,
      `row ${row}, ${JSON.stringify(n0)} -> ${JSON.stringify(n1)}; back to ${JSON.stringify(back)}, then screen ${title}`);
  }

  // ---- penalty shoot-outs (phase 2.1) -----------------------------------------------------------
  {
    const club = { home: 0, away: 1, humans: [true, false], diff: 2 };
    // Runs the match to full time with the score forced level in its last second.
    const levelFT = () => page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      __pf.input.down.fill(0); __pf.input.latch.fill(0);
      while (m.state !== ST.FULLTIME && g++ < 40000) {
        m.skip = true;
        if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
        __pf.step(1);
      }
      return { ft: m.state === ST.FULLTIME, due: m.pensDue, pens: m.pens, score: Array.from(m.score) };
    });
    const texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    // SHOOT-OUTS default OFF: a level friendly ends with the result panel, no PENS
    {
      const def = await page.evaluate(() => __pf.settings.drawPens);
      await page.evaluate((c) => __pf.startTeams(c), club);
      const ft = await levelFT();
      const after = await page.evaluate(() => { __pf.step(400); const m = __pf.match; return { st: m.state, due: m.pensDue, pk: !m.pens }; });
      await sleep(300);
      const t = await texts();
      check('SHOOT-OUTS default OFF: a level friendly ends with the result panel, no shoot-out',
        def === false && ft.ft && !ft.pens && !ft.due && after.st === 5 && !after.due && after.pk && /DRAW/.test(t) && !/PENALTIES/.test(t),
        `setting ${def}, score ${ft.score.join('-')}, state after 400 ticks ${after.st}`);
    }
    // ON: a 1P club match forced level reaches PENS
    await page.evaluate(() => { __pf.settings.drawPens = true; });
    await page.evaluate((c) => __pf.startTeams(c), club);
    const ft = await levelFT();
    const toPens = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      while (m.state !== ST.PENS && g++ < 600) __pf.step(1);
      return { pens: m.state === ST.PENS, ticks: g };
    });
    check('SHOOT-OUTS ON: a level 1P friendly goes FULLTIME (shoot-out due) -> PENS', ft.ft && ft.pens && ft.due && toPens.pens,
      `score ${ft.score.join('-')}, PENS after ${toPens.ticks} ticks`);
    {
      const r = await palCheck();
      check('shoot-out (pre-kick) palette-exact', r.off === 0, `${r.used} palette colours, ${r.off} off-palette px`);
    }
    // A CPU kick with the human keeping goal: screenshot during the run-up.
    const cpu = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      while (!(m.state === ST.PENS && m.pk.kt === 1 && m.pk.phase === 1 && m.pk.t > 0.1) && g++ < 6000) __pf.step(1);
      return { ok: m.state === ST.PENS && m.pk.kt === 1 && m.pk.phase === 1, humanK: m.pk.humanK, humanT: m.pk.humanT, sel: m.teams[0].selected };
    });
    await page.screenshot({ path: resolve(OUT, '12-pens-cpu-kick.png') });
    const cpuText = await texts();
    const cpuPal = await palCheck();
    check('shoot-out: CPU kick with the human keeper (marker on our keeper, keeper hint, taker line, palette-exact)',
      cpu.ok && cpu.humanK && !cpu.humanT && cpu.sel === 0 && /PASS\+UP\/DOWN DIVES/.test(cpuText) && /KICK \d|\. /.test(cpuText) && cpuPal.off === 0,
      `phase AIM ${cpu.ok}, humanK ${cpu.humanK}, selected ${cpu.sel}, ${cpuPal.off} off-palette px`);
    // The human's kick through the real input slot: W (aim up) and J held, released to strike.
    await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      while (!(m.state === ST.PENS && m.pk.kt === 0 && m.pk.phase === 0) && g++ < 6000) __pf.step(1);
    });
    await page.waitForFunction(() => __pf.match.pk.kt === 0 && __pf.match.pk.phase === 1, null, { timeout: 5000 }).catch(() => {});
    const taken0 = await page.evaluate(() => __pf.match.pk.taken[0]);
    await page.keyboard.down('KeyW');
    await page.keyboard.down('KeyJ');
    await sleep(500);
    await page.screenshot({ path: resolve(OUT, '13-pens-human-kick.png') });
    const mid = await page.evaluate(() => { const pk = __pf.match.pk; return { aim: pk.aimY, ch: pk.taker.charge, charging: pk.taker.charging, humanT: pk.humanT, phase: pk.phase }; });
    const humText = await texts();
    const humPal = await palCheck();
    await page.keyboard.up('KeyJ');
    await sleep(150);
    await page.keyboard.up('KeyW');
    await page.waitForFunction((n) => __pf.match.pk.taken[0] > n || __pf.match.state !== __pf.ST.PENS, taken0, { timeout: 5000 }).catch(() => {});
    const kick = await page.evaluate(() => { const pk = __pf.match.pk; return { taken: pk.taken[0], charge: pk.charge, aim: pk.aimY, hist: pk.hist[pk.taken[0] - 1] }; });
    check('shoot-out: the human kick through the real input slot (W aims up, J charges, release strikes; scored or missed)',
      mid.humanT && mid.phase === 1 && mid.charging && mid.ch > 0.2 && mid.aim < -0.5 && kick.taken === taken0 + 1 && kick.charge > 0.2 && kick.aim < -0.5 &&
      (kick.hist === 0 || kick.hist === 1) && /HOLD SHOOT/.test(humText) && humPal.off === 0,
      `aim ${f1(mid.aim)}, charge ${f1(mid.ch)} while held; strike charge ${f1(kick.charge)}, ${kick.hist === 1 ? 'scored' : 'missed'}; ${humPal.off} off-palette px`);
    // To the end: the result panel shows PENALTIES and YOU WIN / YOU LOSE n-m.
    const rec0 = await page.evaluate(() => __pf.records().shootouts);
    const end = await page.evaluate(() => {
      const { ST } = __pf, m = __pf.match; let g = 0;
      __pf.input.down.fill(0); __pf.input.latch.fill(0);
      while ((m.state !== ST.FULLTIME || m.pensDue) && g++ < 80000) __pf.step(1);
      __pf.step(120);
      return { done: m.pensDone, pens: Array.from(m.pensScore), score: Array.from(m.score), shots: Array.from(m.shots) };
    });
    await sleep(400);
    await page.screenshot({ path: resolve(OUT, '14-pens-result.png') });
    const resText = await texts();
    const res = await page.evaluate(() => ({ p0: __pf.app.pens0, p1: __pf.app.pens1, rec: __pf.records().shootouts }));
    const win = end.pens[0] > end.pens[1];
    const want = `${win ? 'YOU WIN' : 'YOU LOSE'}`;
    check('shoot-out result panel: PENALTIES and YOU WIN / YOU LOSE n-m; recorded as a played shoot-out',
      end.done && res.p0 === end.pens[0] && res.p1 === end.pens[1] && /PENALTIES/.test(resText) && resText.includes(want) &&
      res.rec.p === rec0.p + 1 && res.rec.w === rec0.w + (win ? 1 : 0),
      `shoot-out ${end.pens.join('-')} (match ${end.score.join('-')}), panel ${res.p0}-${res.p1}, '${want}', records ${JSON.stringify(rec0)} -> ${JSON.stringify(res.rec)}`);

    // No per-frame allocation during a shoot-out (method and threshold of the live-play check).
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await page.evaluate((c) => {
      // warm the JIT off the clock: shoot-outs stepped with random input and draws
      const dn = __pf.input.down, la = __pf.input.latch, ST = __pf.ST;
      let seed = 777;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      for (let k = 0; k < 6; k++) {
        __pf.startTeams(c);
        const m = __pf.match; let g = 0;
        while (m.state !== ST.FULLTIME && g++ < 40000) {
          m.skip = true;
          if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
          __pf.step(1);
        }
        g = 0;
        while ((m.state !== ST.FULLTIME || m.pensDue) && g++ < 40000) {
          if (g % 15 === 0) { dn[0] = rnd() < 0.4 ? 1 : 0; dn[2] = !dn[0] && rnd() < 0.4 ? 1 : 0; dn[9] = rnd() < 0.6 ? 1 : 0; if (rnd() < 0.2) la[8] = 1; }
          __pf.step(1);
          if ((g & 1) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      dn.fill(0); la.fill(0);
    }, club);
    // One shoot-out for the whole measurement: a new match between windows would send the
    // loop back through the JIT. Its tally is reset in place so it cannot be decided mid-window.
    const intoPens = () => page.evaluate((c) => {
      const ST = __pf.ST, m0 = __pf.match;
      if (m0.state === ST.PENS) {
        const pk = m0.pk;
        pk.taken[0] = 0; pk.taken[1] = 0; pk.hist.fill(-1); m0.pensScore[0] = 0; m0.pensScore[1] = 0;
        return;
      }
      __pf.startTeams(c);
      const m = __pf.match; let g = 0;
      while (m.state !== ST.FULLTIME && g++ < 40000) {
        m.skip = true;
        if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
        __pf.step(1);
      }
      while (m.state !== ST.PENS && g++ < 42000) __pf.step(1);
    }, club);
    const kicks = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = i % 2 ? 'KeyS' : 'KeyW';
        await page.keyboard.down(k);
        await page.keyboard.down('KeyJ'); await sleep(350); await page.keyboard.up('KeyJ');
        if (i % 3 === 2) await page.keyboard.press('Space');
        await sleep(250);
        await page.keyboard.up(k);
      }
    };
    await intoPens();
    await kicks(12);
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const wins = [];
    let pensFrames = 0, allFrames = 0;
    for (let i = 0; i < 3; i++) {
      await intoPens();
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await page.evaluate(() => { window.__pensF = 0; window.__pensOn = true; const t = () => { if (!window.__pensOn) return; if (__pf.match.state === 6) window.__pensF++; requestAnimationFrame(t); }; requestAnimationFrame(t); });
      await kicks(9);
      const prof = await cdp.send('HeapProfiler.stopSampling');
      const fr1 = await page.evaluate(() => __pf.app.frames);
      pensFrames += await page.evaluate(() => { window.__pensOn = false; return window.__pensF; });
      allFrames += fr1 - fr0;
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
      const hot = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      wins.push({ frames, perFrame: hot / frames, top: all.slice(0, 3) });
    }
    await cdp.detach();
    for (const [i, w] of wins.entries()) {
      console.log(`      shoot-out window ${i + 1}: ${w.frames} frames, ${f1(w.perFrame)} B/frame`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rates = wins.map((x) => x.perFrame).sort((x, y) => x - y);
    check('no per-frame allocations during a shoot-out (optimised steady state)', rates[0] < 32 && pensFrames > allFrames * 0.8,
      `B/frame over three windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32; ${pensFrames}/${allFrames} frames in PENS`);

    // The RECORDS and SETTINGS screens with the new rows (screenshots).
    await page.evaluate(() => { __pf.settings.drawPens = false; __pf.title(); });
    await sleep(300);
    await toExtras();
    await toExtrasRow(page, press, 'records');
    await press('Enter');
    await sleep(300);
    await page.screenshot({ path: resolve(OUT, '15-records.png') });
    const recText = await texts();
    await press('Escape');
    await toExtrasRow(page, press, 'settings');
    await press('Enter');
    await press('ArrowDown', 3);
    await sleep(300);
    await page.screenshot({ path: resolve(OUT, '16-settings.png') });
    const setText = await texts();
    await press('Escape'); await press('Escape');
    check('RECORDS shows SHOOT-OUTS (WON w OF p); SETTINGS shows the SHOOT-OUTS row and its help',
      /SHOOT-OUTS/.test(recText) && /WON \d+ OF \d+/.test(recText) && /SHOOT-OUTS/.test(setText) && /A DRAWN FRIENDLY GOES TO PENALTIES/.test(setText));
  }

  // ---- goal replays (phase 2.3) -----------------------------------------------------------------
  // Replays are off for the rest of this suite (__pfReplaysOff); here they are turned on. A goal
  // is forced in a live club match (real ball physics: the ball struck at an empty goal after
  // 4.3 s of play) and the real frame loop starts the replay; __pf.drive(n, ms) runs frames
  // one by one in made-up time where exact timings are checked.
  {
    const club = { home: 0, away: 1, humans: [true, false], diff: 2 };
    const MS = 1000 / 60;
    const texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    const hudIssues = () => page.evaluate(() => __pf.layout()).then((L) => layoutIssues(L.items, L.w, L.h));
    const waitActive = (on, timeout) => page.waitForFunction((v) => __pf.replay.active === v, on, { timeout }).then(() => true).catch(() => false);
    await page.evaluate(() => {
      __pf.replay.off = false;
      // To live play (out of any celebration or restart), 260 ticks of it, then the ball struck
      // from 42 px at the goal team 0 attacks, with everyone else out of the way.
      window.__forceGoal = () => {
        const { ST } = __pf, m = __pf.match, b = m.ball;
        if (m.half === 2 && m.time < 30 && __pf.app.teams) __pf.startTeams(__pf.app.teams);
        const mm = __pf.match, bb = mm.ball;
        let g = 0;
        const toPlay = () => { while (mm.state !== ST.PLAY && g++ < 4000) { mm.skip = true; __pf.step(1); } };
        toPlay();
        for (let k = 0; k < 260 && g < 4000; k++) { __pf.step(1); toPlay(); }
        const dir = mm.teams[0].side, gx = dir > 0 ? 512 : 64;
        for (let t = 0; t < 2; t++) for (let i = 1; i < 5; i++) {
          const o = mm.teams[t].players[i];
          o.x = o.px = 288 - dir * (t ? 90 : 10); o.y = o.py = 100 + i * 40; o.vx = o.vy = 0;
        }
        const k = mm.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
        bb.owner = null; bb.x = bb.px = gx - dir * 42; bb.y = bb.py = 192; bb.z = bb.pz = 0; bb.vx = 300 * dir; bb.vy = 0; bb.vz = 0; bb.spin = 0;
        bb.out = false; bb.inGoal = 0; bb.lastTouch = mm.teams[0].players[4]; bb.shotId++;
        g = 0; while (mm.state !== ST.GOAL && g++ < 240) __pf.step(1);
        return { goal: mm.state === ST.GOAL, due: __pf.replay.due, tick: mm.tick, score: Array.from(mm.score), half: mm.half };
      };
    });
    const def = await page.evaluate(() => __pf.settings.replays);

    // 1. Through the real frame loop, a goal of the match's own (the human side idle, the sim
    // stepped until someone scores): starts after the delay, real speed then slow motion (the
    // REPLAY tag, screenshots), ends by itself.
    await page.evaluate((c) => { if (!__pf.teams.edits) __pf.teams.open('1p', 2); __pf.startTeams(c); }, club);
    await sleep(300);
    const g1 = await page.evaluate((c) => {
      const { ST } = __pf;
      __pf.input.down.fill(0); __pf.input.latch.fill(0);
      for (let k = 0; k < 6; k++) {
        const m = __pf.match;
        let g = 0;
        const n0 = m.score[0] + m.score[1];
        while (m.score[0] + m.score[1] === n0 && m.state !== ST.FULLTIME && g++ < 20000) { m.skip = true; __pf.step(1); }
        if (m.state === ST.GOAL) return { goal: true, due: __pf.replay.due, tick: m.tick, score: Array.from(m.score) };
        __pf.startTeams(c);
      }
      return { goal: false };
    }, club);
    const started = await waitActive(true, 6000);
    const t0 = Date.now();
    const at = await page.evaluate(() => { const m = __pf.match, r = __pf.replay.r; return { st: m.state, stateT: m.stateT, tick: m.tick, score: Array.from(m.score), part: r.part }; });
    await sleep(1800);                 // about 0.7 s before the goal
    await page.screenshot({ path: resolve(OUT, '17-replay.png') });
    const realText = await texts(), realPal = await palCheck(), realIss = await hudIssues();
    const realPart = await page.evaluate(() => __pf.replay.r.part);
    const slowOn = await page.waitForFunction(() => __pf.replay.r.part === 1, null, { timeout: 8000 }).then(() => true).catch(() => false);
    const tSlow = Date.now();
    await sleep(1750);                 // about 0.3 s before the goal
    await page.screenshot({ path: resolve(OUT, '18-replay-slow.png') });
    const slowText = await texts(), slowPal = await palCheck(), slowIss = await hudIssues();
    const ended = await waitActive(false, 12000);
    const t1 = Date.now();
    const after = await page.evaluate(() => ({ score: Array.from(__pf.match.score), screen: __pf.app.screen, paused: __pf.app.paused, count: __pf.replay.count }));
    check('REPLAYS defaults ON; a goal in a live 1P match makes a replay due, which starts 0.6 s into the celebration (the match stopped there)',
      def === true && g1.goal && g1.due && started && at.st === 2 && at.stateT >= 0.6 && at.stateT < 0.6 + 1 / 60 + 1e-9 && at.tick - g1.tick >= 35 && at.tick - g1.tick <= 37 && at.part === 0,
      `goal ${g1.goal} (score ${g1.score && g1.score.join('-')}), due ${g1.due}; replay started at stateT ${at.stateT.toFixed(4)}, ${at.tick - g1.tick} ticks after the goal (was 1.2 s)`);
    check('replay frames (real speed, then slow motion): REPLAY tag, SLOW in slow motion, scoreboard, the skip hint (HOLD ENTER - SKIP); no markers / centre calls; palette-exact; no text overlaps',
      realPart === 0 && /REPLAY/.test(realText) && !/SLOW/.test(realText) && !/GOAL!/.test(realText) && /\|1ST\|/.test('|' + realText + '|') &&
      slowOn && /REPLAY/.test(slowText) && /SLOW/.test(slowText) && !/GOAL!/.test(slowText) &&
      /\|HOLD ENTER - SKIP\|/.test('|' + realText + '|') && /\|HOLD ENTER - SKIP\|/.test('|' + slowText + '|') &&
      realPal.off === 0 && slowPal.off === 0 && realIss.length === 0 && slowIss.length === 0,
      `texts '${realText}' / '${slowText}'; ${realPal.off} + ${slowPal.off} off-palette px; issues ${realIss.concat(slowIss).slice(0, 3).join('; ')}`);
    check('the replay ends by itself (real speed ~2.8 s, then slow motion ~3 s; was 4.4 + 4.9) and the match carries on (score kept, not paused)',
      ended && after.score.join() === at.score.join() && after.screen === 1 && !after.paused && t1 - t0 > 4800 && t1 - t0 < 9000,
      `real-speed part ${((tSlow - t0) / 1000).toFixed(1)} s, slow motion ${((t1 - tSlow) / 1000).toFixed(1)} s (wall clock, polled)`);

    // 2. Frame by frame: the same, exactly; and the match resumes where it stopped.
    const det = await page.evaluate((ms) => {
      const r = __pf.replay.r, g = __forceGoal(), m = __pf.match, S = __pf.scene;
      let f = 0;
      while (!__pf.replay.active && f++ < 300) __pf.drive(1, ms);
      const start = { f, tick: m.tick, stateT: m.stateT, state: m.state, score: m.score.join('-') };
      const parts = [0, 0];
      let frames = 0, ticked = 0, seq = '';
      while (__pf.replay.active && frames < 2000) {
        parts[r.part]++;
        if (!seq.endsWith(String(r.part))) seq += r.part;
        __pf.drive(1, ms); frames++;
        if (m.tick !== start.tick) ticked++;
      }
      const end = { tick: m.tick, stateT: m.stateT, state: m.state, score: m.score.join('-'), snapped: S.cx === S.pcx && S.cy === S.pcy && S.shake === 0 && S._lastState === m.state };
      __pf.drive(3, ms);
      return { g, start, end, next: m.tick, parts, frames, ticked, seq, seg: Array.from(r.seg), goalAt: r.goalAt };
    }, MS);
    const [a0, a1, b0, b1] = det.seg;
    const wantSlow = (b1 - b0) / 0.4;
    check('frame by frame at 60 fps: 2.8 s real speed (168 frames) then slow motion at 0.4x (180 frames), from 2.5 s before the goal to 0.3 s after, then 1 s before to 0.2 s after (5.8 s)',
      det.g.goal && det.seq === '01' && Math.abs(det.parts[0] - (a1 - a0)) <= 2 && Math.abs(det.parts[1] - wantSlow) <= 2 &&
      Math.abs(det.parts[0] - 168) <= 2 && Math.abs(det.parts[1] - 180) <= 2 &&
      a0 === det.goalAt - 150 && a1 === det.goalAt + 18 && b0 === det.goalAt - 60 && b1 === det.goalAt + 12,
      `${det.parts[0]} + ${det.parts[1]} frames (${(det.frames / 60).toFixed(2)} s); parts ${a0 - det.goalAt}..+${a1 - det.goalAt} and ${b0 - det.goalAt}..+${b1 - det.goalAt} ticks around the goal`);
    check('afterwards the match resumes exactly where it stopped (same state, stateT, tick, score; not stepped during the replay; camera snapped back)',
      det.start.state === 2 && det.end.state === det.start.state && det.end.stateT === det.start.stateT && det.end.tick === det.start.tick &&
      det.end.score === det.start.score && det.ticked === 0 && det.end.snapped && det.next > det.end.tick,
      `stopped at tick ${det.start.tick} stateT ${det.start.stateT.toFixed(4)} ${det.start.score}; after ${det.frames} replay frames tick ${det.end.tick} stateT ${det.end.stateT.toFixed(4)} ${det.end.score}; 3 frames later tick ${det.next}`);

    // 3. Skipping (phase 6, quicker replays): OK held 0.5 s skips (ENTER here); a tap does not, and
    // letting go early empties the bar; ESC skips at once; a key held from before the replay, or a
    // hold begun in its first 0.4 s (OK_GUARD), counts only once pressed again. Afterwards nothing
    // of it reaches play: no latch, no shot, no pause. Frames are run with __pf.drive
    // (deterministic times, in one task each so the game loop cannot add frames) and the keys are
    // window key events, as the browser sends them.
    await page.evaluate(() => {
      const F = 1000 / 60;
      window.__rpKey = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code === 'Escape' ? 'Escape' : code === 'Space' ? ' ' : 'Enter' }));
      // a goal, then frames until its replay is `el` s in (ENTER held over the goal when `held`)
      window.__toReplay = (el, held) => {
        __pf.app.tickHook = null;
        const g = __forceGoal();
        if (held) __rpKey('keydown', 'Enter');
        let f = 0;
        while (!__pf.replay.active && f++ < 300) __pf.drive(1, F);
        const r = __pf.replay.r;
        while (__pf.replay.active && r.elapsed < el - 1e-9 && f++ < 1000) __pf.drive(1, F);
        return g.goal && __pf.replay.active;
      };
      // the next ticks of play: a key latch reaching a tick, shots, the pause, a charging shot
      window.__watch = () => {
        const inp = __pf.input;
        window.__latched = 0; window.__shots = __pf.match.shots[0] + __pf.match.shots[1];
        __pf.app.tickHook = () => { for (let i = 0; i < inp.latch.length; i++) if (inp.latch[i]) { window.__latched++; break; } };
      };
      window.__watched = () => {
        const m = __pf.match, t = m.teams[0], p = t.players[t.selected];
        const o = { paused: __pf.app.paused, screen: __pf.app.screen, latched: window.__latched, shots: m.shots[0] + m.shots[1] - window.__shots,
          charging: !!p.charging, shoot: __pf.slot.shoot, ui: Array.from(__pf.input.ui).reduce((a, v) => a + v, 0) };
        __pf.app.tickHook = null;
        return o;
      };
      // the frame drawn now as a PNG, 4x, base64 (as the cage checks below)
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
    // a tap, then a hold let go at 0.3 s (the bar part filled: screenshot 18b), then a 0.5 s hold
    const hold = await page.evaluate(() => {
      const F = 1000 / 60, A = __pf.app, r = __pf.replay.r;
      const on = __toReplay(0.5, false);
      __rpKey('keydown', 'Enter'); __pf.drive(3, F); __rpKey('keyup', 'Enter'); __pf.drive(30, F);
      const tap = { active: __pf.replay.active, skipT: A.skipT };
      __rpKey('keydown', 'Enter'); __pf.drive(18, F);
      const mid = { active: __pf.replay.active, skipT: A.skipT, el: r.elapsed };
      const L = __pf.layout(), png = __grabPng();
      const texts = L.items.filter((i) => i.k === 't').map((i) => i.s);
      const bars = L.items.filter((i) => i.k === 'g' && i.s === 'bar').map((i) => [i.x, i.y, i.w, i.h]);
      __rpKey('keyup', 'Enter'); __pf.drive(1, F);
      const let1 = { active: __pf.replay.active, skipT: A.skipT };
      __pf.drive(10, F);
      __rpKey('keydown', 'Enter');
      let n = 0;
      while (__pf.replay.active && n < 90) { __pf.drive(1, F); n++; if (n === 1) __watch(); }
      const skip = { active: __pf.replay.active, frames: n, el: r.elapsed };
      __pf.drive(30, F);                         // ENTER still held: it must not shoot
      __rpKey('keyup', 'Enter'); __pf.drive(5, F);
      return { on, tap, mid, let1, skip, after: __watched(), texts, bars, items: L.items, w: L.w, h: L.h, png };
    });
    writeFileSync(resolve(OUT, '18b-replay-hold.png'), Buffer.from(hold.png, 'base64'));
    const holdIss = layoutIssues(hold.items, hold.w, hold.h);
    const holdPal = await palCheck();
    const quiet = (a) => !a.paused && a.screen === 1 && a.latched === 0 && a.shots === 0 && !a.charging && !a.shoot;
    check('replay skip hint: HOLD ENTER - SKIP bottom centre over a bar (beside the REPLAY plate\'s progress bar), clear of the other HUD; palette-exact (screenshot 18b: held 0.3 s)',
      hold.texts.includes('HOLD ENTER - SKIP') && hold.bars.length === 2 && hold.bars.some((b) => b[1] > 150 && b[2] === 17 * 6) && holdIss.length === 0 && holdPal.off === 0,
      `texts ${JSON.stringify(hold.texts)}; bars ${JSON.stringify(hold.bars)}; ${holdPal.off} off-palette px; ${holdIss.slice(0, 2).join('; ')}`);
    check('replay skip: a tap of ENTER does not skip; held 0.3 s and let go does not (the bar empties); held 0.5 s skips (30 frames); held on, it does not shoot, latch or pause',
      hold.on && hold.tap.active && hold.tap.skipT === 0 && hold.mid.active && Math.abs(hold.mid.skipT - 0.3) < 0.02 && hold.let1.active && hold.let1.skipT === 0 &&
      !hold.skip.active && Math.abs(hold.skip.frames - 30) <= 1 && quiet(hold.after), JSON.stringify({ tap: hold.tap, mid: hold.mid, let1: hold.let1, skip: hold.skip, after: hold.after }));
    // ENTER held over the goal (a shot charging) and on into the replay: not a hold; a hold begun in
    // the replay's first 0.4 s: let go; the same key pressed again: a hold
    const stale = await page.evaluate(() => {
      const F = 1000 / 60, A = __pf.app, r = __pf.replay.r;
      const on = __toReplay(0.05, true);
      __pf.drive(60, F);
      const fromBefore = { active: __pf.replay.active, skipT: A.skipT, el: r.elapsed };
      __rpKey('keyup', 'Enter');
      __pf.replay.end();
      const on2 = __toReplay(0.1, false);
      __rpKey('keydown', 'Enter'); __pf.drive(48, F);
      const guard = { active: __pf.replay.active, skipT: A.skipT, el: r.elapsed };
      __rpKey('keyup', 'Enter'); __pf.drive(2, F);
      __rpKey('keydown', 'Enter');
      let n = 0;
      while (__pf.replay.active && n < 90) { __pf.drive(1, F); n++; }
      __rpKey('keyup', 'Enter'); __pf.drive(2, F);
      return { on, fromBefore, on2, guard, again: { active: __pf.replay.active, frames: n } };
    });
    check('replay skip: ENTER held from before the goal into the replay does not count (1 s); a hold begun in its first 0.4 s is let go (0.8 s held); pressed again it skips (0.5 s)',
      stale.on && stale.fromBefore.active && stale.fromBefore.skipT === 0 && stale.fromBefore.el > 1 && stale.on2 && stale.guard.active && stale.guard.skipT === 0 &&
      stale.guard.el > 0.85 && !stale.again.active && Math.abs(stale.again.frames - 30) <= 1, JSON.stringify(stale));
    // ESC skips at once (from 0.4 s in) and does not pause
    const esc = await page.evaluate(() => {
      const F = 1000 / 60;
      const on = __toReplay(0.5, false);
      __watch();
      __rpKey('keydown', 'Escape'); __pf.drive(1, F);
      const one = __pf.replay.active;
      __rpKey('keyup', 'Escape'); __pf.drive(30, F);
      return { on, one, after: __watched() };
    });
    check('replay skip: ESC skips at once and does nothing else (no pause, no latch)', esc.on && !esc.one && quiet(esc.after), JSON.stringify(esc));
    // a hidden tab ends the replay (and pauses the match, as it always has)
    await page.evaluate(() => __forceGoal());
    const hidOn = await waitActive(true, 6000);
    const hid = await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { get: () => true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      const r = { active: __pf.replay.active, paused: __pf.app.paused, tick: __pf.match.tick };
      delete document.hidden;
      __pf.app.paused = false;
      return r;
    });
    check('a hidden tab ends the replay at once (the match pauses as usual)', hidOn && !hid.active && hid.paused, JSON.stringify(hid));

    // 4. Never with REPLAYS OFF, never in the attract match, never for shoot-out kicks.
    const offRes = await page.evaluate(() => { __pf.settings.replays = false; return __forceGoal(); });
    await sleep(1700);
    const offAct = await page.evaluate(() => { const a = __pf.replay.active; __pf.settings.replays = true; return a; });
    await page.evaluate(() => __pf.title());
    await sleep(200);
    const demo = await page.evaluate(() => {
      const c0 = __pf.replay.count, m = __pf.match, b = m.ball, ST = __pf.ST;
      let g = 0; while (m.state !== ST.PLAY && g++ < 600) __pf.step(1);
      const dir = m.teams[0].side, gx = dir > 0 ? 512 : 64;
      const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
      for (let t = 0; t < 2; t++) for (let i = 1; i < 5; i++) { const o = m.teams[t].players[i]; o.x = o.px = 288 - dir * (t ? 90 : 10); o.y = o.py = 100 + i * 40; }
      b.owner = null; b.x = b.px = gx - dir * 42; b.y = b.py = 192; b.z = 0; b.vx = 300 * dir; b.vy = 0; b.vz = 0; b.out = false; b.inGoal = 0; b.lastTouch = m.teams[0].players[4]; b.shotId++;
      g = 0; while (m.state !== ST.GOAL && g++ < 240) __pf.step(1);
      return { goal: m.state === ST.GOAL, due: __pf.replay.due, c0 };
    });
    await sleep(1700);
    const demoAct = await page.evaluate(() => ({ a: __pf.replay.active, c: __pf.replay.count }));
    const pens = await page.evaluate((c) => {
      const { ST } = __pf;
      __pf.settings.drawPens = true;
      __pf.startTeams(c);
      const m = __pf.match, c0 = __pf.replay.count;
      let g = 0, due = 0, pensTicks = 0;
      while (m.state !== ST.FULLTIME && g++ < 40000) {
        m.skip = true;
        if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
        __pf.step(1);
      }
      __pf.app.replayDue = false;      // (a regulation goal stepped past here never reached its replay)
      while ((m.state !== ST.FULLTIME || m.pensDue) && g++ < 80000) { __pf.step(1); if (m.state === ST.PENS) pensTicks++; if (__pf.replay.due) due++; }
      __pf.settings.drawPens = false;
      return { done: m.pensDone, pens: Array.from(m.pensScore), due, pensTicks, c0 };
    }, club);
    await sleep(600);
    const pensAct = await page.evaluate(() => ({ a: __pf.replay.active, c: __pf.replay.count }));
    check('no replay with REPLAYS OFF, in the attract match, or for shoot-out kicks (EV.PEN)',
      offRes.goal && !offRes.due && !offAct && demo.goal && !demo.due && !demoAct.a && demoAct.c === demo.c0 &&
      pens.done && pens.pens[0] + pens.pens[1] > 0 && pens.due === 0 && !pensAct.a && pensAct.c === pens.c0,
      `off: goal ${offRes.goal} due ${offRes.due}; attract: goal ${demo.goal} due ${demo.due}; shoot-out ${pens.pens.join('-')} over ${pens.pensTicks} ticks, due ${pens.due}`);

    // 5. Identical results: one seeded 1P match with scripted input (a function of the tick),
    // played to full time frame by frame with replays on and with replays off.
    const scripted = (on, seed) => page.evaluate(([on, ms, seed]) => {
      const ST = __pf.ST, inp = __pf.input;
      __pf.replay.off = !on;
      // (seed 8642 until the team AI of priority items 2/4/7/8: it then scored only twice; the
      // caller now searches from 8645 for a match with three goals, as each sim change moves them)
      __pf.start('1p', 'easy', { seed, halfSeconds: 60 });
      const m = __pf.match, c0 = __pf.replay.count;
      inp.down.fill(0); inp.latch.fill(0);
      const hash = (t) => { let x = Math.imul(t + 0x9e37, 0x85ebca6b) >>> 0; x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35) >>> 0; x ^= x >>> 16; return x / 4294967296; };
      __pf.app.tickHook = (mm) => {
        const t = mm.tick, dn = inp.down, la = inp.latch;
        if (t % 15 === 0) {
          const ph = t / 15, r1 = hash(ph * 3 + 1), r2 = hash(ph * 3 + 2), r3 = hash(ph * 3 + 3), side = mm.teams[0].side;
          dn[0] = dn[1] = dn[2] = dn[3] = 0;
          if (r1 < 0.75) dn[side > 0 ? 3 : 1] = 1; else if (r1 < 0.85) dn[side > 0 ? 1 : 3] = 1;
          if (r2 < 0.3) dn[0] = 1; else if (r2 < 0.6) dn[2] = 1;
          dn[10] = r3 < 0.5 ? 1 : 0;
          if (r3 > 0.8) la[8] = 1;
        }
        const s = t % 40;
        if (s === 0) { dn[9] = 1; la[9] = 1; } else if (s === 10) dn[9] = 0;
      };
      let frames = 0, rframes = 0;
      while (m.state !== ST.FULLTIME && frames < 120000) { __pf.drive(1, ms); frames++; if (__pf.replay.active) rframes++; }
      __pf.app.tickHook = null;
      inp.down.fill(0); inp.latch.fill(0);
      __pf.replay.off = true;
      const gl = m.glog, n = gl.n;
      return {
        res: JSON.stringify({ score: Array.from(m.score), tick: m.tick, shots: Array.from(m.shots), saves: Array.from(m.saves),
          glog: { n, team: Array.from(gl.team).slice(0, n), scorer: Array.from(gl.scorer).slice(0, n), min: Array.from(gl.min).slice(0, n),
            og: Array.from(gl.og).slice(0, n), assist: Array.from(gl.assist).slice(0, n) }, pstat: Array.from(m.pstat),
          ball: [m.ball.x, m.ball.y], p: m.players.map((p) => [p.x, p.y]) }),
        score: Array.from(m.score), goals: n, frames, rframes, replays: __pf.replay.count - c0, ft: m.state === ST.FULLTIME,
      };
    }, [on, MS, seed]);
    let seed = 8645, roff = await scripted(false, seed);
    for (let k = 0; k < 8 && roff.goals < 3; k++) roff = await scripted(false, ++seed);
    const ron = await scripted(true, seed);
    check('identical results: the same seeded 1P match (scripted input, many goals) played to full time with replays on and off ends with the same score, glog, pstat, ticks and positions',
      ron.ft && roff.ft && ron.res === roff.res && ron.goals >= 3 && ron.replays === ron.goals && roff.replays === 0 && ron.frames > roff.frames,
      `seed ${seed}: score ${ron.score.join('-')} / ${roff.score.join('-')}, ${ron.goals} goals, ${ron.replays} replays (${ron.rframes} replay frames); ${ron.frames} frames on, ${roff.frames} off; identical ${ron.res === roff.res}`);

    // 6. No per-frame allocation during a replay, and in live play with replays on (the method
    // and threshold of the live-play check above: best of three windows under 32 B/frame).
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await page.evaluate(([c, ms]) => {
      // warm the JIT off the clock: whole replays frame by frame
      __pf.replay.off = false;
      __pf.startTeams(c);
      for (let k = 0; k < 8; k++) {
        __forceGoal();
        let f = 0;
        while (!__pf.replay.active && f++ < 300) __pf.drive(1, ms);
        // and the skip bar: ENTER (key index 17) held 0.25 s at a time, never long enough to skip
        let h = 0;
        while (__pf.replay.active && f++ < 2000) {
          if (__pf.replay.r.elapsed > 0.5) { h = (h + 1) % 40; __pf.input.down[17] = h < 15 ? 1 : 0; }
          __pf.drive(1, ms);
        }
        __pf.input.down[17] = 0;
      }
    }, [club, MS]);
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const sample = async (body, count) => {
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await page.evaluate(() => __pf.app.frames);
      await page.evaluate(() => { window.__rpF = 0; window.__rpOn = true; const t = () => { if (!window.__rpOn) return; if (__pf.replay.active) window.__rpF++; requestAnimationFrame(t); }; requestAnimationFrame(t); });
      await body();
      const prof = await cdp.send('HeapProfiler.stopSampling');
      const fr1 = await page.evaluate(() => __pf.app.frames);
      const rf = await page.evaluate(() => { window.__rpOn = false; return window.__rpF; });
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
      const hot = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      return { frames, rf, perFrame: hot / frames, top: all.slice(0, 3) };
    };
    const rwins = [];
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => __forceGoal());
      await waitActive(true, 6000);
      rwins.push(await sample(async () => {
        // ENTER held in bursts as the replay plays: the skip bar fills to about 0.2 s and empties
        // (never a skip; frame-paced, so a slow frame cannot stretch a burst)
        await page.evaluate(() => {
          const d = __pf.input.down;
          let off = 0;
          window.__burst = true;
          const t = () => {
            if (!window.__burst) { d[17] = 0; return; }
            if (d[17]) { if (__pf.app.skipT >= 0.2) { d[17] = 0; off = 0; } } else if (++off >= 20) d[17] = 1;
            requestAnimationFrame(t);
          };
          requestAnimationFrame(t);
        });
        await sleep(4500);
        await page.evaluate(() => { window.__burst = false; });
      }));
      await page.evaluate(() => __pf.replay.end());
    }
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = keys[i % 4];
        await page.keyboard.down(k);
        if (i % 3 === 0) await page.keyboard.press('Space');
        if (i % 4 === 1) { await page.keyboard.down('KeyJ'); await sleep(250); await page.keyboard.up('KeyJ'); }
        if (i % 4 === 3) await page.keyboard.press('KeyK');
        await sleep(i % 4 === 1 ? 250 : 500);
        await page.keyboard.up(k);
      }
    };
    await page.evaluate((c) => {
      // and live play: a match of sim ticks with random keys and draws, off the clock
      const dn = __pf.input.down, la = __pf.input.latch;
      let seed = 4321;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      __pf.startTeams(c);
      let g = 0;
      while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
        if (g % 20 === 0) {
          dn[0] = dn[1] = dn[2] = dn[3] = 0;
          if (rnd() < 0.85) dn[(rnd() * 4) | 0] = 1;
          dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
          dn[10] = rnd() < 0.3 ? 1 : 0;
          if (rnd() < 0.25) la[8] = 1;
        }
        __pf.match.skip = true; __pf.step(1);
        if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
      }
      dn.fill(0); la.fill(0);
      __pf.app.replayDue = false;
      __pf.startTeams(c);
    }, club);
    await play(12);
    const lwins = [];
    for (let i = 0; i < 3; i++) lwins.push(await sample(() => play(12)));
    await cdp.detach();
    for (const [i, w] of rwins.entries()) {
      console.log(`      replay window ${i + 1}: ${w.frames} frames (${w.rf} in a replay), ${f1(w.perFrame)} B/frame`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    for (const [i, w] of lwins.entries()) {
      console.log(`      live window (replays on) ${i + 1}: ${w.frames} frames (${w.rf} in a replay), ${f1(w.perFrame)} B/frame`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
    }
    const rr = rwins.map((x) => x.perFrame).sort((x, y) => x - y), lr = lwins.map((x) => x.perFrame).sort((x, y) => x - y);
    const rf = rwins.reduce((s, w) => s + w.rf, 0), rfAll = rwins.reduce((s, w) => s + w.frames, 0);
    check('no per-frame allocations during a goal replay, the skip bar filling and emptying (optimised steady state)', rr[0] < 32 && rf > rfAll * 0.8,
      `B/frame over three 4.5 s windows: best ${f1(rr[0])}, median ${f1(rr[1])}, worst ${f1(rr[2])}; pass = best under 32; ${rf}/${rfAll} frames in a replay`);
    check('no per-frame allocations in live play with replays on (optimised steady state)', lr[0] < 32,
      `B/frame over three 6 s windows: best ${f1(lr[0])}, median ${f1(lr[1])}, worst ${f1(lr[2])}; pass = best under 32`);

    // 7. The SETTINGS screen with the REPLAYS row (screenshot).
    await page.evaluate(() => { __pf.replay.off = true; __pf.title(); });
    await sleep(300);
    await toExtras();
    // (a key can land a frame late on this machine: move until the row is reached)
    const setRow = await extrasRow(page, 'settings');
    for (let i = 0; i < 9 && await page.evaluate(() => __pf.extras.ui.sel) !== setRow; i++) await press('ArrowDown');
    await press('Enter');
    for (let i = 0; i < 8 && await page.evaluate(() => __pf.extras.ui.setSel) !== 4; i++) await press('ArrowDown');
    await sleep(300);
    await page.screenshot({ path: resolve(OUT, '19-settings-replays.png') });
    const setText = await texts();
    const setL = await page.evaluate(() => __pf.layout());
    const setIss = layoutIssues(setL.items, setL.w, setL.h);
    const setPal = await palCheck();
    const sel = await page.evaluate(() => __pf.extras.ui.setSel);
    await press('Escape'); await press('Escape');
    check('SETTINGS shows the REPLAYS row (ON) and its help; no text overlaps; palette-exact',
      sel === 4 && /REPLAYS/.test(setText) && /SHOW A REPLAY AFTER EVERY GOAL/.test(setText) && setIss.length === 0 && setPal.off === 0,
      `row ${sel}; issues ${setIss.slice(0, 3).join('; ')}; ${setPal.off} off-palette px`);
  }

  // ---- weather and time of day (phase 2.4) -----------------------------------------------------
  // Club matches started with explicit choices (startTeams setup weather / time); this suite's
  // RANDOM -> CLEAR NIGHT hook (__pfWeatherOff) does not touch explicit ones.
  {
    const base = { home: 0, away: 1, humans: [true, false], diff: 2 };
    const texts = () => page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
    // The commentary strip slides in and out past the bottom edge for 6 ticks (100 ms), which
    // reads as text outside the frame; a real problem stays put, so up to four looks 120 ms apart.
    const hudIssues = async () => {
      let iss = [];
      for (let k = 0; k < 4; k++) {
        if (k > 0) await sleep(120);
        iss = await page.evaluate(() => __pf.layout()).then((L) => layoutIssues(L.items, L.w, L.h));
        if (iss.length === 0) break;
      }
      return iss;
    };
    // Mean luminance of the frame below the scoreboard, and mean R - B of its pixels that are
    // not grass (lines, players, goal, terrace): the palette's greens barely shift with the
    // light's colour, so warmth shows on everything else. Taken at the kick-off whistle, when
    // the camera and players stand in the same place whatever the match seed.
    const tone = () => page.evaluate(() => {
      __pf.scene.alpha = 1; __pf.render();
      const f = __pf.renderer.readFrame();
      let lum = 0, n = 0, warm = 0, wn = 0;
      for (let y = 0; y < 140; y++) for (let x = 0; x < f.w; x++) {
        const i = (y * f.w + x) * 4;          // rows bottom-up: y < 140 is the lower 140 rows
        const r = f.data[i], g = f.data[i + 1], b = f.data[i + 2];
        lum += 0.3 * r + 0.5 * g + 0.2 * b; n++;
        if (!(g > r + 16 && g > b + 16)) { warm += r - b; wn++; }
      }
      return { lum: lum / n, warm: warm / Math.max(1, wn) };
    });
    const looks = [['CLEAR', 'NIGHT'], ['RAIN', 'NIGHT'], ['SNOW', 'NIGHT'], ['WINDY', 'NIGHT'], ['CLEAR', 'DUSK'], ['CLEAR', 'DAY']];
    const seen = {};
    for (const [w, t] of looks) {
      await page.evaluate((c) => { __pf.replay.off = true; __pf.startTeams(c); }, { ...base, weather: w, time: t });
      await page.evaluate(() => { const { ST } = __pf, m = __pf.match; let g = 0; while (m.state !== ST.PLAY && g++ < 400) __pf.step(1); });
      const kickTone = await tone();
      await page.evaluate(() => __pf.step(150));
      await sleep(400);
      await page.screenshot({ path: resolve(OUT, `20-weather-${w.toLowerCase()}-${t.toLowerCase()}.png`) });
      const info = await page.evaluate(() => {
        const c = __pf.weather.cond, m = __pf.match, S = __pf.scene;
        return { w: c && c.weather, t: c && c.time, grip: m.grip, speed: m.speed, wind: Math.hypot(m.windX, m.windY), pKind: S.pKind, pCount: S.pCount, pitch: __pf.weather.pitch, ballTint: S.ballTint };
      });
      seen[`${w}/${t}`] = { ...info, pal: await palCheck(), tone: kickTone, iss: await hudIssues(), text: await texts() };
    }
    const s = (k) => seen[k];
    const palBad = Object.entries(seen).filter(([, v]) => v.pal.off > 0 || v.iss.length > 0 || v.text.length === 0);
    check('weather: every weather and time of day palette-exact, HUD clear (screenshots 20-weather-*)',
      palBad.length === 0, palBad.map(([k, v]) => `${k}: ${v.pal.off} off-palette px, ${v.iss.slice(0, 2).join('; ')}`).join(' | ') ||
      Object.entries(seen).map(([k, v]) => `${k} ${v.pal.used} colours`).join(', '));
    check('weather: each look as built (CLEAR NIGHT neutral; RAIN mud + rain; SNOW snow pitch + flakes + orange ball; WINDY wind + leaves; DUSK warmer, DAY brighter with stronger stripes)',
      s('CLEAR/NIGHT').grip === 1 && s('CLEAR/NIGHT').pKind === 0 && s('CLEAR/NIGHT').pitch === '' &&
      s('RAIN/NIGHT').grip < 1 && s('RAIN/NIGHT').pKind === 1 && s('RAIN/NIGHT').pitch === 'M' &&
      s('SNOW/NIGHT').grip > 1 && s('SNOW/NIGHT').speed < 1 && s('SNOW/NIGHT').pKind === 2 && s('SNOW/NIGHT').pitch === 'S' && s('SNOW/NIGHT').ballTint >= 0 &&
      s('WINDY/NIGHT').wind > 0 && s('WINDY/NIGHT').pKind === 3 &&
      s('CLEAR/DUSK').tone.warm > s('CLEAR/NIGHT').tone.warm + 8 && s('CLEAR/DAY').tone.lum > s('CLEAR/NIGHT').tone.lum + 6 && s('CLEAR/DAY').pitch === 'D' &&
      s('SNOW/NIGHT').tone.lum > s('CLEAR/NIGHT').tone.lum + 30,
      Object.entries(seen).map(([k, v]) => `${k}: lum ${f1(v.tone.lum)} warm ${f1(v.tone.warm)}`).join(', '));

    // ---- the indoor cage (phase 6.4, createMatch cage; docs/specs/phase6-4-cage.md) -------------
    // A cage club match (started with RAIN / DUSK asked for: indoors it is CLEAR under the hall's
    // lights), palette-exact with the HUD clear; the front fence drawn over the near side only
    // (the frame with and without the scene's fence pass differs in its band and nowhere else);
    // a lofted ball rebounding high off the far wall and staying in play. Screenshots 22-24 (the
    // last two the exact frames, 4x).
    {
      // (page side: the frame drawn now as a PNG, 4x, base64; called in the same task as the set-up,
      // so the game loop cannot step the match in between)
      await page.evaluate(() => {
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
      const savePng = (name, b64) => writeFileSync(resolve(OUT, name), Buffer.from(b64, 'base64'));
      await page.evaluate((c) => { __pf.replay.off = true; __pf.startTeams(c); }, { ...base, cage: true, weather: 'RAIN', time: 'DUSK' });
      await page.evaluate(() => { const { ST } = __pf, m = __pf.match; let g = 0; while (m.state !== ST.PLAY && g++ < 400) __pf.step(1); });
      await page.evaluate(() => __pf.step(150));
      await sleep(400);
      await page.screenshot({ path: resolve(OUT, '22-cage-match.png') });
      const info = await page.evaluate(() => {
        const c = __pf.weather.cond, m = __pf.match, S = __pf.scene;
        return { cage: m.cage, scene: S.cage, w: c && c.weather, t: c && c.time, grip: m.grip, speed: m.speed, wind: Math.hypot(m.windX, m.windY), pKind: S.pKind, pitch: __pf.weather.pitch };
      });
      const pal = await palCheck(), iss = await hudIssues();
      check('cage: a cage club match is the indoor cage (engine cage, CLEAR / INDOOR though RAIN / DUSK was asked for, no particles, the cage pitch); palette-exact, HUD clear (screenshot 22)',
        info.cage === true && info.scene === true && info.w === 'CLEAR' && info.t === 'INDOOR' && info.grip === 1 && info.speed === 1 && info.wind === 0 && info.pKind === 0 &&
        info.pitch === 'C' && pal.off === 0 && iss.length === 0, `${JSON.stringify(info)}; ${pal.off} off-palette px, ${pal.used} colours; ${iss.slice(0, 2).join('; ')}`);
      // the front fence: players and the ball by the near kickboard, the camera on them
      const fence = await page.evaluate(async () => {
        const { FIELD, WALL_PAD, CAGE } = await import('./src/config.js');
        const m = __pf.match, S = __pf.scene, b = m.ball;
        for (let i = 0; i < 10; i++) { const p = m.players[i]; p.x = p.px = FIELD.cx - 70 + i * 14; p.y = p.py = FIELD.y1 - 2 - (i % 3) * 8; p.vx = p.vy = 0; }
        b.owner = null; b.x = b.px = FIELD.cx + 4; b.y = b.py = FIELD.y1 - 3; b.z = b.pz = 0; b.vx = b.vy = b.vz = 0;
        S.snap(m, null);
        const read = () => { S.alpha = 1; __pf.render(); const f = __pf.renderer.readFrame(); return { w: f.w, h: f.h, d: f.data.slice(0, f.w * f.h * 4) }; };
        const a = read(); S.cage = false; const n = read(); S.cage = true;
        const y0 = FIELD.y1 + WALL_PAD - CAGE.frontH - S.camY, y1 = FIELD.y1 + WALL_PAD + 6 - S.camY;
        let inBand = 0, outBand = 0;
        for (let r = 0; r < a.h; r++) for (let x = 0; x < a.w; x++) {
          const i = (r * a.w + x) * 4, y = a.h - 1 - r;
          if (a.d[i] !== n.d[i] || a.d[i + 1] !== n.d[i + 1] || a.d[i + 2] !== n.d[i + 2]) { if (y >= y0 && y < y1) inBand++; else outBand++; }
        }
        return { inBand, outBand, y0, y1, camY: S.camY, png: __grabPng() };
      });
      savePng('23-cage-front-fence.png', fence.png); delete fence.png;
      check('cage: the front fence is drawn over the near side (its band of the frame changes, nothing else does; screenshot 23)',
        fence.inBand > 300 && fence.outBand === 0, JSON.stringify(fence));
      // a lofted ball at the far wall: it rebounds well above the old boards' height and stays in play
      const reb = await page.evaluate(async () => {
        const { FIELD, BOARD_H } = await import('./src/config.js');
        const { EV } = await import('./src/sim/defs.js');
        const m = __pf.match, b = m.ball, { ST } = __pf;
        for (let i = 0; i < 10; i++) { const p = m.players[i]; p.x = p.px = FIELD.x0 + 40 + i * 40; p.y = p.py = FIELD.y1 - 30; p.vx = p.vy = 0; }
        b.owner = null; b.x = b.px = FIELD.cx + 20; b.y = b.py = FIELD.y0 + 44; b.z = b.pz = 16; b.vx = 25; b.vy = -240; b.vz = 100; b.spin = 0;
        let g = 0, at = -1, zAt = 0, out = 0;
        while (g++ < 120) {
          __pf.step(1);
          for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.OUT) out++;
          if (at < 0 && b.vy > 0) { at = g; zAt = b.z; }
          if (at > 0 && g >= at + 5) break;
        }
        __pf.scene.snap(m, null);
        return { at, zAt: +zAt.toFixed(1), z: +b.z.toFixed(1), y: +b.y.toFixed(1), out, play: m.state === ST.PLAY, high: zAt >= BOARD_H, ballOut: b.out, png: __grabPng() };
      });
      savePng('24-cage-rebound.png', reb.png); delete reb.png;
      const pal2 = await palCheck();
      check('cage: a lofted ball rebounds high off the far wall and stays in play (no EV.OUT, no dead ball); palette-exact (screenshot 24)',
        reb.at > 0 && reb.high && reb.out === 0 && reb.play && !reb.ballOut && pal2.off === 0, `${JSON.stringify(reb)}; ${pal2.off} off-palette px`);
    }

    // ---- fouls, free kicks and penalties (phase 6.5, createMatch fouls; docs/specs/phase6-5-fouls.md) ----
    // FOULS is ON by default: a 1P club match has fouls on. A slide into the carrier's back just
    // outside the D (a real foul roll, tried again until it is a foul): the FREE KICK call (screenshot
    // 25), then the kick taken: the fouled side on the ball outside the D, nobody within 38 px (26).
    // A foul in the area (__pf.forceFoul): the PENALTY call, the set piece (27: the taker line and the
    // aim hint, the marker on the taker only), taken with the keyboard (W aims up, J held and
    // released; 28 in the aim): it scores (a save: another penalty, up to four), the score goes up.
    // Then full time and the stats page with its FOULS row (29). Every frame palette-exact, the HUD
    // text clear (frame_check). (The frames and their layout are taken in one page task each, so the
    // game loop cannot move the match on in between.)
    {
      const savePng = (name, b64) => writeFileSync(resolve(OUT, name), Buffer.from(b64, 'base64'));
      await page.evaluate(() => {
        window.__look = async () => {
          const { PAL_U8 } = await import('./src/palette.js');
          const set = new Set();
          for (let i = 0; i < 32; i++) set.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
          const png = __grabPng();
          const L = __pf.layout(), f = __pf.renderer.readFrame();
          let off = 0;
          for (let i = 0, n = f.w * f.h * 4; i < n; i += 4) if (!set.has((f.data[i] << 16) | (f.data[i + 1] << 8) | f.data[i + 2])) off++;
          return { png, items: L.items, w: L.w, h: L.h, off, texts: L.items.filter((i) => i.k === 't').map((i) => i.s).join('|') };
        };
      });
      // the commentary strip slides in past the bottom edge for 6 ticks: not a layout problem
      const issues = (lk) => layoutIssues(lk.items.filter((i) => !(i.k === 't' && i.y + i.h > lk.h - 4)), lk.w, lk.h);
      await page.evaluate((c) => { __pf.replay.off = true; __pf.startTeams(c); }, base);
      const on = await page.evaluate(() => ({ fouls: __pf.match.fouls !== null, setting: __pf.settings.fouls, pk: __pf.match.pk !== null }));
      const fk = await page.evaluate(async () => {
        const { FIELD, AREA_R, PLAYER } = await import('./src/config.js');
        const { PS, oppGoalX } = await import('./src/sim/defs.js');
        const M = await import('./src/sim/match.js');
        const m = __pf.match, { ST } = __pf;
        let tries = 0, ok = false;
        while (!ok && tries++ < 40) {
          let g = 0; while (m.state !== ST.PLAY && g++ < 900) __pf.step(1);
          const t0 = m.teams[0], d = t0.side, c = t0.players[3], s = m.teams[1].players[2];
          const x = oppGoalX(t0) - d * (AREA_R + 12), y = FIELD.cy - 14;
          M.resetPlayer(c, x, y); c.fx = d; c.fy = 0;
          M.resetBall(m.ball, x + 3 * d, y); M.takeBall(m, c);
          M.resetPlayer(s, x - 11 * d, y);
          s.state = PS.SLIDE; s.stateT = 0; s.stateDur = PLAYER.slideTime; s.sdx = d; s.sdy = 0; s.fx = d; s.fy = 0;
          s.slideV0 = PLAYER.slideV0; s.slideV1 = PLAYER.slideV1; s.slideHit = false; s.slideFoul = false;
          g = 0; while (m.state === ST.PLAY && g++ < 20) __pf.step(1);
          ok = m.state === ST.DEAD && m.restart.kind === 1;
        }
        __pf.step(24); __pf.scene.snap(m, null);
        const lk = await __look();
        return { ok, tries, fouls: Array.from(m.fouls), rx: m.restart.x, ry: m.restart.y, gx: oppGoalX(m.teams[0]), dead: m.state === ST.DEAD, lk };
      });
      savePng('25-free-kick.png', fk.lk.png);
      const fkIss = issues(fk.lk);
      check('fouls: FOULS ON by default gives a club match fouls on; a late slide outside the D is a free kick with the FREE KICK call; palette-exact, HUD clear (screenshot 25)',
        on.fouls && on.setting === true && on.pk && fk.ok && fk.dead && /FREE KICK/.test(fk.lk.texts) && fk.lk.off === 0 && fkIss.length === 0,
        `fouls ${fk.fouls.join('-')} after ${fk.tries} slide(s), spot ${f1(fk.rx)},${f1(fk.ry)}; ${fk.lk.off} off-palette px; ${fkIss.slice(0, 2).join('; ')}`);
      // the set-up (docs/specs/prio-3-free-kicks.md): the ball on the spot with nobody on it, the
      // players walking to their places, the big call (25b); then the whistle: the human's taker on
      // it, the short FREE KICK line with the hint, no opponent within FOUL.fkDist (26). The clock
      // held throughout. The keyboard: D and SHIFT held do not move him or the ball (no dribble);
      // SPACE passes it and play is live.
      const setup = await page.evaluate(async () => {
        const { FOUL, DT } = await import('./src/config.js');
        const m = __pf.match, { ST } = __pf, r = m.restart, t = m.time;
        let g = 0; while (m.state === ST.DEAD && m.stateT < FOUL.fkPlace + 1.0 && g++ < 300) __pf.step(1);
        __pf.scene.snap(m, null);
        const lk = await __look();
        return { dead: m.state === ST.DEAD, kind: r.kind, owner: m.ball.owner !== null, bx: m.ball.x - r.x, by: m.ball.y - r.y, held: m.time === t, t, st: m.stateT, lk };
      });
      savePng('25b-free-kick-setup.png', setup.lk.png);
      const suIss = issues(setup.lk);
      check('fouls: the free kick\'s set-up: still a dead ball (the clock held), the ball on the spot with nobody on it, the FREE KICK call; palette-exact, HUD clear (screenshot 25b)',
        setup.dead && setup.kind === 1 && !setup.owner && setup.bx === 0 && setup.by === 0 && setup.held && /FREE KICK/.test(setup.lk.texts) && setup.lk.off === 0 && suIss.length === 0,
        `at ${f1(setup.st)} s; ${setup.lk.off} off-palette px; ${suIss.slice(0, 2).join('; ')}`);
      const ready = await page.evaluate(async () => {
        const { FOUL, FIELD, AREA_R } = await import('./src/config.js');
        const m = __pf.match, { ST } = __pf, r = m.restart, t1 = m.teams[1];
        let g = 0; while (m.state === ST.DEAD && m.stateT < FOUL.fkReady + 0.2 && g++ < 300) __pf.step(1);
        __pf.scene.snap(m, null);
        const tk = m.ball.owner;
        let near = 99;
        for (const q of t1.players) near = Math.min(near, Math.hypot(q.x - r.x, q.y - r.y));
        const lk = await __look();
        return { dead: m.state === ST.DEAD, team: tk ? tk.team.idx : -1, sel: tk ? m.teams[0].players[m.teams[0].selected] === tk : false, near, dist: FOUL.fkDist, area: AREA_R,
          d: tk ? Math.hypot(tk.x - (t1.side > 0 ? FIELD.x0 : FIELD.x1), tk.y - FIELD.cy) : 0, lk };
      });
      savePng('26-free-kick-ready.png', ready.lk.png);
      const rdIss = issues(ready.lk);
      check('fouls: the whistle: the human\'s taker on the ball outside the D, every opponent at least FOUL.fkDist off, the FREE KICK - PASS OR SHOOT line; palette-exact, HUD clear (screenshot 26)',
        ready.dead && ready.team === 0 && ready.sel && ready.near >= ready.dist - 1e-6 && ready.d > ready.area && /FREE KICK - PASS OR SHOOT/.test(ready.lk.texts) &&
        ready.lk.off === 0 && rdIss.length === 0,
        `nearest opponent ${f1(ready.near)} px (>= ${ready.dist}), taker ${f1(ready.d)} px from the goal; ${ready.lk.off} off-palette px; ${rdIss.slice(0, 2).join('; ')}`);
      // (the stick toward the goal he faces: he does not even turn round the ball)
      const at = await page.evaluate(() => { const m = __pf.match, tk = m.ball.owner; return { x: tk.x, y: tk.y, bx: m.ball.x, by: m.ball.y, t: m.time, side: m.teams[0].side }; });
      const fwd = at.side > 0 ? 'KeyD' : 'KeyA';
      await page.keyboard.down('ShiftLeft');
      await page.keyboard.down(fwd);
      await sleep(600);
      const held = await page.evaluate(() => { const m = __pf.match, tk = m.ball.owner; return { dead: m.state === __pf.ST.DEAD, own: tk !== null && tk.team.idx === 0, x: tk ? tk.x : 0, y: tk ? tk.y : 0, bx: m.ball.x, by: m.ball.y, t: m.time }; });
      await page.keyboard.up(fwd);
      await page.keyboard.up('ShiftLeft');
      await press('Space');
      await page.waitForFunction(() => __pf.match.state === __pf.ST.PLAY, null, { timeout: 3000 }).catch(() => {});
      const taken = await page.evaluate(() => { const m = __pf.match; return { play: m.state === __pf.ST.PLAY, kind: m.restart.kind, last: m.fk.last !== null && m.fk.last.team.idx === 0, touch: m.ball.lastTouch !== null && m.ball.lastTouch.team.idx === 0 }; });
      check('fouls: the free kick with the keyboard: the stick at goal (D or A) and SHIFT held for 0.6 s: the ball stays on the spot and the taker behind it (he only squares up to it; no dribble, still dead, the clock held); SPACE passes it and play is live',
        held.dead && held.own && Math.abs(held.bx - at.bx) < 0.5 && Math.abs(held.by - at.by) < 0.5 && Math.hypot(held.x - at.x, held.y - at.y) < 3 && Math.abs(Math.hypot(held.x - held.bx, held.y - held.by) - 6) < 0.05 && held.t === at.t &&
        taken.play && taken.kind === 0 && taken.last && taken.touch,
        `taker moved ${f1(Math.hypot(held.x - at.x, held.y - at.y))} px, ball ${f1(Math.hypot(held.bx - at.bx, held.by - at.by))} px; then ${taken.play ? 'live' : 'still dead'}`);
      // the penalty, with the keyboard
      let pen = null, scored = false, tries = 0, setLk = null, aimLk = null, before = null, after = null;
      while (!scored && tries++ < 4) {
        pen = await page.evaluate(async () => {
          const m = __pf.match, { ST } = __pf;
          const ok = __pf.forceFoul(true);
          const call = /PENALTY/.test(__pf.layout().items.filter((i) => i.k === 't').map((i) => i.s).join('|'));
          const kind = m.restart.kind, t = m.time;
          let g = 0; while (m.state === ST.DEAD && g++ < 200) __pf.step(1);
          __pf.step(10); __pf.scene.snap(m, null);
          const pk = m.pk, team = m.teams[0];
          const lk = await __look();
          const marks = lk.items.filter((i) => i.k === 'g').length;
          return { ok, call, kind, held: m.time === t, state: m.state, end: pk.end, humanT: pk.humanT, humanK: pk.humanK, sel: team.selected, taker: pk.taker.idx,
            tgi: pk.taker.gi, score: m.score[0], glog: m.glog.n, lk, marks };
        });
        if (!setLk) { setLk = pen.lk; savePng('27-penalty-set-piece.png', pen.lk.png); }
        before = pen.score;
        await page.waitForFunction(() => __pf.match.state === __pf.ST.PENALTY && __pf.match.pk.phase === 1, null, { timeout: 6000 }).catch(() => {});
        await page.keyboard.down('KeyW');
        await page.keyboard.down('KeyJ');
        await sleep(450);
        if (!aimLk) {
          aimLk = await page.evaluate(async () => { __pf.scene.snap(__pf.match, null); const lk = await __look(); const pk = __pf.match.pk; return { ...lk, aim: pk.aimY, charging: pk.taker.charging }; });
          savePng('28-penalty-aim.png', aimLk.png);
        }
        await page.keyboard.up('KeyJ');
        await sleep(120);
        await page.keyboard.up('KeyW');
        await page.waitForFunction(() => __pf.match.state !== __pf.ST.PENALTY && !__pf.match.pk.flight, null, { timeout: 8000 }).catch(() => {});
        await sleep(200);
        after = await page.evaluate((gi) => { const m = __pf.match, g = m.glog; return { score: m.score[0], st: m.state, n: g.n, scorer: g.n ? g.scorer[g.n - 1] : -1, assist: g.n ? g.assist[g.n - 1] : 0, gi }; }, pen.tgi);
        scored = after.score === before + 1 && after.scorer === pen.tgi;
      }
      const setIss = issues(setLk), aimIss = issues(aimLk);
      check('fouls: a foul in the area is a PENALTY: the call, then the set piece at the goal team 1 defends (the clock held, the human takes it, the taker line and the aim hint, the marker on the taker only); palette-exact, HUD clear (screenshot 27)',
        pen && pen.ok && pen.call && pen.kind === 2 && pen.held && pen.state === 7 && pen.humanT && !pen.humanK && pen.sel === pen.taker &&
        /UP\/DOWN AIM - HOLD SHOOT, RELEASE/.test(setLk.texts) && /PENALTY/.test(setLk.texts) && setLk.off === 0 && setIss.length === 0,
        `end ${pen && pen.end}, taker no. ${pen && pen.taker + 1}; ${setLk.off} off-palette px; ${setIss.slice(0, 2).join('; ')}`);
      check('fouls: the penalty taken with the keyboard (W aims up, J held, released to strike) scores: the score goes up, the goal log has the taker (screenshot 28: the aim)',
        scored && aimLk.aim < -0.5 && aimLk.charging && aimLk.off === 0 && aimIss.length === 0,
        `${tries} penalt${tries > 1 ? 'ies' : 'y'}; aim ${f1(aimLk.aim)}, score ${before} -> ${after.score}, scorer gi ${after.scorer} (taker ${pen.tgi}), assist ${after.assist}`);
      // full time, the result, RIGHT: the stats page with its FOULS row
      await page.evaluate(() => { const m = __pf.match, { ST } = __pf; let g = 0; while (m.state !== ST.FULLTIME && g++ < 40000) { m.skip = true; __pf.step(1); } __pf.step(110); });
      await sleep(200);
      await press('ArrowRight');
      const st = await page.evaluate(async () => ({ page: __pf.app.resultPage, fouls: Array.from(__pf.match.fouls), lk: await __look() }));
      savePng('29-stats-fouls.png', st.lk.png);
      const stIss = issues(st.lk);
      check('fouls: the stats page has a FOULS row (both sides\' counts) in a match with fouls on; palette-exact, no text over text (screenshot 29)',
        st.page === 1 && /FOULS/.test(st.lk.texts) && /PLAYER OF THE MATCH/.test(st.lk.texts) && st.lk.off === 0 && stIss.length === 0,
        `fouls ${st.fouls.join('-')}; ${st.lk.off} off-palette px; ${stIss.slice(0, 2).join('; ')}`);
      await press('Escape');
    }

    // A goal replay in the rain: the scene keeps the match's weather (particles, light, pitch).
    {
      await page.evaluate((c) => { __pf.replay.off = false; __pf.startTeams(c); }, { ...base, weather: 'RAIN', time: 'DUSK' });
      await page.evaluate(() => __forceGoal());
      const on = await page.waitForFunction(() => __pf.replay.active, null, { timeout: 6000 }).then(() => true).catch(() => false);
      await sleep(500);
      await page.screenshot({ path: resolve(OUT, '21-weather-replay-rain.png') });
      const r = await page.evaluate(() => ({ active: __pf.replay.active, pKind: __pf.scene.pKind, pitch: __pf.weather.pitch, amb0: __pf.scene.amb[0] }));
      const rp = await palCheck();
      await page.evaluate(() => { __pf.replay.end(); __pf.replay.off = true; });
      check('weather: a goal replay in RAIN at DUSK shows the rain, the muddy pitch and the dusk light; palette-exact',
        on && r.active && r.pKind === 1 && r.pitch === 'M' && r.amb0 > 0.4 && rp.off === 0, `${JSON.stringify(r)}, ${rp.off} off-palette px`);
    }

    // No per-frame allocation, and 60 fps, with RAIN and with SNOW on (the method and threshold of
    // the live-play checks above: best of three 6 s windows under 32 B/frame; frame avg < 17.2 ms,
    // p95 < 20 ms).
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)');
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        const k = keys[i % 4];
        await page.keyboard.down(k);
        if (i % 3 === 0) await page.keyboard.press('Space');
        if (i % 4 === 1) { await page.keyboard.down('KeyJ'); await sleep(250); await page.keyboard.up('KeyJ'); }
        if (i % 4 === 3) await page.keyboard.press('KeyK');
        await sleep(i % 4 === 1 ? 250 : 500);
        await page.keyboard.up(k);
      }
    };
    // (and in the indoor cage, phase 6.4: its front fence is drawn every frame)
    for (const w of ['RAIN', 'SNOW', 'CAGE']) {
      const setup = w === 'CAGE' ? { ...base, cage: true } : { ...base, weather: w, time: w === 'RAIN' ? 'NIGHT' : 'DAY' };
      await page.evaluate((c) => {
        // warm the JIT off the clock: a match of sim ticks with random keys and draws
        const dn = __pf.input.down, la = __pf.input.latch;
        let seed = 777;
        const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
        __pf.startTeams(c);
        let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {
            dn[0] = dn[1] = dn[2] = dn[3] = 0;
            if (rnd() < 0.85) dn[(rnd() * 4) | 0] = 1;
            dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
            dn[10] = rnd() < 0.3 ? 1 : 0;
            if (rnd() < 0.25) la[8] = 1;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 3) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.scene.clock = g / 60; __pf.render(); }
        }
        dn.fill(0); la.fill(0);
        __pf.startTeams(c);
      }, setup);
      await play(8);
      await page.evaluate(() => { __pf.frameMs.fill(0); __pf.app.profile = false; });
      const wins = [];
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
        const hot = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
        const frames = Math.max(1, fr1 - fr0);
        wins.push({ frames, perFrame: hot / frames, top: all.slice(0, 3) });
      }
      const fms = await page.evaluate(() => Array.from(__pf.frameMs));
      await page.evaluate(() => { __pf.workMs.fill(0); __pf.app.profile = true; });
      await play(4);
      const wms = await page.evaluate(() => Array.from(__pf.workMs));
      await page.evaluate(() => { __pf.app.profile = false; });
      const live = await page.evaluate(() => ({ w: __pf.weather.cond && __pf.weather.cond.weather, n: __pf.scene.pCount, s: __pf.app.screen, cage: __pf.match.cage && __pf.scene.cage }));
      const f = stats(fms), wk = stats(wms);
      console.log(`      ${w}: frame avg ${f1(f.avg)} ms p95 ${f1(f.p95)} max ${f1(f.max)} | work avg ${f1(wk.avg)} ms p99 ${f1(wk.p99)} max ${f1(wk.max)}`);
      for (const [i, win] of wins.entries()) {
        console.log(`      ${w} window ${i + 1}: ${win.frames} frames, ${f1(win.perFrame)} B/frame`);
        for (const [k, v] of win.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
      }
      const rates = wins.map((x) => x.perFrame).sort((x, y) => x - y);
      const lookOk = w === 'CAGE' ? live.cage === true && live.w === 'CLEAR' : live.w === w && live.n > 0;
      check(`no per-frame allocations with ${w} on (optimised steady state, ${w === 'CAGE' ? 'front fence drawn' : live.n + ' particles'})`, rates[0] < 32 && lookOk && live.s === 1,
        `B/frame over three 6 s windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32`);
      check(`match with ${w} on: 60 fps`, f.avg < 17.2 && f.p95 < 20, `avg ${f1(f.avg)} ms, p95 ${f1(f.p95)} ms, work avg ${f1(wk.avg)} ms, p99 ${f1(wk.p99)} ms`);
    }
    await cdp.detach();
    await page.evaluate(() => __pf.title());
    await sleep(200);
  }

  // ---- no WebGL2 --------------------------------------------------------------
  {
    const p3 = await ctx.newPage();
    const errs3 = [];
    p3.on('pageerror', (e) => errs3.push(e.message));
    await p3.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return type === 'webgl2' ? null : orig.call(this, type, ...rest); };
    });
    await p3.goto(URL);
    await sleep(500);
    const r = await p3.evaluate(() => { const e = document.getElementById('msg'); return { shown: !e.hidden && e.offsetHeight > 0, text: e.textContent }; });
    await p3.screenshot({ path: resolve(OUT, '11-no-webgl2.png') });
    check('clear message when WebGL2 is unavailable', r.shown && /WebGL2/.test(r.text) && errs3.length === 0, r.text.slice(0, 60) + '...');
    await p3.close();
  }

  check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
  if (warnings.length) console.log('      console warnings:', warnings.slice(0, 5).join(' | '));
} catch (e) {
  failed++;
  console.error('playtest crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
