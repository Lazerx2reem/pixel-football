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

// ---- World / pitch geometry -------------------------------------------------
export const WORLD_W = 576;
export const WORLD_H = 352;

export const FIELD = {
  x0: 64, y0: 72, x1: 512, y1: 312,
  cx: 288, cy: 192,
  w: 448, h: 240,
};
export const WALL_PAD = 5;        // boards sit this far outside the painted lines
export const BOARD_H = 9;         // a ball higher than this clears the boards (-> reset)
export const GOAL = { half: 30, depth: 14, height: 18, postR: 1.5 };
export const AREA_R = 46;         // keeper's "D": the only place hands are allowed
export const CENTRE_R = 30;

// ---- Match flow -------------------------------------------------------------
export const MATCH = {
  halfSeconds: 90,
  kickoffDelay: 1.3,
  goalDelay: 3.4,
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
