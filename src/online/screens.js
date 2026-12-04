// ONLINE drawing (src/online/ui.js): the 400x225 lobby screens, palette-exact, the career /
// team screens' helpers and layout (header strip y 1..16, footer rule at FOOT 206, prompt at
// 211). The picks and the match-up are the team screens' own (drawPick / drawVs, kind
// 'online'). Also the guest's in-match panels (320x180): HOST PAUSED and its own LEAVE panel.
// Menus may allocate (strings); the in-match panels do not.

import { rect, label, labelC, labelFit, hline, panel, hitText, hitKey, LEVEL_LABEL, LEVEL_TINT } from '../ui.js';
import { UI } from '../input.js';
import { C } from '../palette.js';
import { VIEW_W } from '../config.js';
import { frame, footer, crow, box, bar, kitIcon, SW, CX, ML, FOOT } from '../career/screens.js';
import { drawPick, drawVs } from '../teams/screens.js';
import * as T from '../teams/teams.js';
import { keyLabel, arrowsToo } from '../keys.js';

const NO_SERVER = [
  'START THE GAME WITH NPM RUN SERVER TO PLAY ONLINE',
  'IN A TERMINAL, IN THE GAME\'S FOLDER, TYPE',
  'NPM RUN SERVER',
  'THEN OPEN THE ADDRESS IT PRINTS ON THIS COMPUTER',
];
const REFUSED = {
  'NO ROOM': 'NO MATCH WITH THAT CODE - CHECK IT AND TRY AGAIN',
  FULL: 'THAT MATCH ALREADY HAS TWO PLAYERS',
  BUSY: 'THE SERVER IS FULL - TRY AGAIN LATER',
};

function dots(t) { return '...'.slice(0, 1 + (Math.floor(t * 3) % 3)); }

// ---- menu -----------------------------------------------------------------------------------
function drawMenu(r, u) {
  frame(r, 'ONLINE', 'TWO PLAYERS, ONE WI-FI');
  const rows = u.rows;
  for (let i = 0; i < rows.length; i++) crow(r, rows[i].label, CX, 46 + i * 24, u.sel === i, C.PALE, 180);
  hline(r, 80, 122, SW - 160, C.NAVY);
  const sel = rows[u.sel];
  if (sel) labelC(r, sel.help, CX, 132, C.PALE, 1);
  labelC(r, 'BOTH PLAYERS ON THE SAME WI-FI, THE HOST\'S', CX, 156, C.STEEL, 1);
  labelC(r, 'COMPUTER RUNNING THE GAME WITH NPM RUN SERVER', CX, 167, C.STEEL, 1);
  labelC(r, 'ONLINE MATCHES ARE NOT RECORDED', CX, 184, C.STEEL, 1);
  footer(r, u, 'ENTER - CHOOSE   UP/DOWN - MOVE', 'ESC - EXTRAS');
}

function noServer(r, y) {
  box(r, 20, y, SW - 40, 66, null);
  labelC(r, NO_SERVER[0], CX, y + 8, C.SALMON, 1);
  labelC(r, NO_SERVER[1], CX, y + 24, C.PALE, 1);
  labelC(r, NO_SERVER[2], CX, y + 36, C.WHITE, 1);
  labelC(r, NO_SERVER[3], CX, y + 50, C.PALE, 1);
}

