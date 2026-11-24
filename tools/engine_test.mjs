// Engine checks for the career-mode hooks (spec section 2.6).
//   node tools/engine_test.mjs
// Every check uses fixed seeds, so the run is deterministic. Prints one PASS/FAIL line per
// check (with the numbers behind it) and exits non-zero if any check fails.

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PS, EV, ACT, PSTAT, PSTAT_N, oppGoalX } from '../src/sim/defs.js';
import { AI, FIELD, DT, PLAYER, TEAM_INFO } from '../src/config.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const t0 = Date.now();
let failed = 0;
function report(id, ok, msg) {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}

// ---- state hash (the same as tools/sim_fingerprint.mjs) ------------------------
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
function mix(h, v) {
  f64[0] = v;
  for (let k = 0; k < 2; k++) {
    let w = u32[k];
    for (let i = 0; i < 4; i++) { h ^= w & 255; h = Math.imul(h, 16777619); w >>>= 8; }
  }
  return h >>> 0;
}
function hashState(h, m) {
  const b = m.ball;
  h = mix(h, m.tick); h = mix(h, m.state); h = mix(h, m.half); h = mix(h, m.time);
  h = mix(h, m.score[0]); h = mix(h, m.score[1]);
  h = mix(h, m.shots[0]); h = mix(h, m.shots[1]); h = mix(h, m.saves[0]); h = mix(h, m.saves[1]);
  h = mix(h, b.x); h = mix(h, b.y); h = mix(h, b.z); h = mix(h, b.vx); h = mix(h, b.vy); h = mix(h, b.vz);
  h = mix(h, b.spin); h = mix(h, b.owner ? b.owner.team.idx * 5 + b.owner.idx : -1);
  for (const p of m.players) {
    h = mix(h, p.x); h = mix(h, p.y); h = mix(h, p.vx); h = mix(h, p.vy);
    h = mix(h, p.state); h = mix(h, p.frame); h = mix(h, p.dir); h = mix(h, p.charge);
  }
  h = mix(h, m.teams[0].selected); h = mix(h, m.teams[1].selected);
  return h;
}

// ---- helpers ----------------------------------------------------------------
const NEUTRAL = { spd: 1, aim: 1, pow: 1, pas: 1, tak: 1 };
function players(mod0, mod1) {
  const row = (t, mod) => {
    const r = [];
    for (let i = 0; i < 5; i++) r.push({ ...NEUTRAL, ...(typeof mod === 'function' ? mod(i) : mod), sheet: t * 5 + i });
    return r;
  };
  return [row(0, mod0 || {}), row(1, mod1 || {})];
}
const INFO = [{ name: 'AAA', chip: 27 }, { name: 'BBB', chip: 20 }];
const NAMES = ['A. ONE', 'A. TWO', 'A. THREE', 'A. FOUR', 'A. FIVE', 'B. ONE', 'B. TWO', 'B. THREE', 'B. FOUR', 'B. FIVE'];

function finite(m) {
  const b = m.ball;
  for (const v of [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.spin, m.time, m.passT]) if (!Number.isFinite(v)) return false;
  for (const t of m.teams) {
    if (!Number.isFinite(t.call)) return false;
    const pc = t.perc;
    for (const v of [pc.x, pc.y, pc.z, pc.vx, pc.vy, pc.vz, t.percDelay]) if (!Number.isFinite(v)) return false;
  }
  for (const p of m.players) {
    for (const v of [p.x, p.y, p.vx, p.vy, p.fx, p.fy, p.charge, p.stateT, p.cmd.mx, p.cmd.my, p.cmd.err, p.ai.it, p.ai.supX, p.ai.supY]) {
      if (!Number.isFinite(v)) return false;
    }
  }
  return true;
}

let nanSeen = 0;
// Plays to full time (+90 ticks of celebration, like the fingerprint). `each(m)` runs
// before every step. Returns the fingerprint-style hash.
function play(m, opts = {}) {
  let h = 2166136261, guard = 0;
  while (m.state !== ST.FULLTIME) {
    if (m.state === ST.HALFTIME && opts.skip) m.skip = true;
    if (opts.each) opts.each(m);
    stepMatch(m);
    if (opts.after) opts.after(m);
    if (m.tick % 600 === 0) h = hashState(h, m);
    if (m.tick % 60 === 0 && !finite(m)) nanSeen++;
    if (++guard > 60 * 900) throw new Error('match did not finish');
  }
  for (let i = 0; i < 90; i++) stepMatch(m);
  h = hashState(h, m);
  if (!finite(m)) nanSeen++;
  return h;
}
const row = (m, gi, k) => m.pstat[gi * PSTAT_N + k];

// ---- (a) fingerprint ----------------------------------------------------------
{
  const r = spawnSync(process.execPath, [resolve(ROOT, 'tools/sim_fingerprint.mjs')], { encoding: 'utf8' });
  const line = (r.stdout || '').trim().split('\n').pop();
  // the 34 original cases plus 6 with autoSwitch on, appended
  report('a', r.status === 0 && /^40\/40 cases identical/.test(line), `fingerprint: ${line}`);
}

