# Career: the pro's control choice (build spec)

## The user's request (31 Dec)
"I want there to be an option before every game to either play as your own player or play as a team: you control either only your player or you control the entire team."

## What it is
- A player career's pre-match screen has a **CONTROL** row: `ONLY <J. SURNAME>` or `THE WHOLE TEAM`. LEFT / RIGHT (UP / DOWN too; a tap on the row) switches; ENTER kicks off as before. A manager's screen is unchanged (LEFT is still SQUAD).
- The choice is asked before every played match and opens on the last one. It is saved with the career: `state.pro.team`, 0 only his own player, 1 the whole team. A save from before it loads with 0 (the decoder fills it in before the strict check; `SAVE_V` stays 2, as with the report's `subs`).
- QUICK SIM never reads it: a simulated fixture is the same whichever was chosen last.

## ONLY your player (0)
Exactly the lock mode the pro always had: `spec.lock[human]` = his slot, his four mates fully AI (the plain profile), the pass key calls for the ball, the camera keeps him in view, the manager (the CPU) makes the subs and never takes him off.

## THE WHOLE TEAM (1)
Played as a manager's match:
- `spec.lock` is `[-1, -1]`; his side plays `humanProfile` (the human does the defending), at every tactic (`tacSets`). The CPU side is unchanged.
- Automatic switching follows the setting, as in a manager's match. The camera follows the ball.
- **Subs are the human's**, except his own player: `spec.keep[human]` = his slot goes to createMatch's new opt-in `keep` option, which sets `bench.keep` for a side without lock mode. `subWhy` already refuses that slot; the SUBS panel says YOUR OWN PLAYER STAYS ON. So the career's rule that the pro plays every match in full still holds.
- **He stays visible:** `spec.proSlot` (set in both modes) goes to the HUD (`setProMark`). The selection marker is yellow while it is on him, and a small yellow tick (5, 3 and 1 px wide) sits over his head while it is on a mate.
- Shoot-outs and penalties: the human takes every kick and keeps goal, as a manager does.

## What the match is worth
- The rating is the pro's own, from his slot's stats, whoever was moving him. XP is `proXp(rating, result, share)` as before.
- `share` in lock mode is the engine's count of the time the human was at the controls and not idle. With the whole team it is 1 for a match played to the end, the part played (`simFrom / 90`) after SIM TO FULL TIME, and 0 when the page was closed mid-match (the fixture is then simulated as played: his side keeps `humanProfile` with nobody on it, so walking out never helps).

## Engine
- `createMatch` option `keep: [k0, k1]` (1..4 or -1), read only with `bench` and only for a side without lock mode. Absent, nothing changes: the fingerprint is the same. No new sim field (`bench.keep` existed and is in the rollback codec), no PROTOCOL change.

## Tests
- `tools/career_test.mjs` check `control` (`--control` runs it alone): the writer, the two specs for one fixture, three whole-team matches with a human-made sub and the pro kept on, XP in the three cases above, quick sims, the save (round trip, an older save, junk), the `keep` option. The whole pro careers of that file alternate the choice round by round.
- `tools/career_control_test.mjs` (`npm run test:career-control`): the pre-match screen and the HUD marker through their real code in Node, with a fake input, storage and renderer.
- The browser suite `tools/playtest_career.mjs` has no whole-team block yet.

## Decisions taken
- Two choices, not three: "play as a team" in the request reads as controlling the entire team.
- The human makes the subs with the whole team but cannot take his own player off (simplest rule that keeps every career invariant about the pro).
- No XP penalty for the whole team. Idle play is not policed there: a side on `humanProfile` with nobody defending loses, which is its own penalty.
