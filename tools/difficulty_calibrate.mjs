// Club-match difficulty calibration (1 PLAYER, src/teams/teams.js LEVELS).
//   node tools/difficulty_calibrate.mjs [matchesPerLevel=800] [--levels '[{..},..]'] [--no-check] [--no-played] [--no-feel] [--fouls] [--vs-cpu]
//
// The proxy: the human side is played entirely by the AI with the human side's profile
// (createMatch with no ctrl), against the CPU side at each level. Per level the matches are
// half mirror matches of a 3-star club (HOL v HOL, CRG v CRG) and half 5-star v 1-star pairs,
// both ways round (BRK v DUN, PHV v BRN). Seeds 5000 + i * 7919, the same for every level, so
// the levels differ only in the level. The proxy is engine team 0 (sides swap at half time).
//   old EASY / NORMAL / HARD: the proxy has humanProfile and the CPU difficultyProfile (the
//     club matches before the 5 levels: career model.js DIFF, untouched mods)
//   new ROOKIE .. EXPERT: Teams.matchSpec / matchOpts as the game builds them (mateProfile
//     for the proxy, levelProfile and the scaled tak for the CPU)
// Measured per match: the proxy's goal difference (GD), win %, CPU tackles + steals (PSTAT
// TACKLES of the CPU side), CPU shots, and the proxy mates' tackles (outfield four).
// Bands (exit 1 on a failure unless --no-check):
//   EXPERT ~ old HARD and NORMAL ~ halfway between old EASY and old NORMAL (within TOL x step);
//   step = (GD(NORMAL) - GD(EXPERT)) / 2; every gap ROOKIE>EASY>NORMAL>HARD>EXPERT within
//   step +-25% (EASY -> NORMAL: -45% +25%); CPU tackles strictly increasing ROOKIE -> EXPERT.
// Then (--no-played skips it) a scripted human (tools/sim_matches.mjs 'casual' bot, manual
// switching) on 3-star mirrors, half as many matches: for information, at every old and new level
// (the new with mateProfile + mateDefend + autoSwitch, as the game ships); and at NORMAL the old
// human side (humanProfile) vs the new (mateProfile + mateDefend), and the new with autoSwitch:
// the bot's GD, tackles by mates who were not the selected player,
// and "crowding" = share of CPU-possession ticks with 2+ of our outfielders within 20 px of
// the ball. Bands: the new mates make > 20% more tackles, crowding no more than 2 points
// higher, and the bot's goal difference and goals conceded no worse.
// --levels merges per-level overrides into LEVELS (tuning only).
// Every match has the createMatch option `feel` on, as the game plays a club match (main.js);
// --no-feel turns it off (the numbers before docs/specs/feel-1-space-and-passing.md). It only
// acts around a human, so the all-AI proxy rows are the same either way; the scripted-human
// rows (old and new alike) play with it.
// --fouls: every match with the createMatch option `fouls` on (free kicks and penalties, as the
// game plays a club match with the FOULS setting ON; docs/specs/phase6-5-fouls.md). Off by
// default, so the bands above are measured as before.
// --vs-cpu: every match with fatigue and in-match tactics on (createMatch `stamina` and `tactics`,
// as the game plays a club match against the CPU: main.js vsCpu; docs/specs/
// phase6-6a-fatigue-tactics.md). The tactic sets are the spec's (spec.tacSets, starting on the
// club's tactic); on the old rows, whose profiles are replaced, tacticProfiles of those profiles
// (BALANCED = the profile). Only the CPU side changes tactic late (the proxy and the scripted
// human's side keep theirs: tactics.cpu[0] = 0). With them the bench (createMatch `bench`, spec.bench;
// 6.6b): the CPU side makes its late subs, the proxy / scripted human's side none (bench.cpu[0] = 0).
// Off by default (the calibrations run with all three off).

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PSTAT, PSTAT_N, oppGoalX } from '../src/sim/defs.js';
import { FIELD, DT } from '../src/config.js';
import { teamSetup, humanProfile, difficultyProfile, tacticProfiles, tacticOf } from '../src/career/model.js';
import * as T from '../src/teams/teams.js';

const MIRRORS = [3, 11];                 // HOL, CRG (3 stars)
const PAIRS = [[0, 7], [8, 15]];         // BRK v DUN, PHV v BRN (5 v 1 star)
const OLD = ['old EASY', 'old NORMAL', 'old HARD'];
const TOL = 0.25;                        // in steps: "approximately" for the two anchors
const SPACING = 0.25;                    // every gap within step +- 25%
// ...but EASY -> NORMAL may be as much as 45% under the step: the keepers that hold long shots
// (v32) narrowed it to about 0.5 goals, and that gap was accepted as it plays (30 Dec 2026).
const SPACING_LOW = [0.25, 0.45, 0.25, 0.25];
const FEEL_ON = !process.argv.includes('--no-feel');
let FOULS = process.argv.includes('--fouls');        // (workers: workerData.fouls)
let VS_CPU = process.argv.includes('--vs-cpu');      // (workers: workerData.vsCpu)

