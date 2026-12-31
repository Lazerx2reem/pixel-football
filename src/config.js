// Every tunable lives here: view, pitch geometry, physics, kicks, AI skill
// profiles, lighting, camera, audio. (The palette itself is in palette.js.)
// Units: pixels and seconds unless stated otherwise.

export const VIEW_W = 320;
export const VIEW_H = 180;
// Menu screens (career, teams, extras) are drawn into a larger view at the same pixel
// scale: 400 / 320 = 225 / 180 = 1.25, so on screen they come out at 80% of match size.
export const MENU_W = 400;
export const MENU_H = 225;
export const SIM_HZ = 60;
export const DT = 1 / SIM_HZ;
export const MAX_STEPS_PER_FRAME = 5;

// ---- Goal replays (src/replay.js; presentation only, the sim never reads these) ----
// Tick counts are sim ticks (60 per second).
export const REPLAY = {
  ticks: 360,          // the ring: the last 6 s of play, one frame per tick
  startDelay: 0.6,     // seconds of the live GOAL celebration before the replay starts
  before: 150,         // real-speed part: from 2.5 s before the goal ...
  after: 18,           // ... to 0.3 s after it (2.8 s)
  slowBefore: 60,      // slow-motion part: the last 1 s before the goal ...
  slowAfter: 12,       // ... to 0.2 s after it (3 s at 0.4x; 5.8 s in all)
  slow: 0.4,           // slow-motion speed
  minTicks: 30,        // a goal with less than this much play recorded before it: no replay
  skipHold: 0.5,       // seconds OK (ENTER, SPACE, a pad's A, a touch) is held to skip one (src/main.js)
};

// ---- World / pitch geometry -------------------------------------------------
export const WORLD_W = 576;
export const WORLD_H = 352;

export const FIELD = {
  x0: 64, y0: 72, x1: 512, y1: 312,
  cx: 288, cy: 192,
  w: 448, h: 240,
};
export const WALL_PAD = 5;        // boards sit this far outside the painted lines
export const BOARD_H = 9;         // a ball higher than this clears the boards (-> reset; not in the cage)
export const GOAL = { half: 30, depth: 14, height: 18, postR: 1.5 };
export const AREA_R = 46;         // keeper's "D": the only place hands are allowed
export const CENTRE_R = 30;

// ---- Match flow -------------------------------------------------------------
export const MATCH = {
  halfSeconds: 90,
  kickoffDelay: 1.3,
  goalDelay: 3.4,
  celebrateDelay: 4.6,   // the goal state with celebrations on (createMatch celebrate; CELEBRATE below)
  deadDelay: 0.85,
  halftimeDelay: 4.5,
  keeperHold: 0.8,
};

// ---- Players ----------------------------------------------------------------
export const PLAYER = {
  run: 62,
  sprint: 86,
  accel: 560,
  ballRunMul: 0.95,      // carrying the ball costs a little pace...
  ballSprintMul: 0.9,    // ...and more when sprinting, so defenders can catch up
  chargeMoveMul: 0.5,    // winding up a shot slows you down
  radius: 3.5,           // body radius for player/player separation
  controlR: 6.5,         // ball closer than this to the feet can be controlled
  controlZ: 9,           // ...if it is below this height
  dribbleDist: 6,
  trapMaxSpeed: 235,     // faster balls ricochet off outfield players
  interceptMaxSpeed: 170,// opponents of the kicker need a slower ball to kill it dead; else it deflects
  stealR: 7,
  stealCooldown: 0.34,
  stealChance: 0.34,
  stealBehindMul: 0.45,  // nicking it from behind is harder
  stunOnSteal: 0.22,
  stunOnSlide: 0.4,
  slideTime: 0.36,
  slideV0: 165,
  slideV1: 70,
  slideHitR: 7,
  slideRecover: 0.55,
  tackleTrigger: 30,     // pressing K within this range of the ball slides; further away it sprints
  kickCooldown: 0.28,
  kickAnim: 0.22,
  callTime: 0.7,         // career lock mode: how long a call for the ball stays live
};

