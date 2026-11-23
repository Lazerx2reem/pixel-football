# Asset log

## Status: players are generated art, the rest is drawn in code

On 2 December 2026 the players were generated through the fal MCP server and are in the
game (`assets/atlas.png`, `assets/atlas.json`). One player was generated; the other seven
kits are that player recoloured by the build script.

- 12 images generated, 11 in use (10 sheets and the reference they were made from),
  1 rejected (the title emblem).
- Spend: **$1.80** at the listed rate (12 × $0.15), of a $5 limit set by the owner. This
  is rate × count; the fal dashboard has the actual charge.

Everything else (ball, goal, crowd, towers, emblem, pitch, font) is still drawn by
`src/procgen.js`, and so are the players when `assets/atlas.json` is empty or the game is
loaded with `?procedural`.

## Models and prices

Looked up through the fal MCP on 2 December 2026 (`recommend_model`, `get_pricing`). These
are the rates fal reported for this account; they are not a quote for a finished job.

| Use | Endpoint | Rate |
|-----|----------|------|
| Reference player, emblem (text to image) | `fal-ai/nano-banana-pro` | $0.15 per image |
| Animation sheets (edit from the reference) | `fal-ai/nano-banana-pro/edit` | $0.15 per image |
| Cheaper fallback for both | `fal-ai/nano-banana-2`, `fal-ai/nano-banana-2/edit` | $0.08 per image |

Why these: fal's published game-asset recipe (`fal-gamedev`) is written for Nano Banana Pro
and its edit endpoint. `recommend_model` names `google/nano-banana-2.1` as the current
default, but fal bills it in usage units ($1 per unit), so a per-image price cannot be
worked out before running it. It was not used.

Background removal is done by `tools/build_atlas.py`, so no fal call is needed for it.

## What was generated

One player is generated; the other seven kits are recolours, so every kit has exactly the
same frames.

| File in `assets/raw/` | Endpoint | Content |
|-----------------------|----------|---------|
| `player_base.png` | text to image | the reference player (not packed, only fed to the edits) |
| `player_act_down.png`, `_up`, `_side` | edit | idle A, idle B, kick wind-up, kick strike |
| `player_run_down.png`, `_up`, `_side` | edit | four-frame run cycle |
| `player_slide_down.png`, `_up`, `_side` | edit | standing, slide tackle A, slide tackle B, spare |
| `player_cheer.png` | edit | standing, arms-up cheer A, cheer B, spare |
| `rejected/title_emblem.png` | text to image | title-screen crest, not used |

The ball, goal, crowd, tower and pitch stay procedural: they are either too small for
generated art to help (the ball is 6×6) or tied to gameplay geometry (goal, pitch).

**Player size.** The model draws this character about 32 art pixels tall. Reduced to the
game's original 16×16 cell it lost its face and looked worse than the code-drawn sprite,
so generated player sheets use 24×24 cells (the figure stands 20 pixels tall). The game
reads the cell size from the atlas; the code-drawn players are still 16×16. This changes
how big players look on the pitch, not the simulation.

## Generation log

One row per fal call, all on 2 December 2026, all 1:1 at 1K, one image each. No seed was
set; the fal request id identifies each call. Cost is the listed rate.

