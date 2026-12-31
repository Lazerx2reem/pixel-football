// Career story drawing (docs/specs/career-story.md and career-rival-awards.md, "The screens"): the
// phone (messages, scrapbook, awards), one message as a chat, a front page, a scene and the awards
// night (the hints and the speech, over night_draw.js's picture). Draw-only, in the style of
// screens.js: the 400x225 menu view, palette-index tints, the 6x8 font.
//
// (screens.js and this file import each other: functions only, so the order does not matter;
// nothing here uses an import of screens.js while the module loads.)

import { rect, label, labelC, labelR, labelFit, hline, hitRow, hitKey, logGfx, padUi, touchUi } from '../ui.js';
import { UI } from '../input.js';
import { C } from '../palette.js';
import { CLUBS, LOOKS, SEASONS } from './data.js';
import { frame, footer, bar, tabs, head, SW, SH, CX, ML, MR, FOOT } from './screens.js';
import { FX, BET, TEXT, AWARD } from './story_defs.js';
import { drawPage as drawFrontPage } from './page_draw.js';
import { drawScene as drawSceneOf, K } from './scenes.js';
import { drawNight as drawNightOf } from './night_draw.js';

export const PHONE_TABS = ['MESSAGES', 'SCRAPBOOK', 'AWARDS'];
export const PHONE_ROWS = 6;                 // rows shown at once, every tab
const ROW_H = 26, ROW_Y = 43;

// ---- words ---------------------------------------------------------------------------------
function signed(v, unit) { return (v < 0 ? '-' : '+') + unit; }
// One effect: '+4 XP', '-$20K', 'SQUAD FITNESS +5'.
export function fxWord(f) {
  const v = f[1], a = Math.abs(v);
  if (f[0] === FX.XP) return signed(v, a + ' XP');
  if (f[0] === FX.FIT) return 'SQUAD FITNESS ' + signed(v, String(a));
  return signed(v, '$' + a + 'K');
}
const real = (fx) => (fx || []).filter((f) => f[1] !== 0);
export function fxText(fx) { return real(fx).map(fxWord).join('  '); }
// 'BET: 2 GOALS IN 3', 'BET: UNBEATEN IN 4', 'BET: 1 WIN NEXT MATCH'.
const BET_WORD = {
  [BET.SCORE]: ['GOAL', 'GOALS'], [BET.ASSIST]: ['ASSIST', 'ASSISTS'], [BET.RATING]: ['RATING OF 7+', 'RATINGS OF 7+'],
  [BET.WIN]: ['WIN', 'WINS'], [BET.CLEAN]: ['CLEAN SHEET', 'CLEAN SHEETS'], [BET.GOALS]: ['TEAM GOAL', 'TEAM GOALS'],
};
export function betText(b) {
  const need = b.need || 1, w = BET_WORD[b.k];
  const over = b.n === 1 ? ' NEXT MATCH' : ' IN ' + b.n;
  return 'BET: ' + (b.k === BET.UNBEATEN || !w ? 'UNBEATEN' : need + ' ' + w[need === 1 ? 0 : 1]) + over;
}
// Text broken into lines of at most n characters, by words (a longer word is cut).
export function wrap(s, n) {
  const out = [];
  let line = '';
  for (let w of s.split(' ')) {
    if (!w) continue;
    while (w.length > n) {
      if (line) { out.push(line); line = ''; }
      out.push(w.slice(0, n)); w = w.slice(n);
    }
    if (!line) line = w;
    else if (line.length + 1 + w.length <= n) line += ' ' + w;
    else { out.push(line); line = w; }
  }
  if (line) out.push(line);
  return out;
}
// The first words of a message in n characters.
function firstWords(s, n) {
  if (s.length <= n) return s;
  const l = wrap(s, n - 3);
  return l[0] + '...';
}
function when(v) { return 'S' + v.season + ' ' + v.label; }
function blink(t) { return Math.floor(t * 2) & 1 ? C.YELLOW : C.ORANGE; }
// A list row's mark: what became of the message (null: nothing to say).
function mark(v) {
  if (v.bet) return v.bet.state === 'won' ? ['BET WON', C.G5] : v.bet.state === 'lost' ? ['BET LOST', C.SALMON] : ['BET ON', C.SKY];
  if (v.lapsed) return ['NO REPLY', C.STEEL];
  if (v.open && v.replies.length) return ['REPLY?', C.YELLOW];
  return null;
}

