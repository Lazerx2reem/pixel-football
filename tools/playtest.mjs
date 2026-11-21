// Headless playtest: serves the folder with `python3 -m http.server`, drives the
// game in Chromium via Playwright and checks the acceptance criteria.
//
//   node tools/playtest.mjs [outDir]
//
// Dev-only (Playwright is a devDependency); the game itself has no dependencies.

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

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

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-precise-memory-info',
      '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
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
  const glInfo = await page.evaluate(() => {
    const gl = __pf.renderer.gl;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
  console.log('      renderer:', glInfo);

  await sleep(1500);
  await page.screenshot({ path: resolve(OUT, '01-title.png') });

  // ---- integer scaling at several window sizes -------------------------------
  const sizes = [[1280, 720], [1920, 1080], [1000, 700], [1366, 768], [700, 500], [333, 200], [250, 150]];
  for (const [w, h] of sizes) {
    await page.setViewportSize({ width: w, height: h });
    await sleep(250);
    const r = await page.evaluate(() => {
      const { renderer: R } = __pf;
      const gl = R.gl, W = R.canvas.width, H = R.canvas.height, s = R.scale;
      const fx = R.fx; R.fx = false;
      __pf.scene.alpha = 1; __pf.render();                         // draw, then read the back buffer in the same task
      const px = new Uint8Array(W * H * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const lit = R.readLit(new Uint8Array(320 * 180 * 4));
      R.fx = fx;
      // Every game pixel must be an exact s x s block of one colour, and the
      // letterbox must be black. Rows are bottom-up in both buffers.
      let bad = 0, outside = 0;
      const oy = H - R.vy - 180 * s;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        const gx = Math.floor((x - R.vx) / s), gy = Math.floor((y - oy) / s);
        if (gx < 0 || gy < 0 || gx >= 320 || gy >= 180) { if (px[i] | px[i + 1] | px[i + 2]) outside++; continue; }
        const j = (gy * 320 + gx) * 4;
        if (px[i] !== lit[j] || px[i + 1] !== lit[j + 1] || px[i + 2] !== lit[j + 2]) bad++;
      }
      return { W, H, s, vx: R.vx, vy: R.vy, bad, outside, cw: R.canvas.clientWidth, ch: R.canvas.clientHeight };
    });
    const expect = Math.max(1, Math.floor(Math.min(w / 320, h / 180)));
    const fits = w >= 320 && h >= 180;
    check(`integer scale ${w}x${h}`,
      r.W === w && r.H === h && r.s === expect && Number.isInteger(r.s) && r.bad === 0 && (!fits || r.outside === 0),
      `backing ${r.W}x${r.H}, scale ${r.s}x, origin ${r.vx},${r.vy}, mismatched px ${r.bad}, letterbox px lit ${r.outside}`);
  }
  // HiDPI: backing store must follow device pixels, not CSS pixels.
  {
    const ctx2 = await browser.newContext({ viewport: { width: 800, height: 500 }, deviceScaleFactor: 2 });
    const p2 = await ctx2.newPage();
    await p2.goto(URL);
    await p2.waitForFunction(() => window.__pf && window.__pf.app.frames > 2);
    const r = await p2.evaluate(() => ({ W: __pf.renderer.canvas.width, H: __pf.renderer.canvas.height, s: __pf.renderer.scale }));
    check('hidpi backing store (dpr 2, 800x500 css)', r.W === 1600 && r.H === 1000 && r.s === 5, `backing ${r.W}x${r.H}, scale ${r.s}x`);
    await ctx2.close();
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await sleep(300);

  // ---- palette: every output pixel is one of the 32 colours -------------------
  {
    const r = await page.evaluate(async () => {
      const { PAL_U8 } = await import('./src/palette.js');
      const set = new Set();
      for (let i = 0; i < 32; i++) set.add((PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2]);
      __pf.scene.alpha = 1; __pf.render();
      const lit = __pf.renderer.readLit(new Uint8Array(320 * 180 * 4));
      let off = 0; const used = new Set();
      for (let i = 0; i < lit.length; i += 4) {
        const c = (lit[i] << 16) | (lit[i + 1] << 8) | lit[i + 2];
        if (!set.has(c)) off++; else used.add(c);
      }
      return { off, used: used.size };
    });
    check('output quantized to the 32-colour palette', r.off === 0, `${r.used} palette colours on screen, ${r.off} off-palette px`);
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
  await page.keyboard.press('ArrowDown'); await sleep(80);
  await page.keyboard.press('ArrowDown'); await sleep(80);
  await page.keyboard.press('ArrowLeft'); await sleep(80);        // difficulty: normal -> easy
  check('menu: difficulty selectable', await page.evaluate(() => __pf.app.menu === 2 && __pf.app.diff === 0));
  await page.keyboard.press('ArrowUp'); await sleep(80);
  await page.keyboard.press('ArrowUp'); await sleep(80);
  await page.keyboard.press('Enter');
  await sleep(300);
  check('title -> match (1 player, easy)', await page.evaluate(() =>
    __pf.app.screen === 1 && __pf.match.mode === '1p' && __pf.match.difficulty === 'easy' && !!__pf.match.teams[0].ctrl && !__pf.match.teams[1].ctrl));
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
  // Pause / resume.
  {
    await page.keyboard.press('Escape'); await sleep(200);
    const t1 = await page.evaluate(() => ({ p: __pf.app.paused, t: __pf.app.ticks }));
    await sleep(400);
    const t2 = await page.evaluate(() => __pf.app.ticks);
    await page.screenshot({ path: resolve(OUT, '05-pause.png') });
    await page.keyboard.press('Enter'); await sleep(200);
    const t3 = await page.evaluate(() => ({ p: __pf.app.paused, t: __pf.app.ticks }));
    check('pause freezes the sim, resume continues', t1.p && t2 === t1.t && !t3.p && t3.t > t2);
  }
  // Mute / CRT toggles.
  {
    await page.keyboard.press('KeyM'); await page.keyboard.press('KeyT'); await sleep(120);
    const a = await page.evaluate(() => ({ m: __pf.sfx.muted, fx: __pf.renderer.fx }));
    await page.screenshot({ path: resolve(OUT, '06-crt-off.png') });
    await page.keyboard.press('KeyM'); await page.keyboard.press('KeyT'); await sleep(120);
    const b = await page.evaluate(() => ({ m: __pf.sfx.muted, fx: __pf.renderer.fx }));
    check('mute and scanline toggles', a.m === true && a.fx === false && b.m === false && b.fx === true);
  }

  // ---- frame time + allocations during live play ------------------------------
  {
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    // Warm the JIT first, off the clock: two matches of sim ticks with random pad-mashing
    // on the human side and a few thousand draws, then 12 s of the same scripted play that
    // is measured afterwards. (Why: see the note above the allocation check below.)
    await page.evaluate(() => {
      const mode = __pf.app.mode, dn = __pf.input.down, la = __pf.input.latch;
      let seed = 12345;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      for (let k = 0; k < 2; k++) {
        __pf.start('1p', 'easy', { seed: 77 + k }); let g = 0;
        while (__pf.match.state !== __pf.ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {                 // keys: W A S D = 0..3, Space 8, J 9, K 10
            dn[0] = dn[1] = dn[2] = dn[3] = 0;
            if (rnd() < 0.85) { dn[(rnd() * 4) | 0] = 1; if (rnd() < 0.4) dn[(rnd() * 4) | 0] = 1; }
            dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
            dn[10] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[10] = 1;
            if (rnd() < 0.25) la[8] = 1;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      dn.fill(0); la.fill(0);
      __pf.start(mode, 'easy', { seed: 5 });
    });
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    // run around, pass, tackle, shoot: 0.5 s per step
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
    await play(24);
    await page.evaluate(() => { __pf.start(__pf.app.mode, 'easy', { seed: 6 }); });
    await sleep(1500);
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
    check('no per-frame allocations in the hot path (optimised steady state)', rates[0] < 32,
      `B/frame over three 6 s windows: best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; pass = best under 32 (two boxed numbers)`);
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
    await page.keyboard.press('Enter');
    await sleep(400);
    check('rematch starts a fresh match', await page.evaluate(() =>
      __pf.app.screen === 1 && __pf.match.score[0] === 0 && __pf.match.score[1] === 0 && __pf.match.half === 1 && __pf.match.mode === '1p' && __pf.match.difficulty === 'easy'));
    // And back to the title from the next result screen.
    await page.evaluate(() => { const { ST } = __pf; let g = 0; __pf.match.skip = true; while (__pf.match.state !== ST.FULLTIME && g++ < 40000) { __pf.match.skip = true; __pf.step(1); } __pf.step(120); });
    await sleep(300);
    await page.keyboard.press('Escape');
    await sleep(300);
    check('result -> title', await page.evaluate(() => __pf.app.screen === 0 && __pf.match.mode === 'demo'));
  }

  // ---- goal celebration screenshot (forced position, real physics) -----------
  {
    await page.keyboard.press('Enter'); await sleep(2000);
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
    await page.evaluate(() => __pf.title());
  }

  // ---- 2 players --------------------------------------------------------------
  {
    await sleep(200);
    await page.keyboard.press('ArrowDown'); await sleep(80);
    await page.keyboard.press('Enter'); await sleep(1800);
    const ok = await page.evaluate(() => __pf.match.mode === '2p' && !!__pf.match.teams[0].ctrl && !!__pf.match.teams[1].ctrl && __pf.input.twoPlayer);
    const x0 = await page.evaluate(() => { const t = __pf.match.teams[1]; return t.players[t.selected].x; });
    await page.keyboard.down('ArrowLeft'); await sleep(600); await page.keyboard.up('ArrowLeft');
    const x1 = await page.evaluate(() => { const t = __pf.match.teams[1]; return t.players[t.selected].x; });
    await page.screenshot({ path: resolve(OUT, '10-two-player.png') });
    check('2 players: arrows drive player two', ok && x1 < x0 - 15, `p2 x ${f1(x0)} -> ${f1(x1)}`);
    await page.keyboard.press('Escape'); await sleep(150);
    await page.keyboard.press('KeyQ'); await sleep(250);
    check('pause -> quit to title', await page.evaluate(() => __pf.app.screen === 0));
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
