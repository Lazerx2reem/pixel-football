// Training (EXTRAS -> TRAINING, docs/specs/phase3-3-training.md): the tutorial and the four
// drills, played on the real pitch by a live match created with the opt-in createMatch `drill`
// (src/sim/match.js). Pure logic, no DOM: it runs under Node (tools/training_test.mjs).
//
// A session drives one match: beginSession places the players for the drill (or the tutorial's
// first step), then tickSession runs once per sim tick, right after stepMatch. It reads the match
// (state, events, stats, the ball), keeps the score, resets the ball and the players through the
// engine's helpers (resetPlayer, resetBall, takeBall, setOff, drillLive; startPens for penalty
// practice) and ends the drill. Nothing in tickSession allocates: the session and its typed
// arrays are made once (createSession), fractional fields are born fractional (see match.js D).
//
// API:
//   DRILL = { TUTORIAL, GALLERY, GATES, SLALOM, PENS }, DRILL_IDS, DRILL_NAMES
//   STEP (the tutorial's nine steps), STEP_NAMES, stepPrompt(step, pad) / drillPrompt(kind, pad)
//     -> [line 1, line 2] (prebuilt; the real keys: keyboard, or a pad's buttons)
//   buildPrompts() the keyboard prompts again from player 1's bindings (src/keys.js keyLabel):
//     beginSession calls it, so a session always shows the keys in use; never per frame
//   drillOpts(kind) -> createMatch options (the caller adds seed and ctrl0)
//   createSession() -> s;  beginSession(s, m, kind);  tickSession(s, m);  skipStep(s, m)
//   restartStep(s, m) (the tutorial step placed again)
//   sessionScore(s) -> the drill's score: gallery goals, gates passed, slalom time in tenths
//     (0 = not finished), penalty practice goals + saves, tutorial steps completed
//   gateCrossed(ax, ay, bx, by, cx, cy, dx, dy) -> did segment a-b cross segment c-d
//   slalomSide(i, out) -> the side (-1 above, 1 below) cone i is passed on, going out / back
//   place(p, x, y, fx, fy) / allOff(m) / giveTo(m, p): the placing helpers (Moments uses them too)
//
// Session fields read by the HUD (src/training/screens.js): kind, step, phase (PH), pt (time
// in the phase), t (the drill clock: seconds since the start; slalom: since the start line),
// left (gallery / gates: seconds left), score, misses (slalom), stepOk (tutorial: 1 per step
// completed), dist (tutorial SPRINT progress, px), saves / kicks (penalty practice), marks
// (the ground marks Scene draws), done.

import { FIELD, KEEPER, DT } from '../config.js';
import { ST, EV, PSTAT, PSTAT_N } from '../sim/defs.js';
import { resetPlayer, resetBall, takeBall, setOff, drillLive } from '../sim/match.js';
import { startPens } from '../sim/pens.js';
import { sin as dsin, cos as dcos } from '../sim/dmath.js';   // never Math.sin etc. (7.3)
import { MARK } from '../scene.js';
import { keyLabel } from '../keys.js';

export const DRILL = { TUTORIAL: 0, GALLERY: 1, GATES: 2, SLALOM: 3, PENS: 4 };
export const DRILL_IDS = ['tutorial', 'gallery', 'gates', 'slalom', 'pens'];
export const DRILL_NAMES = ['TUTORIAL', 'SHOOTING GALLERY', 'PASSING GATES', 'DRIBBLE SLALOM', 'PENALTY PRACTICE'];
export const DRILL_TIME = 60;          // gallery and gates: seconds
export const PEN_KICKS = 10;           // penalty practice: kicks each (yours, then the CPU's, alternating)
export const SLALOM_N = 6;             // cones
export const SLALOM_GAP = 40;          // px between cones
export const SLALOM_MISS = 2;          // seconds added per cone missed
export const SLALOM_MAX = 120;         // the slalom gives up after this (no time recorded)
export const SPRINT_DIST = 140;        // tutorial SPRINT: px to cover sprinting
export const GATE_HALF = 9;            // passing gates: half the gate's width, px

// Session phases: PLAY (live), WAIT (the tutorial's DONE! after a step), OVER (the result).
export const PH = { PLAY: 0, WAIT: 1, OVER: 2 };

