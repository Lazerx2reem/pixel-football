# Floodlight Fives

Five-a-side arcade football under the floodlights. Pixel art at 320×180, raw WebGL2, no
build step and no runtime dependencies. Two 90-second halves, one player against the CPU
or two players on one keyboard.

## Play

```sh
python3 -m http.server 8080
# then open http://localhost:8080
```

Any static file server works. Opening `index.html` straight from disk does not, because
browsers block ES modules on `file://`.

## Controls

| | Player 1 | Player 2 (2-player mode) | Gamepad |
|---|---|---|---|
| Move | `W` `A` `S` `D` (arrows too in 1-player) | Arrow keys | Left stick or d-pad |
| Pass / switch player | `Space` or `C` | `,` | A |
| Shoot (hold to charge) | `J` or `V` | `.` | X or B |
| Sprint / slide tackle | `K` or `B` | `/` or right `Shift` | Y, bumpers or right trigger |

- With the ball, **pass** plays it to the team-mate you are pointing at. Without it, the
  same button switches you to the player nearest the ball.
- **Auto-switch** (on by default, **SETTINGS → AUTO-SWITCH**): when your side loses the
  ball, when the CPU passes, or when a loose ball is clearly nearer a team-mate, control
  moves to the best-placed outfield player. It never picks the keeper, never takes over
  while you are sliding, and waits 0.35 s after any switch, yours included. Not in a
  career Pro match, where you are always your one player.
- **Shoot**: the longer you hold, the harder and higher the shot. Shots charged past about
  a third start wide and curl in toward the goal.
- **Sprint / tackle**: hold to sprint. Press it close to a ball you do not have to slide
  in. Miss and you are on the floor for half a second.
- With two players and one gamepad, the pad belongs to player 2.

