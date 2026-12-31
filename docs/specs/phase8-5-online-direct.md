# Phase 8.5: online play that stays smooth (the input delay and the direct link)

## Why
A play-test with friends in one city, each on their own home Wi-Fi: every match lagged and
stuttered. The same from pair to pair, and with several pairs playing at once.

What was measured (two large providers, December 2026):

- **The relay is a long way round.** A room lives in one Cloudflare data centre, and each
  player reaches it through whichever Cloudflare site their provider hands traffic to. For
  both providers that site was in another country, on IPv4 and on IPv6. Two players a few
  kilometres apart had a round trip *between them* of 110 to 280 ms through the relay (the
  median of recordings), with long tails.
- **The netcode had no slack for that.** 7.2's rollback predicted at most 12 ticks (200 ms)
  ahead and then stopped. On those recordings it froze 30 to 44% of frames. Its own design
  assumed a round trip of 30 to 80 ms.
- **Several pairs at once is not the cause.** Each room is its own object on Cloudflare; the
  rooms do not share anything. (They do share the free plan's daily allowance.)

So there are two separate things to fix: how the match behaves on a slow or uneven link, and
the link itself.

## Goal
- A match between two players in one city plays smoothly on ordinary home internet, whichever
  providers they are on.
- A slow or uneven link costs a little responsiveness or a moment of slow motion, never a
  frozen screen.
- Nothing to install, no account, no setting to find. A pair whose networks cannot connect
  directly still plays, through the relay, as before.

## Stage 1: the netcode (src/online/rollback.js, src/main.js)

### The input delay
This side's input read at tick t acts at tick t + D, on both computers, and is sent at once.
So it reaches the other side up to D ticks before it is needed; a link whose one-way time is
under D ticks needs no prediction at all.

- D is chosen by the host at kick-off from the round trip between the players
  (`inputDelayFor(net.peerRtt)`), travels in `start` as `dl`, and is fixed for the match. The
  guest checks it is an integer from 0 to `DELAY_LIMIT` (8).
- `DELAY_RTT` 60 ms or less: D = 2. `DELAY_RTT2` 110 ms or less: D = 3. More: D = 4
  (`DELAY_MAX`). Not measured yet: 3.
- The thresholds come from running the real session over a simulated direct link (the base
  one-way time plus Wi-Fi jitter as recorded, 1% loss; 3 matches of 120 s a row). The count is
  corrections large enough to see (the ball moved 8 px or more) a minute, before easing:

  | one way | D = 2 | D = 3 | D = 4 |
  |---|---|---|---|
  | 10 ms | 2 | 0 | 0 |
  | 25 ms | 4 | 2 | 0 |
  | 40 ms | 9 | 4 | 1 |
  | 60 ms | 17 | 9 | 5 |
  | 90 ms | 24 | 17 | 15 |

  No frame froze in any of them. D = 2 (33 ms) is not felt; D = 4 (67 ms) is, slightly, and
  is only used where the alternative is a visibly correcting match.
- The first D ticks of a match have no input from either side (zero), on both computers.

### A wider window and messages that can be lost
- `ROLLBACK_MAX` 12 -> 16 ticks (267 ms). Re-simulating 16 ticks is well inside a frame.
- Every input message carries every input the other side has not acknowledged (`MAX_SEND` 32
  -> 64), so a lost, repeated or late message costs nothing by itself.
- A frame with no new tick sends the last message again every `RESEND` (4) frames while any
  input is unacknowledged; a message that re-carried inputs already held is answered with an
  acknowledgement (`ackDue`), so a side that is not stepping still acknowledges.
- After `RESEND_FAST` (15) such sends with no acknowledgement at all, one goes every
  `RESEND_SLOW` (15) frames: the other page is hidden and runs no frames, and four messages a
  second are enough to find it back. An acknowledgement of some, or a new tick, makes it quick
  again; a message that needs an acknowledgement is always answered within `RESEND` frames.
- A second stall condition: this side does not step more than `MAX_SEND` ticks past the other
  side's acknowledgement (a message could no longer hold everything owed). On a link that
  loses nothing the window alone keeps a side within 2 x (`ROLLBACK_MAX` + D) unacknowledged
  ticks, 48 at the most, so this only ever stops a side whose messages are being lost.
- The acknowledgement, `peerCur` and the advantage only move forward (an old message arriving
  late changes nothing).

### A desync on a link that reorders
- **The state the host sends is for a tick the guest has reached**: the oldest of its own
  tick, the guest's inputs known, and the guest's tick as last heard. With an input delay the
  host knows the guest's inputs past the guest's own tick, and a state for a tick ahead of the
  guest would be a jump there (a replay cut short, the camera snapped) where a rollback does.
  The saved states reach `ROLLBACK_MAX + DELAY_LIMIT` ticks back (26 kept), which is as far
  behind as that tick can be.
- **A hash from before the resync is not compared.** The guest's messages say how many of the
  host's states it has applied. The host takes a checkpoint hash only from a message that says
  it has applied the last one: a message sent before, arriving after a later one (out of
  order, or by the other path), carries a hash of the guest's old match and would have counted
  as a second desync.

### Slow motion before a stop
`leadRate(cur - remoteN)`: full speed while this side is up to `SLOW_FROM` (11) ticks ahead of
the other side's inputs, then 0.92, 0.82, 0.7, 0.55 and 0.4 of it for each tick more, then the
stall at 16. Multiplied with the time sync's rate. On the recorded relay links at D = 4 this
took frozen frames from 13.4% to 7.9% on the worst (and 6.4% to 4.2%, 0.6% to 0.2%), the rest
of that time spent in slow motion instead.

### The kick-off and the tick clock
- The host holds its first tick for half the relay's round trip (in whole ticks, `KICK_WAIT`
  0.25 s at most): `start` travels by the relay, and the two then start level instead of the
  time sync closing the gap over the first seconds.