export const KEEPER = {
  catchR: 8,
  diveCatchR: 11,
  reachZ: 20,
  speed: 66,
  diveSpeed: 150,
  diveTime: 0.3,
  diveRecover: 0.5,
  lineMin: 7,            // how far off the line the keeper stands...
  lineMax: 26,           // ...when the ball is far away
  rushDist: 52,          // comes for the ball when a carrier gets this close
  // Coming out at a breakaway (ai.js keeperThink; docs/specs/keeper-rush-chips.md 1): an opposing
  // carrier within rushFar px of our goal, in front of it (|dy| <= GOAL.half + rushCone x his
  // distance from the line), heading at it (his run, or his facing when slower than rushSlow
  // px/s, within rushCos of the way to goal; rushCosKeep once out) and no outfielder of ours goal
  // side of him in the corridor to the goal (rushLane px either side of his line at the carrier,
  // rushLaneGoal at the goal line).
  rushFar: 160,
  rushCone: 0.6,
  rushCos: 0.55,
  rushCosKeep: 0.3,
  rushSlow: 20,
  rushLane: 10,
  rushLaneGoal: 38,
  rushDelay: 0.5,        // he leaves his line rushDelay x (1 - keeperSkill) s after it starts
  rushOut: 0.3,          // ...to lineMax + rushOut x (rushFar - the carrier's distance) px out
  rushOutMax: 50,        // ...at most, and at least rushGap px short of the carrier...
  rushGap: 24,
  smotherR: 12,          // ...then, within smotherR px of the ball or once it is within smotherDc
  smotherDc: 60,         // ...px of the goal, straight at it (the smother)
  rushShoot: 0.25,       // a CPU carrier's shot score gains this while the keeper is out at him
  // Lobs (a chip in flight, ball.chip; docs/specs/keeper-rush-chips.md 2): he goes back to lobLine
  // px off his line where it crosses. Within lobOff px of the line at the strike: as soon as he
  // has seen it, at full pace. Further out: lobRead x (1.6 - keeperRead) s after the strike, then
  // backpedalling at backMul x his speed (backwards is slower).
  lobOff: 28,
  lobLine: 3,
  lobRead: 0.45,
  backMul: 0.5,
  // An incoming shot (ai.js shotThink; docs/specs/keeper-long-shots.md): he stays on his feet when
  // he can run to where it crosses before it gets there (his reach on foot counts his catch
  // radius less feetSpare px); else he dives once it is diveLead s from him, the dive only as
  // long as the gap.
  feetSpare: 2,
  diveLead: 0.28,
  // ...and a shot struck from further away is easier to hold (match.js keeperTouch): his save
  // chance gains farHands x (the shooter's distance from him - farFrom) / (farTo - farFrom),
  // 0 to farHands.
  farHands: 0.27,
  farFrom: 100,
  farTo: 170,
};

// ---- Ball -------------------------------------------------------------------
export const BALL = {
  radius: 2.5,
  gravity: 260,
  rollDecel: 26,         // constant ground deceleration (px/s^2)
  groundDrag: 0.55,      // velocity-proportional ground drag (1/s)
  airDrag: 0.12,
  bounce: 0.52,          // vertical restitution
  bounceGrip: 0.82,      // horizontal speed kept on a bounce
  wallRest: 0.62,
  cageNetRest: 0.3,      // cage (createMatch cage): the net above a goal, softer than the walls
  postRest: 0.6,
  netDamp: 9,
  curve: 0.55,           // lateral accel = spin * curve * speed
  spinDecay: 1.3,
};

