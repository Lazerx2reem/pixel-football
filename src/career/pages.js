// Career story: the front pages' catalogue (docs/specs/career-story.md, "A front page"). Data and
// pure text builders only: reads the facts it is given, never the career state.
//
// Pages are for the big days: at most one a round (the highest w that fits), each kind once a
// season, or once a career (once: true). The words are built from the four saved args every time
// the page is shown, so an arg holds everything the text needs, the club included (the pro may
// have moved since). The body is written as one running text: page_draw.js wraps it again into
// its column, so a line may end in the middle of a sentence.
import { MONTH_NAME, PHOTO } from './story_defs.js';

const WORD = ['NO', 'ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX', 'SEVEN', 'EIGHT', 'NINE'];
const word = n => (n >= 0 && n < WORD.length ? WORD[n] : String(n));
const NTH = ['', 'FIRST', 'SECOND', 'THIRD', 'FOURTH', 'FIFTH', 'SIXTH', 'SEVENTH', 'LAST'];
const nth = n => NTH[n] || 'DOWN';
// a score in one arg: 3-1 is 301
const pack = f => f.gf * 100 + f.ga;
const score = n => Math.floor(n / 100) + '-' + (n % 100);
const level = n => Math.floor(n / 100) === n % 100;   // level after 90 minutes: a cup tie went to penalties
// one of a few headlines, by an arg
const pick = (n, list) => list[(n > 0 ? n : 0) % list.length];
const goals = n => (n === 1 ? '1 GOAL' : n + ' GOALS');
// The rival: a pro's is one man for the whole career, a manager's the manager of the club in a[0].
// A RIVALS page keeps in a[3] who the two are: 1 managers (page_draw.js puts them in coats), 0 players.
const boss = f => (f.mode === 'manager' ? 1 : 0);
const rv = (a, w) => (w.mode === 'manager' ? w.boss(a[0]) : w.rival);
const rvSur = (a, w) => (w.mode === 'manager' ? w.bossSur(a[0]) : w.rivalSur);
const month = n => MONTH_NAME[n] || 'THE MONTH';

