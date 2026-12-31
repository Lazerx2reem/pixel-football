// Generates the ROSTERS literal of src/teams/data.js (16 clubs x 8 players).
//   node tools/gen_teams.mjs > /tmp/rosters.js     then paste over the ROSTERS block
// Deterministic (fixed seed). Uses the career model's makePlayer at each club's base, gives
// every player a surname no other player has, and keeps a club only when its default five
// [0..4] is exactly the career best-five greedy pick, the five's mean slot overall is the
// club's base, and every bench player is weaker than the starters in his position.
// Run once; the output is literal data so squads never move when the model changes.

import { Rng } from '../src/sim/rng.js';
import { SURNAMES } from '../src/career/data.js';
import { makePlayer, overall, slotOverall } from '../src/career/model.js';
import { bestFive } from '../src/career/flow.js';
import { TEAM_CLUBS, EXTRA_SURNAMES } from '../src/teams/data.js';

const SEED = 51617;
const POS = [0, 1, 1, 2, 2, 0, 1, 2];
const OFF = [1, 1, -1, 0, -1, -4, -3, -3];     // target overall = base + OFF (bench below)
const rng = new Rng(SEED);
const ri = (a, b) => a + Math.floor(rng.next() * (b - a + 1));

// one shuffled pool of unique surnames
const pool = SURNAMES.concat(EXTRA_SURNAMES);
for (let i = pool.length - 1; i > 0; i--) {
  const j = Math.floor(rng.next() * (i + 1));
  const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
}
if (new Set(pool).size !== pool.length || pool.length < 128) throw new Error('surname pool');

function ageFor(i) {
  if (i === 0) return ri(24, 33);           // first-choice keeper
  if (i === 5) return ri(19, 34);           // backup keeper: a kid or a veteran
  if (i < 5) return ri(21, 31);
  return ri(18, 26);
}

function attempt(base) {
  const ps = [];
  for (let i = 0; i < 8; i++) {
    const jit = i < 5 ? 0 : ri(-1, 1);
    ps.push(makePlayer(rng, { id: i, pos: POS[i], age: ageFor(i), ovr: base + OFF[i] + jit, club: 0 }));
  }
  return ps;
}

function acceptable(ps, base) {
  const st = { proId: -1, players: ps, clubs: [{ squad: [0, 1, 2, 3, 4, 5, 6, 7] }] };
  const lu = bestFive(st, 0);
  for (let i = 0; i < 5; i++) if (lu[i] !== i) return false;
  let s = 0;
  for (let i = 0; i < 5; i++) s += slotOverall(ps[i], i);
  if (Math.round(s / 5) !== base) return false;
  // bench weaker than every starter of his position, but not by much
  for (let b = 5; b < 8; b++) {
    for (let i = 0; i < 5; i++) {
      if (POS[i] !== POS[b]) continue;
      const d = overall(ps[i]) - overall(ps[b]);
      if (d < 1 || d > 7) return false;
    }
  }
  return ps[0].gk >= 55 && ps[5].gk >= 50;
}

let next = 0;
const out = [];
for (const club of TEAM_CLUBS.slice(0, 16)) {      // the clubs (the countries: gen_nations.mjs)
  let ps = null;
  for (let tries = 0; tries < 500 && !ps; tries++) {
    const t = attempt(club.base);
    if (acceptable(t, club.base)) ps = t;
  }
  if (!ps) throw new Error(`no squad for ${club.name}`);
  out.push(`  // ${club.id} ${club.name} (${club.stars} star, base ${club.base})`);
  out.push('  [');
  for (const p of ps) {
    out.push(`    { first: '${p.first}', name: '${pool[next++]}', pos: ${p.pos}, age: ${p.age}, ` +
      `pac: ${p.pac}, sho: ${p.sho}, pas: ${p.pas}, def: ${p.def}, gk: ${p.gk}, look: ${p.look} },`);
  }
  out.push('  ],');
}
console.log(`export const ROSTERS = [\n${out.join('\n')}\n];`);
