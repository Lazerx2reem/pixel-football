// Match simulation: players, ball physics, possession, rules and game states.
// Pure logic - no DOM, no rendering, no audio - so it can run headless in Node.
// stepMatch() advances exactly one fixed tick (config.DT) and allocates nothing.

import {
  DT, FIELD, WALL_PAD, BOARD_H, GOAL, MATCH, PLAYER, KEEPER, BALL, KICK, AI, FORMATION,
  WORLD_W, WORLD_H, TEAM_INFO, PROFILE_KEYS, PEN, FEEL, FOUL, AREA_R, STAMINA, TACTIC, SUBS, CELEBRATE,
  TEAMAI, QUICK,
} from '../config.js';
import { Rng } from './rng.js';
import { sin as dsin, cos as dcos, sinCosAt } from './dmath.js';   // never Math.sin etc. (7.3)
import { ST, PS, EV, ACT, FRAME, PSTAT, PSTAT_N, ownGoalX, oppGoalX, inOwnArea, emit } from './defs.js';
import { thinkTeam } from './ai.js';
import { makePens, startPens, stepPens, startPenalty, stepPenalty, penFlight, flightKeeper } from './pens.js';
import { makeFreeKick, stepFreeKick } from './freekick.js';

// V8 only gives a property an unboxed-double shape if it is born holding a non-integer.
// A field that starts as the integer 0 and later receives 0.25 changes the object's hidden
// class, and the property accesses that saw both shapes fall back to slow paths that box
// every number they read. So: fractional fields are created holding D, then zeroed.
const D = 0.5;
const IDLE_TICKS = 60;   // no input for this many ticks -> the human is not playing (ctrlTicks)

// skill / skillPressed: the SKILL button (held / went down since the last tick). Read only by
// humanCmd, for the skill moves (chip, through-ball, one-two); scripted pads leave it false.
export function makeInputSlot() {
  const s = {
    mx: D, my: D, pass: false, shoot: false, sprint: false,
    passPressed: false, shootPressed: false, sprintPressed: false,
    skill: false, skillPressed: false,
  };
  s.mx = 0; s.my = 0;
  return s;
}

function makeBall() {
  const b = {
    x: D, y: D, z: D, px: D, py: D, pz: D,
    vx: D, vy: D, vz: D, spin: D,
    owner: null, lastTouch: null, shotId: 0, inGoal: 0, out: false, roll: D,
    chip: false,   // in flight from a chip shot (set by doShoot, cleared by any touch); stats only
  };
  b.x = b.px = FIELD.cx; b.y = b.py = FIELD.cy; b.z = b.pz = 0;
  b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0; b.roll = 0;
  return b;
}

function makePlayer(team, idx) {
  const p = {
    team, idx, keeper: idx === 0, role: idx === 0 ? 0 : idx < 3 ? 1 : 2,
    gi: team.idx * 5 + idx,
    sheet: team.idx * 4 + (idx === 0 ? 3 : (idx - 1) % 3),
    // Per-player multipliers (career): pace, shot error, shot power, pass error, tackling.
    spd: D, aim: D, pow: D, pas: D, tak: D,
    // fatigue (m.stamina): the speed multiplier, 1 fresh .. STAMINA.floor; exactly 1 without it
    sta: D,
    x: D, y: D, px: D, py: D, vx: D, vy: D, fx: D, fy: D,
    state: PS.NORMAL, stateT: D, stateDur: D,
    sdx: D, sdy: D, slideV0: D, slideV1: D, slideHit: false,
    slideFoul: false,   // fouls (m.fouls): this slide has had its one foul incident (possession)
    kickCd: D, stealCd: D, kickAnim: D, charge: D, charging: false, holding: false,
    chip: false,   // the human armed this charge as a chip (SKILL); humanCmd copies it to cmd.chip
    lastShotRolled: -1,
    // drills (m.drill, src/training/): not in this drill - parked off the pitch, never drawn,
    // skipped by the AI, collisions, possession and every selection path (setOff). Never set
    // outside a drill.
    off: false,
    // goal celebrations (m.cele, createMatch celebrate): CEL_SLIDE while the scorer is in his
    // knee-slide and the pose after it (PS.CELEBRATE; the glide uses sdx / sdy / slideV0 and
    // stateT), else 0 (PS.CELEBRATE is the hop, as without the option). Never set without it.
    cel: 0,
    dir: 2, flip: team.side < 0, frame: 0, animT: D, jump: 0,
    // chip / through / giveGo: the skill moves, set only by humanCmd (never by the AI)
    cmd: {
      mx: D, my: D, sprint: false, shoot: false, passPressed: false, tacklePressed: false,
      divePressed: false, diveDir: D, passTo: null, hasAim: false, aimX: D, aimY: D, err: D,
      chip: false, through: false, giveGo: false,
    },
    ai: {
      decT: D, act: ACT.NONE, passTo: null, aimY: D, wantCharge: D, err: D,
      dribX: D, dribY: D, dribSprint: false, supX: D, supY: D, supT: D,
      slideCd: D, holdT: D, ix: D, iy: D, it: D, readShot: -1, readOff: D,
      // feel (ai.js jockey, vs a human carrier): jkTick = the tick he last pressed one
      // (a gap = a fresh press), jkT = time since he started jockeying or last committed,
      // comT = time to his next commit (runs faster near goal / at a still carrier), comOn =
      // time left in a commit
      jkTick: -10, jkT: D, comT: D, comOn: D,
      // keepers (ai.js keeperPlan): seconds since passTo, his planned receiver while he has the
      // ball (the HUD's arrow), was picked
      planT: D,
      // keepers (ai.js keeperThink; docs/specs/keeper-rush-chips.md): rush = 0 on his line, 1 out
      // at a breakaway, 2 charging because his human holds SKILL (RUSH KEEPER); rushT = how long
      // the breakaway has been on; lobShot = the shotId of the chip he is reading as a lob over
      // him (-1 none), lobT = time since he saw it
      rush: 0, rushT: D, lobShot: -1, lobT: D,
    },
  };
  const c = p.cmd, a = p.ai;
  p.spd = 1; p.aim = 1; p.pow = 1; p.pas = 1; p.tak = 1; p.sta = 1;
  p.x = p.y = p.px = p.py = p.vx = p.vy = p.fy = 0; p.fx = team.side;
  p.stateT = p.stateDur = p.sdx = p.sdy = p.slideV0 = p.slideV1 = 0;
  p.kickCd = p.stealCd = p.kickAnim = p.charge = p.animT = 0;
  c.mx = c.my = c.diveDir = c.aimX = c.aimY = c.err = 0;
  a.decT = a.aimY = a.wantCharge = a.err = a.dribX = a.dribY = a.supX = a.supY = a.supT = 0;
  a.slideCd = a.holdT = a.ix = a.iy = a.it = a.readOff = 0;
  a.jkT = a.comT = a.comOn = a.planT = a.rushT = a.lobT = 0;
  return p;
}

// Co-op (createMatch ctrl0b): a team's second human. Everything that is per human lives under
// the same field names in two places: P1's on the team object itself (ctrl, selected, sw*,
// skHeld, skUsed, giveGo, recv, idleTicks - as before co-op existed), P2's in this record
// (team.h2, built for every team; ctrl null = no second human). Every per-human function takes
// the record `h` (the team for P1, team.h2 for P2) and runs the same code for both, so with no
// second human the single-human paths are exactly the old ones. idleTicks is kept for
// symmetry: co-op never uses lock mode, the only reader.
function makeHuman() {
  const h = {
    ctrl: null, selected: 4, idleTicks: IDLE_TICKS,
    swf: new Float64Array(2), swTick: -10, swOwn: -1, swPassN: 0, swLost: false, swPass: false,
    skHeld: false, skUsed: true,
    giveGo: { on: false, from: null, to: null, t: D, back: false },
    recv: null, lchase: null,
  };
  h.giveGo.t = 0;
  return h;
}

// The other human's player index for human record h of `team` (-1 when there is none).
function otherSel(team, h) {
  if (h === team) return team.h2.ctrl !== null ? team.h2.selected : -1;
  return team.ctrl !== null ? team.selected : -1;
}

// The human record controlling p now (the team for P1, team.h2 for P2), or null.
export function humanOf(team, p) {   // (used by freekick.js)
  if (team.ctrl !== null && team.players[team.selected] === p) return team;
  const h2 = team.h2;
  if (h2.ctrl !== null && team.players[h2.selected] === p) return h2;
  return null;
}

function makeTeam(idx, side, skill, ctrl) {
  const team = {
    idx, side, skill, ctrl, selected: 3, players: [],
    // co-op: the second human's record (see makeHuman); ctrl2 / selected2 read and write it
    h2: makeHuman(),
    get ctrl2() { return this.h2.ctrl; },
    get selected2() { return this.h2.selected; },
    set selected2(v) { this.h2.selected = v; },
    perc: { x: D, y: D, z: D, vx: D, vy: D, vz: D },
    percDelay: D, seenShot: -1, chaser: null, cover: null, marked: null,
    // Career: lock = the only player (1..4) the human controls, or -1; call = time left on
    // the human's call for the ball. lastTouch/prevTouch = this side's claim on the ball
    // (who scored / who assisted), ended by a deliberate play of the other side.
    lock: -1, call: D, lastTouch: null, prevTouch: null,
    // Lock mode, stats only: ticks since the human's slot last had any stick/button input
    // (an integer, saturating; born idle so a pad nobody touches earns no control share).
    idleTicks: IDLE_TICKS,
    // Opt-in (createMatch autoSwitch / mateDefend). autoSwitch state: swf[0] cooldown before
    // the next automatic switch, swf[1] time to the next loose-ball check (a Float64Array, not
    // two number fields: autoSwitch runs on both this record and team.h2, and a double field
    // written through two object shapes boxes a number per write), swTick the tick it
    // last ran (a gap = a stoppage), swOwn the team that last owned the ball, swPassN the
    // m.passSeq seen, swLost / swPass pending "lost the ball" / "the CPU passed" switches.
    autoSwitch: false, mateDefend: false,
    swf: new Float64Array(2), swTick: -10, swOwn: -1, swPassN: 0, swLost: false, swPass: false,
    // Skill moves (humanCmd): skHeld = SKILL was down last tick; skUsed = PASS or SHOOT was
    // used (or the player was without the ball) while it was down, so its release is no one-two.
    // giveGo = the one-two in progress: `from` passed to `to`, who plays it straight back
    // (`back` once he has); t = time since it started. Only humanCmd ever switches it on.
    skHeld: false, skUsed: true,
    giveGo: { on: false, from: null, to: null, t: D, back: false },
    // feel (m.feel): the receiver of this side's human pass while the AI runs him onto it
    // (doPass sets it; any touch, takeBall, a stoppage, a switch or a cleared passTarget ends it)
    recv: null,
    // auto-switch's loose-ball hand-over (docs/specs/prio-2-team-ai.md 1): the player an automatic
    // switch to a loose ball handed this human, run to the ball by the AI (ai.js thinkTeam) until
    // he has it or the human steers elsewhere (humanCmd); checkChase / a stoppage / a switch end it
    lchase: null,
  };
  const pc = team.perc;
  pc.x = FIELD.cx; pc.y = FIELD.cy; pc.z = pc.vx = pc.vy = pc.vz = 0; team.percDelay = 0;
  team.call = 0; team.giveGo.t = 0;
  for (let i = 0; i < 5; i++) team.players.push(makePlayer(team, i));
  return team;
}