export const STEP = { MOVE: 0, SPRINT: 1, PASS: 2, SHOOT: 3, CURL: 4, TACKLE: 5, CHIP: 6, THROUGH: 7, ONETWO: 8 };
export const STEP_NAMES = ['MOVE', 'SPRINT', 'PASS', 'SHOOT', 'CHARGE AND CURL', 'TACKLE', 'CHIP', 'THROUGH-BALL', 'ONE-TWO'];
export const N_STEPS = STEP_NAMES.length;

// The prompts: [keyboard, pad, touch] x [line 1, line 2]. The keyboard's name player 1's keys
// (src/keys.js bindings; by default WASD move, SPACE pass / switch, J shoot (hold to charge),
// K sprint / tackle, L skill) and are built by buildPrompts(); pad stick or d-pad move, A pass,
// B shoot, RT sprint, X the chip (defending: the slide tackle), Y the through-ball, RB skill (the
// one-two), LB switch
// (src/input.js); touch (src/touch.js) the stick under the left thumb
// and the PASS, SHOOT, SPRINT and SKILL buttons.
const STEP_TEXT = [
  [['MOVE TO THE MARKED SPOT', ''], ['MOVE TO THE MARKED SPOT', 'STICK OR D-PAD - MOVE'], ['MOVE TO THE MARKED SPOT', 'LEFT THUMB ON THE STICK - MOVE']],
  [['SPRINT: HOLD IT WHILE YOU RUN', ''], ['SPRINT: HOLD IT WHILE YOU RUN', 'HOLD RT - SPRINT'], ['SPRINT: HOLD IT WHILE YOU RUN', 'HOLD SPRINT AND MOVE']],
  [['PASS TO YOUR TEAM-MATE', ''], ['PASS TO YOUR TEAM-MATE', 'AIM WITH THE STICK - PRESS A'], ['PASS TO YOUR TEAM-MATE', 'AIM WITH THE STICK - TAP PASS']],
  [['SCORE PAST THE KEEPER', ''], ['SCORE PAST THE KEEPER', 'PRESS B - SHOOT'], ['SCORE PAST THE KEEPER', 'TAP SHOOT']],
  [['SCORE WITH A CHARGED SHOT: IT CURLS', ''], ['SCORE WITH A CHARGED SHOT: IT CURLS', 'HOLD B, RELEASE PAST A THIRD OF THE BAR'],
    ['SCORE WITH A CHARGED SHOT: IT CURLS', 'HOLD SHOOT, RELEASE PAST A THIRD']],
  [['TACKLE HIM: WIN THE BALL', ''], ['TACKLE HIM: WIN THE BALL', 'X NEAR HIM - SLIDE TACKLE'], ['TACKLE HIM: WIN THE BALL', 'SPRINT NEAR HIM - SLIDE TACKLE']],
  [['CHIP IT OVER THE KEEPER', ''], ['CHIP IT OVER THE KEEPER', 'HOLD X, THEN LET GO'], ['CHIP IT OVER THE KEEPER', 'HOLD SKILL AND SHOOT, RELEASE SHOOT']],
  [['THROUGH-BALL INTO YOUR MATE\'S RUN', ''], ['THROUGH-BALL INTO YOUR MATE\'S RUN', 'AIM AT HIM - PRESS Y'], ['THROUGH-BALL INTO YOUR MATE\'S RUN', 'HOLD SKILL - TAP PASS']],
  [['ONE-TWO: PASS, RUN, GET IT BACK', ''], ['ONE-TWO: PASS, RUN, GET IT BACK', 'TAP RB - KEEP RUNNING'], ['ONE-TWO: PASS, RUN, GET IT BACK', 'TAP SKILL - KEEP RUNNING']],
];
const DRILL_TEXT = [
  [['', ''], ['', ''], ['', '']],
  [['SCORE AS MANY AS YOU CAN', ''], ['SCORE AS MANY AS YOU CAN', 'B - SHOOT (HOLD TO CHARGE)'], ['SCORE AS MANY AS YOU CAN', 'SHOOT (HOLD TO CHARGE)']],
  [['PASS THROUGH THE GATE TO YOUR MATE', ''], ['PASS THROUGH THE GATE TO YOUR MATE', 'MOVE TO LINE IT UP - A PASS'],
    ['PASS THROUGH THE GATE TO YOUR MATE', 'MOVE TO LINE IT UP - TAP PASS']],
  [['WEAVE THROUGH THE CONES AND BACK', 'PASS EACH CONE ON ITS DOTS - MISS +2 S'], ['WEAVE THROUGH THE CONES AND BACK', 'PASS EACH CONE ON ITS DOTS - MISS +2 S'],
    ['WEAVE THROUGH THE CONES AND BACK', 'PASS EACH CONE ON ITS DOTS - MISS +2 S']],
  [['10 KICKS EACH: SCORE, THEN SAVE', ''], ['10 KICKS EACH: SCORE, THEN SAVE', ''], ['10 KICKS EACH: SCORE, THEN SAVE', '']],
];
// The keyboard prompts' second lines from player 1's keys now (src/keys.js keyLabel). Strings
// built here, once per session (beginSession); the HUD only reads them.
export function buildPrompts() {
  const mv = keyLabel(0, 'move'), pass = keyLabel(0, 'pass'), shoot = keyLabel(0, 'shoot');
  const sprint = keyLabel(0, 'sprint'), skill = keyLabel(0, 'skill');
  const step = [
    mv + ' - MOVE',
    'HOLD ' + sprint + ' - SPRINT',
    'AIM WITH ' + mv + ' - TAP ' + pass,
    'TAP ' + shoot + ' - SHOOT',
    'HOLD ' + shoot + ', RELEASE PAST A THIRD OF THE BAR',
    sprint + ' NEAR HIM - SLIDE TACKLE',
    'HOLD ' + skill + ' AND ' + shoot + ', RELEASE ' + shoot,
    'HOLD ' + skill + ' - TAP ' + pass,
    'TAP ' + skill + ' - KEEP RUNNING',
  ];
  for (let i = 0; i < step.length; i++) STEP_TEXT[i][0][1] = step[i];
  DRILL_TEXT[1][0][1] = shoot + ' - SHOOT (HOLD TO CHARGE)';
  DRILL_TEXT[2][0][1] = 'MOVE TO LINE IT UP - ' + pass + ' PASS';
}
buildPrompts();

