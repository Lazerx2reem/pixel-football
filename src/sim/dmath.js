// Deterministic math: sin, cos, exp, log and pow that give the same bits in every JavaScript
// engine (docs/specs/phase7-3-deterministic-math.md).
//
// Why: rollback netcode (7.2) runs the same match on both computers and sends only inputs, so
// the simulation must be bit-identical in V8 (Chrome, Edge), JavaScriptCore (Safari) and
// SpiderMonkey (Firefox). ECMAScript leaves Math.sin, cos, tan, atan2, exp, log, pow and the
// rest of that family "implementation-approximated": engines differ in the last bit. IEEE-754
// fixes + - * / and sqrt (correctly rounded), and Math.abs / floor / round / min / max / fround /
// imul are exact. Everything here is built from those alone:
//   - range reduction with constants split so that k * part is exact (Cody-Waite);
//   - fixed polynomial kernels (Taylor), evaluated by Horner in the order written. JavaScript
//     has no fused multiply-add and an engine may not fuse one: every * and + rounds once;
//   - exact integer and bit operations (Math.round of a double, a power of two from a table,
//     the exponent read from a Float64Array's bits).
// Every coefficient is an exact integer, a division of exact integers (correctly rounded), or a
// decimal literal of at most 17 significant digits (correctly rounded by every engine).
//
// Accuracy (checked by tools/engine_test.mjs, check z): a few ulp, far inside 1e-12 relative,
// over |x| <= 1e5 for sin / cos and the whole range for exp and log. The results need not
// equal Math.*; they must be the same everywhere, and they are, because each step is.
// Beyond |x| = 1e5 sin / cos lose accuracy (the reduction's k * part is no longer exact) but
// stay deterministic. Nothing here allocates.
//
// Use these in anything that feeds the match: src/sim/*, weather, clubs, career, the online
// session, training and challenge logic. Never call a Math transcendental there; the engine
// test's guard scans those modules for Math.sin / cos / tan / exp / log / pow / ... and `**`.

// ---- constants (bit patterns in the comments; checked by the engine test) -----------------
const INV_PIO2 = 0.6366197723675814;     // 2/pi              3fe45f306dc9c883
const PIO2_1 = 1.5707963267341256;       // pi/2, 33 bits     3ff921fb54400000
const PIO2_2 = 6.077100506303966e-11;    // the next 33 bits  3dd0b4611a600000
const PIO2_3 = 2.0222662487959506e-21;   // the rest, rounded 3ba3198a2e037073
const LOG2E = 1.4426950408889634;        // 1/ln 2            3ff71547652b82fe
const LN2_HI = 0.6931471803691238;       // ln 2, 32 bits     3fe62e42fee00000
const LN2_LO = 1.9082149292705877e-10;   // the rest, rounded 3dea39ef35793c76
const SQRT2 = 1.4142135623730951;        //                   3ff6a09e667f3bcd
const EXP_MAX = 709.782712893384;        // above: Infinity (exp(709.78...) is the largest double)
const EXP_MIN = -745.1332191019412;      // below: 0
const TINY = 2.2250738585072014e-308;    // the smallest normal double (2^-1022)
const TWO54 = 18014398509481984;         // 2^54

// Taylor coefficients: sin on |r| <= pi/4 to r^17 (the next term is under 1e-19), cos to r^18
// (under 4e-21), exp (below).
const S1 = -1 / 6, S2 = 1 / 120, S3 = -1 / 5040, S4 = 1 / 362880, S5 = -1 / 39916800,
  S6 = 1 / 6227020800, S7 = -1 / 1307674368000, S8 = 1 / 355687428096000;
const C1 = -1 / 2, C2 = 1 / 24, C3 = -1 / 720, C4 = 1 / 40320, C5 = -1 / 3628800,
  C6 = 1 / 479001600, C7 = -1 / 87178291200, C8 = 1 / 20922789888000, C9 = -1 / 6402373705728000;
const E2 = 1 / 2, E3 = 1 / 6, E4 = 1 / 24, E5 = 1 / 120, E6 = 1 / 720, E7 = 1 / 5040,
  E8 = 1 / 40320, E9 = 1 / 362880, E10 = 1 / 3628800, E11 = 1 / 39916800, E12 = 1 / 479001600,
  E13 = 1 / 6227020800;
// log: 2 atanh(s) = 2s (1 + s^2/3 + s^4/5 + ...), |s| <= 0.1716, to s^21 (the next under 1e-18)
const L1 = 1 / 3, L2 = 1 / 5, L3 = 1 / 7, L4 = 1 / 9, L5 = 1 / 11, L6 = 1 / 13, L7 = 1 / 15,
  L8 = 1 / 17, L9 = 1 / 19, L10 = 1 / 21;

