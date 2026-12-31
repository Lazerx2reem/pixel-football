// Club teams UI drawing (teams spec section 4). Draw-only: each function takes the renderer,
// the UI context built by ui.js and the clock, and paints one whole SW x SH (400x225) menu
// screen with opaque panels through the src/ui.js primitives and the career screen helpers,
// palette-index tints only (palette-exact). Same layout and colours as the career screens:
// header strip y 1..16, content y TOP..202, footer rule at FOOT (206) with the prompt (or a
// message) at y 211. Menus may allocate (strings, small arrays); nothing here runs during a
// match.

import { rect, label, labelC, labelR, labelFit, hline, LEVEL_LABEL, LEVEL_TINT, hitRow, hitText, hitKey } from '../ui.js';
import { UI } from '../input.js';
import { C } from '../palette.js';
import { overall, slotOverall, TACTICS } from '../career/model.js';
import { dispName } from '../career/flow.js';
import {
  frame, footer, bar, crow, stars, box, kitIcon, drawConfirm, tacticTint, attrTint, tabs, hitPrompt,
  POS3, SLOT3, SW, CX, ML, MR, FOOT,
} from '../career/screens.js';
import { LEAGUES, TEAM_CLUBS, isNation } from './data.js';
import { drawFlag } from './flags.js';
import * as T from './teams.js';
import { keyLabel, keysLine, arrowsToo } from '../keys.js';

// Both players' keys, one line ('P1 WASD SPACE J L-SHIFT L  -  P2 ARROWS , . / ;'), from the
// bindings: the 2-player keys (ENTER and right Shift are not player 1's there).
export function bothKeysLine() { return 'P1 ' + keysLine(0, true) + '  -  P2 ' + keysLine(1, true); }

const FY = FOOT + 5;

function chipOf(id) { return TEAM_CLUBS[id].kit.chip; }

// ---- mode (2 PLAYERS: VERSUS / TOGETHER VS CPU) ------------------------------------------------
// The two rows (ui.js reads `kind`), each with its line of help under it, then both players'
// keys.
export const MODE_ROWS = [
  { kind: '2p', label: 'VERSUS', help: 'P1 AGAINST P2 - EACH PICKS A CLUB' },
  { kind: 'coop', label: 'TOGETHER VS CPU', help: 'P1 AND P2 ON ONE CLUB AGAINST THE CPU' },
];
const MODE_Y = [58, 104];

function drawMode(r, u) {
  frame(r, '2 PLAYERS - CHOOSE A MODE', '');
  for (let i = 0; i < MODE_ROWS.length; i++) {
    const rw = MODE_ROWS[i], on = u.mode === i, y = MODE_Y[i];
    crow(r, rw.label, CX, y, on, C.PALE, 220);
    labelC(r, rw.help, CX, y + 16, on ? C.CHALK : C.STEEL, 1);
  }
  hline(r, 80, 138, SW - 160, C.NAVY);
  labelFit(r, bothKeysLine(), 10, 148, SW - 20, C.PALE, 1);
  labelC(r, 'OR A GAMEPAD EACH', CX, 160, C.STEEL, 1);
  footer(r, u, 'ENTER - CHOOSE   UP/DOWN - MODE', 'ESC - TITLE');
}

// ---- pick -----------------------------------------------------------------------------------
const PICK_TITLE = {
  '1p': ['PLAYER 1 - PICK YOUR TEAM', 'PICK THE OPPONENT'],
  '2p': ['PLAYER 1 - PICK YOUR TEAM', 'PLAYER 2 - PICK YOUR TEAM'],
  coop: ['TOGETHER - PICK YOUR TEAM', 'TOGETHER - PICK THE CPU TEAM'],
  online: ['HOST - PICK YOUR TEAM', 'GUEST - PICK YOUR TEAM'],     // EXTRAS -> ONLINE (src/online/)
};