// ---- (b) neutral career == demo ---------------------------------------------
{
  let same = 0;
  const bad = [];
  for (let i = 0; i < 10; i++) {
    const seed = 101 + i * 7919;
    const skip = { skip: (seed & 1) === 1 };
    const hd = play(createMatch({ mode: 'demo', difficulty: 'normal', seed }), skip);
    // Half the seeds use copies of the profile, as career code builds its own objects.
    const prof = i & 1 ? [{ ...AI.normal }, { ...AI.normal }] : [AI.normal, AI.normal];
    const hc = play(createMatch({
      mode: 'career', seed, profiles: prof, players: players(), lock: [-1, -1], info: INFO, names: NAMES,
    }), skip);
    if (hd === hc) same++; else bad.push(seed);
  }
  // Defaults for the non-career modes.
  const md = createMatch({ mode: 'demo', seed: 3 });
  const defaultsOk = md.info === TEAM_INFO && md.pname === null && md.teams[0].lock === -1 && md.teams[1].lock === -1;
  report('b', same === 10 && defaultsOk,
    `neutral career match reproduces the demo hash for ${same}/10 seeds${bad.length ? ` (differs: ${bad.join(', ')})` : ''}; ` +
    `defaults m.info === TEAM_INFO, m.pname === null, lock -1: ${defaultsOk}`);
}

// ---- (c) every multiplier is read --------------------------------------------
{
  const vals = { spd: 1.08, aim: 0.5, pow: 1.1, pas: 0.5, tak: 1.5 };
  const seeds = [7, 1009, 50021];
  const neutral = seeds.map(seed => play(createMatch({ mode: 'career', seed, profiles: [AI.normal, AI.normal], players: players() }), { skip: true }));
  const res = [];
  let ok = true;
  for (const k of Object.keys(vals)) {
    let differ = 0;
    seeds.forEach((seed, j) => {
      const h = play(createMatch({ mode: 'career', seed, profiles: [AI.normal, AI.normal], players: players({ [k]: vals[k] }) }), { skip: true });
      if (h !== neutral[j]) differ++;
    });
    res.push(`${k}=${vals[k]} ${differ}/3`);
    if (differ < 1) ok = false;
  }
  report('c', ok, `final hash differs from neutral (seeds ${seeds.join(', ')}): ${res.join(', ')}`);
}

// ---- (d) a favourable side wins ----------------------------------------------
{
  const fav = { spd: 1.08, aim: 0.5, pow: 1.1, pas: 0.5, tak: 1.5 };
  let w = 0, d = 0, l = 0, gf = 0, ga = 0;
  for (let i = 0; i < 200; i++) {
    const side = i < 100 ? 0 : 1;
    const m = createMatch({
      mode: 'career', seed: 2000 + i * 7919, profiles: [AI.normal, AI.normal],
      players: side === 0 ? players(fav, {}) : players({}, fav),
    });
    play(m, { skip: true });
    const a = m.score[side], b = m.score[1 - side];
    gf += a; ga += b;
    if (a > b) w++; else if (a < b) l++; else d++;
  }
  report('d', w > l && gf > ga, `all five favourable (${JSON.stringify(fav)}), 200 matches, sides swapped after 100: ` +
    `W/D/L ${w}/${d}/${l}, goals ${gf}-${ga}`);
}