// ---- Kicks ------------------------------------------------------------------
export const KICK = {
  passBase: 62,
  passPerPx: 0.96,
  passMin: 105,
  passMax: 255,
  passLoftDist: 150,     // passes longer than this are chipped
  passLoftVz: 62,
  pasSpeed: 1.0,         // a pass's pace x (1 + this x (1 - the passer's pas)): a good passer (pas < 1) plays it firmer
  pasSpeedMin: 0.8, pasSpeedMax: 1.25,   // ...within these
  passCone: 0.55,        // cos of the half-angle searched for a receiver
  passLead: 0.75,
  shotMin: 185,
  shotMax: 335,
  shotVzMin: 18,
  shotVzMax: 105,        // full charge from mid-range can sail over the bar
  chargeTime: 0.75,
  humanAimErr: 0.03,     // radians, grows with charge
  humanAimErrCharge: 0.06,
  aimAssistCos: 0.3,
  cornerInset: 6,
  spin: 0.85,
  // Skill moves (humans only: SKILL + SHOOT / SKILL + PASS / SKILL tapped; match.js doShoot,
  // doPass, the one-two). Tuned with the chip / through-ball / one-two checks in
  // tools/engine_test.mjs (check n).
  // The chip (docs/specs/keeper-rush-chips.md 4): the charge sets the flight time to the aim point,
  // chipTMax (no charge) .. chipTMin (full), + chipTPer s per px beyond 100; the horizontal speed
  // covers the distance in that time (air drag included) and vz is solved so the ball is
  // chipLineZ px up when it gets there (at goal: under the bar, over a keeper well off his line;
  // a chip not at goal lands on its aim point).
  chipTMin: 0.72,
  chipTMax: 1.12,
  chipTPer: 0.0012,
  chipLineZ: 13,
  chipErrMul: 1.25,      // ...aim error = a normal shot's x this
  throughLead: 1.5,      // through-ball: lead on the receiver's run (passLead 0.75)...
  throughAhead: 26,      // ...plus this far further toward the opponents' goal
  throughSpeedMul: 1.15, // ...at this times the pass speed...
  throughMax: 250,       // ...capped here
  giveGoMax: 90,         // one-two: the nearest outfield mate within this range gets the pass
  giveGoTime: 2.5,       // ...and the move is over this long after it started
};

// ---- Feel: space on the ball and passing (opt-in createMatch option `feel`) -------------
// docs/specs/feel-1-space-and-passing.md. Read only when m.feel is on (every match with a
// human; never CPU v CPU), and only around a human: the CPU defending a human carrier
// (ai.js jockey), a human's passes (match.js doPass), the receiver of a human's pass
// (thinkTeam / humanCmd) and auto-switch. Measured by `npm run measure:feel`.
export const FEEL = {
  // 1 The CPU jockeys a human carrier instead of gluing to him (ai.js jockey, the chaser).
  jockeyNear: 34,        // closer than this to the ball: no sprint (run pace), hold the stand-off;
                         // further off he sprints to the stand-off spot
  standK: 36,            // stand-off (px from the ball, goal-side) = standK x (1 - aggression) x pressDist:
  standMin: 10,          // ...club NORMAL ~22 (the carrier is ~6 px behind the ball), ROOKIE ~30,
  standMax: 30,          // ...EXPERT ~16; kept within [standMin, standMax] (> PLAYER.stealR 7)
  nearGoal: 150,         // the carrier within this of the CPU's goal: ...
  standNearGoal: 0.75,   // ...the stand-off x this, ...
  nearGoalRate: 1.8,     // ...and the commit timer runs this much faster
  stillSpeed: 20,        // the carrier slower than this (px/s) is standing still: ...
  stillRate: 2.0,        // ...the commit timer runs this much faster
  jockeyArrive: 4,       // steering ease-off (px) while jockeying
  commitTime: 0.45,      // a commit: a burst this long straight at the ball (sprint, may slide)
  commitMin: 1.1,        // time between commits drawn from [commitMin, commitMax] s, x the
  commitMax: 2.3,        // ...profile factor (1 - aggression) x pressDist / jfRef, clamped to
  jfRef: 0.6,            // ...[gapMulMin, gapMulMax] (more aggressive / shorter press = more often)
  gapMulMin: 0.5,
  gapMulMax: 1.6,
  commitMinWait: 0.4,    // never sooner than this after he starts jockeying or after a commit
  // 2 A human's passes travel faster (match.js doPass; replaces KICK.passBase/PerPx/Min/Max).
  // 60 px -> 168 px/s, 120 px -> 216, capped at 225 (under PLAYER.trapMaxSpeed 235).
  // Through-balls and the one-two's passes scale from this the same way as from KICK's.
  passBase: 120,
  passPerPx: 0.8,
  passMin: 135,
  passMax: 225,
  // 3 The receiver of a human's pass runs onto it (thinkTeam receiveRun, team.recv).
  recvSprintAt: 0.75,    // sprint when the meeting point needs more than this x his run pace
  recvArrive: 6,         // steering ease-off (px) at the meeting point: he is set when it arrives
  // 4 Aim assist (doPass) for a human pass, and auto-switch.
  aimCos: 3,             // weight of the angle to the stick (KICK: 2)
  laneR: 8,              // an opponent this close to the passer -> lead point segment ...
  laneCost: 1.0,         // ...costs this (once per receiver)
  laneBehind: 0.03,      // ...unless he is behind the passer (segment parameter <= this)
  markR: 10,             // an opponent this close to the receiver ...
  markCost: 0.3,         // ...costs this
  swCooldown: 0.6,       // auto-switch cooldown (match.js SW_COOLDOWN 0.35)
  swLoosePx: 30,         // loose ball: a mate this much nearer (SW_LOOSE_PX 24) ...
  swLooseK: 0.65,        // ...and within this x the selected player's distance (SW_LOOSE_K 0.7)
};