export const PAGES = [
  // ---- the pro's days ----
  {
    k: 1, mode: 'player', once: true, w: 7, photo: PHOTO.CELEBRATE,
    when: f => f.firstGoal,
    args: f => [f.opp, pack(f), f.club, f.abs],
    head: (a, w) => pick(a[3], [w.sur + ' OFF THE MARK', 'FIRST OF MANY, ' + w.sur, w.sur + ' OPENS ACCOUNT']),
    deck: (a, w) => 'A FIRST CAREER GOAL, AND WHAT A FEELING',
    body: (a, w) => ['THE WAIT IS OVER. ' + w.pro, 'FOUND THE NET AGAINST ' + w.club(a[0]), 'IN A MATCH THAT ENDED ' + score(a[1]) + '.'],
  },
  {
    k: 2, mode: 'player', once: true, w: 6, photo: PHOTO.CROWD,
    when: f => f.debut,
    args: f => [f.opp, pack(f), f.club, -1],
    head: (a, w) => pick(a[0], ['HERE COMES ' + w.sur, 'NEW KID ON THE PITCH', 'A STAR IN THE MAKING?']),
    deck: (a, w) => w.club(a[2]) + ' HAND ' + w.sur + ' A DEBUT',
    body: (a, w) => ['NERVES? WHAT NERVES? ' + w.pro, 'PLAYED A FIRST SENIOR MATCH, ' + score(a[1]), 'AGAINST ' + w.club(a[0]) + '.'],
  },
  {
    k: 3, mode: 'player', once: true, w: 8, photo: PHOTO.CELEBRATE,
    when: f => f.debut && f.goals > 0,
    args: f => [f.opp, pack(f), f.club, f.goals],
    head: (a, w) => pick(a[0], ['DREAM DEBUT, ' + w.sur, 'INSTANT HIT ' + w.sur]),
    deck: (a, w) => (a[3] === 1 ? 'A GOAL' : word(a[3]) + ' GOALS') + ' IN THE VERY FIRST MATCH',
    body: (a, w) => ['SOME WAIT YEARS FOR A GOAL. ' + w.sur, 'WAITED ONE MATCH. IT ENDED ' + score(a[1]), 'AGAINST ' + w.club(a[0]) + '.'],
  },
  {
    k: 4, mode: 'player', w: 8, photo: PHOTO.BALL,
    when: f => f.hat,
    args: f => [f.opp, pack(f), f.goals, f.abs],
    head: (a, w) => pick(a[3], ['HAT-TRICK HERO ' + w.sur, 'HATS OFF TO ' + w.sur, w.sur + ' TAKES THE BALL']),
    deck: (a, w) => word(a[2]) + ' GOALS AGAINST ' + w.club(a[0]),
    body: (a, w) => ['THE MATCH BALL HAS A NEW HOME.', w.pro + ' SCORED ' + word(a[2]) + ' GOALS IN', 'ONE MATCH. FINAL SCORE: ' + score(a[1]) + '.'],
  },
  {
    k: 5, mode: 'player', w: 5, photo: PHOTO.CELEBRATE,
    when: f => f.hot >= 4 && f.round >= 9,
    args: f => [f.hot, f.sGoals, f.club, f.abs],
    head: (a, w) => pick(a[3], ['RED-HOT ' + w.sur, w.sur + ' CANNOT MISS', 'WHO CAN STOP ' + w.sur + '?']),
    deck: (a, w) => 'ON TARGET IN ' + word(a[0]) + ' MATCHES RUNNING',
    body: (a, w) => ['KEEPERS, LOOK AWAY NOW. THAT IS', goals(a[1]) + ' THIS SEASON FOR THE', w.club(a[2]) + ' NUMBER ONE THREAT.'],
  },
  // ---- the club's days, both careers ----
  {
    k: 6, mode: 'both', w: 7, photo: PHOTO.CELEBRATE,
    when: f => f.upset,
    args: f => [f.opp, pack(f), f.club, f.abs],
    head: (a, w) => pick(a[3], ['GIANTS TOPPLED', w.club(a[0]) + ' FELLED', 'GOLIATH GOES DOWN', 'NOBODY SAW THAT COMING']),
    deck: (a, w) => w.club(a[2]) + ' TEAR UP THE FORM BOOK',
    body: (a, w) => ['THEY SAID IT COULD NOT BE DONE.', w.club(a[0]) + ' CAME AS FAVOURITES AND', 'LEFT WITH NOTHING. IT FINISHED ' + score(a[1]) + '.'],
  },
  {
    k: 7, mode: 'both', w: 5, photo: PHOTO.CROWD,
    when: f => f.thrash,
    args: f => [f.opp, pack(f), f.club, f.abs],
    head: (a, w) => pick(a[3], [w.code(a[0]) + ' HIT FOR ' + word(Math.floor(a[1] / 100)), 'GOALS, GOALS, GOALS', 'SHOOTING PRACTICE', 'SOMEBODY COUNT THEM']),
    deck: (a, w) => w.club(a[2]) + ' RUN RIOT IN ' + score(a[1]) + ' WIN',
    body: (a, w) => ['THE SCOREBOARD NEEDED A REST AND SO', 'DID ' + w.club(a[0]) + '. THE FANS SANG', 'ALL THE WAY HOME.'],
  },
  {
    k: 8, mode: 'both', w: 4, photo: PHOTO.DEJECTED,
    when: f => f.hammered,
    args: f => [f.opp, pack(f), f.club, f.abs],
    head: (a, w) => pick(a[3], ['A NIGHT TO FORGET', 'WELL, THAT HURT', 'LEAKY ROOF AT ' + w.code(a[2])]),
    deck: (a, w) => w.club(a[2]) + ' GO DOWN ' + score(a[1]),
    body: (a, w) => ['EVERYTHING ' + w.club(a[0]) + ' HIT', 'WENT IN. THE GOOD NEWS? THERE IS', 'ALWAYS ANOTHER MATCH.'],
  },
  {
    k: 9, mode: 'both', w: 8, photo: PHOTO.CROWD,
    when: f => f.kind === 'SF' && f.cupThrough,
    args: f => [f.opp, pack(f), f.club, f.season],
    head: (a, w) => pick(a[3], ['ONE STEP FROM GLORY', 'FINAL CALL FOR ' + w.code(a[2]), 'BOOK THE BUS, WE ARE IN']),
    deck: (a, w) => w.club(a[2]) + ' REACH THE CUP FINAL',
    body: (a, w) => [w.club(a[0]) + ' ARE OUT. THE SEMI', 'ENDED ' + score(a[1]) + ', AND ONE MATCH NOW STANDS', 'BETWEEN THE TOWN AND A PARTY.'],
  },
  {
    k: 10, mode: 'both', w: 9, photo: PHOTO.TROPHY,
    when: f => f.cupWon,
    args: f => [f.opp, pack(f), f.club, f.season],
    head: (a, w) => pick(a[3], ['CUP OF CHEER', 'OUR CUP RUNNETH OVER', 'POLISH THE SILVER']),
    deck: (a, w) => w.club(a[2]) + ' WIN THE CUP',
    body: (a, w) => [(level(a[1]) ? 'IT TOOK PENALTIES AFTER ' : 'IT ENDED ') + score(a[1]) + '.', w.club(a[0]) + ' ARE BEATEN AND', 'THE RIBBONS ARE ON. SLEEP CAN WAIT.'],
  },
  {
    k: 11, mode: 'both', w: 8, photo: PHOTO.DEJECTED,
    when: f => f.cupLost,
    args: f => [f.opp, pack(f), f.club, f.season],
    head: (a, w) => pick(a[3], ['SO NEAR, YET SO FAR', 'HEARTBREAK AT THE LAST', 'ONE MATCH TOO MANY']),
    deck: (a, w) => w.club(a[2]) + ' BEATEN IN THE CUP FINAL',
    body: (a, w) => ['THE CUP GOES TO ' + w.club(a[0]), (level(a[1]) ? 'ON PENALTIES AFTER ' : 'IN A MATCH THAT ENDED ') + score(a[1]) + '.', 'HEADS UP: THE WHOLE TOWN IS PROUD.'],
  },
  {
    k: 12, mode: 'both', w: 9, photo: PHOTO.TROPHY,
    when: f => f.champions,
    args: f => [f.club, f.season, -1, -1],
    head: (a, w) => pick(a[1], ['CHAMPIONS!', 'KINGS OF THE LEAGUE', 'TOP OF THE CLASS']),
    deck: (a, w) => w.club(a[0]) + ' WIN THE LEAGUE',
    body: (a, w) => ['FOURTEEN MATCHES, SEVEN RIVALS AND ONE', 'NAME AT THE TOP. RING THE BELLS: THE', 'TITLE IS COMING HOME.'],
  },
  {
    k: 13, mode: 'both', w: 8, photo: PHOTO.DEJECTED,
    when: f => f.leagueDone && f.posWas === 1 && f.pos > 1,
    args: f => [f.club, f.season, f.pos, -1],
    head: (a, w) => pick(a[1], ['PIPPED AT THE POST', 'THE ONE THAT GOT AWAY', 'LAST-DAY AGONY']),
    deck: (a, w) => w.club(a[0]) + ' LOSE TITLE ON FINAL DAY',
    body: (a, w) => ['TOP WITH ONE MATCH TO PLAY, ' + nth(a[2]), 'WHEN IT WAS OVER. FOOTBALL CAN BE A', 'HARD GAME TO LOVE.'],
  },
  {
    k: 14, mode: 'both', w: 7, photo: PHOTO.DEJECTED,
    when: f => f.leagueDone && f.pos === 8,
    args: f => [f.club, f.season, -1, -1],
    head: (a, w) => pick(a[1], ['WOODEN SPOON SERVED', 'THE EIGHTH WONDERS', 'ONLY WAY IS UP']),
    deck: (a, w) => w.club(a[0]) + ' FINISH BOTTOM',
    body: (a, w) => ['THE TABLE DOES NOT LIE, BUT IT DOES START', 'AGAIN. A LONG SUMMER, A FRESH COAT OF', 'PAINT, AND BACK TO WORK.'],
  },
  {
    k: 15, mode: 'both', w: 6, photo: PHOTO.CROWD,
    when: f => f.winRun >= 5,
    args: f => [f.winRun, f.club, f.pos, f.abs],
    head: (a, w) => pick(a[3], ['MAKE THAT ' + word(a[0]) + ' IN A ROW', 'ON A ROLL', 'WINNING IS A HABIT']),
    deck: (a, w) => word(a[0]) + ' STRAIGHT WINS FOR ' + w.club(a[1]),
    body: (a, w) => ['SAME SONG EVERY WEEK, AND NOBODY IS TIRED', 'OF IT YET. THE RUN HAS THEM ' + nth(a[2]), 'IN THE LEAGUE.'],
  },
  {
    k: 16, mode: 'both', w: 4, photo: PHOTO.DEJECTED,
    when: f => f.lossRun >= 4,
    args: f => [f.lossRun, f.club, f.pos, f.abs],
    head: (a, w) => pick(a[3], ['WANTED: ONE WIN', 'LUCK, WHERE ARE YOU?', 'STUCK IN THE MUD']),
    deck: (a, w) => word(a[0]) + ' DEFEATS RUNNING FOR ' + w.club(a[1]),
    body: (a, w) => ['THE BUS HOME HAS BEEN QUIET LATELY. ONE', 'GOOD NIGHT WOULD CHANGE IT ALL, AND THE', 'FANS ARE STILL SINGING.'],
  },
  // ---- moves ----
  {
    k: 17, mode: 'player', on: 'season', w: 8, photo: PHOTO.SIGNING,
    when: f => f.moved && f.from >= 0,
    args: f => [f.club, f.from, f.season, -1],
    head: (a, w) => pick(a[2], ['DONE DEAL FOR ' + w.sur, w.sur + ' ON THE MOVE', 'SIGN HERE, ' + w.sur]),
    deck: (a, w) => w.club(a[1]) + ' TO ' + w.club(a[0]),
    body: (a, w) => ['THE INK IS DRY AND THE SHIRT FITS.', w.pro + ' STARTS THE SEASON IN NEW', 'COLOURS, WITH PLENTY TO PROVE.'],
  },
  {
    k: 18, mode: 'manager', on: 'season', w: 8, photo: PHOTO.HANDSHAKE,
    when: f => f.moved && f.from >= 0,
    args: f => [f.club, f.from, f.season, -1],
    head: (a, w) => pick(a[2], ['MEET THE NEW GAFFER', 'NEW HANDS ON THE WHEEL', 'HOT SEAT FILLED']),
    deck: (a, w) => w.club(a[0]) + ' NAME THEIR NEW BOSS',
    body: (a, w) => ['A FIRM HANDSHAKE, A FEW FLASHBULBS AND', 'STRAIGHT TO WORK. OVER AT', w.club(a[1]) + ' THERE IS A VACANCY.'],
  },
  // ---- the pro's season review ----
  {
    k: 19, mode: 'player', on: 'review', w: 7, photo: PHOTO.BALL,
    when: f => f.boot,
    args: f => [f.sGoals, f.club, f.season, -1],
    head: (a, w) => pick(a[2], ['TOP GUN ' + w.sur, w.sur + ' GETS GOLD BOOT', 'IF THE BOOT FITS...']),
    deck: (a, w) => w.sur + ' IS THE LEAGUE\'S TOP SCORER',
    body: (a, w) => ['LEFT FOOT, RIGHT FOOT, ANY FOOT. NOBODY', 'SCORED MORE THAN ' + w.pro + ' OF', w.club(a[1]) + ' THIS SEASON.'],
  },
  {
    k: 20, mode: 'player', on: 'review', w: 8, photo: PHOTO.TROPHY,
    when: f => f.best,
    args: f => [f.boot ? 1 : 0, f.club, f.season, -1],
    head: (a, w) => pick(a[2], ['TAKE A BOW, ' + w.sur, 'BEST OF THE LOT', 'ALL HAIL ' + w.sur]),
    deck: (a, w) => w.sur + ' IS PLAYER OF THE SEASON',
    body: (a, w) => ['THE VOTES ARE IN AND IT WAS NOT CLOSE.', w.club(a[1]) + ' HAVE A GEM' + (a[0] === 1 ? ',' : '.'), a[0] === 1 ? 'AND THE TOP SCORER\'S PRIZE AS WELL.' : 'CLEAR A SPACE ON THE SHELF.'],
  },
  {
    k: 21, mode: 'player', on: 'review', w: 4, photo: PHOTO.CELEBRATE,
    when: f => f.met,
    args: f => [f.club, f.season, -1, -1],
    head: (a, w) => pick(a[1], ['JOB DONE, ' + w.sur, w.sur + ' DELIVERS', 'TARGET? WHAT TARGET?']),
    deck: (a, w) => 'SEASON TARGET MET AT ' + w.club(a[0]),
    body: (a, w) => ['THE GAFFER ASKED AND ' + w.sur, 'ANSWERED. EXPECT THE BAR TO BE SET A', 'LITTLE HIGHER NEXT TIME.'],
  },
  // ---- the manager's days ----
  {
    k: 22, mode: 'manager', on: 'review', w: 6, photo: PHOTO.HANDSHAKE,
    when: f => f.met,
    args: f => [f.club, f.season, f.finalPos, -1],
    head: (a, w) => pick(a[1], ['BOARD ALL SMILES', 'PROMISE KEPT', 'A PAT ON THE BACK']),
    deck: (a, w) => w.club(a[0]) + ' HIT THEIR TARGET',
    body: (a, w) => ['THE CHAIRMAN WAS SEEN GRINNING IN THE CAR', 'PARK. A ' + nth(a[2]) + '-PLACE FINISH IS JUST', 'WHAT THE BOARD ORDERED.'],
  },
  {
    k: 23, mode: 'manager', on: 'review', w: 5, photo: PHOTO.DEJECTED,
    when: f => !f.met,
    args: f => [f.club, f.season, f.finalPos, -1],
    head: (a, w) => pick(a[1], ['MUST DO BETTER', 'SHORT OF THE MARK', 'BOARD WANT ANSWERS']),
    deck: (a, w) => w.club(a[0]) + ' MISS THEIR TARGET',
    body: (a, w) => ['A ' + nth(a[2]) + '-PLACE FINISH WAS NOT THE PLAN.', 'TEA WITH THE CHAIRMAN MAY BE SERVED COLD', 'THIS SUMMER.'],
  },
  {
    k: 24, mode: 'manager', w: 7, photo: PHOTO.BALL,
    when: f => f.scorer >= 0 && f.scorerGoals >= 3,
    args: f => [f.scorer, f.opp, f.scorerGoals, f.abs],
    head: (a, w) => pick(a[3], ['HAT-TRICK! ' + w.pl(a[0]), 'HANDS OFF, IT IS MY BALL', 'THREE AND EASY']),
    deck: (a, w) => w.pl(a[0]) + ' SCORES ' + word(a[2]) + ' IN ONE MATCH',
    body: (a, w) => [w.club(a[1]) + ' HAD NO ANSWER.', 'THE GAFFER HAD ONE WORD FOR ' + w.plFirst(a[0]) + ':', 'AGAIN.'],
  },
  {
    k: 25, mode: 'manager', once: true, w: 6, photo: PHOTO.CELEBRATE,
    when: f => f.kid >= 0 && f.thrash,
    args: f => [f.kid, f.opp, pack(f), f.abs],
    head: (a, w) => pick(a[3], ['CHILD\'S PLAY', 'KIDS ARE ALL RIGHT', 'SCHOOL\'S OUT']),
    deck: (a, w) => 'YOUNG ' + w.pl(a[0]) + ' STARTS IN BIG WIN',
    body: (a, w) => ['HOMEWORK CAN WAIT. A TEENAGER IN THE SIDE', 'AND A BIG WIN, ' + score(a[2]) + ', AGAINST', w.club(a[1]) + ': THE FUTURE LOOKS FUN.'],
  },
  // ---- the last page ----
  {
    k: 26, mode: 'player', on: 'review', once: true, w: 9, photo: PHOTO.CROWD,
    when: f => f.last,
    args: f => [f.cGoals, f.cApps, f.club, f.season],
    head: (a, w) => pick(a[0], ['SO LONG, ' + w.sur, 'THANKS FOR THE MEMORIES', 'ONE LAST WAVE']),
    deck: (a, w) => w.pro + ' SAYS GOODBYE',
    body: (a, w) => [a[1] + ' MATCHES, ' + goals(a[0]) + ' AND A LOT OF', 'MUDDY SHIRTS. THE ' + w.club(a[2]), 'FANS STAYED TO SING THE NAME ONCE MORE.'],
  },
  {
    k: 27, mode: 'manager', on: 'review', once: true, w: 9, photo: PHOTO.CROWD,
    when: f => f.last,
    args: f => [f.club, f.season, f.finalPos, -1],
    head: (a, w) => pick(a[0], ['THE LAST TEAM TALK', 'GAFFER HANGS UP THE COAT', 'LIGHTS OUT, BOSS']),
    deck: (a, w) => 'THE BOSS BOWS OUT AT ' + w.club(a[0]),
    body: (a, w) => ['THE DUGOUT WILL NOT BE THE SAME. THE FANS', 'STAYED LONG AFTER THE FINAL WHISTLE TO', 'SAY THANK YOU.'],
  },
  // ---- the rival ----
  {
    k: 28, mode: 'both', once: true, w: 8, photo: PHOTO.RIVALS,
    when: f => f.rivalIntro && f.rivalClub >= 0,
    args: f => [f.rivalClub, f.club, f.fw ? 1 : 0, boss(f)],
    head: (a, w) => (a[3] === 1 ? 'THIS TOWN AIN\'T BIG...' : w.sur + ' OR ' + w.rivalSur + '?'),
    deck: (a, w) => (a[3] === 1 ? rvSur(a, w) + ' FANCIES A SCRAP WITH ' + w.code(a[1]) : 'ONE LEAGUE, TWO BIG ' + (a[2] === 1 ? 'STRIKERS' : 'DEFENDERS')),
    body: (a, w) => (a[3] === 1
      ? [rv(a, w) + ' OF', w.club(a[0]) + ' HAS PICKED A RIVAL:', 'OUR OWN GAFFER. FETCH THE POPCORN.']
      : ['EVERY PUB HAS A VIEW. HALF SAY', w.pro + ', HALF SAY ' + w.rival, 'OF ' + w.club(a[0]) + '.']),
  },
  {
    k: 29, mode: 'both', w: 6, photo: PHOTO.RIVALS,
    when: f => f.vsRival && f.res === 1,
    args: f => [f.rivalClub, pack(f), f.club, boss(f)],
    head: (a, w) => pick(a[1], ['ONE UP ON ' + rvSur(a, w), 'BRAGGING RIGHTS: OURS', 'SORRY, ' + rvSur(a, w)]),
    deck: (a, w) => w.club(a[2]) + ' SEE OFF ' + w.club(a[0]),
    body: (a, w) => [(level(a[1]) ? 'PENALTIES, AFTER ' : 'IT ENDED ') + score(a[1]) + '.', rv(a, w) + ' SHOOK HANDS, SAID', 'LITTLE AND WAS FIRST ON THE BUS.'],
  },
  {
    k: 30, mode: 'both', w: 5, photo: PHOTO.RIVALS,
    when: f => f.vsRival && f.res === -1,
    args: f => [f.rivalClub, pack(f), f.club, boss(f)],
    head: (a, w) => pick(a[1], [rvSur(a, w) + ' LAUGHS LAST', 'ANYONE BUT THEM', 'HE WON\'T LET THIS GO']),
    deck: (a, w) => w.club(a[2]) + ' LOSE TO ' + w.club(a[0]),
    body: (a, w) => [(level(a[1]) ? 'PENALTIES, AFTER ' : 'IT ENDED ') + score(a[1]) + '.', rv(a, w) + ' WAS SEEN WHISTLING', 'IN THE CAR PARK. LOUDLY.'],
  },
  {
    k: 31, mode: 'player', w: 6, photo: PHOTO.RIVALS,
    when: f => f.round === 8 && f.rivalOn && !f.rivalIntro && f.fw && f.sGoals + f.rvSGoals >= 4,
    args: f => [f.sGoals, f.rvSGoals, f.season, 0],
    head: (a, w) => (a[0] > a[1] + 3 ? w.sur + ' MILES AHEAD' : a[0] > a[1] ? w.sur + ' BY A NOSE' : a[0] < a[1] ? 'CATCH ' + w.rivalSur + ' QUICK' : 'NECK AND NECK'),
    deck: (a, w) => w.sur + ' ' + a[0] + ', ' + w.rivalSur + ' ' + a[1] + ' AT HALFWAY',
    body: (a, w) => ['HALF A SEASON GONE IN THE GREAT GOAL RACE.', a[0] === a[1] ? 'NOBODY CAN SPLIT THEM. EACH ONE' : (a[0] > a[1] ? w.pro : w.rival) + ' LEADS. THE OTHER ONE', 'SAYS HE HAS NOT LOOKED. HE HAS LOOKED.'],
  },
  {
    k: 32, mode: 'player', on: 'season', w: 9, photo: PHOTO.RIVALS,
    when: f => f.rivalJoined,
    args: f => [f.club, f.moved ? 1 : 0, f.season, 0],
    head: (a, w) => pick(a[2], ['AWKWARD!', 'ROOM FOR TWO?', 'IF YOU CAN\'T BEAT THEM']),
    deck: (a, w) => w.sur + ' AND ' + w.rivalSur + ' ON THE SAME SIDE',
    body: (a, w) => [(a[1] === 1 ? w.pro : w.rival) + ' HAS SIGNED FOR', w.club(a[0]) + '. OLD RIVALS, ONE', 'DRESSING ROOM. WHO GETS THE GOOD PEG?'],
  },
  {
    k: 33, mode: 'player', on: 'review', w: 6, photo: PHOTO.RIVALS,
    when: f => f.rivalOn && f.beatRival,
    args: f => [f.sGoals, f.rvSGoals, f.fw && f.sGoals > f.rvSGoals ? 1 : 0, 0],
    head: (a, w) => pick(a[0], [w.sur + ' WINS THE DUEL', 'EAT YOUR HEART OUT', 'READ IT, ' + w.rivalSur]),
    deck: (a, w) => (a[2] === 1 ? a[0] + ' GOALS TO ' + a[1] + ' OVER THE SEASON' : 'THE BETTER SEASON OF THE TWO'),
    body: (a, w) => ['ALL YEAR THEY ASKED: ' + w.sur, 'OR ' + w.rivalSur + '? THE SUMS ARE DONE.', 'PIN THIS PAGE UP WHERE HE CAN SEE IT.'],
  },
  {
    k: 34, mode: 'player', on: 'review', w: 5, photo: PHOTO.RIVALS,
    when: f => f.rivalOn && !f.beatRival && f.rivalClub >= 0 && (f.fw ? f.race < 0 : f.raceRat < 0),
    args: f => [f.sGoals, f.rvSGoals, f.fw ? 1 : 0, 0],
    head: (a, w) => pick(a[1], ['ROUND ONE TO ' + w.rivalSur, w.rivalSur + ' HAS THE EDGE', 'SECOND BEST, FOR NOW']),
    deck: (a, w) => (a[2] === 1 ? a[1] + ' GOALS TO ' + a[0] + ' OVER THE SEASON' : w.rivalSur + ' HAD THE BETTER SEASON'),
    body: (a, w) => ['A LONG SUMMER FOR ' + w.pro + ',', 'WITH ONE NAME PINNED OVER THE KETTLE:', w.rival + '. ROLL ON AUGUST.'],
  },
  {
    k: 35, mode: 'manager', on: 'review', w: 6, photo: PHOTO.RIVALS,      // (6: it shares the day with the board's page, k22)
    when: f => f.rivalOn && f.beatRival,
    args: f => [f.rivalClub, f.club, f.finalPos * 10 + f.rivalFinal, 1],
    head: (a, w) => pick(a[2], ['LOOK DOWN, WAVE', 'VIEW FROM ABOVE', 'MIND GAMES: NO CONTEST']),
    deck: (a, w) => w.club(a[1]) + ' END ABOVE ' + w.club(a[0]),
    body: (a, w) => [w.code(a[1]) + ' ' + nth(Math.floor(a[2] / 10)) + ', ' + w.code(a[0]) + ' ' + nth(a[2] % 10) + '. ' + rv(a, w), 'SAYS THE TABLE MEANS NOTHING. HE SAID', 'IT THREE TIMES.'],
  },
  {
    k: 36, mode: 'manager', on: 'review', w: 7, photo: PHOTO.RIVALS,
    when: f => f.rivalOn && !f.beatRival && f.rivalFinal === 1,
    args: f => [f.rivalClub, f.club, f.season, 1],
    head: (a, w) => pick(a[2], ['OF ALL THE CLUBS...', 'THEIR PARTY, NOT OURS', 'DRAW THE CURTAINS']),
    deck: (a, w) => rvSur(a, w) + ' TAKES THE TITLE',
    body: (a, w) => [w.club(a[0]) + ' ARE CHAMPIONS, AND', rv(a, w) + ' HAS PROMISED TO BE', 'MODEST ABOUT IT. NOBODY IS HOLDING ON.'],
  },
  {
    k: 37, mode: 'player', on: 'review', w: 6, photo: PHOTO.RIVALS,
    when: f => f.rvBest || f.rvBoot,
    args: f => [f.rvBest ? 1 : 0, f.rvBoot ? 1 : 0, f.season, 0],
    head: (a, w) => pick(a[2], [w.rivalSur + ' CLEANS UP', 'NOT HIM. ANYONE BUT HIM', 'CLAP. SMILE. REPEAT.']),
    deck: (a, w) => w.rivalSur + (a[0] === 1 ? ' IS PLAYER OF THE SEASON' : ' WINS THE GOLDEN BOOT'),
    body: (a, w) => ['THE CAMERA FOUND ' + w.pro, 'JUST AS THE NAME WAS READ OUT. A VERY', 'BRAVE ROUND OF APPLAUSE.'],
  },
  // ---- awards and milestones ----
  {
    k: 38, mode: 'player', w: 5, photo: PHOTO.AWARD,
    when: f => f.potm,
    args: f => [f.month, f.mGoals, f.club, f.season],
    head: (a, w) => pick(a[0] + a[3], ['MONTHLY MARVEL', w.sur + '\'S MONTH', 'FLAVOUR OF THE MONTH']),
    deck: (a, w) => w.sur + ': PLAYER OF THE MONTH',
    body: (a, w) => [month(a[0]) + ' BELONGED TO ' + w.pro, 'OF ' + w.club(a[2]) + (a[1] > 1 ? ', WITH ' + goals(a[1]) + '.' : '.'), 'THE MANTELPIECE MAY NEED A SECOND SHELF.'],
  },
  {
    k: 39, mode: 'manager', w: 6, photo: PHOTO.AWARD,
    when: f => f.bossMonth,
    args: f => [f.month, f.mPts, f.club, f.season],
    head: (a, w) => pick(a[0] + a[3], ['GAFFER OF THE MONTH', 'THE MIDAS TOUCH', 'THE BOSS IS THE BOSS']),
    deck: (a, w) => w.code(a[2]) + ' BOSS IS MANAGER OF THE MONTH',
    body: (a, w) => [a[1] + ' LEAGUE POINTS IN ' + month(a[0]) + ' FOR', w.club(a[2]) + '. THEY SAY THE AWARD', 'IS CURSED. THEY SAY THAT EVERY MONTH.'],
  },
  {
    k: 40, mode: 'player', w: 8, photo: PHOTO.CELEBRATE,
    when: f => f.goalMark === 50 || f.goalMark === 100,
    args: f => [f.goalMark, f.opp, f.club, pack(f)],
    head: (a, w) => (a[0] >= 100 ? 'TON UP, ' + w.sur : 'NIFTY FIFTY, ' + w.sur),
    deck: (a, w) => a[0] + ' CAREER GOALS AND STILL HUNGRY',
    body: (a, w) => ['THE LANDMARK CAME AGAINST', w.club(a[1]) + '. ' + w.pro, 'KEPT COUNT. OF COURSE HE DID.'],
  },
  {
    k: 41, mode: 'manager', w: 6, photo: PHOTO.CROWD,
    when: f => f.winMark >= 25,
    args: f => [f.winMark, f.opp, f.club, pack(f)],
    head: (a, w) => (a[0] >= 50 ? 'FIFTY AND COUNTING' : 'SILVER JUBILEE'),
    deck: (a, w) => 'CAREER WIN NUMBER ' + a[0] + ' FOR THE BOSS',
    body: (a, w) => [w.club(a[1]) + ' WERE THE LATEST TO GO,', 'BEATEN ' + score(a[3]) + '. THE GAFFER CLAIMED NOT TO', 'KNOW THE NUMBER. THE CAKE GAVE IT AWAY.'],
  },
  {
    k: 42, mode: 'player', on: 'review', w: 8, photo: PHOTO.AWARD,
    when: f => f.young && !f.best,
    args: f => [f.boot ? 1 : 0, f.club, f.season, -1],
    head: (a, w) => pick(a[2], ['BOY WONDER ' + w.sur, 'KID GLOVES OFF', 'THE FUTURE IS HERE']),
    deck: (a, w) => w.sur + ' IS YOUNG PLAYER OF THE SEASON',
    body: (a, w) => ['A SPEECH, A SMART JACKET AND A PRIZE FOR', w.pro + (a[0] === 1 ? ', PLUS THE GOLDEN BOOT.' : ' OF ' + w.club(a[1]) + '.'), 'UP PAST BEDTIME, TOO.'],
  },
  {
    k: 43, mode: 'manager', on: 'review', w: 8, photo: PHOTO.AWARD,
    when: f => f.mots,
    args: f => [f.club, f.finalPos, f.season, -1],
    head: (a, w) => pick(a[2], ['BOSS OF BOSSES', 'THE GAFFER TAKES GOLD', 'SPEECH! SPEECH!']),
    deck: (a, w) => w.code(a[0]) + ' BOSS IS MANAGER OF THE SEASON',
    body: (a, w) => [w.club(a[0]) + ' FINISHED ' + nth(a[1]) + ' AND', 'THE ROOM STOOD UP. THE GAFFER THANKED', 'EVERYBODY, THEN THE TEA LADY TWICE.'],
  },
  {
    k: 44, mode: 'player', on: 'review', once: true, w: 9, photo: PHOTO.AWARD,
    when: f => f.boot && f.best && f.young && !f.last,
    args: f => [f.sGoals, f.club, f.season, -1],
    head: (a, w) => 'LEAVE SOME FOR US, SON',
    deck: (a, w) => w.sur + ' WINS ALL THREE AWARDS',
    body: (a, w) => ['BEST PLAYER, BEST YOUNG PLAYER AND', goals(a[0]) + ' FOR THE GOLDEN BOOT.', w.club(a[1]) + ' SENT A VAN.'],
  },
];
