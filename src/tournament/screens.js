// TOURNAMENT drawing (docs/specs/phase3-1-tournament.md section 4; the NATIONS CUP,
// docs/specs/phase8-3-countries.md: the same screens under the cup's name, its teams the
// countries with their flags where a row has room). Draw-only: each function
// takes the renderer, the UI context built by ui.js and the clock, and paints one whole SW x SH
// (400x225) menu screen with opaque panels through the src/ui.js primitives and the career
// screen helpers, palette-index tints only (palette-exact). Same layout and colours as the
// career and team screens: header strip y 1..16, content y 22..202, footer rule at FOOT (206)
// with the prompt (or a message) at y 211. Menus may allocate (strings, small arrays); nothing
// here runs during a match. The cup's ids are 0..15; the team is u.base + id (teamOf).

import { rect, label, labelC, labelR, labelFit, numSigned, hline, panel, logCover, LEVEL_LABEL, LEVEL_TINT, hitRow } from '../ui.js';
import { C } from '../palette.js';
import { overall, slotOverall, TACTICS } from '../career/model.js';
import {
  frame, footer, bar, crow, stars, box, kitIcon, drawConfirm, tacticTint, attrTint, tabs, hitPrompt,
  POS3, SLOT3, SW, SH, CX, ML, MR, FOOT,
} from '../career/screens.js';
import { dispName } from '../career/flow.js';
import { tieWinner } from '../career/schedule.js';
import { LEAGUES, TEAM_CLUBS } from '../teams/data.js';
import * as T from '../teams/teams.js';
import { pickWeather } from '../weather.js';
import * as L from './logic.js';
import { keyLabel, keysLine } from '../keys.js';
import { bothKeysLine, teamName } from '../teams/screens.js';
import { drawFlag } from '../teams/flags.js';

const FY = FOOT + 5;
export const PAGES = ['GROUPS', 'FIXTURES', 'BRACKET'];
// NEW CUP: who plays (ui.js reads `kind`), each with its line of help (helpN: the NATIONS CUP's).
export const PLAYER_ROWS = [
  { kind: '1p', label: '1 PLAYER', help: 'YOUR CLUB AGAINST 15 CPU CLUBS', helpN: 'YOUR COUNTRY AGAINST 15 CPU COUNTRIES' },
  { kind: 'vs', label: '2 PLAYERS - VERSUS', help: 'A CLUB EACH - YOU CAN MEET IN THE KNOCKOUTS', helpN: 'A COUNTRY EACH - YOU CAN MEET IN THE KNOCKOUTS' },
  { kind: 'coop', label: '2 PLAYERS - TOGETHER', help: 'P1 AND P2 ON ONE CLUB AGAINST THE CPU', helpN: 'P1 AND P2 ON ONE COUNTRY AGAINST THE CPU' },
];
const PLAYER_Y = [46, 86, 126];
const KIND_WORD = { '1p': '1 PLAYER', vs: 'VERSUS', coop: 'TOGETHER' };

// The cup's team id -> its club or country (the TEAMS edits, or a country's fixed defaults).
function teamOf(u, id) { return T.clubEdit(u.edits, u.base + id); }
function chipOf(u, id) { return TEAM_CLUBS[u.base + id].kit.chip; }
function nameOf(u, id) { return teamOf(u, id).name; }
function word(u) { return u.base ? 'COUNTRY' : 'CLUB'; }
// A name for a narrow column (6 px a character): whole words dropped from the end until it
// fits ('STARLING VALE' -> 'STARLING'); a single word too long is cut by labelFit.
function fitName(s, w) {
  const n = Math.floor(w / 6);
  while (s.length > n && s.lastIndexOf(' ') > 0) s = s.slice(0, s.lastIndexOf(' '));
  return s;
}
function codeOf(u, id) { return id >= 0 ? teamOf(u, id).code : 'TBD'; }
// The tag of a human club ('YOU', 'P1', 'P2', 'P1+P2'), or ''.
function tagOf(cup, id) {
  const h = L.humanOf(cup, id);
  if (h < 0) return '';
  if (cup.kind === 'coop') return 'P1+P2';
  if (cup.kind === '1p') return 'YOU';
  return h ? 'P2' : 'P1';
}

