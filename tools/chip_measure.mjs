// Chips against the keeper (docs/specs/keeper-rush-chips.md): seeded scenes through a human input
// slot (the pattern of tools/engine_test.mjs check n's strike helper), the keeper's AI free.
//   node tools/chip_measure.mjs            (npm run measure:chips)
// Not a pass/fail: it prints the numbers and, for each of the spec's targets, MET or MISSED.
// It reads only fields every build has, so the same file measures the game before the change
// (the rush lines then read "-").
//
// Scenes (the attacker is team 0's player 3, attacking FIELD.x1 in the first half; everyone not
// in the scene is parked on the far touchline before every step):
//   1 the spec's table: a stationary attacker d px straight out (dy within 8 px), the keeper
//     starting where he stands for that ball (KEEPER.lineMin..lineMax), a chip at each charge;
//     24 seeds a cell.
//   1b the same with the keeper held 30 / 40 / 50 px off his line until the strike (come out), 70-200 px.
//   2 normally placed (no rush): the same from 70-200 px with a defender of theirs held in the
//     corridor (16 px off the line to goal, half way): chips straight at goal v driven shots for a
//     corner, every charge 0.2-1.0.
//   3 a breakaway: the attacker sprints in from 200 px out (dy within 25 px), the keeper starting
//     on his normal spot; at 60-140 px out he winds up and shoots (a chip at 0.4 / 0.6 / 0.8, or a
//     driven shot for a corner at 0.5 / 0.8). The keeper's distance off his line at the strike.
//   4 RUSH KEEPER held: 2 PLAYERS, the defending human (team 0) holds SKILL from the start against
//     team 1's attacker standing 80 px out: the time for the keeper to reach him (within 10 px);
//     and a chip (0.4 / 0.6 / 0.8) struck once the keeper is 20 px off his line.

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST } from '../src/sim/defs.js';
import { FIELD, DT, KICK, KEEPER } from '../src/config.js';

const CY = FIELD.cy;
let rs = 12345;
const rnd = () => { rs = (Math.imul(rs, 1103515245) + 12345) >>> 0; return (rs >>> 8) / 16777216; };
const pct = (a, n) => (n ? (100 * a / n).toFixed(0) + '%' : '-');

function start(seed, two) {
  const p0 = makeInputSlot(), p1 = makeInputSlot();
  const m = createMatch(two ? { mode: '2p', difficulty: 'normal', seed, ctrl0: p0, ctrl1: p1 } : { mode: '1p', difficulty: 'normal', seed, ctrl0: p0 });
  let g = 0;
  while (m.state !== ST.PLAY && g++ < 600) stepMatch(m);
  return { m, p0, p1 };
}
function park(m, keep) {
  for (const p of m.players) {
    if (keep.includes(p)) continue;
    p.x = p.px = FIELD.x0 + 30 + p.idx * 12 + p.team.idx * 6; p.y = p.py = FIELD.y1 - 8; p.vx = 0; p.vy = 0;
  }
}
// where the keeper stands for a ball d px out (ai.js keeperThink's last block, the same before and after)
function normalOff(d) { return Math.min(Math.max(d < 60 ? d * 0.45 : d * 0.2, KEEPER.lineMin), KEEPER.lineMax); }
function place(p, x, y, fx) { p.x = p.px = x; p.y = p.py = y; p.vx = p.vy = 0; p.fx = fx; p.fy = 0; }
// after the strike: up to 4 s of flight -> 'goal' | 'saved' | 'out' | 'other'
function flight(m, keep, k, hold) {
  const s0 = m.score[0] + m.score[1];
  for (let i = 0; i < 240; i++) {
    park(m, keep); if (hold) hold();
    stepMatch(m);
    if (m.score[0] + m.score[1] > s0) return 'goal';
    if (m.ball.owner === k) return 'saved';
    if (m.state !== ST.PLAY) return 'out';
    if (m.ball.owner !== null) return 'other';
  }
  return 'other';
}
const isRush = (k) => (k.ai.rush === undefined ? null : k.ai.rush);