// 2^k for k = -1074..1023 (POW2[k + 1074]), each exact: built by doubling and halving from 1.
const POW2 = new Float64Array(2098);
POW2[1074] = 1;
for (let i = 1075; i < 2098; i++) POW2[i] = POW2[i - 1] * 2;
for (let i = 1073; i >= 0; i--) POW2[i] = POW2[i + 1] * 0.5;

// A double's two 32-bit words (log reads the exponent). HI: the index of the high word, worked
// out once from 1.0 (0x3ff00000 00000000) so the byte order of the machine does not matter.
const F64 = new Float64Array(1), U32 = new Uint32Array(F64.buffer);
F64[0] = 1;
const HI = U32[1] === 0x3ff00000 ? 1 : 0, LO = 1 - HI;

// ---- sin and cos -----------------------------------------------------------------------------
// x = k pi/2 + r, |r| <= pi/4 (and a hair). PIO2_1 and PIO2_2 have 33 significant bits, so
// k * PIO2_1 and k * PIO2_2 are exact for |k| < 2^20; x - k PIO2_1 is exact (the two are within
// a factor of 2, Sterbenz), and so is the next subtraction whenever it cancels.
function sinK(r) {
  const z = r * r;
  return r + r * z * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * (S6 + z * (S7 + z * S8)))))));
}
function cosK(r) {
  const z = r * r;
  return 1 + z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * (C6 + z * (C7 + z * (C8 + z * C9))))))));
}

export function sin(x) {
  if (x === 0) return x;                             // -0 stays -0
  const k = Math.round(x * INV_PIO2);
  const r = ((x - k * PIO2_1) - k * PIO2_2) - k * PIO2_3;
  const q = k & 3;                                   // (k as an int32: exact while |k| < 2^31)
  return q === 0 ? sinK(r) : q === 1 ? cosK(r) : q === 2 ? -sinK(r) : -cosK(r);
}

export function cos(x) {
  const k = Math.round(x * INV_PIO2);
  const r = ((x - k * PIO2_1) - k * PIO2_2) - k * PIO2_3;
  const q = k & 3;
  return q === 0 ? cosK(r) : q === 1 ? -sinK(r) : q === 2 ? -cosK(r) : sinK(r);
}

// ---- exp -------------------------------------------------------------------------------------
// x = (64 e + j) ln2/64 + r, |r| <= ln2/128, j = 0..63: exp(x) = 2^e * 2^(j/64) * exp(r).
// LN2_HI / 64 (exact: a power-of-two scaling) has 32 significant bits, so k * LN2_64_HI is exact
// for every k here (|k| < 2^17) and x - k LN2_64_HI is exact (Sterbenz). exp(r) is Taylor to r^5
// (the next term under 4e-17); 2^(j/64) comes from a table built once at load with the
// degree-13 kernel below (itself only + - * /); 2^e is exact, from POW2.
const LN2_64_HI = LN2_HI / 64, LN2_64_LO = LN2_LO / 64, LOG2E_64 = LOG2E * 64;
// exp(r) for |r| <= ln2/2 by Taylor to r^13 (the next term under 5e-18): the table only
function expK13(r) {
  return 1 + r * (1 + r * (E2 + r * (E3 + r * (E4 + r * (E5 + r * (E6 + r * (E7 + r * (E8 +
    r * (E9 + r * (E10 + r * (E11 + r * (E12 + r * E13))))))))))));
}
// EXP2J[j] = 2^(j/64): j < 32 directly; j >= 32 as 2 * 2^((j - 64)/64), so |r| <= ln2/2.
const EXP2J = new Float64Array(64);
for (let j = 0; j < 64; j++) {
  const i = j < 32 ? j : j - 64;
  EXP2J[j] = (j < 32 ? 1 : 2) * expK13(i * LN2_64_HI + i * LN2_64_LO);
}

export function exp(x) {
  if (!(x <= EXP_MAX)) return x !== x ? x : Infinity;     // NaN stays NaN
  if (x < EXP_MIN) return 0;
  const k = Math.round(x * LOG2E_64);                       // |k| <= 68801
  const r = (x - k * LN2_64_HI) - k * LN2_64_LO;
  const j = k & 63, e = k >> 6;                             // (k = 64 e + j; e = floor(k / 64))
  const q = EXP2J[j] * (1 + r * (1 + r * (E2 + r * (E3 + r * (E4 + r * E5)))));
  if (e > 1023) return (q * 2) * POW2[e - 1 + 1074];
  if (e < -1022) return (q * POW2[e + 1138]) * POW2[1010];   // 2^(e+64), then 2^-64: one rounding
  return q * POW2[e + 1074];
}