// 'CPU DIFFICULTY NORMAL' centred, the level in its colour.
function diffLine(r, diff, y, lead) {
  const d = LEVEL_LABEL[diff], s = lead + ' ', w = (s.length + d.length) * 6, x = Math.round(CX - w / 2);
  label(r, s, x, y, C.PALE, 1);
  label(r, d, x + s.length * 6, y, LEVEL_TINT[diff], 1);
}

function drawPending(r, u) {
  const s = u.pending.text;
  const w = s.length * 6 + 40, h = 30;
  const x = Math.round(CX - w / 2), y = Math.round(SH / 2 - h / 2);
  logCover(x - 1, y - 1, w + 2, h + 2);
  rect(r, x - 1, y - 1, w + 2, h + 2, C.INK, 1);
  panel(r, x, y, w, h);
  labelC(r, s, CX, y + 11, C.WHITE, 1);
}

// ---- the choice of cup -----------------------------------------------------------------------
// A cup's saved state in a line: 'FINISHED - ESP WON THE CUP', 'NEXT: MATCHDAY 2', ... (u: the
// TEAMS edits and the cup's base)
function whenLine(u, c) {
  const ch = L.champion(c);
  return ch >= 0 ? 'FINISHED - ' + codeOf(u, ch) + ' WON THE CUP' : (c.live >= 0 ? 'A MATCH WAS LEFT - ' : 'NEXT: ') + L.ROUND_NAME[c.round];
}
// Each cup in a box: its name (the row), its teams, its saved cup (who, then where it is).
const CUP_Y = [48, 114];
function drawCups(r, u) {
  frame(r, 'TOURNAMENT', 'FLOODLIGHT FIVES');
  labelC(r, 'WHICH CUP?', CX, 30, C.CREAM, 1);
  for (let k = 0; k < L.CUPS.length; k++) {
    const cp = L.CUPS[k], y = CUP_Y[k], on = u.cupSel === k, c = u.cups[k];
    const v = { edits: u.edits, base: cp.base };
    box(r, 40, y, SW - 80, 60, null);
    crow(r, cp.name, CX, y + 8, on, C.CREAM, 160);
    labelC(r, 'THE 16 ' + cp.teams + ' - GROUPS, THEN THE KNOCKOUTS', CX, y + 22, on ? C.CHALK : C.STEEL, 1);
    if (c) {
      const who = c.kind === 'vs' ? 'VERSUS - P1 ' + codeOf(v, c.clubs[0]) + ' V P2 ' + codeOf(v, c.clubs[1]) : KIND_WORD[c.kind] + ' - ' + nameOf(v, c.clubs[0]);
      labelC(r, 'SAVED CUP: ' + who, CX, y + 34, on ? C.WHITE : C.PALE, 1);
      labelC(r, whenLine(v, c), CX, y + 46, on ? C.WHITE : C.PALE, 1);
    } else labelC(r, 'NO SAVED CUP', CX, y + 40, C.STEEL, 1);
  }
  crow(r, 'BACK', CX, 189, u.cupSel === L.CUPS.length, undefined, 150);
  footer(r, u, 'ENTER - SELECT   UP/DOWN - CUP', 'ESC - TITLE');
}

// ---- hub ------------------------------------------------------------------------------------
function drawHub(r, u) {
  frame(r, u.name, 'FLOODLIGHT FIVES');
  labelC(r, u.name, CX, 30, C.CREAM, 2);
  labelC(r, '16 ' + (u.base ? 'COUNTRIES' : 'CLUBS') + ' - 4 GROUPS OF 4 - THEN THE KNOCKOUTS', CX, 54, C.PALE, 1);
  const c = u.cup;
  box(r, 50, 70, 300, 54, c ? 'SAVED CUP' : 'NO SAVED CUP', c ? C.PALE : C.STEEL);
  if (c) {
    let who = KIND_WORD[c.kind] + ' - ' + nameOf(u, c.clubs[0]);
    if (c.kind === 'vs') who = 'P1 ' + nameOf(u, c.clubs[0]) + ' V P2 ' + nameOf(u, c.clubs[1]);
    labelC(r, who, CX, 91, C.WHITE, 1);
    diffLine(r, c.diff, 105, whenLine(u, c) + ' -');
  } else {
    labelC(r, 'PLAY ALONE, VERSUS A FRIEND OR TOGETHER', CX, 98, C.PALE, 1);
  }
  const items = u.hubItems;
  for (let i = 0; i < items.length; i++) crow(r, items[i].t, CX, 142 + i * 17, u.hubSel === i, undefined, 150);
  footer(r, u, 'ENTER - SELECT   ESC - BACK');
}

