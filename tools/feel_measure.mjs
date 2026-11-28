// Feel measurement: space on the ball and passing (docs/specs/feel-1-space-and-passing.md).
//   node tools/feel_measure.mjs [matchesPerRow=160] [--levels 0,2,4] [--feel '{"standK":30}']
//   (npm run measure:feel; --feel merges overrides into config FEEL, for tuning only)
//
// A scripted human (team 0, through the real input slot) plays club matches as the game builds
// them (Teams.matchSpec / matchOpts: mateProfile + mateDefend + autoSwitch on; 3-star mirrors,
// HOL v HOL and CRG v CRG) against the CPU at each level, with the createMatch option `feel`
// off and on. Seeds 9100 + i * 7919, the same for every row.
// The bot: dribbles at goal veering away from the nearest opponent, shoots inside 80 px, and
// passes - when an opponent is within 16 px (40% a check) or after holding it 1-3 s - pointing
// the stick at a team-mate (the most advanced one half the time, else a random one) with up to
// +-0.3 rad of error; after a pass it keeps that stick for 0.25 s (a human's reaction) before
// chasing the ball; it switches by hand when a mate is clearly nearer a loose / their ball.
// Measured (a "human carrier" = the ball owner is the selected player of team 0):
//   space    mean distance from the human carrier to the nearest opponent while he has it (px)
//   keep     mean time a human keeps the ball per possession spell (s)
//   steals   steals / slide tackles against the human carrier per minute of play (EV.STEAL)
//   pass%    human passes that reach a team-mate (their next owner is ours)
//   assist%  of those, the share received with the receive assist on (team.recv)
//   blocked% human passes whose receiver had an opponent within 8 px of the lane from the passer
//            to his lead point (not behind the passer) at the kick
//   auto/min automatic switches per minute of play (SWITCH events the bot did not ask for)
// No bands: this is the evidence for the feel tuning, re-run after more feedback.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, EV, oppGoalX } from '../src/sim/defs.js';
import { FIELD, DT, KICK, FEEL } from '../src/config.js';
import * as T from '../src/teams/teams.js';

const MIRRORS = [3, 11];

function rnd(bot) { bot.s = (Math.imul(bot.s, 1103515245) + 12345) >>> 0; return (bot.s >>> 8) / 16777216; }
function makeBot(seed) { return { s: (seed >>> 0) || 1, chargeT: 0, want: 0, switchCd: 0, holdT: 0, passAt: 2, checkT: 0, after: 0, ax: 0, ay: 0 }; }

// returns true when it pressed PASS as a switch (no ball)
function driveBot(m, slot, bot) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  if (m.state !== ST.PLAY) { bot.chargeT = 0; bot.after = 0; return false; }
  const team = m.teams[0], opp = m.teams[1], p = team.players[team.selected], b = m.ball;
  bot.switchCd -= DT; bot.checkT -= DT;
  const gx = oppGoalX(team), gy = FIELD.cy;
  if (b.owner === p) {
    bot.after = 0;
    bot.holdT += DT;
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9, no = null;
    for (const o of opp.players) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < near) { near = d; no = o; } }
    if (bot.chargeT > 0 || D < 80) {
      if (bot.chargeT === 0) bot.want = 0.2 + 0.3 * rnd(bot);
      bot.chargeT += DT;
      slot.mx = team.side; slot.my = 0;
      if (bot.chargeT < bot.want) slot.shoot = true; else { bot.chargeT = 0; bot.holdT = 0; }
      return false;
    }
    let pass = bot.holdT > bot.passAt;
    if (!pass && near < 16 && bot.checkT <= 0) { bot.checkT = 0.3; pass = rnd(bot) < 0.4; }
    if (pass && bot.holdT > 0.15) {
      // point at a mate: the most advanced (half the time) or a random one, with error
      let tgt = null;
      if (rnd(bot) < 0.5) {
        let best = -1e9;
        for (let i = 1; i < 5; i++) { const q = team.players[i]; if (q === p) continue; const a = (q.x - p.x) * team.side; if (a > best && Math.hypot(q.x - p.x, q.y - p.y) > 25) { best = a; tgt = q; } }
      }
      if (!tgt) { let k = 1 + Math.floor(rnd(bot) * 4); if (team.players[k] === p) k = k === 4 ? 1 : k + 1; tgt = team.players[k]; }
      const e = (rnd(bot) * 2 - 1) * 0.3;
      const dx = tgt.x - p.x, dy = tgt.y - p.y, l = Math.hypot(dx, dy) || 1;
      const ux = dx / l, uy = dy / l, cs = Math.cos(e), sn = Math.sin(e);
      bot.ax = ux * cs - uy * sn; bot.ay = ux * sn + uy * cs;
      slot.mx = bot.ax; slot.my = bot.ay; slot.pass = true; slot.passPressed = true;
      bot.holdT = 0; bot.passAt = 1 + 2 * rnd(bot); bot.after = 0.25;
      return false;
    }
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    if (no && near < 30) {
      const ax = p.x - no.x, ay = p.y - no.y, al = Math.hypot(ax, ay) || 1;
      dx += (ax / al) * 0.9; dy += (ay / al) * 0.9;
    }
    slot.mx = dx; slot.my = dy; slot.sprint = near > 22;
    return false;
  }
  bot.chargeT = 0; bot.holdT = 0;
  if (bot.after > 0) {
    // just passed: the stick is still where the pass went
    bot.after -= DT;
    slot.mx = bot.ax; slot.my = bot.ay;
    return false;
  }
  const lead = Math.min(0.35, Math.hypot(b.x - p.x, b.y - p.y) / 120);
  const tx = b.x + b.vx * lead, ty = b.y + b.vy * lead;
  const dx = tx - p.x, dy = ty - p.y, d = Math.hypot(dx, dy) || 1;
  slot.mx = dx / d; slot.my = dy / d; slot.sprint = true;
  const theirs = b.owner === null || b.owner.team !== team;
  const ourPass = b.owner === null && m.passTarget !== null && m.passTarget.team === team;
  if (theirs && !ourPass && bot.switchCd <= 0) {
    let best = team.selected, bd = d;
    for (let i = 1; i < 5; i++) { const q = team.players[i]; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 14) { bd = dd; best = i; } }
    if (best !== team.selected) { slot.passPressed = true; bot.switchCd = 0.5; return true; }
  }
  return false;
}

