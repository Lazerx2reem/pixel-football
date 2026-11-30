// Career balance measure (Phase 6.3, docs/specs/phase6-3-career-balance.md): whole simulated
// manager careers, with and without Phase 4's injuries and bans.
//   node tools/career_season_sim.mjs [seeds=60] [--seasons 3] [--clubs 0,3,7] [--only A,B]
//        [--c '{"injBase":0.01}' | --c '[{..},{..}]'] [--keep]
// The scripted manager: manager mode at the given club; PICK BEST (the fitness-aware auto-pick)
// before every round, with auto-rotation on; never buys, sells or accepts a bid; at each season
// end renews every expiring contract it can afford, promotes nobody, never upgrades the academy
// and always stays (no job offer taken). Every match is quick-simulated (playRound with no
// played match), so the career difficulty plays no part. --keep (a sensitivity check): the
// manager never presses PICK BEST; his stored five changes only by auto-rotation, and an injured
// or suspended starter is covered for the match only.
// Variants: A the current EXTRAS; B the injury and booking rates at 0 (injBase, bookPerTackle,
// redPerMatch); C (C1, C2.. for an array) candidate EXTRAS values given with --c. EXTRAS is
// overridden through withExtras (src/career/extras.js), which puts every value back.
// Career seeds 30011 + i * 7919, the same for every variant and club, so the variants are
// paired: each difference is taken per (club, seed, season) and printed with its standard
// error. Per variant: league finish and points of the user's club, the share of seasons with
// the objective met, the mean slot overall of the five it fielded (and of its best five,
// fitness and absences ignored), injuries and bans per club per season (the user's club, and
// the CPU clubs' mean), and the CPU clubs' table spread (SD and range of their points).
// "Noticeably harder" (the spec): against B, more than 2 points or 0.5 places a season lost,
// or the objective rate down by more than 5 percentage points.
// Deterministic by seed; work spread over worker threads (one per core, max 10).

import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import * as F from '../src/career/flow.js';
import { CLUBS } from '../src/career/data.js';
import { slotOverall } from '../src/career/model.js';
import { withExtras } from '../src/career/extras.js';

const ZERO = { injBase: 0, bookPerTackle: 0, redPerMatch: 0 };
const BAND = { pts: 2, pos: 0.5, obj: 5 };

// ---- one career ------------------------------------------------------------------------------
function renewAll(st) {
  // refused when short of money: he leaves (or stays a season) when the next season starts
  for (const x of st.review.renewals.slice()) F.renewContract(st, x.pid);
}

function runCareer(club, seed, seasons, keep) {
  const st = F.newCareer({ seed, mode: 'manager', difficulty: 2, club });
  const P = st.players, out = [];
  for (let season = 1; season <= seasons; season++) {
    const rec = { club, seed, season, pos: 0, pts: 0, met: 0, target: st.objective.target,
      fld: 0, best: 0, n: 0, inj: new Array(8).fill(0), ban: new Array(8).fill(0), sd: 0, range: 0 };
    while (st.phase === 'season') {
      if (!keep) F.pickBest(st);
      const uc = st.userClub, n = P.length;
      const inj0 = new Int32Array(n), ban0 = new Int32Array(n), club0 = new Int32Array(n), fit0 = new Float64Array(n);
      for (let i = 0; i < n; i++) { inj0[i] = P[i].inj; ban0[i] = P[i].ban; club0[i] = P[i].club; fit0[i] = P[i].fit; }
      const best = F.bestStrength(st, uc);
      const rep = F.playRound(st, null);
      if (!rep) throw new Error(`playRound refused: club ${club} seed ${seed} season ${season}`);
      if (rep.fixture) {
        const mine = rep.fixture.pids.slice(rep.fixture.human * 5, rep.fixture.human * 5 + 5);
        let s = 0;
        for (let k = 0; k < 5; k++) s += slotOverall(P[mine[k]], k);
        rec.fld += s / 5; rec.best += best; rec.n++;
      }
      const res = st.results[st.results.length - 1], played = new Array(8).fill(false);
      for (const r of res) { played[r.h] = true; played[r.a] = true; }
      for (let i = 0; i < n; i++) {
        const c = club0[i];
        if (c < 0) continue;
        if (P[i].inj > Math.max(0, inj0[i] - 1)) rec.inj[c]++;
        if (P[i].ban > (ban0[i] > 0 && played[c] ? ban0[i] - 1 : ban0[i])) rec.ban[c]++;
      }
    }
    const h = st.history[st.history.length - 1], uc = st.userClub;
    rec.pos = h.pos; rec.met = h.objective.met; rec.pts = st.table[uc].pts;
    const cpu = [];
    for (let c = 0; c < 8; c++) if (c !== uc) cpu.push(st.table[c].pts);
    const mean = cpu.reduce((a, b) => a + b, 0) / cpu.length;
    rec.sd = Math.sqrt(cpu.reduce((a, b) => a + (b - mean) * (b - mean), 0) / cpu.length);
    rec.range = Math.max(...cpu) - Math.min(...cpu);
    out.push(rec);
    if (season < seasons) {
      renewAll(st);
      const r = F.nextSeason(st, -1);
      if (!r.ok) throw new Error(`nextSeason refused: ${r.why}`);
    }
  }
  return out;
}

