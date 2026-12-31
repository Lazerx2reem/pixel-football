// Keyboard + gamepad -> per-player input slots (consumed once per sim tick) and
// UI navigation edges (consumed once per frame). Allocation-free once set up;
// the gamepad API is only polled while a pad is actually connected.
//
// The players' keys come from the bindings (src/keys.js, EXTRAS -> SETTINGS -> CONTROLS):
// setBindings(b) builds a table of key indices once, and tick() reads it. The menu and global
// keys (_uiKey), text mode and the pads stay fixed. Capture mode (the CONTROLS screen) hands
// the next key's raw code to takeCaptured() instead of the game.
//
// ENTER is a menu key (UI.OK) and, in 1-player play, player 1's SHOOT too (as are SPACE and J,
// his PASS and SHOOT, everywhere). So the panels a match shows read OK with takeOk(): the press
// that confirms is dropped from play (no shot when the match goes on), and the panels that
// appear on their own (half time, the result, a replay) wait OK_GUARD before they take a press.
// A goal replay is skipped by a hold, not a press (src/main.js): okHeld() and armHold().

import { makeInputSlot } from './sim/match.js';
import { KEY_LIST, NA, MAX_LIVE, liveCodes, setBindings as setKeyBindings, currentKeys } from './keys.js';

// Key indices
const K = {
  W: 0, A: 1, S: 2, D: 3, UP: 4, DOWN: 5, LEFT: 6, RIGHT: 7,
  SPACE: 8, J: 9, K: 10, C: 11, V: 12, B: 13, COMMA: 14, PERIOD: 15, SLASH: 16,
  ENTER: 17, ESC: 18, P: 19, M: 20, T: 21, F: 22, Q: 23, BACKQUOTE: 24, SHIFT_R: 25, N: 26,
  BACKSPACE: 27, L: 28, SEMICOLON: 29,
};
const CODE = new Map([
  ['KeyW', K.W], ['KeyA', K.A], ['KeyS', K.S], ['KeyD', K.D],
  ['ArrowUp', K.UP], ['ArrowDown', K.DOWN], ['ArrowLeft', K.LEFT], ['ArrowRight', K.RIGHT],
  ['Space', K.SPACE], ['KeyJ', K.J], ['KeyK', K.K], ['KeyC', K.C], ['KeyV', K.V], ['KeyB', K.B],
  ['Comma', K.COMMA], ['Period', K.PERIOD], ['Slash', K.SLASH],
  ['Enter', K.ENTER], ['NumpadEnter', K.ENTER], ['Escape', K.ESC], ['KeyP', K.P], ['KeyM', K.M],
  ['KeyT', K.T], ['KeyF', K.F], ['KeyQ', K.Q], ['Backquote', K.BACKQUOTE], ['ShiftRight', K.SHIFT_R],
  ['KeyN', K.N], ['Backspace', K.BACKSPACE], ['KeyL', K.L], ['Semicolon', K.SEMICOLON],
]);
// Every other key that can be bound (src/keys.js KEY_LIST) gets an index after the fixed ones.
let nKeys = 30;
for (const [code] of KEY_LIST) if (!CODE.has(code)) CODE.set(code, nKeys++);
const NKEYS = nKeys;
const KPA = MAX_LIVE;                       // key indices per action in the table: its key, its extras
const TBL_P = NA * KPA, TBL_MODE = 2 * TBL_P;
const PASS_O = 4 * KPA;                     // the PASS action's keys in a player's part of the table
// Seconds a panel that appears on its own in a match (half time, the result, a goal replay)
// ignores OK (a replay: its skip hold and ESC): a shot pressed as it appears does not skip it.
export const OK_GUARD = 0.4;
// Gamepad rumble (vibrationActuator 'dual-rumble'): [duration ms, weak, strong]
export const RUMBLE = { KICK: 0, TACKLE: 1, GOAL: 2 };
const RUMBLE_FX = [[70, 0.35, 0], [140, 0.55, 0.45], [450, 0.85, 0.9]];
function noop() {}

