// Career story: a pro's messages from inside the club (docs/specs/career-story.md, "A message"):
// THE GAFFER, his TEAM-MATES and STAN THE KIT MAN. Ids 200..299. Data and pure text builders
// only: reads the facts it is given, never the career state.
//
//   200..219  milestones (big)      220..239  written from the match
//   240..259  life at the club      270..279  follow-ups (sent by a reply's `then`)
//
// Money is in $K, as on the career's screens, so the lads talk in "5K". A message that starts a
// bet or a follow-up asks for an early enough round, so that it settles in the same season.
import { SENDER, FX, BET } from './story_defs.js';

const { BOSS, MATE, KITMAN } = SENDER;
const xp = n => [[FX.XP, n]];
const cash = n => [[FX.CASH, n]];
const rat = v => Math.floor(v / 10) + '.' + (v % 10);           // 72 -> '7.2'
const score = (gf, ga) => gf + '-' + ga;

export const MSGS = [
  // Weights match the other pro file's on the same day, so which view he gets varies by career.
  // ---- milestones -----------------------------------------------------------------------------
  {
    id: 200, from: BOSS, mode: 'player', on: 'start', big: true, w: 8,
    when: f => f.on === 'start',
    args: f => [f.club],
    text: (a, w) => ['WELCOME TO ' + w.club(a[0]) + ', ' + w.first + '.', 'TRAINING IS AT NINE. THAT MEANS HALF EIGHT.', 'STAN HAS YOUR KIT. BE NICE TO STAN.'],
    replies: [
      { t: 'I WILL BE THERE AT EIGHT', say: 'THE GATE IS LOCKED AT EIGHT. GOOD ANSWER THOUGH.', fx: xp(3) },
      { t: 'WHAT IF I AM LATE?', say: 'THEN YOU MEET THE HILL BEHIND THE CAR PARK.' },
    ],
  },
  {
    id: 201, from: BOSS, mode: 'player', big: true, w: 7,
    when: f => f.debut && f.opp >= 0,
    args: f => [f.opp, f.rating],
    text: (a, w) => [
      'FIRST ONE DONE, ' + w.first + '. ' + w.club(a[0]) + ' KNOW YOUR NAME NOW.',
      a[1] >= 70 ? 'I GAVE YOU ' + rat(a[1]) + '. DO NOT FRAME IT.' : 'I GAVE YOU ' + rat(a[1]) + '. MY OWN DEBUT WAS WORSE. I FELL OVER THE BALL.',
    ],
    replies: [
      { t: 'WHAT DO I WORK ON?', say: 'LOOK UP BEFORE THE BALL COMES. THEN DO IT AGAIN.', fx: xp(4) },
      { t: 'MY LEGS ARE JELLY', say: 'THAT IS HOW YOU KNOW YOU PLAYED. SLEEP.' },
    ],
  },
  {
    id: 202, from: MATE, mode: 'player', big: true, w: 9,
    when: f => f.firstGoal && f.mate >= 0 && f.opp >= 0,
    args: f => [f.mate, f.opp],
    text: (a, w) => ['FIRST GOAL! AGAINST ' + w.club(a[1]) + '! GET IN!', 'I AM CLAIMING THE ASSIST. I SHOUTED "SHOOT".'],
    replies: [
      { t: 'EVERYONE SHOUTED SHOOT', say: 'YES, BUT I SHOUTED IT WITH VISION.' },
      { t: 'HAVE IT. DRINKS ON ME', say: 'NINE LEMONADES AND A PIE. YOU ARE A GENTLEMAN.', fx: [[FX.CASH, -2], [FX.XP, 5]] },
    ],
  },
  { // stays true for his first few goals, so it can come a match or two after the others' say
    id: 203, from: KITMAN, mode: 'player', big: true, w: 6,
    when: f => f.goals > 0 && f.cGoals <= 4,
    text: (a, w) => ['I KEPT THE BALL FROM YOUR FIRST EVER GOAL, ' + w.first + '.', 'THE CLUB WANTS IT BACK. OFFICIALLY IT IS IN A HEDGE.'],
    replies: [
      { t: 'STAN, YOU ARE A LEGEND', say: 'I AM A MAN WITH A BALL SHORT AND A FORM TO FILL IN.', fx: xp(3) },
      { t: 'I WILL PAY FOR THE BALL', say: 'THEN IT WAS NEVER IN A HEDGE. I WILL CLEAN IT UP.', fx: cash(-2) },
    ],
  },
  {
    id: 204, from: MATE, mode: 'player', big: true, w: 7,
    when: f => f.hat && f.mate >= 0 && f.opp >= 0,
    args: f => [f.mate, f.goals, f.opp],
    text: (a, w) => [a[1] + ' GOALS AGAINST ' + w.club(a[2]) + '. THE MATCH BALL IS YOURS.', 'WE ALL SIGNED IT. THE KEEPER SIGNED IT TWICE.', 'SOMEBODY DREW A MOUSTACHE. IT WAS ME.'],
    replies: [
      { t: 'IT GOES ON MY SHELF', say: 'LEAVE ROOM. YOU LOOK GREEDY.', fx: xp(5) },
      { t: 'YOU SPELT MY NAME WRONG', say: 'THERE ARE A LOT OF LETTERS ON A ROUND THING.' },
    ],
  },
  {
    id: 205, from: BOSS, mode: 'player', big: true, w: 6,
    when: f => f.inFinal && f.match,
    text: (a, w) => ['A CUP FINAL. I HAVE HAD THE SUIT CLEANED.', 'THE LAST FINAL I WENT TO, I WAS SELLING THE PIES.'],
    replies: [
      { t: 'WE WILL WIN IT FOR YOU', say: 'WIN IT FOR YOURSELVES. I JUST WANT TO WEAR THE SUIT.', fx: xp(4) },
      { t: 'WERE THEY GOOD PIES?', say: 'BEST PIES EVER SOLD AT A FINAL. NOW GO TO BED.' },
    ],
  },
  {
    id: 206, from: KITMAN, mode: 'player', big: true, w: 9,
    when: f => f.cupWon && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['THE CUP IS IN MY KIT ROOM, ' + w.first + '. I KEEP LOOKING AT IT.', 'I BEAT ' + w.club(a[0]) + ' TOO, IN A WAY. I WASHED THE SHIRTS.'],
    replies: [
      { t: 'YOU WON IT AS WELL, STAN', say: 'STOP IT, SON. I WILL RUST THE IRON.', fx: xp(5) },
      { t: 'IS IT FULL OF TEA?', say: 'IT HOLDS ELEVEN CUPS. I MEASURED.' },
    ],
  },
  {
    id: 207, from: BOSS, mode: 'player', big: true, w: 8,
    when: f => f.champions,
    args: f => [f.club],
    text: (a, w) => [w.club(a[0]) + ', CHAMPIONS. I HAVE SAID IT TO THE MIRROR TWICE.', 'IF ANYONE ASKS, THAT WAS HAY FEVER ON THE TOUCHLINE.'],
    replies: [
      { t: 'YOU WERE CRYING, GAFFER', say: 'HAY FEVER. ASK THE PHYSIO. HE HAD IT TOO.' },
      { t: 'SAME AGAIN NEXT YEAR?', say: 'LET ME SIT DOWN FIRST. THEN YES.', fx: xp(5) },
    ],
  },
  { // his new gaffer, at a big club
    id: 208, from: BOSS, mode: 'player', on: 'season', big: true, w: 7,
    when: f => f.moved && f.stars >= 4,
    args: f => [f.club],
    text: (a, w) => ['YOUR NEW GAFFER HERE. ' + w.club(a[0]) + ' IS A BIG CLUB, ' + w.first + '.', 'WE HAVE TWO KINDS OF PASTA. DO NOT LET IT CHANGE YOU.', 'YOUR MATE STAN TURNED UP WITH AN IRON. HE STARTS MONDAY.'],
    replies: [
      { t: 'I AM HERE TO WORK', say: 'GOOD. THE PASTA IS AT ONE. THE WORK IS AT NINE.', fx: xp(4) },
      { t: 'TWO KINDS OF PASTA?', say: 'TUBES AND BOWS. I SEE WE UNDERSTAND EACH OTHER.' },
    ],
  },
  { // his new gaffer, at a club with less money
    id: 209, from: BOSS, mode: 'player', on: 'season', big: true, w: 7,
    when: f => f.moved && f.stars <= 3 && f.from >= 0,
    args: f => [f.club, f.from],
    text: (a, w) => ['NEW GAFFER SPEAKING. FORGET ' + w.club(a[1]) + '. YOU ARE OURS NOW.', 'THE ROOF LEAKS OVER PEG SEVEN. YOU ARE PEG SEVEN.', 'STAN FOLLOWED YOU HERE. HE SAYS IT IS A COINCIDENCE.'],
    replies: [
      { t: 'I WILL BRING A BUCKET', say: 'I LIKE YOU ALREADY.', fx: xp(4) },
      { t: 'IS PEG EIGHT FREE?', say: 'PEG EIGHT IS WHERE WE KEEP THE BUCKET.' },
    ],
  },
  {
    id: 210, from: BOSS, mode: 'player', on: 'review', big: true, w: 7,
    when: f => f.met && !f.last,
    args: f => [f.season],
    text: (a, w) => ['SEASON ' + a[0] + ': TARGET MET. I PUT A TICK NEXT TO YOUR NAME.', 'I DO NOT DO MANY TICKS. THE PEN HAD DRIED UP.'],
    replies: [
      { t: 'SET ME A HARDER ONE', say: 'I WAS GOING TO ANYWAY. NOW IT IS YOUR FAULT.', fx: xp(4) },
      { t: 'CAN I KEEP THE PEN?', say: 'NO. GO ON HOLIDAY.' },
    ],
  },
  {
    id: 211, from: BOSS, mode: 'player', on: 'review', big: true, w: 7,
    when: f => !f.met && !f.last,
    text: (a, w) => ['YOU MISSED YOUR TARGET, ' + w.first + '. YOU KNOW IT AND I KNOW IT.', 'I MISSED EVERY TARGET I EVER HAD. I STILL TURNED UP.'],
    replies: [
      { t: 'I WILL TRAIN ALL SUMMER', say: 'TRAIN HALF OF IT. LIE DOWN FOR THE REST.', fx: xp(5) },
      { t: 'SORRY, GAFFER', say: 'DO NOT BE SORRY. BE EARLY.' },
    ],
  },
  { // the last word of the career
    id: 212, from: BOSS, mode: 'player', on: 'review', big: true, w: 9,
    when: f => f.last,
    args: f => [f.cApps],
    text: (a, w) => ['FIVE SEASONS, ' + w.first + '. ' + (a[0] > 0 ? a[0] + ' MATCHES. ' : '') + 'NOT ONE OF THEM DULL.', 'I NEVER SAID WELL DONE. I WAS SAVING IT.', 'WELL DONE.'],
    replies: [
      { t: 'THANK YOU, GAFFER', say: 'GET OUT OF MY OFFICE BEFORE THE HAY FEVER STARTS.' },
      { t: 'SAY IT AGAIN', say: 'ONE EVERY FIVE SEASONS. THOSE ARE THE RULES.' },
    ],
  },

  // ---- written from the match: the gaffer -------------------------------------------------------
  {
    id: 220, from: BOSS, mode: 'player', w: 5,
    when: f => f.hammered && f.opp >= 0,
    args: f => [f.opp, f.gf, f.ga],
    text: (a, w) => [score(a[1], a[2]) + ' TO ' + w.club(a[0]) + '. I HAVE HAD BETTER DAYS AT THE DENTIST.', 'NO SHOUTING. I LOST MY VOICE AT THE THIRD.'],
    replies: [
      { t: 'I WILL RUN THE HILL', say: 'TAKE THE OTHERS WITH YOU. TAKE ME AS WELL.', fx: xp(5) },
      { t: 'THE WIND WAS AWFUL', say: 'IT BLEW FOR US IN THE SECOND HALF.' },
    ],
  },
  {
    id: 221, from: BOSS, mode: 'player', w: 6,
    when: f => f.upset && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['NOBODY THOUGHT WE WOULD BEAT ' + w.club(a[0]) + '.', 'I DID NOT EITHER. I HAD THE SAD SPEECH READY AND EVERYTHING.'],
    replies: [
      { t: 'READ US THE SAD SPEECH', say: '"LADS. THEY WERE JUST BETTER." I WILL KEEP IT FOR LATER.' },
      { t: 'WHO IS NEXT?', say: 'THAT IS THE STUFF. FILM AT TEN. BRING A PENCIL.', fx: xp(4) },
    ],
  },
  {
    id: 222, from: BOSS, mode: 'player', w: 5,
    when: f => f.match && f.fw && f.dry >= 3 && f.round <= 12,
    args: f => [f.dry],
    text: (a, w) => [a[0] + ' MATCHES WITHOUT A GOAL. STOP COUNTING. THAT IS MY JOB.', 'EXTRA FINISHING, SEVEN IN THE MORNING. ME, YOU, TWENTY BALLS.'],
    replies: [
      { t: 'SEVEN IT IS', say: 'BRING GLOVES. YOU ARE FETCHING THE ONES THAT MISS.', fx: xp(4), then: { id: 270, in: 3 } },
      { t: 'THEY WILL COME, GAFFER', say: 'SO WILL MY PENSION. FINE. HAVE A LIE-IN.' },
    ],
  },
  {
    id: 223, from: BOSS, mode: 'player', w: 5,
    when: f => f.match && f.fw && f.hot >= 3 && f.round <= 13,
    args: f => [f.hot],
    text: (a, w) => ['SCORED IN ' + a[0] + ' RUNNING. YOUR HEAD STILL FITS THROUGH THE DOOR?', 'THREE MORE GOALS IN THE NEXT TWO AND I WILL SAY SOMETHING NICE.'],
    replies: [
      {
        t: 'GET THE WORDS READY', say: 'I WILL START ON THEM TONIGHT. IT MAY TAKE ME A WHILE.',
        bet: { k: BET.SCORE, n: 2, need: 3, win: { say: 'YOU ARE... QUITE GOOD. THERE. NEVER ASK ME AGAIN.', fx: xp(8) }, lose: { say: 'SHAME. I HAD GOT AS FAR AS "YOU ARE".' } },
      },
      { t: 'I JUST TAP THEM IN', say: 'KEEP SAYING THAT. IT IS THE RIGHT ANSWER.', fx: xp(2) },
    ],
  },
  {
    id: 224, from: BOSS, mode: 'player', w: 5,
    when: f => f.match && !f.fw && f.cleanSheet && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => [w.club(a[0]) + ' DID NOT GET ONE PAST YOU. I ATE A WHOLE PIE IN PEACE.', 'DEFENDERS LIKE YOU ADD YEARS TO A MANAGER.'],
    replies: [
      { t: 'SHOW ME THE FILM AGAIN', say: 'A LAD WHO LIKES DEFENDING. I COULD WEEP.', fx: xp(4) },
      { t: 'CAN I PLAY UP FRONT?', say: 'YOU CAN LOOK AT IT FROM WHERE YOU ARE.' },
    ],
  },
  {
    id: 225, from: BOSS, mode: 'player', w: 5,
    when: f => f.match && f.target === 0 && f.round >= 7 && f.round <= 10,
    text: (a, w) => ['I LOOKED AT YOUR SEASON TARGET. THEN I LOOKED FOR MY GLASSES.', 'GIVE ME A 7.0 OR BETTER IN THREE OF THE NEXT FIVE.'],
    replies: [
      {
        t: 'THREE IN FIVE. DONE', say: 'IT IS ON THE WHITEBOARD NOW. IN THE GOOD PEN.',
        bet: { k: BET.RATING, n: 5, need: 3, win: { say: 'THREE SEVENS. I HAVE DRAWN A SMALL STAR BY YOUR NAME.', fx: xp(9) }, lose: { say: 'NOT THIS TIME. I HAVE LEFT IT ON THE BOARD, MIND.' } },
      },
      { t: 'HELP ME OUT, GAFFER', say: 'TUESDAY, MY OFFICE. BRING BISCUITS AND LISTEN.', fx: xp(4) },
    ],
  },
  {
    id: 226, from: BOSS, mode: 'player', w: 4,
    when: f => f.match && f.unspent >= 2,
    args: f => [f.unspent],
    text: (a, w) => ['YOU HAVE ' + a[0] + ' SKILL POINTS SITTING THERE DOING NOTHING.', 'I HAVE A WINGER LIKE THAT. SEE ME AT TRAINING.'],
    replies: [
      { t: 'I WAS SAVING THEM', say: 'FOR WHAT, A RAINY DAY? LOOK OUT OF THE WINDOW.' },
      { t: 'ON MY WAY, GAFFER', say: 'PACE, SHOOTING, PASSING, DEFENDING. PICK ONE AND SWEAT.' },
    ],
  },
  {
    id: 227, from: BOSS, mode: 'player', w: 3,
    when: f => f.match && f.played > 0 && f.team,
    text: (a, w) => ['YOU RAN THE WHOLE SIDE OUT THERE. POINTING. SHOUTING.', 'AT ONE POINT YOU TOLD ME TO SIT DOWN.'],
    replies: [
      { t: 'YOU WERE IN THE WAY', say: 'I WAS IN THE DUGOUT, LAD. IT IS MY DUGOUT.' },
      { t: 'SORRY. GOT CARRIED AWAY', say: 'DO NOT BE. I SAT DOWN, DID I NOT?', fx: xp(3) },
    ],
  },
  {
    id: 228, from: BOSS, mode: 'player', w: 3,
    when: f => f.match && f.played > 0 && !f.team && f.goals === 0 && f.assists === 0,
    text: (a, w) => ['I WATCHED ONLY YOU TODAY. NOT THE BALL. JUST YOU.', 'YOU CALLED FOR IT FORTY TIMES. THE CAR PARK HEARD YOU.'],
    replies: [
      { t: 'I WAS FREE EVERY TIME', say: 'YOU WERE. SO I HAVE HAD A WORD WITH THE OTHERS.' },
      { t: 'I WILL MOVE MORE', say: 'LESS MOUTH, MORE LEGS. YOU HAVE GOT IT.', fx: xp(3) },
    ],
  },
  {
    id: 229, from: BOSS, mode: 'player', w: 5,
    when: f => f.match && f.lossRun >= 3 && f.round <= 13,
    args: f => [f.lossRun],
    text: (a, w) => [a[0] + ' DEFEATS ON THE BOUNCE. MY WIFE HAS HIDDEN THE LEAGUE TABLE.', 'I NEED A WIN IN THE NEXT TWO. I WILL TAKE AN UGLY ONE.'],
    replies: [
      {
        t: 'YOU WILL GET ONE', say: 'I HAVE TOLD MY WIFE. NOW IT IS SERIOUS.',
        bet: { k: BET.WIN, n: 2, win: { say: 'A WIN! SHE HAS PUT THE TABLE BACK ON THE FRIDGE.', fx: xp(6) }, lose: { say: 'NO WIN. THE TABLE IS IN THE SHED NOW. SO AM I.' } },
      },
      { t: 'HOW UGLY, GAFFER?', say: 'OFF SOMEBODY\'S BACKSIDE, IN THE FOG. I AM NOT PROUD.' },
    ],
  },

  // ---- written from the match: the lads -----------------------------------------------------------
  {
    id: 230, from: MATE, mode: 'player', w: 3,
    when: f => f.season >= 2 && f.mate >= 0 && f.mateGoals > 0 && f.opp >= 0,
    args: f => [f.mate, f.mateGoals, f.opp],
    text: (a, w) => [
      a[1] > 1 ? a[1] + ' GOALS AGAINST ' + w.club(a[2]) + '. ME. I SCORED THEM.' : 'DID YOU SEE MY GOAL AGAINST ' + w.club(a[2]) + '?',
      a[1] > 1 ? 'I HAVE WATCHED THEM BACK 31 TIMES. THEY KEEP GOING IN.' : 'I HAVE WATCHED IT BACK 31 TIMES. IT KEEPS GOING IN.',
    ],
    replies: [
      { t: 'WHAT A FINISH', say: 'SAY IT AGAIN BUT SLOWER. I AM RECORDING.' },
      { t: 'IT WENT IN OFF YOUR KNEE', say: 'A TRAINED KNEE. A PROFESSIONAL KNEE.' },
    ],
  },
  { // every goal was his or this mate's, so the assist was for this mate
    id: 231, from: MATE, mode: 'player', w: 6,
    when: f => f.mate >= 0 && f.assists > 0 && f.mateGoals > 0 && f.gf === f.goals + f.mateGoals && f.round <= 12,
    args: f => [f.mate],
    text: (a, w) => ['THAT PASS WAS ON A PLATE. I ONLY HAD TO BRING THE FORK.', 'TWO MORE ASSISTS IN YOUR NEXT THREE AND I BUY YOU DINNER.'],
    replies: [
      {
        t: 'BOOK A TABLE', say: 'SOMEWHERE NICE. WITH CHAIRS.',
        bet: { k: BET.ASSIST, n: 3, need: 2, win: { say: 'TWO ASSISTS. HERE IS THE DINNER MONEY. HAVE A STARTER.', fx: cash(12) }, lose: { say: 'NO DINNER. I HAD A SANDWICH AND THOUGHT OF YOU.' } },
      },
      { t: 'JUST KEEP RUNNING', say: 'IT IS ALL I KNOW HOW TO DO.', fx: xp(2) },
    ],
  },
  {
    id: 232, from: MATE, mode: 'player', w: 6,
    when: f => f.pens && f.mate >= 0 && f.opp >= 0,
    args: f => [f.mate, f.opp, f.res + 1],
    text: (a, w) => [
      a[2] === 2 ? 'PENALTIES! WE BEAT ' + w.club(a[1]) + ' ON PENALTIES!' : 'PENALTIES. WHY IS IT ALWAYS PENALTIES. WELL DONE ' + w.club(a[1]) + '.',
      'I WATCHED IT FROM INSIDE MY OWN SHIRT.',
    ],
    replies: [
      { t: 'LET US PRACTISE THEM', say: 'FINE. YOU SHOOT, I WILL HIDE. LIKE THE REAL THING.', fx: xp(4) },
      { t: 'I COULD NOT LOOK EITHER', say: 'THEN WHO WAS LOOKING? WAS ANYONE LOOKING?' },
    ],
  },
  {
    id: 233, from: MATE, mode: 'player', w: 5,
    when: f => f.match && f.fw && f.goals === 0 && f.mate >= 0 && f.cash >= 5 && f.round <= 13,
    args: f => [f.mate],
    text: (a, w) => ['NO GOAL TODAY, ' + w.first + '? I SENSE A BUSINESS OPPORTUNITY.', '5K SAYS YOU DO NOT SCORE IN THE NEXT TWO.'],
    replies: [
      {
        t: 'YOU ARE ON', say: 'LOVELY. I HAVE ALREADY SPENT IT.',
        bet: { k: BET.SCORE, n: 2, win: { say: 'YOU SCORED. I AM PAYING YOU IN COINS. SMALL ONES.', fx: cash(5) }, lose: { say: 'NO GOAL! THANK YOU FOR MY NEW TOASTER.', fx: cash(-5) } },
      },
      { t: 'KEEP YOUR MONEY', say: 'I DO NOT HAVE IT. I WAS RELYING ON YOU.' },
    ],
  },
  {
    id: 234, from: MATE, mode: 'player', w: 5,
    when: f => f.match && f.cleanSheet && f.keeper >= 0 && f.cash >= 6 && f.round <= 12,
    args: f => [f.keeper],
    text: (a, w) => ['YOUR KEEPER HERE. CLEAN SHEET. MY GLOVES SMELL OF VICTORY.', 'STAN SAYS I WILL NOT KEEP ANOTHER IN THREE. PUT 6K ON ME?'],
    replies: [
      {
        t: '6K ON THE BIG GLOVES', say: 'YOU WILL NOT REGRET IT. YOU MIGHT. YOU WILL NOT.',
        bet: { k: BET.CLEAN, n: 3, win: { say: 'CLEAN SHEET! STAN PAID UP. HE COUNTED IT OUT VERY SLOWLY.', fx: cash(9) }, lose: { say: 'SO CLOSE. WELL, NO. STAN SAYS THANK YOU FOR THE 6K.', fx: cash(-6) } },
      },
      { t: 'I WILL JUST DEFEND', say: 'EVEN BETTER. STAND IN FRONT OF THINGS.', fx: xp(3) },
    ],
  },
  {
    id: 235, from: MATE, mode: 'player', w: 5,
    when: f => f.match && f.ga >= 4 && f.keeper >= 0,
    args: f => [f.keeper, f.ga],
    text: (a, w) => ['KEEPER HERE. ' + a[1] + ' GOALS. MY BACK HURTS FROM PICKING THEM OUT.', 'THE NET AND I ARE ON FIRST-NAME TERMS.'],
    replies: [
      { t: 'I SHOULD HAVE HELPED', say: 'COME BACK PAST HALFWAY SOMETIME. THE GRASS IS NICE HERE.', fx: xp(3) },
      { t: 'YOU MADE SOME SAVES', say: 'NAME ONE. NO, REALLY, I WOULD LIKE TO HEAR IT.' },
    ],
  },

  // ---- written from the match: Stan ----------------------------------------------------------------
  {
    id: 236, from: KITMAN, mode: 'player', w: 4,
    when: f => f.match && f.cash >= 25 && f.cApps >= 5 && f.round <= 12,
    text: (a, w) => ['YOUR BOOTS, ' + w.first + '. THERE IS MORE TAPE THAN BOOT.', 'I CAN GET YOU A PROPER PAIR. 20K, MADE TO MEASURE.'],
    replies: [
      { t: 'GET THE GOOD ONES', say: 'ORDERED. YOU WILL FEEL THE GRASS. SAY HELLO TO IT.', fx: [[FX.CASH, -20], [FX.XP, 7]] },
      { t: 'THE TAPE IS LUCKY', say: 'THE TAPE IS TIRED, SON. SO AM I.', then: { id: 272, in: 3 } },
    ],
  },
  {
    id: 237, from: KITMAN, mode: 'player', w: 5,
    when: f => f.match && f.winRun >= 3 && f.round <= 12,
    args: f => [f.winRun],
    text: (a, w) => [a[0] + ' WINS IN A ROW AND YOU WANT THAT SHIRT LEFT UNWASHED.', 'IT IS LUCKY, YOU SAID. IT IS ALSO STARTING TO HUM.'],
    replies: [
      { t: 'DO NOT WASH IT, STAN', say: 'THEN IT HANGS OUTSIDE. THE PIGEONS HAVE COMPLAINED.', then: { id: 273, in: 3 } },
      { t: 'GO ON, WASH IT', say: 'THANK YOU. TWICE, I THINK. WITH TONGS.' },
    ],
  },
  {
    id: 238, from: KITMAN, mode: 'player', w: 2,
    when: f => f.match && !f.home && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['I HAVE HALF OF ' + w.club(a[0]) + '\'S PITCH IN MY WASHING MACHINE.', 'THERE IS A WORM. I HAVE CALLED HIM GERALD.'],
    replies: [
      { t: 'I WILL SCRUB MY OWN', say: 'FORTY YEARS AND NOBODY EVER OFFERED. SIT DOWN, STAN.', fx: xp(3) },
      { t: 'HOW IS GERALD?', say: 'IN A FLOWERPOT. HE HAS HAD A LONG DAY.' },
    ],
  },
  {
    id: 239, from: KITMAN, mode: 'player', w: 2,
    when: f => f.match && !f.home && f.cash >= 3 && f.season >= 3,
    text: (a, w) => ['SHIN PADS LEFT ON THE BUS AGAIN. YOURS. I KNOW THE SMELL.', 'THE BUS IS NOW TAKING PENSIONERS TO THE SEASIDE.'],
    replies: [
      { t: 'SEND A TAXI FOR THEM', say: 'THEY ARE IN THE BACK SEAT WITH THE BELT ON.', fx: cash(-3) },
      { t: 'I WILL USE MAGAZINES', say: 'TAKE MINE. "KETTLE MONTHLY". IT IS A THICK ONE.' },
    ],
  },
  {
    id: 240, from: KITMAN, mode: 'player', w: 5,
    when: f => f.match && f.thrash && f.opp >= 0 && f.round <= 12,
    args: f => [f.opp, f.gf, f.ga],
    text: (a, w) => [score(a[1], a[2]) + ' AGAINST ' + w.club(a[0]) + '. THE TEA LADY FELL OFF HER STOOL.', 'SHE HAS 8K THAT SAYS WE CANNOT SCORE NINE IN THE NEXT THREE.'],
    replies: [
      {
        t: 'TELL HER WE CAN', say: 'I WILL TELL HER FROM THE DOORWAY. SHE THROWS SCONES.',
        bet: { k: BET.GOALS, n: 3, need: 9, win: { say: 'NINE! SHE PAID UP. THE TEA WILL BE COLD FOR A MONTH.', fx: cash(8) }, lose: { say: 'NOT NINE. SHE IS WHISTLING. I HAVE NEVER HEARD HER WHISTLE.' } },
      },
      { t: 'NEVER BET WITH THE TEA', say: 'WISE HEAD, YOUNG SHOULDERS. HAVE A SCONE.' },
    ],
  },

  // ---- life at the club -----------------------------------------------------------------------------
  { // the first weeks of the career
    id: 241, from: MATE, mode: 'player', w: 2,
    when: f => f.match && f.season === 1 && f.round >= 1 && f.round <= 7 && f.mate >= 0 && f.cash >= 3,
    args: f => [f.mate],
    text: (a, w) => ['NEW LADS SING. ON A CHAIR. TONIGHT. IT IS THE LAW.', 'THE LAST ONE DID A SEA SHANTY AND CRIED. NO PRESSURE.'],
    replies: [
      { t: 'I KNOW ONE ABOUT A GOAT', say: 'ALL NINE VERSES. WE WERE ON OUR FEET. THE CHAIR DIED.', fx: xp(4) },
      { t: 'CAN I PAY A FINE?', say: '3K, AND WE HUMMED AT YOU ANYWAY.', fx: cash(-3) },
    ],
  },
  {
    id: 242, from: MATE, mode: 'player', w: 2,
    when: f => f.match && f.season <= 2 && f.round >= 3 && f.round <= 12 && f.mate >= 0 && f.cash >= 6,
    args: f => [f.mate],
    text: (a, w) => ['FINES LIST. LATE: 2K. PHONE IN TEAM TALK: 3K.', w.sur + ', FLIP-FLOPS IN THE SHOWER WITH SOCKS ON: 2K.'],
    replies: [
      { t: 'FAIR. HERE IS 2K', say: 'NO FUN AT ALL. I HAD A SPEECH.', fx: cash(-2) },
      { t: 'I WANT A HEARING', say: 'GRANTED. THE JUDGE IS THE KEEPER. HE HAS A WIG.', then: { id: 274, in: 2 } },
    ],
  },
  {
    id: 243, from: MATE, mode: 'player', w: 2,
    when: f => f.match && f.season >= 2 && f.season <= 3 && f.round <= 12 && f.mate >= 0,
    args: f => [f.mate],
    text: (a, w) => ['QUIZ NIGHT THURSDAY. FIVE A SIDE. WE ARE "THE OFFSIDE BRAINS".', 'WE NEED SOMEBODY WHO KNOWS CAPITALS.'],
    replies: [
      { t: 'I ONLY TYPE IN CAPITALS', say: 'PERFECT. EIGHT O\'CLOCK. BRING A PEN AND A FACT.', then: { id: 275, in: 2 } },
      { t: 'EARLY NIGHT FOR ME', say: 'YOU ARE 100 YEARS OLD. SLEEP WELL, GRANDAD.', fx: xp(3) },
    ],
  },
  {
    id: 244, from: MATE, mode: 'player', w: 2,
    when: f => f.match && f.season >= 2 && f.round <= 12 && f.mate >= 0,
    args: f => [f.mate],
    text: (a, w) => ['MY CAR HAS DIED. IT MADE A NOISE LIKE A SAD TROMBONE.', 'ANY CHANCE OF A LIFT TO TRAINING? I WILL BE QUIET.'],
    replies: [
      { t: 'BE OUTSIDE AT EIGHT', say: 'YOU ARE A SAINT. I GET CARSICK, BY THE WAY.', then: { id: 271, in: 3 } },
      { t: 'IT IS A NICE WALK', say: 'IT IS SIX MILES. THERE IS A GOOSE.' },
    ],
  },
  {
    id: 245, from: MATE, mode: 'player', w: 2,
    when: f => f.match && f.season >= 3 && f.keeper >= 0,
    args: f => [f.keeper],
    text: (a, w) => ['I HAVE HAD A HAIRCUT. BE HONEST WITH YOUR KEEPER.', 'THE GAFFER LOOKED AT IT AND SAID A SHORT PRAYER.'],
    replies: [
      { t: 'IT SUITS YOU', say: 'YOU ARE A TERRIBLE LIAR AND A GOOD FRIEND.' },
      { t: 'DID YOU LOSE A BET?', say: 'NO. I PAID MY SISTER. SHE NORMALLY DOES DOGS.' },
    ],
  },
  {
    id: 246, from: KITMAN, mode: 'player', w: 2,
    when: f => f.match && f.season >= 2 && f.season <= 4 && f.round >= 2 && f.round <= 12 && f.cash >= 3,
    text: (a, w) => ['KIT ROOM RAFFLE, 3K A TICKET. IT IS FOR A NEW TUMBLE DRYER.', 'FIRST PRIZE IS A CHEESE. SECOND PRIZE IS THE OLD TUMBLE DRYER.'],
    replies: [
      { t: 'ONE TICKET, STAN', say: 'NUMBER 44. IT IS A GOOD NUMBER. SMELLS OF CHEESE.', fx: cash(-3), then: { id: 276, in: 3 } },
      { t: 'IS IT LAST YEAR\'S CHEESE?', say: 'IT HAS MATURED. SO SHOULD YOU.' },
    ],
  },
  {
    id: 247, from: MATE, mode: 'player', w: 2,
    when: f => f.match && f.season >= 4 && f.round >= 5 && f.mate >= 0,
    args: f => [f.mate],
    text: (a, w) => ['MY NAN HAS KNITTED THE WHOLE TEAM BOBBLE HATS.', 'YOURS HAS EAR FLAPS. SHE SAYS YOU LOOK COLD ON THE TELLY.'],
    replies: [
      { t: 'I WILL WEAR IT WITH PRIDE', say: 'SHE CHEERED. SHE IS STARTING ON THE TROUSERS.' },
      { t: 'EVERYONE GOT EAR FLAPS?', say: 'NO. JUST YOU. SHE WAS VERY CLEAR.' },
    ],
  },
  {
    id: 248, from: BOSS, mode: 'player', w: 2,
    when: f => f.match && f.season >= 4 && f.age >= 18,
    text: (a, w) => ['THE BUS DRIVER HAS RETIRED. HE SAID IT WAS THE SINGING.', 'WHO DO WE KNOW THAT CAN DRIVE A BUS?'],
    replies: [
      { t: 'I CAN DRIVE IT', say: 'I HAVE SEEN YOU PARK. YOU ARE IN CHARGE OF SANDWICHES.' },
      { t: 'WHAT ABOUT STAN?', say: 'STAN BRAKES FOR LEAVES. WE WOULD ARRIVE IN SPRING.' },
    ],
  },
  {
    id: 249, from: KITMAN, mode: 'player', w: 2,
    when: f => f.match && f.season === 5 && f.round >= 3,
    args: f => [f.season],
    text: (a, w) => ['SEASON ' + a[0] + ' STOCKTAKE. 41 SHIRTS, 16 ODD SOCKS, ONE CANOE.', 'I DO NOT WANT TO TALK ABOUT THE CANOE.'],
    replies: [
      { t: 'WHOSE CANOE IS IT?', say: 'THE GAFFER\'S. HE HAD A PLAN FOR WET PITCHES.' },
      { t: 'I HAVE SOME SOCKS HERE', say: 'ELEVEN! IN YOUR BAG! I ACCUSED A GOOD DOG OVER THOSE.', fx: xp(2) },
    ],
  },
  { // he was the new kid once
    id: 250, from: BOSS, mode: 'player', w: 4,
    when: f => f.match && f.season >= 4 && f.round >= 1 && f.round <= 11,
    text: (a, w) => ['NEW LAD STARTED TODAY. SEVENTEEN. BAG BIGGER THAN HE IS.', 'HE ASKED WHICH PEG WAS YOURS. REMIND YOU OF ANYONE?'],
    replies: [
      { t: 'I WILL LOOK AFTER HIM', say: 'I HOPED YOU WOULD SAY THAT. HE IS OUTSIDE YOUR DOOR.', fx: xp(4), then: { id: 277, in: 4 } },
      { t: 'AM I THE OLD ONE NOW?', say: 'YOU GROANED WHEN YOU SAT DOWN YESTERDAY. SO, YES.' },
    ],
  },
  {
    id: 251, from: MATE, mode: 'player', w: 3,
    when: f => f.match && f.season === 5 && f.mate >= 0,
    args: f => [f.mate],
    text: (a, w) => ['THEY HAVE PAINTED YOU ON THE SIDE OF THE CHIP SHOP.', 'IT IS TWELVE FEET TALL AND IT LOOKS EXACTLY LIKE ME.'],
    replies: [
      { t: 'IS IT A GOOD LIKENESS?', say: 'OF ME? STUNNING. PEOPLE KEEP GIVING ME CHIPS.' },
      { t: 'I WILL SIGN IT', say: 'TOO LATE. I ALREADY DID.' },
    ],
  },

  {
    id: 252, from: KITMAN, mode: 'player', w: 3,
    when: f => f.match && f.season === 5,
    text: (a, w) => ['FOUND YOUR FIRST TRAINING TOP, ' + w.first + '. FROM WHEN YOU WERE 17.', 'IT STILL SAYS "NEW LAD" ON THE LABEL. I NEVER CHANGED IT.'],
    replies: [
      { t: 'KEEP IT, STAN', say: 'I WAS GOING TO. IT IS NEXT TO THE GOOD IRON.', fx: xp(3) },
      { t: 'DOES IT STILL FIT?', say: 'ONE ARM DOES. WE ARE VERY PROUD OF THE ARM.' },
    ],
  },

  // ---- once a season ---------------------------------------------------------------------------------
  {
    id: 255, from: BOSS, mode: 'player', on: 'season', once: false, w: 5,
    when: f => !f.moved && f.season >= 2,
    args: f => [f.season],
    text: (a, w) => (
      a[0] === 2 ? ['PRE-SEASON MONDAY, ' + w.first + '. SECOND YEAR. NO MORE "I AM NEW".', 'THE HILL HAS MISSED YOU.']
        : a[0] === 3 ? ['BACK ON MONDAY. I HAVE BOUGHT A NEW WHISTLE. IT IS LOUDER.', 'THE NEIGHBOURS HAVE ALREADY WRITTEN IN.']
          : a[0] === 4 ? ['PRE-SEASON AGAIN. I HAVE READ A BOOK ABOUT YOGA.', 'WELL, HALF OF IT. WE ARE DOING THAT HALF, THEN THE HILL.']
            : ['YEAR FIVE, ' + w.first + '. THE HILL AND I HAVE BEEN TALKING.', 'WE AGREE YOU HAVE ONE MORE GOOD ONE IN YOU. AT LEAST.']
    ),
    replies: [
      { t: 'I RAN ALL SUMMER', say: 'I HEARD. FROM A WASP, STAN SAYS. IT STILL COUNTS.', fx: xp(3) },
      { t: 'I ATE ALL SUMMER', say: 'HONEST. I RESPECT THAT. YOU ARE AT THE FRONT ON MONDAY.' },
    ],
  },
  {
    id: 256, from: MATE, mode: 'player', once: false, w: 3,
    when: f => f.leagueDone && f.match && f.mate >= 0 && f.cash >= 4,
    args: f => [f.mate, f.season],
    text: (a, w) => (
      a[1] === 1 ? ['LEAGUE IS DONE. LADS\' NIGHT OUT. THEME: FAMOUS VEGETABLES.', 'BAGSY THE LEEK.']
        : a[1] === 2 ? ['END OF LEAGUE NIGHT OUT. BOWLING THIS YEAR.', 'THE LEEK COSTUME IS STILL BANNED FROM THE CURRY HOUSE.']
          : a[1] === 3 ? ['LADS\' NIGHT OUT. KARAOKE. THE GAFFER HAS BOOKED A SLOT.', 'HE HAS ASKED FOR A FOG MACHINE.']
            : a[1] === 4 ? ['END OF LEAGUE DO: A BOAT TRIP. ON THE DUCK POND.', 'STAN IS CAPTAIN. HE HAS BROUGHT A HAT.']
              : ['YOUR FIFTH LADS\' NIGHT OUT, ' + w.first + '. YOU PICK THE THEME.', 'PLEASE DO NOT SAY VEGETABLES. I CANNOT FIND THE LEEK.']
    ),
    replies: [
      { t: 'FIRST ROUND IS ON ME', say: 'THERE HE IS! 4K OF LEMONADE AND NOT ONE REGRET.', fx: cash(-4) },
      { t: 'I AM IN BED BY TEN', say: 'WE WILL SING UNDER YOUR WINDOW. IN PARTS.', fx: xp(2) },
    ],
  },

  // ---- follow-ups: they hold whatever the matches in between were like --------------------------------
  {
    id: 270, from: BOSS, mode: 'player', follow: true,
    text: (a, w) => ['THOSE SEVEN O\'CLOCK STARTS ARE PAYING OFF. NINETEEN IN TWENTY.', 'THE TWENTIETH IS IN MY OFFICE. SO IS MOST OF THE WINDOW.'],
    replies: [
      { t: 'I WILL PAY FOR THE GLASS', say: 'GOOD LAD. AIM FOR THE CHAIRMAN\'S OFFICE NEXT TIME.', fx: [[FX.CASH, -4], [FX.XP, 5]] },
      { t: 'WAS IT A GOOD STRIKE?', say: 'TOP CORNER OF THE FILING CABINET. LOVELY TECHNIQUE.', fx: xp(3) },
    ],
  },
  { // the lads' callbacks come from Stan or the gaffer: a follow-up has no facts to name a mate from
    id: 271, from: KITMAN, mode: 'player', follow: true,
    text: (a, w) => ['YOUR PASSENGER LEFT 6K IN MY KIT ROOM, FOR ALL THE PETROL.', 'THERE IS A NOTE. "SORRY ABOUT THE SINGING. AND THE CAR MAT."'],
    replies: [
      { t: 'I WILL TAKE THE PETROL', say: 'IT IS ALL IN A SOCK. A CLEAN ONE. I CHECKED.', fx: cash(6) },
      { t: 'I LIKED THE SINGING', say: 'THEN YOU ARE THE FIRST. HE HAS GONE ALL PINK.', fx: xp(3) },
    ],
  },
  {
    id: 272, from: KITMAN, mode: 'player', follow: true,
    text: (a, w) => ['YOUR LUCKY TAPE GAVE UP IN TRAINING. THE BOOT WENT ONE WAY.', 'THE SOLE LANDED IN THE GAFFER\'S SOUP. HE FINISHED THE SOUP.'],
    replies: [
      { t: 'NEW BOOTS, PLEASE', say: '10K, SECOND-HAND. ONE CAREFUL OWNER, HE HARDLY RAN.', fx: [[FX.CASH, -10], [FX.XP, 4]] },
      { t: 'MORE TAPE, PLEASE', say: 'I HAVE STARTED BUYING IT BY THE MILE.' },
    ],
  },
  {
    id: 273, from: KITMAN, mode: 'player', follow: true,
    text: (a, w) => ['ABOUT THE LUCKY SHIRT. MY SISTER POPPED IN TO HELP.', 'SHE BOILED IT. IT WOULD NOW FIT A CAT.', 'I HAVE TRIED IT ON THE CAT. HE LOOKS WELL.'],
    replies: [
      { t: 'THE CAT CAN HAVE IT', say: 'HE CAUGHT TWO MICE IN IT. IT IS STILL LUCKY.', fx: xp(3) },
      { t: 'THAT WAS MY LUCK, STAN', say: 'LUCK IS IN THE FEET, SON. I ONLY EVER WASH THE SOCKS.' },
    ],
  },
  {
    id: 274, from: KITMAN, mode: 'player', follow: true,
    text: (a, w) => ['I WAS THE CLERK AT YOUR HEARING. SOCKS IN THE SHOWER.', 'YOU LOST 7-0. YOUR OWN LAWYER VOTED AGAINST YOU.', 'THE FINE IS NOW 4K. THE WIG WAS HIRED.'],
    replies: [
      { t: 'I WILL PAY FOR THE WIG', say: 'JUSTICE IS DONE. THE KEEPER WILL NOT TAKE IT OFF.', fx: cash(-4) },
      { t: 'I APPEAL', say: 'APPEAL HEARD. YOU MAY CLEAN ALL THE BOOTS INSTEAD.', fx: xp(2) },
    ],
  },
  {
    id: 275, from: BOSS, mode: 'player', follow: true,
    text: (a, w) => ['I WAS AT THAT QUIZ. YOU LOT CAME LAST BUT ONE. I CAME LAST.', 'YOU SAID THE CAPITAL OF FRANCE WAS "F". THEY GAVE YOU THE POINT.'],
    replies: [
      { t: 'I STAND BY IT', say: 'SO DID THE JUDGES. 5K, BEST WRONG ANSWER. IT HURTS ME.', fx: cash(5) },
      { t: 'WHERE WAS YOUR TEAM?', say: 'I WAS THE TEAM. WE FELL OUT OVER THE RIVERS ROUND.' },
    ],
  },
  {
    id: 276, from: KITMAN, mode: 'player', follow: true,
    text: (a, w) => ['RAFFLE DRAWN. TICKET 44. THAT IS YOU, ' + w.first + '. YOU WON THE CHEESE.', 'PLEASE COME AND GET IT. IT HAS STARTED ON THE PAINTWORK.'],
    replies: [
      { t: 'CHEESE FOR THE WHOLE TEAM', say: 'SANDWICHES TILL SPRING. THEY ARE CHANTING YOUR NAME.', fx: xp(4) },
      { t: 'I WILL SELL THE CHEESE', say: 'THE TEA LADY GAVE 8K. SHE DID NOT EVEN BLINK.', fx: cash(8) },
    ],
  },
  {
    id: 277, from: BOSS, mode: 'player', follow: true,
    text: (a, w) => ['THAT NEW LAD OF YOURS. FIRST IN, LAST OUT, EVERY DAY.', 'I ASKED WHO TAUGHT HIM THAT. HE POINTED AT YOUR PEG.'],
    replies: [
      { t: 'HE DID THE WORK', say: 'THAT IS WHAT I USED TO SAY ABOUT YOU.', fx: xp(5) },
      { t: 'HE STILL OWES ME A SONG', say: 'HE DID THE GOAT ONE. ALL NINE VERSES. WE LOST A CHAIR.' },
    ],
  },
];
