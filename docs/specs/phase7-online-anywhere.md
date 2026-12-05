# Phase 7.1: online play from the website, with nothing to run (build spec)

Read `ROADMAP.md` first: its "Working rules" apply. Online play is Phase 5.2 (docs/specs/phase5-reach.md) plus 6.9 (docs/specs/phase6-9-online.md): the host's computer runs the match, the guest sends its input and draws the host's snapshots, and `npm run server` (server/server.mjs) serves the game and relays messages on `/ws`.

The spec fixes the decisions. The builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## The user's request
"I don't want both people to have to run npm run server; just have it work automatically." Asked where and how, the user chose:
- **Where:** players in different homes AND on the same Wi-Fi.
- **How:** a free cloud relay on Cloudflare, set up once.

Today the live site (GitHub Pages, static files) has no relay, so EXTRAS → ONLINE says to start the game with `npm run server`.

## What stays the same
- **Only src/online/net.js talks to the relay.** The lobby (src/online/ui.js), the snapshots and input (snap.js), the protocol check (`PROTOCOL` 2, the `hi` message), co-op, shoot-outs and fouls online all sit on top of `net` and keep working unchanged.
- **The game-to-game protocol does not change** (`PROTOCOL` stays 2).
- **No sim change:** fingerprint 73/73, `sim_matches` equal to the reference except the us/tick line.
- **The LAN server stays,** for same-Wi-Fi play with no internet.

## 1. The cloud relay: new folder `relay/`
- **A Cloudflare Worker plus one Durable Object per room.**
  - Use the WebSocket Hibernation API. The Workers Free plan allows only SQLite-backed Durable Objects.
  - **Read the current Cloudflare docs** (developers.cloudflare.com: Durable Objects, "Use WebSockets", the Hibernation API, wrangler configuration) for the exact API, and say which pages you followed.
- **Files:**
  - `relay/worker.js`: the Worker and the `Room` class, or a pure `relay/room.js` it imports. Keep the logic importable under Node for the tests: no top-level `cloudflare:*` import in the file the Node test loads, or isolate it.
  - `relay/wrangler.jsonc`:
    - name `floodlight-fives-relay`;
    - main `worker.js`;
    - a current `compatibility_date`;
    - the binding `ROOM` → class `Room`;
    - the migration `{ "tag": "v1", "new_sqlite_classes": ["Room"] }`.
  - `relay/package.json`: private; `wrangler` (4.x) as its only devDependency; scripts `dev` (`wrangler dev --ip 127.0.0.1 --port 8787`) and `deploy`.
  - Add `relay/node_modules/`, `relay/.wrangler/` and `.wrangler/` to .gitignore.
  - The game's own package.json gains no dependency. `relay/` is not part of the cached app: sw.js does not precache it, like `server/`.
- **The client's side of the protocol is server.mjs's, exactly:**
  - **Connect** to `wss://<relay>/ws?host` or `wss://<relay>/ws?join=ABCD`. The role is in the URL, because the Worker must pick the room before the socket opens.
  - **Host:** `{t:'room', code, urls: []}` as soon as the socket opens.
  - **Guest:** `{t:'joined'}`, and the host gets `{t:'guest'}`. Or `{t:'nojoin', why: 'NO ROOM' | 'FULL'}`, then the socket closes.
  - **Once paired:** every text and binary message passes to the other side unchanged.
  - **Either side leaves or drops:** the other gets `{t:'left'}`, and the room closes (both sockets closed, the object free).
- **The Worker's fetch:**
  - `GET /ws?host`:
    - make up a code from server.mjs's `CODE_LETTERS` (4 letters);
    - forward the upgrade to `env.ROOM.idFromName(code)`;
    - if the room answers 409 (it already has a host), try a new code, up to 8 times;
    - then accept a socket itself, send `{t:'nojoin', why:'BUSY'}` and close it.
  - `GET /ws?join=CODE`: validate the code (4 letters from the set; otherwise NO ROOM), then forward it.
  - Anything else: 404. `/ws` without `Upgrade: websocket`: 426.
  - Pass the code to the room in a header, or keep it in the socket attachment, so it survives hibernation.