// pad: false / 0 the keyboard, true / 1 a pad, 2 touch.
export function stepPrompt(step, pad) { return STEP_TEXT[step][pad === 2 ? 2 : pad ? 1 : 0]; }
export function drillPrompt(kind, pad) { return DRILL_TEXT[kind][pad === 2 ? 2 : pad ? 1 : 0]; }

// The match for a drill: the engine's 1p against a NORMAL CPU (its keeper is the only CPU player
// in the gallery; a full shoot-out side in penalty practice), feel on, no auto-switch.
export function drillOpts(kind) {
  return {
    mode: '1p', difficulty: 'normal', feel: true,
    pens: kind === DRILL.PENS,
    drill: { kind: DRILL_IDS[kind], hold: [false, false], kicks: kind === DRILL.PENS ? PEN_KICKS : 0 },
  };
}

const D = 0.5;
const MAX_MARKS = 24;
const CX = FIELD.cx, CY = FIELD.cy, X0 = FIELD.x0, X1 = FIELD.x1, Y0 = FIELD.y0, Y1 = FIELD.y1;
const GK_X = X1 - KEEPER.lineMin;
// the slalom: start line, cones at SL_X + (i + 1) * SLALOM_GAP, the turn spot after the last
const SL_X = X0 + 70, SL_TURN = SL_X + (SLALOM_N + 1) * SLALOM_GAP;

export function createSession() {
  const s = {
    kind: 0, step: 0, phase: PH.PLAY, done: false,
    t: D, pt: D, left: D, wait: D, dist: D,
    score: 0, misses: 0, saves: 0, kicks: 0,
    started: false,                     // slalom: past the start line (the clock runs)
    cone: 0, out: true,                 // slalom: the next cone, going out / coming back
    coneHit: new Int8Array(SLALOM_N * 2),   // slalom: per cone and leg, 1 passed / -1 missed / 0 not yet
    stepOk: new Uint8Array(N_STEPS),    // tutorial: 1 per step completed
    // what the step / drill has seen (counts at its start, the pass in flight, the one-two)
    okN: 0, tackN: 0, goalN: 0, shotN: 0, passSeq: 0, curl: false, through: false, crossed: false,
    shot: false, ggFrom: null,
    gate: new Float64Array(4),          // passing gates: the gate's ends (x0, y0, x1, y1)
    spot: new Float64Array(2),          // tutorial MOVE: the target spot
    marks: { n: 0, x: new Float32Array(MAX_MARKS), y: new Float32Array(MAX_MARKS), k: new Uint8Array(MAX_MARKS) },
  };
  s.t = 0; s.pt = 0; s.left = 0; s.wait = 0; s.dist = 0;
  return s;
}

