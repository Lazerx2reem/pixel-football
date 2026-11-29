// EXTRAS: a small menu off the title (TRAINING, CHALLENGES, ONLINE, RECORDS, ACHIEVEMENTS,
// SETTINGS, SAVES), each a screen (TRAINING and ONLINE are their own: src/training/ui.js and
// src/online/ui.js, opened by main.js when update() says 'training' / 'online'). CHALLENGES and
// SAVES are placeholders (soon: true): drawn dimmer, ENTER says COMING SOON.
//
//   createExtrasUi({ input, sfx, storage, onSettings }) -> {
//     open()            the EXTRAS menu (loads settings and records; writes nothing)
//     update()          once per frame on SCREEN.EXTRAS -> null | 'title' | 'training' | 'online'
//     draw(r, clock)    once per frame on SCREEN.EXTRAS, after scene.draw(match, 1)
//     screen            'menu' | 'records' | 'achievements' | 'settings' | 'controls'
//     ui                the UI context (cursors, messages) for drawing and tests
//     settings          the settings now (src/settings.js format)
//   }
//
// Navigation: UP/DOWN/LEFT/RIGHT/OK/BACK only. BACK on a screen goes back to the menu, on
// the menu to the title. On SETTINGS (a window of SET_VISIBLE rows that scrolls with the
// cursor), LEFT/RIGHT/ENTER change the selected value; every change is saved at once and
// handed to onSettings(settings). A failed save keeps the change for this session and says
// COULD NOT SAVE (STORAGE BLOCKED). ENTER on CONTROLS opens the CONTROLS screen.
//
// CONTROLS (src/keys.js): the eight actions with a P1 and a P2 column, then RESET TO DEFAULTS
// and BACK. ENTER on a key waits for the next key (input capture mode; ESC, a pad's B or the
// BACK button cancels) and binds it: a reserved key is refused with what it does, a key in use
// swaps with that action. Every change is saved at once (floodlight-fives.keys.v1) and goes to
// the game at once (input.setBindings). BACK returns to SETTINGS.
//
// Adding an entry (a later phase): append to EXTRAS_ROWS and give its id an entry in UPD
// below and in screens.js DRAW. A settings row is added in src/settings.js alone.

import { UI } from '../input.js';
import { C } from '../palette.js';
import { SETTINGS_SCREEN, loadSettings, storeSettings, cycleSetting } from '../settings.js';
import { loadRecords, ACHIEVEMENTS } from '../records.js';
import { NA, ACTION_NAMES, currentKeys, storeKeys, bindKey, resetKeys, sameKeys, defaultKeys, keyName } from '../keys.js';
import { drawExtras } from './screens.js';

const MSG_TIME = 2.5;
export const ACH_VISIBLE = 8;          // achievements on screen at once
export const SET_VISIBLE = 7;          // settings rows on screen at once (the list scrolls)
export const CTL_ROWS = NA + 2;        // CONTROLS: the actions, RESET TO DEFAULTS, BACK
export const CTL_RESET = NA, CTL_BACK = NA + 1;

export const EXTRAS_ROWS = [
  { id: 'training', label: 'TRAINING', help: 'THE TUTORIAL AND FOUR DRILLS TO BEAT YOUR BEST' },
  { id: 'challenges', label: 'CHALLENGES', help: 'MATCH SCENARIOS TO WIN FOR STARS - COMING SOON', soon: true },
  { id: 'online', label: 'ONLINE', help: 'PLAY A FRIEND ON THE SAME WI-FI' },
  { id: 'records', label: 'RECORDS', help: 'RESULTS, BEST WINS AND TOP SCORERS' },
  { id: 'achievements', label: 'ACHIEVEMENTS', help: 'WHAT YOU HAVE UNLOCKED, AND WHAT IS LEFT' },
  { id: 'settings', label: 'SETTINGS', help: 'MATCH OPTIONS, SOUND, VIBRATION AND CONTROLS' },
  { id: 'saves', label: 'SAVES', help: 'EXPORT AND IMPORT YOUR SAVES - COMING SOON', soon: true },
];

