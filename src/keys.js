// Keyboard bindings (EXTRAS -> SETTINGS -> CONTROLS). Pure, no DOM; runs under Node.
//
// Each player has one key per action: UP, DOWN, LEFT, RIGHT, PASS, SHOOT, SPRINT, SKILL. The
// keys are KeyboardEvent.code strings ('KeyW', 'Space', 'Comma' ...), so a binding does not
// change with the keyboard layout. Saved as plain JSON under KEYS_KEY:
//   { v: 1, p1: [8 codes], p2: [8 codes] }      (in ACTIONS order)
// The decoder is strict and never throws: anything but that shape, a code that is not in
// KEY_LIST, a reserved key or a key used twice loads as the defaults.
//
// Defaults: P1 W S A D / SPACE / J / left SHIFT / L, P2 the arrows / , / . / / / ;.
// Some actions also have EXTRA keys while they keep their default and no binding of a player
// in the match uses that key: P1 C pass, V shoot, K and B sprint, and in 1-player play only
// (P2 is not playing, so these are free) ENTER and the numpad ENTER shoot, right SHIFT sprints
// and the arrows move; P2 right Shift sprint. ENTER can never be bound (it is the menu key), so
// it shoots in 1-player play whenever P1 SHOOT is on its default.
//
// Reserved (RESERVED: the global and menu keys) can never be bound: ESC, ENTER, BACKSPACE, M, T,
// F, Q, P and the backquote. A key another action uses (either player) is not refused: the two
// actions swap keys (bindKey says which).
//
// API:
//   KEYS_KEY, ACTIONS, ACTION_NAMES, NA (8), DEFAULT_KEYS, EXTRA_KEYS, MAX_LIVE, KEY_LIST, RESERVED
//   keyName(code) -> the display name ('J', 'SPACE', ',', 'R-SHIFT') or '' (not bindable)
//   defaultKeys() -> b;  copyKeys(b) -> b;  sameKeys(a, b) -> boolean
//   encodeKeys(b) -> string;  decodeKeys(text) -> b | null (strict; never throws)
//   loadKeys(storage) -> b (defaults when missing or corrupt);  storeKeys(storage, b) -> boolean
//   bindKey(b, p, a, code) -> { ok, why, swap } (b changed only when ok; swap: the other
//     action that took this action's old key, { p, a, code } or null)
//   resetKeys(b) -> b (the defaults, in place)
//   liveCodes(b, p, a, two) -> [code, extra codes...]  the keys that work for it in a match
//     (two: 2 players / co-op: both players' keys are in use); at most MAX_LIVE codes
//   extraNames(b, p, a) -> { all: [names], one: [names] } the extras that work now: in every
//     mode, and in 1-player play only (the CONTROLS screen's line; numpad ENTER counts as ENTER)
//   setBindings(b) / currentKeys() -> the bindings in use (the game's; labels follow them)
//   keyLabel(p, a, two) -> the display name of player p's key for action a (an index, or the
//     name 'up' .. 'skill'), or a = 'move': the four direction keys as one word ('WASD',
//     'ARROWS'). two: the hint is about a 2-player mode (VERSUS, co-op). In a 1-player hint (two
//     false, the default) P1 SHOOT is ENTER and P1 SPRINT is SHIFT while those extras work.
//   keysLine(p, two) -> 'WASD SPACE ENTER SHIFT L' / 'WASD SPACE J L-SHIFT L' (move, pass,
//     shoot, sprint, skill)
//   arrowsToo() -> the arrows move player 1 too in a 1-player match (the extra is live)
//   titleHelp() -> [line 1, line 2] the title screen's help (1-player keys), built once per
//     change of bindings
//   keysVersion() -> a count that moves on every setBindings

export const KEYS_KEY = 'floodlight-fives.keys.v1';

export const ACTIONS = ['up', 'down', 'left', 'right', 'pass', 'shoot', 'sprint', 'skill'];
export const ACTION_NAMES = ['UP', 'DOWN', 'LEFT', 'RIGHT', 'PASS', 'SHOOT', 'SPRINT', 'SKILL'];
export const NA = 8;
const A_UP = 0, A_DOWN = 1, A_LEFT = 2, A_RIGHT = 3, A_PASS = 4, A_SHOOT = 5, A_SPRINT = 6, A_SKILL = 7;

export const DEFAULT_KEYS = [
  ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space', 'KeyJ', 'ShiftLeft', 'KeyL'],
  ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Comma', 'Period', 'Slash', 'Semicolon'],
];