// What an empty tab says.
const EMPTY = [
  ['NO MESSAGES YET', 'PLAY A MATCH OR TWO: SOMEBODY WILL WRITE.'],
  ['NO FRONT PAGES YET', 'THE BIG DAYS END UP IN HERE.'],
  ['NOTHING ON THE SHELF YET', 'WHAT YOU WIN IS KEPT IN HERE.'],
];

// ---- the phone -----------------------------------------------------------------------------
export function drawPhone(r, u, t) {
  const s = u.state, ph = u.ph, tab = ph.tab, list = tab === 2 ? ph.shelf : tab === 1 ? ph.book : ph.list;
  frame(r, 'PHONE', u.unread > 0 ? u.unread + ' NEW' : 'SEASON ' + s.season + '/' + SEASONS, u.unread > 0 ? C.YELLOW : undefined);
  tabs(r, PHONE_TABS, ph.tab, 8, 22, true);
  hline(r, 6, ROW_Y - 4, SW - 12, C.NAVY);
  if (!list.length) {
    labelC(r, EMPTY[tab][0], CX, 96, C.CHALK, 1);
    labelC(r, EMPTY[tab][1], CX, 112, C.PALE, 1);
  }
  const top = ph.top[tab], sel = ph.sel[tab];
  for (let k = 0; k < PHONE_ROWS && top + k < list.length; k++) {
    const v = list[top + k], y = ROW_Y + k * ROW_H, on = sel === top + k;
    hitRow(6, y, SW - 12, ROW_H, on, 0);
    if (on) { bar(r, 6, y + 9, SW - 12, undefined, ROW_H - 1); label(r, '>', 9, y + 9, C.YELLOW, 1); }
    if (tab === 2) drawShelfRow(r, v, y, on, t + k * 0.6, CLUBS[s.userClub].kit);
    else if (tab === 1) drawBookRow(r, v, y, on);
    else drawMsgRow(r, v, y, on, t);
  }
  const parts = (list.length && tab < 2 ? 'ENTER - ' + (tab ? 'READ' : 'OPEN') + '   ' : '') + 'LEFT/RIGHT - TAB   ESC - BACK';
  footer(r, u, parts, list.length > PHONE_ROWS ? (sel + 1) + ' OF ' + list.length : '');
}

function drawMsgRow(r, v, y, on, t) {
  head(r, LOOKS[v.look] || LOOKS[0], 19, y + 1, 2);
  label(r, v.name, 42, y + 3, v.unread || on ? C.WHITE : C.CHALK, 1);
  const x = labelR(r, when(v), MR - 4, y + 3, C.STEEL);
  if (v.unread) labelR(r, 'NEW', x - 10, y + 3, blink(t));
  const m = mark(v);
  const right = m ? labelR(r, m[0], MR - 4, y + 14, m[1]) - 10 : MR - 4;
  label(r, firstWords(v.bubbles[0] || '', Math.floor((right - 42) / 6)), 42, y + 14, v.unread ? C.CHALK : C.PALE, 1);
}

function drawBookRow(r, v, y, on) {
  // a folded paper
  logGfx(19, y + 2, 16, 20, 'paper');
  rect(r, 19, y + 2, 16, 20, C.STEEL, 1);
  rect(r, 19, y + 2, 15, 19, C.CREAM, 1);
  rect(r, 21, y + 4, 11, 2, C.INK, 1);
  rect(r, 21, y + 8, 5, 5, C.SLATE, 1);
  for (let i = 0; i < 3; i++) rect(r, 28, y + 8 + i * 2, 4, 1, C.STEEL, 1);
  for (let i = 0; i < 3; i++) rect(r, 21, y + 15 + i * 2, 11, 1, C.STEEL, 1);
  label(r, v.head, 42, y + 3, on ? C.WHITE : C.CREAM, 1);
  labelR(r, when(v), MR - 4, y + 3, C.STEEL);
  labelFit(r, v.deck, 42, y + 14, MR - 46, C.PALE, 0);
}