// opts: { mode: '1p'|'2p'|'demo'|'career', difficulty, seed, halfSeconds?, ctrl0?, ctrl1?,
//         skills?, profiles?, players?, lock?, info?, names? }
// `skills` ([name, name]) overrides the per-team AI profile (used by headless tests).
// Career options (any mode, all optional except `profiles` in mode 'career'):
//   profiles [skill0, skill1]  per-team skill objects (keys: PROFILE_KEYS); beat skills/difficulty
//   players  [[e x5], [e x5]]  e = { spd, aim, pow, pas, tak, sheet } copied onto the players
//   lock     [l0, l1]          1..4 = the only player that side's human controls, -1 = none
//   info     [{ name, chip }, { name, chip }] -> m.info (default TEAM_INFO)
//   names    string[10]        -> m.pname, indexed by player gi (default null)
// Opt-in options (any mode; off by default, and with them off nothing changes):
//   autoSwitch [b0, b1]  automatic player switching for that side's human (no effect without
//                        ctrl, or in lock mode): see autoSwitch() below
//   mateDefend [b0, b1]  the human side's AI mates help defend: while the opposition has the
//                        ball and the human is not on it, the cover man presses the carrier
//                        (with the side's aggression / slide; see ai.js thinkTeam)
//   pens       bool      a level score at full time goes to a penalty shoot-out (ST.PENS,
//                        src/sim/pens.js) after PEN.startDelay; m.pensDue / pensDone /
//                        pensScore / pk follow it, and matchOver(m) says when it is all over.
//                        The score, goal log, shots, saves and pstat are never changed by it.
//   weather    object    the conditions (src/weather.js conditions()), or null: its grip, speed
//                        and windX / windY become m.grip (ball friction on the ground, in
//                        updateBall and the AI's roll model), m.speed (player speed) and
//                        m.windX / m.windY (acceleration on the ball in the air). Without it
//                        they are exactly 1, 1, 0, 0, and every multiply / add by them is exact.
//   feel       bool      space on the ball and passing (docs/specs/feel-1-space-and-passing.md,
//                        config FEEL): the CPU jockeys a human carrier and commits to tackles
//                        now and then (ai.js pressCarrier); a human's passes are faster and pick
//                        an open receiver (doPass); the receiver runs onto a human's pass
//                        (team.recv); auto-switch is calmer. Only around a human: CPU v CPU play
//                        never reads it. m.feel.
//   ctrl0b     slot      co-op (docs/specs/phase3-2-coop.md): a second human on team 0 (needs
//                        ctrl0, a different slot; never with lock mode or in mode 'demo').
//                        team.h2.ctrl (team.ctrl2); he plays team.h2.selected (team.selected2),
//                        never the same player as team.selected and never the keeper. Absent
//                        or null: every path is exactly as without it.
//   drill      object    training (src/training/, docs/specs/phase3-3-training.md): { kind,
//                        hold: [bool, bool], kicks } -> m.drill (absent: null, and every path is
//                        exactly as without it). The drill clock replaces the match clock: in a
//                        drill m.time never runs down (no halves, no full time from the clock),
//                        and a GOAL or DEAD ball waits for the drill logic (drillLive) instead of
//                        a kick-off / restart. hold[t]: team t's AI players stand still (a
//                        keeper too) unless on the ball or running onto a human's pass. kicks: a
//                        shoot-out (penalty practice) is kicks each, then over (no sudden death).
//                        Players not in the drill are p.off (setOff).
//   cage       bool      the indoor cage (docs/specs/phase6-4-cage.md): the ball rebounds off the
//                        touchline and end walls at any height (BALL.wallRest; z and vz are
//                        kept, so a lofted ball drops back into play), and a ball over the bar
//                        rebounds off the net above the goal (BALL.cageNetRest) instead of going
//                        out: no throw-ins, corners or goal kicks (never ballOut, EV.OUT or a
//                        DEAD ball). Players are clamped inside the lines as on grass. m.cage.
//   fouls      bool      fouls, free kicks and penalties (docs/specs/phase6-5-fouls.md, config
//                        FOUL): a challenge on the ball carrier may be a foul (possession:
//                        foulRoll); the carrier is stunned and the ball dead (EV.FOUL, ST.DEAD
//                        with m.restart.kind 1 a free kick / 2 a penalty). A free kick is a
//                        doRestart at the spot; a penalty is the set piece ST.PENALTY at the goal
//                        the fouling side defends (pens.js startPenalty, m.pk), then PLAY with
//                        the ball struck. m.fouls = fouls committed per team (Uint8Array(2));
//                        absent or false: null, and every path is exactly as without it.
//   start      object    challenge mode (src/challenge/, docs/specs/phase6-8-challenges.md):
//                        { score: [a, b], half: 1 | 2, time } - the match kicks off at that score
//                        (m.score; the goal log stays empty: those goals have no scorer, minute
//                        or replay), in that half (2: sides swapped and the kick-off team as at
//                        half time), with `time` seconds (0 < time <= the half's length) left on
//                        the half's clock (m.time; m.halfSeconds is unchanged, so a goal's minute
//                        reads right). Absent: every path is exactly as without it.
//   stamina    bool      fatigue (docs/specs/phase6-6a-fatigue-tactics.md, config STAMINA): each
//                        player's p.sta drains while he sprints or runs and recovers while he walks
//                        or stands (tire, in PLAY only), half time gives part of it back
//                        (halfRest); p.sta multiplies his speed (updatePlayer, and the AI's copies
//                        of that product). m.stamina. Absent or false: p.sta stays exactly 1.
//   tactics    [[d, b, a], [d, b, a]]  in-match tactics (the same spec, config TACTIC): per side
//                        the DEFENSIVE / BALANCED / ATTACKING profiles (keys: PROFILE_KEYS), built
//                        before kick-off; they replace `profiles` / `skills`. tactic [i0, i1] (0..2,
//                        default [1, 1]) picks each side's starting one. A change (setTactic for a
//                        human, cpuTactics for the CPU's side late in the match) only points
//                        team.skill at another of them. m.tactics (see makeTactics); absent: null,
//                        and every path is exactly as without it.
//   bench      [[e..], [e..]]  substitutions (docs/specs/phase6-6b-subs.md, config SUBS): per side 0..
//                        SUBS.bench bench players, e = { spd, aim, pow, pas, tak, sheet, pos, name? }
//                        (pos 0 a keeper, 1 a defender, 2 a forward; name his 'J. SURNAME', used with
//                        `names`). Up to SUBS.max subs a side, made only as play restarts after a
//                        stoppage (stoppageSubs): the human's picks queued from the pause menu
//                        (queueSub), the CPU's late ones (cpuSub). A sub copies the bench player's
//                        values into the slot's player object (no new object, no new field) and
//                        sets p.sta back to 1; m.pname (then the match's own copy) follows. People
//                        are numbered 0..9 the starters (their gi), 10 + t * SUBS.bench + j the
//                        bench; who held which slot when is logged, so the stats stay per person
//                        (benchStats). m.bench (see makeBench); absent: null, and every path is
//                        exactly as without it.
//   celebrate  bool      goal celebrations (docs/specs/phase6-7b-celebrations.md, config
//                        CELEBRATE): in ST.GOAL the scorer runs to a corner and knee-slides (or
//                        stops and hops), his team-mates run to him and hop, the conceding side
//                        walks back (celebrate() below); the goal state lasts
//                        MATCH.celebrateDelay instead of goalDelay. No rng draws, and the kick-off
//                        puts every player and the ball back as without it, so whole matches end
//                        with the same results (only the goal states are longer). m.cele (on
//                        false: nothing reads the rest). Ignored in a drill.
//   small      1 | 2     quick matches' 1V1 / 3V3 (docs/specs/phase8-1-quick-matches.md, config
//                        QUICK): the outfield players a side, on the same pitch (1V1: slots 0 and 3;
//                        3V3: 0, 1 and 3). The rest are parked for the whole match (p.off, setOff;
//                        every kick-off parks them again before anything reads them). Penalties
//                        and the shoot-out are taken by the outfielders on the pitch only (pens.js);
//                        a 1V1 outfielder's pass with no one to take it is a knock ahead
//                        (QUICK.knock), his free kick leaves him free to play it again, and the
//                        AI never passes back to its keeper there. m.small (absent, null or 0: 0,
//                        all four, and every path is exactly as without it). Refused with co-op
//                        (ctrl0b), lock mode, a bench or a drill.
//   quick      bool      one period of halfSeconds (default QUICK.seconds): no half time; level
//                        at 0:00, golden goal (m.golden: play goes on, EV.WHISTLE, QUICK.golden s
//                        on the clock, the next goal ends the match after its celebration); level
//                        again, the shoot-out (quick implies `pens`). A penalty kick in flight at
//                        0:00 is played out first, in both periods. Goal minutes run 1..90 over
//                        the period; a golden goal reads 90. m.quick. Refused with a drill or a
//                        start in the second half.
// In mode 'career' ctrl0 and ctrl1 are taken as given (normally one of them null).
export function createMatch(opts) {
  const mode = opts.mode || '1p';
  const diff = opts.difficulty || 'normal';
  const quick = !!opts.quick;
  const half = opts.halfSeconds || (quick ? QUICK.seconds : MATCH.halfSeconds);
  const small = smallOf(opts);
  if (quick && opts.drill) throw new Error('createMatch: quick has no drill');
  if (quick && opts.start && opts.start.half === 2) throw new Error('createMatch: quick has no second half');
  let s0 = 'mate', s1 = diff, c0 = opts.ctrl0 || null, c1 = null;
  if (mode === '2p') { s1 = 'mate'; c1 = opts.ctrl1 || null; }
  else if (mode === 'demo') { s0 = 'normal'; s1 = 'normal'; c0 = null; }
  else if (mode === 'career') {
    if (!opts.profiles) throw new Error('createMatch: mode career needs opts.profiles');
    c1 = opts.ctrl1 || null;
  }
  let c0b = null;
  if (opts.ctrl0b) {
    if (c0 === null) throw new Error('createMatch: ctrl0b needs ctrl0');
    if (opts.ctrl0b === c0) throw new Error('createMatch: ctrl0b must be a different slot from ctrl0');
    if (opts.lock && opts.lock[0] !== -1) throw new Error('createMatch: ctrl0b (co-op) has no lock mode');
    c0b = opts.ctrl0b;
  }
  if (opts.skills) { s0 = opts.skills[0]; s1 = opts.skills[1]; }
  let k0 = AI[s0], k1 = AI[s1];
  if (opts.profiles) { k0 = checkProfile(opts.profiles[0]); k1 = checkProfile(opts.profiles[1]); }
  const tac = opts.tactics ? makeTactics(opts.tactics, opts.tactic) : null;
  if (tac !== null) { k0 = tac.sets[0][tac.cur[0]]; k1 = tac.sets[1][tac.cur[1]]; }

  const m = {
    mode, difficulty: diff, rng: new Rng(opts.seed || 1), tick: 0,
    state: ST.KICKOFF, stateT: D, half: 1, time: D, halfSeconds: D,
    score: [0, 0], shots: [0, 0], saves: [0, 0],
    teams: [], players: [], ball: makeBall(),
    ev: { n: 0, type: new Uint8Array(32), a: new Float32Array(32), x: new Float32Array(32), y: new Float32Array(32) },
    kickoffTeam: 0, firstKick: 0, scorer: null, lastGoalTeam: -1,
    // kind (fouls): 0 out of play, 1 a free kick, 2 a penalty (stepMatch's DEAD case)
    restart: { x: D, y: D, team: 0, keeper: false, kind: 0 },
    passTarget: null, passT: D, skip: false,
    passSeq: 0,                     // targeted passes played so far (autoSwitch reads it)
    // Career presentation: team names/chips for the HUD, player names by gi (or null). With a
    // bench the match keeps its own copy (a sub writes the newcomer's name into it).
    info: opts.info || TEAM_INFO, pname: opts.names ? (opts.bench ? opts.names.slice() : opts.names) : null,
    // Statistics, written by the sim and never read by it.
    pstat: new Int16Array(10 * PSTAT_N),
    glog: {
      n: 0, team: new Uint8Array(64), scorer: new Int8Array(64), assist: new Int8Array(64),
      min: new Uint8Array(64), og: new Uint8Array(64),
      chip: new Uint8Array(64),     // 1: scored with a chip shot (never an own goal)
    },
    passFrom: null, shotBy: null,
    ctrlTicks: new Int32Array(2),   // ticks in PLAY with a human on a lock team, per team
    playTicks: 0,                   // ticks in PLAY (the denominator for ctrlTicks)
    // Shoot-out (opt-in `pens`): pensDue = level at full time, the shoot-out still to come;
    // pensDone = it was played to a finish; pensScore = its score; pk = its record (pens.js).
    pens: !!opts.pens || quick, pensDue: false, pensDone: false, pensScore: [0, 0], pk: null,
    // Quick matches (opt-in `small` / `quick`, see above): small = outfielders a side (0: all
    // four), quick = one period, golden = the golden goal is on (m.time is its clock)
    small, quick, golden: false,
    // Weather (opt-in `weather`): per-match multipliers, exactly neutral by default.
    grip: D, speed: D, windX: D, windY: D,
    feel: !!opts.feel,              // opt-in `feel` (see above)
    cage: !!opts.cage,              // opt-in `cage` (see above)
    fouls: opts.fouls ? new Uint8Array(2) : null,   // opt-in `fouls`: fouls committed per team (see above)
    fk: opts.fouls ? makeFreeKick() : null,         // opt-in `fouls`: a free kick's set-up and taker (freekick.js)
    drill: opts.drill ? makeDrill(opts.drill) : null,     // opt-in `drill` (see above)
    stamina: !!opts.stamina,        // opt-in `stamina` (see above)
    tactics: tac,                   // opt-in `tactics` (see above, makeTactics)
    bench: opts.bench ? makeBench(opts.bench, opts.names || null) : null,   // opt-in `bench` (makeBench)
    // opt-in `celebrate` (see above): on, and this goal's celebration: who = the scorer running
    // to the corner (or a keeper hopping where he is), null when nobody leads it (an own goal,
    // off, outside ST.GOAL); kind 0 knee-slide / 1 arms up; (cx, cy) the corner spot; (ix, iy)
    // the unit direction from it into the pitch (from a keeper: toward the centre spot), which
    // the mates' ring is laid round; slot[gi] = a running mate's order of setting off and place
    // in the ring (0 nearest), -1 for everyone else.
    cele: { on: !!opts.celebrate && !opts.drill, who: null, kind: 0, cx: D, cy: D, ix: D, iy: D, slot: new Int8Array(10) },
  };
  m.grip = 1; m.speed = 1; m.windX = 0; m.windY = 0;
  if (opts.weather) {
    const w = opts.weather;
    m.grip = num(w.grip, 'weather.grip'); m.speed = num(w.speed, 'weather.speed');
    m.windX = num(w.windX, 'weather.windX'); m.windY = num(w.windY, 'weather.windY');
  }
  m.stateT = 0; m.time = half; m.halfSeconds = half; m.passT = 0; m.restart.x = 0; m.restart.y = 0;
  m.cele.cx = 0; m.cele.cy = 0; m.cele.ix = 0; m.cele.iy = 0; m.cele.slot.fill(-1);
  m.teams.push(makeTeam(0, 1, k0, c0));
  m.teams.push(makeTeam(1, -1, k1, c1));
  m.teams[0].h2.ctrl = c0b;
  for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) m.players.push(m.teams[t].players[i]);
  if (opts.players) {
    for (let t = 0; t < 2; t++) {
      const row = opts.players[t];
      for (let i = 0; i < 5; i++) {
        const e = row[i], p = m.teams[t].players[i];
        p.spd = num(e.spd, 'spd'); p.aim = num(e.aim, 'aim'); p.pow = num(e.pow, 'pow');
        p.pas = num(e.pas, 'pas'); p.tak = num(e.tak, 'tak');
        if (e.sheet !== undefined) p.sheet = e.sheet | 0;
      }
    }
  }
  if (opts.lock) {
    for (let t = 0; t < 2; t++) {
      const l = opts.lock[t];
      if (l !== -1 && !(l >= 1 && l <= 4 && (l | 0) === l)) throw new Error(`createMatch: bad lock ${l}`);
      m.teams[t].lock = l;
    }
  }
  for (let t = 0; t < 2; t++) {
    m.teams[t].autoSwitch = !!(opts.autoSwitch && opts.autoSwitch[t]);
    m.teams[t].mateDefend = !!(opts.mateDefend && opts.mateDefend[t]);
    // tactics: the CPU's side is the one with no human at kick-off (fixed for the match: a human
    // who leaves later - SIM TO FULL TIME - keeps his side's tactic, never handed to cpuTactics)
    if (tac !== null) tac.cpu[t] = m.teams[t].ctrl === null && m.teams[t].h2.ctrl === null ? 1 : 0;
    // subs: the CPU makes them for a side with no human, and for a lock-mode side (a career pro:
    // his manager makes them), never taking off the human's own player (keep)
    if (m.bench !== null) {
      const tm = m.teams[t];
      m.bench.cpu[t] = (tm.ctrl === null && tm.h2.ctrl === null) || tm.lock >= 0 ? 1 : 0;
      m.bench.keep[t] = tm.lock;
    }
  }
  if (m.pens || m.fouls !== null) m.pk = makePens(m);     // (fouls: a penalty uses it too)
  // opt-in `start` (challenge mode): the score, the half and its clock at the kick-off
  let ko = 0;
  if (opts.start) {
    const st = opts.start, sc = st.score;
    if (!Array.isArray(sc) || sc.length !== 2 || !(sc[0] >= 0 && sc[0] <= 99 && (sc[0] | 0) === sc[0]) ||
      !(sc[1] >= 0 && sc[1] <= 99 && (sc[1] | 0) === sc[1])) throw new Error(`createMatch: bad start.score ${sc}`);
    if (st.half !== 1 && st.half !== 2) throw new Error(`createMatch: bad start.half ${st.half}`);
    const t = num(st.time, 'start.time');
    if (!(t > 0 && t <= half)) throw new Error(`createMatch: bad start.time ${t}`);
    m.score[0] = sc[0]; m.score[1] = sc[1];
    m.time = t;
    if (st.half === 2) {
      // as at half time (stepMatch ST.HALFTIME): ends swapped, the other side kicks off
      m.teams[0].side = -m.teams[0].side; m.teams[1].side = -m.teams[1].side;
      m.half = 2;
      ko = 1 - m.firstKick;
    }
  }
  setupKickoff(m, ko);
  return m;
}

// The match is finished: full time with no shoot-out still to come (or the shoot-out over).
export function matchOver(m) { return m.state === ST.FULLTIME && !m.pensDue; }

// ---- quick matches (opt-in createMatch `small` / `quick`; config QUICK) -----------------------
// createMatch's `small`: 0 (absent, null or 0: all four outfielders), 1 or 2; refused where it
// cannot work (co-op, lock mode, a bench, a drill).
function smallOf(o) {
  const s = o.small;
  if (s === undefined || s === null || s === 0) return 0;
  if (s !== 1 && s !== 2) throw new Error(`createMatch: bad small ${s} (1 or 2 outfielders a side)`);
  if (o.ctrl0b) throw new Error('createMatch: small has no co-op (ctrl0b)');
  if (o.lock && (o.lock[0] !== -1 || o.lock[1] !== -1)) throw new Error('createMatch: small has no lock mode');
  if (o.bench) throw new Error('createMatch: small has no bench');
  if (o.drill) throw new Error('createMatch: small has no drill');
  return s;
}

// Is slot i (0..4) on the pitch in this match? (Every slot without `small`.)
export function smallOn(m, i) { return ((QUICK.on[m.small] >> i) & 1) === 1; }

// A small match: everyone not on the pitch parked again (setupKickoff placed them all).
function parkSmall(m) {
  for (let i = 0; i < 10; i++) { const p = m.players[i]; if (!smallOn(m, p.idx)) setOff(p, true); }
}

// The minute now in a quick match (the goal log's): 1..90 over the one period, 90 in golden goal.
function quickMinute(m) {
  if (m.golden) return 90;
  const hs = m.halfSeconds;
  return Math.min(90, Math.floor((hs - m.time) / hs * 90) + 1);
}

// Level at 0:00 of a quick match's period: golden goal. Play goes on (no stoppage: the ball, the
// players, a pass in flight all carry on), with QUICK.golden s on the clock and a whistle.
function startGolden(m) {
  m.golden = true;
  m.time = QUICK.golden;
  emit(m, EV.WHISTLE, 0, 0, 0);
}

// ---- drills (opt-in createMatch `drill`; src/training/logic.js drives them) -----------------
function makeDrill(d) {
  if (typeof d.kind !== 'string' || !d.kind) throw new Error('createMatch: drill needs a kind');
  const h = d.hold;
  return {
    kind: d.kind,
    hold: [!!(h && h[0]), !!(h && h[1])],
    kicks: Number.isInteger(d.kicks) && d.kicks > 0 ? d.kicks : 0,
  };
}

// Where a player out of the drill waits: far off the pitch (and out of every AI distance test).
const OFF_X = -400, OFF_Y = -400;

// Takes p out of the drill (off: parked, never drawn, skipped by the AI, collisions, possession
// and the selection paths) or puts him back (then place him with resetPlayer).
export function setOff(p, off) {
  p.off = off;
  if (!off) return;
  resetPlayer(p, OFF_X, OFF_Y);
  p.ai.supX = OFF_X; p.ai.supY = OFF_Y;
}

// A drill's reset: live play again with nothing in flight (no pass, claim, one-two, receive
// assist), everyone on his feet, the AI's view of the ball where it is now. The caller has
// placed the ball and the players (resetBall / resetPlayer / takeBall) first.
export function drillLive(m) {
  clearPlay(m); clearClaims(m);
  m.passTarget = null; m.passT = 0;
  m.state = ST.PLAY; m.stateT = 0;
  const b = m.ball;
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t], pc = tm.perc;
    pc.x = b.x; pc.y = b.y; pc.z = b.z; pc.vx = b.vx; pc.vy = b.vy; pc.vz = b.vz;
    tm.percDelay = 0; tm.seenShot = b.shotId; tm.chaser = null; tm.cover = null;
  }
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    if (p.state === PS.CELEBRATE) { p.state = PS.NORMAL; p.stateT = 0; }
  }
}

function num(v, key) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`createMatch: bad ${key} ${v}`);
  return v;
}

function checkProfile(k) {
  for (let i = 0; i < PROFILE_KEYS.length; i++) num(k[PROFILE_KEYS[i]], PROFILE_KEYS[i]);
  return k;
}

// ---- in-match tactics (opt-in createMatch `tactics`) ------------------------------------------
// m.tactics, built once at createMatch with every field in its final type:
//   sets      [[d, b, a], [d, b, a]]  each side's three profiles (fresh arrays; the objects are the
//             caller's, never written)
//   cur       Uint8Array(2)   each side's tactic now (0 DEFENSIVE, 1 BALANCED, 2 ATTACKING)
//   cpu       Uint8Array(2)   1: the CPU's side (no human at kick-off), changed by cpuTactics
//   changes   Uint8Array(2)   changes cpuTactics has made (at most TACTIC.cpuMax)
//   rolled    Int16Array(2)   the goal total at the CPU's last DEFENSIVE roll (-1 none)
//   note      Int32Array(3)   the last change, for the HUD: [team, tactic, tick] (team -1: none)
function makeTactics(T, start) {
  const sets = [];
  for (let t = 0; t < 2; t++) {
    const s = T[t];
    if (!Array.isArray(s) || s.length !== 3) throw new Error('createMatch: tactics needs three profiles per side');
    sets.push([checkProfile(s[0]), checkProfile(s[1]), checkProfile(s[2])]);
  }
  const cur = new Uint8Array(2);
  for (let t = 0; t < 2; t++) {
    const k = start ? start[t] : 1;
    if (!(k === 0 || k === 1 || k === 2)) throw new Error(`createMatch: bad tactic ${k}`);
    cur[t] = k;
  }
  const rolled = new Int16Array(2), note = new Int32Array(3);
  rolled[0] = -1; rolled[1] = -1; note[0] = -1; note[2] = -100000;
  return { sets, cur, cpu: new Uint8Array(2), changes: new Uint8Array(2), rolled, note };
}

