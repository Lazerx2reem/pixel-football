// The sixteen countries' flags (docs/specs/phase8-3-countries.md), 12 x 9 px, drawn in code from
// palette colours. Simplified where 12 x 9 cannot hold the detail: no coats of arms and no
// writing; a 2-4 px mark stays only where the flag would otherwise be another country's
// (Croatia's chequy against the Netherlands, Mexico's eagle against Italy), and the sun, the
// sphere, the globe and the taegeuk as a few pixels. Germany's black band and the white flags get
// a 1 px SLATE rim so they hold on the dark panels.
//
// API:
//   FLAG_W = 12, FLAG_H = 9
//   FLAGS: { <code>: [9 strings of 12 characters] }   one character a pixel, KEY below
//   flagRows(code) -> the 9 strings | null
//   hasFlag(id) -> bool                                a country (TEAM_CLUBS ids 16..31)
//   drawFlag(r, id, x, y, s?)   the team id's flag with its top-left at (x, y), s px a pixel
//     (default 1); nothing for a club. Rects from prebuilt runs: no allocation.

import { rect, logGfx } from '../ui.js';
import { C } from '../palette.js';
import { TEAM_CLUBS, NATION_BASE, TEAM_N } from './data.js';

export const FLAG_W = 12;
export const FLAG_H = 9;

const KEY = {
  W: C.WHITE, R: C.RED, Y: C.YELLOW, B: C.BLUE, N: C.NAVY, S: C.CYAN, K: C.INK, G: C.G4, g: C.G3,
  d: C.G2, M: C.MAROON, b: C.BROWN1,
};

export const FLAGS = {
  ESP: [
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
    'YYYYYYYYYYYY',
    'YYYYYYYYYYYY',
    'YYYYYYYYYYYY',
    'YYYYYYYYYYYY',
    'YYYYYYYYYYYY',
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
  ],
  ARG: [
    'SSSSSSSSSSSS',
    'SSSSSSSSSSSS',
    'SSSSSSSSSSSS',
    'WWWWWWWWWWWW',
    'WWWWWYYWWWWW',
    'WWWWWWWWWWWW',
    'SSSSSSSSSSSS',
    'SSSSSSSSSSSS',
    'SSSSSSSSSSSS',
  ],
  FRA: [
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
    'BBBBWWWWRRRR',
  ],
  ENG: [
    'WWWWWRRWWWWW',
    'WWWWWRRWWWWW',
    'WWWWWRRWWWWW',
    'WWWWWRRWWWWW',
    'RRRRRRRRRRRR',
    'WWWWWRRWWWWW',
    'WWWWWRRWWWWW',
    'WWWWWRRWWWWW',
    'WWWWWRRWWWWW',
  ],
  BRA: [
    'GGGGGGGGGGGG',
    'GGGGGYYGGGGG',
    'GGGYYYYYYGGG',
    'GYYYYBBYYYYG',
    'YYYYBBBBYYYY',
    'GYYYYBBYYYYG',
    'GGGYYYYYYGGG',
    'GGGGGYYGGGGG',
    'GGGGGGGGGGGG',
  ],
  POR: [
    'dddddRRRRRRR',
    'dddddRRRRRRR',
    'dddddRRRRRRR',
    'ddddYYRRRRRR',
    'dddYWWYRRRRR',
    'ddddYYRRRRRR',
    'dddddRRRRRRR',
    'dddddRRRRRRR',
    'dddddRRRRRRR',
  ],
  NED: [
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
    'WWWWWWWWWWWW',
    'WWWWWWWWWWWW',
    'WWWWWWWWWWWW',
    'BBBBBBBBBBBB',
    'BBBBBBBBBBBB',
    'BBBBBBBBBBBB',
  ],
  GER: [
    'KKKKKKKKKKKK',
    'KKKKKKKKKKKK',
    'KKKKKKKKKKKK',
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
    'YYYYYYYYYYYY',
    'YYYYYYYYYYYY',
    'YYYYYYYYYYYY',
  ],
  CRO: [
    'RRRRRRRRRRRR',
    'RRRRRRRRRRRR',
    'RRRRWRWRRRRR',
    'WWWWRWRWWWWW',
    'WWWWWRWRWWWW',
    'WWWWRWRWWWWW',
    'NNNNNRWNNNNN',
    'NNNNNNNNNNNN',
    'NNNNNNNNNNNN',
  ],
  MOR: [
    'RRRRRRRRRRRR',
    'RRRRRddRRRRR',
    'RRRRRddRRRRR',
    'RRddddddddRR',
    'RRRddRRddRRR',
    'RRRRddddRRRR',
    'RRRdRddRdRRR',
    'RRRdRRRRdRRR',
    'RRRRRRRRRRRR',
  ],
  ITA: [
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
    'ggggWWWWRRRR',
  ],
  MEX: [
    'ddddWWWWRRRR',
    'ddddWWWWRRRR',
    'ddddWWWWRRRR',
    'ddddWbbWRRRR',
    'ddddWbbWRRRR',
    'ddddWggWRRRR',
    'ddddWWWWRRRR',
    'ddddWWWWRRRR',
    'ddddWWWWRRRR',
  ],
  USA: [
    'BBBBBRRRRRRR',
    'BWBWBWWWWWWW',
    'BBWBBRRRRRRR',
    'BWBWBWWWWWWW',
    'BBBBBRRRRRRR',
    'WWWWWWWWWWWW',
    'RRRRRRRRRRRR',
    'WWWWWWWWWWWW',
    'RRRRRRRRRRRR',
  ],
  JPN: [
    'WWWWWWWWWWWW',
    'WWWWWWWWWWWW',
    'WWWWWRRWWWWW',
    'WWWWRRRRWWWW',
    'WWWWRRRRWWWW',
    'WWWWRRRRWWWW',
    'WWWWWRRWWWWW',
    'WWWWWWWWWWWW',
    'WWWWWWWWWWWW',
  ],
  KOR: [
    'WWWWWWWWWWWW',
    'WWKWWWWWWKWW',
    'WKKWWRRWWKKW',
    'WWWWRRRRWWWW',
    'WWWWBBBBWWWW',
    'WWWWWBBWWWWW',
    'WKKWWWWWWKKW',
    'WWKWWWWWWKWW',
    'WWWWWWWWWWWW',
  ],
  NGA: [
    'ggggWWWWgggg',
    'ggggWWWWgggg',
    'ggggWWWWgggg',
    'ggggWWWWgggg',
    'ggggWWWWgggg',
    'ggggWWWWgggg',
    'ggggWWWWgggg',
    'ggggWWWWgggg',
    'ggggWWWWgggg',
  ],
};