// The awards' small pictures, 16 wide, standing on their last row: a letter is a tint, '.' nothing.
const INKS = {
  k: C.INK, y: C.YELLOW, o: C.ORANGE, c: C.CREAM, w: C.WHITE, h: C.CHALK, s: C.SILVER, t: C.STEEL,
  r: C.RED, m: C.MAROON, b: C.BLUE, n: C.NAVY, d: C.G3, g: C.G5, u: C.BROWN1, v: C.BROWN0,
};
const ART = {
  // a gold medal with a star, on a red ribbon
  [AWARD.POTM]: [
    '..kkkk....kkkk..', '..krrmk..krrmk..', '...krrmkkrrmk...', '....krrmrrmk....', '.....krrrmk.....',
    '.....kkkkkk.....', '....kyyyyyyk....', '...kycccccyok...', '..kyccckkccyok..', '..kyckkkkkkyok..',
    '..kycckkkkcyok..', '..kycckcckcyok..', '..kycccccccyok..', '...kyyyyyyyok...', '....kooooook....', '.....kkkkkk.....',
  ],
  // a clipboard with a line-up on it
  [AWARD.MOTM]: [
    '......kkkk......', '..kkkkksskkkkk..', '..kuuksssskuuk..', '..kuhkkkkkkhuk..', '..kuhhhhhhhhuk..',
    '..kuhhhrrhhhuk..', '..kuhhhrrhhhuk..', '..kuhhhhhhhhuk..', '..kuttttttttuk..', '..kuhhhhhhhhuk..',
    '..kubbhhhhbbuk..', '..kubbhhhhbbuk..', '..kuhhhbbhhhuk..', '..kuhhhbbhhhuk..', '..kuhhhhhhhhuk..',
    '..kuuuuuuuuuuk..', '..kkkkkkkkkkkk..',
  ],
  // the golden boot on its plinth
  [AWARD.BOOT]: [
    '.kkkkkk.........', '.kycyyok........', '.kycyyok........', '.kycyyykk.......', '.kycyywywkk.....',
    '.kyyyyywywykkk..', '.kyyyyyyyyyyyok.', '.kyyyyyyyyyyyyok', '.kooooooooooookk', '.kkokkokkkokkokk',
    '...k..k...k..k..', '..kkkkkkkkkkkk..', '..kuuuuuuuuuuk..', '..kvvvyyyyvvvk..', '..kvvvvvvvvvvk..',
    '.kkkkkkkkkkkkkk.',
  ],
  // the golden ball on a stand
  [AWARD.BEST]: [
    '.....kkkkkk.....', '...kkyyyyyykk...', '..kyyccyyyyyyk..', '..kyccyykkyyok..', '.kyycyykkkkyyok.',
    '.kyyyyykkkkyyok.', '.kykyyyykkyyykk.', '.kykkyyyyyyykkk.', '.kyykyyyyyyykok.', '..kyyyykkyyyok..',
    '..kyyykkkkyook..', '...kkooooookk...', '.....kkkkkk.....', '......kyok......', '......kyok......',
    '.....kyyook.....', '...kkkkkkkkkk...', '...knnnyynnnk...', '..kkkkkkkkkkkk..',
  ],
  // a silver star growing on a green foot
  [AWARD.YOUNG]: [
    '.......kk.......', '......kwsk......', '......kwsk......', '.....kwhssk.....', '.kkkkkwhsskkkkk.',
    '.kwwwwhhhsssstk.', '..kwhhhhhhsstk..', '...kwhhhhsstk...', '...kwhhhhsstk...', '..kwhhhssssstk..',
    '..kwhsstkksstk..', '..kskkkddkkktk..', '..kk..kddk..kk..', '......kddk......', '....kkkddkkk....',
    '...kgggddgggk...', '...kddddddddk...', '..kkkkkkkkkkkk..',
  ],
  // a gold tactics board on a plinth, as on the night
  [AWARD.MOTS]: [
    '.kkkkkkkkkkkkkk.', '.kyyyyyyyyyyyok.', '.kyddddwwddddok.', '.kydrddwwdyddok.', '.kyddddwwddddok.',
    '.kydddrwwydddok.', '.kyddddwwddddok.', '.kydrddwwdyddok.', '.kyddddwwddddok.', '.kooooooooooook.',
    '.kkkkkkkkkkkkkk.', '......kyok......', '......kyok......', '....kkkkkkkk....', '...kvvyyyyvvk...',
    '...kkkkkkkkkk...',
  ],
  // the net, with the ball in it
  [AWARD.GOALS]: [
    'kkkkkkkkkkkkkkkk', 'kwwwwwwwwwwwwwwk', 'kwkkkkkkkkkkkkwk', 'kwktktktktktkkwk', 'kwkktktktktktkwk',
    'kwktktktktktkkwk', 'kwkktktktktktkwk', 'kwktkkkkktktkkwk', 'kwkkwwhhkktktkwk', 'kwkkwkkhhktktkwk',
    'kwkkwkkhhktkkkwk', 'kwkkhhhhkktktkwk', 'kwkkkkkkktktkkwk', 'kddddddddddddddk', 'kkkkkkkkkkkkkkkk',
  ],
  // a winner's rosette
  [AWARD.WINS]: [
    '.....kkkkkk.....', '...kkbbbbbbkk...', '..kbbnbbbbnbbk..', '..kbnhhhhhhnbk..', '.kbbhhhhhhhhbbk.',
    '.kbbhrhhhhrhbbk.', '.kbbhrhrrhrhbbk.', '.kbbhrrrrrrhbbk.', '.kbbhhrhhrhhbbk.', '..kbnhhhhhhnbk..',
    '..kbbnbbbbnbbk..', '...kkbbbbbbkk...', '...kbbkkkkbbk...', '..kbbnk..knbbk..', '..kbbnk..knbbk..',
    '.kbbnk....knbbk.', '.kkkkk....kkkkk.',
  ],
};
// An award's picture in a row whose top is y (26 px a row): x 19..34.
function drawAward(r, k, y, t, kit) {
  const foot = y + 23;
  logGfx(18, y + 1, 18, 23, 'award');
  if (k === AWARD.LEAGUE || k === AWARD.CUP) { K.trophy(r, k === AWARD.CUP ? 0 : 1, 27, foot + 1, 1, t); return; }
  if (k === AWARD.BALL) { K.ball(r, 27, foot - 2, 2, 0); return; }
  if (k === AWARD.APPS) { K.shirt(r, kit, 27, y + 6, 1); return; }
  const a = ART[k];
  if (!a) return;
  for (let j = 0; j < a.length; j++) {
    const s = a[j], yy = foot - a.length + j;
    for (let i = 0, e; i < s.length; i = e) {
      for (e = i + 1; e < s.length && s[e] === s[i];) e++;
      if (s[i] !== '.') rect(r, 19 + i, yy, e - i, 1, INKS[s[i]], 1);
    }
  }
}