// The pickers' pages of 8 (u.league): 0 and 1 the two club leagues, 2 and 3 the sixteen
// countries (NATIONS, page 1/2 and 2/2; the id is u.league * 8 + u.row). TEAMS (the clubs to
// edit) has the two leagues only. LEFT / RIGHT go round the pages.
export function pickPages(kind) { return kind === 'teams' ? 2 : 4; }
export function pickPage(league, k, pages) {
  if (k.right) return (league + 1) % pages;
  if (k.left) return (league + pages - 1) % pages;
  return league;
}
// The tabs: COUNTY LEAGUE, COAST LEAGUE (and NATIONS 1/2 or 2/2 on its pages).
export function pickTabs(r, league, pages) {
  if (pages <= 2) { tabs(r, LEAGUES.slice(0, 2), league, 8, 21); labelR(r, 'LEFT/RIGHT - LEAGUE', MR, 24, C.PALE); return; }
  tabs(r, [LEAGUES[0], LEAGUES[1], league >= 2 ? LEAGUES[2] + ' ' + (league - 1) + '/2' : LEAGUES[2]], league < 2 ? league : 2, 8, 21);
  labelR(r, 'LEFT/RIGHT - PAGE', MR, 24, C.PALE);
}
// A team's name on a row at (x, y): a country's flag first (its name 18 px on).
export function teamName(r, id, s, x, y, tint) {
  if (isNation(id)) { drawFlag(r, id, x, y - 1); x += 18; }
  label(r, s, x, y, tint, 1);
}

// (exported for ONLINE's picks: src/online/screens.js; u.kind 'online', the host's clubs; u.coop:
// TOGETHER VS CPU online, the host picks both clubs and the titles are co-op's)
export function drawPick(r, u) {
  const e = u.edits, teams = u.kind === 'teams';
  const online = u.kind === 'online', ocoop = online && u.coop === true, nat = u.league >= 2;
  frame(r, teams ? 'TEAMS - PICK A CLUB' : PICK_TITLE[ocoop ? 'coop' : u.kind][u.role], teams ? '16 CLUBS - 2 LEAGUES' : 'STEP ' + (u.role + 1) + ' OF 3');
  // league tabs (and the countries' two pages)
  pickTabs(r, u.league, pickPages(u.kind));
  // header row
  label(r, nat ? 'COUNTRY' : 'CLUB', 28, 43, C.STEEL, 1);
  label(r, 'CODE', 160, 43, C.STEEL, 1);
  label(r, 'RATING', 206, 43, C.STEEL, 1);
  labelR(r, 'STR', 296, 43, C.STEEL);
  hline(r, 6, 53, SW - 12, C.NAVY);
  // the other side's club, tagged in the second pick
  const other = !teams && u.role === 1 ? u.picks[0] : -1;
  const tag = u.kind === '2p' ? 'P1' : online && !ocoop ? 'HOST' : 'YOU';
  for (let i = 0; i < 8; i++) {
    const id = u.league * 8 + i, y = 59 + i * 13, on = u.row === i, c = T.clubEdit(e, id);
    hitRow(6, y - 3, SW - 12, 13, on, 0);
    if (on) { bar(r, 6, y, SW - 12); label(r, '>', 14, y, C.YELLOW, 1); }
    teamName(r, id, c.name, 28, y, on ? C.WHITE : chipOf(id));
    label(r, c.code, 160, y, on ? C.WHITE : C.CHALK, 1);
    stars(r, TEAM_CLUBS[id].stars, 206, y);
    const s = T.strength(e, id);
    labelR(r, String(s), 296, y, attrTint(s));
    if (id === other) label(r, tag, 316, y, C.YELLOW, 1);
  }
  // detail of the highlighted club
  const id = u.league * 8 + u.row, cl = T.club(e, id);
  box(r, 8, 162, SW - 16, 40, null);
  kitIcon(r, cl.kit, 18, 168);
  kitIcon(r, cl.alt, 32, 168);
  teamName(r, id, cl.name + ' (' + cl.code + ')', 52, 167, cl.kit.chip);
  stars(r, cl.stars, 350, 167);
  label(r, 'STRENGTH', 52, 179, C.STEEL, 1);
  label(r, String(T.strength(e, id)), 106, 179, C.WHITE, 1);
  label(r, 'TACTIC', 142, 179, C.STEEL, 1);
  label(r, TACTICS[cl.tactic], 184, 179, tacticTint(cl.tactic), 1);
  // best two players (own position)
  const order = [0, 1, 2, 3, 4, 5, 6, 7].sort((a, b) => (overall(cl.players[b]) - overall(cl.players[a])) || (a - b));
  label(r, 'BEST', 52, 191, C.STEEL, 1);
  for (let k = 0; k < 2; k++) {
    const p = cl.players[order[k]], bx = 86 + k * 150;
    labelFit(r, dispName(p), bx, 191, 78, C.CHALK, 0);
    label(r, POS3[p.pos], bx + 84, 191, C.PALE, 1);
    labelR(r, String(overall(p)), bx + 126, 191, attrTint(overall(p)));
  }
  footer(r, u, (teams ? 'ENTER - EDIT' : 'ENTER - PICK') + '   UP/DOWN - CHOOSE', online ? 'ESC - LEAVE' : teams || u.role === 1 ? 'ESC - BACK' : 'ESC - TITLE');
}