// Text mode (career name entry): characters typed as themselves, and the letter of a
// KeyA..KeyZ code when the layout's e.key is not one of them.
const TEXT_KEY = /^[A-Za-z '-]$/;
const TEXT_CODE = /^Key[A-Z]$/;

// UI actions. TEAM: T (and a pad's BACK) in a match opens the pause menu on TACTIC (src/main.js);
// the scanlines and vignette it used to toggle are the SETTINGS row SCREEN EFFECTS. RETRY: R,
// only while no player's binding uses it (a Moments scene starts again, src/moments/ui.js); a
// pad's R3 (the right stick pressed in) always. MUTE: M, and a pad's L3 (the left stick pressed
// in) while a menu is up.
export const UI = { UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3, OK: 4, BACK: 5, PAUSE: 6, MUTE: 7, TEAM: 8, FULL: 9, DEBUG: 10, QUIT: 11, RETRY: 12 };
const NUI = 13;
const K_R = CODE.get('KeyR');

// Gamepad (standard mapping) buttons. A pad has two sets of buttons, and the ball picks the one
// in use (_mergeGamepad asks padCtx):
//   attacking (your side has the ball)   A pass, B shoot, X the chip (SKILL + SHOOT in one
//                                        button), Y the through-ball (SKILL + PASS in one);
//   defending (the other side has it)    X slide tackle, Y RUSH KEEPER (held);
//   both                                 LB switch player, RT sprint, RB SKILL (the one-two,
//                                        RUSH KEEPER).
// A never switches player, LB never passes, RT never tackles.
// In a menu (padMenu) B is BACK, as ESC is: a step back, and the pause menu closes. That press is
// not a shot when play goes on: B counts as SHOOT again once let go (bStale).
// The sticks pressed in: R3 (right) is RETRY, as R is (a Moments scene starts again, at any time);
// L3 (left) is MUTE, as M is, but only in a menu (padMenu: the pause menu too). In play the left
// stick steers, and a hard push can press it in: that must not turn the sound off. LT does nothing.
const PAD_OWN = 1, PAD_SWITCH = 2, PAD_DEFEND = 4;   // padCtx bits (src/sim/match.js PADCTX)
const GP = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, L3: 10, R3: 11, DU: 12, DD: 13, DL: 14, DR: 15 };
const DEAD = 0.28;
const NPADB = 17;                           // pad buttons watched for presses (standard mapping)