- **The `Room`:**
  - `ctx.acceptWebSocket(server, ['host'])` or `['guest']`; `webSocketMessage`, `webSocketClose` and `webSocketError`; `ctx.getWebSockets(tag)` to find the other side after hibernation.
  - **Join with no host:** accept, send `nojoin` NO ROOM, close. **Join with a guest already there:** FULL.
  - **Keep-alive:** `ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'))`. A ping is answered without waking the object and is never forwarded.
- **Guards:**
  - **Origin allowlist** (checked in the Worker before anything else; others get 403):
    - `https://lazerx2reem.github.io`;
    - `http://localhost:<any port>` and `http://127.0.0.1:<any port>`.
    - Non-browser clients can fake an Origin; this only stops other websites borrowing the relay.
  - Drop messages over 256 KB, and binary sent before pairing.
  - **Lobby alarm:** a room that only has a host closes after 30 minutes (`ctx.storage.setAlarm`).
  - No logging of players or messages (as server.mjs: nothing about the players is logged or stored).
- **Cost:** stay within the free plan. Use hibernation, keep the pings sparse (see 2), and write no per-message storage.

## 2. The game connects with no setup: src/online/net.js
- **`export const RELAY_URL = ''`**, filled in after the deploy (a later step, not yours).
- **Which relay, tried in this order:**
  1. **Same-origin `/ws`**, only if the page is http(s) and its host does not end in `.github.io`. That is the LAN server, or a local page.
  2. **The cloud:** `window.__pfRelay` if it is a string (tests: never the real relay in a test), else `RELAY_URL`.
  - If a socket closes before it ever opened, try the next URL.
  - With none left: `net.status = 'noserver'` (it now means "no relay reachable").
  - `net.viaCloud` is true when connected through the cloud entry.
- **Both relays use the query form** (`?host` / `?join=CODE`).
  - server/server.mjs must accept it: the query form pairs on upgrade, exactly as the first message does today.
  - server.mjs keeps the in-band `{t:'host'}` / `{t:'join'}` form, for older cached copies of the game.
  - net.js sends no in-band role message any more.
- **Keep-alive and ping:**
  - The client sends exactly `{"t":"ping"}` right after opening, then every 5 s while not paired or in the lobby, and every 20 s during a match. It is sent from the message/timer path, nothing per frame.
  - server.mjs answers `{"t":"pong"}` and never forwards a ping, paired or not.
  - net.js handles `pong` before anything else from the peer, so it can never count as the peer's first message (the `hi` check).
  - `net.rtt` is the latest round trip in ms (-1 until known).
  - No allocation per frame; per message is fine (as today).
- **Leaving** stops the ping timer. Every existing net behaviour stays: the version check, `peerLeft`, refused, closed.

## 3. Lag, screens, docs
- **Guest delay** (src/online/snap.js): `DELAY` (0.1 s) stays the LAN default.
  - Add `DELAY_CLOUD = 0.15` and a per-session field on the guest snaps (`gs.delay`), set when the guest's match starts (`net.viaCloud ? DELAY_CLOUD : DELAY`).
  - `advance` uses the field. Nothing is allocated per frame.
- **Host lobby** (src/online/screens.js `drawHost`):
  - On the LAN server: as today ("ON THE SAME WI-FI, YOUR FRIEND OPENS" + the printed URLs).
  - Through the cloud (`urls` empty, `viaCloud`): "YOUR FRIEND OPENS", then the game's address from `location` (host + path, upper case, trailing `/` and `index.html` dropped, e.g. `LAZERX2REEM.GITHUB.IO/PIXEL-FOOTBALL`; never hard-coded), then the JOIN lines as today.
- **Join screen:** drop "BOTH OF YOU ON THE SAME WI-FI". Through the cloud, the friend can be anywhere.
- **Ping:** the host's lobby, the guest's wait screen and the mode / match-up screens show `PING 48 MS` (`net.rtt`, when known) in a quiet colour where it fits.
- **`noserver` screen** (`NO_SERVER` lines): "CAN'T REACH THE GAME SERVER", "CHECK YOUR INTERNET CONNECTION", and a third line that fits.
  - While `RELAY_URL` is empty on a non-LAN page, keep today's `npm run server` advice.
  - On the LAN server page (same-origin tried and the cloud unreachable), mention both.
