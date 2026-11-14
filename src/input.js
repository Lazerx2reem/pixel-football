// Keyboard + gamepad -> per-player input slots (consumed once per sim tick) and
// UI navigation edges (consumed once per frame). Allocation-free once set up;
// the gamepad API is only polled while a pad is actually connected.

import { makeInputSlot } from './sim/match.js';

// Key indices
const K = {
  W: 0, A: 1, S: 2, D: 3, UP: 4, DOWN: 5, LEFT: 6, RIGHT: 7,
  SPACE: 8, J: 9, K: 10, C: 11, V: 12, B: 13, COMMA: 14, PERIOD: 15, SLASH: 16,
  ENTER: 17, ESC: 18, P: 19, M: 20, T: 21, F: 22, Q: 23, BACKQUOTE: 24, SHIFT_R: 25, N: 26,
  BACKSPACE: 27,
};
const CODE = new Map([
  ['KeyW', K.W], ['KeyA', K.A], ['KeyS', K.S], ['KeyD', K.D],
  ['ArrowUp', K.UP], ['ArrowDown', K.DOWN], ['ArrowLeft', K.LEFT], ['ArrowRight', K.RIGHT],
  ['Space', K.SPACE], ['KeyJ', K.J], ['KeyK', K.K], ['KeyC', K.C], ['KeyV', K.V], ['KeyB', K.B],
  ['Comma', K.COMMA], ['Period', K.PERIOD], ['Slash', K.SLASH],
  ['Enter', K.ENTER], ['NumpadEnter', K.ENTER], ['Escape', K.ESC], ['KeyP', K.P], ['KeyM', K.M],
  ['KeyT', K.T], ['KeyF', K.F], ['KeyQ', K.Q], ['Backquote', K.BACKQUOTE], ['ShiftRight', K.SHIFT_R],
  ['KeyN', K.N], ['Backspace', K.BACKSPACE],
]);
const NKEYS = 28;

// Text mode (career name entry): characters typed as themselves, and the letter of a
// KeyA..KeyZ code when the layout's e.key is not one of them.
const TEXT_KEY = /^[A-Za-z '-]$/;
const TEXT_CODE = /^Key[A-Z]$/;

// UI actions
export const UI = { UP: 0, DOWN: 1, LEFT: 2, RIGHT: 3, OK: 4, BACK: 5, PAUSE: 6, MUTE: 7, FX: 8, FULL: 9, DEBUG: 10, QUIT: 11 };
const NUI = 12;

// Gamepad (standard mapping) buttons
const GP = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, BACK: 8, START: 9, DU: 12, DD: 13, DL: 14, DR: 15 };
const DEAD = 0.28;

