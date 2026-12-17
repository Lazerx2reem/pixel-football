# Phase 8.2: Moments (v33)

Why: something to play in a minute. Twelve short scenes of 10-20 s, told as one player's rise from a park pitch to a cup final. Inspired by the bite-size levels of story football games; all names, scenes and words are our own.

## How it plays
- Title row MOMENTS (second, under PLAY NOW). The list: 12 scenes in three chapters of four (THE PARK, THE CLUB, THE FINAL), each with its best stars; the total out of 36. One star opens the next scene; a locked one says what opens it.
- **The brief:** two lines of story, then **all three star targets**, then ENTER - PLAY. The targets also show, small, during the scene.
- **The scene:** a 0.6 s freeze so the player can read the picture, then live. Normal controls on keyboard, pad and touch. A countdown shows.
- **It ends** on a goal, when the other side controls the ball for 0.7 s, when their keeper holds it, when the ball goes out, or at time up. Defending scenes end on their own terms.
- **The result:** stars, what was met and what was not, then NEXT (selected when a star was won), RETRY (selected otherwise), SHARE, LIST. Retry is instant, with no reload and no waiting. No energy, no timers, nothing to buy.
- **Fail fast, retry faster:** from the end of a failed scene to playing again takes one key press and under 1 s once the panel takes input.
- `R` is free: retries at any time in a scene, if the key is not bound to something else.

## The twelve
Star 1 is the scene itself; 2 and 3 are cumulative, as in challenges. Tune positions, levels, times and the third target freely, but keep each scene about its one idea and write the changes down.

| # | Scene | Idea | Stars 2 / 3 |
|---|---|---|---|
| 1 | FIRST TOUCH | score from close, the keeper beaten already | within 5 s / within 3 s |
| 2 | ONE ON ONE | beat the last defender and score | within 10 s / without passing |
| 3 | GIVE AND GO | a one-two opens the defence | score / score from the one-two |
| 4 | WIN IT BACK | tackle the carrier, then score | within 12 s / within 8 s |
| 5 | OVER THE TOP | the keeper charges out: chip him | with a chip / within 4 s |
| 6 | ROUND THE BLOCK | a curled shot round a defender | with a charged shot / into the far side of the goal |
| 7 | THREAD IT | a through-ball to a runner | an assist / first-time finish |
| 8 | TWO ON ONE | a counter against one defender | after a pass / within 6 s |
| 9 | FROM DISTANCE | a long shot | from 120+ px / first shot |
| 10 | HOLD OUT | a goal up, 12 s to survive | no shot on target against you / win the ball |
| 11 | LAST KICK | the last seconds, a goal down | within 8 s / a team-mate's assist or a chip |
| 12 | THE FINAL | one penalty to win the cup | into a corner / at 80%+ power, in a corner |

## Code
- New `src/moments/logic.js` (scenes as data, placing players, judging; pure, runs in Node), `ui.js`, `screens.js`. Follow `src/challenge/` for the flow and `src/training/logic.js` for placing (`place`, `giveTo`, `allOff`, `drillLive`). Share code rather than copy it where that is clean.
- The match is the engine's 1p with the opt-in `drill`, club kits and names. The hero is player slot 3, called by the surname in the story (one invented surname throughout).
- **The only engine change is an opt-in `drill.rush`**: today keepers never come out in a drill (`src/sim/ai.js`), and scene 5 needs it. Off: bit-identical. Scene 12 uses the existing penalty code.
- Saved under `floodlight-fives.moments.v1`: strict decoder, never throws, defaults when damaged; added to `src/saves.js`. Moments do not count as matches. No new achievement in this version.
- SHARE calls `src/share.js` (docs/specs/phase8-4-share.md). Until that is merged, code against its interface with a local stub.

## Checks
- `npm run test:moments` (Node): a scripted player gets 3 stars in **every** scene through the normal input slot; an idle player gets 0 in every scoring scene; a clumsy one (late, badly aimed) gets 1 star in most of chapter 1; the judge on made-up end states; the save decoder fuzzed; locks.
- `npm run test:moments-ui` (port 8167): list, lock, brief, scene, fail, retry, result, next, quit; keyboard and touch; palette and overlap checks; no allocation per frame; best stars survive a reload.
- test:engine, fingerprint 73/73 and the sim_matches diff for `drill.rush`.
- Screenshots of the list, a brief, every scene's opening picture and a result.