// ---- helpers ---------------------------------------------------------------------------------
function teamOk(m, k) {       // team 0's total of pstat k
  let n = 0;
  for (let i = 0; i < 5; i++) n += m.pstat[i * PSTAT_N + k];
  return n;
}

export function place(p, x, y, fx, fy) {
  setOff(p, false);
  resetPlayer(p, x, y);
  p.fx = fx; p.fy = fy;
}

export function allOff(m) { for (let i = 0; i < 10; i++) setOff(m.players[i], true); }

// The ball at p's feet, his.
export function giveTo(m, p) {
  resetBall(m.ball, p.x + p.fx * 4, p.y + p.fy * 4);
  takeBall(m, p);
}

function mark(s, x, y, k) {
  const mk = s.marks;
  if (mk.n >= MAX_MARKS) return;
  mk.x[mk.n] = x; mk.y[mk.n] = y; mk.k[mk.n] = k; mk.n++;
}

// Does segment a-b cross segment c-d (touching counts)?
export function gateCrossed(ax, ay, bx, by, cx, cy, dx, dy) {
  const d1 = (dx - cx) * (ay - cy) - (dy - cy) * (ax - cx);
  const d2 = (dx - cx) * (by - cy) - (dy - cy) * (bx - cx);
  const d3 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  const d4 = (bx - ax) * (dy - ay) - (by - ay) * (dx - ax);
  return (d1 <= 0 && d2 >= 0 || d1 >= 0 && d2 <= 0) && (d3 <= 0 && d4 >= 0 || d3 >= 0 && d4 <= 0) &&
    !(d1 === 0 && d2 === 0);
}

// Slalom: the side cone i is passed on: going out the first above (-1), then alternating;
// coming back each on the other side.
export function slalomSide(i, out) {
  const s = (i & 1) === 0 ? -1 : 1;
  return out ? s : -s;
}
export function slalomConeX(i) { return SL_X + (i + 1) * SLALOM_GAP; }
export const SLALOM_START = SL_X, SLALOM_TURN = SL_TURN;

// ---- the drills --------------------------------------------------------------------------------
export function beginSession(s, m, kind) {
  buildPrompts();                      // the keys in use now (a session start, never per tick)
  s.kind = kind; s.step = 0; s.phase = PH.PLAY; s.done = false;
  s.t = 0; s.pt = 0; s.left = kind === DRILL.GALLERY || kind === DRILL.GATES ? DRILL_TIME : 0;
  s.wait = 0; s.dist = 0; s.score = 0; s.misses = 0; s.saves = 0; s.kicks = 0;
  s.started = false; s.cone = 0; s.out = true; s.coneHit.fill(0); s.stepOk.fill(0);
  s.marks.n = 0; s.ggFrom = null;
  if (kind === DRILL.PENS) { startPens(m); return; }
  if (kind === DRILL.TUTORIAL) { setStep(s, m, 0); return; }
  allOff(m);
  const t0 = m.teams[0], hp = t0.players[3];
  if (kind === DRILL.GALLERY) {
    place(m.teams[1].players[0], GK_X, CY, -1, 0);
    gallerySpot(s, m);
  } else if (kind === DRILL.GATES) {
    m.drill.hold[0] = true;
    place(hp, CX - 50, CY + 10, 1, 0);
    place(t0.players[4], CX + 40, CY - 20, -1, 0);
    giveTo(m, hp);
    drillLive(m);
    newGate(s, m);
  } else {
    place(hp, SL_X - 14, CY, 1, 0);
    giveTo(m, hp);
    drillLive(m);
    slalomMarks(s);
  }
  mark0(s, m);
}

