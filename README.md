# Floodlight Fives

Five-a-side arcade football under the floodlights. Pixel art at 320×180, raw WebGL2, no
build step and no runtime dependencies. Two 90-second halves, one player against the CPU,
or two players on one keyboard: against each other, or together on one team against the CPU.

## Play

```sh
python3 -m http.server 8080
# then open http://localhost:8080
```

Any static file server works. Opening `index.html` straight from disk does not, because
browsers block ES modules on `file://`. To play a friend on another computer, use **ONLINE**
on the title screen (see Online).

## Controls

The keyboard keys below are the defaults; **EXTRAS → SETTINGS → CONTROLS** changes them (see
Changing the keys). The gamepad buttons and the touch controls are fixed.

| | 1 player | 2 players (versus or together): player 1 | 2 players: player 2 | Gamepad |
|---|---|---|---|---|
| Move | `W` `A` `S` `D` or the arrow keys | `W` `A` `S` `D` | Arrow keys | Left stick or d-pad |
| Pass / switch player | `Space` or `C` | `Space` or `C` | `,` | A passes, LB switches player |
| Shoot (hold to charge) | `Enter`, `J` or `V` | `J` or `V` | `.` | B |
| Sprint / slide tackle | `Shift` (either), `K` or `B` | left `Shift`, `K` or `B` | `/` or right `Shift` | Right trigger sprints; X slide tackles when defending |
| Skill (see Skill moves) | `L` | `L` | `;` | RB; attacking, X is the chip and Y the through-ball in one button |

"1 player" is every match with one player at the keyboard: 1 PLAYER, career, the SUMMER CUP,
training and online. `Enter` still confirms on the pause, half-time and result panels: a
press made just as a panel appears (a shot at the whistle) does not skip it, and the press
that confirms does not also shoot when play goes on.

- With the ball, **pass** plays it to the team-mate you are pointing at, preferring one
  whose lane is not blocked by an opponent. Your passes are quick (about 170 px/s over a
  short pass, up to 225), and control moves to the receiver: **he runs onto the ball by
  himself** until he has it, wherever your stick is pointing (the marker is already on him).
  Press **pass** again before it arrives to switch to someone else instead. Without the ball,
  **pass** switches you to the player nearest the ball.
- **Defenders jockey**: the CPU player closing you down holds off a few strides on the goal
  side and mirrors your run, then now and then steps in to tackle. Higher levels stand
  closer and step in more often (and more often near their goal, or if you stand still).
- **Auto-switch** (on by default, **SETTINGS → AUTO-SWITCH**): when your side loses the
  ball, when the CPU passes, or when a loose ball is clearly nearer a team-mate, control
  moves to the best-placed outfield player. It never picks the keeper, never takes over
  while you are sliding or while your own pass is on its way, and waits 0.6 s after any
  switch, yours included. Not in a career Pro match, where you are always your one player.
  When it switches you to a loose ball, **your new player keeps running to it by himself**
  until he has it; push the stick away from the ball or press any button to take him over.
