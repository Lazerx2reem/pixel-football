// Touch controls (docs/specs/phase5-reach.md, 5.1). Nothing shows, and nothing changes, until
// the first touch on the canvas; a key or a gamepad button hides the controls again, and the
// next touch brings them back.
//
//   const touch = new Touch(canvas, input, renderer)
//   touch.textNow = () => string    the name being typed (main.js), for the hidden <input>
//   touch.update(mode)              once per frame, after input.pollPads(), before the UI:
//                                   mode TOUCH.PLAY (on the pitch), TOUCH.MENU (title, menus,
//                                   the pause and result panels) or TOUCH.REPLAY (a goal replay:
//                                   a touch anywhere is a hold, touch.holds)
//   touch.draw(renderer, atlas)     once per frame after renderer.present(): the stick, the
//                                   buttons and the pause button over a match (TOUCH.PLAY)
//   touch.visible                   the controls are showing (main.js tells ui.js: setTouchUi)
//   touch.bars                      they sit in the letterbox bars (else over the pitch corners)
//   touch.holds                     touches down now that began in TOUCH.REPLAY (main.js: held
//                                   for REPLAY.skipHold s, they skip the replay)
//   touch.letGo()                   every touch down now is ignored until lifted (holds 0)
//
// On the pitch: a floating stick under the left thumb (it appears where the thumb lands in the
// left half, with a dead zone and a clamped radius), PASS / SHOOT / SPRINT / SKILL buttons for
// the right thumb (several at once: every touch is tracked by its identifier), and a small
// pause button (ESC) beside the scoreboard. They fill a pad-shaped state (input.touchPad) that
// input.tick() merges into player 1's slot like a gamepad: holding SHOOT charges, SKILL + SHOOT
// chips, SKILL + PASS plays a through-ball, a tap of SKILL a one-two, SKILL held while defending
// rushes the keeper (RUSH KEEPER, the sim's thinkTeam). Touch is player 1's only.
//
// Menus: the screens register their selectable rows and tappable prompts while they draw
// (src/ui.js hitRow / hitPick / hitText / hitKey). A tap on a row moves the cursor there (one
// UP/DOWN or LEFT/RIGHT step a frame until that row is the selected one); a tap on the
// selected row is ENTER. A swipe up / down sends UP / DOWN (a step at 10 view pixels, then one per
// 16), left / right LEFT / RIGHT. A screen that registers no rows takes a tap anywhere as ENTER. The menus'
// header has a BACK button (ESC; career/screens.js frame()). A tap on a name field focuses a
// hidden <input> so the phone's keyboard opens; what is typed there goes into input.chars, the
// same text path as typed keys. A screen that has to act inside the tap's own event (SAVES:
// IMPORT opens the file chooser) sets input.onActivate: a menu tap is offered to it in
// touchend first, and is not queued when it acts.
//
// Allocation-free per frame (typed arrays, whole numbers); the event handlers may allocate.

import { UI } from './input.js';
import { HIT, HIT_ROW, HIT_PICK, HIT_TEXT, HIT_KEY, HIT_ESC, text, rect } from './ui.js';
import { SPR } from './procgen.js';
import { C } from './palette.js';
import { VIEW_W, VIEW_H } from './config.js';

export const TOUCH = { MENU: 0, PLAY: 1, REPLAY: 2 };

// ---- layout (320x180 match view pixels; x < 0 and x >= VIEW_W are the letterbox bars) ---------
export const BTN = { PASS: 0, SHOOT: 1, SPRINT: 2, SKILL: 3 };
const NB = 4;
const BTN_LABEL = ['PASS', 'SHOOT', 'SPRINT', 'SKILL'];
const BW = 42, BH = 20;               // a button: 84 x 40 CSS pixels on a phone (2 per view pixel)
const BAR_MIN = BW + 4;               // a bar this wide (view pixels) holds the controls
const STICK_R = 20;                   // the stick's radius: the knob never goes further
const STICK_DEAD = 3;                 // no movement inside this
const STICK_FULL = 14;                // full speed from here
const KNOB_R = 8;
export const PAUSE_BTN = [228, 3, 16, 14];          // beside the scoreboard (x 103..217)
const PAUSE_HIT = [100, 0, 152, 30];                // the scoreboard counts too
const SWIPE = 10, SWIPE_STEP = 16;    // view pixels: a swipe's first step, and each one after
const TAP_MOVE = 8, TAP_MS = 700;
const SEEK_MAX = 40;

