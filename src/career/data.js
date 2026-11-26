// Career mode: static world data (clubs, kits, looks, names, calendar labels, economy).
// Pure data and two tiny pure helpers; no DOM, no randomness, nothing runs at import time
// except building constant tables.
//
// API (stable; other career modules import exactly these):
//   CLUBS: [8] { id, name, code, stars, base, kit, alt }
//          kit / alt = { shirt, shirtD, shorts, shortsD, socks, trim, fam, chip }  (palette indices, fam 'W'|'B'|'R'|'Y'|'P')
//   GK_KITS: [5] keeper kits in preference order, same shape as kit
//   LOOKS: [8] { skin, skinD, hair, hairHi }
//   FIRST_NAMES: string[>= 48], SURNAMES: string[>= 96] (A-Z only, <= 9 letters)
//   fixtureKits(homeId, awayId) -> { home, away, homeGk, awayGk }   (kit objects as worn)
//   kitSpec(kit, look, gk) -> { shirt, shirtD, shorts, shortsD, socks, trim, skin, skinD, hair, hairHi, gk }
//   ROUND_LABELS: [17] strings, ROUND_KIND: [17] 'L'|'QF'|'SF'|'F', ROUNDS = 17
//   SEASONS = 5
//   LEAGUE_PRIZES: [8] by final position, CUP_PRIZES = { winner, runnerUp, semi }
//   GATE_PER_STAR = 12 ($K per home match per star)
//   PRICE = { BUY: 1.25, FREE: 1.00, BID_MIN: 0.80, BID_MAX: 0.95, SELL_NOW: 0.70 }
//   START_BUDGET_MUL = 1.5 (x value of a 25-year-old at the club's base), OBJECTIVE_BONUS_MUL = 0.5
//   SQUAD = { START: 8, MIN: 7, MAX: 10, START_GK: 2, START_DF: 3, START_FW: 3 }
//   FREE_AGENTS = { COUNT: 12, GK: 2, DF: 5, FW: 5, OVR_MIN: 50, OVR_MAX: 66 }
//   FITNESS = { LOSS: 28, LOSS_GK: 8, RECOVER: 0.4 }
//   WINDOW_ROUNDS = [0, 8]

import { C } from '../palette.js';

function kit(shirt, shirtD, shorts, shortsD, socks, trim, fam, chip) {
  return { shirt, shirtD, shorts, shortsD, socks, trim, fam, chip };
}

// Home kit chips are eight different light colours; an away side only wears its `alt`
// against a home kit of the same family, and those alt chips (WHITE / SKY) never meet
// the same chip on the home side (checked over all 56 ordered fixtures in career_test).
export const CLUBS = [
  { id: 0, name: 'BRACKWATER UTD', code: 'BRK', stars: 5, base: 78,
    kit: kit(C.SKY, C.BLUE, C.WHITE, C.SILVER, C.SKY, C.WHITE, 'B', C.SKY),
    alt: kit(C.WHITE, C.PALE, C.BLUE, C.NAVY, C.WHITE, C.SKY, 'W', C.WHITE) },
  { id: 1, name: 'CASTLEMERE CITY', code: 'CAS', stars: 5, base: 76,
    kit: kit(C.RED, C.MAROON, C.WHITE, C.SILVER, C.RED, C.WHITE, 'R', C.RED),
    alt: kit(C.WHITE, C.PALE, C.RED, C.MAROON, C.WHITE, C.RED, 'W', C.WHITE) },
  { id: 2, name: 'FENWICK ATHLETIC', code: 'FEN', stars: 4, base: 72,
    kit: kit(C.WHITE, C.PALE, C.NAVY, C.NIGHT, C.WHITE, C.NAVY, 'W', C.WHITE),
    alt: kit(C.BLUE, C.NAVY, C.WHITE, C.SILVER, C.BLUE, C.WHITE, 'B', C.PALE) },
  { id: 3, name: 'HOLLOWMEAD TOWN', code: 'HOL', stars: 3, base: 69,
    kit: kit(C.YELLOW, C.ORANGE, C.NAVY, C.NIGHT, C.YELLOW, C.NAVY, 'Y', C.YELLOW),
    alt: kit(C.BLUE, C.NAVY, C.WHITE, C.SILVER, C.BLUE, C.YELLOW, 'B', C.SKY) },
  { id: 4, name: 'MARSHBY ROVERS', code: 'MAR', stars: 3, base: 67,
    kit: kit(C.PURPLE, C.NAVY, C.WHITE, C.SILVER, C.PURPLE, C.WHITE, 'P', C.SILVER),
    alt: kit(C.WHITE, C.PALE, C.PURPLE, C.NAVY, C.WHITE, C.PURPLE, 'W', C.WHITE) },
  { id: 5, name: 'STARLING VALE', code: 'STV', stars: 2, base: 65,
    kit: kit(C.CYAN, C.SKY, C.NAVY, C.NIGHT, C.CYAN, C.WHITE, 'B', C.CYAN),
    alt: kit(C.WHITE, C.PALE, C.CYAN, C.STEEL, C.WHITE, C.CYAN, 'W', C.WHITE) },
  { id: 6, name: 'OAKHURST RANGERS', code: 'OAK', stars: 2, base: 62,
    kit: kit(C.ORANGE, C.RUST, C.WHITE, C.SILVER, C.ORANGE, C.WHITE, 'Y', C.ORANGE),
    alt: kit(C.BLUE, C.NAVY, C.WHITE, C.SILVER, C.BLUE, C.ORANGE, 'B', C.SKY) },
  { id: 7, name: 'DUNMORE FC', code: 'DUN', stars: 1, base: 60,
    kit: kit(C.MAROON, C.BROWN0, C.WHITE, C.SILVER, C.MAROON, C.WHITE, 'R', C.SALMON),
    alt: kit(C.WHITE, C.PALE, C.MAROON, C.BROWN0, C.WHITE, C.MAROON, 'W', C.WHITE) },
];

