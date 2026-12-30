// Long shots against the keeper (docs/specs/keeper-long-shots.md): seeded scenes through a human
// input slot (the pattern of tools/chip_measure.mjs), the keeper's AI free.
//   node tools/shot_measure.mjs            (npm run measure:shots)  the full sample, about 1 min
//   node tools/shot_measure.mjs --quick    a third of the sample, for iterating (about 20 s)
//   node tools/shot_measure.mjs --alt      another seed set (with or without --quick), to see the noise
//   node tools/shot_measure.mjs --today    the exact sample behind the spec's "Today" table
// Not a pass/fail: it prints the numbers and, for each of the spec's targets, MET or MISSED. It
// reads only fields every build has (the score, ball.x / y / owner / lastTouch / shotId, the
// keeper's x / y / state / lastShotRolled), so the same file measures the game before the change.
//
// Scenes (the striker is team 0's player 3, attacking FIELD.x1 in the first half; the keeper is
// team 1's player 0; everyone else is parked on the far touchline before every step):
//   1 the spec's table: a standing striker d px out (90 / 130 / 170 / 210 / 250; the halfway line
//     is 224), straight out and 30 px off centre, holding RIGHT and UP or DOWN (a corner shot) at
//     charge 0.4 / 0.7 / 1.0; the keeper placed where he stands for that ball, then free. 360 shots
//     for each corner and offset: 1440 a cell (--quick 480), every shot its own match seed. For the
//     2 PLAYERS keeper (the `mate` profile, as online: team 1 is a second human who touches
//     nothing) and the 1 PLAYER EASY / NORMAL / HARD CPU keepers.
//   2 the same struck straight (RIGHT only), mate and NORMAL keepers, 130-250 px: 240 a cell.
//   3 a moving striker: from (d + 100) px out he sprints straight at goal (as chip_measure's
//     breakaway scene does), and at d = 170 / 210 px he winds up a corner shot at 0.7 / 1.0, still
//     running (sprint let go, as there); mate and NORMAL keepers: 480 a cell.
// After the strike: up to 5 s, ending at a goal, the keeper holding it (held), the keeper touching
// it loose (a new shotId, last touch his: parried), out of play or anyone else on it (off target).
// "On target" = goal, held or parried (a slow shot going wide that he gathers counts as held).
// "When it passes him": the first tick the ball reaches his depth (ball.x >= keeper.x) or he
// touches it: his state then (standing = PS.NORMAL, diving = PS.DIVE, on the ground = PS.RECOVER;
// a catch that stands him up counts as diving), and how far his y is from the ball's: "short" if
// he is still on the side he started from, "past" if he has gone beyond it. A dive's lead = the
// time from the start of his last dive to that tick.
//
// Noise, measured on v31 (the default seeds against --alt): the goal share of the on-target shots
// moved by at most 4 points in a cell (median 1) over the cells with 200+ shots on target, and by
// 8 in the thinnest (EASY, 170 px, 1.0: 115 on target; a 1.0 shot from 90-170 px is 2-33% on
// target). --quick: at most 7 points (median 2) over the cells with 100+ on target. The scenes
// are four fixed geometries a cell, so what is sampled is the game's randomness (the strike's
// error, the keeper's read and his hands), not the striker's position.
// --today: 60 seeds, the four shots of a seed sharing one match seed (240 a cell), the sample of
// the spec's "Today" table, which it reproduces exactly; much noisier (against --today --alt: up
// to 17 points, median 4, over the cells with 100+ on target).

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PS } from '../src/sim/defs.js';
import { FIELD, DT, KICK, KEEPER } from '../src/config.js';

const argv = process.argv, QUICK = argv.includes('--quick'), ALT = argv.includes('--alt'), TODAY = argv.includes('--today');
const S = TODAY ? 60 : QUICK ? 120 : 360;
const SEED0 = ALT ? 100000 : 0;
// the match seed of shot s in a cell (ci = which corner / offset): every shot its own; --today
// gives the four of a seed the same one, as the script behind the spec's "Today" table did
const seedOf = (s, ci, d) => (TODAY ? s * 7 + d : (s * 4 + ci) * 7 + d);
const CY = FIELD.cy, GX = FIELD.x1;
const DS = [90, 130, 170, 210, 250], CH = [0.4, 0.7, 1.0];
// "within 5 points of today" (the 90 px target): v31's shares, measured with the full sample
const TODAY90 = { mate: { 0.4: 91.8, 0.7: 98.5 }, normal: { 0.4: 87.4, 0.7: 98.5 } };