function drawShelfRow(r, v, y, on, t, kit) {
  drawAward(r, v.k, y, t, kit);
  label(r, v.text, 42, y + 9, on ? C.WHITE : C.CREAM, 1);
  labelR(r, when(v), MR - 4, y + 9, C.STEEL);
}

// ---- a message -----------------------------------------------------------------------------
// The handset at the right, the chat inside it (from the top while it fits, else from its end:
// UP / DOWN scroll), who wrote at the left, and a strip under both: the two replies, or what the
// answer did.
const PX = 112, PY = 20, PW = 280, PH = 151;             // the handset
const VX = PX + 6, VY = PY + 5, VW = PW - 12, VH = PH - 10;   // its glass
const LH = 9, PAD = 4, GAP = 4;
const SY = 178, SY2 = 192;                               // the strip's two text lines

function chatOf(v) {
  const out = [];
  let y = 3;
  const add = (s, me) => {
    if (!s) return;
    const lines = wrap(s, TEXT.WRAP);
    const hh = lines.length * LH + 2 * PAD - 2;
    out.push({ lines, me, y, h: hh, w: Math.max(...lines.map((l) => l.length)) * 6 + 11 });
    y += hh + GAP;
  };
  for (const b of v.bubbles) add(b, false);
  if (v.pick >= 0 && v.replies[v.pick]) {
    add(v.replies[v.pick].t, true);
    add(v.say, false);
    if (v.bet && v.bet.state !== 'on') add(v.bet.text, false);
  }
  return { out, h: y - GAP + 3 };
}
// How far a chat can be scrolled back, px (0: all of it shows).
export function chatRoom(v) { return Math.max(0, chatOf(v).h - VH); }