// flags that need the rim on dark panels: a white edge, or Germany's black band
const RIM = { ENG: 1, JPN: 1, KOR: 1, GER: 1 };

export function flagRows(code) { return Object.prototype.hasOwnProperty.call(FLAGS, code) ? FLAGS[code] : null; }
export function hasFlag(id) { return Number.isInteger(id) && id >= NATION_BASE && id < TEAM_N; }

// Runs per country, built once: [x, y, w, tint, ...] (one per horizontal run of a colour).
const RUNS = [];
for (let id = NATION_BASE; id < TEAM_N; id++) {
  const rows = FLAGS[TEAM_CLUBS[id].code], runs = [];
  for (let y = 0; y < FLAG_H; y++) {
    const s = rows[y];
    for (let x = 0; x < FLAG_W;) {
      let e = x + 1;
      while (e < FLAG_W && s[e] === s[x]) e++;
      runs.push(x, y, e - x, KEY[s[x]]);
      x = e;
    }
  }
  RUNS.push({ runs, rim: RIM[TEAM_CLUBS[id].code] === 1 });
}

export function drawFlag(r, id, x, y, s) {
  if (!hasFlag(id)) return;
  const k = s > 1 ? s | 0 : 1, f = RUNS[id - NATION_BASE], a = f.runs;
  const m = f.rim ? 1 : 0;
  logGfx(x - m, y - m, FLAG_W * k + 2 * m, FLAG_H * k + 2 * m, 'flag');
  if (m) rect(r, x - 1, y - 1, FLAG_W * k + 2, FLAG_H * k + 2, C.SLATE, 1);
  for (let i = 0; i < a.length; i += 4) rect(r, x + a[i] * k, y + a[i + 1] * k, a[i + 2] * k, k, a[i + 3], 1);
}