function start(seed, two, diff) {
  const p0 = makeInputSlot(), p1 = makeInputSlot();
  const m = createMatch(two ? { mode: '2p', difficulty: 'normal', seed, ctrl0: p0, ctrl1: p1 } : { mode: '1p', difficulty: diff, seed, ctrl0: p0 });
  let g = 0;
  while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
  return { m, p0 };
}
function park(m, keep) {
  for (const p of m.players) {
    if (keep.includes(p)) continue;
    p.x = p.px = FIELD.x0 + 30 + p.idx * 12 + p.team.idx * 6; p.y = p.py = FIELD.y1 - 8; p.vx = 0; p.vy = 0;
  }
}
// where the keeper stands for a ball d px out (ai.js keeperThink's last block)
function normalOff(d) { return Math.min(Math.max(d < 60 ? d * 0.45 : d * 0.2, KEEPER.lineMin), KEEPER.lineMax); }
function place(p, x, y, fx) { p.x = p.px = x; p.y = p.py = y; p.vx = p.vy = 0; p.fx = fx; p.fy = 0; }
function placeKeeper(k, d, dy) { const dist = Math.hypot(d, dy), o = normalOff(dist); place(k, GX - o * d / dist, CY + dy * o / dist, -1); }

// After the strike: follow the ball for up to 5 s. -> { res, rolled, st, s, lead }
//   res 'goal' | 'held' | 'parry' | 'off'; rolled: he touched it and lost the roll;
//   st: his state when it passed him; s: px past the ball's line (< 0: short of it);
//   lead: s from the start of his last dive to then (-1: no dive before it)
function flight(m, keep, k) {
  const b = m.ball, s0 = m.score[0] + m.score[1], sid = b.shotId, ky0 = k.y;
  let res = 'off', st = -1, s = 0, lead = -1, diveAt = k.state === PS.DIVE ? 0 : -1, prev = k.state;
  for (let i = 1; i <= 300; i++) {
    park(m, keep);
    stepMatch(m);
    if (k.state === PS.DIVE && prev !== PS.DIVE) diveAt = i;
    if (m.score[0] + m.score[1] > s0) res = 'goal';
    else if (b.owner === k) res = 'held';
    else if (b.shotId !== sid && b.owner === null && b.lastTouch === k) res = 'parry';
    else if (m.state !== ST.PLAY || b.owner !== null) res = 'off';
    else res = '';
    if (st < 0 && (b.x >= k.x || res === 'held' || res === 'parry' || k.lastShotRolled === sid)) {
      st = res === 'held' && prev === PS.DIVE ? PS.DIVE : k.state;   // a catch stands him up
      const need = b.y - ky0, dir = need > 0 ? 1 : need < 0 ? -1 : (k.y >= ky0 ? 1 : -1);
      s = (k.y - b.y) * dir;
      lead = diveAt >= 0 ? (i - diveAt) * DT : -1;
    }
    prev = k.state;
    if (res !== '') break;
  }
  if (res === '') res = 'off';
  return { res, rolled: k.lastShotRolled === sid, st, s, lead };
}

// 1 / 2: a standing striker d px out, dy off centre, holding RIGHT and `corner` (1 DOWN, -1 UP, 0)
function standing({ seed, d, dy, charge, corner, two, diff }) {
  const { m, p0: pad } = start(seed, two, diff);
  const team = m.teams[0], p = team.players[3], k = m.teams[1].players[0], b = m.ball, keep = [p, k];
  team.selected = 3;
  placeKeeper(k, d, dy);
  const ticks = Math.max(1, Math.round(charge * KICK.chargeTime / DT));
  for (let i = 0; i <= ticks; i++) {
    park(m, keep); place(p, GX - d, CY + dy, 1);
    if (i === 0) { b.owner = p; b.x = b.px = p.x + 6; b.y = b.py = p.y; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p; }
    pad.mx = 1; pad.my = corner;
    pad.shoot = i < ticks; pad.shootPressed = i === 0;
    stepMatch(m);
  }
  pad.shoot = false; pad.mx = pad.my = 0;
  return flight(m, keep, k);
}

