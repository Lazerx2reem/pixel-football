// Game settings (EXTRAS -> SETTINGS). Pure, no DOM; runs under Node.
//
// Saved as plain JSON under SETTINGS_KEY:
//   { v: 1, commentary: true | false, statsPage: 'auto' | 'off', autoSwitch: true | false,
//     drawPens: false | true, replays: true | false,
//     weather: 'random' | 'clear' | 'rain' | 'snow' | 'windy', difficulty: 0..4 }
// drawPens (SHOOT-OUTS, default OFF): a drawn friendly (1 PLAYER / 2 PLAYERS) goes to penalties.
// replays (REPLAYS, default ON): a replay of every goal in a 1P / 2P / career match.
// weather (WEATHER, default RANDOM): the weather the match-up (vs) screen starts on for 1 PLAYER
// / 2 PLAYERS friendlies (src/weather.js; the time of day is chosen there, default RANDOM).
// difficulty is the title's DIFFICULTY row (club matches, 0 ROOKIE .. 4 EXPERT, default 2
// NORMAL): a stored field with no row on the SETTINGS screen (SETTING_FIELDS).
//
// API:
//   SETTINGS_KEY = 'floodlight-fives.settings.v1'
//   SETTING_ROWS   the rows of the SETTINGS screen, in order: { key, label, values, words, help }
//                  (values[i] is shown as words[i]; values[0] is the default). A later phase
//                  adds a row by appending one entry here: the defaults, the decoder and the
//                  screen all follow from this list.
//   SETTING_FIELDS stored values without a row: { key, values, def } (def = the default)
//   defaultSettings() -> s
//   encodeSettings(s) -> string; decodeSettings(text) -> s | null (strict; never throws)
//   loadSettings(storage) -> s (defaults when missing or corrupt; never throws)
//   storeSettings(storage, s) -> boolean       storage: any { getItem, setItem } (may throw)
//   cycleSetting(s, key, dir) -> s             the next (dir 1) or previous (dir -1) value
//
// The decoder is strict: anything but an object with v: 1 and only known keys, each holding
// one of its row's values, is refused (null -> the defaults). A known key that is missing
// takes its default, so a save from before a row (or field) was added still loads.

export const SETTINGS_KEY = 'floodlight-fives.settings.v1';

export const SETTING_ROWS = [
  { key: 'commentary', label: 'COMMENTARY', values: [true, false], words: ['ON', 'OFF'],
    help: 'ONE-LINE MATCH COMMENTARY AT THE BOTTOM' },
  { key: 'statsPage', label: 'STATS PAGE', values: ['auto', 'off'], words: ['AUTO', 'OFF'],
    help: 'LEFT/RIGHT ON THE RESULT SCREEN FOR STATS' },
  { key: 'autoSwitch', label: 'AUTO-SWITCH', values: [true, false], words: ['ON', 'OFF'],
    help: 'SWITCH TO THE PLAYER NEAREST THE BALL' },
  { key: 'drawPens', label: 'SHOOT-OUTS', values: [false, true], words: ['OFF', 'ON'],
    help: 'A DRAWN FRIENDLY GOES TO PENALTIES' },
  { key: 'replays', label: 'REPLAYS', values: [true, false], words: ['ON', 'OFF'],
    help: 'SHOW A REPLAY AFTER EVERY GOAL' },
  { key: 'weather', label: 'WEATHER', values: ['random', 'clear', 'rain', 'snow', 'windy'],
    words: ['RANDOM', 'CLEAR', 'RAIN', 'SNOW', 'WINDY'],
    help: 'THE WEATHER A FRIENDLY STARTS ON (MATCH-UP SCREEN)' },
];

export const SETTING_FIELDS = [
  { key: 'difficulty', values: [0, 1, 2, 3, 4], def: 2 },     // default NORMAL
];

function rowOf(key) {
  for (let i = 0; i < SETTING_ROWS.length; i++) if (SETTING_ROWS[i].key === key) return SETTING_ROWS[i];
  for (let i = 0; i < SETTING_FIELDS.length; i++) if (SETTING_FIELDS[i].key === key) return SETTING_FIELDS[i];
  return null;
}

export function defaultSettings() {
  const s = { v: 1 };
  for (const r of SETTING_ROWS) s[r.key] = r.values[0];
  for (const r of SETTING_FIELDS) s[r.key] = r.def;
  return s;
}

export function encodeSettings(s) { return JSON.stringify(s); }

export function decodeSettings(text) {
  try {
    if (typeof text !== 'string' || text.length > 4000) return null;
    const x = JSON.parse(text);
    if (x === null || typeof x !== 'object' || Array.isArray(x)) return null;
    if (x.v !== 1) return null;
    const out = defaultSettings();
    for (const k of Object.keys(x)) {
      if (k === 'v') continue;
      const r = rowOf(k);
      if (!r || r.values.indexOf(x[k]) < 0) return null;
      out[k] = x[k];
    }
    return out;
  } catch (e) {
    return null;
  }
}

export function loadSettings(storage) {
  try {
    if (storage) {
      const t = storage.getItem(SETTINGS_KEY);
      if (typeof t === 'string') {
        const s = decodeSettings(t);
        if (s) return s;
      }
    }
  } catch (e) { /* the defaults */ }
  return defaultSettings();
}

export function storeSettings(storage, s) {
  try {
    if (!storage) return false;
    storage.setItem(SETTINGS_KEY, encodeSettings(s));
    return true;
  } catch (e) { return false; }
}

export function cycleSetting(s, key, dir) {
  const r = rowOf(key);
  if (!r) return s;
  let i = r.values.indexOf(s[key]);
  if (i < 0) i = 0;
  const n = r.values.length;
  s[key] = r.values[(i + (dir < 0 ? n - 1 : 1)) % n];
  return s;
}