function now() { return typeof performance !== 'undefined' ? performance.now() / 1000 : 0; }

export function createExtrasUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;
  const onSettings = typeof opts.onSettings === 'function' ? opts.onSettings : null;

  const u = {
    screen: 'menu', sel: 0, settings: null, records: null, rows: EXTRAS_ROWS, achVisible: ACH_VISIBLE,
    setSel: 0, setTop: 0, setRows: SETTINGS_SCREEN, setVisible: SET_VISIBLE, achSel: 0, achTop: 0,
    // CONTROLS: the bindings shown (src/keys.js format), the cursor (row: an action, RESET or
    // BACK; col: 0 P1, 1 P2), waiting for a key (the capture is on)
    keys: null, ctlRow: 0, ctlCol: 0, waiting: false,
    msg: '', msgTint: 0, msgUntil: 0, now: 0,
  };

  function blip(hi) { if (sfx) sfx.blip(!!hi); }
  function say(text, tint) { u.msg = text; u.msgTint = tint === undefined ? C.YELLOW : tint; u.msgUntil = now() + MSG_TIME; }
  function keys() {
    return {
      up: input.take(UI.UP), down: input.take(UI.DOWN), left: input.take(UI.LEFT),
      right: input.take(UI.RIGHT), ok: input.take(UI.OK), back: input.take(UI.BACK),
    };
  }
  function step(sel, n, k) {
    if (n <= 0) return 0;
    if (k.up) { blip(false); return (sel + n - 1) % n; }
    if (k.down) { blip(false); return (sel + 1) % n; }
    return sel;
  }
  function go(screen) { u.screen = screen; u.msg = ''; }

  // ---- menu ---------------------------------------------------------------------------------
  function updMenu(k) {
    u.sel = step(u.sel, EXTRAS_ROWS.length, k);
    if (k.back) { blip(false); return 'title'; }
    if (!k.ok) return null;
    const row = EXTRAS_ROWS[u.sel];
    if (row.soon) { blip(false); say('COMING SOON', C.ORANGE); return null; }
    blip(true);
    const id = row.id;
    if (id === 'training' || id === 'online') return id;
    if (id === 'records' || id === 'achievements') u.records = loadRecords(storage);
    if (id === 'achievements') { u.achSel = 0; u.achTop = 0; }
    if (id === 'settings') { u.setSel = 0; u.setTop = 0; }
    go(id);
    return null;
  }

  // ---- records (read-only) ------------------------------------------------------------------
  function updRecords(k) {
    if (k.back || k.ok) { blip(false); go('menu'); }
    return null;
  }

  // ---- achievements (a scrolling list) ------------------------------------------------------
  function updAchievements(k) {
    const n = ACHIEVEMENTS.length;
    if (k.up && u.achSel > 0) { u.achSel--; blip(false); }
    if (k.down && u.achSel < n - 1) { u.achSel++; blip(false); }
    if (u.achSel < u.achTop) u.achTop = u.achSel;
    if (u.achSel >= u.achTop + ACH_VISIBLE) u.achTop = u.achSel - ACH_VISIBLE + 1;
    if (k.back || k.ok) { blip(false); go('menu'); }
    return null;
  }

  // ---- settings (a scrolling window over SETTINGS_SCREEN) -----------------------------------
  // The window keeps the cursor in view: the first row shown is setTop.
  function follow() {
    const n = SETTINGS_SCREEN.length, vis = SET_VISIBLE;
    if (u.setSel < u.setTop) u.setTop = u.setSel;
    if (u.setSel >= u.setTop + vis) u.setTop = u.setSel - vis + 1;
    u.setTop = Math.max(0, Math.min(u.setTop, n - vis));
  }

  function updSettings(k) {
    u.setSel = step(u.setSel, SETTINGS_SCREEN.length, k);
    follow();
    if (k.back) { blip(false); go('menu'); return null; }
    const row = SETTINGS_SCREEN[u.setSel];
    if (row.id === 'controls') {
      if (k.ok) { blip(true); openControls(); }
      return null;
    }
    if (!(k.left || k.right || k.ok)) return null;
    const before = u.settings[row.key];
    // a level stops at its ends on LEFT/RIGHT; ENTER steps up and wraps (10 -> OFF)
    cycleSetting(u.settings, row.key, k.left ? -1 : 1, k.ok && !k.left && !k.right);
    if (u.settings[row.key] === before) { blip(false); return null; }
    blip(true);
    if (onSettings) onSettings(u.settings);
    if (!storeSettings(storage, u.settings)) say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON);
    else u.msg = '';
    return null;
  }

  // ---- controls (key bindings, src/keys.js) --------------------------------------------------
  function openControls() {
    u.keys = currentKeys();
    u.ctlRow = 0; u.ctlCol = 0;
    stopWaiting();
    go('controls');
  }

  function stopWaiting() {
    u.waiting = false;
    input.capture = false;
    input.takeCaptured();
  }

  // The bindings changed: to the game at once, and saved.
  function keysChanged(text, tint) {
    input.setBindings(u.keys);
    if (!storeKeys(storage, u.keys)) say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON);
    else if (text) say(text, tint);
    else u.msg = '';
  }

  function cellName(p, a) { return 'P' + (p + 1) + ' ' + ACTION_NAMES[a]; }

  function updControls(k) {
    if (u.waiting) {
      // a pad's B or the touch BACK button cancels too (the keyboard's ESC arrives as a code)
      const code = input.takeCaptured();
      if (k.back || code === 'Escape') { blip(false); stopWaiting(); say('NOTHING CHANGED', C.PALE); return null; }
      if (!code) return null;
      const p = u.ctlCol, a = u.ctlRow;
      const r = bindKey(u.keys, p, a, code);
      if (!r.ok) { blip(false); say(r.why + ' - PICK ANOTHER KEY', C.SALMON); return null; }
      blip(true);
      stopWaiting();
      const name = keyName(code);
      if (r.swap) keysChanged('SWAPPED: ' + cellName(r.swap.p, r.swap.a) + ' IS NOW ' + keyName(r.swap.code), C.YELLOW);
      else keysChanged(cellName(p, a) + ' IS ' + name, C.G5);
      return null;
    }
    if (k.up) { u.ctlRow = (u.ctlRow + CTL_ROWS - 1) % CTL_ROWS; blip(false); }
    if (k.down) { u.ctlRow = (u.ctlRow + 1) % CTL_ROWS; blip(false); }
    if ((k.left || k.right) && u.ctlRow < NA) { u.ctlCol ^= 1; blip(false); }
    if (k.back) { blip(false); go('settings'); return null; }
    if (!k.ok) return null;
    if (u.ctlRow === CTL_BACK) { blip(false); go('settings'); return null; }
    if (u.ctlRow === CTL_RESET) {
      blip(true);
      if (sameKeys(u.keys, defaultKeys())) { say('THE KEYS ARE THE DEFAULTS ALREADY', C.PALE); return null; }
      resetKeys(u.keys);
      keysChanged('KEYS RESET TO THE DEFAULTS', C.G5);
      return null;
    }
    blip(true);
    u.waiting = true;
    u.msg = '';
    input.takeCaptured();
    input.capture = true;
    return null;
  }

  const UPD = { menu: updMenu, records: updRecords, achievements: updAchievements, settings: updSettings, controls: updControls };

  // ---- api ----------------------------------------------------------------------------------
  function open() {
    u.settings = loadSettings(storage);
    u.records = loadRecords(storage);
    u.msg = '';
    stopWaiting();
    go('menu');
  }

  function update() {
    u.now = now();
    if (!u.settings) return 'title';
    const fn = UPD[u.screen];
    const res = fn ? fn(keys()) || null : null;
    // the capture is only ever on while CONTROLS waits for a key
    if (u.screen !== 'controls' && input.capture) stopWaiting();
    return res;
  }

  function draw(r, clock) {
    u.now = now();
    drawExtras(r, u, clock);
  }

  return {
    open, update, draw,
    get screen() { return u.screen; },
    get ui() { return u; },
    get settings() { return u.settings; },
  };
}