| # | Asset | Model | Prompt | fal request id | Cost | Verdict |
|---|-------|-------|--------|----------------|------|---------|
| 1 | reference player | `fal-ai/nano-banana-pro` | reference prompt below | `01a235dc-3470-77a1-9c43-e2bc150caec8` | $0.15 | used as the reference for every sheet |
| 2 | title emblem | `fal-ai/nano-banana-pro` | emblem prompt below | `01a235dc-342d-7613-aca7-ddf2b60c474f` | $0.15 | rejected: a small ball in a wide navy ring, darker and harder to read at 24×24 than the code-drawn emblem |
| 3 | run, side | `fal-ai/nano-banana-pro/edit` | sheet prompt, side / run | `01a235dd-61c0-7b42-9ad7-a89a1bdaa6ba` | $0.15 | accepted. Three-quarter view, not a strict profile; frames 1 and 3 show the same leg forward |
| 4 | act, down | `fal-ai/nano-banana-pro/edit` | sheet prompt, down / act | `01a235de-76de-7e63-b37c-4e1b08bcb8cf` | $0.15 | accepted |
| 5 | act, up | `fal-ai/nano-banana-pro/edit` | sheet prompt, up / act | `01a235de-76e3-7d51-ad5c-099b6019eb79` | $0.15 | accepted |
| 6 | act, side | `fal-ai/nano-banana-pro/edit` | sheet prompt, side / act | `01a235de-7655-7a80-858f-264cba17236e` | $0.15 | accepted |
| 7 | run, down | `fal-ai/nano-banana-pro/edit` | sheet prompt, down / run | `01a235de-76d1-7030-a2b3-519fd443e369` | $0.15 | accepted |
| 8 | run, up | `fal-ai/nano-banana-pro/edit` | sheet prompt, up / run | `01a235de-7691-7e50-983c-1956107b918f` | $0.15 | accepted |
| 9 | slide, down | `fal-ai/nano-banana-pro/edit` | sheet prompt, down / slide | `01a235de-7678-70a0-96cc-2fc7e9f027d0` | $0.15 | accepted |
| 10 | slide, up | `fal-ai/nano-banana-pro/edit` | sheet prompt, up / slide | `01a235de-76c4-76e2-9cf1-818fca596b46` | $0.15 | accepted |
| 11 | slide, side | `fal-ai/nano-banana-pro/edit` | sheet prompt, side / slide | `01a235de-767c-70b3-ade9-f4018591e7b7` | $0.15 | accepted |
| 12 | cheer | `fal-ai/nano-banana-pro/edit` | sheet prompt, down / cheer | `01a235de-7d70-7a52-a9c4-0157a8703242` | $0.15 | accepted |
| | | | | **Total** | **$1.80** | |

## What is drawn in code

The player rows below are the fallback; the game currently shows the generated players.

| Asset | Size in atlas | Notes |
|-------|---------------|-------|
| Outfield players, 3 looks per team | 192×48 each (12×3 cells of 16×16) | rows: facing down, up, right (left is mirrored). cols: idle 2, run 4, kick 2, tackle 2, celebrate 2 |
| Keepers, 1 per team | 192×48 each | same layout |
| Ball | 4 frames of 6×6, and 4 of 8×8 for when it is in the air | rolling loop |
| Goal with net | 16×80 | |
| Crowd | 3 frames × 4 variants of 16×16 | 3-frame loop, speed follows the match |
| Floodlight tower | 12×56 | |
| Title emblem | 24×24 | |
| Pitch layer | 576×352 | mowing stripes, markings, boards, stands |
| Font, shadows, markers | small | 6×8 bitmap font, ASCII 32–95 |

All of it is authored as indices into the 32-colour palette in `src/palette.js`.

## Rebuilding or replacing the art

1. Put raw images in `assets/raw/` under the names in `tools/atlas_manifest.json`.
2. Run `python3 tools/build_atlas.py --contact`. For each raw image it removes the
   background (flood fill from the border, then a two-pixel fringe shave), slices the grid,
   snaps every pixel to the game palette, scales it down (each target pixel takes the most
   common colour of the block it covers, with dark colours weighted up so outlines and
   eyes survive), completes the one-pixel outline and packs `assets/atlas.png` +
   `assets/atlas.json`. The game loads that by itself.
3. Open `assets/raw/_contact.png` and read the report (frames, colours used, coverage,
   frames that did not fit). A kit is only built once all ten of its sheets are present.
4. Add a row to the log for every fal call.

`tools/atlas_manifest.json` says how the sheets map to the game:

- `kit0` is assembled from the ten `player_*` sheets. Each part lists, frame by frame,
  the cells it fills (`[column, row]` in the 12×3 sheet). `ref` names the frames that
  stand upright; they set the scale, so every sheet ends up the same size whatever size
  the model drew it. `stand` is the standing height in game pixels and `size` the sheet
  size (288×72 is 24-pixel cells).