// ---- (e) statistics invariants -------------------------------------------------
{
  const pairs = [['normal', 'normal'], ['hard', 'easy'], ['easy', 'hard'], ['normal', 'hard'], ['mate', 'normal']];
  let rawShort = 0, nonShot = 0;
  let goals = 0, own = 0, bad = 0, assists = 0, passes = 0, passOk = 0, inter = 0, tackles = 0, lost = 0, saves = 0, kSaves = 0, shots = 0;
  const why = [];
  for (let i = 0; i < 100; i++) {
    const pr = pairs[i % pairs.length];
    // Mixed per-player multipliers on half the matches, to cover non-neutral paths too.
    const mod = i & 1 ? (j => ({ spd: 0.94 + 0.03 * j, aim: 0.8 + 0.1 * j, pow: 0.95 + 0.03 * j, pas: 1.2 - 0.1 * j, tak: 0.8 + 0.1 * j })) : {};
    const m = createMatch({ mode: 'career', seed: 3000 + i * 7919, profiles: [AI[pr[0]], AI[pr[1]]], players: players(mod, {}) });
    // m.saves counts every keeper roll won against a fast ball last touched by the other
    // side, including slide-knocks and untargeted kicks; SAVES (spec 2.5) only counts balls
    // from a shot (m.shotBy). Note the m.saves increments made with no opposition shot in
    // flight at the start of the tick, so the comparison below is like for like.
    const noShot = [0, 0];
    let sb = null, sv0 = 0, sv1 = 0;
    play(m, {
      skip: true,
      each(m) { sb = m.shotBy; sv0 = m.saves[0]; sv1 = m.saves[1]; },
      after(m) {
        if (m.saves[0] > sv0 && !(sb !== null && sb.team.idx === 1)) noShot[0] += m.saves[0] - sv0;
        if (m.saves[1] > sv1 && !(sb !== null && sb.team.idx === 0)) noShot[1] += m.saves[1] - sv1;
      },
    });
    const g = [0, 0], og = [0, 0], sh = [0, 0];
    for (let k = 0; k < m.glog.n; k++) if (m.glog.og[k]) og[m.glog.team[k]]++;
    for (let gi = 0; gi < 10; gi++) {
      const t = gi < 5 ? 0 : 1;
      g[t] += row(m, gi, PSTAT.GOALS); sh[t] += row(m, gi, PSTAT.SHOTS);
      if (row(m, gi, PSTAT.PASS_OK) > row(m, gi, PSTAT.PASSES)) { bad++; why.push(`m${i} gi${gi} PASS_OK > PASSES`); }
      assists += row(m, gi, PSTAT.ASSISTS); passes += row(m, gi, PSTAT.PASSES); passOk += row(m, gi, PSTAT.PASS_OK);
      inter += row(m, gi, PSTAT.INTERCEPTS); tackles += row(m, gi, PSTAT.TACKLES); lost += row(m, gi, PSTAT.LOST);
      saves += row(m, gi, PSTAT.SAVES);
    }
    let ta = 0, tg = 0;
    for (let gi = 0; gi < 10; gi++) { ta += row(m, gi, PSTAT.ASSISTS); tg += row(m, gi, PSTAT.GOALS); }
    if (ta > tg) { bad++; why.push(`m${i} ASSISTS ${ta} > GOALS ${tg}`); }
    if (m.glog.n !== Math.min(64, m.score[0] + m.score[1])) { bad++; why.push(`m${i} glog.n`); }
    for (let t = 0; t < 2; t++) {
      if (g[t] + og[t] !== m.score[t]) { bad++; why.push(`m${i} t${t} goals ${g[t]}+${og[t]} != ${m.score[t]}`); }
      if (sh[t] !== m.shots[t]) { bad++; why.push(`m${i} t${t} SHOTS ${sh[t]} != ${m.shots[t]}`); }
    }
    // SAVES rows belong to the keepers' teams; m.saves is indexed by the keeper's team.
    for (let t = 0; t < 2; t++) {
      let s = 0;
      for (let i2 = 0; i2 < 5; i2++) s += row(m, t * 5 + i2, PSTAT.SAVES);
      // Spec 2.6 says SAVES rows >= m.saves; adjusted to discount non-shot saves (see above).
      if (s < m.saves[t] - noShot[t]) { bad++; why.push(`m${i} t${t} SAVES rows ${s} < m.saves ${m.saves[t]} - ${noShot[t]} non-shot`); }
      if (s < m.saves[t]) rawShort++;
      kSaves += m.saves[t]; nonShot += noShot[t];
    }
    for (let k = 0; k < m.glog.n; k++) {
      goals++;
      if (m.glog.og[k]) own++;
      const mn = m.glog.min[k];
      if (mn < 1 || mn > 90) { bad++; why.push(`m${i} minute ${mn}`); }
    }
    shots += m.shots[0] + m.shots[1];
  }
  const ogPct = 100 * own / Math.max(1, goals);
  report('e', bad === 0 && ogPct < 3,
    `100 CPU matches: ${goals} goals, own goals ${own} (${ogPct.toFixed(1)}% < 3%), assists ${assists}, ` +
    `per match passes ${(passes / 100).toFixed(1)} ok ${(passOk / 100).toFixed(1)}, intercepts ${(inter / 100).toFixed(1)}, ` +
    `tackles ${(tackles / 100).toFixed(1)}, lost ${(lost / 100).toFixed(1)}, keeper SAVES ${saves} vs m.saves ${kSaves} ` +
    `(${nonShot} of them not from a shot; raw SAVES < m.saves in ${rawShort} team-match(es)), ` +
    `shots ${shots}; invariant violations ${bad}${why.length ? ': ' + why.slice(0, 6).join('; ') : ''}`);
}

// ---- lock-mode helpers ------------------------------------------------------------
function lockMatch(seed, side, slot, ctrl, extra = {}) {
  const lock = [-1, -1];
  if (ctrl) lock[side] = slot;
  return createMatch({
    mode: 'career', seed, profiles: [AI.normal, AI.normal], players: players(),
    ctrl0: ctrl && side === 0 ? ctrl : null, ctrl1: ctrl && side === 1 ? ctrl : null, lock, ...extra,
  });
}
const SEEDS20 = Array.from({ length: 20 }, (_, i) => 4000 + i * 7919);
const CONFIGS = [];
for (const slot of [3, 1]) for (const side of [0, 1]) CONFIGS.push({ slot, side });