// ---- host -----------------------------------------------------------------------------------
function drawHost(r, u, t) {
  const net = u.net, st = net.status;
  frame(r, 'ONLINE - HOST A MATCH', '');
  if (st === 'room') {
    labelC(r, 'YOUR CODE', CX, 30, C.PALE, 1);
    const code = net.code, w = code.length * 24 + 24, x = Math.round(CX - w / 2);
    rect(r, x, 42, w, 42, C.YELLOW, 1);
    rect(r, x + 1, 43, w - 2, 40, C.NIGHT, 1);
    label(r, code, x + 12, 47, C.WHITE, 4);
    labelC(r, 'WAITING FOR A FRIEND' + dots(t), CX, 96, Math.floor(t * 2) & 1 ? C.WHITE : C.CHALK, 1);
    hline(r, 60, 112, SW - 120, C.NAVY);
    labelC(r, 'ON THE SAME WI-FI, YOUR FRIEND OPENS', CX, 120, C.PALE, 1);
    const urls = net.urls.length ? net.urls : [''];
    const n = Math.min(2, urls.length);
    for (let i = 0; i < n; i++) labelC(r, urls[i] || '(THE ADDRESS THE SERVER PRINTED)', CX, 133 + i * 11, C.WHITE, 1);
    labelC(r, 'THEN EXTRAS - ONLINE - JOIN A MATCH', CX, 137 + n * 11, C.PALE, 1);
    labelC(r, 'AND TYPES THE CODE', CX, 148 + n * 11, C.PALE, 1);
    footer(r, u, 'ESC - CANCEL');
    return;
  }
  if (st === 'noserver') { noServer(r, 50); footer(r, u, 'ENTER/ESC - BACK'); return; }
  if (st === 'closed' || st === 'refused') {
    labelC(r, st === 'refused' ? REFUSED[net.why] || REFUSED.BUSY : 'CONNECTION LOST', CX, 90, C.SALMON, 1);
    labelC(r, 'IS THE SERVER STILL RUNNING?', CX, 104, C.PALE, 1);
    footer(r, u, 'ENTER/ESC - BACK');
    return;
  }
  labelC(r, 'CONNECTING' + dots(t), CX, 90, C.CHALK, 1);
  footer(r, u, 'ESC - CANCEL');
}

// ---- join -----------------------------------------------------------------------------------
function drawJoin(r, u, t) {
  const net = u.net, st = net.status;
  frame(r, 'ONLINE - JOIN A MATCH', '');
  labelC(r, 'TYPE THE CODE ON YOUR FRIEND\'S SCREEN', CX, 34, C.CREAM, 1);
  labelC(r, 'FOUR LETTERS', CX, 46, C.PALE, 1);
  const w = 4 * 24 + 24, x = Math.round(CX - w / 2);
  hitText(x - 8, 56, w + 16, 48, true, 0);
  rect(r, x, 60, w, 42, C.YELLOW, 1);
  rect(r, x + 1, 61, w - 2, 40, C.NIGHT, 1);
  label(r, u.code, x + 12, 65, C.WHITE, 4);
  const busy = st === 'connecting' || st === 'paired';
  if (!busy && Math.floor(t * 3) & 1 && u.code.length < 4) rect(r, x + 12 + u.code.length * 24, 97, 20, 2, C.YELLOW, 1);
  if (st === 'noserver') noServer(r, 116);
  else if (st === 'connecting') labelC(r, 'CONNECTING' + dots(t), CX, 122, C.CHALK, 1);
  else if (st === 'refused') labelC(r, REFUSED[u.net.why] || REFUSED['NO ROOM'], CX, 122, C.SALMON, 1);
  else if (st === 'closed') labelC(r, 'CONNECTION LOST', CX, 122, C.SALMON, 1);
  else labelC(r, u.code.length < 4 ? 'TYPE ON THE KEYBOARD - BACKSPACE DELETES' : 'PRESS ENTER TO JOIN', CX, 122, C.PALE, 1);
  if (st !== 'noserver') {
    labelC(r, 'YOUR FRIEND HOSTS: EXTRAS - ONLINE - HOST A MATCH', CX, 150, C.STEEL, 1);
    labelC(r, 'BOTH OF YOU ON THE SAME WI-FI', CX, 161, C.STEEL, 1);
  }
  footer(r, u, busy ? 'ESC - CANCEL' : 'ENTER - JOIN   ESC - BACK');
}

// ---- the mode: VERSUS / TOGETHER VS CPU -------------------------------------------------------
// The host chooses (UP/DOWN, ENTER); the guest's copy shows the host's choice as it changes, with
// no tap rows (its keys do nothing here).
export const MODES = [
  { label: 'VERSUS', help: 'HOST AGAINST GUEST - EACH PICKS A CLUB' },
  { label: 'TOGETHER VS CPU', help: 'BOTH OF YOU ON ONE CLUB AGAINST THE CPU' },
];
const MODE_Y = [52, 92];

// The player's own keys on this computer (each player is player 1 on their own keyboard).
export function ownKeys() {
  const mv = keyLabel(0, 'move'), rest = keyLabel(0, 'pass') + ' ' + keyLabel(0, 'shoot') + ' ' + keyLabel(0, 'sprint') + ' ' + keyLabel(0, 'skill');
  return 'YOUR KEYS: ' + mv + (arrowsToo() && mv !== 'ARROWS' ? ' OR ARROWS' : '') + ', ' + rest + ' - OR A PAD';
}