// ---- vs -------------------------------------------------------------------------------------
// The two club boxes (y 22..131), then the rows KICK OFF / WEATHER / TIME / PITCH (y 135, 146,
// 157, 168; UP/DOWN), the controls at 180 and 191, the footer prompt. PITCH CAGE (the indoor
// cage, docs/specs/phase6-4-cage.md) locks WEATHER and TIME: they show INDOOR, UP/DOWN skip them
// and they take no taps (vsLocked); the choices made there are kept for GRASS.
const WX_HINT = {
  RANDOM: 'PICKED AT KICK-OFF', CLEAR: 'A DRY PITCH', RAIN: 'WET - THE BALL SKIDS ON',
  SNOW: 'THE BALL DIES - SLOWER RUNS', WINDY: 'THE WIND MOVES HIGH BALLS',
};
const TIME_HINT = {
  RANDOM: 'PICKED AT KICK-OFF', NIGHT: 'UNDER THE FLOODLIGHTS', DUSK: 'SUNSET - LIGHTS ON', DAY: 'DAYLIGHT - LIGHTS OFF',
};
const PITCH_HINT = { GRASS: 'OUTDOORS - THROW-INS, CORNERS', CAGE: 'INDOORS - THE WALLS KEEP IT IN' };
const INDOOR_HINT = { weather: 'NO RAIN, SNOW OR WIND INSIDE', time: 'UNDER THE HALL LIGHTS' };
const VS_Y = [135, 146, 157, 168];
const VS_NAME = { weather: 'WEATHER', time: 'TIME', pitch: 'PITCH' };
// The match-up screen's rows, the weather / time of day choices (src/weather.js names, and
// RANDOM: picked from the match seed at kick-off) and the pitches (GRASS, or the indoor CAGE).
// ui.js (and src/online/ui.js) import these.
export const VS_ROWS = ['kickoff', 'weather', 'time', 'pitch'];
export const WX_CHOICES = ['RANDOM', 'CLEAR', 'RAIN', 'SNOW', 'WINDY'];
export const TIME_CHOICES = ['RANDOM', 'NIGHT', 'DUSK', 'DAY'];
export const PITCH_CHOICES = ['GRASS', 'CAGE'];

// Row i of the match-up is locked: WEATHER and TIME with the CAGE chosen (indoors).
export function vsLocked(u, i) { return u.pitch === 1 && (VS_ROWS[i] === 'weather' || VS_ROWS[i] === 'time'); }
// UP/DOWN on the match-up (k: the keys taken this frame): the next row that is not locked.
export function vsStep(u, k) {
  const n = VS_ROWS.length, d = k.up ? n - 1 : k.down ? 1 : 0;
  if (d === 0) return u.vsRow;
  let i = (u.vsRow + d) % n;
  while (vsLocked(u, i)) i = (i + d) % n;
  return i;
}