// ---- (f) lock mode with an idle pad ----------------------------------------------------
{
  let selBad = 0, chaserBad = 0, coverBad = 0, cmdBad = 0, theyTicks = 0, theyOk = 0;
  let supBad = 0, supTicks = 0, idleCtrl = 0, idlePlay = 0;
  const tk = [];
  let tackOk = true;
  for (const { slot, side } of CONFIGS) {
    let lockT = 0, aiT = 0;
    for (const seed of SEEDS20) {
      const pad = makeInputSlot();
      const m = lockMatch(seed, side, slot, pad);
      const team = m.teams[side], pro = team.players[slot];
      if (team.selected !== slot) selBad++;
      let ptBefore = null, they = false, live = false;
      play(m, {
        skip: true,
        each(m) {
          ptBefore = m.passTarget;
          live = m.state === ST.PLAY;
          const o = m.ball.owner;
          they = m.state === ST.PLAY && o !== null && o.team !== team;
        },
        after(m) {
          if (team.selected !== slot) selBad++;
          if (team.cover === pro) coverBad++;
          if (team.chaser === pro && ptBefore !== pro) chaserBad++;
          if (pro.cmd.mx !== 0 || pro.cmd.my !== 0 || pro.cmd.passPressed || pro.cmd.shoot || pro.cmd.tacklePressed) cmdBad++;
          if (they) { theyTicks++; if (team.chaser !== null && team.chaser !== pro) theyOk++; }
          // The pro's support spot is where he stood when the team thought (mates space off it).
          if (live) { supTicks++; if (pro.ai.supX !== pro.px || pro.ai.supY !== pro.py) supBad++; }
        },
      });
      idleCtrl += m.ctrlTicks[side] + m.ctrlTicks[1 - side]; idlePlay += m.playTicks;
      for (let i = 1; i < 5; i++) if (i !== slot) lockT += row(m, side * 5 + i, PSTAT.TACKLES);
      const a = lockMatch(seed, side, slot, null);
      play(a, { skip: true });
      for (let i = 1; i < 5; i++) if (i !== slot) aiT += row(a, side * 5 + i, PSTAT.TACKLES);
    }
    if (lockT * 2 < aiT) tackOk = false;
    tk.push(`slot ${slot} team ${side}: ${lockT} vs ${aiT}`);
  }

  // Stick right for 60 ticks moves the locked player right by more than 30 px.
  let windows = 0, moved = 0, minDx = 1e9;
  for (const { slot, side } of CONFIGS) {
    for (const seed of SEEDS20) {
      const pad = makeInputSlot();
      const m = lockMatch(seed, side, slot, pad);
      const pro = m.teams[side].players[slot];
      let hold = -1, x0 = 0, done = 0, guard = 0;
      while (m.state !== ST.FULLTIME && done < 3 && guard++ < 60 * 400) {
        if (m.state === ST.HALFTIME) m.skip = true;
        if (hold < 0 && m.state === ST.PLAY && m.playTicks > 600 * (done + 1) && pro.state === PS.NORMAL && pro.x < FIELD.x1 - 110) {
          hold = 60; x0 = pro.x; pad.mx = 1;
        }
        stepMatch(m);
        if (hold > 0) {
          if (m.state !== ST.PLAY) { hold = -1; pad.mx = 0; continue; }     // play stopped: no verdict
          if (--hold === 0) {
            const dx = pro.x - x0;
            windows++; if (dx > 30) moved++;
            if (dx < minDx) minDx = dx;
            hold = -1; pad.mx = 0; done++;
          }
        }
      }
    }
  }
  const theyPct = 100 * theyOk / Math.max(1, theyTicks);
  const ok = selBad === 0 && chaserBad === 0 && coverBad === 0 && cmdBad === 0 && theyPct >= 95 && tackOk &&
    windows >= 100 && moved === windows && supBad === 0 && idleCtrl === 0;
  report('f', ok,
    `lock mode, ${SEEDS20.length} seeds x slots 3/1 x human team 0/1, idle pad: selected!=lock ${selBad}, ` +
    `locked player as chaser outside a pass to him ${chaserBad}, as cover ${coverBad}, cmd not idle ${cmdBad}; ` +
    `opponents on the ball: chaser is an AI mate on ${theyPct.toFixed(1)}% of ${theyTicks} ticks; ` +
    `stick right 60 ticks: ${moved}/${windows} windows moved > 30 px (min ${minDx.toFixed(1)} px); ` +
    `AI mates' TACKLES lock vs fully AI: ${tk.join(', ')}; pro supX/supY != his position on ${supBad}/${supTicks} live ticks; ` +
    `idle pad ctrlTicks ${idleCtrl} of ${idlePlay} play ticks (must be 0)`);
}

// ---- (g) + (h) calls for the ball, with a scripted pro --------------------------------
// The pro runs to loose balls and to passes played to him, takes up a supporting spot
// ahead of the ball and calls for it when a mate has it, closes down the opposition
// carrier, and dribbles at goal and shoots when he has it.
function makePro(seed) { return { s: (seed >>> 0) || 1, cd: 0, charge: 0, want: 0, since: 0 }; }
function prnd(st) { st.s = (Math.imul(st.s, 1103515245) + 12345) >>> 0; return (st.s >>> 8) / 16777216; }
function drivePro(m, team, pro, slot, st) {
  slot.passPressed = false; slot.shootPressed = false; slot.sprintPressed = false;
  slot.mx = 0; slot.my = 0; slot.sprint = false; slot.pass = false;
  if (m.state !== ST.PLAY) { slot.shoot = false; st.charge = 0; return; }
  const b = m.ball, gx = oppGoalX(team), gy = FIELD.cy;
  st.cd--;
  if (b.owner === pro) {
    const D = Math.hypot(gx - pro.x, gy - pro.y);
    if (st.charge > 0 || D < 95) {
      if (st.charge === 0) st.want = 10 + Math.floor(prnd(st) * 14);
      st.charge++;
      slot.mx = team.side; slot.my = (gy - pro.y) / 60;
      slot.shoot = st.charge < st.want;
      if (!slot.shoot) st.charge = 0;
      return;
    }
    const dx = gx - pro.x, dy = (gy - pro.y) * 0.4, dl = Math.hypot(dx, dy) || 1;
    slot.mx = dx / dl; slot.my = dy / dl; slot.sprint = true;
    slot.shoot = false;
    return;
  }
  slot.shoot = false; st.charge = 0;
  const loose = b.owner === null;
  if (loose || m.passTarget === pro || b.owner.team !== team) {
    const lead = Math.min(0.35, Math.hypot(b.x - pro.x, b.y - pro.y) / 120);
    const tx = b.x + b.vx * lead, ty = b.y + b.vy * lead;
    const dx = tx - pro.x, dy = ty - pro.y, d = Math.hypot(dx, dy) || 1;
    slot.mx = dx / d; slot.my = dy / d; slot.sprint = true;
    return;
  }
  // A mate has it: get ahead of the ball, away from it, and call.
  const tx = Math.min(Math.max(b.x + team.side * 60, FIELD.x0 + 20), FIELD.x1 - 20);
  const ty = b.y < gy ? b.y + 45 : b.y - 45;
  const dx = tx - pro.x, dy = ty - pro.y, d = Math.hypot(dx, dy);
  if (d > 6) { slot.mx = dx / d; slot.my = dy / d; slot.sprint = d > 40; }
  if (st.cd <= 0 && m.stateT > 0.1 && prnd(st) < 0.08) { slot.passPressed = true; slot.pass = true; st.cd = 20; }
}

