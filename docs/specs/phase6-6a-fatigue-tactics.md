# Phase 6.6a: fatigue, in-match tactics and the pause menu (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. Steps 1-5 are merged (settings and controls, saves, career balance, the cage, fouls), plus 1b (easier default keys: in 1-player ENTER shoots and SHIFT sprints; presses that open or close a panel are ignored for `OK_GUARD` = 0.4 s via `input.takeOk()` / `dropOk()`) and 7a (menu music, silent in matches). Line numbers below are from before those merges: find the code by name. Step 6 is split: **6a (this spec): fatigue, tactics and the pause menu; 6b (next): substitutions.** Leave room for 6b's SUBS row, but do not build subs. The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## The user's choice
"In-match tactics, subs and fatigue: every match vs the CPU (1P, co-op, career, cup). The CPU uses them too."

## Where it is on
- **On:** every match with a human side against the CPU: 1 PLAYER, 2 PLAYERS TOGETHER (co-op), career played matches, SUMMER CUP played matches.
- **Off:** 2 PLAYERS VERSUS (no CPU side), online, training and drills, the title demo, every CPU-vs-CPU simulation (career, cup, the season sim), the calibrations.
- **Off means identical:** both features are opt-in createMatch options; with them off no new path runs and every fingerprint case and `sim_matches` stay identical.

## 1. Fatigue: engine option `stamina: true`
- **A per-player multiplier `p.sta`,** 1 by default (born fractional: create it as `D`, then set 1, like the other fractional fields; see match.js). Create it in the player builder for every match, on or off: **never add a property to a sim object (the match, its teams, players, the ball) after it is built**, tests included (ROADMAP working rules: one extra property deoptimizes the sim and every later match allocates). The same goes for any tactic state on the team or the match. It joins the speed product at match.js ~712 (`team.skill.speed * p.spd * m.speed`) **and** every AI copy of it (src/sim/ai.js ~373, ~532, ~618, `S[MAXSP]` and `run`), so the AI's predictions match the real speed. Multiplying by exactly 1 keeps the off case identical.
- **Drain and recovery** (constants in src/config.js, a `STAMINA` block):
  - sprinting drains the most, running a little, walking or standing recovers slowly;
  - the floor is about **0.85** (a fully tired player is about 15% slower);
  - half time gives back part of it;
  - keepers drain much less;
  - tune it so a player who sprints most of the time reaches the floor around the hour mark of a full match, and a player who mixes running and sprinting ends near 0.92-0.95. Measure and report.
- **The HUD** (src/ui.js): a small stamina bar for each human's selected player (P1 and, in co-op, P2), near the existing player marker or the scoreboard, palette-exact, only when `stamina` is on. Nothing allocated per frame.
- **Career:** a played match with stamina on changes nothing in the save format. Fitness after a match is unchanged in 6a (6b ties it to minutes played).