// Keeper kits in preference order (five different families).
export const GK_KITS = [
  kit(C.YELLOW, C.ORANGE, C.NAVY, C.NIGHT, C.YELLOW, C.INK, 'Y', C.YELLOW),
  kit(C.CYAN, C.SKY, C.NAVY, C.NIGHT, C.CYAN, C.INK, 'B', C.CYAN),
  kit(C.PURPLE, C.NAVY, C.INK, C.NIGHT, C.PURPLE, C.WHITE, 'P', C.SILVER),
  kit(C.RED, C.MAROON, C.INK, C.NIGHT, C.RED, C.WHITE, 'R', C.RED),
  kit(C.WHITE, C.PALE, C.SLATE, C.NAVY, C.WHITE, C.INK, 'W', C.WHITE),
];

// Skin / hair combinations (palette indices).
export const LOOKS = [
  { skin: C.SKIN, skinD: C.TAN, hair: C.BROWN0, hairHi: C.BROWN1 },
  { skin: C.SKIN, skinD: C.SALMON, hair: C.YELLOW, hairHi: C.CREAM },
  { skin: C.TAN, skinD: C.BROWN1, hair: C.INK, hairHi: C.NIGHT },
  { skin: C.BROWN1, skinD: C.BROWN0, hair: C.INK, hairHi: C.NIGHT },
  { skin: C.SKIN, skinD: C.TAN, hair: C.RUST, hairHi: C.ORANGE },
  { skin: C.TAN, skinD: C.BROWN1, hair: C.BROWN0, hairHi: C.BROWN1 },
  { skin: C.BROWN1, skinD: C.BROWN0, hair: C.NIGHT, hairHi: C.SLATE },
  { skin: C.SKIN, skinD: C.SALMON, hair: C.NIGHT, hairHi: C.SLATE },
];

// Invented / generic names only.
export const FIRST_NAMES = [
  'ADAM', 'ALFIE', 'BEN', 'CALLUM', 'CONNOR', 'DAN', 'DEAN', 'ELLIOT',
  'EWAN', 'FINN', 'FRASER', 'GARY', 'GLEN', 'HARRY', 'IAN', 'JACK',
  'JAMIE', 'JOEL', 'KIERAN', 'KYLE', 'LEWIS', 'LIAM', 'LUKE', 'MARC',
  'MASON', 'MATT', 'NATHAN', 'NEIL', 'NOAH', 'OLLIE', 'OSCAR', 'OWEN',
  'PAUL', 'REECE', 'RHYS', 'ROB', 'ROSS', 'RYAN', 'SAM', 'SCOTT',
  'SEAN', 'STEVE', 'THEO', 'TOM', 'TONY', 'VINCE', 'WILL', 'ZAK',
  'ARLO', 'BRUNO', 'CARL', 'DEV', 'ELI', 'FELIX', 'GUS', 'HUGO',
];