- **How your team-mates play** (and the CPU's players, the same way):
  - **A loose ball** is chased by whoever is nearest. Your team-mates leave it to you while
    you are running for it yourself, unless one of them is clearly quicker to it.
  - **With the ball**, the others move up with the carrier: one runs ahead in the far
    channel (into the box once you are near goal), one stays close for a short pass, and one
    defender stays back to cover. A DEFENSIVE tactic keeps him deeper.
  - **Without the ball**, the defenders first pick up any runner who is closer to their goal
    than the ball, staying between him and the goal; the others hold a line goal side of the
    ball.
- **Shoot**: the longer you hold, the harder and higher the shot. Shots charged past about
  a third start wide and curl in toward the goal.
- **Sprint / tackle**: hold to sprint. Press it close to a ball you do not have to slide
  in. Miss and you are on the floor for half a second.
- With two players and one gamepad, the pad belongs to player 2.
- **Together (co-op)**: player 1 and player 2 each control one player of the same team at
  the same time, player 1 under a **white** marker with a small 1, player 2 under a
  **yellow** one with a 2. Your keys are the same as in a 2-player match. A pass from one of
  you moves only your own control to the receiver; pass to the player your partner controls
  and you both keep your players. When a loose ball is won, the team-mate who gets it goes to
  whichever of you is further from the ball. Auto-switch, switching and the skill moves work
  for each of you on your own and never take your partner's player. The camera follows
  whichever of you has the ball, else the point between you. In a shoot-out you take the
  kicks and keep goal in turn: player 1 first, then player 2.
- **On a gamepad** there are two sets of buttons, and the ball picks the one in use. You are
  **attacking** from the moment your side has the ball, and **defending** from the moment the
  other side has it. A ball running loose belongs to whoever touched it last.

  | | Attacking | Defending |
  |---|---|---|
  | A | pass | - |
  | B | shoot (hold to charge) | - |
  | X | the chip: hold to charge, let go to play it | slide tackle |
  | Y | the through-ball: point at your team-mate and press | RUSH KEEPER while held |
  | LB | switch player (while a pass is on its way) | switch player |
  | RT | sprint | sprint |
  | RB | SKILL: tap for the one-two | SKILL: RUSH KEEPER while held |

  - **A never switches player and LB never passes.** (In a career Pro match played as only
    your player, A still calls for the ball.)
  - **RT only sprints.** The slide tackle is X: press it within about a stride and a half of
    the ball (30 px). Further away it does nothing.
  - A button keeps the meaning it had when you pressed it: X held from a tackle does not
    turn into a chip when you win the ball. Let go and press again.
  - RB with B or A still plays the chip or the through-ball, as SKILL does on the keyboard.
  - **In the menus B goes back**, as `Esc` does: a step back on every screen, and on the pause
    menu it carries on with the match (that press is not a shot). A or START confirms. B starts
    to count 0.4 s after a menu appears, so a shot pressed at the final whistle does not leave
    the result.
  - **The hints follow the controller.** Once you press a button on it, the key hints on the
    screens name its buttons: `ENTER - NEXT   ESC - BACK` reads `A - NEXT   B - BACK`, and the
    title shows the pad's buttons instead of player 1's keys. A key press brings the keyboard's
    words back. SHARE and IMPORT still say ENTER: a browser lets only a key press or a tap do
    those.
  - **The sticks press in, too.** R3 (the right stick pressed in) starts a Moments scene again
    at any time, as `R` does. L3 (the left stick pressed in) turns the sound on and off, as `M`
    does, in the menus and on the pause menu only: in play the left stick steers, and a hard
    push must not turn the sound off. With a controller in use the title reads `L3 SOUND ON`
    and a Moment's brief names R3. LT does nothing.
- **Skill moves** (you only; the CPU does not use them yet), with the ball at your feet:
  - **Chip**: hold **skill** and **shoot** together (or press **skill** while charging a
    shot). A slow, high lob that comes down just under the bar where you aim. It beats a
    keeper who has come off his line: caught out there, he reads it late and backpedals
    slower than he runs, so it drops in behind him. A keeper on or near his line gets back
    under it and catches it, so against him a driven shot is the better choice. The charge
    sets how long it hangs in the air (more charge: quicker and flatter); the middle of the
    range works from about 70 to 200 px.
  - **Through-ball**: hold **skill** and press **pass**. The ball goes into the space ahead of
    the team-mate you point at, harder than a normal pass, and you take control of him to
    run onto it.
  - **One-two**: tap **skill** on its own. You play a short pass to your nearest team-mate
    and keep control of the passer: run forward and he plays it straight back into your
    path. It is off if anyone else gets the ball, at any stoppage, after 2.5 s, or when you
    switch player yourself.
- **SKILL - RUSH KEEPER (defending)**: while the other side has the ball (or is nearer a
  loose one), hold **skill** and your keeper charges straight at the ball at sprint pace for
  as long as you hold it. Let go, or win the ball, and he goes back to his own play. It is a
  gamble: he can smother it or block the shot, or get chipped or rounded. It works for
  player 1 and player 2, in co-op for either of you, online and on touch (the **SKILL**
  button), but not at set pieces or in shoot-outs.
- **Keepers come out at a breakaway** (every keeper, yours and the CPU's): when a carrier is
  through on goal, heading at it, with no defender of the keeper's side between him and the
  goal, the keeper leaves his line to narrow the angle, further the closer the carrier gets,
  and goes for the ball when he is close. A better keeper times it better. That is when a
  chip works.
- **Keepers and long shots** (every keeper, yours and the CPU's, online too): a keeper stays
  on his feet when he can get across to a shot in time. He dives only when running is not
  enough, late, and only as far as he needs to, so he is not left lying on the ground as the
  ball goes past. He reads a curling shot to where it will really cross, and a shot from far
  out gives him time, so he holds it more easily than one from close in. A hard shot from
  close in can still beat him before he has time to react.
- **Penalty shoot-outs** (a level career cup tie, or a drawn friendly with **SETTINGS →
  SHOOT-OUTS: ON**): five kicks each, alternating, then sudden death, all at one goal.
  Taking a kick: `↑` `↓` aim (the yellow mark on the goal line), hold **shoot** to charge
  and let go to strike. Full power into a corner is hard to stop but can go wide. Keeping
  goal: `↑` `↓` move along the line, **pass** or **shoot** with `↑` or `↓` held dives that
  way (once the taker has started; once per kick). In a career Pro match you take only your
  own kick and never keep goal.
- **Fouls** (**SETTINGS → FOULS**, ON by default; every match you play, online the host's setting): a late
  tackle on the player with the ball can be a foul: a slide that misses the ball and takes the
  man, a slide that wins it through him from behind, or a challenge from behind. Referees are
  lenient: from behind is often a foul, from the front seldom. A foul gives the other side a
  **free kick** where it happened. Play stops and the clock with it: the ball is placed, the
  taker goes to it, the other side backs off 40 px (two of them make a wall when it is near
  their goal, the rest mark) and his team-mates come short. After about 2 s the whistle goes
  and **FREE KICK - PASS OR SHOOT** shows: the taker cannot run with the ball. The stick turns
  him round it, **pass** plays it to a team-mate and **shoot** (held to charge, as ever) shoots
  for goal; the CPU always passes. He cannot touch it again until someone else has. In the
  fouling side's own D it is a **penalty**, taken at that goal with the shoot-out's controls
  (the clock stops until it is struck, and the ball is live after a save). The match stats
  count each side's fouls.
- **Who won it:** when the ball changes sides in play (a tackle, a steal, an interception, a
  keeper's catch) or a 50-50 is won (a slow loose ball with players of both sides at it), a plate
  top left says so for a second, `CAS BALL` and the player's name in his team's colour, and a ring
  pulses round his feet. A pass to a team-mate shows nothing.
- **The keeper's distribution:** while a keeper holds the ball, a dotted arrow runs from him to the
  team-mate he will throw it to, and a bar under him fills as he gets ready, up to the strength of
  that pass (yellow, orange, red as it gets harder); as he lets go it shows the strength he gave
  it. He picks his man when he gathers the ball and changes his mind only if that man gets marked
  (an opponent right on him) or, after a long wait, his lane stays shut; he never throws it sooner
  than a quarter of a second after the arrow moves. With nobody to throw to, the arrow points up the pitch: he
  will kick it long.
- **Goal celebrations** (every match you play, never online): the scorer races to the corner and knee-slides into it (every other goal he stops there and jumps with his arms up), his team-mates join him and the other side walks back for the kick-off.

| Key | |
|---|---|
| `Enter` | confirm, rematch (and shoot, in a 1-player match) |
| `←` `→` | result screen: the result and the match stats |
| `Esc` or `P` | pause; back to the title from the result screen |
| `T` | in a match against the CPU: **tactic and substitutions** (the pause menu, on its TACTIC row; `T` again carries on). Gamepad: BACK (View / Select) |
| `Q` | quit to the title (while paused) |
| `M` | sound on/off. Gamepad: L3 (the left stick pressed in), in the menus and on the pause menu |
| `F` | fullscreen |
| `` ` `` | frame-time overlay |

Sound starts on your first key press (browsers do not allow it sooner). The title and the
menus have their own chiptune music, made in code like every other sound; matches and drills
have none. The music, effects and crowd have their own volumes in SETTINGS.

A gamepad rumbles (where the browser supports it): briefly when your player kicks the ball,
a bit more when he wins it with a tackle or a steal or is fouled, and for longer when your side scores.
**SETTINGS → VIBRATION: OFF** turns it off.

### Changing the keys

**EXTRAS → SETTINGS → CONTROLS** lists the eight actions (UP, DOWN, LEFT, RIGHT, PASS, SHOOT,
SPRINT, SKILL) with a column for player 1 and one for player 2. `↑` `↓` `←` `→` choose a key,
`Enter` on it waits for the next key you press (`Esc` cancels), and that key is bound at once
and saved (`floodlight-fives.keys.v1`). Every hint in the game (the title screen, training,
the team and cup screens) then shows your keys.

- The menu and global keys cannot be used: `Esc`, `Enter`, `Backspace`, `M`, `T`, `F`, `Q`,
  `P` and `` ` `` (the screen says what each one does). Neither can keys such as `Tab`,
  `Caps Lock`, `Ctrl`, `Alt` or the function keys.
- A key another action already uses (either player's) **swaps**: the other action takes the
  old key, and the screen says so (*SWAPPED: P1 SKILL IS NOW L-SHIFT*).
- The extra keys in the table (`C`, `V`, `K`, `B` and player 2's right `Shift`; for player 1
  in a 1-player match also the arrows, `Enter` and right `Shift`) work while that action keeps
  its default key and no other action uses them. `Enter` itself cannot be bound, so it shoots
  in a 1-player match whenever player 1's SHOOT is on `J`; bind SHOOT to another key and only
  that key shoots.
- The hints show the keys of the mode they are about: the title screen, training and the
  1-player screens say *ENTER* and *SHIFT*, the 2-player screens *J* and *L-SHIFT*.
- **RESET TO DEFAULTS** puts every key back. A damaged entry loads as the defaults.
- The menus always use the arrows / `W` `A` `S` `D`, `Enter` / `Space` / `J` and `Esc`, whatever
  the bindings.

### Touch controls (phones and tablets)

The touch controls appear the first time you touch the screen, and hide again as soon as you
use a key or a gamepad button (the next touch brings them back). Hold the phone sideways.
Touch is player 1 only: in a 2-player or co-op match, player 2 uses the keyboard or a pad.

- **In a match:** put your left thumb down anywhere on the left half of the screen and a stick
  appears under it; slide to run (a small slide does nothing, a full one is full speed). The
  **PASS**, **SHOOT**, **SPRINT** and **SKILL** buttons are on the right. They work like the
  keys: hold **SHOOT** to charge, **SKILL** + **SHOOT** chips, **SKILL** + **PASS** plays a
  through-ball, a tap on **SKILL** is a one-two, and holding **SKILL** while defending rushes
  your keeper. The button with two bars beside the scoreboard
  pauses. On a wide phone the stick and the buttons sit in the black bars beside the pitch;
  on a 16:9 screen they go over the pitch's bottom corners (and the commentary strip is left
  out there, so it never sits under your thumbs).
- **On the half-time, result and pause panels** tap the panel or a line on it
  (`ENTER - CONTINUE`, `ESC - TITLE`, `LEFT/RIGHT - STATS` ...): each line is a button.
- **A goal replay:** keep a finger anywhere on the screen for half a second to skip it
  (*HOLD TO SKIP*); a tap does nothing.
- **In the menus:** tap a row to move the cursor to it, and tap it again to choose it. Swipe
  up or down to move through a list, left or right to change a value or a page. The tabs, the
  `<` `>` arrows beside a selected setting and the prompts along the bottom (`ENTER - KICK OFF`,
  `ESC - BACK` ...) can be tapped too, and every menu has a **< BACK** button top right. On a
  screen with nothing to choose (records, achievements, a match report) a tap anywhere goes on.
- **Names** (a career player's surname, a club's name): tap the name box and the phone's
  keyboard opens; type, then tap the `ENTER` prompt at the bottom.
- **Training** gives its tips for the touch controls while you are using them (*LEFT THUMB ON
  THE STICK - MOVE*).

## Rules

Kick-off, goals, a short celebration, half-time with a change of ends, full time, result
screen, rematch. The pitch is boarded like an indoor five-a-side court: the ball bounces
off the boards and the posts. If it clears them, play restarts with a simple reset: the
other team gets the ball at the touchline or in the corner, or the keeper restarts. In the
indoor cage (see The cage) nothing goes out: the walls send it back at any height.
Five difficulty levels on the title screen, saved between visits: ROOKIE, EASY, NORMAL
(the default), HARD and EXPERT. They are evenly spaced; EXPERT is about as hard as the old
HARD, and NORMAL sits between the old EASY and NORMAL. Higher levels react and decide
faster, shoot and pass more accurately, run a little faster, keep better, and press and
tackle harder; lower ones win the ball back less. In club matches your AI team-mates help
defend: the nearest one covers the goal side and steps in to press or slide when the
carrier comes his way and you are not already on him (more help on the lower levels).
The career keeps its own three levels.

## Tactics and fatigue

In every match against the CPU (1 PLAYER, co-op, career and SUMMER CUP matches) players
tire, each side can change its tactic during the match, and each side has a bench of three
for up to three substitutions. 2 PLAYERS versus, online, training and the title demo have
none of these.

- **Fatigue.** Sprinting tires a player, running only a little, and walking or standing
  lets him recover slowly. A tired player is slower, down to 85% of his speed. Half time
  gives back about a third of what was lost, and keepers tire much less. It goes down
  gradually: a player who sprints the whole match still has about half his bar at half
  time and a fifth of it at the end (about 12% slower by then), and one who mixes running
  and sprinting ends the match about 2% slower. A small bar above your player shows what
  he has left (green, then yellow, then orange). It lasts one match: career fitness is
  separate.
- **Tactics.** The pause menu has a **TACTIC** row: DEFENSIVE, BALANCED or ATTACKING (`←`
  `→` or `Enter` change it; it takes effect when play resumes). A club starts on the tactic
  set in TEAMS or on the career squad screen. Attacking pushes up and presses more; defensive
  sits deeper and hardly presses. The CPU changes too: to ATTACKING when it is losing late on, and
  sometimes to DEFENSIVE when it leads by one near the end, at most twice a match. A line
  under the scoreboard says so (`CAS GO ATTACKING`).
- **Substitutions.** The bench is the three of the squad who do not start (a club's squad
  of 8; in the career, the squad minus the line-up and anyone injured or suspended, at most
  three; a plain 1 PLAYER match has a keeper, a defender and a forward). The pause menu's
  **SUBS** row opens a panel: the five on the pitch with their stamina bars, and the bench.
  Pick who comes off, then who comes on, then CONFIRM: the sub is made at the next stoppage
  (a goal, a dead ball, a free kick, half time), with a whistle and a call under the
  scoreboard (`BRK SUB: J. SMITH ON, K. JONES OFF`). `Enter` on a player already picked
  cancels his sub, and `Esc` goes back a step. Up to three a side; a keeper only comes on for
  the keeper; a player who has come off does not come back. The newcomer starts fresh. The
  CPU subs too: from the hour mark it brings on a fresh man for its most tired outfield
  player of the same role. In a career as a pro the manager makes the subs (SUBS says so).
  Goals, assists, ratings, minutes and the player of the match belong to the player who was
  on the pitch; in the career, fitness after the match drops with the minutes played (an
  unused substitute loses none).
- **`T` goes straight there** (a gamepad's BACK / View / Select button too): it pauses the match
  with the cursor on TACTIC, SUBS just below; `T` (or BACK) again carries on. The first kick-off of
  each half says so (`T - TACTIC AND SUBS`). On a touch screen the pause button (two bars beside
  the scoreboard) opens the same menu, its rows tappable. In a match without tactics or subs
  (2 PLAYERS versus, online, a shoot-out) `T` only says `NO TACTICS OR SUBS IN THIS MATCH`.
- **The pause menu** lists RESUME, TACTIC and SUBS (against the CPU), then SIM TO FULL TIME
  (career and the cup; SIM SHOOT-OUT in a shoot-out) or QUIT TO TITLE. `↑` `↓` move, `Enter`
  chooses, `Esc` resumes at once, and `Q` keeps its shortcut (quit, or sim in career and the
  cup). On a touch screen the rows tap. `npm run measure:stamina` prints the fatigue numbers,
  `npm run measure:subs` how often the CPU makes subs.

## Match stats

At full time, `←` / `→` on the result screen turn to a second page, **MATCH STATS**: both
clubs' possession (the two add up to 100%), shots, shots on target, saves, passes
completed out of attempted with the percentage, tackles and interceptions, then the
**player of the match** with his club and rating. The rating is the same one career
reports give (out of 10). Every mode with a result screen has the page: 1 and 2 players,
club matches and career. `Enter` and `Esc` do what they always do on either page.
**SETTINGS → STATS PAGE: OFF** removes the page.

Shots on target are goals scored (own goals aside) plus the other keeper's saves from a shot.

## Goal replays

After a goal in a 1 PLAYER, 2 PLAYERS or career match, the celebration runs for a moment (0.6 s)
and then the goal is shown again: the last two and a half seconds before it at real speed, then
the final second again in slow motion (about 6 seconds in all), with a blinking **REPLAY** tag
and a progress bar in the top-left corner.

To skip it, **hold `Enter`** for half a second (or `Space`, your pass key, a pad's **A**, or a
finger anywhere on a touch screen); the bar under the **HOLD ENTER - SKIP** hint at the bottom
fills while you hold, and empties if you let go early. A tap does nothing, so pressing shoot as
the replay starts cannot throw it away, and a key you were already holding when the goal went in
(a shot charging) only counts once you press it again. In 2-player matches either player can
hold: player 1 `Space`, player 2 `Enter` or his pass key. `Esc` (or `P`, a pad's START) skips at
once, as does hiding the tab; the press that skips does nothing else (no pause, no shot). Online,
only the host skips. The match then carries on exactly where it stopped. A replay is only a
recording of the last six seconds: the match plays out the same with replays on or off.
Shoot-out kicks are not replayed. **SETTINGS → REPLAYS: OFF** turns them off.

## Weather and time of day

Friendlies and career matches you play have weather and a time of day:

| Weather | Pitch | Feel |
|---|---|---|
| CLEAR | the usual pitch | as always |
| RAIN | mud in the goalmouths and the centre, puddles, rain falling | the ball skids on (rolls about 30% further), players a little slower |
| SNOW | snow-covered (the lines brushed clear), snowflakes, an orange ball | the ball dies quickly (rolls about 30% shorter), players slower |
| WINDY | leaves and gusts blowing | a steady wind pushes the ball while it is in the air |

| Time | Light |
|---|---|
| NIGHT | under the floodlights (the classic look) |
| DUSK | a warm sunset, floodlights on |
| DAY | daylight, floodlights off, stronger mowing stripes |

- **1 PLAYER / 2 PLAYERS**: the match-up screen has WEATHER and TIME rows: `↑` `↓` move
  between KICK OFF, WEATHER, TIME and PITCH, `←` `→` change the value. RANDOM (the default) is
  picked at kick-off. The choice is kept for the session and by the rematch (RANDOM picks
  again). **SETTINGS → WEATHER** sets the weather the match-up screen starts on.
- **Career**: each match you play has its own weather and time, fixed by the fixture. The
  other fixtures, quick sims and simulated results are always played clear, at night, so the
  career balance does not change.
- The title screen's attract match is always clear, at night.

## The cage

A friendly can be played indoors. On the match-up screen of **1 PLAYER** and **2 PLAYERS**
(versus or together) the **PITCH** row picks **GRASS** (the default, the outdoor pitch as
always) or **CAGE**: an indoor five-a-side cage in a sports hall, with artificial turf, mesh
fences all round, kickboards and a front fence you watch the match through. The cage is
always dry and under the hall lights, so WEATHER and TIME show **INDOOR** and are skipped
while it is picked (picking GRASS brings back what they were). The choice is kept for the
session and by the rematch. Online, the host picks it like the weather.

In the cage the ball never goes out. It rebounds off the walls at any height, as it does off
the boards on grass, and a ball over the bar comes back softly off the net above the goal, so
there are no throw-ins, corners or goal kicks: play just goes on. Goals, players, the AI
and everything else are the same. Career, the SUMMER CUP, training and the title screen's
attract match are always on grass.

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

- played, won, drawn and lost, goals for and against, and win % for **1 PLAYER**,
  **CO-OP** (two players together) and **CAREER** (your side against the CPU); for
  **2 PLAYERS**, player 1 wins, player 2 wins, draws and goals;
- the biggest win, the most goals in one match, the winning run against the CPU (now and
  best), clean sheets, goals scored and shoot-outs won against the CPU (played ones only:
  a shoot-out simulated after SIM SHOOT-OUT does not count; a shoot-out does not change a
  draw into a win);
- the top ten scorers of all time for the human sides (both sides in 2 players).

**EXTRAS → ACHIEVEMENTS** lists 22 achievements, unlocked ones lit, locked ones dimmed with
what they ask: FIRST WIN, HAT-TRICK, CLEAN SHEET, THRASHING (win by 5), GIANT KILLER
(beat a club with 2+ more stars), COMEBACK (win from 2 down), HARD WIN (on HARD or
EXPERT, or a career on HARD), TEN WINS,
FIFTY GOALS, PLAYMAKER (3 assists), DERBY DAY (a 2-player match), MIRROR MATCH (a club
against itself), TOP OF THE CLUB (win with a 5-star club), CAREER DEBUT, LEAGUE CHAMPIONS
and CUP WINNERS (a career season won), SHOOT-OUT WIN (win a played shoot-out against
the CPU), SCORE A CHIP (a goal from a chip shot), TEAM PLAYERS (win a co-op match), TOURNAMENT
WINNERS (win the SUMMER CUP or the NATIONS CUP), GRADUATE (finish the tutorial, every step done), CHALLENGER
(3 stars in any challenge). Wins count
against the CPU only. A new one shows as
**ACHIEVEMENT!** under the result panel.

Records are kept in the browser (localStorage, `floodlight-fives.records.v1`). They only read
the career's results; the career save is never touched.

## Settings

**EXTRAS → SETTINGS**: `↑` `↓` choose, `←` `→` or `Enter` change, saved at once
(`floodlight-fives.settings.v1`). The list scrolls: seven rows show at a time, and a small
arrow above or below says there are more. If the browser blocks storage the change still
applies until the page is closed, and the screen says COULD NOT SAVE (STORAGE BLOCKED).

| Setting | | Default |
|---|---|---|
| COMMENTARY | the match ticker | ON |
| STATS PAGE | the result screen's second page (AUTO) or not (OFF) | AUTO |
| AUTO-SWITCH | switch to the player nearest the ball (see Controls) | ON |
| SHOOT-OUTS | a drawn 1 PLAYER / 2 PLAYERS match goes to penalties (see Controls); online, the host's | OFF |
| REPLAYS | a replay after every goal (see Goal replays) | ON |
| WEATHER | the weather a friendly's match-up screen starts on (see Weather) | RANDOM |
| MUSIC | the title and menu music, OFF and 1-10 (OFF: none is played) | 6 |
| EFFECTS | kicks, whistles, saves and the goal tune, OFF and 1-10 | 8 |
| CROWD | the crowd in the stands, OFF and 1-10 | 8 |
| VIBRATION | gamepad rumble on kicks, tackles and goals | ON |
| FOULS | free kicks and penalties for late tackles (see Controls); online, the host's | ON |
| SCREEN EFFECTS | scanlines and darker corners, like an old TV (the `T` key toggled them before it became the team key) | ON |
| CONTROLS | opens the key bindings (see Changing the keys) | |

The volumes go up about 3 dB a step (8 is the game's usual mix, 10 twice as loud, OFF
silent); `←` `→` stop at OFF and 10, `Enter` steps up and wraps round. `M` still mutes all of it.

The title screen's DIFFICULTY is kept in the same entry.

A damaged records or settings entry loads as the defaults.

## Moving your saves

Everything the game keeps lives in the browser (localStorage), and each address has its own:
`localhost:8080`, `127.0.0.1:8080` and the GitHub Pages site are three separate stores, and
clearing a site's data deletes them. **EXTRAS → SAVES** moves them in one file:

- **EXPORT SAVE FILE** downloads `floodlight-fives-save-YYYY-MM-DD.json`: the career (and its
  unseen match report), the SUMMER CUP and the NATIONS CUP under way, the records and achievements, the edited
  clubs, the settings, the keys and your Moments stars. Under the two rows, ON THIS BROWSER lists what is stored
  now, which is what an export holds. Keep the file as a backup, or carry it to another
  browser or computer.
- **IMPORT SAVE FILE** opens the file chooser (`Enter` or a tap; a gamepad's A cannot open
  one, so the screen asks for `Enter` or a tap). On a computer you can also drop the file on
  the page while SAVES is open. Every part of the file is checked on its own before anything
  changes, and a list shows what each one would do: REPLACE, DAMAGED - SKIPPED (that part is
  broken; what this browser has stays) or NOT IN FILE - KEPT. CANCEL is selected first.
  **IMPORT AND RESTART** writes the parts that passed and restarts the game with them.
- A file that is not a save file (another game's, not JSON, over 8 MB, nothing usable in it)
  is refused with the reason and changes nothing. If the browser refuses to store the import
  half-way, everything is put back as it was (COULD NOT SAVE (STORAGE BLOCKED)).

The file is plain JSON: `{ "game": "floodlight-fives", "format": 1, "saved": <time>,
"data": { <storage key>: <the stored text>, ... } }`.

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

**NATIONS**, the third tab, holds 16 countries (two pages of eight: Spain, Argentina, France,
England, Brazil, Portugal, the Netherlands, Germany, Croatia, Morocco, Italy, Mexico, the
USA, Japan, South Korea, Nigeria), each with a flag, a home and a change kit and a squad of
invented players. A country can play a club or another country. A country's squad opens from
the match-up to look at, but countries cannot be edited, and EXTRAS → TEAMS lists the clubs only.

- **2 PLAYERS** first asks how you want to play: **VERSUS** (player 1 against player 2) or
  **TOGETHER VS CPU** (both of you on one club against the CPU). The choice is remembered
  until you close the game; `Esc` on the first pick comes back to it.
- **1 PLAYER**: pick your team, then the opponent. **VERSUS**: player 1 picks, then
  player 2. **TOGETHER**: pick your team, then the CPU's (the title screen's difficulty sets
  the CPU's level, as in 1-player). `←` `→` switch page (the two leagues, then NATIONS 1/2 and 2/2), `↑` `↓` choose, `Enter` picks, `Esc` goes back a step.
  Picking the same club twice is allowed: the away side wears its second kit.
- **Match-up**: both line-ups as they will play, with strength and tactic (and the
  difficulty from the title screen in 1-player and together), and the WEATHER and TIME rows (see Weather
  and time of day) and the PITCH row (see The cage). `Enter` kicks off. On the KICK OFF row `←` opens the squad of your team
  (player 1's), `→` player 2's in 2-player mode; `↑` `↓` reach the WEATHER, TIME and PITCH rows.
- **Rematch** on the result screen keeps the clubs and the sides.

**EXTRAS** on the title screen opens TRAINING, CHALLENGES, TEAMS, RECORDS,
ACHIEVEMENTS, SETTINGS and SAVES (see above and below).

**EXTRAS → TEAMS** opens the same picker (`Esc` goes back to EXTRAS); `Enter` on a club opens
its squad:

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
- **Pro.** Create a 17-year-old forward or defender at a small club. Before every match
  the pre-match screen's **CONTROL** row (LEFT / RIGHT, or a tap) asks how you play it,
  and opens on your last choice:
  - **ONLY your player.** You control him alone. The pass button calls for the ball when
    a team-mate has it or a pass is on its way to one. The manager makes the subs.
  - **THE WHOLE TEAM.** You play the whole side as in 1-player: the pass button switches
    player, and you make the subs (your own player stays on). Your player's marker is
    yellow, and a small yellow tick sits over him while you are on a team-mate.

  Either way the match counts for your player alone: his rating earns XP, and XP buys
  skill points for pace, shooting, passing and defending. He also grows with good form.
  Meet the season target (goals for a forward, average rating for a defender) for bonus
  points. Good seasons bring offers from stronger clubs.
- **The world.** Eight original clubs from 1 to 5 stars: Brackwater Utd, Castlemere City,
  Fenwick Athletic, Hollowmead Town, Marshby Rovers, Starling Vale, Oakhurst Rangers and
  Dunmore FC. Each season has a 14-round league (home and away) and an 8-club knockout
  cup (quarter-final, semi-final, final; a draw goes to a shoot-out: played by you in
  your own ties, simulated in the others and when you sim or leave a match). Every
  other fixture is played by the real match engine, headless. Players age, develop,
  decline and retire. The academy replaces retirees, and the free-agent pool is
  topped up.
- **Fitness.** Starters tire, and the bench recovers. With **AUTO-ROTATE** on (the
  default) a starter below 70 fitness rests when a fitter bench player would do the
  job. Switch it off on the squad screen to pick every five yourself.
- **Injuries and bans.** After every round each player who played (every club, not your
  Pro) may pick up an injury: about 1.5% a match when fresh, up to four times that when he
  kicked off tired. He misses 1 to 4 rounds and heals over the summer. Bookings come from
  tackles: three yellows mean a one-match ban, a rare straight red two matches. Bans are
  served in matches and carry into the next season. The squad screen tags them `INJ n` and
  `BAN n`; they cannot be put in the five. If one is in your five at kick-off, the best
  available bench player covers for that match, and the report says so.
  Every club gets them, so they do not make a career harder: over whole simulated seasons
  (`npm run measure:career`) your club's points, finish and objectives come out the same as
  without them.
- **Contracts (manager).** Every player has 1 to 4 seasons left (`CON` on the squad
  screen). At the end of a season those whose contract runs out ask for a renewal fee
  (15% of their value): RENEW (2 to 3 more seasons) or RELEASE (he becomes a free agent;
  not below 7 players or without a keeper). Anyone left undecided leaves when the next
  season starts. CPU clubs renew their players themselves.
- **Youth academy (manager).** Each summer three 16- or 17-year-old prospects arrive,
  their potential shown as stars. Promote one onto a 3-season contract, or none. **ACADEMY**
  in the hub upgrades it (level 2 for $150K, level 3 for $300K) for better prospects from
  the next intake. The season review shows renewals and academy spending with the rest of
  the season's money. Money a manager's phone replies moved has its own row there, THE
  PHONE.
- **The phone.** After about one round in two or three a message arrives: **PHONE** in the
  hub shows `n NEW`. A pro hears from Mum, his agent, the gaffer, team-mates, Stan the kit
  man, the fans and the press; a manager from the chairman, the fans, the physio, the
  press, a scout and his own players. Each is written from what just happened (a debut, a
  hat-trick, a drought, a thrashing, a cup run, a tired squad) and has two replies.
  Replies have small effects, shown before you send one: a pro's XP (at most 30 a season
  from the phone) and cash, a manager's budget and squad fitness. Some replies are a bet
  on the next few matches (`BET: 2 GOALS IN 3`), and some bring an answer a few rounds
  later. A message can be answered until the next round is played; the big days (a debut,
  a trophy, a move) always bring one. The phone never changes a result: the same career
  gives the same scores with or without it.
- **Scenes.** Nine short pixel scenes mark the big days, each about ten seconds and each
  shown once: the signing (a pro's new club), the first day in the office (a manager's),
  the bus to the first match, the first goal, the first hat-trick, the rival face to face
  before the first match against his club, the tunnel before a cup final, the trophy lift
  (the cup, and the league) and the farewell after the last season. They use the game's
  own players and kits. `Enter` or `Esc` skips one. A quick sim never plays a scene about
  a match (the bus, the goal, the hat-trick, the rival, the tunnel).
- **Front pages.** The big days also make the front page of THE GAZETTE (a debut, a
  hat-trick, a cup upset, a final, a title, a move, a derby with the rival, an award, the
  last day of a career): a few a season at most. Every page is kept in the **SCRAPBOOK**
  tab of the phone (the last 24).
- **The rival.** From the third round on, a career has a rival. A pro's is a player of
  another club in his own position and about his age: a real player of the league, so his
  goals, his club and his moves are whatever the career makes them (he may even sign for
  your club and become a team-mate). A manager's is the manager of the club nearest to
  his own in stars. He texts (`J. ROWE - YOUR RIVAL`), the paper keeps the score between
  you, and the first match you play against his club opens with a scene.
- **Awards.** The season has four months (they end after rounds 4, 9, 13 and 17): a pro
  with at least 3 matches at an average of 7.5 (a forward also needs 2 goals) is the
  player of the month, a manager with at least 3 league matches at 2.3 points a match or
  better the manager of the month. Round numbers count too: a pro's 10th, 25th, 50th,
  75th and 100th goal, his 25th, 50th and 100th match, a manager's 10th, 25th and 50th
  win, every hat-trick's match ball, every trophy. Everything won is kept in the
  **AWARDS** tab of the phone.
- **The awards night.** Every season ends with one, before the review: THE GOLDEN BOOT,
  YOUNG PLAYER OF THE SEASON (21 or under), MANAGER OF THE SEASON (the club that finished
  furthest above where its stars rank it) and PLAYER OF THE SEASON, each with up to three
  nominees, an envelope and a winner. The winners are worked out from the season: the
  boot and the player of the season are the ones the season review names. If you win one
  yourself you give a speech: three to choose from, each with its own reaction from the
  room, two of them with a small effect as well (a pro's XP, on top of the phone's 30 a
  season, or cash; a manager's budget). `Enter` moves the night on; `Esc` goes straight to
  the speech (or ends the night when there is none to give), and `Esc` on the speech gives
  none.
- **Five seasons.** The career ends after season 5 with a summary and a legacy grade
  (S, A, B, C, D). The grade weighs finishes against expectations and trophies by how
  small the club was: a title with a 1-star club is worth far more than one with a
  5-star club.
- **Pausing a career match** offers RESUME, TACTIC and SUBS (see Tactics and fatigue)
  or SIM TO FULL TIME, which simulates the rest from the current score (each
  side keeping its tactic and the subs made; a sub picked and not yet made is made at the next
  stoppage). The result is saved at the final whistle. Closing the tab
  mid-match does the same as SIM TO FULL TIME, so a result cannot be re-rolled.

Menus: arrow keys or WASD to move, `Enter` to choose, `Esc` or `Backspace` to go back. On
the transfer list, `→` opens a player's card and `←` returns to the tabs.

## Training

**EXTRAS → TRAINING** has the tutorial and four drills, each played on the real pitch, with
its best score beside it. `Esc` pauses (RESUME, SKIP STEP in the tutorial or RESTART in a
drill, QUIT back to the menu). At the end a panel shows the score and your best (NEW BEST!
when you beat it): `Enter` plays again (from a moment after it shows, so a shot at the end
does not restart it), `Esc` goes back. Bests are kept with the records
(`drills`); training never counts as a match.

- **TUTORIAL.** Nine steps, each with a prompt showing the keys (a pad's buttons once you
  use a pad) and a tick when it is done: MOVE to the marked spot, SPRINT (hold `Shift`), PASS
  to a team-mate (`Space`), SHOOT past a keeper who stands still (`Enter`), CHARGE AND CURL (hold
  `Enter` past a third of the bar, from an angle: a charged shot bends), TACKLE a CPU dribbler (`Shift` near
  him), CHIP an advanced keeper (`L` and `Enter` held together), THROUGH-BALL into a running mate
  (`L` held, `Space`) and a ONE-TWO (tap `L` and keep running). Finishing every step without
  skipping one unlocks GRADUATE.
- **SHOOTING GALLERY.** 60 seconds against the CPU keeper (NORMAL); after every shot the
  ball comes back at a new spot in front of goal. Score: goals.
- **PASSING GATES.** 60 seconds: a pair of cones appears between you and your team-mate,
  off the line between you. Move to line it up and pass through it to him. Score: gates.
- **DRIBBLE SLALOM.** Six cones and back: pass each on the side its dots show (the first
  above, then alternating; the other side coming back). The clock starts at the yellow
  cones; each cone missed adds 2 seconds. Score: your time, lower is better.
- **PENALTY PRACTICE.** Ten kicks to take and ten to save, in turn, against the CPU. Score:
  goals plus saves.

## Moments

**MOMENTS** on the title screen tells one player's rise, K. KIPPS's, from a park pitch to a cup
final, in eleven short scenes of 10 to 14 seconds (three chapters: THE PARK, THE CLUB, THE
FINAL). Each is about one idea: beat the last defender, a one-two, win it back, chip
the keeper, curl it round a defender, a through-ball, a two-on-one, a long shot, hold out, the
last kick, the penalty. The list shows each scene's best stars and the total (STARS n/33); a
star in a scene opens the next. `Enter` shows the brief: two lines of story, the three targets
and how to do it. `Enter` again plays: the picture holds for 0.6 s (READY?), then go. The
targets stay in the top left corner and the seconds left at the top.

A scene ends on a goal, when they have had the ball for 0.7 s, when their keeper holds it, when
the ball goes out, 2 s after a shot that nobody picks up, or at time up. The result shows the
stars and which targets were met, then NEXT (the next scene's brief; selected when you won a
star), RETRY (selected otherwise), SHARE (with a star or more, as for challenges) and LIST. `R`
starts the scene again at any time, unless you have bound R to something in CONTROLS; on a
gamepad R3 (the right stick pressed in) does, always. Moments
never count as matches in the records.

**The day's Moment** is the row above the story (DAILY - 31 DEC and what it is): one scene
a day, new at midnight UTC and the same for everyone on that day. It is made from the date: one
of the story's ideas, with the clubs (KIPPS is on loan), the side of the pitch, the places, the
seconds, the level and some of the targets drawn for the day. It is always open, and you can
play it as often as you like; the day's best stars are kept until the next day's Moment (NEW
marks a day with no star yet). A star on each day in a row builds a **day streak**, shown under
the list, in the brief and on the result; a day without a star ends it, and your longest streak
is kept. The day's stars are not part of the 33. Its result has no NEXT, and SHARE sends the
day, the stars and the streak (`FLOODLIGHT FIVES DAILY MOMENT 31 DEC - 2/3 STARS - 5 DAYS IN A
ROW`). The streak is stored with the Moments' stars and moves with them in a save file.

## Challenges

**EXTRAS → CHALLENGES** lists match scenarios to win for 1 to 3 stars, each with your best
stars beside it, and the total (STARS n/36). All are open from the start. `Enter` shows a
challenge's brief: the situation, the match-up (your club, the CPU's club and level, the
score and minute it starts at, the pitch and weather) and the three targets. `Enter` again
plays it as a 1 PLAYER match. A line under the scoreboard shows the stars you have if it
ended now and the next target (WIN BY 2 FOR 3 STARS). `Esc` pauses (RESUME, RETRY, QUIT TO
CHALLENGES). At the end a panel shows the stars won (NEW BEST! when you beat your best):
`Enter` retries, `Esc` goes back to the list.

**Sharing a result.** With a star or more the panel has a SHARE row under RETRY: `↓` then
`Enter`, or tap SHARE. On a phone it opens the phone's share sheet; on a computer it copies a
line and the game's address, ready to paste to a friend (COPIED - PASTE IT TO A FRIEND):

```
FLOODLIGHT FIVES DAILY 17 DEC - 2/3 STARS
https://lazerx2reem.github.io/pixel-football/
```

The game sends nothing itself, and the text holds only the result and the address: no names,
ids or tracking. A browser allows sharing only from a key press or a tap, so a pad's A on SHARE
says PRESS ENTER OR TAP TO SHARE.

Stars build on each other: 3 stars means the first two targets were met as well. Every
target is read from the final score, the starting score, your chipped goals and a shoot-out,
never from how the match went. A minute is 2 seconds of the clock (a half is 1:30 for 45
minutes), so a challenge from the 65th minute has 0:50 to play.

| Challenge | Start | 1 star | 2 stars | 3 stars |
| --- | --- | --- | --- | --- |
| LATE SHOW | HOL v MAR (ROOKIE), 0-1, 65th minute | draw | win | win by 2 |
| HOLD THE LINE | FEN v CAS (EXPERT), 1-0, 60th | win | clean sheet too | and score again |
| DOWN TO FOUR | CRG v TID (EASY), 0-0 at half time, four against five | draw | win | win by 2 |
| GIANT KILLERS | BRN v PHV (HARD), a whole match | draw | win | win to nil |
| GOAL RUSH | GUL v MRK (ROOKIE), 0-0, 70th | score 1 | score 2 | score 3 |
| COMEBACK KINGS | STV v OAK (ROOKIE), 0-2 at half time | draw | win | win by 2 |
| SNOW DERBY | BRK v CAS (EASY), snow at dusk, 1-1, 60th | win | win by 2 | win by 3 |
| STORM WARNING | SEA v CVW (EASY), rain at night, 0-1, 70th | draw | win | win by 2 |
| IN THE CAGE | MAR v BRK (EXPERT), the indoor cage, a whole match | draw | win | win by 3 |
| CHIP SHOP | MRK v DUN (NORMAL), 0-0 at half time | win | with a chipped goal | with two |
| SPOT KICKS | TID v CRG (NORMAL), 1-1, 85th; level at the end means penalties | reach the shoot-out (or win) | win | win the shoot-out without a miss |
| CLEAN HANDS | CAS v PHV (EXPERT), a whole match | draw | clean sheet | win to nil |

The **DAILY** challenge, first in the list, is new every day at midnight UTC and the same for
everyone on that day (DAILY - 4 DEC): one of five situations (a goal down late on, a goal up
against EXPERT, level and needing a win, two down at half time, goals against the clock),
with its clubs, weather, score, minute and level drawn from the date. Play it as often as you
like; the day's best stars are kept until the next day's challenge.

Stars are kept with the records (`challenges`). A challenge never counts as a match: no
played, won or lost, no runs, clean sheets, scorers or match achievements, only its stars
and CHALLENGER. Your club edits (names, codes, line-ups) are used in the challenge matches.

## SUMMER CUP and NATIONS CUP

Pick **TOURNAMENT** on the title screen (between CAREER and EXTRAS), then the cup: the SUMMER
CUP with the clubs or the NATIONS CUP with the 16 countries. Each has its own saved cup and
its own CONTINUE; the NATIONS CUP plays exactly as the SUMMER CUP below, saved under
`floodlight-fives.nations.v1`. The SUMMER CUP is the
16 clubs of 1 player / 2 players (with your TEAMS edits) in four groups of four, then
quarter-finals, semi-finals and a final. One cup is saved in the browser (localStorage,
`floodlight-fives.tournament.v1`) after every match and every round; CONTINUE picks it up,
NEW CUP asks before replacing it.

- **Who plays.** **1 PLAYER**: your club against 15 CPU clubs. **2 PLAYERS - VERSUS**: a
  club each (player 1 picks, then player 2; not the same club), drawn into different
  groups, so you can only meet in the knockouts. **2 PLAYERS - TOGETHER**: one club, both
  of you on it, as in co-op. The CPU plays at the title screen's DIFFICULTY.
- **Groups.** Three matchdays, everyone plays everyone in the group once. Three points for
  a win, one for a draw. Level clubs are split by goal difference, then goals scored, then
  the matches between them, then a coin tossed at the draw. The top two go through: A1 v
  B2, B1 v A2, C1 v D2, D1 v C2.
- **Knockouts.** One match; level at full time goes straight to a penalty shoot-out, which
  you take yourself in your own ties (simulated in the others).
- **Each round.** Play your match (in VERSUS player 1's match first, then player 2's on
  player 2's keys; player 1 against player 2 is a 2-player match), then the rest of the
  round is simulated by the real match engine. Out of the cup, SIMULATE ROUND watches the
  rest round by round. Every match is at a neutral ground, with random weather and time.
- **Pages.** `←` `→` switch between GROUPS (the four tables), FIXTURES (`↑` `↓` choose the
  round; your matches are highlighted) and BRACKET. `Enter` does what the footer says:
  PLAY, SIMULATE ROUND, NEXT ROUND or CHAMPIONS. `Esc` goes back to the cup menu.
- **Leaving a match.** Pause offers RESUME, TACTIC (against the CPU) or SIM TO FULL TIME
  (the rest simulated from the current score). Closing the tab mid-match does the same, so a result cannot be
  re-rolled; such a score shows in orange. Cup matches count in the records like any
  other (1 PLAYER, CO-OP or 2 PLAYERS).

## Online (two players, anywhere)

Two people on two devices (computers, tablets or phones) can play each other from the
website, with nothing to install or run: in different homes, or on the same Wi-Fi. The two
games meet through a small relay on Cloudflare (see [The relay](#the-relay-relay)) and then,
where your two networks allow it, connect straight to each other for the match (see
**The connection** below).

1. One of you opens the game and picks **ONLINE → HOST A MATCH**, and gets a
   four-letter code. The screen also shows the game's address, for the friend.
2. The friend opens the same game on their own device, picks **ONLINE → JOIN A
   MATCH** and types the code.
3. The host chooses the mode, and the friend's screen follows the choice:
   - **VERSUS**: the host picks a team (a club or a country), then the friend picks one, and you play each other.
   - **TOGETHER VS CPU**: you play on one club against the CPU. The host picks your club and
     the CPU's (the friend sees each pick); the CPU plays at the host's DIFFICULTY.
4. Both see the match-up; the host chooses the weather, the time of day and the pitch (grass
   or the cage) and kicks off.

- **Playing.** Both devices run the match, for the host and the friend alike, and each sends
  its player's input to the other one 60 times a second. Your own keys act a moment after
  you press them: 2 to 4 sixtieths of a second (0.03 to 0.07 s), the same for both of you and
  set at kick-off from how long a message takes between you. That moment is what lets the
  other player's input usually arrive before it is needed. When it has not arrived, a device
  assumes they are still doing what they were doing, and when their real input turns out
  different the match quietly corrects itself ("rollback").
  - On a good connection you will not notice. On a slow one, the other player's runner may
    slide a step to where he really is (a correction is eased over a few frames, never a
    jump, unless it is a large one).
  - If the other device falls behind, the match slows down for a moment so it can catch up.
    Only when it is more than a quarter of a second behind does the match wait for it, and
    after half a second of waiting it shows WAITING FOR THE OTHER PLAYER.
  - The two matches compare notes twice a second. If they ever differ (two browsers can round
    a number differently), the host's match puts the friend's right.
- **The connection.** As soon as the friend has joined, the two browsers try to connect
  straight to each other (a browser-to-browser link, as video calls use). It takes a second
  or two, and the lobby then says **DIRECT 24 MS** instead of **PING 180 MS**: the number is
  the round trip between the two of you. On a direct link the match's inputs go straight from
  one device to the other, which is the shortest way there is; the relay only carries the
  lobby, a pause and a player leaving.
  - Whether a direct link can be made depends on the two networks. Most home lines allow it;
    some mobile networks, offices and campuses do not. Then the lobby keeps saying PING and
    everything goes through the relay, as it always could: the match plays the same, with
    the longer round trip the lobby shows.
  - If a direct link drops in the middle of a match, the relay carries the inputs from that
    moment (it was connected all along) and the game makes a new direct link by itself.
  - If a direct link ever turns out the slower way of the two, the inputs go back through the
    relay until it is the quicker again. (When your own network is having a bad moment both
    ways are slow, and the match stays on the direct link.)
  - **Your internet address.** With a direct link, each of your browsers learns the other's
    public internet (IP) address, as in any direct connection between two devices. To find
    that path, each browser also asks two public address-lookup servers (Cloudflare's and
    Google's) what its own address is; they see the address and nothing of the game. Through
    the relay alone the two of you never learn each other's address. Only someone you gave
    your code to can join you.

  Each of you plays with player 1's controls on your own device: the keyboard (WASD or the
  arrows), a pad, or touch. Goal
  replays (the host's REPLAYS setting) play on both screens, and either of you can skip them.
  Half-time can be skipped by either of you. Together, the host is P1 (the WHITE marker with
  a 1) and the friend is P2 (YELLOW, with a 2), as when two play together on one computer.
- **Shoot-outs and fouls** follow the host's settings (**SHOOT-OUTS**, **FOULS**). A level
  match goes to penalties on both screens, and each of you takes your own kicks and keeps your
  own goal with your keys (together, you share your side's kicks and saves as on one
  computer). Fouls give free kicks and penalties as in any match; a penalty for or against
  your side is yours to take or to save.
- **Pause and leaving.** Only the host can pause; the friend sees HOST PAUSED. `Esc` on the
  friend's side opens a small menu with `Q` to leave. After full time the host chooses a
  rematch. If either of you leaves, or the connection drops, the other sees OPPONENT LEFT and
  goes back to the title.
- **Online matches are friendlies.** They are not recorded and give no achievements, and
  there is no stats page.
- **Both computers need the same version.** The two check this as soon as the friend joins.
  If one has an older copy (a page or an installed app cached from before an update), both say
  UPDATE THE GAME ON BOTH COMPUTERS and leave the room: reload the page on both (close and
  reopen an installed app), then host and join again.
- **No connection.** If the relay cannot be reached (no internet, or its free daily allowance
  used up, see below), ONLINE says CAN'T REACH THE GAME SERVER.

### Same Wi-Fi with no internet: `npm run server` (optional)

The game also has its own small server for playing over a Wi-Fi with no internet (or with no
relay set up). One computer runs it; it needs Node 18 or later and nothing else (no
`npm install`; it is `server/server.mjs`, Node's built-ins only).

```sh
npm run server
```

It prints the addresses to open, for example:

```
Floodlight Fives server listening on 0.0.0.0:8090
  On this computer:    http://localhost:8090
  Friend on your Wi-Fi: http://192.168.1.23:8090
```

The host opens the first address and the friend the second; then HOST and JOIN as above (the
host's screen shows the address for the friend). A page this server served uses it first and
the relay only if it does not answer, so both players must open the server's addresses.

- **macOS** may ask, the first time, whether Node may accept incoming network connections.
  Your friend can only connect if you allow it. That is your choice; you can change the
  answer later in the macOS firewall settings.
- **The server** runs only while its terminal window is open; `Ctrl+C` stops it. It serves
  only the game's own files, logs nothing about the players and stores nothing.
  `npm run server -- --port 9000` picks another port; `npm run server -- --host 127.0.0.1`
  keeps it to this computer only.
- **A friend somewhere else** cannot reach this server as it is (that would need port
  forwarding on your router); use the website and the relay instead.

### The relay (`relay/`)

`relay/` is the cloud relay: a Cloudflare Worker with one Durable Object per room (the
WebSocket Hibernation API). It only passes the two players' messages to each other; it serves
no files, logs nothing about the players and stores nothing (a room's only storage is a
30-minute timer that closes a room nobody joined). It speaks the same protocol as
`npm run server`, and only accepts pages from the game's site and from `localhost` /
`127.0.0.1` (development). It is not part of the game's cached files.

```sh
cd relay
npm install          # wrangler, into relay/node_modules only
npm run dev          # the relay on http://127.0.0.1:8787 (this computer only)
```

To try the game against it locally, open the game on `http://localhost:...` and set
`window.__pfRelay = 'ws://127.0.0.1:8787/ws'` in the console before hosting. `node
tools/relay_test.mjs --live ws://127.0.0.1:8787/ws` runs the pairing, relaying, ping and
leaving checks against it.

**Deploying** (once, by the owner of a Cloudflare account; the free plan is enough):

1. `cd relay`, then `npx wrangler login` (opens the browser to sign in), then `npm run deploy`.
2. Wrangler prints the Worker's address, for example
   `https://floodlight-fives-relay.<account>.workers.dev`.
3. Put that address in `RELAY_URL` in `src/online/net.js`, as
   `wss://floodlight-fives-relay.<account>.workers.dev/ws`, bump `VERSION` in `sw.js`, and
   push: the website then plays online with nothing to run.

**The free plan's limits** (Workers Free: 100,000 Durable Object requests and 13,000 GB-s a
day; WebSocket messages count 20 to a request) come to about 4.5 hours a day, in total across
everyone, of matches that go *through* the relay: such a match sends about 120 messages a
second through it, 60 each way. A match on a direct link sends next to nothing through it (a
keep-alive every 20 seconds, a pause, a player leaving), so those hardly count. Past the
limit, new connections fail until 00:00 UTC and the game says CAN'T REACH THE GAME SERVER;
`npm run server` still works on a Wi-Fi.

**Where the relay is.** Cloudflare runs a room in one of its data centres, and a player's
messages reach it through whichever of Cloudflare's sites their provider is connected to.
For some providers that site is in another country even when both players are in one city,
which is why a match through the relay can have a round trip of 150 to 300 ms between two
neighbours. The direct link exists for exactly that case; the relay is then only how the two
browsers find each other.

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
  titlemenu.js   the title screen's rows, in order, by id (pure)
  gl.js          WebGL2 helpers
  renderer.js    sprite batch, framebuffers, post-process and present shaders
  procgen.js     all art, drawn in code as palette indices; atlas layout; the cage pitch
  scene.js       camera, draw order, lights; the cage's front fence
  ui.js          HUD, menus, bitmap text
  input.js       keyboard and gamepad: the key table built from the bindings, key capture for
                 the CONTROLS screen, gamepad rumble
  keys.js        key bindings: the defaults, names, refusals and swaps, saving with a strict
                 validator, the key names every hint shows
  touch.js       touch controls: the stick and buttons (a pad for player 1), menu taps and
                 swipes, the hidden text field for names
  audio.js       WebAudio synthesis: kick, whistle, crowd, goal jingle; the music, effects and crowd volumes;
                 plays the music (which piece, crossfades, fades into a match)
  music.js       the title and menu music: two chiptune scores (a small tracker format) and their renderer
  stats.js       match stats for the result screen (possession, passes, player of the match)
  commentary.js  the commentary ticker: every line built at kick-off, picked per event
  records.js     records and achievements: what counts, saving with a strict validator
  settings.js    the settings and their saving
  share.js       sharing a result: the lines, the text, the share sheet or the clipboard
  replay.js      goal replays: a ring of the last 6 s of frames (the frame layout), playback
  weather.js     weather and time of day: physics multipliers, pitch look, particles, light
                 (and the cage's: always CLEAR, the INDOOR hall light)
  online/        online play (the title's ONLINE): net.js the WebSocket to a relay (the page's
                 own server, else the cloud relay), the protocol check, the round trip
                 between the players and which path the inputs take; rtc.js the direct link
                 between the two browsers (one WebRTC data channel, the relay passing its
                 signalling); rollback.js both computers run the match (numbered inputs both
                 ways with an input delay, prediction, rollback and re-simulation, the eased
                 clock and the stall, time sync, state hashes and the host's resync);
                 state.js the match state codec it saves, restores and resyncs with; snap.js
                 the older snapshot mode (ONLINE_MODE 'snap' in main.js: the host's snapshots,
                 60 a second, and the guest's input); ui.js / screens.js the lobby (VERSUS /
                 TOGETHER VS CPU)
  sim/           the game itself, no DOM or GL (runs under Node for the balance test)
    match.js     rules, players, ball physics
    pens.js      penalty shoot-outs (opt-in: cup ties, the SHOOT-OUTS setting) and a
                 penalty in a match (opt-in: the FOULS setting)
    freekick.js  a free kick's set-up and its first touch, a pass or a shot (the FOULS setting)
    ai.js        formations, steering, pass/shoot/tackle scoring, keepers
    defs.js      shared constants and helpers
    rng.js       seeded random numbers
  career/        career mode; everything but ui/screens is pure logic and runs under Node
    data.js      clubs, kits, names, calendar labels, economy constants
    model.js     ratings, overall, player values, attributes -> engine numbers, development
    schedule.js  league and cup fixtures, table, shoot-outs
    flow.js      every career action: new career, line-up, transfers, rounds, season end
    extras.js    injuries, bans, contracts and academy constants
    save.js      localStorage save (format v2; v1 saves are upgraded) with a strict validator
    ui.js        career screens' input and navigation
    screens.js   career screens' drawing
    story.js     the career story's engine: what arrives on the phone, replies, bets, which
                 scene and front page a round brings (pure; never draws from the career's
                 random stream)
    story_defs.js   its contract: senders, effects and their limits, text budgets, the facts
                 a message can be fired by
    msgs_pro_a.js, msgs_pro_b.js, msgs_mgr.js   the messages (a pro's, a manager's)
    msgs_rival.js, msgs_rival_mgr.js     the rival's messages, and what is said about him
    msgs_awards.js, msgs_awards_mgr.js   the messages about the month, the milestones and
                 the awards night
    pages.js, page_draw.js   the front pages of THE GAZETTE and their drawing
    scenes.js, scene_*.js    the milestone scenes: the shared drawing kit, one file a scene
    awards.js, night_draw.js   the awards night: its speeches and titles, and its drawing
    story_ui.js, story_screens.js   the phone, a message, a front page, a scene and the
                 awards night: input and drawing
  teams/         club teams (and the countries) for 1 player / 2 players
    data.js      the 16 clubs, two leagues, kits and fixed squads; the countries appended (ids 16-31)
    nations.js   the 16 countries: names, codes, stars, kits, squads (from tools/gen_nations.mjs)
    flags.js     the countries' 12x9 flags, drawn in code
    teams.js     the user's edits (names, codes, line-ups, tactics), saving, match setup
    ui.js        team screens' input and navigation
    screens.js   team screens' drawing
  saves.js       save files (EXTRAS -> SAVES): the registry of stored keys with their decoders,
                 building a file, checking one key by key, writing with rollback (pure)
  extras/        EXTRAS: records, achievements, settings, controls and saves screens
    files.js     the browser side of SAVES: the download, the hidden file chooser, a dropped
                 file, the restart
    ui.js        input and navigation
    screens.js   drawing
  tournament/    the SUMMER CUP and the NATIONS CUP
    logic.js     the draw, fixtures, tables, knockouts, results and the save (pure, runs under Node)
    ui.js        input and navigation
    screens.js   drawing
  training/      EXTRAS -> TRAINING: the tutorial and the drills
    logic.js     the steps and drills, run on the match each tick (pure, runs under Node)
    ui.js        the menu, pause, result and records
    screens.js   drawing: the menu and the drill HUD
  challenge/     EXTRAS -> CHALLENGES: the twelve scenarios and the daily challenge
    logic.js     the scenarios as data, the daily from the UTC date, the match options, the stars (pure, runs under Node)
    ui.js        the list, the brief, pause, result and records
    screens.js   drawing: the list, the brief, the target line, the pause and result panels
  moments/       the title's MOMENTS: eleven story scenes and the day's Moment
    logic.js     the scenes as data, the day's scene from the UTC date, placing the players, watching the match, the stars (pure, runs under Node)
    save.js      the best stars, the day's stars and the day streak (floodlight-fives.moments.v1)
    ui.js        the list, the brief, a scene's pause and result, SHARE
    screens.js   drawing: the list, the brief, the scene's HUD and panels
server/          online play's server (npm run server; not part of the cached app)
  server.mjs     serves the game's files and pairs two players in rooms of 2 (4-letter codes)
  ws.mjs         a minimal WebSocket (RFC 6455): handshake, frames, masking, ping, close
relay/           the cloud relay: a Cloudflare Worker (not part of the cached app; see Online)
  room.js        the Worker's fetch and the Room Durable Object (pure: runs under Node in tests)
  worker.js      the Worker's entry: room.js with the Workers runtime's classes
  wrangler.jsonc its Cloudflare configuration (the ROOM binding, the SQLite migration)
assets/
  atlas.json     art override: where the generated players sit in atlas.png
  atlas.png      the generated players, eight kits
  social.png     the link preview picture (1200x630; tools/make_social.mjs; not cached offline)
  ASSETS.md      asset log
tools/
  playtest.mjs         headless browser acceptance test
  sim_matches.mjs      difficulty and balance test
  sim_fingerprint.mjs  bit-exact regression of 1-player, 2-player and demo matches
  difficulty_calibrate.mjs  plays the 5 club-match levels against the old 3 and checks the bands
  pens_calibrate.mjs   shoot-out conversion and save rates against their bands
  engine_test.mjs      engine checks: career hooks (player lock, stats, profiles), auto-switch, shoot-outs, skill moves, weather, feel, co-op, drills, the cage, fouls, fatigue, tactics and substitutions
  fouls_measure.mjs    fouls, free kicks and penalties per match, CPU v CPU and a dribbling human (npm run measure:fouls)
  stamina_measure.mjs  fatigue over a full match by role, a sprinter and a mixed player (npm run measure:stamina)
  subs_measure.mjs     the CPU's substitutions in club 1P matches with a scripted human (npm run measure:subs)
  feel_measure.mjs     space on the ball and passing: a scripted human v each level, feel off / on (npm run measure:feel)
  shot_measure.mjs     corner shots from 90 to 250 px against each keeper, and the long-shot targets (npm run measure:shots)
  career_test.mjs      career logic: rules, economy, saves, whole 5-season careers
  career_calibrate.mjs plays thousands of matches and checks the career model's bands
  career_season_sim.mjs whole simulated manager careers with and without injuries and bans (npm run measure:career)
  ws_test.mjs          the online server's WebSocket framing (npm run test:ws)
  snap_test.mjs        online play's snapshot layout, the protocol check and net.js's connection, under Node (npm run test:snap)
  rollback_test.mjs    online rollback under Node: the state codec (coverage, round trips, hidden classes), two peers through a fake link, stalls, desync recovery, time sync, the input delay, a link that loses, repeats and reorders, cost (npm run test:rollback)
  direct_test.mjs      online play's direct link under Node, with a fake clock, relay and WebRTC: the link, its signalling, the path the inputs take, doubt, a dead link, the retries (npm run test:direct)
  rollback_modes.mjs   its match modes and seeded human-like inputs
  relay_test.mjs       the cloud relay under Node with fakes of the Workers runtime (npm run test:relay; --live <ws url>)
  online_test.mjs      online play end to end: the server on 127.0.0.1 and a host and a guest page (through the relay, then over a direct link between the two pages)
  menu_rows.mjs        shared by the browser suites: the title's and EXTRAS' rows found by id, never by number
  playtest_career.mjs  headless browser run through every career screen
  gen_teams.mjs        made the club squads in src/teams/data.js (run once, fixed seed)
  gen_nations.mjs      made the countries' squads in src/teams/nations.js (run once, fixed seed)
  teams_test.mjs       club teams logic: data rules, kits, edits, saves, match setup
  playtest_teams.mjs   headless browser run through the team screens and club matches
  records_test.mjs     records, achievements and settings logic, decoder fuzz
  replay_test.mjs      goal replays: frame layout, ring, interpolation, a real goal replayed
  playtest_extras.mjs  headless browser run: EXTRAS screens, stats page, commentary, records
  playtest_pwa.mjs     manifest, icons, service worker, offline start, precache list
  playtest_controls.mjs the CONTROLS screen and key bindings: rebinding, refusals, swaps, hints, matches, rumble
  playtest_saves.mjs   save files: the pure module under Node, then export, import, refusals and taps in Chromium
  playtest_music.mjs   the title and menu music: the scores, rendering, which piece plays where, fades, MUSIC OFF
  tournament_test.mjs  SUMMER CUP and NATIONS CUP logic: draw, tables, tie-breaks, knockouts, whole cups, save decoder fuzz
  playtest_tournament.mjs headless browser run through both cups' screens and their matches
  training_test.mjs    training logic: tutorial step rules, drill scoring, gate geometry, slalom timing
  playtest_training.mjs headless browser run through TRAINING: the tutorial, every drill, results
  challenge_test.mjs   challenge logic: the scenarios' options and stars, the daily's seed, records, the engine's start, the CPU bot's star rates
  challenge_bot.mjs    the scripted human that play-tests the challenges headless
  playtest_challenge.mjs headless browser run through CHALLENGES: list, briefs, a challenge played, result, daily, taps
  make_icons.mjs       renders icons/ from the code-drawn art (Playwright)
  make_social.mjs      renders assets/social.png, the link preview, from a frame of the game (Playwright)
  share_test.mjs       sharing under Node: the lines, the text, every outcome of share() with fakes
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

The menu screens (career, teams, EXTRAS, TRAINING's menu, the SUMMER CUP) use a larger 400×225 view with the same pixel font,
so they show at 80% of the match's size and have room for wider columns. They are drawn
unlit in palette colours, and have their own whole-number scale and letterbox. The title,
matches and in-match panels stay at 320×180. The CRT effect (SETTINGS → SCREEN EFFECTS) works in both views.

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

node tools/sim_fingerprint.mjs   # non-career matches still bit-identical (73 cases)
npm run test:engine              # engine career hooks, auto-switch, shoot-outs, skill moves, weather and feel, about 25 seconds
npm run measure:feel             # space on the ball / passing evidence per level, feel off v on (no bands), about 10 seconds
npm run test:career              # career logic, about 2 minutes
npm run test:career-control      # a pro's CONTROL choice on the screens (own player / whole team), in Node
npm run lint:story               # the career story's messages, front pages and speeches against their contract
npm run test:story               # the career story's engine (the phone, bets, scenes, front pages, the rival, the awards), about two minutes
npm run test:story-ui            # the phone, the scenes and the awards night on the screens, in Node
npm run calibrate                # career model bands, about 30 seconds on 10 cores
npm run measure:career           # 3-season manager careers with and without injuries/bans (no bands), about 5 minutes on 10 cores
npm run calibrate:difficulty     # the 5 difficulty levels' bands, about 30 seconds on 10 cores (--vs-cpu: fatigue and tactics on)
npm run calibrate:pens           # shoot-out conversion and save rates, a few seconds
npm run measure:fouls            # fouls and penalties per match (no bands), about a minute
npm run measure:stamina          # fatigue over a full match by role (no bands), about 10 seconds
npm run measure:subs             # the CPU's subs a match, their minute and the stamina of the man taken off (no bands), a few seconds
npm run measure:shots            # corner shots from 90 to 250 px against each keeper: goals, where he is as the ball passes him, the spec's targets MET / MISSED
npm run test:career-ui           # every career screen in headless Chromium, a few minutes
npm run test:teams               # club teams logic
npm run test:teams-ui            # the team screens and club matches in headless Chromium
npm run test:records             # records, achievements and settings logic, under a second
npm run test:replay              # goal replay recording and playback, under a second
npm run test:extras              # EXTRAS, stats page, commentary, records in headless Chromium
npm run test:pwa                 # installable app: manifest, icons, service worker, offline
npm run test:tournament          # SUMMER CUP logic, whole cups on the real engine, save fuzz, a few seconds
npm run test:tournament-ui       # the SUMMER CUP screens and cup matches in headless Chromium
npm run test:training            # training logic: tutorial steps, drill scoring, under a second
npm run test:training-ui         # TRAINING in headless Chromium: the tutorial, every drill
npm run test:challenge           # challenge logic and the CPU bot's star rates, about 40 seconds
npm run test:challenge-ui        # CHALLENGES in headless Chromium: list, brief, a challenge, result, daily
npm run test:moments             # Moments: every scene and 1100 days of the day's Moment played by scripted players, the judge, locks, the save, the streak (Node, about 5 s)
npm run test:moments-ui          # MOMENTS in headless Chromium: list, lock, brief, scenes, retry, result, share, the day's Moment, a phone (under a minute)
npm run test:touch               # touch controls in headless Chromium (phone-sized, hasTouch)
npm run test:controls            # the key bindings: CONTROLS screen, rebound keys in matches, hints, rumble
npm run test:saves               # save files: export, import, refusals, rollback, taps (Node checks, then Chromium)
npm run test:music               # the title and menu music; writes .playtest/music/title.wav and menus.wav
npm run test:ws                  # the online server's WebSocket framing, under a second
npm run test:snap                # online play's snapshots (co-op, shoot-outs, fouls), the protocol check, net.js's relays and ping
npm run test:rollback            # online rollback: the state codec, two peers through a fake link, desync recovery, the input delay, a lossy link, cost (Node, about a minute)
npm run test:direct              # online play's direct link: its signalling, the path the inputs take, a dead link, the retries (Node with fakes, a few seconds)
npm run test:relay               # the cloud relay (relay/) under Node, no network, under a second
npm run test:online              # online play: the server on 127.0.0.1:8157 and two pages, host and guest (the relay's way, then a direct link)
npm run test:share               # sharing: the lines and every outcome of share() with fakes (Node, instant)
npm run icons                    # re-render icons/ (only when the art changes)
npm run social                   # re-render assets/social.png, the link preview (only when the art changes)
```

Each browser suite serves the folder on its own port (8137 `test`, 8139 `test:career-ui`,
8145 `test:teams-ui`, 8147 `test:pwa`, 8148 `icons`, 8149 `test:extras`, 8151
`test:tournament-ui`, 8153 `test:training-ui`, 8155 `test:touch`, 8159 `test:controls`, 8161 `test:saves`, 8163 `test:challenge-ui`, 8165 `test:music`, 8167 `test:moments-ui`; `test:online` runs the game
server on 127.0.0.1:8157 and a plain server on 127.0.0.1:8158) and stops the server when it is done.
Screenshots of the new suites go to `.playtest/extras/`, `.playtest/pwa/`,
`.playtest/tournament/`, `.playtest/training/`, `.playtest/controls/`, `.playtest/saves/`, `.playtest/challenge/`, `.playtest/moments/` and `.playtest/music/`.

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
- No offside, and restarts other than free kicks are simple resets, by design. Fouls are
  lenient and give no cards (the FOULS setting turns them off).
- Online play is for two players. They meet through the cloud relay (its free plan allows
  about 4.5 hours a day, in total, of matches that have to go through it) and play over a
  direct link where their networks allow one; where they do not, the match goes through the
  relay, which for some providers is a long way round (see The relay). On a Wi-Fi with no
  internet, the host's computer runs `npm run server` (see Online).
- Career mode has injuries, suspensions (from bookings drawn after each match, not shown
  as cards on the pitch), contracts and a youth academy, but no loans and no substitutions
  during a match. One save slot.
