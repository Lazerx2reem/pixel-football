// Engine checks: the career-mode hooks (spec section 2.6), auto-switch (l), shoot-outs (m),
// the human skill moves (n), weather (o), the feel option (p), co-op (q), the training
// drills (r: the opt-in `drill` and p.off), the indoor cage (s: the opt-in `cage`), fouls,
// free kicks and penalties (t: the opt-in `fouls`), fatigue and in-match tactics (u: the opt-in
// `stamina` and `tactics`), goal celebrations (v: the opt-in `celebrate`) and substitutions (w:
// the opt-in `bench`), the team AI (x: loose balls, support runs, holding the back), the keeper's
// distribution (y), deterministic math (z: no engine-approximated Math in anything that feeds a
// match; src/sim/dmath.js against Math.*), the keeper's rush and lob read, RUSH KEEPER (aa) and
// quick matches (ab: the opt-in `small` and `quick`).
//   node tools/engine_test.mjs
// Every check uses fixed seeds, so the run is deterministic. Prints one PASS/FAIL line per
// check (with the numbers behind it) and exits non-zero if any check fails.

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot, matchOver, updateBall, updatePlayer, setOff, drillLive, resetBall, resetPlayer, takeBall, stageFoul, setTactic, tire,
  queueSub, unqueueSub, queuedFor, subWhy, SUB_WHY, benchStats, benchPerson, NPERS } from '../src/sim/match.js';
import { rollPrediction } from '../src/sim/ai.js';
import { createStateCodec } from '../src/online/state.js';
import { conditions, pickWeather, WEATHER, TIMES, WX } from '../src/weather.js';
import { startPens, skipPens, PK, PK_HIST } from '../src/sim/pens.js';
import { ST, PS, EV, ACT, PSTAT, PSTAT_N, FRAME, oppGoalX, ownGoalX, inOwnArea } from '../src/sim/defs.js';
import { AI, FIELD, DT, PLAYER, TEAM_INFO, PEN, KEEPER, GOAL, KICK, FEEL, WALL_PAD, BOARD_H, BALL, FOUL, AREA_R, STAMINA, TACTIC, PROFILE_KEYS, SUBS, MATCH, CELEBRATE, QUICK } from '../src/config.js';
import { readFileSync } from 'node:fs';
import { tacticProfiles, MAP, teamSetup, tacticOf } from '../src/career/model.js';
import * as Teams from '../src/teams/teams.js';
import * as F from '../src/career/flow.js';
import { playShape, newAcc, addAcc, slopeOf } from './support_measure.mjs';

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
// Scripted pads ({ s, hold, slot }): a seeded stick direction and button presses every few ticks.
function drivePadsT(ps) {
  for (const pd of ps) {
    const s = pd.slot;
    s.passPressed = false; s.shootPressed = false; s.sprintPressed = false; s.skillPressed = false;
    if (pd.hold-- > 0) continue;
    pd.s = (Math.imul(pd.s, 1103515245) + 12345) >>> 0;
    pd.hold = 6 + (pd.s >>> 27);
    const ang = ((pd.s >>> 8) & 1023) / 1024 * Math.PI * 2;
    s.mx = Math.cos(ang); s.my = Math.sin(ang);
    const pass = ((pd.s >>> 18) & 7) < 2, shoot = ((pd.s >>> 21) & 7) < 2, sprint = ((pd.s >>> 24) & 7) < 3;
    s.passPressed = pass && !s.pass; s.pass = pass;
    s.shootPressed = shoot && !s.shoot; s.shoot = shoot;
    s.sprintPressed = sprint && !s.sprint; s.sprint = sprint;
  }
}

// ---- (a) fingerprint ----------------------------------------------------------
{
  const r = spawnSync(process.execPath, [resolve(ROOT, 'tools/sim_fingerprint.mjs')], { encoding: 'utf8' });
  const line = (r.stdout || '').trim().split('\n').pop();
  // the 34 original cases plus 6 with autoSwitch on, 4 with weather on, 5 with feel on, 5 co-op,
  // 3 cage, 5 fouls, 2 start, 5 fatigue / tactics, 4 substitutions and 6 quick / small, appended
  report('a', r.status === 0 && /^79\/79 cases identical/.test(line), `fingerprint: ${line}`);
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
          // (in live play: a chaser picked for a pass in flight stays team.chaser through a stoppage
          // such as half time, where the AI does not think and the pass target is cleared)
          if (live && team.chaser === pro && ptBefore !== pro) chaserBad++;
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

// ---- (m) penalty shoot-outs (opt-in createMatch option `pens`) -------------------------------
{
  const ok = [];
  const R = [];
  const need = (c, msg) => { ok.push(!!c); R.push(`${c ? '' : 'FAIL: '}${msg}`); };
  // Plays a pens match to the first full-time frame, the score forced level in the last
  // seconds of the second half. Returns null if a late goal left it unequal.
  const toLevelFullTime = (o) => {
    const m = createMatch({ pens: true, ...o });
    let g = 0;
    while (m.state !== ST.FULLTIME && g++ < 60 * 900) {
      if (m.state === ST.HALFTIME) m.skip = true;
      if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6 && m.score[0] !== m.score[1]) m.score[1] = m.score[0];
      stepMatch(m);
    }
    return m.score[0] === m.score[1] ? m : null;
  };
  const snap = (m) => JSON.stringify({ s: m.score, sh: m.shots, sv: m.saves, ps: Array.from(m.pstat),
    g: [m.glog.n, Array.from(m.glog.team), Array.from(m.glog.scorer), Array.from(m.glog.assist), Array.from(m.glog.min), Array.from(m.glog.og)] });
  // The decision rule, independently: kicks alternate from pk.first; decided in the first five
  // as soon as one side cannot catch up, then at the end of an unequal round.
  const decidedAt = (pk) => {
    const sc = [0, 0], tk = [0, 0];
    for (let n = 0; n < 2 * PK_HIST; n++) {
      const t = n % 2 === 0 ? pk.first : 1 - pk.first;
      const v = pk.hist[t * PK_HIST + tk[t]];
      if (v < 0) return -1;
      sc[t] += v; tk[t]++;
      if (tk[0] < 5 || tk[1] < 5) {
        if (sc[0] > sc[1] + Math.max(0, 5 - tk[1]) || sc[1] > sc[0] + Math.max(0, 5 - tk[0])) return n + 1;
      } else if (tk[0] === tk[1] && sc[0] !== sc[1]) return n + 1;
    }
    return -1;
  };
  let runs = 0, flowBad = 0, statBad = 0, ruleBad = 0, early = 0, sudden = 0, nan = 0, goalEv = 0, scoreBad = 0, delayBad = 0;
  const seen = [];
  for (let i = 0; i < 40 && runs < 24; i++) {
    const seed = 12001 + i * 7919;
    const m = toLevelFullTime({ mode: 'demo', seed });
    if (!m) continue;
    runs++;
    if (!m.pensDue || m.pensDone || m.state !== ST.FULLTIME) flowBad++;
    const before = snap(m);
    let tPens = -1, g = 0, pensTicks = 0;
    while (!matchOver(m) && g++ < 60 * 400) {
      const st = m.state, stT = m.stateT;
      stepMatch(m);
      if (st === ST.FULLTIME && m.state === ST.PENS) tPens = stT + DT;
      if (m.state === ST.PENS) {
        pensTicks++;
        if (!finite(m)) nan++;
        if (snap(m) !== before) statBad++;
      }
      for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.GOAL) goalEv++;
    }
    if (Math.abs(tPens - PEN.startDelay) > DT + 1e-9) delayBad++;
    if (!(m.state === ST.FULLTIME && m.pensDone && !m.pensDue && pensTicks > 0)) flowBad++;
    if (m.pensScore[0] === m.pensScore[1]) scoreBad++;
    if (snap(m) !== before) statBad++;
    const pk = m.pk, n = pk.taken[0] + pk.taken[1];
    if (decidedAt(pk) !== n || n !== pk.n) ruleBad++;
    let s0 = 0, s1 = 0;
    for (let k = 0; k < PK_HIST; k++) { if (pk.hist[k] > 0) s0++; if (pk.hist[PK_HIST + k] > 0) s1++; }
    if (s0 !== m.pensScore[0] || s1 !== m.pensScore[1]) ruleBad++;
    if (n < 10) early++; else if (n > 10) sudden++;
    if (seen.length < 6) seen.push(`${m.pensScore[0]}-${m.pensScore[1]} in ${n}`);
  }
  need(runs >= 20 && flowBad === 0 && delayBad === 0 && scoreBad === 0,
    `${runs} level demo matches: FULLTIME+pensDue -> PENS after ${PEN.startDelay} s -> FULLTIME+pensDone, unequal (flow errors ${flowBad}, start delay off ${delayBad}, level shoot-outs ${scoreBad}); e.g. ${seen.join(', ')}`);
  need(ruleBad === 0 && early > 0 && sudden > 0, `decision rule matches the kick history in every shoot-out (errors ${ruleBad}); decided early in the first five ${early}, sudden death ${sudden}`);
  need(statBad === 0 && goalEv === 0, `score, glog, shots, saves, pstat unchanged on every PENS tick and after (${statBad} differences); EV.GOAL in shoot-outs ${goalEv}`);
  need(nan === 0, `no NaN during shoot-outs (${nan})`);
  // determinism
  {
    const run = () => {
      const m = toLevelFullTime({ mode: 'demo', seed: 12001 });
      let h = 2166136261, g = 0;
      while (!matchOver(m) && g++ < 60 * 400) { stepMatch(m); if (m.tick % 30 === 0) h = hashState(h, m); }
      return `${h} ${m.pensScore.join('-')} ${Array.from(m.pk.hist).join('')}`;
    };
    const a = run(), b = run();
    need(a === b, `same seed, same shoot-out (${a.split(' ').slice(0, 2).join(' ')})`);
  }
  // pens off (default) on a level match: unchanged
  {
    const m = createMatch({ mode: 'demo', seed: 12001 });
    let g = 0;
    while (m.state !== ST.FULLTIME && g++ < 60 * 900) {
      if (m.state === ST.HALFTIME) m.skip = true;
      if (m.half === 2 && m.state === ST.PLAY && m.time < 0.6) m.score[1] = m.score[0];
      stepMatch(m);
    }
    for (let i = 0; i < 400; i++) stepMatch(m);
    need(m.state === ST.FULLTIME && !m.pensDue && !m.pensDone && m.pk === null && matchOver(m) && m.score[0] === m.score[1],
      `pens off, level ${m.score.join('-')}: FULLTIME, pensDue ${m.pensDue}, no shoot-out after 400 ticks`);
  }
  // skipPens from PENS (mid shoot-out) and from FULLTIME + pensDue
  {
    const a = toLevelFullTime({ mode: 'demo', seed: 12001 });
    const before = snap(a);
    skipPens(a);
    const okA = a.state === ST.FULLTIME && !a.pensDue && !a.pensDone && matchOver(a) && snap(a) === before;
    for (let i = 0; i < 300; i++) stepMatch(a);
    const b = toLevelFullTime({ mode: 'demo', seed: 12001 });
    const sides = [b.teams[0].side, b.teams[1].side];
    let g = 0;
    while (!(b.state === ST.PENS && b.pk.phase === PK.FLIGHT) && g++ < 60 * 60) stepMatch(b);
    const mid = b.state === ST.PENS;
    skipPens(b);
    const okB = mid && b.state === ST.FULLTIME && !b.pensDue && !b.pensDone && matchOver(b) && snap(b) === before &&
      b.teams[0].side === sides[0] && b.teams[1].side === sides[1] && b.ball.owner === null;
    skipPens(b);
    const okC = b.state === ST.FULLTIME && !b.pensDue && !b.pensDone;
    need(okA && okB && okC && a.state === ST.FULLTIME, `skipPens: from FULLTIME+pensDue ${okA}, from PENS mid-kick ${okB} (stats and sides restored), idempotent ${okC}`);
  }
  // human taker (team 0, scripted slot): stick up + full charge -> the ball crosses the top half
  {
    let kicks = 0, top = 0, full = 0;
    for (let i = 0; i < 6; i++) {
      const slot = makeInputSlot();
      const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 13001 + i * 7919, pens: true, ctrl0: slot });
      startPens(m);
      let g = 0;
      while (m.state === ST.PENS && g++ < 60 * 400) {
        const pk = m.pk;
        slot.my = 0; slot.shoot = false;
        if (pk.kt === 0 && pk.phase === PK.AIM) { slot.my = -1; slot.shoot = !(pk.taker.charging && pk.taker.charge >= 1); }
        const was = pk.phase;
        stepMatch(m);
        if (pk.kt === 0 && was === PK.AIM && pk.phase === PK.FLIGHT) {
          const b = m.ball;
          kicks++;
          if (pk.charge >= 1 && pk.aimY === -1) full++;
          if (b.vx > 0 && b.y + b.vy * (FIELD.x1 - b.x) / b.vx < FIELD.cy) top++;
        }
      }
    }
    need(kicks >= 10 && top === kicks && full === kicks, `human taker, stick up + full charge: ${top}/${kicks} kicks head for the top half of the goal (full charge, aim -1: ${full})`);
  }
  // human keeper (team 0) v a CPU taker: stick down + PASS during the run-up dives down; a
  // dive with the stick centred does nothing
  {
    const slot = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 14001, pens: true, ctrl0: slot });
    startPens(m);
    let g = 0;
    while (!(m.pk.kt === 1 && m.pk.phase === PK.AIM && m.pk.t > 0.1) && g++ < 60 * 60) {
      slot.my = 0; slot.shoot = false;
      if (m.pk.kt === 0 && m.pk.phase === PK.AIM) slot.shoot = !m.pk.taker.charging;
      stepMatch(m); slot.passPressed = false;
    }
    const k = m.pk.keeper;
    slot.my = 0; slot.passPressed = true; stepMatch(m); slot.passPressed = false;
    const centred = k.state === PS.NORMAL && !m.pk.dived;
    slot.my = 1; slot.passPressed = true; stepMatch(m); slot.passPressed = false;
    need(m.pk.humanK && centred && k.state === PS.DIVE && k.sdy === 1 && m.pk.dived,
      `human keeper: PASS with the stick centred does nothing (${centred}); stick down + PASS in the CPU run-up -> DIVE ${k.state === PS.DIVE}, sdy ${k.sdy}`);
  }
  // CPU taker: a worse aim multiplier misses the target more
  {
    const miss = (aim) => {
      let k = 0, wide = 0;
      for (let i = 0; i < 120; i++) {
        const m = createMatch({ mode: 'career', seed: 15001 + i * 7919, pens: true, profiles: [AI.normal, AI.normal], players: players({ aim }, { aim }) });
        startPens(m);
        let g = 0;
        while (m.state === ST.PENS && g++ < 60 * 400) {
          stepMatch(m);
          for (let e = 0; e < m.ev.n; e++) if (m.ev.type[e] === EV.PEN) { k++; if (m.ev.a[e] === 0 && !m.pk.saved) wide++; }
        }
      }
      return wide / k;
    };
    const a = miss(1), b = miss(2.5);
    need(b > a + 0.05, `CPU takers miss the target ${(100 * a).toFixed(1)}% at aim 1 v ${(100 * b).toFixed(1)}% at aim 2.5 (worse)`);
  }
  // calibration (spec 1.3): tools/pens_calibrate.mjs
  {
    const r = spawnSync(process.execPath, [resolve(ROOT, 'tools/pens_calibrate.mjs')], { encoding: 'utf8' });
    const lines = (r.stdout || '').trim().split('\n').filter((l) => /\(pens-\d\)/.test(l)).map((l) => l.replace(/^(PASS|FAIL)\s+\(pens-\d\) /, ''));
    need(r.status === 0 && lines.length === 6, `calibration (npm run calibrate:pens): ${lines.join('; ')}`);
  }
  report('m', ok.every(Boolean), `shoot-outs: ${R.join('; ')}`);
}

// ---- (n) skill moves for humans: chip, through-ball, one-two (docs/specs/phase2-2-moves.md) ----
// Scripted scenes through a human input slot (team 0, attacking FIELD.x1 in the first half);
// players not in the move are parked on fixed spots before every step (the pattern of (l)).
{
  const R = [];
  let ok = true;
  const need = (cond, text) => { R.push(`${cond ? '' : 'NOT '}${text}`); if (!cond) ok = false; };
  const GX = FIELD.x1, CY = FIELD.cy;
  function scene(seed) {
    const pad = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: pad });
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    return { m, pad, team: m.teams[0], opp: m.teams[1] };
  }
  // park everyone not in `keep` along the far touchline, standing still
  function park(m, keep) {
    for (const p of m.players) {
      if (keep.includes(p)) continue;
      p.x = p.px = FIELD.x0 + 30 + p.idx * 12 + p.team.idx * 6; p.y = p.py = FIELD.y1 - 8; p.vx = 0; p.vy = 0;
    }
  }
  // a human running onto a ball: stick at where it is going (up to 1 s ahead), sprinting
  const chase = (pad, p, b) => {
    const t = Math.min(1, Math.hypot(b.x - p.x, b.y - p.y) / 120);
    const dx = b.x + b.vx * t - p.x, dy = b.y + b.vy * t - p.y, l = Math.hypot(dx, dy) || 1;
    pad.mx = dx / l; pad.my = dy / l; pad.sprint = true;
  };
  const rule = (d) => Math.min(1, Math.max(0, 0.25 + (d - 80) * 0.015));   // the chip's charge for a distance
  // One strike by player 3 from (GX - d, CY + dy), stick (sx, sy), held for charge * chargeTime;
  // SKILL held with SHOOT when chip. The keeper is held koff px off his line (hold: 'all' = still,
  // 'x' = only his distance from the line, null = free). Then up to 4 s of flight.
  function strike({ seed, d, dy = 0, koff = 20, charge, chip, hold = 'all', sx = 1, sy = 0, keeperOff = false }) {
    const { m, pad, team, opp } = scene(seed);
    const p = team.players[3], k = opp.players[0], b = m.ball;
    const keep = keeperOff ? [p] : [p, k];
    const ticks = Math.max(1, Math.round(charge * KICK.chargeTime / DT));
    team.selected = 3;
    for (let i = 0; i <= ticks; i++) {
      park(m, keep);
      if (keeperOff) { k.x = k.px = FIELD.x0 + 8; k.y = k.py = FIELD.y0 + 8; }
      p.x = p.px = GX - d; p.y = p.py = CY + dy; p.vx = p.vy = 0; p.state = PS.NORMAL; p.fx = sx; p.fy = sy;
      if (!keeperOff) { k.x = k.px = GX - koff; k.y = k.py = CY; k.vx = k.vy = 0; k.state = PS.NORMAL; }
      if (i === 0) { b.owner = p; b.x = b.px = p.x + 6 * sx; b.y = b.py = p.y + 6 * sy; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p; }
      pad.mx = sx; pad.my = sy;
      pad.shoot = i < ticks; pad.shootPressed = i === 0;
      pad.skill = chip && i < ticks; pad.skillPressed = chip && i === 0;
      stepMatch(m);
    }
    pad.shoot = pad.skill = pad.shootPressed = pad.skillPressed = false; pad.mx = pad.my = 0;
    const out = { m, p, k, vh: Math.hypot(b.vx, b.vy), vz: b.vz, x0: b.x, y0: b.y, chip: b.chip, shots: m.shots[0],
      shotStat: row(m, p.gi, PSTAT.SHOTS), shotBy: m.shotBy === p, peak: 0, overK: false, zLine: -1, land: null, res: 'none' };
    const score0 = m.score[0];
    for (let i = 0; i < 240; i++) {
      park(m, keep);
      if (keeperOff) { k.x = k.px = FIELD.x0 + 8; k.y = k.py = FIELD.y0 + 8; }
      else if (hold === 'all') { k.x = k.px = GX - koff; k.y = k.py = CY; k.vx = k.vy = 0; }
      else if (hold === 'x') { k.x = k.px = GX - koff; k.vx = 0; }
      const px = b.x, pz = b.z;
      stepMatch(m);
      if (b.z > out.peak) out.peak = b.z;
      if (b.owner === null && px < GX - koff && b.x >= GX - koff) out.overK = b.z > KEEPER.reachZ;
      if (b.owner === null && px < GX && b.x >= GX) out.zLine = pz + (b.z - pz) * (GX - px) / (b.x - px);
      if (out.land === null && b.owner === null && pz > 0 && b.z === 0) out.land = Math.hypot(b.x - out.x0, b.y - out.y0) + 6;
      if (m.score[0] > score0) { out.res = 'goal'; break; }
      if (b.owner === k) { out.res = 'saved'; break; }
      if (m.state !== ST.PLAY) { out.res = 'out'; break; }
      if (b.owner !== null) { out.res = 'other'; break; }
    }
    out.glogChip = m.glog.n > 0 ? m.glog.chip[0] : -1;
    out.ballChip = b.chip;
    return out;
  }

  // -- chip: high, slow, lands near the target; counts as a shot
  {
    const c = strike({ seed: 7101, d: 90, charge: rule(90), chip: true, keeperOff: true });
    const n = strike({ seed: 7101, d: 90, charge: rule(90), chip: false, keeperOff: true });
    need(c.peak > KEEPER.reachZ && c.vh < n.vh * 0.6 && c.zLine >= 0 && c.zLine < GOAL.height && c.res === 'goal' && c.chip,
      `chip from 90 px at charge ${rule(90).toFixed(2)}: peak ${c.peak.toFixed(1)} px (> reachZ ${KEEPER.reachZ}), horizontal ${c.vh.toFixed(0)} px/s v a driven shot's ${n.vh.toFixed(0)} at the same charge, crosses the line at ${c.zLine.toFixed(1)} px (< bar ${GOAL.height}), ${c.res}`);
    need(c.shots === 1 && c.shotStat === 1 && c.shotBy, `the chip counts as a shot: shots ${c.shots}, SHOTS stat ${c.shotStat}, shotBy ${c.shotBy}`);
    // a chip not aimed at goal (stick straight down, midfield): lands on its aim point, 100 px out
    let worst = 0, lands = [];
    for (const ch of [0, 0.5, 1]) {
      const l = strike({ seed: 7102, d: 240, dy: -60, charge: ch, chip: true, keeperOff: true, sx: 0, sy: 1 });
      const want = 100;
      lands.push(l.land === null ? 'none' : l.land.toFixed(1));
      worst = Math.max(worst, l.land === null ? 1e9 : Math.abs(l.land - want));
    }
    need(worst < 10, `chip along the stick (not at goal) lands ${lands.join(' / ')} px out at charge 0 / 0.5 / 1 (target 100, worst off by ${worst.toFixed(1)})`);
  }
  // -- over the advanced keeper (held still 15-25 px off his line), 70-110 px out, seeded
  {
    let n = 0, over = 0, under = 0, goal = 0;
    for (let d = 70, s = 0; d <= 110; d += 5) {
      for (const koff of [15, 20, 25]) {
        for (const dy of [-12, 0, 12]) {
          const t = strike({ seed: 7200 + (s++) * 7919, d, dy, koff, charge: rule(d), chip: true, hold: 'all' });
          n++; if (t.overK) over++; if (t.zLine >= 0 && t.zLine < GOAL.height) under++; if (t.res === 'goal') goal++;
        }
      }
    }
    need(over / n >= 0.8 && goal / n >= 0.75, `over the advanced keeper (held 15-25 px off his line, 70-110 px out, ${n} seeded chips): above reachZ at the keeper ${over}/${n}, under the bar at the line ${under}/${n}, goals ${goal}/${n}`);
    // the same with the keeper free to react once it is struck: one who has come out (35-50 px,
    // docs/specs/keeper-rush-chips.md 2) reads it late and backpedals; one near his line (15-25
    // px) gets back under it at once
    let fg = 0, fn = 0, dg = 0, ng = 0, nn = 0;
    for (let d = 70, s = 0; d <= 110; d += 10) {
      for (const koff of [35, 42, 50]) {
        const a = strike({ seed: 7300 + s * 7919, d, koff, charge: rule(d), chip: true, hold: null });
        const b2 = strike({ seed: 7300 + s * 7919, d, koff, charge: rule(d), chip: false, hold: null });
        const c = strike({ seed: 7300 + s * 7919, d, koff: koff - 20, charge: rule(d), chip: true, hold: null });
        s++; fn++; if (a.res === 'goal') fg++; if (b2.res === 'goal') dg++;
        nn++; if (c.res === 'goal') ng++;
      }
    }
    need(fg > dg && fg >= 0.6 * fn && ng * 3 <= nn, `with the AI keeper free after the strike: come out 35-50 px, chips score ${fg}/${fn}, driven shots at the same charge ${dg}/${fn}; ` +
      `near his line (15-30 px) chips score ${ng}/${nn}`);
  }
  // -- against a keeper on his line (kept 7 px off it, free to move along it): far easier to save
  {
    let cs = 0, cg = 0, ds = 0, dg = 0, n = 0;
    for (let d = 70, s = 0; d <= 110; d += 10) {
      for (const dy of [-10, 0, 10]) {
        const a = strike({ seed: 7400 + s * 7919, d, dy, koff: KEEPER.lineMin, charge: rule(d), chip: true, hold: 'x' });
        const b2 = strike({ seed: 7400 + s * 7919, d, dy, koff: KEEPER.lineMin, charge: rule(d), chip: false, hold: 'x' });
        s++; n++;
        if (a.res === 'saved') cs++; if (a.res === 'goal') cg++;
        if (b2.res === 'saved') ds++; if (b2.res === 'goal') dg++;
      }
    }
    need(cs >= 0.7 * n && cs > ds + 0.25 * n && cg * 2 <= dg, `keeper on his line: chips saved ${cs}/${n} (goals ${cg}), driven shots at the same charge saved ${ds}/${n} (goals ${dg})`);
  }
  // -- chip goals in the goal log; a touch clears the ball's chip flag
  {
    const c = strike({ seed: 7501, d: 90, charge: rule(90), chip: true, keeperOff: true });
    const n = strike({ seed: 7501, d: 90, charge: 0.5, chip: false, keeperOff: true });
    const sv = strike({ seed: 7502, d: 90, koff: KEEPER.lineMin, charge: rule(90), chip: true, hold: 'x' });
    need(c.res === 'goal' && c.glogChip === 1 && n.res === 'goal' && n.glogChip === 0 && sv.res === 'saved' && sv.ballChip === false,
      `glog.chip: chip goal ${c.glogChip}, driven goal ${n.glogChip}; a chip caught by the keeper leaves ball.chip ${sv.ballChip}`);
  }
  // -- gestures: SKILL with SHOOT from the start / pressed mid-charge -> chip; SHOOT alone -> not
  {
    const g = (mode) => {
      const { m, pad, team, opp } = scene(7601);
      const p = team.players[3], b = m.ball;
      team.selected = 3;
      for (let i = 0; i <= 20; i++) {
        park(m, [p]);
        p.x = p.px = FIELD.cx; p.y = p.py = CY; p.vx = p.vy = 0; p.fx = 1; p.fy = 0;
        if (i === 0) { b.owner = p; b.x = p.x + 6; b.y = CY; b.z = 0; }
        pad.mx = 1; pad.shoot = i < 20; pad.shootPressed = i === 0;
        pad.skill = mode === 'start' ? i < 20 : mode === 'mid' ? i >= 10 && i < 12 : false;
        pad.skillPressed = mode === 'start' ? i === 0 : mode === 'mid' ? i === 10 : false;
        stepMatch(m);
      }
      return { chip: b.chip, vz: b.vz, gg: team.giveGo.on };
    };
    const a = g('start'), b2 = g('mid'), c = g('none');
    need(a.chip && b2.chip && !c.chip && !a.gg && !b2.gg, `gestures: SKILL held from the start -> chip ${a.chip}; SKILL tapped mid-charge -> chip ${b2.chip}; SHOOT alone -> chip ${c.chip}; no one-two from either ${!a.gg && !b2.gg}`);
  }

  // -- through-ball: more lead plus the forward offset, faster; control moves to the receiver
  {
    const pass = (skill) => {
      const { m, pad, team } = scene(7701);
      const p = team.players[3], r = team.players[4], b = m.ball;
      team.selected = 3;
      // passer at C, receiver 70 px upfield and 40 px across, running upfield at 60 px/s
      const put = () => {
        park(m, [p, r]);
        p.x = p.px = FIELD.cx - 60; p.y = p.py = CY; p.vx = p.vy = 0; p.fx = 1; p.fy = 0;
        r.x = r.px = FIELD.cx + 10; r.y = r.py = CY - 40; r.vx = 60; r.vy = 0; r.state = PS.NORMAL;
      };
      put(); b.owner = p; b.x = p.x + 6; b.y = CY; b.z = 0;
      pad.mx = 0.87; pad.my = -0.5;
      for (let i = 0; i < 3; i++) { put(); stepMatch(m); }
      const seq = m.passSeq;
      put(); pad.passPressed = true; pad.pass = true; pad.skill = skill; pad.skillPressed = skill;
      stepMatch(m);
      pad.passPressed = false; pad.pass = false; pad.skill = false; pad.skillPressed = false;
      // where the ball's path crosses the receiver's line of running (y = r.y), ahead of him
      const cross = b.vy !== 0 ? b.x + b.vx * (r.y - b.y) / b.vy : NaN;
      const res = { played: m.passSeq === seq + 1 && m.passTarget === r, sp: Math.hypot(b.vx, b.vy), ahead: cross - r.x, sel: team.selected === 4, got: false, t: -1 };
      // the human now has the receiver and runs onto it (steering at the ball, sprinting)
      for (let i = 0; i < 150; i++) {
        park(m, [p, r]); chase(pad, r, b);
        stepMatch(m);
        if (b.owner === r) { res.got = true; res.t = i; break; }
      }
      pad.sprint = false;
      return res;
    };
    const n = pass(false), t = pass(true);
    need(n.played && t.played && t.ahead > n.ahead + KICK.throughAhead * 0.8 && t.sp > n.sp && t.sel && n.sel,
      `through-ball v normal pass to a mate running upfield: the ball's path meets his line ${t.ahead.toFixed(1)} v ${n.ahead.toFixed(1)} px ahead of him, ${t.sp.toFixed(0)} v ${n.sp.toFixed(0)} px/s; control moves to him (${t.sel}, ${n.sel})`);
    need(t.got, `the receiver (now the human's player) runs onto the through-ball: ${t.got ? 'in ' + t.t + ' ticks' : 'not reached'}`);
  }

  // -- one-two
  {
    // P (3) on the ball, R (4) 40 px away (the nearest), mates 1 and 2 further; P taps SKILL and
    // runs upfield; `then(m, k)` may meddle at tick k after the tap.
    const oneTwo = (seed, then) => {
      const { m, pad, team, opp } = scene(seed);
      const P = team.players[3], Rr = team.players[4], b = m.ball, gg = team.giveGo;
      team.selected = 3;
      const keep = [P, Rr];
      park(m, keep);
      P.x = P.px = FIELD.cx - 40; P.y = P.py = CY; P.vx = P.vy = 0; P.fx = 1; P.fy = 0;
      Rr.x = Rr.px = FIELD.cx - 10; Rr.y = Rr.py = CY - 28; Rr.vx = Rr.vy = 0;
      team.players[1].x = team.players[1].px = FIELD.cx - 120; team.players[2].x = team.players[2].px = FIELD.cx - 110;
      b.owner = P; b.x = P.x + 6; b.y = CY; b.z = 0; b.lastTouch = P;
      const o = { first: false, firstTo: null, sel: true, on: false, tGot: -1, tBack: -1, aheadOk: false, back: false, tP: -1, offAfter: false, seq: m.passSeq };
      pad.skill = true; pad.skillPressed = true;     // down this tick ...
      stepMatch(m);
      pad.skillPressed = false; pad.skill = false;    // ... released the next
      pad.mx = 1; pad.my = 0;
      for (let k = 0; k < 240; k++) {
        park(m, keep.concat(then ? [opp.players[3]] : []));
        if (then) then(m, k, o);
        if (o.tBack >= 0) chase(pad, P, b);     // the return is on its way: run onto it
        const ownerBefore = b.owner;
        stepMatch(m);
        if (k === 0) { o.first = m.passSeq === o.seq + 1 && m.passTarget === Rr; o.on = gg.on; }
        if (team.selected !== 3) o.sel = false;
        if (o.tGot < 0 && b.owner === Rr) o.tGot = k;
        if (o.tGot >= 0 && o.tBack < 0 && ownerBefore === Rr && b.owner === null) {
          o.tBack = k; o.back = gg.back && m.passTarget === P;
          // aimed into P's run: the ball's path passes ahead of where P is now
          const sp = Math.hypot(b.vx, b.vy), ux = b.vx / sp, uy = b.vy / sp;
          const s = (P.x - b.x) * ux + (P.y - b.y) * uy;
          o.aheadOk = b.x + ux * s > P.x + 2;
        }
        if (o.tP < 0 && b.owner === P && k > 0) { o.tP = k; o.offAfter = !gg.on; break; }
        if (then && !gg.on) { o.endedAt = k; break; }
      }
      o.endOn = gg.on;
      o.ownerTeam = b.owner ? b.owner.team.idx : -1;
      pad.sprint = false;
      return o;
    };
    const a = oneTwo(7801);
    need(a.first && a.on && a.sel, `one-two: SKILL tapped -> a pass to the nearest mate (${a.first}), the record on (${a.on}), the selection stays on the passer throughout (${a.sel})`);
    need(a.tGot >= 0 && a.tBack >= 0 && a.tBack - a.tGot <= 3 && a.back && a.aheadOk,
      `the mate receives it (tick ${a.tGot}) and returns it first time (tick ${a.tBack}, ${a.tBack - a.tGot} after), aimed ahead of the passer's run (${a.aheadOk})`);
    need(a.tP >= 0 && a.offAfter, `the passer receives the return (tick ${a.tP}) and the record clears (${a.offAfter})`);
    // loss: the first pass runs dead at an opponent's feet (tick 3) and he takes it
    const loss = oneTwo(7802, (m, k, o) => {
      const q = m.teams[1].players[3], b = m.ball;
      if (k < 3) { q.x = q.px = FIELD.cx + 60; q.y = q.py = FIELD.y0 + 30; q.vx = q.vy = 0; }
      if (k === 3) { b.owner = null; b.x = b.px = q.x + 2; b.y = b.py = q.y; b.z = 0; b.vx = b.vy = b.vz = 0; q.kickCd = 0; q.state = PS.NORMAL; }
    });
    need(loss.endOn === false && loss.endedAt === 3 && loss.ownerTeam === 1 && loss.tP < 0,
      `the record clears when an opponent gets the ball (ended at tick ${loss.endedAt}, the tick he took it)`);
    // timeout: the first pass is stopped dead out of everyone's reach
    const to = oneTwo(7803, (m, k) => { if (k >= 1) { const b = m.ball; b.owner = null; b.x = b.px = FIELD.x1 - 20; b.y = b.py = FIELD.y0 + 6; b.vx = b.vy = b.vz = 0; b.z = 0; } });
    need(to.endOn === false && to.endedAt !== undefined && Math.abs(to.endedAt * DT - KICK.giveGoTime) < 0.1, `the record clears on timeout after ${(to.endedAt * DT).toFixed(2)} s (giveGoTime ${KICK.giveGoTime})`);
    // SKILL without the ball, and SKILL + PASS (a through-ball, no one-two on the release)
    {
      const { m, pad, team } = scene(7804);
      const P = team.players[3], b = m.ball;
      team.selected = 3;
      park(m, [P]); b.owner = null; b.x = b.px = FIELD.cx + 100; b.y = b.py = CY; b.vx = b.vy = 0;
      pad.skill = true; pad.skillPressed = true; stepMatch(m); pad.skillPressed = false; pad.skill = false; stepMatch(m);
      const none = !team.giveGo.on && m.passSeq === 0;
      need(none, `SKILL tapped without the ball does nothing (one-two ${team.giveGo.on}, passes ${m.passSeq})`);
    }
  }

  // -- the CPU never plays a move: CPU v CPU, and 1P matches with an idle pad
  {
    let flags = 0, gg = 0, chipBall = 0, chipLog = 0, ticks = 0;
    const watch = (m) => {
      ticks++;
      for (const p of m.players) if (p.cmd.chip || p.cmd.through || p.cmd.giveGo || p.chip) flags++;
      if (m.teams[0].giveGo.on || m.teams[1].giveGo.on) gg++;
      if (m.ball.chip) chipBall++;
    };
    const ms = [];
    for (const seed of [8101, 8102, 8103, 8104]) ms.push(createMatch({ mode: 'demo', seed }));
    for (const seed of [8105, 8106]) ms.push(createMatch({ mode: '1p', difficulty: 'hard', seed, ctrl0: makeInputSlot(), autoSwitch: [true, false] }));
    ms.push(createMatch({ mode: 'career', seed: 8107, profiles: [AI.normal, AI.hard], players: players(), ctrl0: makeInputSlot(), lock: [3, -1] }));
    for (const m of ms) {
      play(m, { skip: true, after: watch });
      for (let i = 0; i < m.glog.n; i++) if (m.glog.chip[i]) chipLog++;
    }
    need(flags === 0 && gg === 0 && chipBall === 0 && chipLog === 0,
      `the CPU never plays a move: ${ms.length} matches (${ticks} ticks): chip/through/giveGo flags ${flags}, one-twos ${gg}, chips in flight ${chipBall}, chip goals ${chipLog}`);
  }
  report('n', ok, `skill moves: ${R.join('; ')}`);
}

