// Career extras (Phase 4): injuries, bookings and bans, contracts, the youth academy.
// Constants and small pure helpers only; the state changes live in flow.js. No randomness
// here: flow.js draws everything from the career rng (withRng).
//
// API:
//   EXTRAS                       every tunable constant of the four features (below)
//   injuryChance(fit) -> number  chance of an injury in one match, from his fitness at kick-off
//   INJ_WEIGHTS                  weights of an injury lasting 1, 2, 3, 4 rounds
//   unavailable(p) -> boolean    injured or suspended (inj > 0 or ban > 0)
//   outFor(p) -> int             rounds he is still out for (the larger of inj and ban)
//   initialCon(seed, id) -> 1..4 a player's contract at world creation and in a v1 save upgrade
//                                (a hash of the career seed and the id: no rng draw)
//   renewFee(p) -> $K            what an expiring player of the user's club asks to renew
//   potStars(pot) -> 1..5        a prospect's potential as stars
//   ACADEMY_POT[level]           [lo, hi] potential range of the intake at levels 1..3
//   academyCost(level) -> $K     the upgrade from `level` to level + 1 (0 at the top level)
//   withExtras(over, fn) -> fn() test hook (tools only): runs fn with some EXTRAS values
//                                replaced, then puts every one back, even when fn throws

export const EXTRAS = {
  // injuries: per match played, x1 at fitness >= TIRED (70) up to x injTiredMax at injFitLo
  injBase: 0.015, injTiredMax: 4, injFitHi: 70, injFitLo: 40,
  // bookings: each tackle may bring a yellow (at most one a match); a rare straight red
  bookPerTackle: 0.04, redPerMatch: 0.003,
  bookLimit: 3, banBookings: 1, banRed: 2,
  // contracts (seasons): renewals 2-3, bought players 2-4, youth 3
  renewFee: 0.15, renewMin: 2, renewMax: 3, boughtMin: 2, boughtMax: 4, youthCon: 3, conMax: 4,
  // academy: three prospects aged 16-17 each summer; upgrade costs from level 1 and 2
  prospects: 3, prospectAgeLo: 16, prospectAgeHi: 17, academyMax: 3, upgradeCost: [150, 300],
};

export const INJ_WEIGHTS = [0.4, 0.3, 0.2, 0.1];
export const ACADEMY_POT = [null, [55, 70], [60, 78], [66, 86]];

export function injuryChance(fit) {
  const E = EXTRAS;
  const f = Number.isFinite(fit) ? fit : 100;
  let t = (E.injFitHi - f) / (E.injFitHi - E.injFitLo);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return E.injBase * (1 + (E.injTiredMax - 1) * t);
}

export function unavailable(p) { return p.inj > 0 || p.ban > 0; }
export function outFor(p) { return Math.max(p.inj | 0, p.ban | 0); }

export function initialCon(seed, id) {
  let h = Math.imul((seed | 0) ^ 0x5bd1e995, 0x01000193) ^ Math.imul(id | 0, 0x9e3779b1);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return 1 + ((h >>> 0) % 4);
}

export function renewFee(p) { return Math.max(1, Math.round(EXTRAS.renewFee * p.val)); }

export function potStars(pot) {
  return pot >= 82 ? 5 : pot >= 75 ? 4 : pot >= 68 ? 3 : pot >= 60 ? 2 : 1;
}

export function academyCost(level) {
  const c = EXTRAS.upgradeCost[level - 1];
  return Number.isInteger(c) ? c : 0;
}

// Test hook for the balance tools (tools/career_season_sim.mjs): EXTRAS keys only; nothing
// is left changed afterwards. The game never calls it.
export function withExtras(over, fn) {
  const o = over || {}, saved = {};
  for (const k of Object.keys(o)) {
    if (!Object.prototype.hasOwnProperty.call(EXTRAS, k)) throw new Error(`withExtras: no EXTRAS.${k}`);
    saved[k] = EXTRAS[k];
  }
  try {
    Object.assign(EXTRAS, o);
    return fn();
  } finally {
    Object.assign(EXTRAS, saved);
  }
}