- `kit1` to `kit7` are `kit0` with palette colours swapped (`remap`, names from
  `src/palette.js`): shirt `SKY`/`BLUE`, shorts `WHITE`/`CHALK`, skin `SKIN`/`TAN`,
  hair `BROWN0`/`BROWN1`.

`assets/raw/` is in `.gitignore`: the raw downloads are on this machine only and are not
shipped. Without them the atlas cannot be rebuilt, only regenerated (the fal result URLs
expire). To go back to procedural art, run the script with an empty `assets/raw/`, or load
the game with `?procedural`.

### Prompts

Reference player (`fal-ai/nano-banana-pro`, `aspect_ratio` 1:1, `resolution` 1K):

> Generate a single character only, centred on a plain solid magenta (#FF00FF) background.
> A tiny retro pixel art sprite in the style of 16-bit console football games: very low
> resolution, large chunky square pixels, flat colours with one darker shade each, dark
> outline, no anti-aliasing, no gradients. A five-a-side football player: bright blue
> short-sleeved shirt, white shorts, white socks, black boots, short brown hair, light
> skin. Big head and short body so the figure still reads when it is 16 pixels tall. Seen
> from a slightly raised three-quarter overhead camera, standing idle, facing the viewer,
> full body from head to boots. No ball, no shadow, no text, no magenta on the character.

Animation sheets (`fal-ai/nano-banana-pro/edit`, `image_urls` = the reference player,
`aspect_ratio` 1:1, `resolution` 1K). Every prompt is this frame with the direction and
the four poses filled in:

> Create a 4-frame pixel art sprite sheet of this character, arranged in a 2x2 grid on a
> plain solid magenta (#FF00FF) background. Top-down three-quarter overhead view, as in a
> classic top-down football game. [DIRECTION]. Frame 1 (top-left): [A]. Frame 2
> (top-right): [B]. Frame 3 (bottom-left): [C]. Frame 4 (bottom-right): [D]. All four
> frames show the character from exactly the same angle and at the same size, each one
> centred in its quarter with clear magenta space around it. Same character design, same
> chunky low-resolution pixel style, same pixel size and same colours as the reference. No
> ball, no shadows, no text, no grid lines.

| Direction | `[DIRECTION]` |
|-----------|---------------|
| down | The character faces the viewer; we see the front and the face |
| up | The character faces directly away from the viewer; we see the back in all four frames |
| side | The character is in side profile facing the RIGHT edge of the image in all four frames |

| Sheet | A | B | C | D |
|-------|---|---|---|---|
| act | standing relaxed | standing, body one step lower as if breathing out | kicking leg drawn back, arms out for balance | kicking leg swung through at full stretch |
| run | running, one leg forward and the other back | running, legs passing under the body | running, the opposite leg forward | running, legs passing under the body |
| slide | standing relaxed | slide tackle, dropping low with one leg reaching forward | slide tackle at full stretch along the ground | getting back up |
| cheer (down only) | standing relaxed | both arms straight up, feet on the ground | both arms straight up, jumping | standing relaxed |

Emblem (`fal-ai/nano-banana-pro`, 1:1, 1K):

> Pixel art game icon on a plain solid magenta (#FF00FF) background: a round football club
> crest, white football with dark navy panels inside a navy ring, bold simple shapes, very
> low resolution with large chunky square pixels, flat colours, dark outline, no text, no
> anti-aliasing. It must still read at 24 by 24 pixels.

The prompts sent differed from this table only in small wording (the up sheets repeat
"BACK VIEW" in every frame, the side sheets say which edge a leg points to). The exact
text of each call is in the fal request history under the ids in the log.

### Known limitation

A `pitch` region replaces the whole 576×352 pitch layer, markings included. The line
positions are gameplay geometry (`FIELD`, `GOAL`, `AREA_R` in `src/config.js`), so a
generated pitch has to be painted to those exact coordinates or the lines will not match
the rules. Loading generated grass as a tile underneath the code-drawn markings is the
better route and is not implemented.
