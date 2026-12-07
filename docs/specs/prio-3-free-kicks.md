# Priority item 6: free kicks with a set-up, and a first touch that is a pass or a shot

Read `ROADMAP.md` first ("PRIORITY: the user's play-test feedback", item 6, and the "Working rules"), then `docs/specs/phase6-5-fouls.md`, which this changes. Fouls stay opt-in (createMatch `fouls`, the FOULS setting).

## The user's words
"Improve on the free kick feature. It allows instant goal. We don't want that. Instant goal, it's like instant start of the game from that particular point. So there should be a gap between the free kick actually being awarded and the free kick actually taking place. Or instead of the player dribbling by himself, he should first pass the ball to someone else."

## Today (before this change)
After a foul outside the fouling side's D the ball is dead for `FOUL.delay` (1.2 s, the FREE KICK call), then `doRestart` puts the nearest outfield player of the fouled side on the ball at the spot, pushes the opponents 38 px away and the match is live at once (`ST.PLAY`, the clock running). The taker can dribble straight at goal or shoot, and the AI can too. `npm run measure:fouls` counts 3.8 goals for the kicking side within 5 s of a free kick per 100 free kicks CPU v CPU at NORMAL, and about 9-11 in club matches.

## Requirements
1. **A set-up gap.** After the foul and the whistle (`EV.FOUL`), play stops:
   - the clock is stopped, as for every other dead ball (it only runs in `ST.PLAY`);
   - the ball is placed at the spot and the taker goes to it;
   - the defending side retreats to at least the minimum distance from the ball, and forms a short wall when the kick is within shooting range of its goal;
   - the taker's team-mates move to short options around the ball;
   - after about 2 s the kick becomes takeable: a whistle (`EV.WHISTLE`) and a short HUD line.
   - Nobody can score, shoot or pass in the set-up.
2. **The taker's first touch is a pass or a shot, never a dribble.**
   - Human taker: he cannot move with the ball. The stick aims (he turns round the ball), PASS passes (the usual aim assist, through-ball and one-two), SHOOT charges and shoots as usual (chip too).
   - CPU taker: passes, usually to the most open team-mate. The CPU never shoots straight from a free kick.
   - A direct shot is allowed to a human, always from outside the D (the spot is at least 52 px from the goal) and with the defenders back.
   - After the kick play is live; the taker cannot play the ball again until another player has touched it.
3. **A penalty** (a foul in the D) stays as it is.
4. **Online** (today's snapshot mode): the guest sees the set-up (positions are in every snapshot) and the HUD line (from the state, its time and the restart kind, all already sent). Fouls follow the host's setting, as before.
5. **Fouls off is byte-identical:** no new code path runs, no extra rng draw.
6. **Deterministic:** no Math.random, no wall-clock time; rng draws only through `m.rng`.
7. **Hidden classes:** every new field is born in its factory (createMatch), never added later.

## Design
- **No new match state.** The whole free kick is `ST.DEAD` with `m.restart.kind === 1`, from the foul until the kick: the clock is stopped, the snapshot already carries the state, its time and the kind, and every caller that knows DEAD (replays, the camera, stats, commentary) keeps working. At the kick the match goes to `ST.PLAY` and `restart.kind` back to 0.
- **Phases by `m.stateT`** (seconds since the foul; new constants in `config.js` `FOUL`):
  - `0 .. fkPlace`: the call. Everyone stops, as before (`simulate` with no commands).
  - `fkPlace`: the queued subs are made (as play restarts used to make them), the ball is placed at the spot, the taker is picked (the nearest outfield player of the fouled side, never a player sitting out), a human side's selection moves to him, and every player gets a target.
  - `fkPlace .. fkReady`: everyone walks (runs when far) to his target; nothing else happens.
  - `fkReady`: the whistle. The taker is put at the ball, on it (`takeBall`); every opponent still inside `fkDist` is moved out to it; the set piece's perception is reset (`setPiece`).
  - after `fkReady`: the taker takes it (below). The others keep walking to their targets; an opponent is never let inside `fkDist` until the kick.
- **The taker** stands `PLAYER.dribbleDist` behind the ball along his facing; the ball stays on the spot and he turns round it.
  - A human taker (`humanOf`): `humanCmd` fills his command as in play, `updatePlayer` turns him, charges and kicks, then he is put back behind the ball with no speed. A human who has not played it after `fkHumanMax` (and is not charging) has it played for him by the CPU rule, so a match never stalls (an idle pad, a test bot).
  - A CPU taker: after `fkCpuWait` he passes: each team-mate on his feet 14-220 px away is scored on space (the nearest opponent, up to 40 px), the lane (an opponent near the line of the pass), progress toward goal, and a small rng jitter (so "usually" the most open); the keeper is marked down.
  - When the ball has left his feet the match is `ST.PLAY`.
- **Placement** (targets, all inside the pitch):
  - the fouling side: if the spot is within `fkWallFrom` of its goal, its `fkWallN` outfield players nearest the wall point make a wall `fkDist` from the ball on the line to the goal centre, side by side; the keeper goes to his line, shading toward the ball; any other player inside `fkDist` (+ a margin) goes straight out to it; the rest hold their place.
  - the fouled side: the three outfield team-mates take three spots (two short options either side of the ball at `fkMateR`, angled forward, and one further up and in), each spot going to the nearest player; its keeper holds his place.
- **The second touch:** `m.fk.last` is the taker after his kick, until the ball's last toucher is someone else, or the next stoppage (`clearPlay`). While it is set the loose-ball pick and a slide skip him.
- **New state:** `m.fk` (built in createMatch when `fouls` is on, else null): `{ phase, taker, last, tx, ty }` with `tx` / `ty` `Float64Array(10)` targets by gi.
- **New file:** `src/sim/freekick.js` (`startFreeKick`, `stepFreeKick`, the CPU's pick), precached in sw.js. match.js exports the few helpers it needs, as for pens.js.
- **HUD** (src/ui.js): the big FREE KICK call (scale 2) through the set-up (`stateT < fkReady`); once takeable a small line, FREE KICK, with "- PASS OR SHOOT" when a human takes it. Strings prebuilt.

## Tests
- test:engine (t) updated and new checks: the set-up gap (no shot, no kick, no goal and the clock held from the foul until the whistle; the earliest kick is after it); the defenders at least `fkDist` from the ball from the whistle to the kick, and a wall when near goal; a human taker cannot dribble (the stick held, sprint held: he and the ball stay put) and his PASS plays it to a team-mate; the CPU taker passes (a targeted pass to a team-mate, never a shot) in many free kicks; the taker cannot retouch before someone else; fouls off unchanged.
- The fingerprint: the 64 cases without fouls identical; the 9 cases with fouls rewritten on purpose (`--write`). `sim_matches` equals the reference.
- `npm run measure:fouls` before and after (the new instant-goal line), `calibrate:difficulty` (and `--fouls`) bands pass.
- Browser: npm test's free kick (screenshots of the set-up and of the takeable kick with its HUD line), test:extras, test:online (the guest sees the call and the set-up), test:snap, test:career-ui.

## Decisions taken
(filled in as built)