// Counts at a (re)start: what the step / drill looks for is a change from these.
function mark0(s, m) {
  s.okN = teamOk(m, PSTAT.PASS_OK); s.tackN = teamOk(m, PSTAT.TACKLES);
  s.goalN = m.glog.n; s.shotN = m.shots[0]; s.passSeq = m.passSeq;
  s.curl = false; s.through = false; s.crossed = false; s.shot = false; s.wait = 0;
}

// Shooting gallery: the human's forward with the ball at a random spot in front of goal.
function gallerySpot(s, m) {
  const rng = m.rng, hp = m.teams[0].players[3];
  const x = X1 - 50 - rng.next() * 80, y = CY - 55 + rng.next() * 110;
  const dx = X1 - x, dy = CY - y, d = Math.sqrt(dx * dx + dy * dy) || 1;
  place(hp, x, y, dx / d, dy / d);
  giveTo(m, hp);
  place(m.teams[1].players[0], GK_X, CY, -1, 0);    // the keeper back on his line
  drillLive(m);
  mark0(s, m);
}

// Passing gates: a new gate between the carrier (the human's player) and the mate, off the
// line between them so the passer has to move to line it up. The mate is moved when the two are
// too close or too far apart.
function newGate(s, m) {
  const t0 = m.teams[0], rng = m.rng;
  const c = t0.players[t0.selected], q = t0.players[t0.selected === 3 ? 4 : 3];
  let dx = q.x - c.x, dy = q.y - c.y, d = Math.sqrt(dx * dx + dy * dy);
  if (d < 70 || d > 135) {
    for (let k = 0; k < 12; k++) {
      const a = rng.next() * 6.283, r = 90 + rng.next() * 30;
      const x = c.x + dcos(a) * r, y = c.y + dsin(a) * r;
      if (x < X0 + 30 || x > X1 - 30 || y < Y0 + 30 || y > Y1 - 30) continue;
      resetPlayer(q, x, y);
      break;
    }
    dx = q.x - c.x; dy = q.y - c.y; d = Math.sqrt(dx * dx + dy * dy) || 1;
  }
  const ux = dx / d, uy = dy / d, px = -uy, py = ux;
  const tt = 0.45 + rng.next() * 0.1, off = (rng.next() < 0.5 ? -1 : 1) * (12 + rng.next() * 10);
  const gx = c.x + dx * tt + px * off, gy = c.y + dy * tt + py * off;
  // the gate lies across the pass (perpendicular to the line between them)
  const g = s.gate;
  g[0] = gx - px * GATE_HALF; g[1] = gy - py * GATE_HALF;
  g[2] = gx + px * GATE_HALF; g[3] = gy + py * GATE_HALF;
  s.crossed = false;
  gateMarks(s);
}

function gateMarks(s) {
  const g = s.gate, mk = s.marks;
  mk.n = 0;
  mark(s, g[0], g[1], MARK.CONE); mark(s, g[2], g[3], MARK.CONE);
  for (let i = 1; i < 6; i++) mark(s, g[0] + (g[2] - g[0]) * i / 6, g[1] + (g[3] - g[1]) * i / 6, MARK.DOT);
}

function slalomMarks(s) {
  const mk = s.marks;
  mk.n = 0;
  mark(s, SL_X, CY - 26, MARK.CONE_ON); mark(s, SL_X, CY + 26, MARK.CONE_ON);
  for (let i = 0; i < SLALOM_N; i++) {
    const leg = s.out ? 0 : 1, h = s.coneHit[i * 2 + leg] !== 0 ? s.coneHit[i * 2 + leg] : s.coneHit[i * 2];
    const next = i === s.cone && s.cone < SLALOM_N;
    mark(s, slalomConeX(i), CY, next ? MARK.CONE_ON : h < 0 ? MARK.CONE_OFF : MARK.CONE);
    // the side to pass the next cone on: a trail of dots
    if (next) for (let k = 0; k < 3; k++) mark(s, slalomConeX(i) - 7 + k * 6, CY + slalomSide(i, s.out) * 13 - 1, MARK.SIDE);
  }
  mark(s, SL_TURN, CY, MARK.SPOT);
}

function over(s, m) {
  s.phase = PH.OVER; s.pt = 0; s.done = true;
  // freeze: nobody plays on (a drill's DEAD ball waits for us, and we never restart it)
  if (m.state !== ST.FULLTIME) { m.state = ST.DEAD; m.stateT = 0; }
  const b = m.ball;
  if (b.owner !== null) { b.owner.holding = false; b.owner = null; }
  emitFull(m);
}