export const SURNAMES = [
  'ABBOTT', 'ALDER', 'ASHBY', 'BARLOW', 'BECKLEY', 'BIRCH', 'BRAMLEY', 'BRINDLE',
  'BURROWS', 'CALDER', 'CARVER', 'CHALMERS', 'COBB', 'CROFT', 'DALBY', 'DENHAM',
  'DOWNEY', 'DRAKE', 'DUNLOP', 'EARNSHAW', 'ELLWOOD', 'FAIRLIE', 'FARROW', 'FENN',
  'FLETTON', 'FROST', 'GADSBY', 'GARNER', 'GILLARD', 'GORSE', 'GRAYSON', 'HADLEY',
  'HALLAM', 'HARTLEY', 'HAYWARD', 'HESKETH', 'HOLLIS', 'HUXLEY', 'INGRAM', 'IREDALE',
  'JARVIS', 'KEMBLE', 'KETTLE', 'KNOWLES', 'LACEY', 'LANGDON', 'LARKIN', 'LOFTUS',
  'LOWRY', 'MADDOX', 'MALLORY', 'MARLOW', 'MERCER', 'MOSELEY', 'NASH', 'NEWLAND',
  'NORCOTT', 'OAKES', 'ORWIN', 'PARRISH', 'PEMBER', 'PICKARD', 'PRYOR', 'QUINLAN',
  'RADLEY', 'RAMSDEN', 'REDFERN', 'RIDLEY', 'ROWE', 'RUDD', 'SALTER', 'SEDLEY',
  'SHAW', 'SKELTON', 'SNELL', 'STOCKTON', 'SUTCLIFF', 'TALBOT', 'TEMPLE', 'THORNE',
  'TILBURY', 'TOWNSEND', 'TULLY', 'UPTON', 'VANCE', 'VARLEY', 'WADE', 'WALSH',
  'WARDLE', 'WEBBER', 'WESTON', 'WHITBY', 'WILDING', 'WOOLLEY', 'YARDLEY', 'YATES',
  'BOSWORTH', 'CLEGG', 'DUFFY', 'FINCH', 'GOODALL', 'HOLT', 'KIRBY', 'PEARCE',
];

// Kits worn in a fixture: the away side changes to its alt when both kits share a family;
// each keeper takes the first keeper kit whose family differs from both outfield kits and
// from the other keeper's (home keeper picks first).
export function fixtureKits(homeId, awayId) {
  const home = CLUBS[homeId].kit;
  const ak = CLUBS[awayId].kit;
  const away = ak.fam === home.fam ? CLUBS[awayId].alt : ak;
  let homeGk = null, awayGk = null;
  for (let i = 0; i < GK_KITS.length && homeGk === null; i++) {
    const k = GK_KITS[i];
    if (k.fam !== home.fam && k.fam !== away.fam) homeGk = k;
  }
  for (let i = 0; i < GK_KITS.length && awayGk === null; i++) {
    const k = GK_KITS[i];
    if (k.fam !== home.fam && k.fam !== away.fam && k.fam !== homeGk.fam) awayGk = k;
  }
  return { home, away, homeGk, awayGk };
}

// The struct paintKits() takes for one sheet.
export function kitSpec(k, look, gk) {
  return {
    shirt: k.shirt, shirtD: k.shirtD, shorts: k.shorts, shortsD: k.shortsD,
    socks: k.socks, trim: k.trim,
    skin: look.skin, skinD: look.skinD, hair: look.hair, hairHi: look.hairHi,
    gk: !!gk,
  };
}

// ---- Calendar ---------------------------------------------------------------------------
export const ROUND_LABELS = [
  'L1', 'L2', 'L3', 'L4', 'QF', 'L5', 'L6', 'L7', 'L8', 'L9', 'SF',
  'L10', 'L11', 'L12', 'L13', 'L14', 'F',
];
export const ROUND_KIND = [
  'L', 'L', 'L', 'L', 'QF', 'L', 'L', 'L', 'L', 'L', 'SF',
  'L', 'L', 'L', 'L', 'L', 'F',
];
export const ROUNDS = 17;
export const SEASONS = 5;
export const WINDOW_ROUNDS = [0, 8];

// ---- Economy ($K) -------------------------------------------------------------------------
export const LEAGUE_PRIZES = [400, 300, 240, 190, 150, 110, 80, 50];
export const CUP_PRIZES = { winner: 200, runnerUp: 100, semi: 50 };
export const GATE_PER_STAR = 12;
export const PRICE = { BUY: 1.25, FREE: 1.00, BID_MIN: 0.80, BID_MAX: 0.95, SELL_NOW: 0.70 };
export const START_BUDGET_MUL = 1.5;
export const OBJECTIVE_BONUS_MUL = 0.5;

// ---- Squads, free agents, fitness --------------------------------------------------------
export const SQUAD = { START: 8, MIN: 7, MAX: 10, START_GK: 2, START_DF: 3, START_FW: 3 };
export const FREE_AGENTS = { COUNT: 12, GK: 2, DF: 5, FW: 5, OVR_MIN: 50, OVR_MAX: 66 };
export const FITNESS = { LOSS: 28, LOSS_GK: 8, RECOVER: 0.4 };
