// Career story: a pro's RIVAL (docs/specs/career-rival-awards.md, "The rival"), ids 400..449:
// his own texts, and what Mum, the agent, the gaffer, the lads, the fans and the paper say of him.
// Data and pure text builders only: reads the facts it is given, never the career state.
//
//   400..401  it begins (big)        402..409  before a match against his club
//   410..419  after one              421..427  the goals and the ratings race
//   428..430  the friendship         431..437  he moves; he joins the pro's club (big)
//   438..445  season's end, a new season, the last one; 440 and 441 are follow-ups
//
// Three things run through it: what he has saved the pro as in his phone, his grandad's shed door
// (where the score between them is kept in chalk), and that he is never, ever being nice.
// The pro is never "he" or "she" here. A bet on the next match is one on the derby itself.
import { SENDER, FX, BET } from './story_defs.js';

const { RIVAL, MUM, AGENT, BOSS, MATE, FANS, PRESS } = SENDER;
const xp = n => [[FX.XP, n]];
const cash = n => [[FX.CASH, n]];
const rat = v => Math.floor(v / 10) + '.' + (v % 10);           // 72 -> '7.2'
// At another club, with a round to come (the review follows round 16 at once: no time to answer).
const apart = f => f.rivalOn && !f.rivalMate && f.rivalClub >= 0 && f.round <= 15;
const next = f => apart(f) && f.rivalNext;                      // his club is the next match
const after = f => apart(f) && f.match && f.vsRival;            // it was this one, and he played
const elsewhere = f => apart(f) && f.match && !f.vsRival;
const mates = f => f.rivalOn && f.rivalMate && f.match && f.round <= 15;

