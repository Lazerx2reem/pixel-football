// Boot, app states and the frame loop.
//   frame(): poll input -> fixed 60 Hz sim ticks (accumulator) -> one interpolated draw.
// The loop itself allocates nothing; everything it touches is created once here.

import { DT, MAX_STEPS_PER_FRAME, TEAM_INFO, REPLAY, AI, SUBS } from './config.js';
import { Renderer } from './renderer.js';
import { Scene } from './scene.js';
import { Input, UI, RUMBLE, OK_GUARD } from './input.js';
import { loadKeys } from './keys.js';
import { Sfx, TRACK } from './audio.js';
import { buildAtlas, buildPitch, applyExternalArt, captureDefaultKits, paintKits, restoreKits, weatherPitch, cagePitch, KIT } from './procgen.js';
import { createMatch, stepMatch, makeInputSlot, matchOver, padContext, stageFoul, setTactic, queueSub, unqueueSub, queuedFor, subWhy, SUB_WHY, benchStats, benchPerson, NPERS } from './sim/match.js';
import { ST, EV, PSTAT, PSTAT_N } from './sim/defs.js';
import { drawHud, drawResult, drawTitle, drawPause, drawDebug, drawToast, drawReplayHud, DIFFS, setTextLog, setTitleRows, hitClear, setTouchUi, setPadUi,
  SKIP_KB, SKIP_KB2, SKIP_PAD, SKIP_TOUCH, pauseRows, PAUSE_ROW, drawSubs, SUB_MSG, TEAM_MSG, TEAM_TEXT, setTeamHint, setProMark, drawPossession, drawKeeper } from './ui.js';
import { createPossession, trackPossession, createKeeperWatch, trackKeeper } from './possession.js';
import { Touch, TOUCH } from './touch.js';
import { createCareerUi } from './career/ui.js';
import { matchOpts } from './career/flow.js';
import { tacticProfiles, tacticOf } from './career/model.js';
import { CLUBS } from './career/data.js';
import { createTeamsUi } from './teams/ui.js';
import * as Teams from './teams/teams.js';
import { TEAM_CLUBS, TEAM_N } from './teams/data.js';
import { createExtrasUi } from './extras/ui.js';
import { createFiles } from './extras/files.js';
import { createTournamentUi } from './tournament/ui.js';
import { createTrainingUi } from './training/ui.js';
import { drillOpts } from './training/logic.js';
import { createChallengeUi } from './challenge/ui.js';
import { challengeSpec, challengeOpts, prepareMatch, keepOff } from './challenge/logic.js';
import { createMomentsUi, RESULT_DELAY as MOMENT_RESULT } from './moments/ui.js';
import { momentSpec, momentOpts } from './moments/logic.js';
import { createStats } from './stats.js';
import { createCommentary } from './commentary.js';
import { loadSettings, storeSettings } from './settings.js';
import * as Records from './records.js';
import { createReplay } from './replay.js';
import { conditions, cageConditions, pickWeather, pitchKey, WEATHER, TIMES, INDOOR } from './weather.js';
import { createNet, ROLE } from './online/net.js';
import { createOnlineUi } from './online/ui.js';
import { drawHostPaused, drawGuestMenu, drawWaiting, drawNetDebug } from './online/screens.js';
import { createSession, createEventDedupe, eventWho, clockRateTo, leadRateTo, inputDelayFor, CMD_SKIP, DELAY_LIMIT } from './online/rollback.js';
import { createHostSnap, createGuestInput, SNAP_HZ, DELAY, DELAY_CLOUD, X_FLAGS, X_RPROG, X_EVN, X_EV, EV_F, F_PAUSED, F_REPLAY, F_SLOW } from './online/snap.js';
import { TITLE_ROWS, TITLE_N } from './titlemenu.js';

