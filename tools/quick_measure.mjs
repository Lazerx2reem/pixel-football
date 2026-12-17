// Quick matches, measured (docs/specs/phase8-1-quick-matches.md "Measured, not guessed").
//   node tools/quick_measure.mjs [matchesPerCell=60] [--format 1v1] [--level 2] [--workers 1]
//   (npm run measure:quick; run it under `nice -n 15`)
//
// Every format (5V5, 3V3, 1V1) at every level (ROOKIE .. EXPERT), each match built as PLAY NOW
// builds it (src/quick.js quickSpec / quickOpts: HOLLOWMEAD v a random club within 1 star, the
// human on the home side, feel, celebrations, FOULS and AUTO-SWITCH on as the settings ship, CLEAR
// NIGHT), the human played by the scripted casual human of the difficulty calibration
// (tools/difficulty_calibrate.mjs driveBot: runs at goal and shoots, switches by hand); in a
// penalty or the shoot-out it picks a corner and a charge at random, and in goal dives a random
// way (or stays) as the kick is struck. Seeds 7000 + i * 7919, the same for every cell.
// Per cell: goals a match (both sides), the share that went to golden goal and to a shoot-out,
// the human's win rate (a golden goal and the shoot-out included), the share of live play a
// keeper holds the ball, and the longest spell of live play with no shot (the mean, the 95th
// percentile, and the share of matches with none over 25 s). Then the spec's targets, MET or
// MISSED (a measurement: it never fails the run). The sample size is the first number: use the
// smallest that settles each target. One worker by default (--workers n: at most 3).

import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot, matchOver } from '../src/sim/match.js';
import { ST, oppGoalX } from '../src/sim/defs.js';
import { FIELD, DT } from '../src/config.js';
import { PK } from '../src/sim/pens.js';
import * as T from '../src/teams/teams.js';
import { FORMATS, QUICK_HOME, quickOpponent, quickSpec, quickOpts, quickWon } from '../src/quick.js';

const LEVEL_N = T.LEVELS.length;
const SETTINGS = { autoSwitch: true, fouls: true };      // as the settings ship

// ---- the scripted human ---------------------------------------------------------------------
function makeBot(seed) { return { chargeT: 0, want: 0, switchCd: 0, s: seed >>> 0 || 1, pk: -1, aim: 0, dive: 0 }; }
function rnd(bot) { bot.s = (Math.imul(bot.s, 1103515245) + 12345) >>> 0; return (bot.s >>> 8) / 16777216; }

// tools/difficulty_calibrate.mjs driveBot (itself sim_matches.mjs 'casual'), plus set pieces.
export function driveBot(m, slot, bot) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  const pk = m.pk;
  // a penalty (ST.PENALTY / the shoot-out): taker - a random corner and charge; keeper - a random
  // dive (or none) as it is struck. One plan per kick.
  const setPiece = m.state === ST.PENS || m.state === ST.PENALTY || (m.state === ST.PLAY && pk !== null && pk.flight);
  if (setPiece) {
    const id = m.state === ST.PENS ? pk.n : 1000 + m.fouls[0] + m.fouls[1];
    if (bot.pk !== id && (pk.phase === PK.SETUP || pk.phase === PK.AIM)) {
      bot.pk = id; bot.aim = [-1, -0.5, 0, 0.5, 1][Math.floor(rnd(bot) * 5)]; bot.want = 0.55 + 0.4 * rnd(bot);
      const r = rnd(bot); bot.dive = r < 0.4 ? -1 : r < 0.8 ? 1 : 0; bot.chargeT = 0;
    }
    if (pk.humanT && pk.phase === PK.AIM && pk.kt === 0) {
      slot.my = bot.aim;
      const tk = pk.taker;
      if (!tk.charging || tk.charge < bot.want) slot.shoot = true;
    } else if (pk.humanK && pk.phase === PK.FLIGHT && bot.dive !== 0 && !pk.dived) {
      slot.my = bot.dive; slot.passPressed = true;
    }
    return;
  }
  if (m.state !== ST.PLAY) { bot.chargeT = 0; return; }
  const team = m.teams[0], opp = m.teams[1], p = team.players[team.selected], b = m.ball;
  bot.switchCd -= DT;
  const gx = oppGoalX(team), gy = FIELD.cy;
  if (b.owner === p) {
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9, no = null;
    for (const o of opp.players) { if (o.off) continue; const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < near) { near = d; no = o; } }
    if (bot.chargeT > 0 || D < 80) {
      if (bot.chargeT === 0) bot.want = 0.2 + 0.3 * ((m.tick * 2654435761 >>> 0) / 4294967296);
      bot.chargeT += DT;
      slot.mx = team.side; slot.my = 0;
      if (bot.chargeT < bot.want) slot.shoot = true; else bot.chargeT = 0;
      return;
    }
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    if (no && near < 30) {
      const ax = p.x - no.x, ay = p.y - no.y, al = Math.hypot(ax, ay) || 1;
      dx += (ax / al) * 0.9; dy += (ay / al) * 0.9;
    }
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
    for (let i = 1; i < 5; i++) { const q = team.players[i]; if (q.off) continue; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 14) { bd = dd; best = i; } }
    if (best !== team.selected) { slot.passPressed = true; bot.switchCd = 0.5; }
  }
}