| Key | |
|---|---|
| `Enter` | confirm, rematch |
| `←` `→` | result screen: the result and the match stats |
| `Esc` or `P` | pause; back to the title from the result screen |
| `Q` | quit to the title (while paused) |
| `M` | sound on/off |
| `T` | scanlines and vignette on/off |
| `F` | fullscreen |
| `` ` `` | frame-time overlay |

Sound starts on your first key press (browsers do not allow it sooner).

## Rules

Kick-off, goals, a short celebration, half-time with a change of ends, full time, result
screen, rematch. The pitch is boarded like an indoor five-a-side court: the ball bounces
off the boards and the posts. If it clears them, play restarts with a simple reset: the
other team gets the ball at the touchline or in the corner, or the keeper restarts.
Five difficulty levels on the title screen, saved between visits: ROOKIE, EASY, NORMAL
(the default), HARD and EXPERT. They are evenly spaced; EXPERT is about as hard as the old
HARD, and NORMAL sits between the old EASY and NORMAL. Higher levels react and decide
faster, shoot and pass more accurately, run a little faster, keep better, and press and
tackle harder; lower ones win the ball back less. In club matches your AI team-mates help
defend: the nearest one covers the goal side and steps in to press or slide when the
carrier comes his way and you are not already on him (more help on the lower levels).
The career keeps its own three levels.

## Match stats

At full time, `←` / `→` on the result screen turn to a second page, **MATCH STATS**: both
clubs' possession (the two add up to 100%), shots, shots on target, saves, passes
completed out of attempted with the percentage, tackles and interceptions, then the
**player of the match** with his club and rating. The rating is the same one career
reports give (out of 10). Every mode with a result screen has the page: 1 and 2 players,
club matches and career. `Enter` and `Esc` do what they always do on either page.
**SETTINGS → STATS PAGE: OFF** removes the page.

Shots on target are goals scored (own goals aside) plus the other keeper's saves from a shot.

## Commentary

A one-line ticker at the bottom of the screen calls the match for about two and a half
seconds at a time: the kick-off, goals (scorer or own goal), saves, shots off the post or
the bar, sliding tackles that win the ball, half-time and full-time with the score, and the
start of the second half. Lines use the players' names. It stays out of the way of the
scorer's name, the off-screen ball arrow and the pause menu, is hidden on the result
screen, and never runs on the title screen's attract match. **SETTINGS → COMMENTARY: OFF**
turns it off.

## Records and achievements

Every match that reaches full time goes into the records, once: a match quit from the pause
menu before full time does not count; a career match simulated to full time from the pause
menu does. **EXTRAS → RECORDS** shows:

- played, won, drawn and lost, goals for and against, and win % for **1 PLAYER** and
  **CAREER** (your side against the CPU); for **2 PLAYERS**, player 1 wins, player 2 wins,
  draws and goals;
- the biggest win, the most goals in one match, the winning run against the CPU (now and
  best), clean sheets and goals scored;
- the top ten scorers of all time for the human sides (both sides in 2 players).

**EXTRAS → ACHIEVEMENTS** lists 16 achievements, unlocked ones lit, locked ones dimmed with
what they ask: FIRST WIN, HAT-TRICK, CLEAN SHEET, THRASHING (win by 5), GIANT KILLER
(beat a club with 2+ more stars), COMEBACK (win from 2 down), HARD WIN (on HARD or
EXPERT, or a career on HARD), TEN WINS,
FIFTY GOALS, PLAYMAKER (3 assists), DERBY DAY (a 2-player match), MIRROR MATCH (a club
against itself), TOP OF THE CLUB (win with a 5-star club), CAREER DEBUT, LEAGUE CHAMPIONS
and CUP WINNERS (a career season won). Wins count against the CPU only. A new one shows as
**ACHIEVEMENT!** under the result panel.

Records are kept in the browser (localStorage, `floodlight-fives.records.v1`). They only read
the career's results; the career save is never touched.

## Settings

**EXTRAS → SETTINGS**: `↑` `↓` choose, `←` `→` or `Enter` change, saved at once
(`floodlight-fives.settings.v1`). If the browser blocks storage the change still applies
until the page is closed, and the screen says COULD NOT SAVE (STORAGE BLOCKED).

| Setting | | Default |
|---|---|---|
| COMMENTARY | the match ticker | ON |
| STATS PAGE | the result screen's second page (AUTO) or not (OFF) | AUTO |
| AUTO-SWITCH | switch to the player nearest the ball (see Controls) | ON |

The title screen's DIFFICULTY is kept in the same entry.

A damaged records or settings entry loads as the defaults.

## Install as an app

The game can be installed and then plays offline, fullscreen and in landscape.

- **Chrome / Edge (desktop):** open the game, then the install icon at the right of the
  address bar (or the menu → *Cast, save and share* → *Install page as app*).
- **Android (Chrome):** menu → *Add to Home screen* / *Install app*.
- **iPhone / iPad (Safari):** Share → *Add to Home Screen*.

It needs the game served over `http://localhost` or `https://` (GitHub Pages works);
opening `index.html` from disk (`file://`) cannot install or play offline. A service worker
(`sw.js`) keeps every file of the game in a versioned cache and serves from it first. When a
new version is deployed, bump `VERSION` in `sw.js`: the new worker caches the files again and
deletes the old cache. The worker is not registered with `?debug` or `?nosw` (unless
`?sw=1`); `?nosw` also removes one registered earlier, which clears a stale cache during
development.

## Clubs (1 player and 2 players)

**1 PLAYER** and **2 PLAYERS** are played with club teams: 16 made-up clubs in two
leagues of eight, the County League (the eight career clubs) and the Coast League, rated
from 1 to 5 stars. Each club has its own kits and a fixed squad of eight.

- **1 PLAYER**: pick your team, then the opponent. **2 PLAYERS**: player 1 picks, then
  player 2. `←` `→` switch league, `↑` `↓` choose, `Enter` picks, `Esc` goes back a step.
  Picking the same club twice is allowed: the away side wears its second kit.