function matchup(i) {
  const k = i % 4, j = (i >> 2) & 1;
  if (k < 2) return [MIRRORS[k], MIRRORS[k]];
  const [s, w] = PAIRS[j];
  return k === 2 ? [s, w] : [w, s];      // proxy strong, then proxy weak
}

// ---- worker side ---------------------------------------------------------------------------
function clubSetup(e, id) {
  const c = T.club(e, id);
  const ps = c.lineup.map(k => Object.assign({ fit: 100 }, c.players[k]));
  return teamSetup(ps, c.tactic);
}

function makeBot() { return { chargeT: 0, want: 0, switchCd: 0 }; }
// tools/sim_matches.mjs driveBot 'casual' (runs at goal and shoots, switches by hand).
function driveBot(m, slot, bot) {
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
    for (let i = 1; i < 5; i++) { const q = team.players[i]; const dd = Math.hypot(q.x - b.x, q.y - b.y); if (dd < bd - 14) { bd = dd; best = i; } }
    if (best !== team.selected) { slot.passPressed = true; bot.switchCd = 0.5; }
  }
}

const tackles = (m, t, from) => { let s = 0; for (let i = from; i < 5; i++) s += m.pstat[(t * 5 + i) * PSTAT_N + PSTAT.TACKLES]; return s; };

// cfg: the CPU side, 0..2 old EASY / NORMAL / HARD, 3..7 the new levels 0..4.
// played: null (the proxy) or the scripted human's side: 'old' (humanProfile, nothing new),
// 'mates' (the game's new human side: mateProfile + mateDefend), 'auto' (that + autoSwitch).
// Without `played` the human side is old for cfg 0..2 and new for 3..7.
function playOne(e, cfg, i, played) {
  const [home, away] = played ? [MIRRORS[i % 2], MIRRORS[i % 2]] : matchup(i);
  const seed = 5000 + i * 7919;
  const spec = T.matchSpec(e, home, away, [true, false], cfg >= 3 ? cfg - 3 : 2, seed);
  const slot = played ? makeInputSlot() : null;
  const o = T.matchOpts(spec, slot, null, played === 'auto');
  if (FEEL_ON) o.feel = true;
  if (FOULS) o.fouls = true;
  const a = clubSetup(e, home), b = clubSetup(e, away);
  if (played === 'old' || (!played && cfg < 3)) {
    o.profiles[0] = humanProfile(a.profile);
    o.players = [a.mods.map((x, k) => ({ ...x, sheet: k })), o.players[1]];
    o.mateDefend = [false, false];
  }
  if (cfg < 3) {
    o.profiles[1] = difficultyProfile(b.profile, cfg);
    o.players = [o.players[0], b.mods.map((x, k) => ({ ...x, sheet: 5 + k }))];
  }
  if (VS_CPU) {
    o.stamina = true;
    const old0 = played === 'old' || (!played && cfg < 3);
    o.tactics = [old0 ? tacticProfiles(o.profiles[0]) : spec.tacSets[0], cfg < 3 ? tacticProfiles(o.profiles[1]) : spec.tacSets[1]];
    o.tactic = [old0 ? 1 : tacticOf(spec.tactics[0]), cfg < 3 ? 1 : tacticOf(spec.tactics[1])];
    o.bench = spec.bench;
  }
  const m = createMatch(o);
  if (VS_CPU) { m.tactics.cpu[0] = 0; m.bench.cpu[0] = 0; }   // the human side (proxy or bot) keeps its tactic and men
  const bot = played ? makeBot() : null;
  const team = m.teams[0];
  let mateTk = 0, theirT = 0, crowd = 0, guard = 0;
  const tk0 = new Int32Array(5);
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME) m.skip = true;
    let sel = -1;
    if (played) {
      driveBot(m, slot, bot);
      sel = team.selected;
      for (let k = 1; k < 5; k++) tk0[k] = m.pstat[k * PSTAT_N + PSTAT.TACKLES];
    }
    stepMatch(m);
    if (played && m.state === ST.PLAY) {
      for (let k = 1; k < 5; k++) if (k !== sel && m.pstat[k * PSTAT_N + PSTAT.TACKLES] > tk0[k]) mateTk++;
      const o2 = m.ball.owner;
      if (o2 !== null && o2.team !== team) {
        theirT++;
        let n = 0;
        for (let k = 1; k < 5; k++) { const p = team.players[k]; if (Math.hypot(p.x - m.ball.x, p.y - m.ball.y) < 20) n++; }
        if (n >= 2) crowd++;
      }
    }
    if (++guard > 60 * 900) throw new Error('match did not finish');
  }
  return {
    gd: m.score[0] - m.score[1], gf: m.score[0], ga: m.score[1],
    cpuTk: tackles(m, 1, 0), mateTk: played ? mateTk : tackles(m, 0, 1), cpuSh: m.shots[1], sh: m.shots[0],
    theirT, crowd,
  };
}

