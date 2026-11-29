// Career-mode calibration (spec 5.3): plays whole matches with the real engine and checks
// every band of the model mapping in src/career/model.js.
//   node tools/career_calibrate.mjs [matchesPerPairing=500] [--only name,name] [--map '{"slide":0.2}'] [--no-check]
// Seeds 1000 + i * 7919; even i -> the stronger (or first-named) side is engine team 0, odd
// i -> team 1. Synthetic teams are built with makePlayer from a per-match Rng, so every run
// is deterministic. Work is spread over worker threads (one per core, max 10).
// Prints every band with its measured value and PASS/FAIL; exits non-zero if any fails.
// Tuning only: --map overrides MAP entries, --diff '[{..},{..},{..}]' overrides DIFF rows,
// --extra '{"name": pairing}' adds pairings (side.po / side.mo override profile / mods keys, side.pd adds to profile keys);
// --no-check skips the exit code.

import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PSTAT_N, oppGoalX } from '../src/sim/defs.js';
import { FIELD, DT } from '../src/config.js';
import { Rng } from '../src/sim/rng.js';
import * as M from '../src/career/model.js';

// ---- pairings ------------------------------------------------------------------------------
// side = { ovr, gk?, uni?, attr?, tactic?, same? }  uni: every attribute (and gk) = uni;
// attr: { key: value } applied to the outfield four; same: use the other side's outfield.
// played: { diff, bot } -> side A is the human side (humanProfile), B the CPU (difficultyProfile).
const PAIRINGS = {
  eq70: { a: { ovr: 70 }, b: { ovr: 70 } },
  eq80: { a: { ovr: 80 }, b: { ovr: 80 } },
  eq58: { a: { ovr: 58 }, b: { ovr: 58 } },
  s78v62: { a: { ovr: 78 }, b: { ovr: 62 } },
  s72v68: { a: { ovr: 72 }, b: { ovr: 68 } },
  gk: { a: { ovr: 70, gk: 85 }, b: { ovr: 70, gk: 55, same: true } },
  pac: { a: { uni: 70, attr: { pac: 85 } }, b: { uni: 70 } },
  sho: { a: { uni: 70, attr: { sho: 85 } }, b: { uni: 70 } },
  pas: { a: { uni: 70, attr: { pas: 85 } }, b: { uni: 70 } },
  def: { a: { uni: 70, attr: { def: 85 } }, b: { uni: 70 } },
  mirror: { a: { ovr: 70 }, b: { ovr: 70, same: true } },
  defv: { a: { ovr: 70, tactic: 0 }, b: { ovr: 70, same: true } },
  attv: { a: { ovr: 70, tactic: 2 }, b: { ovr: 70, same: true } },
  hardCasual: { a: { ovr: 70 }, b: { ovr: 70 }, played: { diff: 2, bot: 'casual' } },
  hardSharp: { a: { ovr: 62 }, b: { ovr: 78 }, played: { diff: 2, bot: 'sharp' } },
  easyCasual: { a: { ovr: 62 }, b: { ovr: 78 }, played: { diff: 0, bot: 'casual' } },
  normCasual: { a: { ovr: 70 }, b: { ovr: 70 }, played: { diff: 1, bot: 'casual' }, info: true },
  normSharp: { a: { ovr: 70 }, b: { ovr: 70 }, played: { diff: 1, bot: 'sharp' }, info: true },
  easySharp: { a: { ovr: 70 }, b: { ovr: 70 }, played: { diff: 0, bot: 'sharp' }, info: true },
  idleEasy: { a: { ovr: 70 }, b: { ovr: 70 }, played: { diff: 0, bot: 'idle' } },
  idleNormal: { a: { ovr: 70 }, b: { ovr: 70 }, played: { diff: 1, bot: 'idle' } },
  idleHard: { a: { ovr: 70 }, b: { ovr: 70 }, played: { diff: 2, bot: 'idle' } },
};

// ---- worker side ---------------------------------------------------------------------------
const SLOTS = [0, 1, 1, 2, 2];