// 3: a moving striker, sprinting in from (d + 100) px; at d px out he winds up, still running
function moving({ seed, d, dy, charge, corner, two, diff }) {
  const { m, p0: pad } = start(seed, two, diff);
  const team = m.teams[0], p = team.players[3], k = m.teams[1].players[0], b = m.ball, keep = [p, k];
  team.selected = 3;
  place(p, GX - d - 100, CY + dy, 1);
  placeKeeper(k, d + 100, dy);
  b.owner = p; b.x = b.px = p.x + 6; b.y = b.py = p.y; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p;
  const ticks = Math.max(1, Math.round(charge * KICK.chargeTime / DT));
  let ct = -1, at = 0;
  for (let i = 0; i < 600; i++) {
    park(m, keep);
    if (ct < 0 && GX - p.x <= d) ct = 0;
    pad.mx = 1; pad.my = ct >= 0 ? corner : 0; pad.sprint = ct < 0;
    pad.shoot = ct >= 0 && ct < ticks; pad.shootPressed = ct === 0;
    at = GX - p.x;
    stepMatch(m);
    if (b.owner !== p) {
      if (ct < 0 || b.owner !== null) return { res: 'lost' };
      break;
    }
    if (ct >= 0) ct++;
  }
  pad.shoot = pad.sprint = false; pad.mx = pad.my = 0;
  const r = flight(m, keep, k);
  r.at = at;
  return r;
}

// ---- tallies ---------------------------------------------------------------------------------------
function cell() {
  return { n: 0, on: 0, goal: 0, held: 0, parry: 0, nr: 0, beat: 0, stand: 0, dive: 0, ground: 0,
    shortN: 0, shortS: 0, pastN: 0, pastS: 0, pastR: 0, leads: [], at: 0, lost: 0 };
}
function add(c, r) {
  c.n++;
  if (r.res === 'lost') { c.lost++; return; }
  if (r.at !== undefined) c.at += r.at;
  if (r.res === 'off') return;
  c.on++;
  if (r.res === 'held') c.held++;
  else if (r.res === 'parry') c.parry++;
  else { c.goal++; if (r.rolled) c.beat++; else c.nr++; }
  if (r.st === PS.DIVE) c.dive++; else if (r.st === PS.RECOVER) c.ground++; else if (r.st === PS.NORMAL) c.stand++;
  if (r.s > 0) { c.pastN++; c.pastS += r.s; if (r.s > KEEPER.diveCatchR) c.pastR++; } else { c.shortN++; c.shortS -= r.s; }
  if (r.lead >= 0) c.leads.push(r.lead);
}
function merge(cs) {
  const o = cell();
  for (const c of cs) for (const key in o) { if (key === 'leads') o.leads.push(...c.leads); else o[key] += c[key]; }
  return o;
}
const pc = (a, n) => (n ? (100 * a / n).toFixed(0) + '%' : '-');
const P = (a, n, w = 4) => pc(a, n).padStart(w);
const share = (a, n) => (n ? 100 * a / n : NaN);
const px = (sum, n) => (n ? (sum / n).toFixed(0) : '-');
function quant(a, q) { if (!a.length) return NaN; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; }
const sec = (v) => (Number.isNaN(v) ? '  - ' : v.toFixed(2));