if (!isMainThread) {
  FOULS = workerData.fouls === true;
  VS_CPU = workerData.vsCpu === true;
  if (workerData.levels) workerData.levels.forEach((row, k) => { if (row) Object.assign(T.LEVELS[k], row, row.mate ? { mate: { ...T.LEVELS[k].mate, ...row.mate } } : {}); });
  const e = T.defaultEdits();
  parentPort.on('message', (job) => {
    const out = [];
    for (let i = job.from; i < job.to; i++) out.push(playOne(e, job.cfg, i, job.played));
    parentPort.postMessage({ key: job.key, out });
  });
} else {
  const args = process.argv.slice(2);
  const N = parseInt(args.find(a => /^\d+$/.test(a)) || '800', 10);
  const opt = (name) => { const k = args.indexOf(name); return k >= 0 ? args[k + 1] : null; };
  const levels = opt('--levels') ? JSON.parse(opt('--levels')) : null;
  const check = !args.includes('--no-check'), withPlayed = !args.includes('--no-played');
  const NP = Math.max(20, Math.round(N / 2));
  const t0 = Date.now();

  const jobs = [];
  const CH = 25;
  for (let cfg = 0; cfg < 8; cfg++) for (let i = 0; i < N; i += CH) jobs.push({ key: `c${cfg}`, cfg, from: i, to: Math.min(N, i + CH), played: null });
  const PLAYED = [];
  for (let cfg = 0; cfg < 8; cfg++) PLAYED.push([cfg, cfg < 3 ? 'old' : 'auto']);
  PLAYED.push([5, 'old'], [5, 'mates']);
  if (withPlayed) for (const [cfg, p] of PLAYED) for (let i = 0; i < NP; i += CH) jobs.push({ key: p + cfg, cfg, from: i, to: Math.min(NP, i + CH), played: p });
  const res = {};
  await new Promise((done, fail) => {
    let next = 0, left = jobs.length;
    const nw = Math.max(1, Math.min(10, availableParallelism() - 1, jobs.length));
    for (let w = 0; w < nw; w++) {
      const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { levels, fouls: FOULS, vsCpu: VS_CPU } });
      const feed = () => { if (next < jobs.length) wk.postMessage(jobs[next++]); else wk.terminate(); };
      wk.on('message', (msg) => { (res[msg.key] = res[msg.key] || []).push(...msg.out); if (--left === 0) done(); feed(); });
      wk.on('error', fail);
      feed();
    }
  });

  const agg = (list) => {
    const n = list.length, s = (f) => list.reduce((a, r) => a + f(r), 0) / n;
    return {
      n, gd: s(r => r.gd), gf: s(r => r.gf), ga: s(r => r.ga), win: 100 * s(r => (r.gd > 0 ? 1 : 0)),
      draw: 100 * s(r => (r.gd === 0 ? 1 : 0)), cpuTk: s(r => r.cpuTk), mateTk: s(r => r.mateTk), cpuSh: s(r => r.cpuSh), sh: s(r => r.sh),
      crowd: 100 * list.reduce((a, r) => a + r.crowd, 0) / Math.max(1, list.reduce((a, r) => a + r.theirT, 0)),
    };
  };
  const rows = [];
  for (let cfg = 0; cfg < 8; cfg++) rows.push({ name: cfg < 3 ? OLD[cfg] : T.LEVELS[cfg - 3].name, ...agg(res[`c${cfg}`]) });
  const f = (v, d = 2) => (v >= 0 ? ' ' : '') + v.toFixed(d);
  console.log(`proxy (all-AI human side) v CPU, ${N} matches per row (half 3-star mirrors, half 5v1 both ways)${FOULS ? ', fouls on' : ''}${VS_CPU ? ', fatigue and tactics on' : ''}`);
  console.log('level        GD     goals       win%  draw%  CPU tkl  CPU shots  mates tkl  proxy shots');
  for (const r of rows) {
    console.log(`${r.name.padEnd(11)} ${f(r.gd)}  ${r.gf.toFixed(2)}-${r.ga.toFixed(2)}  ${r.win.toFixed(1).padStart(5)}  ${r.draw.toFixed(1).padStart(5)}  ` +
      `${r.cpuTk.toFixed(2).padStart(7)}  ${r.cpuSh.toFixed(2).padStart(9)}  ${r.mateTk.toFixed(2).padStart(9)}  ${r.sh.toFixed(2).padStart(11)}`);
  }

  // ---- bands ---------------------------------------------------------------------------------
  const L = rows.slice(3), gd = L.map(r => r.gd);
  const step = (gd[2] - gd[4]) / 2;
  const target = (rows[0].gd + rows[1].gd) / 2;
  let fails = 0;
  const band = (ok, text) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`); };
  console.log(`\nstep = (GD(NORMAL) - GD(EXPERT)) / 2 = ${step.toFixed(3)}`);
  band(step > 0, `step > 0`);
  band(Math.abs(gd[4] - rows[2].gd) <= TOL * step, `EXPERT ~ old HARD: GD ${gd[4].toFixed(3)} vs ${rows[2].gd.toFixed(3)} (|diff| ${Math.abs(gd[4] - rows[2].gd).toFixed(3)} <= ${(TOL * step).toFixed(3)} = ${TOL} step)`);
  band(Math.abs(gd[2] - target) <= TOL * step, `NORMAL ~ halfway old EASY / old NORMAL: GD ${gd[2].toFixed(3)} vs ${target.toFixed(3)} (|diff| ${Math.abs(gd[2] - target).toFixed(3)} <= ${(TOL * step).toFixed(3)})`);
  for (let k = 0; k < 4; k++) {
    const gap = gd[k] - gd[k + 1];
    const lo = step * (1 - SPACING_LOW[k]), hi = step * (1 + SPACING);
    band(gap >= lo && gap <= hi, `gap ${L[k].name} -> ${L[k + 1].name}: ${gap.toFixed(3)} (step ${step.toFixed(3)} -${SPACING_LOW[k] * 100}% +${SPACING * 100}%: ${lo.toFixed(3)}..${hi.toFixed(3)})`);
  }
  let inc = true;
  for (let k = 0; k < 4; k++) if (!(L[k + 1].cpuTk > L[k].cpuTk)) inc = false;
  band(inc, `CPU tackles+steals strictly increasing: ${L.map(r => r.cpuTk.toFixed(2)).join(' < ')}`);

  if (withPlayed) {
    const line = (name, r) => console.log(`${name.padEnd(33)} ${f(r.gd)}  ${r.gf.toFixed(2)}-${r.ga.toFixed(2)}  ${r.win.toFixed(1).padStart(5)}  ${r.mateTk.toFixed(2).padStart(9)}  ${r.cpuTk.toFixed(2).padStart(7)}  ${r.crowd.toFixed(1).padStart(6)}%`);
    const head = 'human side / CPU level            GD     goals      win%  mates tkl  CPU tkl  crowding';
    console.log(`\nscripted 'casual' human (3-star mirrors), ${NP} matches per row; old rows: humanProfile v career DIFF,`);
    console.log('new rows: the game as shipped (mateProfile + mateDefend + autoSwitch) v the level (info only)');
    console.log(head);
    for (let cfg = 0; cfg < 8; cfg++) line(cfg < 3 ? OLD[cfg] : T.LEVELS[cfg - 3].name, agg(res[(cfg < 3 ? 'old' : 'auto') + cfg]));
    console.log(`\nthe same human at NORMAL, the human side's mates old v new`);
    console.log(head);
    const o = agg(res.old5), n = agg(res.mates5);
    line('old (humanProfile)', o); line('new (mateProfile + mateDefend)', n); line('new + autoSwitch', agg(res.auto5));
    band(n.mateTk > o.mateTk * 1.2, `mates help: tackles by non-selected mates ${o.mateTk.toFixed(2)} -> ${n.mateTk.toFixed(2)} per match (> +20%)`);
    band(n.crowd <= o.crowd + 2, `no crowding: ${o.crowd.toFixed(1)}% -> ${n.crowd.toFixed(1)}% of CPU-possession ticks with 2+ of ours within 20 px (<= +2 points)`);
    band(n.gd >= o.gd && n.ga <= o.ga, `not worse: bot GD ${o.gd.toFixed(2)} -> ${n.gd.toFixed(2)}, conceded ${o.ga.toFixed(2)} -> ${n.ga.toFixed(2)}`);
  }
  console.log(`\n${fails ? 'FAILED' : 'ALL BANDS PASS'}: ${fails} band(s) failed, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  process.exit(check && fails ? 1 : 0);
}
