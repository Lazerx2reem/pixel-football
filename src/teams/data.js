// Teams for the 1-player / 2-player modes: 16 clubs in two leagues and 16 countries (NATIONS,
// src/teams/nations.js), their kits and their fixed squads. Pure data plus pure helpers; no DOM,
// no randomness.
//
// API (stable; src/teams/teams.js and the team screens import exactly these):
//   LEAGUES: [3] league names (<= 16 chars): the two club leagues, then NATIONS
//   CLUB_N = 16 (the clubs, ids 0..15: the ones the TEAMS edits hold), TEAM_N = 32,
//   NATION_BASE = 16 (the first country's id); isNation(id) -> bool (16..31)
//   TEAM_CLUBS: [32] { id, name, code, stars, league, base, kit, alt }
//     ids 0..7 are the career clubs (src/career/data.js CLUBS: same name, code, stars, base and
//     the same kit / alt objects), league 0; ids 8..15 are the second league, league 1; ids
//     16..31 the countries, league 2 (strongest first). 32 different codes.
//     kit / alt = { shirt, shirtD, shorts, shortsD, socks, trim, fam, chip } (career kit shape)
//   EXTRA_SURNAMES: string[] invented surnames (A-Z, <= 9 letters), on top of career SURNAMES
//   ROSTERS: [32][8] { first, name, pos, age, pac, sho, pas, def, gk, look } (all ints but the
//     names). Squad order [GK, DF, DF, FW, FW, GK, DF, FW]: 0..4 the default five, 5..7 bench.
//     Generated once by tools/gen_teams.mjs (fixed seed) and pasted here, so the squads never
//     change when the career model changes; the countries' (16..31) by tools/gen_nations.mjs.
//   teamKits(homeId, awayId) -> { home, away, homeGk, awayGk }   (kit objects as worn)
//     The away side wears its alt when its kit has the same family OR the same chip as the
//     home kit (so also in a mirror match); keepers as career fixtureKits.

import { C } from '../palette.js';
import { CLUBS, GK_KITS } from '../career/data.js';
import { NATIONS, NATION_ROSTERS } from './nations.js';

export const LEAGUES = ['COUNTY LEAGUE', 'COAST LEAGUE', 'NATIONS'];
export const CLUB_N = 16;
export const NATION_BASE = 16;
export const TEAM_N = 32;
export function isNation(id) { return Number.isInteger(id) && id >= NATION_BASE && id < TEAM_N; }

function kit(shirt, shirtD, shorts, shortsD, socks, trim, fam, chip) {
  return { shirt, shirtD, shorts, shortsD, socks, trim, fam, chip };
}

