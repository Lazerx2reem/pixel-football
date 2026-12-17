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
