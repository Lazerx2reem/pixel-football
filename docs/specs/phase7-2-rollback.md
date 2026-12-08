# Phase 7.2: rollback netcode (equal, near-instant controls online)

## Why
Online play is host-authoritative. The host runs the match; the guest sends input and shows
snapshots a buffer behind the newest. The host's own presses act on the next tick. The guest's
presses act only after a full round trip plus the buffer:

- 60 snapshots a second and the adaptive buffer (7.2a, commit 6deb75b) brought this from about
  250 ms to about 110-150 ms through the cloud relay;
- that is still visibly late for passes and slide tackles.

The user asked that "we both have similar experiences". They chose rollback.

## Goal
Both players' own presses act on the next tick (or after an equal, small, fixed input delay of
at most 2 ticks), on both computers. The other player's actions appear about half a round trip
late, corrected by rollback. The experience is symmetric: host and guest feel the same.

## The approach (GGPO-style, with the host as referee)
- **Both computers run the real match:** the same `createMatch` options, seed, teams,
  conditions and difficulty. Each owns one input slot: the host's is slot 0, the guest's slot 1,
  as today.
- **Every tick, each side:**
  - records its own input for tick t (plus the fixed input delay, if used);
  - sends it, numbered, to the other side;
  - steps the match with the other side's input for t, if known, else a prediction: the last
    known input, with button "presses" (the N counters) not repeated.
- **When the other side's real input for an earlier tick arrives and differs from the
  prediction:**
  - restore the saved state of that tick;
  - re-simulate to now with the corrected inputs.
  - Keep a ring of saved states for the rollback window (`ROLLBACK_MAX` ticks, about 12, or
    200 ms).
- **If the other side falls further behind than the window, stall:** don't step until its input
  arrives. The frame keeps drawing and the HUD can say WAITING after about 0.5 s.