// ONLINE (src/online/screens.js; u.kind 'online'): HOST v GUEST (u.coop: HOST + GUEST v the CPU),
// no squads; the guest's copy (u.guest) has no selected row and waits for the host to kick off.
export function drawVs(r, u, t) {
  const online = u.kind === 'online', ocoop = online && u.coop === true;
  const sp = u.vs.spec, two = u.kind === '2p' || (online && !ocoop), coop = u.kind === 'coop' || ocoop;
  const guest = online && u.guest === true;
  frame(r, (ocoop ? 'ONLINE TOGETHER' : online ? 'ONLINE' : two ? '2 PLAYERS' : coop ? 'TOGETHER VS CPU' : '1 PLAYER') + ' - MATCH-UP', 'STEP 3 OF 3');
  const second = sp.home === sp.away || sp.kits[6].shirt !== TEAM_CLUBS[sp.away].kit.shirt;
  for (let side = 0; side < 2; side++) {
    const c = u.vs.clubs[side], x = side ? 204 : 8;
    const who = ocoop ? (side ? 'CPU' : 'HOST + GUEST') : online ? (side ? 'GUEST' : 'HOST') : two ? (side ? 'P2' : 'P1') : side ? 'CPU' : coop ? 'P1 + P2' : 'YOU';
    box(r, x, 22, 188, 110, null);
    kitIcon(r, sp.kits[side * 5 + 1], x + 8, 28);
    kitIcon(r, sp.kits[side * 5], x + 21, 28);
    label(r, c.name, x + 38, 27, sp.info[side].chip, 1);
    if (isNation(c.id)) drawFlag(r, c.id, x + 168, 26);
    label(r, (side ? 'AWAY' : 'HOME') + ' - ' + who, x + 38, 38, side && !two ? C.PALE : C.YELLOW, 1);
    label(r, 'STRENGTH', x + 8, 50, C.STEEL, 1);
    label(r, String(sp.strengths[side]), x + 62, 50, C.WHITE, 1);
    labelR(r, 'OVR', x + 180, 50, C.STEEL);
    hline(r, x + 5, 60, 178, C.NAVY);
    for (let i = 0; i < 5; i++) {
      const p = c.players[c.lineup[i]], y = 64 + i * 11;
      label(r, SLOT3[i], x + 8, y, C.STEEL, 1);
      labelFit(r, sp.names[side * 5 + i], x + 28, y, 120, C.CHALK, 0);
      const so = slotOverall(p, i);
      labelR(r, String(so), x + 180, y, so < overall(p) - 3 ? C.SALMON : attrTint(so));
    }
    hline(r, x + 5, 118, 178, C.NAVY);
    label(r, 'TACTIC', x + 8, 121, C.STEEL, 1);
    label(r, TACTICS[sp.tactics[side]], x + 62, 121, tacticTint(sp.tactics[side]), 1);
    // the away side in its second kit (a mirror match, or a clash of colours)
    if (side === 1 && second) labelR(r, 'SECOND KIT', x + 180, 121, C.PALE);
  }
  // rows: KICK OFF, WEATHER, TIME, PITCH (a locked row: INDOOR, no arrows, no tap region)
  const wx = WX_CHOICES[u.weather], tm = TIME_CHOICES[u.time], pt = PITCH_CHOICES[u.pitch] || 'GRASS';
  for (let i = 0; i < VS_ROWS.length; i++) {
    const y = VS_Y[i], on = !guest && u.vsRow === i, row = VS_ROWS[i], lock = vsLocked(u, i);
    if (!guest && !lock) hitRow(8, y - 2, SW - 16, 11, on, 0);
    // the selected value row's arrows: LEFT / RIGHT
    if (on && i > 0) { hitKey(88, y - 3, 22, 13, UI.LEFT); hitKey(162, y - 3, 22, 13, UI.RIGHT); }
    if (on) { bar(r, 8, y, SW - 16, undefined, 10); label(r, '>', 12, y, C.YELLOW, 1); }
    if (i === 0) {
      label(r, 'KICK OFF', 22, y, on ? C.WHITE : C.CHALK, 1);
      if (guest) labelR(r, 'THE HOST CHOOSES', MR, y, C.STEEL);
      else if (!online) labelR(r, two ? 'LEFT/RIGHT - SQUADS' : 'LEFT - SQUAD', MR, y, on ? C.PALE : C.STEEL);
      continue;
    }
    const v = lock ? 'INDOOR' : row === 'weather' ? wx : row === 'time' ? tm : pt;
    label(r, VS_NAME[row], 22, y, on ? C.WHITE : lock ? C.STEEL : C.CHALK, 1);
    if (!lock) {
      label(r, '<', 96, y, on ? C.YELLOW : C.STEEL, 1);
      label(r, '>', 170, y, on ? C.YELLOW : C.STEEL, 1);
    }
    labelC(r, v, 136, y, lock || v === 'RANDOM' ? C.PALE : v === 'CAGE' ? C.CYAN : C.G5, 1);
    label(r, lock ? INDOOR_HINT[row] : (row === 'weather' ? WX_HINT : row === 'time' ? TIME_HINT : PITCH_HINT)[v], 190, y, on ? C.PALE : C.STEEL, 1);
  }
  if (online) {
    // each player's own keys (player 1 on their own computer); TOGETHER: the CPU's level
    const mv = keyLabel(0, 'move'), rest = keyLabel(0, 'pass') + ' ' + keyLabel(0, 'shoot') + ' ' + keyLabel(0, 'sprint') + ' ' + keyLabel(0, 'skill');
    labelFit(r, 'YOUR KEYS: ' + mv + (arrowsToo() && mv !== 'ARROWS' ? ' OR ARROWS' : '') + ', ' + rest + ' - OR A PAD', 10, 180, SW - 20, C.CHALK, 1);
    if (ocoop) {
      const d = LEVEL_LABEL[u.diff], w = (11 + d.length) * 6, dx = Math.round(CX - w / 2);
      label(r, 'DIFFICULTY', dx, 191, C.PALE, 1);
      label(r, d, dx + 66, 191, LEVEL_TINT[u.diff], 1);
    } else labelC(r, 'PASS SWITCHES PLAYER - HOLD SHOOT TO CHARGE', CX, 191, C.PALE, 1);
  } else if (two) {
    labelFit(r, bothKeysLine(), 10, 180, SW - 20, C.CHALK, 1);
    labelC(r, 'PASS SWITCHES PLAYER - HOLD SHOOT TO CHARGE', CX, 191, C.PALE, 1);
  } else {
    labelFit(r, coop ? bothKeysLine() : 'YOU CONTROL THE WHOLE TEAM - ' + keyLabel(0, 'pass') + ' SWITCHES PLAYER', 10, 180, SW - 20, C.CHALK, 1);
    const d = LEVEL_LABEL[u.diff], w = (11 + d.length) * 6, dx = Math.round(CX - w / 2);
    label(r, 'DIFFICULTY', dx, 191, C.PALE, 1);
    label(r, d, dx + 66, 191, LEVEL_TINT[u.diff], 1);
  }
  footer(r, u, '', online ? 'ESC - LEAVE' : 'ESC - BACK');
  if (guest) {
    if (!(u.msg && u.now < u.msgUntil)) label(r, 'WAITING FOR THE HOST TO KICK OFF', ML, FY, Math.floor(t * 2) & 1 ? C.WHITE : C.CHALK, 1);
  } else if (!(u.msg && u.now < u.msgUntil)) {
    label(r, 'ENTER - KICK OFF', ML, FY, Math.floor(t * 2) & 1 ? C.WHITE : C.CHALK, 1);
    hitPrompt('ENTER - KICK OFF', ML, FY);
    label(r, u.vsRow !== 0 ? 'LEFT/RIGHT - CHANGE' : u.pitch === 1 ? 'UP/DOWN - PITCH' : 'UP/DOWN - WEATHER, TIME, PITCH', 124, FY, C.PALE, 1);
  }
}

