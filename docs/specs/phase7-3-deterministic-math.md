# Phase 7.3: deterministic math (the same match in every browser)

## Why
Online play is rollback netcode (7.2, docs/specs/phase7-2-rollback.md): both computers run the
same 60 Hz match from the same seed and exchange only inputs. That needs the simulation to give
bit-identical results in V8 (Chrome, Edge), JavaScriptCore (Safari) and SpiderMonkey (Firefox).

- IEEE-754 fixes the result of `+ - * /` and `Math.sqrt` (correctly rounded), and
  `Math.abs/floor/ceil/round/trunc/min/max/fround/imul` are exact. These are the same everywhere.
- `Math.sin, cos, tan, atan2, exp, log, pow` (and the rest of the transcendental family) are
  only "implementation-approximated" in the ECMAScript spec. Engines differ in the last bit.
- 7.2 catches a desync by hash and the host resyncs. A Chrome player against a Safari player
  could desync constantly. This removes the cause.

## Goal
Every value the sim reads is computed from correctly-rounded IEEE operations only, so a seeded
match is the same in every engine.

## What
1. **Find every transcendental call that can reach the sim's state.** That is the static import
   graph of the sim (src/sim/*.js) and of everything that builds or writes into a match: the
   online session (src/online/state.js, rollback.js), weather (src/weather.js conditions()), the
   clubs (src/teams/teams.js and the career model and flow it imports), the tournament,
   challenge and training logic. Tables built at module load count too.
2. **src/sim/dmath.js:** `sin`, `cos`, `exp`, `log` and `pow` (positive base) built only from
   `+ - * /`, fixed polynomial kernels, exact range reduction and exact integer and
   bit operations:
   - sin / cos: reduction by pi/2 in three parts (Cody-Waite, the first two parts with trailing
     zero bits so `k * part` is exact), quadrant by integer, Taylor kernels on [-pi/4, pi/4];
   - exp: reduction by ln 2 in two parts, a Taylor kernel on [-ln2/2, ln2/2], scaling by an
     exactly built power of two;
   - log: the exponent and mantissa split exactly through a Float64Array's bits, then
     2 atanh(s) with s = (m-1)/(m+1) on [sqrt(1/2), sqrt(2)];
   - pow(b, y) = exp(y log b) for b > 0 (the career model's money curves only).
   - Every coefficient is an exact rational written as a division of exact integers, or a
     decimal literal of 17 significant digits or fewer (correctly rounded by every engine).
   - The evaluation order is fixed in the source (Horner, left to right). No `Math.fma`
     (JavaScript has none, and engines never fuse a multiply-add).
   - Accuracy: within 1e-12 relative (in practice a few ulp) over the ranges the sim uses. It
     need not equal `Math.*`; it must be the same everywhere.
   - Allocation-free; the per-tick cost of the sim within about 5% of before.
3. **Replace every sim-reachable use** with dmath, tables included.
4. **A guard test** (test:engine, check z): scan the source of every module in that import
   graph for `Math.(sin|cos|tan|asin|acos|atan|atan2|exp|log|log2|log10|pow|sinh|cosh|tanh|cbrt|hypot|expm1|log1p)`
   and the `**` operator; fail on any match outside dmath.js. Plus a unit test of dmath against
   `Math.*` at many points and on known values.
5. **Cross-engine evidence without new installs.** Only Chromium is installed for Playwright;
   WebKit and Firefox are not installed. A fingerprint (a hash of the end state of N seeded
   matches with weather, wind included) computed in Node and in a Chromium page must match.
   The real guarantee is the argument above: dmath uses only correctly-rounded operations.
6. **The sim changes slightly, on purpose.** Rewrite tools/sim_baseline.json (73 cases) and
   tools/sim_reference.txt; re-run the calibrations (difficulty, career, pens, fouls) and
   report before and after; adjust drifting test seeds with the tests' own seed searches.

## Rules
- Branch in the worktree, a commit after each verified step. Never push or deploy.
- Never add properties to sim objects after they are built.
- sw.js VERSION v30; dmath.js in the precache list. ROADMAP 7.3 note and the test table.
- No ports 3000, 8080 or 8090; servers on 127.0.0.1 only. Nothing installed or written outside
  the repo. No machine paths or personal details in tracked files.

## Decisions taken
(filled in at the end)