// Side t plays tactic k from now on (0 DEFENSIVE, 1 BALANCED, 2 ATTACKING): team.skill points at
// that prebuilt profile (nothing allocated, nothing copied) and the HUD note starts, when it is a
// change. The pause menu's choice for the human's side (main.js), cpuTactics for the CPU's.
export function setTactic(m, t, k) {
  const tac = m.tactics;
  if (tac === null || !(k === 0 || k === 1 || k === 2) || !(t === 0 || t === 1) || tac.cur[t] === k) return false;
  tac.cur[t] = k;
  m.teams[t].skill = tac.sets[t][k];
  tac.note[0] = t; tac.note[1] = k; tac.note[2] = m.tick;
  return true;
}

// The CPU's side manages the end of the match (every PLAY tick): from TACTIC.lateFrom of the match
// it goes ATTACKING while losing; from TACTIC.holdFrom, winning by exactly one, it may go DEFENSIVE
// (one m.rng roll per score). At most TACTIC.cpuMax changes. A human side is never touched.
function cpuTactics(m) {
  const tac = m.tactics, hs = m.halfSeconds;
  const played = (m.half === 1 ? 0 : 0.5) + (hs - m.time) / hs * 0.5;
  if (played < TACTIC.lateFrom) return;
  for (let t = 0; t < 2; t++) {
    if (tac.cpu[t] === 0 || tac.changes[t] >= TACTIC.cpuMax) continue;
    const d = m.score[t] - m.score[1 - t];
    if (d < 0) {
      if (tac.cur[t] !== 2 && setTactic(m, t, 2)) tac.changes[t]++;
    } else if (d === 1 && played >= TACTIC.holdFrom && tac.cur[t] !== 0) {
      const goals = m.score[0] + m.score[1];
      if (tac.rolled[t] !== goals) {
        tac.rolled[t] = goals;
        if (m.rng.next() < TACTIC.holdChance && setTactic(m, t, 0)) tac.changes[t]++;
      }
    }
  }
}

// ---- fatigue (opt-in createMatch `stamina`) -----------------------------------------------------
// One live tick of a player's stamina (after updatePlayer): see config STAMINA. (dt is always DT,
// read here: no fractional argument boxed per call.) (exported for tools/engine_test.mjs)
export function tire(p) {
  const v2 = p.vx * p.vx + p.vy * p.vy, R = STAMINA.runFrom;
  let d;
  if (p.state === PS.SLIDE || p.state === PS.DIVE || (p.cmd.sprint && v2 > R * R)) d = -STAMINA.sprint;
  else if (v2 > R * R) d = -STAMINA.run;
  else d = STAMINA.rest;
  if (d < 0 && p.keeper) d *= STAMINA.keeper;
  let s = p.sta + d * DT;
  if (s > 1) s = 1; else if (s < STAMINA.floor) s = STAMINA.floor;
  p.sta = s;
}

// Half time: every player gets back STAMINA.half of what he is missing.
function halfRest(m) {
  for (let i = 0; i < 10; i++) { const p = m.players[i]; p.sta += (1 - p.sta) * STAMINA.half; }
}

// ---- substitutions (opt-in createMatch `bench`) --------------------------------------------------
// People: 0..9 the starters (their gi), 10 + t * SUBS.bench + j side t's bench player j. Each person
// plays in one slot at most (a sub takes the slot of the man he replaces, and keeps it).
const BN = SUBS.bench;
export const NPERS = 10 + 2 * BN;
export function benchPerson(t, j) { return 10 + t * BN + j; }
export function personTeam(pi) { return pi < 10 ? (pi < 5 ? 0 : 1) : (pi - 10 < BN ? 0 : 1); }
// The name a person goes by: his 'J. SURNAME' (bench.name) or, without names, his number (NO. 1 ..
// NO. 5 the starters by slot, NO. 6 .. the bench).
export function personLabel(names, pi) {
  if (names !== null && typeof names[pi] === 'string' && names[pi].length) return names[pi];
  return 'NO. ' + (pi < 10 ? (pi % 5) + 1 : 6 + ((pi - 10) % BN));
}
// Why a sub is refused (subWhy / queueSub): 0 it is fine.
export const SUB_WHY = { OK: 0, NONE: 1, KEEPER: 2, USED: 3, LOCK: 4, BAD: 5, QUEUED: 6 };

// m.bench, built once at createMatch with every field in its final type (b = t * BN + j, a bench
// player; pi a person):
//   n          Uint8Array(2)        bench players per side
//   spd .. tak Float64Array(2 BN)   their multipliers (as `players`), sheet Int16Array, pos Uint8Array
//   name       string[NPERS] | null every person's name (the starters' from `names`)
//   label      string[NPERS]        what the SUBS panel shows for each: his name, or NO. k
//   calls      string[2 BN * NPERS] the HUD call for bench player b on for person pi: 'SUB: <IN> ON,
//              <OUT> OFF' at (b * NPERS + pi) (null for impossible pairs)
//   occ        Int8Array(10)        the person in slot gi now
//   at         Int8Array(NPERS)     the slot a person plays (or played) in; -1 never on
//   st         Uint8Array(NPERS)    0 not on (yet), 1 on the pitch, 2 subbed off
//   on, off    Int32Array(NPERS)    m.playTicks when he came on / went off (minutes played)
//   made, cpu  Uint8Array(2)        subs made; 1: the CPU makes this side's (no human, or lock mode)
//   keep       Int8Array(2)         a slot the CPU never subs (the lock-mode human's own player)
//   qn, qgi, qin                    the queue: per side up to SUBS.max picks (slot gi, person on)
//   ln, lt, lgi, lout, lin, lgoal, lmin, ltick   the log of subs made: side, slot, off, on, the goal
//              log length then (goals before it), the minute and tick
//   pst        Int16Array(NPERS * PSTAT_N)   each person's stats from spells already over
//   base       Int16Array(10 * PSTAT_N)      the slot's m.pstat when its man now came on
//   note       Int32Array(4)        the last sub, for the HUD: [team, on, off, tick] (team -1: none)
function makeBench(B, names) {
  if (!Array.isArray(B) || B.length !== 2) throw new Error('createMatch: bench needs two sides');
  for (let t = 0; t < 2; t++) {
    if (!Array.isArray(B[t]) || B[t].length > BN) throw new Error(`createMatch: bench side ${t} needs 0..${BN} players`);
  }
  // every person's name (starters from `names`, the bench from its entries), and the HUD calls
  let nm = null;
  if (names) {
    nm = [];
    for (let gi = 0; gi < 10; gi++) nm.push(typeof names[gi] === 'string' ? names[gi] : '');
    for (let t = 0; t < 2; t++) for (let j = 0; j < BN; j++) { const e = B[t][j]; nm.push(e && typeof e.name === 'string' ? e.name : ''); }
  }
  const n2 = 2 * BN, mx = 2 * SUBS.max;
  const label = [];
  for (let pi = 0; pi < NPERS; pi++) label.push(personLabel(nm, pi));
  const calls = [];
  for (let k = 0; k < n2 * NPERS; k++) calls.push(null);
  for (let t = 0; t < 2; t++) {
    const n = B[t].length;
    for (let j = 0; j < n; j++) {
      const pin = benchPerson(t, j), a = personLabel(nm, pin);
      for (let pi = 0; pi < NPERS; pi++) {
        if (pi === pin || personTeam(pi) !== t || (pi >= 10 && pi - 10 - t * BN >= n)) continue;
        calls[(pin - 10) * NPERS + pi] = 'SUB: ' + a + ' ON, ' + personLabel(nm, pi) + ' OFF';
      }
    }
  }
  const b = {
    n: new Uint8Array(2),
    spd: new Float64Array(n2), aim: new Float64Array(n2), pow: new Float64Array(n2),
    pas: new Float64Array(n2), tak: new Float64Array(n2),
    sheet: new Int16Array(n2), pos: new Uint8Array(n2),
    name: nm, label, calls,
    occ: new Int8Array(10), at: new Int8Array(NPERS), st: new Uint8Array(NPERS),
    on: new Int32Array(NPERS), off: new Int32Array(NPERS),
    made: new Uint8Array(2), cpu: new Uint8Array(2), keep: new Int8Array(2),
    qn: new Uint8Array(2), qgi: new Int8Array(mx), qin: new Int8Array(mx),
    ln: 0, lt: new Uint8Array(mx), lgi: new Int8Array(mx), lout: new Int8Array(mx), lin: new Int8Array(mx),
    lgoal: new Uint8Array(mx), lmin: new Uint8Array(mx), ltick: new Int32Array(mx),
    pst: new Int16Array(NPERS * PSTAT_N), base: new Int16Array(10 * PSTAT_N),
    note: new Int32Array(4),
  };
  for (let t = 0; t < 2; t++) {
    const side = B[t];
    b.n[t] = side.length;
    for (let j = 0; j < BN; j++) {
      const k = t * BN + j;
      if (j < side.length) {
        const e = side[j];
        b.spd[k] = num(e.spd, 'bench spd'); b.aim[k] = num(e.aim, 'bench aim'); b.pow[k] = num(e.pow, 'bench pow');
        b.pas[k] = num(e.pas, 'bench pas'); b.tak[k] = num(e.tak, 'bench tak');
        if (!Number.isInteger(e.sheet) || e.sheet < 0) throw new Error(`createMatch: bad bench sheet ${e.sheet}`);
        if (!(e.pos === 0 || e.pos === 1 || e.pos === 2)) throw new Error(`createMatch: bad bench pos ${e.pos}`);
        b.sheet[k] = e.sheet; b.pos[k] = e.pos;
      } else {
        b.spd[k] = 1; b.aim[k] = 1; b.pow[k] = 1; b.pas[k] = 1; b.tak[k] = 1;
      }
    }
  }
  for (let gi = 0; gi < 10; gi++) b.occ[gi] = gi;
  for (let pi = 0; pi < NPERS; pi++) { b.at[pi] = pi < 10 ? pi : -1; b.st[pi] = pi < 10 ? 1 : 0; b.on[pi] = pi < 10 ? 0 : -1; b.off[pi] = -1; }
  b.qgi.fill(-1); b.qin.fill(-1); b.lgi.fill(-1); b.lout.fill(-1); b.lin.fill(-1);
  b.note[0] = -1; b.note[3] = -100000;
  return b;
}

// Can bench person pin come on for slot gi of side t now (the queue aside)? A SUB_WHY code.
export function subWhy(m, t, gi, pin) {
  const b = m.bench;
  if (b === null || !(t === 0 || t === 1) || !Number.isInteger(gi) || gi < t * 5 || gi >= t * 5 + 5) return SUB_WHY.BAD;
  if (!Number.isInteger(pin) || pin < benchPerson(t, 0) || pin >= benchPerson(t, b.n[t])) return SUB_WHY.BAD;
  if (b.st[pin] !== 0) return SUB_WHY.USED;
  if (b.made[t] >= SUBS.max) return SUB_WHY.NONE;
  if ((gi % 5 === 0) !== (b.pos[pin - 10] === 0)) return SUB_WHY.KEEPER;      // a keeper only for a keeper
  if (gi % 5 === b.keep[t] || m.teams[t].lock >= 0) return SUB_WHY.LOCK;      // lock mode: the manager's
  return SUB_WHY.OK;
}

// The pause menu's pick: pin comes on for slot gi at the next stoppage (stoppageSubs). A SUB_WHY
// code; 0 when queued. Each slot and each bench player at most once in the queue, and the queue
// never holds more than the subs left.
export function queueSub(m, t, gi, pin) {
  const w = subWhy(m, t, gi, pin);
  if (w !== SUB_WHY.OK) return w;
  const b = m.bench, q = b.qn[t], o = t * SUBS.max;
  if (b.made[t] + q >= SUBS.max) return SUB_WHY.NONE;
  for (let i = 0; i < q; i++) if (b.qgi[o + i] === gi || b.qin[o + i] === pin) return SUB_WHY.QUEUED;
  b.qgi[o + q] = gi; b.qin[o + q] = pin; b.qn[t] = q + 1;
  return SUB_WHY.OK;
}

// Takes slot gi's pick out of side t's queue; true when there was one.
export function unqueueSub(m, t, gi) {
  const b = m.bench;
  if (b === null || !(t === 0 || t === 1)) return false;
  const q = b.qn[t], o = t * SUBS.max;
  for (let i = 0; i < q; i++) {
    if (b.qgi[o + i] !== gi) continue;
    for (let k = i; k < q - 1; k++) { b.qgi[o + k] = b.qgi[o + k + 1]; b.qin[o + k] = b.qin[o + k + 1]; }
    b.qgi[o + q - 1] = -1; b.qin[o + q - 1] = -1; b.qn[t] = q - 1;
    return true;
  }
  return false;
}

// The person queued to come on for slot gi of side t, or -1.
export function queuedFor(m, t, gi) {
  const b = m.bench;
  if (b === null) return -1;
  const o = t * SUBS.max;
  for (let i = 0; i < b.qn[t]; i++) if (b.qgi[o + i] === gi) return b.qin[o + i];
  return -1;
}

// The minute now, as the goal log counts it (1..90).
function minuteNow(m) {
  if (m.quick) return quickMinute(m);
  const hs = m.halfSeconds;
  return Math.min(45, Math.floor((hs - m.time) / hs * 45) + 1) + (m.half === 2 ? 45 : 0);
}

// Person pin (side t's bench) comes on for whoever is in slot gi: the outgoing man's spell is
// banked (bench.pst), the slot's player object takes the newcomer's values and is set fresh on his
// spot (stamina 1, no slide, stun or plan carried over), and the sub is logged, noted for the HUD
// and announced (EV.SUB).
function applySub(m, t, gi, pin) {
  const b = m.bench, N = PSTAT_N, pout = b.occ[gi], j = pin - 10, p = m.players[gi];
  for (let k = 0; k < N; k++) {
    const i = gi * N + k;
    b.pst[pout * N + k] += m.pstat[i] - b.base[i];
    b.base[i] = m.pstat[i];
  }
  b.st[pout] = 2; b.off[pout] = m.playTicks;
  b.st[pin] = 1; b.on[pin] = m.playTicks; b.at[pin] = gi; b.occ[gi] = pin;
  p.spd = b.spd[j]; p.aim = b.aim[j]; p.pow = b.pow[j]; p.pas = b.pas[j]; p.tak = b.tak[j];
  p.sheet = b.sheet[j];
  p.sta = 1;
  if (b.name !== null && m.pname !== null) m.pname[gi] = b.name[pin];
  resetPlayer(p, p.x, p.y);
  const L = b.ln;
  b.lt[L] = t; b.lgi[L] = gi; b.lout[L] = pout; b.lin[L] = pin;
  b.lgoal[L] = m.glog.n; b.lmin[L] = minuteNow(m); b.ltick[L] = m.tick;
  b.ln = L + 1;
  b.made[t]++;
  b.note[0] = t; b.note[1] = pin; b.note[2] = pout; b.note[3] = m.tick;
  emit(m, EV.SUB, pin, gi, t);
}

// The CPU's sub for side t at this stoppage: from SUBS.lateFrom of the match, its most tired
// outfield player below SUBS.tired who has a man of his role (slots 1-2 defenders, 3-4 forwards)
// waiting on the bench; then one m.rng roll (SUBS.chance). Never the keep slot.
function cpuSub(m, t) {
  const b = m.bench, hs = m.halfSeconds;
  if (b.made[t] >= SUBS.max) return;
  const played = (m.half === 1 ? 0 : 0.5) + (hs - m.time) / hs * 0.5;
  if (played < SUBS.lateFrom) return;
  const tm = m.teams[t];
  let best = -1, bin = -1, low = SUBS.tired;
  for (let s = 1; s < 5; s++) {
    if (s === b.keep[t]) continue;
    const p = tm.players[s];
    if (p.off || !(p.sta < low)) continue;
    const role = s < 3 ? 1 : 2;
    let pin = -1;
    for (let j = 0; j < b.n[t]; j++) {
      const q = benchPerson(t, j);
      if (b.st[q] === 0 && b.pos[q - 10] === role) { pin = q; break; }
    }
    if (pin < 0) continue;
    best = s; bin = pin; low = p.sta;
  }
  if (best < 0) return;
  if (m.rng.next() < SUBS.chance) applySub(m, t, t * 5 + best, bin);
}

// Play restarts after a stoppage (stepMatch: the kick-off after a goal or half time, a dead ball's
// restart or a penalty's set piece): each side's queued picks, in the order made (one no longer
// possible is dropped), then the CPU's.
export function stoppageSubs(m) {   // (used by freekick.js)
  const b = m.bench;
  for (let t = 0; t < 2; t++) {
    const q = b.qn[t], o = t * SUBS.max;
    for (let i = 0; i < q; i++) {
      const gi = b.qgi[o + i], pin = b.qin[o + i];
      if (subWhy(m, t, gi, pin) === SUB_WHY.OK) applySub(m, t, gi, pin);
      b.qgi[o + i] = -1; b.qin[o + i] = -1;
    }
    b.qn[t] = 0;
    if (b.cpu[t] === 1) cpuSub(m, t);
  }
}