// ---- 1 / 2: a stationary strike ------------------------------------------------------------------
function standing({ seed, d, dy, charge, chip, corner = 0, cover = false, koff = 0 }) {
  const { m, p0: pad } = start(seed, false);
  const team = m.teams[0], opp = m.teams[1], p = team.players[3], k = opp.players[0], b = m.ball;
  const GX = FIELD.x1, def = opp.players[1];
  const keep = cover ? [p, k, def] : [p, k];
  const hold = cover ? () => { place(def, GX - d * 0.5, CY + dy * 0.5 + 16, -1); } : null;
  team.selected = 3;
  place(k, GX - normalOff(d), CY + dy * normalOff(d) / d, -1);
  const ticks = Math.max(1, Math.round(charge * KICK.chargeTime / DT));
  let off = 0;
  for (let i = 0; i <= ticks; i++) {
    park(m, keep); if (hold) hold();
    place(p, GX - d, CY + dy, 1);
    if (i === 0) { b.owner = p; b.x = b.px = p.x + 6; b.y = b.py = p.y; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p; }
    if (koff > 0) place(k, GX - koff, CY + dy * koff / d, -1);
    pad.mx = 1; pad.my = corner;
    pad.shoot = i < ticks; pad.shootPressed = i === 0;
    pad.skill = chip && i < ticks; pad.skillPressed = chip && i === 0;
    off = GX - k.x;
    stepMatch(m);
    if (b.owner !== p && b.owner !== null) return { res: 'smothered', off };
  }
  pad.shoot = pad.skill = false; pad.mx = pad.my = 0;
  return { res: flight(m, keep, k, hold), off };
}

// ---- 3: a breakaway --------------------------------------------------------------------------------
function breakaway({ seed, D, dy, charge, chip, corner }) {
  const { m, p0: pad } = start(seed, false);
  const team = m.teams[0], opp = m.teams[1], p = team.players[3], k = opp.players[0], b = m.ball;
  const GX = FIELD.x1, keep = [p, k];
  team.selected = 3;
  place(p, GX - 200, CY + dy, 1);
  place(k, GX - normalOff(200), CY + dy * normalOff(200) / 200, -1);
  b.owner = p; b.x = b.px = p.x + 6; b.y = b.py = p.y; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p;
  let ct = -1, off = 0, rushed = false;
  const ticks = Math.max(1, Math.round(charge * KICK.chargeTime / DT));
  for (let i = 0; i < 600; i++) {
    park(m, keep);
    const dx = GX - p.x, dyy = CY - p.y, dl = Math.hypot(dx, dyy) || 1;
    if (ct < 0 && dl <= D) ct = 0;
    pad.mx = dx / dl; pad.my = ct >= 0 && !chip ? corner : dyy / dl; pad.sprint = ct < 0;
    pad.shoot = ct >= 0 && ct < ticks; pad.shootPressed = ct === 0;
    pad.skill = chip && ct >= 0 && ct < ticks; pad.skillPressed = chip && ct === 0;
    off = GX - k.x; if (isRush(k)) rushed = true;
    stepMatch(m);
    if (b.owner !== p) {
      if (ct < 0 || b.owner !== null) return { res: 'smothered', off, rushed };
      break;
    }
    if (ct >= 0) ct++;
  }
  pad.shoot = pad.skill = pad.sprint = false; pad.mx = pad.my = 0;
  return { res: flight(m, keep, k, null), off, rushed };
}

// ---- 4: RUSH KEEPER held ---------------------------------------------------------------------------
// team 0 defends FIELD.x0 in the first half; its human (pad p0) holds SKILL; team 1's human (p1)
// has the ball 80 px out. reachOnly: no strike, the time until the keeper is within 10 px of him.
function rushHeld({ seed, dy, charge, reachOnly }) {
  const { m, p0, p1 } = start(seed, true);
  const def = m.teams[0], att = m.teams[1], k = def.players[0], p = att.players[3], b = m.ball;
  const GX = FIELD.x0, keep = [p, k];
  att.selected = 3;
  place(k, GX + normalOff(80), CY + dy * normalOff(80) / 80, 1);
  place(p, GX + 80, CY + dy, -1);
  b.owner = p; b.x = b.px = p.x - 6; b.y = b.py = p.y; b.z = 0; b.vx = b.vy = b.vz = 0; b.lastTouch = p;
  const ticks = Math.max(1, Math.round(charge * KICK.chargeTime / DT));
  let ct = -1;
  for (let i = 0; i < 300; i++) {
    park(m, keep);
    place(p, GX + 80, CY + dy, -1);
    p0.skill = true; p0.skillPressed = i === 0;
    const reach = Math.hypot(k.x - p.x, k.y - p.y) <= 10;
    if (reachOnly) { if (reach) return { t: i * DT }; stepMatch(m); continue; }
    if (ct < 0 && k.x - GX >= 20) ct = 0;
    p1.mx = -1; p1.my = 0;
    p1.shoot = ct >= 0 && ct < ticks; p1.shootPressed = ct === 0;
    p1.skill = ct >= 0 && ct < ticks; p1.skillPressed = ct === 0;
    stepMatch(m);
    if (b.owner !== p) {
      if (ct < 0 || b.owner !== null) return { res: 'smothered' };
      break;
    }
    if (ct >= 0) ct++;
  }
  if (reachOnly) return { t: null };
  p1.shoot = p1.skill = false; p0.skill = false;
  // (the defending human lets go once the chip is struck)
  return { res: flight(m, keep, k, null) };
}