// ---- one match ------------------------------------------------------------------------------
export function playOne(e, fmt, level, i) {
  const seed = 7000 + i * 7919;
  const away = quickOpponent(QUICK_HOME, seed);
  const spec = quickSpec(e, QUICK_HOME, away, level, seed);
  const slot = makeInputSlot();
  const m = createMatch(quickOpts(spec, slot, fmt, SETTINGS));
  const bot = makeBot(seed * 3 + 1);
  let golden = false, play = 0, held = 0, since = 0, longest = 0, shots = 0, guard = 0;
  while (!matchOver(m)) {
    driveBot(m, slot, bot);
    stepMatch(m);
    if (m.golden) golden = true;
    if (m.state === ST.PLAY) {
      play++;
      const o = m.ball.owner;
      if (o !== null && o.keeper) held++;
      const n = m.shots[0] + m.shots[1];
      if (n !== shots) { shots = n; since = 0; } else if (++since > longest) longest = since;
    }
    if (++guard > 60 * 900) throw new Error('match did not finish');
  }
  return {
    goals: m.score[0] + m.score[1], golden, pens: m.pensDone, won: quickWon(m),
    held: held / Math.max(1, play), longest: longest * DT,
  };
}

function runJob(e, job) {
  const out = [];
  for (let i = job.from; i < job.to; i++) out.push(playOne(e, job.fmt, job.level, i));
  return out;
}