// ---- 1: the spec's table ---------------------------------------------------------------------------
const t0 = Date.now();
const KEEPERS = [
  { key: 'mate', label: '2 PLAYERS / online keeper (mate)', two: true, diff: 'normal' },
  { key: 'easy', label: '1 PLAYER, EASY keeper', two: false, diff: 'easy' },
  { key: 'normal', label: '1 PLAYER, NORMAL keeper', two: false, diff: 'normal' },
  { key: 'hard', label: '1 PLAYER, HARD keeper', two: false, diff: 'hard' },
];
const T = {};   // T[key][d][charge] = cell
console.log(`1  corner shots (RIGHT + UP or DOWN), a standing striker straight out and 30 px off centre: ${S * 4} shots a cell`);
console.log('   shares of the on-target shots; "beaten" = he got a hand to it and lost the roll');
for (const K of KEEPERS) {
  T[K.key] = {};
  for (const d of DS) {
    T[K.key][d] = {};
    for (const charge of CH) {
      const c = cell();
      for (let s = SEED0 + 1; s <= SEED0 + S; s++) {
        let ci = 0;
        for (const corner of [1, -1]) for (const dy of [0, 30]) add(c, standing({ seed: seedOf(s, ci++, d), d, dy, charge, corner, two: K.two, diff: K.diff }));
      }
      T[K.key][d][charge] = c;
    }
  }
  console.log(`\n== ${K.label}`);
  console.log('  dist chg | on tgt | GOAL held parry | goals: not reached, beaten || when it passes him: standing diving on-ground | short of it: share, px | past it: share, px, >' + KEEPER.diveCatchR + ' px | dived: lead s (median, 10-90%)');
  for (const d of DS) for (const charge of CH) {
    const c = T[K.key][d][charge];
    console.log(`  ${String(d).padStart(4)} ${charge.toFixed(1)} |  ${P(c.on, c.n)}  | ${P(c.goal, c.on)} ${P(c.held, c.on)} ${P(c.parry, c.on)} |     ${P(c.nr, c.goal)}  ${P(c.beat, c.goal)}     ||` +
      `         ${P(c.stand, c.on)}   ${P(c.dive, c.on)}    ${P(c.ground, c.on)}     |      ${P(c.shortN, c.on)} ${px(c.shortS, c.shortN).padStart(3)}     |   ${P(c.pastN, c.on)} ${px(c.pastS, c.pastN).padStart(3)} ${P(c.pastR, c.on)}  |` +
      `  ${P(c.leads.length, c.on)} ${sec(quant(c.leads, 0.5))} (${sec(quant(c.leads, 0.1))}-${sec(quant(c.leads, 0.9))})`);
  }
}

// ---- 2: struck straight ----------------------------------------------------------------------------
const S2 = Math.max(10, Math.round(S / 3));
console.log(`\n2  struck straight (RIGHT only), standing striker, straight out and 30 px off centre: ${S2 * 2} shots a cell`);
console.log('   goal share of the on-target shots (on target of all; on the ground when it passes him)');
for (const K of [KEEPERS[0], KEEPERS[2]]) {
  console.log(`   ${K.label}`);
  for (const d of [130, 170, 210, 250]) {
    const cells = [];
    for (const charge of CH) {
      const c = cell();
      for (let s = SEED0 + 1; s <= SEED0 + S2; s++) for (const dy of [0, 30]) add(c, standing({ seed: seedOf(s, dy ? 1 : 0, d) + 3, d, dy, charge, corner: 0, two: K.two, diff: K.diff }));
      cells.push(`${charge.toFixed(1)}: ${P(c.goal, c.on)} (${P(c.on, c.n)}; ${P(c.ground, c.on)})`);
    }
    console.log(`     ${String(d).padStart(3)} px | ${cells.join(' | ')}`);
  }
}

// ---- 3: a moving striker ---------------------------------------------------------------------------
const S3 = Math.max(10, Math.round(S / 3));
console.log(`\n3  moving striker: sprinting in, a corner shot wound up at 170 / 210 px, still running: ${S3 * 4} shots a cell`);
console.log('   struck from (mean px) | on tgt | GOAL held parry | when it passes him: standing diving on-ground | past it >' + KEEPER.diveCatchR + ' px');
for (const K of [KEEPERS[0], KEEPERS[2]]) {
  console.log(`   ${K.label}`);
  for (const d of [170, 210]) for (const charge of [0.7, 1.0]) {
    const c = cell();
    for (let s = SEED0 + 1; s <= SEED0 + S3; s++) {
      let ci = 0;
      for (const corner of [1, -1]) for (const dy of [0, 30]) add(c, moving({ seed: seedOf(s, ci++, d) + 5, d, dy, charge, corner, two: K.two, diff: K.diff }));
    }
    const lost = c.lost ? ` (lost before the strike ${c.lost})` : '';
    console.log(`     ${d} ${charge.toFixed(1)}: ${px(c.at, c.n - c.lost).padStart(3)} px |  ${P(c.on, c.n - c.lost)}  | ${P(c.goal, c.on)} ${P(c.held, c.on)} ${P(c.parry, c.on)} |` +
      `         ${P(c.stand, c.on)}   ${P(c.dive, c.on)}    ${P(c.ground, c.on)}     |  ${P(c.pastR, c.on)}${lost}`);
  }
}