function buildOutfield(rng, side) {
  const out = [];
  for (let i = 1; i < 5; i++) {
    let p;
    if (side.uni !== undefined) {
      const u = side.uni;
      p = M.makePlayer(rng, { id: i, pos: SLOTS[i], age: 25, ovr: u, club: 0 });
      p.pac = u; p.sho = u; p.pas = u; p.def = u;
    } else {
      p = M.makePlayer(rng, { id: i, pos: SLOTS[i], age: 25, ovr: side.ovr, club: 0 });
    }
    if (side.attr) for (const k of Object.keys(side.attr).sort()) p[k] = side.attr[k];
    out.push(p);
  }
  return out;
}
function buildKeeper(rng, side) {
  if (side.uni !== undefined) {
    const k = M.makePlayer(rng, { id: 0, pos: 0, age: 25, ovr: side.uni, club: 0 });
    k.gk = side.uni; k.pas = side.uni;
    return k;
  }
  return M.makePlayer(rng, { id: 0, pos: 0, age: 25, ovr: side.gk !== undefined ? side.gk : side.ovr, club: 0 });
}
function buildTeams(seed, pr) {
  const ra = new Rng((seed * 2654435761) ^ 0x1234567), rb = new Rng((seed * 40503) ^ 0x7654321);
  const outA = buildOutfield(ra, pr.a), kA = buildKeeper(ra, pr.a);
  const outB = pr.b.same ? outA.map((p) => ({ ...p })) : buildOutfield(rb, pr.b);
  const kB = buildKeeper(rb, pr.b);
  if (pr.b.same && pr.a.gk === undefined && pr.b.gk === undefined) { Object.assign(kB, kA); }
  return [[kA, ...outA], [kB, ...outB]];
}

function makeBot(level) { return { level, chargeT: 0, want: 0, tackleCd: 0, switchCd: 0, passCd: 0 }; }