{
  let calls = 0, served = 0, callBad = 0, lateCalls = 0, lateBad = 0;
  let toPro = 0, mateFirst = 0, proFirst = 0, oppFirst = 0, unresolved = 0, sameTickMate = 0;
  const why = [];
  for (const { slot, side } of CONFIGS) {
    for (const seed of SEEDS20) {
      const pad = makeInputSlot();
      const m = lockMatch(seed, side, slot, pad);
      const team = m.teams[side], pro = team.players[slot], b = m.ball;
      const st = makePro(seed * 17 + slot * 3 + side);
      let pending = null;          // call to check after the next tick
      let callNow = null;          // call made this tick
      let lastPress = -1e9;        // tick of the last pass press that registered as a call
      let late = false, afterRestart = -1;
      let tracking = false;
      let passes0 = 0, teamPasses = 0;
      const teamPassSum = () => { let s = 0; for (let i = 0; i < 5; i++) s += row(m, side * 5 + i, PSTAT.PASSES); return s; };
      play(m, {
        skip: true,
        each(m) {
          drivePro(m, team, pro, pad, st);
          callNow = null;
          const o = b.owner;
          if (pad.passPressed && m.state === ST.PLAY && o !== null && o.team === team && o !== pro) {
            lastPress = m.tick + 1;
            if (!o.keeper) callNow = o;
          }
          if (afterRestart >= 0 && pad.passPressed) afterRestart = -1;   // a new call: no verdict
          if (pending) passes0 = row(m, pending.gi, PSTAT.PASSES);
          teamPasses = teamPassSum();
        },
        after(m) {
          // (g) a qualifying call from the previous tick has been served now
          if (pending) {
            served++;
            if (row(m, pending.gi, PSTAT.PASSES) !== passes0 + 1 || team.call !== 0) {
              callBad++;
              if (why.length < 5) why.push(`seed ${seed} slot ${slot} team ${side} tick ${m.tick}: passes +${row(m, pending.gi, PSTAT.PASSES) - passes0}, call ${team.call.toFixed(3)}`);
            }
            pending = null;
          }
          if (callNow !== null) {
            calls++;
            const mt = callNow, dx = pro.x - mt.x, dy = pro.y - mt.y;
            if (m.state === ST.PLAY && b.owner === mt && mt.state === PS.NORMAL && mt.ai.act !== ACT.SHOOT &&
                pro.state === PS.NORMAL && dx * dx + dy * dy > 14 * 14) pending = mt;
          }
          // (g, negative) a call made within 0.7 s before the ball goes dead
          if (m.state !== ST.PLAY && !late && afterRestart < 0) {
            if (m.tick - lastPress <= Math.round(PLAYER.callTime / DT) && m.tick - lastPress >= 0) {
              late = true; lateCalls++;
              if (team.call !== 0) lateBad++;
            }
          }
          if (late && m.state === ST.PLAY) { late = false; afterRestart = 0; }
          else if (afterRestart >= 0 && m.state === ST.PLAY) {
            // the first two live ticks after the restart: nobody plays a pass to the pro
            afterRestart++;
            if (team.call !== 0 || m.passTarget === pro) lateBad++;
            if (afterRestart >= 2) afterRestart = -1;
          } else if (afterRestart >= 0) afterRestart = -1;
          // (h) who first controls a pass played to the pro
          if (tracking) {
            if (m.state !== ST.PLAY) { tracking = false; unresolved++; }
            else if (b.owner !== null) {
              tracking = false;
              if (b.owner === pro) proFirst++;
              else if (b.owner.team === team) mateFirst++;
              else oppFirst++;
            }
          }
          if (!tracking && m.state === ST.PLAY) {
            if (m.passTarget === pro && m.passT === DT) { toPro++; tracking = true; }
            else if (teamPassSum() > teamPasses && m.passTarget === null && b.owner !== null && b.owner.team === team && b.owner !== pro) {
              // A pass taken on the tick it was played: target unknown, counted against us.
              sameTickMate++;
            }
          }
        },
      });
    }
  }
  report('g', callBad === 0 && served >= 200 && lateBad === 0 && lateCalls > 0,
    `calls while an outfield mate had the ball: ${calls}; qualifying ${served}, served as a pass with call cleared: ` +
    `${served - callBad}/${served} (>= 200 needed); calls within ${PLAYER.callTime} s of a dead ball: ${lateCalls}, ` +
    `followed by a pass after the restart or a live call: ${lateBad}${why.length ? '; ' + why.join('; ') : ''}`);
  const mateAll = mateFirst + sameTickMate;
  const pct = 100 * mateAll / Math.max(1, toPro + sameTickMate);
  report('h', toPro >= 200 && pct < 15,
    `scripted pro, ${toPro} passes to him: first control pro ${proFirst}, team-mate ${mateFirst} ` +
    `(+${sameTickMate} same-tick mate takes of unknown target counted against), opponent ${oppFirst}, ` +
    `none before a stoppage ${unresolved}: team-mate first ${pct.toFixed(1)}% (< 15%)`);
}