function emitFull(m) {
  const e = m.ev;
  if (e.n >= e.type.length) return;
  e.type[e.n] = EV.FULL; e.a[e.n] = 0; e.x[e.n] = 0; e.y[e.n] = 0; e.n++;
}

export function tickSession(s, m) {
  s.pt += DT;
  if (s.phase === PH.OVER) return;
  switch (s.kind) {
    case DRILL.TUTORIAL: tutorialTick(s, m); break;
    case DRILL.GALLERY: galleryTick(s, m); break;
    case DRILL.GATES: gatesTick(s, m); break;
    case DRILL.SLALOM: slalomTick(s, m); break;
    default: pensTick(s, m); break;
  }
}

function clockDown(s, m) {
  s.t += DT;
  s.left = DRILL_TIME - s.t;
  if (s.left <= 1e-6) { s.left = 0; over(s, m); return true; }      // (60 s of DT adds up to a hair under 60)
  return false;
}

function galleryTick(s, m) {
  if (clockDown(s, m)) return;
  s.score = m.score[0];
  const b = m.ball, o = b.owner;
  if (m.shots[0] !== s.shotN) { s.shotN = m.shots[0]; s.shot = true; s.wait = 0; }
  if (m.state === ST.GOAL) { if (m.stateT >= 0.9) gallerySpot(s, m); return; }
  if (m.state === ST.DEAD) { if (m.stateT >= 0.4) gallerySpot(s, m); return; }
  if (o !== null && o.team.idx === 1) { s.wait += DT; if (s.wait >= 0.6) gallerySpot(s, m); return; }
  if (o === null) { s.wait += DT; if (s.wait >= (s.shot ? 2.2 : 3)) gallerySpot(s, m); return; }
  s.wait = 0;
}

function gatesTick(s, m) {
  if (clockDown(s, m)) return;
  const b = m.ball, t0 = m.teams[0];
  if (m.passSeq !== s.passSeq) { s.passSeq = m.passSeq; s.crossed = false; }
  // a pass in flight (a team-0 player played it, nobody has it yet) through the gate
  if (b.owner === null && m.passFrom !== null && !s.crossed) {
    const g = s.gate;
    if (gateCrossed(b.px, b.py, b.x, b.y, g[0], g[1], g[2], g[3])) s.crossed = true;
  }
  const ok = teamOk(m, PSTAT.PASS_OK);
  if (ok !== s.okN) {
    s.okN = ok;
    if (s.crossed) s.score++;
    newGate(s, m);
    return;
  }
  if (m.state === ST.DEAD) {
    if (m.stateT >= 0.4) { const hp = t0.players[t0.selected]; resetPlayer(hp, hp.x, hp.y); giveTo(m, hp); drillLive(m); newGate(s, m); mark0(s, m); }
    return;
  }
  // a loose ball nobody will reach: back to the human's player
  if (b.owner === null && b.vx * b.vx + b.vy * b.vy < 64) {
    s.wait += DT;
    if (s.wait >= 2.5) { const hp = t0.players[t0.selected]; giveTo(m, hp); drillLive(m); newGate(s, m); mark0(s, m); }
  } else s.wait = 0;
}

function slalomTick(s, m) {
  const t0 = m.teams[0], p = t0.players[3], b = m.ball;
  if (!s.started) {
    if (p.x > SL_X) { s.started = true; s.t = 0; slalomMarks(s); }
  } else {
    s.t += DT;
    if (s.t >= SLALOM_MAX) { s.score = 0; over(s, m); return; }
  }
  if (s.started) {
    if (s.out) {
      while (s.cone < SLALOM_N && p.x >= slalomConeX(s.cone)) slalomPass(s, p);
      if (s.cone >= SLALOM_N && p.x >= SL_TURN) { s.out = false; s.cone = SLALOM_N - 1; slalomMarks(s); }
    } else {
      while (s.cone >= 0 && p.x <= slalomConeX(s.cone)) slalomPass(s, p);
      if (s.cone < 0 && p.x <= SL_X && b.owner === p) {
        s.score = Math.round((s.t + s.misses * SLALOM_MISS) * 10);
        over(s, m);
        return;
      }
    }
  }
  // the ball got away from him: back at his feet after a while
  if (b.owner !== p) {
    s.wait += DT;
    if (s.wait >= 4 || m.state === ST.DEAD) { giveTo(m, p); drillLive(m); s.wait = 0; }
  } else s.wait = 0;
}