// ---- Penalty shoot-out (src/sim/pens.js; opt-in createMatch option `pens`) -------
// Tuned with `npm run calibrate:pens` (tools/pens_calibrate.mjs) against the bands in
// docs/specs/phase2-1-shootouts.md 1.3.
export const PEN = {
  startDelay: 2.5,       // pause after the full-time whistle before the shoot-out starts
  spotDist: 36,          // penalty spot: this far out from the goal line (inside the D)
  setupTime: 1.0,        // each kick: players placed, nothing moves
  resultTime: 1.5,       // each kick: GOAL! / SAVED! / MISSED! while the ball settles
  aimMax: 10,            // a human taker who never strikes shoots after this (charge 0.5, centre)
  flightMax: 2.0,        // a kick that has not gone in by now is a miss
  aimRate: 3,            // human taker: the aim follows the stick at this rate (aim units / s)
  keeperShuffle: 0.5,    // human keeper: UP/DOWN along the line at this fraction of his speed
  humanErrMul: 1.1,      // human taker's error = the open-play error x p.aim x this
  cpuErrMul: 0.8,        // CPU taker's error = skill.aimErr x p.aim x this
  cpuCorner: 0.75,       // CPU taker: chance of a corner (else a side 1/2 way, or the centre)
  cpuCentre: 0.1,        // CPU taker: chance of the centre
  cpuChargeMin: 0.7,     // CPU taker: charge drawn in [min, max]
  cpuChargeMax: 1.0,
  cpuRunMin: 0.6,        // CPU taker: run-up (shown as charging) before the strike, s
  cpuRunMax: 1.3,
  readMul: 0.8,          // CPU keeper reads the shot with chance skill.keeperRead x this
  centreBand: 8,         // ...a read shot crossing within this of the centre: he stays
  cpuDiveDelay: 0.03,    // CPU keeper dives (or stays) this long after the strike
  maxRounds: 20,         // kicks per side before the shoot-out is decided at random
};