// ---- (i) NaN and determinism ---------------------------------------------------------------
{
  const mods = j => ({ spd: 0.9 + 0.05 * j, aim: 1.3 - 0.1 * j, pow: 0.9 + 0.05 * j, pas: 0.7 + 0.15 * j, tak: 1.2 - 0.1 * j });
  const hashes = [];
  const stats = [];
  for (let k = 0; k < 2; k++) {
    const pad = makeInputSlot();
    const prof = { ...AI.hard, aggression: 0, slide: 0, pressDist: 1 };
    const m = createMatch({
      mode: 'career', seed: 777, profiles: [{ ...AI.easy }, prof], players: players({}, mods),
      ctrl0: null, ctrl1: pad, lock: [-1, 4], info: INFO, names: NAMES,
    });
    const st = makePro(99);
    const team = m.teams[1], pro = team.players[4];
    hashes.push(play(m, { skip: true, each(m) { drivePro(m, team, pro, pad, st); } }));
    stats.push(Array.from(m.pstat).join(',') + '|' + m.glog.n + '|' + m.ctrlTicks[1] + '/' + m.playTicks);
  }
  // A manager-style career match (human on team 1, no lock) and a 1p match for NaN cover.
  const m2 = createMatch({ mode: 'career', seed: 778, profiles: [AI.hard, AI.mate], players: players(mods, mods), ctrl1: makeInputSlot() });
  play(m2, { skip: true });
  const ctrlOk = m2.ctrlTicks[0] === 0 && m2.ctrlTicks[1] === 0;
  const [ct, pt] = stats[0].split('|')[2].split('/').map(Number);
  const activeOk = pt > 0 && ct >= 0.95 * pt && ct <= pt;
  report('i', nanSeen === 0 && hashes[0] === hashes[1] && stats[0] === stats[1] && ctrlOk && activeOk,
    `non-finite states seen across every match run: ${nanSeen}; same options twice: hash ${hashes[0].toString(16)} / ` +
    `${hashes[1].toString(16)}, stats equal ${stats[0] === stats[1]}; scripted (active) pad ctrlTicks ${ct}/${pt} ` +
    `(${(100 * ct / Math.max(1, pt)).toFixed(1)}%, >= 95% needed); no lock -> 0: ${ctrlOk}`);
}

// ---- (j) calling for a pass that is still travelling to a team-mate --------------------------
{
  let presses = 0, regBad = 0, blipBad = 0, toProPresses = 0, toProBad = 0, relayed = 0, received = 0;
  const hasSwitch = (m, t) => { for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.SWITCH && m.ev.a[k] === t) return true; return false; };
  for (const { slot, side } of CONFIGS) {
    for (const seed of SEEDS20.slice(0, 10)) {
      const pad = makeInputSlot();
      const m = lockMatch(seed, side, slot, pad);
      const team = m.teams[side], pro = team.players[slot], b = m.ball;
      const st = makePro(seed * 31 + slot * 5 + side);
      let kind = 0, cd = 0, watch = null, watchT = 0, got = false;   // kind 1: pass to a mate in flight, 2: to the pro
      play(m, {
        skip: true,
        each(m) {
          drivePro(m, team, pro, pad, st);
          kind = 0;
          const pt = m.passTarget;
          if (m.state === ST.PLAY && b.owner === null && pt !== null && pt.team === team && --cd <= 0) {
            pad.passPressed = true; pad.pass = true; cd = 25;
            kind = pt === pro ? 2 : 1;
          }
        },
        after(m) {
          if (kind === 1) {
            presses++;
            const o = b.owner;
            const keep = m.state === ST.PLAY && (o === null || (o.team === team && o !== pro));
            if (keep !== (team.call === PLAYER.callTime)) regBad++;
            if (!hasSwitch(m, side)) blipBad++;
            if (keep && watch === null) { watch = m.passTarget; watchT = 0; got = false; }
          } else if (kind === 2) {
            toProPresses++;
            if (team.call === PLAYER.callTime || hasSwitch(m, side)) toProBad++;
          }
          // Info: the mate the pass was for receives it, then plays it on to the pro.
          if (watch !== null) {
            if (m.state !== ST.PLAY || ++watchT > 150) watch = null;
            else if (!got) { if (b.owner === watch) { received++; got = true; } }
            else if (b.owner !== watch) { if (m.passTarget === pro) relayed++; watch = null; }
          }
        },
      });
    }
  }
  report('j', presses >= 100 && regBad === 0 && blipBad === 0 && toProBad === 0,
    `pass pressed while a pass travels to a team-mate: ${presses} presses, call not registered as expected ${regBad}, ` +
    `no SWITCH blip ${blipBad}; pressed while the pass is to the pro himself: ${toProPresses}, wrongly registered ${toProBad}; ` +
    `(info) receiver took it ${received}, then passed straight to the pro ${relayed}`);
}

