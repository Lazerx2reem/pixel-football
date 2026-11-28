// Club teams UI drawing (teams spec section 4). Draw-only: each function takes the renderer,
// the UI context built by ui.js and the clock, and paints one whole SW x SH (400x225) menu
// screen with opaque panels through the src/ui.js primitives and the career screen helpers,
// palette-index tints only (palette-exact). Same layout and colours as the career screens:
// header strip y 1..16, content y TOP..202, footer rule at FOOT (206) with the prompt (or a
// message) at y 211. Menus may allocate (strings, small arrays); nothing here runs during a
// match.

import { rect, label, labelC, labelR, labelFit, hline, LEVEL_LABEL, LEVEL_TINT } from '../ui.js';
import { C } from '../palette.js';
import { overall, slotOverall, TACTICS } from '../career/model.js';
import { dispName } from '../career/flow.js';
import {
  frame, footer, bar, stars, box, kitIcon, drawConfirm, tacticTint, attrTint, tabs,
  POS3, SLOT3, SW, CX, ML, MR, FOOT,
} from '../career/screens.js';
import { LEAGUES, TEAM_CLUBS } from './data.js';
import * as T from './teams.js';

const FY = FOOT + 5;

function chipOf(id) { return TEAM_CLUBS[id].kit.chip; }

// ---- pick -----------------------------------------------------------------------------------
const PICK_TITLE = {
  '1p': ['PLAYER 1 - PICK YOUR TEAM', 'PICK THE OPPONENT'],
  '2p': ['PLAYER 1 - PICK YOUR TEAM', 'PLAYER 2 - PICK YOUR TEAM'],
};