// ---- setup -----------------------------------------------------------------------------------
function drawPlayers(r, u) {
  frame(r, u.name + ' - NEW CUP', 'WHO PLAYS?');
  for (let i = 0; i < PLAYER_ROWS.length; i++) {
    const rw = PLAYER_ROWS[i], on = u.players === i, y = PLAYER_Y[i];
    crow(r, rw.label, CX, y, on, C.PALE, 240);
    labelC(r, u.base ? rw.helpN : rw.help, CX, y + 16, on ? C.CHALK : C.STEEL, 1);
  }
  hline(r, 80, 160, SW - 160, C.NAVY);
  diffLine(r, u.diff, 168, u.base ? 'CPU COUNTRIES PLAY ON' : 'CPU CLUBS PLAY ON');
  labelC(r, 'SET ON THE TITLE SCREEN - A LEVEL KNOCKOUT GOES TO PENALTIES', CX, 182, C.STEEL, 1);
  footer(r, u, 'ENTER - CHOOSE   UP/DOWN - PLAYERS', 'ESC - BACK');
}

const PICK_TITLE = { '1p': ['PICK YOUR '], vs: ['P1 - PICK YOUR ', 'P2 - PICK YOUR '], coop: ['TOGETHER - PICK YOUR '] };
const NATION_TABS = [LEAGUES[2] + ' 1/2', LEAGUES[2] + ' 2/2'];

// The cup's two pages of 8 (u.league 0 / 1): the two leagues, or the countries' two pages.
function drawPick(r, u) {
  const e = u.edits, n = u.kind === 'vs' ? 3 : 2, b = u.base;
  frame(r, u.name + ' - ' + PICK_TITLE[u.kind][u.role] + word(u), 'STEP ' + (u.role + 2) + ' OF ' + n);
  tabs(r, b ? NATION_TABS : LEAGUES.slice(0, 2), u.league, 8, 21);
  labelR(r, b ? 'LEFT/RIGHT - PAGE' : 'LEFT/RIGHT - LEAGUE', MR, 24, C.PALE);
  label(r, word(u), 28, 43, C.STEEL, 1);
  label(r, 'CODE', 160, 43, C.STEEL, 1);
  label(r, 'RATING', 206, 43, C.STEEL, 1);
  labelR(r, 'STR', 296, 43, C.STEEL);
  hline(r, 6, 53, SW - 12, C.NAVY);
  const other = u.role === 1 ? u.picks[0] : -1;
  for (let i = 0; i < 8; i++) {
    const id = u.league * 8 + i, y = 59 + i * 13, on = u.row === i, c = teamOf(u, id);
    hitRow(6, y - 3, SW - 12, 13, on, 0);
    if (on) { bar(r, 6, y, SW - 12); label(r, '>', 14, y, C.YELLOW, 1); }
    teamName(r, b + id, c.name, 28, y, id === other ? C.STEEL : on ? C.WHITE : chipOf(u, id));
    label(r, c.code, 160, y, on ? C.WHITE : C.CHALK, 1);
    stars(r, TEAM_CLUBS[b + id].stars, 206, y);
    const s = T.strength(e, b + id);
    labelR(r, String(s), 296, y, attrTint(s));
    if (id === other) label(r, 'P1', 316, y, C.YELLOW, 1);
  }
  const id = b + u.league * 8 + u.row, cl = T.club(e, id);
  box(r, 8, 162, SW - 16, 40, null);
  kitIcon(r, cl.kit, 18, 168);
  kitIcon(r, cl.alt, 32, 168);
  teamName(r, id, cl.name + ' (' + cl.code + ')', 52, 167, cl.kit.chip);
  stars(r, cl.stars, 350, 167);
  label(r, 'STRENGTH', 52, 179, C.STEEL, 1);
  label(r, String(T.strength(e, id)), 106, 179, C.WHITE, 1);
  label(r, 'TACTIC', 142, 179, C.STEEL, 1);
  label(r, TACTICS[cl.tactic], 184, 179, tacticTint(cl.tactic), 1);
  const order = [0, 1, 2, 3, 4, 5, 6, 7].sort((a, b) => (overall(cl.players[b]) - overall(cl.players[a])) || (a - b));
  label(r, 'BEST', 52, 191, C.STEEL, 1);
  for (let k = 0; k < 2; k++) {
    const p = cl.players[order[k]], bx = 86 + k * 150;
    labelFit(r, dispName(p), bx, 191, 78, C.CHALK, 0);
    label(r, POS3[p.pos], bx + 84, 191, C.PALE, 1);
    labelR(r, String(overall(p)), bx + 126, 191, attrTint(overall(p)));
  }
  footer(r, u, 'ENTER - PICK   UP/DOWN - CHOOSE', 'ESC - BACK');
}