// ---- (k) only real attempts on goal leave a shooter on record (keeper SAVES) ---------------
{
  const res = [];
  let ok = true;
  for (const dir of [-1, 1, 0]) {
    const pad = makeInputSlot();
    const m = lockMatch(4242, 0, 3, pad);
    const team = m.teams[0], pro = team.players[3];
    let guard = 0;
    while (!(m.state === ST.PLAY && m.ball.owner === pro) && guard++ < 600) stepMatch(m);
    // dir -1: hoof back toward our own goal; 1: facing goal; 0: square (straight down).
    pad.mx = dir === 0 ? 0 : dir * team.side; pad.my = dir === 0 ? 1 : 0;
    pad.shoot = true;
    for (let i = 0; i < 8; i++) stepMatch(m);
    pad.shoot = false;
    const shots0 = m.shots[0];
    stepMatch(m);
    const shot = m.shots[0] === shots0 + 1 && row(m, pro.gi, PSTAT.SHOTS) === 1;
    const want = dir === 1 ? pro : null;
    if (!shot || m.shotBy !== want) ok = false;
    res.push(`${dir === 1 ? 'facing goal' : dir === -1 ? 'backwards' : 'square'}: shot counted ${shot}, shotBy ${m.shotBy === pro ? 'pro' : m.shotBy === null ? 'null' : 'other'}`);
  }
  report('k', ok, `human shots from the kick-off spot (SHOTS always counted, shotBy only when aimed at goal): ${res.join('; ')}`);
}