// ---- Fouls (match.js / pens.js; opt-in createMatch option `fouls`) --------------------------
// docs/specs/phase6-5-fouls.md. Lenient: a challenge on the ball carrier is a foul only with a
// chance, by the angle it comes from (the carrier's facing: from behind most, the side less, the
// front least; linear in the cosine between his facing and the direction to the challenger)
// and, for a slide, its speed. Three kinds of incident (one per slide at most): a slide that
// misses the ball but reaches the carrier's body, a slide that wins the ball through the carrier
// from behind, and a standing challenge from behind. A foul in the fouler's own area is a penalty
// (PEN's set piece at the goal he defends), anywhere else a free kick. Tuned with
// `npm run measure:fouls` (tools/fouls_measure.mjs): CPU v CPU at NORMAL about 2.2 fouls a match
// (the target 1.5-4). Penalties stay rare (the CPU shoots from range and its keeper claims most
// balls in the D: about one in 75 CPU v CPU matches, one in 33 for a human who runs the ball
// into the box), so a challenge in the box counts double (areaMul).
export const FOUL = {
  bodyR: 8,              // a slide that misses the ball reaches the carrier this close (players are kept 7 apart)
  front: 0.05,           // chance of a foul by angle: in front of the carrier...
  side: 0.21,            // ...from the side...
  behind: 0.65,          // ...from behind
  slowMul: 0.5,          // a slide at its slowest (PLAYER.slideV1): the chance x this (x 1 at slideV0)
  missMul: 1,            // kind: a slide that missed the ball and took the carrier
  wonMul: 0.5,           // kind: a slide that won the ball through the carrier from behind
  standMul: 0.3,         // kind: a standing challenge from behind
  areaMul: 2,            // in the fouler's own area (a penalty): the chance x this
  delay: 1.2,            // a penalty: the dead ball after the foul (the PENALTY call) before its set piece
  kickGap: 6,            // a free kick by the fouling side's area: its spot at least this far outside the D
  // A free kick's set-up (src/sim/freekick.js; docs/specs/prio-3-free-kicks.md), in ST.DEAD from the foul:
  fkPlace: 0.5,          // s: the call (everyone stops); then the ball is placed and the players walk to their spots
  fkReady: 2.0,          // s: the whistle; the kick can be taken (a pass or a shot, never a dribble)
  fkDist: 40,            // px: the fouling side stays this far from the ball until the kick (9.15 m on a 105 m pitch, 448 px)
  fkWallFrom: 150,       // px: a spot this close to the fouling side's goal centre gets a wall...
  fkWallN: 2,            // ...of this many outfield players, side by side, fkDist from the ball toward the goal...
  fkWallRoom: 18,        // ...when that leaves them at least this far from the goal centre (room for the keeper)
  fkMateR: 48,           // px: the taker's team-mates' short options, either side of the ball
  fkCpuWait: 0.6,        // s after the whistle: a CPU taker plays his pass
  fkHumanMax: 8,         // s after the whistle: a human who has not played it (and is not charging) has it played for him
};

// ---- Fatigue (match.js tire / halfRest; opt-in createMatch option `stamina`) ----------------
// docs/specs/phase6-6a-fatigue-tactics.md. Each player's p.sta (1 fresh .. floor) joins the
// speed product (match.js updatePlayer, every AI copy of it in ai.js). It changes only while the
// clock runs (ST.PLAY), per second of play: sprinting (the sprint button on and moving faster
// than runFrom, or sliding / diving) drains `sprint`, running (faster than runFrom) drains `run`,
// anything slower recovers `rest`. Keepers drain x `keeper`. Half time gives back `half` of what
// is missing. Tuned with `npm run measure:stamina` (tools/stamina_measure.mjs). Slowed on the
// user's word after playing a career ("decreases very quickly ... it should be a bit gradual or
// slower"): sprint was 0.0019 and run 0.00012, which emptied a constant sprinter's bar by half
// time and again by the hour. Now a player who sprints nearly all the time has about half his bar
// at half time and a fifth of it at the end (0.93, then 0.88: he never reaches the floor in a
// match), one who mixes running and sprinting ends near 0.98, the CPU's outfielders between 0.96
// (CPU v CPU) and 0.98 (against a human).
export const STAMINA = {
  floor: 0.85,           // a fully tired player is 15% slower
  sprint: 0.0010,        // drain per second of sprinting
  run: 0.00007,          // drain per second of running
  rest: 0.0007,          // recovery per second walking or standing
  runFrom: 40,           // px/s: faster than this is running (or sprinting, with the button on)
  keeper: 0.25,          // keepers drain this fraction
  half: 0.35,            // half time gives back this share of what is missing
};

// ---- In-match tactics (match.js cpuTactics / setTactic; opt-in createMatch option `tactics`) ---
// Three profiles per side (career's TACTICS: 0 DEFENSIVE, 1 BALANCED, 2 ATTACKING), built before
// kick-off; a change only points team.skill at another one. The CPU's side changes its own:
// from lateFrom of the match, losing -> ATTACKING; from holdFrom, winning by exactly one ->
// DEFENSIVE with the chance holdChance (one roll per score); at most cpuMax changes a match.
// noteTicks: how long the HUD shows "<TEAM> GO <TACTIC>" after any change.
export const TACTIC = {
  lateFrom: 0.70,        // share of the match played (both halves)
  holdFrom: 0.85,
  holdChance: 0.6,
  cpuMax: 2,
  noteTicks: 150,        // 2.5 s
};