- **"CONNECTION LOST / IS THE SERVER STILL RUNNING?"** Through the cloud, the second line becomes something like "CHECK YOUR INTERNET CONNECTION".
- **Every screen:** palette-exact, the 6x8 font, 320x180, frame_check clean, touch rows working as today.
- **README:**
  - The Online section: it works from the website (host, tell your friend the code; different homes or the same Wi-Fi).
  - `npm run server` becomes the optional offline-LAN way.
  - A `relay/` section: what it is, local `npm run dev` in relay/, deploy (the account owner runs `npx wrangler login` once, then `npm run deploy`), and the free-plan limits (about 10 hours of matches a day in total; past that, connections fail until 00:00 UTC and the game says it can't reach the server).
  - Update the Limits line about online needing `npm run server`.
- **sw.js:** precache nothing new; do not change VERSION.

## 4. Tests
- **New `npm run test:relay`** (`tools/relay_test.mjs`, Node, no network).
  - Load the Worker fetch and `Room` with a fake `env.ROOM` namespace, fake `ctx` (acceptWebSocket, getWebSockets, setWebSocketAutoResponse, storage alarm) and a fake WebSocketPair / WebSocket.
  - Check:
    - the host gets a 4-letter code from the set;
    - the guest joins and both get their messages;
    - FULL; NO ROOM (unknown code, and a malformed code);
    - text and binary relayed both ways, byte for byte;
    - binary before pairing dropped;
    - ping answered and not forwarded (through the auto-response pair);
    - either side leaving sends `left` and closes the room;
    - a bad Origin gets 403;
    - 426 without Upgrade; 404 elsewhere;
    - an oversize message dropped;
    - a taken code retried, and BUSY after 8;
    - the lobby alarm closes a host-only room;
    - after a simulated hibernation (a fresh `Room` over the same sockets) the pair still relays.
- **`--live <ws url>`:** the same pairing / relay / ping / leave flow against a running relay (Node 22's WebSocket, sending `Origin: https://lazerx2reem.github.io`; if Node's WebSocket cannot set headers, use the repo's own client code or a minimal one).
  - Run it against `npm run dev` in relay/ (wrangler dev on 127.0.0.1:8787) and report.
  - Set `WRANGLER_SEND_METRICS=false`.
  - **Never run `wrangler login` or `wrangler deploy`.**
- **test:online** (tools/online_test.mjs; ports 8157 and 8158 only):
  - **Every page gets `__pfRelay`** (addInitScript), so no test ever reaches the real relay, even after `RELAY_URL` is filled in. Default: a closed 127.0.0.1 port.
  - **New flow, "static site + separate relay":** both pages served by python (8158), `__pfRelay` = `ws://127.0.0.1:8157/ws` (the test's server, query form).
    - Check: the host's code, the guest joins, the version check passes, a PING shows, VERSUS through to a short match with snapshots and input flowing, the guest's `gs.delay` is 0.15, leaving gives the other OPPONENT LEFT.
    - Screenshots: the cloud host lobby with its address line, the join screen, a ping.
  - **No relay reachable:** python page, `__pfRelay` a closed port → the new CAN'T REACH screen (screenshot).
  - **The LAN server pages:** same-origin still preferred; `viaCloud` false; delay 0.1.
  - Every existing check passes, rewritten where the text changed.
- **Other suites:**
  - **test:ws and test:snap pass;** test:snap checks `gs.delay` drives `advance`.
  - **server.mjs:** the query form, the in-band form still works, and ping→pong never forwarded. In test:online or test:ws, wherever it fits.
  - **package.json:** `test:relay`. README test list.
- **Run only the suites your change touches,** and report every result:
  - test:relay (plus the live run);
  - test:online; test:ws; test:snap;
  - npm test;
  - test:pwa (sw.js / caching);
  - the fingerprint.
  - The coordinator runs everything else.

## How to work
- Work only in `.worktrees/relay` (branch `phase7-relay`). Do not commit, do not push, do not touch the main checkout.
- **Browser suites** run through the shared lock script (its path is in your task). Node suites need no lock.
- **Never** use ports 3000, 8080 or 8090; never bind anything beyond 127.0.0.1.
- **`npm install` inside `relay/`** (wrangler into relay/node_modules) is allowed. Nothing outside the project: no global installs, no `wrangler login`, no deploy, no Cloudflare account actions.
- The repo is public: no local machine paths or personal details in tracked files.
- The machine is slow. Known flaky checks: "title: 60 fps" and the per-frame allocation checks; re-run once before investigating.
- **Report:**
  - what you built and the decisions;
  - the Cloudflare doc pages you followed;
  - every suite's result, and the live wrangler-dev run;
  - the screenshots to look at.

## Decisions taken
- **Relay files.** `relay/room.js` holds all the logic: `createRelay(rt)` returns the Worker's `fetch` and the `Room` class, with the runtime's `WebSocketPair`, `WebSocketRequestResponsePair`, `Request`, `Response` and `Headers` passed in. `relay/worker.js` passes the Workers globals and declares `export class Room extends relay.Room {}`. Nothing imports `cloudflare:*`: `Room` is a plain class (the classic `(ctx, env)` Durable Object), which receives the hibernation handlers and `alarm()`. The Node test loads `room.js` with fakes; wrangler dev runs `worker.js` (checked live).
- **Worker → room.** A new `Request` (the same URL and headers) carries `X-Relay-Role` (`host` / `guest`) and `X-Relay-Code`. Only the Worker can reach a Durable Object, so clients cannot set these. Each socket's attachment also holds `{ code }`.
- **Guard order.** Origin first (403; a missing Origin is refused too), then the path (404), the Upgrade header (426, with `Upgrade: websocket`), the method (405 if not GET), and finally the role (`/ws` with neither `host` nor `join` is 404). Allowed Origins: exactly `https://lazerx2reem.github.io`, plus `http://localhost` and `http://127.0.0.1` with or without a port.
- **Codes.** Room codes come from `crypto.getRandomValues`, with no modulo bias. The join code is upper-cased first, as server.mjs does. A malformed code gets NO ROOM from the Worker itself, so no room object is touched.
- **The room.**
  - A room takes a host only when it has no sockets at all. A room that is still closing also answers 409, so a new host never lands in a room being torn down.
  - Refused sockets (NO ROOM, FULL, BUSY) get a plain `accept()`, never `acceptWebSocket`, so they never appear in `getWebSockets`.
  - Before the pair is complete, everything is dropped, text included. The role is in the URL, so nothing needs saying in-band.
  - The 256 KB limit counts UTF-8 bytes for text.
  - A `{"t":"ping"}` that reaches `webSocketMessage` (no auto-response) is answered there and still never passed on.
  - Closing: the departing socket's close is echoed (ignored when the runtime has already replied). Every other open socket gets `{t:'left'}` and is closed with 1000, and the alarm is deleted.
- **The lobby alarm.** Set when the host arrives; deleted when the guest joins and when the room closes. That is one write each, the room's only storage. When it fires, a room with only a host is closed with 1000 and no message (the host sees CONNECTION LOST). A late alarm on a paired room does nothing.
- **wrangler.jsonc.**
  - `compatibility_date` is `2026-12-01`, the newest the installed workerd (1.20261201) supports. This turns on `web_socket_auto_reply_to_close`.
  - `observability.enabled: false`: no Workers Logs, so no request URLs or codes are kept.
  - It uses `migrations`, as this spec fixes, rather than the newer `exports` field.
  - relay/package.json pins `wrangler ^4.171.0`. `relay/package-lock.json` is kept for repeatable installs.
- **server.mjs.**
  - The query form pairs on upgrade (`Conn.fixed`). On a query-form socket, a refusal closes it after the `nojoin`, as the cloud does. The in-band form is unchanged: after a refusal it stays open, to try another code.
  - The ping is matched as the exact text `{"t":"ping"}` (as the cloud's auto-response matches it), in any state, answered `{"t":"pong"}` and never passed on.
  - New: `--allow-origin a,b` / `startServer({ origins })` (and `checkHandshake(req, allow)`) accept sockets from pages served elsewhere. The default is unchanged (same host only). Only test:online uses it. The banner names the extra Origins when any are set.
- **net.js.**
  - `relayList(loc, cloud)`: the page's own `/ws` unless the hostname ends in `.github.io`, then the cloud. `__pfRelay = ''` means no cloud at all. Only a close before the socket ever opened moves on to the next relay.
  - When every relay fails: `status 'noserver'`, with `net.triedLan` / `net.triedCloud` for the screen.
  - `viaCloud` keeps its value after `leave()` until the next connection. The OPPONENT LEFT / CONNECTION LOST screens read it.
  - The exact pong text is handled first; `{t:'pong'}` in any other spelling is swallowed too.
  - `net.rtt` is the latest round trip, rounded to the millisecond.
  - `net.inMatch` is set by main.js (`onlineCommon`) and cleared by `leave()`.
  - The ping is one `setTimeout` chain per connection, with the delay chosen at each ping. So the switch to 20 s happens at the next lobby ping.
  - New helpers, also exported for the tests: `serverUrl`, `cloudUrl`, `relayList`, `roleUrl`, `pageAddress`.
- **Screens.**
  - **Host lobby.** The cloud layout is chosen by `net.viaCloud` alone. The test's server, standing in as the cloud, still sends `urls`. The address is drawn with `labelFit` (cut if it is longer than the line); `'(THIS GAME'S ADDRESS)'` if there is no `location`.
  - **PING n MS.** Drawn in the header strip in STEEL, right-aligned just left of the header's own right-hand text. Shown on the host's lobby (with a code), both roles' wait screens, the mode screen and the match-up. Left out where it does not fit (touch layout with a long title).
  - **No relay reachable**, three variants:
    - no cloud set: today's `npm run server` lines;
    - only the cloud tried (GitHub Pages): CAN'T REACH THE GAME SERVER / CHECK YOUR INTERNET CONNECTION / IF IT STILL FAILS, THE SERVER MAY BE BUSY - TRY LATER;
    - the page's own `/ws` and the cloud both failed: CAN'T REACH THE GAME SERVER / CHECK YOUR INTERNET CONNECTION / OR, ON THE SAME WI-FI, START THE GAME WITH NPM RUN SERVER / AND OPEN THE ADDRESS IT PRINTS.
    - The box is sized to its lines (66 px for four, as before; 58 for three).
  - **Connection lost** through the cloud: the host's second line becomes CHECK YOUR INTERNET CONNECTION (a cloud refusal has no second line), and so does OPPONENT LEFT's "lost" line.
  - **The ONLINE menu** (not in this spec): with a cloud relay set it says TWO PLAYERS, TWO SCREENS / IN DIFFERENT HOMES OR ON THE SAME WI-FI: / EACH OPENS THE GAME, ONE HOSTS, ONE JOINS; with none, today's Wi-Fi + `npm run server` text. The old text would contradict the feature once `RELAY_URL` is set.
- **Tests.**
  - net.js's connection checks live in test:snap, which already tests net.js with a fake WebSocket: the order, fallback, query form, ping cadence, pong before `hi`, the round trip, and leaving.
  - test:online:
    - The pages' default `__pfRelay` is `ws://127.0.0.1:8156/ws`; the test first checks nothing listens on 8156.
    - The server is started with `--allow-origin` for python's origin and the GitHub Pages origin.
    - Extra: a page at `https://lazerx2reem.github.io/pixel-football/`, answered from this folder by a Playwright route (any other non-local request is aborted). It checks the no-own-`/ws` branch, the real address line, and the cloud-only CAN'T REACH screen. Its context gets Playwright's `local-network-access` permission: Chromium blocks a public site's page from opening `ws://127.0.0.1` (`ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS`). That matters only for the test, since the real relay is on the internet.
  - The `--live` run uses Node 22's WebSocket with undici's `headers` option for the Origin. Its close checks look for the relay's close frame (readyState CLOSING or CLOSED). wrangler dev's local proxy keeps the TCP connection about 10 s after the closing handshake, so Node's close event comes late there (it does arrive, with 1000). The game acts on `{t:'left'}` at once.
- **sw.js** is untouched: `relay/` is outside the precache walk (`src/**`), and the game has no new files.
