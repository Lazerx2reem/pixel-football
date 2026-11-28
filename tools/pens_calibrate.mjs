// Penalty shoot-out calibration (spec docs/specs/phase2-1-shootouts.md 1.3).
//   node tools/pens_calibrate.mjs      (npm run calibrate:pens)
// Seeded shoot-outs started directly with startPens; a scripted input slot plays the human
// taker / keeper. Prints the measured rates against their bands, one PASS/FAIL line each,
// and exits non-zero if any is outside its band. Deterministic (fixed seeds).

import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { startPens, PK } from '../src/sim/pens.js';
import { ST, EV } from '../src/sim/defs.js';
import { FIELD, PEN, DT } from '../src/config.js';

const t0 = Date.now();
let failed = 0;
function band(id, v, lo, hi, what) {
  const ok = v >= lo && v <= hi;
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  (${id}) ${what}: ${(100 * v).toFixed(1)}% (band ${Math.round(100 * lo)}-${Math.round(100 * hi)}%)`);
  return ok;
}

// Runs one shoot-out from startPens to the end; drive(m, slot) runs before every tick and
// kick(m, kt, scored, saved) after every decided kick.
function shootout(m, slot, drive, kick) {
  startPens(m);
  let g = 0;
  while (m.state === ST.PENS && g++ < 60 * 400) {
    if (slot) drive(m, slot);
    stepMatch(m);
    if (slot) { slot.passPressed = false; slot.shootPressed = false; }
    for (let i = 0; i < m.ev.n; i++) {
      if (m.ev.type[i] === EV.PEN) kick(m, m.ev.x[i], m.ev.a[i] === 1, m.pk.saved);
    }
  }
}

// ---- CPU v CPU, 'normal' profiles --------------------------------------------------------
function cpuVsCpu(n) {
  let k = 0, s = 0;
  for (let i = 0; i < n; i++) {
    const m = createMatch({ mode: 'demo', seed: 7001 + i * 7919, pens: true });
    shootout(m, null, null, (m, kt, scored) => { k++; if (scored) s++; });
  }
  return { k, conv: s / k };
}

// ---- human taker (team 0, scripted) v a 'normal' CPU keeper --------------------------------
// style 'corner': stick up or down (alternating), hold SHOOT to full charge, release.
// style 'weak': stick centred, tap SHOOT (charge ~0).
function humanTaker(n, style) {
  let k = 0, s = 0, wide = 0;
  for (let i = 0; i < n; i++) {
    const slot = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 9001 + i * 7919, pens: true, ctrl0: slot });
    let dir = i & 1 ? 1 : -1;
    shootout(m, slot, (m, s) => {
      const pk = m.pk;
      s.my = 0; s.shoot = false;
      if (pk.kt !== 0 || pk.phase !== PK.AIM) return;
      if (style === 'corner') {
        s.my = dir;
        s.shoot = !(pk.taker.charging && pk.taker.charge >= 1);
      } else {
        s.shoot = !pk.taker.charging;
      }
    }, (m, kt, scored, saved) => {
      if (kt !== 0) return;
      k++; if (scored) s++; else if (!saved) wide++;
      dir = -dir;
    });
  }
  return { k, score: s / k, wide: wide / k };
}

// ---- CPU taker (team 1) v a scripted human keeper (team 0) ---------------------------------
// style 'right': at the strike, dives the way the shot crosses the line (stays for one inside
// PEN.centreBand). style 'still': never dives.
function humanKeeper(n, style) {
  let k = 0, saves = 0;
  for (let i = 0; i < n; i++) {
    const slot = makeInputSlot();
    const m = createMatch({ mode: '1p', difficulty: 'normal', seed: 11001 + i * 7919, pens: true, ctrl0: slot });
    shootout(m, slot, (m, s) => {
      const pk = m.pk, b = m.ball;
      s.my = 0; s.shoot = false;
      if (pk.kt !== 1) return;
      // as a human might: when the ball has just been struck (the first FLIGHT tick)
      if (style === 'right' && pk.phase === PK.FLIGHT && pk.t < DT * 1.5 && b.vx > 1) {
        const dy = b.y + b.vy * (FIELD.x1 - b.x) / b.vx - FIELD.cy;
        if (dy > PEN.centreBand || dy < -PEN.centreBand) { s.my = dy > 0 ? 1 : -1; s.passPressed = true; }
      }
    }, (m, kt, scored) => {
      if (kt !== 1) return;
      k++; if (!scored && m.pk.saved) saves++;
    });
  }
  return { k, saves: saves / k };
}

const cc = cpuVsCpu(400);
const hc = humanTaker(300, 'corner');
const hw = humanTaker(300, 'weak');
const kr = humanKeeper(300, 'right');
const ks = humanKeeper(300, 'still');
console.log(`      kicks: cpu ${cc.k}, human corner ${hc.k}, human weak ${hw.k}, keeper right ${kr.k}, keeper still ${ks.k}`);
band('pens-1', cc.conv, 0.65, 0.85, 'CPU v CPU (normal) conversion');
band('pens-2', hc.score, 0.65, 0.90, 'human taker, full charge into a corner, v normal CPU keeper: scores');
band('pens-3', hw.score, 0, 0.4999, 'human taker, weak shot to the centre: scores');
band('pens-4', hc.wide, 0.001, 0.2499, 'human taker, full charge into a corner: misses the target (wide / over)');
band('pens-5', kr.saves, 0.30, 0.60, 'CPU taker v human keeper diving the right way at the strike: saves');
band('pens-6', ks.saves, 0, 0.1999, 'CPU taker v human keeper who never dives: saves');
console.log(`${failed ? 'FAILED' : 'ALL PASSED'}: ${failed} band(s) missed, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);
