// Boot, app states and the frame loop.
//   frame(): poll input -> fixed 60 Hz sim ticks (accumulator) -> one interpolated draw.
// The loop itself allocates nothing; everything it touches is created once here.

import { DT, MAX_STEPS_PER_FRAME, TEAM_INFO } from './config.js';
import { Renderer } from './renderer.js';
import { Scene } from './scene.js';
import { Input, UI } from './input.js';
import { Sfx } from './audio.js';
import { buildAtlas, buildPitch, applyExternalArt, captureDefaultKits, paintKits, restoreKits, KIT } from './procgen.js';
import { createMatch, stepMatch } from './sim/match.js';
import { ST, EV, PSTAT, PSTAT_N } from './sim/defs.js';
import { drawHud, drawResult, drawTitle, drawPause, drawDebug, drawToast, DIFFS, setTextLog } from './ui.js';
import { createCareerUi } from './career/ui.js';
import { matchOpts } from './career/flow.js';
import { CLUBS } from './career/data.js';
import { createTeamsUi } from './teams/ui.js';
import * as Teams from './teams/teams.js';
import { TEAM_CLUBS } from './teams/data.js';
import { createExtrasUi } from './extras/ui.js';
import { createStats } from './stats.js';
import { createCommentary } from './commentary.js';
import { loadSettings, storeSettings } from './settings.js';
import * as Records from './records.js';