// ---- the cup screen ---------------------------------------------------------------------------
function cupPrompt(u) {
  const c = u.cup;
  if (u.after) return c.round >= L.ROUNDS ? 'ENTER - CHAMPIONS' : 'ENTER - NEXT ROUND';
  if (c.round >= L.ROUNDS) return 'ENTER - CHAMPIONS';
  const fi = L.nextHuman(c);
  if (fi < 0) return 'ENTER - SIMULATE ROUND';
  if (c.kind !== 'vs') return 'ENTER - PLAY';
  const f = L.fixtures(c, c.round)[fi], a = L.humanOf(c, f[0]), b = L.humanOf(c, f[1]);
  if (a >= 0 && b >= 0) return 'ENTER - PLAY P1 V P2';
  return (a === 1 || b === 1) ? 'ENTER - PLAY P2\'S MATCH' : 'ENTER - PLAY P1\'S MATCH';
}

function drawCup(r, u, t) {
  const c = u.cup;
  const right = c.round >= L.ROUNDS ? 'FINISHED' : 'NEXT: ' + L.ROUND_NAME[c.round];
  frame(r, u.name + ' - ' + PAGES[u.page], right);
  tabs(r, PAGES, u.page, 8, 21);
  labelR(r, 'LEFT/RIGHT - PAGE', MR, 24, C.PALE);
  if (u.page === 0) drawGroups(r, u);
  else if (u.page === 1) drawFixtures(r, u);
  else drawBracket(r, u);
  footer(r, u, '', 'ESC - CUP MENU');
  if (!(u.msg && u.now < u.msgUntil)) { const p = cupPrompt(u); label(r, p, ML, FY, Math.floor(t * 2) & 1 ? C.WHITE : C.CHALK, 1); hitPrompt(p, ML, FY); }
}

// GROUPS: the four tables in a 2 x 2 grid (P W D L GD PTS), human clubs in YELLOW, the
// qualifying line under 2nd; once the group stage is over the top two are numbered in G5.
const GCOLS = [['P', 100], ['W', 113], ['D', 126], ['L', 139], ['GD', 158], ['PTS', 182]];
function drawGroups(r, u) {
  const c = u.cup, done = c.round >= 3;
  for (let g = 0; g < 4; g++) {
    const x = (g & 1) ? 204 : 8, y = (g >> 1) ? 121 : 40, w = 188;
    box(r, x, y, w, 78, null);
    const mine = c.groups[g].some(id => L.humanOf(c, id) >= 0);
    label(r, 'GROUP ' + L.GROUP_NAMES[g], x + 6, y + 5, mine ? C.YELLOW : C.CREAM, 1);
    for (const [n, cx] of GCOLS) labelR(r, n, x + cx, y + 5, C.STEEL);
    hline(r, x + 4, y + 15, w - 8, C.NAVY);
    const tb = L.groupTable(c, g, true), order = L.groupOrder(c, g, true);
    for (let i = 0; i < 4; i++) {
      const id = order[i], row = tb[id], yy = y + 19 + i * 14, hum = L.humanOf(c, id) >= 0;
      if (hum) bar(r, x + 2, yy, w - 4, undefined, 12);
      labelR(r, String(i + 1), x + 14, yy, done ? (i < 2 ? C.G5 : C.STEEL) : C.PALE);
      labelFit(r, fitName(nameOf(u, id), 66), x + 20, yy, 66, hum ? C.YELLOW : chipOf(u, id), 0);
      const v = [row.p, row.w, row.d, row.l];
      for (let k = 0; k < 4; k++) labelR(r, String(v[k]), x + GCOLS[k][1], yy, hum ? C.WHITE : C.CHALK);
      const gd = row.gf - row.ga;
      numSigned(r, gd, x + 158, yy, gd > 0 ? C.G5 : gd < 0 ? C.SALMON : C.CHALK, 1);
      labelR(r, String(row.pts), x + 182, yy, hum ? C.YELLOW : C.WHITE);
    }
    hline(r, x + 4, y + 44, w - 8, C.SLATE);
  }
}

