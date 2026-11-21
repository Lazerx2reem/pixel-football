// Boot, app states and the frame loop.
//   frame(): poll input -> fixed 60 Hz sim ticks (accumulator) -> one interpolated draw.
// The loop itself allocates nothing; everything it touches is created once here.

import { DT, MAX_STEPS_PER_FRAME } from './config.js';
import { Renderer } from './renderer.js';
import { Scene } from './scene.js';
import { Input, UI } from './input.js';
import { Sfx } from './audio.js';
import { buildAtlas, buildPitch, applyExternalArt, captureDefaultKits, paintKits, restoreKits, KIT } from './procgen.js';
import { createMatch, stepMatch } from './sim/match.js';
import { ST, EV } from './sim/defs.js';
import { drawHud, drawResult, drawTitle, drawPause, drawDebug, DIFFS } from './ui.js';
import { createCareerUi } from './career/ui.js';
import { matchOpts } from './career/flow.js';

const SCREEN = { TITLE: 0, MATCH: 1, CAREER: 2 };
const RESULT_DELAY = 1.6;       // seconds of celebration before the result panel
const FT_RING = 256;

const canvas = document.getElementById('game');
const msgEl = document.getElementById('msg');

function fail(text) {
  msgEl.textContent = text;
  msgEl.hidden = false;
  canvas.style.display = 'none';
}

const gl = canvas.getContext('webgl2', {
  antialias: false, alpha: false, depth: false, stencil: false,
  powerPreference: 'high-performance', preserveDrawingBuffer: false,
});

if (!gl) {
  fail('This game needs WebGL2, which this browser or device does not provide. ' +
    'Try a current version of Chrome, Firefox, Edge or Safari with hardware acceleration switched on.');
} else {
  boot().catch((e) => {
    console.error(e);
    fail('Could not start the game: ' + (e && e.message ? e.message : e));
  });
}