- **Match-up**: both line-ups as they will play, with strength and tactic (and the
  difficulty from the title screen in 1-player). `Enter` kicks off. `←` opens the squad
  of your team (player 1's), `→` player 2's in 2-player mode.
- **Rematch** on the result screen keeps the clubs and the sides.

**EXTRAS** on the title screen opens RECORDS, ACHIEVEMENTS and SETTINGS (see above).

**TEAMS** on the title screen opens the same picker; `Enter` on a club opens its squad:

- The five (in slot order) and the bench. `Enter` marks a player, `Enter` on another
  swaps them. Putting an outfielder in goal (or a keeper outfield) asks first.
- **TACTIC** (`←` `→`: defensive, balanced, attacking), **AUTO-PICK BEST FIVE**,
  **RENAME TEAM** (up to 16 characters: letters, digits, space, `-`, `&`, `.`),
  **TEAM CODE** (the three letters on the scoreboard, unique), **RENAME PLAYER** (then
  `Enter` on a player; surnames up to 9 letters) and **RESET TEAM** (back to the club's
  defaults).
- Every change is saved in the browser (localStorage) at once and used in the pickers,
  the match-up, the scoreboard and the goal scorer's name. Attributes, kits and transfers
  between clubs cannot be edited. Career mode has its own clubs and is not affected.

## Career mode

Pick **CAREER** on the title screen. One career is saved in the browser (localStorage),
automatically after every change; CONTINUE picks it up, NEW CAREER replaces it.

- **Manager.** Take charge of one of eight clubs. Pick the five and a tactic (defensive,
  balanced, attacking), buy and sell in two transfer windows a season, and meet the board's
  objective. Play each match yourself, controlling the whole side as in 1-player, or
  quick-sim it. Better clubs may offer you their job at the end of a season.
- **Pro.** Create a 17-year-old forward or defender at a small club and control only him.
  The pass button calls for the ball when a team-mate has it or a pass is on its way to
  one. Match ratings earn XP, and XP buys skill points for pace, shooting, passing and
  defending. He also grows with good form. Meet the season target (goals for a forward,
  average rating for a defender) for bonus points. Good seasons bring offers from
  stronger clubs.
- **The world.** Eight original clubs from 1 to 5 stars: Brackwater Utd, Castlemere City,
  Fenwick Athletic, Hollowmead Town, Marshby Rovers, Starling Vale, Oakhurst Rangers and
  Dunmore FC. Each season has a 14-round league (home and away) and an 8-club knockout
  cup (quarter-final, semi-final, final; a draw goes to a simulated shoot-out). Every
  other fixture is played by the real match engine, headless. Players age, develop,
  decline and retire. The academy replaces retirees, and the free-agent pool is
  topped up.
- **Fitness.** Starters tire, and the bench recovers. With **AUTO-ROTATE** on (the
  default) a starter below 70 fitness rests when a fitter bench player would do the
  job. Switch it off on the squad screen to pick every five yourself.
- **Five seasons.** The career ends after season 5 with a summary and a legacy grade
  (S, A, B, C, D). The grade weighs finishes against expectations and trophies by how
  small the club was: a title with a 1-star club is worth far more than one with a
  5-star club.
- **Pausing a career match** offers RESUME or SIM TO FULL TIME, which simulates the rest
  from the current score. The result is saved at the final whistle. Closing the tab
  mid-match does the same as SIM TO FULL TIME, so a result cannot be re-rolled.

Menus: arrow keys or WASD to move, `Enter` to choose, `Esc` or `Backspace` to go back. On
the transfer list, `→` opens a player's card and `←` returns to the tabs.

## Deploy to GitHub Pages

1. Push this folder to a GitHub repository (`node_modules/` and `assets/raw/` are ignored).
2. In the repository: **Settings → Pages → Build and deployment → Deploy from a branch**,
   pick `main` and `/ (root)`, save.
3. The game is served at `https://<user>.github.io/<repo>/` after a minute or so.

All paths are relative, so it works from a sub-path. `.nojekyll` tells Pages to serve the
files as they are.

## How it is put together

```
index.html
manifest.webmanifest  installable-app manifest (name, icons, fullscreen, landscape)
sw.js            service worker: every game file in a versioned cache, cache-first
icons/           app icons (192, 512) and the favicon, made by tools/make_icons.mjs
src/
  config.js      every tunable: speeds, ball physics, AI profiles, camera, lighting, audio
  palette.js     the 32-colour palette (the only place colours are defined)
  main.js        boot, fixed-timestep loop, screens
  gl.js          WebGL2 helpers
  renderer.js    sprite batch, framebuffers, post-process and present shaders
  procgen.js     all art, drawn in code as palette indices; atlas layout
  scene.js       camera, draw order, lights
  ui.js          HUD, menus, bitmap text
  input.js       keyboard and gamepad
  audio.js       WebAudio synthesis: kick, whistle, crowd, goal jingle
  stats.js       match stats for the result screen (possession, passes, player of the match)
  commentary.js  the commentary ticker: every line built at kick-off, picked per event
  records.js     records and achievements: what counts, saving with a strict validator
  settings.js    the settings and their saving
  sim/           the game itself, no DOM or GL (runs under Node for the balance test)
    match.js     rules, players, ball physics
    ai.js        formations, steering, pass/shoot/tackle scoring, keepers
    defs.js      shared constants and helpers
    rng.js       seeded random numbers
  career/        career mode; everything but ui/screens is pure logic and runs under Node
    data.js      clubs, kits, names, calendar labels, economy constants
    model.js     ratings, overall, player values, attributes -> engine numbers, development
    schedule.js  league and cup fixtures, table, shoot-outs
    flow.js      every career action: new career, line-up, transfers, rounds, season end
    save.js      localStorage save with a strict validator
    ui.js        career screens' input and navigation
    screens.js   career screens' drawing
  teams/         club teams for 1 player / 2 players
    data.js      the 16 clubs, two leagues, kits and fixed squads
    teams.js     the user's edits (names, codes, line-ups, tactics), saving, match setup
    ui.js        team screens' input and navigation
    screens.js   team screens' drawing
  extras/        EXTRAS: records, achievements and settings screens
    ui.js        input and navigation
    screens.js   drawing
assets/
  atlas.json     art override: where the generated players sit in atlas.png
  atlas.png      the generated players, eight kits
  ASSETS.md      asset log
tools/
  playtest.mjs         headless browser acceptance test
  sim_matches.mjs      difficulty and balance test
  sim_fingerprint.mjs  bit-exact regression of 1-player, 2-player and demo matches
  difficulty_calibrate.mjs  plays the 5 club-match levels against the old 3 and checks the bands
  engine_test.mjs      engine checks: career hooks (player lock, stats, profiles), auto-switch
  career_test.mjs      career logic: rules, economy, saves, whole 5-season careers
  career_calibrate.mjs plays thousands of matches and checks the career model's bands
  playtest_career.mjs  headless browser run through every career screen
  gen_teams.mjs        made the club squads in src/teams/data.js (run once, fixed seed)
  teams_test.mjs       club teams logic: data rules, kits, edits, saves, match setup
  playtest_teams.mjs   headless browser run through the team screens and club matches
  records_test.mjs     records, achievements and settings logic, decoder fuzz
  playtest_extras.mjs  headless browser run: EXTRAS screens, stats page, commentary, records
  playtest_pwa.mjs     manifest, icons, service worker, offline start, precache list
  make_icons.mjs       renders icons/ from the code-drawn art (Playwright)
  build_atlas.py       raw images -> palette-snapped atlas
  atlas_manifest.json  which raw images make which sprites, and the kit recolours
```

**Rendering.** The world is drawn into a 320×180 framebuffer by one instanced sprite
batch (one atlas, y-sorted). A post pass applies the lighting (ambient plus soft radial
lights for the floodlight pools, the lamps and the ball), then snaps every pixel to the
palette with an ordered Bayer dither that is anchored to world pixels, so the pattern does
not crawl when the camera scrolls. The HUD is drawn on top in palette colours. The result
is scaled to the window by the largest whole number that fits, with nearest filtering and
letterboxing. The camera only ever sits on whole pixels.

The menu screens (career, teams, EXTRAS) use a larger 400×225 view with the same pixel font,
so they show at 80% of the match's size and have room for wider columns. They are drawn
unlit in palette colours, and have their own whole-number scale and letterbox. The title,
matches and in-match panels stay at 320×180. The CRT effect (T) works in both views.

**Simulation.** 60 Hz fixed timestep, separate from rendering, with interpolation between
ticks. The CPU plays through the same command struct a human does, and sees the ball
through a reaction delay that depends on difficulty; it has no other information.

**Tuning.** Change numbers in `src/config.js`, then run the balance test.

## Development

The tools need Node 18+ and, for the browser test, Playwright:

```sh
npm install
npx playwright install chromium

npm run sim     # node tools/sim_matches.mjs: 40 matches per difficulty against scripted players
npm test        # node tools/playtest.mjs: full run in headless Chromium, about 5 minutes

node tools/sim_fingerprint.mjs   # non-career matches still bit-identical (40 cases)
npm run test:engine              # engine career hooks and auto-switch, about 15 seconds
npm run test:career              # career logic, about 2 minutes
npm run calibrate                # career model bands, about 30 seconds on 10 cores
npm run calibrate:difficulty     # the 5 difficulty levels' bands, about 30 seconds on 10 cores
npm run test:career-ui           # every career screen in headless Chromium, a few minutes
npm run test:teams               # club teams logic
npm run test:teams-ui            # the team screens and club matches in headless Chromium
npm run test:records             # records, achievements and settings logic, under a second
npm run test:extras              # EXTRAS, stats page, commentary, records in headless Chromium
npm run test:pwa                 # installable app: manifest, icons, service worker, offline
npm run icons                    # re-render icons/ (only when the art changes)
```

Each browser suite serves the folder on its own port (8137 `test`, 8139 `test:career-ui`,
8145 `test:teams-ui`, 8147 `test:pwa`, 8148 `icons`, 8149 `test:extras`) and stops the
server when it is done. Screenshots of the new suites go to `.playtest/extras/` and
`.playtest/pwa/`.

`sim_fingerprint.mjs --write` records a new baseline. Only do that when a change to
1-player, 2-player or demo play is intended.

`npm test` serves the folder itself and checks boot, integer scaling at seven window
sizes (in both views), that every frame has its screen's view size, palette-exact output, camera shimmer, frame time, the whole
title → team picks → match-up → match → result → rematch loop, both player modes,
allocations in the game loop (measured in a club match, commentary on), the no-WebGL2
message, console errors and failed requests. Screenshots go to `.playtest/` (the team screens' to
`.playtest/teams/`).

On allocations: the game code creates no objects, arrays, strings or closures per frame,
and the test confirms that once the browser has optimised the loop (under 10 bytes per
frame measured). Before that, and for a while after a rarely used code path first runs,
the JavaScript engine itself puts fractional numbers on the heap, a few hundred bytes per
frame. That is the engine's doing and no source change removes it; it has not shown up in
frame times.

URL switches: `?debug=1` exposes a test hook on `window.__pf`; `?procedural` ignores
`assets/atlas.json`; `?nosw` skips (and removes) the service worker, `?sw=1` registers it
even with `?debug`.

## Art

The players are generated art: one player made through fal as ten small animation
sheets, reduced to the game palette and recoloured into the eight kits by
`tools/build_atlas.py` (needs Python 3 and Pillow), as laid out in
`tools/atlas_manifest.json`. They ship as `assets/atlas.png` + `assets/atlas.json`.
Everything else is drawn by `src/procgen.js`, which also holds the original code-drawn
players: load the game with `?procedural` to see them. `assets/ASSETS.md` has the models,
prompts, costs and the log of every generation.

## Limits

- Needs WebGL2. Without it the page shows a message instead of the game.
- Keyboard and gamepad only; no touch controls.
- No fouls or offside, and restarts are simple resets, by design.
- No online play.
- Career mode leaves out injuries, cards, contracts, loans, substitutions during a match
  and interactive shoot-outs. One save slot.