// FIXTURES: one round (u.shown; UP/DOWN), its matches and results. Human matches on a bar.
function drawFixtures(r, u) {
  const c = u.cup, rd = u.shown, past = rd < c.round;
  const fx = L.fixtures(c, rd), res = past ? c.results[rd] : c.cur;
  label(r, L.ROUND_NAME[rd] + (rd < 3 ? ' - GROUPS' : ' - PENALTIES IF LEVEL'), ML, 41, C.CREAM, 1);
  const state = past ? 'RESULTS' : res.some(x => x) ? 'UNDER WAY' : 'TO PLAY';
  labelR(r, state + '   UP/DOWN - ROUND', MR, 41, C.PALE);
  hline(r, 6, 51, SW - 12, C.NAVY);
  const pitch = fx.length > 4 ? 16 : 22, y0 = fx.length > 4 ? 56 : 60;
  let left = false;
  for (let i = 0; i < fx.length; i++) {
    const [h, a] = fx[i], y = y0 + i * pitch, x = res[i] || null;
    const hum = L.isHumanFixture(c, fx[i]);
    if (hum) bar(r, 6, y, SW - 12, undefined, 13);
    label(r, rd < 3 ? L.GROUP_NAMES[i >> 1] : L.ROUND_SHORT[rd] + (fx.length > 1 ? String(i + 1) : ''), 12, y, C.STEEL, 1);
    const both = L.humanOf(c, h) >= 0 && L.humanOf(c, a) >= 0;
    const tag = !hum ? '' : both ? 'P1 V P2' : tagOf(c, L.humanOf(c, h) >= 0 ? h : a);
    if (tag) label(r, tag, 36, y, C.YELLOW, 1);
    const win = x && rd >= 3 ? tieWinner(x) : -1;
    const tint = (id) => (L.humanOf(c, id) >= 0 ? C.YELLOW : win >= 0 && win !== id ? C.STEEL : chipOf(u, id));
    labelFit(r, nameOf(u, h), 82, y, 96, tint(h), 2);
    labelFit(r, nameOf(u, a), 222, y, 96, tint(a), 0);
    if (x) {
      const st = x.how >= 2 ? C.ORANGE : C.WHITE;
      if (x.how >= 2) left = true;
      labelR(r, String(x.hg), 194, y, st);
      label(r, '-', 197, y, C.STEEL, 1);
      label(r, String(x.ag), 206, y, st, 1);
      if (x.pens) label(r, 'P' + x.pens[0] + '-' + x.pens[1], 326, y, C.PALE, 1);
    } else labelC(r, 'V', CX, y, C.STEEL, 1);
  }
  const ly = y0 + (fx.length - 1) * pitch + 16;
  const out = statusLine(u);
  if (left) labelC(r, 'ORANGE: A MATCH LEFT EARLY - THE REST SIMULATED', CX, ly < 186 ? 186 : ly, C.ORANGE, 1);
  else if (out) labelC(r, out, CX, ly < 186 ? 186 : ly, C.PALE, 1);
}

// One line about the humans on the FIXTURES page (or '').
function statusLine(u) {
  const c = u.cup;
  if (u.after) return L.ROUND_NAME[u.shown] + ' COMPLETE';
  if (c.round >= L.ROUNDS || u.shown !== c.round) return '';
  const hs = c.kind === 'vs' ? [0, 1] : [0];
  const alive = hs.filter(h => !L.finishOf(c, c.clubs[h]).out);
  if (!alive.length) return c.kind === 'vs' ? (u.base ? 'BOTH COUNTRIES' : 'BOTH CLUBS') + ' ARE OUT - WATCH THE REST OR LEAVE' : 'YOU ARE OUT - WATCH THE REST OR LEAVE';
  if (L.nextHuman(c) < 0) return c.cur.some(x => x) ? 'YOUR MATCH IS IN - THE REST TO SIMULATE' : 'NO MATCH FOR YOU THIS ROUND';
  return '';
}