// The eight Coast League clubs (invented names). Kit families as career spec 5.1; every
// pair of the 16 clubs (and every mirror match) is checked by tools/teams_test.mjs.
const COAST = [
  { name: 'PORTHAVEN UTD', code: 'PHV', stars: 5, base: 79,
    kit: kit(C.BLUE, C.NAVY, C.WHITE, C.SILVER, C.BLUE, C.WHITE, 'B', C.SKY),
    alt: kit(C.WHITE, C.PALE, C.NAVY, C.NIGHT, C.WHITE, C.BLUE, 'W', C.WHITE) },
  { name: 'GULLSTONE CITY', code: 'GUL', stars: 4, base: 74,
    kit: kit(C.WHITE, C.PALE, C.INK, C.NIGHT, C.WHITE, C.INK, 'W', C.CHALK),
    alt: kit(C.RED, C.MAROON, C.INK, C.NIGHT, C.RED, C.WHITE, 'R', C.RED) },
  { name: 'SEAHOLM ALBION', code: 'SEA', stars: 4, base: 71,
    kit: kit(C.RUST, C.MAROON, C.NAVY, C.NIGHT, C.RUST, C.CREAM, 'R', C.ORANGE),
    alt: kit(C.WHITE, C.PALE, C.RUST, C.MAROON, C.WHITE, C.RUST, 'W', C.WHITE) },
  { name: 'CRAGMOOR TOWN', code: 'CRG', stars: 3, base: 68,
    kit: kit(C.YELLOW, C.ORANGE, C.INK, C.NIGHT, C.INK, C.INK, 'Y', C.YELLOW),
    alt: kit(C.WHITE, C.PALE, C.INK, C.NIGHT, C.WHITE, C.YELLOW, 'W', C.WHITE) },
  { name: 'TIDESBURY FC', code: 'TID', stars: 3, base: 66,
    kit: kit(C.PURPLE, C.NAVY, C.YELLOW, C.ORANGE, C.PURPLE, C.YELLOW, 'P', C.CREAM),
    alt: kit(C.WHITE, C.PALE, C.PURPLE, C.NAVY, C.WHITE, C.PURPLE, 'W', C.WHITE) },
  { name: 'MERRICK BAY', code: 'MRK', stars: 2, base: 64,
    kit: kit(C.MAROON, C.BROWN0, C.SKY, C.BLUE, C.SKY, C.SKY, 'R', C.SKY),
    alt: kit(C.WHITE, C.PALE, C.MAROON, C.BROWN0, C.WHITE, C.SKY, 'W', C.WHITE) },
  { name: 'COVEWICK RANGERS', code: 'CVW', stars: 2, base: 61,
    kit: kit(C.PALE, C.STEEL, C.NAVY, C.NIGHT, C.PALE, C.NAVY, 'W', C.CHALK),
    alt: kit(C.RED, C.MAROON, C.WHITE, C.SILVER, C.RED, C.WHITE, 'R', C.RED) },
  { name: 'BRINEHAM UNITED', code: 'BRN', stars: 1, base: 58,
    kit: kit(C.GREY, C.SLATE, C.INK, C.NIGHT, C.GREY, C.ORANGE, 'P', C.SILVER),
    alt: kit(C.YELLOW, C.ORANGE, C.NAVY, C.NIGHT, C.YELLOW, C.NAVY, 'Y', C.YELLOW) },
];

export const TEAM_CLUBS = [];
for (let i = 0; i < CLUBS.length; i++) {
  const c = CLUBS[i];
  TEAM_CLUBS.push({ id: i, name: c.name, code: c.code, stars: c.stars, league: 0, base: c.base, kit: c.kit, alt: c.alt });
}
for (let i = 0; i < COAST.length; i++) {
  const c = COAST[i];
  TEAM_CLUBS.push({ id: 8 + i, name: c.name, code: c.code, stars: c.stars, league: 1, base: c.base, kit: c.kit, alt: c.alt });
}
for (let i = 0; i < NATIONS.length; i++) {
  const c = NATIONS[i];
  TEAM_CLUBS.push({ id: NATION_BASE + i, name: c.name, code: c.code, stars: c.stars, league: 2, base: c.base, kit: c.kit, alt: c.alt });
}

// Invented surnames for the squads (career SURNAMES has fewer than the 128 needed).
export const EXTRA_SURNAMES = [
  'BRANSOME', 'CALLOWAY', 'DARNLEY', 'EDGEWORTH', 'FARNDALE', 'GLEDHILL', 'KESWORTH', 'LINTHORPE',
  'NETHERCOT', 'OVERDALE', 'PENROSE', 'QUARRIER', 'ROOKWOOD', 'SANDIFORD', 'TREDWELL', 'VOSPER',
  'YELLAND', 'COLTHORPE', 'DUNSFORD', 'ELMSWORTH', 'FOXLEY', 'GRISDALE', 'HEMSLEY', 'KILBRIDE',
  'LANGTREE', 'MOSSOP', 'NORBURY', 'OSWIN', 'PADGETT', 'SHERBOURN', 'TOLLAND', 'WENLOCK',
  'BYWORTH', 'CRANSHAW', 'DIBDEN', 'FAIRCLOTH', 'HALLOWS', 'KNAPTON', 'LOWTHER', 'MELLING',
];

