# Phase 5: reach (touch controls, online play) (build spec)

Built AFTER Phase 4 is verified: 5.1 first, then 5.2, one agent each. Read `ROADMAP.md` first:
its "Working rules" apply. Where this spec and the roadmap's Phase 5 notes differ, this spec
wins. This spec fixes the design decisions; the builder reads the code (src/input.js,
src/main.js, src/renderer.js, src/replay.js, src/teams/ui.js, src/extras/ui.js) and fills in the
code-level detail. Add any extra decisions you take as a short "Decisions taken" list at the
end of this file.

Note: `npm run serve` is `python3 -m http.server 8080`. Both features must keep working when
the game is served that way. Online play additionally needs its own Node server.

## 5.1 Touch controls
- **Code:** new `src/touch.js` (in the sw.js precache). The engine is untouched, and the
  fingerprints stay identical.
- **Visibility:**
  - The overlay is hidden until the first `touchstart` (or `pointerdown` with
    `pointerType === 'touch'`) is seen.
  - It hides again when a key or gamepad button is used, and shows on the next touch.
  - There is no settings row: SETTINGS is full.
- **Match controls:**
  - A virtual stick on the left. It is a floating stick: it appears where the thumb lands in
    the left half, with a dead zone and a clamped radius.
  - PASS, SHOOT, SPRINT and SKILL buttons on the right half, in an arc, thumb-sized.
  - Holding SHOOT charges, as on a pad. SKILL gestures work like the keys (SKILL+SHOOT chip,
    SKILL+PASS through-ball, tap SKILL one-two).
  - A small pause button at top centre (ESC).
- **Input wiring:**
  - Touch fills a pad-shaped state that `input.tick()` merges into slot 0 with `_mergePad`,
    exactly like a gamepad.
  - Touch is a P1 device only; in 2P and co-op, P2 uses a keyboard or pad.
  - Multi-touch: track touches by `identifier`, so stick and buttons work at the same time.
  - Use `{ passive: false }` and `preventDefault` on the canvas only, so the page doesn't
    scroll or zoom. Add `touch-action: none` on the canvas, and check the viewport meta in
    index.html.
- **Drawing:** in the letterbox bars when they are wide enough, over the pitch corners
  otherwise.
  - Palette colours, semi-transparent through the palette (dither or a darker palette shade,
    so screens stay palette-exact).
  - Drawn in the 320x180 match view, with no allocation per frame.
- **View coordinates:**
  - `((clientX - rect.left) * dpr - renderer.vx) / renderer.scale` for the 320x180 view;
  - the menu view uses `renderer.mvx` / `menuScale` (400x225).
  - Read the renderer for the real field names.
- **Menus:**
  - Tap a row to choose it (first tap moves the cursor there, a tap on the selected row is
    ENTER).
  - Swipe up and down to move; swipe left and right sends LEFT/RIGHT (for value rows and
    pages).
  - A BACK button in a corner (ESC).
  - Rows need their screen rectangles. Add a small hit-test hook per screen, or derive the
    rectangles from the existing row layout constants. Keep it simple and general.
- **Text entry** (career surname, club rename): tapping the entry field focuses a hidden
  `<input>`, so the phone keyboard opens. Its `input` events feed the same text path as keys.
- **Tests:**
  - New `tools/playtest_touch.mjs` (npm `test:touch`, port **8155**), Playwright with
    `hasTouch: true, isMobile: true` and a phone-sized viewport.
  - Checks:
    - overlay hidden before the first touch and shown after;
    - stick moves the player;
    - each button sets its slot field;
    - charge-and-release shoots;
    - pause button;
    - menu tap and swipe through title -> 1 PLAYER -> match;
    - hidden input for a name;
    - palette-exact frames;
    - no per-frame allocation with the overlay on.
  - All existing suites still pass. sw.js VERSION bump. README: touch controls.

## 5.2 Online play (two players, same Wi-Fi first)
- **User decision:** a small server in the repo is OK, run on the user's laptop only while
  playing.
