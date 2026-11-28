# Phase 3.2: two players together vs the CPU (co-op) (build spec)

Built FIRST in Phase 3 (before the tournament, which must offer co-op). Read `ROADMAP.md`
first: its "Working rules" apply (opt-in engine changes, identical fingerprints, no per-frame
allocation, palette-exact 6x8 screens, strict storage decoders, sw.js VERSION bump, slow browser
tests one at a time). Where this spec and the roadmap's 3.2 notes differ, this spec wins.

Since the roadmap was written, Phase 2 and a feel fix landed; co-op must work with all of them:
skill moves (`team.skHeld/skUsed`, `team.giveGo`), the feel fix (`m.feel`, `team.recv`,
jockeying vs a *human carrier*, faster human passes, smarter aim assist, calmer auto-switch),
shoot-outs (pens.js `humanT/humanK`), replays and weather.

## 1. Engine (opt-in)
- New createMatch option **`ctrl0b`**: a second human input slot on team 0. Absent/null ->
  every path identical to today (fingerprints 49/49 before adding co-op cases).
- Per team: `team.ctrl2` (slot or null) and `team.selected2` (player index, never equal to
  `team.selected`). Choose the cleanest representation (two parallel field sets, or a small
  per-controller record array built once in `makeTeam`); the per-human state that today lives
  on the team (auto-switch `sw*`, `skHeld/skUsed`, `recv`, the one-two's owner, `idleTicks`)
  must exist **per human** so the two never interfere. Whatever you choose, the single-human
  paths must stay bit-identical (the fingerprint proves it).
- `humanCmd` runs for both humans (P1 drives `selected`, P2 drives `selected2`).
- **Selection rules** (never give one human the other's player; never the keeper):
  - `switchSelection` for human h skips the other human's player.
  - **A pass** by human h to a team-mate: h's selection moves to the receiver (as today), unless
    the receiver is the other human's player, in which case h keeps his own selection (h picks
    the best free mate by the switchSelection distance rule) and the receiver stays with the
    other human. The receive assist (`recv`) belongs to whoever controls the receiver.
  - **A loose ball or a tackle won by an AI mate** (`takeBall` by a player neither human
    controls): the human whose current player is **further** from the ball takes the new
    carrier (the nearer one is probably well placed); ties go to P1.
  - Auto-switch (when on) runs per human with its own state, never picks the other human's
    player, and never takes the carrier away from the other human.
- **AI** (`ai.js thinkTeam`): the single `human` index becomes two, both skipped; the "mates
  leave the ball to the human" chaser rule uses the nearer of the two humans; lock-mode
  logic is unchanged (co-op never uses lock).
- **CPU jockeying** (feel): "human carrier" includes the second human's player.
- **Skill moves**: the one-two keeps control with the passer of either human; the returning
  mate cannot be the other human's player (if the nearest mate is the other human, use the
  next nearest; if none, nothing happens).
- **Shoot-outs** (pens.js): in co-op the human team's kicks alternate P1, P2, P1...; the human
  keeper is P1 for the CPU's odd kicks and P2 for its even kicks. Markers/hints say which.
- New fingerprint cases with `ctrl0b` (scripted input on both slots) only after the 49 are
  confirmed identical.

## 2. Game
- `main.js`: `app.mode = 'coop'` (engine mode '1p' with `ctrl0b`). `input.twoPlayer = true`
  (P2's keys: arrows + `,` `.` `/` `;`, and the second pad, exactly as in 2 PLAYERS).
  `feel: true`, autoSwitch for both humans when the setting is on, `drawPens`, replays, weather
  as for any human match.
- **Camera** (`focusOf`): the human ball carrier when either human has the ball; otherwise the
  midpoint of the two humans' players (clamped like any focus). Keep it allocation-free (a
  preallocated focus point object with x/y).
- **HUD**: two markers on team 0: P1 WHITE, P2 YELLOW (P2 is yellow in 2 PLAYERS too), each
  with its own charge bar. A tiny `1`/`2` under/next to the marker if it fits cleanly.
- **Result screen**: the 1P verdict (`YOU WIN!` / `YOU LOSE` / `DRAW`, penalties as 1P).
- **Pause**: as 1P/2P.

## 3. Menus (src/teams/ui.js + screens.js, 400x225)
- Choosing **2 PLAYERS** on the title opens a small choice first: `VERSUS` / `TOGETHER VS CPU`
  (UP/DOWN + ENTER, BACK to the title), with one line of help each. Remember the last choice
  for the session.
- TOGETHER: pick **your club** (both humans play it), then **the CPU's club**; the match-up
  screen shows `HOME - P1 + P2` vs `AWAY - CPU`, the difficulty (the title's DIFFICULTY row) and
  the WEATHER/TIME rows as today.
- `Teams.matchSpec(e, home, away, humans, difficulty, seed)`: `humans[t]` may now also be a
  count 0..2 (booleans still accepted: true = 1). A side with 2 humans gets the human-side
  profile; the CPU side gets `levelProfile` at the difficulty (not the 2P NORMAL mate row).
  `matchOpts` maps both slots to team 0 (`ctrl0`, `ctrl0b`), `mateDefend` on, autoSwitch for
  both when asked.
- Rematch keeps co-op and the clubs.

## 4. Records and achievements
- `src/records.js`: a new mode **`coop`** `{ p, w, d, l, gf, ga }` (vs CPU, like 1P; its wins
  count toward FIRST WIN, TEN WINS etc.; its goals toward FIFTY GOALS and the scorers). The
  decoder fills `coop` with zeros when missing **before** the strict check (old saves load);
  keep `v: 1`. MODES gets `'coop'`; `MODE_SHORT` and the RECORDS screen get a `CO-OP` row (lay
  the table out again so nothing overlaps; `frame_check` passes).
- Achievement appended: `{ id: 'team-players', name: 'TEAM PLAYERS', desc: 'WIN A CO-OP MATCH' }`.
- `matchSummary` in main.js: mode `'coop'`, humans `[true, false]`.

## 5. Tests
- Engine (`tools/engine_test.mjs`, new check): two scripted slots: neither human ever holds the
  other's player; a pass from P1 to P2's player keeps both selections; a loose ball won by an AI
  mate goes to the further human; auto-switch per human; skill moves and the receive assist
  with two humans; CPU jockeys vs P2's carrier; co-op shoot-out alternates takers; with
  `ctrl0b` absent everything identical (fingerprint 49/49), then new co-op cases.
- `tools/records_test.mjs`: `coop` mode, old saves without it load, TEAM PLAYERS.
- `tools/playtest_teams.mjs` (8145): 2 PLAYERS -> VERSUS still works exactly as before;
  TOGETHER -> pick, pick, match-up, kick-off in co-op; frame_check on the new screens.
- `tools/playtest.mjs` (8137): a co-op match: both keyboards move their own player; markers
  white and yellow; camera focus; result verdict; no per-frame allocation in co-op (same method
  and threshold); screenshot of the HUD and of the choice screen.
- `tools/playtest_extras.mjs`: the RECORDS screen with the CO-OP row.
- Update every playtest that walks the title -> 2 PLAYERS path for the new choice screen.
- README: co-op in the modes and controls sections.