// ---- 4: the spec's targets ---------------------------------------------------------------------------
console.log('\ntargets (docs/specs/keeper-long-shots.md; goals as a share of on-target corner shots, table 1):');
const tg = (ok, text) => console.log(`${ok ? 'MET    ' : 'MISSED '} ${text}`);
const g = (key, d, ch) => share(T[key][d][ch].goal, T[key][d][ch].on);
const gs = (key, d, ch) => pc(T[key][d][ch].goal, T[key][d][ch].on);
for (const key of ['mate', 'normal']) {
  const who = key === 'mate' ? 'mate  ' : 'NORMAL';
  tg([210, 250].every((d) => g(key, d, 1.0) >= 15 && g(key, d, 1.0) <= 25),
    `${who} 210 and 250 px, charge 1.0: 15-25% each (${gs(key, 210, 1.0)}, ${gs(key, 250, 1.0)})`);
  tg([210, 250].every((d) => g(key, d, 0.7) <= 30),
    `${who} 210 and 250 px, charge 0.7: at most 30% each (${gs(key, 210, 0.7)}, ${gs(key, 250, 0.7)})`);
  const rise = [];
  // (170 px at charge 1.0 is left out: struck from there at full power the ball arrives at the
  // height of the bar, so nearly none can go in whatever the keeper does: 1-2% on v31 and after)
  for (const ch of CH) {
    for (const d1 of [170, 210]) for (const d2 of [210, 250]) {
      if (ch === 1.0 && d1 === 170) continue;
      if (d2 > d1 && g(key, d2, ch) > g(key, d1, ch) + 5) rise.push(`${ch.toFixed(1)}: ${d1} ${gs(key, d1, ch)} -> ${d2} ${gs(key, d2, ch)}`);
    }
  }
  tg(rise.length === 0, `${who} from 170 px out, the same charge, goals never rise with distance by more than 5 points (170 px at 1.0 left out: bar height) ` +
    `(${CH.map((ch) => `${ch.toFixed(1)}: ${[170, 210, 250].map((d) => gs(key, d, ch)).join(' ')}`).join('; ')})` + (rise.length ? `; rises ${rise.join(', ')}` : ''));
  tg(g(key, 130, 0.7) >= 30 && g(key, 130, 0.7) <= 50, `${who} 130 px, charge 0.7: 30-50% (${gs(key, 130, 0.7)})`);
  const t90 = [0.4, 0.7].map((ch) => Math.abs(g(key, 90, ch) - TODAY90[key][ch]) <= 5);
  tg(t90[0] && t90[1], `${who} 90 px, charge 0.4 and 0.7: within 5 points of v31 (${g(key, 90, 0.4).toFixed(1)}% v ${TODAY90[key][0.4]}%, ${g(key, 90, 0.7).toFixed(1)}% v ${TODAY90[key][0.7]}%)`);
  const long = merge([210, 250].flatMap((d) => CH.map((ch) => T[key][d][ch])));
  const lc = [210, 250].flatMap((d) => CH.map((ch) => share(T[key][d][ch].ground, T[key][d][ch].on)));
  tg(lc.every((v) => v < 10), `${who} on-target shots from 210 and 250 px: on the ground (PS.RECOVER) when it passes him in under 10%, every charge ` +
    `(${lc.map((v) => v.toFixed(0) + '%').join(' ')}: 210 then 250 px, 0.4 / 0.7 / 1.0; all ${pc(long.ground, long.on)} of ${long.on})`);
}
const order = [];
let orderOk = true;
for (const d of [130, 170, 210, 250]) {
  const e = merge(CH.map((ch) => T.easy[d][ch])), n = merge(CH.map((ch) => T.normal[d][ch])), h = merge(CH.map((ch) => T.hard[d][ch]));
  const ok = share(e.goal, e.on) > share(n.goal, n.on) && share(n.goal, n.on) > share(h.goal, h.on);
  if (!ok) orderOk = false;
  order.push(`${d} px ${pc(e.goal, e.on)} / ${pc(n.goal, n.on)} / ${pc(h.goal, h.on)}${ok ? '' : ' x'}`);
}
tg(orderOk, `EASY lets in more than NORMAL, HARD fewer, at every distance from 130 px (all charges; EASY / NORMAL / HARD: ${order.join(', ')})`);
console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);