export class Input {
  constructor(target) {
    this.down = new Uint8Array(NKEYS);
    this.latch = new Uint8Array(NKEYS);     // key went down since the last sim tick
    this.ui = new Uint8Array(NUI);          // UI edges since the last frame
    this.slots = [makeInputSlot(), makeInputSlot()];
    this.twoPlayer = false;
    this.pads = 0;                          // connected pad count
    this.padState = [this._pad(), this._pad()];
    // What a pad's context buttons do now for player slot k (0 / 1): PAD_OWN his player has the
    // ball, PAD_DEFEND the other side has it, PAD_SWITCH a PASS press would switch player
    // (src/main.js sets it: padContext of the match on screen). null: no match to ask (A is the
    // PASS press as a key's is, LB does nothing, X is SHOOT).
    this.padCtx = null;
    // A menu is up, not live play (src/main.js sets it every frame, before pollPads): B is BACK.
    this.padMenu = false;
    this.onFirstInput = null;               // called on any key / pointer / pad press
    this.anyPressed = false;
    // The last press came from a pad (false: the keyboard). The tutorial's prompts and a goal
    // replay's skip hint show the pad's buttons while it is true (src/training/, src/ui.js).
    this.lastPad = false;
    // Pad button presses only (src/touch.js hides its controls when this moves).
    this.padPresses = 0;
    // Touch controls (src/touch.js): a pad-shaped state (as _pad()) that tick() merges into
    // player 1's slot like a gamepad while its `on` is set. null: no touch device seen.
    this.touchPad = null;
    // Text mode: while true, typing goes to `chars` (read with takeChars()) instead of
    // the game. Enter, NumpadEnter, Escape and the arrows still act as usual; every
    // other key is swallowed (no down, no latch, no UI edge). Backspace queues '\b'.
    // With Ctrl/Cmd/Alt held only Enter/Escape act; composition and dead keys are dropped.
    this.textMode = false;
    this.chars = '';
    // Capture mode (the CONTROLS screen): the next key press (no repeats, no Ctrl/Cmd/Alt) is
    // kept as its raw code for takeCaptured() and goes nowhere else (no down, latch or UI edge).
    this.capture = false;
    this.captured = '';
    // A screen that must act inside the press itself sets this (EXTRAS -> SAVES: IMPORT opens
    // the file chooser, which browsers allow only from the user's own event): called in the
    // keydown of a menu OK key (ENTER, SPACE, J) with no arguments, and by src/touch.js in a
    // menu tap's touchend with the tap's view x, y. It returns true when it acted: the press
    // is then handled (no UI edge, no queued tap). null: no such screen.
    this.onActivate = null;
    // The key table (setBindings): [mode: 1 player, 2 players][player][action][KPA] key indices,
    // -1 none. Built once per change of bindings, read by tick(). kpa: KPA (tests).
    this.bind = new Int16Array(2 * TBL_MODE).fill(-1);
    this.kpa = KPA;
    this.setBindings(currentKeys());
    // Rumble: VIBRATION setting, the pad state driving each player slot (tick(), -1 none), and
    // one options object for every effect.
    this.vibration = true;
    this.padSlot = new Int8Array(2).fill(-1);
    this.rumbleFx = { startDelay: 0, duration: 100, weakMagnitude: 0.5, strongMagnitude: 0.5 };
    this.rumbles = 0;                       // effects played (tests)

    target.addEventListener('keydown', (e) => {
      if (this.capture) {
        if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
        const c = typeof e.code === 'string' ? e.code : '';
        // function keys (F5, F12 ...) keep working in the browser
        if (!/^F\d/.test(c)) e.preventDefault();
        this.captured = c;
        this._first();
        return;
      }
      if (this.textMode) {
        const c = e.code, key = e.key;
        // IME composition and dead keys (accents) never reach the name or the game.
        if (e.isComposing || key === 'Process' || key === 'Dead') { e.preventDefault(); return; }
        const enterEsc = c === 'Enter' || c === 'NumpadEnter' || c === 'Escape';
        // Shortcuts (Option+W, Alt+Backspace, Cmd+R...): only Enter/Escape still act.
        if (e.metaKey || e.ctrlKey || e.altKey) { if (!enterEsc) return; }
        else if (!enterEsc && c !== 'ArrowUp' && c !== 'ArrowDown' && c !== 'ArrowLeft' && c !== 'ArrowRight') {
          const typed = typeof key === 'string' && key.length === 1;
          // Only keys that type (plus Backspace/Space/Tab) are held back from the browser,
          // so F5, F12 and the like keep working.
          if (!typed && c !== 'Backspace' && c !== 'Space' && c !== 'Tab') return;
          e.preventDefault();
          this._first();
          if (c === 'Backspace') this.chars += '\b';
          else if (!e.repeat) {
            if (typed && TEXT_KEY.test(key)) this.chars += key.toUpperCase();
            else if (typeof c === 'string' && TEXT_CODE.test(c)) this.chars += c.charAt(3);
          }
          return;
        }
      }
      if (!e.repeat) this.lastPad = false;
      const k = CODE.get(e.code);
      if (k === undefined) return;
      if (!e.metaKey && !e.ctrlKey && !e.altKey) e.preventDefault();
      if (e.repeat) return;
      this.down[k] = 1; this.latch[k] = 1;
      if ((k === K.ENTER || k === K.SPACE || k === K.J) && this.onActivate !== null && this.onActivate()) { this._first(); return; }
      this._uiKey(k);
      this._first();
    });
    target.addEventListener('keyup', (e) => {
      const k = CODE.get(e.code);
      if (k !== undefined) this.down[k] = 0;
    });
    target.addEventListener('blur', () => { this.down.fill(0); this.latch.fill(0); });
    target.addEventListener('pointerdown', () => { this._first(); });
    target.addEventListener('gamepadconnected', () => { this.pads++; });
    target.addEventListener('gamepaddisconnected', () => { this.pads = Math.max(0, this.pads - 1); });
  }