function drawMode(r, u, t) {
  const g = u.guest === true;
  frame(r, 'ONLINE - CHOOSE A MODE', g ? 'YOU ARE THE GUEST' : 'YOU ARE THE HOST');
  for (let i = 0; i < MODES.length; i++) {
    const md = MODES[i], on = u.coop === (i === 1), y = MODE_Y[i];
    if (!g) crow(r, md.label, CX, y, on, C.PALE, 220);
    else {
      // the host's choice, drawn like crow's selected row (no tap region)
      if (on) {
        bar(r, CX - 110, y, 220);
        const x = Math.round(CX - md.label.length * 3);
        label(r, '>', x - 14, y, C.YELLOW, 1);
        label(r, '<', x + md.label.length * 6 + 8, y, C.YELLOW, 1);
      }
      labelC(r, md.label, CX, y, on ? C.WHITE : C.PALE, 1);
    }
    labelC(r, md.help, CX, y + 16, on ? C.CHALK : C.STEEL, 1);
  }
  hline(r, 80, 126, SW - 160, C.NAVY);
  if (u.coop) {
    const d = LEVEL_LABEL[u.diff] || LEVEL_LABEL[T.DEFAULT_LEVEL], w = (19 + d.length) * 6, dx = Math.round(CX - w / 2);
    label(r, 'THE CPU PLAYS AT', dx, 136, C.PALE, 1);
    label(r, d, dx + 17 * 6, 136, LEVEL_TINT[u.diff] === undefined ? C.YELLOW : LEVEL_TINT[u.diff], 1);
    labelC(r, g ? 'THE HOST\'S DIFFICULTY' : 'YOUR DIFFICULTY ON THE TITLE SCREEN', CX, 147, C.STEEL, 1);
  } else {
    labelC(r, 'THE HOST IS HOME, THE GUEST AWAY', CX, 136, C.PALE, 1);
    labelC(r, 'THE CPU RUNS YOUR TEAM-MATES', CX, 147, C.STEEL, 1);
  }
  labelFit(r, ownKeys(), 10, 166, SW - 20, C.CHALK, 1);
  labelC(r, 'PASS SWITCHES PLAYER - HOLD SHOOT TO CHARGE', CX, 177, C.PALE, 1);
  if (g) {
    footer(r, u, '', 'ESC - LEAVE');
    if (!(u.msg && u.now < u.msgUntil)) label(r, 'THE HOST CHOOSES THE MODE' + dots(t), ML, FOOT + 5, Math.floor(t * 2) & 1 ? C.WHITE : C.CHALK, 1);
  } else footer(r, u, 'ENTER - CHOOSE   UP/DOWN - MODE', 'ESC - LEAVE');
}

// ---- waiting for the other player -----------------------------------------------------------
// guest: u.wait 'hello' (just connected), 'pick' (the host picks: its club, then your turn; or
// in TOGETHER your club and the CPU's, each shown as it comes); host: VERSUS, the guest picks.
function drawWait(r, u, t) {
  const g = u.guest === true;
  frame(r, 'ONLINE', g ? 'YOU ARE THE GUEST' : 'YOU ARE THE HOST');
  if (g && u.wait === 'hello') {
    labelC(r, 'CONNECTED', CX, 70, C.G5, 2);
    labelC(r, 'THE HOST IS GETTING READY' + dots(t), CX, 100, C.CHALK, 1);
  } else if (g && u.coop) {
    labelC(r, 'TOGETHER VS CPU', CX, 44, C.G5, 2);
    clubLine(r, u, 'YOUR CLUB', u.picks[0], 78, t);
    if (u.picks[0] >= 0) clubLine(r, u, 'THE CPU', -1, 112, t);
    else labelC(r, 'THEN THE CPU\'S CLUB', CX, 116, C.PALE, 1);
    labelC(r, 'THEN THE MATCH-UP', CX, 150, C.STEEL, 1);
  } else {
    labelC(r, g ? 'CONNECTED' : 'YOUR FRIEND IS HERE', CX, 70, C.G5, 2);
    labelC(r, (g ? 'THE HOST IS PICKING A CLUB' : 'YOUR FRIEND IS PICKING A CLUB') + dots(t), CX, 100, C.CHALK, 1);
    labelC(r, g ? 'THEN IT IS YOUR TURN' : 'THEN THE MATCH-UP', CX, 114, C.PALE, 1);
  }
  footer(r, u, 'ESC - LEAVE');
}