// BRACKET: QF -> SF -> F with scores and penalties (career drawTie's look). The quarter-finals
// are drawn in bracket order (QF1, QF3, QF2, QF4: the semi-finals are W1 v W3 and W2 v W4).
const TIE_W = 104, TIE_H = 28;
function drawTie(r, u, h, a, res, x, y) {
  const c = u.cup, win = res ? tieWinner(res) : -1;
  const sides = [[h, res ? res.hg : -1, res && res.pens ? res.pens[0] : -1], [a, res ? res.ag : -1, res && res.pens ? res.pens[1] : -1]];
  rect(r, x, y, TIE_W, TIE_H, C.SLATE, 1);
  rect(r, x + 1, y + 1, TIE_W - 2, TIE_H - 2, C.NIGHT, 1);
  for (let k = 0; k < 2; k++) {
    const id = sides[k][0], yy = y + 5 + k * 11;
    if (id < 0) { label(r, 'TBD', x + 7, yy, C.STEEL, 1); continue; }
    const lost = win >= 0 && win !== id;
    label(r, codeOf(u, id), x + 7, yy, L.humanOf(c, id) >= 0 ? C.YELLOW : lost ? C.STEEL : chipOf(u, id), 1);
    if (sides[k][1] >= 0) label(r, String(sides[k][1]), x + 40, yy, lost ? C.PALE : C.WHITE, 1);
    if (sides[k][2] >= 0) label(r, '(' + sides[k][2] + ')', x + 58, yy, C.PALE, 1);
    if (win === id) label(r, '<', x + 90, yy, C.YELLOW, 1);
  }
}

function drawBracket(r, u) {
  const c = u.cup, R = c.results;
  const X = [14, 148, 282], mid = TIE_H >> 1;
  label(r, 'QUARTER-FINALS', X[0], 41, C.PALE, 1);
  label(r, 'SEMI-FINALS', X[1], 41, C.PALE, 1);
  label(r, 'FINAL', X[2], 41, C.PALE, 1);
  const at = (rd, i) => (rd < c.round ? R[rd][i] : rd === c.round ? c.cur[i] : null);
  const qf = L.fixtures(c, 3), sf = L.fixtures(c, 4), f = L.fixtures(c, 5);
  const qy = [54, 90, 126, 162], order = [0, 2, 1, 3];
  for (let k = 0; k < 4; k++) {
    const i = order[k], tie = qf[i];
    drawTie(r, u, tie ? tie[0] : -1, tie ? tie[1] : -1, tie ? at(3, i) : null, X[0], qy[k]);
    rect(r, X[0] + TIE_W, qy[k] + mid, 13, 1, C.SLATE, 1);
  }
  const sy = [(qy[0] + qy[1]) >> 1, (qy[2] + qy[3]) >> 1];
  const j1 = X[0] + TIE_W + 13, j2 = X[1] + TIE_W + 13;
  for (let i = 0; i < 2; i++) {
    rect(r, j1, qy[i * 2] + mid, 1, qy[i * 2 + 1] - qy[i * 2] + 1, C.SLATE, 1);
    rect(r, j1, sy[i] + mid, X[1] - j1, 1, C.SLATE, 1);
    const tie = sf[i];
    drawTie(r, u, tie ? tie[0] : -1, tie ? tie[1] : -1, tie ? at(4, i) : null, X[1], sy[i]);
    rect(r, X[1] + TIE_W, sy[i] + mid, 13, 1, C.SLATE, 1);
  }
  const fy = (sy[0] + sy[1]) >> 1;
  rect(r, j2, sy[0] + mid, 1, sy[1] - sy[0] + 1, C.SLATE, 1);
  rect(r, j2, fy + mid, X[2] - j2, 1, C.SLATE, 1);
  const tie = f[0];
  drawTie(r, u, tie ? tie[0] : -1, tie ? tie[1] : -1, tie ? at(5, 0) : null, X[2], fy);
  const fc = X[2] + (TIE_W >> 1), ch = L.champion(c);
  if (ch >= 0) {
    labelC(r, 'CHAMPIONS', fc, fy + 40, C.PALE, 1);
    labelC(r, codeOf(u, ch), fc, fy + 53, L.humanOf(c, ch) >= 0 ? C.YELLOW : chipOf(u, ch), 2);
  } else {
    labelC(r, 'ONE MATCH EACH', fc, fy + 40, C.STEEL, 1);
    labelC(r, 'LEVEL AFTER', fc, fy + 52, C.STEEL, 1);
    labelC(r, 'FULL TIME:', fc, fy + 64, C.STEEL, 1);
    labelC(r, 'PENALTIES', fc, fy + 76, C.CHALK, 1);
  }
}