  // A pad-shaped state (src/touch.js makes its own with this).
  makePadState() { return this._pad(); }

  // The players' keys (src/keys.js bindings): the table tick() reads, built here once per change
  // (and the bindings the hints name).
  setBindings(b) {
    setKeyBindings(b);
    const t = this.bind;
    t.fill(-1);
    for (let mode = 0; mode < 2; mode++) {
      for (let p = 0; p < 2; p++) {
        for (let a = 0; a < NA; a++) {
          const codes = liveCodes(b, p, a, mode === 1);
          const o = mode * TBL_MODE + p * TBL_P + a * KPA;
          // each key index once (ENTER and the numpad ENTER share one)
          let n = 0;
          for (let k = 0; k < codes.length && n < KPA; k++) {
            const i = CODE.get(codes[k]);
            if (i === undefined) continue;
            let dup = false;
            for (let j = 0; j < n; j++) if (t[o + j] === i) dup = true;
            if (!dup) t[o + n++] = i;
          }
        }
      }
    }
  }

  // The key pressed in capture mode since the last call ('' none), consumed.
  takeCaptured() {
    const c = this.captured;
    if (c) this.captured = '';
    return c;
  }

  _pad() {
    // pass A, shoot B, sprint RT, skill RB, lob X, thru Y, sw LB: held now, and the Latch of each
    // (went down since a tick last read it; LB acts only on the press).
    // lobDef / thruDef: X / Y went down while defending (the slide tackle, RUSH KEEPER) and is
    // still held: it stays a defending press until let go (X held through winning the ball is
    // not a chip; Y held on after a through-ball that is cut out does not call the keeper).
    // aStale: A (pass) has been held since armHold(): it is not a replay skip hold until let go
    return { on: false, gp: null, mx: 0, my: 0, pass: false, shoot: false, sprint: false, skill: false,
      lob: false, thru: false, sw: false,
      passLatch: false, shootLatch: false, sprintLatch: false, skillLatch: false,
      lobLatch: false, thruLatch: false, swLatch: false, lobDef: false, thruDef: false,
      prev: new Uint8Array(17), navX: 0, navY: 0,
      held: new Uint8Array(NPADB), aStale: false, bStale: false };
  }

  _first() {
    this.anyPressed = true;
    if (this.onFirstInput) this.onFirstInput();
  }

  _uiKey(k) {
    const u = this.ui;
    switch (k) {
      case K.W: case K.UP: u[UI.UP] = 1; break;
      case K.S: case K.DOWN: u[UI.DOWN] = 1; break;
      case K.A: case K.LEFT: u[UI.LEFT] = 1; break;
      case K.D: case K.RIGHT: u[UI.RIGHT] = 1; break;
      case K.ENTER: case K.SPACE: case K.J: u[UI.OK] = 1; break;
      case K.ESC: u[UI.BACK] = 1; u[UI.PAUSE] = 1; break;
      case K.BACKSPACE: u[UI.BACK] = 1; break;
      case K.P: u[UI.PAUSE] = 1; break;
      case K.M: u[UI.MUTE] = 1; break;
      case K.T: u[UI.TEAM] = 1; break;
      case K.F: u[UI.FULL] = 1; break;
      case K.Q: u[UI.QUIT] = 1; break;
      case K.BACKQUOTE: u[UI.DEBUG] = 1; break;
      default: if (k === K_R && this.bind.indexOf(K_R) < 0) u[UI.RETRY] = 1; break;
    }
  }

