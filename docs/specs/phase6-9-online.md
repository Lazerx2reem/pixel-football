# Phase 6.9: online co-op, online shoot-outs and penalties, a protocol check (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. Online play is Phase 5.2 (docs/specs/phase5-reach.md: the host runs the match, the guest sends its input and draws the host's snapshots; `npm run server` relays). Steps 1-5, 1b and 7a are merged; the cage already works online (the `start` message carries `cage`). Fouls (step 5, docs/specs/phase6-5-fouls.md) are merged but **off online** today. Other lanes are building at the same time: 6a fatigue and tactics (src/sim/ai.js, the pause menu), 7b celebrations (the goal state), 8 challenges. Stay out of src/sim/ unless a fix there is unavoidable (say so if it is); merge conflicts in shared files (main.js) are the coordinator's job. The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## The user's choice
"Online co-op vs the CPU, and shoot-outs online." NOT the stats page, NOT records. The plan adds: fouls online, and a protocol version check.

## 1. A protocol version
- A constant `PROTOCOL` (start at 2; Phase 5's build is 1) in src/online/. The host sends it in `hello`; the guest sends it in its first message to the host (a new `{ t: 'hi', v }` or a field on an existing one); `start` carries it too.
- **A mismatch** (a different number, or none: an older build) on either side: both screens that can show it say **UPDATE THE GAME ON BOTH COMPUTERS** (a second line such as "RELOAD THE PAGE ON BOTH" is fine) and leave the room. Nothing else is attempted with the other build. This is the stale-cache guard: the server serves the same files to both, so a mismatch means an old cached copy.
- The relay server (server/server.mjs) needs no change unless a check fits there naturally; test:ws must still pass.

## 2. Online co-op: TOGETHER VS CPU
- **The lobby** (src/online/ui.js): once the guest has joined, the host chooses **VERSUS** (today's match) or **TOGETHER VS CPU**; the guest's screen shows the choice as it changes (as `vs` does for the match-up rows).
- **In TOGETHER:** the host picks your club and the CPU's club (the guest sees both picks); the level is the host's DIFFICULTY (as `hello` already carries); the match-up rows (weather, time, pitch) work as in versus.
- **The match:** the host runs the engine's co-op exactly as a local co-op match does (main.js: mode 1p with `ctrl0b`; the second human on team 0 is the guest's remote slot, `input.slots[1]`, which already carries the guest's input). The guest builds the same match to draw (the `start` message gains `coop: true`).
- **The snapshot** (src/online/snap.js) carries what the guest's HUD needs in co-op: P2's selected player and shot charge (today `X_SEL1`/`X_CHG1` are team 1's; in co-op team 1 is the CPU, so either reuse them with a flag or add fields; builder's choice, say which). Snapshots stay preallocated; nothing allocated per frame.
- **The guest's view:** it is P2: its marker and HUD colour are P2's yellow (`hudSide` in main.js), its key hints its own, its camera as in local co-op.
- **The result** uses the 1P / co-op verdict (YOU WIN! / the CPU's win), on both screens. Rematch and leaving work as in versus.
- Online matches are not recorded (unchanged).

## 3. Shoot-outs online
- The host sets `o.pens` from its SHOOT-OUTS setting (`settings.drawPens`), in versus and in co-op; `start` tells the guest (`pens: true`).
- **The snapshot** carries the shoot-out: the state (`ST.PENS`) and every `m.pk` field the HUD reads (src/ui.js: the taker, kicks taken and scored per side, the results so far, the phase, the human taker or keeper, aim and charge), plus `pensScore` / `pensDone` as the result screen needs. The guest's HUD draws it from those.
- **The guest takes its own kicks and saves its own** (its team's taker and keeper, versus; in co-op the human team's kicks are shared as in local co-op), through its slot: the host already feeds the guest's input into its slot, so pens.js sees a human. Check it end to end: aim, charge, release, the keeper's dive.

## 4. Fouls online (free kicks and penalties)
- The host sets `o.fouls` from its FOULS setting; `start` tells the guest (`fouls: true`).
- **The snapshot** carries what the guest needs: `ST.DEAD` after a foul with the restart kind (the FREE KICK / PENALTY call), `ST.PENALTY` with the same pk fields as the shoot-out (the penalty HUD, aim and charge for a human taker, the keeper), and both teams' foul counts. `EV.FOUL` reaches the guest with the other events (types stay < 16) so its whistle, commentary and rumble work.
- The guest takes or faces a match penalty through its slot, as in the shoot-out.

## 5. Unchanged online
- Celebrations (7b) are off online for now; the snapshot already carries the players' frames, so turning them on later needs no format change.
- Fatigue and tactics (6a) stay off online. The stats page and records stay as they are.

## 6. Tests
- **Extend test:online** (ports 8157 and 8158; host and guest pages, the server on 127.0.0.1 only):
  - the version check: a guest (or host) page with a different `PROTOCOL` (an init script or a test hook) shows UPDATE THE GAME ON BOTH COMPUTERS on both screens and leaves the room;
  - the TOGETHER flow on both screens (the choice, the picks, the match-up), a co-op match where the guest's keys move P2's player on the host and P1's keys P1's, the guest's yellow marker and HUD, the co-op result on both;
  - a level match forced into a shoot-out (step the host through `window.__pf` and level the score, as test:controls does): the guest takes a kick and makes a save through its keys;
  - a forced foul (`__pf.forceFoul`): the FREE KICK call on the guest; a forced penalty: the guest's taker or keeper acts through its keys;
  - frame_check and palette on every new screen; screenshots of the TOGETHER lobby, the co-op HUD on the guest, a shoot-out and a penalty on the guest;
  - the host's per-frame allocation check still passes (it has the thinnest margin of the allocation checks: about 20 B/frame always sits at `runFrame`'s entry on the host; add nothing per frame).
- **Node:** any pure snapshot logic gets unit checks (an existing Node suite or a small new one).
- **All existing suites pass,** including test:controls, test:saves and test:music. The fingerprint (62/62) and `sim_matches` are unchanged (the sim is not touched).
- **sw.js:** precache any new file; **do not change VERSION** (the merge does that). README: update the online section (co-op, shoot-outs, fouls, the version message).

## How to work (this lane)
- Work only in this worktree (`.worktrees/keys`, branch `phase6-online`). Do not commit, do not push, do not touch the main checkout or the other worktrees.
- Never run `npm run serve` (8080) or `npm run server` on the LAN (8090); never use port 3000. Any server binds 127.0.0.1 only.
- Other agents run browser suites at the same time. Run **every** browser suite through the shared lock script (the path is given in your task). Node suites need no lock.
- The machine is slow. Known flaky checks: "title: 60 fps" and the per-frame allocation checks; re-run once before investigating.
- Report: what you built, the decisions, every suite's result, and the screenshots to look at.

## Decisions taken
- **No sim change.** Everything is in src/online/, src/main.js, src/ui.js (the result verdicts) and src/teams/screens.js (the online co-op titles); the fingerprint is 62/62 and `sim_matches` equals the reference except the us/tick line.
- **The protocol check lives in net.js** (`PROTOCOL = 2`, `net.protocol`, `net.peerV`):
  - each side sends `{ t: 'hi', v }` the moment the two are paired (the host on the server's `guest`, the guest on `joined`), from the message handler, not the frame loop. The server writes `joined` / `guest` before relaying anything, so each side's `hi` is the first message the other gets from it, and it is sent before either side can find a mismatch and leave. So both new builds always see each other's number: **both screens show the message**;
  - the other side's first message must be that `hi` with the same number. Anything else first (Phase 5's build sends no `hi`: its host's first message is `hello`, its guest's `pick`) or another number: the socket is closed at once (status `version`, `peerV` the other number or 0) and nothing more is read. Until the check has passed no lobby message reaches the inbox and no binary message is read;
  - an old guest says nothing until the host has picked, so a host whose guest has sent no `hi` **3 s** (`HI_WAIT`) after joining takes it as an older build;
  - `hello` and `start` carry `v` too and are checked again (a `start` with another number shows the message from the match);
  - **an old build** shows its own OPPONENT LEFT (it cannot know better): an old host sees its guest leave right after its `hello`, an old guest when the new host gives up after 3 s;
  - the screen (`'version'`): UPDATE THE GAME / ON BOTH COMPUTERS (scale 2), "THE TWO COMPUTERS HAVE DIFFERENT COPIES OF THE GAME", which one has the older copy (from the numbers; no number counts as older), RELOAD THE PAGE ON BOTH (an installed app: close and reopen), then HOST AND JOIN AGAIN. It stays until a key; ENTER / ESC go back to the ONLINE menu. The relay server is unchanged.
- **The lobby:** after the guest joins, a **mode** screen on both (VERSUS / TOGETHER VS CPU, `{ t: 'mode', coop, done }` on every change; the guest's copy draws the host's choice with no tap rows, and its footer reads THE HOST CHOOSES THE MODE). The host's next room starts on its last choice. Each player's own keys are shown there and on the match-up (each is player 1 on their own computer).
  - VERSUS is Phase 5's flow. TOGETHER: the host picks your club (TOGETHER - PICK YOUR TEAM), then the CPU's (TOGETHER - PICK THE CPU TEAM, yours tagged YOU); `pick` gained `role` (0 / 1). The guest's wait screen shows TOGETHER VS CPU, then YOUR CLUB (its kit, name and code) as soon as it is picked and THE CPU being picked; then the match-up on both: ONLINE TOGETHER - MATCH-UP, HOME - HOST + GUEST, AWAY - CPU, and DIFFICULTY (the host's title level, from `hello`).
  - Lobby messages are strict now: `hello` must decode, `mode` needs booleans, `pick` a valid id and the expected role, `vs` known names. Anything else leaves the room for the title, as a malformed `start` did. `start` now always has `v`, `cage`, `coop`, `pens` and `fouls` (booleans).
- **The co-op match** is the engine's co-op as on one computer: `matchSpec(..., [2, 0])` + `matchOpts` (mode 1p, the host's slot 0 as P1, the guest's slot 1, filled from its messages, as `ctrl0b`; the host's AUTO-SWITCH for both). The guest builds the same match (ctrl0b on its slot 1, never stepped), so its HUD draws P1's WHITE marker with a 1 and its own YELLOW one with a 2 (`hudSide` -1 in co-op, 1 in versus as before). Both computers use the co-op camera (`focusOf`: the human carrier, else the two humans' midpoint); the guest's needs the ball's owner, which the snapshot now carries. The guest's rumble follows P2's player and team 0's goals in co-op.
- **The result:** `drawResult` reads co-op from the match (`m.teams[0].h2.ctrl`): online co-op gets the 1P verdict (YOU WIN! / YOU LOSE, and YOU WIN 4-3 after a shoot-out); online versus gets 2P's named verdict, now also after a shoot-out (it read YOU WIN from side 0's view before, which was never reached because online had no shoot-outs). The online prompts are unchanged; the rematch keeps the mode. Online stays unrecorded, with no stats page.
- **Shoot-outs and fouls online:** the host sets `o.pens` / `o.fouls` from its SHOOT-OUTS / FOULS settings in both modes, and `start` says so; the guest's match then has `m.pk` and `m.fouls` for the snapshot to fill. The guest takes and saves through its slot, which pens.js already reads (`pk.slotT` / `slotK`); nothing in the sim changed. In co-op the shoot-out alternates P1 / P2 as on one computer, and a match penalty is P1's (the sim's rule).
- **The snapshot (protocol 2): new fields, not reused ones.** `X_SEL1` / `X_CHG1` stay team 1's (the CPU's selected player in co-op, which the HUD never draws). After the replay progress come 31 floats:
  - `X_SEL0B` / `X_CHG0B` / `X_CHGV0B`: team 0's second human (-1: none) and his charge;
  - `X_OWNER` (the ball's owner gi, for the co-op camera) and `X_SHOT` (`ball.shotId`, for the penalty commentary);
  - `X_PKF` bits: `pensDue`, `pensDone`, and pk's `humanT`, `humanK`, `whoT`, `whoK`, `scored`, `saved`, `flight`; `X_PSC0/1` the shoot-out score;
  - `m.pk`: phase (-1 without a pk), n, kt, the taker's and keeper's gi, aimY, end, `taken[0..1]`, then the ten results the HUD shows (`X_PKH`: the latest five of each side, from `pkFirst(taken)`, the HUD's own window; the 40-kick history is not sent);
  - `X_RKIND` (`m.restart.kind`: the FREE KICK / PENALTY call) and `X_FOUL0/1` (`m.fouls`).
  - A snapshot is 136 floats (544 bytes) with no events, 256 (1 KB) at most; it was 106 / 226. The event block stays last. The host writes it into the same preallocated buffer, so nothing is allocated per frame.
- **The guest treats a snapshot as untrusted** (`applyExtra`): selections and gi are range-checked (an invalid taker or keeper falls back to a player of the right side), counts are masked to 0..255, aimY is clamped, kt / whoT / whoK are 0 or 1, `pensDue` / `pensDone` only on a match created with pens. A PENS or PENALTY state on a match with no usable `m.pk` is shown as a dead ball, so the HUD never meets a null record. The shadow's `ball.owner` / `shotId` / `pk.*` are existing fields, written in place (nothing new on a sim object).
- **Events:** `EV.FOUL` and `EV.PEN` already travel with the others. The guest now sounds them (the foul whistle; a shoot-out goal's tune) and rumbles on a foul against its player. The commentary's foul and penalty lines work on the guest from the restart kind, `pk.flight`, the taker / keeper and the shot id.
- **Unchanged online:** celebrations (7b) and fatigue / tactics (6a) are not touched here; the stats page and records stay off.
- **Tests:**
  - new Node suite `npm run test:snap` (tools/snap_test.mjs, 21 checks): the layout; a real co-op shoot-out, a free kick, a match penalty and its flight relayed host -> guest field by field; 400 junk snapshots (no throw, the guards hold); and net.js's check with a fake WebSocket (same number, another number, an old build both ways, a bad `hi`, a second `hi` ignored, binary held back until the check passes).
  - test:online grew from 42 to 60 checks: the mode step on both screens; a shoot-out (the guest's kick: aim, charge, release; its dive; the result on both); fouls (FREE KICK on the guest, a penalty it takes, one it keeps); TOGETHER (the lobby on both, a co-op match with both players' keys at once, the guest's YELLOW marker by pixels, the co-op result and rematch); the protocol (a page with another number: both screens; an old host and an old guest played by raw WebSocket clients). The host's allocation check now runs with fouls on (the default).
  - No new src file, so sw.js is unchanged.