// Every person's match, for the records, the career and the stats page (allocates: once, at full
// time or after an abandoned match has been run out). null without a bench. Per person pi:
//   team, slot (the gi he played in, -1 never on), share (of the match's PLAY ticks he was on the
//   pitch, exactly 1 for the whole match), on / off (the minute he came on / went off; 0 a starter,
//   off 0 still on at the end), pstat rows (PSTAT_N each: his spells only); and per goal-log entry
//   the person who scored (scorer) and assisted (assist, -1 none), as glog.scorer / assist by gi.
export function benchStats(m) {
  const b = m.bench;
  if (b === null) return null;
  const N = PSTAT_N, pt = m.playTicks, g = m.glog;
  const out = {
    team: new Uint8Array(NPERS), slot: new Int8Array(NPERS), share: new Float64Array(NPERS),
    on: new Uint8Array(NPERS), off: new Uint8Array(NPERS), pstat: new Int16Array(NPERS * N),
    scorer: new Int8Array(g.n), assist: new Int8Array(g.n),
  };
  for (let pi = 0; pi < NPERS; pi++) {
    out.team[pi] = personTeam(pi);
    const gi = b.at[pi];
    out.slot[pi] = gi;
    if (gi < 0) continue;
    for (let k = 0; k < N; k++) {
      let v = b.pst[pi * N + k];
      if (b.st[pi] === 1) v += m.pstat[gi * N + k] - b.base[gi * N + k];
      out.pstat[pi * N + k] = v;
    }
    const end = b.st[pi] === 2 ? b.off[pi] : pt, from = b.on[pi];
    out.share[pi] = pt > 0 ? (end - from) / pt : (from === 0 && end === 0 ? 1 : 0);
  }
  for (let L = 0; L < b.ln; L++) { out.on[b.lin[L]] = b.lmin[L]; out.off[b.lout[L]] = b.lmin[L]; }
  // the goals: who held each slot when it went in (the subs logged before it)
  const occ = new Int8Array(10);
  for (let gi = 0; gi < 10; gi++) occ[gi] = gi;
  let L = 0;
  for (let k = 0; k < g.n; k++) {
    while (L < b.ln && b.lgoal[L] <= k) { occ[b.lgi[L]] = b.lin[L]; L++; }
    const s = g.scorer[k], a = g.assist[k];
    out.scorer[k] = s >= 0 && s < 10 ? occ[s] : -1;
    out.assist[k] = a >= 0 && a < 10 ? occ[a] : -1;
  }
  return out;
}

// ---- statistics -------------------------------------------------------------
function stat(m, p, k) {
  const i = p.gi * PSTAT_N + k;
  if (m.pstat[i] < 32767) m.pstat[i]++;
}

// Every touch of the ball goes through here: the ball's last toucher and the side's claim.
function touch(m, p) {
  m.ball.lastTouch = p; m.ball.chip = false;
  m.teams[0].recv = null; m.teams[1].recv = null;   // feel: any touch ends a receive assist
  m.teams[0].h2.recv = null; m.teams[1].h2.recv = null;
  const t = p.team;
  if (t.lastTouch !== p) { t.prevTouch = t.lastTouch; t.lastTouch = p; }
  const fk = m.fk;      // fouls: anyone else's touch frees a free kick's taker to play it again
  if (fk !== null && fk.last !== null && fk.last !== p) fk.last = null;
}

function clearClaims(m) {
  for (let t = 0; t < 2; t++) { m.teams[t].lastTouch = null; m.teams[t].prevTouch = null; }
}

// Dead ball / restart / end of half: nothing in flight carries over.
function clearPlay(m) {
  m.passFrom = null; m.shotBy = null;
  if (m.fk !== null) m.fk.last = null;     // fouls: a free kick's taker may touch it again
  m.teams[0].call = 0; m.teams[1].call = 0;
  stopSkills(m.teams[0]); stopSkills(m.teams[1]);
}

// ---- skill moves (humans only) ------------------------------------------------
// The one-two (a human's giveGo record) is over (or never started); nothing else changes.
function endGiveGo(g) {
  g.on = false; g.from = null; g.to = null; g.t = 0; g.back = false;
}

// A stoppage: no one-two carries over, and a SKILL still held from before is spent (its
// release is not a one-two). For both humans of the team (h: the team, or team.h2).
function stopHuman(h) {
  if (h.giveGo.on) endGiveGo(h.giveGo);
  h.skUsed = true;
  h.recv = null;
  h.lchase = null;
}
function stopSkills(team) { stopHuman(team); stopHuman(team.h2); }

// ---- setup helpers ----------------------------------------------------------
// (used by pens.js) A set piece is being placed (a penalty in a match): nothing in flight carries
// over (a pass, the claims, a one-two, a receive assist), and both sides see the ball where it is
// now, standing still.
export function setPiece(m) {
  clearPlay(m); clearClaims(m);
  m.passTarget = null; m.passT = 0;
  const b = m.ball;
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t], pc = tm.perc;
    pc.x = b.x; pc.y = b.y; pc.z = b.z; pc.vx = 0; pc.vy = 0; pc.vz = 0;
    tm.percDelay = 0; tm.seenShot = b.shotId; tm.chaser = null; tm.cover = null;
  }
}

// (exported: used by pens.js)
export function resetPlayer(p, x, y) {
  p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0;
  p.fx = p.team.side; p.fy = 0;
  p.state = PS.NORMAL; p.stateT = 0; p.cel = 0;
  p.kickCd = 0; p.stealCd = 0; p.kickAnim = 0; p.charge = 0; p.charging = false; p.holding = false;
  p.ai.act = ACT.NONE; p.ai.decT = 0; p.ai.supT = 0; p.ai.holdT = 0; p.ai.slideCd = 0;
  p.ai.passTo = null; p.ai.planT = 0;      // (a keeper's plan, ai.js keeperPlan)
  p.ai.rush = 0; p.ai.rushT = 0; p.ai.lobShot = -1; p.ai.lobT = 0;   // (a keeper's rush / lob read)
  p.ai.supX = x; p.ai.supY = y; p.ai.dribX = p.team.side; p.ai.dribY = 0;
  clearCmd(p.cmd);
}

export function clearCmd(c) {   // (used by pens.js)
  c.mx = 0; c.my = 0; c.sprint = false; c.shoot = false; c.passPressed = false;
  c.tacklePressed = false; c.divePressed = false; c.passTo = null; c.hasAim = false; c.err = 0;
  c.chip = false; c.through = false; c.giveGo = false;
}

export function resetBall(b, x, y) {   // (used by pens.js)
  b.x = b.px = x; b.y = b.py = y; b.z = b.pz = 0;
  b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0;
  b.owner = null; b.inGoal = 0; b.out = false; b.chip = false;
}

// Player i of `team`'s place at a kick-off (`kicks`: his side kicks off) -> SPOT[0], SPOT[1]
// (a scratch array: two fractional numbers returned from a call would be boxed).
const SPOT = new Float64Array(2);
function kickoffSpot(team, i, kicks) {
  const { x0, x1, y0, cx, cy, w, h } = FIELD;
  const nb = FORMATION.kickoff[i];
  let x = team.side > 0 ? x0 + nb[0] * w : x1 - nb[0] * w;
  let y = y0 + nb[1] * h;
  if (kicks) {
    if (i === 3) { x = cx - team.side * 5; y = cy; }
    else if (i === 4) { x = cx - team.side * 16; y = cy + 30; }
  }
  SPOT[0] = x; SPOT[1] = y;
}

function setupKickoff(m, teamIdx) {
  const { cx, cy } = FIELD;
  m.state = ST.KICKOFF; m.stateT = 0; m.kickoffTeam = teamIdx; m.passTarget = null;
  m.cele.who = null;                        // celebrations: the goal's is over
  clearPlay(m);
  resetBall(m.ball, cx, cy);
  for (let t = 0; t < 2; t++) {
    const team = m.teams[t];
    for (let i = 0; i < 5; i++) {
      kickoffSpot(team, i, t === teamIdx);
      resetPlayer(team.players[i], SPOT[0], SPOT[1]);
    }
    team.selected = team.lock >= 0 ? team.lock : 3;
    team.h2.selected = 4;                     // co-op: P2 starts on the other forward
    team.chaser = null; team.cover = null;
    team.perc.x = cx; team.perc.y = cy; team.perc.z = 0; team.perc.vx = 0; team.perc.vy = 0; team.perc.vz = 0;
    team.percDelay = 0; team.seenShot = m.ball.shotId;
  }
  if (m.small !== 0) parkSmall(m);          // a small match: the rest parked again, now
}

// ---- kicks ------------------------------------------------------------------
// (exported: drills give the ball to a player through it, src/training/logic.js)
export function takeBall(m, p) {
  const b = m.ball, team = p.team, other = m.teams[1 - team.idx];
  const pf = m.passFrom;
  if (pf !== null) {
    if (pf !== p) {
      if (pf.team === team) stat(m, pf, PSTAT.PASS_OK);
      else stat(m, p, PSTAT.INTERCEPTS);
    }
    m.passFrom = null;
  }
  m.shotBy = null;
  b.owner = p; b.vz = 0; b.spin = 0; b.inGoal = 0;
  touch(m, p);
  if (p.state === PS.NORMAL) { other.lastTouch = null; other.prevTouch = null; }
  other.call = 0;
  if (p.idx === team.lock) team.call = 0;
  if (!p.holding) b.z = 0;
  p.charge = 0; p.charging = false;
  p.ai.act = ACT.NONE;
  p.ai.decT = team.skill.decide * (0.4 + 0.6 * m.rng.next());
  p.ai.holdT = 0;
  m.passTarget = null;
  // One-two: the mate it was played to keeps the selection off him (he returns it first
  // time); any other taker - the passer with the return, anyone else - ends it.
  const gg = team.giveGo, g2 = team.h2.giveGo;
  if (gg.on && (p !== gg.to || gg.back)) endGiveGo(gg);
  if (g2.on && (p !== g2.to || g2.back)) endGiveGo(g2);
  if (other.giveGo.on) endGiveGo(other.giveGo);
  if (other.h2.giveGo.on) endGiveGo(other.h2.giveGo);
  if (team.h2.ctrl === null) {
    if (team.ctrl && !p.keeper && team.lock < 0 && !gg.on) team.selected = p.idx;
  } else if (!p.keeper && team.lock < 0 && !gg.on && !g2.on) coopTake(m, team, p);
}

// Co-op: p (not a keeper) has the ball. A player one of the humans controls stays his; anyone
// else (a loose ball, a tackle, an AI mate's pass) goes to the human whose player is further
// from the ball - the nearer one is probably well placed. Ties: P1.
export function coopTake(m, team, p) {   // (used by freekick.js)
  const h2 = team.h2;
  if (p.idx === team.selected || p.idx === h2.selected) return;
  const b = m.ball, a = team.players[team.selected], c = team.players[h2.selected];
  const d1 = (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y);
  const d2 = (c.x - b.x) * (c.x - b.x) + (c.y - b.y) * (c.y - b.y);
  if (d2 > d1) h2.selected = p.idx; else team.selected = p.idx;
}

function kick(m, p, dx, dy, speed, vz, spin) {
  const b = m.ball;
  b.owner = null;
  b.x = p.x + dx * 5; b.y = p.y + dy * 5;
  b.vx = dx * speed; b.vy = dy * speed; b.vz = vz; b.spin = spin;
  if (vz > 0 && b.z <= 0) b.z = 0.01;
  touch(m, p); b.shotId++;
  const other = m.teams[1 - p.team.idx];
  other.lastTouch = null; other.prevTouch = null;
  m.passFrom = null;
  p.holding = false;
  p.kickCd = PLAYER.kickCooldown; p.kickAnim = PLAYER.kickAnim;
  p.fx = dx; p.fy = dy; p.charge = 0; p.charging = false;
  emit(m, EV.KICK, speed, b.x, b.y);
}

// A kick's error angle and its sin / cos (dmath.js sinCosAt: no number crosses the call boxed).
const KSC = new Float64Array(2);

// Skill moves (only humanCmd sets c.through / c.giveGo, and only a one-two makes a return):
//   c.through  a through-ball: the receiver is led by KICK.throughLead (not passLead) plus
//              KICK.throughAhead px toward the opponents' goal, at KICK.throughSpeedMul x
//              the pass speed (capped at KICK.throughMax);
//   c.giveGo   a one-two: a pass to the nearest outfield mate within KICK.giveGoMax (no kick
//              if there is none); the selection stays on the passer and team.giveGo starts;
//   the return (that mate passing back to the passer while the one-two is on): led by
//              KICK.throughLead along the passer's run.
// feel (m.feel): a human's pass (the player he controls, no c.passTo: the aim-assist path, a
// through-ball, a one-two) and a one-two's return travel at FEEL.pass* instead of KICK.pass*;
// a human's aim assist weighs the angle more (FEEL.aimCos) and marks down a receiver whose
// lane (passer -> his lead point) or who himself is covered by an opponent; the receiver it
// goes to (now the selected player) gets the receive assist (team.recv).
// Co-op (team.h2.ctrl): `ph` is the human playing it (P1 = the team, P2 = team.h2, or null for
// the AI). A one-two never goes to the other human's player (the next nearest mate, or none).
// A human's pass moves his selection to the receiver unless the other human has him (then both
// keep theirs); an AI pass moves no one (the receiver runs onto it, takeBall gives him to a
// human). The receive assist goes to whoever controls the receiver.
function doPass(m, p) {
  const c = p.cmd, team = p.team, rng = m.rng, h2 = team.h2;
  const ph = humanOf(team, p);
  // the one-two record: the passer's when he starts one, else the one his mate is returning
  const gg = c.giveGo && ph !== null ? ph.giveGo : h2.giveGo.on && h2.giveGo.to === p ? h2.giveGo : team.giveGo;
  const hp = m.feel && c.passTo === null && ph !== null;
  let t = c.passTo;
  let ix = c.mx, iy = c.my;
  let il = Math.sqrt(ix * ix + iy * iy);
  if (il < 0.2) { ix = p.fx; iy = p.fy; il = Math.sqrt(ix * ix + iy * iy) || 1; }
  ix /= il; iy /= il;

  if (c.giveGo) {
    let bd = KICK.giveGoMax;
    const os = ph !== null ? otherSel(team, ph) : -1;
    for (let i = 1; i < 5; i++) {
      const q = team.players[i];
      if (q === p || i === os || q.off) continue;
      const d = Math.sqrt((q.x - p.x) * (q.x - p.x) + (q.y - p.y) * (q.y - p.y));
      if (d < bd) { bd = d; t = q; }
    }
    if (!t) return;
  } else if (!t) {
    // Aim assist: best team-mate inside a cone around the stick direction.
    let best = -1e9;
    for (let i = 0; i < 5; i++) {
      const q = team.players[i];
      if (q === p || q.off) continue;
      const dx = q.x - p.x, dy = q.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 12) continue;
      const cos = (dx * ix + dy * iy) / d;
      if (cos < KICK.passCone) continue;
      let s = cos * (hp ? FEEL.aimCos : 2) - d / 280 - (q.keeper ? 0.4 : 0);
      if (hp) {
        // the lane to where the pass would lead him, and a man on him
        const ld = (d / Math.min(Math.max(FEEL.passBase + FEEL.passPerPx * d, FEEL.passMin), FEEL.passMax)) * KICK.passLead;
        const lx = q.x + q.vx * ld - p.x, ly = q.y + q.vy * ld - p.y, l2 = lx * lx + ly * ly;
        let lane = false, mark = false;
        for (let j = 0; j < 5; j++) {
          const o = m.teams[1 - team.idx].players[j];
          const ox = o.x - p.x, oy = o.y - p.y;
          if ((o.x - q.x) * (o.x - q.x) + (o.y - q.y) * (o.y - q.y) < FEEL.markR * FEEL.markR) mark = true;
          let u = l2 > 1e-6 ? (ox * lx + oy * ly) / l2 : 0;
          if (u <= FEEL.laneBehind) continue;
          if (u > 1) u = 1;
          const ex = ox - lx * u, ey = oy - ly * u;
          if (ex * ex + ey * ey < FEEL.laneR * FEEL.laneR) lane = true;
        }
        if (lane) s -= FEEL.laneCost;
        if (mark) s -= FEEL.markCost;
      }
      if (s > best) { best = s; t = q; }
    }
  }

  if (!t) {
    // (1V1, m.small 1: an outfielder with no one to take it knocks it ahead into space)
    kick(m, p, ix, iy, m.small === 1 && !p.keeper ? QUICK.knock : 190, 0, 0);
    m.shotBy = null;
    return;
  }
  const through = c.through && !c.giveGo;
  const ret = gg.on && !gg.back && gg.to === p && gg.from === t;   // a one-two's return
  const fast = hp || (m.feel && ret);
  const pBase = fast ? FEEL.passBase : KICK.passBase, pPer = fast ? FEEL.passPerPx : KICK.passPerPx;
  const pMin = fast ? FEEL.passMin : KICK.passMin, pMax = fast ? FEEL.passMax : KICK.passMax;
  let dx = t.x - p.x, dy = t.y - p.y;
  let d = Math.sqrt(dx * dx + dy * dy) || 1;
  let spd = Math.min(Math.max(pBase + pPer * d, pMin), pMax);
  // Lead the receiver a little (a through-ball or a one-two's return: into his run).
  const lead = (d / spd) * (through || ret ? KICK.throughLead : KICK.passLead);
  const ahead = through ? team.side * KICK.throughAhead : 0;
  const tx = Math.min(Math.max(t.x + t.vx * lead + ahead, FIELD.x0 + 4), FIELD.x1 - 4);
  const ty = Math.min(Math.max(t.y + t.vy * lead, FIELD.y0 + 4), FIELD.y1 - 4);
  dx = tx - p.x; dy = ty - p.y; d = Math.sqrt(dx * dx + dy * dy) || 1;
  spd = Math.min(Math.max(pBase + pPer * d, pMin), pMax);
  if (through) spd = Math.min(spd * KICK.throughSpeedMul, Math.max(KICK.throughMax, spd));
  // (the passer's quality: pas 1 changes nothing; career and club players carry their PAS here)
  spd *= Math.min(Math.max(1 + KICK.pasSpeed * (1 - p.pas), KICK.pasSpeedMin), KICK.pasSpeedMax);
  dx /= d; dy /= d;
  const err = c.passTo ? c.err : (rng.next() * 2 - 1) * (0.02 * p.pas);   // = rng.sym(), written out
  KSC[0] = err; sinCosAt(KSC, 0, 0);       // sin and cos of the error, allocation-free (dmath.js)
  const sn = KSC[0], cs = KSC[1];
  const rx = dx * cs - dy * sn, ry = dx * sn + dy * cs;
  const loft = d > KICK.passLoftDist ? KICK.passLoftVz : 0;
  kick(m, p, rx, ry, loft ? spd * 0.92 : spd, loft, 0);
  m.shotBy = null;
  stat(m, p, PSTAT.PASSES); m.passFrom = p;
  m.passTarget = t; m.passT = 0; m.passSeq++;
  if (c.giveGo) {
    // The one-two starts: the human keeps the passer and runs on.
    gg.on = true; gg.from = p; gg.to = t; gg.t = 0; gg.back = false;
    return;
  }
  if (ret) gg.back = true;
  if (h2.ctrl === null) {
    if (team.ctrl && !t.keeper && team.lock < 0) team.selected = t.idx;
    // feel: the AI runs the receiver onto it until he has it (kick() above cleared any old one)
    if (fast && team.ctrl && !t.keeper && team.lock < 0 && team.players[team.selected] === t) team.recv = t;
  } else if (!t.keeper && team.lock < 0) {
    if (ph !== null && t.idx !== otherSel(team, ph)) ph.selected = t.idx;
    if (fast) { const rh = humanOf(team, t); if (rh !== null) rh.recv = t; }
  }
}

