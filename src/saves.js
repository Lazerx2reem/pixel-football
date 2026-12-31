// Save files (EXTRAS -> SAVES): everything the game keeps in the browser, as one .json file, to
// move it to another browser or computer or to keep a backup. Pure, no DOM; runs under Node.
// The browser side (the download, the file chooser, a dropped file, the restart) is
// src/extras/files.js; the screens are in src/extras/ui.js and screens.js.
//
// The file (not pretty-printed):
//   { "game": "floodlight-fives", "format": 1, "saved": "<ISO time>",
//     "data": { "<storage key>": "<the raw stored string>", ... } }
// Each value is the stored string exactly as it was (it is checked here, never rewritten); a
// key that is absent, or whose stored value fails its own decoder, is left out.
//
// API:
//   SAVE_GAME = 'floodlight-fives', SAVE_FORMAT = 1, MAX_FILE_BYTES (8 MB)
//   SAVE_ITEMS   the registry, in the order the screens list them: { key, label, check(text) ->
//                decoded | null (the key's own strict decoder; never throws), sum(decoded) ->
//                a short line about it, none: what the SAVES screen says when it is absent,
//                follows?: an item that goes with another one and has no line of its own }.
//                A later storage key is one entry here.
//   WHY          the refusal messages
//   fileName(date) -> 'floodlight-fives-save-YYYY-MM-DD.json' (the local date)
//   buildSave(storage, date) -> { ok: true, text, name, count, keys } | { ok: false } (blocked)
//                count: the items saved (a follower is not counted on its own)
//   readSave(text) -> { ok: false, why } | { ok: true, items, write, n, saved }
//                items: one per registry entry with a line: { item, state: 'replace' | 'damaged'
//                | 'absent', sum }; write: [[key, string | null (remove)]] in registry order;
//                n: the items replaced; saved: the file's own time ('' when not a valid one)
//   writeSave(storage, write) -> boolean   all or nothing: when a write throws, every key
//                already written goes back to its old value (removed if it was absent)
//   onBrowser(storage) -> { blocked, lines: [{ item, state: 'saved' | 'damaged' | 'absent',
//                sum }] }   what is stored now (the SAVES screen's ON THIS BROWSER list)
//   savedWhen(iso) -> 'YYYY-MM-DD HH:MM' (local) or '' when it is not a valid time
//
// Import rules: unknown keys in data are ignored. A known key's value must be a string that
// passes its decoder (the career report flag: exactly '1'), else it is DAMAGED and skipped
// while the others still import. The career report flag follows the career: when the career is
// written the flag is written from the file, or removed when the file has none (or a damaged
// one); when the career is not written the flag is left alone.

import { SETTINGS_KEY, decodeSettings, defaultSettings } from './settings.js';
import { KEYS_KEY, decodeKeys, defaultKeys } from './keys.js';
import { RECORDS_KEY, decodeRecords, MODES } from './records.js';
import { TEAMS_KEY, decodeEdits, defaultEdits } from './teams/teams.js';
import { TOURNAMENT_KEY, NATIONS_KEY, decodeCup, ROUNDS as CUP_ROUNDS, ROUND_NAME } from './tournament/logic.js';
import { SAVE_KEY as CAREER_KEY, UNSEEN_KEY, decode as decodeCareer } from './career/save.js';
import { CLUBS } from './career/data.js';
import { MOMENTS_KEY, decodeMoments, momentsSum } from './moments/save.js';

export const SAVE_GAME = 'floodlight-fives';
export const SAVE_FORMAT = 1;
export const MAX_FILE_BYTES = 8 * 1024 * 1024;

export const WHY = {
  big: 'THAT FILE IS TOO BIG FOR A SAVE FILE (OVER 8 MB)',
  read: 'COULD NOT READ THAT FILE',
  json: 'THAT FILE IS NOT A SAVE FILE (IT IS NOT JSON)',
  foreign: 'THAT IS NOT A FLOODLIGHT FIVES SAVE FILE',
  noData: 'THAT SAVE FILE HAS NO DATA IN IT',
  nothing: 'NOTHING IN THAT FILE CAN BE USED',
};

