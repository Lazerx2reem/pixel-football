# Phase 8.4: sharing (ships with 8.1, v32)

Why: the daily challenge is the same for everyone on a day, and nobody can tell a friend about it.

## What
- **`src/share.js`**, the only place that shares:
  - `GAME_URL` the public Pages address.
  - `shareText(line)` -> the line, a newline and the address.
  - `share(line)` -> a Promise of `'shared' | 'copied' | 'cancelled' | 'failed'`; never throws or rejects. It must be called inside a key press or tap. `navigator.share` on touch devices that have it, otherwise the clipboard, otherwise `'failed'`.
  - `dailyLine('2026-12-17', 2)` -> `FLOODLIGHT FIVES DAILY 17 DEC - 2/3 STARS`; `challengeLine(name, stars)` for the twelve; `momentLine(name, stars)` for 8.2.
- **The result panel of a challenge** gets a SHARE row under its usual choice. The usual choice stays selected, so ENTER does what it does today; DOWN reaches SHARE. Tappable. The panel then says COPIED - PASTE IT TO A FRIEND, or COULD NOT SHARE. Cancelling says nothing. Shown with 1 star or more.
- Browsers only allow sharing inside the user's own event: use `input.onActivate`, as SAVES does. `main.js` clears it outside EXTRAS today; allow it on this panel as well, and make sure it can never stay set during play. A pad button may not count as such an event: say so on the panel, as SAVES does.
- **Privacy:** nothing is sent by the game. The text holds the result and the public address only: no names, no ids, no tracking parameters.
- **Link preview:** `index.html` gets Open Graph and Twitter card tags (title, description, image, absolute addresses) and an `assets/social.png` of 1200x630 rendered from the game itself by a small tool (no paid art). Not in the offline cache; test:pwa knows that.
- **Small fixes while there:** the ONLINE help text in EXTRAS still says ON THE SAME WI-FI (online works from anywhere now); README still says CHALLENGES is greyed out.

## Checks
Node checks for the lines and every outcome of `share` with fakes; test:challenge-ui grows checks for the row, copy, failure, cancel, tap, and `onActivate` cleared when play starts; test:pwa; test:extras for the help text. Look at the social image.

## Decisions taken
- **The lines:** `challengeLine` gives `FLOODLIGHT FIVES CHALLENGE LATE SHOW - 3/3 STARS`, `momentLine` `FLOODLIGHT FIVES MOMENTS THE FINAL - 1/3 STARS`. Stars are clamped to 0..3; a bad date or an empty name is left out rather than shown wrong.
- **`share(line, nav)`:** an optional second argument stands in for `navigator` (the Node fakes). `share(line)` is the interface everyone else uses.
- **A touch device** is `navigator.maxTouchPoints > 0`. A desktop browser that has `navigator.share` still gets the clipboard: a paste into a chat is what a desktop player expects. If `canShare({ text })` says no, or the sheet is refused for any reason other than the user closing it (AbortError), the clipboard is tried, then `'failed'`.
- **The message after a share** stands in the SHARE row for 4 s: COPIED - PASTE IT TO A FRIEND (green), COULD NOT SHARE (salmon), and **SHARED** (green) after the share sheet finishes, which the spec did not name. A closed sheet says nothing.
- **The rows:** with 1 star or more the bottom of the panel is RETRY / SHARE / ESC - BACK, 11 px apart. The selected row reads `ENTER - RETRY` or `ENTER - SHARE` between yellow `>` `<`; the other row is just RETRY or SHARE. UP and DOWN both swap the two. With 0 stars the panel is exactly as before.
- **Taps:** a tap on SHARE shares from the touchend, whatever is selected. Any other tap makes RETRY the selection and then works as before: RETRY retries, BACK goes back, and a tap off the prompts still retries. If a tap on SHARE ever reaches the queue (before the panel takes OK), it is a DOWN, so it can never retry.
- **The hook** is set by `challengeUi.updateMatch` only while the panel takes OK (OK_GUARD after it shows) and has a star. It is cleared on the frame the panel goes. main.js keeps a hook off EXTRAS only when `challengeUi.sharing(m)` is true.
- **The social image** is a 320x180 frame drawn with the game's renderer: the attract match dimmed, the emblem, FLOODLIGHT FIVES at 3x and two lines on a panel. It is scaled 4x and cropped to 1200x630. The picture is staged on the attract match (positions only, in that throwaway page): eight outfield players on the open grass around the words, the keepers out of view, and the ball at the feet of a BLUES forward on the right. The tool fails if a player or the ball would sit under any text, or the ball under the panel. It uses the game's own art (atlas.png), not `?procedural`, so the picture looks like the game.
