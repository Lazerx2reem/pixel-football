// Career story: a message catalogue (docs/specs/career-story.md, "A message"). Data and pure
// text builders only: reads the facts it is given, never the career state.
//
// A pro's messages from OUTSIDE the club: MUM, AGENT (Dev), FANS (the supporters club) and PRESS
// (The Gazette). Ids 100..199, saved in state.story: never reuse one.
//   100..110  milestones (big)       111..126  what the matches brought
//   130..139  life (quiet weeks)     140..142  once a season, a new line each season
//   150..157  follow-ups (only ever sent by a reply's `then`)
import { SENDER, FX, BET } from './story_defs.js';

const ORD = ['', '1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH'];
const NUM = ['NO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE', 'TEN'];
const num = n => NUM[n] || String(n);
// Room left this season for a bet or a follow-up to come home before the summer.
const early = f => f.match && f.round <= 12;

export const MSGS = [
  // ---- milestones -----------------------------------------------------------------------------
  {
    id: 100, from: SENDER.MUM, mode: 'player', big: true, w: 9,
    when: f => f.firstGoal && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['YOUR FIRST GOAL!!! I SCREAMED SO LOUD THE DOG HID.', 'AGAINST ' + w.club(a[0]) + ' TOO. YOUR DAD IS RINGING EVERYONE.'],
    replies: [
      { t: 'KEEP THE SHIRT FOR ME', say: 'IT IS IN THE WASH. THEN IT IS GOING SOMEWHERE SPECIAL.', then: { id: 150, in: 4 } },
      { t: 'IT WAS ONLY A TAP-IN', say: 'A GOAL IS A GOAL, LOVE. EAT SOMETHING PROPER TONIGHT.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 102, from: SENDER.AGENT, mode: 'player', on: 'start', big: true, w: 8,
    when: f => f.club >= 0,
    args: f => [f.club],
    text: (a, w) => ['IT IS OFFICIAL. YOU ARE A FOOTBALLER AND I AM YOUR AGENT.', w.club(a[0]) + ' TODAY, THE WORLD BY NOVEMBER. HOW DO WE START?'],
    replies: [
      { t: 'QUIETLY. HARD WORK', say: 'QUIETLY? I HAVE ALREADY RUNG FOUR PEOPLE. FINE. HARD WORK IT IS.', fx: [[FX.XP, 4]] },
      { t: 'GOT ME A BOOT DEAL YET?', say: 'ONE BOOT SO FAR. THE OTHER IS IN THE POST. HAVE SOME CASH FOR LACES.', fx: [[FX.CASH, 10]] },
    ],
  },
  {
    id: 103, from: SENDER.MUM, mode: 'player', big: true, w: 7,
    when: f => f.debut && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['YOUR DEBUT! AGAINST ' + w.club(a[0]) + '! I TOLD THE WHOLE BUS.', 'THE DRIVER ASKED WHAT POSITION YOU PLAY. I SAID MOSTLY RUNNING.'],
    replies: [
      { t: 'DID I LOOK NERVOUS?', say: 'ONLY TO ME. YOU DID THE THING WITH YOUR SLEEVES.', fx: [[FX.XP, 3]] },
      { t: 'WAS THAT YOUR BANNER?', say: 'IT IS A BEDSHEET, AND I NEED IT BACK BY SUNDAY.' },
    ],
  },
  {
    id: 104, from: SENDER.AGENT, mode: 'player', big: true, w: 8,
    when: f => f.hat && f.opp >= 0,
    args: f => [f.opp, f.goals],
    text: (a, w) => [(a[1] > 3 ? num(a[1]) + ' GOALS' : 'A HAT-TRICK') + ' AGAINST ' + w.club(a[0]) + '! MY PHONE IS ON FIRE.', 'A COLLECTOR WANTS THE MATCH BALL. SELL IT OR KEEP IT?'],
    replies: [
      { t: 'THE BALL STAYS WITH ME', say: 'SENTIMENTAL. IT WILL BE THE RUIN OF US. WELL PLAYED, THOUGH.', fx: [[FX.XP, 6]] },
      { t: 'SELL IT. IT IS A BALL', say: 'SOLD TO A MAN WITH A GLASS CABINET. HE CRIED A LITTLE.', fx: [[FX.CASH, 40]] },
    ],
  },
  {
    id: 105, from: SENDER.MUM, mode: 'player', big: true, w: 9,
    when: f => f.cupWon,
    text: () => ['YOU WON THE CUP! YOUR DAD HAS SOMETHING IN HIS EYE. BOTH EYES.', 'WHERE WILL IT GO? I HAVE CLEARED THE SHELF WITH THE GOOD PLATES.'],
    replies: [
      { t: 'IT LIVES AT THE CLUB, MUM', say: 'THEN THE CLUB CAN DUST IT. I AM SO PROUD OF YOU, LOVE.', fx: [[FX.XP, 3]] },
      { t: 'DINNER ON ME. ANYWHERE', say: 'THE CARVERY BY THE RING ROAD, THEN. I WILL WEAR THE EARRINGS.', fx: [[FX.CASH, -15], [FX.XP, 7]] },
    ],
  },
  {
    id: 106, from: SENDER.MUM, mode: 'player', big: true, w: 7,
    when: f => f.cupLost && f.opp >= 0,
    args: f => [f.opp, f.pens ? 1 : 0],
    text: (a, w) => [
      'I WILL NOT SAY A CUP FINAL IS ONLY A GAME. I SAID THAT ONCE BEFORE.',
      a[1] === 1 ? 'PENALTIES SHOULD BE BANNED. I HAVE WRITTEN TO SOMEONE.' : w.club(a[0]) + ' LOOKED VERY PLEASED WITH THEMSELVES.',
      'THERE IS A PIE IN THE OVEN WITH YOUR NAME ON IT. IN PASTRY.',
    ],
    replies: [
      { t: 'SAVE ME THE BIG HALF', say: 'IT IS ALL YOURS. YOUR DAD HAS BEEN TOLD.' },
      { t: 'I AM GOING FOR A RUN', say: 'AT THIS HOUR? TAKE A COAT. THE PIE WILL WAIT.', fx: [[FX.XP, 5]] },
    ],
  },
  {
    id: 107, from: SENDER.AGENT, mode: 'player', big: true, w: 8,
    when: f => f.champions,
    text: () => ['CHAMPIONS! I HAVE GOT YOU AN OPEN-TOP BUS.', 'IT IS A VAN. WE TOOK THE ROOF OFF. ARE YOU GETTING IN?'],
    replies: [
      { t: 'I AM IN. START WAVING', say: 'THAT IS THE STUFF. THE ROOF COSTS EXTRA TO PUT BACK, BY THE WAY.', fx: [[FX.CASH, -10], [FX.XP, 6]] },
      { t: 'SEND THE KIT MAN', say: 'HE IS ALREADY IN IT. HE HAS BROUGHT HIS OWN CONFETTI.' },
    ],
  },
  {
    id: 108, from: SENDER.AGENT, mode: 'player', on: 'season', big: true, w: 7,
    when: f => f.moved && f.club >= 0,
    args: f => [f.club],
    text: (a, w) => ['WELCOME TO ' + w.club(a[0]) + '! BIGGEST DEAL I HAVE EVER DONE.', 'I MAY HAVE TOLD THEM YOU WERE TALLER. STAND NEAR SMALL PEOPLE.'],
    replies: [
      {
        t: 'I WILL WIN THEM OVER', say: 'TWO RATINGS OF 7 OR MORE IN YOUR FIRST THREE AND I BUY THE STEAK.',
        bet: { k: BET.RATING, n: 3, need: 2, win: { say: 'THEY LOVE YOU! STEAK MONEY SENT, MINUS TEN PERCENT OF THE STEAK.', fx: [[FX.CASH, 25]] }, lose: { say: 'NO STEAK YET. I ATE IT MYSELF. NERVES.' } },
      },
      { t: 'WHAT IS THE FLAT LIKE?', say: 'IT HAS A DOOR AND A WINDOW. SAME WALL, BUT STILL. GET SOME REST.', fx: [[FX.XP, 2]] },
    ],
  },
  {
    id: 109, from: SENDER.AGENT, mode: 'player', on: 'review', big: true, w: 7,
    when: f => f.boot || f.best,
    args: f => [f.boot ? 1 : 0, f.best ? 1 : 0],
    text: a => [
      a[0] === 1 && a[1] === 1 ? 'TOP SCORER AND PLAYER OF THE SEASON. LEAVE SOME FOR THE OTHERS.'
        : a[0] === 1 ? 'TOP SCORER IN THE LEAGUE. I HAVE HAD IT PRINTED ON MY CARDS.'
          : 'PLAYER OF THE SEASON. I ONLY CRIED IN THE CAR.',
      'THERE IS AN AWARDS DINNER. THEY NEED A SPEECH, AND CHICKEN OR FISH.',
    ],
    replies: [
      { t: 'CHICKEN. SHORT SPEECH', say: 'CLASSY. JUST PUT YOUR AGENT SOMEWHERE NEAR THE TOP.', fx: [[FX.XP, 5]] },
      { t: 'YOU WRITE IT, DEV', say: 'DONE. IT THANKS FOUR SPONSORS AND YOUR MUM. THE SPONSORS PAID.', fx: [[FX.CASH, 30]] },
    ],
  },
  {
    id: 110, from: SENDER.MUM, mode: 'player', on: 'review', big: true, w: 9,
    when: f => f.last,
    text: () => ['SO THAT WAS THE LAST WHISTLE. I FOUND YOUR FIRST SHIN PADS TODAY.', 'THEY ARE TINY AND THEY SMELL AWFUL. I SAT AND HELD THEM FOR AN HOUR.'],
    replies: [
      { t: 'THANKS FOR EVERY LIFT', say: 'EVERY WET TUESDAY OF IT, LOVE. I WOULD DO THE LOT AGAIN TOMORROW.' },
      { t: 'YOU CAN BIN THEM NOW', say: 'I WILL DO NO SUCH THING. THEY ARE GOING NEXT TO THE GOOD PLATES.' },
    ],
  },

  // ---- what the matches brought -----------------------------------------------------------------
  {
    id: 101, from: SENDER.AGENT, mode: 'player', w: 4,
    when: f => early(f) && f.fw && f.dry >= 3,
    args: f => [f.dry],
    text: (a, w) => [num(a[0]) + ' GAMES WITHOUT A GOAL, ' + w.first + '. I HAVE STOPPED OPENING THE PAPER.', 'A BOOT FIRM STILL PAYS IF YOU SCORE TWICE IN YOUR NEXT THREE. IN?'],
    replies: [
      {
        t: 'TELL THEM I AM IN', say: 'GOOD LAD. TWO IN THREE. NO PRESSURE. WELL, SOME PRESSURE.',
        bet: { k: BET.SCORE, n: 3, need: 2, win: { say: 'TWO GOALS! THE BOOT MONEY IS IN YOUR ACCOUNT. I NEVER DOUBTED YOU.', fx: [[FX.CASH, 40]] }, lose: { say: 'THEY SIGNED A TENNIS PLAYER. NEVER MIND. THERE ARE OTHER FEET.' } },
      },
      { t: 'I NEED EXTRA SHOOTING', say: 'EVEN BETTER. HIT THE BARN DOOR FIRST, THEN WE RING THE BOOT PEOPLE.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 111, from: SENDER.PRESS, mode: 'player', w: 5,
    when: f => early(f) && f.hot >= 3,
    args: f => [f.hot],
    text: a => ['SCORED IN ' + num(a[0]) + ' GAMES RUNNING! OUR READERS SAY YOU NEED A NICKNAME.', "THE SHORTLIST: 'THE HAMMER', 'THE POSTMAN' AND 'GRAHAM'."],
    replies: [
      {
        t: 'THE POSTMAN. I DELIVER', say: 'HOLD THE BACK PAGE. A GOAL IN YOUR NEXT TWO AND IT STICKS.',
        bet: { k: BET.SCORE, n: 2, need: 1, win: { say: 'SIGNED FOR AND DELIVERED. THE HEADLINE WROTE ITSELF.', fx: [[FX.XP, 5]] }, lose: { say: "NO POST THIS WEEK. WE RAN 'LOST IN TRANSIT'. THE LADS FINED YOU.", fx: [[FX.CASH, -5]] } },
      },
      { t: 'GRAHAM, PLEASE', say: 'GRAHAM IT IS. OUR SUB-EDITOR IS THRILLED. HE IS CALLED GRAHAM.', then: { id: 155, in: 3 } },
    ],
  },
  {
    id: 112, from: SENDER.FANS, mode: 'player', w: 4,
    when: f => f.match && f.motm && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['MAN OF THE MATCH AGAINST ' + w.club(a[0]) + '. WE VOTED 11 TO 1.', 'THE ONE WAS DEREK. DEREK VOTED FOR THE REFEREE.'],
    replies: [
      { t: 'BUY DEREK A PINT FROM ME', say: 'HE ACCEPTS. HE STILL THINKS YOU SHOULD TRACK BACK MORE.', fx: [[FX.CASH, -5], [FX.XP, 5]] },
      { t: 'THANK YOU TO THE ELEVEN', say: 'NOTED IN THE MINUTES. DEREK HAS ASKED FOR A RECOUNT.' },
    ],
  },
  {
    id: 113, from: SENDER.MUM, mode: 'player', w: 5,
    when: f => f.match && f.hammered && f.kind !== 'F' && f.opp >= 0,
    args: f => [f.opp, f.gf, f.ga],
    text: (a, w) => ['I SAW ' + a[1] + '-' + a[2] + ' IN THE PAPER AND HOPED IT WAS THE TENNIS.', w.club(a[0]) + ' SHOULD BE ASHAMED. HAVE YOU EATEN?'],
    replies: [
      { t: 'NOT REALLY HUNGRY', say: 'THAT IS NOT AN ANSWER. THERE IS SOUP ON YOUR DOORSTEP.' },
      { t: 'EATEN. BACK TO WORK NOW', say: 'GOOD. CHIN UP, SHOULDERS BACK. AND A VEGETABLE, PLEASE.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 114, from: SENDER.PRESS, mode: 'player', w: 6,
    when: f => early(f) && f.upset && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['NOBODY HERE TIPPED YOU TO BEAT ' + w.club(a[0]) + '. NOT EVEN THE CAT.', 'ONE LINE FOR THE BACK PAGE?'],
    replies: [
      {
        t: 'WE FEAR NOBODY', say: 'BOLD. AND IN BOLD. WE WILL SEE IF YOU STAY UNBEATEN FOR TWO MORE.',
        bet: { k: BET.UNBEATEN, n: 2, win: { say: 'STILL UNBEATEN. WE PRINTED IT AGAIN, BIGGER.', fx: [[FX.XP, 6]] }, lose: { say: 'SOMEBODY FOUND YOUR QUOTE. IT IS ON THE DRESSING ROOM FINES LIST.', fx: [[FX.CASH, -10]] } },
      },
      { t: 'GIVE THE CAT A COLUMN', say: 'HE STARTS MONDAY. HE HAS ALREADY SAT ON THE LEAGUE TABLE.' },
    ],
  },
  {
    id: 115, from: SENDER.FANS, mode: 'player', w: 4,
    when: f => f.match && f.winRun >= 3,
    args: f => [f.winRun],
    text: a => [num(a[0]) + ' WINS RUNNING. TREVOR HAS NOT WASHED HIS LUCKY SCARF SINCE.', 'HIS WIFE HAS ASKED IF YOU WOULD CONSIDER A DRAW.'],
    replies: [
      { t: 'TELL HER I AM SORRY', say: 'SHE HAS PUT THE SCARF IN THE SHED. TREVOR HAS GONE WITH IT.' },
      { t: 'A NEW SCARF, ON ME', say: 'HE IS WEARING BOTH. WE HAVE ALL MOVED DOWN A ROW.', fx: [[FX.CASH, -5], [FX.XP, 4]] },
    ],
  },
  {
    id: 116, from: SENDER.FANS, mode: 'player', w: 5,
    when: f => f.match && f.lossRun >= 3,
    args: f => [f.lossRun],
    text: a => [num(a[0]) + ' DEFEATS IN A ROW. WE HELD AN EMERGENCY MEETING.', 'IT LASTED FOUR HOURS. THREE OF THEM WERE ABOUT THE TEA URN.'],
    replies: [
      { t: 'I WILL COME AND LISTEN', say: 'WE SAVED YOU A CHAIR. IT IS THE WOBBLY ONE, BUT IT IS MEANT KINDLY.', fx: [[FX.XP, 3]] },
      { t: 'LET ME BUY A NEW URN', say: 'THERE WAS APPLAUSE. IT HAS TWO TAPS. NOBODY MENTIONED THE FOOTBALL.', fx: [[FX.CASH, -10], [FX.XP, 6]] },
    ],
  },
  {
    id: 117, from: SENDER.AGENT, mode: 'player', w: 5,
    when: f => early(f) && f.top,
    text: () => ['TOP OF THE LEAGUE! I HAVE HAD THE TABLE LAMINATED.', 'A WINDOW CLEANER WILL PAY FOR A CLEAN SHEET IN YOUR NEXT THREE.', 'IF NOT, YOU BUY HIM LUNCH. DEAL?'],
    replies: [
      {
        t: 'DEAL. SPOTLESS', say: 'HE LOVES IT. HE IS UP A LADDER TELLING PEOPLE NOW.',
        bet: { k: BET.CLEAN, n: 3, need: 1, win: { say: 'NOT A SMEAR ON IT! THE MONEY IS IN, AND YOUR WINDOWS ARE DONE.', fx: [[FX.CASH, 35]] }, lose: { say: 'LUNCH IS ON YOU. HE HAD THE LOBSTER. THEN HE HAD MY LOBSTER.', fx: [[FX.CASH, -15]] } },
      },
      { t: 'I DO NOT DO LUNCH', say: 'FOCUSED. I RESPECT THAT. I WILL GO AND EAT WITH HIM MYSELF.', fx: [[FX.XP, 2]] },
    ],
  },
  {
    id: 118, from: SENDER.MUM, mode: 'player', w: 5,
    when: f => early(f) && f.bottom,
    text: () => ['NEXT DOOR SAYS YOU ARE BOTTOM OF THE LEAGUE. I SAID SOMEBODY HAS TO BE.', 'SHALL I HAVE A WORD WITH YOUR MANAGER?'],
    replies: [
      { t: 'PLEASE DO NOT, MUM', say: 'TOO LATE, I WROTE. HE WROTE BACK. HE HAS LOVELY HANDWRITING.' },
      {
        t: 'WE WILL CLIMB. PROMISE', say: 'TWO WINS IN THE NEXT FOUR, THEN, AND I WILL TELL NEXT DOOR MYSELF.',
        bet: { k: BET.WIN, n: 4, need: 2, win: { say: 'TWO WINS! I HAVE TOLD NEXT DOOR. TWICE. THROUGH THE WALL.', fx: [[FX.XP, 7]] }, lose: { say: 'NEVER MIND. I TOLD THEM YOU READ THE TABLE FROM THE OTHER END.' } },
      },
    ],
  },
  {
    id: 119, from: SENDER.PRESS, mode: 'player', w: 6,
    when: f => f.match && f.cupThrough && f.opp >= 0,
    args: f => [f.opp, f.kind === 'SF' ? 1 : 0],
    text: (a, w) => [w.club(a[0]) + ' ARE OUT AND YOU ARE IN THE CUP ' + (a[1] === 1 ? 'FINAL' : 'SEMI-FINAL') + '.', 'A WORD ON THE NEXT ROUND? OUR READERS ARE KEEN. BOTH OF THEM WROTE IN.'],
    replies: [
      { t: 'BRING THEM ON', say: 'THAT IS THE HEADLINE. THEY WILL PIN IT UP IN THEIR DRESSING ROOM.', fx: [[FX.XP, 2]] },
      { t: 'ASK MY MUM', say: 'WE DID. SHE HOPES THERE WILL BE PARKING.' },
    ],
  },
  {
    id: 120, from: SENDER.AGENT, mode: 'player', w: 3,
    when: f => early(f) && f.assists >= 1 && f.goals === 0,
    args: f => [f.assists],
    text: a => ['YOU SET UP ' + (a[0] > 1 ? num(a[0]) + ' GOALS' : 'A GOAL') + ' AND SCORED NONE. THERE IS NO MONEY IN KINDNESS.', "WAIT, THERE IS. A COFFEE FIRM WANTS 'THE MOST GIVING MAN IN FOOTBALL'."],
    replies: [
      {
        t: 'I CAN GIVE SOME MORE', say: 'ONE MORE ASSIST IN YOUR NEXT THREE AND THEY PAY UP.',
        bet: { k: BET.ASSIST, n: 3, need: 1, win: { say: 'WHAT A GIVER! THE MONEY IS IN. SO ARE NINE SACKS OF BEANS.', fx: [[FX.CASH, 25]] }, lose: { say: 'THEY CHOSE A GOALKEEPER. HE GIVES AWAY PLENTY, APPARENTLY.' } },
      },
      { t: 'I ONLY DRINK TEA', say: 'AN HONEST MAN. IT WILL COST US BOTH A FORTUNE.', fx: [[FX.XP, 2]] },
    ],
  },
  {
    id: 121, from: SENDER.FANS, mode: 'player', w: 2,
    when: f => early(f) && !f.home && f.season >= 2 && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['WE TOOK A FULL COACH TO ' + w.club(a[0]) + '. THE HEATER JAMMED ON.', 'PAT GOT OFF AT THE SERVICES AND SAYS SHE LIVES THERE NOW.'],
    replies: [
      { t: 'PIES FOR THE COACH, ON ME', say: 'FIFTY-TWO PIES. PAT HAS AGREED TO COME HOME.', fx: [[FX.CASH, -20], [FX.XP, 8]] },
      { t: 'TRY OPENING A WINDOW', say: 'WE DID. WE LOST TWO FLAGS AND A WIG. SPIRITS REMAIN HIGH.' },
    ],
  },
  {
    id: 123, from: SENDER.AGENT, mode: 'player', w: 3,
    when: f => f.match && f.target === 0 && f.round >= 8 && f.round <= 13 && f.cash >= 20,
    text: () => ['YOUR SEASON TARGET IS LOOKING AT ITS WATCH. THAT IS NEVER GOOD.', 'I KNOW A PRIVATE COACH. SHOUTS A LOT. GETS RESULTS. BOOK HIM?'],
    replies: [
      { t: 'BOOK HIM', say: 'SIX IN THE MORNING. BRING WATER. DO NOT ASK ABOUT HIS KNEE.', fx: [[FX.CASH, -20], [FX.XP, 9]] },
      { t: 'I CAN SHOUT AT MYSELF', say: 'CHEAPER, AND YOU ALREADY KNOW THE ADDRESS. GO ON, THEN.', fx: [[FX.XP, 2]] },
    ],
  },
  {
    id: 124, from: SENDER.MUM, mode: 'player', w: 4,
    when: f => f.match && f.unspent >= 2,
    args: f => [f.unspent],
    text: a => ['I HEAR YOU HAVE ' + num(a[0]) + ' SKILL POINTS JUST LYING ABOUT.', 'IT IS YOUR SOCKS ON THE LANDING ALL OVER AGAIN.'],
    replies: [
      { t: 'I WILL PUT THEM AWAY', say: 'THAT IS WHAT YOU SAID ABOUT THE SOCKS. I STILL HAVE THE SOCKS.' },
      { t: 'I AM SAVING THEM', say: 'WHAT FOR, LOVE? THEY ARE NOT THE GOOD BISCUITS.' },
    ],
  },
  {
    id: 125, from: SENDER.MUM, mode: 'player', w: 3,
    when: f => f.match && f.played === 0 && f.opp >= 0,
    args: f => [f.opp, f.gf, f.ga],
    text: (a, w) => ['COULD NOT FIND YOUR GAME ON THE TELLY. I WATCHED A MAN MEND A CHAIR.', 'THE RADIO SAID ' + a[1] + '-' + a[2] + ' WITH ' + w.club(a[0]) + '. IS THAT GOOD?'],
    replies: [
      { t: 'IT WAS OVER VERY QUICKLY', say: 'YOUR DAD SAID THAT. HE BLINKED AND YOU WERE ON THE BUS HOME.' },
      { t: 'HOW WAS THE CHAIR?', say: 'BEAUTIFUL. WALNUT. I HAD A LITTLE CRY.' },
    ],
  },
  {
    id: 126, from: SENDER.AGENT, mode: 'player', w: 3,
    when: f => early(f) && f.cash >= 150,
    text: () => ['YOU HAVE MONEY IN THE BANK, DOING NOTHING. IT LOOKS LONELY.', 'MY SISTER BREEDS ALPACAS. $30K GETS YOU HALF OF ONE. THE FRONT HALF.'],
    replies: [
      { t: 'GO ON. THE FRONT HALF', say: 'YOU WILL NOT REGRET IT. HIS NAME IS KEITH. HE SPITS.', fx: [[FX.CASH, -30]], then: { id: 151, in: 5 } },
      { t: 'I WILL KEEP MY MONEY', say: 'SENSIBLE. DULL, BUT SENSIBLE. KEITH IS TAKING IT BADLY.' },
    ],
  },

  // ---- life: the quiet weeks ------------------------------------------------------------------------
  {
    id: 130, from: SENDER.MUM, mode: 'player', w: 2,
    when: f => f.match && f.round >= 2,
    text: () => ['ROAST ON SUNDAY. YOUR NAN IS COMING.', 'SHE HAS SEEN YOUR HAIR ON THE TELLY AND SHE IS BRINGING SCISSORS.'],
    replies: [
      { t: 'SAVE ME SIX YORKSHIRES', say: 'EIGHT, YOU ARE A GROWING LAD. WEAR A HAT.', fx: [[FX.XP, 3]] },
      { t: 'TRAINING. SORRY, MUM', say: 'THEN YOUR DINNER IS COMING TO YOU ON THE BUS. SO IS YOUR NAN.' },
    ],
  },
  {
    id: 131, from: SENDER.MUM, mode: 'player', w: 2,
    when: f => early(f) && f.season >= 2,
    text: () => ['YOUR COUSIN KEVIN WANTS A TICKET FOR A HOME GAME.', 'SO DO ELEVEN OF HIS CLOSEST FRIENDS. HE MET THEM THIS MORNING.'],
    replies: [
      { t: 'FINE. TWELVE TICKETS', say: 'YOU ARE A GOOD BOY. HE WAS VERY KEEN TO KNOW THE FACE VALUE.', fx: [[FX.CASH, -15]], then: { id: 152, in: 3 } },
      { t: 'KEVIN ONLY', say: 'HE SAYS FAMILY IS FAMILY, AND CAN HIS COAT HAVE A SEAT.', fx: [[FX.XP, 2]] },
    ],
  },
  {
    id: 132, from: SENDER.AGENT, mode: 'player', w: 2,
    when: f => early(f) && f.round >= 2,
    text: () => ['HUGE NEWS. A LOCAL CARPET SHOP WANTS YOUR FACE.', 'ON A POSTER. I ASKED. THEY DID CONSIDER THE CARPET.'],
    replies: [
      { t: 'WHERE DO I SIGN?', say: 'ON THE UNDERLAY. MONEY SENT. THE POSTER GOES UP SOON.', fx: [[FX.CASH, 20]], then: { id: 153, in: 4 } },
      { t: 'I JUST WANT TO TRAIN', say: 'THEY HAVE GONE WITH A LOCAL WEATHERMAN. HE HAS NO HOLD-UP PLAY.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 133, from: SENDER.AGENT, mode: 'player', w: 2,
    when: f => early(f) && f.season >= 3,
    text: (a, w) => ["YOUR OWN CRISP FLAVOUR! 'CHEESE AND " + w.sur + "'. I NEARLY FAINTED.", 'THEY NEED TO KNOW WHAT YOU TASTE OF. I SAID AMBITION.'],
    replies: [
      { t: 'AMBITION AND A BIT OF MUD', say: 'THEY WROTE THAT DOWN. THEY WROTE IT ALL DOWN. HERE IS THE ADVANCE.', fx: [[FX.CASH, 30]], then: { id: 154, in: 5 } },
      { t: 'I AM NOT A CRISP, DEV', say: 'NOT WITH THAT ATTITUDE. BACK TO THE GYM, THEN.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 134, from: SENDER.FANS, mode: 'player', w: 2,
    when: f => f.match && f.season >= 2,
    text: () => ['THE JUNIOR SCHOOL WOULD LIKE A VISIT FROM A REAL FOOTBALLER.', 'THEY ASKED FOR SOMEBODY ELSE FIRST. WE THOUGHT YOU SHOULD KNOW.'],
    replies: [
      { t: 'I WILL BE THERE', say: 'THEY LOVED YOU. ONE OF THEM DREW YOU AS A HORSE. IT IS VERY LIKE.', fx: [[FX.XP, 5]] },
      { t: 'SEND THEM 30 FOOTBALLS', say: 'THE CHILDREN ARE OVERJOYED. THE CARETAKER IS COUNTING WINDOWS.', fx: [[FX.CASH, -10], [FX.XP, 7]] },
    ],
  },
  {
    id: 135, from: SENDER.FANS, mode: 'player', w: 2,
    when: f => f.match && f.round >= 3,
    text: () => ['PLAYER-OF-THE-MONTH RAFFLE! FIRST PRIZE IS TEA WITH YOU.', 'SECOND PRIZE IS A HAM. MOST MEMBERS ARE HOPING TO COME SECOND.'],
    replies: [
      { t: 'I WILL ADD ANOTHER HAM', say: 'TICKET SALES HAVE DOUBLED. NOBODY HAS ASKED ABOUT THE TEA.', fx: [[FX.CASH, -5], [FX.XP, 4]] },
      { t: 'I AM BETTER THAN A HAM', say: 'WE PUT THAT TO A VOTE. IT WENT TO PENALTIES.' },
    ],
  },
  {
    id: 136, from: SENDER.PRESS, mode: 'player', w: 2,
    when: f => early(f) && f.season >= 2,
    text: () => ["YOU ARE OUR NEXT 'DAY IN THE LIFE'. LAST WEEK WAS A LOLLIPOP MAN.", 'HOW DOES YOUR MORNING BEGIN?'],
    replies: [
      { t: 'PORRIDGE, THEN A RUN', say: 'SO DID HIS. OUR READERS WILL START TO THINK WE MAKE THESE UP.', fx: [[FX.XP, 3]] },
      { t: 'I WRESTLE A BEAR', say: 'MARVELLOUS. NO FURTHER QUESTIONS. IT GOES IN AS IT IS.', then: { id: 157, in: 2 } },
    ],
  },
  {
    id: 138, from: SENDER.AGENT, mode: 'player', w: 2,
    when: f => f.match && f.season >= 4,
    args: f => [f.age],
    text: a => ['A PUBLISHER WANTS YOUR LIFE STORY. YOU ARE ' + a[0] + ', SO WE WILL USE BIG TYPE.', 'I HAVE STARTED IT FOR YOU. CHAPTER ONE IS ABOUT ME.'],
    replies: [
      { t: 'WHAT IS CHAPTER TWO?', say: 'HOW YOU MET ME. IT IS A PAGE-TURNER. THE ADVANCE IS IN YOUR BANK.', fx: [[FX.CASH, 35]] },
      { t: 'LET ME LIVE IT FIRST', say: 'FINE, BUT LIVE QUICKLY. THE PRINTER HAS A GAP ON THURSDAY.', fx: [[FX.XP, 5]] },
    ],
  },
  {
    id: 139, from: SENDER.FANS, mode: 'player', w: 2,
    when: f => f.match && f.season >= 3,
    text: (a, w) => ['WE WROTE YOU A SONG. WE COULD NOT FIND A RHYME FOR ' + w.sur + '.', 'SO WE HAVE RHYMED IT WITH ITSELF. ELEVEN TIMES.'],
    replies: [
      { t: 'I WILL LEARN THE WORDS', say: 'THERE IS ONLY THE ONE. YOU SHOULD BE FINE.', fx: [[FX.XP, 3]] },
      { t: 'CAN IT HAVE A TROMBONE?', say: 'IT CAN NOW, THANK YOU. THE ROW IN FRONT HAS ASKED TO MOVE.', fx: [[FX.CASH, -10], [FX.XP, 6]] },
    ],
  },

  // ---- once a season: a new line each time ------------------------------------------------------------
  {
    id: 140, from: SENDER.PRESS, mode: 'player', on: 'season', once: false, w: 3,
    when: f => f.season >= 2 && f.club >= 0,
    args: f => [f.season, f.club, f.stars],
    text: (a, w) => [
      a[0] <= 2 ? 'SEASON PREVIEW DAY. OUR EXPERT HAS SEEN YOU TWICE AND LIKED ONE OF THEM.'
        : a[0] === 3 ? 'PREVIEW TIME. OUR EXPERT HAS NEW GLASSES AND SAYS YOU LOOK SHARPER.'
          : a[0] === 4 ? 'PREVIEW TIME AGAIN. OUR EXPERT NOW SAYS HE DISCOVERED YOU.'
            : 'YOUR LAST SEASON PREVIEW. OUR EXPERT HAS ASKED FOR YOUR AUTOGRAPH.',
      'HE TIPS ' + w.club(a[1]) + (a[2] >= 4 ? ' FOR SILVERWARE.' : a[2] >= 2 ? ' TO ANNOY SOMEBODY BIG.' : ' TO TURN UP EVERY WEEK.') + ' ANY COMMENT?',
    ],
    replies: [
      { t: 'WE WILL WIN SOMETHING', say: 'LOVELY. WE KEEP A DRAWER FOR QUOTES LIKE THAT. IT IS A BIG DRAWER.', fx: [[FX.XP, 2]] },
      { t: 'ASK ME AT THE END', say: 'IT IS IN THE DIARY. BETWEEN THE FLOWER SHOW AND THE DUCK RACE.' },
    ],
  },
  {
    id: 141, from: SENDER.FANS, mode: 'player', on: 'review', once: false, w: 3,
    when: f => !f.last && f.finalPos >= 1,
    args: f => [f.season, f.finalPos],
    text: a => [
      a[0] <= 1 ? 'END-OF-SEASON DO ON FRIDAY. THERE IS A BUFFET AND A MAN WITH AN ORGAN.'
        : a[0] === 2 ? 'OUR SUMMER DO IS ON FRIDAY. THE ORGAN MAN HAS LEARNED A SECOND SONG.'
          : a[0] === 3 ? 'FRIDAY IS THE SUMMER DO. THE ORGAN MAN IS AWAY, SO THERE WILL BE JOY.'
            : 'SUMMER DO, FRIDAY. THE ORGAN MAN IS BACK. HE HAS BROUGHT HIS BROTHER.',
      a[1] === 1 ? 'WE FINISHED 1ST, SO THERE IS A PROPER CAKE. WITH TIERS. AND TEARS.'
        : a[1] === 8 ? 'WE FINISHED LAST, SO THE CAKE IS FOR MORALE.'
          : 'WE FINISHED ' + ORD[a[1]] + '. THE CAKE SAYS ' + ORD[a[1] - 1] + '. WE ORDERED EARLY.',
    ],
    replies: [
      { t: 'SAVE ME A SAUSAGE ROLL', say: 'IT HAS YOUR NAME ON IT. THERE IS A LITTLE FLAG AND EVERYTHING.', fx: [[FX.XP, 2]] },
      { t: 'THE DRINKS ARE ON ME', say: 'THREE CHEERS WERE GIVEN. THEN A FOURTH, WHICH WAS IRREGULAR.', fx: [[FX.CASH, -20], [FX.XP, 6]] },
    ],
  },
  {
    id: 142, from: SENDER.MUM, mode: 'player', once: false, w: 1,
    when: f => f.match && f.round >= 6 && f.round <= 11,
    args: f => [f.season],
    text: a => [
      a[0] <= 1 ? 'I HAVE POSTED YOU A PARCEL. A VEST, A FRUIT CAKE, A PHOTO OF THE DOG.'
        : a[0] === 2 ? 'PARCEL ON ITS WAY. BIGGER VEST, SMALLER CAKE. YOUR DAD FOUND IT.'
          : a[0] === 3 ? 'THIS PARCEL IS ALL CAKE. I HAVE GIVEN UP ON YOU AND VESTS.'
            : a[0] === 4 ? 'PARCEL DAY! THE DOG HAS SIGNED THE CARD. IT IS MOSTLY MUD.'
              : 'ONE MORE PARCEL FOR YOU. THE VEST IS BACK. HUMOUR ME.',
    ],
    replies: [
      { t: 'BEST PARCEL YET, MUM', say: 'YOU HAVE NOT OPENED IT. A MOTHER KNOWS. OPEN IT.' },
      { t: 'I AM SENDING ONE BACK', say: 'A SPA DAY! I WILL TAKE YOUR NAN. THEY MAY NEVER RECOVER.', fx: [[FX.CASH, -5], [FX.XP, 4]] },
    ],
  },

  // ---- follow-ups ----------------------------------------------------------------------------------------
  {
    id: 150, from: SENDER.MUM, mode: 'player', follow: true,
    text: () => ['THE SHIRT FROM YOUR FIRST GOAL IS FRAMED AND UP IN THE HALL.', 'YOUR DAD ACTS OUT THE GOAL FOR ANYONE WHO KNOCKS.'],
    replies: [
      { t: 'EVEN THE MILKMAN?', say: 'ESPECIALLY THE MILKMAN. WE GET OUR MILK FROM THE SHOP NOW.', fx: [[FX.XP, 5]] },
      { t: 'I NEEDED THAT SHIRT, MUM', say: 'THEN SCORE IN ANOTHER ONE, LOVE. THERE IS ROOM ON THE STAIRS.', fx: [[FX.XP, 5]] },
    ],
  },
  {
    id: 151, from: SENDER.AGENT, mode: 'player', follow: true,
    text: () => ['REMEMBER KEITH THE ALPACA? HE WON BEST IN SHOW. HE BIT THE JUDGE FIRST.', 'SOMEBODY WANTS TO BUY YOUR HALF. WHAT DO I SAY?'],
    replies: [
      { t: 'SELL MY HALF', say: 'SOLD, AT A PROFIT! KEITH DID NOT LOOK BACK. HE CANNOT, IN THAT COLLAR.', fx: [[FX.CASH, 50]] },
      { t: 'KEITH IS FAMILY NOW', say: 'I HAVE TOLD HIM. HE SPAT, BUT WARMLY.', fx: [[FX.XP, 8]] },
    ],
  },
  {
    id: 152, from: SENDER.MUM, mode: 'player', follow: true,
    text: () => ["KEVIN'S ELEVEN FRIENDS TURNED OUT TO BE CUSTOMERS. HE SOLD THE LOT.", 'I HAVE MADE HIM HAND IT OVER. IT IS IN AN ENVELOPE. IT SMELLS OF CHIPS.'],
    replies: [
      { t: 'I WILL HAVE THAT, THANKS', say: 'QUITE RIGHT. COUNT IT TWICE. HE IS STILL KEVIN.', fx: [[FX.CASH, 25]] },
      { t: 'TREAT YOURSELF, MUM', say: 'OH, YOU ARE KIND. I GOT NEW CURTAINS. THEY ALSO SMELL OF CHIPS.', fx: [[FX.XP, 5]] },
    ],
  },
  {
    id: 153, from: SENDER.AGENT, mode: 'player', follow: true,
    text: () => ['THE CARPET POSTER IS UP. IT IS ON THE BIG ROUNDABOUT.', "IT SAYS 'WALK ALL OVER HIM'. TRAFFIC HAS SLOWED RIGHT DOWN."],
    replies: [
      { t: 'TAKE IT DOWN, DEV', say: 'CANNOT. A PIGEON HAS NESTED BEHIND YOUR EAR. SHE IS PROTECTED.' },
      { t: 'ANY MORE MONEY IN IT?', say: 'A BIT. AND A HALLWAY RUNNER. IT IS BEIGE. YOU WILL LEARN TO LOVE IT.', fx: [[FX.CASH, 10]] },
    ],
  },
  {
    id: 154, from: SENDER.AGENT, mode: 'player', follow: true,
    text: (a, w) => ["'CHEESE AND " + w.sur + "' IS IN THE SHOPS. ONE REVIEW JUST SAYS 'WHY'.", 'SOLD OUT BY LUNCH, THOUGH. DO WE MAKE MORE?'],
    replies: [
      { t: 'MORE. LESS MUD THIS TIME', say: 'THE MUD WAS THE BEST BIT, APPARENTLY. ROYALTIES ARE IN.', fx: [[FX.CASH, 25]] },
      { t: 'ONE BATCH. A LEGEND', say: 'ARTISTIC. A MAN HAS OFFERED ME HIS BIKE FOR THE LAST PACKET.', fx: [[FX.XP, 5]] },
    ],
  },
  {
    id: 155, from: SENDER.PRESS, mode: 'player', follow: true,
    text: () => ["THE NICKNAME HAS CAUGHT ON. A WHOLE STAND SANG 'ONE GRAHAM' AT YOU.", 'OUR GRAHAM WAS IN THE CROWD. HE STOOD UP AND BOWED.'],
    replies: [
      { t: 'HE EARNED IT', say: 'HE IS TELLING PEOPLE YOU ARE NAMED AFTER HIM. WHICH YOU ARE.', fx: [[FX.XP, 5]] },
      { t: 'CAN I CHANGE IT?', say: 'SORRY. IT IS ON THE MUGS. WE SOLD NINE. HERE IS YOUR CUT.', fx: [[FX.CASH, 10]] },
    ],
  },
  {
    id: 157, from: SENDER.PRESS, mode: 'player', follow: true,
    text: () => ['ABOUT THE BEAR YOU WRESTLE. THE ZOO HAS BEEN IN TOUCH.', 'THEY HAVE NO BEAR, BUT WOULD YOU OPEN THEIR NEW OTTER POOL?'],
    replies: [
      { t: 'FOR A SMALL FEE', say: 'PAID. YOU CUT THE RIBBON AND AN OTTER STOLE THE SCISSORS. FRONT PAGE.', fx: [[FX.CASH, 15]] },
      { t: 'I AM SCARED OF OTTERS', say: 'THAT IS A MUCH BETTER STORY. THANK YOU. WE GO TO PRESS AT SIX.', fx: [[FX.XP, 3]] },
    ],
  },
];