// tools/sim_matches.mjs driveBot, adapted to drive team `h`'s slot.
function driveBot(m, h, slot, bot) {
  slot.mx = 0; slot.my = 0; slot.pass = false; slot.shoot = false; slot.sprint = false;
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  if (bot.level === 'idle' || m.state !== ST.PLAY) { bot.chargeT = 0; return; }
  const team = m.teams[h], opp = m.teams[1 - h], p = team.players[team.selected], b = m.ball;
  const sharp = bot.level === 'sharp';
  bot.tackleCd -= DT; bot.switchCd -= DT; bot.passCd -= DT;
  const gx = oppGoalX(team), gy = FIELD.cy;
  if (b.owner === p) {
    const D = Math.hypot(gx - p.x, gy - p.y);
    let near = 1e9, no = null;
    for (const o of opp.players) { const d = Math.hypot(o.x - p.x, o.y - p.y); if (d < near) { near = d; no = o; } }
    if (bot.chargeT > 0 || D < (sharp ? 105 : 80)) {
      if (bot.chargeT === 0) bot.want = sharp ? 0.32 : 0.2 + 0.3 * m.rng.next();
      bot.chargeT += DT;
      const k = opp.players[0];
      slot.mx = team.side;
      slot.my = sharp ? (k.y > gy ? -1 : 1) : 0;
      if (bot.chargeT < bot.want) slot.shoot = true;
      else bot.chargeT = 0;
      return;
    }
    let dx = gx - p.x, dy = (gy - p.y) * 0.4;
    const dl = Math.hypot(dx, dy) || 1; dx /= dl; dy /= dl;
    if (no && near < 30) {
      const ax = p.x - no.x, ay = p.y - no.y, al = Math.hypot(ax, ay) || 1;
      dx += (ax / al) * 0.9; dy += (ay / al) * 0.9;
    }
    slot.mx = dx; slot.my = dy; slot.sprint = near > 22;
    if (sharp && near < 16 && bot.passCd <= 0) { slot.passPressed = true; bot.passCd = 0.4; }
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
  if (sharp && b.owner && b.owner.team !== team && d < 18 && d > 7 && bot.tackleCd <= 0) {
    slot.sprintPressed = true; bot.tackleCd = 1.2;
  }
}

function playOne(name, i) {
  const pr = PAIRINGS[name];
  const seed = 1000 + i * 7919;
  const aIs0 = i % 2 === 0;
  const [A, B] = buildTeams(seed, pr);
  const sa = M.teamSetup(A, pr.a.tactic !== undefined ? pr.a.tactic : 1);
  const sb = M.teamSetup(B, pr.b.tactic !== undefined ? pr.b.tactic : 1);
  let pa = sa.profile, pb = sb.profile;
  let slot = null, bot = null;
  if (pr.played) { pa = M.humanProfile(pa); pb = M.difficultyProfile(pb, pr.played.diff); slot = makeInputSlot(); bot = makeBot(pr.played.bot); }
  if (pr.a.pd) { pa = { ...pa }; for (const k of Object.keys(pr.a.pd).sort()) pa[k] += pr.a.pd[k]; }
  if (pr.a.po) pa = { ...pa, ...pr.a.po };
  if (pr.b.po) pb = { ...pb, ...pr.b.po };
  if (pr.a.mo) for (const md of sa.mods) Object.assign(md, pr.a.mo);
  if (pr.b.mo) for (const md of sb.mods) Object.assign(md, pr.b.mo);
  const h = aIs0 ? 0 : 1;
  const opts = {
    mode: 'career', seed,
    profiles: aIs0 ? [pa, pb] : [pb, pa],
    players: aIs0 ? [sa.mods, sb.mods] : [sb.mods, sa.mods],
  };
  if (slot) { if (aIs0) opts.ctrl0 = slot; else opts.ctrl1 = slot; }
  const m = createMatch(opts);
  let ticks = 0;
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME) m.skip = true;
    if (slot) driveBot(m, h, slot, bot);
    stepMatch(m);
    if (++ticks > 40000) throw new Error(`match did not finish: ${name} seed ${seed}`);
  }
  const ga = m.score[h], gb = m.score[1 - h];
  // raw ratings per slot type, both teams
  const raw = [0, 0, 0], cnt = [0, 0, 0], rat = [0, 0, 0];
  for (let t = 0; t < 2; t++) {
    const gf = m.score[t], gag = m.score[1 - t];
    for (let s = 0; s < 5; s++) {
      const gi = t * 5 + s, row = m.pstat.subarray(gi * PSTAT_N, gi * PSTAT_N + PSTAT_N);
      const ty = SLOTS[s];
      raw[ty] += M.rawRating(row, s, gf, gag); cnt[ty]++;
      rat[ty] += M.matchRating(row, s, gf, gag);
    }
  }
  return { ga, gb, shots: m.shots[0] + m.shots[1], saves: m.saves[0] + m.saves[1], ticks, raw, cnt, rat };
}

if (!isMainThread) {
  if (workerData.map) Object.assign(M.MAP, workerData.map);
  if (workerData.extra) Object.assign(PAIRINGS, workerData.extra);
  if (workerData.diff) for (let k = 0; k < 3; k++) if (workerData.diff[k]) Object.assign(M.DIFF[k], workerData.diff[k]);
  parentPort.on('message', (job) => {
    if (job === null) { process.exit(0); }
    const agg = { name: job.name, w: 0, d: 0, l: 0, ga: 0, gb: 0, shots: 0, saves: 0, ticks: 0, n: 0, raw: [0, 0, 0], cnt: [0, 0, 0], rat: [0, 0, 0] };
    for (let i = job.i0; i < job.i1; i++) {
      const r = playOne(job.name, i);
      if (r.ga > r.gb) agg.w++; else if (r.ga < r.gb) agg.l++; else agg.d++;
      agg.ga += r.ga; agg.gb += r.gb; agg.shots += r.shots; agg.saves += r.saves; agg.ticks += r.ticks; agg.n++;
      for (let k = 0; k < 3; k++) { agg.raw[k] += r.raw[k]; agg.cnt[k] += r.cnt[k]; agg.rat[k] += r.rat[k]; }
    }
    parentPort.postMessage(agg);
  });
}