- **Server:** `server/server.mjs`, zero dependencies (`node:http`, `node:crypto`), well under
  1 MB.
  - It serves the game's static files and a minimal WebSocket endpoint (RFC 6455 handshake,
    text frames, masking, ping/pong, close; no extensions).
  - Rooms of 2 with a 4-letter code (letters with no lookalikes). A room closes when either
    side leaves.
  - It logs nothing about players and stores nothing.
  - **`npm run server`** starts it on port **8090**, bound to `0.0.0.0`, and prints the LAN
    address a friend should open (e.g. `http://192.168.x.y:8090`).
  - Options: `--port`, `--host`.
- **Overnight / test safety (hard rule):**
  - Never start the server bound to `0.0.0.0` or any non-loopback address yourself. macOS may
    ask the user whether Node may accept incoming connections; that choice is the user's.
  - Tests start it with `--host 127.0.0.1 --port 8157`.
  - Never touch the router, firewall or any system setting.
- **Netcode, host-authoritative:** browsers can differ in Math functions, so the guest never
  simulates.
  - The host runs the match normally, with the guest as team 1's human (2P mode, guest's slot =
    team 1).
  - The guest sends its input slot fields (stick, pass, shoot, sprint, skill + the pressed
    flags) when they change, and at least every 100 ms. The host fills team 1's slot from the
    latest message; pressed flags are latched so a press between host ticks is never lost.
  - About 30 times a second the host sends a snapshot in the REPLAY frame format (src/replay.js
    frame layout), plus score, clock, state and the events of the ticks since the last
    snapshot.
  - The guest interpolates between the last two snapshots (about 100 ms behind), renders
    through the replay-view path, and plays sounds and commentary from the events.
  - Use binary frames (Float32Array) for snapshots if that is simpler and smaller than JSON.
  - Keep the host's per-frame allocation at zero: preallocated buffers.
- **Screens** (400x225 menus, palette-exact, frame_check):
  - `ONLINE` row in EXTRAS -> HOST / JOIN / BACK.
  - HOST shows the room code and "WAITING FOR A FRIEND". When the page was not served by the
    game server (e.g. `npm run serve`), it says "START THE GAME WITH NPM RUN SERVER TO PLAY
    ONLINE".
  - JOIN takes a typed 4-letter code, reusing the name-entry style.
  - Each player picks a club on the existing pick screens (host first, then guest), then a
    shared match-up screen; the host kicks off.
  - The guest's screen shows the same match. Pause is host-only ("HOST PAUSED" on the guest).
  - On disconnect: "OPPONENT LEFT", then the title.
  - Replays: the host's replay plays on both (the guest gets the frames as snapshots anyway);
    keep it simple.
- **Records:** online matches are not recorded and give no achievements (keep it simple; say so
  in the README).