// A rect cut to the glass.
function cut(r, x, y, w, hh, tint) {
  const a = Math.max(VY, y), b = Math.min(VY + VH, y + hh);
  if (b > a) rect(r, x, a, w, b - a, tint, 1);
}

function drawChat(r, u, v) {
  // the handset: a rim with cut corners, the glass, the speaker and the side button
  rect(r, PX + 2, PY, PW - 4, PH, C.SLATE, 1);
  rect(r, PX, PY + 2, PW, PH - 4, C.SLATE, 1);
  rect(r, PX + 1, PY + 1, PW - 2, PH - 2, C.SLATE, 1);
  rect(r, VX - 1, VY - 1, VW + 2, VH + 2, C.INK, 1);
  rect(r, VX, VY, VW, VH, C.NIGHT, 1);
  rect(r, PX + (PW >> 1) - 12, PY + 2, 24, 1, C.INK, 1);
  rect(r, PX + PW, PY + 30, 1, 16, C.STEEL, 1);
  const c = chatOf(v), room = Math.max(0, c.h - VH), off = room - Math.min(room, u.ph.scroll);
  for (const b of c.out) {
    const x = b.me ? VX + VW - 7 - b.w : VX + 7, y = VY + b.y - off, t = b.me ? C.BLUE : C.SLATE;
    cut(r, x + 1, y, b.w - 2, b.h, t);
    cut(r, x, y + 1, b.w, b.h - 2, t);
    cut(r, b.me ? x + b.w : x - 2, y + b.h - 4, 2, 2, t);      // the tail
    for (let i = 0; i < b.lines.length; i++) {
      const ly = y + PAD + i * LH;
      if (ly >= VY + 1 && ly + 8 <= VY + VH - 1) label(r, b.lines[i], x + 6, ly, C.WHITE, 1);
    }
  }
  if (room > 0) {
    // where in the chat we are: a thin bar in the glass's right edge
    const hh = Math.max(12, Math.round(VH * VH / c.h));
    rect(r, VX + VW - 2, VY + Math.round((VH - hh) * off / room), 2, hh, C.STEEL, 1);
  }
}

// Effects right-aligned at x, each in its own tint. Returns the left edge.
function fxRight(r, fx, x, y, dim) {
  const l = real(fx);
  for (let i = l.length - 1; i >= 0; i--) x = labelR(r, fxWord(l[i]), x, y, dim ? C.SLATE : l[i][1] < 0 ? C.SALMON : C.G5) - (i ? 12 : 0);
  return x;
}

// Whether a reply's row has room for its words, its bet and its effects.
function fxFits(q) {
  const l = real(q.fx);
  let w = l.length ? l.length * 12 - 12 : 0;
  for (const f of l) w += fxWord(f).length * 6;
  if (q.bet) w += betText(q.bet).length * 6 + 12;
  return !l.length || 20 + q.t.length * 6 + 10 + w <= MR - 4;
}

