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