- **Time sync:** the side that runs ahead of the other (it sees its inputs arrive late by more
  than the other does) slows its tick clock slightly, a few percent at most and with no visible
  jumps, until both are level (GGPO's "frame advantage").
- **The host stays the referee for desyncs:**
  - every 30 confirmed ticks (both inputs known), each side hashes its confirmed state and the
    host sends its hash;
  - on a mismatch, the host sends its full confirmed state;
  - the guest restores it and re-simulates to now.
  - This covers float differences between browsers: src/sim uses Math.sin, cos, log and exp,
    which can differ in the last bit between engines (Chrome vs Safari vs Firefox). Count
    desyncs (`net.desyncs`) for the debug HUD and the tests.

## What the host's main loop does beyond stepMatch, which rollback must keep right
Read src/main.js for all of it.

- **Pause:** either side may pause today, so check. Goal replays, half-time and full-time
  screens, celebrations, substitutions, tactics and shoot-outs all stay correct on both screens.
- **Anything decided outside stepMatch** (a pause, a substitution chosen in a menu, a replay
  starting, the host's kick-off choices) must happen at the same tick on both sides:
  - make it part of the numbered input stream or a numbered "command" message, or
  - keep that part host-driven with the existing snapshot path, e.g. while a goal replay or a
    menu shows, if that is simpler and the live-play feel is unaffected. Document which.
- **Audio, particles, commentary, the goal flash and replay recording come from match events.**
  After a rollback:
  - re-simulated ticks must not play a sound twice;
  - a sound that turned out not to happen should not be repeated. A short one that already
    played can stand.
  - The goal replay's recorded frames must be the corrected ones.
- **The camera follows the shown (predicted) state smoothly;** a correction must not jerk it.
  The remote players' corrections may be smoothed visually (render-side only, never in the sim).
- **Online co-op** (both humans vs the CPU, one side each slot), shoot-outs and fouls online
  (Phase 6.9) keep working.

## Save / restore
- **One state codec** saves and restores everything stepMatch reads or writes, into and from
  preallocated typed arrays:
  - players, ball, teams, the rng state, timers, the AI's memory, events, glog, pens and fouls
    state, subs, tactics, celebrations: whatever the match object graph holds.
  - Object references inside the graph (e.g. the ball's owner, `team.selected`, a player's
    target) are saved as indices.
- **The same codec serializes the full-state resync message.**
- **No per-frame allocation** on the online path (test:online measures it; under 32 B/frame).
- **Never add properties to sim objects after they are built** (the hidden-class rule). The
  codec lives outside src/sim, or as an opt-in helper that leaves `createMatch` and `stepMatch`
  identical when unused.
- **The sim's behaviour must not change:** `tools/sim_fingerprint.mjs` 73/73 and
  `sim_matches` vs tools/sim_reference.txt identical. Prefer touching nothing in src/sim.

## Messages
- **Through the existing net.js and relay;** the relay just forwards. No relay change or
  redeploy.
- **Bump PROTOCOL to 3.** Older copies already get the version-mismatch screen.
- **An input message carries:** the tick number, that side's input for the last few unacked
  ticks (cheap insurance, tiny), and the newest tick it has confirmed from the other side
  (for time sync).
- **Message budget:** at most about 60 messages a second each way, the free relay's daily
  allowance being counted in messages. One small message a tick is fine; bundling two ticks
  is also fine if it doesn't hurt the feel. The host stops sending 60 full snapshots a second.
- **The lobby, pairing, the `hi` version check, PING, OPPONENT LEFT, the rematch and the
  connection-lost screens** work as today.

## Fallback
Keep the snapshot path (7.1 + 7.2a) in the code as `ONLINE_MODE = 'snap'`, one constant, so
it can be switched back if rollback misbehaves in the play-test. Default to rollback.

## Tests
- **New `npm run test:rollback`** (Node, no browser, no sockets):
  - **Save / restore round trip:** for many seeds and every mode the fingerprint covers
    (normal, pens, fouls, celebrations, subs, co-op, tactics), save at tick t, step N with
    random inputs, restore, step the same N again. The two runs give identical state hashes.
    Also restore into a different match object built with the same options: identical.
  - **Two peers through a fake link** with latency 0-150 ms, jitter, reordering of arrival
    times (not loss: WebSocket is reliable) and random human inputs, including pass, shoot,
    tackle and sprint presses:
    - both end every match with identical confirmed states;
    - the same final score and events as a single match fed the same inputs on the same ticks;
    - every rollback stays within ROLLBACK_MAX;
    - the stall works when the latency exceeds the window.
  - **Desync recovery:** perturb the guest's state (one float off by 1e-9). The hash mismatch
    is detected and the full-state resync makes them identical again.
  - **Event dedupe:** a rolled-back tick's sound is not played twice.
  - **Cost:** re-simulating ROLLBACK_MAX ticks of a busy match, measured and printed. Fail if
    the mean is over 4 ms on this machine.
- **test:online** (8157 / 8158, 127.0.0.1) keeps passing with expectations updated:
  - rollback mode; both sides' own input acts on their own screen within 2 ticks (measure: hold
    a key on the guest and see the guest's own selected player move in the guest's own match
    within a couple of frames);
  - inputs flow both ways; no desyncs in a short local match;
  - no per-frame allocation;
  - the 'snap' fallback still passes the old checks if cheaply testable.
- **test:snap, test:ws, test:relay, npm test, test:touch, test:pwa, test:controls,
  test:extras** pass. Fingerprint 73/73; `sim_matches` unchanged.
- **Bump sw.js VERSION.** README (Online: how it feels now; the relay's daily allowance with
  the new message rate) and ROADMAP (a 7.2 entry, the test table).

## Rules
- Work on a branch in the worktree; commit there. Never push, never deploy, never touch the
  relay's deployed Worker.
- Don't use ports 3000, 8080 or 8090. Servers bind 127.0.0.1 only. Run browser suites one at a
  time.
- The repo is public: no machine paths or personal details in tracked files.
- Plain ES modules, raw WebGL2, no new dependencies. Palette-exact pixel UI with the 6x8 font
  for any new on-screen text (e.g. WAITING).

## Decisions taken
Built on branch `phase7-2-rollback`: src/online/state.js (the codec), src/online/rollback.js
(the session), the wiring in src/main.js and src/online/net.js, tools/rollback_test.mjs.

**The state codec covers the whole match.**
- One Float64Array layout per match shape (pk, fouls, free kick, tactics, bench, co-op
  present or not): the match's own fields, the rng, the ball, both teams with both human
  records (the team and team.h2), all ten players with their cmd and AI memory, pstat, the
  goal log, the celebration, fouls, the free kick's set-up (`m.fk`: phase, taker, last and
  each player's spot, from main's free-kick rework), the shoot-out / penalty record, tactics
  and the bench. 1772 doubles for an online versus match.