// ---- run ---------------------------------------------------------------------------------------------
const t0 = Date.now();
const DS = [60, 90, 120, 150, 180], CH = [0.2, 0.4, 0.6, 0.8, 1.0];
console.log('1  chips straight at goal, stationary attacker, keeper AI free (goals of 24; "over" = out of play)');
console.log('   distance | charge ' + CH.join(' / '));
let s = 0;
for (const d of DS) {
  const cells = [];
  for (const charge of CH) {
    let g = 0, out = 0, sv = 0;
    for (let n = 0; n < 24; n++) {
      const r = standing({ seed: 9000 + (s++) * 7919, d, dy: Math.round((rnd() * 2 - 1) * 8), charge, chip: true });
      if (r.res === 'goal') g++; else if (r.res === 'out') out++; else sv++;
    }
    cells.push(out > 12 ? `${g} (over ${out})` : `${g}`);
  }
  console.log(`   ${String(d).padStart(3)} px   | ${cells.join(' / ')}`);
}

console.log('\n1b the same against a keeper who has come out: held 30 / 40 / 50 px off his line until the strike, free after it');
console.log('   (goals of 12 a cell)');
console.log('   distance | charge ' + CH.join(' / '));
let midG = 0, midN = 0;
for (const d of [70, 100, 130, 160, 200]) {
  const cells = [];
  for (const charge of CH) {
    let g = 0, out = 0;
    for (let n = 0; n < 12; n++) {
      const r = standing({ seed: 30000 + (s++) * 7919, d, dy: Math.round((rnd() * 2 - 1) * 8), charge, chip: true, koff: [30, 40, 50][n % 3] });
      if (r.res === 'goal') g++; else if (r.res === 'out') out++;
      if (charge >= 0.4 && charge <= 0.8) { midN++; if (r.res === 'goal') midG++; }
    }
    cells.push(out > 6 ? `${g} (over ${out})` : `${g}`);
  }
  console.log(`   ${String(d).padStart(3)} px   | ${cells.join(' / ')}`);
}

console.log('\n2  normally placed keeper (a defender of his in the corridor), 70-200 px, charges 0.2-1.0');
let cg = 0, dg = 0, nn = 0, offSum = 0;
for (let d = 70; d <= 200; d += 10) {
  for (const charge of CH) {
    for (let n = 0; n < 6; n++) {
      const dy = Math.round((rnd() * 2 - 1) * 8), seed = 12000 + (s++) * 7919, corner = rnd() < 0.5 ? -0.6 : 0.6;
      const a = standing({ seed, d, dy, charge, chip: true, cover: true });
      const c = standing({ seed, d, dy, charge, chip: false, corner, cover: true });
      nn++; offSum += a.off; if (a.res === 'goal') cg++; if (c.res === 'goal') dg++;
    }
  }
}
console.log(`   chips ${cg}/${nn} (${pct(cg, nn)}), driven shots ${dg}/${nn} (${pct(dg, nn)}); keeper ${(offSum / nn).toFixed(1)} px off his line at the strike`);
const t2 = cg < dg;