export class Input {
  constructor(target) {
    this.down = new Uint8Array(NKEYS);
    this.latch = new Uint8Array(NKEYS);     // key went down since the last sim tick
    this.ui = new Uint8Array(NUI);          // UI edges since the last frame
    this.slots = [makeInputSlot(), makeInputSlot()];
    this.twoPlayer = false;
    this.pads = 0;                          // connected pad count
    this.padState = [this._pad(), this._pad()];
    this.onFirstInput = null;               // called on any key / pointer / pad press
    this.anyPressed = false;
    // Text mode: while true, typing goes to `chars` (read with takeChars()) instead of
    // the game. Enter, NumpadEnter, Escape and the arrows still act as usual; every
    // other key is swallowed (no down, no latch, no UI edge). Backspace queues '\b'.
    // With Ctrl/Cmd/Alt held only Enter/Escape act; composition and dead keys are dropped.
    this.textMode = false;
    this.chars = '';

    target.addEventListener('keydown', (e) => {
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
      const k = CODE.get(e.code);
      if (k === undefined) return;
      if (!e.metaKey && !e.ctrlKey && !e.altKey) e.preventDefault();
      if (e.repeat) return;
      this.down[k] = 1; this.latch[k] = 1;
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

  _pad() {
    return { on: false, mx: 0, my: 0, pass: false, shoot: false, sprint: false,
      passLatch: false, shootLatch: false, sprintLatch: false, prev: new Uint8Array(17), navX: 0, navY: 0 };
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
      case K.T: u[UI.FX] = 1; break;
      case K.F: u[UI.FULL] = 1; break;
      case K.Q: u[UI.QUIT] = 1; break;
      case K.BACKQUOTE: u[UI.DEBUG] = 1; break;
      default: break;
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
      let x = g.axes[0] || 0, y = g.axes[1] || 0;
      const l = Math.sqrt(x * x + y * y);
      if (l < DEAD) { x = 0; y = 0; } else if (l > 1) { x /= l; y /= l; }
      const b = g.buttons;
      const du = b.length > 15 && b[GP.DU].pressed, dd = b.length > 15 && b[GP.DD].pressed;
      const dl = b.length > 15 && b[GP.DL].pressed, dr = b.length > 15 && b[GP.DR].pressed;
      if (dl) x = -1; else if (dr) x = 1;
      if (du) y = -1; else if (dd) y = 1;
      s.mx = x; s.my = y;
      const pass = b[GP.A].pressed;
      const shoot = b[GP.X].pressed || b[GP.B].pressed;
      const sprint = b[GP.Y].pressed || b[GP.RB].pressed || b[GP.RT].pressed || b[GP.LB].pressed;
      if (pass && !s.pass) s.passLatch = true;
      if (shoot && !s.shoot) s.shootLatch = true;
      if (sprint && !s.sprint) s.sprintLatch = true;
      s.pass = pass; s.shoot = shoot; s.sprint = sprint;
      // UI edges
      const u = this.ui, pv = s.prev;
      const nx = x < -0.6 ? -1 : x > 0.6 ? 1 : 0, ny = y < -0.6 ? -1 : y > 0.6 ? 1 : 0;
      if (nx !== s.navX) { if (nx < 0) u[UI.LEFT] = 1; else if (nx > 0) u[UI.RIGHT] = 1; s.navX = nx; }
      if (ny !== s.navY) { if (ny < 0) u[UI.UP] = 1; else if (ny > 0) u[UI.DOWN] = 1; s.navY = ny; }
      const a = b[GP.A].pressed ? 1 : 0, st = b[GP.START].pressed ? 1 : 0, bk = b[GP.BACK].pressed ? 1 : 0;
      if (a && !pv[GP.A]) { u[UI.OK] = 1; this._first(); }
      if (st && !pv[GP.START]) { u[UI.PAUSE] = 1; u[UI.OK] = 1; this._first(); }
      if (bk && !pv[GP.BACK]) u[UI.BACK] = 1;
      pv[GP.A] = a; pv[GP.START] = st; pv[GP.BACK] = bk;
    }
  }

  // Once per sim tick: fold keyboard + pad into the two player slots.
  tick() {
    const d = this.down, l = this.latch, two = this.twoPlayer;
    const s0 = this.slots[0], s1 = this.slots[1];
    const p0 = this.padState[0], p1 = this.padState[1];

    // Player 1: WASD + Space/C pass, J/V shoot, K/B sprint (arrows too in 1P).
    let x = (d[K.D] ? 1 : 0) - (d[K.A] ? 1 : 0), y = (d[K.S] ? 1 : 0) - (d[K.W] ? 1 : 0);
    if (!two) { x += (d[K.RIGHT] ? 1 : 0) - (d[K.LEFT] ? 1 : 0); y += (d[K.DOWN] ? 1 : 0) - (d[K.UP] ? 1 : 0); }
    this._slot(s0, x, y,
      d[K.SPACE] || d[K.C], d[K.J] || d[K.V], d[K.K] || d[K.B],
      l[K.SPACE] || l[K.C], l[K.J] || l[K.V], l[K.K] || l[K.B]);
    // Pads: with two players and a single pad, the pad belongs to player 2.
    const padFor0 = two ? (p1.on ? p0 : null) : (p0.on ? p0 : null);
    const padFor1 = two ? (p1.on ? p1 : (p0.on ? p0 : null)) : null;
    if (padFor0) this._mergePad(s0, padFor0);

    if (two) {
      x = (d[K.RIGHT] ? 1 : 0) - (d[K.LEFT] ? 1 : 0); y = (d[K.DOWN] ? 1 : 0) - (d[K.UP] ? 1 : 0);
      this._slot(s1, x, y, d[K.COMMA], d[K.PERIOD], d[K.SLASH] || d[K.SHIFT_R],
        l[K.COMMA], l[K.PERIOD], l[K.SLASH] || l[K.SHIFT_R]);
      if (padFor1) this._mergePad(s1, padFor1);
    }
    l.fill(0);
  }

  _slot(s, x, y, pass, shoot, sprint, passP, shootP, sprintP) {
    if (x !== 0 && y !== 0) { x *= 0.7071; y *= 0.7071; }
    s.mx = x; s.my = y;
    s.pass = !!pass; s.shoot = !!shoot; s.sprint = !!sprint;
    s.passPressed = !!passP; s.shootPressed = !!shootP; s.sprintPressed = !!sprintP;
  }

  _mergePad(s, p) {
    if (p.mx !== 0 || p.my !== 0) { s.mx = p.mx; s.my = p.my; }
    s.pass = s.pass || p.pass; s.shoot = s.shoot || p.shoot; s.sprint = s.sprint || p.sprint;
    if (p.passLatch) { s.passPressed = true; p.passLatch = false; }
    if (p.shootLatch) { s.shootPressed = true; p.shootLatch = false; }
    if (p.sprintLatch) { s.sprintPressed = true; p.sprintLatch = false; }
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

  endFrame() { this.ui.fill(0); }
}