function drawPick(r, u) {
  const e = u.edits, teams = u.kind === 'teams';
  frame(r, teams ? 'TEAMS - PICK A CLUB' : PICK_TITLE[u.kind][u.role], teams ? '16 CLUBS - 2 LEAGUES' : 'STEP ' + (u.role + 1) + ' OF 3');
  // league tabs
  tabs(r, LEAGUES, u.league, 8, 21);
  labelR(r, 'LEFT/RIGHT - LEAGUE', MR, 24, C.PALE);
  // header row
  label(r, 'CLUB', 28, 43, C.STEEL, 1);
  label(r, 'CODE', 160, 43, C.STEEL, 1);
  label(r, 'RATING', 206, 43, C.STEEL, 1);
  labelR(r, 'STR', 296, 43, C.STEEL);
  hline(r, 6, 53, SW - 12, C.NAVY);
  // the other side's club, tagged in the second pick
  const other = !teams && u.role === 1 ? u.picks[0] : -1;
  const tag = u.kind === '1p' ? 'YOU' : 'P1';
  for (let i = 0; i < 8; i++) {
    const id = u.league * 8 + i, y = 59 + i * 13, on = u.row === i, c = e.clubs[id];
    if (on) { bar(r, 6, y, SW - 12); label(r, '>', 14, y, C.YELLOW, 1); }
    label(r, c.name, 28, y, on ? C.WHITE : chipOf(id), 1);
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
  label(r, cl.name + ' (' + cl.code + ')', 52, 167, cl.kit.chip, 1);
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
  footer(r, u, (teams ? 'ENTER - EDIT' : 'ENTER - PICK') + '   UP/DOWN - CHOOSE', !teams && u.role === 1 ? 'ESC - BACK' : 'ESC - TITLE');
}

// ---- vs -------------------------------------------------------------------------------------
function drawVs(r, u, t) {
  const sp = u.vs.spec, two = u.kind === '2p';
  frame(r, (two ? '2 PLAYERS' : '1 PLAYER') + ' - MATCH-UP', 'STEP 3 OF 3');
  for (let side = 0; side < 2; side++) {
    const c = u.vs.clubs[side], x = side ? 204 : 8;
    const who = two ? (side ? 'P2' : 'P1') : (side ? 'CPU' : 'YOU');
    box(r, x, 22, 188, 134, null);
    kitIcon(r, sp.kits[side * 5 + 1], x + 8, 30);
    kitIcon(r, sp.kits[side * 5], x + 21, 30);
    label(r, c.name, x + 38, 28, sp.info[side].chip, 1);
    label(r, (side ? 'AWAY' : 'HOME') + ' - ' + who, x + 38, 40, side && !two ? C.PALE : C.YELLOW, 1);
    label(r, 'STRENGTH', x + 8, 56, C.STEEL, 1);
    label(r, String(sp.strengths[side]), x + 62, 56, C.WHITE, 1);
    labelR(r, 'OVR', x + 180, 56, C.STEEL);
    hline(r, x + 5, 67, 178, C.NAVY);
    for (let i = 0; i < 5; i++) {
      const p = c.players[c.lineup[i]], y = 73 + i * 13;
      label(r, SLOT3[i], x + 8, y, C.STEEL, 1);
      labelFit(r, sp.names[side * 5 + i], x + 28, y, 120, C.CHALK, 0);
      const so = slotOverall(p, i);
      labelR(r, String(so), x + 180, y, so < overall(p) - 3 ? C.SALMON : attrTint(so));
    }
    hline(r, x + 5, 134, 178, C.NAVY);
    label(r, 'TACTIC', x + 8, 141, C.STEEL, 1);
    label(r, TACTICS[sp.tactics[side]], x + 62, 141, tacticTint(sp.tactics[side]), 1);
  }
  if (two) {
    labelC(r, 'P1 WASD SPACE J K  -  P2 ARROWS , . /', CX, 164, C.CHALK, 1);
    labelC(r, 'PASS SWITCHES PLAYER - HOLD SHOOT TO CHARGE', CX, 177, C.PALE, 1);
  } else {
    labelC(r, 'YOU CONTROL THE WHOLE TEAM - SPACE SWITCHES PLAYER', CX, 164, C.CHALK, 1);
    const d = LEVEL_LABEL[u.diff], w = (11 + d.length) * 6, dx = Math.round(CX - w / 2);
    label(r, 'DIFFICULTY', dx, 177, C.PALE, 1);
    label(r, d, dx + 66, 177, LEVEL_TINT[u.diff], 1);
  }
  if (sp.home === sp.away) labelC(r, 'MIRROR MATCH - THE AWAY SIDE WEARS ITS SECOND KIT', CX, 190, C.PALE, 1);
  else if (sp.kits[6].shirt !== TEAM_CLUBS[sp.away].kit.shirt) labelC(r, u.vs.clubs[1].code + ' WEAR THEIR SECOND KIT', CX, 190, C.PALE, 1);
  footer(r, u, '', 'ESC - BACK');
  if (!(u.msg && u.now < u.msgUntil)) {
    label(r, 'ENTER - KICK OFF', ML, FY, Math.floor(t * 2) & 1 ? C.WHITE : C.CHALK, 1);
    label(r, two ? 'LEFT/RIGHT - SQUADS' : 'LEFT - SQUAD', 136, FY, C.PALE, 1);
  }
}

// ---- squad ----------------------------------------------------------------------------------
const OPT_LABEL = {
  tactic: 'TACTIC', auto: 'AUTO-PICK BEST FIVE', rename: 'RENAME TEAM', code: 'TEAM CODE',
  player: 'RENAME PLAYER', reset: 'RESET TEAM',
};

function drawSquad(r, u) {
  const c = u.squad, P = c.players, e = u.edits;
  frame(r, 'SQUAD - ' + c.name + ' (' + c.code + ')', 'STRENGTH ' + T.strength(e, c.id));
  const cols = [['AGE', 214], ['OVR', 244], ['PAC', 274], ['SHO', 302], ['PAS', 330], ['DEF', 358], ['GK', 386]];
  label(r, 'SLOT', 12, 23, C.STEEL, 1); label(r, 'POS', 44, 23, C.STEEL, 1); label(r, 'NAME', 70, 23, C.STEEL, 1);
  for (const [n, x] of cols) labelR(r, n, x, 23, C.STEEL);
  hline(r, 6, 32, SW - 12, C.NAVY);
  const rows = u.squadRows;
  for (let i = 0; i < rows.length; i++) {
    const rw = rows[i], on = u.sel === i;
    if (rw.kind === 'p') {
      const y = 37 + i * 12, p = P[rw.i], marked = u.mark === rw.i;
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
  if (u.renaming) prompt = 'ENTER - RENAME THIS PLAYER   ESC - CANCEL';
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

const DRAW = { pick: drawPick, vs: drawVs, squad: drawSquad, name: drawName };

export function drawTeams(r, u, t) {
  const fn = DRAW[u.screen];
  if (fn) fn(r, u, t);
  else { frame(r, 'TEAMS', ''); footer(r, u, ''); }
  if (u.confirm) drawConfirm(r, u);
}