console.log('\n3  breakaway: in from 200 px, the strike wound up at 60-140 px out');
const B = { n: 0, rush: 0, off30: 0, chipN: 0, chipG: 0, drvN: 0, drvG: 0, smother: 0, offSum: 0 };
const rowsB = [];
for (const D of [60, 80, 100, 120, 140]) {
  const r = { n: 0, off30: 0, cn: 0, cg: 0, dn: 0, dg: 0, sm: 0, offSum: 0 };
  for (let n = 0; n < 12; n++) {
    const dy = Math.round((rnd() * 2 - 1) * 25), seed = 15000 + (s++) * 7919, corner = rnd() < 0.5 ? -0.6 : 0.6;
    for (const [charge, chip] of [[0.4, true], [0.6, true], [0.8, true], [0.5, false], [0.8, false]]) {
      const x = breakaway({ seed, D, dy, charge, chip, corner });
      r.n++; B.n++; r.offSum += x.off; B.offSum += x.off;
      if (x.rushed) B.rush++;
      if (x.off >= 30) { r.off30++; B.off30++; }
      if (x.res === 'smothered') { r.sm++; B.smother++; }
      if (chip) { r.cn++; B.chipN++; if (x.res === 'goal') { r.cg++; B.chipG++; } }
      else { r.dn++; B.drvN++; if (x.res === 'goal') { r.dg++; B.drvG++; } }
    }
  }
  rowsB.push(`   ${String(D).padStart(3)} px: keeper ${(r.offSum / r.n).toFixed(0)} px off his line at the strike (30+ in ${pct(r.off30, r.n)}), ` +
    `smothered first ${pct(r.sm, r.n)}; chips ${pct(r.cg, r.cn)}, driven ${pct(r.dg, r.dn)}`);
}
for (const l of rowsB) console.log(l);
const rushKnown = m0HasRush();
console.log(`   all: keeper in his breakaway rush ${rushKnown ? pct(B.rush, B.n) : '-'}, 30+ px off his line at the strike ${pct(B.off30, B.n)}, ` +
  `chips (0.4-0.8) score ${B.chipG}/${B.chipN} (${pct(B.chipG, B.chipN)}), driven ${B.drvG}/${B.drvN} (${pct(B.drvG, B.drvN)})`);

console.log('\n4  RUSH KEEPER held (2 PLAYERS), attacker 80 px out');
let rt = [], rn = 0, rg = 0, rsm = 0;
for (let n = 0; n < 24; n++) {
  const dy = Math.round((rnd() * 2 - 1) * 20), seed = 18000 + (s++) * 7919;
  const r = rushHeld({ seed, dy, charge: 0, reachOnly: true });
  if (r.t !== null) rt.push(r.t);
  for (const charge of [0.4, 0.6, 0.8]) {
    const x = rushHeld({ seed, dy, charge, reachOnly: false });
    rn++; if (x.res === 'goal') rg++; if (x.res === 'smothered') rsm++;
  }
}
rt.sort((a, b) => a - b);
const med = rt.length ? rt[rt.length >> 1] : null;
console.log(`   keeper reaches the carrier in ${rt.length}/24 scenes, median ${med === null ? '-' : med.toFixed(2) + ' s'}, slowest ${rt.length ? rt[rt.length - 1].toFixed(2) + ' s' : '-'}`);
console.log(`   chips struck once he is 20 px out: ${rg}/${rn} goals (${pct(rg, rn)}), ${rsm} smothered before the strike`);

console.log('\ntargets (docs/specs/keeper-rush-chips.md):');
const tg = (ok, text) => console.log(`${ok ? 'MET    ' : 'MISSED '} ${text}`);
tg(midG >= 0.6 * midN, `keeper come out (30-50 px), 70-200 px, charges 0.4-0.8: chips drop in ${pct(midG, midN)} (no narrow sweet spots: the table 1b)`);
tg(t2, `normally placed keeper: chips score less often than driven shots (${pct(cg, nn)} v ${pct(dg, nn)})`);
tg(rushKnown && B.rush * 2 > B.n, `breakaway: the keeper rushes in most scenes (${rushKnown ? pct(B.rush, B.n) : '-'})`);
tg(B.off30 * 2 > B.n, `breakaway: 30+ px off his line before the shot (${pct(B.off30, B.n)} of scenes)`);
tg(B.chipG >= 0.6 * B.chipN, `breakaway: a mid-charge chip scores in 60%+ (${pct(B.chipG, B.chipN)})`);
console.log(`        breakaway: driven shots score ${pct(B.drvG, B.drvN)} (compare with this line before the change: the keeper did not rush)`);
tg(med !== null && med <= 1.1, `RUSH KEEPER: reaches a carrier 80 px out within about 1 s (median ${med === null ? '-' : med.toFixed(2) + ' s'})`);
tg(rg >= 0.6 * rn, `RUSH KEEPER: a chip over him scores 60%+ (${pct(rg, rn)})`);
console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)} s`);

function m0HasRush() { const { m } = start(1, false); return m.players[0].ai.rush !== undefined; }