export function doShoot(m, p, charge) {   // (used by pens.js)
  const c = p.cmd, team = p.team, rng = m.rng;
  const gx = oppGoalX(team), gy = FIELD.cy;
  const lim = GOAL.half - KICK.cornerInset;
  let tx, ty, err, onGoal = true;   // onGoal: a real attempt (AI aim or facing goal)
  if (c.hasAim) {
    tx = c.aimX; ty = c.aimY; err = rng.sym(c.err);
  } else {
    let ix = c.mx, iy = c.my;
    let il = Math.sqrt(ix * ix + iy * iy);
    if (il < 0.2) { ix = p.fx; iy = p.fy; il = Math.sqrt(ix * ix + iy * iy) || 1; }
    ix /= il; iy /= il;
    const gdx = gx - p.x, gdy = gy - p.y;
    const gl = Math.sqrt(gdx * gdx + gdy * gdy) || 1;
    if ((ix * gdx + iy * gdy) / gl > KICK.aimAssistCos && Math.abs(gdx) > 4) {
      // Facing goal: aim inside the posts. Up/down picks a corner.
      tx = gx;
      if (Math.abs(c.my) > 0.35) ty = gy + (c.my > 0 ? lim : -lim);
      else ty = Math.min(Math.max(Math.abs(ix) > 0.2 ? p.y + (iy / ix) * gdx : p.y, gy - lim), gy + lim);
    } else {
      tx = p.x + ix * 100; ty = p.y + iy * 100; onGoal = false;
    }
    err = (rng.next() * 2 - 1) * ((KICK.humanAimErr + KICK.humanAimErrCharge * charge) * p.aim * (c.chip ? KICK.chipErrMul : 1));   // = rng.sym()
  }
  let dx = tx - p.x, dy = ty - p.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  dx /= d; dy /= d;
  if (c.chip) {
    // Chip (SKILL + SHOOT, humans only; docs/specs/keeper-rush-chips.md 4): slow and high, no
    // curl. The charge sets the flight time to the aim point (KICK.chipTMax .. chipTMin, longer
    // for a longer chip); the horizontal speed covers the distance in that time with air drag
    // (x(T) = v (1 - e^-kT) / k, the bracket as a series: kT is about 0.1), and vz puts the
    // ball KICK.chipLineZ px up at the goal line - under the bar, over a keeper well off his
    // line - or on the ground at the aim point when it is not at goal.
    const T = Math.max(KICK.chipTMax - (KICK.chipTMax - KICK.chipTMin) * charge + KICK.chipTPer * (d - 100), 0.4);
    const kT = BALL.airDrag * T;
    const f = kT * (1 - kT * (0.5 - kT * (1 / 6 - kT * (1 / 24 - kT / 120))));   // 1 - e^-kT
    const speed = Math.max(d - 5, 5) * BALL.airDrag / f;        // (kick puts the ball 5 px out)
    const vz = (onGoal ? KICK.chipLineZ : 0) / T + BALL.gravity * T * 0.5;
    KSC[0] = err; sinCosAt(KSC, 0, 0);     // sin and cos of the error, allocation-free (dmath.js)
    const sn = KSC[0], cs = KSC[1];
    kick(m, p, dx * cs - dy * sn, dx * sn + dy * cs, speed, vz, 0);
    m.ball.chip = true;
    m.shots[team.idx]++;
    stat(m, p, PSTAT.SHOTS);
    m.shotBy = onGoal ? p : null;
    return;
  }
  const speed = (KICK.shotMin + (KICK.shotMax - KICK.shotMin) * charge) * p.pow;
  const vz = KICK.shotVzMin + (KICK.shotVzMax - KICK.shotVzMin) * charge * charge;
  // Charged shots curl back toward the middle of the goal; start them wider to compensate.
  let spin = 0;
  if (charge > 0.35) {
    let sign = dx * (gy - ty);
    sign = Math.abs(gy - ty) < 3 ? (rng.next() < 0.5 ? -1 : 1) : (sign > 0 ? 1 : -1);
    spin = sign * KICK.spin * charge;
    err -= 0.6 * spin * BALL.curve * Math.min(d, 160) / speed;
  }
  KSC[0] = err; sinCosAt(KSC, 0, 0);       // sin and cos of the error, allocation-free (dmath.js)
  const sn = KSC[0], cs = KSC[1];
  kick(m, p, dx * cs - dy * sn, dx * sn + dy * cs, speed, vz, spin);
  m.shots[team.idx]++;
  stat(m, p, PSTAT.SHOTS);
  // Only real attempts can be saved: a hoof not aimed at goal leaves no shooter on record.
  m.shotBy = onGoal ? p : null;
}

function stun(p, t) {
  if (p.state === PS.CELEBRATE) return;
  p.state = PS.STUN; p.stateT = 0; p.stateDur = t; p.charging = false; p.charge = 0; p.holding = false;
}

// ---- players ----------------------------------------------------------------
export function updatePlayer(m, p, dt) {   // (used by pens.js)
  const c = p.cmd, b = m.ball, team = p.team;
  if (p.kickCd > 0) p.kickCd -= dt;
  if (p.stealCd > 0) p.stealCd -= dt;
  if (p.kickAnim > 0) p.kickAnim -= dt;
  const hasBall = b.owner === p;
  let tvx = 0, tvy = 0;

  if (p.state === PS.NORMAL) {
    let mx = c.mx, my = c.my;
    let ml = Math.sqrt(mx * mx + my * my);
    if (ml > 1) { mx /= ml; my /= ml; ml = 1; }
    let max = p.keeper ? (c.sprint ? PLAYER.sprint * 0.95 : KEEPER.speed) : (c.sprint ? PLAYER.sprint : PLAYER.run);
    // (p.sta: fatigue, exactly 1 without it; the AI's copies of this product in ai.js match it)
    max *= team.skill.speed * p.spd * p.sta * m.speed;
    if (hasBall) max *= c.sprint ? PLAYER.ballSprintMul : PLAYER.ballRunMul;
    if (p.charging) max *= PLAYER.chargeMoveMul;
    if (p.holding) max *= 0.5;
    tvx = mx * max; tvy = my * max;
    if (p.keeper && !hasBall) {
      // Keepers always square up to the ball.
      const fx = b.x - p.x, fy = b.y - p.y, fl = Math.sqrt(fx * fx + fy * fy);
      if (fl > 1) { p.fx = fx / fl; p.fy = fy / fl; }
    } else if (ml > 0.15) {
      p.fx = mx / ml; p.fy = my / ml;
    }

    if (hasBall) {
      if (c.shoot) { p.charging = true; p.charge = Math.min(1, p.charge + dt / KICK.chargeTime); }
      else if (p.charging) doShoot(m, p, p.charge);
      else if (c.passPressed || c.giveGo) doPass(m, p);
    } else {
      p.charging = false; p.charge = 0;
      if (c.tacklePressed && !p.keeper) {
        let sx = c.mx, sy = c.my;
        let sl = Math.sqrt(sx * sx + sy * sy);
        if (sl < 0.2) { sx = p.fx; sy = p.fy; sl = Math.sqrt(sx * sx + sy * sy) || 1; }
        p.state = PS.SLIDE; p.stateT = 0; p.stateDur = PLAYER.slideTime;
        p.sdx = sx / sl; p.sdy = sy / sl; p.fx = p.sdx; p.fy = p.sdy;
        p.slideV0 = PLAYER.slideV0; p.slideV1 = PLAYER.slideV1; p.slideHit = false; p.slideFoul = false;
        emit(m, EV.TACKLE, 0, p.x, p.y);
      } else if (c.divePressed && p.keeper) {
        p.state = PS.DIVE; p.stateT = 0; p.stateDur = KEEPER.diveTime;
        p.sdx = 0; p.sdy = c.diveDir;
        p.slideV0 = KEEPER.diveSpeed * team.skill.keeperDive; p.slideV1 = p.slideV0 * 0.5;
        p.slideHit = true;
      }
    }
  } else if (p.state === PS.SLIDE || p.state === PS.DIVE) {
    p.stateT += dt;
    const k = p.stateT / p.stateDur;
    const sp = p.slideV0 + (p.slideV1 - p.slideV0) * k;
    p.vx = p.sdx * sp; p.vy = p.sdy * sp;
    if (p.stateT >= p.stateDur) {
      p.state = PS.RECOVER; p.stateT = 0;
      p.stateDur = p.keeper ? KEEPER.diveRecover : PLAYER.slideRecover;
    }
  } else if (p.state === PS.RECOVER || p.state === PS.STUN) {
    p.stateT += dt;
    if (p.stateT >= p.stateDur) p.state = PS.NORMAL;
  } else if (p.cel !== 0) {
    // goal celebrations (PS.CELEBRATE, CEL_SLIDE): the knee-slide glides along (sdx, sdy) from
    // slideV0, slowing evenly to a stop after CELEBRATE.slideTime; then still (the pose).
    // (The target is the velocity itself, so the acceleration below leaves it as it is.)
    p.stateT += dt;
    const k = p.stateT / CELEBRATE.slideTime;
    const sp = k < 1 ? p.slideV0 * (1 - k) : 0;
    p.vx = p.sdx * sp; p.vy = p.sdy * sp;
    tvx = p.vx; tvy = p.vy;
  }

  if (p.state !== PS.SLIDE && p.state !== PS.DIVE) {
    const ax = tvx - p.vx, ay = tvy - p.vy;
    const al = Math.sqrt(ax * ax + ay * ay), step = PLAYER.accel * dt;
    if (al <= step) { p.vx = tvx; p.vy = tvy; }
    else { p.vx += (ax / al) * step; p.vy += (ay / al) * step; }
  }
  p.x += p.vx * dt; p.y += p.vy * dt;
  if (p.x < FIELD.x0 + 1) { p.x = FIELD.x0 + 1; if (p.vx < 0) p.vx = 0; }
  else if (p.x > FIELD.x1 - 1) { p.x = FIELD.x1 - 1; if (p.vx > 0) p.vx = 0; }
  if (p.y < FIELD.y0 + 1) { p.y = FIELD.y0 + 1; if (p.vy < 0) p.vy = 0; }
  else if (p.y > FIELD.y1 - 1) { p.y = FIELD.y1 - 1; if (p.vy > 0) p.vy = 0; }
}

export function separatePlayers(m) {   // (used by freekick.js)
  const ps = m.players, min = PLAYER.radius * 2;
  for (let i = 0; i < 10; i++) {
    const a = ps[i];
    if (a.off) continue;
    for (let j = i + 1; j < 10; j++) {
      const q = ps[j];
      if (q.off) continue;
      const dx = q.x - a.x, dy = q.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 < 1e-6) continue;
      const d = Math.sqrt(d2), push = (min - d) * 0.5;
      const nx = dx / d, ny = dy / d;
      a.x -= nx * push; a.y -= ny * push;
      q.x += nx * push; q.y += ny * push;
    }
  }
}

function updateAnim(p, dt) {
  const ax = Math.abs(p.fx), ay = Math.abs(p.fy);
  if (p.dir === 2) { if (ay > ax * 1.25) p.dir = p.fy > 0 ? 0 : 1; }
  else if (ax > ay * 1.25) p.dir = 2;
  else p.dir = p.fy > 0 ? 0 : 1;
  if (p.dir === 2) p.flip = p.fx < 0;
  p.jump = 0;
  const sp = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
  if (p.state === PS.CELEBRATE) {
    if (p.cel !== 0) {
      p.frame = FRAME.TACKLE;        // goal celebrations: the knee-slide and its pose
    } else {
      p.animT += dt * 5;
      const f = Math.floor(p.animT) & 1;
      p.frame = FRAME.CELE + f; p.jump = f ? 3 : 0;
    }
  } else if (p.state === PS.SLIDE || p.state === PS.DIVE) {
    if (p.state === PS.DIVE) p.dir = p.sdy > 0 ? 0 : 1;
    p.frame = FRAME.TACKLE;
  } else if (p.state === PS.RECOVER || p.state === PS.STUN) {
    p.frame = FRAME.TACKLE + 1;
  } else if (p.charging) {
    p.frame = FRAME.KICK;
  } else if (p.kickAnim > 0) {
    p.frame = FRAME.KICK + 1;
  } else if (sp > 6) {
    p.animT += sp * dt / 6.5;
    p.frame = FRAME.RUN + (Math.floor(p.animT) & 3);
  } else {
    p.animT += dt * 2.2;
    p.frame = FRAME.IDLE + (Math.floor(p.animT) & 1);
  }
}

// ---- ball -------------------------------------------------------------------
function hitPost(m, b, px, py) {
  const dx = b.x - px, dy = b.y - py;
  const rr = GOAL.postR + BALL.radius;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rr * rr || d2 < 1e-6) return;
  const d = Math.sqrt(d2), nx = dx / d, ny = dy / d;
  b.x = px + nx * rr; b.y = py + ny * rr;
  const vn = b.vx * nx + b.vy * ny;
  if (vn < 0) {
    b.vx -= (1 + BALL.postRest) * vn * nx;
    b.vy -= (1 + BALL.postRest) * vn * ny;
    if (vn < -30) emit(m, EV.POST, -vn, b.x, b.y);
  }
}

function scoreGoal(m, end) {
  const b = m.ball;
  const conceding = m.teams[0].side === -end ? m.teams[0] : m.teams[1];
  const scoring = m.teams[1 - conceding.idx];
  m.score[scoring.idx]++;
  m.lastGoalTeam = scoring.idx;
  m.scorer = b.lastTouch;
  // Credit: the scoring side's claim; with no claim left it was put in by the other side.
  const g = m.glog, s = scoring.lastTouch;
  if (g.n < 64) {
    const k = g.n, hs = m.halfSeconds;
    g.team[k] = scoring.idx;
    g.min[k] = m.quick ? quickMinute(m) : Math.min(45, Math.floor((hs - m.time) / hs * 45) + 1) + (m.half === 2 ? 45 : 0);
    if (s !== null) {
      g.scorer[k] = s.gi; g.og[k] = 0;
      g.assist[k] = scoring.prevTouch !== null ? scoring.prevTouch.gi : -1;
    } else {
      g.scorer[k] = b.lastTouch !== null ? b.lastTouch.gi : -1; g.og[k] = 1; g.assist[k] = -1;
    }
    g.chip[k] = b.chip && s !== null ? 1 : 0;
    g.n++;
  }
  stopSkills(m.teams[0]); stopSkills(m.teams[1]);
  if (s !== null) {
    stat(m, s, PSTAT.GOALS);
    if (scoring.prevTouch !== null) stat(m, scoring.prevTouch, PSTAT.ASSISTS);
  }
  m.passFrom = null; m.teams[0].call = 0; m.teams[1].call = 0;
  m.state = ST.GOAL; m.stateT = 0;
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    p.charging = false; p.charge = 0;
    if (p.team === scoring) { p.state = PS.CELEBRATE; p.animT = i * 0.37; }
  }
  if (m.cele.on) startCelebration(m, scoring, s, end);
  emit(m, EV.GOAL, scoring.idx, b.x, b.y);
}

// ---- goal celebrations (opt-in createMatch celebrate; config CELEBRATE) ----------------------
// Everything happens in ST.GOAL, with the existing frames and movement code: the runners are
// PS.NORMAL players steered through their cmd (celebrate(), after simulate() has cleared every
// cmd), like the AI steers them; the knee-slide is PS.CELEBRATE with p.cel = CEL_SLIDE
// (updatePlayer glides it, updateAnim shows the slide frame); the hops are PS.CELEBRATE as
// without the option. No rng draws. setupKickoff puts everyone back (resetPlayer clears p.cel),
// and nothing else the sim reads later is written here, so the rest of the match is the same.
const CEL_SLIDE = 1;
// The mates' ring: cos and sin of place r's angle (r 0..3; config ringStep), worked out once here.
// And steer()'s target (dx, dy, d): a scratch, as SPOT. celebrate() runs only in the goal state,
// too few ticks for V8's top tier, and its mid tier boxes every fractional number passed to a
// call or mixed with an integer (the -0 of place 0's angle): measured ~20 B/frame without these.
const RING_CS = new Float64Array(8);
for (let r = 0; r < 4; r++) {
  const a = ((r & 1) === 1 ? (r + 1) >> 1 : -(r >> 1)) * CELEBRATE.ringStep * (Math.PI / 180);
  RING_CS[r * 2] = dcos(a); RING_CS[r * 2 + 1] = dsin(a);
}
const AIM = new Float64Array(3);

