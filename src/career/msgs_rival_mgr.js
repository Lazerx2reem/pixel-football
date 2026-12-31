// Career story: a manager's RIVAL (docs/specs/career-rival-awards.md, "The rival"), ids 450..499:
// the manager of another club, an old hand who never plays mind games and says so; and what the
// chairman, the supporters and the paper say about him. Data and pure text builders only: reads
// the facts it is given, never the career state.
//
//   450..451  it begins (big)     452..455  before a match against his club
//   457..463  after one           464..469  the table, his results, the window
//   471..479  a new season, the season's end, the last one (479 big)     480..481  follow-ups
import { SENDER, FX, BET } from './story_defs.js';

const { RIVAL, CHAIR, FANS, PRESS } = SENDER;
const PLACE = ['', '1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH'];
const budget = n => [[FX.BUDGET, n]];
const fit = n => [[FX.FIT, n]];
// He has a club, and it is not the user's (who may have taken a new job). On a 'round' there is
// also a round to come: the review follows round 16 at once, with no time to answer.
const there = f => f.rivalOn && f.rivalClub >= 0 && f.rivalClub !== f.club;
const week = f => there(f) && f.round <= 15;
const next = f => week(f) && f.rivalNext;
const after = f => week(f) && f.match && f.vsRival;
const elsewhere = f => week(f) && f.match && !f.vsRival;

