// Sharing a result (docs/specs/phase8-4-share.md): the one place the game shares anything. The
// game itself sends nothing anywhere: the text goes to the device's own share sheet or to the
// clipboard, and it holds the result and the public address only (no names, no ids, no
// tracking parameters). Pure apart from share(); Node can import it (tools/share_test.mjs).
//
//   GAME_URL                  the public address of the game (GitHub Pages)
//   shareText(line)  -> the line, a newline and the address
//   dailyLine('2026-12-17', 2)   -> 'FLOODLIGHT FIVES DAILY 17 DEC - 2/3 STARS'
//   challengeLine('LATE SHOW', 3) -> 'FLOODLIGHT FIVES CHALLENGE LATE SHOW - 3/3 STARS'
//   momentLine('THE FINAL', 1)   -> 'FLOODLIGHT FIVES MOMENTS THE FINAL - 1/3 STARS'
//   dailyMomentLine('2026-12-31', 2, 5) -> 'FLOODLIGHT FIVES DAILY MOMENT 31 DEC - 2/3 STARS - 5 DAYS IN A ROW'
//                                 (a streak under 2 days is left out)
//     (stars are clamped to 0..3; a bad date leaves the date out)
//   share(line) -> a Promise of 'shared' | 'copied' | 'cancelled' | 'failed'; it never throws
//     and never rejects. Call it inside the user's own key press or tap (input.onActivate):
//     browsers allow the share sheet, and some the clipboard, only there. On a touch device
//     with navigator.share: the share sheet ('shared'; closed by the user: 'cancelled'; any
//     other refusal falls back to the clipboard). Otherwise the clipboard ('copied'), otherwise
//     'failed'. Both are started before share() returns (no await first), so the press still
//     counts as the user's. share(line, nav): nav stands in for navigator (tests' fakes).

export const GAME_URL = 'https://lazerx2reem.github.io/pixel-football/';

const NAME = 'FLOODLIGHT FIVES';
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const STAR_MAX = 3;

export function shareText(line) {
  return (typeof line === 'string' ? line : '') + '\n' + GAME_URL;
}

function starsText(stars) {
  let n = Math.floor(Number(stars));
  if (!(n >= 0)) n = 0;
  if (n > STAR_MAX) n = STAR_MAX;
  return n + '/' + STAR_MAX + ' STARS';
}

function nameText(name) {
  return typeof name === 'string' && name ? name.toUpperCase() : '';
}

// 'YYYY-MM-DD' -> '17 DEC' ('' when it is not a real date)
function dayText(date) {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
  const y = +date.slice(0, 4), mo = +date.slice(5, 7), d = +date.slice(8, 10);
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return '';
  return d + ' ' + MONTHS[mo - 1];
}

export function dailyLine(date, stars) {
  const d = dayText(date);
  return NAME + ' DAILY ' + (d ? d + ' ' : '') + '- ' + starsText(stars);
}

export function challengeLine(name, stars) {
  const n = nameText(name);
  return NAME + ' CHALLENGE ' + (n ? n + ' ' : '') + '- ' + starsText(stars);
}

export function momentLine(name, stars) {
  const n = nameText(name);
  return NAME + ' MOMENTS ' + (n ? n + ' ' : '') + '- ' + starsText(stars);
}

// The day's Moment (src/moments/): its UTC date, the stars, and the day streak from 2 days up.
export function dailyMomentLine(date, stars, streak) {
  const d = dayText(date);
  let n = Math.floor(Number(streak));
  if (!(n >= 2)) n = 0;
  return NAME + ' DAILY MOMENT ' + (d ? d + ' ' : '') + '- ' + starsText(stars) + (n ? ' - ' + n + ' DAYS IN A ROW' : '');
}

// A touch device: the share sheet is the natural way there. (Desktop browsers that have
// navigator.share get the clipboard: a paste into a chat is what a desktop player expects.)
function touchDevice(nav) {
  return typeof nav.maxTouchPoints === 'number' && nav.maxTouchPoints > 0;
}

// The clipboard, started now: a Promise of 'copied' | 'failed'.
function copy(nav, text) {
  try {
    const cb = nav.clipboard;
    if (!cb || typeof cb.writeText !== 'function') return Promise.resolve('failed');
    return Promise.resolve(cb.writeText(text)).then(() => 'copied', () => 'failed');
  } catch (e) {
    return Promise.resolve('failed');
  }
}

export function share(line, nav) {
  try {
    if (nav === undefined) nav = typeof navigator !== 'undefined' ? navigator : null;
    if (!nav || typeof nav !== 'object') return Promise.resolve('failed');
    const text = shareText(line);
    if (touchDevice(nav) && typeof nav.share === 'function') {
      const data = { text };
      let ok = true;
      try { if (typeof nav.canShare === 'function') ok = !!nav.canShare(data); } catch (e) { ok = false; }
      if (ok) {
        let p;
        try { p = nav.share(data); } catch (e) { p = null; }
        // the user closed the sheet: cancelled (not a failure); any other refusal: the clipboard
        if (p && typeof p.then === 'function') {
          return Promise.resolve(p).then(() => 'shared',
            (err) => (err && err.name === 'AbortError' ? 'cancelled' : copy(nav, text)))
            .catch(() => 'failed');
        }
      }
    }
    return copy(nav, text);
  } catch (e) {
    return Promise.resolve('failed');
  }
}