- The codec is hand-listed (one save and one restore line per field, so it allocates nothing
  and stays fast), not a generic walk of the object graph. What keeps it honest is the
  coverage test below: it walks createMatch's graph generically, so a field added to the sim
  later (another lane's merge) fails test:rollback ("not saved: m.fk.phase") until the codec
  saves it. That is how m.fk was found after the merge.
- Free kicks (src/sim/freekick.js) keep only scratch arrays at module level, rewritten before
  each read, so they need nothing more. test:rollback round-trips fouls, co-op and subs
  matches saved in a free kick's call, set-up, takeable phase and just after the kick.
- One cost trap: passing the free kick's two Float64Arrays through the shared saveArr /
  restoreArr made those helpers see one array kind too many. Every save became 4 times and
  every restore 7 times slower (re-simulating 12 ticks went from 0.1 to 0.5 ms). The free kick
  now has its own loops.
- References are saved as indices: players by gi, a human record by 0..3, an input slot by its
  place in [team 0 ctrl, team 0 h2.ctrl, team 1 ctrl, team 1 h2.ctrl].
- Not saved, because they never change after createMatch or are rebuilt before they are read:
  the options, the names, the profiles (team.skill is set again from tactics.cur), the
  bench's constant arrays, the input slots, and m.ev (cleared by every stepMatch).
- How "covers everything" is checked: test:rollback perturbs every leaf of the match graph
  one at a time. Each one must be saved and restored, or be on a short, commented list of
  constants.
- Restoring keeps hidden classes: integer-born fields go back through `| 0`, so a Smi field
  never turns Double. test:rollback compares the maps of 46 objects against a twin match.
- src/sim is untouched.

**In the input stream (numbered, the same tick on both computers):**
- each side's stick and buttons, and its presses (each latched once on the tick it was made);
- OK at half time: a CMD_SKIP bit in the input, so both computers skip the break on the same
  tick (either player can skip it, as on one computer).

**Kept out of the sim, local to each computer, or host-driven:**
- **The kick-off choices** are host-driven, as before. The host's `start` message carries
  everything the match is built from, now also `auto` (automatic switching), `replays` and `rb`.
  Both computers build the match from the same options, with two input slots of the match's
  own. The devices never write those slots; the session does, from the input logs.
- **Pause** is host-driven: only the host pauses, as before.
  - The host sends `{t:'pause', on}`. The guest stops stepping and shows HOST PAUSED.
  - The guest may be up to ROLLBACK_MAX ticks ahead of the host's pause tick. It is not wound
    back: no tick it has sent may change.
  - The guest's own menu (ESC) still lets the match go on: its player just stands.
  - A hidden host tab pauses the match and tells the guest. A hidden guest tab makes the host
    stall (WAITING).
- **Goal replays** are local to each computer.
  - The sim never depends on when a replay plays: a side watching one just stops stepping,
    and the other stalls at most until it is done.
  - Both computers start the replay at the same match state: REPLAY.startDelay into the GOAL
    celebration. The host's REPLAYS setting decides for both, so neither computer waits
    through a replay the other doesn't show.
  - A replay starts 36 ticks after the goal and shows up to 18 ticks after it. With the stall
    at 12 ticks, every frame it shows is already confirmed, so it is the corrected one. A
    rollback during a replay only re-records ticks after it.
  - Skipping on either computer sends `{t:'rskip', g}` (g is the goal count), which ends the
    other computer's replay of that goal too.
- **Substitutions and tactics** are not offered online, as before: online matches have no
  bench and no tactics. The codec still covers them, and test:rollback runs rollback in those
  modes.
- **The full-state resync** is host-driven. Every 30 confirmed ticks both sides hash their
  state and send the hash with their inputs. Both compare. On a mismatch the host sends its
  full state at its newest confirmed tick (K_STATE). The guest restores it and re-simulates to
  its own tick.
  - The resync's number is taken when the desync is seen. The host ignores the guest's hashes
    until the guest reports it has applied that resync, so one desync is counted once.

**Presentation after a rollback.** The session calls `onTick(m, resim)` after every stepMatch,
including re-simulated ticks.
- The replay ring records every tick. `replay.rewind(k)` takes back the k frames being
  re-simulated first.
- Events go through a dedupe before sounds, rumble, the goal flash and the commentary. An event
  is dropped if one of the same type was presented within 3 ticks, or by the same actor within
  ROLLBACK_MAX ticks. The actor is the kicker or toucher, the scoring team, or the fouler. Goals
  are deduped by team, but always make the replay due.
- An event that turned out not to happen is never presented again. One that already sounded
  stands.
- The commentary reads re-simulated ticks without ageing its line or repeating the line that
  is already up.
- The camera, stats and tick count advance on new ticks only, so a correction moves the
  camera's target and never jerks the camera.

**Timing and messages.**
- Prediction: the other side's last known stick and held buttons, with its presses and
  commands dropped.
- ROLLBACK_MAX = 12 ticks (200 ms). Past it the side stalls, and WAITING FOR THE OTHER PLAYER
  shows after 0.5 s.
- Time sync uses GGPO's frame advantage, `ahead = (my advantage - the other's) / 2`. A side
  more than 0.75 ticks ahead runs its tick clock up to 4% slower.
- One input message per frame that stepped a new tick (K_RB, Int32 words, 48 bytes + 8 per
  input), so at most 60 a second each way. It carries:
  - the match number, and the first tick and count of the inputs it holds;
  - the unacknowledged inputs (up to 32 of the newest);
  - the ack (the other side's inputs this side has);
  - the sender's tick and advantage;
  - its newest checkpoint hash;
  - the resync count.
- Nothing is sent while stalled, paused or during a replay, since there is no new tick.
- PROTOCOL is 3.
- Messages are received without allocation: net.js makes the one Int32Array view in its
  message handler, and the session copies the values out. A K_STATE message is about 14 KB.
  It goes only after a desync, or after a test's rebase.

**Allocation (test:online, the host, best of three windows under 32 B/frame).** What it took:
- The input words live in typed arrays, never in closure variables or return values (an int32
  past 2^30 is boxed in Chrome), and the clock rate is written into a Float64Array.
- The codec's restore runs every tick (restoring the state just saved changes nothing), so it
  stays optimised for the rollbacks, and the session warms it up 400 times at kick-off.
- No getters in the session's object literal: an accessor puts the object in dictionary mode,
  where every double stored (s.ahead, each tick) is a new heap number.
- The sim's team object is in dictionary mode for the same reason (its ctrl2 / selected2
  accessors; src/sim is not touched), so restoreTeam writes its two double fields only when
  they differ.
- Measured last run: 26.7 / 31.8 / 45.3 B/frame (best / median / worst; before these fixes
  75-112). What is left is attributed to main.js runFrame (the inlined frame, the session and
  the re-simulated sim ticks). The sim writes doubles to the dictionary-mode team itself, and
  the 1P celebration check in npm test shows runFrame at 17-26 B/frame too, so part of it
  predates rollback. The check passes, but with little margin.

**Fallback.** `ONLINE_MODE = 'snap'` in src/main.js brings back the 7.1 snapshot path,
unchanged. The host's choice goes in the `start` message (`rb`), and the guest follows it.
Tests switch it per match with `__pf.app.onlineMode`.

**Test shortcuts.** __pf.step, forceFoul and `__pf.rb.edit` / `until` change the host's match
outside the input stream. Each one ends with a **rebase**: the host's state at that tick
becomes the floor (nothing is rolled back past it), and the guest takes it in full.
