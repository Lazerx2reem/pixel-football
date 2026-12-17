// EXTRAS: a small menu off the title (TRAINING, CHALLENGES, ONLINE, TEAMS, RECORDS,
// ACHIEVEMENTS, SETTINGS, SAVES), each a screen (TRAINING, CHALLENGES, ONLINE and TEAMS are
// their own: src/training/ui.js, src/challenge/ui.js, src/online/ui.js and src/teams/ui.js,
// opened by main.js when update() says 'training' / 'challenges' / 'online' / 'teams'). A row
// marked soon: true (none now) is a placeholder: drawn dimmer, ENTER says COMING SOON.
//
//   createExtrasUi({ input, sfx, storage, onSettings, files }) -> {
//     open(id)          the EXTRAS menu (loads settings and records; writes nothing); id: an
//                       EXTRAS_ROWS id to select (coming back from that screen), else the cursor
//                       stays where it was
//     update()          once per frame on SCREEN.EXTRAS -> null | 'title' | 'training' | 'challenges'
//                       | 'online' | 'teams'
//     draw(r, clock)    once per frame on SCREEN.EXTRAS, after scene.draw(match, 1)
//     screen            'menu' | 'records' | 'achievements' | 'settings' | 'controls' | 'saves'
//                       | 'import'
//     ui                the UI context (cursors, messages) for drawing and tests
//     settings          the settings now (src/settings.js format)
//     files             the browser side of SAVES (src/extras/files.js; null: none)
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
// SAVES (src/saves.js, docs/specs/phase6-2-saves.md): EXPORT SAVE FILE downloads every stored
// key as one .json file; IMPORT SAVE FILE opens the file chooser, which a browser only allows
// inside the user's own event: while SAVES is open, input.onActivate is set, so ENTER (SPACE,
// J) on IMPORT and a tap on the IMPORT row open it from the keydown / touchend itself. A pad's
// A cannot (it is not a user event): it says PRESS ENTER OR TAP IMPORT TO CHOOSE A FILE. A
// .json file dropped on the page while SAVES is open is taken too. The file is checked key by
// key (readSave); a refused file changes nothing and says why. Otherwise the confirm screen
// ('import') lists what each item does (REPLACE, DAMAGED - SKIPPED, NOT IN FILE - KEPT) with
// CANCEL selected first (BACK is CANCEL); IMPORT AND RESTART writes the keys that passed
// (writeSave: all or nothing) and reloads the page. Under the rows, ON THIS BROWSER says what is
// stored now (read when SAVES opens and after each action, never per frame).
//
// Adding an entry (a later phase): append to EXTRAS_ROWS and give its id an entry in UPD
// below and in screens.js DRAW. A settings row is added in src/settings.js alone.

import { UI } from '../input.js';
import { C } from '../palette.js';
import { SETTINGS_SCREEN, loadSettings, storeSettings, cycleSetting } from '../settings.js';
import { loadRecords, ACHIEVEMENTS } from '../records.js';
import { NA, ACTION_NAMES, currentKeys, storeKeys, bindKey, resetKeys, sameKeys, defaultKeys, keyName } from '../keys.js';
import { buildSave, readSave, writeSave, onBrowser, WHY } from '../saves.js';
import { drawExtras, savesRowAt } from './screens.js';

const MSG_TIME = 2.5;
export const ACH_VISIBLE = 8;          // achievements on screen at once
export const SET_VISIBLE = 7;          // settings rows on screen at once (the list scrolls)
export const CTL_ROWS = NA + 2;        // CONTROLS: the actions, RESET TO DEFAULTS, BACK
export const CTL_RESET = NA, CTL_BACK = NA + 1;

export const EXTRAS_ROWS = [
  { id: 'training', label: 'TRAINING', help: 'THE TUTORIAL AND FOUR DRILLS TO BEAT YOUR BEST' },
  { id: 'challenges', label: 'CHALLENGES', help: 'TWELVE MATCH SCENARIOS AND A DAILY ONE, FOR STARS' },
  { id: 'online', label: 'ONLINE', help: 'PLAY A FRIEND ANYWHERE, WITH A FOUR-LETTER CODE' },
  { id: 'teams', label: 'TEAMS', help: 'EDIT THE CLUBS: NAMES, LINE-UPS AND TACTICS' },
  { id: 'records', label: 'RECORDS', help: 'RESULTS, BEST WINS AND TOP SCORERS' },
  { id: 'achievements', label: 'ACHIEVEMENTS', help: 'WHAT YOU HAVE UNLOCKED, AND WHAT IS LEFT' },
  { id: 'settings', label: 'SETTINGS', help: 'MATCH OPTIONS, SOUND, VIBRATION AND CONTROLS' },
  { id: 'saves', label: 'SAVES', help: 'MOVE YOUR SAVES TO ANOTHER BROWSER, OR BACK THEM UP' },
];

