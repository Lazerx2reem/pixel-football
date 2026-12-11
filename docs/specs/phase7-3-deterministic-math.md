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
**What fed the match, and what replaced it.** Every call found, all now through src/sim/dmath.js:

| Where | What | Runs |
|---|---|---|
| src/sim/ai.js, DR tables | cos / sin of 7 dribble angles (Float32Array) | at load |
| src/sim/ai.js, prepBall | log: when the perceived ball stops rolling | about 1 a tick |
| src/sim/ai.js, ballAt | exp: the roll model's distance at time t | about 35 a tick |
| src/sim/match.js, doPass and doShoot (x2) | cos / sin of the kick's error angle | per kick |
| src/sim/match.js, the chip | log: the flight time (vz) | per chip |
| src/sim/match.js, RING_CS | cos / sin of the celebration ring | at load |
| src/sim/pens.js, ARC_DX / ARC_DY | cos / sin of the arc players stand on | at load |
| src/sim/freekick.js, MATE_DX / MATE_DY | cos / sin of 70 degrees (the taker's mates) | at load |
| src/weather.js, conditions() | cos / sin of the seeded wind direction (m.windX / windY) | per match |
| src/career/model.js, valueOf / proWage | pow (money curves, then Math.round) | career |
| src/training/logic.js, newGate | cos / sin: where the passing-gate mate is moved | training |

- Not in the list because they never reach a match: src/scene.js, ui.js, music.js, audio.js
  (drawing and sound). config.js, teams/*, the online codec and session, possession.js,
  tournament and challenge logic had none. `Math.PI / 180` and the like are plain IEEE
  arithmetic. The rng is integer-only (Math.imul, `>>>`, one exact division by 2^32). Sorts in
  career/flow.js have full tie-breaks (and sort is stable by spec).
- Career and training are single-computer, so they did not strictly need it; they changed too so
  the guard can be one simple rule over the whole graph, and career/model.js is imported by
  teams.js (the online clubs) anyway.

**dmath.js.**
- sin / cos: 3-part Cody-Waite reduction by pi/2 (33 + 33 + 53 bits, the fdlibm split, bit
  patterns checked by the test), Taylor to r^17 / r^18 on [-pi/4, pi/4].
- exp: k = round(x 64/ln2); x - k ln2/64 in two parts (the 32-bit LN2_HI scaled by 1/64, exact);
  Taylor to r^5 on |r| <= ln2/128; 2^(j/64) from a 64-entry table built at load with a
  degree-13 Taylor kernel (also + - * / only); 2^e from an exact 2098-entry power-of-two table.
  The first version (Taylor to r^13 on [-ln2/2, ln2/2], no table) made the sim 11% slower per
  tick, because the AI calls exp about 35 times a tick; the table brought it to about 1.5%.
- log: exponent and mantissa from a Float64Array's two words (the high word's index found once
  from 1.0, so byte order cannot matter), m in [sqrt(1/2), sqrt(2)), 2 atanh(s) to s^21.
- pow(b, y) = exp(y log b) for b > 0 only (the career curves); b = 1 or y = 0 give exactly 1.
- **Allocation-free forms, `logAt(A, i, o)` and `sinCosAt(A, i, o)`:** argument from a
  Float64Array, result into it, no inner calls, warmed up at load (40 x 100 calls, which gets
  both optimised on their own in Node's V8). The AI's prepBall and the three kick sites use them.
  Found by test:training-ui's drill check: dmath.log showed about one 16-byte heap number a
  call (~18 B/frame) because TurboFan does not inline it into prepBall inside the large
  thinkTeam, and a double returned from a call that is not inlined is boxed. Math.log had
  been a machine instruction there. After the fix no dmath line appears in that check's
  attribution; the drill measured best 13.0 / median 40.0 B/frame against main's 22.6 / 41.0
  (stepMatch's and doShoot's entry lines, as on main). exp needs no such form: TurboFan inlines
  it into the AI's hot ballAt.
- No atan2, tan or the rest: nothing needs them. The guard stops anyone adding one.
- Coefficients are exact integers, divisions of exact integers, or literals of at most 17
  significant digits (an engine may round a literal of more than 20 digits differently).
- Accuracy against V8's Math.*: worst 2.2e-16 (sin, cos on [-6.5, 6.5]), 3.1e-16 (sin, cos to
  1e5), 3.7e-16 (exp), 3.5e-16 (log), 1.8e-15 (pow 1.09^y, y to 60: the exponent's own
  rounding). Edge cases (signed zero, infinities, NaN, overflow, subnormals) behave like Math.*.

**Cost.** sim_matches (200 matches a case, 26.4 M ticks): 2.09 us/tick before, 2.12 after
(+1.4%); three 20-match runs alternated: 2.05-2.10 before, 2.10-2.11 after. With the final code
(logAt / sinCosAt), four alternated 20-match runs on a busy machine: 2.13-2.19 before,
2.15-2.18 after (means 2.155 / 2.163, +0.3%). Re-simulating
ROLLBACK_MAX ticks (test:rollback): 0.075 ms. dmath.exp about 24 ns a call in the engine
test's loop, Math.exp about 23.

**The guard** is engine check (z). It walks the relative imports from all of src/sim/*.js,
weather, teams, career flow and model, the online codec and session, tournament, challenge and
training logic and possession.js (23 modules), not following src/scene.js and src/keys.js
(training reads a constant and key labels from them; they never write into a match). With
comments stripped, it fails on `Math.<any transcendental>`, `**`, `Math[...]`, or `Math` used
other than as `Math.x` (an alias would hide a call). It proves itself on planted lines. Math.pow
with an integer exponent was not allowed: there was none to keep.

**Evidence across engines.** New `npm run test:xengine` (tools/xengine_test.mjs, a static
server on 127.0.0.1 on a port the system picks, Playwright Chromium):
- tools/xengine_fingerprint.mjs (a plain module, no Node imports) hashes dmath's bits on fixed
  grids (80 000 values) and the full rollback-codec state of 34 whole seeded matches: every
  rollback-test mode twice, and the online versus shape in all 4 weathers x 3 times of day.
- Node 22 and Chromium 159 give the same dmath bits (also equal to the recorded constant) and the
  same 34 match states.
- **The same grids through Math.* differ between Node 22's V8 and Chromium 159's V8:** 3% of
  sin, 3% of cos, 10% of exp, 5% of log and 10% of pow values, each by 1 ulp. The pre-7.3 sim
  (same fingerprint module) gave different end states for 23 of the 34 matches in Node and in
  Chromium. So the desyncs were not only Chrome against Safari: two Chrome versions would have
  had them too.
- What remains unproven: a run in JavaScriptCore (Safari) or SpiderMonkey (Firefox); neither
  is installed and none was installed. The argument is the IEEE one above: dmath uses only
  correctly-rounded + - * /, exact Math.round, bit and integer operations, and typed-array
  reads and writes, which ECMAScript and IEEE-754 fix in every engine; JavaScript forbids
  fusing a multiply-add. The fingerprint page (`/__xengine.html` while the test's server runs)
  shows its hashes, so a manual run in Safari or Firefox can be compared.

**The sim's change.** Every fingerprint case's hash changed, but all 73 kept their score and
tick count. tools/sim_baseline.json and tools/sim_reference.txt rewritten. With 200 matches a
case, sim_matches before and after are within noise (e.g. NORMAL v sharp 2.54-0.23 vs
2.67-0.25 goals). Calibrations, before -> after:
- calibrate:difficulty: all bands pass; the all-AI proxy rows (6400 matches) are identical to
  the digit; casual-human rows move within noise (NORMAL GD 1.23 -> 1.27, HARD 0.68 -> 0.53,
  EXPERT 0.10 -> 0.20).
- calibrate (career): all bands pass; e.g. SHO +10.6 -> +10.8, DEF +18.6 -> +18.4, PAS +10.4 ->
  +10.6, played hard casual 47.4% -> 46.2%.
- calibrate:pens: identical (6 bands pass).
- measure:fouls: identical but CPU hard v hard (4.83 -> 4.79 fouls a match).
No test seed needed changing.

**Verification (final code, every suite run one at a time):** fingerprint 73/73, sim_matches
equal to the new reference; test:engine (a)-(z) all pass, test:rollback 42, test:snap 46,
test:xengine 5, test:career 45, test:teams 28, test:replay 16, test:records 52, test:challenge
19, test:training 11, test:tournament 15; npm test 124, test:extras 112, test:career-ui 162,
test:training-ui 26, test:challenge-ui 28, test:pwa 13, test:online 83 (on the third run: the
first two, at load averages 6-10 from other work on the machine, failed once each on a
load-sensitive check, the host's allocation windows and then the guest's replay starting within
3 s; the allocation attribution showed sim/ai.js receiveRun and net.js, not dmath).
