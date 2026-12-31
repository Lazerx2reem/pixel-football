// Career story: the words of the awards (docs/specs/career-rival-awards.md, "The awards"): the
// speeches, the categories' titles, the shelf's lines, and what the host says on the night.
// Pure text: no state, no randomness. Checked by  node tools/story_lint.mjs night
import { AWARD, FX, MONTH_NAME } from './story_defs.js';

// By award kind (NIGHT_CATS): the three speeches the winner may give: the humble one, the one from
// the heart (it gains nothing: it is the best one), the cheeky one. t: his words on the row
// (<= TEXT.SPEECH); say: what the room does (<= TEXT.SAY); fx: optional, as a reply's (a pro's: XP,
// CASH; MOTS is a manager's: BUDGET, FIT).
export const SPEECH = {
  [AWARD.BOOT]: [
    { t: 'THE LADS DID THE RUNNING.', say: 'YOUR TABLE CHEERS. THE DEFENDERS MAKE YOU SAY IT AGAIN, SLOWER.', fx: [[FX.XP, 6]] },
    { t: 'MUM DROVE ME EVERY SUNDAY.', say: 'MUM IS IN BITS. SO IS THE WAITER. NOBODY TOUCHES THE CHEESECAKE.' },
    { t: 'THESE BOOTS? ON SALE NOW.', say: 'THE ROOM GROANS. THE BOOT MAN HUGS YOU. THE GAFFER STUDIES HIS SOUP.', fx: [[FX.CASH, 40]] },
  ],
  [AWARD.YOUNG]: [
    { t: 'I STILL WASH THE BIBS.', say: 'THE OLD PROS LOVE IT. STAN THE KIT MAN SAYS THE BIBS SAY OTHERWISE.', fx: [[FX.XP, 8]] },
    { t: 'CAN MY MUM COME UP HERE?', say: 'SHE CAN. SHE FIXES YOUR COLLAR, CRIES, AND THANKS YOUR OLD PE TEACHER.' },
    { t: 'MY AGENT TAKES CALLS.', say: 'DEV IS ALREADY HANDING OUT CARDS. THE GAFFER HAS STOPPED CHEWING.', fx: [[FX.CASH, 25]] },
  ],
  [AWARD.BEST]: [
    { t: 'I HAVE PLENTY TO LEARN.', say: 'THE GAFFER WRITES THAT DOWN, TO USE AGAINST YOU IN AUGUST.', fx: [[FX.XP, 10]] },
    { t: 'THIS ONE IS FOR YOU, MUM.', say: 'MUM STANDS UP TO WAVE. THEN, ONE BY ONE, SO DOES THE WHOLE ROOM.' },
    { t: 'SHIRTS ARE IN THE FOYER.', say: 'A QUEUE FORMS BEFORE PUDDING. THE GAFFER BUYS NONE AND SIGHS TWICE.', fx: [[FX.CASH, 50]] },
  ],
  [AWARD.MOTS]: [
    // (no squad fitness here: the summer puts everybody back to 100 anyway)
    { t: 'THE PLAYERS DID IT ALL.', say: 'YOUR TABLE DANCES ON ITS CHAIRS. THE CHAIRMAN, MOVED, ADDS TO THE KITTY.', fx: [[FX.BUDGET, 20]] },
    { t: 'STAN, YOUR KIT WON THIS.', say: 'STAN GETS THE CHEER OF THE NIGHT AND CRIES INTO HIS ONLY GOOD TIE.' },
    { t: 'CHAIRMAN, ABOUT MY BUDGET.', say: 'THE ROOM ROARS. THE CHAIRMAN SMILES, SWEATS, AND FINDS HIS PEN.', fx: [[FX.BUDGET, 40]] },
  ],
};
// Whose face the drawing cuts to after each speech (night_draw.js): MATES, MUM, GAFFER, STAN, CHAIR.
export const REACT = {
  [AWARD.BOOT]: ['MATES', 'MUM', 'GAFFER'],
  [AWARD.YOUNG]: ['MATES', 'MUM', 'GAFFER'],
  [AWARD.BEST]: ['GAFFER', 'MUM', 'GAFFER'],
  [AWARD.MOTS]: ['MATES', 'STAN', 'CHAIR'],
};
export const REACT_NAME = { MATES: 'YOUR TABLE', MUM: 'MUM', GAFFER: 'THE GAFFER', STAN: 'STAN THE KIT MAN', CHAIR: 'THE CHAIRMAN' };

