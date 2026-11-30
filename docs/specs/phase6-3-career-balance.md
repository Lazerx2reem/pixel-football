# Phase 6.3: career balance check and easing (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. The spec fixes the decisions; you fill in the detail from the code. Append a "Decisions taken" list at the end when done.

**The question:** Phase 4 added injuries and bans (src/career/extras.js, src/career/flow.js). They weaken the squads that actually play, but `npm run calibrate` only plays single engine matches, so nobody has measured the effect over a season. The user said: **if career got noticeably harder, tune injuries and bans down AND give career the 5 club difficulty levels.**

## 1. Measure: `tools/career_season_sim.mjs` (npm `measure:career`)
- **The runs:**
  - Simulate many careers (e.g. 40 seeds × 3 seasons, or more if it is fast enough) in manager mode;
  - a scripted manager who auto-picks and keeps auto-rotation on, and who never trades;
  - the user's club varied over strong, middle and weak clubs.
- **The variants:**
  - (A) the current Phase 4 rates;
  - (B) injury and ban rates set to 0 (with `EXTRAS` overridden through an injected option or a test hook; no global mutation left behind);
  - (C) any candidate retune.
- **Report** per variant:
  - league finish and points per season for the user's club;
  - the share of seasons where the objective was met;
  - the average strength of the five actually fielded;
  - injuries and bans per club per season;
  - the CPU clubs' table spread.
- Deterministic by seed. Print a compact table.

## 2. Decide (with the numbers)
- **"Noticeably harder" means** that against (B), (A) loses more than about 2 points per season or 0.5 league places on average, or the objective rate drops by more than 5 percentage points. If (A) is within that, change nothing and report.
- **If it is harder:**
  1. Lower the `EXTRAS` injury and booking rates (src/career/extras.js) until (A) is within that band of (B). Keep injuries and bans noticeable: still several per club per season.
  2. **Ease career difficulty like club matches.** Career has 3 levels (0..2; `newCareer` in flow.js:525-531, the decoder in save.js:171, `difficultyProfile` in src/career/model.js:254). Club matches have 5 levels: ROOKIE, EASY, NORMAL, HARD, EXPERT, using `levelProfile` / `mateProfile` in src/teams/teams.js:95-111, checked by `calibrate:difficulty`.
     - Give career the same 5 levels.
     - The career wizard's difficulty step shows all 5.
     - Old saves map 0/1/2 to NORMAL / HARD / EXPERT, or whatever maps today's behaviour exactly. Check what each value means now, and keep existing careers playing as they do.
     - Bump the save format only if needed. If you do, upgrade old saves before the strict check, like the v1 → v2 upgrade (save.js `upgradeV1`).
     - The CPU sides use the career difficulty through the same profile path the club levels use; the human's mates get `mateProfile` help like club matches.
- **Do it even if not harder?** The user asked for the easing only if it is harder. If (A) is within the band, do NOT change difficulty, and say so.

## 3. Checks
- `npm run calibrate`: it must pass. If a band shifts because of an intentional change, retune that band deliberately and report the before/after values.
- `tools/career_test.mjs`: invariants for the new difficulty mapping (old save → mapped level; a new career at each of the 5 levels; the strict decoder fuzz stays green).
- `tools/playtest_career.mjs` (port 8139): the wizard's difficulty step with 5 levels; screenshots.
- **Fingerprint** (`node tools/sim_fingerprint.mjs`) 54/54 identical; non-career code is not touched. `sim_matches` equals the reference, except us/tick.
- README: the career section (difficulty levels, if changed).

## 4. Report
The measurement table before and after; exactly which constants changed and why; the calibrate results.

## Decisions taken (6.3)

**Verdict: career did NOT get noticeably harder.** Variant A (the Phase 4 rates) is within the band of variant B (no injuries or bans) on every measure, so, as this spec says, nothing was changed: no `EXTRAS` retune, no new career difficulty levels, no save-format change, no wizard change, no calibrate band touched.

1. **The measurement** (`tools/career_season_sim.mjs`, `npm run measure:career`, `node tools/career_season_sim.mjs 60`, about 5 minutes on 10 workers):
   - 60 career seeds (30011 + i × 7919) × 3 seasons × 3 user clubs: BRK (5 stars), HOL (3 stars), DUN (1 star). 540 seasons per variant.
   - The scripted manager: manager mode; PICK BEST before every round with AUTO-ROTATE on; never buys, sells or accepts a bid; at each season end renews every expiring contract he can afford, promotes no prospect, never upgrades the academy and always stays (no job offer taken).
   - Every match is quick-simulated (`playRound(state, null)`), so the career difficulty plays no part in the numbers.
   - Variants: A = today's `EXTRAS`; B = `injBase`, `bookPerTackle`, `redPerMatch` at 0; C (`--c '{..}'` or an array for C1, C2..) = any candidate. The overrides go through a new test hook, `withExtras(over, fn)` in src/career/extras.js: it refuses unknown keys and puts every value back in a `finally`, so nothing is left changed. The game never calls it.
   - **Paired comparison.** Match seeds come from `matchSeed` (independent of the career rng), and with the rates at 0 the injury and booking draws still happen, so A and B play the same fixtures with the same seeds until a line-up differs. Each difference is taken per (club, seed, season) and printed with its standard error.
   - Injuries and bans are counted by comparing every player's `inj` / `ban` before and after each round: the same rule as career_test's `injuries-bans` check. A ban is only served when the club played.
   - "Fielded" = the mean slot overall of the five the user's club actually fielded (the report's pids). "Best" = `bestStrength` (fitness and absences ignored) at the same moment. "CPU spread" = SD and range of the seven CPU clubs' points.
   - Deterministic by seed: two runs give identical tables, apart from the timing line.