- **Tests:**
  - `tools/online_test.mjs` (npm `test:online`) starts the server on 127.0.0.1:8157 and opens
    two Playwright pages (host and guest).
  - Checks:
    - room code flow;
    - both pick clubs;
    - a short match (test hook for short halves);
    - the guest's inputs move team 1's player on the host;
    - the guest sees the same score and clock as the host (within one snapshot);
    - a goal event reaches the guest;
    - disconnect -> OPPONENT LEFT;
    - the server's static serving (index.html, a module, sw.js);
    - a bad handshake is refused;
    - the server shuts down cleanly.
  - Also a Node unit test of the WebSocket framing (`server/ws.mjs` or inside the server
    module): masks, lengths 125/126/65536, close.
  - All existing suites still pass; fingerprints identical. sw.js VERSION bump (the server
    file is not precached; only game files are). README: how to play online (same Wi-Fi;
    macOS may ask about incoming connections; a friend elsewhere needs port forwarding or
    hosting, which is the user's call).

## Decisions taken (5.1)
- **One general tap-to-select mechanism.** Screens register hit regions while they draw (src/ui.js
  `hitRow` / `hitPick` / `hitText` / `hitKey` into typed arrays, cleared at the start of each
  frame's draw and by `logCover`, so a dialog hides what is under it); src/touch.js reads the
  previous frame's regions. A tap on an unselected row "seeks" it: one UP/DOWN (axis 0) or
  LEFT/RIGHT (axis 1) step per frame until that row is the selected one (it stops if the row goes,
  the cursor stops moving for 3 frames, or after 40 steps), so every screen's own key handling is
  reused and nothing about the screens' state is duplicated. A tap on the selected row is ENTER;
  a tab (`hitPick`) only selects; a name field (`hitText`) selects and focuses the hidden input;
  a key region (`hitKey`) sends its action (`HIT_ESC` = Escape: BACK and PAUSE together).
  Prompts in the footers (`ENTER - ...`, `ESC - ...`, `LEFT - ...`, `RIGHT - ...`) become keys
  through one parser (career/screens.js `hitPrompt`).
- **Fallback:** a screen that registers no rows takes a tap anywhere as ENTER; swipes work on
  every screen. Tap-to-select rows: title, extras menu and settings (with `<` `>` keys on the
  selected setting), training menu, teams mode / pick (+ league tabs) / match-up (+ `<` `>` on
  WEATHER / TIME) / squad / rename, career root, every wizard step, hub, squad, pro attributes,
  transfers (+ tabs), renewals (+ RENEW / RELEASE), intake, offers, academy, confirm dialogs,
  tournament hub / players / pick (+ tabs), the in-match pause menus (career, cup, training).
  Keys only: the half-time panel (a tap on it is ENTER), the result panel, the 1-player pause
  panel, the training result and pause panels, the cup screen. Swipe + tap-anywhere only: records,
  achievements, the career info pages (prematch, report, table, fixtures, cup, stats, season
  summary, review), pending notices.
- **BACK** is a plate in the menu header's top-right corner (career/screens.js `frame()`, which the
  teams, extras, tournament and training menus share), drawn only while the touch controls show.
  The header's right-hand text moves left of it, and is left out if the title leaves no room.
  The title screen has no BACK (there is nowhere to go back to).
- **Pause button** sits beside the scoreboard (x 228) rather than under it, so it never meets the
  training prompt panel; a tap on the scoreboard pauses too.
- **Bars or corners:** the controls go into the letterbox bars when a bar is at least 42 view
  pixels wide (a 38 px button plus margins), else over the pitch's bottom corners. In the corner
  layout the commentary ticker is not drawn (it would sit under the buttons) and the training
  prompt panel always sits at the top.
- **The stick** has its base where the thumb lands (left half of the canvas, bars included), a
  3 px dead zone, full speed at 14 px, the knob clamped at 20 px. Off-thumb, a dim stick shows at
  rest where the left thumb naturally falls. The right half outside a button picks the nearest
  button within 28 px (a thumb rarely lands dead centre).
- **Show / hide:** a `touchstart` or a touch `pointerdown` shows; a `keydown` (not from the hidden
  input) or any gamepad press (a new `input.padPresses` counter) hides. Hiding releases every held
  touch. The controls draw only in a match in play; on the pause / result panels and in menus the
  touch is a menu touch; during a goal replay any touch ends the replay, like a key.
- **Swipes:** the first step at 10 view pixels along the dominant axis, then one per 16 (the
  remainder carries over between move events). A finger moving up is UP (the cursor follows the
  finger). A touch that moves less than 8 px and lifts within 0.7 s is a tap. Actions are queued
  by the event handlers and applied one per frame, so the screens see ordinary key edges.
- **Hidden input:** created on the first tap on a name field (so a page with no touch never
  gets one), 16 px font so iOS does not zoom, `autocapitalize=characters`, autocorrect off. Its
  value is diffed against the last value seen: deletions become backspaces and new characters go
  into `input.chars` (only the characters the name screens accept). While no composition is in
  progress it is re-synced to the name on screen, and it is blurred (closing the keyboard) when the
  game leaves text mode.
- **Touch is player 1's device in every mode**: `input.tick()` merges the touch pad into slot 0
  after any gamepad, so in 2P and co-op player 2 keeps the keyboard / pad.
- **Training** step and drill prompts gained a third, touch wording (`LEFT THUMB ON THE STICK -
  MOVE`, `TAP SHOOT` ...), used while the controls show. The title's help lines read for thumbs
  then too (and SOUND / CRT lose their key letters; both are tappable).
- **Page:** the viewport meta is `width=device-width, initial-scale=1, maximum-scale=1,
  user-scalable=no`; the canvas is `100dvh` tall (after a `100vh` fallback) so the phone's toolbar
  does not cut the pitch, with text selection, the callout and the tap highlight turned off.
- **Drawing:** the overlay is drawn straight into the canvas after `present()`
  (`renderer.beginOverlay(side)`: the 320x180 match view at the match scale, widened into the
  bars), so it is never under the CRT effect and never in a replay frame. The stick rings and
  knob are atlas sprites (procgen `TOUCH_*`); button bodies are a 50% INK checker, solid NAVY
  while held, so every pixel stays a palette colour.
- **Tests:** test:touch's allocation check warms the JIT the way the main suite does (five
  matches of sim ticks with the touch pad mashed and the overlay drawn) before measuring, and
  passes on the best of three 4 s windows (< 32 B/frame), the main suite's rule.