// ---- Substitutions (match.js stoppageSubs / queueSub; opt-in createMatch option `bench`) --------
// Up to `max` subs a side a match, made only as play restarts after a stoppage: the kick-off after a
// goal or half time, a throw-in, corner, goal kick or free kick, or a penalty's set piece. The
// human's picks (the pause menu's SUBS panel) wait in a queue for that moment. The CPU's side (and a
// career pro's side, whose manager makes them) subs its most tired outfield player for a fresh one
// of the same role: from lateFrom of the match, a player below `tired` stamina, with the chance
// `chance` at each stoppage (one m.rng roll per side and stoppage with a candidate), one at a time.
// bench: players a side at most (each with his own kit sheet: procgen KIT_COUNT). noteTicks: how
// long the HUD shows "SUB: <IN> ON, <OUT> OFF". Measured (tools/subs_measure.mjs, club 1P at NORMAL
// with the casual human, after STAMINA's drain was slowed): a CPU outfielder is near 0.988 at the
// hour and 0.981 at the end, a match has 1 or 2 restarts after 54'; with these values the CPU makes
// 0.75 (fouls off) to 1.1 (fouls on) subs a match, at least one in 3 matches of 5 to 3 of 4, median
// minute 72, the man going off at about 0.98. (`tired` was 0.985 with the faster drain: 0.8 to 0.9
// a match.)
export const SUBS = {
  max: 3,
  bench: 3,
  lateFrom: 0.60,        // share of the match played (both halves)
  tired: 0.990,
  chance: 0.75,
  noteTicks: 180,        // 3 s
};

// ---- Goal celebrations (match.js; opt-in createMatch option `celebrate`) ---------------------
// docs/specs/phase6-7b-celebrations.md. Only in the goal state (MATCH.celebrateDelay long), from
// the existing frames (run, the slide frame FRAME.TACKLE, the CELE hops); no rng, and the kick-off
// puts everyone back as without it. The scorer runs to the corner of the end he scored at (on the
// touchline nearer to him): odd goals of the match he knee-slides into it, even goals he stops
// there and hops with his arms up. His outfield team-mates run to him one after another and hop
// in a ring; the scoring keeper hops where he is; the conceding side walks back to its kick-off
// places, its keeper staying in goal. An own goal: the scoring side hops where it stands.
export const CELEBRATE = {
  inset: 5,              // the corner spot: this far inside the touchline and the goal line
  lead: 26,              // the knee-slide: he runs to the touchline this far short of the spot...
  near: 8,               // ...and slides from within this of that point, toward the spot
  runMax: 1.4,           // ...or after this long running, wherever he is
  slideAt: 40,           // ...or at once if he is this close to the spot when he scores
  slideMin: 20,          // the glide (px): the distance to the spot, kept within these
  slideMax: 28,
  slideTime: 0.6,        // the glide's length (s), slowing evenly to a stop
  pose: 0.35,            // then this long still on his knees (the slide frame) before the hops
  arrive: 3,             // arms up: he stops this close to the spot (or after runMax + 0.4 s)
  ring: 11,              // team-mates stop this far from him (+ 2 px for every other one)...
  ringStep: 60,          // ...this many degrees apart, the first on the line from the corner into the pitch
  mateDelay: 0.1,        // they set off one after another, the nearest first: this long after the
  mateGap: 0.25,         // ...goal, then this long apart
  mateArrive: 2.5,       // a mate hops once this close to his place (and the scorer has stopped)...
  late: 3.6,             // ...or from this long after the goal within lateNear px of it (crowded out)
  lateNear: 6,
  walk: 24,              // the conceding side walks back at this speed (px/s)...
  walkDelay: 0.5,        // ...after standing this long
};