export function drawMsg(r, u, t) {
  const v = u.ph.list.find((x) => x.i === u.ph.i);
  if (!v) { frame(r, 'MESSAGE', ''); footer(r, u, 'ESC - BACK'); return; }
  const open = v.open && v.replies.length > 0;
  frame(r, 'MESSAGE', 'SEASON ' + v.season + '  ' + v.label);
  head(r, LOOKS[v.look] || LOOKS[0], 38, 28, 4);
  const nm = v.name.includes(' - ') ? v.name.split(' - ') : wrap(v.name, 16);
  for (let i = 0; i < nm.length && i < 2; i++) labelC(r, nm[i], 54, 80 + i * 10, i ? C.PALE : C.WHITE, 1);
  drawChat(r, u, v);
  const cur = open ? v.replies[u.ph.pick] : null;
  if (cur && cur.bet) {
    // what the bet under the cursor pays and costs (and the reply itself, when its row is full)
    const side = [['IF IT COMES OFF', cur.bet.win && cur.bet.win.fx], ['IF IT DOES NOT', cur.bet.lose && cur.bet.lose.fx]];
    if (!fxFits(cur)) side.unshift(['AT ONCE', cur.fx]);
    for (let i = 0; i < side.length; i++) {
      const l = real(side[i][1]), y = 104 + i * 23, bad = l.filter((f) => f[1] < 0).length;
      labelC(r, side[i][0], 54, y, C.STEEL, 1);
      labelC(r, l.length ? l.map((f) => fxWord(f).replace('SQUAD ', '')).join(' ') : 'NOTHING', 54, y + 10,
        !l.length ? C.PALE : !bad ? C.G5 : bad === l.length ? C.SALMON : C.CHALK, 1);
    }
  }
  if (open) {
    for (let i = 0; i < v.replies.length; i++) {
      const q = v.replies[i], y = i ? SY2 : SY, on = u.ph.pick === i;
      hitRow(6, y - 4, SW - 12, 14, on, 0);
      if (on) { bar(r, 6, y, SW - 12); label(r, '>', 10, y, C.YELLOW, 1); }
      label(r, q.t, 20, y, q.ok === false ? (on ? C.STEEL : C.SLATE) : on ? C.WHITE : C.CHALK, 1);
      let x = MR - 4;
      if (q.bet) x = labelR(r, betText(q.bet), x, y, q.ok === false ? C.SLATE : C.SKY) - 12;
      if (fxFits(q)) fxRight(r, q.fx, x, y, q.ok === false);
    }
    footer(r, u, 'UP/DOWN - CHOOSE   ENTER - SEND   ESC - LATER');
    return;
  }
  if (chatRoom(v) > 0) {
    // touch: the chat's upper half scrolls back, its lower half on
    hitKey(PX, PY, PW, PH >> 1, UI.UP);
    hitKey(PX, PY + (PH >> 1), PW, PH - (PH >> 1), UI.DOWN);
  }
  if (v.lapsed) labelC(r, 'NO REPLY SENT', CX, SY + 6, C.STEEL, 1);
  else if (v.pick >= 0) drawOutcome(r, v);
  footer(r, u, (chatRoom(v) > 0 ? 'UP/DOWN - SCROLL   ' : '') + 'ENTER/ESC - BACK');
}

// What the answer did: its effects, and its bet's state.
function drawOutcome(r, v) {
  const q = v.replies[v.pick] || {}, b = v.bet;
  let y = b && real(q.fx).length ? SY : SY + 6;
  if (real(q.fx).length) {
    label(r, 'YOUR REPLY', 20, y, C.STEEL, 1);
    fxRight(r, q.fx, MR - 4, y, false);
    y = SY2;
  }
  if (!b) return;
  if (b.state === 'on') {
    label(r, q.bet ? betText(q.bet) : 'BET ON', 20, y, C.SKY, 1);
    const run = q.bet && q.bet.k === BET.UNBEATEN;
    labelR(r, b.left + (b.left === 1 ? ' MATCH' : ' MATCHES') + ' LEFT - ' + (run ? 'UNBEATEN' : b.have + ' OF ' + b.need), MR - 4, y, C.CHALK);
  } else {
    label(r, b.state === 'won' ? 'BET WON' : 'BET LOST', 20, y, b.state === 'won' ? C.G5 : C.SALMON, 1);
    fxRight(r, b.fx, MR - 4, y, false);
  }
}

// ---- a front page ----------------------------------------------------------------------------
export function drawPage(r, u) {
  const g = u.pg;
  if (!g) return;
  drawFrontPage(r, g.page, Math.max(0, u.now - g.t0), g.ctx);
  rect(r, 1, FOOT, SW - 2, 18, C.INK, 1);
  footer(r, u, g.hold ? 'ENTER - CONTINUE' : 'ENTER/ESC - BACK', when(g.page));
}

