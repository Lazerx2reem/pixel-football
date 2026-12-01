# Phase 6.7a: menu music (build spec)

Read `ROADMAP.md` first: its "Working rules" and the "Phase 6" section apply. Step 1 (docs/specs/phase6-1-settings-controls.md) is done: src/audio.js already has a `music` bus under `master`, set by the MUSIC setting (0..10, default 6), with no sources yet. This step gives it music. Goal celebrations (the other half of step 7) are a separate engine step; do not touch the match engine. The spec fixes the decisions; the builder reads the code and fills in the detail. Append a short "Decisions taken" list at the end of this file.

## The user's choice
"Chiptune, menus only, with a MUSIC volume." No music during play.

## 1. The music
- **Two original pieces,** composed for this game (do not reproduce or imitate any existing game's or song's melody):
  - **TITLE:** upbeat, floodlit-Saturday energy, about 30-45 s before it loops;
  - **MENUS:** calmer and quieter, the same key family so a crossfade sounds fine, about 30-45 s.
- **The sound:** chiptune voices only: two pulse/square leads (one can be a 25% pulse), a triangle bass, and noise percussion (kick, snare, hat as short filtered noise). No samples, no external files.
- **The score lives in code** as compact data (a small tracker format: notes as strings or arrays per channel, a tempo, a pattern order). Keep it readable, so the music can be changed later.
- **Seamless loops:** each piece is a whole number of bars; the rendered buffer loops with no click (the loop point lands where every voice is at a note boundary with a short release, or the tails wrap around into the buffer's start).

## 2. Rendering and playing
- **Render each piece once** into an `AudioBuffer`, after the sound unlocks (`Sfx.unlock`, the first key, tap or pad press). Either an `OfflineAudioContext` with oscillator and noise nodes, or direct synthesis into a `Float32Array` (simple and deterministic); builder's choice, say which.
- **Never jank a frame:** rendering must not block the main thread for more than a few milliseconds at a time (an `OfflineAudioContext` renders off the main thread, but creating thousands of nodes at once does not; direct synthesis can be spread over several frames). The title's "60 fps" check must still pass. Render TITLE first (it is needed first), then MENUS.
- **Playing:** each piece is a looping `AudioBufferSourceNode` through its own gain into the `music` bus. Nothing is created per frame.
- **Which piece plays,** from the screen (src/main.js `SCREEN`, main.js:37):
  - TITLE: the title piece;
  - CAREER, TEAMS, EXTRAS, TOURNAMENT, ONLINE (the lobby): the menu piece;
  - TRAINING: the menu piece on its menus, silent while a drill or the tutorial is being played (check how src/training/ui.js tells them apart);
  - MATCH (including the pause panel, replays, the result panel and an online match): silent.
- **Changes:**
  - title to menus and back: a crossfade of about 1 s;
  - into a match or a drill: a fade-out of about 0.5 s, then the source is stopped (no CPU used during play);
  - back to menus after a match: the menu piece starts again from its beginning with a short fade-in;
  - a piece that is already playing keeps playing across menu screens (moving between EXTRAS and CAREER does not restart it).
- **The API:** one call per frame from main.js, for example `sfx.music(TRACK.MENU)`, that only acts when the wanted track changes. It is a cheap compare, with no allocation per frame (matches must stay allocation-free).
- **Volume and mute:** the MUSIC setting already sets the bus. At MUSIC 0 nothing plays (do not start sources; start them when the level goes above 0). M mutes everything through `master` as today. Check that the default MUSIC 6 sits under the effects (blips, whistle) and does not drown them: the menu piece about 3 dB quieter than the title piece.
- **Tab hidden:** follow what the game does today (the context keeps or suspends as now); the music should not pile up or restart oddly when the tab comes back.
- **No sound support** (`Sfx.failed`, no `AudioContext`): nothing happens and nothing throws.

## 3. Where the code goes
- A new module (for example `src/music.js`) holds the score data and the renderer; `src/audio.js` holds the playing (sources, the two track gains, the crossfade). main.js only says which track it wants. Keep the header comments in the style of the other modules (what it is, the API, the rules).

## 4. Tests
- **New browser suite `tools/playtest_music.mjs`** (npm `test:music`, port **8165**). Use a test hook on `window.__pf` (`?debug`) to read the music state: the wanted track, the playing track, the track gains, whether buffers are rendered.
  - after the first key: both buffers render, with the expected length (a whole number of bars at the tempo) and non-silent content (RMS above a floor, peak below 1, no NaN);
  - the loop point is smooth (the last and first samples are close; a crude jump check);
  - title → the title piece; EXTRAS, CAREER, TEAMS, TOURNAMENT, the online lobby, the training menu → the menu piece; a match, a drill → silent (the source stopped after the fade); back on the title → the title piece;
  - MUSIC 0 → no source playing; MUSIC back to 6 → it plays; M mutes (master) and the music state stays right;
  - no per-frame allocation in a 1P match with music on (the usual method and threshold, after a warm-up);
  - the title screen still holds 60 fps while the music renders (the usual check);
  - frame_check is unaffected (no visual change), but take one title screenshot.
- **All existing suites pass.** Fingerprint 54/54 identical; sim_matches equals the reference (except us/tick). The engine is untouched.
- **sw.js:** precache the new module; **do not change VERSION** (the merge does that). README: one line on the music and the MUSIC setting.

## How to work (this lane)
- Work only in this worktree (`.worktrees/career`, branch `phase6-music`). Do not commit, do not push, do not touch the main checkout or the other worktrees.
- Two other agents run browser suites at the same time. Run **every** browser suite through the shared lock script (the path is given in your task). Node suites need no lock.
- The machine is slow. Known flaky checks: "title: 60 fps" and the per-frame allocation checks; re-run once before investigating.
- Report: what you built, the decisions, every suite's result, and anything I should listen to or look at.

## Decisions taken
(Written by the coordinator: the builder stopped at the usage limit after the code and tests were done.)
- **The pieces** (src/music.js, original): TITLE in G major, 150 bpm, 24 bars (38.4 s); MENUS in E minor, 100 bpm, 16 bars (38.4 s). Both use only the G major scale, so the crossfade sits well. Four voices each: a pulse lead (TITLE 25% duty, MENUS 50% with an echo), a second pulse playing chords as fast arpeggios, a 4-bit stepped triangle bass, noise drums (kick, snare, closed and open hat).
- **The score format:** a small tracker in code (tempo, bars, voices with envelopes and vibrato, named chords, patterns per channel, a play order); `compile()` throws a plain message naming the piece, channel and pattern.
- **Rendering:** direct synthesis into a Float32Array (deterministic; the same in a browser and under Node), sliced so each frame does about 3 ms (`renderStep`), the wanted piece first. A note's tail past the end wraps to the start, so the loop has no seam. Each piece is scaled to RMS 0.16; MENUS plays 3 dB under TITLE (`TRACK_LEVEL`).
- **Playing** (src/audio.js): `setMusic(track)` once a frame from main.js (named so because `sfx.music` is the step 1 music bus; the builder's `music()` was shadowed by it and broke boot, fixed by the coordinator). Crossfade 1 s, fade-out into a match or drill 0.5 s, fade-in 0.4 s from silence. MUSIC OFF stops the sources and renders nothing until it is turned up.
- **Screens:** the title piece on SCREEN.TITLE, silence on SCREEN.MATCH (drills and the tutorial run there too), the menu piece everywhere else.
- **test:music** (port 8165): Node checks of the scores and renderer, then the game in Chromium; it writes .playtest/music/title.wav and menus.wav. The "60 fps while the music renders" window skips the two frames around the AudioContext's creation (about 150 ms, older than the music).
