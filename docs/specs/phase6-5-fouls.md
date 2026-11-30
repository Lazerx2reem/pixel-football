# Phase 6.5: fouls, free kicks and penalties (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. Steps 1 (settings and controls), 3 (career balance) and 4 (the indoor cage, opt-in `cage`) are merged. The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## The user's choice
"Lenient, ON by default", with a FOULS setting to turn it off. A foul in the box is a penalty. No cards on the pitch (career's simulated bookings stay as they are).

## 1. Engine option `fouls: true` (createMatch)
- **Off means identical:** with the option off, no new code path runs, no extra `rng` draw happens, and every existing fingerprint case (57 now, including 3 cage cases) and `sim_matches` stays identical.
- **What counts as a foul** (only when on), CPU and humans alike:
  1. **A slide that misses the ball but takes the carrier:** a sliding player (`PS.SLIDE`, `!p.slideHit`) whose body reaches the opposing carrier (`b.owner`, not holding) while the existing ball test (match.js `possession`, ~1029-1048) fails.
  2. **A slide that gets the ball through the carrier from behind:** the existing slide hit, when the slider comes from behind the carrier (the "behind" test the standing steal already uses, `(q.x - o.x) * o.fx + (q.y - o.y) * o.fy < 0`).
  3. **A standing challenge from behind** (the steal loop, ~1051-1074), whether or not it would have won the ball.
- **Lenient:** each incident is a foul only with a chance, from the angle (from behind most, from the side less, from the front least) and the slider's speed. The defaults give **about 1.5-4 fouls a match and about one penalty every 5-10 matches** in CPU-vs-CPU play with fouls on at NORMAL; measure it (section 6) and tune the constants (in src/config.js, a `FOUL` block). One incident per slide at most.
- **When a foul is given:**
  - the fouled carrier is stunned as by a slide (`stun`), the ball goes dead where it is;
  - new `EV.FOUL = 14` (event types must stay < 16, main.js `guestEvCount`), with the fouler's `gi` in `ev.a` and the spot in x / y;
  - per-team foul counts in a new `m.fouls` (Int8Array(2) or similar, built at createMatch; `PSTAT_N` and the pstat layout are untouched);
  - the clock stops (it only runs in `ST.PLAY`).
- **A foul in the fouler's own area** (`inOwnArea(foulerTeam, spot)`, src/sim/defs.js) **is a penalty;** anywhere else a **free kick** to the fouled team.

## 2. Free kicks
- `m.restart` at the spot (clamped inside the pitch a little, like a throw-in) for the fouled team, `keeper = false`; `ST.DEAD`, then the existing `doRestart` (match.js ~1425-1464): the nearest outfield player of that team takes it, the opponents are pushed back.
- A free kick close to the opponents' area must not leave the taker inside it or a defender standing on the ball; check `doRestart`'s 38 px push still leaves a sensible wall-less set piece. Use a larger push for free kicks only if 38 looks wrong in the screenshots, and say so.
- In the cage (`cage: true`) free kicks work the same.

## 3. Penalties (in a match)
- **Taken at the real goal** (the end the fouling team defends), not moved to the right-hand goal like the shoot-out.
- **A new match state** for the set piece (for example `ST.PENALTY = 7`), split like the shoot-out into SETUP (players placed: the taker at the spot, the keeper on his line, everyone else outside the D and behind the ball) and AIM (the taker aims and charges, the keeper may dive).
- **Reuse the shoot-out's pieces** in src/sim/pens.js (`aim`, `strike`, `keeperStep`, the CPU taker's and keeper's plans, the human aim and dive controls) by taking the goal end as a parameter instead of the hard-coded `FIELD.x1` / `GK_X`. The shoot-out itself must behave exactly as before (calibrate:pens, test:engine (m), the fingerprint).
- **Once the ball is struck the match goes back to `ST.PLAY`** with the ball in flight: a goal is the normal `scoreGoal` (score, goal log with no assist, the taker's SHOTS and GOALS, the replay, commentary); a save or a miss is live play (a rebound, the keeper's catch, or the ball out for a goal kick through the normal `ballOut`). No stat snapshot or restore; the penalty's numbers are real.
- **Who takes it:** the fouled team's best shooter among the outfield players (a human side: the human's selected player if outfield, else that best shooter; lock mode: the locked player if he is outfield). The keeper is the fouling side's keeper; the human plays him when that side is human (co-op: P1).
- **Humans lost mid-penalty** (SIM TO FULL TIME, the page closing in career or the cup, which simulate the rest): the CPU plan takes over; nothing waits for input that will never come.
- **Built once:** the penalty uses `m.pk` (build it at createMatch when `fouls` is on, as `pens` does); nothing allocated per tick.
- **The half cannot end** between the foul and the kick (the clock is stopped); it can end right after.

