// Career story: the manager's messages (docs/specs/career-story.md, "A message"), ids 300..399.
// Data and pure text builders only: reads the facts it is given, never the career state.
// 300-310 milestones (big), 311-339 what just happened, 340-349 / 356-359 life at the club,
// 350-355 follow-ups, 360-369 once a season. A bet or a follow-up is only offered while the
// season has rounds enough left for it (f.round).
import { SENDER, FX, BET } from './story_defs.js';

const PLACE = ['', '1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH'];
// The board's target in words: 'THE TITLE', '4TH OR BETTER'.
const want = n => (n === 1 ? 'THE TITLE' : `${PLACE[n]} OR BETTER`);
const target = f => f.objPos >= 1 && f.objPos <= 8;
const met = f => f.match && f.opp >= 0;          // there was a match, against a club to name
// A match with another round after it: the season's review comes straight after round 16, so
// anything sent then could not be answered (only the cup final's own messages are).
const week = f => met(f) && f.round <= 15;

export const MSGS = [
  // ---- milestones ---------------------------------------------------------------------------
  {
    id: 300, from: SENDER.CHAIR, mode: 'manager', on: 'start', big: true, w: 9,
    when: f => target(f),
    args: f => [f.club, f.objPos],
    text: (a, w) => [
      `WELCOME TO ${w.club(a[0])}. I STARTED IN CARPETS WITH ONE VAN.`,
      `THE BOARD WANTS ${want(a[1])}. THE BOARD IS ME AND MY WIFE.`,
    ],
    replies: [
      { t: 'IS THERE ANY MONEY?', say: 'THERE IS NOW. IT WAS IN THE BISCUIT TIN. NOT A WORD TO MY WIFE.', fx: [[FX.BUDGET, 20]] },
      {
        t: 'WATCH US START FAST', say: 'WIN TWO OF THE FIRST FOUR AND THE BISCUIT TIN IS ALL YOURS.',
        bet: {
          k: BET.WIN, n: 4, need: 2,
          win: { say: 'TWO WINS ALREADY! HERE IS THE TIN. I KEPT ONE CUSTARD CREAM.', fx: [[FX.BUDGET, 50]] },
          lose: { say: 'NOT THE FAST START, THEN. THE TIN GOES BACK ON THE HIGH SHELF.' },
        },
      },
    ],
  },
  {
    id: 301, from: SENDER.FANS, mode: 'manager', big: true, w: 5,
    when: f => met(f) && f.res === 1 && !f.pens,
    args: f => [f.opp, f.gf, f.ga],
    text: (a, w) => [
      `${a[1]}-${a[2]} AGAINST ${w.club(a[0])}! WINNING SUITS YOU, GAFFER!`,
      'YOUR NAME IS ON A BEDSHEET NOW. WE SPELT MOST OF IT RIGHT.',
    ],
    replies: [
      { t: 'HANG IT UP HIGH', say: 'IT IS ON THE MAIN STAND. IT COVERS THE MAIN STAND.' },
      { t: 'ONE WIN, ONE BEDSHEET?', say: 'WE DID NOT THINK THIS THROUGH. WE ONLY HAVE FOUR BEDS.' },
    ],
  },
  {
    id: 302, from: SENDER.CHAIR, mode: 'manager', big: true, w: 8,
    when: f => met(f) && f.inFinal && f.cupThrough,
    args: f => [f.opp],
    text: (a, w) => [
      `WE BEAT ${w.club(a[0])}! A CUP FINAL! I HUGGED A TRAFFIC WARDEN!`,
      'DO WE NEED NEW SUITS FOR A FINAL? I AM TOLD SUITS COST MONEY.',
    ],
    replies: [
      { t: 'SUITS FOR EVERYONE', say: 'ORDERED. THE LADS ARE STRUTTING ABOUT LIKE PEACOCKS ALREADY.', fx: [[FX.BUDGET, -20], [FX.FIT, 6]] },
      { t: 'TRACKSUITS WILL DO', say: 'MUSIC TO MY EARS. MY WIFE SAYS SHE WILL PUT A CREASE IN THEM.' },
    ],
  },
  {
    id: 303, from: SENDER.FANS, mode: 'manager', big: true, w: 9,
    when: f => met(f) && f.cupWon,
    args: f => [f.opp],
    text: (a, w) => [
      `WE WON THE CUP! HARD LUCK, ${w.club(a[0])}! WE ARE ALL IN THE FOUNTAIN!`,
      'THE MAYOR WANTS US OUT. THE MAYOR IS ALSO IN THE FOUNTAIN.',
    ],
    replies: [
      { t: 'I WILL BRING TOWELS', say: 'BRING THE CUP TOO. WE WANT TO SEE IF IT FLOATS.' },
      { t: 'SAVE ME A SPOT', say: 'NEXT TO THE STONE FISH. MIND THE PENNIES, THEY ARE SLIPPY.' },
    ],
  },
  {
    id: 304, from: SENDER.CHAIR, mode: 'manager', big: true, w: 9,
    when: f => met(f) && f.cupLost,
    args: f => [f.opp],
    text: (a, w) => [
      `SO CLOSE. I SHOOK HANDS WITH ${w.club(a[0])}. THEN I KICKED A BIN.`,
      'THE BIN WON AS WELL.',
    ],
    replies: [
      { t: 'WE WILL BE BACK', say: 'GOOD. I NEVER THREW AWAY THE RIBBONS. THEY WERE NOT CHEAP.' },
      { t: 'THE CLUB OWES A BIN', say: 'PAID. IT TURNS OUT IT WAS A LISTED BIN.', fx: [[FX.BUDGET, -5]] },
    ],
  },
  {
    id: 305, from: SENDER.CHAIR, mode: 'manager', big: true, w: 9,
    when: f => f.champions,
    args: f => [f.club, f.season],
    text: (a, w) => [
      `${w.club(a[0])}, CHAMPIONS! I HAVE TOLD EVERYONE. I TOLD A HORSE.`,
      'THERE IS A LITTLE MONEY FOR A TREAT. A PARADE, OR THE KITTY?',
    ],
    replies: [
      { t: 'OPEN-TOP BUS, PLEASE', say: 'IT IS A COAL LORRY WITH A HANDRAIL, BUT WE SOLD A LOT OF FLAGS.', fx: [[FX.BUDGET, 10], [FX.FIT, 8]] },
      { t: 'PUT IT IN THE KITTY', say: 'CHAMPIONS, AND THRIFTY. I MAY NEED TO SIT DOWN.', fx: [[FX.BUDGET, 40]] },
    ],
  },
  {
    id: 306, from: SENDER.CHAIR, mode: 'manager', on: 'season', big: true, w: 9,
    when: f => f.moved && f.from >= 0 && target(f),
    args: f => [f.club, f.from, f.objPos],
    text: (a, w) => [
      `WELCOME TO ${w.club(a[0])}! ${w.club(a[1])} SENT YOUR MUG ON. IN BITS.`,
      `I WANT ${want(a[2])}. NO PRESSURE. WELL, SOME.`,
    ],
    replies: [
      { t: 'I BROUGHT MY OWN GLUE', say: 'RESOURCEFUL. YOU AND MY WALLET WILL GET ON VERY WELL.' },
      { t: 'I WILL NEED A NEW MUG', say: 'I GOT YOU A SET, AND PUT THE CHANGE IN THE KITTY. DO NOT GET USED TO IT.', fx: [[FX.BUDGET, 15]] },
    ],
  },
  {
    id: 307, from: SENDER.FANS, mode: 'manager', on: 'season', big: true, w: 4,
    when: f => f.moved && f.from >= 0,
    args: f => [f.club, f.from],
    text: (a, w) => [
      `ALL OF ${w.club(a[0])} IS GLAD YOU CAME. WE WROTE YOU A SONG.`,
      `NOTHING RHYMES WITH ${w.club(a[1])}, SO WE MOSTLY HUM.`,
    ],
    replies: [
      { t: 'I LOVE IT ALREADY', say: 'YOU HAVE NOT HEARD THE TROMBONE SOLO. KEEP THAT THOUGHT.' },
      { t: 'SING WHEN WE WIN', say: 'WE SING WHEN WE LOSE AS WELL. IT IS JUST SLOWER.' },
    ],
  },
  {
    id: 308, from: SENDER.CHAIR, mode: 'manager', on: 'review', big: true, w: 7,
    when: f => f.met && !f.last && f.finalPos >= 1,
    args: f => [f.finalPos, f.objPos, f.season],
    text: a => [
      `${PLACE[a[0]]}! ${a[0] < a[1] ? 'BETTER THAN' : 'EXACTLY WHAT'} WE ASKED FOR. I CHECKED ON MY FINGERS.`,
      'ASK ME FOR SOMETHING. QUICKLY, BEFORE I CALM DOWN.',
    ],
    replies: [
      { t: 'MONEY FOR PLAYERS', say: 'DONE. OH, THAT STUNG. IS IT MEANT TO STING?', fx: [[FX.BUDGET, 35]] },
      { t: 'JUST A HANDSHAKE', say: 'A HANDSHAKE! FREE! YOU ARE THE BEST SIGNING I EVER MADE.' },
    ],
  },
  {
    id: 309, from: SENDER.CHAIR, mode: 'manager', on: 'review', big: true, w: 7,
    when: f => !f.met && !f.last && f.finalPos >= 1 && target(f),
    args: f => [f.finalPos, f.objPos, f.season],
    text: a => [
      `WE FINISHED ${PLACE[a[0]]}. THE BOARD WANTED ${want(a[1])}.`,
      'THE BOARD HAS GONE FOR A LONG WALK. WHAT SHALL I TELL THE BOARD?',
    ],
    replies: [
      { t: 'NEXT YEAR WILL BE BETTER', say: 'THAT IS WHAT I SAID ABOUT THE ROOF. ALL RIGHT. NEXT YEAR.' },
      { t: 'BLAME ME, NOT THE LADS', say: 'THAT IS A DECENT THING TO SAY. THE BOARD HAS COME HOME FOR TEA.' },
    ],
  },
  {
    id: 310, from: SENDER.CHAIR, mode: 'manager', on: 'review', big: true, w: 9,
    when: f => f.last,
    args: f => [f.club, f.season],
    text: (a, w) => [
      `SO THAT IS YOUR ${a[1]} SEASONS DONE. ${w.club(a[0])} WILL BE QUIET.`,
      'I AM NOT CRYING. I AM READING THE ELECTRICITY BILL.',
    ],
    replies: [
      { t: 'IT WAS WORTH EVERY MINUTE', say: 'IT WAS WORTH NEARLY EVERY PENNY, AND I DO NOT SAY THAT LIGHTLY.' },
      { t: 'LEAVE THE FLOODLIGHTS ON', say: 'FOR YOU, ALL NIGHT. WELL, UNTIL TEN.' },
    ],
  },

  // ---- what just happened: the board ------------------------------------------------------------
  {
    id: 311, from: SENDER.CHAIR, mode: 'manager', w: 7,
    when: f => week(f) && f.lossRun >= 3 && f.round <= 12,
    args: f => [f.lossRun],
    text: a => [
      `${a[0]} DEFEATS IN A ROW. I COUNT SHEEP AT NIGHT AND THEY LOSE TOO.`,
      'WIN ONE OF THE NEXT TWO AND I WILL FIND YOU SOMETHING EXTRA.',
    ],
    replies: [
      {
        t: 'YOU ARE ON', say: 'GOOD. IF NOT, I AM TAKING THE RADIATORS BACK.',
        bet: {
          k: BET.WIN, n: 2, need: 1,
          win: { say: 'A WIN! I SLEPT LIKE A BABY. HERE IS THE SOMETHING EXTRA.', fx: [[FX.BUDGET, 35]] },
          lose: { say: 'NO WIN. THE RADIATORS HAVE GONE. WEAR A JUMPER.', fx: [[FX.BUDGET, -15]] },
        },
      },
      { t: 'WE NEED TIME, NOT MONEY', say: 'TIME IS FREE. TAKE AS MUCH AS YOU LIKE. WITHIN REASON.' },
    ],
  },
  {
    id: 312, from: SENDER.FANS, mode: 'manager', w: 6,
    when: f => week(f) && f.top && f.lp >= 5 && !f.leagueDone,
    args: f => [f.lp],
    text: a => [
      `TOP OF THE LEAGUE AFTER ${a[0]} GAMES! WE CUT THE TABLE OUT OF THE PAPER.`,
      'IT IS ON THE CLUBHOUSE WALL WHERE THE FIRE EXITS USED TO BE LISTED.',
    ],
    replies: [
      { t: 'PUT IT IN A FRAME', say: 'IT IS IN THE GOOD FRAME. THE OLD MAYOR HAS GONE IN A DRAWER.' },
      { t: 'IT MEANS NOTHING YET', say: 'WE KNOW. WE ARE BEING VERY CALM. FOUR OF US HAVE TATTOOS.' },
    ],
  },
  {
    id: 313, from: SENDER.FANS, mode: 'manager', w: 6,
    when: f => week(f) && f.bottom && f.round <= 10,
    args: f => [f.lp],
    text: a => [
      `BOTTOM AFTER ${a[0]} GAMES, BUT WE DID THE SUMS. WE CAN STILL WIN THIS.`,
      'IT TAKES A LOT OF WINS AND SOME VERY LOCAL FLOODING.',
    ],
    replies: [
      { t: 'I LIKE YOUR SUMS', say: 'THANK YOU. PLEASE DO NOT SHOW THEM TO A TEACHER.' },
      { t: 'LET US START WITH ONE WIN', say: 'ONE WIN. RIGHT. WE WILL TELL THE FLOOD TO WAIT.' },
    ],
  },
  {
    id: 314, from: SENDER.CHAIR, mode: 'manager', w: 5,
    when: f => week(f) && target(f) && f.onTrack && f.lp >= 6 && f.round <= 12,
    args: f => [f.pos, f.objPos],
    text: a => [
      `WE ARE ${PLACE[a[0]]}. WE ASKED FOR ${want(a[1])}. I WHISTLED TODAY.`,
      'DO YOU WANT A SMALL THANK YOU NOW, OR A BIG ONE IF IT LASTS?',
    ],
    replies: [
      { t: 'NOW, PLEASE', say: 'I RESPECT THAT. I ALSO TAKE THE MONEY WHEN I SEE IT.', fx: [[FX.BUDGET, 15]] },
      {
        t: 'IT WILL LAST', say: 'STAY UNBEATEN FOR THREE, THEN, AND I OPEN THE GOOD WALLET.',
        bet: {
          k: BET.UNBEATEN, n: 3,
          win: { say: 'THREE UNBEATEN. THE GOOD WALLET IS OPEN. MIND THE MOTHS.', fx: [[FX.BUDGET, 45]] },
          lose: { say: 'BEATEN. THE GOOD WALLET IS SHUT AGAIN. IT DID CREAK, THOUGH.' },
        },
      },
    ],
  },
  {
    id: 315, from: SENDER.CHAIR, mode: 'manager', w: 5,
    when: f => week(f) && target(f) && !f.onTrack && f.pos > f.objPos && f.lp >= 6 && !f.leagueDone && f.lossRun < 3,
    args: f => [f.pos, f.objPos],
    text: a => [
      `${PLACE[a[0]]}? I WROTE ${want(a[1])} ON THE CALENDAR. IN PEN.`,
      'PLEASE TELL ME THERE IS A PLAN.',
    ],
    replies: [
      { t: 'THERE IS A PLAN', say: 'WONDERFUL. IS IT WRITTEN DOWN? NO, DO NOT TELL ME.' },
      { t: 'EXTRA TRAINING IS THE PLAN', say: 'I LIKE IT. HERE IS SOMETHING FOR CONES. THE LADS LOOK TIRED ALREADY.', fx: [[FX.BUDGET, 20], [FX.FIT, -8]] },
    ],
  },
  {
    id: 316, from: SENDER.CHAIR, mode: 'manager', w: 5,
    when: f => week(f) && f.budget >= 0 && f.budget <= 90,
    args: f => [f.budget],
    text: a => [
      `I OPENED THE CLUB SAFE. $${a[0]}K AND HALF A SANDWICH.`,
      'A DOG SHOW HAS OFFERED TO HIRE THE PITCH. SHALL WE?',
    ],
    replies: [
      { t: 'LET THE DOGS IN', say: 'PAID IN FULL. THE LADS TRAINED IN THE CAR PARK. A POODLE WON.', fx: [[FX.BUDGET, 40], [FX.FIT, -6]] },
      { t: 'NOT ON MY PITCH', say: 'AS YOU WISH. THEN WE LIVE ON THE SANDWICH.' },
    ],
  },
  {
    id: 317, from: SENDER.CHAIR, mode: 'manager', w: 4,
    when: f => week(f) && f.budget >= 1200 && f.budget <= 9999 && f.round <= 11,
    args: f => [f.budget],
    text: a => [
      `THERE IS $${a[0]}K IN THE BANK. IT KEEPS LOOKING AT ME.`,
      'A MAN HAS OFFERED ME A CLOCK TOWER. ONE CAREFUL OWNER.',
    ],
    replies: [
      { t: 'BUY THE CLOCK TOWER', say: 'REALLY? NOBODY HAS EVER SAID YES TO ME BEFORE.', fx: [[FX.BUDGET, -30]], then: { id: 351, in: 4 } },
      { t: 'STEP AWAY FROM THE CLOCK', say: 'YOU SOUND JUST LIKE MY WIFE. SHE IS USUALLY RIGHT TOO.' },
    ],
  },

  // ---- what just happened: the physio and the scout -------------------------------------------
  {
    id: 318, from: SENDER.PHYSIO, mode: 'manager', w: 7,
    when: f => week(f) && f.injured >= 2,
    args: f => [f.injured],
    text: a => [
      `${a[0]} OUT INJURED. I AM DOWN TO ONE BANDAGE AND WE ARE TAKING TURNS.`,
      'I DID SAY THIS WOULD HAPPEN. I SAY IT EVERY MORNING.',
    ],
    replies: [
      { t: 'BUY WHATEVER YOU NEED', say: 'REAL BANDAGES. A WORKING LAMP. I DO NOT KNOW WHAT TO COMPLAIN ABOUT.', fx: [[FX.BUDGET, -25], [FX.FIT, 10]] },
      { t: 'MAKE DO FOR NOW', say: 'I WILL CUT UP THE CORNER FLAGS. THEY WERE GLOOMY ANYWAY.' },
    ],
  },
  {
    id: 319, from: SENDER.PHYSIO, mode: 'manager', w: 4,
    when: f => week(f) && f.tired >= 2 && f.round >= 2 && f.round <= 14,
    args: f => [f.tired],
    text: a => [
      `${a[0]} OF YOUR STARTERS ARE WORN OUT. ONE FELL ASLEEP IN HIS SOUP.`,
      'I GOT HIM OUT IN TIME. IT WAS TOMATO.',
    ],
    replies: [
      { t: 'A DAY OFF FOR EVERYONE', say: 'THEY HAVE GONE ALREADY. I HAVE NEVER SEEN THEM RUN SO FAST.', fx: [[FX.FIT, 5]] },
      { t: 'ICE BATHS, THE LOT OF THEM', say: 'THE ICE MAN SENT A BILL. THE SCREAMING IS FREE.', fx: [[FX.BUDGET, -20], [FX.FIT, 13]] },
    ],
  },
  {
    id: 320, from: SENDER.SCOUT, mode: 'manager', w: 7,
    when: f => f.window && f.round >= 1 && f.round <= 11,
    text: () => [
      'THE WINDOW IS OPEN AND I AM ON A FERRY. THE TWO ARE NOT CONNECTED.',
      'HEARD ABOUT A LAD WHO RUNS LIKE THE WIND. ONE MORE TICKET?',
    ],
    replies: [
      { t: 'GO AND SEE HIM', say: 'BRILLIANT. HE TRAINS IN A FIELD, APPARENTLY. ON HIS OWN.', fx: [[FX.BUDGET, -10]], then: { id: 352, in: 3 } },
      { t: 'COME HOME', say: 'I WOULD LOVE TO. WHICH WAY DOES THIS FERRY GO?' },
    ],
  },
  {
    id: 321, from: SENDER.SCOUT, mode: 'manager', w: 4,
    when: f => week(f) && f.kid >= 0,
    args: f => [f.kid],
    text: (a, w) => [
      `SAW ${w.pl(a[0])} STARTED. I AM VERY PROUD. I TOLD THE WHOLE CARAVAN PARK.`,
      'I FOUND HIM KICKING A TURNIP AT A BARN. HE NEVER MISSED THE BARN.',
    ],
    replies: [
      { t: 'HE EARNED HIS PLACE', say: 'I WILL TELL THE TURNIP. IT GAVE UP A LOT FOR HIM.' },
      { t: 'FIND ME ANOTHER ONE', say: 'I AM OUTSIDE A BARN NOW. NO PLAYERS, BUT THE TURNIPS ARE SUPERB.' },
    ],
  },

  // ---- what just happened: the players --------------------------------------------------------
  {
    id: 322, from: SENDER.MATE, mode: 'manager', w: 9,
    when: f => week(f) && f.scorer >= 0 && f.scorerGoals >= 3 && f.round <= 13,
    args: f => [f.scorer, f.opp, f.scorerGoals],
    text: (a, w) => [
      `${a[2]} AGAINST ${w.club(a[1])}, GAFFER! I KEPT THE BALL. IT HAS ITS OWN PILLOW.`,
      'THE LADS SAY WE CAN GET FIVE MORE IN THE NEXT TWO. CHIPS ON YOU?',
    ],
    replies: [
      {
        t: 'FIVE GOALS, THEN CHIPS', say: 'HE SAID YES, LADS! FIVE IN TWO! NO CHIPS MEANS LAPS, FAIR ENOUGH.',
        bet: {
          k: BET.GOALS, n: 2, need: 5,
          win: { say: 'FIVE! LARGE CHIPS, GAFFER. AND A PICKLED EGG FOR THE BALL.', fx: [[FX.BUDGET, -5], [FX.FIT, 12]] },
          lose: { say: 'NOT FIVE. WE ARE DOING THE LAPS. THE BALL IS WATCHING US.', fx: [[FX.FIT, -5]] },
        },
      },
      { t: 'GIVE THE BALL BACK', say: 'I CANNOT, GAFFER. IT HAS ONLY JUST SETTLED.' },
    ],
  },
  {
    id: 323, from: SENDER.MATE, mode: 'manager', w: 5,
    when: f => week(f) && f.star >= 0 && f.starRating >= 85 && f.res === 1 && f.round <= 13,
    args: f => [f.star, f.opp],
    text: (a, w) => [
      `BEST PLAYER AGAINST ${w.club(a[1])}. MY MUM SAID SO, AND SHE IS STRICT.`,
      'ANY CHANCE OF MY OWN PARKING SPACE, GAFFER?',
    ],
    replies: [
      { t: 'YOU COME ON THE BUS', say: 'IT IS NOT ABOUT PARKING. IT IS ABOUT RESPECT. AND MY COUSIN HAS A VAN.' },
      { t: 'USE THE CHAIRMAN\'S', say: 'SERIOUSLY? YOU ARE THE BEST. HE WILL NOT EVEN NOTICE.', then: { id: 353, in: 2 } },
    ],
  },
  {
    id: 324, from: SENDER.MATE, mode: 'manager', w: 5,
    when: f => week(f) && f.res === -1 && f.ga >= 3 && f.flop >= 0 && f.flop !== f.star && f.flop !== f.scorer,
    args: f => [f.flop, f.opp],
    text: (a, w) => [
      `SORRY ABOUT ${w.club(a[1])}, GAFFER. MY BOOTS WERE ON THE WRONG FEET.`,
      'NOBODY SAID ANYTHING. I THINK THEY WERE BEING POLITE.',
    ],
    replies: [
      { t: 'HEAD UP. IT HAPPENS', say: 'THANKS, GAFFER. I HAVE WRITTEN L AND R ON THEM. IN PENCIL.' },
      { t: 'TRAINING AT SIX. SHARP', say: 'SIX AT NIGHT? GAFFER? PLEASE SAY SIX AT NIGHT.' },
    ],
  },
  {
    id: 325, from: SENDER.MATE, mode: 'manager', w: 6,
    when: f => week(f) && f.hurt >= 0,
    args: f => [f.hurt],
    text: () => [
      'PHYSIO SAYS I AM OUT FOR A BIT. HE ALSO SAYS THE SUN WILL GO OUT.',
      'CAN I SELL THE RAFFLE TICKETS WHILE I MEND? I AM SO BORED.',
    ],
    replies: [
      { t: 'THE RAFFLE IS YOURS', say: 'SOLD THE LOT! I WON IT AS WELL. IS THAT ALLOWED?', fx: [[FX.BUDGET, 10]] },
      { t: 'FEET UP AND STAY THERE', say: 'FINE. I AM ON PART NINE OF A SHOW ABOUT CANALS. SEND HELP.' },
    ],
  },
  {
    id: 326, from: SENDER.MATE, mode: 'manager', w: 4,
    when: f => week(f) && f.topGun >= 0 && f.topGunGoals >= 7 && f.round >= 6,
    args: f => [f.topGun, f.topGunGoals],
    text: a => [
      `THAT IS ${a[1]} GOALS THIS SEASON, GAFFER. CAN WE TALK ABOUT MY SONG?`,
      'THE FANS SING IT TO THE TUNE OF A SOFA ADVERT.',
    ],
    replies: [
      { t: 'I WILL PAY FOR A NEW ONE', say: 'IT HAS A KEY CHANGE! I RAN HOME, GAFFER. WE ALL RAN HOME.', fx: [[FX.BUDGET, -15], [FX.FIT, 8]] },
      { t: 'IT IS A LOVELY SOFA', say: 'IT IS HALF PRICE UNTIL MONDAY. I KNOW ALL THE WORDS NOW.' },
    ],
  },

  // ---- what just happened: the supporters -------------------------------------------------------
  {
    id: 327, from: SENDER.FANS, mode: 'manager', w: 7,
    when: f => week(f) && f.thrash && f.round <= 12,
    args: f => [f.opp, f.gf, f.ga],
    text: (a, w) => [
      `${a[1]}-${a[2]}! POOR ${w.club(a[0])}. WE RAN OUT OF SONGS AND SANG A MENU.`,
      'THE LOCAL SHOPS WILL SPONSOR SIX GOALS IN THREE GAMES. SHALL WE?',
    ],
    replies: [
      {
        t: 'SIGN THE SHOPS UP', say: 'THE BUTCHER IS IN. THE BAKER IS IN. THE FLORIST WANTS HEADERS.',
        bet: {
          k: BET.GOALS, n: 3, need: 6,
          win: { say: 'SIX GOALS! THE SHOPS PAID UP. THE BUTCHER PAID PARTLY IN HAM.', fx: [[FX.BUDGET, 45]] },
          lose: { say: 'NOT QUITE SIX. THE FLORIST SENT A CARD. IT WAS VERY TASTEFUL.' },
        },
      },
      { t: 'JUST ENJOY THIS ONE', say: 'WE ARE. WE HAVE STARTED ON THE PUDDINGS.' },
    ],
  },
  {
    id: 328, from: SENDER.FANS, mode: 'manager', w: 7,
    when: f => week(f) && f.hammered && f.round <= 12,
    args: f => [f.opp, f.gf, f.ga],
    text: (a, w) => [
      `${a[1]}-${a[2]} TO ${w.club(a[0])}. WE STAYED TO THE END, OUT OF LOVE.`,
      'ALSO THE CAR PARK GATE WAS STUCK.',
    ],
    replies: [
      { t: 'PIES ARE ON THE CLUB', say: 'THAT IS KIND. GERALD HAD FOUR. WE WILL NOT FORGET THIS.', fx: [[FX.BUDGET, -15]], then: { id: 354, in: 4 } },
      { t: 'WE WILL PUT IT RIGHT', say: 'WE KNOW YOU WILL. SAME SEATS, SAME FLASKS. SEE YOU THERE.' },
    ],
  },
  {
    id: 330, from: SENDER.FANS, mode: 'manager', w: 6,
    when: f => week(f) && f.unbeatenRun >= 4 && f.round >= 3,
    args: f => [f.unbeatenRun],
    text: a => [
      `UNBEATEN IN ${a[0]}! WE ARE MAKING A BANNER THAT SAYS 'COME ON YOU LADS'.`,
      'IT WILL BE 40 FEET LONG, OR 10 IF NOBODY HELPS WITH THE CLOTH.',
    ],
    replies: [
      { t: 'THE CLUB WILL CHIP IN', say: '40 FEET! THE LADS SAW IT AND ALL STOOD UP STRAIGHTER.', fx: [[FX.BUDGET, -20], [FX.FIT, 9]] },
      { t: '10 FEET IS PLENTY', say: 'IT IS FINISHED. IT SAYS \'COME O\'. IT IS STILL QUITE MOVING.' },
    ],
  },

  // ---- what just happened: the reporter -----------------------------------------------------------
  {
    id: 329, from: SENDER.PRESS, mode: 'manager', w: 8,
    when: f => week(f) && f.upset && f.round <= 14,
    args: f => [f.opp],
    text: (a, w) => [
      `NOBODY GAVE YOU A CHANCE AGAINST ${w.club(a[0])}. I SAID SO IN PRINT.`,
      'I SAID IF YOU WON I WOULD EAT THE PAPER. CAN WE DISCUSS THAT?',
    ],
    replies: [
      {
        t: 'WIN AGAIN AND YOU EAT IT', say: 'DEAL. NEXT MATCH. IF YOU DO NOT WIN, WE NEVER SPEAK OF IT.',
        bet: {
          k: BET.WIN, n: 1, need: 1,
          win: { say: 'I ATE THE SPORT AND HALF THE WEATHER. PEOPLE PAID THE CLUB TO WATCH.', fx: [[FX.BUDGET, 35]] },
          lose: { say: 'NO WIN, NO LUNCH. I HAD EVEN MADE GRAVY.' },
        },
      },
      { t: 'WE ALWAYS BELIEVED', say: 'LOVELY. I HAVE THAT ONE ALREADY TYPED. I JUST CHANGE THE NAME.' },
    ],
  },
  {
    id: 331, from: SENDER.PRESS, mode: 'manager', w: 7,
    when: f => week(f) && f.shock,
    args: f => [f.opp],
    text: (a, w) => [
      `BEATEN BY ${w.club(a[0])}! MY HEADLINE IS JUST 'OOPS'.`,
      'UNLESS YOU HAVE ANYTHING BETTER?',
    ],
    replies: [
      { t: 'WE WERE UNLUCKY', say: '\'UNLUCKY OOPS\'. YES. THAT HAS A RING TO IT.' },
      { t: 'NO EXCUSES FROM ME', say: 'HONEST. DIGNIFIED. IT WILL NEVER SELL. PAGE NINE.' },
    ],
  },
  {
    id: 332, from: SENDER.PRESS, mode: 'manager', w: 6,
    when: f => week(f) && f.cupOut,
    args: f => [f.opp],
    text: (a, w) => [
      `OUT OF THE CUP, THEN. ${w.club(a[0])} GO THROUGH.`,
      'ARE YOU NOW FREE TO CONCENTRATE ON THE LEAGUE? I NEED A YES OR NO.',
    ],
    replies: [
      { t: 'YES. THE LEAGUE IT IS', say: 'YOU ARE THE 400TH MANAGER TO TELL ME THAT. THERE IS A BADGE.' },
      { t: 'NO. I WANTED THAT CUP', say: 'NOW THAT IS A QUOTE. MY EDITOR HAD TO LOOK OUT OF THE WINDOW.' },
    ],
  },
  {
    id: 333, from: SENDER.PRESS, mode: 'manager', w: 6,
    when: f => week(f) && f.winRun >= 3 && f.round <= 13,
    args: f => [f.winRun],
    text: a => [
      `${a[0]} WINS IN A ROW. MY READERS WANT THE SECRET. IS IT PORRIDGE?`,
      'I HAVE ALREADY DRAWN THE PORRIDGE.',
    ],
    replies: [
      { t: 'FINE. IT IS PORRIDGE', say: 'THE OAT PEOPLE ARE THRILLED. THEY HAVE SENT THE CLUB A CHEQUE.', fx: [[FX.BUDGET, 10]] },
      {
        t: 'IT IS OUR DEFENCE', say: 'IS IT? ONE CLEAN SHEET IN TWO, OR THE CLUB BUYS A FULL PAGE ADVERT.',
        bet: {
          k: BET.CLEAN, n: 2, need: 1,
          win: { say: 'A CLEAN SHEET. YOU WIN. THE PAPER PAYS, AND I RUB OUT THE PORRIDGE.', fx: [[FX.BUDGET, 40]] },
          lose: { say: 'NO CLEAN SHEET. YOUR ADVERT IS IN, NEXT TO THE USED TRACTORS.', fx: [[FX.BUDGET, -20]] },
        },
      },
    ],
  },
  {
    id: 335, from: SENDER.PHYSIO, mode: 'manager', w: 7,
    when: f => week(f) && f.pens && f.res === 1 && !f.cupWon,
    args: f => [f.opp],
    text: (a, w) => [
      `PENALTIES AGAINST ${w.club(a[0])}. I WATCHED FROM INSIDE THE KIT BASKET.`,
      'DID WE WIN? NOBODY HAS COME TO TELL ME.',
    ],
    replies: [
      { t: 'WE WON. COME OUT', say: 'WE WON? OH. THAT MEANS ANOTHER ROUND. I WILL STAY IN HERE.' },
      { t: 'STAY THERE, IT IS SAFER', say: 'I THOUGHT SO. IT IS QUITE NICE. SOMEONE HAS LEFT A BANANA.' },
    ],
  },

  // ---- life at the club (the quiet weeks) -----------------------------------------------------------
  {
    id: 340, from: SENDER.CHAIR, mode: 'manager', w: 2,
    when: f => week(f) && f.round >= 2 && f.round <= 11,
    text: () => [
      'A SMALL FAVOUR. MY NEPHEW WOULD LIKE A TRIAL. HE IS VERY KEEN.',
      'HE HAS HIS OWN BOOTS. WELL, BOOT.',
    ],
    replies: [
      { t: 'SEND HIM DOWN', say: 'YOU ARE A SAINT. HE IS HOPPING TO THE BUS STOP NOW.', then: { id: 350, in: 3 } },
      { t: 'IS HE ANY GOOD?', say: 'HE IS MY SISTER\'S BOY. PLEASE DO NOT MAKE ME ANSWER THAT.' },
    ],
  },
  {
    id: 341, from: SENDER.CHAIR, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 2 && f.round >= 1,
    text: () => [
      'MARGARET THE TEA LADY HAS RETIRED. 41 YEARS. THE URN IS IN SHOCK.',
      'SHE SAYS NO FUSS, IN THE VOICE THAT MEANS FUSS.',
    ],
    replies: [
      { t: 'GIVE HER A PROPER PARTY', say: 'THE LADS SANG. SHE TOLD THEM TO WIPE THEIR FEET. NOT A DRY EYE.', fx: [[FX.BUDGET, -15], [FX.FIT, 7]] },
      { t: 'WHO MAKES THE TEA NOW?', say: 'I DO. WE HAVE HAD COMPLAINTS. ONE WAS FROM THE KETTLE.' },
    ],
  },
  {
    id: 342, from: SENDER.PHYSIO, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 2 && f.round <= 11,
    text: () => [
      'MOLES. ON THE PITCH. ELEVEN HILLS SINCE BREAKFAST.',
      'SOMEBODY WILL GO DOWN A HOLE AND I WILL HAVE TO GO IN AFTER HIM.',
    ],
    replies: [
      { t: 'CALL A MOLE CATCHER', say: 'HE CAME WITH A TRUMPET. I DID NOT ASK. THE LADS SLEPT WELL, THOUGH.', fx: [[FX.BUDGET, -15], [FX.FIT, 6]] },
      { t: 'WE PLAY AROUND THEM', say: 'THE MOLES HAVE NOT SEEN THE TACTICS BOARD, BUT ALL RIGHT.', then: { id: 355, in: 4 } },
    ],
  },
  {
    id: 343, from: SENDER.CHAIR, mode: 'manager', w: 2,
    when: f => week(f) && f.round >= 3,
    text: () => [
      'THE TEAM BUS FAILED ITS TEST. THE LIST OF FAULTS CAME IN TWO ENVELOPES.',
      'ON THE BRIGHT SIDE, THE ASHTRAY PASSED.',
    ],
    replies: [
      { t: 'MEND IT PROPERLY', say: 'IT HAS SEATS NOW. THE LADS HAVE STOPPED ARRIVING FOLDED.', fx: [[FX.BUDGET, -25], [FX.FIT, 10]] },
      { t: 'WE CAN TAKE THE TRAIN', say: 'THE TRAIN WAS OFF. THEY SENT A REPLACEMENT BUS. IT WAS OUR BUS.' },
    ],
  },
  {
    id: 344, from: SENDER.FANS, mode: 'manager', w: 2,
    when: f => week(f) && f.round >= 1,
    text: () => [
      'QUIZ NIGHT IS FRIDAY AND FIRST PRIZE HAS GONE OFF. IT WAS A TROUT.',
      'COULD YOU HELP US WITH ANOTHER ONE?',
    ],
    replies: [
      { t: 'A SIGNED SHIRT', say: 'TICKETS FLEW OUT. HERE IS THE CLUB\'S SHARE. IT SMELLS A BIT OF TROUT.', fx: [[FX.BUDGET, 10]] },
      { t: 'DINNER WITH ME', say: 'VERY KIND. WE HAVE MADE IT THIRD PRIZE, SO AS NOT TO PANIC PEOPLE.' },
    ],
  },
  {
    id: 345, from: SENDER.SCOUT, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 2,
    text: () => [
      'I AM SOMEWHERE UP NORTH. A GOAT ATE THE MAP. IT IS A LONG STORY.',
      'LOVELY FIRST TOUCH, THE GOAT.',
    ],
    replies: [
      { t: 'ASK THE GOAT THE WAY', say: 'HE SAYS LEFT. HE SAID LEFT LAST TIME.' },
      { t: 'I WILL SEND A TAXI', say: 'BLESS YOU. IT IS A TWO SEATER, SO THE GOAT IS ON MY KNEE.', fx: [[FX.BUDGET, -5]] },
    ],
  },
  {
    id: 346, from: SENDER.CHAIR, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 3,
    text: () => [
      'THE FLOODLIGHT BILL CAME. I READ IT BY CANDLE, AS A PROTEST.',
      'COULD THE LADS TRAIN IN THE DARK? THEY KNOW WHERE THE GOALS ARE.',
    ],
    replies: [
      { t: 'ONE WEEK OF MOONLIGHT', say: 'THE MOON NEVER SENDS A BILL. SORRY ABOUT THE SHINS.', fx: [[FX.BUDGET, 25], [FX.FIT, -7]] },
      { t: 'THE LIGHTS STAY ON', say: 'VERY WELL. BUT I AM UNPLUGGING THE FRIDGE. EAT THE YOGHURTS.' },
    ],
  },
  {
    id: 348, from: SENDER.PRESS, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 3 && f.round >= 1,
    text: () => [
      'SLOW NEWS WEEK. WHAT IS YOUR FAVOURITE BISCUIT? THE TOWN MUST KNOW.',
    ],
    replies: [
      { t: 'GINGER NUT', say: 'TOUGH. HARD TO BREAK DOWN. I CAN GET 600 WORDS OUT OF THAT.' },
      { t: 'NO COMMENT', say: '\'MANAGER REFUSES TO RULE OUT SHORTBREAD\'. FRONT PAGE.' },
    ],
  },
  {
    id: 357, from: SENDER.CHAIR, mode: 'manager', w: 3,
    when: f => week(f) && f.season >= 5 && f.round >= 1,
    text: () => [
      'I HAVE BEEN OFFERED A STATUE OF YOU. HALF PRICE.',
      'THE SNAG IS THAT IT HAS SOMEBODY ELSE\'S HEAD.',
    ],
    replies: [
      { t: 'PUT A HAT ON IT', say: 'HAT FITTED. FROM BEHIND, IN FOG, IT IS UNCANNY.', fx: [[FX.BUDGET, -15]] },
      { t: 'STATUES ARE FOR PIGEONS', say: 'THE PIGEONS WILL BE GUTTED. I HAD ALREADY TOLD THEM.' },
    ],
  },
  {
    id: 359, from: SENDER.SCOUT, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 4,
    text: () => [
      'WRITING FROM A LIGHTHOUSE. THE KEEPER IS HUGE AND NEVER LEAVES HIS LINE.',
    ],
    replies: [
      { t: 'SIGN HIM', say: 'HE SAYS SATURDAYS ARE DIFFICULT. SHIPS, MOSTLY.' },
      { t: 'COME DOWN FROM THERE', say: 'THERE ARE 312 STEPS AND I HAVE ONLY JUST SAT DOWN.' },
    ],
  },

  {
    id: 347, from: SENDER.PHYSIO, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 4 && f.round >= 1,
    text: () => [
      'I WENT ON A YOGA COURSE. IT WILL NOT HELP, BUT NOTHING ELSE HAS.',
      'SHALL I TEACH THE LADS?',
    ],
    replies: [
      { t: 'BOOK THE CHURCH HALL', say: 'THEY CAN ALL TOUCH THEIR TOES. TWO OF THEM CANNOT STOP.', fx: [[FX.BUDGET, -10], [FX.FIT, 9]] },
      { t: 'NOT BEFORE A MATCH', say: 'AS YOU LIKE. I WILL BE HERE WITH MY FOOT BEHIND MY EAR.' },
    ],
  },
  {
    id: 349, from: SENDER.FANS, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 5,
    text: () => [
      'WE HAVE NAMED THE NEW PIE AFTER YOU. IT IS MOSTLY GRAVY.',
      'IT IS A COMPLIMENT. YOU SHOULD SEE WHAT WE CALLED THE SALAD.',
    ],
    replies: [
      { t: 'THE CLUB WANTS A SLICE', say: 'FAIR. HERE IS THE CLUB\'S CUT. YOU OUTSOLD THE SAUSAGE.', fx: [[FX.BUDGET, 15]] },
      { t: 'WHAT ELSE IS IN IT?', say: 'WE TOOK A VOTE AND DECIDED NOT TO ASK.' },
    ],
  },
  {
    id: 356, from: SENDER.FANS, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 4,
    text: () => [
      'WE DUG UP THE CLUB\'S TIME CAPSULE. IT HAD A SCARF, A SPOON AND A NOTE.',
      'THE NOTE SAYS \'SORRY ABOUT THE DRAINS\'.',
    ],
    replies: [
      { t: 'PUT IT ALL ON SHOW', say: 'DONE. PEOPLE PAID TO SEE THE SPOON. NOBODY CAN EXPLAIN IT.', fx: [[FX.BUDGET, 10]] },
      { t: 'WHAT DRAINS?', say: 'WE WERE HOPING YOU KNEW. PLEASE DO NOT RUN THE SHOWERS.' },
    ],
  },
  {
    id: 358, from: SENDER.PRESS, mode: 'manager', w: 2,
    when: f => week(f) && f.season >= 5 && f.round >= 2,
    text: () => [
      'I AM WRITING A BOOK ABOUT YOU. CHAPTER ONE IS THE WEATHER.',
      'WHAT SHOULD I CALL IT?',
    ],
    replies: [
      { t: 'CALL IT \'FIVE A SIDE\'', say: 'CLEVER. MY AUNT HAS ORDERED TWO. THAT MAKES TWO.' },
      { t: 'CALL IT OFF', say: '\'CALL IT OFF\'. BRILLIANT. MOODY. THE PRINTER LOVES IT.' },
    ],
  },

  // ---- follow-ups (sent by a reply's `then`, with the args of the message they follow) --------------
  {
    id: 350, from: SENDER.PHYSIO, mode: 'manager', follow: true,   // 340: the nephew's trial
    text: () => [
      'THE CHAIRMAN\'S NEPHEW HAD HIS TRIAL. HE TACKLED THE GROUNDSMAN. TWICE.',
      'WHAT DO WE TELL THE FAMILY?',
    ],
    replies: [
      { t: 'PUT HIM ON THE CAR PARK', say: 'HE LOVES IT. HE HAS A WHISTLE. TAKINGS ARE UP. PEOPLE ARE SCARED.', fx: [[FX.BUDGET, 15]] },
      { t: 'HE CAN TRAIN WITH US', say: 'THE CHAIRMAN WEPT AND GAVE US A CHEQUE. I HAVE ORDERED SHIN PADS.', fx: [[FX.BUDGET, 35], [FX.FIT, -6]] },
    ],
  },
  {
    id: 351, from: SENDER.CHAIR, mode: 'manager', follow: true,   // 317: the clock tower
    text: () => [
      'THE CLOCK TOWER IS UP! IT RUNS 20 MINUTES FAST AND BONGS AT RANDOM.',
      'PEOPLE ARE COMING FROM MILES AWAY TO LAUGH AT IT.',
    ],
    replies: [
      { t: 'SELL THEM TICKETS', say: 'I TOLD MY WIFE IT WOULD PAY. SHE HAS ASKED TO SEE THAT IN WRITING.', fx: [[FX.BUDGET, 50]] },
      { t: 'END TRAINING BY IT', say: '20 MINUTES EARLY EVERY DAY? THE LADS HAVE KISSED THE CLOCK.', fx: [[FX.FIT, 12]] },
    ],
  },
  {
    id: 352, from: SENDER.SCOUT, mode: 'manager', follow: true,   // 320: the lad who runs like the wind
    text: () => [
      'THAT LAD WHO RUNS LIKE THE WIND. SMALL SNAG. HE IS A GREYHOUND.',
      'HE DID WIN A CHEQUE AT THE COUNTY SHOW, THOUGH.',
    ],
    replies: [
      { t: 'BANK THE CHEQUE', say: 'DONE. HE SIGNED IT HIMSELF. LOVELY PAW.', fx: [[FX.BUDGET, 30]] },
      { t: 'SIGN HIM ANYWAY', say: 'HE FAILED THE MEDICAL. HE ATE THE MEDICAL. GREAT RUNNING PARTNER, THOUGH.', fx: [[FX.FIT, 8]] },
    ],
  },
  {
    id: 353, from: SENDER.CHAIR, mode: 'manager', follow: true,   // 323: his parking space (a[0]: the player)
    text: (a, w) => [
      'THERE HAS BEEN A VAN IN MY PARKING SPACE ALL WEEK. IT SAYS \'EELS\'.',
      `${w.pl(a[0]) || 'THE DRIVER'} SAYS YOU SAID HE COULD.`,
    ],
    replies: [
      { t: 'I MAY HAVE SAID THAT', say: 'HONEST, AT LEAST. I HAVE FINED THE CLUB. I AM ALSO THE CLUB.', fx: [[FX.BUDGET, -5]] },
      { t: 'I HAVE NEVER MET HIM', say: 'YOU ARE HUGGING HIM ON THE CLUB CALENDAR. YOU ARE MARCH.' },
    ],
  },
  {
    id: 354, from: SENDER.FANS, mode: 'manager', follow: true,   // 328: the pies (a[0]: the club)
    text: (a, w) => [
      `THE PIES AFTER ${w.club(a[0]) || 'THAT DEFEAT'}? WE PASSED A HAT ROUND FOR YOU.`,
      'IT IS NOT A FORTUNE, BUT IT WAS A BIG HAT.',
    ],
    replies: [
      { t: 'YOU ARE THE BEST OF US', say: 'STOP IT. GERALD HAS GONE AGAIN. SPEND IT ON A LEFT FOOT.', fx: [[FX.BUDGET, 35]] },
      { t: 'SPEND IT ON THE LADS', say: 'STEAK AND MASH FOR THE WHOLE SQUAD. GERALD DID THE GRAVY.', fx: [[FX.FIT, 12]] },
    ],
  },
  {
    id: 355, from: SENDER.PHYSIO, mode: 'manager', follow: true,   // 342: the moles
    text: () => [
      'THE MOLES ARE BACK, AND THEY HAVE BROUGHT FRIENDS.',
      'ONE CAME UP IN THE CENTRE CIRCLE. IT GOT A ROUND OF APPLAUSE.',
    ],
    replies: [
      { t: 'MAKE HIM THE MASCOT', say: 'THE MOLE SCARVES HAVE SOLD OUT. TWO LADS HAVE TURNED AN ANKLE.', fx: [[FX.BUDGET, 30], [FX.FIT, -5]] },
      { t: 'NOW CALL THE MOLE CATCHER', say: 'HE SAYS HE WARNED US. HE HAS NEVER MET US.', fx: [[FX.BUDGET, -15], [FX.FIT, 6]] },
    ],
  },

  // ---- once a season (the words change with the season, a[0]) -------------------------------------
  {
    id: 360, from: SENDER.PRESS, mode: 'manager', on: 'season', once: false, w: 6,
    when: f => !f.moved && f.season >= 2,
    args: f => [f.season, f.club],
    text: (a, w) => [
      a[0] === 2 ? `PREVIEW TIME. I TIP ${w.club(a[1])} TO FINISH SOMEWHERE IN THE TABLE.`
        : a[0] === 3 ? 'LAST PREVIEW I GOT ALL EIGHT PLACES WRONG. THAT TAKES SKILL.'
          : a[0] === 4 ? 'THE EDITOR HAS BANNED MY CRYSTAL BALL. I MUST NOW ASK PEOPLE.'
            : 'SEASON 5. MY PREVIEW SAYS YOU LOOK OLDER. IT IS MEANT KINDLY.',
      a[0] === 5 ? 'ONE LAST TIME: WHERE WILL YOU FINISH?' : 'SO, WHERE WILL YOU FINISH THIS YEAR?',
    ],
    replies: [
      { t: 'TOP. PRINT IT', say: 'PRINTED. I USED THE BIG LETTERS. WE ONLY HAVE ONE SET.' },
      { t: 'ONE GAME AT A TIME', say: 'I HAVE A RUBBER STAMP FOR THAT ONE. IT SAVES INK.' },
    ],
  },
  {
    id: 361, from: SENDER.FANS, mode: 'manager', on: 'review', once: false, w: 5,
    when: f => !f.last,
    args: f => [f.season],
    text: a => [
      a[0] === 1 ? 'AWARDS NIGHT! PLAYER OF THE YEAR WAS A TIE, SO THE GROUNDSMAN WON.'
        : a[0] === 2 ? 'AWARDS NIGHT! BEST AWAY DAY: WHEN THE COACH WENT TO THE SEASIDE.'
          : a[0] === 3 ? 'AWARDS NIGHT! BEST MOMENT: THE DOG ON THE PITCH. YOU CAME THIRD.'
            : 'AWARDS NIGHT! THE TROPHY SNAPPED, SO THERE ARE NOW TWO WINNERS.',
      'WILL YOU SAY A FEW WORDS? LAST TIME SOMEBODY SAID A LOT OF WORDS.',
    ],
    replies: [
      { t: 'I WILL KEEP IT SHORT', say: 'YOU SAID \'THANKS, BUFFET IS OPEN\'. PEOPLE STOOD ON CHAIRS.' },
      { t: 'THE BUFFET IS ON THE CLUB', say: 'SAUSAGE ROLLS FOR ALL! THE RAFFLE PAID FOR SOME. YOU ARE A LEGEND.', fx: [[FX.BUDGET, -10]] },
    ],
  },
  {
    id: 362, from: SENDER.PHYSIO, mode: 'manager', once: false, w: 3,
    when: f => week(f) && f.round >= 6 && f.round <= 9,
    args: f => [f.season],
    text: a => [
      a[0] === 1 ? 'HALFWAY REPORT. NOBODY HAS THE PLAGUE. YET.'
        : a[0] === 2 ? 'HALFWAY REPORT. TWELVE ACHES, NINE NIGGLES AND A BROKEN HEART.'
          : a[0] === 3 ? 'HALFWAY REPORT. THE KNEES ARE BAD, BUT THE SHINS STARTED IT.'
            : a[0] === 4 ? 'HALFWAY REPORT. I NO LONGER WRITE IT DOWN. IT UPSET THE PEN.'
              : 'HALFWAY REPORT. SOMEBODY SNEEZED. I HAVE CLOSED THE EAST WING.',
      'DO YOU WANT A GENTLE WEEK OR A HARD ONE?',
    ],
    replies: [
      { t: 'GENTLE. LET THEM REST', say: 'WISE. I HAVE TUCKED THEM IN MYSELF.', fx: [[FX.FIT, 6]] },
      { t: 'HARD. UP THE HILL', say: 'THE CHAIRMAN CAME TO WATCH AND PAID FOR NEW BUCKETS. YOU KNOW WHY.', fx: [[FX.BUDGET, 20], [FX.FIT, -8]] },
    ],
  },
];