// an opponent within FEEL.laneR of passer -> receiver's lead point (not behind the passer)
function laneBlocked(m, p, q) {
  const d = Math.hypot(q.x - p.x, q.y - p.y);
  const ld = (d / Math.min(Math.max(FEEL.passBase + FEEL.passPerPx * d, FEEL.passMin), FEEL.passMax)) * KICK.passLead;
  const lx = q.x + q.vx * ld - p.x, ly = q.y + q.vy * ld - p.y, l2 = lx * lx + ly * ly;
  for (const o of m.teams[1 - p.team.idx].players) {
    const ox = o.x - p.x, oy = o.y - p.y;
    let u = l2 > 1e-6 ? (ox * lx + oy * ly) / l2 : 0;
    if (u <= FEEL.laneBehind) continue;
    if (u > 1) u = 1;
    if (Math.hypot(ox - lx * u, oy - ly * u) < FEEL.laneR) return true;
  }
  return false;
}

function playOne(e, level, i, feel) {
  const id = MIRRORS[i % 2], seed = 9100 + i * 7919;
  const spec = T.matchSpec(e, id, id, [true, false], level, seed);
  const slot = makeInputSlot();
  const o = T.matchOpts(spec, slot, null, true);
  if (feel) o.feel = true;
  const m = createMatch(o);
  const bot = makeBot(seed * 31 + 7);
  const team = m.teams[0];
  const r = { play: 0, carry: 0, space: 0, spells: 0, steals: 0, passes: 0, done: 0, assisted: 0, blocked: 0, auto: 0, gd: 0, gf: 0, ga: 0 };
  let pend = null, guard = 0, spell = false;
  const pos = new Float64Array(20), vel = new Float64Array(20);
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME) m.skip = true;
    const manual = driveBot(m, slot, bot);
    const b = m.ball, own = b.owner;
    const hc = own !== null && own.team === team && own === team.players[team.selected] && !own.holding;
    const seq = m.passSeq, recv0 = team.recv;
    for (let k = 0; k < 10; k++) { const q = m.players[k]; pos[k * 2] = q.x; pos[k * 2 + 1] = q.y; vel[k * 2] = q.vx; vel[k * 2 + 1] = q.vy; }
    const live = m.state === ST.PLAY;
    stepMatch(m);
    if (!live) { pend = null; spell = false; continue; }
    r.play++;
    if (hc) {
      r.carry++;
      let near = 1e9;
      for (const q of m.teams[1].players) { const d = Math.hypot(q.x - own.x, q.y - own.y); if (d < near) near = d; }
      r.space += near;
      if (!spell) { spell = true; r.spells++; }
    } else spell = false;
    let steal = false, sw = false;
    for (let k = 0; k < m.ev.n; k++) {
      if (m.ev.type[k] === EV.STEAL) steal = true;
      if (m.ev.type[k] === EV.SWITCH && m.ev.a[k] === 0) sw = true;
    }
    if (hc && steal) r.steals++;
    if (sw && !manual) r.auto++;
    if (hc && m.passSeq !== seq && m.passTarget !== null && m.passTarget.team === team) {
      r.passes++;
      // the lane at the kick, from the positions before the step
      const P = { x: pos[own.gi * 2], y: pos[own.gi * 2 + 1], team }, t = m.passTarget;
      const Q = { x: pos[t.gi * 2], y: pos[t.gi * 2 + 1], vx: vel[t.gi * 2], vy: vel[t.gi * 2 + 1] };
      const fake = { teams: [{ players: [] }, { players: [] }] };
      for (let k = 5; k < 10; k++) fake.teams[1].players.push({ x: pos[k * 2], y: pos[k * 2 + 1] });
      if (laneBlocked(fake, P, Q)) r.blocked++;
      pend = t;
    } else if (pend !== null) {
      const o2 = m.ball.owner;
      if (o2 !== null) {
        if (o2.team === team) { r.done++; if (recv0 !== null && recv0 === o2) r.assisted++; }
        pend = null;
      } else if (m.state !== ST.PLAY) pend = null;
    }
    if (++guard > 60 * 900) throw new Error('match did not finish');
  }
  r.gf = m.score[0]; r.ga = m.score[1]; r.gd = r.gf - r.ga;
  return r;
}