// [player, action, code, 1-player only], in the order liveCodes lists them
export const EXTRA_KEYS = [
  [0, A_PASS, 'KeyC', false],
  [0, A_SHOOT, 'KeyV', false], [0, A_SHOOT, 'Enter', true], [0, A_SHOOT, 'NumpadEnter', true],
  [0, A_SPRINT, 'KeyK', false], [0, A_SPRINT, 'KeyB', false], [0, A_SPRINT, 'ShiftRight', true],
  [0, A_UP, 'ArrowUp', true], [0, A_DOWN, 'ArrowDown', true], [0, A_LEFT, 'ArrowLeft', true], [0, A_RIGHT, 'ArrowRight', true],
  [1, A_SPRINT, 'ShiftRight', false],
];
// The most keys one action has in a match: its own and three extras (P1 SHOOT and SPRINT in
// 1-player play). src/input.js sizes its key table with this.
export const MAX_LIVE = 4;

// Global and menu keys: never bound. The value says what the key does (the refusal message).
export const RESERVED = {
  Escape: 'ESC PAUSES AND GOES BACK', Enter: 'ENTER CONFIRMS IN MENUS', NumpadEnter: 'ENTER CONFIRMS IN MENUS',
  Backspace: 'BACKSPACE GOES BACK IN MENUS', KeyM: 'M TURNS THE SOUND ON/OFF', KeyT: 'T SWITCHES THE CRT LOOK',
  KeyF: 'F IS FULLSCREEN', KeyQ: 'Q QUITS TO THE TITLE', KeyP: 'P PAUSES', Backquote: 'BACKQUOTE SHOWS FRAME TIMES',
};

// The keys that can be bound, with their names (the 6x8 font has ASCII 32..95 only).
export const KEY_LIST = [];
for (let i = 0; i < 26; i++) { const ch = String.fromCharCode(65 + i); KEY_LIST.push(['Key' + ch, ch]); }
for (let i = 0; i < 10; i++) KEY_LIST.push(['Digit' + i, String(i)]);
KEY_LIST.push(
  ['ArrowUp', 'UP'], ['ArrowDown', 'DOWN'], ['ArrowLeft', 'LEFT'], ['ArrowRight', 'RIGHT'],
  ['Space', 'SPACE'], ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['Semicolon', ';'], ['Quote', '\''],
  ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\'], ['Minus', '-'], ['Equal', '='],
  ['ShiftLeft', 'L-SHIFT'], ['ShiftRight', 'R-SHIFT'],
  ['Insert', 'INSERT'], ['Delete', 'DELETE'], ['Home', 'HOME'], ['End', 'END'], ['PageUp', 'PG UP'], ['PageDown', 'PG DN'],
);
for (let i = 0; i < 10; i++) KEY_LIST.push(['Numpad' + i, 'NUM ' + i]);
KEY_LIST.push(['NumpadAdd', 'NUM +'], ['NumpadSubtract', 'NUM -'], ['NumpadMultiply', 'NUM *'], ['NumpadDivide', 'NUM /'], ['NumpadDecimal', 'NUM .']);

const NAME = new Map(KEY_LIST);
export function keyName(code) { return typeof code === 'string' && NAME.has(code) ? NAME.get(code) : ''; }
function bindable(code) { return NAME.has(code) && !Object.prototype.hasOwnProperty.call(RESERVED, code); }

export function defaultKeys() { return { v: 1, p1: DEFAULT_KEYS[0].slice(), p2: DEFAULT_KEYS[1].slice() }; }
export function copyKeys(b) { return { v: 1, p1: b.p1.slice(), p2: b.p2.slice() }; }
export function sameKeys(a, b) {
  for (let i = 0; i < NA; i++) if (a.p1[i] !== b.p1[i] || a.p2[i] !== b.p2[i]) return false;
  return true;
}
function list(b, p) { return p === 0 ? b.p1 : b.p2; }

export function encodeKeys(b) { return JSON.stringify({ v: 1, p1: b.p1, p2: b.p2 }); }