// ---- (o) weather (opt-in createMatch option `weather`, src/weather.js) ---------------------------
// Neutral multipliers give identical results; RAIN rolls a ball further and SNOW shorter; the wind
// drifts a lofted ball (and never a rolling one); the players' speed follows m.speed; the AI's roll
// model (prepBall / ballAt) matches the real ball under each grip and reads the match's grip in
// play; determinism.
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(msg); if (!c) ok = false; };

  // -- neutral: no option, CLEAR NIGHT, CLEAR DAY (same physics) and a hand-made neutral object
  {
    let same = 0, n = 0;
    const neutral = { grip: 1, speed: 1, windX: 0, windY: 0 };
    for (const seed of [9101, 9102, 9103]) {
      for (const mode of ['demo', '1p']) {
        const mk = (w) => createMatch(Object.assign({ mode, difficulty: 'hard', seed, ctrl0: makeInputSlot() }, w ? { weather: w } : {}));
        const h0 = play(mk(null), { skip: true });
        const hs = [conditions('CLEAR', 'NIGHT', seed), conditions('CLEAR', 'DAY', seed), conditions('CLEAR', 'DUSK', seed), neutral].map((w) => play(mk(w), { skip: true }));
        for (const h of hs) { n++; if (h === h0) same++; }
      }
    }
    const m0 = createMatch({ mode: 'demo', seed: 1 }), m1 = createMatch({ mode: 'demo', seed: 1, weather: conditions('SNOW', 'DAY', 1) });
    let threw = 0;
    for (const bad of [{ grip: NaN, speed: 1, windX: 0, windY: 0 }, { grip: 1, speed: '1', windX: 0, windY: 0 }, { grip: 1, speed: 1, windX: 0 }]) {
      try { createMatch({ mode: 'demo', seed: 1, weather: bad }); } catch (e) { threw++; }
    }
    const cn = conditions('CLEAR', 'NIGHT', 7);
    const neutralC = cn.grip === 1 && cn.speed === 1 && cn.windX === 0 && cn.windY === 0 && !cn.mud && !cn.snow && !cn.stripes && cn.particles === 0 &&
      cn.pool === 1 && cn.lamp === 1 && cn.ambient.join() === '0.35,0.41,0.64' && cn.ballTint === -1;
    need(same === n && m0.grip === 1 && m0.speed === 1 && m0.windX === 0 && m0.windY === 0 && m1.grip === WX.SNOW.grip && m1.speed === WX.SNOW.speed && threw === 3 && neutralC,
      `neutral multipliers identical (${same}/${n} matches: CLEAR NIGHT / DAY / DUSK and {1, 1, 0, 0} = no option); defaults 1/1/0/0; SNOW sets ${m1.grip}/${m1.speed}; bad values refused ${threw}/3; CLEAR NIGHT conditions neutral ${neutralC}`);
  }

  // -- roll distance: a ball rolled at 200 px/s along the pitch, stepped by updateBall alone
  const roll = (w, v0) => {
    const m = createMatch({ mode: 'demo', seed: 3, weather: w ? conditions(w, 'NIGHT', 3) : undefined });
    const b = m.ball;
    b.owner = null; b.x = b.px = FIELD.x0 + 12; b.y = b.py = FIELD.cy + 70; b.z = 0; b.vx = v0; b.vy = 0; b.vz = 0; b.spin = 0;
    let t = 0;
    while ((b.vx !== 0 || b.vy !== 0) && t < 2000) { updateBall(m, DT); t++; }
    return { d: b.x - (FIELD.x0 + 12), t: t * DT };
  };
  const rc = roll(null, 200), rr = roll('RAIN', 200), rs = roll('SNOW', 200), rw = roll('WINDY', 200);
  need(rr.d > rc.d * 1.2 && rs.d < rc.d * 0.8 && rw.d === rc.d,
    `roll from 200 px/s: CLEAR ${rc.d.toFixed(1)} px (${rc.t.toFixed(2)} s), RAIN ${rr.d.toFixed(1)} px (+${(100 * (rr.d / rc.d - 1)).toFixed(0)}%), ` +
    `SNOW ${rs.d.toFixed(1)} px (${(100 * (rs.d / rc.d - 1)).toFixed(0)}%), WINDY ${rw.d.toFixed(1)} px (no wind on the ground)`);

  // -- wind drift: a lofted ball (150 px/s, vz 120) to its first bounce, from several seeds
  {
    const loft = (w, seed) => {
      const m = createMatch({ mode: 'demo', seed, weather: w });
      const b = m.ball;
      b.owner = null; b.x = b.px = FIELD.cx - 80; b.y = b.py = FIELD.cy; b.z = 0.01; b.vx = 150; b.vy = 0; b.vz = 120; b.spin = 0;
      let g = 0;
      while (b.z > 0 && g++ < 600) updateBall(m, DT);
      return { x: b.x, y: b.y, t: g * DT };
    };
    let minDrift = 1e9, maxDrift = 0, dirOk = 0, n = 0, T = 0;
    for (const seed of [11, 12, 13, 14, 15, 16]) {
      const c = loft(null, seed), wc = conditions('WINDY', 'NIGHT', seed), w = loft(wc, seed);
      const dx = w.x - c.x, dy = w.y - c.y, d = Math.hypot(dx, dy), wl = Math.hypot(wc.windX, wc.windY);
      minDrift = Math.min(minDrift, d); maxDrift = Math.max(maxDrift, d); T = c.t; n++;
      if ((dx * wc.windX + dy * wc.windY) / (d * wl) > 0.99) dirOk++;
    }
    const expect = 0.5 * WX.WINDY.wind * T * T;
    need(minDrift > 0.8 * expect && maxDrift < 1.2 * expect && dirOk === n,
      `wind ${WX.WINDY.wind} px/s^2 drifts a lofted ball ${minDrift.toFixed(1)}..${maxDrift.toFixed(1)} px downwind over its ${T.toFixed(2)} s flight (0.5 a t^2 = ${expect.toFixed(1)}), direction ok ${dirOk}/${n}`);
  }

  // -- player speed: a sprinting outfielder's top speed x m.speed
  {
    const top = (w) => {
      const m = createMatch({ mode: 'demo', seed: 5, weather: w ? conditions(w, 'NIGHT', 5) : undefined });
      const p = m.teams[0].players[3];
      p.x = FIELD.x0 + 20; p.y = FIELD.cy; p.vx = 0; p.vy = 0;
      for (let i = 0; i < 40; i++) { p.cmd.mx = 1; p.cmd.my = 0; p.cmd.sprint = true; updatePlayer(m, p, DT); }
      return p.vx;
    };
    const vc = top(null), vr = top('RAIN'), vs = top('SNOW');
    need(Math.abs(vr / vc - WX.RAIN.speed) < 1e-9 && Math.abs(vs / vc - WX.SNOW.speed) < 1e-9,
      `sprint speed CLEAR ${vc.toFixed(1)}, RAIN ${vr.toFixed(1)} (x${(vr / vc).toFixed(2)}), SNOW ${vs.toFixed(1)} (x${(vs / vc).toFixed(2)}) px/s`);
  }

  // -- the AI's roll model vs the real ball, under each grip (and the error if it ignored the grip)
  {
    const out = [0, 0], res = [];
    let worst = 0, sees = true;
    for (const w of ['CLEAR', 'RAIN', 'SNOW']) {
      const m = createMatch({ mode: 'demo', seed: 9, weather: conditions(w, 'NIGHT', 9) });
      const mClear = createMatch({ mode: 'demo', seed: 9 });
      let err = 0, blind = 0;
      for (const v0 of [90, 160, 230]) {
        for (const ang of [0.3, -0.25]) {
          const b = m.ball, x0 = FIELD.x0 + 40, y0 = FIELD.cy;
          b.owner = null; b.x = b.px = x0; b.y = b.py = y0; b.z = 0; b.vx = v0 * Math.cos(ang); b.vy = v0 * Math.sin(ang); b.vz = 0; b.spin = 0;
          const pc = { x: x0, y: y0, vx: b.vx, vy: b.vy };
          for (let k = 1; k <= 150; k++) {
            updateBall(m, DT);
            if (k % 15 !== 0) continue;
            rollPrediction(m, pc, k * DT, out);
            err = Math.max(err, Math.hypot(out[0] - b.x, out[1] - b.y));
            rollPrediction(mClear, pc, k * DT, out);
            blind = Math.max(blind, Math.hypot(out[0] - b.x, out[1] - b.y));
          }
        }
      }
      worst = Math.max(worst, err);
      if (w !== 'CLEAR' && err > 0.15 * blind) sees = false;
      res.push(`${w} ${err.toFixed(2)} px (ignoring the grip ${blind.toFixed(1)} px)`);
    }
    // (the closed form vs the 60 Hz steps: a few px on any pitch; a model blind to the grip is
    // tens of px out in the rain and snow)
    need(worst < 4 && sees, `AI roll prediction vs the real ball over 2.5 s (6 rolls each): worst error ${res.join(', ')}`);
  }

  // -- in play the AI thinks with the match's grip: a chaser's intercept spot is the roll model's
  //    point for the grip of this match (and not for a CLEAR pitch)
  {
    const out = [0, 0];
    let checked = 0, exact = 0, differs = 0;
    for (const w of ['RAIN', 'SNOW']) {
      const m = createMatch({ mode: 'demo', seed: 21, weather: conditions(w, 'NIGHT', 21) }), mClear = createMatch({ mode: 'demo', seed: 21 });
      let g = 0;
      while (checked < (w === 'RAIN' ? 40 : 80) && m.state !== ST.FULLTIME && g++ < 20000) {
        // only ticks where the ball was loose for the whole step (a kick after the AI's think
        // leaves last tick's intercepts in p.ai)
        const loose = m.ball.owner === null, shot = m.ball.shotId;
        stepMatch(m);
        if (!loose || m.ball.shotId !== shot) continue;
        if (m.state === ST.HALFTIME) m.skip = true;
        for (const team of m.teams) {
          const pc = team.perc;
          if (m.ball.owner !== null || Math.hypot(pc.vx, pc.vy) < 40 || pc.z > 0) continue;
          for (let i = 1; i < 5; i++) {
            const p = team.players[i];
            // (the cover man's ai.ix / iy hold his cover spot instead)
            if (p === team.cover || !(p.ai.it > 0.1 && p.ai.it < 2)) continue;
            checked++;
            rollPrediction(m, pc, p.ai.it, out);
            if (out[0] === p.ai.ix && out[1] === p.ai.iy) exact++;
            rollPrediction(mClear, pc, p.ai.it, out);
            if (Math.hypot(out[0] - p.ai.ix, out[1] - p.ai.iy) > 0.01) differs++;
            break;
          }
        }
      }
    }
    need(checked >= 60 && exact === checked && differs > checked * 0.5,
      `in RAIN / SNOW matches the chasers' intercept spots are the roll model's for that grip: ${exact}/${checked} exact (${differs} differ from a CLEAR-pitch reading)`);
  }

  // -- determinism, and pickWeather / conditions are pure
  {
    const a = play(createMatch({ mode: 'demo', seed: 77, weather: conditions('WINDY', 'DAY', 77) }), { skip: true });
    const b = play(createMatch({ mode: 'demo', seed: 77, weather: conditions('WINDY', 'DAY', 77) }), { skip: true });
    const c = play(createMatch({ mode: 'demo', seed: 77, weather: conditions('RAIN', 'NIGHT', 77) }), { skip: true });
    const p1 = JSON.stringify(pickWeather(4242)), p2 = JSON.stringify(pickWeather(4242));
    const counts = {};
    for (let s = 1; s <= 2000; s++) { const p = pickWeather(s * 7919); counts[p.weather] = (counts[p.weather] || 0) + 1; counts[p.time] = (counts[p.time] || 0) + 1; }
    const allSeen = WEATHER.every((w) => counts[w] > 100) && TIMES.every((t) => counts[t] > 200);
    need(a === b && a !== c && p1 === p2 && allSeen && JSON.stringify(conditions('WINDY', 'DAY', 77)) === JSON.stringify(conditions('WINDY', 'DAY', 77)),
      `deterministic (same seed + weather -> same hash; RAIN differs); pickWeather seeded, 2000 seeds: ${JSON.stringify(counts)}; nan ${nanSeen}`);
  }
  report('o', ok && nanSeen === 0, `weather: ${R.join('; ')}`);
}

// ---- (p) feel: space on the ball and passing (opt-in createMatch option `feel`) -----------------
// docs/specs/feel-1-space-and-passing.md. Scripted scenes through a human input slot (team 0,
// attacking FIELD.x1 in the first half; the pattern of (l) / (n)), the same scene with the option
// off for contrast, and whole matches.
{
  const R = [];
  let ok = true;
  const need = (cond, text) => { R.push(`${cond ? '' : 'NOT '}${text}`); if (!cond) ok = false; };
  const CX = FIELD.cx, CY = FIELD.cy;
  function scene(seed, feel, extra = {}) {
    const pad = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: pad, feel, ...extra });
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    stepMatch(m);
    return { m, pad, team: m.teams[0], opp: m.teams[1] };
  }
  function park(m, keep) {
    for (const p of m.players) {
      if (keep.includes(p)) continue;
      p.x = p.px = FIELD.x0 + 30 + p.idx * 12 + p.team.idx * 6; p.y = p.py = FIELD.y1 - 8; p.vx = 0; p.vy = 0;
    }
  }
  const place = (p, x, y) => { p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0; p.state = PS.NORMAL; };
  const give = (m, p) => { const b = m.ball; b.owner = p; b.x = b.px = p.x + 6 * p.fx; b.y = b.py = p.y + 6 * p.fy; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p; };
  const STAND = Math.min(Math.max(FEEL.standK * (1 - AI.normal.aggression) * AI.normal.pressDist, FEEL.standMin), FEEL.standMax);
  const RUN = PLAYER.run * AI.normal.speed;

  // -- 1 jockeying: the human walks upfield with it; one CPU defender starts 50 px goal-side
  {
    const jock = (feel, seed) => {
      const { m, pad, team, opp } = scene(seed, feel);
      const P = team.players[3], Dd = opp.players[3], b = m.ball;
      team.selected = 3;
      park(m, [P, Dd]);
      place(P, CX - 60, CY); P.fx = 1; P.fy = 0; place(Dd, CX - 10, CY);
      give(m, P);
      pad.mx = 0.5; pad.my = 0;
      const o = { jt: 0, d: 0, sprint: 0, fast: 0, behind: 0, commits: 0, run: 0, lostAt: -1, ticks: 0 };
      for (let i = 0; i < 240; i++) {
        park(m, [P, Dd]);
        const on0 = Dd.ai.comOn;
        stepMatch(m);
        o.ticks++;
        if (b.owner !== P) { o.lostAt = i; break; }
        const d = Math.hypot(Dd.x - b.x, Dd.y - b.y);
        if (on0 <= 0 && Dd.ai.comOn > 0) o.commits++;
        if (i >= 30 && on0 <= 0 && Dd.ai.comOn <= 0 && d <= FEEL.jockeyNear) {
          o.jt++; o.d += d; o.run++;
          if (Dd.cmd.sprint) o.sprint++;
          if (o.run > 5 && Math.hypot(Dd.vx, Dd.vy) > RUN + 0.5) o.fast++;
          if (Dd.x < b.x) o.behind++;
        } else o.run = 0;
        if (!feel && i >= 30) { o.jt++; o.d += d; }
      }
      pad.mx = 0;
      o.d /= Math.max(1, o.jt);
      return o;
    };
    const on = jock(true, 9301), off = jock(false, 9301);
    need(on.jt > 60 && on.sprint === 0 && on.fast === 0 && on.d > PLAYER.stealR + 4 && Math.abs(on.d - STAND) < 9 && on.behind === 0,
      `jockey (feel on, CPU NORMAL v a human walking upfield): ${on.jt} jockeying ticks, mean ${on.d.toFixed(1)} px from the ball (stand-off ${STAND.toFixed(1)}), goal-side throughout ${on.behind === 0}, sprinting ${on.sprint}, over run pace ${on.fast}; commits ${on.commits}, ball lost at tick ${on.lostAt}`);
    need(off.d < on.d - 8, `feel off, the same scene: the defender ${off.d.toFixed(1)} px from the ball on average (glued), the ball lost at tick ${off.lostAt}`);
    // a still carrier: commits (never sooner than commitMinWait) and steals still happen; feel off takes it sooner
    let comm = 0, stolenOn = 0, tOn = 0, tOff = 0, firstC = 1e9;
    const seeds = [9311, 9312, 9313, 9314, 9315, 9316];
    for (const seed of seeds) {
      for (const feel of [true, false]) {
        const { m, team, opp } = scene(seed, feel);
        const P = team.players[3], Dd = opp.players[3], b = m.ball;
        team.selected = 3;
        park(m, [P, Dd]); place(P, CX, CY); P.fx = 1; P.fy = 0; place(Dd, CX + 40, CY + 6); give(m, P);
        let t = -1, near0 = -1;
        for (let i = 0; i < 900; i++) {
          park(m, [P, Dd]); P.x = P.px = CX; P.y = P.py = CY; P.vx = P.vy = 0;
          const on0 = Dd.ai.comOn;
          stepMatch(m);
          if (feel && near0 < 0 && Math.hypot(Dd.x - b.x, Dd.y - b.y) <= FEEL.jockeyNear) near0 = i;
          if (feel && on0 <= 0 && Dd.ai.comOn > 0) { comm++; if (near0 >= 0) firstC = Math.min(firstC, (i - near0) * DT); }
          if (b.owner !== P) { t = i; break; }
        }
        if (feel) { if (t >= 0) stolenOn++; tOn += t < 0 ? 900 : t; } else tOff += t < 0 ? 900 : t;
      }
    }
    need(comm >= seeds.length && stolenOn === seeds.length && firstC >= FEEL.commitMinWait - DT && tOn > tOff * 1.2,
      `a still carrier, ${seeds.length} seeds: ${comm} commits (the first ${firstC.toFixed(2)} s after he got close, >= ${FEEL.commitMinWait}), the ball won in ${stolenOn}/${seeds.length}, mean ${(tOn / seeds.length * DT).toFixed(2)} s v ${(tOff / seeds.length * DT).toFixed(2)} s with feel off`);
  }

  // -- 2 a human's pass speed: 60 / 120 / 200 px to a still mate, and a through-ball at 120 px
  {
    const passAt = (feel, dist, skill = false) => {
      const { m, pad, team } = scene(9401, feel);
      const P = team.players[3], Q = team.players[4], b = m.ball;
      team.selected = 3;
      park(m, [P, Q]);
      place(P, CX - 100, CY); P.fx = 1; P.fy = 0; place(Q, CX - 100 + dist, CY);
      give(m, P);
      pad.mx = 1; pad.my = 0; pad.passPressed = true; pad.pass = true; pad.skill = skill; pad.skillPressed = skill;
      stepMatch(m);
      pad.passPressed = false; pad.pass = false; pad.skill = false; pad.skillPressed = false; pad.mx = 0;
      return { sp: Math.hypot(b.vx, b.vy), to: m.passTarget === Q };
    };
    const s60 = passAt(true, 60), s120 = passAt(true, 120), s200 = passAt(true, 200), th = passAt(true, 120, true);
    const o60 = passAt(false, 60), o120 = passAt(false, 120);
    need(s60.to && s120.to && s200.to && s60.sp >= 165 && s120.sp >= 210 && s120.sp <= 225 && s200.sp <= FEEL.passMax && Math.max(s60.sp, s120.sp, s200.sp) < PLAYER.trapMaxSpeed,
      `human pass speed (feel on): 60 px ${s60.sp.toFixed(0)}, 120 px ${s120.sp.toFixed(0)}, 200 px (lofted) ${s200.sp.toFixed(0)} px/s (>= 165, 210..225, <= ${FEEL.passMax}, all < trap ${PLAYER.trapMaxSpeed}); feel off ${o60.sp.toFixed(0)} / ${o120.sp.toFixed(0)}`);
    need(th.to && Math.abs(th.sp - Math.min(s120.sp * KICK.throughSpeedMul, Math.max(KICK.throughMax, s120.sp))) < 12 && th.sp > s120.sp,
      `through-ball at 120 px scales from the new speed: ${th.sp.toFixed(0)} px/s (x${KICK.throughSpeedMul}, cap ${KICK.throughMax}; the target's lead makes it a little longer)`);
  }

  // -- 3 the receiver runs onto it: the stick stays where the passer was running (straight
  //    upfield) while the pass goes up and across; feel off he runs on past its line
  {
    const recv = (feel) => {
      const { m, pad, team } = scene(9501, feel);
      const P = team.players[3], Q = team.players[4], b = m.ball;
      team.selected = 3;
      park(m, [P, Q]);
      place(P, CX - 60, CY); P.fx = 1; P.fy = 0; place(Q, CX, CY - 60);
      give(m, P);
      pad.mx = 1; pad.my = 0; pad.passPressed = true; pad.pass = true;
      stepMatch(m);
      pad.passPressed = false; pad.pass = false;
      const o = { to: m.passTarget === Q, sel: team.selected === 4, recvOn: team.recv === Q, got: -1, rs: 0, hot: false, cleared: false };
      for (let i = 0; i < 90; i++) {
        park(m, [P, Q]);
        const rv = Math.hypot(b.vx - Q.vx, b.vy - Q.vy), kicks = m.ball.shotId;
        stepMatch(m);
        if (m.ball.shotId !== kicks) { o.hot = true; break; }       // a ricochet (or anything else) touched it
        if (b.owner === Q) { o.got = i; o.rs = rv; o.cleared = team.recv === null; break; }
        if (b.owner !== null) break;
      }
      pad.mx = 0;
      return o;
    };
    const on = recv(true), off = recv(false);
    need(on.to && on.sel && on.recvOn && on.got >= 0 && !on.hot && on.rs < PLAYER.trapMaxSpeed && on.cleared,
      `receive assist (feel on, the stick held straight upfield): the pass goes to him (${on.to}), he is selected (${on.sel}) with the assist on (${on.recvOn}), meets it in ${on.got} ticks at ${on.rs.toFixed(0)} px/s relative (< ${PLAYER.trapMaxSpeed}), no ricochet, the assist ends on receiving (${on.cleared})`);
    need(off.to && off.got < 0, `feel off, the same stick: he overruns it (not received in 90 ticks: ${off.got < 0})`);
    // a SWITCH (PASS without the ball) during the assist cancels it and switches
    const { m, pad, team } = scene(9502, true);
    const P = team.players[3], Q = team.players[4], Q2 = team.players[2];
    team.selected = 3;
    park(m, [P, Q, Q2]);
    place(P, CX - 60, CY); P.fx = 1; P.fy = 0; place(Q, CX, CY - 60); place(Q2, CX - 70, CY + 30);
    give(m, P);
    pad.mx = 1; pad.passPressed = true; pad.pass = true; stepMatch(m); pad.passPressed = false; pad.pass = false;
    park(m, [P, Q, Q2]); stepMatch(m);
    const before = team.recv === Q;
    park(m, [P, Q, Q2]); pad.passPressed = true; pad.pass = true; stepMatch(m); pad.passPressed = false; pad.pass = false; pad.mx = 0;
    need(before && team.recv === null && team.selected !== 4, `a SWITCH during the assist cancels it (on before ${before}, after ${team.recv !== null}) and switches (selected ${team.selected})`);
  }

  // -- 4 aim assist: an opponent in the lane to the mate the stick favours -> the open one
  {
    const pick = (feel, both) => {
      const { m, pad, team, opp } = scene(9601, feel);
      const P = team.players[3], A = team.players[4], B = team.players[2], o1 = opp.players[3], o2 = opp.players[4];
      team.selected = 3;
      const keep = both ? [P, A, B, o1, o2] : [P, A, B, o1];
      park(m, keep);
      place(P, CX - 60, CY); P.fx = 1; P.fy = 0; place(A, CX, CY - 10); place(B, CX, CY + 14);
      place(o1, CX - 30, CY - 5);
      if (both) place(o2, CX - 30, CY + 7);
      give(m, P);
      o1.kickCd = o2.kickCd = 1; o1.stealCd = o2.stealCd = 1;
      const l = Math.hypot(1, 0.05);
      pad.mx = 1 / l; pad.my = -0.05 / l; pad.passPressed = true; pad.pass = true;
      stepMatch(m);
      pad.passPressed = false; pad.pass = false; pad.mx = pad.my = 0;
      return m.passTarget === A ? 'A' : m.passTarget === B ? 'B' : String(m.passTarget && m.passTarget.idx);
    };
    const on = pick(true, false), off = pick(false, false), both = pick(true, true);
    need(on === 'B' && off === 'A' && both === 'A',
      `aim assist: the stick favours A, an opponent in A's lane -> feel on picks the open B (${on}), feel off A (${off}); both lanes blocked -> the stick's A (${both})`);
  }

  // -- 5 auto-switch: the new cooldown and loose-ball margin; never during our own pass
  {
    const C = { x: CX - 60, y: CY };
    const put = (m, spots, ball) => {
      for (const p of m.players) {
        const s = spots[p.gi];
        const x = s ? C.x + s[0] : p.team.idx ? FIELD.x1 - 30 : FIELD.x0 + 40 + p.idx * 12;
        const y = s ? C.y + s[1] : p.team.idx ? FIELD.y0 + 20 + p.idx * 40 : FIELD.y1 - 20;
        p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0;
      }
      const b = m.ball;
      if (ball) { b.owner = null; b.x = b.px = C.x + ball[0]; b.y = b.py = C.y + ball[1]; b.z = 0; b.vx = 0; b.vy = 0; b.vz = 0; }
    };
    const Dn = Math.round(FEEL.swCooldown / DT);
    const { m, pad, team } = scene(9701, true, { autoSwitch: [true, false] });
    const sp = { 3: [0, 10], 4: [0, -50], 1: [-100, 40], 2: [-100, -40] };
    put(m, sp, [0, 0]);
    for (let i = 0; i < Dn + 2; i++) { stepMatch(m); put(m, sp, [0, 0]); }
    pad.passPressed = true; pad.pass = true; stepMatch(m); pad.passPressed = false; pad.pass = false;
    const manual = team.selected === 4;
    let back = -1;
    for (let i = 1; i <= 90 && back < 0; i++) { put(m, sp, [0, 0]); stepMatch(m); if (team.selected === 3) back = i; }
    need(manual && back >= Dn && back <= Dn + 16, `auto-switch cooldown (feel on): a manual switch 3 -> 4, the automatic one back waits ${back} ticks (>= ${Dn}, ${FEEL.swCooldown} s)`);
    // loose ball, a mate 25 px nearer (35 v 60): feel off switches, feel on (margin ${FEEL.swLoosePx}) does not
    const loose = (feel) => {
      const s = scene(9702, feel, { autoSwitch: [true, false] });
      const spL = { 3: [0, 60], 4: [0, -35], 1: [-100, 40], 2: [-100, -40] };
      put(s.m, spL, [0, 0]);
      for (let i = 0; i < 40; i++) { stepMatch(s.m); put(s.m, spL, [0, 0]); }
      return s.team.selected;
    };
    const lOn = loose(true), lOff = loose(false);
    need(lOn === 3 && lOff === 4, `loose ball, a mate 35 v 60 px: feel off switches (${lOff}), feel on keeps the player (${lOn})`);
    // whole matches, a scripted pad that passes: no automatic switch while our own pass is in flight
    let auto = 0, mid = 0, steals = 0, hp = 0;
    for (const seed of [9711, 9712, 9713]) {
      const pad2 = makeInputSlot();
      const mm = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: pad2, autoSwitch: [true, false], feel: true });
      const tm = mm.teams[0];
      let s = seed, hold = 0, inFlight = false, hc = false;
      play(mm, {
        skip: true,
        each(mm) {
          pad2.passPressed = false; pad2.sprintPressed = false;
          if (hold-- <= 0) {
            s = (Math.imul(s, 1103515245) + 12345) >>> 0;
            hold = 6 + (s >>> 27);
            const a = ((s >>> 8) & 1023) / 1024 * Math.PI * 2;
            pad2.mx = Math.cos(a); pad2.my = Math.sin(a);
            const pass = ((s >>> 18) & 7) < 2;
            pad2.passPressed = pass && !pad2.pass; pad2.pass = pass;
          }
          const b = mm.ball;
          inFlight = b.owner === null && ((mm.passTarget !== null && mm.passTarget.team === tm) || tm.recv !== null);
          hc = b.owner !== null && b.owner === tm.players[tm.selected];
          if (hc && pad2.passPressed) hp++;
        },
        after(mm) {
          let sw = false, st = false;
          for (let k = 0; k < mm.ev.n; k++) { if (mm.ev.type[k] === EV.SWITCH && mm.ev.a[k] === 0) sw = true; if (mm.ev.type[k] === EV.STEAL) st = true; }
          if (hc && st) steals++;
          if (!sw || pad2.passPressed) return;
          auto++;
          if (inFlight) mid++;
        },
      });
    }
    need(auto > 20 && mid === 0 && steals > 0,
      `3 matches, feel + auto-switch, a pad that passes (${hp} human passes): ${auto} automatic switches, ${mid} while our own pass was in flight; steals against the human carrier ${steals}`);
  }

  // -- 6 off = unchanged; CPU v CPU never reads it
  {
    const h = (o) => play(createMatch(o), { skip: true });
    const pad = () => makeInputSlot();
    const a = h({ mode: 'demo', seed: 9801 }), b = h({ mode: 'demo', seed: 9801, feel: true });
    const c = h({ mode: '1p', difficulty: 'hard', seed: 9802, ctrl0: pad() }), d = h({ mode: '1p', difficulty: 'hard', seed: 9802, ctrl0: pad(), feel: false });
    const e = h({ mode: '1p', difficulty: 'hard', seed: 9802, ctrl0: pad(), feel: true });
    const f = h({ mode: 'career', seed: 9803, profiles: [AI.normal, AI.hard], players: players() });
    const g = h({ mode: 'career', seed: 9803, profiles: [AI.normal, AI.hard], players: players(), feel: true });
    need(a === b && f === g && c === d && c !== e,
      `CPU v CPU with feel on = off (demo ${a === b}, career with no human ${f === g}); feel: false = no option (${c === d}); a 1P match with feel on differs (${c !== e})`);
  }
  report('p', ok && nanSeen === 0, `feel: ${R.join('; ')}`);
}