// Kits worn in a fixture (see the header).
export function teamKits(homeId, awayId) {
  const home = TEAM_CLUBS[homeId].kit;
  const ak = TEAM_CLUBS[awayId].kit;
  const away = ak.fam === home.fam || ak.chip === home.chip ? TEAM_CLUBS[awayId].alt : ak;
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

// ---- Squads (generated by tools/gen_teams.mjs; do not edit by hand) ------------------------
export const ROSTERS = [
  // 0 BRACKWATER UTD (5 star, base 78)
  [
    { first: 'MATT', name: 'NETHERCOT', pos: 0, age: 29, pac: 56, sho: 38, pas: 66, def: 56, gk: 81, look: 5 },
    { first: 'GARY', name: 'PADGETT', pos: 1, age: 30, pac: 77, sho: 70, pas: 74, def: 85, gk: 12, look: 6 },
    { first: 'IAN', name: 'FARROW', pos: 1, age: 30, pac: 75, sho: 63, pas: 71, def: 85, gk: 13, look: 5 },
    { first: 'HUGO', name: 'KIRBY', pos: 2, age: 25, pac: 81, sho: 80, pas: 80, def: 59, gk: 22, look: 0 },
    { first: 'PAUL', name: 'SUTCLIFF', pos: 2, age: 24, pac: 74, sho: 84, pas: 74, def: 64, gk: 25, look: 1 },
    { first: 'CONNOR', name: 'GOODALL', pos: 0, age: 22, pac: 53, sho: 38, pas: 66, def: 44, gk: 77, look: 5 },
    { first: 'SAM', name: 'THORNE', pos: 1, age: 21, pac: 69, sho: 57, pas: 78, def: 81, gk: 19, look: 5 },
    { first: 'KIERAN', name: 'HUXLEY', pos: 2, age: 21, pac: 74, sho: 80, pas: 73, def: 60, gk: 10, look: 6 },
  ],
  // 1 CASTLEMERE CITY (5 star, base 76)
  [
    { first: 'JOEL', name: 'PEARCE', pos: 0, age: 28, pac: 49, sho: 38, pas: 69, def: 43, gk: 78, look: 6 },
    { first: 'THEO', name: 'BRINDLE', pos: 1, age: 22, pac: 74, sho: 66, pas: 72, def: 85, gk: 25, look: 4 },
    { first: 'BRUNO', name: 'CRANSHAW', pos: 1, age: 30, pac: 78, sho: 64, pas: 74, def: 76, gk: 21, look: 0 },
    { first: 'SEAN', name: 'WENLOCK', pos: 2, age: 22, pac: 77, sho: 80, pas: 71, def: 62, gk: 10, look: 5 },
    { first: 'STEVE', name: 'SANDIFORD', pos: 2, age: 24, pac: 77, sho: 79, pas: 74, def: 54, gk: 11, look: 0 },
    { first: 'MARC', name: 'CALDER', pos: 0, age: 33, pac: 42, sho: 36, pas: 63, def: 51, gk: 75, look: 0 },
    { first: 'ALFIE', name: 'GORSE', pos: 1, age: 22, pac: 73, sho: 64, pas: 69, def: 79, gk: 20, look: 1 },
    { first: 'ZAK', name: 'LACEY', pos: 2, age: 24, pac: 73, sho: 81, pas: 65, def: 56, gk: 24, look: 1 },
  ],
  // 2 FENWICK ATHLETIC (4 star, base 72)
  [
    { first: 'NEIL', name: 'OVERDALE', pos: 0, age: 24, pac: 53, sho: 43, pas: 61, def: 47, gk: 75, look: 1 },
    { first: 'ARLO', name: 'BYWORTH', pos: 1, age: 29, pac: 73, sho: 63, pas: 71, def: 77, gk: 19, look: 4 },
    { first: 'LIAM', name: 'SALTER', pos: 1, age: 26, pac: 66, sho: 55, pas: 71, def: 79, gk: 11, look: 3 },
    { first: 'ELI', name: 'PICKARD', pos: 2, age: 25, pac: 70, sho: 79, pas: 66, def: 58, gk: 23, look: 3 },
    { first: 'THEO', name: 'DIBDEN', pos: 2, age: 30, pac: 69, sho: 78, pas: 69, def: 49, gk: 25, look: 4 },
    { first: 'MASON', name: 'SKELTON', pos: 0, age: 22, pac: 37, sho: 31, pas: 52, def: 42, gk: 71, look: 3 },
    { first: 'NOAH', name: 'COBB', pos: 1, age: 20, pac: 76, sho: 59, pas: 69, def: 70, gk: 11, look: 5 },
    { first: 'HARRY', name: 'SNELL', pos: 2, age: 18, pac: 70, sho: 76, pas: 68, def: 53, gk: 15, look: 2 },
  ],
  // 3 HOLLOWMEAD TOWN (3 star, base 69)
  [
    { first: 'LUKE', name: 'FARNDALE', pos: 0, age: 32, pac: 39, sho: 40, pas: 54, def: 46, gk: 73, look: 6 },
    { first: 'SCOTT', name: 'HALLOWS', pos: 1, age: 29, pac: 69, sho: 60, pas: 71, def: 73, gk: 17, look: 3 },
    { first: 'CALLUM', name: 'MADDOX', pos: 1, age: 29, pac: 65, sho: 56, pas: 64, def: 75, gk: 21, look: 5 },
    { first: 'ELI', name: 'YATES', pos: 2, age: 31, pac: 71, sho: 74, pas: 64, def: 50, gk: 25, look: 2 },
    { first: 'SAM', name: 'CROFT', pos: 2, age: 23, pac: 70, sho: 72, pas: 69, def: 47, gk: 22, look: 7 },
    { first: 'NEIL', name: 'DALBY', pos: 0, age: 29, pac: 43, sho: 26, pas: 58, def: 38, gk: 66, look: 7 },
    { first: 'JAMIE', name: 'DUNLOP', pos: 1, age: 21, pac: 69, sho: 55, pas: 59, def: 74, gk: 16, look: 2 },
    { first: 'KYLE', name: 'TOWNSEND', pos: 2, age: 23, pac: 65, sho: 73, pas: 67, def: 53, gk: 11, look: 3 },
  ],
  // 4 MARSHBY ROVERS (3 star, base 67)
  [
    { first: 'HARRY', name: 'TULLY', pos: 0, age: 28, pac: 47, sho: 34, pas: 59, def: 45, gk: 70, look: 0 },
    { first: 'HARRY', name: 'MALLORY', pos: 1, age: 21, pac: 68, sho: 57, pas: 66, def: 71, gk: 22, look: 5 },
    { first: 'FRASER', name: 'TALBOT', pos: 1, age: 25, pac: 65, sho: 55, pas: 62, def: 71, gk: 12, look: 3 },
    { first: 'DEAN', name: 'NORCOTT', pos: 2, age: 30, pac: 68, sho: 75, pas: 60, def: 44, gk: 23, look: 1 },
    { first: 'DEAN', name: 'DRAKE', pos: 2, age: 24, pac: 63, sho: 73, pas: 65, def: 49, gk: 23, look: 2 },
    { first: 'KYLE', name: 'STOCKTON', pos: 0, age: 20, pac: 39, sho: 33, pas: 48, def: 31, gk: 64, look: 3 },
    { first: 'GUS', name: 'FAIRCLOTH', pos: 1, age: 21, pac: 67, sho: 55, pas: 63, def: 66, gk: 20, look: 6 },
    { first: 'ROB', name: 'ELMSWORTH', pos: 2, age: 22, pac: 64, sho: 66, pas: 70, def: 50, gk: 15, look: 3 },
  ],
  // 5 STARLING VALE (2 star, base 65)
  [
    { first: 'ZAK', name: 'WESTON', pos: 0, age: 26, pac: 45, sho: 30, pas: 50, def: 41, gk: 69, look: 7 },
    { first: 'DAN', name: 'KNOWLES', pos: 1, age: 24, pac: 65, sho: 56, pas: 63, def: 71, gk: 22, look: 5 },
    { first: 'IAN', name: 'KILBRIDE', pos: 1, age: 27, pac: 66, sho: 45, pas: 59, def: 70, gk: 19, look: 4 },
    { first: 'FINN', name: 'EDGEWORTH', pos: 2, age: 28, pac: 65, sho: 67, pas: 67, def: 52, gk: 19, look: 5 },
    { first: 'ELI', name: 'HAYWARD', pos: 2, age: 22, pac: 70, sho: 67, pas: 58, def: 50, gk: 10, look: 4 },
    { first: 'ADAM', name: 'GARNER', pos: 0, age: 31, pac: 30, sho: 20, pas: 53, def: 31, gk: 61, look: 4 },
    { first: 'GUS', name: 'MERCER', pos: 1, age: 18, pac: 60, sho: 48, pas: 66, def: 66, gk: 22, look: 2 },
    { first: 'ROSS', name: 'HOLT', pos: 2, age: 21, pac: 65, sho: 63, pas: 63, def: 39, gk: 17, look: 7 },
  ],
  // 6 OAKHURST RANGERS (2 star, base 62)
  [
    { first: 'CONNOR', name: 'YELLAND', pos: 0, age: 32, pac: 36, sho: 25, pas: 45, def: 31, gk: 66, look: 6 },
    { first: 'FRASER', name: 'DENHAM', pos: 1, age: 31, pac: 68, sho: 45, pas: 56, def: 69, gk: 10, look: 3 },
    { first: 'THEO', name: 'GRISDALE', pos: 1, age: 31, pac: 65, sho: 48, pas: 60, def: 63, gk: 20, look: 6 },
    { first: 'REECE', name: 'RADLEY', pos: 2, age: 25, pac: 65, sho: 70, pas: 56, def: 37, gk: 14, look: 5 },
    { first: 'WILL', name: 'LOWTHER', pos: 2, age: 23, pac: 62, sho: 66, pas: 62, def: 37, gk: 10, look: 0 },
    { first: 'EWAN', name: 'SHERBOURN', pos: 0, age: 25, pac: 34, sho: 26, pas: 49, def: 35, gk: 61, look: 4 },
    { first: 'OSCAR', name: 'KESWORTH', pos: 1, age: 23, pac: 62, sho: 47, pas: 60, def: 60, gk: 21, look: 3 },
    { first: 'DEV', name: 'GRAYSON', pos: 2, age: 22, pac: 64, sho: 60, pas: 61, def: 47, gk: 18, look: 2 },
  ],
  // 7 DUNMORE FC (1 star, base 60)
  [
    { first: 'RHYS', name: 'ORWIN', pos: 0, age: 25, pac: 38, sho: 26, pas: 48, def: 36, gk: 63, look: 4 },
    { first: 'ROSS', name: 'NEWLAND', pos: 1, age: 29, pac: 60, sho: 51, pas: 58, def: 65, gk: 24, look: 0 },
    { first: 'DEAN', name: 'REDFERN', pos: 1, age: 24, pac: 60, sho: 42, pas: 56, def: 65, gk: 14, look: 7 },
    { first: 'LUKE', name: 'CLEGG', pos: 2, age: 31, pac: 61, sho: 65, pas: 60, def: 39, gk: 21, look: 3 },
    { first: 'BEN', name: 'FROST', pos: 2, age: 25, pac: 56, sho: 66, pas: 59, def: 39, gk: 22, look: 0 },
    { first: 'WILL', name: 'TREDWELL', pos: 0, age: 26, pac: 28, sho: 15, pas: 39, def: 23, gk: 59, look: 4 },
    { first: 'BRUNO', name: 'HEMSLEY', pos: 1, age: 24, pac: 57, sho: 41, pas: 58, def: 61, gk: 22, look: 4 },
    { first: 'TOM', name: 'FLETTON', pos: 2, age: 18, pac: 61, sho: 60, pas: 51, def: 36, gk: 12, look: 4 },
  ],
  // 8 PORTHAVEN UTD (5 star, base 79)
  [
    { first: 'CARL', name: 'QUARRIER', pos: 0, age: 25, pac: 60, sho: 50, pas: 69, def: 46, gk: 82, look: 3 },
    { first: 'REECE', name: 'OAKES', pos: 1, age: 30, pac: 86, sho: 68, pas: 77, def: 80, gk: 10, look: 7 },
    { first: 'ELI', name: 'BARLOW', pos: 1, age: 21, pac: 76, sho: 61, pas: 83, def: 80, gk: 11, look: 7 },
    { first: 'RHYS', name: 'DOWNEY', pos: 2, age: 21, pac: 84, sho: 80, pas: 77, def: 65, gk: 24, look: 1 },
    { first: 'OSCAR', name: 'WADE', pos: 2, age: 29, pac: 82, sho: 85, pas: 70, def: 53, gk: 16, look: 3 },
    { first: 'ZAK', name: 'PEMBER', pos: 0, age: 21, pac: 52, sho: 33, pas: 62, def: 41, gk: 76, look: 4 },
    { first: 'KYLE', name: 'MARLOW', pos: 1, age: 21, pac: 76, sho: 66, pas: 71, def: 84, gk: 21, look: 5 },
    { first: 'MATT', name: 'CARVER', pos: 2, age: 18, pac: 80, sho: 77, pas: 70, def: 60, gk: 18, look: 2 },
  ],
  // 9 GULLSTONE CITY (4 star, base 74)
  [
    { first: 'ARLO', name: 'RIDLEY', pos: 0, age: 30, pac: 55, sho: 45, pas: 58, def: 42, gk: 78, look: 4 },
    { first: 'WILL', name: 'TILBURY', pos: 1, age: 21, pac: 76, sho: 65, pas: 78, def: 76, gk: 17, look: 6 },
    { first: 'HARRY', name: 'NORBURY', pos: 1, age: 28, pac: 73, sho: 68, pas: 72, def: 76, gk: 12, look: 5 },
    { first: 'ALFIE', name: 'TOLLAND', pos: 2, age: 26, pac: 78, sho: 79, pas: 74, def: 46, gk: 24, look: 2 },
    { first: 'ALFIE', name: 'FAIRLIE', pos: 2, age: 31, pac: 72, sho: 77, pas: 76, def: 55, gk: 16, look: 7 },
    { first: 'CARL', name: 'LOFTUS', pos: 0, age: 34, pac: 46, sho: 41, pas: 53, def: 48, gk: 73, look: 0 },
    { first: 'HUGO', name: 'KETTLE', pos: 1, age: 21, pac: 66, sho: 59, pas: 73, def: 73, gk: 13, look: 3 },
    { first: 'OWEN', name: 'HALLAM', pos: 2, age: 18, pac: 70, sho: 75, pas: 73, def: 52, gk: 16, look: 6 },
  ],
  // 10 SEAHOLM ALBION (4 star, base 71)
  [
    { first: 'BRUNO', name: 'BECKLEY', pos: 0, age: 29, pac: 45, sho: 38, pas: 65, def: 40, gk: 73, look: 0 },
    { first: 'ELLIOT', name: 'VARLEY', pos: 1, age: 24, pac: 74, sho: 62, pas: 74, def: 72, gk: 11, look: 5 },
    { first: 'STEVE', name: 'DUFFY', pos: 1, age: 24, pac: 69, sho: 57, pas: 64, def: 78, gk: 13, look: 3 },
    { first: 'KYLE', name: 'RUDD', pos: 2, age: 21, pac: 68, sho: 79, pas: 67, def: 58, gk: 19, look: 0 },
    { first: 'GLEN', name: 'WOOLLEY', pos: 2, age: 24, pac: 73, sho: 71, pas: 73, def: 52, gk: 10, look: 4 },
    { first: 'TONY', name: 'TEMPLE', pos: 0, age: 26, pac: 48, sho: 33, pas: 59, def: 33, gk: 68, look: 0 },
    { first: 'TOM', name: 'QUINLAN', pos: 1, age: 18, pac: 68, sho: 59, pas: 63, def: 73, gk: 12, look: 6 },
    { first: 'CARL', name: 'IREDALE', pos: 2, age: 18, pac: 65, sho: 77, pas: 63, def: 56, gk: 14, look: 0 },
  ],
  // 11 CRAGMOOR TOWN (3 star, base 68)
  [
    { first: 'BEN', name: 'ASHBY', pos: 0, age: 32, pac: 42, sho: 28, pas: 57, def: 36, gk: 71, look: 6 },
    { first: 'BEN', name: 'GLEDHILL', pos: 1, age: 26, pac: 69, sho: 57, pas: 65, def: 75, gk: 13, look: 4 },
    { first: 'LUKE', name: 'COLTHORPE', pos: 1, age: 24, pac: 62, sho: 53, pas: 63, def: 77, gk: 25, look: 6 },
    { first: 'CONNOR', name: 'CALLOWAY', pos: 2, age: 25, pac: 67, sho: 73, pas: 72, def: 45, gk: 12, look: 4 },
    { first: 'SAM', name: 'OSWIN', pos: 2, age: 23, pac: 73, sho: 69, pas: 62, def: 46, gk: 19, look: 7 },
    { first: 'TONY', name: 'WALSH', pos: 0, age: 22, pac: 43, sho: 33, pas: 48, def: 31, gk: 67, look: 6 },
    { first: 'RYAN', name: 'BURROWS', pos: 1, age: 20, pac: 60, sho: 44, pas: 62, def: 72, gk: 23, look: 1 },
    { first: 'KYLE', name: 'HESKETH', pos: 2, age: 19, pac: 68, sho: 71, pas: 62, def: 36, gk: 13, look: 5 },
  ],
  // 12 TIDESBURY FC (3 star, base 66)
  [
    { first: 'OLLIE', name: 'WILDING', pos: 0, age: 30, pac: 47, sho: 32, pas: 53, def: 43, gk: 69, look: 2 },
    { first: 'DEV', name: 'ABBOTT', pos: 1, age: 23, pac: 66, sho: 56, pas: 69, def: 70, gk: 22, look: 0 },
    { first: 'GARY', name: 'ELLWOOD', pos: 1, age: 31, pac: 64, sho: 52, pas: 65, def: 68, gk: 21, look: 0 },
    { first: 'REECE', name: 'ROOKWOOD', pos: 2, age: 24, pac: 64, sho: 72, pas: 67, def: 49, gk: 21, look: 0 },
    { first: 'ELI', name: 'BOSWORTH', pos: 2, age: 31, pac: 70, sho: 66, pas: 63, def: 51, gk: 25, look: 0 },
    { first: 'THEO', name: 'VANCE', pos: 0, age: 27, pac: 34, sho: 21, pas: 54, def: 29, gk: 63, look: 1 },
    { first: 'RYAN', name: 'MOSELEY', pos: 1, age: 20, pac: 60, sho: 57, pas: 63, def: 65, gk: 18, look: 5 },
    { first: 'MATT', name: 'DUNSFORD', pos: 2, age: 24, pac: 66, sho: 65, pas: 61, def: 47, gk: 25, look: 2 },
  ],
  // 13 MERRICK BAY (2 star, base 64)
  [
    { first: 'OWEN', name: 'PRYOR', pos: 0, age: 24, pac: 38, sho: 25, pas: 54, def: 42, gk: 67, look: 6 },
    { first: 'WILL', name: 'ALDER', pos: 1, age: 23, pac: 66, sho: 47, pas: 67, def: 67, gk: 16, look: 6 },
    { first: 'EWAN', name: 'GADSBY', pos: 1, age: 24, pac: 65, sho: 51, pas: 59, def: 67, gk: 19, look: 2 },
    { first: 'OWEN', name: 'HARTLEY', pos: 2, age: 31, pac: 64, sho: 68, pas: 65, def: 44, gk: 16, look: 5 },
    { first: 'THEO', name: 'MELLING', pos: 2, age: 26, pac: 63, sho: 66, pas: 64, def: 49, gk: 25, look: 7 },
    { first: 'STEVE', name: 'SHAW', pos: 0, age: 20, pac: 35, sho: 20, pas: 45, def: 35, gk: 63, look: 4 },
    { first: 'MASON', name: 'UPTON', pos: 1, age: 19, pac: 66, sho: 45, pas: 60, def: 66, gk: 13, look: 4 },
    { first: 'GUS', name: 'ROWE', pos: 2, age: 24, pac: 58, sho: 69, pas: 62, def: 38, gk: 11, look: 3 },
  ],
  // 14 COVEWICK RANGERS (2 star, base 61)
  [
    { first: 'GUS', name: 'FINCH', pos: 0, age: 26, pac: 42, sho: 31, pas: 46, def: 35, gk: 65, look: 4 },
    { first: 'BRUNO', name: 'PENROSE', pos: 1, age: 25, pac: 55, sho: 45, pas: 62, def: 70, gk: 10, look: 2 },
    { first: 'NOAH', name: 'LOWRY', pos: 1, age: 24, pac: 57, sho: 48, pas: 59, def: 65, gk: 23, look: 4 },
    { first: 'MATT', name: 'KNAPTON', pos: 2, age: 26, pac: 65, sho: 61, pas: 62, def: 47, gk: 18, look: 5 },
    { first: 'ADAM', name: 'LINTHORPE', pos: 2, age: 26, pac: 63, sho: 65, pas: 60, def: 34, gk: 17, look: 4 },
    { first: 'OLLIE', name: 'INGRAM', pos: 0, age: 31, pac: 28, sho: 22, pas: 48, def: 28, gk: 60, look: 3 },
    { first: 'ROB', name: 'JARVIS', pos: 1, age: 21, pac: 59, sho: 40, pas: 61, def: 57, gk: 14, look: 2 },
    { first: 'CONNOR', name: 'FENN', pos: 2, age: 26, pac: 56, sho: 64, pas: 58, def: 43, gk: 22, look: 7 },
  ],
  // 15 BRINEHAM UNITED (1 star, base 58)
  [
    { first: 'ROSS', name: 'EARNSHAW', pos: 0, age: 32, pac: 34, sho: 18, pas: 52, def: 25, gk: 60, look: 2 },
    { first: 'REECE', name: 'HOLLIS', pos: 1, age: 23, pac: 54, sho: 48, pas: 54, def: 68, gk: 16, look: 3 },
    { first: 'JACK', name: 'PARRISH', pos: 1, age: 25, pac: 58, sho: 37, pas: 56, def: 63, gk: 13, look: 5 },
    { first: 'LUKE', name: 'VOSPER', pos: 2, age: 26, pac: 57, sho: 62, pas: 62, def: 41, gk: 22, look: 7 },
    { first: 'GUS', name: 'DARNLEY', pos: 2, age: 27, pac: 52, sho: 65, pas: 57, def: 37, gk: 11, look: 1 },
    { first: 'WILL', name: 'WEBBER', pos: 0, age: 34, pac: 30, sho: 16, pas: 35, def: 30, gk: 56, look: 3 },
    { first: 'BRUNO', name: 'HADLEY', pos: 1, age: 19, pac: 57, sho: 46, pas: 57, def: 53, gk: 10, look: 6 },
    { first: 'HUGO', name: 'FOXLEY', pos: 2, age: 21, pac: 58, sho: 55, pas: 57, def: 38, gk: 10, look: 3 },
  ],
];
for (let i = 0; i < NATION_ROSTERS.length; i++) ROSTERS.push(NATION_ROSTERS[i]);