const SCREEN = { TITLE: 0, MATCH: 1, CAREER: 2, TEAMS: 3, EXTRAS: 4, TOURNAMENT: 5, TRAINING: 6, ONLINE: 7, CHALLENGE: 8, MOMENTS: 9 };
const MOMENTS_ROW = TITLE_ROWS.findIndex((r) => r.id === 'moments');   // ESC from the list lands here
const RESULT_DELAY = 1.6;       // seconds of celebration before the result panel
const RESULT_OK = RESULT_DELAY + OK_GUARD;   // ... and before it takes OK (ENTER shoots in 1P)
const TOAST_TIME = 2;           // seconds each ACHIEVEMENT! toast stays up
const NO_TOASTS = [];
const FT_RING = 256;
const SNAP_DT = 1 / SNAP_HZ - 0.004;   // s between the online host's snapshots (every frame at 60 fps)
// Online play's netcode (docs/specs/phase7-2-rollback.md): 'rollback' (both computers run the match,
// src/online/rollback.js) or 'snap' (Phase 7.1: the host runs it and sends snapshots, the guest
// shows them; src/online/snap.js). The host's choice: its 'start' message tells the guest.
const ONLINE_MODE = 'rollback';
const WAIT_SHOW = 0.5;                 // s of a rollback stall before WAITING FOR THE OTHER PLAYER shows
// ONLINE, rollback: a correction (the other player's real input moved someone) is not drawn as
// a jump: what is drawn slides from where it was to where it is, EASE_TAU s to close most of the
// gap. A move past EASE_MAX px (EASE_MAX_BALL: the ball) is a cut (a kick-off's places, a restart).
const EASE_TAU = 0.07, EASE_MAX = 40, EASE_MAX_BALL = 96, EASE_MIN = 0.2;
const KICK_WAIT = 0.25;                // s at most the host holds its first tick for the guest's start
// Online (rollback): the tick clock starts half a tick in. A match starts, and a pause ends, in a
// frame; on a 60 Hz screen each frame then adds one tick's time to the clock, and a clock that
// stood on a tick's edge would step none in one frame and two in the next whenever a frame's
// time came a hair short (an input read a frame late, two ticks' inputs in one message).
const RB_PHASE = DT / 2;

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

  // The plain pitch's pixels (after any external art), the base of every weather pitch.
  const pitchBase = pitchCanvas.getContext('2d').getImageData(0, 0, pitchCanvas.width, pitchCanvas.height);

  const renderer = new Renderer(canvas, gl);
  const atlas = renderer.makeTexture(atlasCanvas);
  const pitch = renderer.makeTexture(pitchCanvas);
  const scene = new Scene(renderer, atlas, pitch);
  const input = new Input(window);
  const sfx = new Sfx();
  input.onFirstInput = () => sfx.unlock();
  // Touch controls (src/touch.js): hidden until the first touch; player 1's device.
  const touch = new Touch(canvas, input, renderer);
  let storage = null;
  try { storage = window.localStorage; } catch (e) { storage = null; }
  const careerUi = createCareerUi({ input, sfx, storage, paint: paintScene });   // does nothing until opened
  const teamsUi = createTeamsUi({ input, sfx, storage, target: window });   // same
  const cupUi = createTournamentUi({ input, sfx, storage });                // same (SUMMER CUP)
  const trainingUi = createTrainingUi({ input, sfx, storage });             // same (EXTRAS -> TRAINING)
  const challengeUi = createChallengeUi({ input, sfx, storage });           // same (EXTRAS -> CHALLENGES)
  const momentsUi = createMomentsUi({ input, sfx, storage });               // same (title -> MOMENTS)
  // Settings are read once here (never written at boot); EXTRAS -> SETTINGS hands back changes.
  // The title's DIFFICULTY row is a stored setting too (app.diff is the live copy): a change
  // there is saved at once, and the SETTINGS screen hands back its object with it kept.
  // The sound levels and VIBRATION follow the settings (here, and at every change); the players'
  // keys are read once here too (EXTRAS -> SETTINGS -> CONTROLS hands changes to the input).
  let settings = loadSettings(storage);
  function applySettings(s) {
    sfx.setVolumes(s.music, s.effects, s.crowd);
    input.vibration = s.vibration === true;
    renderer.fx = s.screenFx !== false;     // SCREEN EFFECTS: scanlines and vignette
  }
  applySettings(settings);
  input.setBindings(loadKeys(storage));
  // EXTRAS -> SAVES downloads and reads save files through the browser side (src/extras/files.js).
  const extrasUi = createExtrasUi({ input, sfx, storage, files: createFiles(window),
    onSettings: (s) => { s.difficulty = app.diff; settings = s; applySettings(s); } });
  // ONLINE (src/online/): the connection, the lobby screens, the host's snapshot and the guest's
  // input messages (made once, here).
  const net = createNet();
  const onlineUi = createOnlineUi({ input, sfx, storage, net });
  const hostSnap = createHostSnap();
  const guestIn = createGuestInput();
  // the guest's view of the host's goal replay, for drawReplayHud (born fractional, see match.js)
  const guestRp = { active: false, part: 0, progress: 0.5 };
  const guestEvCount = new Uint32Array(16);         // guest: events received, by type (tests)
  guestRp.progress = 0;
  // ROLLBACK: the match's own input slots [host's, guest's], filled by the session every tick from
  // the input log (never by the devices); each computer's own input is input.slots[0]. The events
  // already presented (sounds, effects, the commentary) are not presented again after a rollback.
  const rbSlots = [makeInputSlot(), makeInputSlot()];
  const rbDedupe = createEventDedupe();
  const rbEvCount = new Uint32Array(32);           // events presented this match, by type (tests)
  let rbDesyncs = 0;
  // the corrections eased on screen: per player (0..9) and the ball (10), x, y and (the ball) z
  const EASE_N = 11;
  const easeOff = new Float64Array(EASE_N * 3);    // added to what is drawn (px), fading out
  const easeWas = new Float64Array(EASE_N * 3);    // the positions as last stepped
  const easeKeep = new Float64Array(EASE_N * 6);   // the match's own x, px, y, py, z, pz while a frame is drawn
  let easeOn = false, easeRb = 0, easeRs = 0;      // an offset is up; the rollbacks and resyncs counted so far
  // the name being typed (career surname, club / code / player rename), for touch's hidden field
  touch.textNow = () => {
    if (app.screen === SCREEN.CAREER && careerUi.screen === 'wiz-name') return careerUi.ui.wiz.name;
    if (app.screen === SCREEN.TEAMS && teamsUi.screen === 'name' && teamsUi.ui.name) return teamsUi.ui.name.text;
    if (app.screen === SCREEN.ONLINE && onlineUi.screen === 'join') return onlineUi.ui.code;
    return '';
  };
  const stats = createStats();               // match stats, reset at every kick-off
  const commentary = createCommentary();     // the ticker's lines, built at every kick-off
  const replay = createReplay();             // the last 6 s of ticks, for goal replays
  // the replay's skip hint (src/ui.js drawReplayHud): its words (SKIP_KB, SKIP_KB2, SKIP_PAD,
  // SKIP_TOUCH) and how far the hold has got, 0..1 (born fractional, see match.js)
  const skipHud = { hint: SKIP_KB, fill: 0.5 };
  skipHud.fill = 0;
  let kitsPainted = false;
  // Weather pitches (built once per look, at kick-off) and the one on the pitch texture now.
  const pitchLooks = new Map();
  let pitchWork = null, pitchNow = '';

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

  // The 50-50 tag's tracker (src/possession.js): HUD state, never the sim's.
  const poss = createPossession();
  // The keeper's release watch (src/possession.js; the arrow reads his plan from the sim).
  const keeperW = createKeeperWatch();

  // ---- app state -------------------------------------------------------------
  const app = {
    screen: SCREEN.TITLE,
    match: null,
    mode: 'demo',         // 'demo' | '1p' | '2p' | 'coop' (two humans v the CPU) | 'career'
    paused: false,
    menu: 0,              // the title's cursor: an index into TITLE_ROWS (src/titlemenu.js)
    diff: settings.difficulty,   // club matches: 0 ROOKIE .. 4 EXPERT (Teams.LEVELS)
    time: 0.5,            // real seconds, for UI blinks (0.5: born fractional, zeroed below)
    seed: (Date.now() & 0x7fffffff) || 1,
    showDebug: false,
    profile: debug,       // record per-frame work time (?debug=1; the test hook toggles it)
    externalArt,
    frames: 0,
    ticks: 0,
    side: -1,             // career: the human's engine team (0 home, 1 away)
    pauseIdx: 0,          // pause menu: the cursor's row (an index into pRows)
    pRows: new Uint8Array(4),   // pause menu: its rows this frame (PAUSE_ROW kinds; ui.js pauseRows)
    pRowsN: 0,
    tacPick: 1,           // pause menu: the TACTIC row's choice (0..2), applied when play resumes
    // pause menu -> SUBS (substitutions, m.bench): the panel is open; its step (0 who comes off, 1
    // who comes on, 2 confirm), cursor, the picks (slot gi off, person on), and a message
    // (SUB_MSG index) shown until subMsgT (app.time); on the pause menu itself for the lock refusal
    subsOpen: false, subStep: 0, subIdx: 0, subOff: -1, subOn: -1, subMsg: 0, subMsgT: 0.5,
    // T (the team key, a pad's BACK) where the pause menu has no TACTIC or SUBS: a line at the
    // bottom (ui.js TEAM_MSG index teamMsg) until teamMsgT (app.time)
    teamMsg: 0, teamMsgT: 0.5,
    pens0: -1, pens1: -1, // the shoot-out shown when level at full time (career: the report's;
                          // 1P / 2P: the one played, m.pensScore)
    committed: false,     // career: this match's result is in the career (playRound + save)
    teams: null,          // club match (1P/2P): { home, away, humans, diff, weather, time, cage } for the rematch, else null
    teamSpec: null,       // club match: the matchSpec it was started from
    careerSpec: null,     // career match: the fixture spec (club ids, difficulty) for records
    recorded: false,      // this match is in the records (first full-time frame, once)
    resultPage: 0,        // result panel: 0 the result, 1 the stats (reset at full time)
    toasts: NO_TOASTS,    // 'ACHIEVEMENT! <NAME>' lines unlocked by this match
    seasonSeen: null,     // career: the last season-history entry checked for trophies
    ticker: false,        // the commentary strip was drawn this frame (tests)
    // Goal replays (REPLAYS setting): a goal in a human match makes one due; it starts
    // REPLAY.startDelay into the celebration, and while it plays the match is not stepped.
    replay: false,        // a replay is playing
    replayDue: false,     // a goal was scored this celebration; the replay starts after the delay
    skipT: 0.5,           // seconds the replay's skip has been held (REPLAY.skipHold skips; born
                          // fractional, zeroed below)
    replays: 0,           // replays started (tests)
    noReplays: false,     // test hook: no replays whatever the setting (__pf.replay.off)
    noVsCpu: false,       // test hook: club / career / cup matches without fatigue and tactics
    cond: null,           // this match's weather and time of day (src/weather.js), null = CLEAR NIGHT
    noWeather: false,     // test hook: RANDOM weather / time (friendlies, career) is CLEAR / NIGHT
    tickHook: null,       // test hook: called with the match before every tick's input.tick()
    // SUMMER CUP (src/tournament/): a cup match is a 1P / 2P / co-op match (app.mode as played)
    // whose result goes into the cup at match over, like career (no rematch; the pause menu
    // has SIM TO FULL TIME).
    cup: false,           // this match is a SUMMER CUP match
    hudSide: -1,          // the side whose marker is WHITE (a cup 2P match with P1 away: 1), else -1
    cupAch: NO_TOASTS,    // achievement ids the cup's commit unlocked (TOURNAMENT WINNERS)
    cupHalf: 0,           // test hook: half length (s) of cup matches, 0 = normal
    // TRAINING (src/training/): a drill or the tutorial on the pitch (app.mode 'training'): no
    // records, replays, stats or commentary; trainingUi runs its logic, pause and result.
    training: false,
    // CHALLENGES (src/challenge/): a challenge's match is a 1 PLAYER club match (app.mode '1p')
    // with app.challenge its challenge (else null): the target line, its own pause and result
    // panels (challengeUi), and its stars instead of a match in the records.
    challenge: null,
    // MOMENTS (src/moments/): a scene is a 1 PLAYER club match (app.mode '1p') in a drill, with
    // app.moment its scene (else null): no records, replays, stats or commentary; momentsUi runs
    // its logic (the opening picture: no stepping while frozen), HUD, pause and result.
    moment: null,
    // ONLINE (src/online/): app.online ROLE.HOST runs the match (mode 'online', the guest's input
    // on team 1's slot) and sends snapshots; ROLE.GUEST (mode 'guest') never steps its match: it
    // is a shadow filled from the snapshots. ROLE.NONE in every other match. Never recorded.
    online: ROLE.NONE,
    onlineSetup: null,    // host: the match-up's choices, for the rematch
    onlineMid: 0,         // host: matches started this session (the snapshots' S_MID)
    onlineHalf: 0,        // test hook: half length (s) of online matches, 0 = normal
    guestMenu: false,     // guest: its own menu (ENTER back, Q leave) is up; the match goes on
    hostPaused: false,    // guest: the host has paused
    guestEvPending: false,  // guest: events in the shadow's m.ev not yet read by the commentary
    // ROLLBACK (ONLINE_MODE 'rollback'): both computers step the match; app.rb is the session
    // (rollback.js createSession), null in every other match (and the snapshot mode)
    rb: null,
    rbPauseSent: false,   // host: the pause state the guest was last told
    rbSkipG: -1,          // a replay skipped on the other computer: the goal count it showed
    rbStalls: 0,          // frames stalled (waiting for the other side's inputs) this match
    rbReplays: false,     // goal replays in this match: the host's REPLAYS setting (both computers)
    rbEased: 0,           // corrections eased on screen this match (tests)
    onlineMode: ONLINE_MODE,   // the host's choice for the next match (tests: __pf.app.onlineMode)
    onlineDelay: -1,      // the next match's input delay in ticks; -1: from the players' round trip (tests set one)
  };
  app.subMsgT = 0; app.teamMsgT = 0;
  const frameMs = new Float32Array(FT_RING);     // rAF-to-rAF interval
  const workMs = new Float32Array(FT_RING);      // time spent inside frame()
  let ftI = 0;
  const stat = { fps: 60, msAvg: 16.7, msMax: 16.7 };
  app.time = 0;
  app.skipT = 0;

  function nextSeed() {
    app.seed = (Math.imul(app.seed, 1103515245) + 12345) & 0x7fffffff;
    return app.seed || 1;
  }

  // Every kick-off: fresh stats, the ticker's lines for these names, nothing recorded yet.
  function kickoff(m) {
    replay.reset();
    app.replay = false; app.replayDue = false;
    stats.reset(m);
    commentary.reset(m, app.mode !== 'demo');
    app.recorded = false;
    app.resultPage = 0;
    app.toasts = NO_TOASTS;
  }

  // ---- weather ---------------------------------------------------------------------
  // The conditions for weather / time choices (WEATHER / TIMES names, or RANDOM: picked from
  // the match seed, so the rematch re-rolls it).
  function weatherFor(w, t, seed) {
    if (app.noWeather) { if (w === 'RANDOM') w = 'CLEAR'; if (t === 'RANDOM') t = 'NIGHT'; }
    if (w === 'RANDOM' || t === 'RANDOM') {
      const p = pickWeather(seed);
      if (w === 'RANDOM') w = p.weather;
      if (t === 'RANDOM') t = p.time;
    }
    return conditions(w, t, seed);
  }

  // At every kick-off: the scene's light and particles, and the pitch texture for the look
  // (built the first time it is needed, then kept; the plain pitch for CLEAR at NIGHT / DUSK).
  // External art: the weather is applied over it (weatherPitch transforms whatever pitch the
  // boot left in pitchCanvas). The indoor cage (c.cage, key 'C') is its own code-drawn pitch
  // (cagePitch), external art or not: the cage, its fences and the hall match the engine's walls.
  function applyConditions(c) {
    app.cond = c;
    scene.setConditions(c);
    const key = pitchKey(c);
    if (key === pitchNow) return;
    pitchNow = key;
    if (key === '') { renderer.updateTexture(pitch, pitchCanvas); return; }
    let img = pitchLooks.get(key);
    if (!img) {
      img = new ImageData(pitchBase.width, pitchBase.height);
      if (c.cage) cagePitch(img.data);
      else weatherPitch(pitchBase.data, img.data, c);
      pitchLooks.set(key, img);
    }
    if (pitchWork === null) {
      pitchWork = document.createElement('canvas');
      pitchWork.width = pitchBase.width; pitchWork.height = pitchBase.height;
    }
    pitchWork.getContext('2d').putImageData(img, 0, 0);
    renderer.updateTexture(pitch, pitchWork);
  }

  // Co-op's camera focus when neither human has the ball: the midpoint of their two players
  // (one object, made here; born fractional, see match.js).
  const coopFocus = { x: 0.5, y: 0.5 };
  coopFocus.x = 0; coopFocus.y = 0;

  function focusOf(m) {
    if (app.mode === '1p' || app.training) return m.teams[0].players[m.teams[0].selected];
    // co-op, here or online (both computers: team 0 has a second human, the guest)
    if (app.mode === 'coop' || (app.online !== ROLE.NONE && m.teams[0].h2.ctrl !== null)) {
      // the human carrier, or the midpoint of the two humans' players
      const t = m.teams[0], a = t.players[t.selected], b = t.players[t.h2.selected], o = m.ball.owner;
      if (o === a || o === b) return o;
      coopFocus.x = (a.x + b.x) * 0.5; coopFocus.y = (a.y + b.y) * 0.5;
      return coopFocus;
    }
    if (app.mode === 'career' && app.side >= 0) return m.teams[app.side].players[m.teams[app.side].selected];
    return null;
  }

  // A club match against the CPU (club 1P / co-op, career, a cup match with a CPU side): fatigue
  // (createMatch `stamina`) and in-match tactics (`tactics`: the spec's three profiles per side,
  // each side starting on its club's tactic). Never 2 PLAYERS VERSUS, online, training, the title
  // demo or a simulated match. (app.noVsCpu: tests only, both off.)
  function vsCpu(o, spec) {
    if (app.noVsCpu) return;
    o.stamina = true;
    o.tactics = spec.tacSets;
    o.tactic = [tacticOf(spec.tactics[0]), tacticOf(spec.tactics[1])];
    if (spec.bench) o.bench = spec.bench;     // substitutions (createMatch `bench`)
  }
  // A club / career spec's kits by sheet: the ten starters', then the substitutes' (sheets 10-15).
  function specKits(spec) { return spec.benchKits ? spec.kits.concat(spec.benchKits) : spec.kits; }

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
    app.cup = false; app.hudSide = -1; app.cupAch = NO_TOASTS;
    app.training = false; scene.marks = null; app.challenge = null; app.moment = null;
    // an online match ends here (the title, the backdrop of a menu): leave the room
    if (app.online !== ROLE.NONE) { net.leave(); app.online = ROLE.NONE; }
    app.guestMenu = false; app.hostPaused = false; guestRp.active = false;
    rbEnd();
    app.mode = mode;
    app.screen = mode === 'demo' ? SCREEN.TITLE : SCREEN.MATCH;
    app.paused = false;
    // co-op: the engine's 1p with P2's slot as team 0's second human (ctrl0b); both key sets
    const coop = mode === 'coop';
    input.twoPlayer = mode === '2p' || coop;
    const o = {
      mode: coop ? '1p' : mode, difficulty, seed: (opts && opts.seed) || nextSeed(),
      ctrl0: input.slots[0], ctrl1: input.slots[1],
    };
    if (coop) o.ctrl0b = input.slots[1];
    // Automatic switching for the human sides (never the attract match; co-op: both humans).
    if (mode !== 'demo' && settings.autoSwitch) o.autoSwitch = [true, mode === '2p'];
    // Space on the ball and passing (config FEEL): every match with a human, never the attract match.
    if (mode !== 'demo') o.feel = true;
    // SHOOT-OUTS setting: a drawn friendly goes to penalties (never the attract match).
    if ((mode === '1p' || mode === '2p' || coop) && settings.drawPens === true) o.pens = true;
    // FOULS setting: free kicks and penalties (never the attract match, training or online).
    if ((mode === '1p' || mode === '2p' || coop) && settings.fouls === true) o.fouls = true;
    // Goal celebrations (createMatch celebrate): every match a human plays here, never the attract match.
    if (mode === '1p' || mode === '2p' || coop) o.celebrate = true;
    if (opts && opts.halfSeconds) o.halfSeconds = opts.halfSeconds;
    if (opts && opts.skills) o.skills = opts.skills;
    // Against the CPU (1 PLAYER, co-op): fatigue and in-match tactics (the difficulty profiles
    // played as BALANCED; tests may turn either off with opts.stamina / opts.tactics false)
    if (mode === '1p' || coop) {
      if (!(opts && opts.stamina === false)) o.stamina = true;
      const sk = o.skills || ['mate', difficulty || 'normal'];
      if (!(opts && opts.tactics === false)) o.tactics = [tacticProfiles(AI[sk[0]]), tacticProfiles(AI[sk[1]])];
      if (!(opts && opts.bench === false)) o.bench = Teams.plainBench();     // substitutions
    }
    // Weather only when asked for (tests: opts.weather / opts.time names); the attract match
    // and a plain start are CLEAR NIGHT, with no option passed to the engine. Tests may ask for
    // the indoor cage (opts.cage; never the attract match): CLEAR under the hall's lights.
    const cage = mode !== 'demo' && !!(opts && opts.cage === true);
    if (cage) o.cage = true;
    const cond = cage ? cageConditions(o.seed)
      : mode !== 'demo' && opts && opts.weather ? weatherFor(opts.weather, opts.time || 'NIGHT', o.seed) : null;
    if (cond) o.weather = cond;
    applyConditions(cond);
    app.match = createMatch(o);
    kickoff(app.match);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  function toTitle() { startMatch('demo', 'normal'); }

  // TRAINING: a drill (or the tutorial) on the real pitch, default kits, CLEAR NIGHT. The
  // engine's 1p against a NORMAL CPU with the opt-in `drill` (training/logic.js drillOpts).
  function startTraining(kind) {
    startMatch('demo', 'normal');            // default kits, keys and camera; a fresh backdrop
    const o = drillOpts(kind);
    o.seed = nextSeed();
    o.ctrl0 = input.slots[0]; o.ctrl1 = input.slots[1];
    app.mode = 'training';
    app.training = true;
    app.screen = SCREEN.MATCH;
    input.twoPlayer = false;
    app.match = createMatch(o);
    kickoff(app.match);
    trainingUi.begin(app.match, kind);
    scene.marks = trainingUi.session.marks;
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  // Back to the TRAINING menu (a fresh attract match as the frozen backdrop).
  function toTraining() {
    startMatch('demo', 'normal');
    trainingUi.open();
    app.screen = SCREEN.TRAINING;
  }

  // CHALLENGES: a challenge's match (src/challenge/logic.js): a 1 PLAYER club match against the
  // CPU, the human's club at home (engine team 0) at the challenge's level, from the user's club
  // edits. Its createMatch options come from challengeOpts (the one place they are built), its
  // weather and time of day from the challenge (the cage: CLEAR under the hall's lights). Players
  // sitting out are parked after createMatch (prepareMatch) and after every tick (keepOff).
  function startChallenge(ch) {
    const spec = challengeSpec(ch, challengeUi.edits || Teams.loadEdits(storage), nextSeed());
    if (!spec) { toTitle(); return; }
    paintSpecKits(spec);                  // (a retry keeps them)
    scene.keepFocus = false;
    input.twoPlayer = false;
    input.textMode = false;
    app.mode = '1p';
    app.side = -1; app.pens0 = -1; app.pens1 = -1; app.committed = false;
    app.cup = false; app.hudSide = -1; app.cupAch = NO_TOASTS;
    app.training = false; scene.marks = null;
    app.teams = null; app.teamSpec = spec; app.careerSpec = null;
    app.challenge = ch;
    app.screen = SCREEN.MATCH;
    app.paused = false;
    app.pauseIdx = 0;
    const o = challengeOpts(ch, spec, input.slots[0], settings.autoSwitch === true, settings.fouls === true);
    o.weather = ch.cage ? cageConditions(spec.seed) : conditions(ch.weather, ch.time, spec.seed);
    applyConditions(o.weather);
    app.match = createMatch(o);
    prepareMatch(app.match, ch);
    kickoff(app.match);
    challengeUi.begin(app.match, ch);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  // Back to the CHALLENGES list (a fresh attract match, default kits, as the frozen backdrop).
  function toChallenges() {
    startMatch('demo', 'normal');
    challengeUi.open();
    app.screen = SCREEN.CHALLENGE;
  }

  // MOMENTS: a scene (src/moments/logic.js): the engine's 1p with the opt-in drill, the story's
  // clubs (the default ones: the story is the same for everyone) and kits, its weather and time of
  // day. momentsUi places the players and holds the opening picture. A retry keeps the kits.
  function startMoment(sc) {
    const spec = momentSpec(sc, nextSeed());
    if (!spec) { toMoments(-1); return; }
    paintSpecKits(spec);
    scene.keepFocus = false;
    input.twoPlayer = false;
    input.textMode = false;
    app.mode = '1p';
    app.side = -1; app.pens0 = -1; app.pens1 = -1; app.committed = false;
    app.cup = false; app.hudSide = -1; app.cupAch = NO_TOASTS;
    app.training = false; scene.marks = null; app.challenge = null;
    app.teams = null; app.teamSpec = spec; app.careerSpec = null;
    app.moment = sc;
    app.screen = SCREEN.MATCH;
    app.paused = false;
    app.pauseIdx = 0;
    const o = momentOpts(sc, spec, input.slots[0]);
    o.weather = conditions(sc.weather, sc.time, spec.seed);
    applyConditions(o.weather);
    app.match = createMatch(o);
    kickoff(app.match);
    momentsUi.begin(app.match, sc);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  // Back to the MOMENTS list (a fresh attract match, default kits, as the frozen backdrop); i >= 0:
  // straight to that scene's brief (NEXT).
  function toMoments(i) {
    startMatch('demo', 'normal');
    if (i >= 0) momentsUi.open(i); else momentsUi.open();
    app.screen = SCREEN.MOMENTS;
  }

  // A club match (1P/2P/co-op) from the team pickers: setup = { home, away, humans, weather?, time?, cage? }
  // (humans [2, 0]: co-op, both humans on the home club)
  // (weather / time: the match-up screen's choices, RANDOM included; missing = CLEAR NIGHT; cage:
  // PITCH CAGE, the indoor cage - createMatch cage, CLEAR under the hall's lights). Everything
  // the match needs (spec, kits, options) is built here, once, at kick-off. The kits are
  // painted when they are not already (a rematch keeps them).
  function startTeamsMatch(setup) {
    const diff = setup.diff >= 0 ? setup.diff : app.diff;
    const spec = Teams.matchSpec(teamsUi.edits, setup.home, setup.away, setup.humans, diff, nextSeed());
    if (!spec) { toTitle(); return; }
    const same = kitsPainted && app.teamSpec !== null && app.teamSpec.home === spec.home && app.teamSpec.away === spec.away;
    if (!same) {
      paintKits(atlasCanvas, specKits(spec));
      renderer.updateTexture(atlas, atlasCanvas);
      kitsPainted = true;
    }
    const coop = spec.humans[0] === 2, two = !coop && !!spec.humans[1];
    scene.keepFocus = false;
    input.twoPlayer = two || coop;
    input.textMode = false;
    app.mode = coop ? 'coop' : two ? '2p' : '1p';
    app.side = -1; app.pens0 = -1; app.pens1 = -1; app.committed = false;
    app.cup = false; app.hudSide = -1; app.cupAch = NO_TOASTS; app.challenge = null;
    app.teams = {
      home: spec.home, away: spec.away, humans: [spec.humans[0], spec.humans[1]], diff: spec.difficulty,
      weather: setup.weather || 'CLEAR', time: setup.time || 'NIGHT',      // the rematch keeps the choice
      cage: setup.cage === true,
    };
    app.teamSpec = spec; app.careerSpec = null;
    app.screen = SCREEN.MATCH;
    app.paused = false;
    app.pauseIdx = 0;
    const o = Teams.matchOpts(spec, input.slots[0], input.slots[1], settings.autoSwitch === true);
    o.feel = true;                                      // space on the ball and passing (config FEEL)
    if (settings.drawPens === true) o.pens = true;      // SHOOT-OUTS setting
    if (settings.fouls === true) o.fouls = true;        // FOULS setting
    if (!two) vsCpu(o, spec);                           // fatigue and tactics (not 2 PLAYERS VERSUS)
    o.celebrate = true;                                 // goal celebrations
    if (app.teams.cage) o.cage = true;                  // PITCH CAGE: the indoor cage
    o.weather = app.teams.cage ? cageConditions(spec.seed) : weatherFor(app.teams.weather, app.teams.time, spec.seed);
    applyConditions(o.weather);
    app.match = createMatch(o);
    kickoff(app.match);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  // A career story scene's cast on the player sheets (career/story_ui.js). They count as painted
  // kits of no club: the title puts the default ones back and the next match, whatever its mode,
  // paints its own.
  function paintScene(specs) {
    paintKits(atlasCanvas, specs);
    renderer.updateTexture(atlas, atlasCanvas);
    kitsPainted = true;
    app.teamSpec = null;
  }

  // A career fixture (spec from the career UI, which has set state.live and saved).
  function startCareerMatch(spec) {
    paintKits(atlasCanvas, specKits(spec));
    renderer.updateTexture(atlas, atlasCanvas);
    kitsPainted = true;
    scene.keepFocus = spec.lock[spec.human] >= 0;
    input.twoPlayer = false;
    input.textMode = false;
    app.mode = 'career';
    app.cup = false; app.hudSide = -1; app.cupAch = NO_TOASTS; app.challenge = null;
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
    o.feel = true;      // space on the ball and passing (config FEEL; the CPU fixtures never have it)
    // Cup ties the user plays: a level score goes to a played shoot-out (committed at match over).
    o.pens = spec.kind !== 'L';
    if (settings.fouls === true) o.fouls = true;        // FOULS setting (the CPU fixtures never)
    vsCpu(o, spec);                                     // fatigue and tactics (the CPU fixtures never)
    o.celebrate = true;                                 // goal celebrations (the CPU fixtures never)
    // The weather of a played fixture: seeded from it (the CPU fixtures stay CLEAR NIGHT).
    const pw = pickWeather(spec.seed);
    o.weather = weatherFor(pw.weather, pw.time, spec.seed);
    applyConditions(o.weather);
    app.match = createMatch(o);
    kickoff(app.match);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  // The career match is over (matchOver: full time with no shoot-out to come, or the shoot-out
  // played; first frame) or is being abandoned: the career takes the result now (playRound +
  // save, exactly once), so a reload or a closed tab never replays the fixture. Abandoning in
  // or before a shoot-out simulates it. The result panel's shoot-out is the report's. Runs
  // once per match, not per frame.
  function commitCareerMatch(m, abandon) {
    if (app.committed) return;
    app.committed = true;
    if (abandon) careerUi.abandoned(m); else careerUi.matchDone(m);
    const s = careerUi.state, f = s && s.report ? s.report.fixture : null;
    app.pens0 = f && f.pens ? f.pens[0] : -1;
    app.pens1 = f && f.pens ? f.pens[1] : -1;
  }

  // A SUMMER CUP match (x from the tournament UI, which has set the cup's `live` and saved):
  // x = { spec, mode: '1p' | '2p' | 'coop', p2 (P2 plays alone, on his keys), p1Side (2P: P1's
  // engine side), ko (a level score goes to a played shoot-out) }. Against the CPU the human
  // club is the engine's home side (the cup's logic swaps the result back). Kits, options,
  // weather (seeded from the match) are built here, once, at kick-off.
  function startTournamentMatch(x) {
    const spec = x.spec;
    paintKits(atlasCanvas, specKits(spec));
    renderer.updateTexture(atlas, atlasCanvas);
    kitsPainted = true;
    const two = x.mode === '2p', coop = x.mode === 'coop';
    scene.keepFocus = false;
    input.twoPlayer = two || coop || x.p2 === true;
    input.textMode = false;
    app.mode = x.mode;
    app.cup = true; app.challenge = null;
    app.hudSide = two && x.p1Side === 1 ? 1 : -1;
    app.side = -1; app.pens0 = -1; app.pens1 = -1; app.committed = false;
    app.teams = null; app.teamSpec = spec; app.careerSpec = null;
    app.cupAch = NO_TOASTS;
    app.screen = SCREEN.MATCH;
    app.paused = false;
    app.pauseIdx = 0;
    const P1 = input.slots[0], P2 = input.slots[1];
    // the slot driving team 0 / team 1: P1's keys, or P2's (2P with P1 away; P2's own match)
    const s0 = two ? (x.p1Side === 1 ? P2 : P1) : x.p2 === true ? P2 : P1;
    const s1 = two ? (x.p1Side === 1 ? P1 : P2) : P2;
    const o = Teams.matchOpts(spec, s0, s1, settings.autoSwitch === true);
    o.feel = true;                                      // space on the ball and passing (config FEEL)
    if (x.ko) o.pens = true;                            // a level knockout: a played shoot-out
    if (settings.fouls === true) o.fouls = true;        // FOULS setting (the simulated ties never)
    if (!two) vsCpu(o, spec);                           // fatigue and tactics (not a 2P tie)
    o.celebrate = true;                                 // goal celebrations (the simulated ties never)
    if (app.cupHalf > 0) o.halfSeconds = app.cupHalf;   // tests
    o.weather = weatherFor('RANDOM', 'RANDOM', spec.seed);   // pickWeather(seed) (tests: CLEAR NIGHT)
    applyConditions(o.weather);
    app.match = createMatch(o);
    kickoff(app.match);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = 0;
  }

  // The cup match is over (matchOver, first frame) or is being abandoned (SIM TO FULL TIME, the
  // page closing): the cup takes the result now and saves, exactly once (like the career).
  function commitTournamentMatch(m, abandon) {
    if (app.committed) return;
    app.committed = true;
    const ids = abandon ? cupUi.abandoned(m) : cupUi.matchDone(m);
    app.cupAch = ids && ids.length ? ids : NO_TOASTS;
  }

  // Back to the cup screens (the round's next match or its results), with a fresh attract match
  // (default kits) as the frozen backdrop.
  function endTournamentMatch() {
    startMatch('demo', 'normal');
    app.screen = SCREEN.TOURNAMENT;
    cupUi.afterMatch();
  }

  // ---- online -----------------------------------------------------------------
  // The clubs' kits on the atlas (a rematch of the same clubs keeps them).
  function paintSpecKits(spec) {
    const same = kitsPainted && app.teamSpec !== null && app.teamSpec.home === spec.home && app.teamSpec.away === spec.away;
    if (same) return;
    paintKits(atlasCanvas, spec.kits);
    renderer.updateTexture(atlas, atlasCanvas);
    kitsPainted = true;
  }

  // Both online roles: the app state of a club match between two humans (team 0 the host;
  // co-op, spec.humans [2, 0]: both on team 0, the guest its second human, v the CPU).
  function onlineCommon(spec, role) {
    scene.keepFocus = false;
    input.twoPlayer = false;            // each player is P1 on their own computer (keys, pad, touch)
    input.textMode = false;
    app.mode = role === ROLE.HOST ? 'online' : 'guest';
    app.online = role;
    app.side = -1; app.pens0 = -1; app.pens1 = -1; app.committed = false;
    app.cup = false; app.cupAch = NO_TOASTS; app.training = false; scene.marks = null; app.challenge = null;
    // versus: your own marker is WHITE (the guest plays team 1); co-op: P1's WHITE, P2's (the
    // guest's) YELLOW, as on one computer
    app.hudSide = role === ROLE.GUEST && spec.humans[0] !== 2 ? 1 : -1;
    app.teams = null; app.teamSpec = spec; app.careerSpec = null;
    app.screen = SCREEN.MATCH;
    app.paused = false; app.pauseIdx = 0;
    app.guestMenu = false; app.hostPaused = false; guestRp.active = false;
    rbEnd();
    net.inMatch = true;                 // the keep-alive ping every 20 s now (net.js)
  }

  // ROLLBACK: the session of the match just built (me 0 the host, 1 the guest; mid the match's
  // number), its presentation hooks, and the rumble's slots (this computer's own only).
  function rbStart(m, me, mid, replays, delay) {
    const s = createSession({ m, me, slots: rbSlots, mid, delay });
    s.onTick = rbOnTick; s.onRewind = rbOnRewind; s.onJump = rbOnJump;
    s.timing = false;
    s.warm(400);                        // (about a millisecond: no cold first rollback)
    app.rb = s; net.rb = s; rbDesyncs = 0;
    app.rbReplays = replays === true;
    rbDedupe.reset(); rbEvCount.fill(0);
    app.rbPauseSent = false; app.rbSkipG = -1; app.rbStalls = 0; app.rbEased = 0;
    T[RBW] = 0;
    easeReset(m);
    padSlots[0] = rbSlots[me]; padSlots[1] = noSlot;
  }
  function rbEnd() {
    app.rb = null; net.rb = null;
    easeOff.fill(0); easeOn = false;
    padSlots[0] = input.slots[0]; padSlots[1] = input.slots[1];
    for (let i = 0; i < 2; i++) {
      const s1 = rbSlots[i];
      s1.mx = 0; s1.my = 0; s1.pass = s1.shoot = s1.sprint = s1.skill = false;
      s1.passPressed = s1.shootPressed = s1.sprintPressed = s1.skillPressed = false;
    }
  }

  // The host kicks off (setup: the match-up's { home, away, weather, time, diff, cage, coop }). The
  // guest is told everything it needs to build the same match to show: the protocol, the clubs, the
  // level, the seed, the weather and time of day as picked here (the cage: CLEAR, INDOOR), the half
  // length, the cage, co-op, and the host's SHOOT-OUTS and FOULS settings. Co-op (TOGETHER VS
  // CPU) is the engine's co-op as on one computer: mode 1p, the guest's slot (slots[1], filled
  // from its messages) team 0's second human (ctrl0b).
  function startOnlineHost(setup) {
    const seed = nextSeed();
    const coop = setup.coop === true;
    const spec = Teams.matchSpec(onlineUi.edits, setup.home, setup.away, coop ? [2, 0] : [true, true], setup.diff, seed);
    if (!spec) { toTitle(); return; }
    paintSpecKits(spec);
    onlineCommon(spec, ROLE.HOST);
    app.onlineSetup = setup;
    // rollback: both computers build this match from the same options (the automatic switching
    // too: the host's setting) with the match's own slots
    const rb = app.onlineMode === 'rollback', auto = settings.autoSwitch === true, replays = settings.replays === true;
    const o = rb ? Teams.matchOpts(spec, rbSlots[0], rbSlots[1], auto) : Teams.matchOpts(spec, input.slots[0], input.slots[1], auto);
    o.feel = true;                                      // space on the ball and passing (config FEEL)
    const pens = settings.drawPens === true, fouls = settings.fouls === true;
    if (pens) o.pens = true;                            // SHOOT-OUTS: a level match goes to penalties
    if (fouls) o.fouls = true;                          // FOULS: free kicks and penalties
    if (app.onlineHalf > 0) o.halfSeconds = app.onlineHalf;
    const cage = setup.cage === true;
    if (cage) o.cage = true;
    o.weather = cage ? cageConditions(seed) : weatherFor(setup.weather, setup.time, seed);
    applyConditions(o.weather);
    app.match = createMatch(o);
    kickoff(app.match);
    // team 1's slot: the guest's messages only (nothing left over from before)
    const s1 = input.slots[1];
    s1.mx = 0; s1.my = 0; s1.pass = s1.shoot = s1.sprint = s1.skill = false;
    s1.passPressed = s1.shootPressed = s1.sprintPressed = s1.skillPressed = false;
    net.remote.reset();
    app.onlineMid++;
    hostSnap.mid = app.onlineMid;
    hostSnap.clear();
    T[OT] = 0; T[OS] = 1;                               // the first snapshot goes with the first frame
    // rollback: the input delay for this link (both computers use it: rollback.js), from the
    // players' round trip as measured in the lobby
    const od = app.onlineDelay;
    const dl = !rb ? 0 : Number.isInteger(od) && od >= 0 ? (od < DELAY_LIMIT ? od : DELAY_LIMIT) : inputDelayFor(net.peerRtt);
    net.send({
      t: 'start', v: net.protocol, mid: app.onlineMid, home: spec.home, away: spec.away, diff: spec.difficulty, seed,
      weather: o.weather.weather, time: o.weather.time, half: o.halfSeconds || 0, cage, coop, pens, fouls, rb, auto, replays, dl,
    });
    if (rb) rbStart(app.match, 0, app.onlineMid, replays, dl);
    scene.snap(app.match, focusOf(app.match));
    // rollback: the guest starts when this message reaches it (the relay's way: half the round
    // trip through it): the host holds its first tick that long (in whole ticks), so the two
    // start level
    const way = net.relayRtt > 0 ? net.relayRtt / 2000 : 0;
    T[ACC] = rb ? RB_PHASE - Math.round((way < KICK_WAIT ? way : KICK_WAIT) / DT) * DT : 0;
  }

  // The guest's copy of the match the host started (s: the host's 'start' message). The match
  // object is built like the host's (names, kits, HUD; co-op: the guest's slot as team 0's second
  // human; pens / fouls: m.pk and m.fouls for the snapshot's shoot-out, penalty and foul fields)
  // but never stepped: every frame fills it from the snapshots. A malformed message leaves the
  // room; another protocol (v) says UPDATE THE GAME ON BOTH COMPUTERS. cage: the indoor cage,
  // then always CLEAR / INDOOR (the guest only needs its look).
  function startOnlineGuest(s) {
    if (s && typeof s === 'object' && s.v !== net.protocol) {
      startMatch('demo', 'normal');          // a fresh backdrop; leaves the room
      onlineUi.version(Number.isInteger(s.v) ? s.v : 0);
      app.screen = SCREEN.ONLINE;
      return;
    }
    const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
    const bool = (v) => v === true || v === false;
    const ok = s && int(s.home, 0, TEAM_N - 1) && int(s.away, 0, TEAM_N - 1) && int(s.diff, 0, Teams.LEVELS.length - 1) &&
      int(s.seed, 1, 0x7fffffff) && int(s.mid, 1, 1e9) &&
      bool(s.cage) && bool(s.coop) && bool(s.pens) && bool(s.fouls) && bool(s.rb) && bool(s.auto) && bool(s.replays) && int(s.dl, 0, DELAY_LIMIT) &&
      (s.cage ? s.weather === 'CLEAR' && s.time === INDOOR : WEATHER.indexOf(s.weather) >= 0 && TIMES.indexOf(s.time) >= 0) &&
      typeof s.half === 'number' && s.half >= 0 && s.half <= 3600;
    const edits = onlineUi.edits || Teams.defaultEdits();
    const spec = ok ? Teams.matchSpec(edits, s.home, s.away, s.coop ? [2, 0] : [true, true], s.diff, s.seed) : null;
    if (!spec) { toTitle(); return; }
    const cage = s.cage;
    paintSpecKits(spec);
    onlineCommon(spec, ROLE.GUEST);
    // rollback: the host's match exactly (its options, the match's own slots); snapshots: a shadow
    const rb = s.rb;
    const o = rb ? Teams.matchOpts(spec, rbSlots[0], rbSlots[1], s.auto) : Teams.matchOpts(spec, input.slots[0], input.slots[1], false);
    o.feel = true;
    if (s.pens) o.pens = true;
    if (s.fouls) o.fouls = true;
    if (s.half > 0) o.halfSeconds = s.half;
    if (cage) o.cage = true;
    o.weather = cage ? cageConditions(s.seed) : conditions(s.weather, s.time, s.seed);
    applyConditions(o.weather);
    app.match = createMatch(o);
    kickoff(app.match);
    net.snaps.reset(s.mid);
    net.snaps.delay = net.viaCloud ? DELAY_CLOUD : DELAY;   // a start; then it follows the measured jitter
    net.snaps.adapt = true;
    guestIn.reset();
    app.guestEvPending = false;
    if (rb) rbStart(app.match, 1, s.mid, s.replays, s.dl);
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = rb ? RB_PHASE : 0;
  }

  // The other player left (or the connection went) during a match: OPPONENT LEFT, then the title.
  function onlineLeft() {
    const lost = !net.peerLeft;
    startMatch('demo', 'normal');          // a fresh backdrop; leaves the room
    onlineUi.left(lost);
    app.screen = SCREEN.ONLINE;
  }

  // Host, once per frame after the ticks: a snapshot about SNAP_HZ times a second (of the replay's
  // frame while one shows), stamped with the host's clock at the newest tick.
  function hostSend() {
    T[OT] += T[FDT]; T[OS] += T[FDT];
    if (T[OS] < SNAP_DT) return;
    T[OS] = 0;
    const m = app.match;
    hostSnap.ht = app.replay ? T[OT] : T[OT] - T[ACC];
    hostSnap.flags = (app.paused ? F_PAUSED : 0) | (app.replay ? F_REPLAY | (replay.part === 1 ? F_SLOW : 0) : 0);
    hostSnap.prog = app.replay ? replay.progress : 0;
    net.sendBin(hostSnap.write(m, app.replay ? replay.view : m));
  }

  // Guest, once per frame: the shadow match from the snapshots (gs.delay behind the newest), their
  // events (sounds, the goal flash, the commentary), the camera, and the guest's input to the
  // host (a 60 Hz tick of its own: input.tick() and the camera, never the sim).
  function guestFrame() {
    const m = app.match, gs = net.snaps, R = gs.ring;
    gs.advance(T[FDT]);
    if (gs.a < 0) { T[ACC] = 0; scene.alpha = 1; guestTicks(m); return; }
    gs.apply(m);
    const ob = gs.off(gs.b), f = R[ob + X_FLAGS] | 0;
    app.hostPaused = (f & F_PAUSED) !== 0;
    const rp = (f & F_REPLAY) !== 0, part = (f & F_SLOW) !== 0 ? 1 : 0;
    if (rp !== guestRp.active || (rp && part !== guestRp.part)) scene.snap(m, rp ? null : focusOf(m));   // a cut
    guestRp.active = rp; guestRp.part = part; guestRp.progress = R[ob + X_RPROG];
    // the events of the snapshots passed since the last frame
    if (!app.guestEvPending) m.ev.n = 0;
    const ev = m.ev;
    for (let i = gs.evDone + 1; i <= gs.a; i++) {
      const o = gs.off(i), n = R[o + X_EVN] | 0;
      for (let k = 0; k < n; k++) {
        const e = o + X_EV + k * EV_F;
        const type = R[e] | 0, a = R[e + 1], x = R[e + 2], y = R[e + 3], lt = R[e + 4] | 0;
        guestEvent(type, a, x, y, lt);
        if (ev.n < ev.type.length && lt !== -2 && !rp) {
          const j = ev.n++;
          ev.type[j] = type; ev.a[j] = a; ev.x[j] = x; ev.y[j] = y;
          m.ball.lastTouch = lt >= 0 && lt < 10 ? m.players[lt] : null;
          app.guestEvPending = true;
        }
      }
    }
    if (gs.a > gs.evDone) gs.evDone = gs.a;
    guestTicks(m);
  }

  function guestTicks(m) {
    T[ACC] += T[FDT];
    let steps = 0;
    const over = matchOver(m);
    while (T[ACC] >= DT && steps < MAX_STEPS_PER_FRAME) {
      input.tick();
      const s = input.slots[0];
      if (app.guestMenu || over) {
        s.mx = 0; s.my = 0; s.pass = s.shoot = s.sprint = s.skill = false;
        s.passPressed = s.shootPressed = s.sprintPressed = s.skillPressed = false;
      }
      const v = guestIn.tick(s);
      if (v !== null) net.sendBin(v);
      if (!guestRp.active) commentary.tick(m);
      if (app.guestEvPending) { m.ev.n = 0; app.guestEvPending = false; }
      scene.tick(m, guestRp.active ? null : focusOf(m));     // co-op: the co-op camera, as the host's
      app.ticks++;
      T[ACC] -= DT; steps++;
    }
    if (T[ACC] > DT) T[ACC] = DT;
    scene.alpha = T[ACC] / DT;
  }

  // One event from the host, as the host played it (sounds, the goal flash, the post's shake).
  // lt -2: an event of the host's goal replay that made no sound there (the slow-motion GOAL).
  function guestEvent(type, a, x, y, lt) {
    if (type > 0 && type < 16) guestEvCount[type]++;
    if (type === EV.GOAL || type === EV.POST || type === EV.PEN) scene.onEvent(type, a, x, y);
    if (lt === -2) return;
    // rumble: the guest plays team 1, or in co-op team 0's second human (its kicks and steals,
    // a foul on it: the player it drives; its side's goals)
    if (rumbleOn()) {
      const m = app.match, t0 = m.teams[0], t1 = m.teams[1], coop = t0.h2.ctrl !== null;
      const mine = coop ? t0.players[t0.h2.selected] : t1.players[t1.selected];
      if (type === EV.GOAL && a === (coop ? 0 : 1)) input.rumble(0, RUMBLE.GOAL);
      else if ((type === EV.KICK || type === EV.STEAL || type === EV.FOUL) && lt >= 0 && lt < 10 && m.players[lt] === mine) input.rumble(0, type === EV.KICK ? RUMBLE.KICK : RUMBLE.TACKLE);
    }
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
      case EV.PEN: if (a === 1) sfx.goal(); break;      // a shoot-out kick: a miss already sounded
      case EV.FOUL: sfx.foul(); break;
      default: break;
    }
  }

  // ---- online rollback (ONLINE_MODE 'rollback') ------------------------------------------
  // Once a frame: the other computer's control messages (pause, a replay skipped), the inputs
  // received checked against the ones used (a rollback restores and re-simulates; rbOnTick
  // presents the corrected ticks), then this computer's ticks on its clock (a few percent slower
  // while it runs ahead of the other: the time sync; slower still near the window's end, so a late
  // link is a moment of slow motion before it is a stop), none while paused or a replay plays, none
  // past ROLLBACK_MAX ticks ahead of the other side's inputs (a stall: WAITING after WAIT_SHOW
  // s), and the new inputs sent (one message a frame at most, by the direct link when there is
  // one: net.sendRb; the host's full state after a desync, by the relay).
  // A correction is eased on screen (easeTake / easeDraw): the match itself is never touched.
  // Each computer plays its own goal replays: the sim never depends on when one plays (a side
  // that stops for one just runs ahead of the other less), and a replay starts REPLAY.startDelay
  // after the goal, past the rollback window, so every frame it shows is confirmed.
  function rbFrame() {
    const s = app.rb, m = app.match, dt = T[FDT];
    if (net.inbox.length > 0) rbControl(m);
    s.timing = app.showDebug || app.profile;
    s.update();
    if (s.desyncs !== rbDesyncs) { net.desyncs += s.desyncs - rbDesyncs; rbDesyncs = s.desyncs; }
    easeTake(s, m);
    let stalled = false;
    if (app.replay) {
      replay.dt = dt;
      replay.advance(replaySink);
      if (replay.active) scene.alpha = replay.alpha;
      else { endReplay(); scene.alpha = 0; }
    } else if (app.paused || app.hostPaused) {
      T[ACC] = RB_PHASE;
      scene.alpha = 1;
    } else {
      clockRateTo(s.ahead, T, RATE);
      leadRateTo(s.cur - s.remoteN, T, LEAD);
      T[ACC] += dt * T[RATE] * T[LEAD];
      let steps = 0;
      while (T[ACC] >= DT && steps < MAX_STEPS_PER_FRAME) {
        if (!s.canStep()) { stalled = true; break; }
        rbTick(m);
        T[ACC] -= DT; steps++;
        if (app.replayDue) {
          if (m.state !== ST.GOAL || app.screen !== SCREEN.MATCH) app.replayDue = false;
          else if (m.stateT >= REPLAY.startDelay) { startReplay(); if (app.replay) break; }
        }
      }
      // (a stall, or a long frame: the time kept is a tick and RB_PHASE, so the clock comes out of
      // it half a tick in, not on a tick's edge)
      if (T[ACC] > DT + RB_PHASE) T[ACC] = DT + RB_PHASE;
      // (the host's first tick held for the guest's start: the kick-off as it stands)
      scene.alpha = app.replay ? replay.alpha : T[ACC] > 0 ? (T[ACC] < DT ? T[ACC] / DT : 1) : 0;
    }
    if (stalled) { T[RBW] += dt; app.rbStalls++; } else T[RBW] = 0;
    easeGrab(m);
    if (app.online === ROLE.HOST) rbPauseSync();
    const v = s.message();
    if (v !== null) net.sendRb(v);
    const st = s.stateMessage();
    if (st !== null) net.sendBin(st);
  }

  // ---- online rollback: corrections eased on screen -----------------------------------------
  // easeGrab (after a frame's ticks): where everyone is. easeTake (the next frame, after the
  // session's update): a rollback or a resync since then moved them at the same tick - the
  // difference is added to the offsets, so what is drawn does not jump; the offsets fade out.
  // easeDraw / easeDone (around the frame's drawing): the offsets are added to the players' and
  // the ball's current and previous positions (every drawing reads them, interpolated), then
  // the match's own values are put back exactly: the simulation never sees them.
  function easeGrab(m) {
    const P = m.players, b = m.ball;
    for (let i = 0; i < 10; i++) { const p = P[i], k = i * 3; easeWas[k] = p.x; easeWas[k + 1] = p.y; }
    easeWas[30] = b.x; easeWas[31] = b.y; easeWas[32] = b.z;
  }
  function easeReset(m) {
    easeOff.fill(0); easeOn = false;
    easeRb = app.rb !== null ? app.rb.rollbacks : 0; easeRs = app.rb !== null ? app.rb.resyncs : 0;
    easeGrab(m);
  }
  // (the frame's time is read here: a fractional number passed to a function is boxed on the heap)
  function easeTake(s, m) {
    const dt = T[FDT];
    if (s.rollbacks !== easeRb || s.resyncs !== easeRs) {
      easeRb = s.rollbacks; easeRs = s.resyncs;
      const P = m.players, b = m.ball;
      let any = false;
      for (let i = 0; i < 10; i++) {
        const p = P[i], k = i * 3;
        easeOff[k] += easeWas[k] - p.x; easeOff[k + 1] += easeWas[k + 1] - p.y;
        const d2 = easeOff[k] * easeOff[k] + easeOff[k + 1] * easeOff[k + 1];
        if (d2 > EASE_MAX * EASE_MAX) { easeOff[k] = 0; easeOff[k + 1] = 0; } else if (d2 > 0) any = true;
      }
      easeOff[30] += easeWas[30] - b.x; easeOff[31] += easeWas[31] - b.y; easeOff[32] += easeWas[32] - b.z;
      const bd = easeOff[30] * easeOff[30] + easeOff[31] * easeOff[31] + easeOff[32] * easeOff[32];
      if (bd > EASE_MAX_BALL * EASE_MAX_BALL) { easeOff[30] = 0; easeOff[31] = 0; easeOff[32] = 0; } else if (bd > 0) any = true;
      if (any) { easeOn = true; app.rbEased++; }
    }
    if (!easeOn) return;
    // fade: each offset loses the same share a frame (dt / EASE_TAU of it), and ends under EASE_MIN px
    const keep = dt < EASE_TAU ? 1 - dt / EASE_TAU : 0;
    let left = false;
    for (let k = 0; k < EASE_N * 3; k++) {
      const v = easeOff[k] * keep;
      if (v > EASE_MIN || v < -EASE_MIN) { easeOff[k] = v; left = true; } else easeOff[k] = 0;
    }
    easeOn = left;
  }
  function easeDraw(m) {
    const P = m.players, b = m.ball;
    for (let i = 0; i < 10; i++) {
      const p = P[i], k = i * 6, o = i * 3;
      easeKeep[k] = p.x; easeKeep[k + 1] = p.px; easeKeep[k + 2] = p.y; easeKeep[k + 3] = p.py;
      p.x += easeOff[o]; p.px += easeOff[o]; p.y += easeOff[o + 1]; p.py += easeOff[o + 1];
    }
    easeKeep[60] = b.x; easeKeep[61] = b.px; easeKeep[62] = b.y; easeKeep[63] = b.py; easeKeep[64] = b.z; easeKeep[65] = b.pz;
    b.x += easeOff[30]; b.px += easeOff[30]; b.y += easeOff[31]; b.py += easeOff[31];
    // (the ball never under the pitch)
    const z = b.z + easeOff[32], pz = b.pz + easeOff[32];
    b.z = z > 0 ? z : 0; b.pz = pz > 0 ? pz : 0;
  }
  function easeDone(m) {
    const P = m.players, b = m.ball;
    for (let i = 0; i < 10; i++) {
      const p = P[i], k = i * 6;
      p.x = easeKeep[k]; p.px = easeKeep[k + 1]; p.y = easeKeep[k + 2]; p.py = easeKeep[k + 3];
    }
    b.x = easeKeep[60]; b.px = easeKeep[61]; b.y = easeKeep[62]; b.py = easeKeep[63]; b.z = easeKeep[64]; b.pz = easeKeep[65];
  }

  // One tick: this computer's input (the guest's own menu up: its player stands) into the session.
  function rbTick(m) {
    if (app.tickHook !== null) app.tickHook(m);
    input.tick();
    const src = input.slots[0];
    if (app.guestMenu) {
      src.mx = 0; src.my = 0; src.pass = src.shoot = src.sprint = src.skill = false;
      src.passPressed = src.shootPressed = src.sprintPressed = src.skillPressed = false;
    }
    if (rumbleOn()) { selPre[0] = drivenBy(m, 0); selPre[1] = null; }
    app.rb.step(src);
  }

  // After every stepMatch of the session (resim: a tick re-simulated by a rollback): the replay's
  // frame (every tick, so its frames are the corrected ones), the events not presented yet (the
  // dedupe: one presented a few ticks away, before the rollback moved it, is not presented again;
  // a goal still makes its replay due), the commentary; the camera, stats and the tick count only
  // on new ticks, so the camera moves once a tick whatever is re-simulated.
  function rbOnTick(m, resim) {
    replay.record(m);
    const ev = m.ev, t = m.tick, rps = app.rbReplays && !app.noReplays;
    let k = 0;
    for (let i = 0; i < ev.n; i++) {
      const type = ev.type[i], a = ev.a[i];
      if (type === EV.GOAL && rps) app.replayDue = true;
      if (rbDedupe.seen(t, type, eventWho(m, type, a))) continue;
      if (type < 32) rbEvCount[type]++;
      if (k !== i) { ev.type[k] = type; ev.a[k] = a; ev.x[k] = ev.x[i]; ev.y[k] = ev.y[i]; }
      k++;
    }
    ev.n = k;
    dispatch(m);
    commentary.tick(m, resim);
    if (!resim) {
      stats.tick(m);
      scene.tick(m, focusOf(m));
      app.ticks++;
    }
  }
  // A rollback is about to re-simulate the last k ticks (the match is restored to the first).
  function rbOnRewind(k) {
    replay.rewind(k);
    commentary.rewind(app.match);
  }
  // The match jumped ahead to the host's state (a rebase): nothing before it is continuous.
  function rbOnJump() {
    const m = app.match;
    endReplay();
    replay.reset();
    app.replayDue = false;
    rbDedupe.reset();
    commentary.rewind(m);
    scene.snap(m, focusOf(m));
    easeReset(m);
  }

  // The other computer's control messages: the host paused / resumed (to the guest); a goal
  // replay skipped there (g: its goal count; this computer's replay of that goal ends too).
  function rbControl(m) {
    let c = net.take('pause');
    while (c !== null) {
      if (app.online === ROLE.GUEST) app.hostPaused = c.on === true;
      c = net.take('pause');
    }
    c = net.take('rskip');
    while (c !== null) {
      const g = Number.isInteger(c.g) ? c.g : -1;
      app.rbSkipG = g;
      if (app.replay && g === goalsOf(m)) endReplay();
      c = net.take('rskip');
    }
  }
  // Test hook (__pf.forceFoul, rollback): play on to PLAY (a rebase), stage the foul (a rebase),
  // then real frames until it is given (or play goes on: another try).
  async function rbForceFoul(m, pen, ti) {
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    for (let tries = 0; tries < 40; tries++) {
      for (let k = 0; k < 900 && m.state !== ST.PLAY; k++) rbTick(m);
      app.rb.rebase();
      if (m.state !== ST.PLAY) return false;
      stageFoul(m, pen === true, ti === 1 ? 1 : 0);
      app.rb.rebase();
      for (let k = 0; k < 60 && m.state === ST.PLAY; k++) await frame();
      if (m.state === ST.DEAD && m.restart.kind !== 0) return true;
    }
    return false;
  }

  // Host: the guest is told when the match pauses and resumes (it stops stepping too: HOST PAUSED).
  function rbPauseSync() {
    const p = app.paused && app.screen === SCREEN.MATCH;
    if (p === app.rbPauseSent) return;
    if (net.send({ t: 'pause', on: p })) app.rbPauseSent = p;
  }

  // ---- records ---------------------------------------------------------------
  // The finished match as a plain object for src/records.js (built once, at full time).
  function matchSummary(m) {
    const info = m.info || TEAM_INFO, pn = m.pname, g = m.glog, ps = m.pstat;
    const career = app.mode === 'career';
    // co-op: one human side (two people on it) v the CPU
    const humans = career ? [app.side === 0, app.side === 1] : app.mode === '2p' ? [true, true] : [true, false];
    const name = (gi) => (pn && gi >= 0 && gi < 10 && typeof pn[gi] === 'string' ? pn[gi] : '');
    const goals = [];
    const players = [];
    const bs = benchStats(m);
    if (bs !== null) {
      // substitutions: per person (each his own spells), everyone who played
      const bn = m.bench.name;
      const pname = (pi) => (bn !== null && pi >= 0 && typeof bn[pi] === 'string' ? bn[pi] : '');
      for (let i = 0; i < g.n && i < g.team.length; i++) goals.push({ t: g.team[i], name: g.og[i] ? '' : pname(bs.scorer[i]), og: !!g.og[i], chip: !!g.chip[i] });
      for (let pi = 0; pi < NPERS; pi++) {
        if (bs.slot[pi] < 0) continue;
        players.push({ t: bs.team[pi], name: pname(pi), goals: bs.pstat[pi * PSTAT_N + PSTAT.GOALS], assists: bs.pstat[pi * PSTAT_N + PSTAT.ASSISTS] });
      }
    } else {
      for (let i = 0; i < g.n && i < g.team.length; i++) goals.push({ t: g.team[i], name: g.og[i] ? '' : name(g.scorer[i]), og: !!g.og[i], chip: !!g.chip[i] });
      for (let gi = 0; gi < 10; gi++) {
        players.push({ t: gi < 5 ? 0 : 1, name: name(gi), goals: ps[gi * PSTAT_N + PSTAT.GOALS], assists: ps[gi * PSTAT_N + PSTAT.ASSISTS] });
      }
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
    // 1 PLAYER / co-op: the club match's level (0..4); a plain 1p / co-op match (tests) maps
    // easy/normal/hard onto EASY/NORMAL/HARD.
    if (!career && (app.mode === '1p' || app.mode === 'coop')) {
      const k = DIFFS.indexOf(m.difficulty);
      difficulty = app.teamSpec ? app.teamSpec.difficulty : k >= 0 ? k + 1 : -1;
    }
    return {
      mode: app.mode, humans, codes: [info[0].name, info[1].name], score: [m.score[0], m.score[1]],
      difficulty, goals, players, clubs, stars,
      pens: app.pens0 >= 0 && app.pens1 >= 0 ? [app.pens0, app.pens1] : null,
      shootout: m.pensDone ? [m.pensScore[0], m.pensScore[1]] : null,     // played, not simulated
    };
  }

  // The match has reached full time: stats for the STATS page, then the records (once per
  // match; never the attract match, never a match quit before full time).
  function recordFinished(m) {
    if (app.recorded || app.mode === 'demo' || app.training || app.online !== ROLE.NONE || !matchOver(m)) return;
    app.recorded = true;
    app.resultPage = 0;
    // CHALLENGES: never a match in the records; the challenge's stars instead (a better result only)
    if (app.challenge !== null) { challengeUi.matchDone(m); return; }
    try {
      if (!stats.ready) stats.finish(m);
      const rec = Records.loadRecords(storage);
      const res = Records.recordMatch(rec, matchSummary(m));
      Records.storeRecords(storage, rec);
      const t = [];
      for (const id of res.newAchievements) { const a = Records.achievement(id); if (a) t.push('ACHIEVEMENT! ' + a.name); }
      for (const id of app.cupAch) { const a = Records.achievement(id); if (a) t.push('ACHIEVEMENT! ' + a.name); }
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

  // ---- gamepad rumble (VIBRATION) ---------------------------------------------
  // The player input slot k (0 P1, 1 P2) drives in match m (null: none), and the players they
  // drove before this tick's stepMatch (a pass moves control to the receiver in the same tick:
  // the kicker is still found). Only while a pad is connected and VIBRATION is on.
  const selPre = [null, null];
  // the slots the pads drive (P1's, P2's): input.slots; rollback: this computer's own in the match,
  // and none (noSlot: never a team's)
  const noSlot = makeInputSlot();
  const padSlots = [input.slots[0], input.slots[1]];
  // A pad's context buttons (src/input.js _mergeGamepad: A never switches, LB only switches, X and
  // Y are skill moves with the ball): what a PASS press from input slot k would do in the match on
  // screen. The snapshot guest's own human is the shadow's second slot.
  input.padCtx = function (k) {
    const m = app.match;
    if (!m) return 0;
    if (app.online === ROLE.GUEST && app.rb === null) return k === 0 ? padContext(m, input.slots[1]) : 0;
    return padContext(m, padSlots[k]);
  };
  function drivenBy(m, k) {
    const s = padSlots[k];
    for (let t = 0; t < 2; t++) {
      const tm = m.teams[t];
      if (tm.ctrl === s) return tm.players[tm.selected];
      if (tm.h2.ctrl === s) return tm.players[tm.h2.selected];
    }
    return null;
  }
  function rumbleOn() { return input.vibration && input.pads > 0; }
  // A kick, tackle or steal: the pad of the human driving player p (the ball's last toucher).
  function rumbleFor(m, p, kind) {
    if (p === null) return;
    for (let k = 0; k < 2; k++) if (selPre[k] === p || drivenBy(m, k) === p) { input.rumble(k, kind); return; }
  }
  // A goal: the pads of the humans on the scoring side (team index a).
  function rumbleGoal(m, a) {
    for (let k = 0; k < 2; k++) {
      const p = drivenBy(m, k);
      if (p !== null && p.team.idx === a) input.rumble(k, RUMBLE.GOAL);
    }
  }

  // ---- sim tick --------------------------------------------------------------
  function dispatch(m) {
    const ev = m.ev, loud = app.screen === SCREEN.MATCH, rb = rumbleOn();
    for (let i = 0; i < ev.n; i++) {
      const type = ev.type[i], a = ev.a[i];
      scene.onEvent(type, a, ev.x[i], ev.y[i]);
      if (!loud) continue;
      if (rb) {
        if (type === EV.KICK) rumbleFor(m, m.ball.lastTouch, RUMBLE.KICK);
        else if (type === EV.STEAL) rumbleFor(m, m.ball.lastTouch, RUMBLE.TACKLE);
        else if (type === EV.GOAL) rumbleGoal(m, a);
        else if (type === EV.FOUL) rumbleFor(m, m.ball.lastTouch, RUMBLE.TACKLE);   // the fouled carrier
      }
      // a goal in a human match (never the attract match; shoot-out kicks are EV.PEN)
      // (online rollback: the host's REPLAYS setting, so both computers stop for it)
      if (type === EV.GOAL && app.mode !== 'demo' && !app.training && app.moment === null && (app.rb !== null ? app.rbReplays : settings.replays === true) && !app.noReplays) app.replayDue = true;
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
        case EV.PEN: if (a === 1) sfx.goal(); break;      // a miss: the save / post already sounded
        case EV.FOUL: sfx.foul(); break;
        case EV.SUB: sfx.whistle(2, false); break;        // a substitution (the HUD shows its call)
        default: break;
      }
    }
  }

  function tick() {
    const m = app.match;
    if (app.tickHook !== null) app.tickHook(m);
    input.tick();
    // ONLINE host: team 1's slot is the guest's (the latest message; presses latched by counter)
    if (app.online === ROLE.HOST) net.remote.apply(input.slots[1]);
    if (rumbleOn()) { selPre[0] = drivenBy(m, 0); selPre[1] = drivenBy(m, 1); }
    if (app.moment === null || !momentsUi.frozen()) stepMatch(m);   // (a Moments scene's opening picture holds)
    if (app.challenge !== null) keepOff(m);     // a player sitting out stays off (a kick-off re-places him)
    if (app.training) {
      // the drill's logic reads this tick's events before they are dispatched
      trainingUi.tick(m);
      dispatch(m);
    } else if (app.moment !== null) {
      // a Moments scene: its logic reads this tick (it ends the scene and judges it)
      momentsUi.tick(m);
      dispatch(m);
    } else {
      dispatch(m);
      replay.record(m);
      stats.tick(m);
      commentary.tick(m);
      if (app.online === ROLE.HOST) hostSnap.events(m);     // they go with the next snapshot
    }
    scene.tick(m, focusOf(m));
    app.ticks++;
  }

  // ---- goal replays -------------------------------------------------------------
  // The sim is never touched: while a replay plays tick() is not called at all, and afterwards
  // stepping resumes exactly where it stopped (same GOAL state and stateT).
  const replaySink = {
    cut(view) { scene.snap(view, null); },
    tick(view) { scene.tick(view, null); },
    event(type, view) {
      const slow = replay.part === 1, b = view.ball;
      const host = app.online === ROLE.HOST && app.rb === null;   // snapshots: the guest plays them too
      switch (type) {
        case EV.KICK: {
          const v = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
          sfx.kick(v);
          if (host) hostSnap.event(EV.KICK, v, b.x, b.y, -1);
          break;
        }
        case EV.BOUNCE: sfx.bounce(160); if (host) hostSnap.event(EV.BOUNCE, 160, b.x, b.y, -1); break;
        case EV.POST: scene.onEvent(EV.POST, 0, b.x, b.y); sfx.post(); if (host) hostSnap.event(EV.POST, 0, b.x, b.y, -1); break;
        case EV.SAVE: sfx.save(); if (host) hostSnap.event(EV.SAVE, 0, b.x, b.y, -1); break;
        case EV.GOAL: scene.onEvent(EV.GOAL, 0, b.x, b.y); if (!slow) sfx.goal(); if (host) hostSnap.event(EV.GOAL, 0, b.x, b.y, slow ? -2 : -1); break;
        case EV.WHISTLE: if (!slow) { sfx.whistle(1, false); if (host) hostSnap.event(EV.WHISTLE, 0, b.x, b.y, -1); } break;
        default: break;
      }
    },
  };

  // The goal's replay is due and the celebration has run REPLAY.startDelay: start it (the tick
  // loop stops here). No replay when the ring cannot show the goal.
  function startReplay() {
    app.replayDue = false;
    // rollback: the other player skipped this goal's replay already (each computer plays its own)
    if (app.rb !== null && app.rbSkipG === goalsOf(app.match)) return;
    if (!replay.begin(replaySink)) return;
    app.replay = true;
    app.replays++;
    armSkip();
    T[ACC] = app.rb !== null ? RB_PHASE : 0;
  }

  // The replay's skip hold starts afresh: a key, pad A or touch held now (a shot charging as the
  // goal went in) does not count until it is pressed again.
  function armSkip() {
    input.armHold();
    touch.letGo();
    app.skipT = 0;
  }

  // Skipped by this player: rollback also tells the other computer (its replay of the goal ends too).
  function skipReplay() {
    if (app.replay && app.rb !== null) net.send({ t: 'rskip', g: goalsOf(app.match) });
    endReplay();
  }
  function goalsOf(m) { return m.score[0] + m.score[1]; }

  // Skipped, finished or the tab hidden: back to the live match, camera snapped to it, and no
  // press made during the replay left to fire.
  function endReplay() {
    if (!app.replay) return;
    replay.stop();
    app.replay = false;
    input.clearLatches();
    input.dropOk();
    scene.snap(app.match, focusOf(app.match));
    T[ACC] = app.rb !== null ? RB_PHASE : 0;
  }

  // ---- the pause menu ----------------------------------------------------------
  // The side whose tactic the human sets (in-match tactics: the side that is not the CPU's), or -1.
  function tacSide(m) {
    const tac = m.tactics;
    if (tac === null) return -1;
    return tac.cpu[0] === 0 ? 0 : tac.cpu[1] === 0 ? 1 : -1;
  }
  // The side whose subs the human makes (substitutions: the side with a human), or -1. A lock-mode
  // side (a career pro) has the row too, and is refused there: its manager makes them.
  function subSide(m) {
    if (m.bench === null) return -1;
    return m.teams[0].ctrl !== null ? 0 : m.teams[1].ctrl !== null ? 1 : -1;
  }
  // This match's pause rows into app.pRows (no TACTIC or SUBS in a shoot-out); returns how many.
  function pauseMenu(m) {
    const pens = m.state === ST.PENS || m.pensDue;
    app.pRowsN = pauseRows(app.pRows, !pens && tacSide(m) >= 0, app.mode === 'career' || app.cup, !pens && subSide(m) >= 0);
    return app.pRowsN;
  }
  // The menu opens on RESUME, the TACTIC row on the tactic played now.
  function openPause(m) {
    app.paused = true; app.pauseIdx = 0;
    app.subsOpen = false; app.subMsgT = 0;
    const t = tacSide(m);
    app.tacPick = t >= 0 ? m.tactics.cur[t] : 1;
  }
  // Play goes on (or is simulated): a tactic changed on the TACTIC row applies now. (Subs picked on
  // the SUBS panel are already queued in the match: they come on at the next stoppage.)
  function resume(m) {
    app.paused = false; app.pauseIdx = 0;
    app.subsOpen = false; app.subMsgT = 0;
    const t = tacSide(m);
    if (t >= 0 && app.tacPick !== m.tactics.cur[t]) setTactic(m, t, app.tacPick);
  }
  // T (the team key): the pause menu with the cursor on TACTIC (on SUBS without it). A match whose
  // menu has neither (2 PLAYERS, online, a shoot-out) says so at the bottom and does not pause.
  function teamRow(m) {
    const n = pauseMenu(m), rows = app.pRows;
    for (let i = 0; i < n; i++) if (rows[i] === PAUSE_ROW.TACTIC) return i;
    for (let i = 0; i < n; i++) if (rows[i] === PAUSE_ROW.SUBS) return i;
    return -1;
  }
  function openTeam(m) {
    const i = teamRow(m);
    if (i < 0) {
      app.teamMsg = m.state === ST.PENS || m.pensDue || m.state === ST.PENALTY ? TEAM_MSG.PENS : TEAM_MSG.NONE;
      app.teamMsgT = app.time + 1.5;
      sfx.blip(false);
      return;
    }
    openPause(m);
    app.pauseIdx = i;
    sfx.blip(false);
  }
  // A short message on the SUBS panel (or, for the lock refusal, the pause menu): SUB_MSG index k.
  function subSay(k) { app.subMsg = k; app.subMsgT = app.time + 2; }
  // Bench person pin can be picked to come on for slot gi now (not used, not queued, the right
  // kind: a keeper only for a keeper): 0, or the SUB_MSG / SUB_WHY reason.
  function subPickWhy(m, t, gi, pin) {
    const w = subWhy(m, t, gi, pin);
    if (w !== SUB_WHY.OK) return w;
    const b = m.bench, o = t * SUBS.max;
    for (let i = 0; i < b.qn[t]; i++) if (b.qin[o + i] === pin) return SUB_WHY.QUEUED;
    return 0;
  }
  // The pause menu's SUBS panel (main.js handleUi while it is open): step 0 picks who comes off (UP
  // / DOWN over the five; OK on one already queued cancels that sub), 1 who comes on (the bench),
  // 2 confirms: the sub is queued (queueSub) and comes on at the next stoppage. BACK (ESC) goes a
  // step back (from step 0, to the pause menu); PAUSE alone (P, a pad's START) resumes the match.
  // PAUSE is read before OK (a pad's START sets both); OK by takeOk (1b's guard).
  function subsPanel(m) {
    const t = subSide(m), b = m.bench;
    const back = input.take(UI.BACK), pz = input.take(UI.PAUSE);
    const up = input.take(UI.UP), down = input.take(UI.DOWN);
    input.take(UI.LEFT); input.take(UI.RIGHT);
    const ok = input.takeOk();
    if (t < 0) { app.subsOpen = false; return; }
    if (back) {
      sfx.blip(false);
      if (app.subStep === 2) { app.subStep = 1; app.subIdx = app.subOn - benchPerson(t, 0); }
      else if (app.subStep === 1) { app.subStep = 0; app.subIdx = app.subOff - t * 5; }
      else app.subsOpen = false;
      return;
    }
    if (pz) { resume(m); sfx.blip(true); return; }
    const n = app.subStep === 0 ? 5 : app.subStep === 1 ? b.n[t] : 1;
    if ((up || down) && n > 1) { app.subIdx = (app.subIdx + (down ? 1 : n - 1)) % n; sfx.blip(false); }
    if (!ok) return;
    if (app.subStep === 0) {
      const gi = t * 5 + app.subIdx;
      if (queuedFor(m, t, gi) >= 0) { unqueueSub(m, t, gi); subSay(SUB_MSG.CANCELLED); sfx.blip(false); return; }
      // a career pro who plays the whole team makes the subs, but never takes himself off
      if (gi % 5 === b.keep[t]) { subSay(SUB_MSG.OWN); sfx.blip(false); return; }
      if (b.made[t] + b.qn[t] >= SUBS.max) { subSay(SUB_WHY.NONE); sfx.blip(false); return; }
      let first = -1;
      for (let j = 0; j < b.n[t] && first < 0; j++) if (subPickWhy(m, t, gi, benchPerson(t, j)) === 0) first = j;
      if (first < 0) { subSay(gi % 5 === 0 ? SUB_MSG.NO_KEEPER : SUB_MSG.NO_ONE); sfx.blip(false); return; }
      app.subOff = gi; app.subStep = 1; app.subIdx = first; app.subMsgT = 0;
      sfx.blip(true);
    } else if (app.subStep === 1) {
      const pin = benchPerson(t, app.subIdx), w = subPickWhy(m, t, app.subOff, pin);
      if (w !== 0) { subSay(w); sfx.blip(false); return; }
      app.subOn = pin; app.subStep = 2; app.subIdx = 0; app.subMsgT = 0;
      sfx.blip(true);
    } else {
      const w = queueSub(m, t, app.subOff, app.subOn);
      subSay(w === SUB_WHY.OK ? SUB_MSG.QUEUED : w);
      app.subStep = 0; app.subIdx = app.subOff - t * 5;
      sfx.blip(w === SUB_WHY.OK);
    }
  }

  // ---- per-frame UI handling ------------------------------------------------
  function handleUi() {
    const m = app.match;
    // the key capture (CONTROLS) and the press-time hook (SAVES) never outlive the EXTRAS screens;
    // the hook is a challenge's or a moment's result SHARE too, kept only while that panel can
    // share (never in play)
    if (input.capture && app.screen !== SCREEN.EXTRAS) input.capture = false;
    if (input.onActivate !== null && app.screen !== SCREEN.EXTRAS &&
      !(app.screen === SCREEN.MATCH && app.challenge !== null && !app.replay && challengeUi.sharing(m)) &&
      !(app.screen === SCREEN.MATCH && app.moment !== null && momentsUi.sharing())) input.onActivate = null;
    if (input.take(UI.MUTE)) sfx.toggleMute();
    // T / a pad's BACK: the team key (read in a match below; dropped everywhere else)
    const teamKey = input.take(UI.TEAM);
    if (input.take(UI.DEBUG)) app.showDebug = !app.showDebug;
    if (input.take(UI.FULL)) {
      const d = document;
      if (d.fullscreenElement) d.exitFullscreen();
      else if (d.documentElement.requestFullscreen) d.documentElement.requestFullscreen().catch(noop);
    }
    if (app.replay) {
      // A goal replay: OK held for REPLAY.skipHold s skips it (ENTER, SPACE or J, a player's PASS
      // keys, a pad's A: input.okHeld(); a touch anywhere). A tap does nothing, so mashing shoot
      // as it starts cannot throw it away, and letting go early empties the bar. A hold begun in
      // its first OK_GUARD s (a shot on its way), or held from before it, is let go: it counts
      // once pressed again. ESC (and P, a pad's START: the pause keys) skips at once from
      // OK_GUARD. endReplay drops whatever was pressed (no pause, latch or shot afterwards).
      if (replay.elapsed >= OK_GUARD && input.take(UI.PAUSE)) { skipReplay(); return; }
      if (!input.okHeld() && touch.holds === 0) app.skipT = 0;
      else if (replay.elapsed < OK_GUARD) armSkip();
      else {
        app.skipT += T[FDT];
        if (app.skipT >= REPLAY.skipHold - 1e-6) skipReplay();
      }
      return;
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
      const res = extrasUi.update();
      if (res === 'title') toTitle();
      else if (res === 'training') { trainingUi.open(); app.screen = SCREEN.TRAINING; }
      else if (res === 'challenges') { challengeUi.open(); app.screen = SCREEN.CHALLENGE; }
      else if (res === 'teams') { teamsUi.open('teams', app.diff, settings.weather); app.screen = SCREEN.TEAMS; }
      return;
    }
    if (app.screen === SCREEN.ONLINE) {
      const res = onlineUi.update();
      if (res === 'title') { net.leave(); toTitle(); }
      else if (res !== null && typeof res === 'object' && res.host) startOnlineHost(res.host);
      else if (res !== null && typeof res === 'object' && res.guest) startOnlineGuest(res.guest);
      input.textMode = app.screen === SCREEN.ONLINE && onlineUi.screen === 'join';
      return;
    }
    if (app.screen === SCREEN.TRAINING) {
      input.textMode = false;
      const res = trainingUi.update();
      if (res === 'extras') { extrasUi.open(); app.screen = SCREEN.EXTRAS; }
      else if (res !== null && typeof res === 'object') startTraining(res.drill);
      return;
    }
    if (app.screen === SCREEN.MOMENTS) {
      input.textMode = false;
      const res = momentsUi.update();
      if (res === 'title') { toTitle(); app.menu = MOMENTS_ROW; }
      else if (res !== null && typeof res === 'object') startMoment(res.play);
      return;
    }
    if (app.screen === SCREEN.CHALLENGE) {
      input.textMode = false;
      const res = challengeUi.update();
      if (res === 'extras') { extrasUi.open(); app.screen = SCREEN.EXTRAS; }
      else if (res !== null && typeof res === 'object') startChallenge(res.play);
      return;
    }
    if (app.screen === SCREEN.TOURNAMENT) {
      input.textMode = false;
      const res = cupUi.update();
      if (res === 'title') toTitle();
      else if (res !== null && typeof res === 'object' && res.match) startTournamentMatch(res.match);
      return;
    }
    if (app.screen === SCREEN.TEAMS) {
      const res = teamsUi.update();
      if (res === 'title') toTitle();
      else if (res === 'extras') { extrasUi.open('teams'); app.screen = SCREEN.EXTRAS; }
      else if (res !== null && typeof res === 'object' && res.match) startTeamsMatch(res.match);
      input.textMode = app.screen === SCREEN.TEAMS && teamsUi.screen === 'name';
      return;
    }
    input.textMode = false;

    if (app.screen === SCREEN.TITLE) {
      // the rows are src/titlemenu.js TITLE_ROWS; each branch below is one row's id
      if (input.take(UI.UP)) { app.menu = (app.menu + TITLE_N - 1) % TITLE_N; sfx.blip(false); }
      if (input.take(UI.DOWN)) { app.menu = (app.menu + 1) % TITLE_N; sfx.blip(false); }
      const id = TITLE_ROWS[app.menu].id;
      const l = input.take(UI.LEFT), r = input.take(UI.RIGHT);
      const nd = Teams.LEVELS.length;
      if (id === 'diff' && (l || r)) { app.diff = (app.diff + (r ? 1 : nd - 1)) % nd; sfx.blip(false); saveDiff(); }
      if (input.take(UI.OK)) {
        sfx.blip(true);
        if (id === 'diff') { app.diff = (app.diff + 1) % nd; saveDiff(); }
        else if (id === 'moments') {
          momentsUi.open();
          app.screen = SCREEN.MOMENTS;
          input.textMode = false;
        } else if (id === 'career') {
          careerUi.open();
          app.screen = SCREEN.CAREER;
          input.textMode = careerUi.screen === 'wiz-name';
        } else if (id === 'cup') {
          cupUi.open(app.diff);
          app.screen = SCREEN.TOURNAMENT;
          input.textMode = false;
        } else if (id === 'online') {
          onlineUi.open(app.diff, settings.weather);
          app.screen = SCREEN.ONLINE;
          input.textMode = false;
        } else if (id === 'extras') {
          extrasUi.open();
          app.screen = SCREEN.EXTRAS;
          input.textMode = false;
        } else if (id === 'one' || id === 'two') {
          // 1 PLAYER and 2 PLAYERS open the team screens (the match is chosen there)
          teamsUi.open(id === 'one' ? '1p' : '2p', app.diff, settings.weather);
          app.screen = SCREEN.TEAMS;
          input.textMode = false;
        }
      }
      return;
    }

    // In a match.
    // online: a played shoot-out is the result panel's (both computers; the guest's from the
    // snapshots)
    if (app.online !== ROLE.NONE && matchOver(m) && m.pensDone && app.pens0 < 0) { app.pens0 = m.pensScore[0]; app.pens1 = m.pensScore[1]; }
    if (app.online === ROLE.GUEST) {
      // the guest: the host runs the match; ESC opens the guest's own menu (Q leaves)
      if (matchOver(m) && m.stateT > RESULT_DELAY) {
        if (input.take(UI.BACK) || input.take(UI.QUIT)) { sfx.blip(false); toTitle(); }
        return;
      }
      if (app.guestMenu) {
        if (input.take(UI.QUIT)) { sfx.blip(true); toTitle(); return; }
        // ENTER back to it (the guest's own ESC opened it): that press does not shoot as well
        if (input.takeOk() || input.take(UI.PAUSE)) { app.guestMenu = false; sfx.blip(true); }
        return;
      }
      if (input.take(UI.PAUSE)) { app.guestMenu = true; sfx.blip(false); return; }
      // T: an online match has no tactics or subs (as on the host): it says so, no menu
      if (teamKey) { app.teamMsg = TEAM_MSG.NONE; app.teamMsgT = app.time + 1.5; sfx.blip(false); return; }
      // rollback: OK at half time skips the break for both (as on one computer), on the next tick
      if (app.rb !== null && m.state === ST.HALFTIME && m.stateT >= OK_GUARD && input.takeOk()) app.rb.cmd |= CMD_SKIP;
      return;
    }
    if (app.online === ROLE.HOST && matchOver(m)) {
      // the host: ENTER a rematch (same clubs and choices; from OK_GUARD after the panel shows),
      // ESC / Q leave
      if (m.stateT > RESULT_DELAY) {
        if (m.stateT >= RESULT_OK && input.takeOk()) { sfx.blip(true); startOnlineHost(app.onlineSetup); }
        else if (input.take(UI.BACK) || input.take(UI.QUIT)) { sfx.blip(false); toTitle(); }
      }
      return;
    }
    if (app.training) {
      if (app.paused && !trainingUi.paused) trainingUi.pause();      // the tab was hidden
      const res = trainingUi.updateMatch(m);
      app.paused = trainingUi.paused;
      if (res === 'again') startTraining(trainingUi.kind);
      else if (res === 'menu') toTraining();
      return;
    }
    if (app.moment !== null) {
      if (app.paused && !momentsUi.paused) momentsUi.pause();        // the tab was hidden
      const res = momentsUi.updateMatch(m);
      app.paused = momentsUi.paused;
      if (res === 'retry') startMoment(app.moment);
      else if (res === 'next') toMoments(momentsUi.index + 1);
      else if (res === 'list') toMoments(-1);
      return;
    }
    if (app.challenge !== null) {
      if (app.paused && !challengeUi.paused) challengeUi.pause();    // the tab was hidden
      if (matchOver(m) && !app.recorded) recordFinished(m);          // its stars, once
      const res = challengeUi.updateMatch(m);
      app.paused = challengeUi.paused;
      if (res === 'retry') startChallenge(app.challenge);
      else if (res === 'list') toChallenges();
      return;
    }
    const career = app.mode === 'career', cup = app.cup;
    if (matchOver(m)) {
      // Career / cup: the result goes into the career / cup on the first frame of match over.
      if (career && !app.committed) commitCareerMatch(m, false);
      if (cup && !app.committed) commitTournamentMatch(m, false);
      // 1P / 2P / co-op: a played shoot-out is the result panel's
      if (!career && m.pensDone && app.pens0 < 0) { app.pens0 = m.pensScore[0]; app.pens1 = m.pensScore[1]; }
      if (!app.recorded) recordFinished(m);
      if (m.stateT > RESULT_DELAY) {
        // LEFT/RIGHT: result <-> stats (no other result key uses them, in any mode)
        const l = input.take(UI.LEFT), r = input.take(UI.RIGHT);
        if ((l || r) && settings.statsPage !== 'off') { app.resultPage ^= 1; sfx.blip(false); }
        // OK from OK_GUARD after the panel shows (a shot pressed at the whistle does not skip it)
        const ok = m.stateT >= RESULT_OK && input.takeOk();
        if (career) {
          // The result is already in: OK only goes on to the report; BACK and QUIT do nothing.
          if (ok) { sfx.blip(true); careerUi.afterMatch(); endCareerMatch(); }
        } else if (cup) {
          // the same: OK goes back to the cup (its round's next match, or the round's results)
          if (ok) { sfx.blip(true); endTournamentMatch(); }
        } else if (ok) {
          // rematch: the same clubs and sides (club match), or the same mode
          sfx.blip(true);
          if (app.teams !== null) startTeamsMatch(app.teams);
          else startMatch(app.mode, m.difficulty);
        }
        else if (input.take(UI.BACK) || input.take(UI.QUIT)) toTitle();
      }
      return;
    }
    if (app.paused) {
      // The pause menu, one for every match (pauseMenu builds its rows): RESUME, TACTIC and SUBS
      // (against the CPU), SIM TO FULL TIME / SIM SHOOT-OUT (career and cup) or QUIT TO TITLE (the rest).
      // UP/DOWN move round the rows; LEFT/RIGHT or OK on TACTIC change the choice, applied when
      // play resumes. PAUSE is read before OK: a pad's START sets both, and must only resume. Q:
      // SIM TO FULL TIME in career and the cup, QUIT TO TITLE otherwise. (takeOk: the ENTER that
      // resumes does not also shoot.)
      if (app.subsOpen) { subsPanel(m); return; }
      const n = pauseMenu(m), rows = app.pRows;
      if (app.pauseIdx >= n) app.pauseIdx = 0;
      const up = input.take(UI.UP), down = input.take(UI.DOWN);
      if (up || down) { app.pauseIdx = (app.pauseIdx + (down ? 1 : n - 1)) % n; sfx.blip(false); }
      const row = rows[app.pauseIdx];
      const l = input.take(UI.LEFT), r = input.take(UI.RIGHT);
      if (row === PAUSE_ROW.TACTIC && (l || r)) { app.tacPick = (app.tacPick + (r ? 1 : 2)) % 3; sfx.blip(false); }
      // (T, the team key, closes the menu as P does)
      const ok = input.takeOk(), pz = input.take(UI.PAUSE) || teamKey, q = input.take(UI.QUIT);
      const sim = career || cup;
      if (pz || (ok && row === PAUSE_ROW.RESUME)) { resume(m); sfx.blip(true); }
      else if (ok && row === PAUSE_ROW.TACTIC) { app.tacPick = (app.tacPick + 1) % 3; sfx.blip(false); }
      else if (ok && row === PAUSE_ROW.SUBS) {
        // SUBS: the panel; a lock-mode side (the career pro) is refused - his manager makes them
        const t = subSide(m);
        if (m.teams[t].lock >= 0) { subSay(SUB_WHY.LOCK); sfx.blip(false); }
        else { app.subsOpen = true; app.subStep = 0; app.subIdx = 0; app.subOff = -1; app.subOn = -1; app.subMsgT = 0; sfx.blip(true); }
      }
      else if (sim && (q || (ok && row === PAUSE_ROW.SIM))) {
        sfx.blip(true);
        resume(m);                          // (a changed tactic is the one the rest is simulated with)
        if (cup) {
          commitTournamentMatch(m, true);   // the rest simulated from where it is
          recordFinished(m);                // it has reached full time: it counts
          endTournamentMatch();
        } else {
          commitCareerMatch(m, true);       // the rest simulated from the current minute
          recordFinished(m);                // it has reached full time: it counts
          careerUi.afterMatch();
          endCareerMatch();
        }
      } else if (!sim && (q || (ok && row === PAUSE_ROW.QUIT))) toTitle();
      return;
    }
    if (input.take(UI.PAUSE)) { openPause(m); sfx.blip(false); return; }
    if (teamKey) { openTeam(m); return; }
    // Half time: OK skips the break from OK_GUARD into it (a shot pressed at the whistle does
    // not), and the press is dropped from the second half's kick-off.
    // (rollback: a command with this computer's next input, so both computers skip at the same tick)
    if (m.state === ST.HALFTIME && m.stateT >= OK_GUARD && input.takeOk()) {
      if (app.rb !== null) app.rb.cmd |= CMD_SKIP;
      else m.skip = true;
    }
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
  const T = new Float64Array(10);     // [LAST] previous rAF timestamp (ms), [ACC] unsimulated seconds
  const LAST = 0, ACC = 1, T0 = 2;    // [T0] frame start, when profiling
  const FDT = 3, OT = 4, OS = 5;      // [FDT] this frame's dt; online: [OT] host time since kick-off, [OS] since the last snapshot
  const RBW = 6, RATE = 7;            // rollback: [RBW] seconds stalled now, [RATE] this frame's clock rate
  const MENU_T = 8;                   // seconds a menu (not live play) has been up, for a pad's B
  const LEAD = 9;                     // rollback: this frame's clock rate for the window (leadRateTo)
  let started = false;

  // What a touch does this frame (src/touch.js): play (the stick and buttons on the pitch), a
  // goal replay (a touch held anywhere skips it), or menu taps and swipes (title, menus, the
  // pause and result panels).
  function touchMode() {
    if (app.replay) return TOUCH.REPLAY;
    if (app.screen !== SCREEN.MATCH) return TOUCH.MENU;
    if (app.online === ROLE.GUEST) return app.guestMenu || (matchOver(app.match) && app.match.stateT > RESULT_DELAY) ? TOUCH.MENU : TOUCH.PLAY;
    if (app.training) return trainingUi.paused || trainingUi.over ? TOUCH.MENU : TOUCH.PLAY;
    if (app.moment !== null) return momentsUi.paused || momentsUi.over ? TOUCH.MENU : TOUCH.PLAY;
    if (app.paused) return TOUCH.MENU;
    const m = app.match;
    return matchOver(m) && m.stateT > RESULT_DELAY ? TOUCH.MENU : TOUCH.PLAY;
  }

  // A frame: the view (menu, replay, drill, match or title), then the touch controls over it.
  // Every frame starts the touch hit regions afresh (the screens register them as they draw).
  function render() {
    hitClear();
    // ONLINE, rollback: a correction's offsets on the players and the ball while the match is
    // drawn (not a replay's frames, which are the recorded ones), and off again whatever happens
    if (easeOn && app.rb !== null && app.screen === SCREEN.MATCH && !app.replay) {
      const m = app.match;
      easeDraw(m);
      try { renderView(); } finally { easeDone(m); }
    } else renderView();
    touch.draw(renderer, atlas);
  }

  function renderView() {
    const cur = app.match;
    app.ticker = false;
    if (app.screen === SCREEN.CAREER || app.screen === SCREEN.TEAMS || app.screen === SCREEN.EXTRAS || app.screen === SCREEN.TOURNAMENT || app.screen === SCREEN.TRAINING || app.screen === SCREEN.ONLINE || app.screen === SCREEN.CHALLENGE || app.screen === SCREEN.MOMENTS) {
      // Career / team / extras / cup / training / online / challenge screens: the 400x225 menu view, opaque over the whole frame
      // (the frozen match underneath is not drawn; it would never show).
      sfx.want = 0.05;
      sfx.updateCrowd();
      scene.clock = app.time;
      renderer.beginMenu();
      if (app.screen === SCREEN.CAREER) careerUi.draw(renderer, app.time);
      else if (app.screen === SCREEN.TEAMS) teamsUi.draw(renderer, app.time);
      else if (app.screen === SCREEN.TOURNAMENT) cupUi.draw(renderer, app.time);
      else if (app.screen === SCREEN.TRAINING) trainingUi.draw(renderer, app.time);
      else if (app.screen === SCREEN.ONLINE) onlineUi.draw(renderer, app.time);
      else if (app.screen === SCREEN.CHALLENGE) challengeUi.draw(renderer, app.time);
      else if (app.screen === SCREEN.MOMENTS) momentsUi.draw(renderer, app.time);
      else extrasUi.draw(renderer, app.time);
      if (app.showDebug) drawDebug(renderer, stat.fps, stat.msAvg, stat.msMax);
      renderer.flush(atlas);
      renderer.present();
      return;
    }
    if (app.replay || guestRp.active) {
      // a goal replay (online: the guest shows the host's, from the snapshots)
      sfx.want = scene.excite;
      sfx.updateCrowd();
      scene.clock = app.time;
      scene.draw(app.replay ? replay.view : cur, 0);
      // the skip hint names the device used last (touch hides on a key or a pad press); the
      // online guest's view of the host's replay has none (only the host skips)
      if (app.replay) {
        skipHud.hint = touch.visible ? SKIP_TOUCH : input.lastPad ? SKIP_PAD : input.twoPlayer ? SKIP_KB2 : SKIP_KB;
        const f = app.skipT / REPLAY.skipHold;
        skipHud.fill = f < 1 ? f : 1;
      }
      drawReplayHud(renderer, cur, scene, app.replay ? replay : guestRp, app.replay ? skipHud : null);
      if (app.showDebug) drawDebug(renderer, stat.fps, stat.msAvg, stat.msMax);
      renderer.flush(atlas);
      renderer.present();
      return;
    }
    const title = app.screen === SCREEN.TITLE;
    if (app.training) {
      // a drill or the tutorial: its own HUD (no ticker, scoreboard or match result)
      sfx.want = scene.excite;
      sfx.updateCrowd();
      scene.clock = app.time;
      scene.draw(cur, app.paused ? 0.75 : trainingUi.over && trainingUi.session.pt >= trainingUi.ui.resultDelay ? 0.6 : 0);
      trainingUi.drawMatch(renderer, cur, scene);
      if (app.showDebug) drawDebug(renderer, stat.fps, stat.msAvg, stat.msMax);
      renderer.flush(atlas);
      renderer.present();
      return;
    }
    if (app.moment !== null) {
      // a Moments scene: its own HUD (no ticker, scoreboard or match result)
      sfx.want = scene.excite;
      sfx.updateCrowd();
      scene.clock = app.time;
      scene.draw(cur, app.paused ? 0.75 : momentsUi.over && momentsUi.session.pt >= MOMENT_RESULT ? 0.6 : 0);
      momentsUi.drawMatch(renderer, cur, scene);
      if (app.showDebug) drawDebug(renderer, stat.fps, stat.msAvg, stat.msMax);
      renderer.flush(atlas);
      renderer.present();
      return;
    }
    const result = !title && matchOver(cur) && cur.stateT > RESULT_DELAY;
    const pens = cur.state === ST.PENS || cur.pensDue;     // shoot-out under way or about to start
    const guest = app.online === ROLE.GUEST, waiting = app.rb !== null && T[RBW] >= WAIT_SHOW;
    const held = app.paused || waiting || (guest && (app.hostPaused || app.guestMenu));
    const dim = title ? 1 : held ? 0.75 : result ? 0.6 : 0;
    sfx.want = title ? 0.05 : scene.excite;
    sfx.updateCrowd();

    scene.clock = app.time;
    scene.draw(cur, dim);
    if (title) drawTitle(renderer, app.menu, app.diff, scene, sfx.muted);
    else {
      const career = app.mode === 'career';
      // the ticker first, so the HUD (markers, edge arrows) stays on top of it
      // (not under the touch buttons on the pitch's corners)
      // (not in a penalty's set piece either: the taker line and hints sit there)
      // (nor while the team key's NO TACTICS OR SUBS line is up: it sits there)
      app.ticker = !result && !pens && cur.state !== ST.PENALTY && !held && settings.commentary && commentary.active && !(touch.visible && !touch.bars) && app.time >= app.teamMsgT;
      if (app.ticker) commentary.draw(renderer);
      // a challenge: its target line under the scoreboard (under the markers too)
      const chal = app.challenge !== null;
      if (chal && !result) challengeUi.drawTarget(renderer, cur);
      // the kick-off's T - TACTIC AND SUBS line: where the pause menu has them, for the keyboard or
      // a pad (whichever was used last; none with the touch controls showing)
      setTeamHint(!chal && !touch.visible && (tacSide(cur) >= 0 || subSide(cur) >= 0) ? (input.lastPad ? 2 : 1) : 0);
      // 50-50 feedback (src/possession.js): read from the match once a frame; drawn while play is on
      trackPossession(poss, cur, app.frames, app.ticks);
      if (!held && !result) drawPossession(renderer, cur, scene, poss);
      // the keeper's arrow and power (his plan is the AI's: on a rollback guest, which runs the
      // match itself, too; not on a snapshot guest, whose match only mirrors the host's)
      if (!guest || app.rb !== null) {
        trackKeeper(keeperW, cur, app.frames, app.ticks);
        if (!held && !result) drawKeeper(renderer, cur, scene, keeperW);
      }
      // a career pro playing the whole team: his own player stays marked (lock mode needs none)
      const csp = career ? app.careerSpec : null;
      setProMark(csp !== null && csp.proSlot >= 1 && csp.lock[app.side] < 0 ? app.side : -1, csp !== null ? csp.proSlot : -1);
      drawHud(renderer, cur, scene, !held, career ? app.side : app.hudSide);
      if (result && chal) challengeUi.drawResult(renderer, cur, app.time);
      else if (result) {
        // (online: no stats page)
        drawResult(renderer, cur, app.mode, scene, app.side, app.pens0, app.pens1, app.resultPage,
          settings.statsPage !== 'off' && app.online === ROLE.NONE ? stats : null, app.cup);
        const n = app.toasts.length;
        if (n > 0) {
          const i = Math.floor((cur.stateT - RESULT_DELAY) / TOAST_TIME);
          if (i >= 0 && i < n) drawToast(renderer, app.toasts[i]);
        }
      } else if (app.paused && chal) challengeUi.drawPause(renderer);
      else if (app.paused && app.subsOpen && subSide(cur) >= 0) {
        drawSubs(renderer, cur, subSide(cur), app.subStep, app.subIdx, app.subOff, app.subOn, app.time < app.subMsgT ? app.subMsg : 0);
      } else if (app.paused) drawPause(renderer, app.pRows, pauseMenu(cur), app.pauseIdx, app.tacPick, pens, app.time < app.subMsgT ? app.subMsg : 0);
      else if (guest && app.guestMenu) drawGuestMenu(renderer);
      else if (guest && app.hostPaused) drawHostPaused(renderer);
      else if (waiting && !result) drawWaiting(renderer);
      else if (app.time < app.teamMsgT) drawToast(renderer, TEAM_TEXT[app.teamMsg]);
    }
    if (app.showDebug) {
      drawDebug(renderer, stat.fps, stat.msAvg, stat.msMax);
      if (app.rb !== null) drawNetDebug(renderer, app.rb, net.peerRtt >= 0 ? net.peerRtt : net.rtt, net.direct);
    }
    renderer.flush(atlas);
    renderer.present();
  }

  function frame(now) {
    requestAnimationFrame(frame);
    runFrame(now);
  }

  function runFrame(now) {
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
    T[FDT] = dt;

    // ONLINE: the other player gone (or the connection) mid-match: OPPONENT LEFT
    if (app.online !== ROLE.NONE && app.screen === SCREEN.MATCH && (net.peerLeft || net.status !== 'paired')) onlineLeft();
    // the guest: the host's rematch
    if (app.online === ROLE.GUEST && app.screen === SCREEN.MATCH && net.inbox.length > 0) {
      const st = net.take('start');
      if (st !== null) startOnlineGuest(st);
    }

    // A pad's B is BACK in a menu (src/input.js), from OK_GUARD after the menu shows: B shoots in
    // play, and a press made as the result panel appears must not leave it (as ENTER, takeOk).
    const tm = touchMode();
    T[MENU_T] = tm === TOUCH.MENU ? T[MENU_T] + dt : 0;
    input.padMenu = T[MENU_T] >= OK_GUARD;
    input.pollPads();
    touch.update(tm);
    setTouchUi(touch.visible);
    setPadUi(input.lastPad === true && !touch.visible);      // the menus' key hints name a pad's buttons
    trainingUi.ui.touch = touch.visible ? (touch.bars ? 1 : 2) : 0;
    momentsUi.ui.touch = trainingUi.ui.touch;
    handleUi();

    const m = app.match;
    if (app.screen === SCREEN.CAREER || app.screen === SCREEN.TEAMS || app.screen === SCREEN.EXTRAS || app.screen === SCREEN.TOURNAMENT || app.screen === SCREEN.TRAINING || app.screen === SCREEN.ONLINE || app.screen === SCREEN.CHALLENGE || app.screen === SCREEN.MOMENTS) {
      // Career / team / extras / cup / training / online / challenge screens: the match underneath is frozen (no ticks).
      T[ACC] = 0;
      scene.alpha = 1;
    } else if (app.rb !== null) {
      // ONLINE, rollback: both computers step the match (inputs exchanged, rollbacks)
      rbFrame();
    } else if (app.online === ROLE.GUEST) {
      // ONLINE guest: no sim; the match is the host's, from the snapshots
      guestFrame();
    } else if (app.replay) {
      // A goal replay: the match is not stepped (no input, stats or commentary ticks either).
      replay.dt = dt;
      replay.advance(replaySink);
      if (replay.active) scene.alpha = replay.alpha;
      else { endReplay(); scene.alpha = 0; }
    } else {
      if (!app.paused) {
        T[ACC] += dt;
        let steps = 0;
        while (T[ACC] >= DT && steps < MAX_STEPS_PER_FRAME) {
          tick(); T[ACC] -= DT; steps++;
          if (app.replayDue) {
            // the goal's replay, once the celebration has run REPLAY.startDelay
            if (m.state !== ST.GOAL || app.screen !== SCREEN.MATCH) app.replayDue = false;
            else if (m.stateT >= REPLAY.startDelay) { startReplay(); if (app.replay) break; }
          }
        }
        if (T[ACC] > DT) T[ACC] = DT;       // dropped time: never spiral
      }
      // The attract-mode match loops forever.
      if (app.screen === SCREEN.TITLE && matchOver(m) && m.stateT > 4) toTitle();

      scene.alpha = app.replay ? replay.alpha : app.paused ? 1 : T[ACC] / DT;
    }
    if (app.online === ROLE.HOST && app.screen === SCREEN.MATCH && app.rb === null) hostSend();
    // The music this screen wants (src/audio.js only acts on a change): the title piece on the
    // title, the menu piece on every menu screen (TRAINING's menu, the online lobby included),
    // silence in a match or a drill (SCREEN.MATCH: its pause, replay and result panels too).
    sfx.setMusic(app.screen === SCREEN.TITLE ? TRACK.TITLE : app.screen === SCREEN.MATCH ? TRACK.NONE : TRACK.MENU);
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
    if (document.hidden) endReplay();
    if (document.hidden && app.screen === SCREEN.MATCH && !matchOver(app.match) && app.online !== ROLE.GUEST) {
      if (!app.paused) openPause(app.match);
      // online host: tell the guest now (no frame runs while the tab is hidden)
      if (app.online === ROLE.HOST && app.rb !== null) rbPauseSync();
      else if (app.online === ROLE.HOST) { T[FDT] = 0; T[OS] = 1; hostSend(); }
    }
  });
  // Leaving the page (reload, close, navigation) during a career match whose result is not
  // in yet: simulate the rest from the current minute and save now, synchronously, so the
  // fixture can never be replayed for a different result.
  // A SUMMER CUP match: the same, into the cup.
  window.addEventListener('pagehide', () => {
    net.leave();          // online: the other player is told at once
    if (app.screen !== SCREEN.MATCH || app.committed) return;
    if (app.mode === 'career') {
      commitCareerMatch(app.match, true);
      recordFinished(app.match);
      app.paused = false;
      app.pauseIdx = 0;
      endCareerMatch();
    } else if (app.cup) {
      commitTournamentMatch(app.match, true);
      recordFinished(app.match);
      app.paused = false;
      app.pauseIdx = 0;
      endTournamentMatch();
    }
  });
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    fail('The graphics context was lost. Reload the page to continue.');
  });

  if (debug) {
    // Test hook (tools/playtest.mjs). Not used by the game itself.
    if (window.__pfReplaysOff === true) app.noReplays = true;
    if (window.__pfWeatherOff === true) app.noWeather = true;
    window.__pf = {
      app, renderer, scene, input, sfx, frameMs, workMs, ST,
      titleRows: setTitleRows,        // draw other title rows ([{ id, label }]; null: the real ones)
      poss,                           // the 50-50 tag's tracker (src/possession.js)
      keeperW,                        // the keeper's release watch (src/possession.js)
      touch, TOUCH, touchMode,
      get match() { return app.match; },
      start: startMatch,
      title: toTitle,
      // Fast-forward the simulation without rendering. Online rollback (the host only): its ticks
      // with this computer's input, then a rebase (the guest takes the host's state at once).
      step(n) {
        if (app.rb !== null) {
          if (app.online !== ROLE.HOST) return;
          for (let i = 0; i < n; i++) rbTick(app.match);
          app.rb.rebase();
          return;
        }
        for (let i = 0; i < n; i++) tick();
      },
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
      slot2: input.slots[1],          // P2's slot (2 PLAYERS, co-op)
      career: careerUi,
      atlasCanvas,
      KIT,
      startCareer: startCareerMatch,
      teams: teamsUi,
      startTeams: startTeamsMatch,
      tournament: cupUi,
      startTournament: startTournamentMatch,
      extras: extrasUi,
      // ONLINE: the connection, the lobby, the host's snapshot writer, the guest's input and the
      // started functions (tests)
      net, online: onlineUi, hostSnap, guestIn, guestRp, guestEvCount, startOnlineHost, startOnlineGuest,
      // TRAINING: the UI (its session: trainingUi.session), and a drill started directly
      training: trainingUi,
      startTraining,
      toTraining,
      // CHALLENGES: the UI (ui.testDate: a date for the daily instead of today's), and a challenge
      // started directly (a CHALLENGES entry or dailyChallenge(date))
      challenge: challengeUi,
      startChallenge,
      toChallenges,
      // MOMENTS: the UI (its session: moments.session), a scene started directly (a MOMENTS entry),
      // and the list (toMoments(i): i >= 0 opens that scene's brief)
      moments: momentsUi,
      startMoment,
      toMoments,
      stats,
      commentary,
      get settings() { return settings; },
      // FOULS (a match with fouls on): the other side slides into the back of side ti's player on
      // the ball (ti 1: team 1, else team 0; src/sim/match.js stageFoul; pen: inside the fouling
      // side's area) until a foul is given, a real roll each try. True then (the match is DEAD
      // with m.restart.kind 1 free kick / 2 penalty).
      // (Online rollback, the host only: then a rebase, as step.)
      // Online rollback (the host only): a promise; the foul is staged with a rebase, then both
      // computers play it out in real frames (so the guest has the foul's events too).
      forceFoul(pen, ti) {
        const m = app.match;
        if (!m || m.fouls === null) return false;
        if (app.rb !== null) return app.online === ROLE.HOST ? rbForceFoul(m, pen, ti) : false;
        for (let tries = 0; tries < 40; tries++) {
          for (let k = 0; k < 900 && m.state !== ST.PLAY; k++) tick();
          if (m.state !== ST.PLAY) return false;
          stageFoul(m, pen === true, ti === 1 ? 1 : 0);
          for (let k = 0; k < 20 && m.state === ST.PLAY; k++) tick();
          if (m.state === ST.DEAD && m.restart.kind !== 0) { scene.snap(m, focusOf(m)); return true; }
        }
        return false;
      },
      // Online rollback: the session (null in other matches), the match changed outside stepMatch
      // on the host (fn(m), then a rebase: the guest takes the host's state), the seconds stalled
      // now, the frames stalled this match, the event dedupe
      rb: {
        get s() { return app.rb; },
        edit(fn) { const m = app.match; fn(m); if (app.rb !== null && app.online === ROLE.HOST) app.rb.rebase(); },
        get wait() { return T[RBW]; },
        get stalls() { return app.rbStalls; },
        get skipped() { return rbDedupe.skipped; },
        get rate() { return T[RATE]; },
        get lead() { return T[LEAD]; },
        get eased() { return app.rbEased; },
        ease: easeOff,
        ev: rbEvCount,
        // the host's ticks (this computer's input) until fn(m) or n ticks, then one rebase
        until(fn, n) {
          const m = app.match;
          if (app.rb === null || app.online !== ROLE.HOST) return false;
          for (let k = 0; k < n && !fn(m); k++) rbTick(m);
          app.rb.rebase();
          return fn(m);
        },
      },
      rbSlots,
      // Sound: the levels, the bus gains they ask for and the nodes' gains now (null before the
      // sound starts), muted
      audio() {
        const n = (g) => (g ? g.gain.value : null);
        return { vol: Object.assign({}, sfx.vol), want: Object.assign({}, sfx.gains), muted: sfx.muted, ctx: !!sfx.ctx,
          music: n(sfx.music), sfx: n(sfx.sfx), crowd: n(sfx.crowd), master: n(sfx.master) };
      },
      // The music (src/audio.js musicState): the wanted and playing track, per piece whether it
      // is rendered (length, rate, render stats), its track gain, source, fade and start count
      music: () => sfx.musicState(),
      TRACK,
      // Goal replays: the replay object (src/replay.js), whether one plays, how many started,
      // and `off` (no replays whatever the setting; a page can also set window.__pfReplaysOff
      // = true before it loads, e.g. from addInitScript, so reloads keep them off).
      replay: {
        r: replay,
        get active() { return app.replay; },
        get due() { return app.replayDue; },
        get count() { return app.replays; },
        get off() { return app.noReplays; },
        set off(v) { app.noReplays = !!v; },
        end: endReplay,
      },
      // Run n whole frames now, ms apart in made-up time; the real loop's clock is then set to
      // now, so its next frame does not make up for the time this took. With app.tickHook this
      // plays scripted matches frame by frame.
      drive(n, ms) {
        let t = T[LAST];
        for (let i = 0; i < n; i++) { t += ms; runFrame(t); }
        T[LAST] = performance.now();
      },
      records: () => Records.loadRecords(storage),
      // Weather: this match's conditions (null = CLEAR NIGHT), the pitch look on the texture,
      // and `off` (RANDOM weather / time is CLEAR / NIGHT; window.__pfWeatherOff = true from
      // addInitScript sets it before the game loads).
      weather: {
        get cond() { return app.cond; },
        get pitch() { return pitchNow; },
        get off() { return app.noWeather; },
        set off(v) { app.noWeather = !!v; },
      },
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