// ---- (q) co-op: two humans v the CPU (opt-in createMatch option `ctrl0b`) -----------------------
// docs/specs/phase3-2-coop.md. Scripted scenes through two human input slots on team 0 (P1
// ctrl0 on team.selected, P2 ctrl0b on team.selected2; the pattern of (l) / (n) / (p)), a
// scripted shoot-out, whole matches with two scripted pads, and the option left out.
{
  const R = [];
  let ok = true;
  const need = (cond, text) => { R.push(`${cond ? '' : 'NOT '}${text}`); if (!cond) ok = false; };
  const CX = FIELD.cx, CY = FIELD.cy;
  function scene(seed, extra = {}) {
    const a = makeInputSlot(), b = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: a, ctrl0b: b, feel: true, ...extra });
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    stepMatch(m);
    return { m, a, b, team: m.teams[0], opp: m.teams[1] };
  }
  function park(m, keep) {
    for (const p of m.players) {
      if (keep.includes(p)) continue;
      p.x = p.px = FIELD.x0 + 30 + p.idx * 12 + p.team.idx * 6; p.y = p.py = FIELD.y1 - 8; p.vx = 0; p.vy = 0;
    }
  }
  const place = (p, x, y) => { p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0; p.state = PS.NORMAL; };
  const give = (m, p) => { const b = m.ball; b.owner = p; b.x = b.px = p.x + 6 * p.fx; b.y = b.py = p.y + 6 * p.fy; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p; };
  const press = (s, k) => { s[k] = true; s[k + 'Pressed'] = true; };
  const lift = (s) => { s.pass = s.passPressed = s.shoot = s.shootPressed = s.skill = s.skillPressed = s.sprint = s.sprintPressed = false; };

  // -- 1 the option: defaults, refusals, ctrl0b null = left out
  {
    const { m, b, team } = scene(9901);
    const errs = [];
    const thr = (o) => { try { createMatch(o); return false; } catch (e) { return true; } };
    const s0 = makeInputSlot();
    if (!thr({ mode: '1p', seed: 1, ctrl0b: s0 })) errs.push('no ctrl0');
    if (!thr({ mode: '1p', seed: 1, ctrl0: s0, ctrl0b: s0 })) errs.push('same slot');
    if (!thr({ mode: 'demo', seed: 1, ctrl0b: s0 })) errs.push('demo');
    if (!thr({ mode: 'career', seed: 1, profiles: [AI.normal, AI.hard], ctrl0: s0, ctrl0b: makeInputSlot(), lock: [3, -1] })) errs.push('lock');
    const h = (o) => play(createMatch(o), { skip: true });
    const pad = () => makeInputSlot();
    const same = h({ mode: '1p', difficulty: 'hard', seed: 9902, ctrl0: pad(), feel: true }) === h({ mode: '1p', difficulty: 'hard', seed: 9902, ctrl0: pad(), ctrl0b: null, feel: true });
    need(team.ctrl2 === b && team.h2.ctrl === b && team.selected === 3 && team.selected2 === 4 && m.teams[1].ctrl2 === null && errs.length === 0 && same,
      `option: ctrl2 is P2's slot, kick-off selections 3 / 4, refused without ctrl0, with the same slot, in demo and with lock (${errs.length ? errs.join(', ') : 'all'}); ctrl0b null = left out (${same})`);
  }

  // -- 2 passes: P1 to a free mate (his selection moves, his receive assist) and P1 to P2's
  //    player (both keep theirs; the assist is P2's and runs him onto it, P2's stick held away)
  {
    const pass = (toP2) => {
      const { m, a, b, team } = scene(9911);
      const P = team.players[3], Q = team.players[toP2 ? 4 : 2], O = team.players[toP2 ? 2 : 4], ball = m.ball;
      team.selected = 3; team.selected2 = toP2 ? 4 : 1;
      if (!toP2) team.selected2 = 4;
      park(m, [P, Q, O]);
      place(P, CX - 60, CY); P.fx = 1; P.fy = 0; place(Q, CX, CY - 40); place(O, CX - 100, CY + 60);
      give(m, P);
      a.mx = 1; a.my = -0.6; press(a, 'pass');
      b.mx = toP2 ? -1 : 0; b.my = toP2 ? 1 : 0;      // P2's stick away from the ball
      stepMatch(m); lift(a); a.mx = a.my = 0;
      const o = { to: m.passTarget === Q, s1: team.selected, s2: team.selected2, r1: team.recv === Q, r2: team.h2.recv === Q, got: -1, after: '' };
      for (let i = 0; i < 90; i++) {
        park(m, [P, Q, O]);
        stepMatch(m);
        if (ball.owner === Q) { o.got = i; break; }
        if (ball.owner !== null) break;
      }
      o.after = `${team.selected}/${team.selected2}`;
      b.mx = b.my = 0;
      return o;
    };
    const f = pass(false), t = pass(true);
    need(f.to && f.s1 === 2 && f.s2 === 4 && f.r1 && !f.r2 && f.got >= 0 && f.after === '2/4',
      `P1 passes to a free mate: P1's selection moves to him (${f.s1}), P2 keeps his (${f.s2}), the receive assist is P1's (${f.r1}), received in ${f.got} ticks, then ${f.after}`);
    need(t.to && t.s1 === 3 && t.s2 === 4 && !t.r1 && t.r2 && t.got >= 0 && t.after === '3/4',
      `P1 passes to P2's player: both keep their selections (${t.s1}/${t.s2}), the receive assist is P2's (${t.r2}) and brings him onto it with P2's stick held away (received in ${t.got} ticks), then ${t.after}`);
  }

  // -- 3 a loose ball won by an AI mate goes to the human whose player is further from it
  {
    const won = (p2far) => {
      const { m, team } = scene(9921);
      const A = team.players[3], B = team.players[4], M2 = team.players[2], ball = m.ball;
      team.selected = 3; team.selected2 = 4;
      park(m, [A, B, M2]);
      place(M2, CX, CY); place(A, CX - (p2far ? 30 : 110), CY + 20); place(B, CX - (p2far ? 110 : 30), CY - 20);
      ball.owner = null; ball.x = ball.px = CX + 3; ball.y = ball.py = CY; ball.z = 0; ball.vx = ball.vy = ball.vz = 0; ball.lastTouch = null;
      m.passTarget = null;
      stepMatch(m);
      return { got: ball.owner === M2, s: `${team.selected}/${team.selected2}` };
    };
    const x = won(true), y = won(false);
    need(x.got && x.s === '3/2' && y.got && y.s === '2/4',
      `a loose ball won by AI mate 2: P2 further -> P2 takes him (${x.s}); P1 further -> P1 takes him (${y.s})`);
  }

  // -- 4 auto-switch per human: P2's own loose-ball switch never picks P1's player (nearest the
  //    ball) and starts only P2's cooldown; a manual switch by P1 skips P2's player
  {
    const { m, a, team } = scene(9931, { autoSwitch: [true, false] });
    const C0 = { x: CX - 40, y: CY };
    const spots = { 3: [0, 15], 2: [0, -40], 4: [0, -110], 1: [-100, 40] };
    const put = () => {
      for (const p of m.players) {
        const s = p.team.idx === 0 ? spots[p.idx] : null;
        const x = s ? C0.x + s[0] : p.team.idx ? FIELD.x1 - 30 : FIELD.x0 + 20;
        const y = s ? C0.y + s[1] : p.team.idx ? FIELD.y0 + 20 + p.idx * 40 : CY;
        p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0;
      }
      const ball = m.ball;
      ball.owner = null; ball.x = ball.px = C0.x; ball.y = ball.py = C0.y; ball.z = 0; ball.vx = ball.vy = ball.vz = 0;
    };
    team.selected = 3; team.selected2 = 4; m.passTarget = null;
    put();
    let at = -1, cd1 = -1, cd2 = -1;
    for (let i = 0; i < 40; i++) {
      stepMatch(m); put();
      if (at < 0 && team.selected2 !== 4) { at = i; cd1 = team.swf[0]; cd2 = team.h2.swf[0]; }
    }
    const s2 = team.selected2;
    // P1's manual switch: nearest the ball is his own 3, then P2's 2 (skipped), then 1 / 4
    press(a, 'pass'); stepMatch(m); lift(a); put();
    const s1 = team.selected;
    need(s2 === 2 && at >= 0 && team.selected2 === 2 && cd2 > 0 && cd1 === 0 && s1 !== 2 && s1 !== 3 && s1 > 0 && team.swf[0] > 0,
      `auto-switch per human: P2 (110 px from a loose ball) -> mate 2 (40 px) after ${at} ticks, not P1's 3 (15 px); P2's cooldown ${cd2.toFixed(2)} s, P1's ${cd1}; P1's manual switch skips P2's player: 3 -> ${s1}`);
  }

  // -- 5 skill moves: P2's one-two skips P1's player (the nearest) for the next mate, keeps P2 on
  //    the passer and comes back to him; with P1's player the only mate in range nothing happens;
  //    P2's chip
  {
    const gg = (only) => {
      const { m, b, team } = scene(9941);
      const P = team.players[4], H1 = team.players[3], M2 = team.players[2], ball = m.ball;
      team.selected = 3; team.selected2 = 4;
      const keep = only ? [P, H1] : [P, H1, M2];
      park(m, keep);
      place(P, CX - 60, CY); P.fx = 1; P.fy = 0; place(H1, CX - 40, CY - 8);
      if (!only) place(M2, CX - 60, CY + 45);
      give(m, P);
      b.mx = 1; b.my = 0; b.skillPressed = true;           // SKILL tapped (pressed and released in one tick)
      const kicks = ball.shotId;
      stepMatch(m); b.skillPressed = false;
      const o = { kicked: ball.shotId !== kicks, to: m.passTarget === M2, on: team.h2.giveGo.on && team.h2.giveGo.from === P && team.h2.giveGo.to === M2,
        p1on: team.giveGo.on, s: `${team.selected}/${team.selected2}`, back: -1, end: '' };
      for (let i = 0; i < 150 && o.kicked && !only; i++) {
        park(m, keep);
        stepMatch(m);
        if (ball.owner === P) { o.back = i; break; }
      }
      o.end = `${team.selected}/${team.selected2} on ${team.h2.giveGo.on}`;
      b.mx = 0;
      return o;
    };
    const g = gg(false), n = gg(true);
    need(g.kicked && g.to && g.on && !g.p1on && g.s === '3/4' && g.back >= 0 && g.end === '3/4 on false',
      `P2's one-two: to mate 2 (P1's nearer 3 skipped: ${g.to}), P2's record on (${g.on}), P1's untouched, selections ${g.s}, returned to P2's player in ${g.back} ticks, then ${g.end}`);
    need(!n.kicked && !n.on, `P2's one-two with only P1's player in range: nothing happens (kicked ${n.kicked})`);
    // P2's chip: SKILL + SHOOT from 90 px
    const { m, b, team } = scene(9942);
    const P = team.players[4], ball = m.ball;
    team.selected = 3; team.selected2 = 4;
    let peak = 0;
    for (let i = 0; i <= 18; i++) {
      park(m, [P]);
      if (i === 0) { place(P, FIELD.x1 - 90, CY); P.fx = 1; P.fy = 0; give(m, P); }
      b.mx = 1; b.my = 0; b.shoot = i < 18; b.shootPressed = i === 0; b.skill = i < 18; b.skillPressed = i === 0;
      stepMatch(m);
    }
    lift(b);
    const chip = ball.chip;
    for (let i = 0; i < 40; i++) { stepMatch(m); if (ball.z > peak) peak = ball.z; }
    need(chip && peak > KEEPER.reachZ, `P2's chip (SKILL + SHOOT on P2's keys): a chip (${chip}), peak ${peak.toFixed(1)} px`);
  }

  // -- 6 the CPU jockeys P2's carrier (feel): the chaser goes through jockey (no sprint inside
  //    jockeyNear); with no second human the same player (AI-run) is pressed as before
  {
    const run = (coop) => {
      const a = makeInputSlot(), b = makeInputSlot();
      const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 9951, ctrl0: a, ctrl0b: coop ? b : null, feel: true });
      let g = 0;
      while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
      stepMatch(m);
      const team = m.teams[0], opp = m.teams[1], P = team.players[4], Dd = opp.players[3], ball = m.ball;
      team.selected = 3; if (coop) team.selected2 = 4;
      park(m, [P, Dd]);
      place(P, CX - 60, CY); P.fx = 1; P.fy = 0; place(Dd, CX - 10, CY);
      give(m, P);
      b.mx = 0.5; b.my = 0;
      let jk = 0, near = 0, sprint = 0;
      for (let i = 0; i < 120; i++) {
        park(m, [P, Dd]);
        if (!coop) { P.cmd.mx = 0.5; }
        stepMatch(m);
        if (ball.owner !== P) break;
        if (Dd.ai.jkTick === m.tick) jk++;
        if (i >= 30 && Dd.ai.comOn <= 0 && Math.hypot(Dd.x - ball.x, Dd.y - ball.y) <= FEEL.jockeyNear) { near++; if (Dd.cmd.sprint) sprint++; }
      }
      return { jk, near, sprint };
    };
    const c = run(true), s = run(false);
    need(c.jk > 60 && c.near > 20 && c.sprint === 0 && s.jk === 0,
      `CPU v P2's carrier: jockeying ${c.jk} ticks (${c.near} inside jockeyNear, sprinting ${c.sprint}); the same player AI-run (no second human): ${s.jk}`);
  }

  // -- 7 a co-op shoot-out: team 0's kicks P1, P2, P1..; its keeper P1 for the CPU's odd kicks, P2
  //    for its even ones; only that human's slot plays it (P2's slot holds SHOOT on every kick:
  //    his kicks are struck at once, P1's wait for PEN.aimMax); the selection follows the duty
  {
    const a = makeInputSlot(), b = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 9961, ctrl0: a, ctrl0b: b, feel: true, pens: true });
    stepMatch(m);
    startPens(m);
    const pk = m.pk, team = m.teams[0];
    const t0 = [], k0 = [];
    let bad = 0, slotBad = 0, guard = 0;
    while (m.state === ST.PENS && guard++ < 60 * 400) {
      const ph = pk.phase, at = pk.t;
      b.shoot = ph === PK.AIM && pk.t < 0.3; b.shootPressed = false;
      stepMatch(m);
      if (team.selected === team.selected2) bad++;
      if (ph === PK.AIM && pk.phase === PK.FLIGHT) {
        if (pk.kt === 0) t0.push([pk.whoT, at]);
        else k0.push(pk.whoK);
        if (pk.kt === 0 && (pk.slotT !== (pk.whoT ? b : a) || (pk.whoT ? team.selected2 : team.selected) !== pk.taker.idx)) slotBad++;
        if (pk.kt === 1 && (pk.slotK !== (pk.whoK ? b : a) || (pk.whoK ? team.selected2 : team.selected) !== 0)) slotBad++;
      }
    }
    const tw = t0.map(x => x[0]), kw = k0;
    const alt = (w) => w.every((v, i) => v === (i & 1));
    // P2's kicks: struck as he lets go (0.3 s after the whistle); P1's: never pressed, so at PEN.aimMax
    const timing = t0.every(([w, t]) => (w ? t < 0.5 : t >= PEN.aimMax - DT));
    need(tw.length >= 3 && kw.length >= 3 && alt(tw) && alt(kw) && slotBad === 0 && bad === 0 && m.pensDone && timing,
      `co-op shoot-out: team 0's takers ${tw.join('')} (0 P1, 1 P2), its keeper on the CPU's kicks ${kw.join('')}, slot and selection on duty every kick (${slotBad} wrong), P1 = P2 never (${bad}); struck after ${t0.map(x => x[1].toFixed(1)).join(' / ')} s (P2's slot holds SHOOT 0.3 s, P1's never: ${timing}); finished ${m.pensDone}`);
  }

  // -- 8 whole matches: two scripted pads (auto-switch, shoot-outs on): the humans never share a
  //    player or hold the keeper in open play; deterministic
  {
    let ticks = 0, bad = 0, keep = 0, sw = 0, hp = [0, 0], goals = 0;
    const hashes = [];
    for (const seed of [9971, 9972, 9973, 9971]) {
      const a = makeInputSlot(), b = makeInputSlot();
      const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: a, ctrl0b: b, feel: true, autoSwitch: [true, false], pens: true });
      const tm = m.teams[0];
      const pads = [{ s: seed, hold: 0, slot: a }, { s: seed * 7 + 1, hold: 0, slot: b }];
      hashes.push(play(m, {
        skip: true,
        each(mm) {
          for (const pd of pads) {
            const s = pd.slot;
            s.passPressed = false; s.shootPressed = false; s.sprintPressed = false; s.skillPressed = false;
            if (pd.hold-- > 0) continue;
            pd.s = (Math.imul(pd.s, 1103515245) + 12345) >>> 0;
            pd.hold = 6 + (pd.s >>> 27);
            const ang = ((pd.s >>> 8) & 1023) / 1024 * Math.PI * 2;
            s.mx = Math.cos(ang); s.my = Math.sin(ang);
            const pass = ((pd.s >>> 18) & 7) < 2, shoot = ((pd.s >>> 21) & 7) < 1, skill = ((pd.s >>> 24) & 15) < 1;
            s.passPressed = pass && !s.pass; s.pass = pass;
            s.shootPressed = shoot && !s.shoot; s.shoot = shoot;
            s.skillPressed = skill && !s.skill; s.skill = skill;
          }
          const o = mm.ball.owner;
          if (o !== null && o === tm.players[tm.selected] && a.passPressed) hp[0]++;
          if (o !== null && o === tm.players[tm.selected2] && b.passPressed) hp[1]++;
        },
        after(mm) {
          ticks++;
          if (tm.selected === tm.selected2) bad++;
          if (mm.state !== ST.PENS && !mm.pensDone && (tm.selected === 0 || tm.selected2 === 0)) keep++;
          for (let k = 0; k < mm.ev.n; k++) if (mm.ev.type[k] === EV.SWITCH && mm.ev.a[k] === 0) sw++;
        },
      }));
    }
    need(bad === 0 && keep === 0 && hashes[0] === hashes[3] && sw > 50 && hp[0] > 20 && hp[1] > 20,
      `3 whole co-op matches (+1 repeat), two scripted pads, auto-switch and shoot-outs on: ${ticks} ticks, the same player ${bad} times, the keeper in open play ${keep}; ${sw} switches; passes on the ball P1 ${hp[0]} / P2 ${hp[1]}; the repeat identical (${hashes[0] === hashes[3]})`);
  }
  report('q', ok && nanSeen === 0, `co-op: ${R.join('; ')}`);
}

// ---- (r) training drills: the opt-in `drill` (m.drill) and p.off ------------------------------
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { if (!c) ok = false; R.push(msg); };
  // no drill: everything identical (m.drill null, nobody off; a whole match hashes the same with
  // `drill` left out, undefined or null)
  {
    const hs = [];
    for (const extra of [{}, { drill: undefined }, { drill: null }]) {
      const m = createMatch({ mode: 'demo', difficulty: 'normal', seed: 4711, ...extra });
      let h = 2166136261, g = 0;
      while (!matchOver(m) && g++ < 60 * 400) { stepMatch(m); if (m.tick % 30 === 0) h = hashState(h, m); }
      hs.push(h);
      if (m.drill !== null || m.players.some((p) => p.off !== false)) hs.push(-1);
    }
    need(hs.length === 3 && hs[0] === hs[1] && hs[1] === hs[2], `no drill: m.drill null, p.off false, a whole match identical with drill left out / undefined / null (${hs.length === 3 && hs[0] === hs[2]})`);
    let threw = 0;
    for (const d of [{}, { kind: '' }, { kind: 3 }]) { try { createMatch({ mode: 'demo', difficulty: 'normal', seed: 1, drill: d }); } catch (e) { threw++; } }
    need(threw === 3, `a drill without a kind is refused (${threw}/3)`);
  }
  // p.off: 6 players off, two a side on (team 0: 2 and 3, team 1: the keeper and 3), the CPU
  // against the CPU for 80 s of drill time with the ball dropped in again after each stoppage.
  {
    const m = createMatch({ mode: 'demo', difficulty: 'normal', seed: 9090, drill: { kind: 'test' } });
    const on = new Set([m.teams[0].players[2], m.teams[0].players[3], m.teams[1].players[0], m.teams[1].players[3]]);
    for (const p of m.players) if (!on.has(p)) setOff(p, true);
    resetBall(m.ball, FIELD.cx, FIELD.cy);
    drillLive(m);
    const where = m.players.map((p) => [p.x, p.y]);
    const time0 = m.time, half0 = m.half;
    let moved = 0, owned = 0, touched = 0, cmd = 0, chased = 0, plays = 0, goals = 0, dead = 0, halfOrFull = 0, nan = 0, restarts = 0, sel = 0;
    for (let t = 0; t < 60 * 80; t++) {
      stepMatch(m);
      if (!finite(m)) nan++;
      for (let i = 0; i < 10; i++) {
        const p = m.players[i];
        if (!p.off) continue;
        if (p.x !== where[i][0] || p.y !== where[i][1]) moved++;
        const c = p.cmd;
        if (c.mx !== 0 || c.my !== 0 || c.sprint || c.shoot || c.passPressed || c.tacklePressed || c.passTo !== null) cmd++;
        if (p.team.chaser === p || p.team.cover === p) chased++;
      }
      const b = m.ball;
      if (b.owner !== null && b.owner.off) owned++;
      if (b.lastTouch !== null && b.lastTouch.off) touched++;
      if (m.players[m.teams[0].selected].off || m.players[5 + m.teams[1].selected].off) sel++;
      if (m.state === ST.PLAY) plays++;
      if (m.state === ST.HALFTIME || m.state === ST.FULLTIME || m.state === ST.KICKOFF) halfOrFull++;
      // (past MATCH.goalDelay / deadDelay: without a drill the match would have restarted itself)
      if (m.state === ST.GOAL) { if (m.stateT > 4) { goals++; drillLive(m); resetBall(b, FIELD.cx, FIELD.cy); restarts++; } }
      else if (m.state === ST.DEAD) { if (m.stateT > 2) { dead++; resetBall(b, FIELD.cx, FIELD.cy); drillLive(m); restarts++; } }
    }
    need(moved === 0 && owned === 0 && touched === 0 && cmd === 0 && chased === 0 && sel === 0 && nan === 0 && plays > 60 * 30,
      `p.off: 6 off players over 80 s (${plays} ticks in play): moved ${moved}, owned the ball ${owned}, last touch ${touched}, given a command ${cmd}, chaser / cover ${chased}, selected ${sel}; NaN ${nan}`);
    need(m.time === time0 && m.half === half0 && halfOrFull === 0 && goals + dead > 0,
      `drill clock: 80 s and the match clock never moved (${m.time === time0}), no kick-off / half time / full time (${halfOrFull}); a goal (${goals}) or a dead ball (${dead}) waits for the drill (held > 4 s / > 2 s until it drops the ball in again)`);
  }
  // hold: a held side's players other than the carrier and a pass's receiver get no command
  // (a held side stands still: the tutorial's passive keeper, the passing drills' mates)
  {
    const m = createMatch({ mode: 'demo', difficulty: 'normal', seed: 77, drill: { kind: 'test', hold: [false, true] } });
    drillLive(m);
    let moves = 0, ticks = 0;
    for (let t = 0; t < 60 * 20; t++) {
      const o = m.ball.owner, pt = m.passTarget;      // (the carrier when the AI thought; he may pass or lose it in the tick)
      stepMatch(m);
      for (const p of m.teams[1].players) if (p !== o && p !== pt && p !== m.passTarget && (p.cmd.mx !== 0 || p.cmd.my !== 0 || p.cmd.tacklePressed)) moves++;
      ticks++;
      if (m.state === ST.GOAL || m.state === ST.DEAD) { if (m.stateT > 1) { resetBall(m.ball, FIELD.cx, FIELD.cy); drillLive(m); } }
    }
    need(moves === 0 && m.drill.hold[1] === true && m.drill.hold[0] === false, `hold [false, true]: team 1 off the ball given ${moves} commands in ${ticks} ticks`);
  }
  // penalty practice: drill.kicks = 10 -> ten kicks each whatever the score, then full time
  {
    const m = createMatch({ mode: 'demo', difficulty: 'normal', seed: 31, pens: true, drill: { kind: 'pens', kicks: 10 } });
    startPens(m);
    let g = 0, pens = 0;
    while (m.state !== ST.FULLTIME && g++ < 60 * 600) { stepMatch(m); for (let i = 0; i < m.ev.n; i++) if (m.ev.type[i] === EV.PEN) pens++; }
    need(m.state === ST.FULLTIME && m.pk.taken[0] === 10 && m.pk.taken[1] === 10 && pens === 20 && m.pensDone,
      `penalty practice (kicks 10): ${m.pk.taken[0]} + ${m.pk.taken[1]} kicks, ${pens} PEN events, ${m.pensScore[0]}-${m.pensScore[1]}, then full time (${m.state === ST.FULLTIME})`);
  }
  report('r', ok, `drills: ${R.join('; ')}`);
}

// ---- (s) the indoor cage: the opt-in `cage` (docs/specs/phase6-4-cage.md) ---------------------
// Left out, false or undefined: identical. On: a lofted ball at every wall (both touchlines, both
// end walls, over either bar) rebounds and stays in play, keeping its height and vertical speed
// (the same throws on grass go out); goals count as on grass; whole matches never go out (no
// EV.OUT, no DEAD ball, the ball always inside the walls) though plenty of balls hit the walls
// high; shoot-outs finish; deterministic.
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(`${c ? '' : 'NOT '}${msg}`); if (!c) ok = false; };
  const r = BALL.radius;
  const wx0 = FIELD.x0 - WALL_PAD + r, wx1 = FIELD.x1 + WALL_PAD - r;
  const wy0 = FIELD.y0 - WALL_PAD + r, wy1 = FIELD.y1 + WALL_PAD - r;
  const pads = (seed, slots) => slots.map((slot, k) => ({ s: seed * (k * 6 + 1) + k, hold: 0, slot }));
  const drivePads = (ps) => {
    for (const pd of ps) {
      const s = pd.slot;
      s.passPressed = false; s.shootPressed = false; s.sprintPressed = false; s.skillPressed = false;
      if (pd.hold-- > 0) continue;
      pd.s = (Math.imul(pd.s, 1103515245) + 12345) >>> 0;
      pd.hold = 6 + (pd.s >>> 27);
      const ang = ((pd.s >>> 8) & 1023) / 1024 * Math.PI * 2;
      s.mx = Math.cos(ang); s.my = Math.sin(ang);
      const pass = ((pd.s >>> 18) & 7) < 2, shoot = ((pd.s >>> 21) & 7) < 2, skill = ((pd.s >>> 24) & 7) < 2;
      s.passPressed = pass && !s.pass; s.pass = pass;
      s.shootPressed = shoot && !s.shoot; s.shoot = shoot;
      s.skillPressed = skill && !s.skill; s.skill = skill;
    }
  };

  // -- 1 left out / false / undefined: identical whole matches (demo, and 2P with scripted pads)
  {
    let same = 0, n = 0;
    for (const mode of ['demo', '2p']) {
      const hs = [];
      for (const extra of [{}, { cage: false }, { cage: undefined }]) {
        const a = makeInputSlot(), b = makeInputSlot(), ps = pads(7707, [a, b]);
        const m = createMatch({ mode, difficulty: 'normal', seed: 7707, ctrl0: a, ctrl1: b, feel: mode !== 'demo', ...extra });
        hs.push(play(m, { skip: true, each() { if (mode !== 'demo') drivePads(ps); } }));
        if (m.cage !== false) hs.push(-1);
      }
      n += 2; if (hs.length === 3 && hs[0] === hs[1]) same++; if (hs.length === 3 && hs[0] === hs[2]) same++;
    }
    need(same === n, `option left out = false = undefined (${same}/${n} whole matches identical, m.cage false)`);
  }

  // -- 2 a lofted ball at every wall, stepped by updateBall alone in live play: the cage keeps it
  //    (rebound, inside the walls, z and vz as in free flight through the bounce); grass puts it out
  const throwAt = (cage, x, y, vx, vy, z, vz) => {
    const m = createMatch({ mode: 'demo', seed: 3, cage });
    const b = m.ball;
    m.state = ST.PLAY;
    b.owner = null; b.x = b.px = x; b.y = b.py = y; b.z = b.pz = z; b.vx = vx; b.vy = vy; b.vz = vz; b.spin = 0;
    const o = { out: 0, dead: false, flipped: false, inside: true, vzOk: true, zAt: -1, goal: false, back: 0 };
    for (let t = 0; t < 150 && !o.dead; t++) {
      m.ev.n = 0;
      const vx0 = b.vx, vy0 = b.vy, vzFree = b.z > 0 || b.vz !== 0 ? b.vz - BALL.gravity * DT : b.vz;
      updateBall(m, DT);
      for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.OUT) o.out++;
      if (m.state === ST.DEAD || b.out) o.dead = true;
      if (m.state === ST.GOAL) o.goal = true;
      if (!o.flipped && (Math.sign(b.vx) !== Math.sign(vx0) && vx0 !== 0 || Math.sign(b.vy) !== Math.sign(vy0) && vy0 !== 0)) {
        o.flipped = true; o.zAt = b.z;
        if (b.z > 0 && Math.abs(b.vz - vzFree) > 1e-9) o.vzOk = false;
        o.back = Math.hypot(b.vx, b.vy) / Math.hypot(vx0, vy0);
      }
      if (b.inGoal === 0 && (b.x < wx0 - 1e-9 || b.x > wx1 + 1e-9 || b.y < wy0 - 1e-9 || b.y > wy1 + 1e-9)) o.inside = false;
    }
    return o;
  };
  const CX = FIELD.cx, CY = FIELD.cy;
  const shots = [
    // name, x, y, vx, vy, z, vz (each reaches its wall well above BOARD_H)
    ['top touchline', CX + 30, FIELD.y0 + 24, 40, -230, 24, 70],
    ['bottom touchline', CX - 50, FIELD.y1 - 24, -30, 230, 24, 70],
    ['left end wall', FIELD.x0 + 26, FIELD.y0 + 40, -240, 0, 24, 70],
    ['right end wall', FIELD.x1 - 26, FIELD.y1 - 40, 240, 10, 24, 70],
    ['over the left bar', FIELD.x0 + 26, CY + 6, -260, 0, 26, 60],
    ['over the right bar', FIELD.x1 - 26, CY - 8, 260, -20, 26, 60],
  ];
  {
    const res = [];
    let good = 0, grassOut = 0;
    for (const [name, x, y, vx, vy, z, vz] of shots) {
      const c = throwAt(true, x, y, vx, vy, z, vz), g = throwAt(false, x, y, vx, vy, z, vz);
      const okC = c.flipped && c.out === 0 && !c.dead && !c.goal && c.inside && c.vzOk && c.zAt >= BOARD_H;
      if (okC) good++;
      if (g.dead && g.out === 1) grassOut++;
      res.push(`${name} z ${c.zAt.toFixed(1)} back x${c.back.toFixed(2)}${okC ? '' : ' BAD'}`);
    }
    need(good === shots.length && grassOut === shots.length,
      `lofted balls rebound in the cage ${good}/${shots.length} (${res.join(', ')}); the same throws go out on grass ${grassOut}/${shots.length}`);
  }

  // -- 3 goals count as on grass: a low shot into each net, and one under the bar
  {
    let both = 0;
    const tries = [[FIELD.x0 + 20, CY + 4, -250, 0, 3, 10], [FIELD.x1 - 20, CY - 10, 250, 0, 0.01, 0], [FIELD.x0 + 22, CY - 12, -240, 0, 12, 20]];
    for (const [x, y, vx, vy, z, vz] of tries) {
      const run = (cage) => {
        const m = createMatch({ mode: 'demo', seed: 4, cage });
        const b = m.ball;
        m.state = ST.PLAY;
        b.owner = null; b.x = b.px = x; b.y = b.py = y; b.z = b.pz = z; b.vx = vx; b.vy = vy; b.vz = vz; b.spin = 0;
        for (let t = 0; t < 60 && m.state === ST.PLAY; t++) { m.ev.n = 0; updateBall(m, DT); }
        return `${m.state}:${m.score.join('-')}:${b.inGoal}`;
      };
      const c = run(true), g = run(false);
      if (c === g && c.startsWith(`${ST.GOAL}:`)) both++;
    }
    need(both === tries.length, `goals count as on grass (${both}/${tries.length} shots score the same)`);
  }

  // -- 4 whole matches with the cage: 2P with two scripted pads (chips and lofted passes), a
  //    co-op match and a demo; never out, always inside the walls, high balls kept; deterministic
  {
    let outs = 0, dead = 0, outside = 0, high = 0, ticks = 0, goals = 0, goalEv = 0;
    const hs = [], grassOut = [];
    const cfg = [
      { mode: '2p', seed: 6601 }, { mode: '2p', seed: 6602 }, { mode: '1p', seed: 6603, coop: true }, { mode: 'demo', seed: 6604 }, { mode: '2p', seed: 6601 },
    ];
    for (const c of cfg) {
      for (const cage of [true, false]) {
        const a = makeInputSlot(), b = makeInputSlot(), ps = pads(c.seed, c.mode === 'demo' ? [] : [a, b]);
        const o = { mode: c.mode, difficulty: 'normal', seed: c.seed, ctrl0: a, feel: c.mode !== 'demo', cage };
        if (c.mode === '2p') o.ctrl1 = b;
        if (c.coop) o.ctrl0b = b;
        const m = createMatch(o);
        let n = 0, lastVx = 0, lastVy = 0;
        const h = play(m, {
          skip: true,
          each(mm) { drivePads(ps); lastVx = mm.ball.vx; lastVy = mm.ball.vy; },
          after(mm) {
            const bl = mm.ball;
            for (let k = 0; k < mm.ev.n; k++) {
              if (mm.ev.type[k] === EV.OUT) n++;
              if (cage && mm.ev.type[k] === EV.GOAL) goalEv++;
            }
            if (!cage) return;
            ticks++;
            if (mm.state === ST.DEAD || bl.out) dead++;
            // (not at a half's whistle: endHalf lets go of a carried ball, which sits in front of
            // the carrier and can be a step past the wall line until the next tick's collideWorld)
            if (mm.state !== ST.HALFTIME && mm.state !== ST.FULLTIME && bl.inGoal === 0 && bl.owner === null && (bl.x < wx0 - 1e-9 || bl.x > wx1 + 1e-9 || bl.y < wy0 - 1e-9 || bl.y > wy1 + 1e-9)) outside++;
            if (bl.owner === null && bl.z >= BOARD_H && ((bl.vx * lastVx < 0 && (bl.x <= FIELD.x0 + 1 || bl.x >= FIELD.x1 - 1)) || (bl.vy * lastVy < 0 && (bl.y <= FIELD.y0 || bl.y >= FIELD.y1)))) high++;
          },
        });
        if (cage) { outs += n; hs.push(h); goals += m.score[0] + m.score[1]; } else grassOut.push(n);
      }
    }
    const goOut = grassOut.reduce((x, y) => x + y, 0);
    need(outs === 0 && dead === 0 && outside === 0 && high >= 10 && hs[0] === hs[4] && hs[0] !== hs[1] && goals === goalEv && goals > 0 && goOut >= 10,
      `${cfg.length} whole cage matches (${ticks} ticks; 2P x2 + repeat, co-op, demo): EV.OUT ${outs}, DEAD ball ${dead}, beyond a wall ${outside}; ${high} high rebounds (z >= ${BOARD_H}) off the walls / the net above a goal; ${goals} goals = ${goalEv} GOAL events; the repeat identical (${hs[0] === hs[4]}); on grass the same pads put it out ${goOut} times`);
  }

  // -- 5 a shoot-out in the cage finishes (a high miss rebounds off the net: still a miss)
  {
    const m = createMatch({ mode: 'demo', difficulty: 'normal', seed: 77, pens: true, cage: true });
    startPens(m);
    let g = 0, pens = 0, outs = 0;
    while (!matchOver(m) && g++ < 60 * 600) {
      stepMatch(m);
      for (let i = 0; i < m.ev.n; i++) { if (m.ev.type[i] === EV.PEN) pens++; if (m.ev.type[i] === EV.OUT) outs++; }
    }
    need(m.pensDone && pens >= 6 && outs === 0, `a cage shoot-out finishes (${m.pensScore.join('-')} after ${pens} kicks, EV.OUT ${outs})`);
  }
  report('s', ok && nanSeen === 0, `cage: ${R.join('; ')}`);
}