  // Once per rendered frame, before the sim ticks.
  pollPads() {
    const ps = this.padState;
    ps[0].on = false; ps[1].on = false;
    if (this.pads === 0 || !navigator.getGamepads) return;
    const list = navigator.getGamepads();
    let n = 0;
    for (let i = 0; i < list.length && n < 2; i++) {
      const g = list[i];
      if (!g || !g.connected || g.buttons.length < 10) continue;
      const s = ps[n++];
      s.on = true;
      s.gp = g;
      let x = g.axes[0] || 0, y = g.axes[1] || 0;
      const l = Math.sqrt(x * x + y * y);
      if (l < DEAD) { x = 0; y = 0; } else if (l > 1) { x /= l; y /= l; }
      const b = g.buttons;
      // any button press counts (the last input is a pad; touch hides its controls)
      const hb = s.held, nb = b.length < NPADB ? b.length : NPADB;
      for (let j = 0; j < nb; j++) {
        const on = b[j].pressed ? 1 : 0;
        if (on && !hb[j]) { this.padPresses++; this.lastPad = true; }
        hb[j] = on;
      }
      const du = b.length > 15 && b[GP.DU].pressed, dd = b.length > 15 && b[GP.DD].pressed;
      const dl = b.length > 15 && b[GP.DL].pressed, dr = b.length > 15 && b[GP.DR].pressed;
      if (dl) x = -1; else if (dr) x = 1;
      if (du) y = -1; else if (dd) y = 1;
      s.mx = x; s.my = y;
      // B in a menu: BACK and PAUSE, as ESC (a step back; the pause menu and a paused drill go on).
      // Held on, it is not SHOOT until let go.
      const bDown = b[GP.B].pressed;
      if (!bDown) s.bStale = false;
      else if (!s.prev[GP.B] && this.padMenu) { s.bStale = true; this.ui[UI.BACK] = 1; this.ui[UI.PAUSE] = 1; this._first(); }
      s.prev[GP.B] = bDown ? 1 : 0;
      const pass = b[GP.A].pressed, shoot = bDown && !s.bStale, sprint = b[GP.RT].pressed, skill = b[GP.RB].pressed;
      const lob = b[GP.X].pressed, thru = b[GP.Y].pressed, sw = b[GP.LB].pressed;
      if (pass && !s.pass) s.passLatch = true;
      if (shoot && !s.shoot) s.shootLatch = true;
      if (sprint && !s.sprint) s.sprintLatch = true;
      if (skill && !s.skill) s.skillLatch = true;
      if (lob && !s.lob) s.lobLatch = true;
      if (thru && !s.thru) s.thruLatch = true;
      if (sw && !s.sw) s.swLatch = true;
      s.pass = pass; s.shoot = shoot; s.sprint = sprint; s.skill = skill;
      s.lob = lob; s.thru = thru; s.sw = sw;
      if (!pass) s.aStale = false;
      // UI edges
      const u = this.ui, pv = s.prev;
      const nx = x < -0.6 ? -1 : x > 0.6 ? 1 : 0, ny = y < -0.6 ? -1 : y > 0.6 ? 1 : 0;
      if (nx !== s.navX) { if (nx < 0) u[UI.LEFT] = 1; else if (nx > 0) u[UI.RIGHT] = 1; s.navX = nx; }
      if (ny !== s.navY) { if (ny < 0) u[UI.UP] = 1; else if (ny > 0) u[UI.DOWN] = 1; s.navY = ny; }
      const a = b[GP.A].pressed ? 1 : 0, st = b[GP.START].pressed ? 1 : 0, bk = b[GP.BACK].pressed ? 1 : 0;
      if (a && !pv[GP.A]) { u[UI.OK] = 1; this._first(); }
      if (st && !pv[GP.START]) { u[UI.PAUSE] = 1; u[UI.OK] = 1; this._first(); }
      if (bk && !pv[GP.BACK]) { u[UI.BACK] = 1; u[UI.TEAM] = 1; }   // BACK / View: a step back; TEAM in a match
      pv[GP.A] = a; pv[GP.START] = st; pv[GP.BACK] = bk;
      const l3 = b.length > GP.R3 && b[GP.L3].pressed ? 1 : 0, r3 = b.length > GP.R3 && b[GP.R3].pressed ? 1 : 0;
      if (r3 && !pv[GP.R3]) u[UI.RETRY] = 1;                        // R3: again, as R
      if (l3 && !pv[GP.L3] && this.padMenu) u[UI.MUTE] = 1;         // L3 in a menu: the sound, as M
      pv[GP.L3] = l3; pv[GP.R3] = r3;
    }
  }

