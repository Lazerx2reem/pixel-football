# Phase 8.1: PLAY NOW and quick matches (v32)

**Not shipped (17 Dec 2026).** PLAY NOW was built and taken out: players choose 1 PLAYER, 2 PLAYERS or
ONLINE on the title, then their teams. ONLINE moved from EXTRAS to the title instead. The spec stays as a
record; nothing below is in the game.

Why: every new player should be playing after one key press. Today it takes four screens.

## The title row
- First row: `PLAY NOW: 5V5`, with `<` `>` when selected, like DIFFICULTY. LEFT/RIGHT cycles 5V5 / 3V3 / 1V1, saved in the settings. ENTER or a tap kicks off at once. It is the row selected at boot.
- **Your club:** the last club you kicked off with as player 1 (saved in the settings; never set: Hollowmead, 3 stars). **The opponent:** random, within 1 star of yours, never the same club.
- **Level:** the title's DIFFICULTY. A newcomer plays at ROOKIE until one of these is true: they chose a DIFFICULTY, they have a match in the records, or they have won a quick match. Quick matches are not in the records, so the settings need their own flag for that win.
- **Weather:** the WEATHER setting. Always on grass. Your TEAMS edits apply.
- New settings fields load with defaults from an older save (never reset the rest), and go in and out of save files.

## The rules
- One period of 120 s. No half-time, no change of ends.
- **Level at 0:00: golden goal.** Play carries on without a stop, a whistle and GOLDEN GOAL on the HUD, with 60 s on the clock. The next goal ends the match after its celebration. At 0:00 again: the normal shoot-out. There is always a winner.
- A penalty kick in flight at 0:00 is played out first, in both periods.
- Goal minutes run 1-90 over the 120 s; a golden goal reads 90.
- Fouls follow the FOULS setting. Feel, auto-switch, celebrations and replays as in 1 PLAYER. No stamina, tactics or substitutions (`T` says so, as in versus).
- **Result panel:** ENTER - PLAY AGAIN (same club and format, a new opponent), ESC - TITLE. The stats page works; players who were not in the match are never listed or picked as player of the match.
- **Not counted** in records or achievements (as challenges). 1 player only, not online.

## 3V3 and 1V1
A keeper plus 2 or 1 outfield players a side, on the same pitch. Slots: 3V3 = 0, 1, 3; 1V1 = 0, 3. The rest are parked (`p.off`, `setOff`).

## Engine (opt-in; off means bit-identical)
- `small`: 1 or 2, the outfield players a side (absent: all 4). `quick`: true, the one period, golden goal and shoot-out.
- Refuse `small` with co-op, lock mode, a bench or a drill, with a clear error.
- **Known traps, each needs an engine check:**
  - `setupKickoff` puts every player back on his spot: the parked ones must be parked again in the same tick, before anything reads them.
  - `doRestart` picks its taker without checking `p.off`.
  - Penalties and the shoot-out: only players on the pitch take kicks (1V1: the same man each time). Parked players never appear.
  - Free kicks: the wall and the markers with 1 or 2 outfield opponents.
  - **A pass with nobody to pass to (1V1), or with only the keeper,** must never be aimed at a parked player. Choose a sensible result (a knock ahead into space) and write it down. The keeper's own distribution and its arrow likewise.
  - Team roles in ai.js (chaser, cover, runner, link, anchor, marking) with 1 or 2 outfield players: somebody always goes for a loose ball, and a 3V3 side does not leave its goal open every attack. Read `mateDefend` and auto-switch in this light too.
- Deterministic: dmath only, no `Math` transcendentals (engine check z). No allocation per frame. No property added to a sim object after it is built. New match fields go into `src/online/state.js` and test:rollback passes, even though quick matches are not online yet.

## Measured, not guessed
New `npm run measure:quick`: each format at each level, against the scripted casual human the difficulty calibration uses. Print goals a match, golden-goal share, shoot-out share, the human's win rate, the share of time a keeper holds the ball, and the longest spell with no shot.
- **Targets (3V3 and 5V5):** 1.5-8 goals a match; under 15% shoot-outs; win rate falling level by level, 45-75% at NORMAL.
- **1V1 is offered only if** it meets: 2-12 goals a match, under 20% shoot-outs, win rate falling level by level, and no spell over 25 s without a shot in 95% of matches. If not, one round of tuning inside the `small` path is fine; after that leave 1V1 out of the row and report the numbers.
- Do not change LEVELS or any shared constant. Tuning applies only when `small` or `quick` is on.

## Checks
test:engine with new checks for every trap above; fingerprint 73/73 unchanged, then new cases added for small / quick; sim_matches diff; test:rollback; test:records if settings changed; a browser run: boot, ENTER, in a match; each format; golden goal; shoot-out; play again; touch.