// ---- (t) fouls, free kicks and penalties: the opt-in `fouls` (docs/specs/phase6-5-fouls.md) ------
// Left out, false or undefined: identical, and no foul in many matches. On: each kind of foul in a
// constructed scene (the FOUL chances forced so only that kind can be given, then put back): a slide
// that misses the ball into the carrier, a slide that wins the ball through him from behind, a
// standing challenge from behind; a slide from the front that wins the ball stays clean; one
// incident per slide; the stock chances from behind. A free kick (the clock held, the fouled side
// on the ball, the opponents 38 px off, never inside the D by the area). Penalties at both ends
// (the set piece, the clock held through it, a goal in the score / goal log / stats, a save that
// leaves the ball live), a human taker's aim and a human keeper's dive through the slots, a CPU
// taker, co-op and lock mode, humans removed mid-penalty, the half not ending before the kick.
// Whole matches (1P, 2P, co-op, the cage) finish, deterministic.
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(`${c ? '' : 'NOT '}${msg}`); if (!c) ok = false; };
  const F0 = { ...FOUL };
  const setFoul = (o) => Object.assign(FOUL, F0, o);
  const FORCE = { front: 1, side: 1, behind: 1, slowMul: 1, missMul: 1, wonMul: 1, standMul: 1, areaMul: 1 };
  const GKX = FIELD.x1 - KEEPER.lineMin, GKX0 = FIELD.x0 + KEEPER.lineMin;
  // a match with fouls on, past its kick-off
  const live = (o) => {
    const m = createMatch({ difficulty: 'normal', fouls: true, ...o });
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    return m;
  };
  // everyone but `keep` parked along the far touchline, still
  const park = (m, keep) => { let k = 0; for (const p of m.players) if (!keep.includes(p)) resetPlayer(p, FIELD.x0 + 30 + 40 * k++, FIELD.y1 - 6); };
  // team 0's no. 4 on the ball at (cx, cy) facing the goal he attacks, the ball at (bx, by), and team
  // 1's no. 3 at (sx, sy): sliding along (sdx, sdy), or standing (slide false)
  const scene = (m, cx, cy, bx, by, sx, sy, sdx, sdy, slide) => {
    const t0 = m.teams[0], t1 = m.teams[1], c = t0.players[3], s = t1.players[2];
    resetPlayer(c, cx, cy); c.fx = t0.side; c.fy = 0;
    resetBall(m.ball, bx, by); takeBall(m, c);
    resetPlayer(s, sx, sy);
    if (slide) {
      const l = Math.sqrt(sdx * sdx + sdy * sdy);
      s.state = PS.SLIDE; s.stateT = 0; s.stateDur = PLAYER.slideTime; s.sdx = sdx / l; s.sdy = sdy / l; s.fx = s.sdx; s.fy = s.sdy;
      s.slideV0 = PLAYER.slideV0; s.slideV1 = PLAYER.slideV1; s.slideHit = false; s.slideFoul = false;
    }
    park(m, [c, s]);
    return { c, s };
  };
  // steps up to n ticks while the ball is live; the events of each tick go to `on`
  const steps = (m, n, on, each) => {
    for (let i = 0; i < n && m.state === ST.PLAY; i++) {
      if (each) each(m);
      stepMatch(m);
      for (let k = 0; k < m.ev.n; k++) on(m.ev.type[k], m.ev.a[k]);
    }
  };
  const foulBy = (m, n, each) => { let a = -1; steps(m, n, (t, x) => { if (t === EV.FOUL && a < 0) a = x; }, each); return a; };
  const X = FIELD.cx + 20, Y = FIELD.cy - 24;

  try {
    // -- 1 left out / false / undefined: identical whole matches (demo, and 2P with scripted pads);
    //    off: no foul, no penalty, no m.fouls or m.pk, in 30 more matches
    {
      let same = 0, n = 0;
      for (const mode of ['demo', '2p']) {
        const hs = [];
        for (const extra of [{}, { fouls: false }, { fouls: undefined }]) {
          const a = makeInputSlot(), b = makeInputSlot(), ps = [{ s: 5101, hold: 0, slot: a }, { s: 5303, hold: 0, slot: b }];
          const m = createMatch({ mode, difficulty: 'normal', seed: 5501, ctrl0: a, ctrl1: b, ...extra });
          hs.push(play(m, { skip: true, each() { if (mode !== 'demo') drivePadsT(ps); } }));
          if (m.fouls !== null || m.pk !== null || m.fk !== null) hs.push(-1);
        }
        n++; if (hs.length === 3 && hs[0] === hs[1] && hs[1] === hs[2]) same++;
      }
      let fouls = 0, penState = 0;
      for (let i = 0; i < 30; i++) {
        const m = createMatch({ mode: i < 20 ? 'demo' : '1p', difficulty: i % 3 === 0 ? 'hard' : 'normal', seed: 5601 + i * 7919, ctrl0: makeInputSlot(),
          skills: i < 10 ? ['hard', 'hard'] : undefined });
        play(m, { skip: true, after(mm) { for (let k = 0; k < mm.ev.n; k++) if (mm.ev.type[k] === EV.FOUL) fouls++; if (mm.state === ST.PENALTY) penState++; } });
      }
      need(same === n && fouls === 0 && penState === 0, `fouls left out / false / undefined: identical (${same}/${n}: demo, 2P with pads; no m.fouls, no m.pk, no m.fk); off: no EV.FOUL (${fouls}) and no ST.PENALTY (${penState}) in 30 whole matches`);
    }

    // -- 2 a slide that misses the ball and takes the carrier (only kind 0 can be given)
    {
      setFoul({ ...FORCE, wonMul: 0, standMul: 0 });
      const m = live({ mode: '1p', seed: 5701, ctrl0: makeInputSlot() });
      const { c, s } = scene(m, X, Y, X + 3, Y, X - 11 * m.teams[0].side, Y, m.teams[0].side, 0, true);
      let steals = 0, ev = null;
      steps(m, 12, (t, a) => { if (t === EV.STEAL) steals++; if (t === EV.FOUL && ev === null) ev = { a, x: m.ev.x, y: m.ev.y }; });
      need(ev !== null && ev.a === s.gi && m.state === ST.DEAD && m.restart.kind === 1 && m.restart.team === 0 && !m.restart.keeper &&
        m.fouls[0] === 0 && m.fouls[1] === 1 && c.state === PS.STUN && m.ball.owner === null && m.ball.vx === 0 && m.ball.vy === 0 && !s.slideHit && steals === 0,
        `a slide from behind that misses the ball and reaches the carrier: EV.FOUL by the slider (gi ${ev && ev.a}), DEAD, a free kick to team 0, fouls ${Array.from(m.fouls).join('-')}, the carrier stunned, the ball dead where it was, no tackle`);
      // the free kick (docs/specs/prio-3-free-kicks.md): the set-up gap - the clock held, nobody
      // on the ball, no kick, shot or goal - until the whistle at FOUL.fkReady; then the fouled
      // side's taker on it behind the spot, facing the goal it attacks, no opponent within fkDist
      const t = m.time, rx = m.restart.x, ry = m.restart.y, sh = m.shots[0] + m.shots[1], sc = m.score[0] + m.score[1];
      let held = true, gapBad = 0, g = 0, whistle = -1;
      while (m.state === ST.DEAD && m.fk.phase !== 2 && g++ < 600) {
        stepMatch(m);
        if (m.time !== t) held = false;
        for (let k = 0; k < m.ev.n; k++) { const ty = m.ev.type[k]; if (ty === EV.KICK || ty === EV.GOAL) gapBad++; if (ty === EV.WHISTLE) whistle = m.stateT; }
        if (m.fk.phase !== 2 && m.ball.owner !== null) gapBad++;
      }
      const tk = m.ball.owner, side = m.teams[0].side;
      let near = 0;
      for (const q of m.teams[1].players) if (Math.sqrt((q.x - rx) * (q.x - rx) + (q.y - ry) * (q.y - ry)) < FOUL.fkDist - 1e-9) near++;
      need(held && gapBad === 0 && m.state === ST.DEAD && m.restart.kind === 1 && whistle >= FOUL.fkReady - 1e-9 && whistle < FOUL.fkReady + 2 * DT &&
        tk !== null && tk === m.fk.taker && tk.team.idx === 0 && !tk.keeper && tk.fx * side > 0.9 &&
        Math.abs(tk.x + tk.fx * PLAYER.dribbleDist - rx) < 1e-9 && Math.abs(tk.y + tk.fy * PLAYER.dribbleDist - ry) < 1e-9 &&
        m.ball.x === rx && m.ball.y === ry && near === 0 && m.shots[0] + m.shots[1] === sh && m.score[0] + m.score[1] === sc && m.teams[0].selected === tk.idx,
        `the free kick's set-up: the clock held at ${t.toFixed(2)}, no kick, shot, goal or owner for ${whistle.toFixed(2)} s; the whistle: team 0's no. ${tk && tk.idx + 1} (the human's now) on the ball behind the spot facing the goal it attacks, no opponent within ${FOUL.fkDist} px`);
      // the human taker cannot dribble: the stick at goal with SPRINT held for 1 s, then up: he
      // turns round the ball, neither he nor the ball moves off the spot, the kick is not taken
      const slot = m.teams[0].ctrl, px = tk.x, py = tk.y;
      let moved = 0, faceUp = false, owned = true;
      for (let i = 0; i < 90; i++) {
        slot.mx = i < 60 ? side : 0; slot.my = i < 60 ? 0 : -1; slot.sprint = true; slot.sprintPressed = i === 0;
        stepMatch(m);
        const bd = Math.hypot(m.ball.x - rx, m.ball.y - ry), td = Math.hypot(tk.x - rx, tk.y - ry);
        if (bd > 0.5 || Math.abs(td - PLAYER.dribbleDist) > 1e-6 || tk.vx !== 0 || tk.vy !== 0) moved++;
        if (m.ball.owner !== tk || m.state !== ST.DEAD) owned = false;
      }
      faceUp = tk.fy < -0.9;
      slot.mx = 0; slot.my = 0; slot.sprint = false; slot.sprintPressed = false;
      need(moved === 0 && owned && faceUp && Math.hypot(px - tk.x, py - tk.y) > 1 && m.time === t,
        `the human taker cannot dribble: 1 s of the stick at goal with SPRINT, then up: he turns round the ball (facing ${tk.fx.toFixed(2)},${tk.fy.toFixed(2)}), he and the ball stay on the spot (${moved} ticks off it), still a dead ball`);
      // ...and PASS plays it: live, a pass, the taker on record (m.fk.last), the clock running again
      slot.mx = 0; slot.my = 0;
      slot.passPressed = true; stepMatch(m); slot.passPressed = false;
      const kicked = m.state === ST.PLAY && m.ball.owner === null && m.ball.lastTouch === tk && m.fk.last === tk && m.restart.kind === 0 && m.fk.taker === null;
      stepMatch(m);
      need(kicked && m.time < t && m.shots[0] + m.shots[1] === sh,
        `PASS plays it: live (PLAY, restart kind 0), the ball off his foot, the taker on record as m.fk.last, the clock running (${m.time.toFixed(3)}), not a shot`);
    }

    // -- 3 a slide from behind that wins the ball through the carrier (only kind 1 can be given)
    {
      setFoul({ ...FORCE, missMul: 0, standMul: 0 });
      const m = live({ mode: '1p', seed: 5703, ctrl0: makeInputSlot() });
      const d = m.teams[0].side;
      const { s } = scene(m, X, Y, X + 3 * d, Y, X - 4 * d, Y - 6, 7 * d, 6, true);
      const a = foulBy(m, 12);
      need(a === s.gi && m.state === ST.DEAD && m.restart.kind === 1 && m.fouls[1] === 1,
        `a slide from behind that wins the ball through the carrier: a foul (by gi ${a}), a free kick`);
      // the same slide with kind 1 at chance 0: a tackle, and the slide's one incident is spent
      setFoul({ ...FORCE, missMul: 0, wonMul: 0, standMul: 0 });
      const m2 = live({ mode: '1p', seed: 5703, ctrl0: makeInputSlot() });
      const { s: s2 } = scene(m2, X, Y, X + 3 * d, Y, X - 4 * d, Y - 6, 7 * d, 6, true);
      let st = 0;
      steps(m2, 12, (t, x) => { if (t === EV.STEAL && x === 1) st++; });
      need(st === 1 && m2.fouls[1] === 0 && s2.slideFoul && s2.slideHit, `the same slide with that chance 0: a slide tackle (EV.STEAL ${st}), no foul, its one incident spent`);
    }

    // -- 4 a standing challenge from behind (only kind 2 can be given): the carrier has just turned,
    //    the ball still behind him
    {
      setFoul({ ...FORCE, missMul: 0, wonMul: 0 });
      const m = live({ mode: '1p', seed: 5705, ctrl0: makeInputSlot() });
      const d = m.teams[0].side;
      const { s } = scene(m, X, Y, X - 5 * d, Y, X - 6 * d, Y - 3, 0, 0, false);
      const a = foulBy(m, 12);
      need(a === s.gi && s.state === PS.NORMAL && m.state === ST.DEAD && m.restart.kind === 1 && m.fouls[1] === 1,
        `a standing challenge from behind: a foul by the standing player (gi ${a})`);
    }

    // -- 5 a slide from the front that wins the ball: clean whatever the chances; from behind with
    //    the behind chance 0 the slide reaches the carrier but plays on (its one incident spent)
    {
      setFoul(FORCE);
      const m = live({ mode: '1p', seed: 5707, ctrl0: makeInputSlot() });
      const d = m.teams[0].side;
      scene(m, X, Y, X + 3 * d, Y, X + 14 * d, Y, -d, 0, true);
      let st = 0, fl = 0;
      steps(m, 12, (t, x) => { if (t === EV.STEAL && x === 1) st++; if (t === EV.FOUL) fl++; });
      setFoul({ ...FORCE, behind: 0 });
      const m2 = live({ mode: '1p', seed: 5707, ctrl0: makeInputSlot() });
      const { s: s2 } = scene(m2, X, Y, X + 3 * d, Y, X - 11 * d, Y, d, 0, true);
      let fl2 = 0;
      steps(m2, 20, (t) => { if (t === EV.FOUL) fl2++; });
      need(st === 1 && fl === 0 && fl2 === 0 && s2.slideFoul, `from the front a slide that wins the ball is a clean tackle (EV.STEAL ${st}, fouls ${fl}); from behind at chance 0 no foul (${fl2}), the slide's incident spent`);
    }

    // -- 6 lenient: the stock chances, the slide of 2 from behind 150 times (seeds apart)
    {
      setFoul({});
      let given = 0;
      const N = 150;
      for (let i = 0; i < N; i++) {
        const m = live({ mode: '1p', seed: 5801 + i * 131, ctrl0: makeInputSlot() });
        const d = m.teams[0].side;
        scene(m, X, Y, X + 3 * d, Y, X - 11 * d, Y, d, 0, true);
        if (foulBy(m, 12) >= 0) given++;
      }
      need(given > N * 0.45 && given < N * 0.85, `stock chances: a full-speed slide into the carrier's back is a foul ${given}/${N} times (FOUL.behind ${FOUL.behind})`);
    }

    // -- 7 a foul just outside the D: the free kick FOUL.kickGap outside it, the taker outside the D,
    //    no wall (it would stand on the keeper); a foul 40 px outside it: a wall on the line to goal
    for (const off of [2, 40]) {
      setFoul({ ...FORCE, wonMul: 0, standMul: 0 });
      const m = live({ mode: '1p', seed: 5709, ctrl0: makeInputSlot() });
      const d = m.teams[0].side, gx = oppGoalX(m.teams[0]), cx = gx - d * (AREA_R + off);
      scene(m, cx, FIELD.cy, cx + 3 * d, FIELD.cy, cx - 11 * d, FIELD.cy, d, 0, true);
      const a = foulBy(m, 12);
      const rx = m.restart.x, ry = m.restart.y, rd = Math.sqrt((rx - gx) * (rx - gx) + (ry - FIELD.cy) * (ry - FIELD.cy));
      // everyone where the game left him, the defenders gathered round the spot first (so the
      // set-up has to move them out), then the set-up and 1.5 s of the takeable kick
      for (let i = 1; i < 5; i++) { const q = m.teams[1].players[i]; resetPlayer(q, rx + (i - 2.5) * 8, ry + 12); }
      let g = 0, inside = 0;
      while (m.state === ST.DEAD && g++ < Math.round((FOUL.fkReady + 1.5) / DT)) {
        stepMatch(m);
        if (m.fk.phase === 2) for (const q of m.teams[1].players) if (Math.hypot(q.x - rx, q.y - ry) < FOUL.fkDist - 1e-9) inside++;
      }
      const tk = m.ball.owner;
      // the wall: FOUL.fkWallN of them side by side fkDist from the ball on its line to the goal
      const ux = (gx - rx) / rd, uy = (FIELD.cy - ry) / rd, wx = rx + ux * FOUL.fkDist, wy = ry + uy * FOUL.fkDist;
      let wall = 0;
      for (const q of m.teams[1].players) if (!q.keeper && Math.hypot(q.x - wx, q.y - wy) < PLAYER.radius + 1.5) wall++;
      const k = m.teams[1].players[0], wantWall = rd >= FOUL.fkDist + FOUL.fkWallRoom && rd < FOUL.fkWallFrom ? FOUL.fkWallN : 0;
      need(a >= 0 && m.state === ST.DEAD && m.restart.kind === 1 && rd >= AREA_R + FOUL.kickGap - 1e-9 && tk !== null && tk.team.idx === 0 &&
        !inOwnArea(m.teams[1], tk) && inside === 0 && wall === wantWall && (off === 2 ? wall === 0 : wall > 0) && Math.abs(m.fk.tx[k.gi] - (gx - d * KEEPER.lineMin)) < 1e-9,
        `a foul ${off} px outside the D: a free kick ${rd.toFixed(1)} px from the goal (>= ${AREA_R + FOUL.kickGap}), the taker outside the D; the defenders (gathered on the spot) walked out: none within ${FOUL.fkDist} px from the whistle on (${inside} player-ticks), a wall of ${wall} on the line to goal, the keeper sent to his line`);
    }
    setFoul({});

    // -- 8 penalties at both ends, the set piece, the clock held, a goal / a save
    // ti 0: team 1 fouls in its area (the right-hand goal in the first half), the human (team 0)
    // takes it, aiming with the slot; ti 1: team 0 fouls in its own area (the left-hand goal), the
    // CPU takes it and the human keeps goal (a dive with the slot).
    const outcomes = { goal: 0, save: 0, miss: 0 };
    let setBad = 0, clockBad = 0, goalBad = 0, saveBad = 0, aimBad = 0, diveBad = 0, cpuBad = 0, backBad = 0, runs = 0;
    const ends = new Set();
    for (let i = 0; i < 24; i++) {
      const ti = i & 1, slot = makeInputSlot();
      const m = live({ mode: '1p', seed: 6001 + i * 389, ctrl0: slot });
      stageFoul(m, true, ti);
      if (foulBy(m, 12) < 0 || m.restart.kind !== 2) { setBad++; continue; }
      runs++;
      const kick = m.teams[ti], keep = m.teams[1 - ti], t = m.time, sh = m.shots[ti], sc = m.score[ti];
      let g = 0;
      while (m.state === ST.DEAD && g++ < 200) { stepMatch(m); if (m.time !== t) clockBad++; }
      const pk = m.pk, end = keep.side > 0 ? -1 : 1, gx = end > 0 ? FIELD.x1 : FIELD.x0;
      ends.add(end);
      // the set piece as placed
      let bad = m.state !== ST.PENALTY || pk.end !== end || pk.kt !== ti || pk.keeper !== keep.players[0] || m.ball.x !== gx - end * PEN.spotDist || m.ball.y !== FIELD.cy ||
        pk.keeper.x !== (end > 0 ? GKX : GKX0) || pk.humanT !== (ti === 0) || pk.humanK !== (ti === 1);
      if (ti === 0 && pk.taker !== kick.players[kick.selected]) bad = true;
      for (const p of m.players) {
        if (p === pk.taker || p === pk.keeper) continue;
        const dx = p.x - gx, dy = p.y - FIELD.cy;
        if (dx * dx + dy * dy < AREA_R * AREA_R || (p.x - m.ball.x) * end > 0) bad = true;
      }
      if (bad) setBad++;
      // the kick: the human aims up and strikes; or the human keeper dives down once the CPU has started
      const taker = pk.taker, tkGi = taker.gi;
      let aimT = 0, struck = false, dived = false, pStart = m.tick;
      while (m.state === ST.PENALTY && m.tick - pStart < 60 * 12) {
        if (pk.phase === PK.AIM) {
          if (ti === 0) { aimT++; slot.my = -1; slot.shoot = aimT > 30 && aimT < 56; }
          else { slot.my = 1; slot.passPressed = pk.started && !dived; }
        }
        stepMatch(m);
        if (m.time !== t) clockBad++;
        if (ti === 1 && pk.keeper.state === PS.DIVE) dived = true;
      }
      struck = m.state === ST.PLAY && pk.flight;
      if (!struck || m.shots[ti] !== sh + 1 || row(m, tkGi, PSTAT.SHOTS) < 1) setBad++;
      if (ti === 0 && !(pk.aimY < -0.9 && m.ball.vy < 0 && m.ball.vx * end > 0)) aimBad++;
      if (ti === 1 && (pk.humanT || m.tick - pStart > 60 * (PEN.setupTime + PEN.cpuRunMax) + 3)) cpuBad++;
      // the flight (live play: the clock runs again, the half cannot end until it is over)
      let goal = false, save = false, saveLive = false;
      g = 0;
      while (pk.flight && g++ < 60 * 4) {
        if (ti === 1) { slot.my = 1; slot.passPressed = !dived; }
        stepMatch(m);
        if (ti === 1 && pk.keeper.state === PS.DIVE) dived = true;
        for (let k = 0; k < m.ev.n; k++) {
          if (m.ev.type[k] === EV.GOAL) goal = true;
          if (m.ev.type[k] === EV.SAVE && m.ball.lastTouch === pk.keeper) save = true;
        }
      }
      slot.my = 0; slot.passPressed = false; slot.shoot = false;
      if (ti === 1 && (!dived || pk.keeper.sdy !== 1)) diveBad++;
      if (goal) {
        outcomes.goal++;
        const gl = m.glog, k = gl.n - 1;
        if (!(m.state === ST.GOAL && m.score[ti] === sc + 1 && gl.team[k] === ti && gl.scorer[k] === tkGi && gl.assist[k] === -1 && gl.og[k] === 0 && row(m, tkGi, PSTAT.GOALS) >= 1)) goalBad++;
      } else if (save) {
        outcomes.save++;
        // live: the keeper holds it or it is loose in play
        if (m.state === ST.PLAY) saveLive = true;
        if (!saveLive || m.saves[1 - ti] < 1) saveBad++;
      } else outcomes.miss++;
      // after the flight: a human who kept goal is back on an outfield player
      if (ti === 1 && m.state === ST.PLAY && m.teams[0].selected === 0) backBad++;
      if (!finite(m)) nanSeen++;
    }
    need(runs >= 20 && setBad === 0 && ends.has(1) && ends.has(-1),
      `${runs} penalties at both ends (right ${ends.has(1)}, left ${ends.has(-1)}): the set piece after FOUL.delay (ball on the spot, the keeper on his line, the other seven outside the D and behind the ball), struck into ST.PLAY (a shot counted)`);
    need(clockBad === 0, `the clock held from the foul through the dead ball and the set piece to the kick (${clockBad} ticks moved)`);
    need(outcomes.goal > 0 && outcomes.save > 0 && goalBad === 0 && saveBad === 0,
      `${outcomes.goal} goals (the score, the goal log with the taker and no assist, his GOALS), ${outcomes.save} saves leaving the ball live, ${outcomes.miss} misses`);
    need(aimBad === 0 && diveBad === 0 && cpuBad === 0 && backBad === 0,
      `the human taker aims up through the slot and strikes (the ball goes up, at the right goal); the human keeper dives down through the slot; the CPU taker strikes within ${PEN.setupTime + PEN.cpuRunMax} s; the human keeper back on an outfield player after the kick`);

    // -- 9 co-op (P1 takes and keeps) and lock mode (the locked player takes, the CPU keeps)
    {
      const a = makeInputSlot(), b = makeInputSlot();
      const m = live({ mode: '1p', seed: 6201, ctrl0: a, ctrl0b: b, feel: true });
      stageFoul(m, true, 0); foulBy(m, 12);
      let g = 0; while (m.state === ST.DEAD && g++ < 200) stepMatch(m);
      const c1 = m.state === ST.PENALTY && m.pk.humanT && m.pk.slotT === a && m.pk.taker === m.teams[0].players[m.teams[0].selected] && m.pk.whoT === 0;
      const m2 = live({ mode: '1p', seed: 6203, ctrl0: a, ctrl0b: b, feel: true });
      stageFoul(m2, true, 1); foulBy(m2, 12);
      g = 0; while (m2.state === ST.DEAD && g++ < 200) stepMatch(m2);
      const c2 = m2.state === ST.PENALTY && m2.pk.humanK && m2.pk.slotK === a && m2.teams[0].selected === 0 && m2.teams[0].h2.selected !== 0;
      const ls = makeInputSlot();
      const m3 = lockMatch(6205, 0, 1, ls, { fouls: true });
      g = 0; while (m3.state !== ST.PLAY && g++ < 600) stepMatch(m3);
      stageFoul(m3, true, 0); foulBy(m3, 12);
      g = 0; while (m3.state === ST.DEAD && g++ < 200) stepMatch(m3);
      const c3 = m3.state === ST.PENALTY && m3.pk.humanT && m3.pk.taker === m3.teams[0].players[1];
      const m4 = lockMatch(6207, 0, 1, ls, { fouls: true });
      g = 0; while (m4.state !== ST.PLAY && g++ < 600) stepMatch(m4);
      stageFoul(m4, true, 1); foulBy(m4, 12);
      g = 0; while (m4.state === ST.DEAD && g++ < 200) stepMatch(m4);
      const c4 = m4.state === ST.PENALTY && !m4.pk.humanK && m4.pk.humanT === false;
      need(c1 && c2 && c3 && c4, `co-op: P1's player takes it with P1's slot (${c1}), P1 keeps goal, P2 stays outfield (${c2}); lock mode: the locked player takes it (${c3}), the CPU keeps goal against one (${c4})`);
    }

    // -- 10 humans removed mid-penalty (the career / cup simulating the rest): the CPU's plan
    {
      let bad = 0;
      for (const ti of [0, 1]) {
        const slot = makeInputSlot();
        const m = live({ mode: '1p', seed: 6301 + ti, ctrl0: slot });
        stageFoul(m, true, ti); foulBy(m, 12);
        let g = 0; while (m.state === ST.DEAD && g++ < 200) stepMatch(m);
        g = 0; while (m.state === ST.PENALTY && m.pk.phase !== PK.AIM && g++ < 200) stepMatch(m);
        for (let k = 0; k < 20; k++) stepMatch(m);
        m.teams[0].ctrl = null; m.teams[0].lock = -1;
        const t0 = m.tick;
        g = 0; while (m.state === ST.PENALTY && g++ < 60 * 20) stepMatch(m);
        if (!(m.state === ST.PLAY && !m.pk.humanT && !m.pk.humanK && m.pk.duty === null && m.tick - t0 <= 60 * PEN.cpuRunMax + 2)) bad++;
        g = 0; while (m.state !== ST.FULLTIME && g++ < 60 * 900) { if (m.state === ST.HALFTIME) m.skip = true; stepMatch(m); }
        if (m.state !== ST.FULLTIME) bad++;
      }
      need(bad === 0, `a human taker / keeper removed in the aim: the CPU strikes within ${PEN.cpuRunMax} s, nothing waits for him, the match runs to full time`);
    }

    // -- 11 the half cannot end between the foul and the kick (the clock nearly out at the foul)
    {
      let bad = 0, n = 0;
      for (let i = 0; i < 4; i++) {
        const m = live({ mode: '1p', seed: 6401 + i * 17, ctrl0: makeInputSlot() });
        m.time = 3 * DT + 0.004;
        stageFoul(m, true, i & 1);
        if (foulBy(m, 3) < 0) { bad++; continue; }
        n++;
        let half = -1, kickAt = -1, g = 0;
        while (m.state !== ST.HALFTIME && g++ < 60 * 30) {
          const was = m.state;
          stepMatch(m);
          if (was === ST.PENALTY && m.state === ST.PLAY) kickAt = m.tick;
          for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.HALF) half = m.tick;
        }
        if (!(kickAt > 0 && half > kickAt && m.state === ST.HALFTIME)) bad++;
      }
      need(bad === 0 && n === 4, `the clock nearly out at a foul in the area: the penalty is taken, the half ends after it (${n} cases)`);
    }

    // -- 12 whole matches with fouls on and scripted pads (1P, 2P, co-op, the cage): they finish,
    //    every EV.FOUL counted in m.fouls, no NaN; the same seed twice is identical
    {
      const cfg = [['1p', {}], ['2p', {}], ['1p', { coop: true }], ['2p', { cage: true }], ['1p', {}], ['demo', { skills: ['hard', 'hard'] }]];
      const hs = [];
      let fouls = 0, counted = 0, pens = 0, outs = 0, cageFouls = 0, frees = 0;
      for (const [k, [mode, x]] of cfg.entries()) {
        const a = makeInputSlot(), b = makeInputSlot(), ps = [{ s: 6501, hold: 0, slot: a }, { s: 6703, hold: 0, slot: b }];
        const o = { mode, difficulty: 'normal', seed: 6801 + (k === 4 ? 0 : k) * 97, ctrl0: a, ctrl1: b, fouls: true, feel: mode !== 'demo' };
        if (x.coop) o.ctrl0b = b;
        if (x.cage) o.cage = true;
        if (x.skills) o.skills = x.skills;
        const m = createMatch(o);
        let f = 0, last = m.state;
        hs.push(play(m, {
          skip: true,
          each() { if (mode !== 'demo') drivePadsT(mode === '2p' || x.coop ? ps : ps.slice(0, 1)); },
          after(mm) {
            for (let j = 0; j < mm.ev.n; j++) {
              if (mm.ev.type[j] === EV.FOUL) { f++; if (mm.restart.kind === 2) pens++; else frees++; if (x.cage) cageFouls++; }
              if (mm.ev.type[j] === EV.OUT && x.cage) outs++;
            }
            last = mm.state;
          },
        }));
        fouls += f; counted += m.fouls[0] + m.fouls[1];
      }
      need(fouls > 0 && fouls === counted && hs[0] === hs[4] && hs[0] !== hs[1] && outs === 0,
        `${cfg.length} whole matches with fouls on (1P, 2P, co-op, the cage, 1P again, a hard demo): ${fouls} fouls = m.fouls ${counted} (${frees} free kicks, ${pens} penalties; ${cageFouls} in the cage, nothing out there); the repeat identical (${hs[0] === hs[4]})`);
    }

    // -- 13 the cage: a free kick as on grass (the stock chances, staged slides until one is given)
    {
      const m = live({ mode: '1p', seed: 6901, ctrl0: makeInputSlot(), cage: true });
      let tries = 0, a = -1;
      while (a < 0 && tries++ < 30) {
        let g = 0; while (m.state !== ST.PLAY && g++ < 900) stepMatch(m);
        stageFoul(m, false, 0);
        a = foulBy(m, 12);
      }
      const kind = m.restart.kind, rx = m.restart.x, ry = m.restart.y;
      let g = 0, tk = null; while (m.state === ST.DEAD && g++ < 900) { stepMatch(m); if (m.fk.phase === 2) tk = m.ball.owner; }
      need(a >= 0 && kind === 1 && m.state === ST.PLAY && tk !== null && tk.team.idx === 0 && m.ball.lastTouch === tk && m.fk.last === tk &&
        Math.abs(g * DT - FOUL.fkReady - FOUL.fkHumanMax) < 2 * DT,
        `in the cage a foul gives a free kick as on grass (after ${tries} staged slide${tries > 1 ? 's' : ''}); its idle human taker's kick is played for him after ${(g * DT).toFixed(2)} s`);
    }

    // -- 14 free kicks in whole matches (docs/specs/prio-3-free-kicks.md): CPU v CPU (hard, the most
    //    fouls), 1P, 2P and co-op with scripted pads. Every free kick: no kick, shot or goal and nobody
    //    on the ball before the whistle, never taken before FOUL.fkReady, every opponent at least
    //    fkDist from the ball from the whistle to the kick; a CPU taker always passes to a team-mate;
    //    the taker never has the ball again before someone else has touched it
    {
      const cfg = [['demo', {}], ['demo', {}], ['demo', {}], ['demo', {}], ['1p', {}], ['1p', {}], ['1p', {}], ['2p', {}], ['2p', {}], ['2p', {}],
        ['1p', { coop: true }], ['1p', { coop: true }], ['2p', {}], ['1p', {}],
        ['2p', {}], ['1p', { coop: true }], ['2p', {}], ['1p', {}]];   // (the last six: enough human kicks after prio 5's keeper reshuffled the seeds)
      let n = 0, cpuN = 0, cpuPass = 0, humanN = 0, humanShot = 0, early = 0, gapBad = 0, inside = 0, retouch = 0, minGap = 1e9;
      for (const [k, [mode, x]] of cfg.entries()) {
        const a = makeInputSlot(), b = makeInputSlot(), ps = [{ s: 7101 + k, hold: 0, slot: a }, { s: 7303 + k, hold: 0, slot: b }];
        const o = { mode, difficulty: 'hard', seed: 7501 + k * 131, ctrl0: a, ctrl1: b, fouls: true, feel: mode !== 'demo' };
        if (mode === 'demo') o.skills = ['hard', 'hard'];
        if (x.coop) o.ctrl0b = b;
        const m = createMatch(o);
        let foulAt = -1, kind = 0, last = m.state, shots = 0, cpu = false;
        play(m, {
          skip: true,
          each(mm) {
            if (mode !== 'demo') drivePadsT(mode === '2p' || x.coop ? ps : ps.slice(0, 1));
            kind = mm.restart.kind; last = mm.state; shots = mm.shots[0] + mm.shots[1];
            const f = mm.fk;
            cpu = f.phase === 2 && f.taker !== null && f.taker.team.ctrl === null;
          },
          after(mm) {
            const f = mm.fk, r = mm.restart;
            for (let j = 0; j < mm.ev.n; j++) if (mm.ev.type[j] === EV.FOUL && r.kind === 1) foulAt = mm.tick;
            if (mm.state === ST.DEAD && r.kind === 1) {
              for (let j = 0; j < mm.ev.n; j++) { const t = mm.ev.type[j]; if (t === EV.KICK || t === EV.GOAL) gapBad++; }
              if (mm.shots[0] + mm.shots[1] !== shots || (f.phase !== 2 && mm.ball.owner !== null)) gapBad++;
              if (f.phase === 2) for (const q of mm.teams[1 - r.team].players) if (Math.hypot(q.x - r.x, q.y - r.y) < FOUL.fkDist - 1e-9) inside++;
            }
            if (last === ST.DEAD && kind === 1 && mm.state === ST.PLAY) {
              n++;
              const gap = (mm.tick - foulAt) * DT;
              if (gap < minGap) minGap = gap;
              if (gap < FOUL.fkReady - 1e-9) early++;
              const tk = f.last, shot = mm.shots[0] + mm.shots[1] > shots;
              if (cpu) { cpuN++; if (!shot && mm.passTarget !== null && mm.passTarget.team === tk.team && mm.passTarget !== tk) cpuPass++; }
              else { humanN++; if (shot) humanShot++; }
            }
            if (f.last !== null && mm.ball.owner === f.last) retouch++;
          },
        });
      }
      need(n > 20 && cpuN > 10 && cpuPass === cpuN && humanN > 3 && early === 0 && gapBad === 0 && inside === 0 && retouch === 0,
        `${n} free kicks in ${cfg.length} whole matches (CPU v CPU, 1P, 2P, co-op): none taken before the whistle (the earliest ${minGap.toFixed(2)} s after the foul), no kick, shot, goal or owner in a set-up (${gapBad}), no opponent within ${FOUL.fkDist} px of the ball before the kick (${inside} player-ticks); the CPU took ${cpuN} and passed every one to a team-mate (${cpuPass}); the pads took ${humanN} (${humanShot} straight shots); no taker on the ball again before another touch (${retouch} ticks)`);
    }

    // -- 15 the taker cannot touch it again until someone else has: his pass comes straight back to
    //    his feet (a rebound: he was the last to touch it) and he cannot take it; once a team-mate has
    //    had it, he can again. And a human's direct shot (SHOOT held, released) is a shot.
    {
      setFoul({ ...FORCE, wonMul: 0, standMul: 0 });
      const m = live({ mode: '1p', seed: 5711, ctrl0: makeInputSlot() });
      const side = m.teams[0].side;
      scene(m, X, Y, X + 3 * side, Y, X - 11 * side, Y, side, 0, true);
      foulBy(m, 12);
      let g = 0; while (m.state === ST.DEAD && m.fk.phase !== 2 && g++ < 600) stepMatch(m);
      const slot = m.teams[0].ctrl, tk = m.ball.owner;
      slot.passPressed = true; stepMatch(m); slot.passPressed = false;
      // the rebound: the ball dead at his feet, still his last touch, his kick cooldown over
      for (const q of m.players) if (q !== tk) resetPlayer(q, q.team.idx === 0 ? FIELD.x0 + 20 + q.idx * 8 : FIELD.x1 - 20 - q.idx * 8, FIELD.y1 - 4);
      const b = m.ball;
      b.x = tk.x + tk.fx * 3; b.y = tk.y + tk.fy * 3; b.z = 0; b.vx = 0; b.vy = 0; b.vz = 0; tk.kickCd = 0;
      let owned = 0;
      for (let i = 0; i < 30; i++) { b.x = tk.x + tk.fx * 3; b.y = tk.y + tk.fy * 3; b.vx = 0; b.vy = 0; stepMatch(m); if (b.owner === tk) owned++; }
      const blocked = owned === 0 && m.fk.last === tk && m.state === ST.PLAY;
      // a team-mate takes it, then plays it back to him: he takes it now
      const mate = m.teams[0].players.find((q) => q !== tk && !q.keeper);
      resetPlayer(mate, b.x + 3, b.y); b.vx = 0; b.vy = 0;
      g = 0; while (b.owner !== mate && g++ < 30) stepMatch(m);
      const cleared = b.owner === mate && m.fk.last === null;
      resetPlayer(tk, b.x + 4, b.y); resetPlayer(mate, b.x, b.y + 40); b.owner = null; b.lastTouch = mate;
      g = 0; while (b.owner !== tk && g++ < 30) { b.x = tk.x - 3; b.y = tk.y; b.vx = 0; b.vy = 0; stepMatch(m); }
      need(blocked && cleared && b.owner === tk,
        `the taker's pass back at his feet: he cannot take it (owned ${owned} of 30 ticks, m.fk.last still him); a team-mate takes it (m.fk.last cleared ${cleared}), then the taker can (${b.owner === tk})`);
      // a direct shot: a new free kick, the human holds SHOOT for 0.5 s and lets go
      const m2 = live({ mode: '1p', seed: 5713, ctrl0: makeInputSlot() });
      scene(m2, X, Y, X + 3 * side, Y, X - 11 * side, Y, m2.teams[0].side, 0, true);
      foulBy(m2, 12);
      g = 0; while (m2.state === ST.DEAD && m2.fk.phase !== 2 && g++ < 600) stepMatch(m2);
      const s2 = m2.teams[0].ctrl, sh0 = m2.shots[0];
      let charged = 0;
      for (let i = 0; i < 30; i++) { s2.shoot = true; s2.shootPressed = i === 0; stepMatch(m2); charged = m2.ball.owner !== null ? m2.ball.owner.charge : charged; }
      const still = m2.state === ST.DEAD && m2.ball.owner !== null;
      s2.shoot = false; s2.shootPressed = false; stepMatch(m2);
      need(still && charged > 0.3 && m2.shots[0] === sh0 + 1 && m2.state === ST.PLAY && m2.shotBy !== null,
        `a human's direct free kick: SHOOT held 0.5 s charges it (${charged.toFixed(2)}) with the ball still dead, released it is a shot on goal (shots ${sh0} -> ${m2.shots[0]}), play live`);
      setFoul({});
    }
  } finally {
    setFoul({});
  }
  report('t', ok && nanSeen === 0, `fouls: ${R.join('; ')}`);
}