const MAIN = fileURLToPath(import.meta.url) === process.argv[1];
if (!isMainThread) {
  const e = T.defaultEdits();
  parentPort.on('message', (job) => parentPort.postMessage({ key: job.key, out: runJob(e, job) }));
} else if (MAIN) {
  const args = process.argv.slice(2);
  const opt = (name) => { const k = args.indexOf(name); return k >= 0 ? args[k + 1] : null; };
  const N = parseInt(args.find((a, k) => /^\d+$/.test(a) && !(k > 0 && args[k - 1].startsWith('--'))) || '60', 10);
  const fOnly = opt('--format'), lOnly = opt('--level');
  const W = Math.max(1, Math.min(3, parseInt(opt('--workers') || '1', 10)));
  const fmts = FORMATS.map((f, k) => k).filter((k) => fOnly === null || FORMATS[k].id === fOnly);
  const levels = []; for (let l = 0; l < LEVEL_N; l++) if (lOnly === null || String(l) === lOnly) levels.push(l);
  const jobs = [], CH = 20;
  for (const fmt of fmts) for (const level of levels) for (let a = 0; a < N; a += CH) jobs.push({ key: `${fmt}/${level}`, fmt, level, from: a, to: Math.min(N, a + CH) });
  const res = new Map();
  const add = (key, out) => { if (!res.has(key)) res.set(key, []); res.get(key).push(...out); };
  const t0 = Date.now();
  if (W === 1) {
    const e = T.defaultEdits();
    for (const job of jobs) add(job.key, runJob(e, job));
  } else {
    await new Promise((done, fail) => {
      let next = 0, live = 0;
      for (let w = 0; w < Math.min(W, jobs.length); w++) {
        const wk = new Worker(fileURLToPath(import.meta.url));
        live++;
        const give = () => { if (next < jobs.length) wk.postMessage(jobs[next++]); else { wk.terminate(); if (--live === 0) done(); } };
        wk.on('message', (r) => { add(r.key, r.out); give(); });
        wk.on('error', fail);
        give();
      }
    });
  }
  const pct = (x) => `${(100 * x).toFixed(0)}%`;
  console.log(`quick matches: ${N} a cell, the casual human v the CPU (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  console.log('format level    goals  golden  shoot-out  win   keeper holds  longest no-shot: mean  95th  <=25s');
  const cell = new Map();
  for (const fmt of fmts) {
    for (const level of levels) {
      const r = res.get(`${fmt}/${level}`) || [];
      const n = r.length || 1, sum = (f) => r.reduce((s, x) => s + f(x), 0);
      const ls = r.map((x) => x.longest).sort((a, b) => a - b);
      const c = {
        goals: sum((x) => x.goals) / n, golden: sum((x) => (x.golden ? 1 : 0)) / n, pens: sum((x) => (x.pens ? 1 : 0)) / n,
        win: sum((x) => (x.won ? 1 : 0)) / n, held: sum((x) => x.held) / n,
        lmean: sum((x) => x.longest) / n, l95: ls[Math.min(ls.length - 1, Math.floor(ls.length * 0.95))] || 0,
        l25: r.filter((x) => x.longest <= 25).length / n,
      };
      cell.set(`${fmt}/${level}`, c);
      console.log(`${FORMATS[fmt].label.padEnd(6)} ${T.LEVELS[level].name.padEnd(8)} ${c.goals.toFixed(2).padStart(5)}  ${pct(c.golden).padStart(6)}  ${pct(c.pens).padStart(9)}  ${pct(c.win).padStart(4)}  ${pct(c.held).padStart(12)}  ${c.lmean.toFixed(1).padStart(21)}  ${c.l95.toFixed(1).padStart(4)}  ${pct(c.l25).padStart(5)}`);
    }
  }
  if (levels.length === LEVEL_N) {
    console.log('\ntargets (docs/specs/phase8-1-quick-matches.md):');
    const say = (ok, what) => console.log(`  ${ok ? 'MET   ' : 'MISSED'}  ${what}`);
    for (const fmt of fmts) {
      const f = FORMATS[fmt], one = f.small === 1, cs = levels.map((l) => cell.get(`${fmt}/${l}`));
      const gLo = one ? 2 : 1.5, gHi = one ? 12 : 8, pMax = one ? 0.2 : 0.15;
      const gs = cs.map((c) => c.goals), ps = cs.map((c) => c.pens), ws = cs.map((c) => c.win);
      say(gs.every((g) => g >= gLo && g <= gHi), `${f.label}: ${gLo}-${gHi} goals a match at every level (${gs.map((g) => g.toFixed(2)).join(' / ')})`);
      say(ps.every((p) => p < pMax), `${f.label}: under ${pct(pMax)} shoot-outs at every level (${ps.map(pct).join(' / ')})`);
      let falling = true;
      for (let k = 1; k < ws.length; k++) if (!(ws[k] < ws[k - 1])) falling = false;
      say(falling, `${f.label}: win rate falling level by level (${ws.map(pct).join(' / ')})`);
      if (!one) { const w = ws[2]; say(w >= 0.45 && w <= 0.75, `${f.label}: 45-75% won at NORMAL (${pct(w)})`); }
      else { const l = cs.map((c) => c.l25); say(l.every((x) => x >= 0.95), `${f.label}: no spell over 25 s without a shot in 95% of matches, every level (${l.map(pct).join(' / ')})`); }
    }
  }
}