- The tick clock starts half a tick in (`RB_PHASE`): at kick-off, after a pause, after a goal
  replay, and out of a stall or a long frame (the time kept is a tick and that half). All of
  these happen in a frame, and on a 60 Hz screen a clock that stands on a tick's edge steps no
  tick in one frame and two in the next whenever a frame's time comes a hair short. Measured
  on the guest's page: 32 of 240 frames with no tick before, none after. (One message a
  frame, and an input is never read a frame late.)

### Corrections are eased on screen
After a rollback the players and the ball may be somewhere else at the same tick. What is
drawn does not jump there: the difference is kept as an offset per player and for the ball,
added only while a frame is drawn (`easeDraw`, taken off again in `easeDone`), and fades with
`EASE_TAU` 70 ms. A move of more than `EASE_MAX` 40 px (the ball: 96) is a cut, as is a resync
that jumps the match. The match's own values are never touched: nothing of this is in the
simulation or the state hash.

## Stage 2: the direct link (src/online/rtc.js, src/online/net.js)

### What it is
One WebRTC data channel between the two browsers, `ordered: false, maxRetransmits: 0`,
carrying only the input messages (`K_RB`) and the link's own pings. A late input is worth
nothing, and every message repeats what is unacknowledged, so the channel never waits for a
lost packet.

The relay's socket stays open for the whole session and stays the control plane: the lobby, a
pause, a replay skipped, the host's full state after a desync, the other player leaving. If it
closes, the session ends, as before.