export const MSGS = [
  // ---- it begins --------------------------------------------------------------------------------
  { // true until the second derby, not only on the intro: a first goal on that day may go first
    id: 400, from: RIVAL, mode: 'player', big: true, w: 9,
    when: f => apart(f) && (f.rivalIntro || f.derbies <= 1),
    text: (a, w) => ['THIS IS ' + w.rival + '. SAME JOB AS YOU, BETTER HAIR.', 'THE PAPER SAYS WE ARE RIVALS NOW. NOBODY ASKED ME. I AM THRILLED.', 'I HAVE SAVED YOU IN MY PHONE AS "THE OTHER ONE".'],
    replies: [
      { t: 'NICE TO MEET YOU', say: 'POLITE. IT WILL NOT HELP YOU, BUT MY GRANDAD WILL LIKE IT.', fx: xp(3) },
      { t: 'SORRY, WHO IS THIS?', say: 'OH, THAT IS GOOD. THAT IS VERY GOOD. I AM WRITING THAT DOWN.' },
    ],
  },
  {
    id: 401, from: MUM, mode: 'player', big: true, w: 6,
    when: f => apart(f) && (f.rivalIntro || f.derbies <= 1),
    text: (a, w) => ['THE PAPER SAYS YOU HAVE A RIVAL. ' + w.rival + '. I CUT HIS PICTURE OUT.', 'HE LOOKS LIKE A NICE BOY. I HAVE DRAWN GLASSES ON HIM ANYWAY.'],
    replies: [
      { t: 'ADD A MOUSTACHE', say: 'DONE. NOW HE LOOKS LIKE YOUR UNCLE CLIVE. I HAVE GONE OFF HIM.' },
      { t: 'BE NICE, MUM', say: 'I AM BEING NICE. THEY ARE VERY SMART GLASSES.' },
    ],
  },

  // ---- before a match against him -----------------------------------------------------------------
  {
    id: 402, from: RIVAL, mode: 'player', w: 9,
    when: f => next(f) && f.derbies === 0,
    args: f => [f.rivalClub],
    text: (a, w) => [w.club(a[0]) + ' AGAINST YOUR LOT NEXT. YOU AND ME, FIRST TIME.', 'IF YOU WIN, I BUY THE CHIPS. I HAVE NEVER BOUGHT THE CHIPS.'],
    replies: [
      {
        t: 'GET YOUR WALLET OUT', say: 'IT IS IN MY OTHER TROUSERS. IT WILL BE STAYING THERE.',
        bet: { k: BET.WIN, n: 1, win: { say: 'CHIPS ARE ON ME, THEN. NOBODY SAID ANYTHING ABOUT A LARGE.', fx: xp(6) }, lose: { say: 'NO WIN, NO CHIPS. I ATE YOURS. COLD. THEY WERE WONDERFUL.' } },
      },
      { t: 'I DO NOT EAT CHIPS', say: 'THAT IS THE MOST FRIGHTENING THING ANYONE HAS EVER SAID TO ME.' },
    ],
  },
  { // he warms up a little every year, and catches himself doing it
    id: 403, from: RIVAL, mode: 'player', once: false, w: 5,
    when: f => next(f) && f.derbies > 0,
    args: f => [f.season],
    text: (a, w) => (
      a[0] === 1 ? ['I HAD A DREAM ABOUT OUR NEXT MATCH. I SCORED. YOU HELD MY COAT.', 'IT WAS A LOVELY COAT.']
        : a[0] === 2 ? ['US AGAIN NEXT. I BOUGHT NEW BOOTS FOR IT. THEY ARE VERY YELLOW.', 'YOU WILL SEE ME COMING. IT WILL NOT HELP.']
          : a[0] === 3 ? ['YOU NEXT. I NEVER SLEEP WELL BEFORE THESE. IT IS THE MATTRESS.', 'IT IS NOT YOU. DO NOT THINK IT IS YOU.']
            : a[0] === 4 ? ['LOOKING FORWARD TO THE NEXT ONE. TO WINNING IT, I MEAN.', 'NOT TO SEEING YOU. I READ THAT BACK AND IT SOUNDED WRONG.']
              : ['NOT MANY OF THESE LEFT, YOU AND ME. I AM NOT SAD ABOUT IT.', 'I HAVE A COLD. IT IS IN BOTH EYES.']
    ),
    replies: [
      { t: 'SEE YOU OUT THERE', say: 'YOU WILL. I AM THE GOOD ONE.', fx: xp(2) },
      { t: 'BRING SOME TISSUES', say: 'FOR YOU? THAT IS THOUGHTFUL OF ME. I WILL PACK TWO.' },
    ],
  },
  {
    id: 404, from: RIVAL, mode: 'player', w: 7,
    when: f => next(f) && f.derbies >= 2 && f.derbyWins * 2 > f.derbies,
    args: f => [f.derbyWins, f.derbies],
    text: a => [a[0] + ' WINS FROM ' + a[1] + ' AGAINST MY LOT. I HAVE ASKED FOR A RECOUNT.', 'THE WOMAN AT THE LEAGUE OFFICE KNOWS MY VOICE NOW.'],
    replies: [
      {
        t: 'TELL HER TO ADD ONE MORE', say: 'SHE SAID "NOT YOU AGAIN". SHE MIGHT HAVE MEANT EITHER OF US.',
        bet: { k: BET.WIN, n: 1, win: { say: 'FINE. THE NUMBERS ARE RIGHT. I SENT HER SOME FLOWERS.', fx: xp(6) }, lose: { say: 'NO WIN! I RANG HER. SHE CHEERED. WE ARE GETTING ON VERY WELL.' } },
      },
      { t: 'THEY ARE ONLY NUMBERS', say: 'THAT IS WHAT PEOPLE WITH GOOD NUMBERS SAY.' },
    ],
  },
  {
    id: 406, from: RIVAL, mode: 'player', w: 7,
    when: f => next(f) && f.fw && f.derbies > 0 && f.cash >= 10,
    text: () => ['10K SAYS YOU DO NOT SCORE AGAINST US NEXT.', 'I TOLD OUR KEEPER. HE HAS STARTED DOING STAR JUMPS.'],
    replies: [
      {
        t: '10K SAYS I DO', say: 'LOVELY. I HAVE PUT MY HALF IN A SOCK.',
        bet: { k: BET.SCORE, n: 1, win: { say: 'YOU SCORED. HERE IS THE SOCK. KEEP THE SOCK. I CANNOT LOOK AT IT.', fx: cash(10) }, lose: { say: 'NO GOAL! THE KEEPER WANTS HALF. HE IS NOT GETTING HALF.', fx: cash(-10) } },
      },
      { t: 'I DO NOT BET WITH YOU', say: 'SENSIBLE. MY GRANDAD SAYS THE SAME, AND HE HAS KNOWN ME YEARS.' },
    ],
  },
  { // two defenders
    id: 407, from: RIVAL, mode: 'player', w: 8,
    when: f => next(f) && !f.fw && f.derbies > 0,
    text: () => ['TWO DEFENDERS WITH A RIVALRY. THEY WILL HAVE TO LOCK PEOPLE IN.', 'KEEP US OUT NEXT MATCH AND I WILL WASH YOUR SHIN PADS. BY HAND.'],
    replies: [
      {
        t: 'WARM UP THE WATER', say: 'YOU SEEM VERY SURE. WHEN WERE THEY LAST WASHED? BE HONEST.',
        bet: { k: BET.CLEAN, n: 1, win: { say: 'NOT ONE GOAL. SEND THE SHIN PADS. OH. OH, THEY ARE BAD.', fx: xp(8) }, lose: { say: 'NO CLEAN SHEET, NO CLEAN SHIN PADS. I HAVE NEVER BEEN SO RELIEVED.' } },
      },
      { t: 'I WASH MY OWN', say: 'THAT IS NOT WHAT I SMELT LAST TIME.' },
    ],
  },
  {
    id: 408, from: BOSS, mode: 'player', w: 5,
    when: f => next(f) && f.season <= 3,
    text: (a, w) => [w.rival + ' NEXT. DO NOT HAVE A PRIVATE MATCH WITH HIM.', 'THERE ARE EIGHT OTHER PEOPLE OUT THERE. I COUNTED THEM.'],
    replies: [
      { t: 'TEAM FIRST, GAFFER', say: 'GOOD. IF YOU NUTMEG HIM ON THE WAY PAST, I DID NOT SEE IT.', fx: xp(3) },
      { t: 'CAN I NUTMEG HIM ONCE?', say: 'ONCE. THEN PASS IT. THEN TELL ME WHAT HIS FACE DID.' },
    ],
  },
  {
    id: 409, from: PRESS, mode: 'player', w: 7,
    when: f => next(f) && f.fw && f.sGoals >= 4 && f.rvSGoals >= 4 && Math.abs(f.race) <= 2,
    args: f => [f.sGoals, f.rvSGoals],
    text: (a, w) => [a[0] + ' GOALS FOR YOU, ' + a[1] + ' FOR ' + w.rivalSur + ', AND NOW YOU MEET.', 'I HAVE CLEARED THE WHOLE BACK PAGE. WHAT DO I PUT ON IT?'],
    replies: [
      { t: 'ONLY THE RESULT MATTERS', say: 'THAT FILLS ONE LINE. I WILL MAKE THE PICTURE BIGGER.', fx: xp(2) },
      { t: 'MY NAME. BIG LETTERS', say: 'BOTH NAMES ARE IN. HIS IS UNDERNEATH. HE HAS RUNG TWICE.' },
    ],
  },

  // ---- after one ----------------------------------------------------------------------------------
  {
    id: 410, from: RIVAL, mode: 'player', w: 8,
    when: f => after(f) && f.res === -1 && f.rvGoals > 0,
    args: f => [f.rvGoals],
    text: a => [
      a[0] > 1 ? a[0] + ' OF THOSE WERE MINE, BY THE WAY. IN CASE YOU LOST COUNT.' : 'ONE OF THOSE WAS MINE, BY THE WAY. IN CASE YOU LOOKED AWAY.',
      'MY GRANDAD CHALKS OUR SCORE ON HIS SHED DOOR. HE NEEDS MORE CHALK.',
    ],
    replies: [
      { t: 'YOU EARNED IT. ENJOY IT', say: 'OH. THANK YOU. I HAD A WHOLE ARGUMENT READY.' },
      { t: 'TELL HIM TO RUB IT OUT', say: 'HE SAYS THE SHED IS A HISTORICAL RECORD. IT HAS A ROPE ROUND IT.', fx: xp(3) },
    ],
  },
  {
    id: 412, from: RIVAL, mode: 'player', w: 8,
    when: f => after(f) && f.res === 1 && f.goals > 0,
    args: f => [f.goals],
    text: a => [
      a[0] === 1 ? 'GOOD GOAL. THERE. I SAID IT.' : a[0] === 2 ? 'GOOD GOALS. BOTH OF THEM. THERE. I SAID IT.' : 'GOOD GOALS. ALL ' + a[0] + ' OF THEM. THERE. I SAID IT.',
      'I HAD THE BEST VIEW IN THE GROUND. SADLY.',
    ],
    replies: [
      { t: 'THAT MEANS A LOT', say: 'DO NOT MAKE IT STRANGE. I SAY IT TO THE BUS DRIVER AS WELL.', fx: xp(3) },
      { t: 'SAY IT AGAIN', say: 'I SEEM TO HAVE LOST MY VOICE. TRAGIC. IT WAS FINE A MINUTE AGO.' },
    ],
  },
  { // both of them scored
    id: 413, from: RIVAL, mode: 'player', w: 9,
    when: f => after(f) && f.fw && f.goals > 0 && f.rvGoals > 0 && f.round <= 12,
    args: f => [f.goals, f.rvGoals],
    text: a => ['YOU ' + a[0] + ', ME ' + a[1] + '. THE DEFENDERS SHOULD SEND US A BILL.', 'MY GRANDAD WAS THERE. HE WANTS A SIGNED PHOTO. OF YOU.'],
    replies: [
      { t: 'IT IS IN THE POST', say: 'HE IS WAITING BY THE DOOR. HE NEVER WAITS BY THE DOOR FOR ME.', then: { id: 440, in: 3 } },
      { t: 'GIVE HIM ONE OF YOU', say: 'I OFFERED. HE SAID HE KNOWS WHAT I LOOK LIKE.' },
    ],
  },
  {
    id: 414, from: RIVAL, mode: 'player', w: 6,
    when: f => after(f) && f.rating - f.rvRating >= 10 && f.rvRating >= 40,
    args: f => [f.rating, f.rvRating],
    text: a => ['THE PAPER GAVE YOU ' + rat(a[0]) + ' AND ME ' + rat(a[1]) + '. I WROTE IN TO COMPLAIN.', 'THEY LOOKED AT IT AGAIN. NOW I HAVE ' + rat(a[1] - 1) + '.'],
    replies: [
      { t: 'STOP WRITING TO THEM', say: 'TOO LATE. I HAVE POSTED ANOTHER ONE. I PUT IN A DIAGRAM.' },
      { t: 'YOU WERE BETTER THAN THAT', say: 'WAS I? WHICH BIT? TAKE YOUR TIME. I HAVE A PEN.', fx: xp(2) },
    ],
  },
  {
    id: 415, from: RIVAL, mode: 'player', w: 6,
    when: f => after(f) && f.rating > 0 && f.rvRating - f.rating >= 10,
    args: f => [f.rvRating, f.rating],
    text: a => [rat(a[0]) + ' FOR ME, ' + rat(a[1]) + ' FOR YOU. NOT THAT I LOOK AT RATINGS.', 'I HAD THEM READ OUT TO ME. TWICE. BY A MAN WITH A DEEP VOICE.'],
    replies: [
      { t: 'I HAD A BAD DAY', say: 'YOU DID. YOU STILL SCARED ME ONCE. I DROPPED MY ORANGE.', fx: xp(3) },
      { t: 'NOBODY READS RATINGS', say: 'I SAY THAT TOO, WHEN IT GOES THE OTHER WAY.' },
    ],
  },
  {
    id: 416, from: RIVAL, mode: 'player', w: 8,
    when: f => after(f) && f.res === 0,
    text: () => ['A DRAW. MY GRANDAD KEEPS OUR SCORE ON HIS SHED DOOR, YOU KNOW.', 'THERE IS NO COLUMN FOR DRAWS. HE HAS DONE A SMALL SAD FACE.'],
    replies: [
      { t: 'WE SHOULD HAVE WON IT', say: 'SO SHOULD WE. LET US BOTH TELL PEOPLE THAT. NOBODY WILL CHECK.' },
      { t: 'IT WAS A FAIR RESULT', say: 'IT WAS. I HATE THAT. GOODNIGHT.', fx: xp(2) },
    ],
  },
  { // whatever the score was
    id: 417, from: RIVAL, mode: 'player', once: false, w: 5,
    when: f => after(f),
    args: f => [f.season],
    text: a => (
      a[0] === 1 ? ['WELL PLAYED TODAY, DEAR. YOU LOOKED VERY SMART.', 'THAT WAS MY MUM TYPING. I HAVE GOT THE PHONE BACK NOW.']
        : a[0] === 2 ? ['I SHOOK YOUR HAND AFTER THE MATCH. I HAVE WASHED MINE SINCE.', 'GOOD GRIP, THOUGH. ANNOYING.']
          : a[0] === 3 ? ['THEY ASKED ME AFTER THE MATCH WHO MY HARDEST OPPONENT IS.', 'I SAID THE WIND. IT IS NOT THE WIND.']
            : a[0] === 4 ? ['GOOD MATCH. GET SOME REST NOW. YOU LOOKED TIRED.', 'I MEAN, DO NOT REST. STAY UP LATE. EAT CHEESE.']
              : ['I AM GOING TO MISS THAT. THE MATCH, I MEAN. THE PITCH.', 'THE GRASS, MAINLY.']
    ),
    replies: [
      { t: 'GOOD GAME', say: 'IT WAS. TELL NOBODY I SAID SO.' },
      { t: 'SAME AGAIN SOMETIME?', say: 'SAME AGAIN. BUT I GET THE SUN BEHIND ME.' },
    ],
  },
  {
    id: 418, from: MATE, mode: 'player', w: 5,
    when: f => after(f) && f.res === 1 && f.mate >= 0 && f.mate !== f.rival,
    args: f => [f.mate],
    text: (a, w) => [w.rivalSur + ' WAS SO CROSS HE GOT ON OUR BUS BY MISTAKE.', 'HE STAYED FOR TWO STOPS. HE ATE MY CRISPS.'],
    replies: [
      { t: 'IS HE ALL RIGHT?', say: 'HE ASKED THE SAME ABOUT YOU. THEN HE SAID HE HAD NOT ASKED.' },
      { t: 'HE OWES YOU FOR THOSE', say: 'HE PAID! 2K! FOR CRISPS! HALF IS YOURS FOR THE IDEA.', fx: cash(1) },
    ],
  },
  {
    id: 419, from: FANS, mode: 'player', w: 5,
    when: f => after(f) && f.res === 1 && f.goals > 0,
    text: (a, w) => ['WE SANG YOUR NAME AT ' + w.rivalSur + ' ALL MATCH. HE JOINED IN.', 'HE HAS A LOVELY VOICE. WE WERE NOT READY FOR THAT.'],
    replies: [
      { t: 'GET HIM IN THE CHOIR', say: 'HE SAID NO. HE DID TAKE A SONG SHEET.' },
      { t: 'SING LOUDER NEXT TIME', say: 'DEREK HAS BOUGHT A MEGAPHONE. DEREK MUST BE STOPPED.', fx: xp(2) },
    ],
  },

  // ---- the race -------------------------------------------------------------------------------------
  {
    id: 421, from: RIVAL, mode: 'player', w: 7,
    when: f => elsewhere(f) && f.fw && f.race <= -3 && f.sApps >= 3 && f.round <= 12,
    args: f => [f.rvSGoals, f.sGoals],
    text: a => [a[0] + ' GOALS TO YOUR ' + a[1] + '. I DO NOT COUNT. I HAVE A MAN WHO COUNTS.', 'GET THREE IN YOUR NEXT THREE. MAKE IT INTERESTING FOR HIM.'],
    replies: [
      {
        t: 'SHARPEN HIS PENCIL', say: 'GOOD. IT IS DULL OUT HERE IN FRONT. I BROUGHT A CHAIR.',
        bet: { k: BET.SCORE, n: 3, need: 3, win: { say: 'THREE. MY MAN WHO COUNTS HAS ASKED FOR A DAY OFF.', fx: xp(9) }, lose: { say: 'NOT THREE. TAKE YOUR TIME. THE CHAIR RECLINES.' } },
      },
      { t: 'GOALS ARE NOT EVERYTHING', say: 'SPOKEN LIKE SOMEBODY WITH FEWER GOALS.' },
    ],
  },
  {
    id: 422, from: RIVAL, mode: 'player', w: 7,
    when: f => elsewhere(f) && f.fw && f.race >= 3 && f.sApps >= 3,
    args: f => [f.sGoals, f.rvSGoals],
    text: a => ['YOU HAVE ' + a[0] + ' GOALS. I LOOKED IN THREE DIFFERENT PAPERS.', 'COULD YOU STOP FOR A WEEK? GO TO THE SEASIDE. I WILL PAY THE BUS.'],
    replies: [
      { t: 'SEND ME THE BUS FARE', say: 'DONE. 3K. ONE WAY. TAKE A COAT.', fx: cash(3) },
      { t: 'I AM ONLY WARMING UP', say: 'I WAS AFRAID OF THAT. I NEED TO GO AND KICK A SHED.', fx: xp(3) },
    ],
  },
  { // his hat-trick, somewhere else
    id: 423, from: RIVAL, mode: 'player', w: 9,
    when: f => elsewhere(f) && f.rvGoals >= 3,
    args: f => [f.rvGoals],
    text: a => [a[0] + ' GOALS TODAY. ME. I THOUGHT YOU SHOULD HEAR IT FROM A FRIEND.', 'NO FRIENDS WERE FREE, SO IT IS ME.'],
    replies: [
      { t: 'CONGRATULATIONS', say: 'THAT SOUNDED REAL. HOW DID YOU DO THAT? DO IT AGAIN.' },
      { t: 'SAVE SOME FOR LATER', say: 'THAT IS NOT HOW IT WORKS. IS IT? NOW I AM WORRIED.', fx: xp(3) },
    ],
  },
  { // two defenders: the ratings
    id: 425, from: RIVAL, mode: 'player', w: 7,
    when: f => apart(f) && f.match && !f.fw && f.raceRat >= 3 && f.round <= 12,
    text: () => ['MY GRANDAD ADDED UP OUR RATINGS. YOU ARE AHEAD. HE DID IT IN PEN.', 'NOW HE WANTS A SIGNED PHOTO. OF YOU. FOR HIS SHED.'],
    replies: [
      { t: 'IT IS IN THE POST', say: 'I WOULD LIKE IT NOTED THAT I GAVE YOU THE ADDRESS UNDER PROTEST.', then: { id: 440, in: 3 } },
      { t: 'CHECK HIS SUMS', say: 'I DID. TWICE. HE USED TO WORK IN A BANK.' },
    ],
  },
  {
    id: 426, from: RIVAL, mode: 'player', w: 7,
    when: f => apart(f) && f.match && !f.fw && f.raceRat <= -3 && f.round <= 12,
    text: () => ['MY AVERAGE RATING IS BETTER THAN YOURS. I DO NOT LIKE TO MENTION IT.', 'I HAVE MENTIONED IT TO NINE PEOPLE AND A POSTMAN.'],
    replies: [
      {
        t: 'WATCH MY NEXT THREE', say: 'GET 7.0 IN TWO OF THEM AND I WILL TELL THE POSTMAN MYSELF.',
        bet: { k: BET.RATING, n: 3, need: 2, win: { say: 'TWO OF THEM. THE POSTMAN TOOK IT BADLY. HE HAD BACKED ME.', fx: xp(8) }, lose: { say: 'NOT TWO. THE POSTMAN SAYS HE NEVER DOUBTED ME.' } },
      },
      { t: 'DEFENDING IS NOT MATHS', say: 'IT IS A BIT. THERE IS ONE BALL AND THEY MUST NOT HAVE IT.' },
    ],
  },
  { // neck and neck
    id: 427, from: AGENT, mode: 'player', w: 7,
    when: f => apart(f) && f.match && f.sApps >= 5 && f.round <= 12
      && (f.fw ? f.sGoals >= 5 && Math.abs(f.race) <= 2 : Math.abs(f.raceRat) <= 2),
    text: (a, w) => ['A SPORTS DRINK WANTS YOU AND ' + w.rivalSur + ' IN THE SAME ADVERT.', 'THEY SAY YOU ARE SWORN RIVALS. I SAID 12K EACH MAKES YOU PALS.'],
    replies: [
      { t: 'FINE. BOOK IT', say: 'FILMING IS TUESDAY. ONE BOTTLE, TWO STRAWS. TRUST ME.', fx: cash(12), then: { id: 441, in: 3 } },
      { t: 'NOT WITH HIM', say: 'HE SAID THAT TOO. SAME WORDS, SAME ORDER. IT IS QUITE SWEET.', fx: xp(3) },
    ],
  },

  // ---- the friendship nobody is allowed to mention ----------------------------------------------------
  {
    id: 428, from: RIVAL, mode: 'player', w: 5,
    when: f => elsewhere(f) && f.season >= 2 && f.season <= 4 && f.derbies >= 2,
    text: () => ['I HAVE CHANGED YOUR NAME IN MY PHONE. YOU ARE "NOT AGAIN" NOW.', 'IT MAKES ME JUMP EVERY TIME YOU TEXT.'],
    replies: [
      { t: 'WHAT WAS I BEFORE?', say: '"THE OTHER ONE". YOU HAVE GONE UP. DO NOT LET IT CHANGE YOU.' },
      { t: 'YOU ARE "WRONG NUMBER"', say: 'I AM TELLING EVERYONE THAT. IT IS THE BEST THING YOU HAVE DONE.' },
    ],
  },
  {
    id: 429, from: RIVAL, mode: 'player', w: 8,
    when: f => elsewhere(f) && f.fw && f.season >= 3 && f.dry >= 3,
    args: f => [f.dry],
    text: a => [a[0] + ' MATCHES AND NO GOAL FROM YOU. I AM NOT WORRIED. WHY WOULD I BE?', 'TRY HITTING IT EARLIER. THIS IS NOT ADVICE. IT IS A TRICK.'],
    replies: [
      { t: 'THANKS FOR THE TRICK', say: 'IF IT WORKS, I NEVER SENT THIS. IF IT DOES NOT, IT WAS A TRICK.', fx: xp(5) },
      { t: 'ARE YOU BEING NICE?', say: 'NO. MY THUMB SLIPPED. FOR TWO WHOLE MESSAGES.' },
    ],
  },
  {
    id: 430, from: MUM, mode: 'player', w: 5,
    when: f => after(f) && f.season >= 2,
    text: (a, w) => ['I MET ' + w.rivalSur + '\'S MUM IN THE TEA QUEUE. LOVELY WOMAN.', 'WE AGREED THAT YOU ARE BOTH TOO THIN. WE HAVE SWAPPED CAKES.'],
    replies: [
      { t: 'WHOSE SIDE ARE YOU ON?', say: 'YOURS, LOVE. BUT I HAVE TRIED HER LEMON SPONGE AND I AM ONLY HUMAN.' },
      { t: 'SAVE ME A SLICE', say: 'YOUR DAD FOUND IT. I CAN POST YOU THE PLATE.', fx: xp(2) },
    ],
  },

  // ---- he moves, and he joins -----------------------------------------------------------------------------
  {
    id: 431, from: RIVAL, mode: 'player', on: 'season', w: 9,
    when: f => apart(f) && f.rivalMoved,
    args: f => [f.rivalClub],
    text: (a, w) => ['I PLAY FOR ' + w.club(a[0]) + ' NOW. THEY GAVE ME A FREE PEN.', 'NOTHING CHANGES. I AM STILL COMING FOR YOU, BUT ON A DIFFERENT BUS.'],
    replies: [
      { t: 'GOOD LUCK THERE', say: 'YOU MEANT THAT. STOP IT. WE HAVE AN ARRANGEMENT.' },
      { t: 'DID THEY ASK ME FIRST?', say: 'THEY SAID NO, BUT THEY WENT RED. WHY DID THEY GO RED?', fx: xp(2) },
    ],
  },
  {
    id: 432, from: AGENT, mode: 'player', w: 9,
    when: f => apart(f) && f.rivalMoved,
    args: f => [f.rivalClub],
    text: (a, w) => [w.rivalSur + ' HAS SIGNED FOR ' + w.club(a[0]) + '. IT IS ALL OVER TOWN.', 'I RANG TO ASK WHAT THEY PAY HIM. THEY PUT ME ON HOLD. IT IS A FLUTE.'],
    replies: [
      { t: 'PUT THE PHONE DOWN', say: 'IN A MINUTE. THE FLUTE IS GETTING TO THE GOOD BIT.' },
      { t: 'SO WHAT DO THEY PAY HIM?', say: 'MORE THAN A BUS DRIVER. LESS THAN HE TELLS PEOPLE.' },
    ],
  },
  {
    id: 433, from: RIVAL, mode: 'player', big: true, w: 9,
    when: f => f.rivalOn && f.rivalMate && f.rivalJoined && f.round <= 15,
    args: f => [f.club],
    text: (a, w) => ['DO NOT PANIC. I HAVE SIGNED FOR ' + w.club(a[0]) + '. YES. YOURS.', 'MY PEG IS NEXT TO YOUR PEG. I HAVE ALREADY MOVED YOUR TOWEL.'],
    replies: [
      { t: 'WELCOME TO THE CLUB', say: 'THANK YOU. THIS IS VERY ODD. I KEEP WANTING TO TACKLE YOU.', fx: xp(4) },
      { t: 'PUT MY TOWEL BACK', say: 'IT IS BACK. I EVEN FOLDED IT. WHAT IS HAPPENING TO ME?' },
    ],
  },
  { // in the summer: a[1] is 1 when it was the pro who moved
    id: 434, from: RIVAL, mode: 'player', on: 'season', big: true, w: 9,
    when: f => f.rivalOn && f.rivalMate && f.rivalJoined,
    args: f => [f.club, f.moved ? 1 : 0],
    text: (a, w) => [
      a[1] === 1 ? 'YOU SIGNED FOR ' + w.club(a[0]) + '? THAT IS MY CLUB. I LIVE HERE.' : 'GUESS WHO SIGNED FOR ' + w.club(a[0]) + '. CLUE: BETTER HAIR.',
      'WE ARE TEAM-MATES. I HAVE PUT TAPE DOWN THE MIDDLE OF THE ROOM.',
    ],
    replies: [
      { t: 'WHICH HALF IS MINE?', say: 'THE HALF WITH THE DRAUGHT. I DREW YOU A LITTLE MAP.' },
      { t: 'JUST PASS ME THE BALL', say: 'I WILL. ONCE. AS A TEST. DO NOT MAKE ME PROUD.', fx: xp(4) },
    ],
  },
  { // team-mates, and both scored
    id: 435, from: RIVAL, mode: 'player', w: 9,
    when: f => mates(f) && f.goals > 0 && f.rvGoals > 0,
    text: () => ['YOU SCORED. I SCORED. WE HUGGED. WE NEED TO TALK ABOUT THE HUG.', 'I SAY IT NEVER HAPPENED. THE CLUB PHOTOGRAPHER SAYS IT DID.'],
    replies: [
      { t: 'I WANT IT FRAMED', say: 'IT IS UP IN THE CORRIDOR. WE LOOK SO HAPPY. IT IS AWFUL.', fx: xp(3) },
      { t: 'WHAT HUG?', say: 'EXACTLY. THANK YOU. IT WAS A GOOD ONE, THOUGH.' },
    ],
  },
  {
    id: 436, from: RIVAL, mode: 'player', w: 7,
    when: f => mates(f) && !f.rivalJoined,
    text: () => ['I STILL KEEP SCORE, YOU KNOW. IN TRAINING. WE ARE LEVEL.', 'ALL RIGHT, YOU ARE ONE UP. I HOPED YOU HAD LOST TRACK.'],
    replies: [
      { t: 'EXTRA SESSION AT NINE?', say: 'NINE. LOSER CARRIES THE CONES. I OWN CONE GLOVES NOW.', fx: xp(5) },
      { t: 'I HAD LOST TRACK', say: 'THEN WE ARE LEVEL. WRITE THAT DOWN. SIGN IT. THANK YOU.' },
    ],
  },
  {
    id: 437, from: BOSS, mode: 'player', w: 6,
    when: f => mates(f) && !f.rivalJoined,
    text: (a, w) => ['I PUT YOU IN A ROOM WITH ' + w.rivalSur + ' FOR THE AWAY TRIPS.', 'I WAS TOLD THERE WOULD BE SHOUTING. I HEARD GIGGLING. EXPLAIN.'],
    replies: [
      { t: 'IT WAS TACTICS, GAFFER', say: 'WITH A PILLOW FIGHT IN THE MIDDLE? I LIKE IT. LIGHTS OUT.', fx: xp(3) },
      { t: 'HE SNORES, YOU KNOW', say: 'HE SAYS YOU TALK IN YOUR SLEEP. MOSTLY ABOUT HIS HAIR.' },
    ],
  },

  // ---- the season's end, a new season, the last one ------------------------------------------------------------
  {
    id: 438, from: RIVAL, mode: 'player', on: 'review', w: 8,
    when: f => f.rivalOn && f.beatRival && !f.last,
    args: f => [f.sGoals, f.rvSGoals, f.fw ? 1 : 0],
    text: a => [
      a[2] === 1 ? 'FINAL COUNT: YOU ' + a[0] + ', ME ' + a[1] + '. I HAVE CHECKED IT WITH A LAWYER.' : 'YOUR AVERAGE BEAT MINE THIS SEASON. I CHECKED IT WITH A LAWYER.',
      'MY GRANDAD CHALKED IT ON HIS SHED. HE UNDERLINED YOU. TWICE.',
    ],
    replies: [
      { t: 'SAME AGAIN NEXT YEAR?', say: 'NO. DIFFERENT NEXT YEAR. THAT IS THE WHOLE POINT OF NEXT YEAR.' },
      { t: 'YOU PUSHED ME TO IT', say: 'I DID, DID I NOT? SO REALLY IT IS HALF MINE. THANK YOU.', fx: xp(4) },
    ],
  },
  {
    id: 439, from: RIVAL, mode: 'player', on: 'review', w: 8,
    when: f => f.rivalOn && f.rivalClub >= 0 && !f.beatRival && !f.last && (f.fw ? f.race < 0 : f.raceRat < 0),
    args: f => [f.rvSGoals, f.sGoals, f.fw ? 1 : 0],
    text: a => [
      a[2] === 1 ? 'ME ' + a[0] + ', YOU ' + a[1] + '. SEASON OVER. I AM BEING VERY GROWN UP ABOUT IT.' : 'I BEAT YOUR AVERAGE THIS SEASON. I AM BEING VERY GROWN UP ABOUT IT.',
      'I HAVE ONLY HAD ONE T-SHIRT PRINTED.',
    ],
    replies: [
      { t: 'WELL PLAYED', say: 'DO YOU WANT A T-SHIRT? I LIED. THERE ARE FORTY.' },
      { t: 'NEXT YEAR IS MINE', say: 'GOOD. SUMMER IS BORING. I WILL LEAVE THE GATE OPEN FOR YOU.', fx: xp(4) },
    ],
  },
  { // follow-up of 413 and 425: true wherever he plays by then
    id: 440, from: RIVAL, mode: 'player', follow: true,
    text: () => ['YOUR SIGNED PHOTO CAME. IT IS UP IN THE SHED, ABOVE THE SPADE.', 'MINE IS BEHIND THE DOOR. YOU CAN SEE IT IF YOU SHUT YOURSELF IN.'],
    replies: [
      { t: 'I WILL SEND HIM A SCARF', say: 'HE WEARS IT IN BED. HE SAYS IT IS "JUST A SCARF".', fx: [[FX.CASH, -2], [FX.XP, 4]] },
      { t: 'ASK HIM TO MOVE YOURS UP', say: 'I DID. HE SAID THE SPADE WAS THERE FIRST.' },
    ],
  },
  { // follow-up of 427
    id: 441, from: RIVAL, mode: 'player', follow: true,
    text: () => ['OUR ADVERT IS ON THE TELLY. I DID 31 TAKES. YOU DID ONE.', 'MY GRANDAD ASKED WHO THE GOOD-LOOKING ONE WAS. HE MEANT YOU.'],
    replies: [
      { t: 'YOU WERE VERY GOOD', say: 'THE SECOND STRAW WAS MY IDEA. PEOPLE DO NOT KNOW THAT.' },
      { t: 'THE STRAW WAS THE STAR', say: 'THE STRAW HAS AN AGENT NOW. IT IS YOUR AGENT.', fx: xp(3) },
    ],
  },
  {
    id: 442, from: PRESS, mode: 'player', on: 'review', w: 9,
    when: f => f.rivalOn && (f.rvBoot || f.rvBest) && !f.last,
    args: f => [f.rvBoot ? 1 : 0],
    text: (a, w) => [
      w.rival + (a[0] === 1 ? ' IS THE LEAGUE\'S TOP SCORER.' : ' IS THE PLAYER OF THE SEASON.'),
      'HE THANKED HIS GRANDAD, A SHED AND YOU. IN THAT ORDER. ANY REPLY?',
    ],
    replies: [
      { t: 'HE EARNED IT', say: 'PRINTED. HE HAS CUT IT OUT. HE SAYS IT IS FOR A FRIEND.', fx: xp(3) },
      { t: 'THIRD, BEHIND A SHED?', say: 'THAT IS OUR HEADLINE NOW. THE SHED HAS NOT STOPPED SMILING.' },
    ],
  },
  {
    id: 443, from: RIVAL, mode: 'player', on: 'season', once: false, w: 6,
    when: f => apart(f) && !f.rivalMoved,
    args: f => [f.season],
    text: a => (
      a[0] === 2 ? ['NEW SEASON. I RAN UP A HILL ALL SUMMER. THE SAME HILL.', 'IT IS LOWER NOW.']
        : a[0] === 3 ? ['NEW SEASON. I GAVE UP SUGAR SO THAT I COULD BEAT YOU.', 'I THINK ABOUT SUGAR ALL DAY. THIS HAD BETTER WORK.']
          : a[0] === 4 ? ['NEW SEASON. MY GRANDAD ASKS HOW YOUR SUMMER WAS.', 'NOT ME. HIM. HE IS HOLDING THE PHONE. HE IS NOT, BUT YOU KNOW.']
            : ['SEASON FIVE. THE LAST ONE. GRANDAD HAS PAINTED THE SHED DOOR.', 'HE SAYS THE FINAL SCORE SHOULD LOOK SMART.']
    ),
    replies: [
      { t: 'READY WHEN YOU ARE', say: 'I WAS READY IN JUNE. NOBODY ELSE WAS THERE.' },
      { t: 'THIS ONE IS MINE', say: 'SAY THAT TO MY FACE. IN A FEW WEEKS. WHEN WE ARE BOTH FREE.', fx: xp(3) },
    ],
  },
  { // the last season's run-in; the review has the farewells of Mum and the gaffer to share with
    id: 444, from: RIVAL, mode: 'player', w: 9,
    when: f => f.rivalOn && f.match && f.season === 5 && f.round >= 9 && f.round <= 15,
    text: (a, w) => ['YOUR NAME IN MY PHONE. I HAVE CHANGED IT, ONE LAST TIME.', 'IT JUST SAYS "' + w.first + '" NOW. IT FELT STRANGE. THEN IT DID NOT.'],
    replies: [
      { t: 'I CHANGED YOURS TOO', say: 'TO WHAT? NO, DO NOT TELL ME. IS IT NICE? IT IS NICE, IS IT NOT?' },
      { t: 'TOOK YOU LONG ENOUGH', say: 'I TYPE WITH ONE THUMB. THE OTHER ONE WAS NOT SURE ABOUT YOU.', fx: xp(3) },
    ],
  },
  {
    id: 445, from: RIVAL, mode: 'player', on: 'review', big: true, w: 9,
    when: f => f.rivalOn && f.last,
    text: () => ['THAT IS THAT, THEN. THE SHED DOOR IS FULL. BOTH SIDES.', 'GRANDAD SAYS WE ARE THE BEST THING HE EVER WATCHED. BOTH OF US.', 'I THINK SO TOO. DELETE THIS.'],
    replies: [
      { t: 'I WILL NEVER DELETE IT', say: 'THEN FRAME IT. AND THE CHIPS ARE ON ME. FOR LIFE. WITHIN REASON.' },
      { t: 'BEST RIVAL I EVER HAD', say: 'I AM THE ONLY ONE YOU EVER HAD. BUT YES. SAME. OBVIOUSLY SAME.' },
    ],
  },
];