export function decodeKeys(text) {
  try {
    if (typeof text !== 'string' || text.length > 2000) return null;
    const x = JSON.parse(text);
    if (x === null || typeof x !== 'object' || Array.isArray(x)) return null;
    // a missing player takes the defaults before the check (the check then sees the whole set)
    const out = defaultKeys();
    for (const k of Object.keys(x)) {
      if (k === 'v') continue;
      if (k !== 'p1' && k !== 'p2') return null;
      const a = x[k];
      if (!Array.isArray(a) || a.length !== NA) return null;
      for (let i = 0; i < NA; i++) if (typeof a[i] !== 'string' || !bindable(a[i])) return null;
      out[k] = a.slice();
    }
    if (x.v !== 1) return null;
    const seen = new Set(out.p1.concat(out.p2));
    if (seen.size !== NA * 2) return null;
    return out;
  } catch (e) {
    return null;
  }
}

export function loadKeys(storage) {
  try {
    if (storage) {
      const t = storage.getItem(KEYS_KEY);
      if (typeof t === 'string') {
        const b = decodeKeys(t);
        if (b) return b;
      }
    }
  } catch (e) { /* the defaults */ }
  return defaultKeys();
}

export function storeKeys(storage, b) {
  try {
    if (!storage) return false;
    storage.setItem(KEYS_KEY, encodeKeys(b));
    return true;
  } catch (e) { return false; }
}

// Bind player p's action a (index) to `code`. Refused: a reserved key (why: what it does), a key
// that cannot be bound. A key in use by another action (either player) swaps with it.
export function bindKey(b, p, a, code) {
  if (typeof code !== 'string' || !(p === 0 || p === 1) || !(a >= 0 && a < NA)) return { ok: false, why: 'THAT KEY CANNOT BE USED', swap: null };
  if (Object.prototype.hasOwnProperty.call(RESERVED, code)) return { ok: false, why: RESERVED[code], swap: null };
  if (!NAME.has(code)) return { ok: false, why: 'THAT KEY CANNOT BE USED', swap: null };
  const mine = list(b, p), old = mine[a];
  if (old === code) return { ok: true, why: '', swap: null };
  let swap = null;
  for (let q = 0; q < 2 && swap === null; q++) {
    const l = list(b, q);
    for (let i = 0; i < NA; i++) {
      if (l[i] === code && !(q === p && i === a)) { l[i] = old; swap = { p: q, a: i, code: old }; break; }
    }
  }
  mine[a] = code;
  return { ok: true, why: '', swap };
}

export function resetKeys(b) {
  for (let i = 0; i < NA; i++) { b.p1[i] = DEFAULT_KEYS[0][i]; b.p2[i] = DEFAULT_KEYS[1][i]; }
  return b;
}

// Is `code` bound by a player in the match (two: both, else player 1 only)?
function usedBy(b, code, two) {
  if (b.p1.indexOf(code) >= 0) return true;
  return two && b.p2.indexOf(code) >= 0;
}

// The keys that work for player p's action a in a match: its key, and its extras while live.
export function liveCodes(b, p, a, two) {
  const out = [list(b, p)[a]];
  if (out[0] !== DEFAULT_KEYS[p][a]) return out;
  for (const e of EXTRA_KEYS) {
    if (e[0] !== p || e[1] !== a || (e[3] && two)) continue;
    if (!usedBy(b, e[2], two)) out.push(e[2]);
  }
  return out;
}

// An extra's display name (ENTER cannot be bound, so it is not in KEY_LIST).
function extraName(code) { return code === 'Enter' ? 'ENTER' : keyName(code); }

// The extras that work for player p's action a with bindings b: `all` in every mode (2 players
// included), `one` in 1-player play only. Player 2 plays only in 2-player modes. The numpad
// ENTER goes with ENTER and is not named on its own.
export function extraNames(b, p, a) {
  const two = liveCodes(b, p, a, true).slice(1);
  const one = p === 0 ? liveCodes(b, p, a, false).slice(1).filter((c) => two.indexOf(c) < 0 && c !== 'NumpadEnter') : [];
  return { all: two.map(extraName), one: one.map(extraName) };
}

// ---- the bindings in use, and the names the hints show ----------------------------------------
let CUR = defaultKeys();
let VERSION = 0;
let HELP = null, HELP_V = -1;
// The names the hints show: [two ? 1 : 0][player][action], built once per setBindings (on the
// first label asked for after it).
let NAMES = null;

export function setBindings(b) { CUR = copyKeys(b); VERSION++; NAMES = null; }
export function currentKeys() { return copyKeys(CUR); }
export function keysVersion() { return VERSION; }

function actionIndex(a) { return typeof a === 'number' ? a : ACTIONS.indexOf(a); }