  // Once per sim tick: fold keyboard + pad into the two player slots.
  tick() {
    const d = this.down, l = this.latch, two = this.twoPlayer, t = this.bind;
    const s0 = this.slots[0], s1 = this.slots[1];
    const p0 = this.padState[0], p1 = this.padState[1];
    const base = two ? TBL_MODE : 0;

    // Player 1: the bound keys (by default WASD + Space/C pass, J/V shoot, left Shift/K/B
    // sprint, L skill; in 1P the arrows, Enter shoot and right Shift sprint too).
    this._keys(s0, t, base, d, l);
    // Pads: with two players and a single pad, the pad belongs to player 2.
    const padFor0 = two ? (p1.on ? p0 : null) : (p0.on ? p0 : null);
    const padFor1 = two ? (p1.on ? p1 : (p0.on ? p0 : null)) : null;
    if (padFor0) this._mergeGamepad(s0, padFor0, 0);
    // Touch: player 1's device only (in 2P and co-op player 2 keeps a keyboard or a pad).
    const tp = this.touchPad;
    if (tp !== null && tp.on) this._mergePad(s0, tp);
    const ps = this.padSlot;
    ps[0] = padFor0 === p0 ? 0 : padFor0 === p1 ? 1 : -1;
    ps[1] = padFor1 === p0 ? 0 : padFor1 === p1 ? 1 : -1;

    if (two) {
      // Player 2: the bound keys (by default the arrows, , pass, . shoot, / or right Shift
      // sprint, ; skill).
      this._keys(s1, t, base + TBL_P, d, l);
      if (padFor1) this._mergeGamepad(s1, padFor1, 1);
    }
    l.fill(0);
  }

  // A player's slot from the key table at offset o (one player's NA x KPA key indices).
  _keys(s, t, o, d, l) {
    const x = this._held(t, o + 3 * KPA, d) - this._held(t, o + 2 * KPA, d);
    const y = this._held(t, o + 1 * KPA, d) - this._held(t, o, d);
    this._slot(s, x, y,
      this._held(t, o + 4 * KPA, d), this._held(t, o + 5 * KPA, d), this._held(t, o + 6 * KPA, d), this._held(t, o + 7 * KPA, d),
      this._held(t, o + 4 * KPA, l), this._held(t, o + 5 * KPA, l), this._held(t, o + 6 * KPA, l), this._held(t, o + 7 * KPA, l));
  }

  // 1 if any key of the action at table offset i is set in `arr` (down or latch), else 0. Reads
  // the KPA (4) entries of the action.
  _held(t, i, arr) {
    const a = t[i], b = t[i + 1], c = t[i + 2], d = t[i + 3];
    return (a >= 0 ? arr[a] : 0) | (b >= 0 ? arr[b] : 0) | (c >= 0 ? arr[c] : 0) | (d >= 0 ? arr[d] : 0);
  }

  // Gamepad rumble for the pad driving player slot `slot` (0 / 1): RUMBLE.KICK, TACKLE or GOAL.
  // Nothing when VIBRATION is off, no pad drives the slot or the browser has no rumble; never
  // throws. One options object, reused (the effect's promise is a per-event cost, not per frame).
  rumble(slot, kind) {
    if (!this.vibration || slot < 0 || slot > 1) return;
    const pi = this.padSlot[slot];
    if (pi < 0) return;
    const g = this.padState[pi].gp;
    if (!g) return;
    try {
      const act = g.vibrationActuator;
      if (!act || typeof act.playEffect !== 'function') return;
      const f = RUMBLE_FX[kind] || RUMBLE_FX[0], o = this.rumbleFx;
      o.duration = f[0]; o.weakMagnitude = f[1]; o.strongMagnitude = f[2];
      const p = act.playEffect('dual-rumble', o);
      if (p && typeof p.catch === 'function') p.catch(noop);
      this.rumbles++;
    } catch (e) { /* no rumble */ }
  }

