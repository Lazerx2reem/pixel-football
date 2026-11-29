// EXTRAS: a small menu off the title (TRAINING, ONLINE, RECORDS, ACHIEVEMENTS, SETTINGS), each a
// screen (TRAINING and ONLINE are their own: src/training/ui.js and src/online/ui.js, opened by
// main.js when update() says 'training' / 'online').
//
//   createExtrasUi({ input, sfx, storage, onSettings }) -> {
//     open()            the EXTRAS menu (loads settings and records; writes nothing)
//     update()          once per frame on SCREEN.EXTRAS -> null | 'title' | 'training' | 'online'
//     draw(r, clock)    once per frame on SCREEN.EXTRAS, after scene.draw(match, 1)
//     screen            'menu' | 'records' | 'achievements' | 'settings'
//     ui                the UI context (cursors, messages) for drawing and tests
//     settings          the settings now (src/settings.js format)
//   }
//
// Navigation: UP/DOWN/LEFT/RIGHT/OK/BACK only. BACK on a screen goes back to the menu, on
// the menu to the title. On SETTINGS, LEFT/RIGHT/ENTER change the selected value; every
// change is saved at once and handed to onSettings(settings). A failed save keeps the change
// for this session and says COULD NOT SAVE (STORAGE BLOCKED).
//
// Adding an entry (a later phase): append to EXTRAS_ROWS and give its id an entry in UPD
// below and in screens.js DRAW. A settings row is added in src/settings.js alone.

import { UI } from '../input.js';
import { C } from '../palette.js';
import { SETTING_ROWS, loadSettings, storeSettings, cycleSetting } from '../settings.js';
import { loadRecords, ACHIEVEMENTS } from '../records.js';
import { drawExtras } from './screens.js';

const MSG_TIME = 2.5;
export const ACH_VISIBLE = 8;          // achievements on screen at once

export const EXTRAS_ROWS = [
  { id: 'training', label: 'TRAINING', help: 'THE TUTORIAL AND FOUR DRILLS TO BEAT YOUR BEST' },
  { id: 'online', label: 'ONLINE', help: 'PLAY A FRIEND ON THE SAME WI-FI' },
  { id: 'records', label: 'RECORDS', help: 'RESULTS, BEST WINS AND TOP SCORERS' },
  { id: 'achievements', label: 'ACHIEVEMENTS', help: 'WHAT YOU HAVE UNLOCKED, AND WHAT IS LEFT' },
  { id: 'settings', label: 'SETTINGS', help: 'COMMENTARY, STATS, AUTO-SWITCH, SHOOT-OUTS, REPLAYS, WEATHER' },
];

function now() { return typeof performance !== 'undefined' ? performance.now() / 1000 : 0; }

export function createExtrasUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;
  const onSettings = typeof opts.onSettings === 'function' ? opts.onSettings : null;

  const u = {
    screen: 'menu', sel: 0, settings: null, records: null, rows: EXTRAS_ROWS, achVisible: ACH_VISIBLE,
    setSel: 0, achSel: 0, achTop: 0,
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
    blip(true);
    const id = EXTRAS_ROWS[u.sel].id;
    if (id === 'training' || id === 'online') return id;
    if (id === 'records' || id === 'achievements') u.records = loadRecords(storage);
    if (id === 'achievements') { u.achSel = 0; u.achTop = 0; }
    if (id === 'settings') u.setSel = 0;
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

  // ---- settings -----------------------------------------------------------------------------
  function updSettings(k) {
    u.setSel = step(u.setSel, SETTING_ROWS.length, k);
    if (k.back) { blip(false); go('menu'); return null; }
    if (!(k.left || k.right || k.ok)) return null;
    const row = SETTING_ROWS[u.setSel];
    cycleSetting(u.settings, row.key, k.left ? -1 : 1);
    blip(true);
    if (onSettings) onSettings(u.settings);
    if (!storeSettings(storage, u.settings)) say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON);
    else u.msg = '';
    return null;
  }

  const UPD = { menu: updMenu, records: updRecords, achievements: updAchievements, settings: updSettings };

  // ---- api ----------------------------------------------------------------------------------
  function open() {
    u.settings = loadSettings(storage);
    u.records = loadRecords(storage);
    u.msg = '';
    go('menu');
  }

  function update() {
    u.now = now();
    if (!u.settings) return 'title';
    const fn = UPD[u.screen];
    return fn ? fn(keys()) || null : null;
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