if (!isMainThread) {
  parentPort.on('message', (job) => {
    if (job === null) { process.exit(0); }
    const rows = [];
    withExtras(job.over, () => {
      for (const seed of job.seeds) for (const r of runCareer(job.club, seed, job.seasons, job.keep)) rows.push(r);
    });
    parentPort.postMessage({ v: job.v, rows });
  });
}

// ---- main ------------------------------------------------------------------------------------
async function main() {
  const args = process.argv.slice(2);
  let N = 60, seasons = 3, clubs = [0, 3, 7], only = null, cand = [], keep = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--seasons') seasons = parseInt(args[++i], 10);
    else if (args[i] === '--clubs') clubs = args[++i].split(',').map(Number);
    else if (args[i] === '--only') only = args[++i].split(',');
    else if (args[i] === '--keep') keep = true;
    else if (args[i] === '--c') { const c = JSON.parse(args[++i]); cand = Array.isArray(c) ? c : [c]; }
    else N = parseInt(args[i], 10);
  }
  const variants = [{ name: 'A', over: {} }, { name: 'B', over: ZERO }];
  cand.forEach((c, k) => variants.push({ name: cand.length > 1 ? `C${k + 1}` : 'C', over: c }));
  const used = variants.filter(v => !only || only.includes(v.name));
  const seeds = [];
  for (let i = 0; i < N; i++) seeds.push(30011 + i * 7919);
  const CH = 3;
  const jobs = [];
  for (const v of used) for (const club of clubs) for (let i = 0; i < N; i += CH) {
    jobs.push({ v: v.name, over: v.over, club, seasons, keep, seeds: seeds.slice(i, i + CH) });
  }
  const rows = {};
  for (const v of used) rows[v.name] = [];
  const nw = Math.max(1, Math.min(10, availableParallelism() - 1, jobs.length));
  const t0 = performance.now();
  await new Promise((resolve, reject) => {
    let next = 0, live = 0;
    for (let k = 0; k < nw; k++) {
      const w = new Worker(fileURLToPath(import.meta.url));
      live++;
      const feed = () => { if (next < jobs.length) w.postMessage(jobs[next++]); else w.postMessage(null); };
      w.on('message', (msg) => { rows[msg.v].push(...msg.rows); feed(); });
      w.on('error', reject);
      w.on('exit', () => { if (--live === 0) resolve(); });
      feed();
    }
  });
  const secs = (performance.now() - t0) / 1000;
  // a fixed order whatever order the workers finished in
  const key = r => `${r.club}:${r.seed}:${r.season}`;
  for (const v of used) rows[v.name].sort((a, b) => (a.club - b.club) || (a.seed - b.seed) || (a.season - b.season));

  const code = c => CLUBS[c].code;
  console.log(`career season sim: ${N} seeds x ${seasons} seasons, clubs ${clubs.map(c => `${code(c)} (${CLUBS[c].stars}*)`).join(' ')}, ` +
    `${used.length} variants, ${nw} workers, ${secs.toFixed(0)} s; manager: ${keep ? 'keeps his five (--keep)' : 'PICK BEST every round'}`);
  for (const v of used) if (v.name !== 'A') console.log(`  ${v.name}: ${JSON.stringify(v.over)}`);
  console.log('');
  const head = 'var  club   n    pts    pos   obj%  fielded  best  | inj/ssn bans/ssn | CPU inj bans | CPU pts SD range';
  console.log(head);
  const mean = (list, f) => list.reduce((a, r) => a + f(r), 0) / Math.max(1, list.length);
  const line = (name, label, list) => {
    const cpuOf = (r, k) => { let s = 0; for (let c = 0; c < 8; c++) if (c !== r.club) s += r[k][c]; return s / 7; };
    console.log(`${name.padEnd(4)} ${label.padEnd(4)} ${String(list.length).padStart(4)}  ${mean(list, r => r.pts).toFixed(2).padStart(5)}  ` +
      `${mean(list, r => r.pos).toFixed(2).padStart(4)}  ${(100 * mean(list, r => r.met)).toFixed(1).padStart(5)}  ` +
      `${mean(list, r => r.fld / r.n).toFixed(2).padStart(7)}  ${mean(list, r => r.best / r.n).toFixed(2).padStart(5)} | ` +
      `${mean(list, r => r.inj[r.club]).toFixed(2).padStart(7)} ${mean(list, r => r.ban[r.club]).toFixed(2).padStart(8)} | ` +
      `${mean(list, r => cpuOf(r, 'inj')).toFixed(2).padStart(7)} ${mean(list, r => cpuOf(r, 'ban')).toFixed(2).padStart(4)} | ` +
      `${mean(list, r => r.sd).toFixed(2).padStart(10)} ${mean(list, r => r.range).toFixed(1).padStart(5)}`);
  };
  for (const v of used) {
    for (const c of clubs) line(v.name, code(c), rows[v.name].filter(r => r.club === c));
    line(v.name, 'ALL', rows[v.name]);
  }

  if (!rows.B || !rows.B.length) return;
  const byKey = new Map(rows.B.map(r => [key(r), r]));
  console.log('');
  console.log(`paired differences against B (mean +- standard error); the band: points >= -${BAND.pts}, places <= +${BAND.pos}, objective >= -${BAND.obj} pp`);
  console.log('var  club     points           places           objective pp');
  const stat = (d) => {
    const n = d.length, m = d.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(d.reduce((a, b) => a + (b - m) * (b - m), 0) / Math.max(1, n - 1));
    return { m, se: sd / Math.sqrt(n) };
  };
  const fmt = (s, k = 1) => `${(s.m * k >= 0 ? '+' : '') + (s.m * k).toFixed(2)} +- ${(s.se * k).toFixed(2)}`.padEnd(17);
  for (const v of used) {
    if (v.name === 'B') continue;
    const groups = clubs.map(c => [code(c), rows[v.name].filter(r => r.club === c)]).concat([['ALL', rows[v.name]]]);
    for (const [label, list] of groups) {
      const pair = list.map(r => [r, byKey.get(key(r))]).filter(x => x[1]);
      const dp = stat(pair.map(([a, b]) => a.pts - b.pts));
      const dq = stat(pair.map(([a, b]) => a.pos - b.pos));
      const dobj = stat(pair.map(([a, b]) => a.met - b.met));
      let verdict = '';
      if (label === 'ALL') {
        const harder = dp.m < -BAND.pts || dq.m > BAND.pos || 100 * dobj.m < -BAND.obj;
        verdict = harder ? '  NOTICEABLY HARDER' : '  within the band';
      }
      console.log(`${v.name.padEnd(4)} ${label.padEnd(4)}  ${fmt(dp)} ${fmt(dq)} ${fmt(dobj, 100)}${verdict}`);
    }
  }
}

if (isMainThread) main().catch((e) => { console.error(e); process.exit(2); });
