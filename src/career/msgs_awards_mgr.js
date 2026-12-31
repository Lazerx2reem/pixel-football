// Career story: a message catalogue (docs/specs/career-rival-awards.md, "The awards"). Data and
// pure text builders only: reads the facts it is given, never the career state.
//
// A manager's messages about the awards. Ids 550..599, saved in state.story: never reuse one.
//   550..562  the month (550 is the first award ever: big)    565..567  wins
//   570..576  the awards night (on 'review')                  590       follow-up
// A review message is read AFTER the awards night has been shown, so these look back at it.
import { SENDER, FX, BET, MONTH_NAME } from './story_defs.js';

// One of the months that has league matches after it in the season: room for a bet or a follow-up.
const midMonth = f => f.monthEnd && f.month <= 2;
const again = f => f.bossMonth && f.monthly >= 2;
const forget = f => f.monthEnd && f.mPlayed >= 3 && f.mPts <= f.mPlayed;
// The words of a once-a-season entry change with the season.
const bySeason = (s, list) => list[Math.max(0, Math.min(list.length - 1, s - 1))];

export const MSGS = [
  // ---- manager of the month -------------------------------------------------------------------
  {
    id: 550, from: SENDER.CHAIR, mode: 'manager', big: true, w: 6,
    when: f => f.bossMonth && f.monthly === 1,
    args: f => [f.month],
    text: a => [
      `MANAGER OF THE MONTH FOR ${MONTH_NAME[a[0]]}! OURS! I RANG MY WIFE AT WORK.`,
      'IT CAME WITH A SMALL CHEQUE. I HAVE BEEN STROKING IT. WHERE DOES IT GO?',
    ],
    replies: [
      { t: 'IN THE KITTY', say: 'THE KITTY PURRED. I HEARD IT. MY WIFE HEARD IT DOWN THE PHONE.', fx: [[FX.BUDGET, 25]] },
      { t: 'STEAK FOR THE LADS', say: 'ALL OF THEM HAD SECONDS. ONE OF THEM THANKED THE COW.', fx: [[FX.FIT, 9]] },
    ],
  },
  {
    id: 551, from: SENDER.PRESS, mode: 'manager', w: 7,
    when: f => again(f) && midMonth(f),
    args: f => [f.month],
    text: a => [
      `YOU WON THE MANAGER'S AWARD FOR ${MONTH_NAME[a[0]]}. THEY SAY IT IS CURSED.`,
      'THE WINNER ALWAYS LOSES HIS NEXT MATCH. THEN HE LOSES HIS UMBRELLA.',
    ],
    replies: [
      {
        t: 'I DO NOT BELIEVE IN CURSES', say: 'STAY UNBEATEN FOR TWO, THEN, AND THE GAZETTE PAYS UP.',
        bet: {
          k: BET.UNBEATEN, n: 2,
          win: { say: 'THE CURSE IS BROKEN. CHEQUE ENCLOSED. SO IS SOMEBODY\'S UMBRELLA.', fx: [[FX.BUDGET, 35]] },
          lose: { say: 'IT IS REAL, THEN. DO CHECK THE UMBRELLA STAND.' },
        },
      },
      { t: 'I HAVE HIDDEN MY UMBRELLA', say: 'SO DID THE LAST MAN. IT WAS FOUND UP A TREE. SO WAS HE.' },
    ],
  },
  {
    id: 552, from: SENDER.FANS, mode: 'manager', w: 7,
    when: f => again(f) && f.month === 0,
    text: () => [
      'BEST MANAGER IN SEPTEMBER! WE TAUGHT A PARROT TO SAY YOUR NAME.',
      'IT HAS STARTED PICKING THE TEAM AS WELL. IT WANTS TWO UP FRONT.',
    ],
    replies: [
      { t: 'WHO DOES IT RATE?', say: 'THE KEEPER. IT IS THE BRIGHT TOP. IT MAY BE ROMANCE.' },
      { t: 'TELL IT WHO IS BOSS', say: 'WE ASKED IT WHO IS BOSS. IT SAID YOUR NAME. SETTLED, THEN.' },
    ],
  },
  {
    id: 553, from: SENDER.PHYSIO, mode: 'manager', w: 7,
    when: f => again(f) && f.month === 1,
    text: () => [
      'YOUR NOVEMBER AWARD IS HERE. IT IS HEAVY. BEND THE KNEES.',
      'I HAVE ALREADY TREATED THE CHAIRMAN. HE LIFTED IT WITH HIS CHIN.',
    ],
    replies: [
      { t: 'BOOK MASSAGES FOR ALL', say: 'THEY HAVE GONE LIKE JELLY. HAPPY JELLY. IT CANNOT LAST.', fx: [[FX.BUDGET, -15], [FX.FIT, 9]] },
      { t: 'LEAVE IT ON THE FLOOR', say: 'SOMEBODY WILL TRIP ON IT. IT WILL BE ME. I WILL GET THE TAPE.' },
    ],
  },
  {
    id: 554, from: SENDER.SCOUT, mode: 'manager', w: 7,
    when: f => again(f) && f.month === 2,
    text: () => [
      'HEARD YOU WON THE FEBRUARY AWARD. THE NEWS CAME UP HERE BY MULE.',
      'I TOLD THE VILLAGE I WORK FOR YOU. THEY HAVE GIVEN ME A HAT.',
    ],
    replies: [
      { t: 'WEAR IT WITH PRIDE', say: 'I AM. IT TURNS OUT THE HAT MEANS I AM THE MAYOR.', then: { id: 590, in: 2 } },
      { t: 'ANY PLAYERS UP THERE?', say: 'ONE. STRONG, STUBBORN, KICKS WITH BOTH FEET. HE IS THE MULE.' },
    ],
  },
  {
    id: 555, from: SENDER.CHAIR, mode: 'manager', w: 7,
    when: f => again(f) && f.month === 3,
    text: () => [
      'BEST MANAGER IN MAY. YOU LEFT IT LATE, LIKE ME WITH THE GAS BILL.',
      'THE TROPHY IS HOLDING MY OFFICE DOOR OPEN. IT IS VERY GOOD AT IT.',
    ],
    replies: [
      { t: 'IS THERE A BONUS?', say: 'THERE IS. IT WAS FOR THE GAS MAN. HE CAN WAIT UNTIL IT IS COLD.', fx: [[FX.BUDGET, 20]] },
      { t: 'PAY THE GAS BILL', say: 'I DID. THEY RANG BACK TO ASK IF I HAD BEEN KIDNAPPED.' },
    ],
  },
  {
    id: 556, from: SENDER.MATE, mode: 'manager', w: 6,
    when: f => again(f) && midMonth(f) && f.star >= 0,
    args: f => [f.star],
    text: () => [
      'WELL DONE ON THE AWARD, GAFFER! THE LADS CLUBBED TOGETHER FOR A GIFT.',
      'IT IS A WHISTLE. WE TOOK THE PEA OUT.',
    ],
    replies: [
      { t: 'HOW THOUGHTFUL', say: 'BEST TRAINING WEEK EVER, GAFFER. YOU COULD HEAR THE BIRDS.', fx: [[FX.FIT, 4]] },
      { t: 'I HAVE A SPARE', say: 'WE KNOW, GAFFER. HAVE A LOOK INSIDE THE SPARE.' },
    ],
  },
  {
    id: 557, from: SENDER.FANS, mode: 'manager', once: false, w: 3,
    when: f => again(f),
    args: f => [f.season, f.month],
    text: a => [
      bySeason(a[0], [
        'ANOTHER MONTHLY AWARD, GAFFER! WE HAVE RUN OUT OF BUNTING.',
        'YOU WON THE MONTH AGAIN! WE HAD TO USE THE CHRISTMAS BUNTING.',
        'THAT AWARD AGAIN! OUR BUNTING IS NOW MOSTLY PILLOWCASES.',
        'MANAGER OF THE MONTH AGAIN! WE BORROWED BUNTING FROM A BOAT.',
        'ONE MORE AWARD! THE BUNTING NOW HAS ITS OWN COMMITTEE.',
      ]),
      `${MONTH_NAME[a[1]]} DESERVES A PARADE. ROUND THE CAR PARK, WE THOUGHT.`,
    ],
    replies: [
      { t: 'LEAD THE WAY', say: 'TWO LAPS WITH A TUBA. THE TUBA IS STILL GOING. WE CANNOT CATCH HIM.' },
      { t: 'THE CLUB BUYS THE BUNTING', say: 'FORTY YARDS OF IT! THE LADS TRAINED UNDERNEATH, GRINNING.', fx: [[FX.BUDGET, -10], [FX.FIT, 6]] },
    ],
  },
  {
    id: 558, from: SENDER.PRESS, mode: 'manager', w: 8,
    when: f => f.bossMonth && f.monthly === 3,
    text: () => [
      'THREE MONTHLY AWARDS. THE OTHER MANAGERS HAVE ASKED US TO STOP.',
      'ONE SENT A CARD. IT HAS A SAD DOG ON THE FRONT.',
    ],
    replies: [
      { t: 'GIVE THE DOG MY BEST', say: 'WE DID. THE DOG IS THRILLED. THE MANAGER IS NOT.' },
      { t: 'THEY CAN HAVE JUNE', say: 'THERE IS NO FOOTBALL IN JUNE. OH. OH, THAT IS GOOD. BACK PAGE.' },
    ],
  },

  // ---- a near miss, and months to forget ------------------------------------------------------------
  {
    id: 559, from: SENDER.CHAIR, mode: 'manager', w: 6,
    when: f => midMonth(f) && !f.bossMonth && f.mPlayed >= 3 && f.mPts * 10 >= f.mPlayed * 20,
    args: f => [f.month, f.mPts, f.mPlayed],
    text: a => [
      `${a[1]} POINTS FROM ${a[2]} IN ${MONTH_NAME[a[0]]}, AND SOMEBODY ELSE GOT THE AWARD.`,
      'I HAD CLEARED A SPACE FOR IT. THERE IS A FERN IN IT NOW.',
    ],
    replies: [
      {
        t: 'DO NOT WATER THE FERN', say: 'TWO WINS IN THE NEXT THREE AND THE FERN GOES. I WILL ADD CASH.',
        bet: {
          k: BET.WIN, n: 3, need: 2,
          win: { say: 'TWO WINS! THE FERN IS IN RECEPTION. HERE IS THE CASH. IT IS DAMP.', fx: [[FX.BUDGET, 40]] },
          lose: { say: 'THE FERN STAYS. IT HAS GROWN MORE THAN WE HAVE.' },
        },
      },
      { t: 'THE FERN LOOKS NICE', say: 'IT DOES. AND IT HAS NEVER ONCE ASKED ME FOR A STRIKER.' },
    ],
  },
  {
    id: 561, from: SENDER.PRESS, mode: 'manager', w: 5,
    when: f => forget(f) && midMonth(f),
    args: f => [f.month, f.mPts],
    text: a => [
      `${a[1] === 0 ? 'NO POINTS' : a[1] === 1 ? 'ONE POINT' : a[1] + ' POINTS'} IN ${MONTH_NAME[a[0]]}. OUR MONTHLY AWARD WENT ELSEWHERE.`,
      'IT WENT AS FAR ELSEWHERE AS IT COULD GET.',
    ],
    replies: [
      {
        t: 'WE WILL TIGHTEN UP', say: 'A CLEAN SHEET IN YOUR NEXT THREE AND WE BUY A PHOTO OF YOU SMILING.',
        bet: {
          k: BET.CLEAN, n: 3, need: 1,
          win: { say: 'FEE PAID, SMILE PRINTED. AN EXPERT SAYS IT IS GENUINE.', fx: [[FX.BUDGET, 30]] },
          lose: { say: 'NO CLEAN SHEET. WE USED THE ONE WITH YOUR COAT OVER YOUR HEAD.' },
        },
      },
      { t: 'WHAT MONTH?', say: 'EXACTLY. WE HAVE TORN IT OUT OF THE OFFICE CALENDAR FOR YOU.' },
    ],
  },
  {
    id: 562, from: SENDER.PHYSIO, mode: 'manager', w: 4,
    when: f => forget(f) && midMonth(f),
    args: f => [f.month],
    text: a => [
      `I HAVE EXAMINED ${MONTH_NAME[a[0]]}. I AM SORRY. WE DID ALL WE COULD.`,
      'SHALL I GIVE THE LADS SOMETHING FOR THE SHOCK?',
    ],
    replies: [
      { t: 'SWEET TEA ALL ROUND', say: 'THEY HAVE SOME COLOUR BACK. ONE OF THEM ASKED WHAT DAY IT WAS.', fx: [[FX.BUDGET, -5], [FX.FIT, 5]] },
      { t: 'THEY WILL WALK IT OFF', say: 'THEY WALKED IT OFF. THEY WALKED TO THE CHIP SHOP.' },
    ],
  },

  // ---- wins ------------------------------------------------------------------------------------------
  {
    id: 565, from: SENDER.CHAIR, mode: 'manager', w: 9,
    when: f => f.winMark === 10,
    text: () => [
      'TEN WINS UNDER YOU. THAT IS ALL MY FINGERS USED UP.',
      'I CAN COUNT TO TWENTY IF I TAKE MY SHOES OFF. SHALL I?',
    ],
    replies: [
      { t: 'SHOES OFF, CHAIRMAN', say: 'WELL, WELL. MY EMERGENCY MONEY WAS IN THE LEFT ONE. HAVE IT.', fx: [[FX.BUDGET, 15]] },
      { t: 'PLEASE KEEP THEM ON', say: 'THAT IS WHAT MY WIFE SAID, AND SHE LOVES ME.' },
    ],
  },
  {
    id: 566, from: SENDER.MATE, mode: 'manager', w: 9,
    when: f => f.winMark === 25 && f.star >= 0,
    args: f => [f.star],
    text: () => [
      '25 WINS, GAFFER! WE GOT YOU A CAKE SHAPED LIKE A TRAINING CONE.',
      'IT MIGHT BE A TRAINING CONE. WE ICED IT EITHER WAY.',
    ],
    replies: [
      { t: 'CUT ME A SLICE', say: 'THE KNIFE WENT PING, GAFFER. IT IS A CONE.' },
      { t: 'REAL CAKE FOR EVERYONE', say: 'BEST DAY EVER! THE CONE IS BACK OUT. WE DRIBBLE ROUND THE ICING.', fx: [[FX.BUDGET, -10], [FX.FIT, 7]] },
    ],
  },
  {
    id: 567, from: SENDER.FANS, mode: 'manager', big: true, w: 7,
    when: f => f.winMark === 50,
    text: () => [
      'FIFTY WINS! WE RANG THE CHURCH BELL ONCE FOR EVERY ONE OF THEM.',
      'THE VICAR CAME TO STOP US AT THIRTY. HE DID THE LAST TWENTY HIMSELF.',
    ],
    replies: [
      { t: 'RING IT ONCE MORE', say: 'FIFTY-ONE. THAT ONE IS ON CREDIT. YOU KNOW WHAT TO DO.' },
      { t: 'A GIFT FOR THE BELL FUND', say: 'THE VICAR HAS BLESSED THE TEAM BUS. IT STARTED FIRST TIME.', fx: [[FX.BUDGET, -20], [FX.FIT, 10]] },
    ],
  },

  // ---- the awards night ------------------------------------------------------------------------------
  {
    id: 570, from: SENDER.CHAIR, mode: 'manager', on: 'review', big: true, w: 8,
    when: f => f.mots && !f.last,
    text: () => [
      'MANAGER OF THE SEASON! I STOOD ON A CHAIR. IT WAS NOT MY CHAIR.',
      'THE BOARD WISHES TO GIVE YOU SOMETHING. THE BOARD IS SWEATING.',
    ],
    replies: [
      { t: 'MONEY FOR THE SQUAD', say: 'THERE. TAKE IT. SHUT THE SAFE QUICKLY, I CANNOT LOOK.', fx: [[FX.BUDGET, 40]] },
      { t: 'THE CHAIR WAS ENOUGH', say: 'YOU ARE VERY KIND. SO WAS THE LADY WHO WAS SITTING ON IT.' },
    ],
  },
  {
    id: 572, from: SENDER.SCOUT, mode: 'manager', on: 'review', w: 5,
    when: f => f.noms > 0 && !f.mots && !f.last,
    text: () => [
      'I WATCHED YOU AT THE AWARDS THROUGH THE HOTEL WINDOW.',
      'I THOUGHT YOU HAD WON THE CUP. IT WAS A WAITER WITH A LARGE JUG.',
    ],
    replies: [
      { t: 'COME INSIDE NEXT TIME', say: 'I TRIED. THE DOORMAN SAID NO MUD. I AM MOSTLY MUD.' },
      { t: 'I THOUGHT SO TOO', say: 'IT WAS A VERY GOOD JUG. ANYBODY WOULD HAVE STOOD UP.' },
    ],
  },
  {
    id: 573, from: SENDER.CHAIR, mode: 'manager', on: 'review', w: 6,
    when: f => f.noms > 0 && !f.mots && !f.last,
    text: () => [
      'ON THE LIST FOR MANAGER OF THE SEASON, AND THEY PICKED ANOTHER MAN.',
      'I HAD A CHEQUE READY. I HAVE TORN IT IN TWO. WHICH HALF DO YOU WANT?',
    ],
    replies: [
      { t: 'THE HALF WITH THE NUMBERS', say: 'CLEVER. THAT WAS THE EXPENSIVE HALF.', fx: [[FX.BUDGET, 20]] },
      { t: 'THE HALF WITH YOUR NAME', say: 'I AM TOUCHED. IT IS WORTH NOTHING. THAT IS MY FAVOURITE AMOUNT.' },
    ],
  },
  {
    id: 574, from: SENDER.MATE, mode: 'manager', on: 'review', w: 6,
    when: f => f.mine > 0 && f.topGun >= 0 && !f.last,
    args: f => [f.topGun, f.mine],
    text: a => [
      `${a[1] === 1 ? 'AN AWARD' : a[1] === 2 ? 'TWO AWARDS' : a[1] + ' AWARDS'} FOR OUR LOT, GAFFER! THE WHOLE TABLE WENT UP.`,
      'THEN THE WHOLE TABLE CAME DOWN. THERE WAS A TRIFLE ON IT.',
    ],
    replies: [
      { t: 'THE CLUB WILL PAY FOR IT', say: 'BEST GAFFER EVER! THE LADS ALL SAID SO. THROUGH TRIFLE.', fx: [[FX.BUDGET, -10]] },
      { t: 'I SAW NOTHING', say: 'YOU HAD CUSTARD IN YOUR EYEBROWS, GAFFER.' },
    ],
  },
  {
    id: 575, from: SENDER.FANS, mode: 'manager', on: 'review', once: false, w: 4,
    when: f => f.mine > 0 && !f.last,
    args: f => [f.season],
    text: a => [
      bySeason(a[0], [
        'ONE OF OURS WON ON AWARDS NIGHT! WE CHEERED THE RADIO OFF THE SHELF.',
        'A WINNER IN OUR SHIRT! THE RADIO SURVIVED. THE SHELF DID NOT.',
        'OUR LOT WON AT THE AWARDS! WE HAVE TO LISTEN FROM THE SHED NOW.',
        'A PRIZE FOR OUR SIDE! WE CHEERED AND THE SHED FELL OVER.',
      ]),
      'THE CLUB SHOP COULD DO A TEA TOWEL OF IT. YES OR NO?',
    ],
    replies: [
      { t: 'PRINT THE TEA TOWEL', say: 'SOLD OUT. EVERY PLATE IN TOWN IS BONE DRY.', fx: [[FX.BUDGET, 15]] },
      { t: 'NO TEA TOWELS', say: 'THEN WE WILL DRIP. PROUDLY.' },
    ],
  },
  {
    id: 576, from: SENDER.CHAIR, mode: 'manager', on: 'review', once: false, w: 4,
    when: f => f.noms === 0 && f.mine === 0 && !f.last,
    args: f => [f.season],
    text: a => [
      bySeason(a[0], [
        'WE WON NOTHING AT THE AWARDS, BUT I CAME HOME WITH FOUR SPOONS.',
        'NOTHING FOR US ON AWARDS NIGHT. THE SPOONS WERE ON A CHAIN.',
        'NO AWARDS FOR US. I TOOK THE TABLE FLOWERS. THEY ARE PLASTIC.',
        'NO PRIZES FOR US. I SEEM TO HAVE COME HOME IN THE HOST\'S COAT.',
      ]),
      'NEXT YEAR I WANT A REASON TO WEAR THE GOOD TIE.',
    ],
    replies: [
      { t: 'KEEP IT PRESSED', say: 'IT HANGS WHERE I CAN SEE IT. IT HAS DUCKS ON. THEY LOOK HOPEFUL.' },
      { t: 'WHO PAID FOR DINNER?', say: 'WE WERE CHARGED FOR THE ROLLS. I HAVE THE ROLLS HERE. HELP YOURSELF.' },
    ],
  },

  // ---- follow-up ------------------------------------------------------------------------------------
  {
    id: 590, from: SENDER.SCOUT, mode: 'manager', follow: true,   // 554: the hat
    text: () => [
      'BEING MAYOR UP HERE IS HARD. THERE IS A ROW ABOUT A FOOTBRIDGE.',
      'THEY WOULD LIKE OUR OLD GOAL NETS, FOR THE TROUT. DO WE SELL?',
    ],
    replies: [
      { t: 'SELL THEM THE NETS', say: 'PAID, ALL IN COINS. THE MULE IS NOT SPEAKING TO ME.', fx: [[FX.BUDGET, 30]] },
      { t: 'GIVE THEM THE NETS', say: 'THEY CHEERED. A CRATE OF TROUT IS COMING FOR THE LADS. EAT IT FAST.', fx: [[FX.FIT, 10]] },
    ],
  },
];