function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }

// ---- summaries (short lines; the screens fit them to their columns) --------------------------
function careerSum(s) {
  const club = CLUBS[s.userClub] ? CLUBS[s.userClub].name : 'A CLUB';
  return club + ' - ' + (s.phase === 'done' ? 'COMPLETE' : 'SEASON ' + s.season);
}
function cupSum(c) { return c.round >= CUP_ROUNDS ? 'FINISHED' : 'NEXT: ' + ROUND_NAME[c.round]; }
function recordsSum(r) {
  let p = 0;
  for (const m of MODES) p += r.modes[m].p;
  return plural(p, 'MATCH', 'MATCHES') + ', ' + plural(r.ach.length, 'ACHIEVEMENT', 'ACHIEVEMENTS');
}
function teamsSum(e) {
  const d = defaultEdits();
  let n = 0;
  for (let i = 0; i < d.clubs.length; i++) if (JSON.stringify(e.clubs[i]) !== JSON.stringify(d.clubs[i])) n++;
  return n ? plural(n, 'CLUB', 'CLUBS') + ' EDITED' : 'NO CLUB EDITED';
}
function settingsSum(s) {
  const d = defaultSettings();
  let n = 0;
  for (const k of Object.keys(d)) if (s[k] !== d[k]) n++;
  return n ? plural(n, 'SETTING', 'SETTINGS') + ' CHANGED' : 'ALL AT THE DEFAULTS';
}
function keysSum(b) {
  const d = defaultKeys();
  let n = 0;
  for (let i = 0; i < d.p1.length; i++) { if (b.p1[i] !== d.p1[i]) n++; if (b.p2[i] !== d.p2[i]) n++; }
  return n ? plural(n, 'KEY', 'KEYS') + ' CHANGED' : 'THE DEFAULT KEYS';
}

export const SAVE_ITEMS = [
  { key: CAREER_KEY, label: 'CAREER', check: decodeCareer, sum: careerSum, none: 'NO CAREER' },
  // a played career match whose report has not been shown yet (src/career/ui.js)
  { key: UNSEEN_KEY, label: 'CAREER REPORT', check: (t) => (t === '1' ? true : null), sum: () => '', none: '', follows: CAREER_KEY },
  { key: TOURNAMENT_KEY, label: 'SUMMER CUP', check: decodeCup, sum: cupSum, none: 'NO CUP UNDER WAY' },
  { key: NATIONS_KEY, label: 'NATIONS CUP', check: decodeCup, sum: cupSum, none: 'NO CUP UNDER WAY' },
  { key: RECORDS_KEY, label: 'RECORDS', check: decodeRecords, sum: recordsSum, none: 'NONE YET' },
  { key: TEAMS_KEY, label: 'TEAMS', check: decodeEdits, sum: teamsSum, none: 'NO CLUB EDITED' },
  { key: SETTINGS_KEY, label: 'SETTINGS', check: decodeSettings, sum: settingsSum, none: 'ALL AT THE DEFAULTS' },
  { key: KEYS_KEY, label: 'CONTROLS', check: decodeKeys, sum: keysSum, none: 'THE DEFAULT KEYS' },
  { key: MOMENTS_KEY, label: 'MOMENTS', check: decodeMoments, sum: momentsSum, none: 'NONE PLAYED YET' },
];

// A decoder's verdict, never throwing (null: refused).
function checked(item, text) {
  if (typeof text !== 'string') return null;
  try {
    const x = item.check(text);
    return x === null || x === undefined ? null : x;
  } catch (e) { return null; }
}
function summary(item, x) {
  try { return String(item.sum(x)); } catch (e) { return ''; }
}

function two(n) { return (n < 10 ? '0' : '') + n; }

export function fileName(date) {
  return 'floodlight-fives-save-' + date.getFullYear() + '-' + two(date.getMonth() + 1) + '-' + two(date.getDate()) + '.json';
}

export function savedWhen(iso) {
  if (typeof iso !== 'string' || iso.length > 40) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
}