// ---- a scene -----------------------------------------------------------------------------------
export function drawScene(r, u) {
  const c = u.sc;
  if (!c) return;
  const t = Math.max(0, u.now - c.t0);
  drawSceneOf(r, c.id, Math.min(t, c.len), c.ctx);
  if (t < 0.5) return;
  // (ui.js leaves SKIP out of the controller's words: named here)
  const s = touchUi() ? 'TAP - SKIP' : padUi() ? 'A - SKIP' : 'ENTER - SKIP';
  const w = s.length * 6 + 8, x = SW - 4 - w;
  rect(r, x, 4, w, 12, C.INK, 1);
  label(r, s, x + 4, 6, C.STEEL, 1);
  hitKey(0, 0, SW, SH, UI.OK);         // a tap anywhere
}

// ---- the awards night ----------------------------------------------------------------------------
// The picture is night_draw.js's (told where the night is); over it the hints, and in y 150..204
// the speeches to choose from, then what the room made of the one given.
const SPY = 150, SPH = 55;                    // the speech panel
function speechPanel(r, title) {
  rect(r, 4, SPY, SW - 8, SPH, C.SLATE, 1);
  rect(r, 5, SPY + 1, SW - 10, SPH - 2, C.INK, 1);
  rect(r, 0, SPY + SPH, SW, FOOT - SPY - SPH, C.INK, 1);        // no sliver of the picture under it
  label(r, title, 20, SPY + 5, C.YELLOW, 1);
}
export function drawNight(r, u) {
  const n = u.nt;
  if (!n) return;
  const v = n.view, sp = v.speech;
  const at = { part: n.part, cat: n.cat, t: Math.max(0, u.now - n.p0), pick: n.pick };
  drawNightOf(r, v, at, Math.max(0, u.now - n.t0), n.ctx);
  rect(r, 0, FOOT, SW, SH - FOOT, C.INK, 1);
  if (n.part === 'speech') {
    speechPanel(r, 'WHAT DO YOU SAY?');
    for (let i = 0; i < sp.options.length; i++) {
      const q = sp.options[i], y = SPY + 18 + i * 13, on = n.pick === i, no = q.ok === false;
      hitRow(6, y - 3, SW - 12, 13, on, 0);
      if (on) { bar(r, 6, y, SW - 12); label(r, '>', 10, y, C.YELLOW, 1); }
      label(r, q.t, 20, y, no ? (on ? C.STEEL : C.SLATE) : on ? C.WHITE : C.CHALK, 1);
      const x = fxRight(r, q.fx, MR - 4, y, no);
      // (a refused one says why beside it too, where there is room)
      if (no && q.why && 20 + q.t.length * 6 + 12 <= x - 12 - q.why.length * 6) labelR(r, q.why, x === MR - 4 ? x : x - 12, y, on ? C.STEEL : C.SLATE);
    }
    footer(r, u, 'UP/DOWN - CHOOSE   ENTER - SAY IT   ESC - SAY NOTHING');
    return;
  }
  hitKey(0, 0, SW, SH, UI.OK);                // a tap anywhere (the footer's own keys go over it)
  if (n.part === 'said') {
    const q = sp.options[sp.pick];
    speechPanel(r, q ? q.t : '');
    fxRight(r, sp.fx, MR - 4, SPY + 5, false);
    const l = wrap(sp.say, 58);
    for (let i = 0; i < l.length && i < 2; i++) label(r, l[i], 20, SPY + 22 + i * 12, C.CHALK, 1);
    footer(r, u, 'ENTER - CONTINUE');
    return;
  }
  // Both hints stand in the footer: a long award's title takes the corner where a scene has its own.
  // (never SKIP TO YOUR SPEECH: that would give the winner away)
  footer(r, u, (touchUi() ? 'TAP' : 'ENTER') + ' - NEXT   ESC - TO THE END', n.cat >= 0 ? 'AWARD ' + (n.cat + 1) + ' OF ' + v.cats.length : 'SEASON ' + v.season);
}