function slalomPass(s, p) {
  const i = s.cone, need = slalomSide(i, s.out);
  const side = p.y < FIELD.cy ? -1 : p.y > FIELD.cy ? 1 : 0;
  const hit = side === need;
  s.coneHit[i * 2 + (s.out ? 0 : 1)] = hit ? 1 : -1;
  if (!hit) s.misses++;
  if (s.out) s.cone++; else s.cone--;
  slalomMarks(s);
}

function pensTick(s, m) {
  const ev = m.ev, pk = m.pk;
  for (let i = 0; i < ev.n; i++) {
    if (ev.type[i] !== EV.PEN) continue;
    s.kicks++;
    if (ev.x[i] === 1 && ev.a[i] === 0 && pk !== null && pk.saved) s.saves++;
  }
  s.score = m.pensScore[0] + s.saves;
  if (m.state === ST.FULLTIME) { s.phase = PH.OVER; s.pt = 0; s.done = true; }
}

// ---- the tutorial --------------------------------------------------------------------------------
export function restartStep(s, m) { setStep(s, m, s.step); }

export function skipStep(s, m) {
  if (s.kind !== DRILL.TUTORIAL || s.phase === PH.OVER) return;
  nextStep(s, m);
}

function nextStep(s, m) {
  if (s.step + 1 >= N_STEPS) {
    s.score = 0;
    for (let i = 0; i < N_STEPS; i++) s.score += s.stepOk[i];
    over(s, m);
    return;
  }
  setStep(s, m, s.step + 1);
}

function setStep(s, m, i) {
  s.step = i; s.phase = PH.PLAY; s.pt = 0; s.t = 0; s.dist = 0; s.ggFrom = null;
  s.marks.n = 0;
  if (m.glog.n > 48) m.glog.n = 0;      // the goal log is 64 long; the tutorial never reads old goals
  allOff(m);
  const t0 = m.teams[0], t1 = m.teams[1], hp = t0.players[3], mate = t0.players[4];
  const k = t1.players[0], cpu = t1.players[3];
  m.drill.hold[0] = false; m.drill.hold[1] = false;
  t0.selected = 3;
  switch (i) {
    case STEP.MOVE:
      place(hp, CX - 50, CY + 10, 1, 0);
      giveTo(m, hp);
      s.spot[0] = CX + 30; s.spot[1] = CY - 30;
      mark(s, s.spot[0], s.spot[1], MARK.SPOT);
      break;
    case STEP.SPRINT:
      place(hp, CX - 120, CY, 1, 0);
      giveTo(m, hp);
      break;
    case STEP.PASS:
      m.drill.hold[0] = true;
      place(hp, CX - 40, CY + 20, 1, 0);
      place(mate, CX + 40, CY - 20, -1, 0);
      giveTo(m, hp);
      break;
    case STEP.SHOOT:
      m.drill.hold[1] = true;
      place(hp, X1 - 80, CY + 8, 1, 0);
      place(k, GK_X, CY, -1, 0);
      giveTo(m, hp);
      break;
    case STEP.CURL:
      m.drill.hold[1] = true;
      place(hp, X1 - 62, CY + 58, 0.73, -0.68);
      place(k, GK_X, CY, -1, 0);
      giveTo(m, hp);
      break;
    case STEP.TACKLE:
      place(hp, CX - 60, CY, 1, 0);
      place(cpu, CX + 30, CY, -1, 0);
      giveTo(m, cpu);
      break;
    case STEP.CHIP:
      m.drill.hold[1] = true;
      place(hp, X1 - 100, CY, 1, 0);
      place(k, X1 - 30, CY, -1, 0);
      giveTo(m, hp);
      break;
    case STEP.THROUGH:
      place(hp, CX - 50, CY + 30, 1, 0);
      place(mate, CX - 10, CY - 30, 1, 0);
      giveTo(m, hp);
      break;
    default:   // ONE-TWO
      m.drill.hold[0] = true;
      place(hp, CX - 50, CY, 1, 0);
      place(mate, CX + 10, CY - 30, -1, 0);
      giveTo(m, hp);
      break;
  }
  t0.selected = 3;
  drillLive(m);
  mark0(s, m);
}