export const MSGS = [
  // ---- it begins --------------------------------------------------------------------------------
  { // true until the second derby, not only on the intro: another big day may go first
    id: 450, from: RIVAL, mode: 'manager', big: true, w: 9,
    when: f => week(f) && (f.rivalIntro || f.derbies <= 1),
    args: f => [f.rivalClub],
    text: (a, w) => [`${w.rival} HERE, ${w.club(a[0])}. THIRTY YEARS IN A DUGOUT.`, 'JUST SAYING HELLO. I NEVER PLAY MIND GAMES.', 'YOU LOOK TIRED.'],
    replies: [
      { t: 'NEVER FELT BETTER', say: 'THAT IS WHAT THE LAST ONE SAID. LOVELY MAN. GROWS LEEKS NOW.' },
      { t: 'IS THIS A MIND GAME?', say: 'IS WHAT A MIND GAME? SLEEP WELL. IF YOU CAN.' },
    ],
  },
  {
    id: 451, from: CHAIR, mode: 'manager', big: true, w: 6,
    when: f => week(f) && (f.rivalIntro || f.derbies <= 1),
    args: f => [f.rivalClub],
    text: (a, w) => [`HAS ${w.rival} BEEN IN TOUCH? HE RANG ME ONCE. I SOLD MY CAR.`, `I WANT TO FINISH ABOVE ${w.club(a[0])}. FOR FOOTBALL REASONS.`],
    replies: [
      { t: 'WE WILL FINISH ABOVE THEM', say: 'GOOD. I STILL SEE THAT CAR. HE WAVES FROM IT.' },
      { t: 'WHY DID YOU SELL THE CAR?', say: 'I DO NOT KNOW! THAT IS WHAT IS SO FRIGHTENING ABOUT HIM!' },
    ],
  },

  // ---- before a match against him -----------------------------------------------------------------
  {
    id: 452, from: RIVAL, mode: 'manager', w: 9,
    when: f => next(f) && f.derbies === 0 && f.budget >= 5,
    text: () => ['YOU PLAY US NEXT. I HAVE PICKED MY TEAM. SHALL I TELL YOU IT?', 'ALL RIGHT. THERE IS A GOALKEEPER IN IT.'],
    replies: [
      {
        t: 'WINNER GETS A FREE TEA', say: 'DONE. IF YOU DO NOT WIN, YOU POUR. I TAKE FOUR SUGARS.',
        bet: {
          k: BET.WIN, n: 1,
          win: { say: 'TEA FOR YOUR WHOLE SQUAD. I STIRRED IT MYSELF. BITTERLY.', fx: fit(6) },
          lose: { say: 'NO WIN, SO YOU POUR. THAT WAS THREE SUGARS. I COUNTED.', fx: budget(-5) },
        },
      },
      { t: 'I GUESSED THE GOALKEEPER', say: 'THEN SOMEBODY HAS TALKED. I WILL FIND OUT WHO.' },
    ],
  },
  {
    id: 453, from: RIVAL, mode: 'manager', once: false, w: 6,
    when: f => next(f) && f.derbies > 0,
    args: f => [f.season],
    text: a => [
      a[0] === 1 ? 'MY KNEE SAYS IT WILL RAIN AT OUR NEXT MATCH. ONLY ON YOUR SIDE.'
        : a[0] === 2 ? 'A LITTLE BIRD TELLS ME YOUR LADS ARE NERVOUS. LOVELY THINGS, BIRDS.'
          : a[0] === 3 ? 'WATCHED YOUR LAST MATCH TWICE. I LAUGHED LESS THE SECOND TIME.'
            : a[0] === 4 ? 'YOU NEXT, AND I AM OUT OF TRICKS. WHICH IS JUST WHAT I WOULD SAY.'
              : 'YOU NEXT. I HAVE IRONED A SHIRT. I DO NOT IRON FOR EVERYONE.',
      'SEE YOU THERE. I WILL BE THE CALM ONE.',
    ],
    replies: [
      { t: 'I WILL SAVE YOU A SEAT', say: 'I BRING MY OWN. IT HAS A CUSHION. THE CUSHION HAS WON THINGS.' },
      { t: 'NICE TRY', say: 'I HAVE NO IDEA WHAT YOU MEAN. DID IT WORK, THOUGH?' },
    ],
  },
  {
    id: 454, from: PRESS, mode: 'manager', w: 6,
    when: f => next(f),
    text: (a, w) => [`${w.rival} CALLED YOUR SIDE "NICELY TURNED OUT". HE SMIRKED.`, 'YOU MEET NEXT. DO YOU WANT TO SAY SOMETHING BACK?'],
    replies: [
      {
        t: 'OUR GOALS WILL ANSWER HIM', say: 'OOH. TWO GOALS NEXT MATCH AND THE GAZETTE SPONSORS THE BALL.',
        bet: {
          k: BET.GOALS, n: 1, need: 2,
          win: { say: 'YOUR GOALS ANSWERED HIM. SOME OF IT WE CANNOT PRINT. BALL PAID FOR.', fx: budget(20) },
          lose: { say: 'NOT TWO. I ASKED YOUR GOALS AND THEY HAD NO COMMENT.' },
        },
      },
      { t: 'I RESPECT HIM A LOT', say: 'I READ HIM THAT. HE WENT PALE. HE IS CHECKING HIS CAR.' },
    ],
  },
  {
    id: 455, from: RIVAL, mode: 'manager', w: 7,
    when: f => next(f) && f.derbies >= 2 && f.derbyWins * 2 > f.derbies,
    args: f => [f.derbyWins, f.derbies],
    text: a => [`${a[0]} WINS FROM ${a[1]} AGAINST ME. I TELL PEOPLE I LET YOU.`, 'NOBODY BELIEVES IT. MY OWN DOG WALKED OUT OF THE ROOM.'],
    replies: [
      { t: 'THANKS FOR LETTING ME', say: 'YOU ARE WELCOME. IT STOPS NOW. THIS NEXT ONE IS FOR THE DOG.' },
      { t: 'GIVE THE DOG A BISCUIT', say: 'HE HAS HAD THREE. HE STILL WILL NOT LOOK AT ME.' },
    ],
  },

  // ---- after one ----------------------------------------------------------------------------------
  {
    id: 457, from: RIVAL, mode: 'manager', w: 8,
    when: f => after(f) && f.res === 1,
    text: () => ['WELL DONE. THE BETTER TEAM LOST, BUT WELL DONE.', 'I HAVE TOLD THE PAPER IT WAS THE WIND.'],
    replies: [
      { t: 'THERE WAS NO WIND', say: 'EXACTLY. WE HAD PREPARED FOR WIND.' },
      { t: 'WE HAD THE SAME WIND', say: 'YES, BUT YOU HAD THE GOOD END OF IT. BOTH HALVES.' },
    ],
  },
  {
    id: 458, from: RIVAL, mode: 'manager', w: 8,
    when: f => after(f) && f.res === -1,
    text: () => ['UNLUCKY. I SAY THAT TO EVERYONE I BEAT. I HAVE IT ON A CARD.', 'YOUR CARD IS IN THE POST.'],
    replies: [
      { t: 'I WILL SEND IT BACK', say: 'THAT IS THE SPIRIT. MOST PEOPLE JUST CRY ON IT.' },
      { t: 'YOUR LADS PLAYED WELL', say: 'THEY DID. DO NOT TELL THEM. I HAVE A SYSTEM.' },
    ],
  },
  {
    id: 459, from: RIVAL, mode: 'manager', w: 8,
    when: f => after(f) && f.res === 0,
    text: () => ['A DRAW. I HAVE TOLD MY LADS THAT WE WON.', 'NOBODY HAS CHECKED YET.'],
    replies: [
      { t: 'I CHECKED', say: 'THEN YOU WILL GO FAR. IT IS VERY ANNOYING, BUT YOU WILL GO FAR.' },
      { t: 'A POINT EACH IS FAIR', say: 'FAIR? THIRTY YEARS IN THE GAME AND I NEVER HEARD THE WORD.' },
    ],
  },
  {
    id: 460, from: RIVAL, mode: 'manager', w: 9,
    when: f => after(f) && f.res === 1 && f.gf - f.ga >= 3,
    args: f => [f.gf, f.ga],
    text: a => [`${a[0]}-${a[1]}. I LEFT EARLY TO MISS THE TRAFFIC. THERE WAS NO TRAFFIC.`, 'I SAT IN THE CAR PARK. A STEWARD BROUGHT ME SOUP.'],
    replies: [
      { t: 'THE DOOR IS ALWAYS OPEN', say: 'I NOTICED. SO WAS MY DEFENCE.' },
      { t: 'WHAT SOUP WAS IT?', say: 'LEEK. THIRTY YEARS, AND IT ENDS IN LEEK. I WILL BE BACK.' },
    ],
  },
  {
    id: 461, from: FANS, mode: 'manager', w: 7,
    when: f => after(f) && f.res === 1 && f.round <= 12,
    args: f => [f.rivalClub],
    text: (a, w) => [`WE BEAT ${w.club(a[0])}! ${w.rival} KICKED HIS OWN HAT!`, 'IT LANDED IN OUR END. WHAT DO WE DO WITH A HAT?'],
    replies: [
      { t: 'WASH IT AND SEND IT BACK', say: 'WASHED, DRIED AND POSTED. IT MAY HAVE GOT A BIT SMALLER.', then: { id: 481, in: 3 } },
      { t: 'RAFFLE IT', say: 'SOLD OUT! THE CLUB GETS THE MONEY. A SCARECROW GOT THE HAT.', fx: budget(15) },
    ],
  },
  {
    id: 462, from: CHAIR, mode: 'manager', w: 7,
    when: f => after(f) && f.res === -1 && f.round <= 12,
    text: (a, w) => [`BEATEN BY ${w.rival}. HE WAVED AT ME. WITH BOTH HANDS.`, 'I WOULD PAY GOOD MONEY TO FEEL BETTER.'],
    replies: [
      {
        t: 'HOW MUCH GOOD MONEY?', say: '30K IF YOU WIN TWO OF THE NEXT THREE. YES. I AM THAT CROSS.',
        bet: {
          k: BET.WIN, n: 3, need: 2,
          win: { say: 'TWO WINS! TAKE THE MONEY! I WAVED AT A TRAIN! BOTH HANDS!', fx: budget(30) },
          lose: { say: 'NOT TWO WINS. MY MONEY AND MY HANDS ARE STAYING IN MY POCKETS.' },
        },
      },
      { t: 'WAVE BACK NEXT TIME', say: 'I TRIED. I PANICKED AND SALUTED.' },
    ],
  },
  { // whatever the score was
    id: 463, from: RIVAL, mode: 'manager', once: false, w: 5,
    when: f => after(f),
    args: f => [f.season],
    text: a => (
      a[0] === 1 ? ['FIRM HANDSHAKE TODAY. I LEARN A LOT FROM A HANDSHAKE.', 'YOU HAD EGGS FOR BREAKFAST.']
        : a[0] === 2 ? ['I LEFT MY FLASK AT THE MATCH. IF YOU FIND IT, DO NOT DRINK IT.', 'IT IS NOT SOUP. IT WAS SOUP.']
          : a[0] === 3 ? ['YOU STOOD IN MY SPOT ON THE TOUCHLINE TODAY. I LET YOU.', 'IT IS A GOOD SPOT, IS IT NOT?']
            : a[0] === 4 ? ['MY WIFE ASKED WHO I WENT ON ABOUT ALL THROUGH TEA.', 'I SAID THE PLUMBER. SHE KNOWS IT WAS YOU.']
              : ['THIRTY YEARS, AND I STILL GET NERVOUS BEFORE YOURS.', 'I THOUGHT YOU SHOULD KNOW. USE IT HOWEVER YOU LIKE.']
    ),
    replies: [
      { t: 'ALWAYS A PLEASURE', say: 'IT IS NOT MEANT TO BE. BUT YES.' },
      { t: 'UNTIL THE NEXT ONE', say: 'I HAVE STARTED PREPARING. I AM ALREADY IN YOUR HEDGE.' },
    ],
  },

  // ---- the table, his results, the window ------------------------------------------------------------
  {
    id: 464, from: RIVAL, mode: 'manager', w: 6,
    when: f => elsewhere(f) && f.above && f.rivalGap <= 4 && f.lp >= 5 && f.round <= 12,
    text: () => ['YOU ARE JUST ABOVE US IN THE TABLE. THE AIR IS VERY THIN UP THERE.', 'PEOPLE GET DIZZY. I HAVE SEEN IT. ARE YOU DIZZY?'],
    replies: [
      {
        t: 'THE VIEW IS LOVELY', say: 'STAY UNBEATEN FOR TWO AND I WILL SEND A HAMPER. YOU WILL NOT.',
        bet: {
          k: BET.UNBEATEN, n: 2,
          win: { say: 'HERE IS THE HAMPER. I ATE THE CHEESE. YOUR LADS CAN HAVE THE REST.', fx: fit(8) },
          lose: { say: 'BEATEN. DIZZY, WERE YOU? I AM EATING THE HAMPER.' },
        },
      },
      { t: 'A LITTLE DIZZY', say: 'THEN COME DOWN AND SIT. I WILL MIND YOUR PLACE FOR YOU.' },
    ],
  },
  {
    id: 465, from: RIVAL, mode: 'manager', w: 6,
    when: f => elsewhere(f) && !f.above && f.rivalGap <= -5,
    args: f => [-f.rivalGap],
    text: a => [`${a[0]} POINTS BETWEEN US. I WOULD WAVE, BUT YOU ARE SO FAR DOWN.`, 'HOW IS IT THERE? DO YOU GET WEATHER?'],
    replies: [
      { t: 'IT IS SUNNY, ACTUALLY', say: 'LYING WITH CONFIDENCE. YOU ARE LEARNING.' },
      { t: 'WE ARE CATCHING YOU', say: 'I DID HEAR FOOTSTEPS. IT WAS THE CLEANER. BUT I LOOKED ROUND.' },
    ],
  },
  {
    id: 466, from: CHAIR, mode: 'manager', w: 4,
    when: f => week(f) && f.match && f.derbies > 0 && f.budget >= 10 && f.round >= 3 && f.round <= 12,
    text: (a, w) => [`SAW ${w.rival} TODAY. HE WAS SITTING ON MY LAWNMOWER.`, 'HE BORROWED IT NINE YEARS AGO. IT IS IN HIS CLUB COLOURS NOW.'],
    replies: [
      { t: 'I WILL HAVE A WORD', say: 'YOU ARE A HERO. BE CAREFUL. IT PULLS TO THE LEFT.', then: { id: 480, in: 3 } },
      { t: 'BUY A NEW ONE', say: 'I DID. THE GROUNDSMAN IS SO HAPPY HE LET THE LADS LIE ON THE GRASS.', fx: [[FX.BUDGET, -10], [FX.FIT, 5]] },
    ],
  },
  {
    id: 467, from: RIVAL, mode: 'manager', w: 6,
    when: f => elsewhere(f) && f.rvRes === -1,
    text: () => ['WE LOST TODAY. ON PURPOSE. IT IS PART OF A LONG PLAN.', 'NOW EVERYONE THINKS WE ARE BAD. IT IS GOING VERY WELL.'],
    replies: [
      { t: 'WHAT IS STEP TWO?', say: 'STEP TWO IS WINNING. WE ARE HAVING SOME TROUBLE WITH STEP TWO.' },
      { t: 'VERY CONVINCING', say: 'THANK YOU. THE PLAYERS HAVE REALLY THROWN THEMSELVES INTO IT.' },
    ],
  },
  { // mid-season: the window opens after round 7 (index), so there is a week to answer
    id: 469, from: RIVAL, mode: 'manager', w: 8,
    when: f => week(f) && f.window && f.round >= 1,
    text: () => ['I HEAR YOU WANT TO BUY MY BEST DEFENDER. HE IS NOT FOR SALE.', 'I HEAR IT BECAUSE I AM SAYING IT. DO PASS IT ON.'],
    replies: [
      { t: 'I DO NOT WANT HIM', say: 'OH. HE HAD PACKED. HE SINGS ON THE BUS, YOU SEE.' },
      { t: 'NAME YOUR PRICE', say: 'A HUNDRED GRAND AND A GOAT. I WILL NOT MOVE ON THE GOAT.' },
    ],
  },

  // ---- a new season, the season's end, the last one -------------------------------------------------------
  {
    id: 471, from: RIVAL, mode: 'manager', on: 'season', once: false, w: 6,
    when: f => there(f),
    args: f => [f.season],
    text: a => (
      a[0] === 2 ? ['NEW SEASON, NEW COAT. IT HAS A POCKET FOR YOUR TACTICS.', 'IT IS A VERY SMALL POCKET.']
        : a[0] === 3 ? ['NEW SEASON. I TOLD MY WIFE I WAS RETIRING.', 'SHE LAUGHED SO MUCH THAT I SIGNED ANOTHER CONTRACT.']
          : a[0] === 4 ? ['NEW SEASON. THE PAPER ASKED WHO I WILL BE WATCHING.', 'I SAID NOBODY. THEN I ASKED FOR YOUR FIXTURES.']
            : ['SEASON FIVE. I HAVE BEEN PRACTISING A GOODBYE FOR YOU.', 'I KEEP GETTING IT WRONG. IT COMES OUT POLITE.']
    ),
    replies: [
      { t: 'GLAD YOU ARE STILL HERE', say: 'SO AM I. I TRIED THE GARDEN. NOTHING IN IT CAN DEFEND.' },
      { t: 'THIS IS OUR YEAR', say: 'I HAVE SAID THAT THIRTY TIMES. I WAS RIGHT TWICE.' },
    ],
  },
  {
    id: 473, from: RIVAL, mode: 'manager', on: 'review', w: 8,
    when: f => there(f) && f.beatRival && !f.last && f.rivalFinal >= 1 && f.finalPos >= 1,
    args: f => [f.finalPos, f.rivalFinal],
    text: a => [`YOU ${PLACE[a[0]]}, US ${PLACE[a[1]]}. I TURNED THE TABLE UPSIDE DOWN. MUCH BETTER.`, 'I HAVE HUNG IT LIKE THAT.'],
    replies: [
      { t: 'SEE YOU NEXT SEASON', say: 'YOU WILL. I WILL BE THE ONE WITH THE FLASK AND THE GRUDGE.' },
      { t: 'YOU PUSHED US HARD', say: 'DO NOT BE GRACIOUS. I NEVER KNOW WHERE TO STAND.' },
    ],
  },
  {
    id: 474, from: RIVAL, mode: 'manager', on: 'review', w: 8,
    when: f => there(f) && !f.beatRival && !f.last && f.rivalFinal >= 1 && f.rivalFinal < f.finalPos,
    args: f => [f.rivalFinal, f.finalPos],
    text: a => [`WE CAME ${PLACE[a[0]]}, YOU CAME ${PLACE[a[1]]}. I HAVE SENT YOU A CAKE.`, 'IT IS THE LEAGUE TABLE IN SPONGE. YOU ARE UNDER US, IN THE JAM.'],
    replies: [
      { t: 'IS IT A NICE CAKE?', say: 'IT IS SUPERB. I DO NOT CUT CORNERS ON GLOATING.' },
      { t: 'ENJOY YOUR SUMMER', say: 'I CANNOT. I AM ALREADY WORKING OUT HOW TO STOP YOU.' },
    ],
  },
  {
    id: 475, from: FANS, mode: 'manager', w: 5,
    when: f => elsewhere(f) && f.above && f.lp >= 7 && f.derbies > 0,
    args: f => [f.rivalClub],
    text: (a, w) => [`WE ARE ABOVE ${w.club(a[0])}, SO WE HIRED A PLANE TO TELL THEM.`, 'WE COULD NOT AFFORD ALL THE LETTERS. IT SAID "WE ARE ABO".'],
    replies: [
      { t: 'PUT IT ON A MUG', say: '"WE ARE ABO" MUGS ARE FLYING OUT. HERE IS THE CLUB\'S SHARE.', fx: budget(10) },
      { t: 'DID THEY SEE IT?', say: 'THEY WAVED. WE THINK THEY LIKED IT. WE ARE FURIOUS.' },
    ],
  },
  {
    id: 476, from: PRESS, mode: 'manager', w: 6,
    when: f => week(f) && f.match && f.season >= 3 && f.derbies >= 2,
    text: (a, w) => [`I ASKED ${w.rival} FOR THE BEST MANAGER HE HAS EVER FACED.`, 'HE TALKED ABOUT HEDGES FOR TEN MINUTES. THEN HE SAID YOUR NAME.'],
    replies: [
      { t: 'DO NOT PRINT THAT', say: 'HE SAID THE SAME. YOU TWO SHOULD SHARE A DUGOUT.' },
      { t: 'PRINT IT. BIG LETTERS', say: 'DONE. HE HAS BOUGHT EVERY COPY IN TOWN TO HIDE IT.' },
    ],
  },
  { // the last season's run-in
    id: 478, from: RIVAL, mode: 'manager', w: 9,
    when: f => week(f) && f.match && f.season === 5 && f.round >= 9,
    text: () => ['I FOUND MY NOTES ON YOU. FORTY PAGES. PAGE ONE JUST SAYS "EASY".', 'PAGE FORTY JUST SAYS "OH DEAR".'],
    replies: [
      { t: 'CAN I HAVE THEM?', say: 'THEY ARE IN THE POST. I AM KEEPING PAGE FORTY.' },
      { t: 'I HAVE ONE PAGE ON YOU', say: 'WHAT DOES IT SAY? NO, LET ME GUESS. "HANDSOME".' },
    ],
  },
  {
    id: 479, from: RIVAL, mode: 'manager', on: 'review', big: true, w: 9,
    when: f => there(f) && f.last,
    text: () => ['SO YOU ARE FINISHED. GOOD. I CAN SLEEP AT LAST.', 'I TRIED IT. I LAY THERE PICKING A TEAM TO BEAT YOU.', 'THIRTY YEARS, AND YOU WERE THE BEST OF THEM. THAT IS NOT A MIND GAME.'],
    replies: [
      { t: 'I LEARNED IT FROM YOU', say: 'I KNOW. I WANT IT BACK. NO. KEEP IT. IT SUITS YOU.' },
      { t: 'IS THAT A MIND GAME?', say: 'NOW YOU WILL NEVER KNOW. GOODBYE, MY FRIEND.' },
    ],
  },

  // ---- follow-ups --------------------------------------------------------------------------------------------
  {
    id: 480, from: RIVAL, mode: 'manager', follow: true,   // 466: the lawnmower
    text: () => ['TELL YOUR CHAIRMAN HIS LAWNMOWER IS BACK ON HIS DRIVE.', 'I FILLED IT UP AND SHARPENED IT. TELL NOBODY. I HAVE A NAME TO KEEP.'],
    replies: [
      { t: 'THAT WAS KIND OF YOU', say: 'IT WAS TACTICAL KINDNESS. IT IS THE MOST DANGEROUS SORT.' },
      { t: 'WE WILL RENT IT OUT', say: '15K, FOR MOWING LAWNS? NINE YEARS I HAD IT. NINE YEARS.', fx: budget(15) },
    ],
  },
  {
    id: 481, from: RIVAL, mode: 'manager', follow: true,   // 461: the hat
    text: () => ['MY HAT CAME BACK. IT NOW FITS THE DOG. HE LOOKS VERY SERIOUS IN IT.', 'HE TOOK TRAINING ON TUESDAY. THE LADS SAY HE LISTENS.'],
    replies: [
      { t: 'SORRY ABOUT THE HAT', say: 'DO NOT BE. HE IS UNBEATEN.' },
      { t: 'DOES HE WANT A NEW JOB?', say: 'HANDS OFF. HE HAS THREE YEARS LEFT ON HIS CONTRACT.' },
    ],
  },
];
