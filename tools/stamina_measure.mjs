// Fatigue numbers (createMatch `stamina`, config STAMINA; docs/specs/phase6-6a-fatigue-tactics.md).
//   node tools/stamina_measure.mjs [matches=60]          (npm run measure:stamina; not a pass/fail)
//
// Whole matches with stamina on, from fixed seeds. Per row: how players spend the time the clock
// runs (sprinting / running / walking or standing, as tire() in match.js counts it) and their
// stamina (p.sta) at minutes 30, 45 (before half time), 46 (after it), 60, 75 and 90, as a mean
// over the players of the row (min..max at 90). Rows:
//   CPU v CPU at NORMAL (the stock profiles), by role: keepers, defenders, forwards
//   a club match at NORMAL (3-star mirror, as the game builds it) with the scripted 'casual'
//     human of tools/sim_matches.mjs: his side's outfielders (he switches between them) and the
//     CPU's outfielders
//   a career pro in lock mode (the human only ever plays player 3), scripted two ways:
//     'sprinter' holds SPRINT all the time; 'mixed' sprints to a ball the other side has or a
//     loose one, and into space on the ball, and runs otherwise. The minute the floor is first
//     reached.
// Target (the spec): the sprinter reaches the floor around the hour mark; a player who mixes
// running and sprinting ends near 0.92-0.95.

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PS, oppGoalX } from '../src/sim/defs.js';
import { FIELD, DT, STAMINA, AI } from '../src/config.js';
import * as Teams from '../src/teams/teams.js';

const N = parseInt(process.argv[2] || '60', 10);
const MARKS = [30, 45, 46, 60, 75, 90];

function minuteOf(m) {
  const hs = m.halfSeconds;
  return (m.half === 2 ? 45 : 0) + (hs - m.time) / hs * 45;
}

// What tire() counts this tick for p (0 sprint, 1 run, 2 walk / stand).
function kind(p) {
  const v2 = p.vx * p.vx + p.vy * p.vy, R = STAMINA.runFrom;
  if (p.state === PS.SLIDE || p.state === PS.DIVE || (p.cmd.sprint && v2 > R * R)) return 0;
  return v2 > R * R ? 1 : 2;
}

// tools/sim_matches.mjs 'casual' (runs at goal and shoots, switches by hand)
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

// A lock-mode pro (player 3 of team 0): on the ball he runs at goal and shoots from 80 px; off it
// he goes to the ball when it is loose or the other side has it, else to a spot ahead of it.
// 'sprinter': SPRINT held all the time; 'mixed': SPRINT only to a ball further than 30 px he
// does not have (not when his side has it: then he runs to a spot ahead), or on the ball with
// nobody within 40 px.
function pro(m, slot, bot, style) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  if (m.state !== ST.PLAY) { bot.chargeT = 0; return; }
  const team = m.teams[0], opp = m.teams[1], p = team.players[3], b = m.ball;
  const gx = oppGoalX(team), gy = FIELD.cy;
  if (b.owner === p) {
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9;
    for (const o of opp.players) near = Math.min(near, Math.hypot(o.x - p.x, o.y - p.y));
    if (bot.chargeT > 0 || D < 80) {
      bot.chargeT += DT; slot.mx = team.side;
      if (bot.chargeT < 0.35) slot.shoot = true; else bot.chargeT = 0;
      return;
    }
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1;
    slot.mx = dx / dl; slot.my = dy / dl;
    slot.sprint = style === 'sprinter' || near > 40;
    return;
  }
  bot.chargeT = 0;
  const ours = b.owner !== null && b.owner.team === team;
  const tx = ours ? Math.min(Math.max(b.x + team.side * 60, FIELD.x0 + 20), FIELD.x1 - 20) : b.x;
  const ty = ours ? (b.y < FIELD.cy ? b.y + 40 : b.y - 40) : b.y;
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy);
  if (d > 4) { slot.mx = dx / d; slot.my = dy / d; }
  slot.sprint = style === 'sprinter' || (d > 30 && !ours);
  if (!ours && d < 12 && b.owner !== null && ((m.tick / 30) | 0) % 3 === 0) slot.passPressed = true;  // call / nothing
}

function newRow() { return { n: 0, k: [0, 0, 0], at: MARKS.map(() => 0), min90: 1, max90: 0, floorMin: [], }; }