// ---- AI skill profiles ------------------------------------------------------
// The AI plays through the same command struct and kick code as a human and
// only ever reads a *perceived* ball: after any kick it keeps dead-reckoning
// the old trajectory for `reaction` seconds before it "sees" the new one.
// `push` / `drop` move the formation up when we have the ball and back when they have it
// (the stock profiles hold FORMATION.attackPush / defendDrop). Career profiles are built
// with exactly these keys in exactly this order.
export const AI = {
  easy: {
    reaction: 0.40, decide: 0.42, aimErr: 0.20, passErr: 0.13,
    shootThr: 0.60, shootRange: 120, aggression: 0.18, pressDist: 1.25, slide: 0.12,
    speed: 0.9, support: 0.5,
    keeperSkill: 0.48, keeperDive: 0.8, keeperRead: 0.55,
    push: 0.11, drop: 0.07,
  },
  normal: {
    reaction: 0.24, decide: 0.24, aimErr: 0.11, passErr: 0.07,
    shootThr: 0.50, shootRange: 140, aggression: 0.45, pressDist: 1.0, slide: 0.4,
    speed: 0.96, support: 0.8,
    keeperSkill: 0.68, keeperDive: 0.92, keeperRead: 0.8,
    push: 0.11, drop: 0.07,
  },
  hard: {
    reaction: 0.12, decide: 0.12, aimErr: 0.055, passErr: 0.035,
    shootThr: 0.44, shootRange: 155, aggression: 0.8, pressDist: 0.85, slide: 0.8,
    speed: 1.0, support: 1.0,
    keeperSkill: 0.84, keeperDive: 1.0, keeperRead: 1.0,
    push: 0.11, drop: 0.07,
  },
  // Profile used by the human side's AI team-mates and keeper.
  mate: {
    reaction: 0.2, decide: 0.22, aimErr: 0.1, passErr: 0.06,
    shootThr: 0.5, shootRange: 140, aggression: 0.0, pressDist: 1.0, slide: 0,
    speed: 1.0, support: 0.9,
    keeperSkill: 0.7, keeperDive: 0.92, keeperRead: 0.8,
    push: 0.11, drop: 0.07,
  },
};
// Every key a skill profile must have, in the order the profiles above are written.
export const PROFILE_KEYS = [
  'reaction', 'decide', 'aimErr', 'passErr', 'shootThr', 'shootRange', 'aggression', 'pressDist',
  'slide', 'speed', 'support', 'keeperSkill', 'keeperDive', 'keeperRead', 'push', 'drop',
];

// ---- Team AI shape (src/sim/ai.js; docs/specs/prio-2-team-ai.md) ------------------------------
// Loose balls on a human side: the human's player is "going for it" when within looseNear s of
// it or running at the meeting point at looseOn px/s or more; while he is, an AI mate takes it
// only when looseClear s quicker (looseKeep once that mate is already the chaser). When he is not,
// the quickest mate always goes. The auto-switch hand-over (match.js h.lchase) gives way when
// the stick points more than ~60 degrees off the ball (chaseCos) or any button is pressed.
export const TEAMAI = {
  looseClear: 0.3,
  looseKeep: 0.15,
  looseNear: 0.12,
  looseOn: 35,
  chaseCos: 0.5,
  // Support roles (ai.js supportRoles / roleSpot), an outfielder on the ball. adv = progress from
  // our goal line, 0..1 of the pitch length; px are world px.
  anchorGap: 0.26,       // the anchor: this far behind the carrier (adv)...
  pushK: 2,              // ...less by pushK x (the profile's push - FORMATION.attackPush): tactics
  anchorOpp: 0.04,       // ...goal side of their most advanced outfielder by this
  anchorMin: 0.12,       // ...and within these
  anchorMax: 0.52,
  anchorBehind: 0.15,    // his sampled spot must stay this far behind the carrier
  anchorY: 0.35,         // across: centre + this x the carrier's offset from it
  runAhead: 0.2,         // the runner: this far ahead of the carrier (at least his formation spot)...
  runMax: 0.85,
  runY: 0.22,            // ...in the other channel (x the pitch height from the centre)...
  boxFrom: 0.6,          // ...and once the carrier is past this, the far side of the box:
  boxX: 52,              // px out from the goal line
  boxY: 20,              // px off centre
  linkX: 12,             // the link: px ahead of the carrier (a defender: linkBack px behind,
  linkBack: 26,          // and no further up than linkDefMax: the edge of the final third)...
  linkDefMax: 0.66,
  linkY: 46,             // ...and px to the inside (a carrier within linkMid px of the centre:
  linkMid: 20,           // the side the link is on; the runner's channel likewise)
  spotK: 120,            // a sampled spot scores -distance / spotK from the role spot
  lead: 0.3,             // between picks the spot moves with the carrier's run (s of it)
  clearR: 34,            // and stays this many px from the carrier, now and clearT s along his run
  clearT: 0.5,
  // Holding the back (ai.js markAssign / defendThink), the other side on the ball or loose.
  markFrom: 0.5,         // opponents further than this from our goal (adv: in their half) are nobody's man
  trackFrom: 0.5,        // a forward picks up a runner nearer our goal than this and the ball...
  dropK: 3,              // ...deeper with a defensive tactic: + dropK x (drop - FORMATION.defendDrop)
  goalSide: 11,          // a marker stands this many px goal side of his man...
  ballSide: 4,           // ...nudged this many px toward the ball...
  goalMin: 5,            // ...and at least this far nearer our goal line than him...
  markLead: 0.25,        // ...measured from where his man's run takes him in this many s
  markSprint: 24,        // he sprints beyond this from his spot (or when beaten)...
  markArrive: 3,         // ...and eases off only within this of it
  zoneBehind: 0.06,      // a free defender holds at least this far (adv) behind the ball
};

