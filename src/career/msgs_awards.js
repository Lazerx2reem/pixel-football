// Career story: a message catalogue (docs/specs/career-rival-awards.md, "The awards"). Data and
// pure text builders only: reads the facts it is given, never the career state.
//
// A pro's messages about the awards. Ids 500..549, saved in state.story: never reuse one.
//   500..513  the month (500 is the first award ever: big)    515..522  goals and matches
//   530..539  the awards night (on 'review')                  540..541  follow-ups
// A review message is read AFTER the awards night has been shown, so these look back at it, and
// never say what the speech was (he may have given none).
import { SENDER, FX, BET, MONTH_NAME } from './story_defs.js';

const tenths = n => (n / 10).toFixed(1);
// One of the months that has league matches after it in the season: room for a bet or a follow-up.
const midMonth = f => f.monthEnd && f.month <= 2;
// A good month that somebody else won.
const nearly = f => f.monthEnd && !f.potm && f.mRating >= 70 && f.mApps >= 3;
// The words of a once-a-season entry change with the season.
const bySeason = (s, list) => list[Math.max(0, Math.min(list.length - 1, s - 1))];

export const MSGS = [
  // ---- player of the month --------------------------------------------------------------------
  {
    id: 500, from: SENDER.PRESS, mode: 'player', big: true, w: 6,
    when: f => f.potm && f.monthly === 1,
    args: f => [f.month],
    text: a => ["YOU ARE THE GAZETTE'S PLAYER OF THE MONTH FOR " + MONTH_NAME[a[0]] + '. A FIRST!', 'THE JURY WAS ME, THE EDITOR AND THE CAT. THE CAT SPOKE UP FOR YOU.'],
    replies: [
      { t: 'THANK THE CAT FOR ME', say: 'HE PRETENDED NOT TO CARE. HE IS SITTING ON YOUR PHOTO. THAT IS LOVE.', fx: [[FX.XP, 4]] },
      { t: 'IS THERE A PRIZE?', say: 'THERE IS A SMALL ENVELOPE. THE CAT HAS SAT ON THAT AS WELL.', fx: [[FX.CASH, 10]] },
    ],
  },
  {
    id: 501, from: SENDER.MUM, mode: 'player', w: 7,
    when: f => f.potm && midMonth(f) && f.monthly >= 2,
    args: f => [f.monthly],
    text: a => ['THAT MAKES ' + a[0] + ' MONTHLY AWARDS! THE GOOD PLATES HAVE MOVED TO THE BATH.', 'YOUR DAD DUSTS THE SHELF NOW. HE HAS NEVER DUSTED ANYTHING.'],
    replies: [
      { t: 'I WILL BUY A NEW SHELF', say: 'OH, LOVELY. YOUR DAD SAYS HE CAN PUT IT UP. HE SAYS THAT.', fx: [[FX.CASH, -10]], then: { id: 540, in: 3 } },
      { t: 'SAVE THE PLATES, MUM', say: 'THEY ARE FINE. WE JUST HAVE TO BE CAREFUL GETTING IN.' },
    ],
  },
  {
    id: 502, from: SENDER.AGENT, mode: 'player', w: 7,
    when: f => f.potm && midMonth(f) && f.monthly >= 2 && f.mGoals >= 3,
    args: f => [f.month, f.mGoals],
    text: a => [a[1] + ' GOALS IN ' + MONTH_NAME[a[0]] + '. A BED FIRM WANTS TO SPONSOR YOUR DREAMS.', 'THEY PAY IF YOU SCORE TWO MORE IN YOUR NEXT THREE. SHALL I SIGN?'],
    replies: [
      {
        t: 'SIGN. I AM WIDE AWAKE', say: 'MAYBE DO NOT TELL THE BED PEOPLE THAT. TWO IN THREE. GO.',
        bet: { k: BET.SCORE, n: 3, need: 2, win: { say: 'TWO GOALS! THEY PAID, AND SENT A MATTRESS. I AM TALKING FROM IT NOW.', fx: [[FX.CASH, 35]] }, lose: { say: 'THEY SIGNED A HEDGEHOG. HE SLEEPS ALL WINTER. YOU CANNOT COMPETE.' } },
      },
      { t: 'I SLEEP FOR FREE', say: 'THAT IS THE MOST EXPENSIVE THING YOU HAVE EVER SAID TO ME.', fx: [[FX.XP, 3]] },
    ],
  },
  {
    id: 503, from: SENDER.BOSS, mode: 'player', w: 7,
    when: f => f.potm && f.month === 0 && f.monthly >= 2,
    args: f => [f.mRating],
    text: a => ['YOU AVERAGED ' + tenths(a[0]) + ' IN SEPTEMBER. I ROUNDED IT DOWN ON THE BOARD.', 'NOBODY EVER GOT A STATUE FOR SEPTEMBER.'],
    replies: [
      {
        t: 'THEN WATCH MY OCTOBER', say: 'TWO RATINGS OF 7.0 IN THE NEXT THREE. OR YOU CARRY THE CONES.',
        bet: { k: BET.RATING, n: 3, need: 2, win: { say: 'FAIR ENOUGH. I HAVE ROUNDED YOU BACK UP. IN PENCIL.', fx: [[FX.XP, 7]] }, lose: { say: 'CONES. ALL FORTY. THEY ARE HEAVIER THAN THEY LOOK.' } },
      },
      { t: 'I JUST WANT TO WORK', say: 'THEN YOU WILL LOVE THE HILL. IT IS STILL THERE. I CHECKED.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 504, from: SENDER.KITMAN, mode: 'player', w: 7,
    when: f => f.potm && f.month === 1 && f.monthly >= 2,
    text: () => ['BEST PLAYER IN NOVEMBER, AND NOVEMBER IS ALL MUD.', 'I WASHED YOUR SHIRT NINE TIMES. IS THERE AN AWARD FOR THAT?'],
    replies: [
      { t: 'THERE IS NOW, STAN', say: 'YOU MADE IT OUT OF A SOAP BOX. IT IS THE ONLY ONE I EVER WANTED.', fx: [[FX.XP, 3]] },
      { t: 'POSH SOAP POWDER, ON ME', say: 'MOUNTAIN BREEZE! THE WHOLE KIT ROOM SMELLS LIKE A YODEL.', fx: [[FX.CASH, -10], [FX.XP, 6]] },
    ],
  },
  {
    id: 505, from: SENDER.FANS, mode: 'player', w: 7,
    when: f => f.potm && f.month === 2 && f.monthly >= 2,
    text: () => ['BEST PLAYER IN ALL OF FEBRUARY! IT IS THE SHORT ONE, BUT EVEN SO.', 'BERYL HAS KNITTED YOU A TROPHY. IT IS WARMER THAN A REAL ONE.'],
    replies: [
      { t: 'I WILL WEAR IT', say: 'IT HAS TWO HANDLES. WE SUGGEST THE EARS.', fx: [[FX.XP, 3]] },
      { t: 'WOOL FOR BERYL, ON ME', say: 'SHE HAS STARTED KNITTING THE LEAGUE TITLE. IT NEEDS SIX SHEEP.', fx: [[FX.CASH, -5], [FX.XP, 5]] },
    ],
  },
  {
    id: 506, from: SENDER.MUM, mode: 'player', w: 7,
    when: f => f.potm && f.month === 3 && f.monthly >= 2,
    text: () => ['PLAYER OF THE MONTH FOR MAY! MY BIRTHDAY IS IN MAY.', 'I AM NOT SAYING ANYTHING. I AM ONLY SAYING IT IS IN MAY.'],
    replies: [
      { t: 'THE AWARD IS YOUR GIFT', say: 'I KNEW IT. I TOLD NEXT DOOR YOU HAD PLANNED IT SINCE SEPTEMBER.' },
      { t: 'FLOWERS ARE ON THE WAY', say: 'YOUR DAD SAID THEY WERE FROM HIM. THE CARD SAID OTHERWISE.', fx: [[FX.CASH, -10], [FX.XP, 6]] },
    ],
  },
  {
    id: 507, from: SENDER.PRESS, mode: 'player', w: 8,
    when: f => f.potm && f.monthly === 3,
    text: () => ['A THIRD MONTHLY AWARD. WE HAVE STOPPED CALLING THE JURY IN.', 'THE CAT JUST PUTS A PAW ON YOUR NAME. SHOULD WE CHANGE THE CAT?'],
    replies: [
      { t: 'NEVER CHANGE THE CAT', say: 'WE TOLD HIM. HE KNOCKED A MUG OFF THE DESK, FOR JOY.', fx: [[FX.XP, 3]] },
      { t: 'LET SOMEONE ELSE HAVE A GO', say: 'NOBLE. WE OFFERED IT TO THE CAT. HE SAYS HE HAS NOT TRACKED BACK.' },
    ],
  },
  {
    id: 508, from: SENDER.AGENT, mode: 'player', w: 8,
    when: f => f.potm && f.monthly >= 5,
    args: f => [f.monthly],
    text: a => [a[0] + ' MONTHLY AWARDS! A CABINET MAKER WILL BUILD YOU A TROPHY ROOM.', 'HE EVEN PAYS US, IF HIS NAME GOES ON THE DOOR. AND THE WINDOW.'],
    replies: [
      { t: 'PUT HIS NAME ON THE DOOR', say: 'DONE. IT IS BIGGER THAN YOURS. VISITORS THINK HE WON THE LOT.', fx: [[FX.CASH, 25]] },
      { t: "THEY LIVE AT MY MUM'S", say: 'I KNOW. HE WENT ROUND TO MEASURE UP. SHE SAW HIM OFF WITH A BROOM.', fx: [[FX.XP, 3]] },
    ],
  },
  {
    id: 511, from: SENDER.MUM, mode: 'player', once: false, w: 3,
    when: f => f.potm && f.monthly >= 2,
    args: f => [f.season, f.month],
    text: a => [
      bySeason(a[0], [
        'I BOUGHT THIRTY COPIES OF THE PAPER. THE SHOP ASKED IF I WAS WELL.',
        'THE PAPER SHOP HAS RUN OUT OF PAPERS. THAT WAS ME.',
        'THE PAPER SHOP KEEPS THE WHOLE PILE FOR ME NOW. I BRING A TROLLEY.',
        'THE PAPER SHOP MAN SAYS I HAVE PAID FOR HIS CONSERVATORY.',
        'THE PAPER SHOP MAN ASKED WHAT HE WILL DO WHEN YOU RETIRE.',
      ]),
      'PLAYER OF THE MONTH FOR ' + MONTH_NAME[a[1]] + '! AND YOUR HAIR LOOKS LOVELY.',
    ],
    replies: [
      { t: 'SAVE ME A COPY, MUM', say: 'YOU CAN HAVE THE ONE THE DOG SLEPT ON. IT HAS CHARACTER.' },
      { t: 'WHERE DO THEY ALL GO?', say: 'ONE ON THE WALL. THE REST UNDER THE CARPET. IT IS BOUNCY NOW.', fx: [[FX.XP, 2]] },
    ],
  },
  // ---- a fine month that somebody else won --------------------------------------------------------
  {
    id: 512, from: SENDER.MUM, mode: 'player', w: 4,
    when: f => nearly(f),
    text: () => ['THEY GAVE PLAYER OF THE MONTH TO SOMEBODY ELSE. I READ IT TWICE.', 'SO I MADE YOU ONE OUT OF A YOGHURT POT. IT HAS YOUR NAME ON.'],
    replies: [
      { t: 'IT IS BETTER THAN THEIRS', say: 'IT IS. THEIRS NEVER HELD STRAWBERRY.' },
      { t: 'I WILL WIN THE REAL ONE', say: 'I KNOW YOU WILL. I AM SAVING THE LIDS, JUST IN CASE.', fx: [[FX.XP, 3]] },
    ],
  },
  {
    id: 513, from: SENDER.PRESS, mode: 'player', w: 4,
    when: f => nearly(f) && midMonth(f),
    args: f => [f.month, f.mRating],
    text: a => ['AN AVERAGE OF ' + tenths(a[1]) + ' IN ' + MONTH_NAME[a[0]] + '. YOU JUST MISSED OUR AWARD.', 'THE JURY SPLIT. THEN THE CHAIR SPLIT. ANY COMMENT?'],
    replies: [
      {
        t: 'WATCH MY NEXT THREE', say: 'WE WILL. TWO RATINGS OF 7.0 OR MORE AND WE PRINT AN APOLOGY.',
        bet: { k: BET.RATING, n: 3, need: 2, win: { say: 'APOLOGY PRINTED. WITH A BORDER. WE DO NOT DO BORDERS FOR ANYONE.', fx: [[FX.XP, 6]] }, lose: { say: 'NO APOLOGY. WE DID BUY A NEW CHAIR, THOUGH.' } },
      },
      { t: 'IS THE CHAIR ALL RIGHT?', say: 'KIND OF YOU TO ASK. IT HAD BEEN WITH US FOR THIRTY YEARS.' },
    ],
  },

  // ---- goals and matches ------------------------------------------------------------------------------
  {
    id: 515, from: SENDER.KITMAN, mode: 'player', w: 9,
    when: f => f.goalMark === 10,
    text: () => ['TEN CAREER GOALS. I SEWED A TINY FOOTBALL INSIDE YOUR COLLAR.', 'NOBODY CAN SEE IT. BUT I WILL KNOW, AND YOU WILL ITCH.'],
    replies: [
      { t: 'IT STAYS IN, STAN', say: 'GOOD. I USED THE STRONG THREAD.', fx: [[FX.XP, 3]] },
      { t: 'ROOM FOR NINETY MORE?', say: 'NINETY? YOU WILL NEED A BIGGER NECK. COME AND BE MEASURED.' },
    ],
  },
  {
    id: 516, from: SENDER.AGENT, mode: 'player', w: 9,
    when: f => f.goalMark === 25,
    text: () => ['25 CAREER GOALS! I ORDERED 400 MUGS WITH YOUR FACE ON.', 'SMALL MIX-UP. THEY HAVE MY FACE ON. HOW DO WE FEEL ABOUT THAT?'],
    replies: [
      { t: 'SELL THEM ANYWAY', say: 'SOLD OUT! MOSTLY TO MY MOTHER. HERE IS YOUR SHARE.', fx: [[FX.CASH, 20]] },
      { t: 'KEEP ONE FOR MY TEA', say: 'IT LEAKS, BUT ONLY FROM THE CHIN.', fx: [[FX.XP, 3]] },
    ],
  },
  {
    id: 517, from: SENDER.FANS, mode: 'player', big: true, w: 8,
    when: f => f.goalMark === 50 && f.opp >= 0,
    args: f => [f.opp],
    text: (a, w) => ['FIFTY GOALS! AFTER ' + w.club(a[0]) + ' WE COUNTED THEM ALL OUT LOUD.', 'WE LOST OUR PLACE AT 38 AND STARTED AGAIN. THE LAST BUS HAS GONE.'],
    replies: [
      { t: 'TAXIS HOME, ON ME', say: 'NINE TAXIS IN A ROW, ALL HOOTING. PEOPLE THOUGHT IT WAS A WEDDING.', fx: [[FX.CASH, -20], [FX.XP, 9]] },
      { t: 'PRACTISE UP TO 100', say: 'WE HAVE BOOKED A MATHS TEACHER. SHE IS BRINGING A BELL.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 518, from: SENDER.BOSS, mode: 'player', w: 9,
    when: f => f.goalMark === 75,
    text: () => ['75 GOALS. I SCORED FOUR. ONE OF THEM WAS IN THE RIGHT END.', 'I TELL PEOPLE I TAUGHT YOU TO FINISH. DO NOT CORRECT ME.'],
    replies: [
      { t: 'YOU TAUGHT ME, GAFFER', say: 'THAT IS IT. NOW SAY IT AGAIN, NEARER THE CHAIRMAN.', fx: [[FX.XP, 4]] },
      { t: 'IT WAS MOSTLY MY MUM', say: 'I HAVE SEEN HER LEFT FOOT. FAIR ENOUGH.' },
    ],
  },
  {
    id: 519, from: SENDER.MUM, mode: 'player', big: true, w: 9,
    when: f => f.goalMark === 100,
    text: () => ['ONE HUNDRED GOALS. I KEPT A TALLY ON THE KITCHEN WALL. IT IS FULL.', 'THE FIRST ONE IS STILL MY FAVOURITE. DO NOT TELL THE OTHERS.'],
    replies: [
      { t: 'NEVER PAINT THAT WALL', say: 'PAINT IT? WE CAN NEVER MOVE HOUSE NOW, LOVE.', fx: [[FX.XP, 5]] },
      { t: 'THERE IS STILL THE HALL', say: 'YOUR DAD HAS SHARPENED THE PENCIL. OFF YOU GO, THEN.', fx: [[FX.XP, 5]] },
    ],
  },
  {
    id: 520, from: SENDER.MATE, mode: 'player', w: 9,
    when: f => f.appMark === 25 && f.mate >= 0,
    args: f => [f.mate],
    text: () => ['25 MATCHES! YOU ARE A SENIOR PLAYER NOW. THERE ARE RULES.', 'RULE ONE: YOU GROAN WHEN YOU SIT DOWN. LET US HEAR IT.'],
    replies: [
      { t: 'OOOF', say: 'TEXTBOOK. A HAND ON THE KNEE NEXT TIME, AND YOU ARE IN.', fx: [[FX.XP, 3]] },
      { t: 'I AM STILL A KID', say: 'THEN YOU ARE STILL CARRYING THE BALLS. I THOUGHT AS MUCH.' },
    ],
  },
  {
    id: 521, from: SENDER.KITMAN, mode: 'player', w: 9,
    when: f => f.appMark === 50,
    text: () => ['FIFTY MATCHES. FIFTY SHIRTS IRONED, AND ONLY ONE ACCIDENT.', 'IT LEFT A BURN SHAPED LIKE A DUCK. YOU PLAYED IN IT. YOU NEVER KNEW.'],
    replies: [
      { t: 'I KNEW. I LIKED THE DUCK', say: 'DO NOT MAKE ME CRY. I AM HOLDING THE IRON.', fx: [[FX.XP, 4]] },
      { t: 'FIFTY MORE, PLEASE', say: 'FIFTY MORE. BUT YOU CAN START PAIRING YOUR OWN SOCKS.' },
    ],
  },
  {
    id: 522, from: SENDER.BOSS, mode: 'player', w: 9,
    when: f => f.appMark === 100,
    text: () => ['ONE HUNDRED MATCHES. I HAVE OWNED CARS THAT DID LESS.', 'TAKE THE MORNING OFF. THEN COME IN AT NINE.'],
    replies: [
      { t: 'NINE IS THE MORNING', say: 'IS IT? I HAVE BEEN HERE SINCE FIVE. SEE YOU AT NINE.' },
      { t: 'I WILL BE IN AT EIGHT', say: 'AND THAT IS HOW YOU GET TO A HUNDRED.', fx: [[FX.XP, 5]] },
    ],
  },

  // ---- the awards night ---------------------------------------------------------------------------------
  {
    id: 530, from: SENDER.MUM, mode: 'player', on: 'review', big: true, w: 8,
    when: f => f.speech && !f.last,
    text: () => ['I SAW YOU WIN IT ON THE TELLY. THE WHOLE STREET HEARD ME SEE IT.', 'WHO TIED THAT BOW TIE? IT LOOKED AS IF A BAT HAD LANDED.'],
    replies: [
      { t: 'I TIED IT MYSELF', say: 'I COULD TELL, LOVE. NEXT TIME BRING YOUR NECK HOME FIRST.' },
      { t: 'IT WAS STAN', say: 'THEN STAN IS COMING TO TEA. WE WILL PRACTISE ON THE DOG.', fx: [[FX.XP, 3]] },
    ],
  },
  {
    id: 531, from: SENDER.PRESS, mode: 'player', on: 'review', big: true, w: 9,
    when: f => f.boot && f.best && !f.last,
    args: f => [f.young ? 1 : 0],
    text: a => [
      a[0] === 1 ? 'GOLDEN BOOT, YOUNG PLAYER, PLAYER OF THE SEASON. THAT IS ALL OF THEM.' : 'GOLDEN BOOT AND PLAYER OF THE SEASON, BOTH IN ONE NIGHT.',
      'OUR MAN RAN OUT OF NOTEBOOK. HE WROTE THE REST ON A BREAD ROLL.',
    ],
    replies: [
      { t: 'MAY I SEE THE ROLL?', say: "HE ATE THE BEST QUOTE. WE HAVE PRINTED 'MMF' INSTEAD." },
      { t: 'I GOT LUCKY', say: 'ALL NIGHT? THEN BUY A TICKET FOR OUR RAFFLE. THERE IS A HAM.', fx: [[FX.XP, 5]] },
    ],
  },
  {
    id: 532, from: SENDER.AGENT, mode: 'player', on: 'review', w: 5,
    when: f => f.speech && !f.last,
    text: () => ['I LEFT YOU AN AWARDS SPEECH ON YOUR CHAIR. ELEVEN PAGES.', 'A WAITER READ IT FIRST. HE CRIED. HE WANTS ME TO BE HIS AGENT.'],
    replies: [
      { t: 'SIGN THE WAITER, DEV', say: 'DONE. HE CAN CARRY SIX PLATES. THERE IS REAL MONEY IN THAT.', fx: [[FX.CASH, 5]] },
      { t: 'WHAT DID PAGE ONE SAY?', say: "'THANK YOU, DEV.' THE OTHER TEN WERE MORE OF THE SAME.", fx: [[FX.XP, 2]] },
    ],
  },
  {
    id: 533, from: SENDER.KITMAN, mode: 'player', on: 'review', w: 5,
    when: f => f.speech && !f.last,
    text: () => ['YOUR AWARDS SUIT IS BACK. THERE WAS A PRAWN IN EVERY POCKET.', 'I COUNTED NINE. IS THERE SOMETHING YOU WANT TO TELL STAN?'],
    replies: [
      { t: 'I SAVED THEM FOR YOU', say: 'NOBODY HAS EVER SAVED ME A PRAWN. I STILL HAD TO BURY THEM.', fx: [[FX.XP, 3]] },
      { t: 'I NEVER TOUCHED A PRAWN', say: 'THEN SOMEBODY ELSE HAS BEEN IN YOUR TROUSERS. THAT IS WORSE.' },
    ],
  },
  {
    id: 534, from: SENDER.MUM, mode: 'player', on: 'review', w: 6,
    when: f => f.noms > 0 && !f.speech && !f.last,
    text: () => ['NOMINATED! THEY READ YOUR NAME OUT IN FRONT OF EVERYBODY.', 'THEN THEY READ OUT ANOTHER ONE. I CLAPPED, BUT NOT WITH BOTH HANDS.'],
    replies: [
      { t: 'NEXT YEAR, MUM', say: 'I KNOW. I HAVE NOT EVEN TAKEN MY HAT OFF.', fx: [[FX.XP, 4]] },
      { t: 'THE PUDDING WAS NICE', say: 'THAT IS THE SPIRIT. DID YOU BRING ANY HOME?' },
    ],
  },
  {
    id: 535, from: SENDER.KITMAN, mode: 'player', on: 'review', w: 5,
    when: f => f.noms > 0 && !f.speech && !f.last,
    text: () => ['GOOD LOSING FACE ON AWARDS NIGHT. VERY STEADY.', 'I SAT NEXT TO A NOMINEE ONCE WHO ATE HIS PROGRAMME.'],
    replies: [
      { t: 'I PRACTISED IN A SPOON', say: 'I KNOW. I WAS ON THE OTHER SIDE OF THE SPOON.' },
      { t: 'I WANT TO WIN ONE, STAN', say: 'THEN THE SUIT STAYS PRESSED. SAME HOOK, SAME TIME NEXT YEAR.', fx: [[FX.XP, 4]] },
    ],
  },
  {
    id: 536, from: SENDER.FANS, mode: 'player', on: 'review', once: false, w: 4,
    when: f => f.noms === 0 && !f.speech && !f.last,
    args: f => [f.season],
    text: a => [
      bySeason(a[0], [
        'YOU WERE NOT UP FOR ANYTHING, SO WE HELD AN AWARDS NIGHT OF OUR OWN.',
        'THE BIG AWARDS FORGOT YOU, SO WE HELD SOME IN THE CAR PARK.',
        'NO NOMINATION FOR YOU? OUR JURY IS SHOCKED. OUR JURY IS PAT.',
        'THE BIG AWARDS HAVE NO TASTE. WE SENT THEM A LETTER AND A MENU.',
      ]),
      bySeason(a[0], [
        "YOU WON 'NICEST WAVE'. YOU BEAT A LOLLIPOP MAN, SO WELL DONE.",
        "YOU WON 'BEST KNEES'. THE JURY HAD SEATS VERY NEAR THE FRONT.",
        "YOU WON 'MOST LIKELY TO MEND OUR GUTTER'. THERE IS A LADDER.",
        'YOU WON ALL OF OURS. NOBODY ELSE WAS ON THE FORM.',
      ]),
    ],
    replies: [
      { t: 'I WOULD LIKE TO THANK PAT', say: 'PAT HAS GONE RED. PAT WOULD LIKE TO THANK YOU BACK.', fx: [[FX.XP, 3]] },
      { t: 'IS THERE A TROPHY?', say: 'THERE IS A JAM JAR WITH A RIBBON. THERE IS STILL SOME JAM.' },
    ],
  },
  {
    id: 538, from: SENDER.FANS, mode: 'player', on: 'review', w: 7,
    when: f => f.young && !f.last,
    text: () => ['YOUNG PLAYER OF THE SEASON! THE WHOLE BACK ROW FEELS VERY OLD.', 'DEREK HAS ASKED FOR A CUSHION.'],
    replies: [
      { t: 'CUSHIONS FOR ALL, ON ME', say: 'COMFIEST ROW IN THE LEAGUE. THREE OF THEM HAVE NOT WOKEN UP.', fx: [[FX.CASH, -10], [FX.XP, 6]] },
      { t: 'I FEEL OLD AS WELL', say: 'YOU HAVE BARELY STARTED SHAVING. SIT DOWN. NOT ON THE CUSHION.' },
    ],
  },
  {
    id: 539, from: SENDER.PRESS, mode: 'player', on: 'review', w: 4,
    when: f => f.noms > 0 && !f.last,
    text: () => ['THE MORNING AFTER THE AWARDS. ONE SHOE WAS FOUND ON THE STAGE.', 'LEFT FOOT, VERY SHINY. OUR READERS SUSPECT YOU.'],
    replies: [
      { t: 'I HAVE BOTH OF MINE', say: 'THAT IS JUST WHAT A MAN WITH ONE SHOE WOULD SAY. WE DIG ON.', then: { id: 541, in: 2 } },
      { t: 'FINE. IT IS MINE', say: 'YOUR CONFESSION IS ON PAGE FOUR. THE SHOE GOT PAGE ONE.', fx: [[FX.XP, 3]] },
    ],
  },

  // ---- follow-ups ----------------------------------------------------------------------------------------
  {
    id: 540, from: SENDER.MUM, mode: 'player', follow: true,   // 501: the new shelf
    text: () => ['THE AWARDS SHELF IS UP. YOUR DAD USED A SPIRIT LEVEL AND BAD LANGUAGE.', 'IT SLOPES. EVERYTHING YOU WIN ENDS UP BY THE WINDOW.'],
    replies: [
      { t: 'I WILL COME AND FIX IT', say: 'HE HAS HIDDEN THE SCREWDRIVER. IT IS A MATTER OF HONOUR NOW.', fx: [[FX.XP, 6]] },
      { t: 'AT LEAST IT GETS THE SUN', say: 'THAT IS WHAT I SAID. HE HAS COME OUT OF THE SHED. BLESS YOU.', fx: [[FX.XP, 6]] },
    ],
  },
  {
    id: 541, from: SENDER.PRESS, mode: 'player', follow: true,   // 539: the shoe, in the new season
    text: () => ['THAT SHOE FROM AWARDS NIGHT. SIXTY MEN HAVE NOW TRIED IT ON.', 'IT FITS THE HOST. YOU ARE IN THE CLEAR.'],
    replies: [
      { t: 'I SAID SO ALL ALONG', say: 'YOU DID. OUR CORRECTION IS VERY SMALL AND NEXT TO THE CROSSWORD.', fx: [[FX.XP, 3]] },
      { t: 'DID HE SAY ANYTHING?', say: "HE SAID 'OW'. HE HAS BEEN HOPPING ALL SUMMER.", fx: [[FX.XP, 3]] },
    ],
  },
];
