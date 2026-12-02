// Substitution numbers (createMatch `bench`, config SUBS; docs/specs/phase6-6b-subs.md).
//   node tools/subs_measure.mjs [matches=60]             (npm run measure:subs; not a pass/fail)
//
// Club 1 PLAYER matches as the game builds them (teams.js matchSpec -> matchOpts, then fatigue,
// tactics and the bench as main.js vsCpu adds them; the 3-star mirror at NORMAL) with the scripted
// 'casual' human of tools/stamina_measure.mjs on team 0, from fixed seeds: FOULS on (the setting's
// default) and off. Per row: the stoppages a match has after SUBS.lateFrom (the moments a sub can
// happen), the CPU's subs a match (how many matches with 0 / 1 / 2 / 3), the minute they come and
// the stamina of the player taken off.

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PS, EV, oppGoalX } from '../src/sim/defs.js';
import { FIELD, DT, SUBS } from '../src/config.js';
import { tacticOf } from '../src/career/model.js';
import * as Teams from '../src/teams/teams.js';

const N = parseInt(process.argv[2] || '60', 10);

// tools/stamina_measure.mjs 'casual' (runs at goal and shoots, switches by hand)
function casual(m, slot, bot) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  if (m.state !== ST.PLAY) { bot.chargeT = 0; return; }
  const team = m.teams[0], opp = m.teams[1], p = team.players[team.selected], b = m.ball;
  bot.switchCd -= DT;
  const gx = oppGoalX(team), gy = FIELD.cy;
  if (b.owner === p) {
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9, no = null;
    for (const o of opp.players) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < near) { near = d; no = o; } }
    if (bot.chargeT > 0 || D < 80) {
      if (bot.chargeT === 0) bot.want = 0.2 + 0.3 * ((m.tick * 2654435761 >>> 0) / 4294967296);
      bot.chargeT += DT;
      slot.mx = team.side; slot.my = 0;
      if (bot.chargeT < bot.want) slot.shoot = true; else bot.chargeT = 0;
      return;
    }
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    if (no && near < 30) { const ax = p.x - no.x, ay = p.y - no.y, al = Math.hypot(ax, ay) || 1; dx += (ax / al) * 0.9; dy += (ay / al) * 0.9; }
    slot.mx = dx; slot.my = dy; slot.sprint = near > 22;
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
    for (let i = 1; i < 5; i++) { const q = team.players[i]; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 14) { bd = dd; best = i; } }
    if (best !== team.selected) { slot.passPressed = true; bot.switchCd = 0.5; }
  }
}

const played = (m) => (m.half === 1 ? 0 : 0.5) + (m.halfSeconds - m.time) / m.halfSeconds * 0.5;

function row(name, fouls) {
  const e = Teams.defaultEdits();
  const r = { name, stops: [], subs: [0, 0, 0, 0], mins: [], sta: [], goals: 0 };
  for (let i = 0; i < N; i++) {
    const seed = 8000 + i * 7919, club = i % 2 ? 3 : 11;
    const spec = Teams.matchSpec(e, club, club, [true, false], 2, seed);
    const slot = makeInputSlot(), bot = { chargeT: 0, want: 0, switchCd: 0 };
    const o = Teams.matchOpts(spec, slot, null, false);
    o.feel = true; o.stamina = true; o.tactics = spec.tacSets;
    o.tactic = [tacticOf(spec.tactics[0]), tacticOf(spec.tactics[1])];
    o.bench = spec.bench;
    if (fouls) o.fouls = true;
    const m = createMatch(o);
    const sta = new Float64Array(10);
    let stops = 0, prev = m.state, g = 0;
    while (m.state !== ST.FULLTIME) {
      if (m.state === ST.HALFTIME) m.skip = true;
      casual(m, slot, bot);
      for (let k = 0; k < 10; k++) sta[k] = m.players[k].sta;
      stepMatch(m);
      // a restart after a stoppage (where subs are made), from SUBS.lateFrom
      if (prev !== m.state && (prev === ST.GOAL || prev === ST.DEAD || prev === ST.HALFTIME) && played(m) >= SUBS.lateFrom) stops++;
      for (let k = 0; k < m.ev.n; k++) {
        if (m.ev.type[k] !== EV.SUB || m.ev.y[k] !== 1) continue;
        const gi = m.ev.x[k], mn = m.bench.lmin[m.bench.ln - 1];
        r.mins.push(mn); r.sta.push(sta[gi]);
      }
      prev = m.state;
      if (++g > 60 * 900) throw new Error('match did not finish');
    }
    r.stops.push(stops);
    r.subs[m.bench.made[1]]++;
    r.goals += m.score[0] + m.score[1];
  }
  return r;
}

const med = (a) => { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
console.log(`CPU substitutions, club 1P at NORMAL with the casual human (${N} matches a row; SUBS ${JSON.stringify(SUBS)})`);
for (const [name, fouls] of [['FOULS on', true], ['FOULS off', false]]) {
  const r = row(name, fouls);
  const tot = r.subs[1] + 2 * r.subs[2] + 3 * r.subs[3];
  console.log(`${name.padEnd(10)} goals ${(r.goals / N).toFixed(1)} a match; restarts after ${SUBS.lateFrom * 90}': median ${med(r.stops)} (0 in ${r.stops.filter((x) => x === 0).length})` +
    ` | CPU subs ${(tot / N).toFixed(2)} a match, matches with 0/1/2/3: ${r.subs.join('/')}` +
    ` | minute median ${med(r.mins)} (${Math.min(...r.mins)}..${Math.max(...r.mins)}), stamina off median ${med(r.sta).toFixed(3)} (max ${Math.max(...r.sta).toFixed(3)})`);
}