  _slot(s, x, y, pass, shoot, sprint, skill, passP, shootP, sprintP, skillP) {
    if (x !== 0 && y !== 0) { x *= 0.7071; y *= 0.7071; }
    s.mx = x; s.my = y;
    s.pass = !!pass; s.shoot = !!shoot; s.sprint = !!sprint; s.skill = !!skill;
    s.passPressed = !!passP; s.shootPressed = !!shootP; s.sprintPressed = !!sprintP; s.skillPressed = !!skillP;
  }

  // A gamepad into player k's slot (0 / 1). What depends on play (padCtx):
  // - A is PASS only: where a PASS press would switch player instead, A's press is dropped;
  // - LB is SWITCH PLAYER only: it is that PASS press, and nothing anywhere else;
  // - RT is SPRINT only, held: it is never the SPRINT press, so it never slides;
  // - X, attacking: held is SHOOT, with SKILL down once his player has the ball (the chip: hold
  //   to charge, let go to play it). Defending: its press is the SPRINT press, the slide tackle
  //   (the sim slides only within PLAYER.tackleTrigger of the ball), and nothing more until let go;
  // - Y, with the ball: its press is SKILL and PASS in the same tick (the through-ball; SKILL is
  //   not held after it, so letting Y go is never a one-two). Defending: pressed and held it is
  //   SKILL held (RUSH KEEPER).
  _mergeGamepad(s, p, k) {
    if (p.mx !== 0 || p.my !== 0) { s.mx = p.mx; s.my = p.my; }
    const cx = this.padCtx !== null ? this.padCtx(k) : 0;
    const own = (cx & PAD_OWN) !== 0, swi = (cx & PAD_SWITCH) !== 0, def = (cx & PAD_DEFEND) !== 0;
    if (p.pass) s.pass = true;
    if (p.passLatch) { if (!swi) s.passPressed = true; p.passLatch = false; }
    if (p.swLatch) { if (swi) s.passPressed = true; p.swLatch = false; }
    if (p.shoot) s.shoot = true;
    if (p.shootLatch) { s.shootPressed = true; p.shootLatch = false; }
    if (p.sprint) s.sprint = true;
    p.sprintLatch = false;
    if (p.skill) s.skill = true;
    if (p.skillLatch) { s.skillPressed = true; p.skillLatch = false; }
    if (p.lobLatch) {
      p.lobLatch = false;
      if (def) { s.sprintPressed = true; p.lobDef = true; } else { s.shootPressed = true; p.lobDef = false; }
    }
    if (!p.lob) p.lobDef = false;
    else if (!p.lobDef) { s.shoot = true; if (own) s.skill = true; }
    if (p.thruLatch) {
      p.thruLatch = false;
      if (own) { s.skillPressed = true; s.passPressed = true; }
      p.thruDef = def;
    }
    if (!p.thru) p.thruDef = false;
    else if (p.thruDef && def) s.skill = true;
  }

  // The touch controls (src/touch.js: its own PASS, SHOOT, SPRINT and SKILL buttons) into a slot.
  _mergePad(s, p) {
    if (p.mx !== 0 || p.my !== 0) { s.mx = p.mx; s.my = p.my; }
    s.pass = s.pass || p.pass; s.shoot = s.shoot || p.shoot; s.sprint = s.sprint || p.sprint; s.skill = s.skill || p.skill;
    if (p.passLatch) { s.passPressed = true; p.passLatch = false; }
    if (p.shootLatch) { s.shootPressed = true; p.shootLatch = false; }
    if (p.sprintLatch) { s.sprintPressed = true; p.sprintLatch = false; }
    if (p.skillLatch) { s.skillPressed = true; p.skillLatch = false; }
  }