## 2. In-match tactics: engine option `tactics`
- **Three profiles per team, built before kick-off:** DEFENSIVE, BALANCED, ATTACKING (career's `TACTICS`, src/career/model.js).
  - Club matches (teams and career): call `teamSetup(players5, t, ...)` (src/career/model.js ~197) for t = 0, 1, 2. The team's own tactic is the starting one, and its profile must equal what the match uses today, field for field, so a match where nobody changes tactic is identical.
  - Plain 1P / co-op (difficulty profiles from `AI[...]`, match.js ~231): BALANCED is a copy equal to today's profile; DEFENSIVE and ATTACKING apply the same tactic deltas career uses (`aggression`, `pressDist`, `slide`, `push`, `drop`; model.js `MAP.t*`). One shared helper builds them.
  - Pass them in as `tactics: [[d, b, a], [d, b, a]]` with the starting index per team. **Never mutate the shared `AI[...]` objects** (match.js ~231), and never allocate when a tactic changes: switching only points `team.skill` at another prebuilt object (check nothing caches values from `team.skill` at kick-off that would then be stale; ai.js reads it per think).
- **The human changes it** from the pause menu (section 3). The change applies when play resumes.
- **The CPU changes it:** from about 70% of the match, when losing it goes ATTACKING; when winning by one in the last 15% it may go DEFENSIVE. At most a couple of changes a match, deterministic from the match state and `m.rng` (the rng draw only happens when `tactics` is on). A short HUD note when the CPU changes ("CAS GO ATTACKING"), prebuilt.
- **Career:** the in-match tactic does not change the club's saved tactic.

## 3. The pause menu
- **One menu for every match** (today: career and cup have RESUME / SIM TO FULL TIME toggled with `1 - pauseIdx`, main.js ~1096-1130; 1P/2P has ENTER - RESUME / Q - QUIT TO TITLE; src/ui.js `drawPause` ~738-752). Rows, built from the match type:
  - `RESUME`;
  - `TACTIC  < BALANCED >` (LEFT/RIGHT or ENTER cycle it; only when `tactics` is on);
  - (6b will add `SUBS` here);
  - `SIM TO FULL TIME` / `SIM SHOOT-OUT` (career and cup, as today);
  - `QUIT TO TITLE` (1P / 2P / co-op, as today's Q).
- **Navigation:** UP/DOWN with modulo over the rows (not `1 - pauseIdx`), the cursor starts on RESUME, PAUSE (ESC / START) resumes at once, Q keeps its current shortcut meaning per mode. Keep 1b's guard: ENTER on RESUME resumes, and the press that resumed, held on, neither charges nor shoots (test:controls checks it: 'pause panel (ENTER - RESUME)'); ENTER on TACTIC must not resume. Pausing during a free kick or a match penalty (fouls, `ST.PENALTY`) resumes into the same set piece. Touch: the rows tap (`hitRow`), as the other menus.
- The panel grows to fit the rows; palette-exact; frame_check clean at 320x180. Co-op: either human can change the tactic. Lock mode (career pro): the human can still change the tactic.
- Online keeps its own pause handling (untouched).

## 4. Tests
- **test:engine:** stamina neutral when off (identical), drain and recovery numbers, the floor, half time, keepers; the AI's predicted speed equals the real speed with a tired player (the existing "AI speed agrees" kind of check); tactics: the starting profile equals today's (field for field) for a club match and a plain 1P match; switching points `team.skill` at the prebuilt object without allocating; the shared `AI[...]` objects unchanged after a match; the CPU's late switch; determinism.
- **Fingerprint:** confirm every existing case identical first, then add a few cases with `stamina` and `tactics` on (one with a tactic change mid-match) and `--write`.
- **calibrate** and **calibrate:difficulty** pass (both features off there). Also run `calibrate:difficulty` with both on (add a flag) and report whether the levels stay evenly spaced.
- **Browser** (npm test or test:career-ui and test:teams-ui, where they fit): pause → TACTIC cycles and the match uses it (`team.skill` is the chosen profile via `window.__pf`); the stamina bar is drawn and shrinks after a long sprint (use `__pf.step`); career and cup pause rows (SIM TO FULL TIME still works); 1P QUIT TO TITLE still works; no per-frame allocation in a 1P match with both on; frame_check on the pause panel in each mode; screenshots of the pause panel (1P, career) and the stamina bar.
- **All existing suites pass,** including test:controls, test:saves and test:music. sim_matches equals the reference (except us/tick). The fingerprint has 62 cases now (57 + 5 fouls).
- **sw.js:** precache any new file; **do not change VERSION** (the merge does that). README: a short section on tactics and fatigue.

## How to work (this lane)
- Work only in this worktree (`.worktrees/engine`, branch `phase6-engine`). Do not commit, do not push, do not touch the main checkout or the other worktrees.
- Another agent runs browser suites at the same time. Run **every** browser suite through the shared lock script (the path is given in your task). Node suites need no lock.
- The machine is slow. Known flaky checks: "title: 60 fps" and the per-frame allocation checks; re-run once before investigating.
- Report: what you built, the decisions, the measured stamina numbers, every suite's result, and the screenshots to look at.

## Decisions taken
- **Off means identical.** New fields, made in the builders with their final types: `p.sta` (born fractional in `makePlayer`, set to 1), `m.stamina` (a boolean) and `m.tactics` (null when off; when on, built in createMatch by `makeTactics`: `sets` (two arrays of three prebuilt profiles), and the typed arrays `cur`, `cpu`, `changes`, `rolled`, `note`). `p.sta` goes into every speed product right after `p.spd` (match.js updatePlayer, ai.js keeper rush, receiveRun, chaser), so x 1 changes nothing. With both off: 62/62 fingerprint cases identical and `sim_matches` equal to the reference except the us/tick line. Five cases were then added (`stamina/1p`, `tactics/1p` with two human changes, `tactics/coop`, `tactics/demo` where the CPU changes twice, `tactics/club`; the hash also takes `p.sta` and `tactics.cur` there) and written: 67/67.
- **Fatigue** (`STAMINA` in src/config.js; match.js `tire`, `halfRest`):
  - it only changes while the clock runs (`ST.PLAY`), so it is frozen in stoppages, set pieces and shoot-outs;
  - per second of play: sprinting (the sprint button on and moving faster than 40 px/s, or a slide or dive) drains 0.0019, running (faster than 40 px/s) drains 0.00012, slower recovers 0.0007 (**slowed 31 Dec on the user's word after playing a career, "the energy or the stamina of the players decreases very quickly ... it should be a bit gradual or slower": sprint 0.0010, run 0.00007; a constant sprinter is at 0.93 at half time and 0.88 at the end and never reaches the floor, a mixed player ends near 0.98; `SUBS.tired` went from 0.985 to 0.990 with it**);
  - keepers drain x 0.25; half time gives back 35% of what is missing; the floor is 0.85.
- **Measured** (`npm run measure:stamina`, new: tools/stamina_measure.mjs, 60 whole matches a row, at 90'):
  - CPU v CPU at NORMAL: keepers 1.000, defenders 0.982, forwards 0.931 (0.898-0.966);
  - a club match at NORMAL with the scripted casual human: his side's outfielders 0.969, the CPU's 0.984;
  - a career pro in lock mode who holds SPRINT all the time (89% of play sprinting) reaches the floor at 61' on average (median 62', 60 of 60), after 0.854 at 45' and 0.905 after half time;
  - a pro who mixes (18% sprint, 72% run) ends at 0.946 (0.934-0.962).
- **The stamina bar:** 9x4 px above the selected player's marker (INK frame, SLATE track, a 7 px fill that is G5 above 60% of the range, YELLOW above 30%, ORANGE below), for each human's selected player (P1, and P2 in co-op). Hidden while the shoot-out markers show and at full time, like the marker.
- **Where it is on** (main.js): `vsCpu(o, spec)` turns both on for club 1P and co-op (`startTeamsMatch`, not 2 PLAYERS VERSUS), every played career fixture, and cup ties with a CPU side. A plain `startMatch('1p' | co-op)` gets them too, with the difficulty profiles as BALANCED (`opts.stamina` / `opts.tactics` false turn either off; tests only). `app.noVsCpu` is a test hook. Online, training, the demo, simulations and calibrations never pass the options.
- **Tactic profiles:**
  - Club matches (teams.js `matchSpec` → `spec.tacSets`, career flow.js `buildSpec` → `tacSets` and `aiTacSets`): `teamSetup(players, k)` for k = 0, 1, 2, each through the same mapping as the side's profile (mateProfile / levelProfile; career difficultyProfile / humanProfile / copy). The club's own tactic uses the very setup the profile came from, so it equals today's profile field for field. `matchOpts` does not pass them: main.js does.
  - Plain sides: `tacticProfiles(base)` (career/model.js, new, with `tacticOf`). BALANCED is a copy of the AI[...] profile. DEFENSIVE and ATTACKING move aggression, slide, push and drop by career's `MAP` deltas from BALANCED, and scale pressDist by `tPress[k] / tPress[1]`. The shared `AI[...]` objects are never written.
- **Changing tactic:** `setTactic(m, t, k)` (match.js, exported) only sets `tac.cur[t]`, points `team.skill` at `tac.sets[t][k]` and stamps the HUD note. It allocates nothing (the engine test: about 10 KB of heap growth over 200k switches), and the sim reads `team.skill` afresh at every use, so nothing goes stale.
- **The CPU's changes** (`TACTIC` in config, match.js `cpuTactics`, every PLAY tick once 70% of the match is played; only on sides with no human, `tac.cpu`):
  - losing → ATTACKING;
  - winning by exactly one from 85% → DEFENSIVE with a 60% chance, one `m.rng` draw per score (`rolled` = the goals total when it rolled);
  - at most 2 changes per side a match. The rng is only drawn when tactics are on.
- **The HUD note** "`<CODE> GO <TACTIC>`" (the code in its chip colour, the tactic in its tint: DEFENSIVE SKY, BALANCED YELLOW, ATTACKING ORANGE) shows for 2.5 s under the scoreboard after any change, the CPU's or the human's. It is not shown at half time or full time.
- **Leaving a career match** (SIM TO FULL TIME, or the page closed while live): `abandon` writes `leftTactics(spec)` into the match's own sets (the CPU's plain sets on easy, as `leftProfiles`), so each side keeps its current tactic. The CPU's late changes go on in the simulated rest. A pick pending on the TACTIC row is applied first. The spec is never touched. A cup tie left mid-match keeps the current skills as before. A match recovered after a reload (`simulateAsPlayed`) is a simulation: no tactics. The career save format and the club's saved tactic are unchanged.
- **The pause menu:**
  - rows: `PAUSE_ROW` (ui.js; SUBS = 2 is reserved for 6b), built per frame into a prebuilt `Uint8Array` by `pauseRows`;
  - TACTIC is shown only when the match has tactics and a human side, and not in a shoot-out (`ST.PENS` or one due), where tactics do nothing;
  - the cursor opens on RESUME and the TACTIC row on the tactic now played. The pick (`app.tacPick`) applies when play resumes by any way (PAUSE, RESUME, SIM). LEFT/RIGHT step it either way, and OK on TACTIC steps it forward without resuming;
  - the panel is 150 px wide and 38 + 12 per row high, centred, with the rows tappable (`hitRow`, axis 0).
- **Co-op and lock mode:** the menu takes the shared UI keys, so either human can change the side's tactic. A career pro in lock mode can change it too (it is the human's side).
- **Online:** the guest's own menu is untouched. The host's pause now uses the shared handler, which shows RESUME / QUIT TO TITLE (no tactics online), as before but as rows.
- **`calibrate:difficulty --vs-cpu`** (new flag) runs every match with both on: the spec's sets, and `tacticProfiles` of the replaced profiles on the old rows. Only the CPU side changes late (`tactics.cpu[0] = 0` for the proxy or bot). Result (800 matches a level), every band passes, the levels still evenly spaced:
  - step 0.563 (0.639 with both off);
  - gaps ROOKIE→EASY 0.530, EASY→NORMAL 0.590, NORMAL→HARD 0.445, HARD→EXPERT 0.681 (band 0.422-0.704; NORMAL→HARD sits near its lower edge);
  - EXPERT ~ old HARD (|diff| 0.034), NORMAL ~ halfway (|diff| 0.121, limit 0.141);
  - the scripted casual human, who sprints whenever he chases, does a little worse at NORMAL: GD -0.53 against -0.18 with both off.
  `calibrate` and `calibrate:difficulty` (both off) pass unchanged.
- **Tests added or changed:**
  - test:engine check (u): ten parts, listed in its output;
  - npm test: the 1P pause panel and its rows, ENTER on RESUME is no shot, TACTIC cycling and its application, the HUD note, the stamina bar shrinking after a sprint, 1P QUIT TO TITLE, and 2P with neither feature; the allocation check now runs with both on;
  - test:career-ui: the career rows, TACTIC applied on RESUME, frame_check on the panel, no TACTIC in a shoot-out;
  - test:tournament-ui and test:extras: UP wraps to SIM;
  - test:controls: the RESUME-row panel, and the sprint speed includes `p.sta`;
  - test:touch: the rows tap;
  - test:teams: `spec.tacSets` and 67 fingerprint cases.