## Decisions taken (5.2)
- **Server:** `server/server.mjs` (static files, rooms, the relay) and `server/ws.mjs` (RFC 6455
  framing and handshake checks), about 20 KB together, using only `node:http`, `node:crypto`,
  `node:fs`, `node:os` and `node:path`.
  - **Binding:** the default stays `0.0.0.0:8090` for `npm run server` (the user's choice to
    run it). Tests and anything run by an agent use `--host 127.0.0.1`; test:online refuses to
    start with any other host.
  - **WebSocket:** text and binary frames, fragments, ping/pong, close codes and UTF-8
    validation, no extensions.
    - Frames from the client must be masked.
    - A message over 256 KB closes with 1009; a protocol error closes with 1002 and bad UTF-8
      with 1007.
  - **Handshake:** the endpoint is `/ws`.
    - A plain GET of `/ws` (no Upgrade) gets **426**, and an upgrade on any other path gets 404.
    - A missing or bad key or Upgrade header gets 400, a wrong version 426 with
      `Sec-WebSocket-Version: 13`, and a non-GET 405.
    - When an `Origin` is sent, its host must equal `Host` (403 otherwise), so only pages from
      this server can open a room.
  - **Static files:** served only from a whitelist: index.html, sw.js, the manifest, icons,
    the atlas and `src/**.js`. So the server, tools, docs, `.git` and saves are never served,
    and `..` paths can't escape.
  - **Limits:**
    - 64 sockets at most.
    - A socket must host or join within 30 s.
    - A ping every 15 s; no pong by the next ping closes it.
  - **Rooms:** codes are 4 letters from `ACDEFGHJKMNPRTWXYZ`.
    - The room message (`{t:'room', code, urls}`) carries the LAN URLs so the host's screen can
      show the address to give a friend. On 127.0.0.1 it shows that address, and the banner
      says only this machine can connect.
    - After pairing the server passes every message on unchanged. Either side leaving sends
      `{t:'left'}` to the other and closes the room.
    - It logs nothing about players and stores nothing. Ctrl+C / SIGTERM close every socket and
      exit 0.
- **EXTRAS order:** ONLINE is the second row (TRAINING, ONLINE, RECORDS, ACHIEVEMENTS,
  SETTINGS), next to the other way to play. Every playtest that walks the rows was updated.
- **Clubs:** the host's own club edits (names, kits, players) are sent to the guest in the
  `hello` message, so both players pick from the same 16 clubs. The difficulty of the CPU-run
  team-mates is the host's title difficulty.
