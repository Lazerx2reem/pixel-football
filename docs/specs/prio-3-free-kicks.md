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
   - the taker's team-mates move to short options around the ball (and one behind it);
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
  - the fouled side: the three outfield team-mates take three spots (two short options either side of the ball at `fkMateR`, 70 degrees off straight ahead, and one 50 px behind it), each spot going to the nearest player; its keeper holds his place.
  - the fouling side: if the spot is within `fkWallFrom` of its goal (and the wall would stand at least `fkWallRoom` from the goal centre), its `fkWallN` outfield players nearest the wall point make a wall `fkDist` from the ball on the line to the goal centre, side by side; the others mark the taker's team-mates nearest their goal, 9 px goal-side of each; the keeper goes to his line, shading toward the ball; anyone whose spot is inside `fkDist` (+ 2 px) goes straight out to `fkDist` + 4; the rest hold their place.
- **The second touch:** `m.fk.last` is the taker after his kick, until the ball's last toucher is someone else, or the next stoppage (`clearPlay`). While it is set the loose-ball pick and a slide skip him.
- **New state:** `m.fk` (built in createMatch when `fouls` is on, else null): `{ phase, taker, last, tx, ty }` with `tx` / `ty` `Float64Array(10)` targets by gi.
- **New file:** `src/sim/freekick.js` (`startFreeKick`, `stepFreeKick`, the CPU's pick), precached in sw.js. match.js exports the few helpers it needs, as for pens.js.
- **HUD** (src/ui.js): the big FREE KICK call (scale 2) through the set-up (`stateT < fkReady`); once takeable a small line, FREE KICK, with "- PASS OR SHOOT" when a human takes it; under the scoreboard. Strings prebuilt.

## Tests
- test:engine (t) updated and new checks: the set-up gap (no shot, no kick, no goal and the clock held from the foul until the whistle; the earliest kick is after it); the defenders at least `fkDist` from the ball from the whistle to the kick, and a wall when near goal; a human taker cannot dribble (the stick held, sprint held: he and the ball stay put) and his PASS plays it to a team-mate; the CPU taker passes (a targeted pass to a team-mate, never a shot) in many free kicks; the taker cannot retouch before someone else; fouls off unchanged.
- The fingerprint: the 64 cases without fouls identical; the 9 cases with fouls rewritten on purpose (`--write`). `sim_matches` equals the reference.
- `npm run measure:fouls` before and after (the new instant-goal line), `calibrate:difficulty` (and `--fouls`) bands pass.
- Browser: npm test's free kick (screenshots of the set-up and of the takeable kick with its HUD line), test:extras, test:online (the guest sees the call and the set-up), test:snap, test:career-ui.

## Decisions taken
- **No new state; DEAD with restart.kind 1 to the kick.** The guest already gets the state, its time, the restart kind, the ball's owner and every position, so it shows the set-up and both HUD lines with no change to snap.js or the protocol (src/online/ is the rollback lane's). Every other DEAD reader (replays, the camera, stats, the commentary) works unchanged.
- **Timings** (`FOUL` in config.js): the call `fkPlace` 0.5 s, the whistle `fkReady` 2.0 s after the foul (inside the brief's 1.5-2.5 s); a CPU taker passes `fkCpuWait` 0.6 s later, so a CPU free kick is taken 2.62 s after the foul (measured). `FOUL.delay` (1.2 s) is now the penalty's call only.
- **The minimum distance is 40 px** (`fkDist`): 9.15 m on a 105 m pitch scaled to this one's 448 px is 39 px, and the old push was 38. Scaling by the D instead (16.5 m = 46 px) would give 26 px, too close to stop anything.
- **The wall** (two players, `fkWallN`) forms within `fkWallFrom` (150 px) of goal, but only when it would stand at least `fkWallRoom` (18 px) from the goal centre: a spot right at the D's edge (52 px out) would put it on the keeper (who stands 7 px off his line), so there the defenders just retreat to the circle.
- **The first set-up made things worse, and was changed.** With a forward runner among the short options and the other defenders left where they stood, the CPU's pass went to the free man near goal: goals by the kicking side within 5 s of the kick rose (CPU NORMAL 3.8 -> 9.1 per 100 free kicks, club NORMAL 10.6 -> 14.2). So the third mate now stands behind the ball (a safe ball back), and the defenders not in the wall mark the mates nearest their goal, 9 px goal-side. The numbers below are with that.
- **Walking:** everyone runs (sprints when more than 30 px away) to his spot through the set-up and on after the whistle; from the whistle an opponent who reaches the circle is put back on it and keeps only his speed along it, so he walks round it. Nobody is teleported except the taker at the whistle (onto his spot behind the ball, at most a few px) and an opponent still inside the circle then.
- **The taker** is the fouled side's nearest outfield player (never one sitting out, `p.off`), as before. A human side's selection moves to him at the placing, so the marker shows during the set-up; co-op hands him over as `takeBall` does; in lock mode (a career pro) the human takes it only if the taker is his own player.
- **A human taker** runs through `humanCmd` and `updatePlayer` as in play (pass with the aim assist, a through-ball or a one-two with SKILL, a charged shot or a chip), then is put back behind the ball with no speed. Sprint is ignored there (it would push the ball 1.5 px further out). An idle human (a scripted pad, a test bot, someone away) has the CPU's pass played for him after `fkHumanMax` (8 s), never mid-charge, so a match cannot stall with the clock stopped.
- **The direct shot:** allowed to a human (the spot is always at least 52 px from goal, outside the D, with the defenders 40 px off). The CPU never shoots from a free kick: it passes, "usually to an open team-mate" being the score below plus a 0.25 rng jitter.
- **The CPU's pass:** every team-mate on his feet 14-220 px away, scored on space (his nearest opponent, up to 40 px, /40), the lane (an opponent within 10 px of the pass's line costs up to 1), progress (px toward goal / 200), the keeper -0.6, + `rng.next()` * 0.25; then the pass error drawn as the AI draws it. Through `doPass` with `passTo`, so the stats count it.
- **The second touch:** `m.fk.last` is set at the kick; any other player's touch (`touch`) or the next stoppage (`clearPlay`) frees it; while set the loose-ball pick and a slide skip him. A post, the bar or a keeper who fails to stop it are not touches, as in the laws.
- **The subs** queued for "the next stoppage" are made at the placing (0.5 s), not at the restart, so the newcomer walks to his spot.
- **The HUD:** the big FREE KICK (scale 2) from the foul to the whistle; then FREE KICK, or FREE KICK - PASS OR SHOOT when the ball is at a human's selected player's feet (P1 or P2, or the lock player), at scale 1. Both sit just under the scoreboard, below any tactic or sub note (y 29, 38 or 47), not at the centre-call height (y 58): there the taker's marker and stamina bar stand under it, since the camera centres on the ball (npm test's frame check caught it). Prebuilt strings. On the guest the hint also shows for the host's kick (both screens show the same match). A penalty's call is unchanged.
- **Fouls off:** the only new work with fouls off is one `m.fk !== null` test in `touch` and `clearPlay` and one `m.restart.kind === 1` test in DEAD; no rng draw. 66 of 73 fingerprint cases are identical; the 7 that changed are exactly the cases with a free kick in them (fouls/1p, 2p, demo, coop, cage, subs/club, subs/1p; tactics/1p and subs/lock have fouls on but no free kick, and are identical). `sim_matches` equals the reference; `calibrate:difficulty` (fouls off) prints the same table as before.
- **Not done:** the challenge bot (tools/challenge_bot.mjs) and the scripted 'casual' human of calibrate:difficulty do not take free kicks themselves; theirs are played for them after 8 s (test:challenge and the calibrations pass). The measure's 1P dribbler does take his: he shoots inside 150 px of goal, else passes.
- **For the rollback lane (7.2):** `m.fk` is new match state (phase, taker, last, tx, ty) and must be in the state codec.