// ---- log -------------------------------------------------------------------------------------
// x = 2^e m with m in [sqrt(1/2), sqrt(2)) (exact: the exponent from the bits, m by rewriting
// them); log m = 2 atanh(s), s = (m - 1) / (m + 1). m - 1 is exact (Sterbenz).
// The computation lives in logAt (below: no number crosses its call boxed); log wraps it.
const LIO = new Float64Array(2);
export function log(x) {
  LIO[0] = x;
  logAt(LIO, 0, 1);
  return LIO[1];
}

// ---- allocation-free call forms --------------------------------------------------------------
// A double passed to, or returned from, a call V8 does not inline is boxed (a 16-byte heap
// number). TurboFan inlines exp into the AI's hot ballAt, but not every call site: log in the
// AI's prepBall (once a tick, inside the large thinkTeam, whose inlining budget is spent) and
// the kicks' sin / cos were measured at about one heap number a call in the browser. These
// forms take the argument from A[i] and write the result into A[o] (sinCosAt: sin into A[o],
// cos into A[o + 1], one range reduction), so only a Float64Array and small integers cross the
// call; and they call nothing (the kernels are written out), so once V8 optimises them they
// allocate nothing even where they are not inlined. The bits are those of log, sin and cos
// (the engine test checks it).
export function logAt(A, i, o) {
  let x = A[i];
  if (!(x > 0)) { A[o] = x === 0 ? -Infinity : NaN; return; }   // 0, negatives and NaN
  if (x === Infinity) { A[o] = x; return; }
  let e = 0;
  if (x < TINY) { x *= TWO54; e = -54; }                    // a subnormal: scale it up first
  F64[0] = x;
  const hi = U32[HI];
  e += (hi >>> 20) - 1023;
  U32[HI] = (hi & 0x000fffff) | 0x3ff00000;                 // m in [1, 2)
  let m = F64[0];
  if (m > SQRT2) { m *= 0.5; e++; }
  const f = m - 1;
  const s = f / (2 + f), z = s * s;
  const lm = 2 * s * (1 + z * (L1 + z * (L2 + z * (L3 + z * (L4 + z * (L5 + z * (L6 + z * (L7 +
    z * (L8 + z * (L9 + z * L10))))))))));
  A[o] = e === 0 ? lm : e * LN2_HI + (e * LN2_LO + lm);
}

export function sinCosAt(A, i, o) {
  const x = A[i];
  if (x === 0) { A[o] = x; A[o + 1] = 1; return; }    // sin(-0) = -0, as sin()
  const k = Math.round(x * INV_PIO2);
  const r = ((x - k * PIO2_1) - k * PIO2_2) - k * PIO2_3;
  const z = r * r;                                     // sinK and cosK, written out:
  const s = r + r * z * (S1 + z * (S2 + z * (S3 + z * (S4 + z * (S5 + z * (S6 + z * (S7 + z * S8)))))));
  const c = 1 + z * (C1 + z * (C2 + z * (C3 + z * (C4 + z * (C5 + z * (C6 + z * (C7 + z * (C8 + z * C9))))))));
  const q = k & 3;
  A[o] = q === 0 ? s : q === 1 ? c : q === 2 ? -s : -c;
  A[o + 1] = q === 0 ? c : q === 1 ? -s : q === 2 ? -c : s;
}

// Warm-up at load: 40 short runs of 100 calls each get both forms optimised on their own (V8's
// mid tier, measured in Node) before a match starts, so the few calls a second a match makes
// (a kick, the AI's roll model) never run in the unoptimised tiers, which box every number.
{
  const W = new Float64Array(3);
  const warm = () => {
    for (let i = 0; i < 100; i++) {
      W[0] = (i & 63) * 0.04 - 1.2; sinCosAt(W, 0, 1);
      W[0] = 1 + i * 0.37; logAt(W, 0, 2);
    }
  };
  for (let r = 0; r < 40; r++) warm();
}

// ---- pow -------------------------------------------------------------------------------------
// b^y for b > 0 (the career model's money curves): exp(y log b). b = 1 or y = 0 gives exactly 1.
// A base <= 0 gives NaN (not needed; use multiplication for integer powers).
export function pow(b, y) {
  if (y === 0 || b === 1) return 1;
  if (!(b > 0)) return NaN;
  return exp(y * log(b));
}

// For the engine test: the constants' bit patterns as written above.
export const DMATH_CONSTS = { INV_PIO2, PIO2_1, PIO2_2, PIO2_3, LOG2E, LN2_HI, LN2_LO, SQRT2 };