// At the goal (scoreGoal, after the scoring side was set to PS.CELEBRATE): who leads it (s, the
// goal log's scorer; null for an own goal: then the scoring side hops where it stands), the
// variant (from the goal count: no rng), the corner spot at the end he scored at (`end`) on the
// touchline nearer to him, and the mates' order (nearest first).
function startCelebration(m, scoring, s, end) {
  const c = m.cele, C = CELEBRATE;
  c.who = null;
  c.slot.fill(-1);
  if (s === null || s.off) return;
  c.who = s;
  c.kind = (m.score[0] + m.score[1] - 1) & 1;
  const top = s.y < FIELD.cy;
  c.cx = end > 0 ? FIELD.x1 - C.inset : FIELD.x0 + C.inset;
  c.cy = top ? FIELD.y0 + C.inset : FIELD.y1 - C.inset;
  if (s.keeper) {
    // a keeper who scored hops where he is (no run upfield); his mates come to him
    let ix = FIELD.cx - s.x, iy = FIELD.cy - s.y;
    const il = Math.sqrt(ix * ix + iy * iy);
    if (il > 1) { ix /= il; iy /= il; } else { ix = scoring.side; iy = 0; }
    c.ix = ix; c.iy = iy;
  } else {
    c.ix = -end * Math.SQRT1_2; c.iy = (top ? 1 : -1) * Math.SQRT1_2;
    s.state = PS.NORMAL; s.stateT = 0;
    const dx = c.cx - s.x, dy = c.cy - s.y, d = Math.sqrt(dx * dx + dy * dy);
    if (c.kind === 0 && d <= C.slideAt) kneeSlide(s, dx, dy, d);
  }
  const ps = scoring.players;
  for (let i = 1; i < 5; i++) {
    const p = ps[i];
    if (p === s || p.off) continue;
    const di = (p.x - s.x) * (p.x - s.x) + (p.y - s.y) * (p.y - s.y);
    let r = 0;
    for (let j = 1; j < 5; j++) {
      const q = ps[j];
      if (q === s || q === p || q.off) continue;
      const dj = (q.x - s.x) * (q.x - s.x) + (q.y - s.y) * (q.y - s.y);
      if (dj < di || (dj === di && j < i)) r++;
    }
    c.slot[p.gi] = r;
    p.state = PS.NORMAL; p.stateT = 0;
  }
}

// The knee-slide from (dx, dy) short of the corner spot (d away): toward it, gliding d px (kept
// within slideMin..slideMax), then the pose; celebrate() starts the hops.
function kneeSlide(p, dx, dy, d) {
  const C = CELEBRATE;
  let ux = p.fx, uy = p.fy;
  if (d > 1) { ux = dx / d; uy = dy / d; }
  else { const l = Math.sqrt(ux * ux + uy * uy) || 1; ux /= l; uy /= l; }
  p.state = PS.CELEBRATE; p.cel = CEL_SLIDE; p.stateT = 0;
  p.sdx = ux; p.sdy = uy; p.fx = ux; p.fy = uy;
  p.slideV0 = 2 * Math.min(Math.max(d, C.slideMin), C.slideMax) / C.slideTime;
}

// Hops from now on (PS.CELEBRATE, the CELE frames), phase `ph` into the hop cycle.
function hop(p, ph) {
  p.state = PS.CELEBRATE; p.cel = 0; p.stateT = 0; p.animT = ph;
}

// p (PS.NORMAL) runs toward (dx, dy) away (d px; AIM[0..2]): at full speed (sprinting when
// `sprint`), easing off inside `ease` px. Through his cmd, which updatePlayer reads as it reads a
// human's or the AI's.
function steer(p, ease, sprint) {
  const c = p.cmd, dx = AIM[0], dy = AIM[1], d = AIM[2];
  if (d < 0.5) { c.mx = 0; c.my = 0; c.sprint = false; return; }
  const k = d < ease ? d / ease : 1;
  c.mx = dx / d * k; c.my = dy / d * k; c.sprint = sprint;
}

// One tick of the celebration (simulate, ST.GOAL, after every cmd was cleared).
function celebrate(m) {
  const c = m.cele, C = CELEBRATE, t = m.stateT, w = c.who;
  if (w !== null) {
    // the scorer: the run (PS.NORMAL), the knee-slide and pose (CEL_SLIDE), then the hops
    if (w.state === PS.NORMAL && !w.keeper) {
      if (c.kind === 0) {
        // to the touchline `lead` px short of the spot, then slide along it into the corner
        const ax = c.cx + (c.cx > FIELD.cx ? -C.lead : C.lead);
        const lx = ax - w.x, ly = c.cy - w.y, ld = Math.sqrt(lx * lx + ly * ly);
        if (ld <= C.near || t >= C.runMax) {
          const dx = c.cx - w.x, dy = c.cy - w.y;
          kneeSlide(w, dx, dy, Math.sqrt(dx * dx + dy * dy));
        } else { AIM[0] = lx; AIM[1] = ly; AIM[2] = ld; steer(w, 0, true); }
      } else {
        // arms up: to the spot itself, then the hops
        const dx = c.cx - w.x, dy = c.cy - w.y, d = Math.sqrt(dx * dx + dy * dy);
        if (d <= C.arrive || t >= C.runMax + 0.4) hop(w, 0);
        else { AIM[0] = dx; AIM[1] = dy; AIM[2] = d; steer(w, 12, true); }
      }
    } else if (w.cel === CEL_SLIDE && w.stateT >= C.slideTime + C.pose) hop(w, 0);
    // his outfield team-mates: set off in order, run to their places round him, then hop (once
    // he has stopped: hopping, or at the end of his glide)
    const still = w.keeper || (w.state === PS.CELEBRATE && (w.cel === 0 || w.stateT >= C.slideTime));
    const ps = w.team.players;
    for (let i = 1; i < 5; i++) {
      const p = ps[i], r = c.slot[p.gi];
      if (r < 0 || p.state !== PS.NORMAL) continue;
      if (t < C.mateDelay + C.mateGap * r) continue;
      // place r: the first on the line from the corner into the pitch, then either side of it
      const ca = RING_CS[r * 2], sa = RING_CS[r * 2 + 1], rad = C.ring + (r & 1) * 2;
      const tx = w.x + (c.ix * ca - c.iy * sa) * rad, ty = w.y + (c.ix * sa + c.iy * ca) * rad;
      const dx = tx - p.x, dy = ty - p.y, d = Math.sqrt(dx * dx + dy * dy);
      if (still && (d <= C.mateArrive || (t >= C.late && d <= C.lateNear))) hop(p, r * 0.37);
      else { AIM[0] = dx; AIM[1] = dy; AIM[2] = d; steer(p, 16, d > 30); }
    }
  }
  // the conceding side walks back to its kick-off places (it kicks off next); its keeper stays
  if (t < C.walkDelay || m.lastGoalTeam < 0) return;
  const con = m.teams[1 - m.lastGoalTeam];
  for (let i = 1; i < 5; i++) {
    const p = con.players[i];
    if (p.state !== PS.NORMAL || p.off) continue;
    kickoffSpot(con, i, true);
    const dx = SPOT[0] - p.x, dy = SPOT[1] - p.y, d = Math.sqrt(dx * dx + dy * dy);
    const max = PLAYER.run * con.skill.speed * p.spd * m.speed;
    const k = max > C.walk ? C.walk / max : 1;
    AIM[0] = dx * k; AIM[1] = dy * k; AIM[2] = d; steer(p, 8, false);
  }
}

function ballOut(m, end) {
  const b = m.ball, r = m.restart;
  const { x0, x1, y0, y1, cy } = FIELD;
  b.out = true;
  const last = b.lastTouch ? b.lastTouch.team.idx : 0;
  if (end === 0) {
    r.team = 1 - last; r.keeper = false;
    r.x = Math.min(Math.max(b.x, x0 + 12), x1 - 12);
    r.y = b.y < cy ? y0 + 7 : y1 - 7;
  } else {
    const def = m.teams[0].side === -end ? m.teams[0] : m.teams[1];
    if (last === def.idx) {
      r.team = 1 - def.idx; r.keeper = false;
      r.x = end < 0 ? x0 + 8 : x1 - 8;
      r.y = b.y < cy ? y0 + 8 : y1 - 8;
    } else {
      r.team = def.idx; r.keeper = true;
    }
  }
  clearPlay(m);
  m.state = ST.DEAD; m.stateT = 0;
  emit(m, EV.OUT, 0, b.x, b.y);
}

function crossGoalLine(m, b, gx, end, live) {
  const t = (gx - b.px) / (b.x - b.px);
  const yc = b.py + (b.y - b.py) * t;
  const zc = b.pz + (b.z - b.pz) * t;
  if (Math.abs(yc - FIELD.cy) >= GOAL.half - 0.5) return;
  if (zc < GOAL.height - 1) {
    b.inGoal = end;
    if (live) scoreGoal(m, end);
  } else if (zc < GOAL.height + 2.5) {
    // Crossbar.
    b.x = gx - end * 0.6;
    b.vx = -b.vx * BALL.postRest; b.vz *= 0.5;
    emit(m, EV.POST, Math.abs(b.vx), b.x, b.y);
  } else if (m.cage) {
    // Cage: the net hung above the goal, in the plane of the goal line, from the bar up. The
    // ball stays in front of the line (never over the goal's roof), keeping its height and
    // vertical speed, and drops back into play.
    b.x = gx - end * 0.6;
    if (b.vx * end > 35) emit(m, EV.BOUNCE, Math.abs(b.vx) * 0.5, b.x, b.y);
    b.vx = -b.vx * BALL.cageNetRest; b.vy *= 0.94;
  } else if (live) {
    ballOut(m, end);
  } else {
    b.out = true;
  }
}

function collideWorld(m, b) {
  const r = BALL.radius;
  const x0 = FIELD.x0, x1 = FIELD.x1, y0 = FIELD.y0, y1 = FIELD.y1, cy = FIELD.cy;
  const live = m.state === ST.PLAY;

  if (b.out) {
    // Dead ball drifting beyond the boards.
    b.vx -= b.vx * 4 * DT; b.vy -= b.vy * 4 * DT;
    b.x = Math.min(Math.max(b.x, 3), WORLD_W - 3); b.y = Math.min(Math.max(b.y, 3), WORLD_H - 3);
    return;
  }

  if (b.inGoal !== 0) {
    // In the net: heavy damping, held inside the box.
    const e = b.inGoal, gx = e < 0 ? x0 : x1;
    b.vx -= b.vx * BALL.netDamp * DT; b.vy -= b.vy * BALL.netDamp * DT;
    const back = gx + e * (GOAL.depth - r), front = gx + e * r;
    if ((b.x - back) * e > 0) { b.x = back; b.vx = -b.vx * 0.2; }
    if ((b.x - front) * e < 0) { b.x = front; b.vx = -b.vx * 0.2; }
    const ylim = GOAL.half - r;
    if (b.y < cy - ylim) { b.y = cy - ylim; b.vy = -b.vy * 0.2; }
    else if (b.y > cy + ylim) { b.y = cy + ylim; b.vy = -b.vy * 0.2; }
    if (b.z > GOAL.height - 2) { b.z = GOAL.height - 2; if (b.vz > 0) b.vz = -b.vz * 0.2; }
    return;
  }

  if (b.z < GOAL.height + 1) {
    hitPost(m, b, x0, cy - GOAL.half); hitPost(m, b, x0, cy + GOAL.half);
    hitPost(m, b, x1, cy - GOAL.half); hitPost(m, b, x1, cy + GOAL.half);
  }
  if (b.px >= x0 && b.x < x0) crossGoalLine(m, b, x0, -1, live);
  else if (b.px <= x1 && b.x > x1) crossGoalLine(m, b, x1, 1, live);
  if (b.inGoal !== 0 || b.out) return;

  // Side netting from the outside.
  if ((b.x < x0 - 0.5 || b.x > x1 + 0.5) && b.z < GOAL.height && Math.abs(b.y - cy) < GOAL.half + r) {
    const s = b.py < cy ? -1 : 1;
    b.y = cy + s * (GOAL.half + r);
    if (b.vy * s < 0) b.vy = -b.vy * 0.3;
  }

  // Boards: rebound if low enough, otherwise it is out of the cage. The cage (m.cage): its walls
  // go up to the roof, so every ball rebounds (z and vz kept, as off the boards).
  const wy0 = y0 - WALL_PAD + r, wy1 = y1 + WALL_PAD - r;
  const wx0 = x0 - WALL_PAD + r, wx1 = x1 + WALL_PAD - r;
  const cage = m.cage;
  if (b.y < wy0) {
    if (b.z < BOARD_H || cage) {
      b.y = wy0;
      if (b.vy < 0) { if (b.vy < -35) emit(m, EV.BOUNCE, -b.vy, b.x, b.y); b.vy = -b.vy * BALL.wallRest; b.vx *= 0.94; }
    } else if (b.y < wy0 - 2) { if (live) ballOut(m, 0); else b.out = true; }
  } else if (b.y > wy1) {
    if (b.z < BOARD_H || cage) {
      b.y = wy1;
      if (b.vy > 0) { if (b.vy > 35) emit(m, EV.BOUNCE, b.vy, b.x, b.y); b.vy = -b.vy * BALL.wallRest; b.vx *= 0.94; }
    } else if (b.y > wy1 + 2) { if (live) ballOut(m, 0); else b.out = true; }
  }
  if (b.out) return;
  if (b.x < wx0) {
    if (b.z < BOARD_H || cage) {
      b.x = wx0;
      if (b.vx < 0) { if (b.vx < -35) emit(m, EV.BOUNCE, -b.vx, b.x, b.y); b.vx = -b.vx * BALL.wallRest; b.vy *= 0.94; }
    } else if (b.x < wx0 - 2) { if (live) ballOut(m, -1); else b.out = true; }
  } else if (b.x > wx1) {
    if (b.z < BOARD_H || cage) {
      b.x = wx1;
      if (b.vx > 0) { if (b.vx > 35) emit(m, EV.BOUNCE, b.vx, b.x, b.y); b.vx = -b.vx * BALL.wallRest; b.vy *= 0.94; }
    } else if (b.x > wx1 + 2) { if (live) ballOut(m, 1); else b.out = true; }
  }
}

function keeperTouch(m, k) {
  const b = m.ball, rng = m.rng;
  const rvx = b.vx - k.vx, rvy = b.vy - k.vy;
  const speed = Math.sqrt(rvx * rvx + rvy * rvy);      // ball speed relative to the keeper
  const mine = b.lastTouch !== null && b.lastTouch.team === k.team;
  const vsShot = m.shotBy !== null && m.shotBy.team !== k.team;   // stats only
  if (speed < 115 || mine) {
    if (vsShot) stat(m, k, PSTAT.SAVES);
    k.holding = true; takeBall(m, k);
    return;
  }
  if (k.lastShotRolled === b.shotId) return;   // already beaten by this strike
  k.lastShotRolled = b.shotId;
  let p = k.team.skill.keeperSkill - Math.max(0, speed - 170) / 520 + (k.state === PS.DIVE ? 0.04 : 0.1);
  p = Math.min(Math.max(p, 0.1), 0.96);
  if (rng.next() < p) {
    m.saves[k.team.idx]++;
    if (vsShot) stat(m, k, PSTAT.SAVES);
    if (speed < 235 || rng.next() < 0.35) {
      k.holding = true; takeBall(m, k);
      if (k.state === PS.DIVE) { k.state = PS.NORMAL; }
      emit(m, EV.SAVE, 1, b.x, b.y);
    } else {
      // Parry back into play.
      b.vx = k.team.side * speed * (0.3 + 0.2 * rng.next());
      b.vy = rng.sym(speed * 0.4) + (b.y - k.y) * 5;
      b.vz = 40 + rng.next() * 50; if (b.z <= 0) b.z = 0.01;
      b.spin = 0; touch(m, k); b.shotId++;
      m.passFrom = null;
      k.lastShotRolled = b.shotId;
      k.kickCd = 0.4;
      emit(m, EV.SAVE, 0, b.x, b.y);
    }
  } else {
    k.kickCd = 0.5;
  }
}

// ---- fouls (opt-in createMatch `fouls`) -------------------------------------
// Is this challenge by p on the carrier o a foul? The chance by the angle it comes from (o's
// facing: FOUL.front, side, behind, linear in the cosine between his facing and the direction to
// p), a slide's speed (FOUL.slowMul at PLAYER.slideV1 .. 1 at slideV0), the kind of incident (0 a
// slide that missed the ball and reached him, 1 a slide that won it through him from behind, 2 a
// standing challenge from behind) and FOUL.areaMul in p's own area. One rng draw.
function foulRoll(m, p, o, kind) {
  const dx = p.x - o.x, dy = p.y - o.y, d = Math.sqrt(dx * dx + dy * dy);
  const cs = d > 1e-6 ? (dx * o.fx + dy * o.fy) / d : 0;
  let c = cs >= 0 ? FOUL.side + (FOUL.front - FOUL.side) * cs : FOUL.side + (FOUL.side - FOUL.behind) * cs;
  if (p.state === PS.SLIDE) {
    let k = (Math.sqrt(p.vx * p.vx + p.vy * p.vy) - PLAYER.slideV1) / (PLAYER.slideV0 - PLAYER.slideV1);
    k = k < 0 ? 0 : k > 1 ? 1 : k;
    c *= FOUL.slowMul + (1 - FOUL.slowMul) * k;
  }
  c *= kind === 0 ? FOUL.missMul : kind === 1 ? FOUL.wonMul : FOUL.standMul;
  if (inOwnArea(p.team, o)) c *= FOUL.areaMul;
  return m.rng.next() < c;
}