// ---- (l) automatic player switching (createMatch autoSwitch) ---------------------------------
// Scripted scenes: a 1p match with an idle pad, past the first live tick; every player and the
// ball are put on fixed spots (velocities 0) before each step, so the scene stays still.
{
  const R = [];
  let ok = true;
  const need = (cond, text) => { R.push(`${cond ? '' : 'NOT '}${text}`); if (!cond) ok = false; };
  const C = { x: FIELD.cx - 60, y: FIELD.cy };
  const switched = (m, t) => { for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.SWITCH && m.ev.a[k] === t) return true; return false; };
  function scene(seed, extra = {}) {
    const pad = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: pad, autoSwitch: [true, false], ...extra });
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    stepMatch(m);                              // tracking starts (our kick-off: we own it)
    return { m, pad, team: m.teams[0], opp: m.teams[1] };
  }
  // spots: { [gi]: [dx, dy] } relative to C (missing players parked far away); ball: [dx, dy].
  function put(m, spots, ball, owner) {
    for (const p of m.players) {
      const s = spots[p.gi];
      const x = s ? C.x + s[0] : p.team.idx ? FIELD.x1 - 30 : FIELD.x0 + 40 + p.idx * 12;
      const y = s ? C.y + s[1] : p.team.idx ? FIELD.y0 + 20 + p.idx * 40 : FIELD.y1 - 20;
      p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0;
    }
    const b = m.ball;
    if (owner !== undefined) b.owner = owner;
    if (ball) { b.x = b.px = C.x + ball[0]; b.y = b.py = C.y + ball[1]; b.z = 0; b.vx = 0; b.vy = 0; b.vz = 0; }
  }
  const D = Math.round(0.35 / DT);             // the cooldown in ticks

  // 1 lost the ball: the opposition takes it off our (stunned) selected player. The goal-side
  // mate at 40 px beats the upfield one at 32 px; the stunned selected player counts +60.
  {
    const { m, team, opp } = scene(41);
    const sp = { 3: [-3, 8], 4: [-40, 0], 1: [30, 10], 2: [-100, 60], 8: [4, 0] };
    put(m, sp, [0, 0], opp.players[3]);
    team.players[3].state = PS.STUN; team.players[3].stateT = 0; team.players[3].stateDur = 1;
    stepMatch(m);
    need(team.selected === 4 && switched(m, 0), `lost the ball -> mate 4 (goal-side, 40 px) over mate 1 (32 px, upfield): selected ${team.selected}`);
    // already the best: the selected player, on his feet and goal-side, keeps it
    const k = scene(41);
    put(k.m, { 3: [-15, 0], 4: [-40, 0], 1: [30, 10], 8: [4, 0] }, [0, 0], k.opp.players[3]);
    stepMatch(k.m);
    need(k.team.selected === 3 && !switched(k.m, 0), `lost the ball, the selected player is already the best -> kept: selected ${k.team.selected}`);
  }
  // 2 the CPU passes: their carrier plays it to their no. 4; our mate nearest the receiver gets it.
  {
    const { m, team, opp } = scene(42);
    const sp = { 8: [0, 0], 9: [0, 70], 3: [-60, -40], 4: [-20, 20], 2: [12, 75], 1: [-120, 0] };
    put(m, sp, [0, 0], opp.players[3]);
    for (let i = 0; i < D + 4; i++) {          // their ball: the "lost" switch first, then its cooldown
      put(m, sp, null);
      const c = opp.players[3]; c.ai.decT = 10; c.ai.act = ACT.NONE; c.state = PS.NORMAL;
      stepMatch(m);
    }
    const before = team.selected, seq = m.passSeq;
    put(m, sp, null);
    const c = opp.players[3]; c.ai.decT = 10; c.ai.act = ACT.PASS; c.ai.passTo = opp.players[4]; c.kickCd = 0;
    stepMatch(m);
    const passed = m.passSeq === seq + 1 && m.passTarget === opp.players[4];
    stepMatch(m);
    need(passed && team.selected === 2 && switched(m, 0), `CPU pass (played ${passed}) -> the mate nearest the receiver (2): selected ${before} -> ${team.selected}`);
  }
  // 3 loose ball: switches when a mate is clearly nearer (30 v 60 px), not when only slightly
  // nearer (45 v 60 px), and never to the keeper.
  {
    const a = scene(43);
    const spA = { 3: [0, 60], 4: [0, -30], 1: [-100, 40], 2: [-100, -40] };
    put(a.m, spA, [0, 0], null);
    let t = -1;
    for (let i = 0; i < 3 && t < 0; i++) { stepMatch(a.m); if (a.team.selected === 4) t = i; put(a.m, spA, [0, 0]); }
    need(t >= 0, `loose ball, mate clearly nearer (30 v 60 px) -> switched (tick ${t})`);
    const b = scene(43);
    const spB = { 3: [0, 60], 4: [0, -45], 1: [-100, 40], 2: [-100, -40] };
    let n = 0;
    put(b.m, spB, [0, 0], null);
    for (let i = 0; i < 40; i++) { stepMatch(b.m); if (switched(b.m, 0)) n++; put(b.m, spB, [0, 0]); }
    need(b.team.selected === 3 && n === 0, `loose ball, mate only slightly nearer (45 v 60 px) -> no switch in 40 ticks: selected ${b.team.selected}`);
    const k = scene(44);
    const gx = FIELD.x0 + 26 - C.x;
    const spK = { 0: [gx - 14, 0], 3: [gx + 80, 0], 4: [gx + 70, 30], 1: [gx + 100, -40], 2: [gx + 100, 40] };
    put(k.m, spK, [gx, 0], null);
    let kept = true;
    for (let i = 0; i < 40; i++) { stepMatch(k.m); if (k.team.selected === 0) kept = false; put(k.m, spK, [gx, 0]); }
    need(kept, `loose ball next to our keeper (14 px) -> never the keeper: selected ${k.team.selected}`);
  }
  // Cooldown: a manual switch (PASS) 3 -> 4, then the loose-ball rule wants 3 back (10 v 50 px).
  {
    const { m, pad, team } = scene(45);
    const sp = { 3: [0, 10], 4: [0, -50], 1: [-100, 40], 2: [-100, -40] };
    put(m, sp, [0, 0], null);
    for (let i = 0; i < D + 2; i++) { stepMatch(m); put(m, sp, [0, 0]); }     // settle: nothing to do (3 is nearest)
    pad.passPressed = true; pad.pass = true;
    stepMatch(m);
    pad.passPressed = false; pad.pass = false;
    const manual = team.selected === 4 && switched(m, 0);
    let back = -1;
    for (let i = 1; i <= 60 && back < 0; i++) { put(m, sp, [0, 0]); stepMatch(m); if (team.selected === 3) back = i; }
    need(manual && back >= D && back <= D + 16, `manual switch 3 -> 4 (${manual}); the automatic one back to 3 waits out the cooldown: after ${back} ticks (>= ${D})`);
  }
  // Our side has the ball (the keeper holds it): no switch, though a mate is far nearer.
  {
    const { m, team } = scene(46);
    const kp = team.players[0];
    const gx = FIELD.x0 + 20 - C.x;
    const sp = { 0: [gx, 0], 3: [gx + 90, 0], 4: [gx + 15, 25], 1: [gx + 120, -40], 2: [gx + 120, 40] };
    put(m, sp, [gx + 3, 0], kp); kp.holding = true;
    let n = 0;
    for (let i = 0; i < 30 && m.ball.owner === kp; i++) { stepMatch(m); if (switched(m, 0)) n++; put(m, sp, null); kp.ai.holdT = 0; }
    need(team.selected === 3 && n === 0, `our keeper holds the ball -> no switch: selected ${team.selected}`);
  }
  // Whole matches, idle pad: off -> no SWITCH event at all; on -> switches, never with our side
  // on the ball at the start of the tick, never the keeper, never two within the cooldown.
  {
    const seeds = [501, 502, 503, 504, 505, 506];
    let offN = 0, onN = 0, owned = 0, keeper = 0, close = 0, minGap = 1e9;
    for (const seed of seeds) {
      for (const auto of [false, true]) {
        const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: makeInputSlot(), autoSwitch: [auto, false] });
        const team = m.teams[0];
        let last = -1e9, ours = false;
        play(m, {
          skip: true,
          each(m) { const o = m.ball.owner; ours = o !== null && o.team === team; },
          after(m) {
            if (team.selected === 0) keeper++;
            if (!switched(m, 0)) return;
            if (!auto) { offN++; return; }
            onN++;
            if (ours) owned++;
            const gap = m.tick - last;
            if (gap < minGap) minGap = gap;
            if (gap < D) close++;
            last = m.tick;
          },
        });
      }
    }
    need(offN === 0, `option off: ${offN} automatic switches in ${seeds.length} matches`);
    need(onN > 50 && owned === 0 && keeper === 0 && close === 0,
      `option on: ${onN} switches in ${seeds.length} matches; with our side on the ball ${owned}, keeper selected ${keeper}, closer than ${D} ticks ${close} (min gap ${minGap})`);
  }
  // Lock mode (career pro) never switches, even with the option on.
  {
    let bad = 0, ev = 0;
    for (const seed of [601, 602]) {
      const m = createMatch({
        mode: 'career', seed, profiles: [AI.normal, AI.normal], players: players(),
        ctrl0: makeInputSlot(), lock: [3, -1], autoSwitch: [true, false],
      });
      play(m, { skip: true, after(m) { if (m.teams[0].selected !== 3) bad++; if (switched(m, 0)) ev++; } });
    }
    need(bad === 0 && ev === 0, `lock mode with autoSwitch on: selected != lock on ${bad} ticks, SWITCH events ${ev}`);
  }
  report('l', ok, `auto-switch: ${R.join('; ')}`);
}

console.log(`${failed ? 'FAILED' : 'ALL PASSED'}: ${failed} check(s) failed, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