// ---- prematch -------------------------------------------------------------------------------
function drawPrematch(r, u, t) {
  const x = u.pre, sp = x.spec, c = u.cup, e = u.edits;
  const who = x.mode === '2p' ? 'P1 V P2' : x.mode === 'coop' ? 'TOGETHER' : x.p2 ? 'P2\'S MATCH' : c.kind === 'vs' ? 'P1\'S MATCH' : '1 PLAYER';
  frame(r, L.ROUND_NAME[x.round] + ' - ' + u.name, who, x.mode === '1p' ? C.YELLOW : C.PALE);
  for (let side = 0; side < 2; side++) {
    // sp.home / sp.away: team ids (u.base + the cup's)
    const id = side ? sp.away : sp.home, cl = T.club(e, id), bx = side ? 204 : 8;
    const h = L.humanOf(c, id - u.base);
    const tag = h < 0 ? 'CPU' : c.kind === 'coop' ? 'P1 + P2' : c.kind === '1p' ? 'YOU' : h ? 'P2' : 'P1';
    box(r, bx, 22, 188, 116, null);
    kitIcon(r, sp.kits[side * 5 + 1], bx + 8, 28);
    kitIcon(r, sp.kits[side * 5], bx + 21, 28);
    label(r, cl.name, bx + 38, 27, sp.info[side].chip, 1);
    if (u.base) drawFlag(r, id, bx + 168, 26);
    label(r, tag, bx + 38, 38, h < 0 ? C.PALE : C.YELLOW, 1);
    label(r, 'STRENGTH', bx + 8, 50, C.STEEL, 1);
    label(r, String(sp.strengths[side]), bx + 62, 50, C.WHITE, 1);
    labelR(r, 'OVR', bx + 180, 50, C.STEEL);
    hline(r, bx + 5, 60, 178, C.NAVY);
    for (let i = 0; i < 5; i++) {
      const p = cl.players[cl.lineup[i]], y = 64 + i * 11;
      label(r, SLOT3[i], bx + 8, y, C.STEEL, 1);
      labelFit(r, sp.names[side * 5 + i], bx + 28, y, 120, C.CHALK, 0);
      const so = slotOverall(p, i);
      labelR(r, String(so), bx + 180, y, so < overall(p) - 3 ? C.SALMON : attrTint(so));
    }
    hline(r, bx + 5, 119, 178, C.NAVY);
    label(r, 'TACTIC', bx + 8, 124, C.STEEL, 1);
    label(r, TACTICS[sp.tactics[side]], bx + 62, 124, tacticTint(sp.tactics[side]), 1);
  }
  const pw = pickWeather(x.seed);
  label(r, 'WEATHER', 22, 145, C.STEEL, 1);
  label(r, pw.weather, 72, 145, C.G5, 1);
  label(r, 'TIME', 118, 145, C.STEEL, 1);
  label(r, pw.time, 148, 145, C.G5, 1);
  labelR(r, x.ko ? 'LEVEL AT FULL TIME: PENALTIES' : 'GROUP ' + L.GROUP_NAMES[x.fi >> 1] + ' - WIN 3, DRAW 1', MR, 145, x.ko ? C.CREAM : C.PALE);
  hline(r, 8, 157, SW - 16, C.NAVY);
  // the keys (src/keys.js bindings)
  let keys = 'YOU CONTROL THE WHOLE TEAM - ' + keyLabel(0, 'pass') + ' SWITCHES PLAYER';
  if (x.mode === '2p' || x.mode === 'coop') keys = bothKeysLine();
  else if (x.p2) keys = 'P2 PLAYS ALONE: ' + keysLine(1) + ' OR A GAMEPAD';
  else if (c.kind === 'vs') keys = 'P1 PLAYS ALONE: ' + keysLine(0) + ' OR A GAMEPAD';
  labelFit(r, keys, 10, 166, SW - 20, C.CHALK, 1);
  if (x.mode === '2p') labelC(r, 'PASS SWITCHES PLAYER - HOLD SHOOT TO CHARGE', CX, 180, C.PALE, 1);
  else diffLine(r, c.diff, 180, 'DIFFICULTY');
  footer(r, u, '', 'ESC - BACK');
  if (!(u.msg && u.now < u.msgUntil)) { label(r, 'ENTER - KICK OFF', ML, FY, Math.floor(t * 2) & 1 ? C.WHITE : C.CHALK, 1); hitPrompt('ENTER - KICK OFF', ML, FY); }
}