- **Lobby:** ESC on any lobby screen leaves the room; the other player sees OPPONENT LEFT.
  - JOIN keeps the typed code after a wrong code ("NO MATCH WITH THAT CODE"), so it can be
    corrected.
  - Only the host changes WEATHER / TIME on the match-up screen. Every change is mirrored on the
    guest's copy, which has no selected row and reads "THE HOST CHOOSES".
  - The match's weather and time are resolved on the host (RANDOM included) and sent in
    `start`.
- **Online matches drop some features:** no shoot-outs (a draw is a draw) and no stats page.
  - The host's result panel offers ENTER - REMATCH (same clubs, a new seed) and ESC - LEAVE.
  - The guest's result panel reads "THE HOST CHOOSES A REMATCH" (`drawResult` modes `'online'`
    and `'guest'`).
- **Pause:** pausing is host-only. The host's pause sends a snapshot with `F_PAUSED`, so the
  guest's clock stops on exactly the host's value and it shows HOST PAUSED. Hiding the host's
  tab pauses too.
  - The guest has its own small menu on ESC (ENTER back, Q leave, both tappable). The match goes
    on behind it.
- **Markers:** the guest plays team 1, so its `hudSide` is 1: its own player's marker is WHITE,
  as P1's is on the host. Both cameras follow the ball, as in 2P.
- **Snapshot:** one binary Float32Array message (`src/online/snap.js`), about **30 Hz** (every
  second host frame).
  - It holds the kind, the match id, the host time and the replay frame (79 floats, the live
    score included).
  - Then the extras: clock, half, state time, half length, last goal team, both selected
    players, both shot charges, shots, saves, the newest goal-log entry, flags (paused / replay /
    slow-mo) and replay progress.
  - Then the events since the last snapshot: up to 24 × (type, a, x, y, last-touch).
  - That is 106 floats (424 bytes) with no events and 226 at most. The host sends a
    preallocated subarray of the used length, so there is no per-frame allocation.
  - If more than 24 events pile up, a GOAL / HALF / FULL / WHISTLE takes the last slot rather
    than being dropped.
- **Guest interpolation:** a ring of 32 snapshots, shown **0.1 s** behind the newest.
  - The guest's clock follows the host's time, corrected by 5% of the error each frame; more
    than 0.5 s off and it jumps.
  - Positions are lerped between the two snapshots around the shown time; a move too big for
    one snapshot (kick-off, a reset) snaps.
  - Events fire once each as the shown time passes them: sounds, the commentary ticker, goal
    toasts.
- **Guest input:** a Float32Array(8): kind, stick x/y, held buttons and four press counters
  (pass, shoot, sprint, skill).
  - It is sent when something changes, and at least every 6 ticks (100 ms).
  - The host latches a press whenever a counter moves, so a tap between host ticks is never
    lost and a repeated message never presses twice.
- **Replays:** the host's goal replay plays on both. The guest gets the replay view's frames
  as snapshots with `F_REPLAY`, and draws the replay HUD from the progress field. A key on the
  guest does not skip the host's replay.
- **Touch:** touch is player 1's device on either machine. The guest is team 1, but its own
  touch drives its input, and the lobby screens register tap regions like 5.1's. The JOIN code
  uses the hidden text field.
- **Records:** online matches never reach `recordFinished`: no records, no achievements, no
  career or cup effects. The README says so.
- **README:** the Limits section lost the stale "keyboard and gamepad only" line, and "No
  online play" was replaced by the same-Wi-Fi limit.
- **Tests:** test:online (two pages, server on 127.0.0.1:8157) and test:ws (framing).
  test:online's no-server check serves the game from `python3 -m http.server` on 127.0.0.1:8158.
  - test:online's host allocation check warms the JIT like the main suite (five full matches,
    both sides mashed) before measuring.
  - Message handlers (the socket's `onmessage`, the input `take`) are counted per message, not
    per frame. The host's send path is counted per frame.
