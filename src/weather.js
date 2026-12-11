// Weather and time of day (phase 2.4). Pure, no DOM; runs under Node.
//
//   WEATHER = ['CLEAR', 'RAIN', 'SNOW', 'WINDY'], TIMES = ['NIGHT', 'DUSK', 'DAY']
//   conditions(weather, time, seed) -> a plain object with everything the match and the
//     renderer need (an unknown name is taken as CLEAR / NIGHT):
//       weather, time      the names
//       grip               ball friction on the ground (rollDecel and groundDrag x grip):
//                          < 1 the ball skids on (RAIN), > 1 it dies quickly (SNOW)
//       speed              player speed x this
//       windX, windY       constant acceleration on the ball while it is in the air (px/s^2)
//       mud, snow, stripes the pitch texture: 0 / 1 each (procgen.js weatherPitch)
//       particles, count   P_NONE / P_RAIN / P_SNOW / P_LEAF, and how many on screen
//       driftX, fallY      particle velocity (view px/s) before each one's own speed factor
//       ballTint           palette index the ball sprite is tinted with, or -1
//       ambient [r, g, b]  the lighting pass's ambient light
//       pool, lamp         floodlight pool / tower lamp intensity factors
//       cage               0, or 1 for the indoor cage (cageConditions): the cage pitch, its
//                          front fence, no stands or floodlight towers (scene.js)
//     CLEAR + NIGHT is exactly the neutral set: grip 1, speed 1, wind 0, no mud, snow,
//     stripes or particles, LIGHTING.ambient and factors 1 (today's look and feel).
//   cageConditions(seed) -> the indoor cage's conditions (docs/specs/phase6-4-cage.md): CLEAR
//     (no rain, snow or wind indoors) under the hall's lights (time INDOOR, which is not one
//     of the TIMES choices), cage 1. Its engine values are the neutral CLEAR ones.
//   pickWeather(seed) -> { weather, time }: seeded random conditions (career / tournament
//     matches the user plays, and RANDOM on the match-up screen).
//   pitchKey(c) -> string naming the pitch texture c needs ('' for the plain pitch; 'C' for
//     the cage's).
//
// The engine takes the conditions object as createMatch's `weather` option; CPU-vs-CPU
// simulations, calibrations and the attract match never pass one (CLEAR NIGHT).

import { LIGHTING } from './config.js';
import { C } from './palette.js';
import { Rng } from './sim/rng.js';
import { sin as dsin, cos as dcos } from './sim/dmath.js';   // never Math.sin etc. (7.3): the wind feeds the match

export const WEATHER = ['CLEAR', 'RAIN', 'SNOW', 'WINDY'];
export const TIMES = ['NIGHT', 'DUSK', 'DAY'];
export const INDOOR = 'INDOOR';      // the cage's light (cageConditions); not a TIMES choice
export const P_NONE = 0, P_RAIN = 1, P_SNOW = 2, P_LEAF = 3;
export const MAX_PARTICLES = 160;

// Feel, per weather. Measured in tools/engine_test.mjs (check o): a ball rolled at 200 px/s
// travels ~221 px on a CLEAR pitch, ~1 / grip times that in RAIN / SNOW.
export const WX = {
  CLEAR: { grip: 1, speed: 1, wind: 0 },
  RAIN: { grip: 0.78, speed: 0.97, wind: 0 },
  SNOW: { grip: 1.45, speed: 0.93, wind: 0 },
  WINDY: { grip: 1, speed: 1, wind: 30 },
};

// Light, per time of day: ambient, floodlight pools, tower lamps.
const LIGHT = {
  NIGHT: { ambient: LIGHTING.ambient, pool: 1, lamp: 1 },
  DUSK: { ambient: [0.66, 0.5, 0.5], pool: 0.75, lamp: 1 },
  DAY: { ambient: [1.0, 1.0, 0.96], pool: 0.12, lamp: 0.2 },
  // the cage: an even, cool hall light from the roof (no towers: lamp 0) and softer pools
  INDOOR: { ambient: [0.7, 0.74, 0.84], pool: 0.42, lamp: 0 },
};
const RAIN_DARK = 0.84;     // RAIN: overcast, the ambient light x this

// Odds for pickWeather (cumulative thresholds).
const PICK_W = [0.4, 0.65, 0.8, 1];       // CLEAR 40%, RAIN 25%, SNOW 15%, WINDY 20%
const PICK_T = [0.5, 0.75, 1];            // NIGHT 50%, DUSK 25%, DAY 25%

function pick(cum, v) {
  for (let i = 0; i < cum.length; i++) if (v < cum[i]) return i;
  return cum.length - 1;
}

export function pickWeather(seed) {
  const r = new Rng(((seed | 0) ^ 0x5eed7) || 1);
  r.next();
  return { weather: WEATHER[pick(PICK_W, r.next())], time: TIMES[pick(PICK_T, r.next())] };
}

export function conditions(weather, time, seed) {
  const w = WX[weather] ? weather : 'CLEAR', t = LIGHT[time] ? time : 'NIGHT';
  const f = WX[w], L = LIGHT[t];
  const c = {
    weather: w, time: t,
    grip: f.grip, speed: f.speed, windX: 0, windY: 0,
    mud: w === 'RAIN' ? 1 : 0, snow: w === 'SNOW' ? 1 : 0, stripes: t === 'DAY' ? 1 : 0,
    particles: P_NONE, count: 0, driftX: 0, fallY: 0, ballTint: -1,
    ambient: [L.ambient[0], L.ambient[1], L.ambient[2]], pool: L.pool, lamp: L.lamp,
    cage: 0,
  };
  if (f.wind > 0) {
    // A seeded direction, mostly along the pitch (it matters most for shots and long balls).
    const r = new Rng(((seed | 0) ^ 0x3a17) || 1);
    r.next();
    const a = (r.next() < 0.5 ? 0 : Math.PI) + (r.next() * 2 - 1) * 0.6;
    c.windX = dcos(a) * f.wind; c.windY = dsin(a) * f.wind;
  }
  if (w === 'RAIN') {
    c.particles = P_RAIN; c.count = 150; c.driftX = 24; c.fallY = 290;
    for (let i = 0; i < 3; i++) c.ambient[i] *= RAIN_DARK;
  } else if (w === 'SNOW') {
    c.particles = P_SNOW; c.count = 120; c.driftX = 8; c.fallY = 26;
    c.ballTint = C.ORANGE;           // an orange ball on a white pitch, as in real snow games
  } else if (w === 'WINDY') {
    c.particles = P_LEAF; c.count = 32; c.driftX = (c.windX < 0 ? -1 : 1) * 130; c.fallY = 14;
  }
  return c;
}

export function cageConditions(seed) {
  const c = conditions('CLEAR', INDOOR, seed);
  c.cage = 1;
  return c;
}

export function pitchKey(c) {
  if (!c || (!c.mud && !c.snow && !c.stripes && !c.cage)) return '';
  return (c.mud ? 'M' : '') + (c.snow ? 'S' : '') + (c.stripes ? 'D' : '') + (c.cage ? 'C' : '');
}