// p fouled the carrier o: o is stunned as by a slide, the ball is dead where it is, the foul
// counts for p's side (m.fouls), and the restart goes to o's side: a penalty when the spot (o)
// is in p's own area (restart.kind 2), else a free kick (kind 1) at the spot, kept a little
// inside the lines (as a throw-in) and FOUL.kickGap outside p's area. stepMatch's DEAD case takes
// it on after FOUL.delay.
function giveFoul(m, p, o) {
  const b = m.ball, team = p.team, r = m.restart, f = m.fouls;
  b.owner = null; o.holding = false;
  b.vx = 0; b.vy = 0; b.vz = 0; b.spin = 0;
  stun(o, PLAYER.stunOnSlide); o.kickCd = 0.5;
  if (f[team.idx] < 255) f[team.idx]++;
  r.team = 1 - team.idx; r.keeper = false;
  if (inOwnArea(team, o)) {
    r.kind = 2; r.x = o.x; r.y = o.y;
  } else {
    r.kind = 1; m.fk.phase = 0; m.fk.taker = null;      // the free kick's set-up (freekick.js)
    let x = Math.min(Math.max(o.x, FIELD.x0 + 12), FIELD.x1 - 12);
    let y = Math.min(Math.max(o.y, FIELD.y0 + 7), FIELD.y1 - 7);
    const gx = ownGoalX(team), dx = x - gx, dy = y - FIELD.cy, d = Math.sqrt(dx * dx + dy * dy);
    const R = AREA_R + FOUL.kickGap;
    if (d < R) { x = gx + (dx / d) * R; y = FIELD.cy + (dy / d) * R; }
    r.x = x; r.y = y;
  }
  clearPlay(m);
  m.state = ST.DEAD; m.stateT = 0;
  emit(m, EV.FOUL, p.gi, o.x, o.y);
}

// The slide p missed the ball: did it reach the opposing carrier's body? Then that is its one
// incident, and true when it was a foul (the ball is dead now).
function slideMiss(m, p) {
  const o = m.ball.owner;
  if (o === null || o.team === p.team || o.holding || o.state !== PS.NORMAL) return false;
  const dx = p.x - o.x, dy = p.y - o.y;
  if (dx * dx + dy * dy >= FOUL.bodyR * FOUL.bodyR) return false;
  p.slideFoul = true;
  if (!foulRoll(m, p, o, 0)) return false;
  giveFoul(m, p, o);
  return true;
}

// Tests only (main.js __pf.forceFoul, tools/engine_test.mjs): side ti's selected outfield player
// (ti 1: team 1; anything else: team 0) on the ball facing the goal he attacks, and the other
// side's player 2 sliding into his back from 11 px: 24 px out from the goal he attacks, inside
// that side's area (pen), or just past the halfway line. The slide reaches his body before the
// ball (a slide that missed it: a foul at FOUL.behind's chance). Never called by the game.
export function stageFoul(m, pen, ti) {
  const t0 = m.teams[ti === 1 ? 1 : 0], t1 = m.teams[ti === 1 ? 0 : 1], dir = t0.side, b = m.ball;
  let c = t0.players[t0.selected];
  if (c.keeper || c.off) c = t0.players[3];
  const x = pen ? oppGoalX(t0) - dir * 24 : FIELD.cx + dir * 20, y = FIELD.cy - (pen ? 6 : 24);
  resetPlayer(c, x, y); c.fx = dir; c.fy = 0;
  resetBall(b, x + dir * 3, y);
  takeBall(m, c);
  let s = t1.players[2];
  if (s.off) s = t1.players[3];          // (a small match: slot 3 is always on)
  resetPlayer(s, x - dir * 11, y);
  s.state = PS.SLIDE; s.stateT = 0; s.stateDur = PLAYER.slideTime;
  s.sdx = dir; s.sdy = 0; s.fx = dir; s.fy = 0;
  s.slideV0 = PLAYER.slideV0; s.slideV1 = PLAYER.slideV1; s.slideHit = false; s.slideFoul = false;
}

// fouls (m.fouls): a slide that misses the ball but reaches the carrier, a slide that wins the
// ball through him from behind (one incident per slide: p.slideFoul) and a standing challenge
// from behind, won or not, may be fouls (foulRoll); a foul stops play here (giveFoul).
export function possession(m) {   // (used by pens.js)
  const b = m.ball, rng = m.rng, ps = m.players;
  const fouls = m.fouls !== null;
  // fouls: a free kick's taker (m.fk.last) may not play it again until someone else has touched it
  const fl = fouls ? m.fk.last : null;

  // Slide tackles knock the ball loose.
  for (let i = 0; i < 10; i++) {
    const p = ps[i];
    if (p.state !== PS.SLIDE || p.slideHit || p.off || p === fl) continue;
    const hx = p.x + p.sdx * 3 - b.x, hy = p.y + p.sdy * 3 - b.y;
    if (b.z >= 7 || hx * hx + hy * hy >= PLAYER.slideHitR * PLAYER.slideHitR) {
      if (fouls && !p.slideFoul && slideMiss(m, p)) return;
      continue;
    }
    const o = b.owner;
    if (o !== null && (o.team === p.team || o.holding)) continue;
    if (fouls && o !== null && !p.slideFoul) {
      p.slideFoul = true;
      if ((p.x - o.x) * o.fx + (p.y - o.y) * o.fy < 0 && foulRoll(m, p, o, 1)) { giveFoul(m, p, o); return; }
    }
    p.slideHit = true;
    if (o !== null) {
      stun(o, PLAYER.stunOnSlide); o.kickCd = 0.5;
      stat(m, p, PSTAT.TACKLES); stat(m, o, PSTAT.LOST);
    }
    b.owner = null;
    b.vx = p.sdx * 125 + rng.sym(30); b.vy = p.sdy * 125 + rng.sym(30);
    b.vz = 28; if (b.z <= 0) b.z = 0.01;
    b.spin = 0; touch(m, p); b.shotId++;
    m.passFrom = null;
    emit(m, EV.STEAL, 1, b.x, b.y);
  }

  const o = b.owner;
  if (o !== null) {
    if (o.holding) return;
    // Standing challenges: get a foot on it and you may nick it.
    for (let i = 0; i < 10; i++) {
      const q = ps[i];
      if (q.team === o.team || q.state !== PS.NORMAL || q.stealCd > 0 || q.kickCd > 0 || q.off) continue;
      const gk = q.keeper && inOwnArea(q.team, b);
      const R = gk ? KEEPER.catchR : PLAYER.stealR;
      const dx = q.x - b.x, dy = q.y - b.y;
      if (dx * dx + dy * dy >= R * R) continue;
      q.stealCd = PLAYER.stealCooldown;
      let chance = PLAYER.stealChance * q.tak;
      if ((q.x - o.x) * o.fx + (q.y - o.y) * o.fy < 0) {
        chance *= PLAYER.stealBehindMul;
        if (fouls && !gk && foulRoll(m, q, o, 2)) { giveFoul(m, q, o); return; }
      }
      if (o.charging) chance += 0.15;
      if (gk) chance = 0.85;
      if (rng.next() < chance) {
        stat(m, q, PSTAT.TACKLES); stat(m, o, PSTAT.LOST);
        stun(o, PLAYER.stunOnSteal); o.kickCd = 0.45;
        if (gk) q.holding = true;
        takeBall(m, q);
        emit(m, EV.STEAL, 0, b.x, b.y);
        return;
      }
    }
    return;
  }

  // Loose ball: nearest eligible player.
  let best = null, bd = 1e9, bestGk = false;
  for (let i = 0; i < 10; i++) {
    const p = ps[i];
    if (p.kickCd > 0 || p.off || p === fl) continue;
    const gk = p.keeper && inOwnArea(p.team, b);
    if (p.state !== PS.NORMAL && !(gk && p.state === PS.DIVE)) continue;
    if (b.z > (gk ? KEEPER.reachZ : PLAYER.controlZ)) continue;
    const R = gk ? (p.state === PS.DIVE ? KEEPER.diveCatchR : KEEPER.catchR) : PLAYER.controlR;
    const dx = p.x - b.x, dy = p.y - b.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < R * R && d2 < bd) { bd = d2; best = p; bestGk = gk; }
  }
  if (best === null) return;
  const rvx = b.vx - best.vx, rvy = b.vy - best.vy;
  const rs = Math.sqrt(rvx * rvx + rvy * rvy);
  if (bestGk) {
    keeperTouch(m, best);
  } else if (rs > (b.lastTouch !== null && b.lastTouch.team !== best.team ? PLAYER.interceptMaxSpeed : PLAYER.trapMaxSpeed)) {
    // Too hot to handle: it ricochets off the player.
    let nx = b.x - best.x, ny = b.y - best.y;
    const nl = Math.sqrt(nx * nx + ny * ny) || 1;
    nx /= nl; ny /= nl;
    const vn = rvx * nx + rvy * ny;
    if (vn < 0) { b.vx -= 1.5 * vn * nx; b.vy -= 1.5 * vn * ny; }
    b.vx *= 0.42; b.vy *= 0.42;
    b.vz = 30 + rng.next() * 40; if (b.z <= 0) b.z = 0.01;
    b.spin = 0; touch(m, best); b.shotId++;
    m.passFrom = null;
    best.kickCd = 0.22;
    emit(m, EV.KICK, 90, b.x, b.y);
  } else {
    takeBall(m, best);
  }
}

export function updateBall(m, dt) {   // (used by pens.js)
  const b = m.ball;
  b.px = b.x; b.py = b.y; b.pz = b.z;
  const o = b.owner;
  if (o !== null) {
    if (o.state !== PS.NORMAL) {
      b.owner = null;          // dropped (stunned / celebrating)
      o.holding = false;
    } else {
      const dd = o.holding ? 3 : PLAYER.dribbleDist + (o.cmd.sprint ? 1.5 : 0);
      let tx = o.x + o.fx * dd;
      const ty = o.y + o.fy * dd;
      // You cannot dribble into your own net.
      const og = ownGoalX(o.team);
      tx = o.team.side > 0 ? Math.max(tx, og + 1.0) : Math.min(tx, og - 1.0);
      const k = Math.min(1, 22 * dt);
      b.x += (tx - b.x) * k; b.y += (ty - b.y) * k;
      b.vx = o.vx; b.vy = o.vy; b.vz = 0; b.spin = 0;
      b.z = o.holding ? 7 : 0;
      b.roll += Math.sqrt(o.vx * o.vx + o.vy * o.vy) * dt;
      // Walking it over the line counts.
      if (m.state === ST.PLAY && !o.holding && Math.abs(b.y - FIELD.cy) < GOAL.half - 1) {
        if (b.x < FIELD.x0 - 1) { b.owner = null; b.inGoal = -1; scoreGoal(m, -1); }
        else if (b.x > FIELD.x1 + 1) { b.owner = null; b.inGoal = 1; scoreGoal(m, 1); }
      }
      return;
    }
  }

  let sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  if (b.spin !== 0 && sp > 1) {
    const a = b.spin * BALL.curve * sp * dt;
    const nx = -b.vy / sp, ny = b.vx / sp;
    b.vx += nx * a; b.vy += ny * a;
    b.spin -= b.spin * BALL.spinDecay * dt;
  }
  if (b.z > 0 || b.vz !== 0) {
    b.vz -= BALL.gravity * dt;
    b.z += b.vz * dt;
    if (b.z <= 0) {
      b.z = 0;
      if (b.vz < -45) {
        emit(m, EV.BOUNCE, -b.vz * 0.6, b.x, b.y);
        b.vz = -b.vz * BALL.bounce; b.vx *= BALL.bounceGrip; b.vy *= BALL.bounceGrip;
      } else b.vz = 0;
    }
  }
  sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
  if (b.z <= 0) {
    // m.grip: the weather's ground friction (exactly 1 without it; the AI's roll model in
    // ai.js uses the same products)
    const g = m.grip;
    const ns = Math.max(0, sp - (BALL.rollDecel * g + BALL.groundDrag * g * sp) * dt);
    const s = sp > 1e-6 ? ns / sp : 0;
    b.vx *= s; b.vy *= s;
  } else {
    b.vx -= b.vx * BALL.airDrag * dt; b.vy -= b.vy * BALL.airDrag * dt;
    b.vx += m.windX * dt; b.vy += m.windY * dt;      // the wind (exactly + 0 without it)
  }
  b.x += b.vx * dt; b.y += b.vy * dt;
  b.roll += sp * dt;
  collideWorld(m, b);
}

// ---- human control ----------------------------------------------------------
// h: the human switching (the team for P1, team.h2 for P2); the other human's player is never
// a candidate.
function switchSelection(m, team, h) {
  const b = m.ball, os = otherSel(team, h);
  let best = -1, bd = 1e9, second = -1, sd = 1e9;
  for (let i = 1; i < 5; i++) {
    if (i === os) continue;
    const p = team.players[i];
    if (p.off) continue;
    let d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
    if (p.state !== PS.NORMAL) d += 60;
    if (d < bd) { second = best; sd = bd; best = i; bd = d; }
    else if (d < sd) { second = i; sd = d; }
  }
  const pick = best === h.selected ? second : best;
  if (pick > 0 && pick !== h.selected) {
    h.selected = pick;
    if (h.giveGo.on) endGiveGo(h.giveGo);     // a manual switch cancels a one-two
    h.recv = null;                            // ...and a receive assist (feel)
    h.lchase = null;                          // ...and a loose-ball hand-over
    emit(m, EV.SWITCH, team.idx, 0, 0);
    // A manual switch wins: no automatic one for a moment, and nothing pending.
    if (team.autoSwitch) { h.swf[0] = m.feel ? FEEL.swCooldown : SW_COOLDOWN; h.swLost = false; h.swPass = false; }
  }
}

// (used by pens.js) The human h of `team` kept goal for a penalty kick: back to an outfield
// player, the one nearest the ball (as SWITCH picks).
export function releaseKeeper(m, team, h) {
  if (h.ctrl !== null && h.selected === 0) switchSelection(m, team, h);
}

// ---- automatic player switching (opt-in: team.autoSwitch) ------------------------------
// Runs at the start of every live tick, before the AI thinks, for a side with autoSwitch on.
// It acts only for a human (ctrl) outside lock mode, while his side does not have the ball
// and his player is not mid-slide/dive, never within SW_COOLDOWN of any switch, and never
// picks the keeper. Three triggers, in this order:
//   1 lost the ball: possession went from us to them (tackle, interception, steal; not a
//     keeper's catch) -> the mate quickest to the carrier (switchSelection's distance, +60 when
//     not on his feet), a little in favour of one goal-side of the ball; kept if it is already
//     the selected player;
//   2 the CPU passed: an opponent played a targeted pass -> the mate nearest the point where
//     the receiver meets the ball (the receiver projected onto the ball's path);
//   3 loose ball: no owner, no pass in flight (ours is handled by takeBall) -> checked every
//     SW_LOOSE_EVERY s; switches when a mate is clearly nearer: SW_LOOSE_PX closer AND within
//     SW_LOOSE_K of the selected player's distance. The band works both ways (hysteresis):
//     going back needs the old player to be clearly nearer in turn.
// A trigger that cannot act yet (cooldown, a slide) stays pending while it still applies.
// No random draws, no allocation.
// feel (m.feel): the cooldown is FEEL.swCooldown and the loose-ball margin FEEL.swLoosePx /
// swLooseK, and nothing switches while the side's own pass is in flight or its receive
// assist (team.recv) is on.
const SW_COOLDOWN = 0.35;
const SW_LOOSE_EVERY = 0.25;
const SW_LOOSE_PX = 24;
const SW_LOOSE_K = 0.7;
const SW_GOALSIDE = 12;

// h: the human (the team for P1, team.h2 for P2): his own switch state (sw*), and the other
// human's player is never picked (so the carrier is never taken from him either: nothing
// switches while our side has the ball).
function autoSelect(m, team, h, pick) {
  h.swLost = false; h.swPass = false; h.swf[0] = m.feel ? FEEL.swCooldown : SW_COOLDOWN;
  if (pick <= 0 || pick === h.selected) return;
  h.selected = pick;
  if (h.giveGo.on) endGiveGo(h.giveGo);
  h.recv = null;
  h.lchase = null;
  emit(m, EV.SWITCH, team.idx, 0, 0);
}