// SAVES: the two rows (help: the line under them), and the confirm screen's two choices.
export const SAVES_ROWS = [
  { id: 'export', label: 'EXPORT SAVE FILE', help: 'DOWNLOAD EVERYTHING BELOW AS ONE .JSON FILE' },
  { id: 'import', label: 'IMPORT SAVE FILE', help: 'LOAD A SAVE FILE - YOU SEE WHAT IT CHANGES FIRST' },
];
export const SAVES_EXPORT = 0, SAVES_IMPORT = 1;
export const IMPORT_ROWS = ['IMPORT AND RESTART', 'CANCEL'];
export const IMPORT_GO = 0, IMPORT_CANCEL = 1;
const SAVES_MSG_TIME = 6;        // a SAVES result stays up longer: it says what happened to a file

function now() { return typeof performance !== 'undefined' ? performance.now() / 1000 : 0; }

export function createExtrasUi(opts) {
  const input = opts.input, sfx = opts.sfx, storage = opts.storage || null;
  const onSettings = typeof opts.onSettings === 'function' ? opts.onSettings : null;
  const files = opts.files || null;

  const u = {
    screen: 'menu', sel: 0, settings: null, records: null, rows: EXTRAS_ROWS, achVisible: ACH_VISIBLE,
    setSel: 0, setTop: 0, setRows: SETTINGS_SCREEN, setVisible: SET_VISIBLE, achSel: 0, achTop: 0,
    // CONTROLS: the bindings shown (src/keys.js format), the cursor (row: an action, RESET or
    // BACK; col: 0 P1, 1 P2), waiting for a key (the capture is on)
    keys: null, ctlRow: 0, ctlCol: 0, waiting: false,
    // SAVES: the cursor, what is stored now (onBrowser), a file being read; the confirm screen:
    // the checked file (readSave), its name, the cursor; restarting after an import
    saveRows: SAVES_ROWS, saveSel: 0, saveInfo: null, reading: false,
    plan: null, planName: '', planWhen: '', planCount: '', planSel: IMPORT_CANCEL, importRows: IMPORT_ROWS, restarting: false,
    msg: '', msgTint: 0, msgUntil: 0, now: 0,
  };

  function blip(hi) { if (sfx) sfx.blip(!!hi); }
  function say(text, tint, secs) { u.msg = text; u.msgTint = tint === undefined ? C.YELLOW : tint; u.msgUntil = now() + (secs || MSG_TIME); }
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
    if (id === 'training' || id === 'challenges' || id === 'online' || id === 'teams') return id;
    if (id === 'records' || id === 'achievements') u.records = loadRecords(storage);
    if (id === 'achievements') { u.achSel = 0; u.achTop = 0; }
    if (id === 'settings') { u.setSel = 0; u.setTop = 0; }
    if (id === 'saves') { openSaves(); return null; }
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

  // ---- saves (export / import a save file, src/saves.js) -------------------------------------
  function openSaves() {
    u.saveSel = SAVES_EXPORT;
    u.plan = null;
    u.restarting = false;
    refresh();
    if (files) files.prepare();
    go('saves');
  }

  // What is stored now (the ON THIS BROWSER list): read when SAVES opens and after an action.
  function refresh() { u.saveInfo = onBrowser(storage); }

  function updSaves(k) {
    u.saveSel = step(u.saveSel, SAVES_ROWS.length, k);
    if (k.back) { blip(false); go('menu'); return null; }
    if (!k.ok) return null;
    if (u.saveSel === SAVES_EXPORT) { exportSave(); return null; }
    // IMPORT reached here: not from a key press or a tap (those open the chooser in their own
    // event, see activate), so a pad's A: a browser will not open a file chooser for it
    blip(false);
    if (u.saveInfo.blocked) say('STORAGE BLOCKED - NOTHING CAN BE IMPORTED', C.SALMON, SAVES_MSG_TIME);
    else say('PRESS ENTER OR TAP IMPORT TO CHOOSE A FILE', C.YELLOW, SAVES_MSG_TIME);
    return null;
  }

  function exportSave() {
    refresh();
    const f = u.saveInfo.blocked ? { ok: false } : buildSave(storage, new Date());
    if (!f.ok) { blip(false); say('STORAGE BLOCKED - NOTHING TO SAVE', C.SALMON, SAVES_MSG_TIME); return; }
    if (!files || !files.download(f.name, f.text)) { blip(false); say('COULD NOT MAKE THE FILE IN THIS BROWSER', C.SALMON, SAVES_MSG_TIME); return; }
    blip(true);
    if (f.count === 0) say('NOTHING STORED YET - SAVED AN EMPTY SAVE FILE', C.YELLOW, SAVES_MSG_TIME);
    else say('SAVED ' + f.count + (f.count === 1 ? ' ITEM' : ' ITEMS') + ' TO YOUR DOWNLOADS', C.G5, SAVES_MSG_TIME);
  }

  // input.onActivate while SAVES (or its confirm screen) is open: called inside a key press (no
  // arguments: ENTER, SPACE or J) or a menu tap's touchend (its view x, y). On SAVES, a press with
  // IMPORT selected (and no cursor move waiting) or a tap on the IMPORT row opens the file
  // chooser now and is handled (true); anything else goes the usual way (false).
  function activate(x, y) {
    if (u.screen !== 'saves' || u.restarting || !files || !u.saveInfo || u.saveInfo.blocked) return false;
    if (x === undefined) {
      if (u.saveSel !== SAVES_IMPORT || input.ui[UI.UP] || input.ui[UI.DOWN]) return false;
    } else if (savesRowAt(x, y) !== SAVES_IMPORT) return false;
    if (!files.pick()) return false;
    u.saveSel = SAVES_IMPORT;
    u.msg = '';
    blip(true);
    return true;
  }
  // A file may be dropped on the page while the hook is set (main.js clears it off EXTRAS) and
  // the storage can be used.
  const canDrop = () => input.onActivate === activate && !!u.saveInfo && !u.saveInfo.blocked;
  if (files) files.canDrop = canDrop;

  // A chosen or dropped file, read: refused with the reason (nothing changes), or the confirm
  // screen with what it would change.
  function gotFile(g) {
    let r;
    if (g.why === 'big') r = { ok: false, why: WHY.big };
    else if (g.why || typeof g.text !== 'string') r = { ok: false, why: WHY.read };
    else r = readSave(g.text);
    if (!r.ok) {
      blip(false);
      u.plan = null;
      refresh();
      go('saves');
      say(r.why, C.SALMON, SAVES_MSG_TIME);
      return;
    }
    blip(true);
    u.plan = r;
    // the confirm screen's lines, built once here (not per frame)
    u.planName = fileLabel(g.name);
    u.planWhen = r.saved ? 'THIS SAVE FILE WAS MADE ON ' + r.saved : 'THE FILE DOES NOT SAY WHEN IT WAS MADE';
    u.planCount = (r.n === 1 ? '1 ITEM WILL BE REPLACED' : r.n + ' ITEMS WILL BE REPLACED') + ', THEN THE GAME RESTARTS';
    u.planSel = IMPORT_CANCEL;
    go('import');
  }

  function updImport(k) {
    if (u.restarting) return null;
    u.planSel = step(u.planSel, IMPORT_ROWS.length, k);
    if (k.back || (k.ok && u.planSel === IMPORT_CANCEL)) {
      blip(false);
      u.plan = null;
      refresh();
      go('saves');
      say('NOTHING CHANGED', C.PALE);
      return null;
    }
    if (!k.ok) return null;
    // IMPORT AND RESTART: the keys that passed, all or nothing, then a fresh start
    if (!writeSave(storage, u.plan.write)) {
      blip(false);
      u.plan = null;
      refresh();
      go('saves');
      say('COULD NOT SAVE (STORAGE BLOCKED)', C.SALMON, SAVES_MSG_TIME);
      return null;
    }
    blip(true);
    u.restarting = true;
    input.onActivate = null;
    if (files) files.restart();
    return null;
  }

  const UPD = { menu: updMenu, records: updRecords, achievements: updAchievements, settings: updSettings, controls: updControls, saves: updSaves, import: updImport };

  // ---- api ----------------------------------------------------------------------------------
  function open(id) {
    for (let i = 0; i < EXTRAS_ROWS.length; i++) if (EXTRAS_ROWS[i].id === id) u.sel = i;
    u.settings = loadSettings(storage);
    u.records = loadRecords(storage);
    u.msg = '';
    stopWaiting();
    go('menu');
  }

  function update() {
    u.now = now();
    if (!u.settings) return 'title';
    // a file chosen or dropped since the last frame (only SAVES takes one)
    const got = files ? files.take() : null;
    if (got !== null && (u.screen === 'saves' || u.screen === 'import') && !u.restarting) gotFile(got);
    u.reading = !!(files && files.reading);
    const fn = UPD[u.screen];
    const res = fn ? fn(keys()) || null : null;
    // the capture is only ever on while CONTROLS waits for a key
    if (u.screen !== 'controls' && input.capture) stopWaiting();
    // the press-time hook only while SAVES is open (main.js clears it on other screens)
    input.onActivate = res === null && !u.restarting && (u.screen === 'saves' || u.screen === 'import') ? activate : null;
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
    get files() { return files; },
  };
}

// A file's name for the confirm screen's header: the font's characters only (A-Z, digits and
// the usual signs; anything else shows as ?), at most 46 characters (the middle cut out).
export function fileLabel(name) {
  let s = typeof name === 'string' && name ? name.toUpperCase() : 'THE FILE';
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c >= 32 && c < 96 ? s.charAt(i) : '?';
  }
  s = out;
  if (s.length > 46) s = s.slice(0, 21) + '...' + s.slice(s.length - 22);
  return s;
}