// ---- squad ----------------------------------------------------------------------------------
const OPT_LABEL = {
  tactic: 'TACTIC', auto: 'AUTO-PICK BEST FIVE', rename: 'RENAME TEAM', code: 'TEAM CODE',
  player: 'RENAME PLAYER', reset: 'RESET TEAM',
};

// A country's squad (opened from the match-up) is to look at only: no options under the list,
// COUNTRIES CANNOT BE EDITED in their place.
function drawSquad(r, u) {
  const c = u.squad, P = c.players, e = u.edits, fixed = !T.canEdit(c.id);
  frame(r, 'SQUAD - ' + c.name + ' (' + c.code + ')', 'STRENGTH ' + T.strength(e, c.id));
  if (fixed) {
    const fx = Math.round(CX - (18 + T.NO_EDIT.length * 6) / 2);
    drawFlag(r, c.id, fx, 145);
    label(r, T.NO_EDIT, fx + 18, 146, C.PALE, 1);
    labelC(r, 'THE SQUAD AND THE LINE-UP ARE FIXED', CX, 162, C.STEEL, 1);
  }
  const cols = [['AGE', 214], ['OVR', 244], ['PAC', 274], ['SHO', 302], ['PAS', 330], ['DEF', 358], ['GK', 386]];
  label(r, 'SLOT', 12, 23, C.STEEL, 1); label(r, 'POS', 44, 23, C.STEEL, 1); label(r, 'NAME', 70, 23, C.STEEL, 1);
  for (const [n, x] of cols) labelR(r, n, x, 23, C.STEEL);
  hline(r, 6, 32, SW - 12, C.NAVY);
  const rows = u.squadRows;
  for (let i = 0; i < rows.length; i++) {
    const rw = rows[i], on = u.sel === i;
    if (rw.kind === 'p') {
      const y = 37 + i * 12, p = P[rw.i], marked = u.mark === rw.i;
      hitRow(6, y - 2, SW - 12, 12, on, 0);
      if (marked) bar(r, 6, y, SW - 12, C.PURPLE, 12);
      else if (on) bar(r, 6, y, SW - 12, undefined, 12);
      if (on) label(r, '>', 6, y, C.YELLOW, 1);
      label(r, rw.slot >= 0 ? SLOT3[rw.slot] : 'SUB', 16, y, rw.slot >= 0 ? C.PALE : C.STEEL, 1);
      label(r, POS3[p.pos], 46, y, C.STEEL, 1);
      labelFit(r, dispName(p), 70, y, 120, on || marked ? C.WHITE : rw.slot >= 0 ? C.CHALK : C.PALE, 0);
      labelR(r, String(p.age), 214, y, C.CHALK);
      const o = rw.slot >= 0 ? slotOverall(p, rw.slot) : overall(p);
      labelR(r, String(o), 244, y, rw.slot >= 0 && o < overall(p) - 3 ? C.SALMON : C.WHITE);
      const v = [p.pac, p.sho, p.pas, p.def, p.gk];
      for (let k = 0; k < 5; k++) labelR(r, String(v[k]), cols[2 + k][1], y, attrTint(v[k]));
      if (i === 4) hline(r, 6, y + 9, SW - 12, C.SLATE);
      continue;
    }
    const y = 137 + (i - 8) * 11;
    hitRow(6, y - 2, SW - 12, 11, on, 0);
    if (on && rw.kind === 'tactic') { hitKey(152, y - 3, 22, 13, UI.LEFT); hitKey(230, y - 3, 22, 13, UI.RIGHT); }
    if (on) { bar(r, 6, y, SW - 12, undefined, 11); label(r, '>', 10, y, C.YELLOW, 1); }
    label(r, OPT_LABEL[rw.kind], 20, y, on ? C.WHITE : C.CHALK, 1);
    if (rw.kind === 'tactic') {
      label(r, '<', 160, y, on ? C.YELLOW : C.STEEL, 1);
      labelC(r, TACTICS[c.tactic], 202, y, tacticTint(c.tactic), 1);
      label(r, '>', 238, y, on ? C.YELLOW : C.STEEL, 1);
    } else if (rw.kind === 'rename') label(r, c.name, 160, y, c.kit.chip, 1);
    else if (rw.kind === 'code') label(r, c.code, 160, y, c.kit.chip, 1);
    else if (rw.kind === 'player') label(r, u.renaming ? 'PICK A PLAYER ABOVE' : 'SURNAMES', 160, y, u.renaming ? C.YELLOW : C.PALE, 1);
    else if (rw.kind === 'reset') label(r, 'BACK TO THE CLUB\'S DEFAULTS', 160, y, C.PALE, 1);
    else if (rw.kind === 'auto') label(r, 'GK IN GOAL, BEST BY SLOT', 160, y, C.PALE, 1);
  }
  hline(r, 6, 131, SW - 12, C.SLATE);
  const sel = rows[u.sel];
  let prompt = 'ENTER - MARK A PLAYER TO SWAP   ESC - BACK';
  if (fixed) prompt = 'UP/DOWN - LOOK   ESC - BACK';
  else if (u.renaming) prompt = 'ENTER - RENAME THIS PLAYER   ESC - CANCEL';
  else if (u.mark >= 0) prompt = 'ENTER - SWAP WITH MARKED   ESC - UNMARK';
  else if (sel && sel.kind === 'tactic') prompt = 'LEFT/RIGHT - CHANGE TACTIC   ESC - BACK';
  else if (sel && sel.kind !== 'p') prompt = 'ENTER - SELECT   ESC - BACK';
  footer(r, u, prompt);
}