// roles of a tracked touch
const R_FREE = 0, R_STICK = 1, R_BTN = 2, R_MENU = 3, R_DONE = 4, R_HOLD = 5;
const MAXT = 10;
// queued actions (taps and swipe steps are queued by the event handlers, one handled a frame)
const Q_KEY = 0, Q_TAP = 1;
const QN = 16;

const TEXT_OK = /^[A-Za-z0-9 '&.-]$/;

export class Touch {
  constructor(canvas, input, renderer) {
    this.canvas = canvas;
    this.input = input;
    this.renderer = renderer;
    this.visible = false;
    this.bars = false;
    this.mode = TOUCH.MENU;
    this.pad = input.makePadState();
    this.textNow = null;
    this.taps = 0;                      // taps handled (tests)
    this.holds = 0;                     // tracked touches with the role R_HOLD (a goal replay's skip)
    this.padSeen = input.padPresses;
    // tracked touches
    this.tid = new Int32Array(MAXT).fill(-1);
    this.role = new Uint8Array(MAXT);
    this.btn = new Int8Array(MAXT);
    this.pos = new Float64Array(MAXT * 6);       // start x, y, now x, y (view px), swipe anchor x, y
    this.t0 = new Float64Array(MAXT);
    this.axis = new Int8Array(MAXT);              // swipe: -1 undecided, 0 vertical, 1 horizontal
    this.moved = new Uint8Array(MAXT);
    this.held = new Uint8Array(NB);
    // the stick: base and knob (view px), the touch slot driving it (-1 none)
    this.stick = -1;
    this.sv = new Float64Array(4);                // base x, y, knob x, y
    // layout this frame (update): buttons' boxes, the stick's resting place, the overlay's side
    this.bx = new Int16Array(NB); this.by = new Int16Array(NB);
    this.rest = new Int16Array(2);
    this.side = 0;
    // queue
    this.qk = new Uint8Array(QN); this.qa = new Uint8Array(QN);
    this.qx = new Float64Array(QN); this.qy = new Float64Array(QN);
    this.qh = 0; this.qn = 0;
    // seeking a tapped row
    this.seek = false;
    this.sx = 0; this.sy = 0; this.seekN = 0; this.seekLast = -1; this.stuck = 0;
    // the hidden <input> for names (made at the first tap on a name field)
    this.el = null;
    this.composing = false;
    this.elPrev = '';

    const opt = { passive: false };
    canvas.addEventListener('touchstart', (e) => this._start(e), opt);
    canvas.addEventListener('touchmove', (e) => this._move(e), opt);
    canvas.addEventListener('touchend', (e) => this._end(e, false), opt);
    canvas.addEventListener('touchcancel', (e) => this._end(e, true), opt);
    // A touch through pointer events only (no touch events): just shows the controls.
    canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') this._show(); });
    // A key (not one typed into the hidden name field) hides them.
    window.addEventListener('keydown', (e) => { if (this.el === null || e.target !== this.el) this._hide(); });
    input.touchPad = this.pad;
  }

  // ---- visibility ------------------------------------------------------------------------------
  _show() { this.visible = true; }
  _hide() {
    if (!this.visible) return;
    this.visible = false;
    this._releaseAll();
    this.qn = 0; this.seek = false;
  }

  // Every tracked touch stops acting (it is ignored until lifted); the pad is let go.
  _releaseAll() {
    for (let k = 0; k < MAXT; k++) if (this.tid[k] >= 0) this.role[k] = R_DONE;
    this.holds = 0;
    this.stick = -1;
    this.held.fill(0);
    const p = this.pad;
    p.mx = 0; p.my = 0; p.pass = false; p.shoot = false; p.sprint = false; p.skill = false;
  }

  // main.js: a goal replay starts, or a hold made in its first OK_GUARD s is let go.
  letGo() { this._releaseAll(); }

  // ---- coordinates -----------------------------------------------------------------------------
  // Client point -> canvas device pixels, into this.cx / this.cy.
  _dev(t, rc) {
    const c = this.canvas;
    this.cx = (t.clientX - rc.left) * (rc.width > 0 ? c.width / rc.width : 1);
    this.cy = (t.clientY - rc.top) * (rc.height > 0 ? c.height / rc.height : 1);
  }
  // Device pixels -> the match view (320x180; outside it in the bars), into this.vx / this.vy.
  _match() {
    const r = this.renderer;
    this.vx = (this.cx - r.vx) / r.scale;
    this.vy = (this.cy - r.vy) / r.scale;
  }
  // Device pixels -> the view presented last (a 400x225 menu or the 320x180 title / match).
  _shown() {
    const r = this.renderer;
    this.vx = (this.cx - r.viewX) / r.viewScale;
    this.vy = (this.cy - r.viewY) / r.viewScale;
  }

  _slot(id) {
    for (let k = 0; k < MAXT; k++) if (this.tid[k] === id) return k;
    return -1;
  }

  // ---- events ----------------------------------------------------------------------------------
  _start(e) {
    e.preventDefault();
    this._show();
    this.input._first();                       // sound unlock, like any first input
    const rc = this.canvas.getBoundingClientRect();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      let k = this._slot(t.identifier);
      if (k < 0) k = this._slot(-1);
      if (k < 0) continue;
      this.tid[k] = t.identifier;
      this.role[k] = R_DONE;
      this.moved[k] = 0; this.axis[k] = -1;
      this.t0[k] = performance.now();
      this._dev(t, rc);
      if (this.mode === TOUCH.REPLAY) { this.role[k] = R_HOLD; this.holds++; continue; }   // a skip hold
      if (this.mode === TOUCH.PLAY) { this._startPlay(k); continue; }
      this._shown();
      const o = k * 6;
      this.pos[o] = this.vx; this.pos[o + 1] = this.vy; this.pos[o + 2] = this.vx; this.pos[o + 3] = this.vy;
      this.pos[o + 4] = this.vx; this.pos[o + 5] = this.vy;
      this.role[k] = R_MENU;
    }
  }

  _startPlay(k) {
    this._match();
    const x = this.vx, y = this.vy;
    // the pause button (and the scoreboard)
    if (x >= PAUSE_HIT[0] && x < PAUSE_HIT[0] + PAUSE_HIT[2] && y >= PAUSE_HIT[1] && y < PAUSE_HIT[1] + PAUSE_HIT[3]) {
      this._queue(Q_KEY, HIT_ESC, 0, 0);
      return;
    }
    // a key on the HUD (the half-time panel)
    const h = this._pickKey(x, y);
    if (h >= 0) { this._queue(Q_KEY, HIT.a[h], 0, 0); return; }
    if (this.cx < this.canvas.width * 0.5) {
      if (this.stick >= 0) return;
      this.stick = k;
      this.role[k] = R_STICK;
      const v = this.sv;
      v[0] = x; v[1] = y; v[2] = x; v[3] = y;
      this._stickOut();
      return;
    }
    const b = this._button(x, y);
    if (b < 0) return;
    this.role[k] = R_BTN;
    this.btn[k] = b;
    this.held[b]++;
    this._buttons();
  }

  _move(e) {
    e.preventDefault();
    const rc = this.canvas.getBoundingClientRect();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      const k = this._slot(t.identifier);
      if (k < 0) continue;
      this._dev(t, rc);
      if (this.role[k] === R_STICK) {
        this._match();
        this.sv[2] = this.vx; this.sv[3] = this.vy;
        this._stickOut();
      } else if (this.role[k] === R_MENU) {
        this._shown();
        this._swipe(k);
      }
    }
  }

  _end(e, cancel) {
    e.preventDefault();
    this.input._first();
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      const k = this._slot(t.identifier);
      if (k < 0) continue;
      const role = this.role[k];
      if (role === R_STICK) {
        this.stick = -1;
        this.pad.mx = 0; this.pad.my = 0;
      } else if (role === R_HOLD) {
        if (this.holds > 0) this.holds--;
      } else if (role === R_BTN) {
        const b = this.btn[k];
        if (this.held[b] > 0) this.held[b]--;
        this._buttons();
      } else if (role === R_MENU && !cancel && this.moved[k] === 0 && performance.now() - this.t0[k] < TAP_MS) {
        const o = k * 6, x = this.pos[o], y = this.pos[o + 1];
        // a name field: focus the hidden input now (the phone opens its keyboard only from
        // inside the touch's own event)
        const h = this._pick(x, y);
        if (h >= 0 && HIT.kind[h] === HIT_TEXT && this.input.textMode) this._focusText();
        // a screen that acts inside the touch's own event (SAVES: a tap on IMPORT opens the
        // file chooser) takes the tap now; it is not queued
        if (this.input.onActivate !== null && this.input.onActivate(x, y)) this.taps++;
        else this._queue(Q_TAP, 0, x, y);
      }
      this.tid[k] = -1;
      this.role[k] = R_FREE;
    }
  }

  // A menu touch moved to (this.vx, this.vy): past SWIPE it is a swipe along its main axis, one
  // step now and one per SWIPE_STEP after that.
  _swipe(k) {
    const o = k * 6, P = this.pos;
    P[o + 2] = this.vx; P[o + 3] = this.vy;
    const dx0 = this.vx - P[o], dy0 = this.vy - P[o + 1];
    if (this.axis[k] < 0) {
      const ax = dx0 < 0 ? -dx0 : dx0, ay = dy0 < 0 ? -dy0 : dy0;
      if (ax > TAP_MOVE || ay > TAP_MOVE) this.moved[k] = 1;
      if (ax < SWIPE && ay < SWIPE) return;
      const a = ax > ay ? 1 : 0, d0 = a === 1 ? dx0 : dy0;
      this.axis[k] = a;
      this._step(a, d0);
      // the anchor for the next steps: the start plus the first step's length, so a step falls
      // every SWIPE_STEP however the moves are spaced
      const c = a === 1 ? 0 : 1;               // the coordinate: x for LEFT/RIGHT, y for UP/DOWN
      P[o + 4 + c] = P[o + c] + (d0 > 0 ? SWIPE : -SWIPE);
    }
    const a = this.axis[k], at = o + 4 + (a === 1 ? 0 : 1);
    for (let n = 0; n < 8; n++) {
      const d = (a === 1 ? this.vx : this.vy) - P[at];
      if (d < SWIPE_STEP && d > -SWIPE_STEP) break;
      this._step(a, d);
      P[at] += d > 0 ? SWIPE_STEP : -SWIPE_STEP;
    }
  }
  _step(axis, d) {
    // a finger moving up is UP (the cursor follows the finger)
    this._queue(Q_KEY, axis === 1 ? (d > 0 ? UI.RIGHT : UI.LEFT) : (d > 0 ? UI.DOWN : UI.UP), 0, 0);
  }

  _queue(kind, a, x, y) {
    if (this.qn >= QN) return;
    const i = (this.qh + this.qn) % QN;
    this.qk[i] = kind; this.qa[i] = a; this.qx[i] = x; this.qy[i] = y;
    this.qn++;
  }

  // ---- the stick and the buttons ---------------------------------------------------------------
  // The knob is clamped to the radius; the pad's stick is the direction, its length 0 in the
  // dead zone rising to 1 at STICK_FULL.
  _stickOut() {
    const v = this.sv;
    let dx = v[2] - v[0], dy = v[3] - v[1];
    let d = Math.sqrt(dx * dx + dy * dy);
    if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; v[2] = v[0] + dx; v[3] = v[1] + dy; d = STICK_R; }
    const p = this.pad;
    if (d <= STICK_DEAD) { p.mx = 0; p.my = 0; return; }
    let m = (d - STICK_DEAD) / (STICK_FULL - STICK_DEAD);
    if (m > 1) m = 1;
    p.mx = dx / d * m; p.my = dy / d * m;
  }

  // The button under (x, y): inside its box grown by 5 px, else the nearest within 28 px.
  _button(x, y) {
    let best = -1, bd = 28 * 28;
    for (let b = 0; b < NB; b++) {
      const x0 = this.bx[b], y0 = this.by[b];
      if (x >= x0 - 5 && x < x0 + BW + 5 && y >= y0 - 5 && y < y0 + BH + 5) return b;
      const dx = x - (x0 + BW / 2), dy = y - (y0 + BH / 2), d = dx * dx + dy * dy;
      if (d < bd) { bd = d; best = b; }
    }
    return best;
  }

  // Held counts -> the pad's buttons; a press (none held -> held) latches, as a pad's does.
  _buttons() {
    const p = this.pad, h = this.held;
    const pass = h[BTN.PASS] > 0, shoot = h[BTN.SHOOT] > 0, sprint = h[BTN.SPRINT] > 0, skill = h[BTN.SKILL] > 0;
    if (pass && !p.pass) p.passLatch = true;
    if (shoot && !p.shoot) p.shootLatch = true;
    if (sprint && !p.sprint) p.sprintLatch = true;
    if (skill && !p.skill) p.skillLatch = true;
    p.pass = pass; p.shoot = shoot; p.sprint = sprint; p.skill = skill;
  }

  // ---- hit regions (src/ui.js HIT, from the frame drawn last) ----------------------------------
  _in(i, x, y) { return x >= HIT.x[i] && x < HIT.x[i] + HIT.w[i] && y >= HIT.y[i] && y < HIT.y[i] + HIT.h[i]; }
  // A row list (axis 0 or 1) with a selected row this frame: its index, else -1.
  _selOf(axis) {
    for (let i = 0; i < HIT.n; i++) if (HIT.kind[i] !== HIT_KEY && HIT.a[i] === axis && HIT.sel[i]) return i;
    return -1;
  }
  // The topmost region at (x, y) that can act: a key, or a row of a list that has a selection.
  _pick(x, y) {
    for (let i = HIT.n - 1; i >= 0; i--) {
      if (!this._in(i, x, y)) continue;
      if (HIT.kind[i] === HIT_KEY || this._selOf(HIT.a[i]) >= 0) return i;
    }
    return -1;
  }
  _pickRow(x, y) {
    for (let i = HIT.n - 1; i >= 0; i--) {
      if (HIT.kind[i] !== HIT_KEY && this._in(i, x, y) && this._selOf(HIT.a[i]) >= 0) return i;
    }
    return -1;
  }
  _pickKey(x, y) {
    for (let i = HIT.n - 1; i >= 0; i--) if (HIT.kind[i] === HIT_KEY && this._in(i, x, y)) return i;
    return -1;
  }
  _anyRows() {
    for (let i = 0; i < HIT.n; i++) if (HIT.kind[i] !== HIT_KEY) return true;
    return false;
  }

  _key(a) {
    const u = this.input.ui;
    if (a === HIT_ESC) { u[UI.BACK] = 1; u[UI.PAUSE] = 1; } else u[a] = 1;
  }

  _tap(x, y) {
    this.taps++;
    const i = this._pick(x, y);
    if (i < 0) { if (!this._anyRows()) this._key(UI.OK); return; }
    const kind = HIT.kind[i];
    if (kind === HIT_KEY) { this._key(HIT.a[i]); return; }
    if (HIT.sel[i]) { if (kind === HIT_ROW) this._key(UI.OK); return; }
    this.seek = true;
    this.sx = x; this.sy = y; this.seekN = 0; this.seekLast = -1; this.stuck = 0;
    this._seek();
  }

  // One cursor step towards the tapped row, or the end of the seek: it is selected, it went
  // (the screen changed), the cursor stopped moving, or too many steps.
  _seek() {
    const i = this._pickRow(this.sx, this.sy);
    if (i < 0 || HIT.sel[i] || ++this.seekN > SEEK_MAX) { this.seek = false; return; }
    const axis = HIT.a[i], s = this._selOf(axis);
    if (s === this.seekLast) { if (++this.stuck >= 3) { this.seek = false; return; } } else this.stuck = 0;
    this.seekLast = s;
    this._key(axis === 1 ? (i > s ? UI.RIGHT : UI.LEFT) : (i > s ? UI.DOWN : UI.UP));
  }

  // ---- per frame -------------------------------------------------------------------------------
  update(mode) {
    const input = this.input;
    if (input.padPresses !== this.padSeen) { this.padSeen = input.padPresses; this._hide(); }
    if (mode !== this.mode) {
      this.mode = mode;
      this._releaseAll();
      this.qn = 0; this.seek = false;
    }
    this.pad.on = this.visible && mode === TOUCH.PLAY;
    this._layout();
    if (this.qn > 0) {
      const i = this.qh;
      this.qh = (this.qh + 1) % QN; this.qn--;
      this.seek = false;
      if (this.qk[i] === Q_KEY) this._key(this.qa[i]);
      else if (mode === TOUCH.MENU) this._tap(this.qx[i], this.qy[i]);
    } else if (this.seek) {
      if (mode === TOUCH.MENU) this._seek(); else this.seek = false;
    }
    if (this.el !== null) this._textFrame();
  }

  // The controls' places for this frame: in the letterbox bars when they are wide enough,
  // else over the pitch's bottom corners.
  _layout() {
    const r = this.renderer, s = r.scale > 0 ? r.scale : 1;
    const bw = Math.floor(r.vx / s);
    this.side = Math.min(160, Math.ceil(r.vx / s));
    this.bars = bw >= BAR_MIN;
    const bx = this.bx, by = this.by;
    if (this.bars) {
      // a column in the right bar, PASS lowest; the upper ones step out right like an arc
      const st = Math.min(3, (bw - BW - 2) >> 2);
      const x0 = VIEW_W + ((bw - BW) >> 1);
      bx[BTN.PASS] = x0 - st - (st >> 1); by[BTN.PASS] = VIEW_H - 4 - BH;
      bx[BTN.SHOOT] = x0 - (st >> 1); by[BTN.SHOOT] = VIEW_H - 4 - 2 * BH - 4;
      bx[BTN.SPRINT] = x0 + (st >> 1); by[BTN.SPRINT] = VIEW_H - 4 - 3 * BH - 8;
      bx[BTN.SKILL] = x0 + st + (st >> 1); by[BTN.SKILL] = VIEW_H - 4 - 4 * BH - 12;
      this.rest[0] = -(bw >> 1); this.rest[1] = VIEW_H - 4 - STICK_R - 16;
    } else {
      // two staggered columns in the bottom-right corner
      bx[BTN.PASS] = VIEW_W - 4 - 2 * BW - 2; by[BTN.PASS] = VIEW_H - 4 - BH;
      bx[BTN.SHOOT] = VIEW_W - 4 - BW; by[BTN.SHOOT] = VIEW_H - 12 - BH;
      bx[BTN.SKILL] = VIEW_W - 4 - 2 * BW - 2; by[BTN.SKILL] = VIEW_H - 8 - 2 * BH;
      bx[BTN.SPRINT] = VIEW_W - 4 - BW; by[BTN.SPRINT] = VIEW_H - 16 - 2 * BH;
      this.rest[0] = 4 + STICK_R; this.rest[1] = VIEW_H - 6 - STICK_R;
    }
  }

  // ---- drawing (canvas overlay, renderer.beginOverlay) ------------------------------------------
  draw(r, atlas) {
    if (!this.visible || this.mode !== TOUCH.PLAY) return;
    const ox = this.side;
    r.beginOverlay(ox);
    // the stick: where the thumb is, else a dim one at rest
    const on = this.stick >= 0, v = this.sv;
    const bx = on ? Math.round(v[0]) | 0 : this.rest[0], by = on ? Math.round(v[1]) | 0 : this.rest[1];
    const kx = on ? Math.round(v[2]) | 0 : bx, ky = on ? Math.round(v[3]) | 0 : by;
    const B = SPR.TOUCH_BASE, M = SPR.TOUCH_RIM, K = SPR.TOUCH_KNOB, KM = SPR.TOUCH_KNOB_RIM;
    r.add(B[0], B[1], B[2], B[3], ox + bx - STICK_R, by - STICK_R, B[2], B[3], C.INK, 1);
    r.add(M[0], M[1], M[2], M[3], ox + bx - STICK_R, by - STICK_R, M[2], M[3], on ? C.PALE : C.SLATE, 1);
    r.add(K[0], K[1], K[2], K[3], ox + kx - KNOB_R, ky - KNOB_R, K[2], K[3], on ? C.STEEL : C.NAVY, 1);
    r.add(KM[0], KM[1], KM[2], KM[3], ox + kx - KNOB_R, ky - KNOB_R, KM[2], KM[3], on ? C.WHITE : C.STEEL, 1);
    // the buttons
    for (let b = 0; b < NB; b++) this._pill(r, ox + this.bx[b], this.by[b], BTN_LABEL[b], this.held[b] > 0);
    // the pause button: a small plate with two bars
    const px = ox + PAUSE_BTN[0], py = PAUSE_BTN[1], pw = PAUSE_BTN[2], ph = PAUSE_BTN[3];
    rect(r, px, py, pw, ph, C.SLATE, 1);
    rect(r, px + 1, py + 1, pw - 2, ph - 2, C.INK, 1);
    rect(r, px + 5, py + 4, 2, ph - 8, C.WHITE, 1);
    rect(r, px + pw - 7, py + 4, 2, ph - 8, C.WHITE, 1);
    r.flush(atlas);
  }

  // A button: a 50% dithered INK body (solid NAVY while held) in a rounded rim, its word centred.
  _pill(r, x, y, s, held) {
    const CK = SPR.CHECKER;
    if (held) rect(r, x + 1, y + 1, BW - 2, BH - 2, C.NAVY, 1);
    else {
      for (let ty = 1; ty < BH - 1; ty += 16) {
        const th = BH - 1 - ty < 16 ? BH - 1 - ty : 16;
        for (let tx = 1; tx < BW - 1; tx += 16) {
          const tw = BW - 1 - tx < 16 ? BW - 1 - tx : 16;
          r.add(CK[0], CK[1], tw, th, x + tx, y + ty, tw, th, C.INK, 1);
        }
      }
    }
    const rim = held ? C.YELLOW : C.STEEL;
    rect(r, x + 1, y, BW - 2, 1, rim, 1); rect(r, x + 1, y + BH - 1, BW - 2, 1, rim, 1);
    rect(r, x, y + 1, 1, BH - 2, rim, 1); rect(r, x + BW - 1, y + 1, 1, BH - 2, rim, 1);
    const tx = x + ((BW - s.length * 6) >> 1), ty = y + ((BH - 8) >> 1);
    text(r, s, tx + 1, ty + 1, C.INK, 1);
    text(r, s, tx, ty, held ? C.YELLOW : C.WHITE, 1);
  }

  // ---- the hidden name field -------------------------------------------------------------------
  _focusText() {
    let el = this.el;
    if (el === null) {
      el = document.createElement('input');
      el.type = 'text';
      el.setAttribute('autocapitalize', 'characters');
      el.setAttribute('autocomplete', 'off');
      el.setAttribute('autocorrect', 'off');
      el.setAttribute('spellcheck', 'false');
      el.setAttribute('enterkeyhint', 'done');
      el.setAttribute('aria-label', 'Name');
      // on the page but out of sight; 16 px so iOS does not zoom in when it gets the focus
      el.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;border:0;padding:0;margin:0;font-size:16px;pointer-events:none;';
      el.addEventListener('compositionstart', () => { this.composing = true; });
      el.addEventListener('compositionend', () => { this.composing = false; });
      el.addEventListener('input', () => this._typed());
      document.body.appendChild(el);
      this.el = el;
    }
    const t = this.textNow ? this.textNow() : '';
    el.value = t;
    this.elPrev = t.toUpperCase();
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    try { el.setSelectionRange(t.length, t.length); } catch (e) { /* not focusable yet */ }
  }

  // The field's text changed: what went (backspaces) and what came, into the text path.
  _typed() {
    const v = this.el.value.toUpperCase(), p = this.elPrev;
    let i = 0;
    while (i < v.length && i < p.length && v.charCodeAt(i) === p.charCodeAt(i)) i++;
    let out = '';
    for (let k = i; k < p.length; k++) out += '\b';
    for (let k = i; k < v.length; k++) { const c = v.charAt(k); if (TEXT_OK.test(c)) out += c; }
    this.input.chars += out;
    this.elPrev = v;
  }

  // Each frame while the field exists: lose the focus (the keyboard closes) when the name
  // screen has gone; else keep it showing the name as the screen took it.
  _textFrame() {
    const el = this.el;
    if (document.activeElement !== el) return;
    if (!this.input.textMode) { el.blur(); return; }
    if (this.composing || !this.textNow) return;
    const t = this.textNow();
    if (t !== this.elPrev) {
      el.value = t;
      this.elPrev = t;
      try { el.setSelectionRange(t.length, t.length); } catch (e) { /* ignore */ }
    }
  }
}