// The category's name on the night.
export const CAT_TITLE = {
  [AWARD.BOOT]: 'THE GOLDEN BOOT', [AWARD.YOUNG]: 'YOUNG PLAYER OF THE SEASON',
  [AWARD.MOTS]: 'MANAGER OF THE SEASON', [AWARD.BEST]: 'PLAYER OF THE SEASON',
};

// The host (<= HOST_MAX characters a line; two rows in his bubble). A list is gone through season by season.
export const HOST_MAX = 64;
export const HOST = {
  open: ['GOOD EVENING! MIND THE SOUP.', 'WELCOME BACK! SAME SUIT.', 'EVENING ALL! PHONES OFF.', 'GOOD EVENING! NO SPOILERS.', 'ONE MORE TIME, EVERYBODY!'],
  noms: {
    [AWARD.BOOT]: ['FOR THE ONES WHO NEVER PASS. YOUR NOMINEES!', 'GOALS, GOALS, GOALS. AND ONE OFF A BACKSIDE.', 'THE GOALKEEPERS HAVE ASKED TO LEAVE THE ROOM.'],
    [AWARD.YOUNG]: ['SOME OF THEM ARE UP PAST THEIR BEDTIME.', 'I HAVE SOCKS OLDER THAN THIS LOT.', 'THE FUTURE OF THE GAME. AND ALL ON THE SQUASH.'],
    [AWARD.MOTS]: ['THEY SHOUT. THEY POINT. SOMETIMES IT WORKS.', 'A HARD YEAR FOR WATER BOTTLES. YOUR NOMINEES!', 'BIG COATS, BIGGER OPINIONS. YOUR NOMINEES!'],
    [AWARD.BEST]: ['THE BIG ONE. PUT YOUR BREAD ROLLS DOWN.', 'LAST ONE, THEN THE DISCO. YOUR NOMINEES!', 'THE ONE THEY ALL SAY THEY DO NOT CARE ABOUT.'],
  },
  roll: 'AND THE WINNER IS...',
  me: ['GET UP HERE, YOU!', 'NO TRIPPING ON THE STEPS!', 'YOU HEARD ME. UP YOU COME!'],
  ours: ['LISTEN TO THAT TABLE!', 'SOMEBODY HOLD THEIR DRINKS!', 'THAT TABLE IS NOT SITTING DOWN!'],
  other: ['A FINE WINNER. CLAP, PLEASE.', 'WELL DESERVED. PASS THE ROLLS.', 'BRAVE FACES, EVERYBODY ELSE.'],
};
export const hostLine = (list, n) => list[(n > 0 ? n - 1 : 0) % list.length];

const ORD = ['', '1ST', '2ND', '3RD'];
const ord = n => ORD[n] || n + 'TH';
const dec = a => Math.floor(a / 10) + '.' + (a % 10);
const many = (n, s) => n + ' ' + s + (n === 1 ? '' : 'S');

// An award's line on the shelf (<= TEXT.SHELF): k an AWARD kind, a its number, w the world.
export function awardLine(k, a, w) {
  switch (k) {
    case AWARD.POTM: return 'PLAYER OF THE MONTH, ' + (MONTH_NAME[a] || MONTH_NAME[0]);
    case AWARD.MOTM: return 'MANAGER OF THE MONTH, ' + (MONTH_NAME[a] || MONTH_NAME[0]);
    case AWARD.BOOT: return 'THE GOLDEN BOOT, ' + many(a, 'GOAL');
    case AWARD.BEST: return 'PLAYER OF THE SEASON, RATED ' + dec(a);
    case AWARD.YOUNG: return 'YOUNG PLAYER OF THE SEASON, ' + dec(a);
    case AWARD.MOTS: return 'MANAGER OF THE SEASON, ' + ord(a);
    case AWARD.BALL: return 'HAT-TRICK BALL' + (w.club(a) ? ' V ' + w.club(a) : '');
    case AWARD.GOALS: return ord(a) + ' CAREER GOAL';
    case AWARD.APPS: return ord(a) + ' CAREER MATCH';
    case AWARD.WINS: return ord(a) + ' WIN AS A MANAGER';
    case AWARD.LEAGUE: return 'LEAGUE CHAMPIONS, ' + many(a, 'POINT');
    case AWARD.CUP: return 'CUP WINNERS' + (w.club(a) ? ', BEAT ' + w.club(a) : '');
    default: return 'AN AWARD';
  }
}