// Plays one match; `groups` maps a player to the row he counts in (or null).
function run(m, rows, groupOf, drive) {
  const next = MARKS.map(() => true);
  const floorAt = new Float64Array(10).fill(-1);
  let g = 0;
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME) m.skip = true;
    if (drive) drive(m);
    const live = m.state === ST.PLAY;
    stepMatch(m);
    const mn = minuteOf(m);
    if (live) {
      for (let i = 0; i < 10; i++) {
        const r = groupOf(m.players[i]);
        if (r) r.k[kind(m.players[i])]++;
        if (floorAt[i] < 0 && m.players[i].sta <= STAMINA.floor) floorAt[i] = mn;
      }
    }
    for (let j = 0; j < MARKS.length; j++) {
      const at = MARKS[j];
      // 45: the last tick of the first half; 46: the first live tick after half time
      const hit = at === 45 ? m.half === 1 && m.state === ST.HALFTIME : at === 46 ? m.half === 2 && m.state === ST.PLAY : at === 90 ? m.state === ST.FULLTIME : mn >= at && (at < 45 ? m.half === 1 : m.half === 2);
      if (next[j] && hit) {
        next[j] = false;
        for (let i = 0; i < 10; i++) { const r = groupOf(m.players[i]); if (r) r.at[j] += m.players[i].sta; }
      }
    }
    if (++g > 60 * 900) throw new Error('match did not finish');
  }
  for (let i = 0; i < 10; i++) {
    const r = groupOf(m.players[i]);
    if (!r) continue;
    r.n++;
    r.min90 = Math.min(r.min90, m.players[i].sta); r.max90 = Math.max(r.max90, m.players[i].sta);
    r.floorMin.push(floorAt[i]);
  }
}

const rows = [];
const row = (name) => { const r = newRow(); r.name = name; rows.push(r); return r; };

// CPU v CPU at NORMAL
{
  const gk = row('CPU v CPU NORMAL: keepers'), df = row('CPU v CPU NORMAL: defenders'), fw = row('CPU v CPU NORMAL: forwards');
  for (let i = 0; i < N; i++) {
    const m = createMatch({ mode: 'demo', seed: 7000 + i * 7919, stamina: true });
    run(m, rows, (p) => (p.keeper ? gk : p.idx < 3 ? df : fw), null);
  }
}
// a club match at NORMAL with the casual human
{
  const e = Teams.defaultEdits();
  const hu = row("club 1P NORMAL: the casual human's outfielders"), cpu = row('club 1P NORMAL: the CPU outfielders');
  for (let i = 0; i < N; i++) {
    const seed = 8000 + i * 7919, club = i % 2 ? 3 : 11;
    const spec = Teams.matchSpec(e, club, club, [true, false], 2, seed);
    const slot = makeInputSlot(), bot = { chargeT: 0, want: 0, switchCd: 0 };
    const o = Teams.matchOpts(spec, slot, null, false);
    o.feel = true; o.stamina = true;
    const m = createMatch(o);
    run(m, rows, (p) => (p.keeper ? null : p.team.idx === 0 ? hu : cpu), (mm) => casual(mm, slot, bot));
  }
}
// a career pro in lock mode
for (const style of ['sprinter', 'mixed']) {
  const r = row(`career pro (lock mode), ${style}`);
  for (let i = 0; i < N; i++) {
    const slot = makeInputSlot(), bot = { chargeT: 0 };
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 9000 + i * 7919, ctrl0: slot, lock: [3, -1], stamina: true, feel: true });
    run(m, rows, (p) => (p.team.idx === 0 && p.idx === 3 ? r : null), (mm) => pro(mm, slot, bot, style));
  }
}

const pct = (r, k) => (100 * r.k[k] / (r.k[0] + r.k[1] + r.k[2])).toFixed(0).padStart(3);
console.log(`stamina over a full match (${N} matches a row; STAMINA ${JSON.stringify(STAMINA)})`);
console.log('row                                              sprint  run  walk |   30\'   45\'   46\'   60\'   75\'   90\'  (90\' min..max)  floor reached');
for (const r of rows) {
  const at = r.at.map((v) => (v / r.n).toFixed(3)).join('  ');
  const fl = r.floorMin.filter((x) => x >= 0);
  const fls = fl.length ? `${fl.length}/${r.floorMin.length}, first at ${(fl.reduce((a, b) => a + b, 0) / fl.length).toFixed(0)}' (median ${fl.sort((a, b) => a - b)[fl.length >> 1].toFixed(0)}')` : 'never';
  console.log(`${r.name.padEnd(48)} ${pct(r, 0)}%  ${pct(r, 1)}%  ${pct(r, 2)}% | ${at}  (${r.min90.toFixed(3)}..${r.max90.toFixed(3)})  ${fls}`);
}