// ---- champion -------------------------------------------------------------------------------
function drawChampion(r, u, t) {
  const c = u.cup, ch = L.champion(c), fin = c.results[5][0];
  frame(r, u.name + ' - CHAMPIONS', 'FINISHED');
  labelC(r, u.name + ' CHAMPIONS', CX, 30, C.YELLOW, 2);
  const nm = nameOf(u, ch), w = nm.length * 12 + 18 + (u.base ? 18 : 0), x = Math.round(CX - w / 2);
  kitIcon(r, TEAM_CLUBS[u.base + ch].kit, x, 59);
  label(r, nm, x + 18, 56, L.humanOf(c, ch) >= 0 && (Math.floor(t * 2) & 1) ? C.YELLOW : chipOf(u, ch), 2);
  if (u.base) drawFlag(r, u.base + ch, x + 24 + nm.length * 12, 59);
  let line = 'FINAL: ' + codeOf(u, fin.h) + ' ' + fin.hg + '-' + fin.ag + ' ' + codeOf(u, fin.a);
  if (fin.pens) line += ' (' + fin.pens[0] + '-' + fin.pens[1] + ' ON PENALTIES)';
  labelC(r, line, CX, 82, C.CHALK, 1);
  hline(r, 60, 98, SW - 120, C.NAVY);
  labelC(r, c.kind === 'vs' ? 'YOUR CUPS' : 'YOUR CUP', CX, 106, C.PALE, 1);
  const hs = c.kind === 'vs' ? [0, 1] : [0];
  for (let k = 0; k < hs.length; k++) {
    const id = c.clubs[hs[k]], f = L.finishOf(c, id);
    const lead = (c.kind === 'vs' ? (k ? 'P2 ' : 'P1 ') : c.kind === 'coop' ? 'P1 + P2 ' : '') + nameOf(u, id) + ' - ';
    const s = lead + f.text, sx = Math.round(CX - s.length * 3), y = 122 + k * 14;
    label(r, lead, sx, y, C.WHITE, 1);
    label(r, f.text, sx + lead.length * 6, y, f.stage === 4 ? C.G5 : f.stage === 3 ? C.CHALK : C.SALMON, 1);
  }
  if (L.humanOf(c, ch) >= 0) labelC(r, 'ACHIEVEMENT: TOURNAMENT WINNERS', CX, 160, C.YELLOW, 1);
  labelC(r, 'THE CUP STAYS HERE TO LOOK AT UNTIL A NEW CUP', CX, 182, C.STEEL, 1);
  footer(r, u, 'ENTER - CUP MENU', 'ESC - CUP MENU');
}

function drawMatch(r, u) {
  frame(r, u.name, '');
  footer(r, u, '');
}

const DRAW = {
  cups: drawCups, hub: drawHub, players: drawPlayers, pick: drawPick, cup: drawCup, prematch: drawPrematch,
  champion: drawChampion, match: drawMatch,
};

export function drawTournament(r, u, t) {
  const fn = DRAW[u.screen];
  if (fn && (u.cup || (u.screen !== 'cup' && u.screen !== 'prematch' && u.screen !== 'champion'))) fn(r, u, t);
  else { frame(r, u.name || 'TOURNAMENT', ''); footer(r, u, ''); }
  if (u.confirm) drawConfirm(r, u);
  if (u.pending) drawPending(r, u);
}