// Optional pre-rendered art: assets/atlas.json names regions of assets/atlas.png
// that replace the procedural sprites. Anything missing falls back to code-drawn art.
async function loadExternalArt(atlasCanvas, pitchCanvas) {
  try {
    const res = await fetch('assets/atlas.json', { cache: 'no-cache' });
    if (!res.ok) return false;
    const meta = await res.json();
    if (!meta || !meta.image || !meta.frames) return false;
    const img = new Image();
    img.src = 'assets/' + meta.image;
    await img.decode();
    applyExternalArt(atlasCanvas, pitchCanvas, img, meta.frames);
    return true;
  } catch (e) {
    return false;
  }
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const debug = params.has('debug');

  const atlasCanvas = buildAtlas();
  const pitchCanvas = buildPitch();
  const externalArt = params.has('procedural') ? false : await loadExternalArt(atlasCanvas, pitchCanvas);
  // The default kits, kept so every non-career match can put them back after a career
  // match painted the club kits (one snapshot, here, never again).
  captureDefaultKits(atlasCanvas);

  const renderer = new Renderer(canvas, gl);
  const atlas = renderer.makeTexture(atlasCanvas);
  const pitch = renderer.makeTexture(pitchCanvas);
  const scene = new Scene(renderer, atlas, pitch);
  const input = new Input(window);
  const sfx = new Sfx();
  input.onFirstInput = () => sfx.unlock();
  let storage = null;
  try { storage = window.localStorage; } catch (e) { storage = null; }
  const careerUi = createCareerUi({ input, sfx, storage });   // does nothing until opened
  let kitsPainted = false;

  // ---- sizing: backing store = device pixels ---------------------------------
  let pendW = 0, pendH = 0;
  function measure() {
    const dpr = window.devicePixelRatio || 1;
    pendW = Math.max(1, Math.round(canvas.clientWidth * dpr));
    pendH = Math.max(1, Math.round(canvas.clientHeight * dpr));
  }
  measure();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver((entries) => {
      const e = entries[0];
      measure();
      if (e.devicePixelContentBoxSize && e.devicePixelContentBoxSize.length) {
        // Exact device pixels (CSS size x dpr can be a pixel off at fractional zoom).
        // Only trusted when it agrees with the estimate: emulated device scale factors
        // report CSS pixels here.
        const w = e.devicePixelContentBoxSize[0].inlineSize, h = e.devicePixelContentBoxSize[0].blockSize;
        if (Math.abs(w - pendW) <= 2 && Math.abs(h - pendH) <= 2) { pendW = w; pendH = h; }
      }
    });
    try { ro.observe(canvas, { box: 'device-pixel-content-box' }); } catch (e) { ro.observe(canvas); }
  }
  window.addEventListener('resize', measure);

  // ---- app state -------------------------------------------------------------
  const app = {
    screen: SCREEN.TITLE,
    match: null,
    mode: 'demo',
    paused: false,
    menu: 0,
    diff: 1,
    time: 0.5,            // real seconds, for UI blinks (0.5: born fractional, zeroed below)
    seed: (Date.now() & 0x7fffffff) || 1,
    showDebug: false,
    profile: debug,       // record per-frame work time (?debug=1; the test hook toggles it)
    externalArt,
    frames: 0,
    ticks: 0,
    side: -1,             // career: the human's engine team (0 home, 1 away)
    pauseIdx: 0,          // career pause menu row: 0 RESUME, 1 SIM TO FULL TIME
    pens0: -1, pens1: -1, // career cup tie: the shoot-out shown when level at full time
    committed: false,     // career: this match's result is in the career (playRound + save)
  };
  const frameMs = new Float32Array(FT_RING);     // rAF-to-rAF interval
  const workMs = new Float32Array(FT_RING);      // time spent inside frame()
  let ftI = 0;
  const stat = { fps: 60, msAvg: 16.7, msMax: 16.7 };
  app.time = 0;

  function nextSeed() {
    app.seed = (Math.imul(app.seed, 1103515245) + 12345) & 0x7fffffff;
    return app.seed || 1;
  }

  function focusOf(m) {
    if (app.mode === '1p') return m.teams[0].players[m.teams[0].selected];
    if (app.mode === 'career' && app.side >= 0) return m.teams[app.side].players[m.teams[app.side].selected];
    return null;
  }

  function startMatch(mode, difficulty, opts) {
    // Back to the default kits, camera and keys after a career match.
    if (kitsPainted) {
      restoreKits(atlasCanvas);
      renderer.updateTexture(atlas, atlasCanvas);
      kitsPainted = false;
    }
    scene.keepFocus = false;
    input.textMode = false;
    app.side = -1; app.pens0 = -1; app.pens1 = -1; app.committed = false;
    app.mode = mode;
    app.screen = mode === 'demo' ? SCREEN.TITLE : SCREEN.MATCH;
    app.paused = false;
    input.twoPlayer = mode === '2p';
    const o = {
      mode, difficulty, seed: (opts && opts.seed) || nextSeed(),
      ctrl0: input.slots[0], ctrl1: input.slots[1],
    };
    if (opts && opts.halfSeconds) o.halfSeconds = opts.halfSeconds;
    if (opts && opts.skills) o.skills = opts.skills;
    app.match = createMatch(o);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  function toTitle() { startMatch('demo', 'normal'); }

  // A career fixture (spec from the career UI, which has set state.live and saved).
  function startCareerMatch(spec) {
    paintKits(atlasCanvas, spec.kits);
    renderer.updateTexture(atlas, atlasCanvas);
    kitsPainted = true;
    scene.keepFocus = spec.lock[spec.human] >= 0;
    input.twoPlayer = false;
    input.textMode = false;
    app.mode = 'career';
    app.side = spec.human;
    app.screen = SCREEN.MATCH;
    app.paused = false;
    app.pauseIdx = 0;
    app.pens0 = -1; app.pens1 = -1;       // from the career report once the result is in
    app.committed = false;
    app.match = createMatch(matchOpts(spec, input.slots[0]));
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  // The career match has reached full time (first frame) or is being abandoned: the career
  // takes the result now (playRound + save, exactly once), so a reload or a closed tab never
  // replays the fixture. The result panel's shoot-out is the report's. Runs once per match,
  // not per frame.
  function commitCareerMatch(m, abandon) {
    if (app.committed) return;
    app.committed = true;
    if (abandon) careerUi.abandoned(m); else careerUi.matchDone(m);
    const s = careerUi.state, f = s && s.report ? s.report.fixture : null;
    app.pens0 = f && f.pens ? f.pens[0] : -1;
    app.pens1 = f && f.pens ? f.pens[1] : -1;
  }

  // The career match is over and the career UI has read it: back to the career screens,
  // with a fresh attract match (default kits) as the frozen backdrop.
  function endCareerMatch() {
    startMatch('demo', 'normal');
    app.screen = SCREEN.CAREER;
  }

  // ---- sim tick --------------------------------------------------------------
  function dispatch(m) {
    const ev = m.ev, loud = app.screen === SCREEN.MATCH;
    for (let i = 0; i < ev.n; i++) {
      const type = ev.type[i], a = ev.a[i];
      scene.onEvent(type, a, ev.x[i], ev.y[i]);
      if (!loud) continue;
      switch (type) {
        case EV.KICK: sfx.kick(a); break;
        case EV.WHISTLE: sfx.whistle(1, false); break;
        case EV.GOAL: sfx.goal(); break;
        case EV.BOUNCE: sfx.bounce(a); break;
        case EV.POST: sfx.post(); break;
        case EV.TACKLE: sfx.tackle(); break;
        case EV.SAVE: sfx.save(); break;
        case EV.STEAL: sfx.steal(); break;
        case EV.SWITCH: sfx.blip(false); break;
        case EV.HALF: sfx.whistle(2, false); break;
        case EV.FULL: sfx.whistle(3, true); break;
        case EV.OUT: sfx.whistle(1, false); break;
        default: break;
      }
    }
  }

  function tick() {
    const m = app.match;
    input.tick();
    stepMatch(m);
    dispatch(m);
    scene.tick(m, focusOf(m));
    app.ticks++;
  }

  // ---- per-frame UI handling ------------------------------------------------
  function handleUi() {
    const m = app.match;
    if (input.take(UI.MUTE)) sfx.toggleMute();
    if (input.take(UI.FX)) renderer.fx = !renderer.fx;
    if (input.take(UI.DEBUG)) app.showDebug = !app.showDebug;
    if (input.take(UI.FULL)) {
      const d = document;
      if (d.fullscreenElement) d.exitFullscreen();
      else if (d.documentElement.requestFullscreen) d.documentElement.requestFullscreen().catch(noop);
    }

    if (app.screen === SCREEN.CAREER) {
      const res = careerUi.update();
      if (res === 'title') toTitle();
      else if (res !== null && typeof res === 'object' && res.match) startCareerMatch(res.match);
      input.textMode = app.screen === SCREEN.CAREER && careerUi.screen === 'wiz-name';
      return;
    }
    input.textMode = false;

    if (app.screen === SCREEN.TITLE) {
      if (input.take(UI.UP)) { app.menu = (app.menu + 3) % 4; sfx.blip(false); }
      if (input.take(UI.DOWN)) { app.menu = (app.menu + 1) % 4; sfx.blip(false); }
      const l = input.take(UI.LEFT), r = input.take(UI.RIGHT);
      if (app.menu === 2 && (l || r)) { app.diff = (app.diff + (r ? 1 : 2)) % 3; sfx.blip(false); }
      if (input.take(UI.OK)) {
        sfx.blip(true);
        if (app.menu === 2) app.diff = (app.diff + 1) % 3;
        else if (app.menu === 3) {
          careerUi.open();
          app.screen = SCREEN.CAREER;
          input.textMode = careerUi.screen === 'wiz-name';
        } else startMatch(app.menu === 0 ? '1p' : '2p', DIFFS[app.diff]);
      }
      return;
    }

    // In a match.
    const career = app.mode === 'career';
    if (m.state === ST.FULLTIME) {
      // Career: the result goes into the career on the first full-time frame.
      if (career && !app.committed) commitCareerMatch(m, false);
      if (m.stateT > RESULT_DELAY) {
        if (career) {
          // The result is already in: OK only goes on to the report; BACK and QUIT do nothing.
          if (input.take(UI.OK)) { sfx.blip(true); careerUi.afterMatch(); endCareerMatch(); }
        } else if (input.take(UI.OK)) { sfx.blip(true); startMatch(app.mode, m.difficulty); }
        else if (input.take(UI.BACK) || input.take(UI.QUIT)) toTitle();
      }
      return;
    }
    if (app.paused && career) {
      // RESUME / SIM TO FULL TIME (Q is a shortcut for the second). PAUSE is read before
      // OK: a pad's START sets both, and must only resume.
      const up = input.take(UI.UP), down = input.take(UI.DOWN);
      if (up || down) { app.pauseIdx = 1 - app.pauseIdx; sfx.blip(false); }
      const ok = input.take(UI.OK), pz = input.take(UI.PAUSE), q = input.take(UI.QUIT);
      if (pz) { app.paused = false; app.pauseIdx = 0; sfx.blip(true); }
      else if (q || (ok && app.pauseIdx === 1)) {
        sfx.blip(true);
        commitCareerMatch(m, true);     // the rest simulated from the current minute
        app.paused = false;
        app.pauseIdx = 0;
        careerUi.afterMatch();
        endCareerMatch();
      } else if (ok) { app.paused = false; app.pauseIdx = 0; sfx.blip(true); }
      return;
    }
    if (app.paused) {
      if (input.take(UI.QUIT)) { toTitle(); return; }
      if (input.take(UI.OK) || input.take(UI.PAUSE)) { app.paused = false; sfx.blip(true); }
      return;
    }
    if (input.take(UI.PAUSE)) { app.paused = true; app.pauseIdx = 0; sfx.blip(false); return; }
    if (m.state === ST.HALFTIME && input.take(UI.OK)) m.skip = true;
  }

  function noop() {}

  // ---- frame loop -----------------------------------------------------------
  // Loop timing lives in a typed array: fractional numbers stored to closure variables
  // are boxed on the heap by the engine, once per store.
  const T = new Float64Array(3);      // [LAST] previous rAF timestamp (ms), [ACC] unsimulated seconds
  const LAST = 0, ACC = 1, T0 = 2;    // [T0] frame start, when profiling
  let started = false;

  function render() {
    const cur = app.match;
    if (app.screen === SCREEN.CAREER) {
      // Career screens: the frozen match dimmed underneath, opaque panels on top.
      sfx.want = 0.05;
      sfx.updateCrowd();
      scene.clock = app.time;
      scene.draw(cur, 1);
      careerUi.draw(renderer, app.time);
      if (app.showDebug) drawDebug(renderer, stat.fps, stat.msAvg, stat.msMax);
      renderer.flush(atlas);
      renderer.present();
      return;
    }
    const title = app.screen === SCREEN.TITLE;
    const result = !title && cur.state === ST.FULLTIME && cur.stateT > RESULT_DELAY;
    const dim = title ? 1 : app.paused ? 0.75 : result ? 0.6 : 0;
    sfx.want = title ? 0.05 : scene.excite;
    sfx.updateCrowd();

    scene.clock = app.time;
    scene.draw(cur, dim);
    if (title) drawTitle(renderer, app.menu, app.diff, scene, sfx.muted, renderer.fx);
    else {
      const career = app.mode === 'career';
      drawHud(renderer, cur, scene, !app.paused, career ? app.side : -1);
      if (result) drawResult(renderer, cur, app.mode, scene, app.side, app.pens0, app.pens1);
      else if (app.paused) drawPause(renderer, career, app.pauseIdx);
    }
    if (app.showDebug) drawDebug(renderer, stat.fps, stat.msAvg, stat.msMax);
    renderer.flush(atlas);
    renderer.present();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    // Work-time profiling is opt-in (the ` overlay or the test hook): performance.now()
    // hands back a fresh heap number on every call.
    const prof = app.showDebug || app.profile;
    if (prof) T[T0] = performance.now();
    if (!started) { started = true; T[LAST] = now; }
    let dt = (now - T[LAST]) / 1000;
    T[LAST] = now;
    frameMs[ftI] = dt * 1000;
    if (dt > 0.25) dt = 0.25;
    if (dt < 0) dt = 0;
    app.time += dt;

    if (pendW !== canvas.width || pendH !== canvas.height || renderer.scale === 0) renderer.resize(pendW, pendH);

    input.pollPads();
    handleUi();

    const m = app.match;
    if (app.screen === SCREEN.CAREER) {
      // Career screens: the match underneath is frozen (no ticks).
      T[ACC] = 0;
      scene.alpha = 1;
    } else {
      if (!app.paused) {
        T[ACC] += dt;
        let steps = 0;
        while (T[ACC] >= DT && steps < MAX_STEPS_PER_FRAME) { tick(); T[ACC] -= DT; steps++; }
        if (T[ACC] > DT) T[ACC] = DT;       // dropped time: never spiral
      }
      // The attract-mode match loops forever.
      if (app.screen === SCREEN.TITLE && m.state === ST.FULLTIME && m.stateT > 4) toTitle();

      scene.alpha = app.paused ? 1 : T[ACC] / DT;
    }
    render();

    input.endFrame();
    app.frames++;

    if (prof) workMs[ftI] = performance.now() - T[T0];
    ftI = (ftI + 1) % FT_RING;
    if (ftI === 0 || app.showDebug && (ftI & 31) === 0) {
      let s = 0, mx = 0;
      for (let i = 0; i < FT_RING; i++) { s += frameMs[i]; if (frameMs[i] > mx) mx = frameMs[i]; }
      stat.msAvg = s / FT_RING; stat.msMax = mx; stat.fps = stat.msAvg > 0 ? Math.round(1000 / stat.msAvg) : 0;
    }
  }

  // Pause when the tab is hidden mid-match; resume audio when it comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && app.screen === SCREEN.MATCH && app.match.state !== ST.FULLTIME) { app.paused = true; app.pauseIdx = 0; }
  });
  // Leaving the page (reload, close, navigation) during a career match whose result is not
  // in yet: simulate the rest from the current minute and save now, synchronously, so the
  // fixture can never be replayed for a different result.
  window.addEventListener('pagehide', () => {
    if (app.screen !== SCREEN.MATCH || app.mode !== 'career' || app.committed) return;
    commitCareerMatch(app.match, true);
    app.paused = false;
    app.pauseIdx = 0;
    endCareerMatch();
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    fail('The graphics context was lost. Reload the page to continue.');
  });

  if (debug) {
    // Test hook (tools/playtest.mjs). Not used by the game itself.
    window.__pf = {
      app, renderer, scene, input, sfx, frameMs, workMs, ST,
      get match() { return app.match; },
      start: startMatch,
      title: toTitle,
      // Fast-forward the simulation without rendering.
      step(n) { for (let i = 0; i < n; i++) tick(); },
      render,
      slot: input.slots[0],
      career: careerUi,
      atlasCanvas,
      KIT,
      startCareer: startCareerMatch,
    };
  }

  toTitle();
  requestAnimationFrame(frame);
}