const SCREEN = { TITLE: 0, MATCH: 1, CAREER: 2, TEAMS: 3, EXTRAS: 4 };
const MENU_ROWS = 6;            // 1 PLAYER, 2 PLAYERS, DIFFICULTY, CAREER, TEAMS, EXTRAS
const RESULT_DELAY = 1.6;       // seconds of celebration before the result panel
const TOAST_TIME = 2;           // seconds each ACHIEVEMENT! toast stays up
const NO_TOASTS = [];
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
  const teamsUi = createTeamsUi({ input, sfx, storage, target: window });   // same
  // Settings are read once here (never written at boot); EXTRAS -> SETTINGS hands back changes.
  // The title's DIFFICULTY row is a stored setting too (app.diff is the live copy): a change
  // there is saved at once, and the SETTINGS screen hands back its object with it kept.
  let settings = loadSettings(storage);
  const extrasUi = createExtrasUi({ input, sfx, storage, onSettings: (s) => { s.difficulty = app.diff; settings = s; } });
  const stats = createStats();               // match stats, reset at every kick-off
  const commentary = createCommentary();     // the ticker's lines, built at every kick-off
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
    diff: settings.difficulty,   // club matches: 0 ROOKIE .. 4 EXPERT (Teams.LEVELS)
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
    teams: null,          // club match (1P/2P): { home, away, humans, diff } for the rematch, else null
    teamSpec: null,       // club match: the matchSpec it was started from
    careerSpec: null,     // career match: the fixture spec (club ids, difficulty) for records
    recorded: false,      // this match is in the records (first full-time frame, once)
    resultPage: 0,        // result panel: 0 the result, 1 the stats (reset at full time)
    toasts: NO_TOASTS,    // 'ACHIEVEMENT! <NAME>' lines unlocked by this match
    seasonSeen: null,     // career: the last season-history entry checked for trophies
    ticker: false,        // the commentary strip was drawn this frame (tests)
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

  // Every kick-off: fresh stats, the ticker's lines for these names, nothing recorded yet.
  function kickoff(m) {
    stats.reset(m);
    commentary.reset(m, app.mode !== 'demo');
    app.recorded = false;
    app.resultPage = 0;
    app.toasts = NO_TOASTS;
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
    app.teams = null; app.teamSpec = null; app.careerSpec = null;
    app.mode = mode;
    app.screen = mode === 'demo' ? SCREEN.TITLE : SCREEN.MATCH;
    app.paused = false;
    input.twoPlayer = mode === '2p';
    const o = {
      mode, difficulty, seed: (opts && opts.seed) || nextSeed(),
      ctrl0: input.slots[0], ctrl1: input.slots[1],
    };
    // Automatic switching for the human sides (never the attract match).
    if (mode !== 'demo' && settings.autoSwitch) o.autoSwitch = [true, mode === '2p'];
    if (opts && opts.halfSeconds) o.halfSeconds = opts.halfSeconds;
    if (opts && opts.skills) o.skills = opts.skills;
    app.match = createMatch(o);
    kickoff(app.match);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  function toTitle() { startMatch('demo', 'normal'); }

  // A club match (1P/2P) from the team pickers: setup = { home, away, humans }. Everything
  // the match needs (spec, kits, options) is built here, once, at kick-off. The kits are
  // painted when they are not already (a rematch keeps them).
  function startTeamsMatch(setup) {
    const diff = setup.diff >= 0 ? setup.diff : app.diff;
    const spec = Teams.matchSpec(teamsUi.edits, setup.home, setup.away, setup.humans, diff, nextSeed());
    if (!spec) { toTitle(); return; }
    const same = kitsPainted && app.teamSpec !== null && app.teamSpec.home === spec.home && app.teamSpec.away === spec.away;
    if (!same) {
      paintKits(atlasCanvas, spec.kits);
      renderer.updateTexture(atlas, atlasCanvas);
      kitsPainted = true;
    }
    const two = !!spec.humans[1];
    scene.keepFocus = false;
    input.twoPlayer = two;
    input.textMode = false;
    app.mode = two ? '2p' : '1p';
    app.side = -1; app.pens0 = -1; app.pens1 = -1; app.committed = false;
    app.teams = { home: spec.home, away: spec.away, humans: [spec.humans[0], spec.humans[1]], diff: spec.difficulty };
    app.teamSpec = spec; app.careerSpec = null;
    app.screen = SCREEN.MATCH;
    app.paused = false;
    app.pauseIdx = 0;
    app.match = createMatch(Teams.matchOpts(spec, input.slots[0], input.slots[1], settings.autoSwitch === true));
    kickoff(app.match);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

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
    app.teams = null; app.teamSpec = null; app.careerSpec = spec;
    app.screen = SCREEN.MATCH;
    app.paused = false;
    app.pauseIdx = 0;
    app.pens0 = -1; app.pens1 = -1;       // from the career report once the result is in
    app.committed = false;
    const o = matchOpts(spec, input.slots[0]);
    // Manager matches (no lock): automatic switching when the setting is on. Never in lock
    // mode (the engine ignores it there too) and never for the CPU side.
    if (settings.autoSwitch && spec.lock[spec.human] < 0) o.autoSwitch = [spec.human === 0, spec.human === 1];
    app.match = createMatch(o);
    kickoff(app.match);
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

  // ---- records ---------------------------------------------------------------
  // The finished match as a plain object for src/records.js (built once, at full time).
  function matchSummary(m) {
    const info = m.info || TEAM_INFO, pn = m.pname, g = m.glog, ps = m.pstat;
    const career = app.mode === 'career';
    const humans = career ? [app.side === 0, app.side === 1] : app.mode === '2p' ? [true, true] : [true, false];
    const name = (gi) => (pn && gi >= 0 && gi < 10 && typeof pn[gi] === 'string' ? pn[gi] : '');
    const goals = [];
    for (let i = 0; i < g.n && i < g.team.length; i++) goals.push({ t: g.team[i], name: g.og[i] ? '' : name(g.scorer[i]), og: !!g.og[i] });
    const players = [];
    for (let gi = 0; gi < 10; gi++) {
      players.push({ t: gi < 5 ? 0 : 1, name: name(gi), goals: ps[gi * PSTAT_N + PSTAT.GOALS], assists: ps[gi * PSTAT_N + PSTAT.ASSISTS] });
    }
    let clubs = null, stars = null, difficulty = -1;
    if (career && app.careerSpec) {
      const sp = app.careerSpec;
      clubs = [sp.home, sp.away];
      stars = [CLUBS[sp.home] ? CLUBS[sp.home].stars : 0, CLUBS[sp.away] ? CLUBS[sp.away].stars : 0];
      difficulty = sp.difficulty;
    } else if (app.teamSpec) {
      const sp = app.teamSpec;
      clubs = [sp.home, sp.away];
      stars = [TEAM_CLUBS[sp.home].stars, TEAM_CLUBS[sp.away].stars];
    }
    // 1 PLAYER: the club match's level (0..4); a plain 1p match (tests) maps easy/normal/hard
    // onto EASY/NORMAL/HARD.
    if (!career && app.mode === '1p') {
      const k = DIFFS.indexOf(m.difficulty);
      difficulty = app.teamSpec ? app.teamSpec.difficulty : k >= 0 ? k + 1 : -1;
    }
    return {
      mode: app.mode, humans, codes: [info[0].name, info[1].name], score: [m.score[0], m.score[1]],
      difficulty, goals, players, clubs, stars,
      pens: app.pens0 >= 0 && app.pens1 >= 0 ? [app.pens0, app.pens1] : null,
    };
  }

  // The match has reached full time: stats for the STATS page, then the records (once per
  // match; never the attract match, never a match quit before full time).
  function recordFinished(m) {
    if (app.recorded || app.mode === 'demo' || m.state !== ST.FULLTIME) return;
    app.recorded = true;
    app.resultPage = 0;
    try {
      if (!stats.ready) stats.finish(m);
      const rec = Records.loadRecords(storage);
      const res = Records.recordMatch(rec, matchSummary(m));
      Records.storeRecords(storage, rec);
      const t = [];
      for (const id of res.newAchievements) { const a = Records.achievement(id); if (a) t.push('ACHIEVEMENT! ' + a.name); }
      app.toasts = t.length ? t : NO_TOASTS;
    } catch (e) { /* records never stop the game */ }
  }

  // Career season review (read-only): a league title or a cup in the career's season history
  // unlocks LEAGUE CHAMPIONS / CUP WINNERS. Checked once per history entry.
  function checkSeason() {
    const s = careerUi.state;
    if (!s || !Array.isArray(s.history) || !s.history.length) return;
    const last = s.history[s.history.length - 1];
    if (last === app.seasonSeen) return;
    app.seasonSeen = last;
    try {
      const rec = Records.loadRecords(storage);
      let n = 0;
      for (const h of s.history) n += Records.recordSeason(rec, h).newAchievements.length;
      if (n) Records.storeRecords(storage, rec);
    } catch (e) { /* nothing */ }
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
    stats.tick(m);
    commentary.tick(m);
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
      if (app.screen === SCREEN.CAREER && (careerUi.screen === 'review' || careerUi.screen === 'summary')) checkSeason();
      return;
    }
    if (app.screen === SCREEN.EXTRAS) {
      input.textMode = false;
      if (extrasUi.update() === 'title') toTitle();
      return;
    }
    if (app.screen === SCREEN.TEAMS) {
      const res = teamsUi.update();
      if (res === 'title') toTitle();
      else if (res !== null && typeof res === 'object' && res.match) startTeamsMatch(res.match);
      input.textMode = app.screen === SCREEN.TEAMS && teamsUi.screen === 'name';
      return;
    }
    input.textMode = false;

    if (app.screen === SCREEN.TITLE) {
      if (input.take(UI.UP)) { app.menu = (app.menu + MENU_ROWS - 1) % MENU_ROWS; sfx.blip(false); }
      if (input.take(UI.DOWN)) { app.menu = (app.menu + 1) % MENU_ROWS; sfx.blip(false); }
      const l = input.take(UI.LEFT), r = input.take(UI.RIGHT);
      const nd = Teams.LEVELS.length;
      if (app.menu === 2 && (l || r)) { app.diff = (app.diff + (r ? 1 : nd - 1)) % nd; sfx.blip(false); saveDiff(); }
      if (input.take(UI.OK)) {
        sfx.blip(true);
        if (app.menu === 2) { app.diff = (app.diff + 1) % nd; saveDiff(); }
        else if (app.menu === 3) {
          careerUi.open();
          app.screen = SCREEN.CAREER;
          input.textMode = careerUi.screen === 'wiz-name';
        } else if (app.menu === 5) {
          extrasUi.open();
          app.screen = SCREEN.EXTRAS;
          input.textMode = false;
        } else {
          // 1 PLAYER, 2 PLAYERS and TEAMS open the team screens (the match is chosen there)
          teamsUi.open(app.menu === 0 ? '1p' : app.menu === 1 ? '2p' : 'teams', app.diff);
          app.screen = SCREEN.TEAMS;
          input.textMode = false;
        }
      }
      return;
    }

    // In a match.
    const career = app.mode === 'career';
    if (m.state === ST.FULLTIME) {
      // Career: the result goes into the career on the first full-time frame.
      if (career && !app.committed) commitCareerMatch(m, false);
      if (!app.recorded) recordFinished(m);
      if (m.stateT > RESULT_DELAY) {
        // LEFT/RIGHT: result <-> stats (no other result key uses them, in any mode)
        const l = input.take(UI.LEFT), r = input.take(UI.RIGHT);
        if ((l || r) && settings.statsPage !== 'off') { app.resultPage ^= 1; sfx.blip(false); }
        if (career) {
          // The result is already in: OK only goes on to the report; BACK and QUIT do nothing.
          if (input.take(UI.OK)) { sfx.blip(true); careerUi.afterMatch(); endCareerMatch(); }
        } else if (input.take(UI.OK)) {
          // rematch: the same clubs and sides (club match), or the same mode
          sfx.blip(true);
          if (app.teams !== null) startTeamsMatch(app.teams);
          else startMatch(app.mode, m.difficulty);
        }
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
        recordFinished(m);              // it has reached full time: it counts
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

  // The title's difficulty, saved with the settings (a blocked store keeps it for the session).
  function saveDiff() {
    settings.difficulty = app.diff;
    storeSettings(storage, settings);
  }

  // ---- frame loop -----------------------------------------------------------
  // Loop timing lives in a typed array: fractional numbers stored to closure variables
  // are boxed on the heap by the engine, once per store.
  const T = new Float64Array(3);      // [LAST] previous rAF timestamp (ms), [ACC] unsimulated seconds
  const LAST = 0, ACC = 1, T0 = 2;    // [T0] frame start, when profiling
  let started = false;

  function render() {
    const cur = app.match;
    app.ticker = false;
    if (app.screen === SCREEN.CAREER || app.screen === SCREEN.TEAMS || app.screen === SCREEN.EXTRAS) {
      // Career / team / extras screens: the 400x225 menu view, opaque over the whole frame
      // (the frozen match underneath is not drawn; it would never show).
      sfx.want = 0.05;
      sfx.updateCrowd();
      scene.clock = app.time;
      renderer.beginMenu();
      if (app.screen === SCREEN.CAREER) careerUi.draw(renderer, app.time);
      else if (app.screen === SCREEN.TEAMS) teamsUi.draw(renderer, app.time);
      else extrasUi.draw(renderer, app.time);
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
      // the ticker first, so the HUD (markers, edge arrows) stays on top of it
      app.ticker = !result && !app.paused && settings.commentary && commentary.active;
      if (app.ticker) commentary.draw(renderer);
      drawHud(renderer, cur, scene, !app.paused, career ? app.side : -1);
      if (result) {
        drawResult(renderer, cur, app.mode, scene, app.side, app.pens0, app.pens1, app.resultPage,
          settings.statsPage !== 'off' ? stats : null);
        const n = app.toasts.length;
        if (n > 0) {
          const i = Math.floor((cur.stateT - RESULT_DELAY) / TOAST_TIME);
          if (i >= 0 && i < n) drawToast(renderer, app.toasts[i]);
        }
      } else if (app.paused) drawPause(renderer, career, app.pauseIdx);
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
    if (app.screen === SCREEN.CAREER || app.screen === SCREEN.TEAMS || app.screen === SCREEN.EXTRAS) {
      // Career / team / extras screens: the match underneath is frozen (no ticks).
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
    recordFinished(app.match);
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
      // One render with the layout log on: every text box, small graphic and dialog cover
      // drawn this frame, in drawing order (see setTextLog in src/ui.js).
      layout() {
        const log = [];
        setTextLog(log);
        try { render(); } finally { setTextLog(null); }
        return { w: renderer.viewW, h: renderer.viewH, items: log };
      },
      slot: input.slots[0],
      career: careerUi,
      atlasCanvas,
      KIT,
      startCareer: startCareerMatch,
      teams: teamsUi,
      startTeams: startTeamsMatch,
      extras: extrasUi,
      stats,
      commentary,
      get settings() { return settings; },
      records: () => Records.loadRecords(storage),
    };
  }

  toTitle();
  requestAnimationFrame(frame);
  registerServiceWorker(params);
}

// Installable app: sw.js caches every file for offline play. Only over http(s), and not
// with ?debug or ?nosw (tests and development see the files as they are) unless ?sw=1.
// ?nosw also removes a worker registered earlier, so a stale cache can be cleared.
function registerServiceWorker(params) {
  try {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    const sw = navigator.serviceWorker;
    if (params.get('sw') !== '1') {
      if (params.has('nosw')) {
        sw.getRegistrations().then((list) => { for (const r of list) r.unregister(); }).catch(() => {});
        return;
      }
      if (params.has('debug')) return;
    }
    sw.register('sw.js').catch(() => {});
  } catch (e) { /* no offline play, nothing else changes */ }
}