### Making it
- The host offers as soon as the protocol check has passed; the guest answers. Signalling is
  `{ t: 'rtc', n, k: 'offer' | 'answer' | 'ice' | 'no' | 'bye', ... }` through the relay
  (`n`: the try's number). It never reaches the game's inbox, and nothing is read from a side
  whose protocol check has not passed.
- ICE with public STUN servers only (`stun.cloudflare.com:3478`, `stun.l.google.com:19302`):
  an address lookup, no game data, no account, nothing to run. No TURN: a pair that cannot
  connect directly stays on the relay.
- `RTC_WAIT` 10 s to open. A link that fails, or never opens, is tried again by the host after
  `RTC_RETRY` 3, 10 and 30 s, then no more. A link that carried the inputs for `RTC_STEADY`
  60 s was a good one: after it, the count starts again.
- A guest without WebRTC answers `no`, and the host stops trying.

### Which path carries the inputs
- Each path has its own round trip between the players: `K_PING` / `K_PONG` (8 bytes), the
  median of the last five. Every second in the lobby (a path's first five every 250 ms), every
  2 s in a match, from a timer. `net.peerRtt` is the round trip of the path in use; the lobby
  shows it as `DIRECT 24 MS` or `PING 180 MS`, and the host's input delay comes from it.
- The direct link is taken once it is open and two of its pings are back, unless it is more
  than `DIRECT_SLACK` 15 ms slower than the relay (a link that is open but worse is kept and
  taken when it is not).
- Once taken it is kept until it closes, or until it has turned more than `DIRECT_DROP` 45 ms
  slower than the relay (both the median of five). The inputs then go back to the relay; the
  link stays open, is still measured, and is taken again by the first rule. Between 15 and
  45 ms worse, whichever path is in use stays in use.
- While the direct link carries a match, the relay is pinged every `RELAY_CHECK` 10 s only. So
  its number may be old when the link looks the slower, and what slows a link is most often a
  player's own network, which slows the relay's path just as much. Before the link is given
  up the relay is measured afresh: `RELAY_FRESH` 3 pings at the quick rate, the majority of
  the median. Both slow: the link is kept.
- Both sides take an input message from either path at any time.

### When the link goes bad
- **Doubt** (`net.shaky`): the other side's acknowledgements have not moved for `ACK_IDLE` 8
  ticks of this side while inputs are owed (or 8 sends, when it is not stepping), or a send
  failed (the channel's buffer over 16 kB, or it is closing). Ticks, not frames: a 30 Hz
  screen steps two a frame, and the window it must stay inside is in ticks. The inputs then go
  by both paths, and a ping goes out at once; the doubt ends when a ping sent since comes
  back. It is raised once per stuck acknowledgement: a link that answers pings while the other
  page runs no frames is not doubted over and over.
- **Dead**: nothing heard on the link for `DIRECT_DEAD` 6 s, or the browser reports it failed
  or closed. The link is closed, the other side told (`bye`), the relay carries on alone, and
  the host tries again as above. A path dead one way only is found by the side that hears
  nothing; the other closes on its `bye`.
- Under Node with real sessions (tools/direct_test.mjs): the direct path cut for 8 s in the
  middle of a match - the relay took over with the furthest lead 10 to 11 ticks (inside the
  window: no frozen frame), the link came back by itself, the two matches ended identical.
  The same with the path dead one way and the guest's screen at 30 Hz: no frozen frame, the
  link closed 6.4 s after the cut on both sides.

### What the other page may send
Everything on the link and every signalling field is written by the other player's browser.
- An offer is taken only for a newer try than the last, and not within `OFFER_MIN` 2 s of the
  last one taken (a host's own retries are 3 s apart at the least): each one taken is a new
  connection made here.
- A link takes 64 candidates in all, a description once; sizes are bounded (rtc.js).
- A message on the link is dropped unless it is binary, 8 to 4096 bytes and a multiple of 4;
  a pong counts only for a ping that is out.
- The relay's own words (`room`, `guest`, `joined`, `nojoin`) are taken once each, in the state
  they belong to. The relay passes on anything a page sends, so the same words from the other
  page, later, must not start the protocol check or the offer again.

### What a player's browser reveals
With a direct link each browser learns the other's public IP address, and the two STUN servers
see each player's address. Through the relay alone neither is true. The README says so, in
the Online section. A switch to stay on the relay, or relayed media (TURN), is possible later.

## Messages
- `PROTOCOL` 7 (6 was the countries build's number while it waited and never went out; the countries were released as 8). The input message's layout is unchanged; `start`
  gains `dl`; `{ t: 'rtc' }` and `K_PING` 5 / `K_PONG` 6 are new. The relay passes all of them
  on as it passes anything: `relay/` and `server/` are unchanged and need no deploy.

## Tests
- `npm run test:rollback` (Node, 66 checks): the input delay in four modes at D = 2, 3 and 4
  (both matches equal to the reference with the inputs shifted by D); a link faster than the
  delay needs next to no rollback; desync recovery, a rebase and a jump with a delay; a desync
  on links faster than the delay and on a slow one (no jump); a direct link that loses,
  repeats and reorders messages; one dead one way for 2 s, then both ways for 3 s; nothing
  sent when nothing is owed, old messages arriving again; `inputDelayFor` and `leadRate`.
  The session's rules one at a time, with hand-made messages: the stop at `MAX_SEND`, old
  messages' numbers ignored, the inputs of ticks jumped over, a hash from before a resync, the
  tick the host's state is sent for, resending and its back-off.
- `npm run test:direct` (Node, new, 39 checks): rtc.js against a fake RTCPeerConnection;
  net.js against a fake clock, relay and WebRTC - the signalling, the round trips, the path
  chosen (taken on the second pong, handed back when slower, kept when both are slow), doubt
  (a stuck acknowledgement, in ticks; a refused send; ended only by a newer ping), a dead
  link, a `bye`, a failed connection, the retries and their count, a side without WebRTC,
  another build, what a hostile page may send, leaving; two real sessions over both paths
  with the direct one cut both ways, and one way with the guest at 30 Hz.
- Both Node suites were also run against copies of the code with one rule broken at a time
  (15 in rollback.js, 30 in net.js and rtc.js): every one fails a check, bar a guard that
  another guard already covers.
- `npm run test:online` (browser): its pages have `window.__pfIce = false` (no direct link),
  so everything it tested still goes through the relay; the input delay is checked at
  kick-off and in the own-input check. A new section with `window.__pfIce = []` (a direct link
  with no STUN server: this computer's own addresses, nothing leaves it): the link opens and
  is taken in the lobby, a match's inputs all go by it, a correction is eased on screen with
  the match untouched, sending allocates nothing per frame, a pause still goes by the relay,
  the link cut from outside the game (the relay takes over, the host makes a new one),
  leaving.
- The host's allocation check (no per-frame allocation on the online path, the best window
  under 32 B/frame) takes three windows as before and up to three more while none is under
  the limit. What is made per frame shows in every window; the engine's own work on a function
  that has just met a branch the warm-up never took shows in one and is gone. It also reports
  the online code's own share.
- `window.__pfIce`: an array replaces the STUN servers, `false` switches the direct link off.

## Not done here
- **Stage 3, for pairs that cannot connect directly** (strict routers on both sides, some
  mobile networks): relayed media close to the players. Two ways were looked at: Cloudflare's
  TURN service (free to 1,000 GB a month; needs a small server-side secret, so a change to
  `relay/`), or a small server in the players' region. To be decided after a play-test shows
  how many pairs stay on the relay.
- A setting to stay on the relay (for a player who would rather not share an address).
- Keeping a match alive on the direct link when the relay's socket drops.

## Decisions taken
- **The relay stays the control plane.** Everything that must arrive goes by the socket that
  already delivers it in order; the direct link carries only what may be lost. The alternative
  (a second, reliable channel) would have meant moving the lobby and the resync onto WebRTC
  and keeping two versions of each.
- **The input delay is fixed for a match.** Changing it mid-match means either dropping or
  repeating inputs on both computers at an agreed tick; the gain did not seem worth that. It
  is chosen again at every kick-off.
- **STUN only.** TURN needs credentials minted by a server; the relay would have to do it,
  and that is stage 3's question.
- **Doubt before dead.** A link that has gone quiet is not closed for 6 s (Wi-Fi comes back),
  but the inputs go by the relay too after 8 ticks, so a match never waits on a link that may
  be gone.
- **A slow link is handed back, not closed.** Closing it would cost a try and a new
  connection; open, it goes on being measured and is taken again the moment it is the quicker.
  And it is only handed back on a fresh reading of the relay, so a home network's bad moment
  does not move a match onto the longer path just when it can least afford it.
- **A resync never jumps.** The host could send its newest state and let the guest leap to
  it; sending the tick the guest has reached keeps the guest's replay, sounds and camera
  whole, at the price of eight more saved states.
- **The retries are few, and counted afresh after a good link.** A pair that cannot connect
  costs four tries and is then left alone; a pair whose link drops now and then in a long
  evening is never left on the relay for good.
- **The tick clock's half-tick start** was found while testing the direct link (the guest sent
  fewer messages than frames) and fixed here, in the online loop only. The local game's loop
  is unchanged.
- **Tests never reach a STUN server or the real relay**: the browser suite's pages get
  `__pfIce` from an init script, as they get `__pfRelay`.
