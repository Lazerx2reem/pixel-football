// TRAINING (EXTRAS -> TRAINING, docs/specs/phase3-3-training.md): the menu, and everything
// around a drill or the tutorial while it plays (pause, result, records).
//
//   createTrainingUi({ input, sfx, storage }) -> {
//     open()             the TRAINING menu (reads the records for the bests; writes nothing)
//     update()           once per frame on the menu -> null | 'extras' | { drill: kind }
//     draw(r, clock)     the menu (400x225)
//     begin(m, kind)     a drill's match was created (drillOpts): the session starts on it
//     tick(m)            once per sim tick, after stepMatch: the drill's logic (allocation-free)
//     updateMatch(m)     once per frame while it plays -> null | 'again' | 'menu' (the keys: ESC
//                        pauses; the pause menu RESUME / SKIP STEP (tutorial) or RESTART /
//                        QUIT; at the end ENTER - AGAIN, ESC - BACK)
//     drawMatch(r, m, scene)   the HUD over the pitch (320x180; blinks on scene.clock)
//     pause()            paused from outside (the tab hidden)
//     paused, over, session, kind, ui
//   }
// At the end of a drill its score goes to the records (drills: the best kept, NEW BEST! when it
// is beaten; the tutorial: GRADUATE when every step was done). Nothing else is recorded:
// training is never a match in the records.

import { UI, OK_GUARD } from '../input.js';
import { loadRecords, storeRecords, recordDrill, recordTutorial, achievement } from '../records.js';
import { DRILL, DRILL_IDS, DRILL_NAMES, PH, N_STEPS, createSession, beginSession, tickSession, skipStep } from './logic.js';
import { drawTrainingMenu, drawTrainingHud, PROMPT_LOW } from './screens.js';

const ROWS = DRILL_NAMES.length + 1;          // the drills, then BACK
const PICK = DRILL_NAMES.map((n, i) => ({ drill: i }));
const RESULT_DELAY = 0.9;                     // seconds after the end before the result panel
const RESULT_OK = RESULT_DELAY + OK_GUARD;    // ... and before it takes ENTER (it shoots in a drill)

export function createTrainingUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;
  const s = createSession();
  const u = {
    // menu
    sel: 0, records: null, graduate: false, msg: '', msgTint: 0, msgUntil: 0, now: 0,
    // in a drill
    kind: 0, paused: false, pauseIdx: 0, pad: false, promptTop: false,
    // touch controls showing (main.js, each frame): 0 no, 1 in the letterbox bars, 2 over the
    // pitch corners (the prompt panel then stays at the top, clear of them)
    touch: 0,
    recorded: false, best: 0, newBest: false, toast: '', resultDelay: RESULT_DELAY,
  };

  function blip(hi) { if (sfx) sfx.blip(!!hi); }

  // ---- the menu --------------------------------------------------------------------------------
  function open() {
    u.records = loadRecords(storage);
    u.graduate = u.records.ach.indexOf('graduate') >= 0;
    u.msg = '';
  }

  function update() {
    if (input.take(UI.UP)) { u.sel = (u.sel + ROWS - 1) % ROWS; blip(false); }
    if (input.take(UI.DOWN)) { u.sel = (u.sel + 1) % ROWS; blip(false); }
    if (input.take(UI.BACK)) { blip(false); return 'extras'; }
    if (!input.take(UI.OK)) return null;
    blip(true);
    if (u.sel === DRILL_NAMES.length) return 'extras';
    return PICK[u.sel];
  }

  function draw(r, clock) {
    u.now = clock;
    drawTrainingMenu(r, u);
  }

  // ---- a drill ---------------------------------------------------------------------------------
  function begin(m, kind) {
    u.kind = kind; u.paused = false; u.pauseIdx = 0; u.promptTop = false;
    u.recorded = false; u.newBest = false; u.toast = '';
    u.best = kind === DRILL.TUTORIAL || !u.records ? 0 : u.records.drills[DRILL_IDS[kind]];
    beginSession(s, m, kind);
  }

  function tick(m) { tickSession(s, m); }

  // The end: the score into the records (once).
  function record() {
    u.recorded = true;
    try {
      const rec = loadRecords(storage);
      if (s.kind === DRILL.TUTORIAL) {
        const res = recordTutorial(rec, { complete: s.score === N_STEPS });
        if (res.newAchievements.length) {
          const a = achievement(res.newAchievements[0]);
          if (a) u.toast = 'ACHIEVEMENT! ' + a.name;
        }
      } else {
        const id = DRILL_IDS[s.kind];
        u.newBest = recordDrill(rec, id, s.score).best;
        u.best = rec.drills[id];
      }
      storeRecords(storage, rec);
      u.records = rec;
      u.graduate = rec.ach.indexOf('graduate') >= 0;
    } catch (e) { /* records never stop the game */ }
  }

  function updateMatch(m) {
    u.pad = input.lastPad === true;
    // the prompt panel keeps clear of the action: at the top while the human's player is low
    // on the screen (hysteresis so it does not flicker)
    if (s.phase === PH.OVER) {
      if (!u.recorded) record();
      if (s.pt < RESULT_DELAY) return null;
      // ENTER - AGAIN from OK_GUARD after the panel shows: a shot pressed as the drill ends does
      // not restart it; the press is dropped from the new drill (no shot at its start)
      if (s.pt >= RESULT_OK && input.takeOk()) { blip(true); return 'again'; }
      if (input.take(UI.BACK) || input.take(UI.QUIT)) { blip(false); return 'menu'; }
      return null;
    }
    if (u.paused) {
      if (input.take(UI.UP)) { u.pauseIdx = (u.pauseIdx + 2) % 3; blip(false); }
      if (input.take(UI.DOWN)) { u.pauseIdx = (u.pauseIdx + 1) % 3; blip(false); }
      // (takeOk: the ENTER that resumes, restarts or skips a step does not also shoot)
      const pz = input.take(UI.PAUSE), ok = input.takeOk(), q = input.take(UI.QUIT);
      input.take(UI.BACK);
      if (q) { blip(true); u.paused = false; return 'menu'; }
      // PAUSE first: a pad's START sets both PAUSE and OK, and must only resume
      if (pz) { u.paused = false; blip(true); return null; }
      if (!ok) return null;
      blip(true);
      u.paused = false;
      if (u.pauseIdx === 2) return 'menu';
      if (u.pauseIdx === 1) {
        if (s.kind === DRILL.TUTORIAL) { skipStep(s, m); return null; }
        return 'again';
      }
      return null;
    }
    if (input.take(UI.PAUSE)) { u.paused = true; u.pauseIdx = 0; blip(false); input.take(UI.BACK); input.take(UI.OK); }
    return null;
  }

  function drawMatch(r, m, scene) {
    if (u.touch === 2) u.promptTop = true;
    else if (s.kind !== DRILL.PENS) {
      const team = m.teams[0], p = team.players[team.selected];
      const y = p.y - scene.camY;       // (compared here, never passed on)
      if (!u.promptTop && y > PROMPT_LOW - 36) u.promptTop = true;
      else if (u.promptTop && y < PROMPT_LOW - 64) u.promptTop = false;
    }
    drawTrainingHud(r, m, scene, s, u);
  }

  function pause() { if (s.phase !== PH.OVER) { u.paused = true; u.pauseIdx = 0; } }

  return {
    open, update, draw, begin, tick, updateMatch, drawMatch, pause,
    get paused() { return u.paused; },
    get over() { return s.phase === PH.OVER; },
    get session() { return s; },
    get kind() { return u.kind; },
    get ui() { return u; },
  };
}