// A picked club on a plate (its kit, name, code), or while the host picks it THE HOST IS PICKING.
function clubLine(r, u, tag, id, y, t) {
  box(r, 70, y - 8, SW - 140, 26, null);
  label(r, tag, 80, y + 1, C.STEEL, 1);
  if (id < 0 || !u.edits) { label(r, 'THE HOST IS PICKING' + dots(t), 150, y + 1, C.CHALK, 1); return; }
  const cl = T.club(u.edits, id);
  kitIcon(r, cl.kit, 150, y - 1);
  label(r, cl.name, 166, y + 1, cl.kit.chip, 1);
  label(r, '(' + cl.code + ')', 166 + (cl.name.length + 1) * 6, y + 1, C.CHALK, 1);
}

// ---- the other player left ------------------------------------------------------------------
function drawLeft(r, u) {
  frame(r, 'ONLINE', '');
  labelC(r, u.lost ? 'CONNECTION LOST' : 'OPPONENT LEFT', CX, 80, C.SALMON, 2);
  labelC(r, u.lost ? 'THE GAME SERVER STOPPED ANSWERING' : 'THE MATCH IS OVER', CX, 108, C.PALE, 1);
  labelC(r, 'BACK TO THE TITLE IN A MOMENT', CX, 120, C.STEEL, 1);
  footer(r, u, 'ENTER - TITLE');
}

// ---- the other computer runs another build of the game -----------------------------------------
// u.peerV: the other side's protocol (0: none sent, an older build), u.myV: ours.
function drawVersion(r, u) {
  frame(r, 'ONLINE', '');
  labelC(r, 'UPDATE THE GAME', CX, 56, C.SALMON, 2);
  labelC(r, 'ON BOTH COMPUTERS', CX, 76, C.SALMON, 2);
  labelC(r, 'THE TWO COMPUTERS HAVE DIFFERENT COPIES OF THE GAME', CX, 104, C.CHALK, 1);
  labelC(r, u.peerV > u.myV ? 'THIS COMPUTER HAS THE OLDER COPY' : 'THE OTHER COMPUTER HAS AN OLDER COPY', CX, 116, C.PALE, 1);
  hline(r, 60, 132, SW - 120, C.NAVY);
  labelC(r, 'RELOAD THE PAGE ON BOTH', CX, 142, C.WHITE, 1);
  labelC(r, '(AN INSTALLED APP: CLOSE IT AND OPEN IT AGAIN)', CX, 154, C.STEEL, 1);
  labelC(r, 'THEN HOST AND JOIN AGAIN', CX, 166, C.PALE, 1);
  footer(r, u, 'ENTER - BACK');
}

const DRAW = { menu: drawMenu, host: drawHost, join: drawJoin, mode: drawMode, pick: drawPick, wait: drawWait, vs: drawVs, left: drawLeft, version: drawVersion };

export function drawOnline(r, u, t) {
  const fn = DRAW[u.screen];
  if (fn) fn(r, u, t);
  else { frame(r, 'ONLINE', ''); footer(r, u, ''); }
}

// ---- in-match panels (guest; 320x180, allocation-free) ----------------------------------------
// The host paused the match.
export function drawHostPaused(r) {
  panel(r, 92, 58, 136, 52);
  labelC(r, 'HOST PAUSED', VIEW_W / 2, 66, C.WHITE, 1);
  labelC(r, 'THE MATCH GOES ON', VIEW_W / 2, 82, C.CHALK, 1);
  labelC(r, 'WHEN THE HOST RESUMES', VIEW_W / 2, 92, C.CHALK, 1);
}

// The guest's own menu (ESC): the match goes on underneath.
export function drawGuestMenu(r) {
  panel(r, 92, 58, 136, 62);
  labelC(r, 'MENU', VIEW_W / 2, 66, C.WHITE, 2);
  labelC(r, 'ENTER - BACK TO IT', VIEW_W / 2, 92, C.CHALK, 1);
  labelC(r, 'Q - LEAVE THE MATCH', VIEW_W / 2, 103, C.STEEL, 1);
  hitKey(110, 89, 100, 14, UI.OK);
  hitKey(110, 100, 100, 14, UI.QUIT);
}
