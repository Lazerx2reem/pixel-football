// Game settings (EXTRAS -> SETTINGS). Pure, no DOM; runs under Node.
//
// Saved as plain JSON under SETTINGS_KEY:
//   { v: 1, commentary: true | false, statsPage: 'auto' | 'off', autoSwitch: true | false,
//     drawPens: false | true, replays: true | false,
//     weather: 'random' | 'clear' | 'rain' | 'snow' | 'windy',
//     music: 0..10, effects: 0..10, crowd: 0..10, vibration: true | false, fouls: true | false,
//     screenFx: true | false, difficulty: 0..4, quickFormat: 0..2, quickClub: -1..15,
//     diffChosen: true | false, quickWon: true | false }
// drawPens (SHOOT-OUTS, default OFF): a drawn friendly (1 PLAYER / 2 PLAYERS) goes to penalties.
// replays (REPLAYS, default ON): a replay of every goal in a 1P / 2P / career match.
// weather (WEATHER, default RANDOM): the weather the match-up (vs) screen starts on for 1 PLAYER
// / 2 PLAYERS friendlies (src/weather.js; the time of day is chosen there, default RANDOM).
// music / effects / crowd (MUSIC 6, EFFECTS 8, CROWD 8 by default): volume levels, 0 silent
// (src/audio.js volumeGain; 8 is the mix as it always was). vibration (VIBRATION, default ON):
// gamepad rumble on kicks, tackles and goals (src/input.js rumble). fouls (FOULS, default ON):
// fouls, free kicks and penalties (the engine's `fouls`) in every match a human plays: 1 PLAYER,
// 2 PLAYERS (versus and co-op), career and SUMMER CUP matches; never online, in training, the
// title's attract match or a simulated match. screenFx (SCREEN EFFECTS, default ON): the
// renderer's scanlines and vignette (src/renderer.js fx; the T key toggled them before T
// became the team key).
// difficulty is the title's DIFFICULTY row (club matches, 0 ROOKIE .. 4 EXPERT, default 2
// NORMAL): a stored field with no row on the SETTINGS screen (SETTING_FIELDS). So are the title's
// PLAY NOW fields (src/quick.js, docs/specs/phase8-1-quick-matches.md): quickFormat (an index into
// FORMATS: 5V5, 3V3, 1V1; default 0), quickClub (the last club kicked off with as player 1, -1
// before any: HOLLOWMEAD), diffChosen (a DIFFICULTY was chosen on the title) and quickWon (a quick
// match won): either ends a newcomer's ROOKIE level in PLAY NOW.
//
// API:
//   SETTINGS_KEY = 'floodlight-fives.settings.v1'
//   SETTING_ROWS   the value rows of the SETTINGS screen, in order: { key, label, values, words,
//                  help, def?, level? } (values[i] is shown as words[i]; the default is `def`
//                  when given, else values[0]; level: a 0..10 volume, drawn as a meter, whose
//                  LEFT/RIGHT stop at the ends instead of wrapping). A later phase adds a row by
//                  appending one entry here: the defaults, the decoder and the screen all follow
//                  from this list.
//   SETTING_LINKS  rows after the value rows that open a screen: { id, label, word, help }
//                  (CONTROLS: the key bindings, src/keys.js); they store nothing
//   SETTINGS_SCREEN  SETTING_ROWS then SETTING_LINKS: the rows the SETTINGS screen lists
//   SETTING_FIELDS stored values without a row: { key, values, def } (def = the default)
//   rowDefault(row) -> the row's default value
//   defaultSettings() -> s
//   encodeSettings(s) -> string; decodeSettings(text) -> s | null (strict; never throws)
//   loadSettings(storage) -> s (defaults when missing or corrupt; never throws)
//   storeSettings(storage, s) -> boolean       storage: any { getItem, setItem } (may throw)
//   cycleSetting(s, key, dir, wrap) -> s       the next (dir 1) or previous (dir -1) value; a
//                                              level row stops at its ends unless wrap is true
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
  level('music', 'MUSIC', 6, 'MUSIC VOLUME: THE TITLE AND THE MENUS'),
  level('effects', 'EFFECTS', 8, 'KICKS, WHISTLES, SAVES AND THE GOAL TUNE'),
  level('crowd', 'CROWD', 8, 'THE CROWD IN THE STANDS'),
  { key: 'vibration', label: 'VIBRATION', values: [true, false], words: ['ON', 'OFF'],
    help: 'GAMEPAD RUMBLE ON KICKS, TACKLES AND GOALS' },
  { key: 'fouls', label: 'FOULS', values: [true, false], words: ['ON', 'OFF'],
    help: 'FREE KICKS AND PENALTIES FOR LATE TACKLES' },
  { key: 'screenFx', label: 'SCREEN EFFECTS', values: [true, false], words: ['ON', 'OFF'],
    help: 'SCANLINES AND DARKER CORNERS, LIKE AN OLD TV' },
];

// A volume row: 0 (shown OFF) .. 10, default `def`.
function level(key, label, def, help) {
  const values = [], words = [];
  for (let i = 0; i <= 10; i++) { values.push(i); words.push(i === 0 ? 'OFF' : String(i)); }
  return { key, label, values, words, help, def, level: true };
}

export const SETTING_LINKS = [
  { id: 'controls', label: 'CONTROLS', word: 'KEYBOARD', help: 'CHANGE THE KEYS OF PLAYER 1 AND PLAYER 2' },
];

export const SETTINGS_SCREEN = SETTING_ROWS.concat(SETTING_LINKS);

export function rowDefault(r) { return r.def !== undefined ? r.def : r.values[0]; }

export const SETTING_FIELDS = [
  { key: 'difficulty', values: [0, 1, 2, 3, 4], def: 2 },     // default NORMAL
  { key: 'quickFormat', values: [0, 1, 2], def: 0 },           // PLAY NOW: 5V5
  { key: 'quickClub', values: [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], def: -1 },
  { key: 'diffChosen', values: [false, true], def: false },
  { key: 'quickWon', values: [false, true], def: false },
];

function rowOf(key) {
  for (let i = 0; i < SETTING_ROWS.length; i++) if (SETTING_ROWS[i].key === key) return SETTING_ROWS[i];
  for (let i = 0; i < SETTING_FIELDS.length; i++) if (SETTING_FIELDS[i].key === key) return SETTING_FIELDS[i];
  return null;
}

export function defaultSettings() {
  const s = { v: 1 };
  for (const r of SETTING_ROWS) s[r.key] = rowDefault(r);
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
    // every known key first takes its default (a save from before a row was added loads), then
    // the stored keys are checked strictly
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

export function cycleSetting(s, key, dir, wrap) {
  const r = rowOf(key);
  if (!r) return s;
  let i = r.values.indexOf(s[key]);
  if (i < 0) i = 0;
  const n = r.values.length;
  if (r.level && wrap !== true) i = Math.max(0, Math.min(n - 1, i + (dir < 0 ? -1 : 1)));
  else i = (i + (dir < 0 ? n - 1 : 1)) % n;
  s[key] = r.values[i];
  return s;
}