// ---- export ---------------------------------------------------------------------------------
export function buildSave(storage, date) {
  if (!storage) return { ok: false };
  const data = {}, keys = [];
  let count = 0;
  try {
    for (const it of SAVE_ITEMS) {
      const t = storage.getItem(it.key);
      if (checked(it, t) === null) continue;
      data[it.key] = t;
      keys.push(it.key);
      if (!it.follows) count++;
    }
  } catch (e) { return { ok: false }; }
  let saved = '';
  try { saved = date.toISOString(); } catch (e) { saved = ''; }
  const text = JSON.stringify({ game: SAVE_GAME, format: SAVE_FORMAT, saved, data });
  return { ok: true, text, name: fileName(date), count, keys };
}

// ---- import ---------------------------------------------------------------------------------
function isObj(x) { return x !== null && typeof x === 'object' && !Array.isArray(x); }
function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }

export function readSave(text) {
  if (typeof text !== 'string') return { ok: false, why: WHY.read };
  if (text.length > MAX_FILE_BYTES) return { ok: false, why: WHY.big };
  let x;
  try { x = JSON.parse(text); } catch (e) { return { ok: false, why: WHY.json }; }
  if (!isObj(x) || x.game !== SAVE_GAME || x.format !== SAVE_FORMAT) return { ok: false, why: WHY.foreign };
  const data = x.data;
  if (!isObj(data)) return { ok: false, why: WHY.noData };
  // each known key by its own decoder
  const state = new Map(), value = new Map();
  for (const it of SAVE_ITEMS) {
    if (!own(data, it.key)) { state.set(it.key, 'absent'); continue; }
    const v = data[it.key], d = checked(it, v);
    if (d === null) { state.set(it.key, 'damaged'); continue; }
    state.set(it.key, 'replace');
    value.set(it.key, { text: v, decoded: d });
  }
  const items = [], write = [];
  let n = 0;
  for (const it of SAVE_ITEMS) {
    if (it.follows) {
      // written (or removed) only with the item it follows
      if (state.get(it.follows) === 'replace') write.push([it.key, state.get(it.key) === 'replace' ? value.get(it.key).text : null]);
      continue;
    }
    const st = state.get(it.key);
    items.push({ item: it, state: st, sum: st === 'replace' ? summary(it, value.get(it.key).decoded) : '' });
    if (st === 'replace') { n++; write.push([it.key, value.get(it.key).text]); }
  }
  if (n === 0) return { ok: false, why: WHY.nothing };
  return { ok: true, items, write, n, saved: savedWhen(x.saved) };
}

export function writeSave(storage, write) {
  if (!storage || !Array.isArray(write)) return false;
  const old = [];
  try {
    for (const w of write) {
      const o = storage.getItem(w[0]);
      old.push(typeof o === 'string' ? o : null);
    }
  } catch (e) { return false; }
  let i = 0;
  try {
    for (; i < write.length; i++) {
      const k = write[i][0], v = write[i][1];
      if (v === null) storage.removeItem(k); else storage.setItem(k, v);
    }
    return true;
  } catch (e) {
    // put back every key touched (the one that failed too), newest first
    for (let j = Math.min(i, write.length - 1); j >= 0; j--) {
      try {
        const k = write[j][0];
        if (old[j] === null) storage.removeItem(k); else storage.setItem(k, old[j]);
      } catch (e2) { /* blocked: nothing more can be done */ }
    }
    return false;
  }
}

// ---- what is stored now -----------------------------------------------------------------------
export function onBrowser(storage) {
  const lines = [];
  if (!storage) return { blocked: true, lines };
  try {
    for (const it of SAVE_ITEMS) {
      if (it.follows) continue;
      const t = storage.getItem(it.key);
      if (typeof t !== 'string') { lines.push({ item: it, state: 'absent', sum: it.none }); continue; }
      const d = checked(it, t);
      if (d === null) lines.push({ item: it, state: 'damaged', sum: 'DAMAGED - LEFT OUT OF A SAVE FILE' });
      else lines.push({ item: it, state: 'saved', sum: summary(it, d) });
    }
  } catch (e) { return { blocked: true, lines: [] }; }
  return { blocked: false, lines };
}