// ---- (u) fatigue and in-match tactics: the opt-in `stamina` and `tactics` (docs/specs/phase6-6a-fatigue-tactics.md) ----
// Neutral when off; tire()'s rates, the floor, keepers, half time, only while the clock runs; the
// AI's predicted speed is a tired player's real speed; the starting profiles equal today's (club,
// career and plain sides); setTactic only repoints team.skill; the AI[...] objects are never
// written; the CPU's late changes; career's walk-out keeps the tactics; determinism.
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(msg); if (!c) ok = false; };
  const same = (a, b) => PROFILE_KEYS.every((k) => a[k] === b[k]) && Object.keys(a).join() === PROFILE_KEYS.join() && Object.keys(b).join() === PROFILE_KEYS.join();
  const plainSets = (a, b) => [tacticProfiles(AI[a]), tacticProfiles(AI[b])];

  // -- 1 off means identical: no option = stamina false = no tactics; p.sta stays exactly 1
  {
    let n = 0, eq = 0, ones = true;
    for (const seed of [8101, 8102]) {
      for (const mode of ['1p', 'demo']) {
        const mk = (x) => createMatch(Object.assign({ mode, difficulty: 'normal', seed, ctrl0: makeInputSlot() }, x));
        const a = mk({}), b = mk({ stamina: false, tactics: undefined });
        const ha = play(a, { skip: true }), hb = play(b, { skip: true });
        n++; if (ha === hb) eq++;
        for (const p of a.players) if (p.sta !== 1) ones = false;
      }
    }
    const m = createMatch({ mode: '1p', seed: 1 });
    need(eq === n && ones && m.stamina === false && m.tactics === null && m.players.every((p) => p.sta === 1),
      `off: ${eq}/${n} matches identical with stamina false; p.sta exactly 1 throughout; m.stamina false, m.tactics null by default`);
  }

  // -- 2 tire(): the rates, the floor, keepers (a player's state set by hand, one call a tick)
  {
    const m = createMatch({ mode: 'demo', seed: 3, stamina: true });
    const p = m.teams[0].players[3], k = m.teams[0].players[0];
    const tick = (pl, vx, sprint, n) => { pl.vx = vx; pl.vy = 0; pl.cmd.sprint = sprint; for (let i = 0; i < n; i++) tire(pl); };
    p.sta = 1; tick(p, 82, true, 600);
    const sprint10 = 1 - p.sta;                                  // 10 s sprinting
    p.sta = 1; tick(p, 60, false, 600);
    const run10 = 1 - p.sta;                                     // 10 s running
    p.sta = 1; tick(p, 30, true, 600);
    const slowSprint = p.sta;                                    // sprint held, slower than runFrom: walking
    p.sta = 0.9; tick(p, 0, false, 600);
    const rest10 = p.sta - 0.9;                                  // 10 s standing
    p.sta = 1; tick(p, 82, true, 60 * 200);
    const floor = p.sta;
    p.sta = 0.99; tick(p, 0, false, 60 * 60);
    const top = p.sta;
    k.sta = 1; tick(k, 82, true, 600);
    const keeper10 = 1 - k.sta;
    p.sta = 1; p.state = PS.SLIDE; tick(p, 0, false, 60); p.state = PS.NORMAL;
    const slide1 = 1 - p.sta;
    const near = (a, b) => Math.abs(a - b) < 1e-9;
    need(near(sprint10, 600 * DT * STAMINA.sprint) && near(run10, 600 * DT * STAMINA.run) && slowSprint === 1 && near(rest10, 600 * DT * STAMINA.rest) &&
      floor === STAMINA.floor && top === 1 && near(keeper10, 600 * DT * STAMINA.sprint * STAMINA.keeper) && near(slide1, 60 * DT * STAMINA.sprint) &&
      STAMINA.sprint > STAMINA.run && STAMINA.run > 0 && STAMINA.rest > 0,
      `tire(): 10 s sprinting -${sprint10.toFixed(4)}, running -${run10.toFixed(4)}, standing +${rest10.toFixed(4)}, sprint held below ${STAMINA.runFrom} px/s ${slowSprint}, ` +
      `a keeper sprinting -${keeper10.toFixed(4)} (x${STAMINA.keeper}), 1 s sliding -${slide1.toFixed(4)}; floor ${floor}, never above ${top}`);
  }

  // -- 3 in a match: changes only on PLAY ticks, each one tire()'s; half time gives STAMINA.half back
  {
    const m = createMatch({ mode: 'demo', seed: 8121, stamina: true });
    const before = new Float64Array(10);
    let frozen = 0, frozenBad = 0, halfOk = 0, halfN = 0, live = 0, agree = 0, g = 0;
    while (m.state !== ST.FULLTIME && g++ < 60 * 900) {
      for (let i = 0; i < 10; i++) before[i] = m.players[i].sta;
      const st = m.state;
      stepMatch(m);
      if (st === ST.HALFTIME && m.state !== ST.HALFTIME) {
        for (let i = 0; i < 10; i++) { halfN++; if (Math.abs(m.players[i].sta - (before[i] + (1 - before[i]) * STAMINA.half)) < 1e-12) halfOk++; }
      } else if (st !== ST.PLAY) {
        for (let i = 0; i < 10; i++) { frozen++; if (m.players[i].sta !== before[i]) frozenBad++; }
      } else {
        // replay tire() on a copy of the player as he was after his update (velocity, state, sprint)
        for (let i = 0; i < 10; i++) {
          const p = m.players[i];
          const c = { vx: p.vx, vy: p.vy, state: p.state, keeper: p.keeper, sta: before[i], cmd: { sprint: p.cmd.sprint } };
          tire(c);
          live++; if (c.sta === p.sta) agree++;
        }
      }
      if (m.state === ST.HALFTIME) m.skip = true;
    }
    // (possession after tire() can stun a carrier or end a keeper's dive: a handful of ticks differ)
    need(frozenBad === 0 && halfN === 10 && halfOk === 10 && agree > live * 0.995,
      `a CPU match: stamina unchanged on ${frozen} stopped player-ticks; half time gives back ${STAMINA.half} of the missing part (${halfOk}/10); ` +
      `${agree}/${live} live player-ticks exactly tire()'s; end ${m.players.map((p) => p.sta.toFixed(3)).join(' ')}`);
  }

  // -- 4 the AI's predicted speed is a tired player's real speed: tired players (p.sta 0.85 set by
  //    hand; no drain without the option), each chaser's intercept (p.ai.it on interceptTime's grid,
  //    from the perceived ball at think time and his position then, p.px / py) brackets the speed it
  //    assumed; the real sprint speed (updatePlayer) must lie in every bracket.
  {
    const TIRED = 0.85, out = [0, 0];
    const real = (sta) => {
      const m = createMatch({ mode: 'demo', seed: 5 });
      const p = m.teams[0].players[3];
      p.sta = sta; p.x = FIELD.x0 + 20; p.y = FIELD.cy; p.vx = 0; p.vy = 0;
      for (let i = 0; i < 40; i++) { p.cmd.mx = 1; p.cmd.my = 0; p.cmd.sprint = true; updatePlayer(m, p, DT); }
      return p.vx / (m.teams[0].skill.speed * p.spd * m.speed);    // per unit of skill.speed x spd x m.speed
    };
    const vT = real(TIRED), vF = real(1);
    let checked = 0, inside = 0, freshOut = 0, g = 0;
    const m = createMatch({ mode: 'demo', seed: 8131 });
    for (const p of m.players) p.sta = TIRED;
    while (checked < 300 && m.state !== ST.FULLTIME && g++ < 30000) {
      const loose = m.ball.owner === null, shot = m.ball.shotId;
      stepMatch(m);
      if (m.state === ST.HALFTIME) m.skip = true;
      if (!loose || m.ball.owner !== null || m.ball.shotId !== shot || m.state !== ST.PLAY) continue;
      for (const team of m.teams) {
        const pc = team.perc, sk = team.skill.speed * m.speed;
        for (let i = 1; i < 5; i++) {
          const p = team.players[i], it = p.ai.it;
          if (p === team.cover || !(it > 0 && it < 2.1)) continue;
          const k = Math.round((it - 0.03) / 0.14);
          if (Math.abs(0.03 + k * 0.14 - it) > 1e-9) continue;
          let lo = 0, hi = 1e9;
          for (let j = 0; j <= k; j++) {
            const t = 0.03 + j * 0.14;
            rollPrediction(m, pc, t, out);
            const d = Math.hypot(out[0] - p.px, out[1] - p.py) - PLAYER.controlR;
            if (j === k) lo = d / t; else hi = Math.min(hi, d / t);
          }
          const v = vT * sk * p.spd, f = vF * sk * p.spd;
          checked++;
          if (v >= lo - 1e-6 && v < hi + 1e-6) inside++;
          if (!(f >= lo - 1e-6 && f < hi + 1e-6)) freshOut++;
        }
      }
    }
    const src = readFileSync(resolve(ROOT, 'src/sim/ai.js'), 'utf8');
    const copies = (src.match(/p\.spd \* p\.sta \* S\[WSPD\]/g) || []).length, bare = (src.match(/p\.spd \* S\[WSPD\]/g) || []).length;
    need(Math.abs(vT / vF - TIRED) < 1e-9 && checked >= 150 && inside === checked && freshOut > checked * 0.3 && copies === 4 && bare === 0,
      `tired players (p.sta ${TIRED}): real sprint speed x${(vT / vF).toFixed(3)}; the AI's assumed speed brackets it in ${inside}/${checked} chaser intercepts ` +
      `(a fresh player's speed falls outside ${freshOut}); ai.js has p.sta in all ${copies} speed products (keeper claim, RUSH KEEPER, receive run, chaser), none without`);
  }

  // -- 5 the starting profiles equal today's, field for field: club matches (1P, co-op, 2P, every
  //    level, every club tactic), career fixtures (manager and pro, every difficulty), plain sides
  {
    const e = Teams.defaultEdits();
    let n = 0, eq = 0, ordered = 0;
    for (let lv = 0; lv < 5; lv++) {
      for (const humans of [[true, false], [2, 0], [true, true], [false, true]]) {
        for (const tc of [0, 1, 2]) {
          const ed = Teams.defaultEdits();
          Teams.setTactic(ed, 3, tc); Teams.setTactic(ed, 9, (tc + 1) % 3);
          const sp = Teams.matchSpec(ed, 3, 9, humans, lv, 100 + lv);
          for (let t = 0; t < 2; t++) {
            n++;
            const st = sp.tacSets[t][sp.tactics[t]];
            if (same(st, sp.profiles[t]) && st !== sp.profiles[t]) eq++;
            if (sp.tacSets[t].every((x) => Object.keys(x).join() === PROFILE_KEYS.join())) ordered++;
          }
        }
      }
    }
    let cn = 0, ceq = 0, cai = 0;
    for (const [mode, diff, club] of [['manager', 0, 4], ['manager', 1, 6], ['manager', 2, 1], ['player', 0, 7], ['player', 2, 6]]) {
      const st = mode === 'manager' ? F.newCareer({ seed: 40 + club, mode, difficulty: diff, club }) :
        F.newCareer({ seed: 40 + club, mode, difficulty: diff, club, pro: { first: 'ADAM', name: 'TESTER', pos: 2, look: 0 } });
      F.closeWindow(st);
      while (!F.matchSpec(st)) F.playRound(st, null);
      const sp = F.matchSpec(st);
      for (let t = 0; t < 2; t++) {
        cn++;
        if (same(sp.tacSets[t][sp.tactics[t]], sp.profiles[t])) ceq++;
        if (same(sp.aiTacSets[t][sp.tactics[t]], sp.aiProfiles[t])) cai++;
      }
    }
    let pn = 0, peq = 0, steps = true;
    for (const k of ['easy', 'normal', 'hard', 'mate']) {
      const set = tacticProfiles(AI[k]);
      pn++; if (same(set[1], AI[k]) && set[1] !== AI[k]) peq++;
      for (const t of [0, 2]) {
        const x = set[t], b = AI[k];
        const want = Math.min(Math.max(b.aggression + MAP.aggression[t] - MAP.aggression[1], 0), 1);
        if (Math.abs(x.aggression - want) > 1e-12 || Math.abs(x.push - (b.push + MAP.push[t] - MAP.push[1])) > 1e-12 ||
          Math.abs(x.drop - (b.drop + MAP.drop[t] - MAP.drop[1])) > 1e-12 || x.reaction !== b.reaction || x.speed !== b.speed) steps = false;
      }
    }
    // a club's DEFENSIVE / ATTACKING sides, plain: the steps career's tactics take (teamSetup)
    const ps = Teams.club(e, 3).lineup.map((i) => Object.assign({ fit: 100 }, Teams.club(e, 3).players[i]));
    const tsd = teamSetup(ps, 0).profile, tsb = teamSetup(ps, 1).profile;
    const cSteps = Math.abs((tsd.slide - tsb.slide) - (MAP.tSlide[0] - MAP.tSlide[1])) < 1e-12 && tsd.aggression === MAP.aggression[0];
    need(eq === n && ordered === n && ceq === cn && cai === cn && peq === pn && steps && cSteps,
      `club sides: the starting tactic's profile equals spec.profiles field for field in ${eq}/${n} (5 levels x 1P / co-op / 2P / P2 x 3 tactics; all PROFILE_KEYS order ${ordered}/${n}); ` +
      `career fixtures ${ceq}/${cn} (plain ${cai}/${cn}); plain sides: BALANCED a copy equal to AI[...] ${peq}/${pn}, DEFENSIVE / ATTACKING move by career's steps ${steps && cSteps}`);
  }

  // -- 6 a match with tactics where nobody changes is identical to one without until the CPU's
  //    window (TACTIC.lateFrom); a club match's starting skill is its spec profile's values
  {
    const e = Teams.defaultEdits();
    let n = 0, eq = 0;
    for (const seed of [8141, 8142, 8143]) {
      const sp = Teams.matchSpec(e, 3, 11, [true, false], 2, seed);
      const mk = (tac) => {
        const o = Teams.matchOpts(sp, makeInputSlot(), null, false);
        o.feel = true;
        if (tac) { o.tactics = sp.tacSets; o.tactic = sp.tactics; }
        return createMatch(o);
      };
      const a = mk(false), b = mk(true);
      const pads = [{ s: seed, hold: 0, slot: a.teams[0].ctrl }], padsB = [{ s: seed, hold: 0, slot: b.teams[0].ctrl }];
      const stop = Math.floor(2 * a.halfSeconds * TACTIC.lateFrom * 60) - 60;
      let ha = 2166136261, hb = 2166136261, g = 0, played = 0;
      while (played < stop && g++ < 60 * 900) {
        drivePadsT(pads); drivePadsT(padsB);
        if (a.state === ST.PLAY) played++;
        stepMatch(a); stepMatch(b);
        if (a.state === ST.HALFTIME) { a.skip = true; b.skip = true; }
        if (a.tick % 300 === 0) { ha = hashState(ha, a); hb = hashState(hb, b); }
      }
      n++; if (ha === hb && same(b.teams[0].skill, sp.profiles[0]) && same(b.teams[1].skill, sp.profiles[1])) eq++;
    }
    need(eq === n, `club 1P matches with tactics on (nobody changes) identical to the same matches without, to ${(TACTIC.lateFrom * 100).toFixed(0)}% of the match: ${eq}/${n}`);
  }

  // -- 7 setTactic: team.skill points at the prebuilt object (no copy), nothing allocated; the
  //    shared AI[...] objects are never written, by a whole match with changes
  {
    const before = JSON.stringify(AI);
    const sets = plainSets('mate', 'hard');
    const m = createMatch({ mode: '1p', difficulty: 'hard', seed: 8151, ctrl0: makeInputSlot(), stamina: true, tactics: sets });
    const start = m.teams[0].skill === sets[0][1] && m.teams[1].skill === sets[1][1] && m.tactics.sets[0] !== sets[0];
    const a = setTactic(m, 0, 2), sameT = setTactic(m, 0, 2), bad = setTactic(m, 0, 3);
    const points = a && !sameT && !bad && m.teams[0].skill === sets[0][2] && m.tactics.cur[0] === 2 && m.tactics.note[0] === 0 && m.tactics.note[1] === 2;
    // many switches: no growth of the heap beyond noise
    const h0 = process.memoryUsage().heapUsed;
    for (let i = 0; i < 200000; i++) setTactic(m, i & 1, i % 3);
    const grow = process.memoryUsage().heapUsed - h0;
    setTactic(m, 0, 1); setTactic(m, 1, 1);
    let sw = 0;
    play(m, { skip: true, each: (mm) => { if (mm.tick % 1500 === 0) { setTactic(mm, 0, (mm.tick / 1500) % 3); sw++; } } });
    const untouched = JSON.stringify(AI) === before && m.teams.every((t) => !Object.values(AI).includes(t.skill));
    need(start && points && grow < 256 * 1024 && untouched && sw > 3,
      `setTactic points team.skill at the prebuilt profile (start ${start}, switch ${points}; the same tactic or a bad one refused), 200000 switches grew the heap ${(grow / 1024).toFixed(0)} KB; ` +
      `AI[...] unchanged after a match with ${sw} changes, never a side's skill`);
  }

  // -- 8 the CPU's late changes (CPU v CPU, both sides the CPU's): only from TACTIC.lateFrom, ATTACKING
  //    only while losing, DEFENSIVE only from holdFrom ahead by one, at most cpuMax; a human side never
  {
    let att = 0, def = 0, wrong = 0, matches = 0, maxCh = 0, humanCh = 0, rolls = 0;
    for (let i = 0; i < 40; i++) {
      const m = createMatch({ mode: 'demo', seed: 8200 + i * 31, stamina: true, tactics: plainSets('normal', 'normal') });
      const cur = [1, 1];
      let g = 0;
      while (m.state !== ST.FULLTIME && g++ < 60 * 900) {
        if (m.state === ST.HALFTIME) m.skip = true;
        stepMatch(m);
        // (both sides may change in the same tick: the HUD note then shows the later one, side 1)
        const both = m.tactics.cur[0] !== cur[0] && m.tactics.cur[1] !== cur[1];
        for (let t = 0; t < 2; t++) {
          if (m.tactics.cur[t] === cur[t]) continue;
          const hs = m.halfSeconds, played = (m.half === 1 ? 0 : 0.5) + (hs - m.time) / hs * 0.5, d = m.score[t] - m.score[1 - t];
          const k = m.tactics.cur[t];
          if (k === 2) { att++; if (!(played >= TACTIC.lateFrom && d < 0)) wrong++; }
          else if (k === 0) { def++; if (!(played >= TACTIC.holdFrom && d === 1)) wrong++; }
          else wrong++;
          if (m.tactics.note[2] !== m.tick || (m.tactics.note[0] === t ? m.tactics.note[1] !== k : !(both && t === 0))) wrong++;
          cur[t] = k;
        }
      }
      matches++;
      maxCh = Math.max(maxCh, m.tactics.changes[0], m.tactics.changes[1]);
      if (m.tactics.rolled[0] >= 0 || m.tactics.rolled[1] >= 0) rolls++;
    }
    // 1P: the human side (team 0) is never the CPU's, whatever the score
    for (let i = 0; i < 6; i++) {
      const pads = [{ s: 77 + i, hold: 0, slot: makeInputSlot() }];
      const m = createMatch({ mode: '1p', difficulty: 'hard', seed: 8300 + i, ctrl0: pads[0].slot, stamina: true, tactics: plainSets('mate', 'hard') });
      play(m, { skip: true, each: () => drivePadsT(pads) });
      if (m.tactics.cur[0] !== 1 || m.tactics.changes[0] !== 0 || m.tactics.cpu[0] !== 0 || m.tactics.cpu[1] !== 1) humanCh++;
    }
    need(att > 5 && def > 2 && wrong === 0 && maxCh <= TACTIC.cpuMax && humanCh === 0,
      `CPU v CPU, ${matches} matches: ${att} changes to ATTACKING (losing, from ${TACTIC.lateFrom}), ${def} to DEFENSIVE (ahead by one, from ${TACTIC.holdFrom}; rolled in ${rolls} matches), ` +
      `${wrong} out of the rules, at most ${maxCh} a side; 1P: the human side never changed by the CPU (${6 - humanCh}/6)`);
  }

  // -- 9 career: walking out (SIM TO FULL TIME) keeps each side's tactic, the CPU's plain set on easy;
  //    the spec's sets are never written
  {
    const errs = [];
    for (const diff of [0, 2]) {
      const st = F.newCareer({ seed: 61 + diff, mode: 'manager', difficulty: diff, club: 5 });
      F.closeWindow(st);
      while (!F.matchSpec(st)) F.playRound(st, null);
      const sp = F.matchSpec(st), h = sp.human, c = 1 - h;
      const snap = JSON.stringify(sp.tacSets);
      const o = F.matchOpts(sp, makeInputSlot());
      o.tactics = sp.tacSets; o.tactic = sp.tactics; o.stamina = true;
      const m = createMatch(o);
      for (let i = 0; i < 900; i++) stepMatch(m);
      const pick = (sp.tactics[h] + 1) % 3;
      setTactic(m, h, pick);
      const set0 = sp.tacSets[h];
      F.abandon(m, sp);
      if (m.state !== ST.FULLTIME) errs.push('not finished');
      if (m.tactics.cur[h] !== pick || m.teams[h].skill !== set0[pick]) errs.push(`human side lost its tactic (diff ${diff})`);
      const cs = m.teams[c].skill, ck = m.tactics.cur[c];
      if (cs !== (diff === 0 ? sp.aiTacSets[c][ck] : sp.tacSets[c][ck])) errs.push(`CPU side's profile (diff ${diff})`);
      if (JSON.stringify(sp.tacSets) !== snap) errs.push('spec sets written');
    }
    need(errs.length === 0, `career SIM TO FULL TIME with tactics: the human's tactic holds, the CPU plays its tacSets (plain on easy), the spec untouched${errs.length ? ': ' + errs.join('; ') : ''}`);
  }

  // -- 10 determinism: both options on, the same seed twice (1P with changes, co-op, a club match)
  {
    const run1 = () => {
      const pads = [{ s: 5, hold: 0, slot: makeInputSlot() }, { s: 9, hold: 0, slot: makeInputSlot() }];
      const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 8401, ctrl0: pads[0].slot, ctrl0b: pads[1].slot, feel: true, fouls: true, stamina: true, tactics: plainSets('mate', 'normal') });
      return play(m, { skip: true, each: (mm) => { drivePadsT(pads); if (mm.tick === 4000) setTactic(mm, 0, 2); } });
    };
    const a = run1(), b = run1();
    need(a === b && nanSeen === 0, `deterministic: the same co-op match with both on and a change, twice: ${a === b}; nan ${nanSeen}`);
  }
  report('u', ok && nanSeen === 0, `fatigue and tactics: ${R.join('; ')}`);
}

