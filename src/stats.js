// Match statistics for the result screen's STATS page. One object per app, reset at every
// kick-off; it only reads the match (never writes it), so the engine is unchanged.
//
//   createStats() -> {
//     reset(m)    at kick-off: zero the counters
//     tick(m)     after every stepMatch: one tick of possession for the ball owner's team
//                 (state PLAY with an owner). Allocation-free.
//     finish(m)   once, at the first full-time frame: works out everything the page shows
//                 (allocation is fine there)
//     ready       finish() has run for this match
//     poss        Int32Array(2) possession ticks
//     pct         Int32Array(2) possession %, adding up to 100 (50/50 with no possession)
//     onTarget, passes, passOk, tackles, intercepts   Int32Array(2) per team
//     potm        player of the match gi (0..9) or -1; potmTeam; potmRating (tenths); potmName
//                 his name with a bench (substitutions: '' without one, the page reads m.pname)
//   }
//
// Shots, saves and goals come straight from the match (m.shots, m.saves, m.score). The rest
// is summed from m.pstat (src/sim/defs.js PSTAT). Shots on target: goals scored (own goals
// excluded) plus the opposing keeper's saves from a shot (pstat SAVES counts only saves from
// a shot), capped at the shots. Player of the match: the career match rating
// (src/career/model.js matchRating, the weights career reports use), highest first; ties go
// to more goals, then more assists, then the winning side; a parked player (p.off: a quick 3V3 /
// 1V1's, a challenge's) never. With a bench (m.bench) per person who
// played (sim/match.js benchStats: his own spells' stats, rated in the slot he played): potm is
// the slot he played in, potmName his name.

import { ST, PSTAT, PSTAT_N } from './sim/defs.js';
import { matchRating } from './career/model.js';
import { benchStats, personLabel, NPERS } from './sim/match.js';

export function createStats() {
  const s = {
    ready: false,
    poss: new Int32Array(2),
    pct: new Int32Array(2),
    onTarget: new Int32Array(2),
    passes: new Int32Array(2),
    passOk: new Int32Array(2),
    tackles: new Int32Array(2),
    intercepts: new Int32Array(2),
    ratings: new Int32Array(10),
    potm: -1, potmTeam: 0, potmRating: 0, potmName: '',
    reset, tick, finish,
  };

  function reset() {
    s.ready = false;
    s.poss.fill(0); s.pct.fill(0); s.onTarget.fill(0); s.passes.fill(0); s.passOk.fill(0);
    s.tackles.fill(0); s.intercepts.fill(0); s.ratings.fill(0);
    s.potm = -1; s.potmTeam = 0; s.potmRating = 0; s.potmName = '';
  }

  function tick(m) {
    if (m.state !== ST.PLAY) return;
    const o = m.ball.owner;
    if (o !== null) s.poss[o.team.idx]++;
  }

  function finish(m) {
    const ps = m.pstat, tot = s.poss[0] + s.poss[1];
    s.pct[0] = tot > 0 ? Math.round(100 * s.poss[0] / tot) : 50;
    s.pct[1] = 100 - s.pct[0];
    const goals = [0, 0], saves = [0, 0];
    for (let gi = 0; gi < 10; gi++) {
      const t = gi < 5 ? 0 : 1, o = gi * PSTAT_N;
      s.passes[t] += ps[o + PSTAT.PASSES];
      s.passOk[t] += ps[o + PSTAT.PASS_OK];
      s.tackles[t] += ps[o + PSTAT.TACKLES];
      s.intercepts[t] += ps[o + PSTAT.INTERCEPTS];
      goals[t] += ps[o + PSTAT.GOALS];
      saves[t] += ps[o + PSTAT.SAVES];
    }
    for (let t = 0; t < 2; t++) s.onTarget[t] = Math.min(m.shots[t], goals[t] + saves[1 - t]);
    // player of the match
    let best = -1, bestKey = -1;
    const win = m.score[0] > m.score[1] ? 0 : m.score[1] > m.score[0] ? 1 : -1;
    for (let gi = 0; gi < 10; gi++) {
      const t = gi < 5 ? 0 : 1, o = gi * PSTAT_N;
      const rat = matchRating(ps.subarray(o, o + PSTAT_N), gi % 5, m.score[t], m.score[1 - t]);
      s.ratings[gi] = rat;
      if (m.players[gi].off) continue;      // (parked: a quick 3V3 / 1V1's, a challenge's; never him)
      const key = ((rat * 64 + Math.min(ps[o + PSTAT.GOALS], 63)) * 64 + Math.min(ps[o + PSTAT.ASSISTS], 63)) * 2 + (t === win ? 1 : 0);
      if (key > bestKey) { bestKey = key; best = gi; }
    }
    s.potm = best;
    s.potmTeam = best < 5 ? 0 : 1;
    s.potmRating = best >= 0 ? s.ratings[best] : 0;
    s.potmName = '';
    if (m.bench !== null && m.bench !== undefined) potmPerson(m, win);
    s.ready = true;
  }

  // substitutions: the player of the match per person (each his own spells), not per slot
  function potmPerson(m, win) {
    const bs = benchStats(m);
    let best = -1, bestKey = -1, bestRat = 0;
    for (let pi = 0; pi < NPERS; pi++) {
      const gi = bs.slot[pi];
      if (gi < 0) continue;
      const t = bs.team[pi], o = pi * PSTAT_N, ps = bs.pstat;
      const rat = matchRating(ps.subarray(o, o + PSTAT_N), gi % 5, m.score[t], m.score[1 - t]);
      const key = ((rat * 64 + Math.min(ps[o + PSTAT.GOALS], 63)) * 64 + Math.min(ps[o + PSTAT.ASSISTS], 63)) * 2 + (t === win ? 1 : 0);
      if (key > bestKey) { bestKey = key; best = pi; bestRat = rat; }
    }
    if (best < 0) return;
    s.potm = bs.slot[best]; s.potmTeam = bs.team[best]; s.potmRating = bestRat;
    s.potmName = personLabel(m.bench.name, best);
  }

  return s;
}