// The four direction keys as one word: single characters run together (WASD, IJKL), the arrows
// are ARROWS, numpad keys NUM 8456; anything else joined by '/', or MOVE KEYS when that is long.
function moveWord(p) {
  const l = list(CUR, p);
  const c = [l[A_UP], l[A_LEFT], l[A_DOWN], l[A_RIGHT]];
  const n = c.map(keyName);
  if (n.every((s) => s.length === 1)) return n.join('');
  if (c[0] === 'ArrowUp' && c[1] === 'ArrowLeft' && c[2] === 'ArrowDown' && c[3] === 'ArrowRight') return 'ARROWS';
  if (n.every((s) => s.length === 5 && s.startsWith('NUM '))) return 'NUM ' + n.map((s) => s.charAt(4)).join('');
  const j = n.join('/');
  return j.length <= 18 ? j : 'MOVE KEYS';
}

// The hint names of the bindings in use. In 1-player play player 1's SHOOT shows ENTER while
// ENTER shoots (SHOOT on its default J), and his SPRINT shows SHIFT while both Shifts sprint
// (SPRINT on its default left Shift, right Shift not taken by another of his actions). 2-player
// hints, player 2 and rebound keys show the key's own name.
function buildNames() {
  NAMES = [[[], []], [[], []]];
  for (let m = 0; m < 2; m++) {
    for (let p = 0; p < 2; p++) {
      for (let i = 0; i < NA; i++) NAMES[m][p][i] = keyName(list(CUR, p)[i]);
    }
  }
  const one = NAMES[0][0];
  if (liveCodes(CUR, 0, A_SHOOT, false).indexOf('Enter') >= 0) one[A_SHOOT] = 'ENTER';
  if (CUR.p1[A_SPRINT] === 'ShiftLeft' && liveCodes(CUR, 0, A_SPRINT, false).indexOf('ShiftRight') >= 0) one[A_SPRINT] = 'SHIFT';
}

export function keyLabel(p, a, two) {
  const pl = p === 1 ? 1 : 0;
  if (a === 'move') return moveWord(pl);
  const i = actionIndex(a);
  if (!(i >= 0 && i < NA)) return '';
  if (NAMES === null) buildNames();
  return NAMES[two ? 1 : 0][pl][i];
}

export function keysLine(p, two) {
  return keyLabel(p, 'move') + ' ' + keyLabel(p, A_PASS, two) + ' ' + keyLabel(p, A_SHOOT, two) + ' ' + keyLabel(p, A_SPRINT, two) + ' ' + keyLabel(p, A_SKILL, two);
}

// The arrows move player 1 too in a 1-player match (all four extras live).
export function arrowsToo() {
  for (let a = A_UP; a <= A_RIGHT; a++) if (liveCodes(CUR, 0, a, false).length < 2) return false;
  return true;
}

// The title screen's two help lines (320x180, inside a 228 px panel: 37 characters at most),
// with the 1-player keys (ENTER SHOOT - SHIFT SPRINT at the defaults). Long key names drop the
// '/SWITCH' and '/TACKLE' parts first, then the arrows, and last the SKILL part (ENTER with long
// custom names, e.g. SKILL on R-SHIFT).
const TITLE_MAX = 37;
export function titleHelp() {
  if (HELP !== null && HELP_V === VERSION) return HELP;
  const mv = keyLabel(0, 'move'), pass = keyLabel(0, A_PASS), shoot = keyLabel(0, A_SHOOT);
  const sprint = keyLabel(0, A_SPRINT), skill = keyLabel(0, A_SKILL);
  const arrows = arrowsToo() && mv !== 'ARROWS';
  const l1 = [
    mv + (arrows ? '/ARROWS' : '') + ' MOVE - ' + pass + ' PASS/SWITCH',
    mv + (arrows ? '/ARROWS' : '') + ' MOVE - ' + pass + ' PASS',
    mv + ' MOVE - ' + pass + ' PASS',
  ];
  const l2 = [
    shoot + ' SHOOT - ' + sprint + ' SPRINT/TACKLE - ' + skill + ' SKILL',
    shoot + ' SHOOT - ' + sprint + ' SPRINT - ' + skill + ' SKILL',
    shoot + ' SHOOT - ' + sprint + ' SPRINT',
  ];
  const fit = (opts) => { for (const s of opts) if (s.length <= TITLE_MAX) return s; return opts[opts.length - 1]; };
  HELP = [fit(l1), fit(l2)];
  HELP_V = VERSION;
  return HELP;
}
