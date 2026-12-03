// The CPU bot that play-tests challenge mode (tools/challenge_test.mjs): a scripted human on the
// real input slot (the keyboard's path), playing a whole challenge headless in Node the way the
// game sets it up (src/challenge/logic.js challengeSpec / challengeOpts / prepareMatch / keepOff,
// the challenge's weather, auto-switch on as the setting's default).
//
// The bot is tools/sim_matches.mjs's 'sharp' stand-in (runs at goal, shoots for the far corner,
// passes under pressure, slide-tackles, switches by hand) plus what the challenges ask for:
// chips (SKILL held while charging a shot when the keeper is off his line; more often when a
// challenge's stars want chips) and the shoot-out (the taker aims for a corner and charges; the
// keeper guesses a side at the strike, right as often as a person reading the run-up).
// Deterministic: every choice comes from the match tick and the bot's own seed.
//
//   playChallenge(ch, seed, { edits?, trace? }) -> { end, stars, m }   (trace(m) after every tick)

import { createMatch, stepMatch, makeInputSlot, matchOver } from '../src/sim/match.js';
import { ST, PS, oppGoalX } from '../src/sim/defs.js';
import { PK } from '../src/sim/pens.js';
import { FIELD, DT, PEN } from '../src/config.js';
import { conditions, cageConditions } from '../src/weather.js';
import * as T from '../src/teams/teams.js';
import { challengeSpec, challengeOpts, prepareMatch, keepOff, endState, starsFor } from '../src/challenge/logic.js';

// a hash of the tick and the bot's seed in 0..1
function h01(bot, k) { return (Math.imul((bot.seed ^ Math.imul(k, 0x9e3779b1)) >>> 0, 2654435761) >>> 0) / 4294967296; }

export function makeBot(seed, wantChips) {
  return { seed: seed | 0, chargeT: 0, want: 0, chip: false, tackleCd: 0, switchCd: 0, passCd: 0, wantChips: !!wantChips, pkDir: 1, pkKick: -1 };
}

function clear(slot) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false; slot.skill = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false; slot.skillPressed = false;
}

function pens(m, slot, bot) {
  const pk = m.pk, b = m.ball;
  if (pk === null) return;
  const k = pk.taken[0] * 2 + pk.taken[1];
  if (pk.kt === 0 && pk.humanT && pk.phase === PK.AIM) {
    if (bot.pkKick !== k) { bot.pkKick = k; bot.pkDir = h01(bot, m.tick) < 0.5 ? -1 : 1; bot.want = 0.75 + 0.25 * h01(bot, m.tick + 7); }
    slot.my = bot.pkDir;
    slot.shoot = pk.t > 0.35 && !(pk.taker.charging && pk.taker.charge >= bot.want);
    return;
  }
  if (pk.kt === 1 && pk.humanK && pk.phase === PK.FLIGHT && pk.t < DT * 1.5 && b.vx > 1) {
    // at the strike: the right way 40% of the time (a read of the run-up), else a guess
    const dy = b.y + b.vy * (FIELD.x1 - b.x) / b.vx - FIELD.cy;
    const read = h01(bot, m.tick + 3) < 0.4;
    const dir = read ? (dy > PEN.centreBand ? 1 : dy < -PEN.centreBand ? -1 : 0) : (h01(bot, m.tick + 5) < 0.5 ? -1 : 1);
    if (dir !== 0) { slot.my = dir; slot.passPressed = true; }
  }
}

export function driveBot(m, slot, bot) {
  clear(slot);
  if (m.state === ST.PENS) { pens(m, slot, bot); return; }
  if (m.state !== ST.PLAY) { bot.chargeT = 0; return; }
  const team = m.teams[0], opp = m.teams[1], p = team.players[team.selected], b = m.ball;
  bot.tackleCd -= DT; bot.switchCd -= DT; bot.passCd -= DT;
  const gx = oppGoalX(team), gy = FIELD.cy;

  if (b.owner === p) {
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9, no = null;
    for (const o of opp.players) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < near) { near = d; no = o; } }
    const k = opp.players[0];
    const kOut = Math.abs(k.x - gx);                 // the keeper off his line
    if (bot.chargeT === 0 && (D < 105 || (bot.wantChips && D < 125 && kOut > 16))) {
      // a chip over a keeper off his line (often when the stars want chips), else a driven shot
      bot.chip = kOut > 14 && D > 50 && h01(bot, m.tick) < (bot.wantChips ? 0.85 : 0.12);
      bot.want = bot.chip ? 0.35 + 0.35 * Math.min(1, D / 130) : 0.32;
    }
    if (bot.chargeT > 0 || D < 105 || (bot.wantChips && D < 125 && kOut > 16)) {
      bot.chargeT += DT;
      slot.mx = team.side;
      slot.my = bot.chip ? 0 : (k.y > gy ? -1 : 1);
      slot.skill = bot.chip;
      if (bot.chargeT < bot.want) slot.shoot = true;
      else bot.chargeT = 0;        // release this tick
      return;
    }
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    if (no && near < 30) {
      const ax = p.x - no.x, ay = p.y - no.y, al = Math.hypot(ax, ay) || 1;
      dx += (ax / al) * 0.9; dy += (ay / al) * 0.9;
    }
    slot.mx = dx; slot.my = dy; slot.sprint = near > 22;
    if (near < 16 && bot.passCd <= 0) { slot.passPressed = true; bot.passCd = 0.4; }
    return;
  }
  bot.chargeT = 0;
  const lead = Math.min(0.35, Math.hypot(b.x - p.x, b.y - p.y) / 120);
  const tx = b.x + b.vx * lead, ty = b.y + b.vy * lead;
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy) || 1;
  slot.mx = dx / d; slot.my = dy / d; slot.sprint = true;
  const theirs = b.owner === null || b.owner.team !== team;
  if (theirs && bot.switchCd <= 0) {
    let best = team.selected, bd = d;
    for (let i = 1; i < 5; i++) {
      const q = team.players[i];
      if (q.off) continue;
      const dd = Math.hypot(q.x - b.x, q.y - b.y);
      if (dd < bd - 14) { bd = dd; best = i; }
    }
    if (best !== team.selected) { slot.passPressed = true; bot.switchCd = 0.5; }
  }
  if (b.owner && b.owner.team !== team && d < 18 && d > 7 && bot.tackleCd <= 0 && p.state === PS.NORMAL) {
    slot.sprintPressed = true; bot.tackleCd = 1.2;
  }
}

// One challenge played by the bot from the kick-off to match over (a shoot-out included).
export function playChallenge(ch, seed, opt) {
  const o2 = opt || {};
  const edits = o2.edits || T.defaultEdits();
  const spec = challengeSpec(ch, edits, seed);
  const slot = makeInputSlot();
  const o = challengeOpts(ch, spec, slot, true, o2.fouls !== false);   // fouls on, as the FOULS setting's default
  o.weather = ch.cage ? cageConditions(seed) : conditions(ch.weather, ch.time, seed);
  const m = createMatch(o);
  prepareMatch(m, ch);
  const bot = makeBot(seed * 7 + 3, ch.rules.some((r) => r.k === 'chips'));
  let g = 0;
  while (!matchOver(m)) {
    if (m.state === ST.HALFTIME) m.skip = true;
    driveBot(m, slot, bot);
    stepMatch(m);
    keepOff(m);
    if (o2.trace) o2.trace(m);
    if (++g > 60 * 900) throw new Error(`challenge ${ch.id} did not finish (seed ${seed})`);
  }
  const end = endState(m, ch);
  return { end, stars: starsFor(ch, end), m };
}
