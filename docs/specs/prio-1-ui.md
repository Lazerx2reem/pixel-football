# Priority list, items 1, 3 and 5: the team key, 50-50 feedback, the keeper's distribution (build spec)

Read `ROADMAP.md` first: the "PRIORITY: the user's play-test feedback (11 Dec 2026)" section, the "Working rules" and the test table. Three lanes run at the same time: the team AI (items 2, 4, 7, 8: outfield positioning and loose balls in src/sim/ai.js and match.js), free kicks (item 6: the foul restart) and rollback netcode (7.2: src/main.js's online paths, src/online/). This lane stays out of their code; its src/main.js changes are small and local.

## The user's words
1. "I can't really find the button. Add T as the button to go to the team management place."
3. "Whenever there is a 50-50, there should be feedback telling us which team or player has the possession."
5. "Whenever the goalkeeper has the ball, there should be an arrow showing to what player the goalkeeper is passing the ball to, with the direction, along with the goalkeeper's shot power as he gives the ball to the player."

## 1. T opens team management
- **In a match, `T` opens the pause menu with the cursor on TACTIC** (on SUBS when there is no TACTIC row). It pauses exactly as ESC / P does (the same `openPause`). The pause menu already shows both TACTIC and SUBS, so no second panel is built.
- **`T` again closes it** (resumes, as P does), from the pause menu. On the SUBS panel `T` does nothing (ESC steps back, P resumes, as now).
- **Where it works:** wherever the pause menu offers TACTIC or SUBS: 1 PLAYER, co-op, career, the SUMMER CUP (and the online host never has them).
- **Where it does not:** 2 PLAYERS versus, online (host and guest), a shoot-out, a penalty's set piece: `T` shows a short line at the bottom, `NO TACTICS OR SUBS IN THIS MATCH` (`... IN A SHOOT-OUT` during one), for 1.5 s, and does not pause. Training and challenges run their own pause menus and have no tactics or subs: `T` does nothing there. During a goal replay and on the result screen `T` does nothing.
- **Scanlines and vignette move to SETTINGS:** a new row `SCREEN EFFECTS` ON / OFF (default ON, as the game starts today), key `screenFx` in `floodlight-fives.settings.v1`; the renderer follows it at boot and at every change. `T` no longer toggles it. The title's `T CRT ON` corner goes. The CONTROLS screen's reason for `T` being reserved becomes `T OPENS TACTIC AND SUBS`.
- **Gamepad:** the BACK / View / Select button (standard mapping 8), next to START, opens it in a match (it already is a BACK key in menus; in a match it was unused). On the pause menu it closes it like `T`; on the SUBS panel it steps back as before.
- **Touch:** the pause button (two bars beside the scoreboard) is the equivalent: the menu it opens lists TACTIC and SUBS as tappable rows. No extra button (the pitch corners are already full).
- **Hint:** at kick-off (the first kick-off and the second half's), in matches that have TACTIC or SUBS, a line `T - TACTIC AND SUBS` under `KICK OFF` (with a pad as the last input `BACK - TACTIC AND SUBS`; none on touch). The pause menu gains a footer `T - TACTIC AND SUBS` on the keyboard, for the same matches.
- README: the key table, Changing the keys (the reserved keys), Settings, Tactics and fatigue. The training tutorial is checked for a key list.

## 3. 50-50 feedback
- **Derived in the HUD from the match each frame** (src/possession.js, a small tracker with fixed fields; no sim state): the ball's owner, its team, and who was near the ball while it was loose.
- **Fires when** in live play (ST.PLAY, the previous frame too) the ball gets an owner and either
  - his team is not the team that last had it (a tackle, a steal, an interception, a keeper's claim), or
  - while it was loose, players of both teams were within 14 px of it (a 50-50 won by the side that had it).
  A pass received with no opponent near the ball never fires. A restart (kick-off, throw, corner, goal kick, free kick) sets the side that has it, silently.
- **Shows for 1 s:** a plate top left (under nothing; the scoreboard is top centre) with a bar in the team's colour and the winner's name (`m.pname`, else the team name) in the team colour, and a short flash on the winner: a ring of pixels round his feet in the team colour, blinking for 0.5 s.
- **Online:** the guest's match gets the owner from the snapshots (X_OWNER), so the same tracker works there for free.

## 5. The keeper's distribution, shown
- **Today** (src/sim/ai.js `keeperThink`) the keeper holds the ball at least `MATCH.keeperHold` (0.8 s), then each tick scores every team-mate (`evalPass`) and throws to the best once it scores above 0.15, or after 2 s to the best there is (or hoofs it). Measured over 40 matches (29 catches): the best target changed during the hold in 16 of 29 holds, and the one he finally passed to was not the first best in 14. An arrow following today's choice would swing about half the time, so:
- **The choice moves to the pickup** (a sim change, deterministic, no random draw): on the first tick he holds it he picks the best (`evalPass`) and keeps it in `p.ai.passTo` (an existing field; keepers never used it). Every tick after, the target is re-scored alone; he re-chooses only when the target is badly marked (an opponent within 16 px of him or sitting in the lane, the same lane test as evalPass, risk above 0.75), can no longer take a pass (not on his feet, out of range), or another mate now scores clearly higher (by 0.35). He releases as today: from 0.8 s when the target scores above 0.15, else at 2 s (or hoofs it with no target). The planned target is cleared when he no longer has the ball.
- **The arrow:** from the keeper to the target's feet while he holds it: a dotted line in the keeper's team colour with an arrowhead (8 directions, the HUD's pixel arrowhead), INK shadow. A hoof (no target) shows a short arrow up the pitch.
- **The power bar:** 14 x 4 under the keeper like the shot charge bar: it fills as he gets ready (hold time / 0.8 s) up to the strength of the planned pass (the engine's pass speed for that distance, `KICK.passBase + passPerPx * d` clamped, over `KICK.passMax`; a hoof is 190), YELLOW / ORANGE / RED as the charge bar. At release it shows the ball's real speed for 0.6 s.
- **Fingerprint:** rewritten on purpose (`node tools/sim_fingerprint.mjs --write`), `sim_reference.txt` rewritten from `sim_matches`, `calibrate:difficulty` re-checked; before and after numbers in "Decisions taken".
- **Not online on the guest** (the AI's plan is not in the snapshots; rollback will run the sim on both computers, then it works there).

## Tests
- test:controls: T opens the pause menu on TACTIC in a CPU match; T closes it; T in 2 PLAYERS shows the line and does not pause; T no longer changes the screen effects; pad BACK opens it.
- test:extras: SETTINGS SCREEN EFFECTS toggles the renderer and is saved; a reload keeps it.
- npm test (or the HUD's own Node test): the 50-50 tag appears when possession changes team and not on a same-team pass (driven on a live match by placing players and the ball).
- npm test: the keeper's arrow and bar show while he holds it, point at the player he then passes to.
- engine test: the keeper keeps his target from the pickup and passes to it.
- Screenshots of each in `.playtest/`.

## Decisions taken
(filled in while building)