// ---- (v) goal celebrations: the opt-in `celebrate` (docs/specs/phase6-7b-celebrations.md) ------
// Left out, false or undefined: identical whole matches, m.cele.on false (and in a drill). On,
// staged goals (the ball struck at the goal from where the scorer stands, nobody able to touch
// it): the knee-slide (the run at sprint speed to the touchline short of the corner spot, the
// slide frame gliding 20-30 px toward it and slowing, the pose, the hops), the mates setting off
// nearest first and hopping in a ring round him, the conceding side walking back (never faster
// than CELEBRATE.walk) with its keeper staying, the ball in the net; the kick-off at
// MATCH.celebrateDelay with every player and the ball where they are without the option, no rng
// draw in the goal state and the play after it identical; the arms-up variant on an even goal;
// the slide at once near the corner; a run cut short at runMax; a keeper who scores; an own goal;
// a goal from a match penalty (fouls). Whole matches: the same seed twice identical; the
// fingerprint's cases (all of them) end the same with it on (sim_fingerprint.mjs --celebrate).
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(`${c ? '' : 'NOT '}${msg}`); if (!c) ok = false; };
  const C = CELEBRATE, EPS = 1e-6;
  const hyp = Math.hypot;
  const live = (o) => {
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 7101, ctrl0: makeInputSlot(), ...o });
    let g = 0; while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    return m;
  };
  // p scores from (x, y): the ball struck from his feet at the middle of the goal his side attacks
  // (own: the one it defends), nobody able to touch it; `then(p)` runs once it is on its way.
  // Steps up to the goal; true when it is one.
  const strike = (m, p, x, y, own, then) => {
    const dir = own ? -p.team.side : p.team.side, gx = dir > 0 ? FIELD.x1 : FIELD.x0;
    resetPlayer(p, x, y); resetBall(m.ball, x + 4 * dir, y); takeBall(m, p);
    const b = m.ball, dx = gx + 6 * dir - b.x, dy = FIELD.cy - b.y, d = hyp(dx, dy);
    b.owner = null; b.vx = dx / d * 330; b.vy = dy / d * 330;
    for (const q of m.players) q.kickCd = 3;
    if (then) then(p);
    let g = 0; while (m.state === ST.PLAY && g++ < 150) stepMatch(m);
    return m.state === ST.GOAL;
  };
  // the goal state stepped to the kick-off: one record per tick (the last one at the kick-off)
  const track = (m) => {
    const T = [], tk = m.tick, rng = m.rng.s;
    const slot = Array.from(m.cele.slot), who = m.cele.who, kind = m.cele.kind, cx = m.cele.cx, cy = m.cele.cy;
    const at0 = m.players.map((p) => ({ x: p.x, y: p.y }));
    let g = 0;
    while (m.state === ST.GOAL && g++ < 600) {
      stepMatch(m);
      T.push({ st: m.state, t: (m.tick - tk) * DT, rng: m.rng.s, bx: m.ball.x, by: m.ball.y,
        p: m.players.map((p) => ({ x: p.x, y: p.y, v: hyp(p.vx, p.vy), state: p.state, cel: p.cel, frame: p.frame, jump: p.jump, cm: hyp(p.cmd.mx, p.cmd.my) })) });
    }
    return { T, G: T.slice(0, -1), ko: T[T.length - 1], ticks: m.tick - tk, rng, slot, who, kind, cx, cy, at0 };
  };
  // the scorer's part of a track (player index gi): run, slide, pose, hops
  const scorerOf = (r, gi) => {
    const G = r.G, s = G.map((e) => e.p[gi]);
    const i0 = s.findIndex((q) => q.cel !== 0), i1 = s.findIndex((q, i) => i > i0 && q.cel === 0 && q.state === PS.CELEBRATE);
    const slide = i0 >= 0 ? s.slice(i0, i1 >= 0 ? i1 : s.length) : [];
    const from = i0 > 0 ? s[i0 - 1] : i0 === 0 ? r.at0[gi] : null;
    const last = slide.length ? slide[slide.length - 1] : null;
    let slowing = true;
    for (let i = 1; i < slide.length; i++) if (slide[i].v > slide[i - 1].v + EPS) slowing = false;
    const stillT = slide.filter((q) => q.v === 0).length * DT;
    const hops = i1 >= 0 ? s.slice(i1) : [];
    return {
      run: s.slice(0, Math.max(i0, 0)).filter((q) => q.state === PS.NORMAL), slide, hops,
      slideAt: i0 >= 0 ? G[i0].t : -1, hopAt: i1 >= 0 ? G[i1].t : -1,
      glide: from && last ? hyp(last.x - from.x, last.y - from.y) : -1,
      end: last, slowing, stillT,
      tackle: slide.length > 0 && slide.every((q) => q.frame === FRAME.TACKLE),
      cele: hops.length > 0 && hops.every((q) => q.frame === FRAME.CELE || q.frame === FRAME.CELE + 1) && hops.some((q) => q.jump === 3),
    };
  };
  const sprint = PLAYER.sprint * AI.mate.speed;

  try {
    // -- 1 left out / false / undefined: identical (demo; 1P with a scripted pad); no m.cele.on, and none in a drill
    {
      let same = 0, n = 0, on = 0;
      for (const mode of ['demo', '1p']) {
        const hs = [];
        for (const extra of [{}, { celebrate: false }, { celebrate: undefined }]) {
          const a = makeInputSlot(), ps = [{ s: 7201, hold: 0, slot: a }];
          const m = createMatch({ mode, difficulty: 'normal', seed: 7203, ctrl0: a, ...extra });
          hs.push(play(m, { skip: true, each() { if (mode !== 'demo') drivePadsT(ps); } }));
          if (m.cele.on) on++;
        }
        n++; if (hs[0] === hs[1] && hs[1] === hs[2]) same++;
      }
      const dm = createMatch({ mode: 'demo', difficulty: 'normal', seed: 7205, drill: { kind: 'test' }, celebrate: true });
      need(same === n && on === 0 && !dm.cele.on, `celebrate left out / false / undefined: identical (${same}/${n}: demo, 1P with a pad), m.cele.on false; ignored in a drill (${!dm.cele.on})`);
    }

    // -- 2 the knee-slide (the first goal of the match), with the same staging off for the kick-off
    {
      const stage = (cel) => {
        const m = live({ seed: 7301, celebrate: cel });
        const p = m.teams[0].players[4], dir = m.teams[0].side, gx = dir > 0 ? FIELD.x1 : FIELD.x0;
        const goal = strike(m, p, gx - dir * 70, FIELD.cy + 18);
        return { m, p, goal, gx, dir, rngGoal: m.rng.s, r: track(m) };
      };
      const A = stage(true), B = stage(false);
      const { m, p, r } = A, gi = p.gi, S = scorerOf(r, gi);
      const gl = m.glog, kGl = gl.n - 1;
      need(A.goal && B.goal && r.who === p && gl.scorer[kGl] === gi && r.kind === 0 && r.cx === (A.dir > 0 ? FIELD.x1 - C.inset : FIELD.x0 + C.inset) && r.cy === FIELD.y1 - C.inset,
        `a goal by team 0's no. 5 (the goal log's scorer) leads it: the knee-slide (the match's first goal), the corner spot ${r.cx},${r.cy} at the end he scored at, on the touchline nearer to him`);
      const vmax = Math.max(...S.run.map((q) => q.v));
      need(S.run.length > 30 && vmax >= sprint * 0.97 && vmax <= sprint + EPS && S.slideAt > 0 && S.slideAt <= C.runMax + DT,
        `he runs at sprint speed (max ${vmax.toFixed(1)} px/s of ${sprint}) toward the corner and slides ${S.slideAt.toFixed(2)} s after the goal`);
      const endD = S.end ? hyp(S.end.x - r.cx, S.end.y - r.cy) : -1;
      need(S.tackle && S.glide >= 20 && S.glide <= 30 && S.slowing && S.stillT >= C.pose - 2 * DT && endD <= 4 && S.cele && S.hopAt > S.slideAt,
        `the knee-slide: the slide frame gliding ${S.glide.toFixed(1)} px and slowing to a stop ${endD.toFixed(1)} px from the spot, ${S.stillT.toFixed(2)} s still on his knees, then the hops (the CELE frames, lifted) from ${S.hopAt.toFixed(2)} s`);
      // the mates: set off nearest first, run to him, hop in a ring
      const mates = m.teams[0].players.filter((q) => q.idx > 0 && q !== p);
      // (setting off: his first celebration command; at the goal they may still be moving from the play)
      const set = mates.map((q) => { const i = r.G.findIndex((e) => e.p[q.gi].cm > 0); return { r: r.slot[q.gi], t: i >= 0 ? r.G[i].t : 99 }; }).sort((a, b) => a.r - b.r);
      let ordered = true;
      for (let i = 1; i < set.length; i++) if (set[i].t < set[i - 1].t) ordered = false;
      const last = r.G[r.G.length - 1];
      const ring = mates.filter((q) => last.p[q.gi].state === PS.CELEBRATE).map((q) => hyp(last.p[q.gi].x - last.p[gi].x, last.p[q.gi].y - last.p[gi].y));
      const closer = mates.every((q) => hyp(last.p[q.gi].x - last.p[gi].x, last.p[q.gi].y - last.p[gi].y) < hyp(r.at0[q.gi].x - r.at0[gi].x, r.at0[q.gi].y - r.at0[gi].y));
      const keeperHops = r.G.every((e) => e.p[0].state === PS.CELEBRATE) && r.G.slice(30).every((e) => e.p[0].frame >= FRAME.CELE);
      need(set.map((x) => x.r).join() === '0,1,2' && ordered && closer && ring.length >= 1 && ring.every((d) => d >= 8 && d <= 16) && keeperHops,
        `his mates set off one after another, nearest first (${set.map((x) => x.t.toFixed(2)).join(', ')} s), all closer at the kick-off, ${ring.length} hopping in the ring (${ring.map((d) => d.toFixed(1)).join(', ')} px from him); the scoring keeper hops where he is`);
      // the conceding side: walks back to its kick-off places, never faster than the walk; its keeper stays
      const con = m.teams[1].players;
      let fast = 0, frames = true;
      for (const e of r.G) {
        if (e.t < C.walkDelay + 0.3) continue;
        for (const q of con) {
          if (q.idx === 0) continue;
          const c = e.p[q.gi];
          if (c.v > C.walk + EPS) fast++;
          if (c.v > 10 && (c.frame < FRAME.RUN || c.frame > FRAME.RUN + 3)) frames = false;
        }
      }
      const back = con.filter((q) => q.idx > 0).every((q) => {
        const k = r.ko.p[q.gi], e = last.p[q.gi], s0 = r.at0[q.gi];
        return hyp(e.x - k.x, e.y - k.y) < hyp(s0.x - k.x, s0.y - k.y) - 20 || hyp(e.x - k.x, e.y - k.y) < 4;
      });
      // (the keeper is never told to move: he only comes to rest from the play, in his area)
      const kq = last.p[5], kStay = r.G.every((e) => e.p[5].cm === 0) && inOwnArea(m.teams[1], kq) && kq.v === 0;
      const inNet = r.G.every((e) => (A.dir > 0 ? e.bx > FIELD.x1 : e.bx < FIELD.x0) && Math.abs(e.by - FIELD.cy) < GOAL.half);
      need(fast === 0 && frames && back && kStay && inNet,
        `the conceding side walks back toward its kick-off places (the run frames, never over ${C.walk} px/s after ${C.walkDelay} s), its keeper stays in goal (no command, at rest in his area: ${kStay}); the ball stays in the net`);
      // the kick-off: at celebrateDelay, everyone and the ball where they are without the option,
      // no rng draw in the goal state, and the play after it identical
      const ko = (mm) => JSON.stringify([mm.players.map((q) => [q.x, q.y, q.vx, q.vy, q.fx, q.fy, q.state, q.stateT, q.cel, q.dir]), [mm.ball.x, mm.ball.y, mm.ball.z, mm.ball.vx, mm.ball.vy], mm.rng.s, mm.kickoffTeam, mm.score.join()]);
      const koSame = ko(A.m) === ko(B.m);
      const noDraw = r.rng === A.rngGoal && r.G.every((e) => e.rng === r.rng) && B.r.rng === B.rngGoal && B.m.rng.s === B.rngGoal;
      let after = true;
      for (let i = 0; i < 900; i++) {
        stepMatch(A.m); stepMatch(B.m);
        if (A.m.state === ST.GOAL || B.m.state === ST.GOAL) break;
        if (i % 30 === 0 && ko(A.m) !== ko(B.m)) { after = false; break; }
      }
      need(r.ko.st === ST.KICKOFF && Math.abs(r.ticks - MATCH.celebrateDelay / DT) <= 1 && Math.abs(B.r.ticks - MATCH.goalDelay / DT) <= 1 && koSame && noDraw && after,
        `the kick-off ${r.ticks} ticks after the goal (celebrateDelay ${MATCH.celebrateDelay} s; off: ${B.r.ticks}), every player and the ball as without the option (${koSame}), no rng draw in the goal state (${noDraw}), the play after it identical (${after})`);
    }

    // -- 3 the arms-up variant (an even goal of the match): no slide, he stops at the spot and hops
    {
      const m = live({ seed: 7303, celebrate: true });
      m.score[1] = 1;
      const p = m.teams[0].players[3], dir = m.teams[0].side, gx = dir > 0 ? FIELD.x1 : FIELD.x0;
      const goal = strike(m, p, gx - dir * 60, FIELD.cy - 22);
      const r = track(m), S = scorerOf(r, p.gi);
      const i1 = r.G.findIndex((e) => e.p[p.gi].state === PS.CELEBRATE);
      const at = i1 >= 0 ? r.G[i1].p[p.gi] : null, d = at ? hyp(at.x - r.cx, at.y - r.cy) : -1;
      const hops = i1 >= 0 && r.G.slice(i1).every((e) => e.p[p.gi].frame >= FRAME.CELE && e.p[p.gi].cel === 0);
      need(goal && r.kind === 1 && S.slide.length === 0 && r.G.every((e) => e.p[p.gi].frame !== FRAME.TACKLE) && r.cy === FIELD.y0 + C.inset && d >= 0 && d <= C.arrive + 0.5 && hops && r.G[i1].t <= C.runMax + 0.4 + DT,
        `the next goal is the arms-up variant: no slide frame, he runs to the spot (top corner), stops ${d.toFixed(1)} px from it ${i1 >= 0 ? r.G[i1].t.toFixed(2) : '-'} s after the goal and hops`);
    }

    // -- 4 the slide at once near the corner, and a run cut short at runMax
    {
      const m = live({ seed: 7305, celebrate: true });
      const p = m.teams[0].players[4], dir = m.teams[0].side, gx = dir > 0 ? FIELD.x1 : FIELD.x0;
      const goal = strike(m, p, gx - dir * 60, FIELD.cy, false, (q) => resetPlayer(q, gx - dir * 30, FIELD.y1 - 18));
      const r = track(m), S = scorerOf(r, p.gi);
      const d0 = hyp(r.at0[p.gi].x - r.cx, r.at0[p.gi].y - r.cy);
      const m2 = live({ seed: 7307, celebrate: true });
      const p2 = m2.teams[0].players[3], dir2 = m2.teams[0].side, gx2 = dir2 > 0 ? FIELD.x1 : FIELD.x0;
      const goal2 = strike(m2, p2, gx2 - dir2 * 220, FIELD.cy + 10);
      const r2 = track(m2), S2 = scorerOf(r2, p2.gi);
      need(goal && d0 <= C.slideAt && S.slideAt <= DT + EPS && S.tackle && Math.abs(S.glide - Math.min(Math.max(d0, C.slideMin), C.slideMax)) < 1.5 && S.cele &&
        goal2 && Math.abs(S2.slideAt - C.runMax) <= 2 * DT && Math.abs(S2.glide - C.slideMax) < 1.5 && S2.tackle && S2.cele,
        `${d0.toFixed(1)} px from the spot at the goal: the slide at once (${S.glide.toFixed(1)} px); from ${gx2 === FIELD.x1 ? 220 : 220} px out: the run cut short at ${S2.slideAt.toFixed(2)} s, a ${S2.glide.toFixed(1)} px glide toward the corner, then the hops`);
    }

    // -- 5 a keeper who scores hops where he is; his four outfield mates come to him
    {
      const m = live({ seed: 7309, celebrate: true });
      const t0 = m.teams[0], k = t0.players[0], dir = t0.side, gx = dir > 0 ? FIELD.x1 : FIELD.x0;
      resetPlayer(k, k.x, FIELD.cy); takeBall(m, k);
      const b = m.ball; resetBall(b, gx - dir * 50, FIELD.cy); b.vx = 330 * dir;
      for (const q of m.players) q.kickCd = 3;
      let g = 0; while (m.state === ST.PLAY && g++ < 150) stepMatch(m);
      const goal = m.state === ST.GOAL, kx = k.x, ky = k.y;
      const r = track(m), last = r.G[r.G.length - 1];
      const moved = Math.max(...r.G.map((e) => hyp(e.p[0].x - kx, e.p[0].y - ky)));
      const mates = t0.players.filter((q) => q.idx > 0);
      const closer = mates.every((q) => hyp(last.p[q.gi].x - last.p[0].x, last.p[q.gi].y - last.p[0].y) < hyp(r.at0[q.gi].x - r.at0[0].x, r.at0[q.gi].y - r.at0[0].y) - 40);
      // (he only comes to rest from the play: no command, never a run)
      need(goal && r.who === k && moved < 8 && r.G.every((e) => e.p[0].state === PS.CELEBRATE && e.p[0].cel === 0 && e.p[0].cm === 0) && mates.map((q) => r.slot[q.gi]).sort().join() === '0,1,2,3' && closer,
        `a goal by the keeper: he hops where he is (no command; ${moved.toFixed(1)} px coming to rest), all four outfield mates run to him (places ${mates.map((q) => r.slot[q.gi]).join(',')})`);
    }

    // -- 6 an own goal: the scoring side hops where it stands, nobody leads it; the conceding side walks back
    {
      const m = live({ seed: 7311, celebrate: true });
      for (const q of m.players) resetPlayer(q, q.x, q.y);
      const p = m.teams[0].players[2], dir = m.teams[0].side, own = dir > 0 ? FIELD.x0 : FIELD.x1;
      const goal = strike(m, p, own + dir * 60, FIELD.cy - 10, true);
      const og = m.glog.og[m.glog.n - 1] === 1 && m.lastGoalTeam === 1;
      const r = track(m), last = r.G[r.G.length - 1];
      const t1 = m.teams[1].players;
      const hop = r.G.every((e) => t1.every((q) => e.p[q.gi].state === PS.CELEBRATE && e.p[q.gi].cel === 0));
      const moved = Math.max(...t1.map((q) => hyp(last.p[q.gi].x - r.at0[q.gi].x, last.p[q.gi].y - r.at0[q.gi].y)));
      const still = r.G.every((e) => t1.every((q) => e.p[q.gi].cm === 0));
      let fast = 0, back = 0;
      for (const q of m.teams[0].players) {
        if (q.idx === 0) continue;
        for (const e of r.G) if (e.t >= C.walkDelay + 0.3 && e.p[q.gi].v > C.walk + EPS) fast++;
        const k = r.ko.p[q.gi], d0 = hyp(r.at0[q.gi].x - k.x, r.at0[q.gi].y - k.y), d1 = hyp(last.p[q.gi].x - k.x, last.p[q.gi].y - k.y);
        if (d1 < 6 || d1 < d0 - 15) back++;
      }
      need(goal && og && r.who === null && hop && still && moved < 8 && fast === 0 && back === 4 && Math.abs(r.ticks - MATCH.celebrateDelay / DT) <= 1,
        `an own goal: nobody leads it, team 1 hops where it stands (no command; at most ${moved.toFixed(1)} px coming to rest), team 0 walks back to its kick-off places (${back} of 4, never over ${C.walk} px/s); the kick-off at celebrateDelay`);
    }

    // -- 7 a goal from a match penalty (fouls): the taker leads it
    {
      let found = null, tries = 0;
      for (let i = 0; i < 40 && !found; i++) {
        const slot = makeInputSlot();
        const m = live({ seed: 7401 + i * 389, ctrl0: slot, fouls: true, celebrate: true });
        stageFoul(m, true, 0);
        let g = 0; while (m.state === ST.PLAY && g++ < 12) stepMatch(m);
        if (m.state !== ST.DEAD || m.restart.kind !== 2) continue;
        tries++;
        g = 0; while (m.state === ST.DEAD && g++ < 200) stepMatch(m);
        let aimT = 0; g = 0;
        while (m.state === ST.PENALTY && g++ < 60 * 12) {
          if (m.pk.phase === PK.AIM) { aimT++; slot.my = -1; slot.shoot = aimT > 30 && aimT < 56; }
          stepMatch(m);
        }
        slot.my = 0; slot.shoot = false;
        const taker = m.pk.taker;
        g = 0; while (m.state === ST.PLAY && g++ < 240) stepMatch(m);
        if (m.state === ST.GOAL && m.glog.scorer[m.glog.n - 1] === taker.gi) found = { m, taker };
      }
      if (!found) need(false, `a goal from a match penalty (none in ${tries} penalties)`);
      else {
        const { m, taker } = found, r = track(m), S = scorerOf(r, taker.gi);
        const d0 = hyp(r.at0[taker.gi].x - r.cx, r.at0[taker.gi].y - r.cy), d1 = S.end ? hyp(S.end.x - r.cx, S.end.y - r.cy) : 99;
        need(r.who === taker && !m.pk.flight && m.pk.duty === null && (r.kind === 0 ? S.tackle && S.cele && d1 < d0 - 60 : S.slide.length === 0) && Math.abs(r.ticks - MATCH.celebrateDelay / DT) <= 1,
          `a penalty scored (after ${tries} penalt${tries > 1 ? 'ies' : 'y'}): the taker leads it (${r.kind === 0 ? `the knee-slide, from ${d0.toFixed(0)} px to ${d1.toFixed(1)} px from the corner spot` : 'arms up'}), the kick's flight over, the kick-off at celebrateDelay`);
      }
    }

    // -- 8 whole matches with it on: the same seed twice identical; the fingerprint's cases end the same as off
    {
      const hs = [];
      let goals = 0;
      for (let k = 0; k < 2; k++) {
        const a = makeInputSlot(), ps = [{ s: 7501, hold: 0, slot: a }];
        const m = createMatch({ mode: '1p', difficulty: 'easy', seed: 7503, ctrl0: a, celebrate: true, feel: true, fouls: true });
        hs.push(play(m, { skip: true, each() { drivePadsT(ps); } }));
        goals = m.glog.n;
      }
      const r = spawnSync(process.execPath, [resolve(ROOT, 'tools/sim_fingerprint.mjs'), '--celebrate'], { encoding: 'utf8' });
      const line = (r.stdout || '').trim().split('\n').pop();
      need(hs[0] === hs[1] && goals > 0 && r.status === 0 && /^(\d+)\/\1 cases end the same/.test(line),
        `a whole 1P match with it on (${goals} goals), the same seed twice identical; ${line}`);
    }
  } catch (e) {
    need(false, `threw ${e && e.stack}`);
  }
  report('v', ok && nanSeen === 0, `celebrations: ${R.join('; ')}`);
}