2. **The numbers** (60 seeds; the manager presses PICK BEST every round):

   | var | club | pts | pos | obj % | fielded | best | inj/ssn | bans/ssn | CPU inj | CPU bans | CPU SD | CPU range |
   |---|---|---|---|---|---|---|---|---|---|---|---|---|
   | A | BRK | 28.41 | 1.69 | 83.3 | 77.98 | 78.71 | 1.71 | 2.24 | 1.43 | 1.78 | 6.03 | 18.2 |
   | A | HOL | 19.13 | 4.49 | 60.6 | 69.23 | 69.84 | 1.42 | 1.87 | 1.49 | 1.88 | 7.03 | 21.1 |
   | A | DUN | 10.71 | 7.21 | 45.0 | 59.79 | 60.31 | 1.40 | 1.52 | 1.48 | 1.92 | 6.20 | 18.8 |
   | A | ALL | 19.42 | 4.47 | 63.0 | 69.00 | 69.62 | 1.51 | 1.88 | 1.47 | 1.86 | 6.42 | 19.4 |
   | B | BRK | 28.62 | 1.75 | 80.0 | 78.42 | 78.77 | 0 | 0 | 0 | 0 | 6.06 | 18.1 |
   | B | HOL | 18.44 | 4.68 | 58.9 | 69.51 | 69.78 | 0 | 0 | 0 | 0 | 6.89 | 20.7 |
   | B | DUN | 10.72 | 7.23 | 41.1 | 60.06 | 60.32 | 0 | 0 | 0 | 0 | 6.29 | 19.0 |
   | B | ALL | 19.26 | 4.55 | 60.0 | 69.33 | 69.62 | 0 | 0 | 0 | 0 | 6.41 | 19.3 |

   A − B, paired (mean ± SE). The band is points ≥ −2, places ≤ +0.5, objective ≥ −5 pp:

   | club | points | places | objective pp |
   |---|---|---|---|
   | BRK | −0.21 ± 0.46 | −0.06 ± 0.11 | +3.3 ± 3.7 |
   | HOL | +0.69 ± 0.45 | −0.18 ± 0.18 | +1.7 ± 4.8 |
   | DUN | −0.01 ± 0.44 | −0.02 ± 0.11 | +3.9 ± 4.6 |
   | **ALL** | **+0.16 ± 0.26** | **−0.09 ± 0.08** | **+3.0 ± 2.5** (within the band) |

3. **Sensitivity check, `--keep`** (not asked for; added because a real manager may never press PICK BEST): the manager keeps his stored five, which changes only through auto-rotation, and an absent starter is covered for that match only. Over all 540 seasons, A − B is +0.58 ± 0.25 points, −0.16 ± 0.08 places and +5.2 ± 2.7 pp objective: also within the band (if anything slightly easier). Fielded strength: A 68.67, B 68.94, best 69.58.

4. **Why it is not harder.** Injuries and bans hit every club at the same rates: the user's club averages 1.51 injuries and 1.88 bans a season against 1.47 and 1.86 for a CPU club. The five each club fields drops by about 0.3 overall, for everyone alike (69.33 → 69.00 for the user's club). The CPU table spread does not change (SD 6.41 → 6.42).

5. **Limits of the proxy.**
   - The user's own matches are quick-simulated. In a played match the human side uses `humanProfile` and the CPU side `difficultyProfile`, but an injury or ban only changes who plays (their mods). That works the same way on both sides, so the symmetry argument still holds.
   - Pro careers were not measured (the spec scopes the runs to manager mode). The pro himself is never injured or booked.

6. **Not changed:** `EXTRAS`, career difficulty (still 3 levels: `DIFF` / `difficultyProfile`, wizard EASY / NORMAL / HARD), the save format (v2), records' career HARD WIN rule, calibrate and calibrate:difficulty bands. ROADMAP's offer still stands: "ease career difficulty like club matches if the user asks".

7. **Tests and docs.**
   - career_test has one new check, `extras-hook` (44 checks now, also run by `--extras`). It checks:
     - values are replaced only while fn runs;
     - they are restored after a return and after a throw;
     - unknown keys are refused;
     - a season at rates 0 has no injury and no ban.
   - README: one line in the career "Injuries and bans" bullet, plus the tools list and the development command list (`npm run measure:career`).
   - No new game file, so sw.js is unchanged. The tool lives in tools/, which is not precached.