## 4. Around the match
- **HUD** (src/ui.js): a short "FREE KICK" banner on a free kick; "PENALTY" during the set piece, with the shoot-out's aim / dive hints for the human (reuse its prebuilt strings; the key names come from `keyLabel`, step 1). Strings prebuilt, no allocation per frame.
- **Sound:** a sharp whistle on `EV.FOUL` (src/main.js `dispatch`); the existing whistle for the restart. Pad rumble (step 1): a medium one for the fouled human's pad.
- **Commentary** (src/commentary.js, lines prebuilt in `reset` ~58-82): "FOUL BY <NAME>", "FREE KICK", "PENALTY!", the taker scoring or the keeper saving. Pick a few lines; no allocation per frame.
- **Replays** (src/replay.js ~179): a goal from a penalty replays from the run-up, not from before the foul; the new state must be treated like a stoppage there.
- **The stats page** (the match stats screen, src/ui.js; grep `POSSESSION`): a FOULS row. Only shown when the match had fouls on.
- **Online:** fouls stay OFF online in this step (step 9 turns them on with the snapshot changes). The guest never sees the new state.

## 5. Where it is on
- **A FOULS setting row** (src/settings.js `SETTING_ROWS`, at the end so it stays above CONTROLS; step 1's decisions explain the list), ON/OFF, **default ON**. The help line explains it ("FREE KICKS AND PENALTIES FOR LATE TACKLES").
- **On** (when the setting is ON): every human match: 1 PLAYER, 2 PLAYERS (versus and co-op), career played matches, SUMMER CUP played matches.
- **Off always:** CPU-vs-CPU simulations (career and cup sims, the season sim), training and drills, the title demo, the calibrations (unless a flag asks), online (until step 9).
- Career: a played match with fouls on is committed the usual way; the simulated bookings and bans are unchanged.

## 6. Tests and measurements
- **test:engine:** each foul type in a constructed position (a slide that misses the ball into the carrier, a slide from behind that wins the ball, a standing challenge from behind); a free kick (DEAD, then PLAY with the fouled team on the ball and the opponents pushed off); a penalty at **both** ends (a foul in the left area and in the right area), with a goal counted in the score, goal log and stats, and a save that leaves the ball live; the clock stopped through the penalty; a human taker's aim and a human keeper's dive through an input slot; a CPU taker; a human removed mid-penalty; determinism (the same seed twice is identical); gated (fouls off: no `EV.FOUL` in many matches).
- **A measurement** (a small tool or an engine-test section): fouls and penalties per match over a few hundred CPU-vs-CPU matches with fouls on, at NORMAL and at the extreme levels; report the numbers.
- **Fingerprint:** confirm every existing case is identical first, then add foul cases (a few seeds, fouls on, one of them in the cage) and `--write`.
- **calibrate:pens** passes unchanged; **calibrate** and **calibrate:difficulty** pass (fouls off there); also run calibrate:difficulty with fouls on (add a flag) and confirm the levels stay evenly spaced; report.
- **Browser:** extend npm test (or test:teams-ui) with a match with fouls on: force a foul (a test hook on `window.__pf` that places a slider), see the FREE KICK banner, force one in the area and take the penalty with the keyboard (it scores, the score goes up); the FOULS setting row (test:extras: stored, default ON, OFF gives a match with `fouls` off); the stats page FOULS row; no per-frame allocation in a 1P match with fouls on; frame_check; screenshots of a free kick, the penalty set piece and the stats page.
- **All existing suites pass.** sim_matches equals the reference (except us/tick).
- **sw.js:** precache any new file; **do not change VERSION** (the merge does that). README: a line on fouls and the setting.

## Decisions taken
- **Neutral when off.** New match fields, all made in createMatch with their final types: `m.fouls` (a `Uint8Array(2)`, or null when off), `m.restart.kind` (0 out of play, 1 free kick, 2 penalty) and the player flag `slideFoul`. `m.pk` is now also built when `fouls` is on, and its new fields (`end`, `flight`, `duty`, `shot`) are made in `makePens`. With the option off no new branch runs and the rng is drawn exactly as before: 57/57 fingerprint cases identical and `sim_matches` equal to the reference except the us/tick line. Then five foul cases were added (`fouls/1p`, `2p`, `demo`, `coop`, `cage`; the hash also takes `m.fouls` there) and written: 62/62.
- **The chance** (`FOUL` in src/config.js, `foulRoll` in match.js, one rng draw per incident):
  - by angle, linear in the cosine between the carrier's facing and the direction to the challenger: 0.05 from the front, 0.21 from the side, 0.65 from behind;
  - × the slide's speed (0.5 at `slideV1` up to 1 at `slideV0`);
  - × the kind: 1 for a slide that misses the ball and takes the man, 0.5 for a slide that wins the ball through him from behind, 0.3 for a standing challenge from behind;
  - × 2 in the fouler's own D (`areaMul`).
- **When each incident happens.** A slide's body reaches the carrier within `FOUL.bodyR` = 8 px (players are kept 7 apart). One incident per slide (`p.slideFoul`), whether or not it was a foul. A standing challenge is rolled once per steal attempt (one per `stealCooldown`, 0.34 s), from behind only. A keeper in his own D is exempt there (he plays with his hands).
- **Tuning result** (`npm run measure:fouls`, 300 whole matches a row): CPU v CPU at NORMAL 2.23 fouls a match (11% of matches have none), inside the 1.5-4 target; easy 0.54, hard 5.42; club matches 0.85 (ROOKIE), 1.19 (NORMAL), 1.44 (EXPERT); the scripted box dribbler v NORMAL 1.61. Almost all are slides (standing challenges from behind: about 0.01-0.02 a match).
- **The penalty target cannot be reached by tuning.** The CPU shoots from up to 140 px, the D is 46 px, and the keeper claims most balls that come into it, so a CPU carrier is almost never challenged inside the opposing D. Measured at NORMAL with `areaMul` 2: 8 penalties in 600 CPU v CPU matches (one in 75). With every chance set to 1 it is still only one in 40, at 7.45 fouls a match (far over the fouls target). The scripted human who dribbles into the box earns one in 33 (9 in 300). Club matches: one in 50 to one in 300. Reaching one in 5-10 would need a design change, for example a penalty zone bigger than the keeper's D, or a CPU that carries the ball into the box. That is left to the user.
- **After a foul:**
  - the carrier is stunned (`stunOnSlide`), and the ball stops with no owner where it is;
  - `EV.FOUL` is emitted (a = the fouler's gi, x / y = the carrier);
  - the state is DEAD for `FOUL.delay`, 1.2 s, the time the HUD call is shown. Then a free kick goes through `doRestart`, or the penalty starts.
- **The free kick:**
  - the spot is clamped 12 px inside the end lines and 7 inside the touchlines, then pushed radially out to `AREA_R` + `kickGap` (52 px) from the fouling side's goal;
  - the taker faces the goal he attacks (out-of-play restarts still face the middle);
  - `doRestart`'s 38 px push is kept for free kicks. In the playtest free kick (screenshot 26) the taker stands 59 px from the goal, 13 px outside the D, facing it. The nearest defender is exactly 38 px off, inside the D, and the keeper is on his line: a clear set piece with no wall, and nobody on the ball. So a free kick gets no larger push;
  - in the cage free kicks are the same.
- **The penalty (`ST.PENALTY` = 7):**
  - it uses the shoot-out's pieces with `pk.end`, the goal the fouling side defends (+1 right, -1 left). The shoot-out sets `pk.end = 1` and reads nothing else new, so it is unchanged (calibrate:pens, engine check m, fingerprint);
  - placement: the taker 5 px behind the spot (`PEN.spotDist`); the keeper on his line; the kicking side's keeper at home; the other seven on an arc 60 px (`AREA_R` + 14) from the goal's centre at -45..45 degrees (outside the D and behind the ball), defenders and attackers in turn, facing the goal;
  - SETUP lasts `PEN.setupTime`. AIM starts with the whistle and has the shoot-out's human aim and charge or the CPU run-up (a human who never strikes shoots after `PEN.aimMax`);
  - the strike goes through `doShoot`, as a shoot-out kick, so the shot and the stats are real.
- **The kick in flight.** The match is `ST.PLAY` with `pk.flight` set. During the flight:
  - the keeper keeps his penalty plan: the CPU's planned dive, or the human's dive through his slot (`flightKeeper`, applied after the AI);
  - a human keeper keeps his selection, and auto-switch and his normal controls skip him.
- **When the flight ends** (another touch, the keeper's, off the post, out, a goal, or `PEN.flightMax`):
  - that human goes back to the outfield player nearest the ball (`switchSelection`, with the SWITCH blip);
  - a goal is the normal `scoreGoal`: the taker scores and there is no assist, because `setPiece` clears the claims;
  - a save or a miss is live play.
- **The clock** stops from the foul to the strike (it only runs in PLAY). It runs during the flight, but the half cannot end until the flight is over (match.js PLAY case).
- **Who takes and keeps:**
  - the taker is a human side's selected outfield player: in lock mode the locked player, in co-op P1's player. Otherwise it is the fouled side's outfield player with the lowest `p.aim` (`PEN_ORDER` breaks ties);
  - the human takes it only when he controls that player;
  - the keeper is the human's (P1 in co-op) except in lock mode, where the pro never keeps goal, as in the shoot-out;
  - `checkHumans` hands the part of a human whose slot was taken away (SIM TO FULL TIME, a page closing) to the CPU plan; in AIM the CPU run-up starts at once.
- **HUD:**
  - "FREE KICK" or "PENALTY" (scale 2, y 58) while the ball is dead after a foul;
  - in the set piece: "PENALTY" during SETUP, then the shoot-out's aim mark (at the goal the kick is taken at), the taker line (side and name, or "PENALTY" with no names) and the shoot-out's prebuilt hints, factored into `aimMark` / `takerPlate`;
  - markers only over a human taker or keeper, and no lock arrow;
  - the commentary ticker is hidden in the set piece;
  - stats page: an eighth row FOULS when `m.fouls` exists. The rows start 1 px higher and the rule, PLAYER OF THE MATCH, the name and the prompt sit 8, 7, 6 and 2 px lower; the LEFT/RIGHT line stays at 151.
- **Sound, rumble and crowd:**
  - `sfx.foul()`: one sharp blast (higher, louder and harder at the start than the restart whistle, warbling faster). `whistle()` and `foul()` now share `_blast`;
  - rumble: the medium kind (`RUMBLE.TACKLE`) on the pad driving the fouled carrier (`ball.lastTouch` at the foul);
  - the crowd's excitement is 0.5 during the set piece.
- **Commentary** (built in `reset` only when fouls are on):
  - "FOUL BY <NAME> - FREE KICK" / "FREE KICK: A LATE ONE FROM <NAME>";
  - "PENALTY! FOUL BY <NAME>" / "PENALTY! <NAME> BRINGS HIM DOWN";
  - a goal straight from the kick: "GOAL! <NAME> SCORES THE PENALTY" / "<NAME> TUCKS AWAY THE PENALTY";
  - the keeper saving it (held, or parried, shotId + 1): "PENALTY SAVED BY <NAME>!" / "<NAME> SAVES THE PENALTY!";
  - out off the taker: "<NAME> MISSES THE PENALTY".
- **Replays.** `ST.PENALTY` frames count as a stoppage. A goal from the kick replays from 15 set-piece frames before the run-up whistle (found in the recorded events), so not from the placing or from before the foul. The whistle sounds in the replay.
- **Where fouls are on:**
  - the FOULS row is the last value row (above CONTROLS), ON by default;
  - on in 1 PLAYER, 2 PLAYERS (versus and co-op), career played matches and SUMMER CUP played matches;
  - never in the attract match, training, online (host and guest) or any simulated match. The calibrations only with `--fouls` (difficulty_calibrate).
- **Tests and tools:**
  - test-only `stageFoul(m, pen, ti)` (match.js) and `__pf.forceFoul(pen, ti)`; they place a real slide, and the roll is real;
  - `tools/fouls_measure.mjs` (`npm run measure:fouls`);
  - engine check (t), replay_test (penalty replays), records_test (the setting);
  - browser: npm test (free kick, penalty by keyboard, stats page, allocation check with fouls on), test:extras (the row, where fouls are on, the stats row on / off), test:tournament-ui (a cup match has fouls on);
  - two older tests read `m.pk` as "shoot-outs on" and now read `m.pens`. test:controls and test:extras now expect CONTROLS at row 11; the extras settings walk moves one row further.
  - No new src file, so sw.js is unchanged.