// ---- name entry -----------------------------------------------------------------------------
const NAME_TITLE = { club: 'RENAME TEAM', code: 'TEAM CODE', player: 'RENAME PLAYER' };
const NAME_MAX = { club: 16, code: 3, player: 9 };
const NAME_RULE = {
  club: 'A-Z 0-9 SPACE - & .  UP TO 16 CHARACTERS',
  code: 'EXACTLY 3 LETTERS, NOT USED BY ANOTHER CLUB',
  player: 'LETTERS, SPACE, \' AND -, UP TO 9 CHARACTERS',
};

function drawName(r, u, t) {
  const n = u.name, c = u.squad, max = NAME_MAX[n.kind];
  frame(r, NAME_TITLE[n.kind], c.name, c.kit.chip);
  const ask = n.kind === 'club' ? 'TYPE THE CLUB\'S NAME' : n.kind === 'code' ? 'TYPE THE CLUB\'S 3-LETTER CODE'
    : 'TYPE A NEW SURNAME FOR ' + dispName(c.players[n.idx]);
  labelC(r, ask, CX, 38, C.CREAM, 1);
  labelC(r, NAME_RULE[n.kind], CX, 50, C.PALE, 1);
  // the field
  const w = max * 12 + 12, x = Math.round(CX - w / 2);
  hitText(x - 8, 62, w + 16, 31, true, 0);
  rect(r, x, 68, w, 19, C.YELLOW, 1);
  rect(r, x + 1, 69, w - 2, 17, C.NIGHT, 1);
  label(r, n.text, x + 6, 70, C.WHITE, 2);
  if (Math.floor(t * 3) & 1 && n.text.length < max) rect(r, x + 6 + n.text.length * 12, 84, 10, 2, C.YELLOW, 1);
  labelR(r, n.text.length + '/' + max, x + w, 92, n.text.length >= max ? C.YELLOW : C.PALE);
  // preview
  const valid = !n.why;
  const tx = n.kind === 'code' ? n.text : n.text.trim();
  labelC(r, n.kind === 'code' ? 'ON THE SCOREBOARD' : 'SHOWN AS', CX, 112, C.STEEL, 1);
  let shown = '-';
  if (valid) shown = n.kind === 'player' ? c.players[n.idx].first.charAt(0) + '. ' + tx : tx;
  labelC(r, shown, CX, 124, valid ? (n.kind === 'player' ? C.WHITE : c.kit.chip) : C.SALMON, 1);
  if (valid) labelC(r, 'ENTER SAVES - BACKSPACE DELETES', CX, 150, C.PALE, 1);
  else labelC(r, n.why, CX, 150, C.SALMON, 1);
  footer(r, u, 'ENTER - SAVE   ESC - CANCEL');
}

const DRAW = { mode: drawMode, pick: drawPick, vs: drawVs, squad: drawSquad, name: drawName };

export function drawTeams(r, u, t) {
  const fn = DRAW[u.screen];
  if (fn) fn(r, u, t);
  else { frame(r, 'TEAMS', ''); footer(r, u, ''); }
  if (u.confirm) drawConfirm(r, u);
}