// Formation, normalised to the pitch and written for a team attacking right.
// Index 0 keeper, 1-2 defenders, 3-4 forwards.
export const FORMATION = {
  base: [
    [0.03, 0.50], [0.24, 0.29], [0.24, 0.71], [0.55, 0.30], [0.60, 0.70],
  ],
  kickoff: [
    [0.03, 0.50], [0.22, 0.30], [0.22, 0.70], [0.44, 0.32], [0.44, 0.68],
  ],
  followX: [0, 0.42, 0.42, 0.52, 0.52],
  followY: [0, 0.34, 0.34, 0.28, 0.28],
  attackPush: 0.11,      // reference values; the AI reads them from each profile (push/drop)
  defendDrop: 0.07,
};

// ---- Camera -----------------------------------------------------------------
export const CAMERA = {
  stiffness: 4.5,
  leadX: 0.32,
  leadY: 0.2,
  playerBias: 0.25,
  shakeGoal: 0.5,
  shakePost: 0.18,
};

// ---- Lighting (post shader) -------------------------------------------------
export const LIGHTING = {
  ambient: [0.35, 0.41, 0.64],
  // Four floodlight pools on the pitch: [xNorm, yNorm, radius, intensity]
  pools: [
    [0.25, 0.36, 190, 0.72],
    [0.75, 0.36, 190, 0.72],
    [0.25, 0.70, 190, 0.72],
    [0.75, 0.70, 190, 0.72],
  ],
  poolColor: [1.0, 0.95, 0.80],
  lampRadius: 26,
  lampIntensity: 1.3,
  lampColor: [1.0, 0.97, 0.85],
  ballRadius: 20,
  ballIntensity: 0.4,
  ballColor: [1.0, 1.0, 0.92],
  goalFlashRadius: 120,
  goalFlashColor: [1.0, 0.9, 0.6],
  ditherStrength: 1.0,
};
export const TOWERS = [[150, 62], [426, 62]];   // floodlight tower bases (world px)
export const TOWER_H = 56;

// ---- The indoor cage's look (createMatch cage; procgen.js cagePitch, scene.js _fence) --------
// World px. The far fence (baked into the cage pitch) runs from its top rail down to the far
// kickboard; the front fence (drawn over the play, see Scene._fence) stands frontH px tall on the
// near kickboard. Posts every postStep px, from the left end wall.
export const CAGE = {
  fenceTop: 26,          // the far fence's top rail (world y)
  frontH: 22,            // the front fence's height over the near kickboard
  postStep: 48,          // fence posts' spacing (both fences)
  meshAlpha: 0.45,       // the front fence's dark mesh over the play: subtle
  railAlpha: 0.7,        // its top rail and posts
};

// ---- Kits (palette indices) -------------------------------------------------
export const TEAM_INFO = [
  { name: 'BLUES', chip: 27 },
  { name: 'REDS', chip: 20 },
];

// ---- Audio ------------------------------------------------------------------
export const AUDIO = {
  master: 0.55,
  crowd: 0.16,
  sfx: 0.8,
};
