# Phase 3.1: club tournament "SUMMER CUP" (build spec)

Built SECOND in Phase 3, after co-op (3.2), which it offers. Read `ROADMAP.md` first: its
"Working rules" apply. Where this spec and the roadmap's 3.1 notes differ, this spec wins.

## 1. Format
- 16 clubs (all of `TEAM_CLUBS`, with the user's TEAMS edits: names, codes, line-ups, tactics).
- **Groups**: 4 groups of 4 (A-D), drawn with a seeded shuffle so a human's club(s) can be in
  any group (two human clubs in VERSUS go into different groups, so they can only meet in the
  knockouts). Each group plays a single round robin: 3 matchdays x 2 matches per group = 8
  matches per matchday. Win 3, draw 1. Order: points, goal difference, goals for, head-to-head
  points, then a seeded coin (stored, so the order never changes on reload).
- **Knockouts**: top 2 of each group. QF: A1-B2, B1-A2, C1-D2, D1-C2; SF: winner(A1-B2) v
  winner(C1-D2), winner(B1-A2) v winner(D1-C2); F. A level knockout match goes to a **shoot-
  out**: played (createMatch `pens: true`) when a human plays it, simulated with
  `shootout()` (career/schedule.js) otherwise.
- **Rounds**: MD1, MD2, MD3, QF, SF, F (6 rounds). A human club knocked out (or eliminated in
  the groups): the user can watch the rest simulate round by round (CONTINUE) to the final, or
  quit.

## 2. Players
- On NEW CUP: `1 PLAYER`, `2 PLAYERS - VERSUS` (each human picks a club; they can meet in the
  knockouts, then it is a 2P match), `2 PLAYERS - TOGETHER` (one club, co-op from 3.2).
- A match between a human club and a CPU club: 1P with that human's slot. In VERSUS, P2's
  matches against the CPU are played on P2's keys **as the only human** (show `P2'S MATCH` on
  the pre-match screen); P1's on P1's keys.
- CPU opponents play at the title's DIFFICULTY level (stored with the cup at creation).
- Weather: each human-played match uses `pickWeather(matchSeed)` (src/weather.js); simulated
  matches are CLEAR NIGHT. `feel: true` for every human match (as main.js does for any).

## 3. Code
- New `src/tournament/`: `logic.js` (pure, Node-runnable: draw, fixtures, tables, standings,
  bracket, round play with an injected "played result" for the human matches, simulation of
  the rest), `ui.js` (`createTournamentUi({input,sfx,storage})` -> `{open, update, draw, screen,
  ui}`, the usual pattern), `screens.js` (drawing).
- Reuse from `career/schedule.js`: `shootout`, `tieWinner`, `matchSeed`, `addToTable`. Copy and
  generalise the 8-club helpers (`emptyTable`, `standings`, `drawCup`) inside the tournament
  module; **do not edit career code**.
- **CPU-vs-CPU games**: `Teams.matchSpec(e, h, a, [false,false], level, seed)` ->
  `createMatch(Teams.matchOpts(...))` -> a local `runToEnd` -> a summary (score, goals by gi),
  the pattern in tools/teams_test.mjs (~528-543). `F.simulate` cannot take a teams spec.
- **Storage** `floodlight-fives.tournament.v1`: the whole cup state with a strict decoder that
  never throws (null -> no cup; CONTINUE disappears) and a `live` flag set at kick-off of a
  played match and cleared when its result is in, with recovery like career `recoverLive`: a
  saved `live` cup on load simulates that fixture (CPU profiles as played) and adds a
  `MATCH ABANDONED - RESULT SIMULATED` line. The pause menu offers `SIM TO FULL TIME` (as career),
  and `pagehide` commits synchronously (as career). Commit at **match over** (`matchOver(m)`,
  after a played shoot-out), with the played shoot-out passed in, exactly like the career fix in
  2.1.
- main.js: a `SCREEN.TOURNAMENT`, branches in handleUi / render / frame, `startTournamentMatch
  (spec)`, `endTournamentMatch()`; records via the usual `recordFinished` (mode 1p / 2p / coop
  as played).

## 4. Screens (400x225, palette-exact, 6x8 font, no overlap)
- **Title**: a new `TOURNAMENT` row (between CAREER and TEAMS). The title panel holds 6 rows
  today (y 91 + i*9, divider at 146): re-lay it out for 7 rows plus the two help lines without
  overlap. **Update every playtest that walks the title rows.**
- **Hub**: `CONTINUE` (when a cup is saved) / `NEW CUP` (confirm NO/YES when one is saved) /
  `BACK`.
- **Setup**: players (the three choices), then club pick(s) reusing the TEAMS pickers' look.
- **Groups**: the four group tables (P W D L GD PTS) in a 2x2 grid, human clubs highlighted.
- **Next match / round**: this round's fixtures (human ones marked), PLAY (ENTER) for a human
  match or SIMULATE ROUND when the human has no match this round; after a played match the
  round's other results.
- **Bracket**: QF -> SF -> F with scores and pens (borrow career `drawTie`'s look).
- **Champion**: the winner, the user's finish (e.g. `OUT IN THE SEMI-FINAL`), BACK to the hub
  (the finished cup stays viewable until NEW CUP).
- LEFT/RIGHT switch between GROUPS / FIXTURES / BRACKET pages where it makes sense; footer help
  lines as in career.

## 5. Records
- Achievement appended: `{ id: 'tournament-winners', name: 'TOURNAMENT WINNERS', desc: 'WIN
  THE SUMMER CUP' }` (a human club wins the final; in VERSUS either human).
- Played matches count in the usual mode records (1p / 2p / coop); nothing else new.

## 6. Tests
- `tools/tournament_test.mjs` (npm `test:tournament`, Node): draw (groups of 4, VERSUS clubs in
  different groups, deterministic by seed), fixtures (every pair once), tables and tie-breaks
  (incl. head-to-head and the stored coin), knockout pairing, level knockouts get a shoot-out,
  a played result + played pens are used verbatim, a full cup simulated end to end for many
  seeds (always one champion, never a level knockout without pens), strict decoder (fuzz:
  corrupt saves -> null, never throws), live recovery, the human's elimination path.
- A new browser suite `tools/playtest_tournament.mjs` (npm `test:tournament-ui`, port **8151**):
  title row, hub, setup (all three player choices), group/fixture/bracket screens (frame_check,
  palette), play one human match through to the round results (short halves via a test hook),
  a knockout draw goes to a played shoot-out, pause -> SIM TO FULL TIME, reload mid-match ->
  recovery, champion screen; screenshots.
- Existing suites: update title-row walking; all pass. Fingerprints unchanged.
- `sw.js`: add the new files, bump VERSION. README: the SUMMER CUP section.