// (the tick is always DT: read here, not passed, so no fractional argument is boxed per call)
function autoSwitch(m, team, h) {
  const dt = DT;
  const b = m.ball, o = b.owner;
  const fresh = m.tick !== h.swTick + 1;
  h.swTick = m.tick;
  if (h.swf[0] > 0) h.swf[0] -= dt;
  if (h.swf[1] > 0) h.swf[1] -= dt;
  if (fresh) {
    // First live tick after a stoppage: start tracking, nothing carried over.
    h.swLost = false; h.swPass = false; h.swf[1] = 0;
    h.swOwn = o === null ? -1 : o.team.idx; h.swPassN = m.passSeq;
    return;
  }
  // Events since the last tick.
  if (o !== null) {
    const ot = o.team.idx;
    if (ot === team.idx) { h.swLost = false; h.swPass = false; }
    else if (h.swOwn === team.idx && !o.holding) h.swLost = true;
    h.swOwn = ot;
  } else h.swLost = false;
  if (m.passSeq !== h.swPassN) {
    h.swPassN = m.passSeq;
    if (m.passTarget !== null && m.passTarget.team !== team) h.swPass = true;
  }
  if (m.passTarget === null || m.passTarget.team === team || o !== null) h.swPass = false;

  if (!h.ctrl || team.lock >= 0) return;
  if (o !== null && o.team === team) return;
  if (m.feel && (h.recv !== null || (o === null && m.passTarget !== null && m.passTarget.team === team))) return;
  const sel = team.players[h.selected];
  if (sel.state === PS.SLIDE || sel.state === PS.DIVE || h.swf[0] > 0) return;
  const os = otherSel(team, h);

  if (h.swLost) {
    let best = h.selected, bd = 1e9;
    for (let i = 1; i < 5; i++) {
      if (i === os) continue;
      const p = team.players[i];
      if (p.off) continue;
      let d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
      if (p.state !== PS.NORMAL) d += 60;
      if ((p.x - b.x) * team.side < 0) d -= SW_GOALSIDE;
      if (d < bd || (d === bd && i === h.selected)) { bd = d; best = i; }
    }
    autoSelect(m, team, h, best);
    return;
  }
  if (h.swPass) {
    const t = m.passTarget;
    let px = t.x, py = t.y;
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    if (sp > 1) {
      const ux = b.vx / sp, uy = b.vy / sp;
      let s = (t.x - b.x) * ux + (t.y - b.y) * uy;
      if (s < 0) s = 0;
      px = b.x + ux * s; py = b.y + uy * s;
    }
    let best = h.selected, bd = 1e9;
    for (let i = 1; i < 5; i++) {
      if (i === os) continue;
      const p = team.players[i];
      if (p.off) continue;
      let d = Math.sqrt((p.x - px) * (p.x - px) + (p.y - py) * (p.y - py));
      if (p.state !== PS.NORMAL) d += 60;
      if (d < bd) { bd = d; best = i; }
    }
    autoSelect(m, team, h, best);
    return;
  }
  if (o === null && m.passTarget === null && h.swf[1] <= 0) {
    h.swf[1] = SW_LOOSE_EVERY;
    let best = -1, bd = 1e9, ds = 1e9;
    for (let i = 1; i < 5; i++) {
      if (i === os) continue;
      const p = team.players[i];
      if (p.off) continue;
      let d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
      if (p.state !== PS.NORMAL) d += 60;
      if (i === h.selected) ds = d;
      if (d < bd) { bd = d; best = i; }
    }
    const lpx = m.feel ? FEEL.swLoosePx : SW_LOOSE_PX, lk = m.feel ? FEEL.swLooseK : SW_LOOSE_K;
    if (best > 0 && best !== h.selected && bd <= ds - lpx && bd <= ds * lk) {
      autoSelect(m, team, h, best);
      h.lchase = team.players[best];      // the hand-over: he keeps running to it (checkChase)
    }
  }
}

// h: the human (the team for P1, team.h2 for P2): his slot drives his selected player.
export function humanCmd(m, team, h) {   // (used by freekick.js)
  const s = h.ctrl, b = m.ball;
  const p = team.players[h.selected];
  const c = p.cmd;
  if (h.recv === p) {
    // feel, receive assist: thinkTeam steers him onto the human's pass (his cmd is the AI's).
    // SHOOT / SKILL / a sprint-tackle wait until he has it; a SWITCH (PASS) cancels it and
    // switches as usual.
    const skDown = s.skill === true;
    if (skDown || s.skillPressed === true) h.skUsed = true;
    h.skHeld = skDown;
    if (s.passPressed) { h.recv = null; switchSelection(m, team, h); }
    return;
  }
  if (h.lchase === p) {
    // The loose-ball hand-over: thinkTeam runs him to the ball (his cmd is the AI's) while the
    // stick is idle or points at the ball (within TEAMAI.chaseCos) and no button is pressed.
    if (!s.shoot && !s.shootPressed && !s.passPressed && !s.sprintPressed && s.skill !== true && s.skillPressed !== true) {
      const sl = s.mx * s.mx + s.my * s.my;
      if (sl < 0.09) return;
      const dx = b.x - p.x, dy = b.y - p.y;
      if (s.mx * dx + s.my * dy >= TEAMAI.chaseCos * Math.sqrt(sl * (dx * dx + dy * dy))) return;
    }
    h.lchase = null;
  }
  clearCmd(c);
  c.mx = s.mx; c.my = s.my; c.sprint = s.sprint; c.shoot = s.shoot;
  // SKILL (the skill moves; a scripted pad never presses it): `sk` = down now or pressed
  // since the last tick; a fresh press starts a gesture (skUsed false).
  const skDown = s.skill === true, skPress = s.skillPressed === true, sk = skDown || skPress;
  const skRelease = sk && !skDown || h.skHeld && !skDown;
  if (skPress || (skDown && !h.skHeld)) h.skUsed = false;
  h.skHeld = skDown;
  if (b.owner === p) {
    c.passPressed = s.passPressed;
    // Chip: SKILL down when the charge starts, or pressed during it (armed until it ends).
    if (!p.charging) p.chip = false;
    if (sk && (s.shoot || p.charging)) { p.chip = true; h.skUsed = true; }
    c.chip = p.chip;
    // Through-ball: PASS while SKILL is down.
    if (sk && s.passPressed) { c.through = true; h.skUsed = true; }
    // One-two: SKILL tapped alone, the ball still at his feet.
    if (skRelease && !h.skUsed && !s.passPressed && !s.shoot && !p.charging && !p.keeper) c.giveGo = true;
    if (skRelease) h.skUsed = true;
  } else {
    if (sk) h.skUsed = true;     // SKILL without the ball does nothing (nor its release)
    const theirs = b.owner === null || b.owner.team !== team;
    if (s.passPressed) {
      if (team.lock >= 0) {
        // Call for the ball: a team-mate has it, or a pass is on its way to one.
        if (!theirs || (b.owner === null && m.passTarget !== null && m.passTarget.team === team && m.passTarget !== p)) {
          team.call = PLAYER.callTime;
          emit(m, EV.SWITCH, team.idx, 0, 0);
        }
      }
      else if (theirs) switchSelection(m, team, h);
    }
    if (s.sprintPressed && theirs) {
      const d = Math.sqrt((p.x - b.x) * (p.x - b.x) + (p.y - b.y) * (p.y - b.y));
      if (d < PLAYER.tackleTrigger) {
        // Slide toward the ball unless the stick says otherwise.
        if (Math.sqrt(c.mx * c.mx + c.my * c.my) < 0.2 && d > 0.5) { c.mx = (b.x - p.x) / d; c.my = (b.y - p.y) / d; }
        c.tacklePressed = true;
      }
    }
  }
}

// ---- flow -------------------------------------------------------------------
// feel: a receive assist lasts while the ball is loose, the pass is still meant for him, he is
// the selected player and on his feet. (h: the human, the team for P1 or team.h2 for P2)
function checkRecv(m, team, h) {
  const r = h.recv;
  if (r !== null && (m.ball.owner !== null || m.passTarget !== r || team.players[h.selected] !== r || r.state !== PS.NORMAL)) h.recv = null;
}

// The loose-ball hand-over lasts while the ball is loose with no pass on, he is the selected
// player and on his feet. (h: the human, the team for P1 or team.h2 for P2)
function checkChase(m, team, h) {
  const r = h.lchase;
  if (r !== null && (m.ball.owner !== null || m.passTarget !== null || team.players[h.selected] !== r || r.state !== PS.NORMAL)) h.lchase = null;
}

// Each human's steps run in order P1, then P2 (co-op), per team.
// fouls: while a penalty kick is in flight (m.pk.flight) its keeper plays his penalty plan
// (pens.js flightKeeper, after every other command), and the human keeping goal for it (pk.duty,
// kd) neither auto-switches nor drives a player.
function simulate(m, dt, live) {
  const t0 = m.teams[0], t1 = m.teams[1], c2 = t0.h2.ctrl !== null;
  if (live) {
    const fl = m.fouls !== null && m.pk.flight, kd = fl ? m.pk.duty : null;
    if (m.feel) { checkRecv(m, t0, t0); if (c2) checkRecv(m, t0, t0.h2); checkRecv(m, t1, t1); }
    checkChase(m, t0, t0); checkChase(m, t0, t0.h2); checkChase(m, t1, t1);
    if (t0.autoSwitch) { if (kd !== t0) autoSwitch(m, t0, t0); if (c2 && kd !== t0.h2) autoSwitch(m, t0, t0.h2); }
    if (t1.autoSwitch && kd !== t1) autoSwitch(m, t1, t1);
    thinkTeam(m, t0, dt);
    thinkTeam(m, t1, dt);
    if (t0.ctrl && kd !== t0) humanCmd(m, t0, t0);
    if (c2 && kd !== t0.h2) humanCmd(m, t0, t0.h2);
    if (t1.ctrl && kd !== t1) humanCmd(m, t1, t1);
    if (fl) flightKeeper(m);
  } else {
    for (let i = 0; i < 10; i++) clearCmd(m.players[i].cmd);
    if (m.cele.on && m.state === ST.GOAL) celebrate(m);     // opt-in celebrate
  }
  for (let i = 0; i < 10; i++) {
    const p = m.players[i];
    p.px = p.x; p.py = p.y;
    if (!p.off) updatePlayer(m, p, dt);
  }
  // fatigue (m.stamina): only while the clock runs (live ticks are PLAY ticks)
  if (live && m.stamina) for (let i = 0; i < 10; i++) { const p = m.players[i]; if (!p.off) tire(p); }
  separatePlayers(m);
  updateBall(m, dt);
  if (m.state === ST.PLAY && !m.ball.out && m.ball.inGoal === 0) possession(m);
  if (m.passTarget !== null) { m.passT += dt; if (m.passT > 2.5) m.passTarget = null; }
  for (let k = 0; k < 4; k++) {
    const tm = k < 2 ? t0 : t1, gg = (k & 1) ? tm.h2.giveGo : tm.giveGo;
    if (gg.on) { gg.t += dt; if (gg.t > KICK.giveGoTime) endGiveGo(gg); }
  }
}

// A throw-in, corner or goal kick (ballOut): the taker faces the middle. (A free kick, fouls'
// restart.kind 1, is freekick.js's.)
function doRestart(m) {
  const r = m.restart, b = m.ball, team = m.teams[r.team];
  stopSkills(m.teams[0]); stopSkills(m.teams[1]);
  let taker = team.players[0];
  if (r.keeper) {
    r.x = ownGoalX(team) + team.side * 10; r.y = FIELD.cy;
  } else {
    let bd = 1e9;
    for (let i = 1; i < 5; i++) {
      const p = team.players[i];
      if (p.off) continue;                  // (a small match's parked players)
      const d = Math.sqrt((p.x - r.x) * (p.x - r.x) + (p.y - r.y) * (p.y - r.y));
      if (d < bd) { bd = d; taker = p; }
    }
  }
  resetPlayer(taker, r.x, r.y);
  let fx = FIELD.cx - r.x, fy = FIELD.cy - r.y;
  const fl = Math.sqrt(fx * fx + fy * fy) || 1;
  taker.fx = fx / fl; taker.fy = fy / fl;
  resetBall(b, r.x + taker.fx * 4, r.y + taker.fy * 4);
  taker.holding = r.keeper;
  clearClaims(m);
  takeBall(m, taker);
  // Give the taker room.
  const opp = m.teams[1 - r.team];
  for (let i = 0; i < 5; i++) {
    const q = opp.players[i];
    if (q.off) continue;
    q.stealCd = 1.0;
    if (q.state !== PS.NORMAL) { q.state = PS.NORMAL; }
    let dx = q.x - r.x, dy = q.y - r.y;
    let d = Math.sqrt(dx * dx + dy * dy);
    if (d >= 38) continue;
    if (d < 0.5) { dx = FIELD.cx - r.x; dy = FIELD.cy - r.y; d = Math.sqrt(dx * dx + dy * dy) || 1; }
    q.x = Math.min(Math.max(r.x + (dx / d) * 38, FIELD.x0 + 2), FIELD.x1 - 2);
    q.y = Math.min(Math.max(r.y + (dy / d) * 38, FIELD.y0 + 2), FIELD.y1 - 2);
    q.px = q.x; q.py = q.y; q.vx = 0; q.vy = 0;
  }
  for (let t = 0; t < 2; t++) { m.teams[t].seenShot = b.shotId; m.teams[t].percDelay = 0; }
  m.state = ST.PLAY; m.stateT = 0;
  emit(m, EV.WHISTLE, 0, 0, 0);
}

// The clock reached 0:00 (a penalty kick in flight played out first). A quick match: level in
// its period, golden goal (play goes on); otherwise full time (level again: the shoot-out).
// golden: also after a golden goal's celebration (stepMatch ST.GOAL).
function endHalf(m) {
  if (m.quick && !m.golden && m.score[0] === m.score[1]) { startGolden(m); return; }
  const b = m.ball;
  if (b.owner !== null) { b.owner.holding = false; b.owner = null; }
  clearPlay(m);
  for (let i = 0; i < 10; i++) { m.players[i].charging = false; m.players[i].charge = 0; }
  if (m.half === 1 && !m.quick) {
    m.state = ST.HALFTIME; m.stateT = 0; m.skip = false;
    emit(m, EV.HALF, 0, 0, 0);
  } else {
    m.state = ST.FULLTIME; m.stateT = 0;
    const w = m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : -1;
    if (m.pens && w < 0) m.pensDue = true;     // level: a shoot-out after PEN.startDelay
    for (let i = 0; i < 10; i++) {
      const p = m.players[i];
      if (p.team.idx === w) { p.state = PS.CELEBRATE; p.animT = i * 0.37; }
    }
    emit(m, EV.FULL, w, 0, 0);
  }
}

export function stepMatch(m) {
  const dt = DT;
  m.ev.n = 0;
  m.tick++;
  m.stateT += dt;
  for (let t = 0; t < 2; t++) {
    const tm = m.teams[t], s = tm.ctrl;
    if (s === null || tm.lock < 0) continue;
    if (s.mx !== 0 || s.my !== 0 || s.pass || s.shoot || s.sprint || s.passPressed || s.shootPressed || s.sprintPressed ||
      s.skill || s.skillPressed) tm.idleTicks = 0;
    else if (tm.idleTicks < IDLE_TICKS) tm.idleTicks++;
  }

  switch (m.state) {
    case ST.KICKOFF:
      for (let i = 0; i < 10; i++) { const p = m.players[i]; p.px = p.x; p.py = p.y; }
      m.ball.px = m.ball.x; m.ball.py = m.ball.y; m.ball.pz = m.ball.z;
      if (m.stateT >= MATCH.kickoffDelay) {
        m.state = ST.PLAY; m.stateT = 0;
        clearClaims(m);
        takeBall(m, m.teams[m.kickoffTeam].players[3]);
        emit(m, EV.WHISTLE, 0, 0, 0);
      }
      break;
    case ST.PLAY:
      m.playTicks++;
      for (let t = 0; t < 2; t++) {
        const tm = m.teams[t];
        if (tm.ctrl && tm.lock >= 0 && tm.idleTicks < IDLE_TICKS) m.ctrlTicks[t]++;
      }
      simulate(m, dt, true);
      if (m.state === ST.PLAY && m.drill === null) {      // a drill keeps its own clock
        m.time -= dt;
        // (fouls: a penalty kick in flight is played out first; the half ends after it)
        if (m.time <= 0) { m.time = 0; if (m.fouls === null || !m.pk.flight) endHalf(m); }
      }
      if (m.tactics !== null && m.state === ST.PLAY) cpuTactics(m);   // tactics: the CPU's late changes
      break;
    case ST.GOAL:
      simulate(m, dt, false);
      // (celebrate: a longer goal state, for the celebration)
      if (m.stateT >= (m.cele.on ? MATCH.celebrateDelay : MATCH.goalDelay) && m.drill === null) {
        if (m.golden) { endHalf(m); break; }        // quick: a golden goal ends the match
        if (m.bench !== null) stoppageSubs(m);      // subs: as play restarts
        setupKickoff(m, 1 - m.lastGoalTeam);
      }
      break;
    case ST.DEAD:
      // fouls: a free kick (restart.kind 1) is its set-up and the kick itself, all in DEAD
      // (freekick.js: the call is a still dead ball, as any other)
      if (m.restart.kind === 1) {
        if (m.fk.phase === 0) simulate(m, dt, false);
        stepFreeKick(m, dt);
        break;
      }
      simulate(m, dt, false);
      // (fouls: after a foul in the area the call stands FOUL.delay; the penalty is the set piece ST.PENALTY)
      if (m.stateT >= (m.restart.kind !== 0 ? FOUL.delay : MATCH.deadDelay) && m.drill === null) {
        if (m.bench !== null) stoppageSubs(m);      // subs: as play restarts
        if (m.restart.kind === 2) startPenalty(m); else doRestart(m);
      }
      break;
    case ST.HALFTIME:
      simulate(m, dt, false);
      if (m.stateT >= MATCH.halftimeDelay || (m.skip && m.stateT > 0.6)) {
        m.teams[0].side = -m.teams[0].side; m.teams[1].side = -m.teams[1].side;
        m.half = 2; m.time = m.halfSeconds;
        if (m.stamina) halfRest(m);       // fatigue: half time gives some of it back
        if (m.bench !== null) stoppageSubs(m);      // subs: as the second half kicks off
        setupKickoff(m, 1 - m.firstKick);
      }
      break;
    case ST.PENS:
      stepPens(m, dt);
      break;
    case ST.PENALTY:     // fouls: a penalty's set piece, until the kick
      stepPenalty(m, dt);
      break;
    default:   // FULLTIME: keep the scene alive behind the result screen
      simulate(m, dt, false);
      if (m.pensDue && m.stateT >= PEN.startDelay) startPens(m);
      break;
  }
  if (m.fouls !== null && m.pk.flight) penFlight(m);     // fouls: a penalty kick's flight
  for (let i = 0; i < 10; i++) updateAnim(m.players[i], dt);
}