  // Characters typed in text mode since the last call ('\b' = backspace), consumed.
  takeChars() {
    const s = this.chars;
    if (s.length) this.chars = '';
    return s;
  }

  // UI edge, consumed.
  take(action) {
    if (this.ui[action]) { this.ui[action] = 0; return true; }
    return false;
  }

  // OK on a panel in a match (pause, half time, the result, the online guest's menu): the edge,
  // consumed, and the press that made it dropped from play. ENTER shoots in 1-player play and
  // SPACE / J pass and shoot, so a key that confirmed would otherwise charge a shot (or pass)
  // when play goes on: the OK keys and pad A count again only once pressed again.
  takeOk() {
    if (!this.ui[UI.OK]) return false;
    this.ui[UI.OK] = 0;
    this.dropOk();
    return true;
  }

  // The menu OK keys (ENTER, SPACE, J) let go as far as play is concerned (held keys count again
  // when pressed again), and pad A's pass press forgotten.
  dropOk() {
    const d = this.down, l = this.latch;
    d[K.ENTER] = 0; l[K.ENTER] = 0; d[K.SPACE] = 0; l[K.SPACE] = 0; d[K.J] = 0; l[K.J] = 0;
    const ps = this.padState;
    ps[0].passLatch = false; ps[1].passLatch = false;
  }

  // A goal replay's skip hold (src/main.js): true while a key or button that skips is down and
  // was pressed after the last armHold(). They are ENTER (and the numpad's), SPACE and J (the
  // menu OK keys), the PASS keys of each keyboard player in the mode (P2's only with two
  // players), and a pad's A. (A touch is src/touch.js's: touch.holds.)
  okHeld() {
    const d = this.down;
    if ((d[K.ENTER] | d[K.SPACE] | d[K.J]) !== 0) return true;
    const t = this.bind, two = this.twoPlayer, o = (two ? TBL_MODE : 0) + PASS_O;
    if (this._held(t, o, d) !== 0 || (two && this._held(t, o + TBL_P, d) !== 0)) return true;
    const ps = this.padState;
    for (let i = 0; i < 2; i++) { const p = ps[i]; if (p.on && p.pass && !p.aStale) return true; }
    return false;
  }

  // A fresh start for okHeld(): the keys that skip, held now, are let go (dropOk: they count
  // again once pressed again, in the hold and in play), and a pad's A held now counts only
  // after it is let go.
  armHold() {
    this.dropOk();
    const d = this.down, l = this.latch, t = this.bind, o = (this.twoPlayer ? TBL_MODE : 0) + PASS_O;
    const n = this.twoPlayer ? 2 : 1;
    for (let p = 0; p < n; p++) {
      for (let j = 0; j < KPA; j++) { const k = t[o + p * TBL_P + j]; if (k >= 0) { d[k] = 0; l[k] = 0; } }
    }
    const ps = this.padState;
    for (let i = 0; i < 2; i++) { const p = ps[i]; p.aStale = p.pass; p.passLatch = false; }
  }

  endFrame() { this.ui.fill(0); }

  // Forget every press not yet acted on: key latches, pad latches and UI edges (a goal replay
  // has ended; a key pressed during it must not fire afterwards). Held keys stay held.
  clearLatches() {
    this.latch.fill(0);
    this.ui.fill(0);
    const ps = this.padState;
    for (let i = 0; i < 2; i++) {
      const p = ps[i];
      p.passLatch = false; p.shootLatch = false; p.sprintLatch = false; p.skillLatch = false;
      p.lobLatch = false; p.thruLatch = false; p.swLatch = false;
    }
    const tp = this.touchPad;
    if (tp !== null) { tp.passLatch = false; tp.shootLatch = false; tp.sprintLatch = false; tp.skillLatch = false; }
  }
}