function stepDone(s, m) {
  s.stepOk[s.step] = 1;
  s.phase = PH.WAIT; s.pt = 0;
}

const WAIT_TIME = 1.6;      // the DONE! after a step

function tutorialTick(s, m) {
  if (s.phase === PH.WAIT) {
    if (s.pt >= WAIT_TIME) nextStep(s, m);
    return;
  }
  s.t += DT;
  const t0 = m.teams[0], hp = t0.players[t0.selected], b = m.ball, o = b.owner;
  const st = s.step;
  // what happened this tick
  const goal = m.glog.n !== s.goalN;
  if (m.shots[0] !== s.shotN) { s.shotN = m.shots[0]; s.shot = true; s.wait = 0; s.curl = b.spin !== 0; }
  if (m.passSeq !== s.passSeq) {
    s.passSeq = m.passSeq;
    s.through = m.passFrom !== null && m.passFrom.team === t0 && m.passFrom.cmd.through === true;
  }
  const ok = teamOk(m, PSTAT.PASS_OK);
  const received = ok !== s.okN;
  if (received) s.okN = ok;

  switch (st) {
    case STEP.MOVE: {
      const dx = hp.x - s.spot[0], dy = hp.y - s.spot[1];
      if (dx * dx + dy * dy < 49) { stepDone(s, m); return; }
      break;
    }
    case STEP.SPRINT: {
      const sp = Math.sqrt(hp.vx * hp.vx + hp.vy * hp.vy);
      if (hp.cmd.sprint && sp > 20) s.dist += sp * DT;
      if (s.dist >= SPRINT_DIST) { s.dist = SPRINT_DIST; stepDone(s, m); return; }
      break;
    }
    case STEP.PASS:
      if (received) { stepDone(s, m); return; }
      break;
    case STEP.SHOOT:
      if (goal && m.glog.team[m.glog.n - 1] === 0) { stepDone(s, m); return; }
      break;
    case STEP.CURL:
      if (goal && m.glog.team[m.glog.n - 1] === 0 && s.curl) { stepDone(s, m); return; }
      break;
    case STEP.TACKLE:     // a tackle that wins it (it may run loose), or the ball his
      if (o !== null && o.team === t0 || teamOk(m, PSTAT.TACKLES) !== s.tackN) { stepDone(s, m); return; }
      break;
    case STEP.CHIP:
      if (goal && m.glog.team[m.glog.n - 1] === 0 && m.glog.chip[m.glog.n - 1] === 1) { stepDone(s, m); return; }
      break;
    case STEP.THROUGH:
      if (received && s.through) { stepDone(s, m); return; }
      if (received) s.through = false;
      break;
    default: {   // ONE-TWO
      const gg = t0.giveGo;
      if (gg.on && gg.back) s.ggFrom = gg.from;
      if (s.ggFrom !== null && o === s.ggFrom) { stepDone(s, m); return; }
      if (o !== null && !gg.on && o !== s.ggFrom) s.ggFrom = null;
      break;
    }
  }
  if (goal) s.goalN = m.glog.n;
  // no luck this time: the step is placed again
  if (m.state === ST.GOAL) { if (m.stateT >= 1.2) setStep(s, m, st); return; }
  if (m.state === ST.DEAD) { if (m.stateT >= 0.6) setStep(s, m, st); return; }
  if (st === STEP.SHOOT || st === STEP.CURL || st === STEP.CHIP) {
    if (o !== null && o.team !== t0) { s.wait += DT; if (s.wait >= 0.8) setStep(s, m, st); return; }
    if (o === null && s.shot) { s.wait += DT; if (s.wait >= 2.5) setStep(s, m, st); return; }
  } else if (st === STEP.TACKLE) {
    if (s.t >= 15) { setStep(s, m, st); return; }
  } else if (st >= STEP.PASS) {
    if (o === null && b.vx * b.vx + b.vy * b.vy < 64) { s.wait += DT; if (s.wait >= 3) setStep(s, m, st); return; }
  }
  if (o !== null && o.team === t0) s.wait = 0;
}

export function sessionScore(s) { return s.score; }