if (!isMainThread) {
  if (workerData && workerData.feel) Object.assign(FEEL, workerData.feel);
  const e = T.defaultEdits();
  parentPort.on('message', (job) => {
    const out = [];
    for (let i = job.from; i < job.to; i++) out.push(playOne(e, job.level, i, job.feel));
    parentPort.postMessage({ key: job.key, out });
  });
} else {
  const args = process.argv.slice(2);
  const N = parseInt(args.find(a => /^\d+$/.test(a)) || '160', 10);
  const li = args.indexOf('--levels');
  const levels = li >= 0 ? args[li + 1].split(',').map(Number) : [0, 1, 2, 3, 4];
  const fi = args.indexOf('--feel');
  const over = fi >= 0 ? JSON.parse(args[fi + 1]) : null;
  if (over) console.log(`FEEL overrides: ${JSON.stringify(over)}`);
  const t0 = Date.now();
  const jobs = [], CH = 20;
  for (const level of levels) for (const feel of [false, true]) for (let i = 0; i < N; i += CH) jobs.push({ key: `${level}/${feel}`, level, feel, from: i, to: Math.min(N, i + CH) });
  const res = {};
  await new Promise((done, fail) => {
    let next = 0, left = jobs.length;
    const nw = Math.max(1, Math.min(10, availableParallelism() - 1, jobs.length));
    for (let w = 0; w < nw; w++) {
      const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { feel: over } });
      const feed = () => { if (next < jobs.length) wk.postMessage(jobs[next++]); else wk.terminate(); };
      wk.on('message', (msg) => { (res[msg.key] = res[msg.key] || []).push(...msg.out); if (--left === 0) done(); feed(); });
      wk.on('error', fail);
      feed();
    }
  });
  const sum = (list, k) => list.reduce((a, r) => a + r[k], 0);
  console.log(`scripted human (3-star mirrors, autoSwitch on) v the CPU, ${N} matches per row; feel off / on`);
  console.log('level    feel  space px  keep s  steals/min  pass%  assist%  blocked%  auto/min   GD');
  const rows = {};
  for (const level of levels) {
    for (const feel of [false, true]) {
      const L = res[`${level}/${feel}`], min = sum(L, 'play') * DT / 60;
      const row = {
        space: sum(L, 'space') / Math.max(1, sum(L, 'carry')),
        keep: sum(L, 'carry') * DT / Math.max(1, sum(L, 'spells')),
        steals: sum(L, 'steals') / min,
        pass: 100 * sum(L, 'done') / Math.max(1, sum(L, 'passes')),
        assist: 100 * sum(L, 'assisted') / Math.max(1, sum(L, 'done')),
        blocked: 100 * sum(L, 'blocked') / Math.max(1, sum(L, 'passes')),
        auto: sum(L, 'auto') / min,
        gd: sum(L, 'gd') / L.length,
        passes: sum(L, 'passes') / L.length,
      };
      rows[`${level}/${feel}`] = row;
      console.log(`${T.LEVELS[level].name.padEnd(8)} ${feel ? 'on ' : 'off'}  ${row.space.toFixed(1).padStart(8)}  ${row.keep.toFixed(2).padStart(6)}  ${row.steals.toFixed(2).padStart(10)}  ` +
        `${row.pass.toFixed(1).padStart(5)}  ${row.assist.toFixed(1).padStart(7)}  ${row.blocked.toFixed(1).padStart(8)}  ${row.auto.toFixed(2).padStart(8)}  ${(row.gd >= 0 ? ' ' : '') + row.gd.toFixed(2)}`);
    }
  }
  console.log('\nfeel on v off, per level:');
  for (const level of levels) {
    const a = rows[`${level}/false`], b = rows[`${level}/true`];
    const pc = (x, y) => `${y >= x ? '+' : ''}${(100 * (y - x) / (x || 1)).toFixed(0)}%`;
    console.log(`${T.LEVELS[level].name.padEnd(8)} space ${pc(a.space, b.space)}, keep ${pc(a.keep, b.keep)}, steals ${pc(a.steals, b.steals)}, ` +
      `pass completion ${a.pass.toFixed(1)} -> ${b.pass.toFixed(1)}%, blocked picks ${a.blocked.toFixed(1)} -> ${b.blocked.toFixed(1)}%, auto-switches/min ${a.auto.toFixed(2)} -> ${b.auto.toFixed(2)}, passes/match ${a.passes.toFixed(1)} -> ${b.passes.toFixed(1)}`);
  }
  console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);
}