// ---- main ----------------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  let N = 500, only = null, map = null, diff = null, extra = null, check = true;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--only') only = args[++i].split(',');
    else if (args[i] === '--map') map = JSON.parse(args[++i]);
    else if (args[i] === '--diff') diff = JSON.parse(args[++i]);
    else if (args[i] === '--extra') { extra = JSON.parse(args[++i]); Object.assign(PAIRINGS, extra); }
    else if (args[i] === '--no-check') check = false;
    else N = parseInt(args[i], 10);
  }
  const names = Object.keys(PAIRINGS).filter((n) => !only || only.includes(n));
  const CH = 20;
  const jobs = [];
  for (const name of names) for (let i0 = 0; i0 < N; i0 += CH) jobs.push({ name, i0, i1: Math.min(N, i0 + CH) });
  const res = {};
  for (const name of names) res[name] = { w: 0, d: 0, l: 0, ga: 0, gb: 0, shots: 0, saves: 0, ticks: 0, n: 0, raw: [0, 0, 0], cnt: [0, 0, 0], rat: [0, 0, 0] };
  const nw = Math.max(1, Math.min(10, availableParallelism() - 1, jobs.length));
  const t0 = performance.now();
  await new Promise((resolve, reject) => {
    let next = 0, live = 0;
    for (let k = 0; k < nw; k++) {
      const w = new Worker(fileURLToPath(import.meta.url), { workerData: { map, diff, extra } });
      live++;
      const feed = () => { if (next < jobs.length) w.postMessage(jobs[next++]); else w.postMessage(null); };
      w.on('message', (a) => {
        const r = res[a.name];
        for (const k of ['w', 'd', 'l', 'ga', 'gb', 'shots', 'saves', 'ticks', 'n']) r[k] += a[k];
        for (let j = 0; j < 3; j++) { r.raw[j] += a.raw[j]; r.cnt[j] += a.cnt[j]; r.rat[j] += a.rat[j]; }
        feed();
      });
      w.on('error', reject);
      w.on('exit', () => { if (--live === 0) resolve(); });
      feed();
    }
  });
  const secs = (performance.now() - t0) / 1000;

  // ---- report ----
  const pct = (x) => (100 * x).toFixed(1) + '%';
  console.log(`career calibration: ${N} matches per pairing, ${names.length} pairings, ${nw} workers, ${secs.toFixed(0)} s`);
  console.log('');
  for (const name of names) {
    const r = res[name];
    console.log(`${name.padEnd(11)} W/D/L ${pct(r.w / r.n).padStart(6)} ${pct(r.d / r.n).padStart(6)} ${pct(r.l / r.n).padStart(6)}` +
      `   goals ${(r.ga / r.n).toFixed(2)}-${(r.gb / r.n).toFixed(2)} (${((r.ga + r.gb) / r.n).toFixed(2)})` +
      `   shots ${(r.shots / r.n).toFixed(1)}  saves ${(r.saves / r.n).toFixed(1)}`);
  }
  console.log('');
  let fails = 0;
  const band = (label, value, ok) => { if (!ok) fails++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${label.padEnd(58)} ${value}`); };
  const has = (n) => res[n] && res[n].n > 0;
  const R = (n) => res[n];
  const goals = (n) => (R(n).ga + R(n).gb) / R(n).n;
  const fr = (n, k) => R(n)[k] / R(n).n;
  const wl = (n) => 100 * (R(n).w - R(n).l) / R(n).n;
  const ppmA = (n) => (3 * R(n).w + R(n).d) / R(n).n;
  if (has('eq70')) {
    band('70 v 70: goals a match 2.4-4.0', goals('eq70').toFixed(2), goals('eq70') >= 2.4 && goals('eq70') <= 4.0);
    band('70 v 70: draws 15-30%', pct(fr('eq70', 'd')), fr('eq70', 'd') >= 0.15 && fr('eq70', 'd') <= 0.30);
  }
  if (has('eq80')) {
    band('80 v 80: goals a match 2.2-4.0', goals('eq80').toFixed(2), goals('eq80') >= 2.2 && goals('eq80') <= 4.0);
    band('80 v 80: draws <= 32%', pct(fr('eq80', 'd')), fr('eq80', 'd') <= 0.32);
  }
  if (has('eq58')) band('58 v 58: goals a match 2.0-4.5', goals('eq58').toFixed(2), goals('eq58') >= 2.0 && goals('eq58') <= 4.5);
  if (has('s78v62')) {
    band('78 v 62: stronger wins 65-85%', pct(fr('s78v62', 'w')), fr('s78v62', 'w') >= 0.65 && fr('s78v62', 'w') <= 0.85);
    band('78 v 62: stronger loses <= 12%', pct(fr('s78v62', 'l')), fr('s78v62', 'l') <= 0.12);
  }
  if (has('s72v68')) band('72 v 68: stronger wins 40-55%', pct(fr('s72v68', 'w')), fr('s72v68', 'w') >= 0.40 && fr('s72v68', 'w') <= 0.55);
  if (has('gk')) {
    band('GK 85 v GK 55 (outfields 70): better keeper wins >= 45%', pct(fr('gk', 'w')), fr('gk', 'w') >= 0.45);
    band('GK 85 v GK 55 (outfields 70): better keeper loses <= 30%', pct(fr('gk', 'l')), fr('gk', 'l') <= 0.30);
  }
  for (const [k, min] of [['pac', 8], ['sho', 8], ['def', 8], ['pas', 5]]) {
    if (has(k)) band(`${k.toUpperCase()} 85 v 70 (outfield four): W - L >= +${min} points`, (wl(k) >= 0 ? '+' : '') + wl(k).toFixed(1), wl(k) >= min);
  }
  if (has('mirror')) {
    const mir = (1.5 * (R('mirror').w + R('mirror').l) + R('mirror').d) / R('mirror').n;
    const gm = goals('mirror');
    for (const [n, label, sgn] of [['defv', 'DEFENSIVE', -1], ['attv', 'ATTACKING', 1]]) {
      if (!has(n)) continue;
      const d = ppmA(n) - mir;
      band(`${label} v BALANCED at 70: points a match within 0.08 of mirror (${mir.toFixed(3)})`,
        `${ppmA(n).toFixed(3)} (${d >= 0 ? '+' : ''}${d.toFixed(3)})`, Math.abs(d) <= 0.08);
      const g = goals(n) / gm - 1;
      band(`${label} v BALANCED at 70: total goals ${sgn < 0 ? '-15% or less' : '+15% or more'} (mirror ${gm.toFixed(2)})`,
        `${goals(n).toFixed(2)} (${g >= 0 ? '+' : ''}${(100 * g).toFixed(1)}%)`, sgn < 0 ? g <= -0.15 : g >= 0.15);
    }
  }
  const rsrc = has('eq70') ? 'eq70' : null;
  if (rsrc) {
    const r = R(rsrc);
    const par = r.raw.map((v, k) => v / r.cnt[k]);
    console.log(`      measured PAR (mean raw, ${r.n} CPU matches at 70): [${par.map((v) => v.toFixed(2)).join(', ')}]   stored PAR: [${M.PAR.join(', ')}]`);
    ['GK', 'DF', 'FW'].forEach((lab, k) => {
      const mean = r.rat[k] / r.cnt[k] / 10;
      band(`ratings: mean ${lab} rating 6.3-6.7`, mean.toFixed(2), mean >= 6.3 && mean <= 6.7);
    });
  }
  const played = (n, label, k, cmp, lim) => {
    if (!has(n)) return;
    const v = fr(n, k);
    band(label, pct(v), cmp === '<=' ? v <= lim : v >= lim);
  };
  played('hardCasual', 'played, hard: casual 70 v 70 wins <= 50%', 'w', '<=', 0.5);
  played('hardSharp', 'played, hard: sharp 62 v 78 wins <= 40%', 'w', '<=', 0.4);
  played('easyCasual', 'played, easy: casual 62 v 78 wins >= 40%', 'w', '>=', 0.4);
  played('idleEasy', 'played, easy: idle (70 v 70) loses >= 95%', 'l', '>=', 0.95);
  played('idleNormal', 'played, normal: idle (70 v 70) loses >= 95%', 'l', '>=', 0.95);
  played('idleHard', 'played, hard: idle (70 v 70) loses >= 95%', 'l', '>=', 0.95);
  console.log('');
  console.log(fails ? `${fails} band(s) FAILED` : 'all bands PASS');
  process.exit(check && fails ? 1 : 0);
}

if (isMainThread) main().catch((e) => { console.error(e); process.exit(2); });