// ---- (w) substitutions: the opt-in `bench` (docs/specs/phase6-6b-subs.md) ------------------------
// Off (or on with nobody to sub) identical; a sub writes the newcomer's values into the same player
// object (Object.keys unchanged, nothing added to the match, its teams, players or ball), only as
// play restarts after a stoppage; at most SUBS.max, a keeper only for a keeper, lock mode refused;
// stats per real player across subs (pstat, the goal log, minutes); the CPU's late subs (timing, the
// most tired outfielder with a man of his role, never a human side); determinism.
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(msg); if (!c) ok = false; };
  const plainSets = (a, b) => [tacticProfiles(AI[a]), tacticProfiles(AI[b])];
  const ed = Teams.defaultEdits();
  // a club 1P match as main.js builds it (fatigue, tactics, the bench), fouls on
  const club = (seed, slot, extra) => {
    const sp = Teams.matchSpec(ed, 3, 11, [true, false], 2, seed);
    const o = Teams.matchOpts(sp, slot, null, false);
    o.stamina = true; o.tactics = sp.tacSets; o.tactic = [tacticOf(sp.tactics[0]), tacticOf(sp.tactics[1])];
    o.bench = sp.bench; o.fouls = true; o.feel = true;
    return { sp, m: createMatch(Object.assign(o, extra || {})) };
  };
  const shape = (o) => Object.keys(o).join();
  const played = (m) => (m.half === 1 ? 0 : 0.5) + (m.halfSeconds - m.time) / m.halfSeconds * 0.5;
  const STOP = [ST.GOAL, ST.DEAD, ST.HALFTIME];

  // -- 1 off means identical: no bench by default (m.pname the names given); on with no CPU side and
  //    nobody picked (2P) identical to off; a 1P match identical to off until SUBS.lateFrom
  {
    let n = 0, eq = 0;
    for (const seed of [9101, 9102]) {
      const sp = Teams.matchSpec(ed, 3, 11, [true, true], 2, seed);
      const run = (bench) => {
        const pads = [{ s: seed, hold: 0, slot: makeInputSlot() }, { s: seed + 7, hold: 0, slot: makeInputSlot() }];
        const o = Teams.matchOpts(sp, pads[0].slot, pads[1].slot, false);
        o.fouls = true; o.stamina = true;
        if (bench) o.bench = sp.bench;
        const m = createMatch(o);
        return { h: play(m, { skip: true, each: () => drivePadsT(pads) }), m };
      };
      const a = run(false), b = run(true);
      n++; if (a.h === b.h && b.m.bench.made[0] === 0 && b.m.bench.made[1] === 0) eq++;
    }
    let early = 0, en = 0;
    for (const seed of [9111, 9112, 9113]) {
      const pa = [{ s: seed, hold: 0, slot: makeInputSlot() }], pb = [{ s: seed, hold: 0, slot: makeInputSlot() }];
      const a = club(seed, pa[0].slot, { bench: undefined }).m, b = club(seed, pb[0].slot).m;
      let same = true;
      while (a.state !== ST.FULLTIME && played(a) < SUBS.lateFrom) {
        if (a.state === ST.HALFTIME) { a.skip = true; b.skip = true; }
        drivePadsT(pa); drivePadsT(pb); stepMatch(a); stepMatch(b);
        if (a.tick % 60 === 0 && hashState(0, a) !== hashState(0, b)) { same = false; break; }
      }
      en++; if (same && a.bench === null && b.bench.made[1] === 0) early++;
    }
    const d = createMatch({ mode: '1p', seed: 1, names: NAMES });
    need(eq === n && early === en && d.bench === null && d.pname === NAMES,
      `off: m.bench null and m.pname the names given by default; 2P with a bench and nobody picked identical to none (${eq}/${n}); ` +
      `club 1P identical to no bench until ${SUBS.lateFrom * 100}% of the match (${early}/${en})`);
  }

  // -- 2 a human's sub: queued, made at the next restart after a stoppage (never in open play), the
  //    newcomer's values in the same object, nothing added anywhere; the call, note and event
  {
    const pads = [{ s: 31, hold: 0, slot: makeInputSlot() }];
    const { sp, m } = club(9201, pads[0].slot);
    const errs = [];
    const keys = { m: shape(m), b: shape(m.bench), ball: shape(m.ball), t: m.teams.map(shape).join('|'), p: m.players.map(shape).join('|') };
    const fw = sp.bench[0].findIndex((e) => e.pos === 2), pin = benchPerson(0, fw), gi = 4, p = m.players[4];
    for (let i = 0; i < 600 || m.state !== ST.PLAY; i++) { if (m.state === ST.HALFTIME) m.skip = true; drivePadsT(pads); stepMatch(m); }
    const q = queueSub(m, 0, gi, pin);
    if (q !== SUB_WHY.OK || queuedFor(m, 0, gi) !== pin || m.bench.qn[0] !== 1) errs.push(`queue ${q}`);
    if (queueSub(m, 0, gi, pin) !== SUB_WHY.QUEUED) errs.push('the same pick twice');
    let at = -1, prev = -1, mid = 0, staOk = false, evOk = false;
    while (m.bench.made[0] === 0 && m.state !== ST.FULLTIME) {
      if (m.state === ST.HALFTIME) m.skip = true;
      drivePadsT(pads);
      prev = m.state;
      stepMatch(m);
      if (m.bench.made[0] === 0 && prev === ST.PLAY && m.state === ST.PLAY) mid++;
    }
    at = m.state;
    staOk = p.sta === 1;
    for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.SUB && m.ev.a[k] === pin && m.ev.x[k] === gi && m.ev.y[k] === 0) evOk = true;
    const e = sp.bench[0][fw];
    if (!STOP.includes(prev) || m.bench.made[0] !== 1 || mid < 1) errs.push(`made from state ${prev} (now ${at}, ${mid} ticks waited in play)`);
    if (m.players[4] !== p || m.teams[0].players[4] !== p) errs.push('not the same object');
    if (p.spd !== e.spd || p.aim !== e.aim || p.pow !== e.pow || p.pas !== e.pas || p.tak !== e.tak || p.sheet !== e.sheet) errs.push('values');
    if (m.pname[4] !== e.name || sp.names[4] === e.name || m.pname === sp.names) errs.push('name');
    if (!staOk || !evOk) errs.push(`stamina ${staOk} event ${evOk}`);
    const call = m.bench.calls[(pin - 10) * NPERS + 4];
    if (call !== `SUB: ${e.name} ON, ${sp.names[4]} OFF` || m.bench.note[0] !== 0 || m.bench.note[1] !== pin || m.bench.note[2] !== 4) errs.push(`call ${call}`);
    if (m.bench.qn[0] !== 0 || queuedFor(m, 0, gi) !== -1) errs.push('queue not cleared');
    // played on to the end: still nothing added
    play(m, { skip: true, each: () => drivePadsT(pads) });
    const k2 = { m: shape(m), b: shape(m.bench), ball: shape(m.ball), t: m.teams.map(shape).join('|'), p: m.players.map(shape).join('|') };
    for (const k of Object.keys(keys)) if (keys[k] !== k2[k]) errs.push(`keys of ${k} changed`);
    need(errs.length === 0, `a human's sub: queued, made as play restarted after a stoppage (state ${prev} -> ${at}; ${mid} open-play ticks waited), ` +
      `the newcomer's attributes, sheet and name in the same player object, stamina 1, EV.SUB and the call; Object.keys of the match, bench, ball, teams and players unchanged${errs.length ? ': ' + errs.join('; ') : ''}`);
  }

  // -- 3 at most SUBS.max; a keeper only for a keeper; a man used or off never comes (back) on; a
  //    pick taken back; lock mode refused (the CPU makes that side's subs, never its pro's slot)
  {
    const errs = [];
    const { sp, m } = club(9301, makeInputSlot());
    const B = sp.bench[0], gk = benchPerson(0, B.findIndex((e) => e.pos === 0)), df = benchPerson(0, B.findIndex((e) => e.pos === 1)), fw = benchPerson(0, B.findIndex((e) => e.pos === 2));
    if (subWhy(m, 0, 0, fw) !== SUB_WHY.KEEPER || subWhy(m, 0, 3, gk) !== SUB_WHY.KEEPER) errs.push('keeper rule');
    if (subWhy(m, 0, 5, fw) !== SUB_WHY.BAD || subWhy(m, 0, 3, benchPerson(1, 0)) !== SUB_WHY.BAD || subWhy(m, 0, 3, 2) !== SUB_WHY.BAD) errs.push('bad picks');
    if (queueSub(m, 0, 3, fw) !== SUB_WHY.OK || queueSub(m, 0, 1, df) !== SUB_WHY.OK || queueSub(m, 0, 2, df) !== SUB_WHY.QUEUED) errs.push('queue');
    if (!unqueueSub(m, 0, 1) || queuedFor(m, 0, 1) !== -1 || m.bench.qn[0] !== 1 || queuedFor(m, 0, 3) !== fw) errs.push('unqueue');
    if (queueSub(m, 0, 1, df) !== SUB_WHY.OK || queueSub(m, 0, 0, gk) !== SUB_WHY.OK) errs.push('queue 3');
    const fake = createMatch({ mode: '1p', seed: 5, ctrl0: makeInputSlot(), bench: Teams.plainBench() });
    // a man or a slot already picked: refused; a fourth pick with three queued: none left
    const f1 = queueSub(fake, 0, 3, 12), f2 = queueSub(fake, 0, 1, 11), fq = [queueSub(fake, 0, 4, 12), queueSub(fake, 0, 1, 10)];
    const f3 = queueSub(fake, 0, 0, 10), f4 = queueSub(fake, 0, 2, 11);
    if (f1 || f2 || f3 || fq[0] !== SUB_WHY.QUEUED || fq[1] !== SUB_WHY.KEEPER || fake.bench.qn[0] !== 3 || f4 !== SUB_WHY.NONE) errs.push(`fourth ${[f1, f2, fq, f3, f4].join()}`);
    if (queueSub(fake, 0, 4, 12) !== SUB_WHY.NONE) errs.push('fourth again');
    play(m, { skip: true });
    if (m.bench.made[0] !== 3 || m.bench.ln < 3) errs.push(`made ${m.bench.made[0]}`);
    if (subWhy(m, 0, 4, fw) !== SUB_WHY.USED || subWhy(m, 0, 2, df) !== SUB_WHY.USED) errs.push('used');
    if (m.bench.made[0] > SUBS.max || m.bench.made[1] > SUBS.max) errs.push('over max');
    // no keeper on the bench: the keeper cannot be subbed
    const nb = [[{ spd: 1, aim: 1, pow: 1, pas: 1, tak: 1, sheet: 1, pos: 1 }, { spd: 1, aim: 1, pow: 1, pas: 1, tak: 1, sheet: 2, pos: 2 }], []];
    const m2 = createMatch({ mode: '1p', seed: 6, ctrl0: makeInputSlot(), bench: nb });
    if (subWhy(m2, 0, 0, 10) !== SUB_WHY.KEEPER || subWhy(m2, 0, 0, 11) !== SUB_WHY.KEEPER || subWhy(m2, 0, 0, 12) !== SUB_WHY.BAD || subWhy(m2, 1, 5, 13) !== SUB_WHY.BAD) errs.push('no keeper bench');
    // lock mode: refused; the CPU (the manager) subs that side, never the pro's slot
    let lockSubs = 0, proSubbed = 0;
    for (let i = 0; i < 12; i++) {
      const pads = [{ s: 400 + i, hold: 0, slot: makeInputSlot() }];
      const ml = createMatch({ mode: '1p', difficulty: 'normal', seed: 9350 + i, ctrl0: pads[0].slot, lock: [3, -1], stamina: true, fouls: true, bench: Teams.plainBench() });
      if (i === 0 && (subWhy(ml, 0, 4, 12) !== SUB_WHY.LOCK || queueSub(ml, 0, 4, 12) !== SUB_WHY.LOCK || ml.bench.cpu[0] !== 1 || ml.bench.keep[0] !== 3)) errs.push('lock refusal');
      play(ml, { skip: true, each: () => drivePadsT(pads) });
      lockSubs += ml.bench.made[0];
      for (let L = 0; L < ml.bench.ln; L++) if (ml.bench.lt[L] === 0 && ml.bench.lgi[L] === 3) proSubbed++;
    }
    // bad benches are refused at createMatch
    let thrown = 0;
    const bad = [[[], []].concat([[]]), [[{ spd: 1, aim: 1, pow: 1, pas: 1, tak: 1, sheet: -1, pos: 1 }], []], [[{ spd: 1, aim: 1, pow: 1, pas: 1, tak: 1, sheet: 1, pos: 3 }], []],
      [[1, 2, 3, 4].map(() => ({ spd: 1, aim: 1, pow: 1, pas: 1, tak: 1, sheet: 1, pos: 1 })), []], [[{ spd: NaN, aim: 1, pow: 1, pas: 1, tak: 1, sheet: 1, pos: 1 }], []]];
    for (const b of bad) { try { createMatch({ mode: '1p', seed: 1, bench: b }); } catch (e) { thrown++; } }
    need(errs.length === 0 && lockSubs > 0 && proSubbed === 0 && thrown === bad.length,
      `at most ${SUBS.max} (3 queued then a fourth refused; 3 made); a keeper only for a keeper (none on the bench: the keeper stays); used men never back on; a pick taken back; ` +
      `lock mode refused, the manager made ${lockSubs} subs in 12 matches, never the pro's slot (${proSubbed}); ${thrown}/${bad.length} bad benches refused${errs.length ? ': ' + errs.join('; ') : ''}`);
  }

  // -- 4 stats per real player: each person's pstat is his own spells' (the side's sums unchanged), the
  //    goal log's scorer / assist the man in the slot at the time, minutes from the log
  {
    const errs = [];
    let subGoals = 0, subsMade = 0, matches = 0;
    for (let i = 0; i < 8; i++) {
      const { sp, m } = club(9400 + i, makeInputSlot());          // the human side idle: goals both ways
      const B = sp.bench[0], fw = benchPerson(0, B.findIndex((e) => e.pos === 2)), df = benchPerson(0, B.findIndex((e) => e.pos === 1));
      const who = [], ast = [];
      let gn = 0;
      play(m, { skip: true, each: (mm) => { if (mm.tick === 300) { queueSub(mm, 0, 3, fw); queueSub(mm, 0, 1, df); } },
        after: (mm) => { while (gn < mm.glog.n) { const s = mm.glog.scorer[gn], a = mm.glog.assist[gn]; who.push(s >= 0 ? mm.bench.occ[s] : -1); ast.push(a >= 0 ? mm.bench.occ[a] : -1); gn++; } } });
      matches++;
      const bs = benchStats(m), b = m.bench;
      subsMade += b.made[0] + b.made[1];
      for (let k = 0; k < m.glog.n; k++) {
        if (bs.scorer[k] !== who[k] || bs.assist[k] !== ast[k]) errs.push(`goal ${k} credited to ${bs.scorer[k]} not ${who[k]}`);
        if (bs.scorer[k] >= 10 && !m.glog.og[k]) subGoals++;
      }
      for (let t = 0; t < 2; t++) for (let k = 0; k < PSTAT_N; k++) {
        let a = 0, c = 0;
        for (let pi = 0; pi < NPERS; pi++) if (bs.team[pi] === t) a += bs.pstat[pi * PSTAT_N + k];
        for (let g = t * 5; g < t * 5 + 5; g++) c += m.pstat[g * PSTAT_N + k];
        if (a !== c) errs.push(`side ${t} stat ${k}: persons ${a}, slots ${c}`);
      }
      for (let pi = 0; pi < NPERS; pi++) {
        let g = 0;
        for (let k = 0; k < m.glog.n; k++) if (!m.glog.og[k] && bs.scorer[k] === pi) g++;
        if (m.glog.n === m.score[0] + m.score[1] && g !== bs.pstat[pi * PSTAT_N + PSTAT.GOALS]) errs.push(`person ${pi}: ${bs.pstat[pi * PSTAT_N + PSTAT.GOALS]} goals, log ${g}`);
        if (bs.slot[pi] < 0 && (bs.share[pi] !== 0 || b.st[pi] !== 0)) errs.push(`unused ${pi}`);
      }
      for (let g = 0; g < 10; g++) {
        let sh = 0;
        for (let pi = 0; pi < NPERS; pi++) if (bs.slot[pi] === g) sh += bs.share[pi];
        if (Math.abs(sh - 1) > 1e-9) errs.push(`slot ${g} shares ${sh}`);
      }
      for (let L = 0; L < b.ln; L++) {
        const pin = b.lin[L], pout = b.lout[L];
        if (bs.on[pin] !== b.lmin[L] || bs.off[pout] !== b.lmin[L] || !(bs.share[pin] > 0 && bs.share[pin] < 1 && bs.share[pout] > 0 && bs.share[pout] < 1)) errs.push(`minutes ${pin}/${pout}`);
      }
      if (bs.share[0] !== 1 || bs.share[5] !== 1) errs.push('keepers not exactly 1');
    }
    need(errs.length === 0 && subGoals > 0 && subsMade >= matches * 2,
      `stats per real player, ${matches} club matches, ${subsMade} subs: the persons' pstat add up to the slots', each goal / assist to the man in the slot then ` +
      `(${subGoals} by substitutes), goals in pstat = the log's, shares of each slot sum to 1, minutes on / off from the log${errs.length ? ': ' + errs.slice(0, 4).join('; ') : ''}`);
  }

  // -- 5 the CPU's late subs (1P club matches, scripted pads): only from SUBS.lateFrom, as play
  //    restarts, the most tired outfielder below SUBS.tired with a man of his role waiting, at most
  //    SUBS.max; the human side never (nothing queued); the keep / keeper slot never
  {
    let subs = 0, wrong = 0, humanSide = 0, keepers = 0, matches = 0, withSub = 0;
    const mins = [];
    for (let i = 0; i < 30; i++) {
      const pads = [{ s: 600 + i, hold: 0, slot: makeInputSlot() }];
      const { m } = club(9500 + i, pads[0].slot);
      const sta = new Float64Array(10), b = m.bench;
      let prev = m.state;
      play(m, { skip: true, each: (mm) => { drivePadsT(pads); for (let k = 0; k < 10; k++) sta[k] = mm.players[k].sta; prev = mm.state; },
        after: (mm) => {
          for (let k = 0; k < mm.ev.n; k++) {
            if (mm.ev.type[k] !== EV.SUB) continue;
            const t = mm.ev.y[k], gi = mm.ev.x[k], pin = mm.ev.a[k];
            subs++;
            if (t === 0) { humanSide++; continue; }
            if (gi % 5 === 0) keepers++;
            mins.push(b.lmin[b.ln - 1]);
            if (!(played(mm) >= SUBS.lateFrom) || !STOP.includes(prev) || !(sta[gi] < SUBS.tired)) wrong++;
            const role = (s) => (s < 3 ? 1 : 2);
            if (b.pos[pin - 10] !== role(gi % 5)) wrong++;
            // the most tired of those with a man of their role waiting (before this sub)
            for (let s = 1; s < 5; s++) {
              const g = t * 5 + s;
              if (g === gi || !(sta[g] < sta[gi])) continue;
              let free = false;
              for (let j = 0; j < b.n[t]; j++) { const q = benchPerson(t, j); if ((b.st[q] === 0 || q === pin) && b.pos[q - 10] === role(s)) free = true; }
              if (free) wrong++;
            }
          }
        } });
      matches++;
      if (b.made[1] > 0) withSub++;
      if (b.made[1] > SUBS.max) wrong++;
    }
    mins.sort((a, b) => a - b);
    need(wrong === 0 && humanSide === 0 && keepers === 0 && withSub >= matches / 3,
      `the CPU's subs, ${matches} club 1P matches: ${subs} subs in ${withSub} matches (minutes ${mins[0]}..${mins[mins.length - 1]}, median ${mins[mins.length >> 1]}), ` +
      `all from ${SUBS.lateFrom * 100}% as play restarted, each the most tired outfielder below ${SUBS.tired} with a man of his role (${wrong} wrong); none on the human side, no keeper`);
  }

  // -- 6 determinism: the same club match with human and CPU subs, twice
  {
    const run1 = () => {
      const pads = [{ s: 77, hold: 0, slot: makeInputSlot() }];
      const { sp, m } = club(9601, pads[0].slot);
      const fw = benchPerson(0, sp.bench[0].findIndex((e) => e.pos === 2));
      const h = play(m, { skip: true, each: (mm) => { drivePadsT(pads); if (mm.tick === 2000) queueSub(mm, 0, 4, fw); } });
      return [h, Array.from(m.bench.lgi.slice(0, m.bench.ln)).join(), Array.from(m.bench.ltick.slice(0, m.bench.ln)).join(), m.bench.made.join()].join('/');
    };
    const a = run1(), b = run1();
    need(a === b && nanSeen === 0, `deterministic: the same club match with a human and CPU subs, twice: ${a === b} (${a.split('/').slice(1).join(' / ')}); nan ${nanSeen}`);
  }
  report('w', ok && nanSeen === 0, `substitutions: ${R.join('; ')}`);
}

// ---- (x) team AI: loose balls, support runs, holding the back (docs/specs/prio-2-team-ai.md) ----
// Scripted scenes for auto-switch's loose-ball hand-over (the pattern of (l)), then whole seeded
// matches measured with tools/support_measure.mjs (the same numbers `npm run measure:support`
// prints): loose balls claimed, the nearest AI player going for a loose ball, support around the
// carrier past halfway, the defenders moving up with one kept back, the back goal side.
{
  const R = [];
  let ok = true;
  const need = (cond, text) => { R.push(`${cond ? '' : 'NOT '}${text}`); if (!cond) ok = false; };
  const C = { x: FIELD.cx - 60, y: FIELD.cy };
  function scene(seed) {
    const pad = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed, ctrl0: pad, autoSwitch: [true, false], feel: true });
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    stepMatch(m);
    return { m, pad, team: m.teams[0] };
  }
  function put(m, spots, ball) {
    for (const p of m.players) {
      const s = spots[p.gi];
      const x = s ? C.x + s[0] : p.team.idx ? FIELD.x1 - 30 : FIELD.x0 + 40 + p.idx * 12;
      const y = s ? C.y + s[1] : p.team.idx ? FIELD.y0 + 20 + p.idx * 40 : FIELD.y1 - 20;
      p.x = p.px = x; p.y = p.py = y; p.vx = 0; p.vy = 0;
    }
    const b = m.ball;
    b.owner = null; m.passTarget = null;
    b.x = b.px = C.x + ball[0]; b.y = b.py = C.y + ball[1]; b.z = 0; b.vx = 0; b.vy = 0; b.vz = 0;
  }
  // 1 the hand-over: a loose ball, our selected no. 4 60 px away, mate no. 5 at 30 px. Auto-switch
  // hands control to no. 5; with the pad idle he keeps running to the ball and takes it.
  const sp = { 3: [0, 60], 4: [0, -30], 1: [-100, 40], 2: [-100, -40] };
  {
    const { m, team } = scene(43);
    put(m, sp, [0, 0]);
    let sw = -1, own = -1, lc = false;
    for (let i = 0; i < 120 && own < 0; i++) {
      if (sw < 0) put(m, sp, [0, 0]);
      stepMatch(m);
      if (sw < 0 && team.selected === 4) { sw = i; lc = team.lchase === team.players[4]; }
      if (m.ball.owner === team.players[4]) own = i;
    }
    need(sw >= 0 && lc && own > sw && own - sw <= 40,
      `hand-over: switched to no. 5 (tick ${sw}, lchase ${lc}), the pad idle, he ran on and took the ball ${own - sw} ticks later`);
  }
  // 2 the stick pushed away from the ball ends it: he goes where the stick says, lchase cleared
  {
    const { m, pad, team } = scene(43);
    put(m, sp, [0, 0]);
    let sw = -1;
    for (let i = 0; i < 20 && sw < 0; i++) { put(m, sp, [0, 0]); stepMatch(m); if (team.selected === 4) sw = i; }
    pad.mx = 0; pad.my = -1;                         // away from the ball (it is below him)
    for (let i = 0; i < 20; i++) stepMatch(m);
    const p = team.players[4];
    need(sw >= 0 && team.lchase === null && p.vy < -30 && m.ball.owner !== p,
      `steered away (stick up): hand-over ended (lchase ${team.lchase === null ? 'null' : 'set'}), he runs up at ${(-p.vy).toFixed(0)} px/s`);
    pad.mx = 0; pad.my = 0;
  }
  // 3 the stick toward the ball keeps the AI's run (and a press of PASS ends it)
  {
    const { m, pad, team } = scene(43);
    put(m, sp, [0, 0]);
    let sw = -1;
    for (let i = 0; i < 20 && sw < 0; i++) { put(m, sp, [0, 0]); stepMatch(m); if (team.selected === 4) sw = i; }
    pad.mx = 0.3; pad.my = 1;                        // roughly at the ball
    stepMatch(m);
    const kept = team.lchase === team.players[4];
    pad.passPressed = true; pad.pass = true; stepMatch(m); pad.passPressed = false; pad.pass = false;
    need(sw >= 0 && kept && team.lchase === null, `stick roughly at the ball: kept (${kept}); PASS pressed: ended (${team.lchase === null})`);
    pad.mx = 0; pad.my = 0;
  }
  // 4 without auto-switch nothing is handed over (lchase never set)
  {
    const pad = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 43, ctrl0: pad, feel: true });
    let set = false;
    play(m, { skip: true, after: (mm) => { if (mm.teams[0].lchase !== null || mm.teams[1].lchase !== null) set = true; } });
    need(!set, `auto-switch off: no hand-over in a whole match (${set ? 'one seen' : 'none'})`);
  }

  // Seeded matches: 12 a scenario.
  const NM = 12;
  const S = {};
  let claimN = 0, claimLong = 0;
  for (const kind of ['demo', 'proxy', 'casual', 'idle']) {
    const A = [newAcc(), newAcc()];
    for (let i = 0; i < NM; i++) {
      const r = playShape(kind, i);
      addAcc(A[0], r.A[0]); addAcc(A[1], r.A[1]);
      claimN += r.claimN; claimLong += r.claimLong;
    }
    S[kind] = A;
  }
  const pct = (n, d) => (100 * n / d);
  // loose balls
  {
    const parts = [];
    let worst = 100;
    for (const kind of ['demo', 'proxy', 'casual', 'idle']) for (let t = 0; t < 2; t++) {
      const A = S[kind][t];
      const c = pct(A.chase, A.slowT);
      if (c < worst) worst = c;
      parts.push(`${kind}/${t} ${c.toFixed(1)}%`);
    }
    const quick = 100 - pct(claimLong, claimN);
    need(worst >= 90 && quick >= 97, `loose balls: the nearest AI player (or a human's player nearer) is on a slow loose ball in >= 90% of ticks for every side (${parts.join(', ')}); ` +
      `${quick.toFixed(1)}% of ${claimN} loose balls owned within 1.5 s (>= 97%)`);
  }
  // support and the defenders moving up: the all-AI sides (demo and the club proxy, both sides).
  // Before the change: ahead 0.66, >=2 7%, box 2%, bunch 11%, defenders' slope 0.36, adv 0.31.
  {
    const A = newAcc();
    for (const kind of ['demo', 'proxy']) { addAcc(A, S[kind][0]); addAcc(A, S[kind][1]); }
    const ahead = A.ahead / A.supT, two = pct(A.ahead2, A.supT), box = pct(A.box, A.ftT), bunch = pct(A.bunch, A.setT);
    const slope = slopeOf(A), dadv = A.defAdv / A.defN, back = pct(A.back, A.supT);
    need(ahead >= 0.85 && two >= 15 && box >= 10 && bunch <= 14,
      `support, the carrier past halfway: ${ahead.toFixed(2)} mates within 120 px level or ahead (>= 0.85), two or more in ${two.toFixed(1)}% of ticks (>= 15%), ` +
      `a mate within 75 px of goal in ${box.toFixed(1)}% of final-third ticks (>= 10%), two outfielders within 22 px in ${bunch.toFixed(1)}% of settled ticks (<= 14%)`);
    need(slope >= 0.48 && dadv >= 0.38 && back >= 90,
      `defenders move up: their mean position follows the ball at slope ${slope.toFixed(2)} (>= 0.48), at ${dadv.toFixed(3)} of the pitch with the carrier past halfway (>= 0.38), ` +
      `one mate kept >= 67 px behind the carrier in ${back.toFixed(1)}% of those ticks (>= 90%)`);
    // holding the back, the other side on the ball in our half. Before: goal side 94-96%, a free
    // runner 20-21% of the time.
    const gs = pct(A.goalside, A.holdT), fr = pct(A.freeRun, A.holdT);
    need(gs >= 88 && fr <= 17,
      `holding the back: the two outfielders nearest our goal both goal side of the ball in ${gs.toFixed(1)}% of ticks (>= 88%), ` +
      `an opposing runner goal side of the ball with nobody goal side of him within 40 px in ${fr.toFixed(1)}% (<= 17%)`);
  }
  report('x', ok && nanSeen === 0, `team AI: ${R.join('; ')}`);
}

// ---- (y) the keeper's distribution, planned at the pickup (docs/specs/prio-1-ui.md item 5) ---------
// While a keeper holds the ball his receiver is p.ai.passTo (the HUD's arrow): chosen on the first
// tick he holds it, kept unless badly marked, unable to take it or clearly beaten. Over CPU v CPU
// matches: every keeper's pass goes to the receiver planned after that tick (m.passTarget); almost
// always to the one planned the tick before (the arrow the player saw); the plan seldom changes
// during a hold; the plan is cleared once he has let the ball go; nothing added to the player.
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(msg); if (!c) ok = false; };
  const shape0 = Object.keys(createMatch({ seed: 1 }).players[0].ai).join();
  let holds = 0, flips = 0, holdsFlipped = 0, passes = 0, toPlan = 0, toPrev = 0, hoofs = 0, stale = 0, shapeBad = 0;
  for (let s = 0; s < 40; s++) {
    const m = createMatch({ seed: 7100 + s * 13, difficulty: ['easy', 'normal', 'hard'][s % 3] });
    const ks = [m.teams[0].players[0], m.teams[1].players[0]];
    const cur = [null, null], prev = [null, null], fl = [0, 0], inHold = [false, false];
    let g = 0;
    while (!matchOver(m) && g++ < 40000) {
      const seq = m.passSeq;
      for (let t = 0; t < 2; t++) prev[t] = ks[t].ai.passTo;
      const owner0 = m.ball.owner;
      stepMatch(m);
      for (let t = 0; t < 2; t++) {
        const k = ks[t], a = k.ai, holding = m.state === ST.PLAY && m.ball.owner === k && k.holding;
        if (holding) {
          if (!inHold[t]) { inHold[t] = true; holds++; cur[t] = a.passTo; fl[t] = 0; }
          else if (a.passTo !== cur[t]) { if (cur[t] !== null) { fl[t]++; flips++; } cur[t] = a.passTo; }   // (none yet: down from a dive)
        } else if (inHold[t]) {
          inHold[t] = false;
          if (fl[t] > 0) holdsFlipped++;
          if (owner0 === k && m.ball.owner !== k && m.passSeq !== seq && m.passFrom === k) {
            passes++;
            if (m.passTarget === a.passTo) toPlan++;
            if (m.passTarget === prev[t]) toPrev++;
          } else if (owner0 === k && m.ball.owner === null && m.ball.lastTouch === k && m.passSeq === seq) hoofs++;
        } else if (owner0 !== k && m.ball.owner !== k && a.passTo !== null && m.state === ST.PLAY) stale++;
      }
    }
    for (const k of ks) if (Object.keys(k.ai).join() !== shape0) shapeBad++;
  }
  need(holds >= 20 && passes >= 12, `${holds} keeper holds in 40 CPU matches: ${passes} passes, ${hoofs} hoofed`);
  need(toPlan === passes, `every keeper pass goes to his planned receiver: ${toPlan} / ${passes}`);
  need(toPrev >= passes * 0.9, `to the one planned the tick before (the arrow on screen): ${toPrev} / ${passes}`);
  need(holdsFlipped <= holds * 0.5, `the plan changed during ${holdsFlipped} of ${holds} holds (${flips} changes; the best target changed in about half the holds before, when he picked at the release)`);
  need(stale === 0, `the plan is cleared once he has let it go (${stale} ticks with a stale one)`);
  need(shapeBad === 0, `nothing added to the player's ai record (${shapeBad} changed)`);
  report('y', ok, `keeper distribution: ${R.join('; ')}`);
}

// ---- (z) deterministic math (docs/specs/phase7-3-deterministic-math.md) ---------------------------
// Rollback runs the same match on two computers, possibly in different engines, so nothing that
// feeds a match may use an engine-approximated Math function. (1) The guard: the source of every
// module the sim imports at run time or at load, and of everything that builds or writes into a
// match (weather, clubs, career, the online session, tournament, challenge and training logic),
// has no Math.sin / cos / tan / asin / acos / atan / atan2 / exp / log / log2 / log10 / pow /
// sinh / cosh / tanh / cbrt / hypot / expm1 / log1p, no ** and no other use of Math than a member
// access (an alias like `const M = Math` would hide one), outside src/sim/dmath.js. Comments are
// stripped first. (2) dmath against Math.* at many points (within 1e-14 relative; measured a few
// ulp) and on known values, its constants' bit patterns, and its recorded output bits (the same
// in every engine; tools/xengine_test.mjs checks them in a browser page too).
{
  const R = [];
  let ok = true;
  const need = (c, msg) => { R.push(`${c ? '' : 'NOT '}${msg}`); if (!c) ok = false; };
  const DM = await import('../src/sim/dmath.js');
  const { dmathHash } = await import('./xengine_fingerprint.mjs');
  const { readdirSync } = await import('node:fs');
  // (1) the import graph from the roots, through relative static imports. Presentation modules
  // reached only for a constant or a label (training's MARK and key names) are not followed: they
  // never write into a match.
  const SKIP = new Set(['src/scene.js', 'src/keys.js']);
  const roots = [
    ...readdirSync(resolve(ROOT, 'src/sim')).filter((f) => f.endsWith('.js')).map((f) => 'src/sim/' + f),
    'src/weather.js', 'src/teams/teams.js', 'src/career/flow.js', 'src/career/model.js', 'src/online/state.js',
    'src/online/rollback.js', 'src/tournament/logic.js', 'src/challenge/logic.js', 'src/training/logic.js',
    'src/possession.js',
  ];
  const seen = new Set(), todo = [...roots], hits = [];
  const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
  const BAD = /\bMath\s*\.\s*(sin|cos|tan|asin|acos|atan|atan2|exp|log|log2|log10|pow|sinh|cosh|tanh|cbrt|hypot|expm1|log1p)\b|\*\*|\bMath\b(?!\s*\.)|\bMath\s*\[/g;
  while (todo.length) {
    const rel = todo.pop();
    if (seen.has(rel)) continue;
    seen.add(rel);
    const src = readFileSync(resolve(ROOT, rel), 'utf8');
    for (const mm of src.matchAll(/(?:^|[;\s])(?:import|export)\s[^;]*?from\s*['"](\.[^'"]+)['"]|import\(\s*['"](\.[^'"]+)['"]\s*\)/g)) {
      const dep = resolve(dirname(resolve(ROOT, rel)), mm[1] || mm[2]).slice(ROOT.length + 1).split('\\').join('/');
      if (!SKIP.has(dep)) todo.push(dep);
    }
    if (rel === 'src/sim/dmath.js') continue;
    const lines = strip(src).split('\n');
    for (let i = 0; i < lines.length; i++) for (const b of lines[i].matchAll(BAD)) hits.push(`${rel}:${i + 1} ${b[0]}`);
  }
  need(seen.size >= 20 && seen.has('src/sim/match.js') && seen.has('src/sim/ai.js') && seen.has('src/weather.js') && seen.has('src/career/model.js'),
    `${seen.size} modules scanned`);
  need(hits.length === 0, `no engine-approximated Math outside dmath.js${hits.length ? ': ' + hits.slice(0, 8).join(', ') : ''}`);
  // the scan itself finds what it must (a planted line in each form)
  const plant = ['x = Math.sin(a);', 'y = Math . exp (b)', 'z = a ** 2;', 'const M = Math;', 'w = Math["cos"](a);'];
  need(plant.every((s) => strip(s).match(BAD) !== null) && strip('// Math.sin in a comment\n/* Math.log */ x = Math.sqrt(y);').match(BAD) === null,
    'the scan catches Math.sin, Math . exp, **, an alias and Math[...], not comments or Math.sqrt');

  // (2a) the constants' bit patterns (written as decimals in dmath.js)
  const bits = (v) => { f64[0] = v; return u32[1].toString(16).padStart(8, '0') + u32[0].toString(16).padStart(8, '0'); };
  const C = DM.DMATH_CONSTS, want = {
    INV_PIO2: '3fe45f306dc9c883', PIO2_1: '3ff921fb54400000', PIO2_2: '3dd0b4611a600000', PIO2_3: '3ba3198a2e037073',
    LOG2E: '3ff71547652b82fe', LN2_HI: '3fe62e42fee00000', LN2_LO: '3dea39ef35793c76', SQRT2: '3ff6a09e667f3bcd',
  };
  const badC = Object.keys(want).filter((k) => bits(C[k]) !== want[k]);
  need(badC.length === 0, `the constants' bit patterns${badC.length ? ': ' + badC.join(', ') : ''}`);
  // (2b) against Math.* (a seeded spread of points over each function's range)
  let s = 0x2468ace;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
  const worst = {};
  const cmp = (name, f, g, gen, n) => {
    let w = 0;
    for (let i = 0; i < n; i++) {
      const x = gen(), a = f(x), b = g(x);
      const e = a === b ? 0 : Math.abs(a - b) / Math.max(Math.abs(b), 1e-300);
      if (!(e <= w)) w = e;               // (NaN counts as the worst)
    }
    worst[name] = w;
  };
  cmp('sin', DM.sin, Math.sin, () => (rnd() * 2 - 1) * 6.5, 100000);
  cmp('cos', DM.cos, Math.cos, () => (rnd() * 2 - 1) * 6.5, 100000);
  cmp('sin 1e5', DM.sin, Math.sin, () => (rnd() * 2 - 1) * 1e5, 50000);
  cmp('cos 1e5', DM.cos, Math.cos, () => (rnd() * 2 - 1) * 1e5, 50000);
  cmp('sin tiny', DM.sin, Math.sin, () => (rnd() * 2 - 1) * 1e-6, 10000);
  cmp('exp', DM.exp, Math.exp, () => rnd() * 30 - 25, 100000);
  cmp('exp wide', DM.exp, Math.exp, () => rnd() * 1417 - 708, 50000);
  cmp('log', DM.log, Math.log, () => rnd() * 50, 100000);
  cmp('log wide', DM.log, Math.log, () => 2 ** (rnd() * 2040 - 1020) * (1 + rnd()), 50000);
  cmp('pow', (y) => DM.pow(2.55, y), (y) => Math.pow(2.55, y), () => rnd() * 10 - 5, 20000);
  cmp('pow 1.09', (y) => DM.pow(1.09, y), (y) => Math.pow(1.09, y), () => rnd() * 110 - 60, 20000);
  const worstAll = Math.max(...Object.values(worst));
  need(worstAll <= 1e-14, `within 1e-14 of Math.* (worst ${Object.entries(worst).map(([k, v]) => `${k} ${v.toExponential(1)}`).join(', ')})`);
  // (2c) known values and the edges
  const ulp1 = (a, b) => a === b || Math.abs(a - b) <= Math.abs(b) * 2.3e-16;
  const known = [
    ['sin 0', DM.sin(0), 0], ['cos 0', DM.cos(0), 1], ['exp 0', DM.exp(0), 1], ['log 1', DM.log(1), 0],
    ['sin pi/6', DM.sin(Math.PI / 6), 0.5], ['cos pi/3', DM.cos(Math.PI / 3), 0.5], ['sin pi/2', DM.sin(Math.PI / 2), 1],
    ['cos pi', DM.cos(Math.PI), -1], ['exp 1', DM.exp(1), Math.E], ['log 2', DM.log(2), Math.LN2], ['log 10', DM.log(10), Math.LN10],
    ['log e', DM.log(Math.E), 1], ['exp ln2', DM.exp(Math.LN2), 2], ['pow 2^0.5', DM.pow(2, 0.5), Math.SQRT2], ['pow 2^10', DM.pow(2, 10), 1024],
    ['sin 1e-300', DM.sin(1e-300), 1e-300],
  ];
  const badK = known.filter(([, a, b]) => !ulp1(a, b)).map(([k, a]) => `${k} = ${a}`);
  need(badK.length === 0, `${known.length} known values within 1 ulp${badK.length ? ': ' + badK.join(', ') : ''}`);
  const edges = [
    Object.is(DM.sin(-0), -0), Object.is(DM.sin(0), 0), DM.exp(-Infinity) === 0, DM.exp(Infinity) === Infinity, Number.isNaN(DM.exp(NaN)),
    DM.exp(710) === Infinity, DM.exp(-746) === 0, DM.exp(-745) > 0 && DM.exp(-745) < 1e-322, DM.log(0) === -Infinity, Number.isNaN(DM.log(-1)),
    DM.log(Infinity) === Infinity, Number.isNaN(DM.log(NaN)), ulp1(DM.log(5e-324), -744.4400719213812), Number.isNaN(DM.sin(Infinity)),
    Number.isNaN(DM.cos(NaN)), DM.pow(7, 0) === 1, DM.pow(1, 1e9) === 1, Number.isNaN(DM.pow(-2, 0.5)),
  ];
  need(edges.every((v) => v), `${edges.length} edge cases (+-0, infinities, NaN, overflow, subnormals)${edges.every((v) => v) ? '' : ': #' + edges.map((v, i) => v ? -1 : i).filter((i) => i >= 0).join(', #')}`);
  let idErr = 0;
  for (let i = 0; i < 2000; i++) {
    const x = (i - 1000) / 97;
    const sc = DM.sin(x) * DM.sin(x) + DM.cos(x) * DM.cos(x), el = DM.exp(DM.log(1 + i)) / (1 + i);
    idErr = Math.max(idErr, Math.abs(sc - 1), Math.abs(el - 1));
  }
  need(idErr <= 1e-14, `sin^2 + cos^2 = 1 and exp(log x) = x within ${idErr.toExponential(1)}`);
  // the allocation-free forms give the same bits as the plain functions
  const IO = new Float64Array(4);
  let formsBad = 0;
  for (let i = -3000; i <= 3000; i++) {
    const x = i === 0 ? -0 : i / 97.3 + (i % 7) * 1e-9;
    IO[0] = x; DM.sinCosAt(IO, 0, 1);
    if (!Object.is(IO[1], DM.sin(x)) || !Object.is(IO[2], DM.cos(x))) formsBad++;
    IO[0] = Math.abs(x) * 3.7 + 1e-3; DM.logAt(IO, 0, 3);
    if (!Object.is(IO[3], DM.log(IO[0]))) formsBad++;
  }
  need(formsBad === 0, `sinCosAt and logAt give the bits of sin, cos and log (${formsBad} differ)`);
  // (2d) the recorded bits (the same in every engine: tools/xengine_test.mjs DMATH_GOLDEN)
  const DMATH_GOLDEN = '4789e196 54044c11 b56390ff df9f2372 b8aa93f7 23a58235';
  const dh = dmathHash();
  need(dh === DMATH_GOLDEN, `dmath's output bits on the fixed grids: ${dh.split(' ')[0]}`);
  // (2e) the cost: a call each (printed, not a check)
  let acc = 0;
  const T = 2e6, tA = performance.now();
  for (let i = 0; i < T; i++) acc += DM.exp(-(i & 1023) / 128);
  const tB = performance.now();
  for (let i = 0; i < T; i++) acc += Math.exp(-(i & 1023) / 128);
  const tC = performance.now();
  R.push(`exp ${((tB - tA) / T * 1e6).toFixed(1)} ns a call (Math.exp ${((tC - tB) / T * 1e6).toFixed(1)})${acc > 0 ? '' : '.'}`);
  report('z', ok, `deterministic math: ${R.join('; ')}`);
}

// ---- (aa) the keeper comes out, reads lobs late, RUSH KEEPER (docs/specs/keeper-rush-chips.md) ------
// Scripted scenes (the pattern of (n)): everyone not in the scene parked on the far touchline.
{
  const R = [];
  let ok = true;
  const need = (cond, text) => { R.push(`${cond ? '' : 'NOT '}${text}`); if (!cond) ok = false; };
  const CY = FIELD.cy;
  const start = (seed, o) => {
    const m = createMatch({ difficulty: 'normal', seed, ...o });
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    return m;
  };
  const park = (m, keep) => {
    for (const p of m.players) {
      if (keep.includes(p)) continue;
      p.x = p.px = FIELD.x0 + 30 + p.idx * 12 + p.team.idx * 6; p.y = p.py = FIELD.y1 - 8; p.vx = 0; p.vy = 0;
    }
  };
  const place = (p, x, y, fx) => { p.x = p.px = x; p.y = p.py = y; p.vx = p.vy = 0; p.fx = fx; p.fy = 0; };
  const own = (m, p) => { const b = m.ball; b.owner = p; b.x = b.px = p.x + p.fx * 6; b.y = b.py = p.y; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p; };
  // A breakaway: team 0's player 3 (a human's, 1P) sprints at FIELD.x1 from 200 px out. cover: a
  // defender of theirs kept 40 px goal side of him, 6 px off his line. -> the keeper's rush flag
  // and his distance off his line when the carrier is 100 px out (or the scene ends).
  function run(seed, dy, cover) {
    const pad = makeInputSlot();
    const m = start(seed, { mode: '1p', ctrl0: pad });
    const t = m.teams[0], o = m.teams[1], p = t.players[3], k = o.players[0], d = o.players[1], GX = FIELD.x1;
    t.selected = 3;
    place(p, GX - 200, CY + dy, 1); place(k, GX - 26, CY, -1); own(m, p);
    let rushed = false, off = 0;
    for (let i = 0; i < 300 && m.ball.owner === p; i++) {
      const dx = GX - p.x, dyy = CY - p.y, dl = Math.hypot(dx, dyy);
      if (dl <= 100) { off = GX - k.x; break; }
      park(m, cover ? [p, k, d] : [p, k]);
      if (cover) place(d, p.x + dx / dl * 40 - dyy / dl * 6, p.y + dyy / dl * 40 + dx / dl * 6, -1);
      pad.mx = dx / dl; pad.my = dyy / dl; pad.sprint = true;
      stepMatch(m);
      if (k.ai.rush === 1) rushed = true;
      off = GX - k.x;
    }
    return { rushed, off };
  }
  {
    const a = [], c = [];
    for (let i = 0; i < 6; i++) { a.push(run(9100 + i * 7919, (i - 2.5) * 8, false)); c.push(run(9100 + i * 7919, (i - 2.5) * 8, true)); }
    need(a.every((r) => r.rushed && r.off >= 30), `breakaway (6 seeds, in from 200 px): the keeper rushes in ${a.filter((r) => r.rushed).length}/6, ` +
      `off his line with the carrier 100 px out ${a.map((r) => r.off.toFixed(0)).join(' / ')} px (>= 30)`);
    need(c.every((r) => !r.rushed && r.off <= KEEPER.lineMax + 1), `a defender in the way: rushes in ${c.filter((r) => r.rushed).length}/6, ` +
      `off his line ${c.map((r) => r.off.toFixed(0)).join(' / ')} px (<= lineMax ${KEEPER.lineMax})`);
    // a carrier out wide by the corner flag, running at the byline: no rush
    const pad = makeInputSlot();
    const m = start(9200, { mode: '1p', ctrl0: pad });
    const t = m.teams[0], p = t.players[3], k = m.teams[1].players[0], GX = FIELD.x1;
    t.selected = 3; place(p, GX - 90, FIELD.y0 + 12, 1); place(k, GX - 20, CY, -1); own(m, p);
    let wide = false;
    for (let i = 0; i < 70 && m.ball.owner === p; i++) { park(m, [p, k]); pad.mx = 1; pad.my = 0.1; stepMatch(m); if (k.ai.rush !== 0) wide = true; }
    need(!wide, `a carrier out wide running at the byline: no rush (${wide})`);
  }
  // The lob read: a chip from 100 px over a keeper held 40 px off his line until the strike: he
  // stands for lobRead x (1.6 - keeperRead) s, then backpedals no faster than backMul x his pace,
  // and it drops in; the same keeper 12 px off his line goes back at once and catches it.
  function lob(seed, koff) {
    const pad = makeInputSlot();
    const m = start(seed, { mode: '1p', ctrl0: pad });
    const t = m.teams[0], o = m.teams[1], p = t.players[3], k = o.players[0], b = m.ball, GX = FIELD.x1;
    t.selected = 3;
    const ticks = Math.round(0.6 * KICK.chargeTime / DT);
    for (let i = 0; i <= ticks; i++) {
      park(m, [p, k]); place(p, GX - 100, CY, 1); place(k, GX - koff, CY, -1);
      if (i === 0) own(m, p);
      pad.mx = 1; pad.my = 0; pad.shoot = pad.skill = i < ticks; pad.shootPressed = pad.skillPressed = i === 0;
      stepMatch(m);
    }
    pad.shoot = pad.skill = false;
    const x0 = k.x, sk = o.skill;
    let still = 0, vmax = 0, res = 'none', moved = false;
    for (let i = 0; i < 200; i++) {
      park(m, [p, k]);
      const s0 = m.score[0];
      stepMatch(m);
      if (!moved && Math.abs(k.x - x0) < 0.5) still = (i + 1) * DT; else moved = true;
      if (b.owner === null && (b.z > KEEPER.reachZ || b.vz > 0)) vmax = Math.max(vmax, Math.hypot(k.vx, k.vy));   // (while it is above him)
      if (m.score[0] > s0) { res = 'goal'; break; }
      if (b.owner === k) { res = 'saved'; break; }
      if (m.state !== ST.PLAY || b.owner !== null) { res = 'other'; break; }
    }
    return { still, vmax, res, read: KEEPER.lobRead * (1.6 - sk.keeperRead), slow: KEEPER.backMul * KEEPER.speed * sk.speed, lobShot: k.ai.lobShot };
  }
  {
    const far = lob(9300, 40), near = lob(9300, 12);
    need(far.still >= far.read - DT && far.vmax <= far.slow + 0.5 && far.res === 'goal',
      `a lob over a keeper 40 px out: he stands ${far.still.toFixed(2)} s (read ${far.read.toFixed(2)} s), backpedals at most ${far.vmax.toFixed(1)} px/s (backMul pace ${far.slow.toFixed(1)}), ${far.res}`);
    need(near.still < far.read && near.vmax > far.slow + 5 && near.res === 'saved',
      `the same chip at a keeper 12 px out: he moves after ${near.still.toFixed(2)} s, at up to ${near.vmax.toFixed(1)} px/s, ${near.res}`);
  }
  // RUSH KEEPER: a human holds SKILL while the other side has the ball. `who`: 'p1' (2 PLAYERS,
  // team 0 defends, its slot), 'p2' (2 PLAYERS, team 1 defends FIELD.x1, P2's slot), 'coop' (team
  // 0 with co-op's second human, ctrl0b, holding it; the carrier a third human's, so he stands). The carrier stands 80 px out facing goal; a
  // defender of the keeper's side is held in the corridor (so the breakaway rush stays out of it).
  function rushK(who, holdT, releaseT, ours) {
    const s0 = makeInputSlot(), s1 = makeInputSlot(), s2 = makeInputSlot();
    const m = who === 'coop' ? start(9400, { mode: '2p', ctrl0: s0, ctrl0b: s2, ctrl1: s1 }) : start(9400, { mode: '2p', ctrl0: s0, ctrl1: s1 });
    const dt = who === 'p2' ? m.teams[1] : m.teams[0], at = m.teams[1 - dt.idx];
    const k = dt.players[0], c = ours ? dt.players[3] : at.players[3], d = dt.players[1];
    const GX = ownGoalX(dt), sd = dt.side;
    const slot = who === 'p1' ? s0 : who === 'p2' ? s1 : s2;
    place(k, GX + sd * 14, CY, sd); place(c, GX + sd * 80, CY + 6, -sd); own(m, c);
    let reach = null, r2 = 0, after = 0, back = 0;
    for (let i = 0; i < 90; i++) {
      park(m, [k, c, d]); place(c, GX + sd * 80, CY + 6, -sd);
      place(d, GX + sd * 50, CY - 2, -sd);
      slot.skill = i * DT < holdT; slot.skillPressed = i === 0;
      stepMatch(m);
      if (k.ai.rush === 2) r2++;
      if (reach === null && Math.hypot(k.x - c.x, k.y - c.y) <= 10) reach = (i + 1) * DT;
      if (i * DT >= releaseT && k.ai.rush !== 2) after++;
      if (i * DT >= releaseT + 0.2 && (k.vx * sd) < 0) back++;
      if (m.ball.owner !== c) break;
    }
    return { reach, r2, after, back };
  }
  {
    const p1 = rushK('p1', 9, 99), p2 = rushK('p2', 9, 99), co = rushK('coop', 9, 99);
    need(p1.reach !== null && p1.reach <= 1.05 && p2.reach !== null && p2.reach <= 1.05 && co.reach !== null && co.reach <= 1.05,
      `RUSH KEEPER held: the keeper reaches a carrier 80 px out in ${[p1, p2, co].map((r) => (r.reach === null ? 'never' : r.reach.toFixed(2) + ' s')).join(' / ')} (P1, P2 in 2 PLAYERS, co-op's P2)`);
    const off = rushK('p1', 0, 0), rel = rushK('p1', 0.3, 0.3), own2 = rushK('p1', 9, 99, true);
    need(off.r2 === 0 && off.reach === null, `not held: no charge (${off.r2} ticks), he never reaches him`);
    need(rel.r2 > 0 && rel.after > 0 && rel.back > 0, `held 0.3 s then released: charging ${rel.r2} ticks, then back to his own play (${rel.after} ticks, heading back ${rel.back})`);
    need(own2.r2 === 0, `held while his own side has the ball: nothing (${own2.r2} ticks)`);
  }
  // the rush and lob state through the rollback codec: a match saved mid-rush, the fields
  // scrambled, restored: the same fields, and it plays on identically to an untouched twin
  {
    const mk = () => { const a = makeInputSlot(), b = makeInputSlot(); return { m: start(9500, { mode: '2p', ctrl0: a, ctrl1: b }), a }; };
    const A = mk(), B = mk();
    const prep = (X) => {
      const m = X.m, k = m.teams[0].players[0], c = m.teams[1].players[3];
      place(k, FIELD.x0 + 14, CY, 1); place(c, FIELD.x0 + 80, CY, -1); own(m, c);
      for (let i = 0; i < 20; i++) { X.a.skill = true; stepMatch(m); }
    };
    prep(A); prep(B);
    const kA = A.m.teams[0].players[0], kB = B.m.teams[0].players[0];
    kA.ai.lobShot = 7; kA.ai.lobT = 0.25; kB.ai.lobShot = 7; kB.ai.lobT = 0.25;
    const codec = createStateCodec(A.m), F = new Float64Array(codec.size);
    codec.save(A.m, F, 0);
    const before = [kA.ai.rush, kA.ai.rushT, kA.ai.lobShot, kA.ai.lobT].join();
    kA.ai.rush = 0; kA.ai.rushT = 0.75; kA.ai.lobShot = -1; kA.ai.lobT = 0.5;
    codec.restore(A.m, F, 0);
    const after = [kA.ai.rush, kA.ai.rushT, kA.ai.lobShot, kA.ai.lobT].join();
    let same = true;
    for (let i = 0; i < 240; i++) {
      A.a.skill = B.a.skill = i < 60; stepMatch(A.m); stepMatch(B.m);
      if (hashState(1, A.m) !== hashState(1, B.m)) { same = false; break; }
    }
    need(before === after && kA.ai.rush === kB.ai.rush && same && before.startsWith('2,'),
      `rollback codec: rush ${before} saved, scrambled and restored as ${after}; plays on identically to its twin for 240 ticks (${same})`);
  }
  report('aa', ok, `keeper rush, lob read, RUSH KEEPER: ${R.join('; ')}`);
}

// ---- (ab) quick matches: small 3V3 / 1V1 and quick (docs/specs/phase8-1-quick-matches.md) ---------
// Every trap the spec lists: the refusals; the parked players never touched (after every kick-off,
// every restart, free kick, penalty and the shoot-out: still p.off at the park spot, never the
// ball's owner, a pass's target, a free kick's or penalty's taker, a keeper's receiver or a human's
// selection); the shoot-out's takers (1V1 the same man, 3V3 slots 3 and 1); a 1V1 outfielder's pass
// with no one to take it (the knock ahead), the AI never passing to its keeper there; free kicks
// with a wall of one or two and fk.last in 1V1; golden goal (play goes on, a whistle, QUICK.golden
// s, the next goal ends it after its celebration with no kick-off, level again: the shoot-out);
// goal minutes 1..90 (a golden goal 90); a penalty in flight at 0:00 played out first; no NaN;
// deterministic; small 0 the same as no small.
{
  const R = [];
  let ok = true;
  const need = (cond, text) => { R.push(`${cond ? '' : 'NOT '}${text}`); if (!cond) ok = false; };
  const F0 = { ...FOUL };
  const ON = (m, p) => ((QUICK.on[m.small] >> p.idx) & 1) === 1;
  // the invariant, after every step: -> a count of breaches (and the first one's text in bad[0])
  const bad = [];
  const watch = (m) => {
    const fail = (t) => { if (bad.length < 3) bad.push(`tick ${m.tick} state ${m.state}: ${t}`); };
    for (const p of m.players) {
      if (ON(m, p)) { if (p.off) fail(`on player ${p.gi} off`); continue; }
      if (!p.off || p.x !== -400 || p.y !== -400) fail(`parked ${p.gi} at ${p.x},${p.y} off ${p.off}`);
      if (m.ball.owner === p) fail(`parked ${p.gi} on the ball`);
      if (m.passTarget === p) fail(`a pass to parked ${p.gi}`);
      if (m.fk !== null && m.fk !== undefined && m.fk.taker === p) fail(`parked ${p.gi} takes a free kick`);
      if (m.pk !== null && (m.state === ST.PENS || m.state === ST.PENALTY) && (m.pk.taker === p || m.pk.keeper === p)) fail(`parked ${p.gi} in a penalty`);
      if (p.team.selected === p.idx && p.team.ctrl !== null) fail(`parked ${p.gi} selected`);
      for (const q of m.players) if (q.cmd.passTo === p || q.ai.passTo === p) fail(`${q.gi} aims a pass at parked ${p.gi}`);
    }
  };
  const base = (o) => ({ difficulty: 'normal', quick: true, feel: true, fouls: true, celebrate: true, ...o });

  // refusals
  {
    const throws = (o) => { try { createMatch({ difficulty: 'normal', ...o }); return false; } catch (e) { return true; } };
    const r = [throws({ small: 3 }), throws({ small: 2, ctrl0: makeInputSlot(), ctrl0b: makeInputSlot() }), throws({ small: 1, lock: [3, -1], ctrl0: makeInputSlot() }),
      throws({ small: 2, bench: [[], []] }), throws({ small: 1, drill: { kind: 'x' } }), throws({ quick: true, drill: { kind: 'x' } }),
      throws({ quick: true, start: { half: 2 } })];
    const fine = [!throws({ small: 0 }), !throws({ small: null }), !throws({ small: 1 }), !throws({ small: 2, quick: true })];
    need(r.every(Boolean) && fine.every(Boolean), `refused: small 3, small with co-op, lock mode, a bench, a drill; quick with a drill or a second-half start (${r.join(' ')}); allowed: small 0 / null / 1, small with quick (${fine.join(' ')})`);
  }
  // small 0 and null are no small at all; quick off is no quick (whole matches, the same hash)
  {
    const h = [{}, { small: 0 }, { small: null }, { quick: false }].map((x) => play(createMatch({ mode: 'demo', difficulty: 'normal', seed: 8101, fouls: true, ...x })));
    need(h.every((v) => v === h[0]), `small 0 / null and quick false play the same match as without them (${h.length} hashes equal)`);
  }

  // whole quick matches: 1V1 and 3V3, CPU v CPU and a scripted human (auto-switch on), fouls on
  {
    let n = 0, golden = 0, so = 0, goals = 0, minBad = 0, gMin = 0, keeperPass = 0, selBad = 0, noShot = 0, loose = 0, pkTk = 0, fkN = 0, fkLast = 0;
    const takers = [new Set(), new Set(), new Set()];
    const hashes = [];
    for (const small of [1, 2]) {
      for (let s = 0; s < 6; s++) {
        const pad = makeInputSlot(), human = s >= 3;
        const ps = [{ s: 8201 + s * 37, hold: 0, slot: pad }];
        const m = createMatch(base({ mode: human ? '1p' : 'demo', seed: 8301 + s * 7919 + small, small, ctrl0: human ? pad : undefined, autoSwitch: [true, false] }));
        watch(m);
        let sawGolden = false, lastPkN = -1, looseT = 0, wasFk = false, fkTaker = null;
        const has = [0, 0];
        let guard = 0;
        while (!matchOver(m) && guard++ < 60 * 400) {
          if (human) drivePadsT(ps);
          stepMatch(m);
          watch(m);
          if (m.golden) sawGolden = true;
          if (m.state === ST.PLAY && m.ball.owner === null) { looseT += DT; if (looseT > 8) loose++; } else looseT = 0;
          if (m.state === ST.PLAY && m.ball.owner !== null) has[m.ball.owner.team.idx]++;
          if (small === 1) for (const p of m.players) if (!p.keeper && p.cmd.passTo !== null && p.cmd.passTo.keeper) keeperPass++;
          if (human && (m.teams[0].selected === undefined || !ON(m, m.teams[0].players[m.teams[0].selected]))) selBad++;
          if (m.state === ST.PENS && m.pk.n !== lastPkN && m.pk.phase === PK.AIM) { lastPkN = m.pk.n; takers[small].add(`${m.pk.kt}:${m.pk.taker.idx}`); }
          if (m.state === ST.PENALTY && m.pk.taker !== null && !ON(m, m.pk.taker)) pkTk++;
          const isFk = m.state === ST.DEAD && m.restart.kind === 1 && m.fk.phase === 2;
          if (isFk) fkTaker = m.fk.taker;
          if (wasFk && m.state === ST.PLAY) { fkN++; if (small === 1 ? m.fk.last !== null : m.fk.last !== fkTaker) fkLast++; }
          wasFk = isFk;
          if (!finite(m)) nanSeen++;
        }
        n++;
        if (sawGolden) golden++;
        if (m.pensDone) so++;
        if (!human && (m.shots[0] + m.shots[1] === 0 || Math.min(has[0], has[1]) < 0.15 * (has[0] + has[1]))) noShot++;
        const gl = m.glog;
        goals += gl.n;
        for (let k = 0; k < gl.n; k++) {
          if (gl.min[k] < 1 || gl.min[k] > 90 || (k > 0 && gl.min[k] < gl.min[k - 1])) minBad++;
          if (sawGolden && k === gl.n - 1 && !m.pensDone) { gMin++; if (gl.min[k] !== 90) minBad++; }
        }
        hashes.push(hashState(1, m));
      }
    }
    // determinism: the first 1V1 and 3V3 CPU matches again
    const again = [1, 2].map((small) => { const m = createMatch(base({ mode: 'demo', seed: 8301 + small, small, autoSwitch: [true, false] })); let g = 0; while (!matchOver(m) && g++ < 60 * 400) stepMatch(m); return hashState(1, m); });
    need(bad.length === 0, `${n} whole quick matches (1V1, 3V3; CPU v CPU and a scripted human; fouls, celebrations): the parked players never moved, never on the ball, never a pass's target or a keeper's receiver, never a taker, never selected (${bad.join(' | ') || 'none'})`);
    // a shoot-out in each format (level at the end of golden goal), the takers of every kick
    for (const small of [1, 2]) {
      const m = createMatch(base({ mode: 'demo', seed: 8351 + small, small }));
      let g = 0;
      while (m.state !== ST.PLAY && g++ < 600) { stepMatch(m); watch(m); }
      m.time = DT / 2; stepMatch(m); watch(m);
      m.time = DT / 2; stepMatch(m); watch(m);
      let lastPkN = -1;
      g = 0;
      while (!matchOver(m) && g++ < 60 * 200) {
        stepMatch(m); watch(m);
        if (m.state === ST.PENS && m.pk.n !== lastPkN && m.pk.phase === PK.AIM) { lastPkN = m.pk.n; takers[small].add(`${m.pk.kt}:${m.pk.taker.idx}`); }
      }
      if (m.pensDone) so++;
    }
    need(takers[1].size === 2 && [...takers[1]].every((t) => t.endsWith(':3')) && [...takers[2]].every((t) => /:(3|1)$/.test(t)) && takers[2].size === 4 && so >= 2,
      `${so} shoot-outs: 1V1 takers ${[...takers[1]].join(' ')} (slot 3 only), 3V3 ${[...takers[2]].join(' ')} (slots 3 and 1)`);
    need(golden > 0 && minBad === 0 && gMin > 0, `${goals} goals, minutes 1..90 in order (${minBad} bad); golden goal in ${golden}/${n}, ${gMin} golden goals read 90`);
    need(keeperPass === 0, `1V1: an outfielder never passes to his keeper (${keeperPass} ticks)`);
    need(selBad === 0, `a human's selection always on the pitch, auto-switch on (${selBad} ticks)`);
    need(noShot === 0 && loose === 0, `every CPU v CPU match has shots and each side the ball 15% of the time or more (${noShot} not); the ball never loose over 8 s in play (${loose} ticks)`);
    need(pkTk === 0 && fkLast === 0, `penalties taken by players on the pitch (${pkTk} not); ${fkN} free kicks: fk.last null in 1V1, the taker in 3V3 (${fkLast} not)`);
    need(again[0] === hashes[0] && again[1] === hashes[6], `deterministic: the same 1V1 and 3V3 matches twice (${again[0] === hashes[0]}, ${again[1] === hashes[6]})`);
  }

  // scenes: a match past its kick-off
  const live = (o) => {
    const m = createMatch(base({ mode: 'demo', ...o }));
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
    return m;
  };
  // team 0's slot 3 on the ball at (x, y) facing the goal it attacks; team 1's slot 3 sliding into
  // its back (fouls forced): -> the EV.FOUL tick or -1
  const foulAt = (m, x, y) => {
    const t0 = m.teams[0], d = t0.side, c = t0.players[3], s = m.teams[1].players[3];
    resetPlayer(c, x, y); c.fx = d; c.fy = 0;
    resetBall(m.ball, x + 3 * d, y); takeBall(m, c);
    resetPlayer(s, x - 11 * d, y);
    s.state = PS.SLIDE; s.stateT = 0; s.stateDur = PLAYER.slideTime; s.sdx = d; s.sdy = 0; s.fx = d; s.fy = 0;
    s.slideV0 = PLAYER.slideV0; s.slideV1 = PLAYER.slideV1; s.slideHit = false; s.slideFoul = false;
    for (let i = 0; i < 12 && m.state === ST.PLAY; i++) {
      stepMatch(m); watch(m);
      for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.FOUL) return i;
    }
    return -1;
  };
  const FORCE = { front: 1, side: 1, behind: 1, slowMul: 1, missMul: 1, wonMul: 1, standMul: 1, areaMul: 1 };
  try {
    Object.assign(FOUL, F0, FORCE, { wonMul: 0, standMul: 0 });
    // a free kick 100 px from goal: a wall of min(fkWallN, outfielders on) on the line to goal,
    // the parked players untouched, the kick taken (1V1: a knock ahead), fk.last as it should be
    const res = [];
    for (const small of [1, 2]) {
      const m = live({ seed: 8401 + small, small });
      const gx = oppGoalX(m.teams[0]), d = m.teams[0].side, x = gx - d * 100, y = FIELD.cy;
      const a = foulAt(m, x, y);
      let g = 0, tk = null;
      while (m.state === ST.DEAD && g++ < 60 * 12) { stepMatch(m); watch(m); if (m.fk.taker !== null) tk = m.fk.taker; if (m.fk.phase === 2 && m.ball.owner !== null) tk = m.ball.owner; }
      const rx = m.restart.x, ry = m.restart.y;
      // where the wall stood (sampled at the kick): the fouling side's outfielders fkDist toward goal
      const rd = Math.hypot(gx - rx, FIELD.cy - ry);
      res.push({ small, a, kind: m.restart.kind, played: m.state === ST.PLAY, last: m.fk.last, tk, rd });
    }
    // the wall itself: set up again and stop at the whistle
    const walls = [];
    for (const small of [1, 2]) {
      const m = live({ seed: 8411 + small, small });
      const gx = oppGoalX(m.teams[0]), d = m.teams[0].side;
      foulAt(m, gx - d * 100, FIELD.cy);
      let g = 0;
      while (m.state === ST.DEAD && m.fk.phase < 2 && g++ < 60 * 12) { stepMatch(m); watch(m); }
      for (let i = 0; i < 20; i++) { if (m.state !== ST.DEAD) break; stepMatch(m); watch(m); }
      const rx = m.restart.x, ry = m.restart.y, rd = Math.hypot(gx - rx, FIELD.cy - ry);
      const wx = rx + (gx - rx) / rd * FOUL.fkDist, wy = ry + (FIELD.cy - ry) / rd * FOUL.fkDist;
      let wall = 0;
      for (const q of m.teams[1].players) if (!q.keeper && !q.off && Math.hypot(q.x - wx, q.y - wy) < PLAYER.radius + 3) wall++;
      walls.push(wall);
    }
    need(res.every((r) => r.a >= 0 && r.played && r.tk !== null && ON({ small: r.small }, r.tk)) &&
      res[0].last === null && res[1].last === res[1].tk && walls[0] === 1 && walls[1] === Math.min(FOUL.fkWallN, 2) && bad.length === 0,
      `free kicks 100 px out: a wall of ${walls.join(' / ')} (1V1 / 3V3), taken (${res.map((r) => r.played).join(' / ')}), fk.last ${res[0].last === null ? 'null' : 'set'} in 1V1, the taker in 3V3 (${res[1].last === res[1].tk})`);

    // a penalty in a small match: the taker on the pitch, the parked players untouched; and in flight
    // at 0:00 it is played out first (in the period, and in golden goal)
    const flight = [];
    for (const g0 of [false, true]) {
      for (const small of [1, 2]) {
        const m = live({ seed: 8501 + small * 3 + (g0 ? 1 : 0), small });
        if (g0) { m.time = DT / 2; stepMatch(m); watch(m); }
        const wasGolden = m.golden;
        const gx = oppGoalX(m.teams[0]), d = m.teams[0].side;
        const a = foulAt(m, gx - d * 24, FIELD.cy - 6);
        let g = 0;
        while ((m.state === ST.DEAD || m.state === ST.PENALTY) && g++ < 60 * 12) { stepMatch(m); watch(m); }
        const tkOn = m.pk.taker !== null && ON(m, m.pk.taker);
        // in flight now (ST.PLAY): the clock to 0:00
        const inFlight = m.state === ST.PLAY && m.pk.flight;
        m.time = DT / 2;
        let endedEarly = false, whistles = 0;
        g = 0;
        while (m.pk.flight && g++ < 60 * 4) {
          stepMatch(m); watch(m);
          if (m.pk.flight && (m.state === ST.FULLTIME || m.golden !== wasGolden)) endedEarly = true;
        }
        // then: a goal (the celebration, then over) or no goal (golden goal starts, or it is over)
        g = 0;
        while (m.state !== ST.FULLTIME && !(m.golden && !wasGolden) && g++ < 60 * 10) { stepMatch(m); watch(m); }
        const after = m.state === ST.FULLTIME ? 'over' : m.golden && !wasGolden ? 'golden' : 'neither';
        flight.push({ a, tkOn, inFlight, endedEarly, after, wasGolden });
      }
    }
    need(flight.every((f) => f.a >= 0 && f.tkOn && f.inFlight && !f.endedEarly && f.after !== 'neither') && bad.length === 0,
      `penalties in 1V1 and 3V3 (in the period, then in golden goal): taken by a player on the pitch; in flight at 0:00 the kick is played out first, then ${flight.map((f) => f.after).join(' / ')}`);
  } finally { Object.assign(FOUL, F0); }

  // golden goal: level at 0:00, play goes on (no stoppage, the ball where it was), a whistle,
  // QUICK.golden s; the next goal: the celebration, then full time (no kick-off); level again:
  // the shoot-out
  {
    const m = live({ seed: 8601, small: 1 });
    m.score[0] = m.score[1] = 1;
    m.time = DT / 2;
    const bx = m.ball.x, st = m.state;
    stepMatch(m); watch(m);
    let wh = 0;
    for (let k = 0; k < m.ev.n; k++) if (m.ev.type[k] === EV.WHISTLE) wh++;
    const g1 = m.golden && m.state === ST.PLAY && st === ST.PLAY && Math.abs(m.time - QUICK.golden) < 1e-9 && wh === 1 && Math.abs(m.ball.x - bx) < 6;
    let g = 0, goalT = -1, kickoff = false, fullT = -1;
    while (!matchOver(m) && g++ < 60 * 90) {
      stepMatch(m); watch(m);
      if (m.state === ST.GOAL && goalT < 0) goalT = m.tick;
      if (goalT >= 0 && m.state === ST.KICKOFF) kickoff = true;
      if (m.state === ST.FULLTIME && fullT < 0) fullT = m.tick;
    }
    const cel = goalT >= 0 && fullT >= 0 && Math.abs((fullT - goalT) * DT - MATCH.celebrateDelay) < 2 * DT;
    // level again: a second match at the end of its golden goal
    const m2 = live({ seed: 8603, small: 2 });
    m2.time = DT / 2; stepMatch(m2); watch(m2);
    m2.time = DT / 2; stepMatch(m2); watch(m2);
    const full2 = m2.state === ST.FULLTIME && m2.pensDue;
    g = 0;
    while (!matchOver(m2) && g++ < 60 * 120) { stepMatch(m2); watch(m2); }
    need(g1 && goalT >= 0 && !kickoff && cel && m.glog.min[m.glog.n - 1] === 90 && full2 && m2.pensDone && m2.pk.winner >= 0 && bad.length === 0,
      `golden goal: play goes on (${g1}: state PLAY, ${QUICK.golden} s, ${wh} whistle, the ball where it was); the golden goal (${goalT >= 0}) ends it after the celebration (${cel}), no kick-off (${!kickoff}), minute ${m.glog.min[m.glog.n - 1]}; level again: full time and the shoot-out (${full2}, won by ${m2.pk.winner})`);
  }

  // the 1V1 knock: a human outfielder passing with no one ahead plays it on at QUICK.knock
  {
    const pad = makeInputSlot();
    const m = live({ mode: '1p', seed: 8701, small: 1, ctrl0: pad });
    const t = m.teams[0], p = t.players[3], d = t.side;
    resetPlayer(p, FIELD.cx, FIELD.cy); p.fx = d; p.fy = 0;
    const o = m.teams[1].players[3]; resetPlayer(o, FIELD.cx - d * 60, FIELD.cy + 40);
    resetBall(m.ball, FIELD.cx + 3 * d, FIELD.cy); takeBall(m, p); t.selected = 3;
    pad.mx = d; pad.my = 0; pad.pass = true; pad.passPressed = true;
    let v = 0, tgt = null;
    for (let i = 0; i < 20; i++) {
      stepMatch(m); watch(m); pad.passPressed = false; pad.pass = false;
      if (m.ball.owner === null) { v = Math.hypot(m.ball.vx, m.ball.vy); tgt = m.passTarget; break; }
    }
    need(v > QUICK.knock * 0.8 && v < QUICK.knock * 1.15 && m.ball.vx * d > 0 && (tgt === null || !tgt.keeper),
      `1V1: a pass with no one to take it is a knock ahead at ${v.toFixed(1)} px/s (QUICK.knock ${QUICK.knock}), forward, to no one (${tgt === null})`);
  }
  report('ab', ok && nanSeen === 0, `quick matches: ${R.join('; ')}`);
}

console.log(`${failed ? 'FAILED' : 'ALL PASSED'}: ${failed} check(s) failed, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
