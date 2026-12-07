// Commentary ticker: one line at the bottom of the match HUD for about 2.5 s after an event.
//
//   createCommentary() -> {
//     reset(m, on)   at kick-off. on = false for the attract match (nothing is commentated).
//                    Builds every line this match can show, for its ten names (m.pname) and
//                    team names (m.info): the only place strings are made. With a bench
//                    (m.bench, substitutions) the lines are built per person (the starters and
//                    the bench, m.bench.name) and a slot's line is the one of the person in it
//                    now (m.bench.occ): a sub needs no new string.
//     tick(m, resim) after every stepMatch: reads this tick's events (m.ev) and the state
//                    change into the second half, and picks a line. Allocation-free. resim
//                    (online rollback): a re-simulated tick, already counted: the line up does
//                    not age, and a line already up is not said again
//     rewind(m)      online rollback: the match was restored to an earlier tick (the state seen
//                    last is its state)
//     draw(r)        the strip, when a line is up. Allocation-free.
//     active         a line is up now; line = its text (score lines: the text before the
//                    score); count = lines shown this match (tests)
//   }
//
// Lines (2-3 templates per event, taken in turn by a counter, not at random):
//   EV.GOAL    the newest m.glog entry: scorer (a chip line for a chip goal) or own goal (the team
//              when the log is full)
//   EV.SAVE    the keeper (ball.lastTouch after the save); a = 1 held, 0 parried
//   EV.POST    post or bar, with the last toucher's name when there is one
//   EV.STEAL   a = 1 only (a slide tackle that won the ball): the tackler (ball.lastTouch)
//   kick-off at reset; the second half (HALFTIME -> KICKOFF); EV.HALF / EV.FULL with the
//   score, drawn with num() next to fixed strings (no string is built per frame).
//   fouls (m.fouls; the lines are only built then):
//   EV.FOUL    the fouler (a): FOUL BY .. - FREE KICK, or PENALTY! when m.restart says so
//   a penalty kick (ST.PENALTY -> PLAY: its shot, taker and keeper kept): a goal straight from it
//              (EV.GOAL, the same shotId) the taker's penalty line, the keeper's save of it
//              (EV.SAVE, that shot or its parry) his, the ball out off the taker (EV.OUT) a miss
// A new line replaces the one up if it matters as much or more (goals and the whistles over
// saves and the woodwork over tackles), or the one up has had a second.

import { ST, EV } from './sim/defs.js';
import { TEAM_INFO } from './config.js';
import { NPERS, personTeam, personLabel } from './sim/match.js';
import { C } from './palette.js';
import { panel, labelFit, num, numDigits } from './ui.js';

const SHOW = 150;          // ticks a line stays up (2.5 s at 60 Hz)
const SLIDE = 6;           // ticks to slide in / out
const KEEP = 60;           // ticks before a less important line may replace it
const MAX_CH = 50;         // characters that fit the strip
const Y = 167;             // strip top (12 px tall, to y 178)

const PRI = { LOW: 1, MID: 2, HIGH: 3 };

export function createCommentary() {
  const c = {
    on: false,
    goal: [], og: [], save: [], parry: [], post: [], tackle: [], chip: [],
    foul: [], penFoul: [], penGoal: [], penSave: [], penMiss: [],
    penShot: -1, penTaker: -1, penKeeper: -1,       // the penalty kick in flight (fouls)
    occ: null,                                       // m.bench.occ (the person in each slot) or null
    teamGoal: ['', ''], ogAnon: 'OWN GOAL!', postAnon: ['OFF THE POST!', 'OFF THE WOODWORK!'],
    kickoff: '', secondPre: '', htPre: '', ftPre: '', suffix: '',
    // the line up now
    line: '', kind: 0, pri: 0, left: 0, age: 0, s0: 0, s1: 0,
    turn: 0, last: 0, count: 0, resim: false,
    get active() { return c.left > 0; },
    reset, tick, draw, rewind,
  };
  function rewind(m) { c.last = m.state; }

  // The name of slot gi's player; with a bench, of person gi (0..9 the starters, then the bench).
  function nameOf(m, gi) {
    const info = m.info || TEAM_INFO;
    if (m.bench !== null && m.bench !== undefined) {
      const nm = m.bench.name;
      if (nm && typeof nm[gi] === 'string' && nm[gi].length) return nm[gi];
      return info[personTeam(gi)].name + ' ' + personLabel(null, gi);
    }
    const pn = m.pname;
    if (pn && typeof pn[gi] === 'string' && pn[gi].length) return pn[gi];
    return info[gi < 5 ? 0 : 1].name + ' NO. ' + ((gi % 5) + 1);
  }
  // The index of slot gi's lines: gi, or with a bench the person in the slot now.
  function at(gi) { return c.occ !== null ? c.occ[gi] : gi; }

  function reset(m, on) {
    c.on = !!on;
    c.left = 0; c.age = 0; c.pri = 0; c.kind = 0; c.line = ''; c.turn = 0; c.count = 0;
    c.last = m.state; c.penShot = -1; c.penTaker = -1; c.penKeeper = -1;
    c.occ = m.bench !== null && m.bench !== undefined ? m.bench.occ : null;
    if (!c.on) return;
    const info = m.info || TEAM_INFO, h = info[0].name, a = info[1].name;
    const np = c.occ !== null ? NPERS : 10;
    c.goal = []; c.og = []; c.save = []; c.parry = []; c.post = []; c.tackle = []; c.chip = [];
    for (let gi = 0; gi < np; gi++) {
      const n = nameOf(m, gi);
      c.goal.push('GOAL! ' + n + ' SCORES', n + ' FINDS THE NET', 'WHAT A FINISH BY ' + n);
      c.og.push('OWN GOAL BY ' + n, 'OWN GOAL! ' + n + ' TURNS IT IN');
      c.save.push('GREAT SAVE BY ' + n, n + ' HOLDS ON TO IT');
      c.parry.push(n + ' PARRIES IT AWAY', 'FINGERTIP SAVE BY ' + n);
      c.post.push(n + ' HITS THE POST!', 'OFF THE WOODWORK FROM ' + n);
      c.tackle.push('GREAT TACKLE BY ' + n, n + ' WINS IT WITH A SLIDE');
      c.chip.push('WHAT A CHIP BY ' + n + '!');
    }
    c.foul = []; c.penFoul = []; c.penGoal = []; c.penSave = []; c.penMiss = [];
    if (m.fouls !== null && m.fouls !== undefined) {
      for (let gi = 0; gi < np; gi++) {
        const n = nameOf(m, gi);
        c.foul.push('FOUL BY ' + n + ' - FREE KICK', 'FREE KICK: A LATE ONE FROM ' + n);
        c.penFoul.push('PENALTY! FOUL BY ' + n, 'PENALTY! ' + n + ' BRINGS HIM DOWN');
        c.penGoal.push('GOAL! ' + n + ' SCORES THE PENALTY', n + ' TUCKS AWAY THE PENALTY');
        c.penSave.push('PENALTY SAVED BY ' + n + '!', n + ' SAVES THE PENALTY!');
        c.penMiss.push(n + ' MISSES THE PENALTY');
      }
    }
    c.teamGoal = ['GOAL FOR ' + h + '!', 'GOAL FOR ' + a + '!'];
    c.kickoff = 'KICK-OFF: ' + h + ' V ' + a;
    c.secondPre = 'SECOND HALF: ' + h + ' ';
    c.htPre = 'HALF-TIME: ' + h + ' ';
    c.ftPre = 'FULL-TIME: ' + h + ' ';
    c.suffix = ' ' + a;
    say(c.kickoff, 0, PRI.LOW, m);
  }

  // kind 0: plain line; 1: score line (line + score + suffix)
  function say(s, kind, pri, m) {
    if (c.left > 0 && pri < c.pri && c.age < KEEP) return;
    if (c.resim && c.left > 0 && c.line === s) return;
    c.line = s; c.kind = kind; c.pri = pri; c.left = SHOW; c.age = 0;
    c.s0 = m.score[0]; c.s1 = m.score[1];
    c.count++;
  }
  function pick(list, gi, per) {
    const k = c.turn % per;
    c.turn++;
    return list[at(gi) * per + k];
  }

  function onGoal(m, team) {
    const g = m.glog, n = g.n;
    // straight from a penalty kick (fouls)
    if (c.penShot >= 0 && m.ball.shotId === c.penShot && m.ball.lastTouch !== null && m.ball.lastTouch.gi === c.penTaker) {
      say(pick(c.penGoal, c.penTaker, 2), 0, PRI.HIGH, m);
      return;
    }
    // the log holds every goal since the kick-off: not full (a challenge's starting score has
    // no entries), or the whole score
    if (n > 0 && n <= g.team.length && (n < g.team.length || n === m.score[0] + m.score[1]) && g.team[n - 1] === team) {
      const gi = g.scorer[n - 1];
      if (g.og[n - 1]) {
        if (gi >= 0 && gi < 10) say(pick(c.og, gi, 2), 0, PRI.HIGH, m);
        else say(c.ogAnon, 0, PRI.HIGH, m);
        return;
      }
      if (gi >= 0 && gi < 10 && g.chip && g.chip[n - 1]) { say(c.chip[at(gi)], 0, PRI.HIGH, m); return; }   // a human's chip
      if (gi >= 0 && gi < 10) { say(pick(c.goal, gi, 3), 0, PRI.HIGH, m); return; }
    }
    say(c.teamGoal[team === 1 ? 1 : 0], 0, PRI.HIGH, m);
  }

  function tick(m, resim) {
    if (!c.on) return;
    c.resim = resim === true;
    if (c.left > 0 && !c.resim) { c.left--; c.age++; }
    const ev = m.ev, b = m.ball;
    for (let i = 0; i < ev.n; i++) {
      const type = ev.type[i], a = ev.a[i];
      if (type === EV.GOAL) onGoal(m, a);
      else if (type === EV.SAVE) {
        const k = b.lastTouch;
        if (k !== null && k.gi === c.penKeeper && (b.shotId === c.penShot || b.shotId === c.penShot + 1)) say(pick(c.penSave, k.gi, 2), 0, PRI.HIGH, m);
        else if (k !== null && k.keeper) say(a > 0 ? pick(c.save, k.gi, 2) : pick(c.parry, k.gi, 2), 0, PRI.MID, m);
      } else if (type === EV.FOUL) {
        if (a >= 0 && a < 10) say(m.restart.kind === 2 ? pick(c.penFoul, a, 2) : pick(c.foul, a, 2), 0, m.restart.kind === 2 ? PRI.HIGH : PRI.MID, m);
      } else if (type === EV.OUT) {
        if (c.penShot >= 0 && b.shotId === c.penShot && b.lastTouch !== null && b.lastTouch.gi === c.penTaker) say(c.penMiss[at(c.penTaker)], 0, PRI.HIGH, m);
      } else if (type === EV.POST) {
        const p = b.lastTouch;
        if (p !== null) say(pick(c.post, p.gi, 2), 0, PRI.MID, m);
        else { say(c.postAnon[c.turn & 1], 0, PRI.MID, m); c.turn++; }
      } else if (type === EV.STEAL && a > 0) {
        const p = b.lastTouch;
        if (p !== null) say(pick(c.tackle, p.gi, 2), 0, PRI.LOW, m);
      } else if (type === EV.HALF) say(c.htPre, 1, PRI.HIGH, m);
      else if (type === EV.FULL) say(c.ftPre, 1, PRI.HIGH, m);
    }
    if (m.state === ST.KICKOFF && c.last === ST.HALFTIME) say(c.secondPre, 1, PRI.HIGH, m);
    // fouls: a penalty kick struck (the set piece is over, the ball in flight)
    if (m.state === ST.PLAY && c.last === ST.PENALTY) { c.penShot = b.shotId; c.penTaker = m.pk.taker.gi; c.penKeeper = m.pk.keeper.gi; }
    else if (c.penShot >= 0 && !m.pk.flight) c.penShot = -1;      // its flight over (pens.js penFlight)
    c.last = m.state;
  }

  function draw(r) {
    if (!c.on || c.left <= 0) return;
    const s = c.line;
    let n = s.length, d0 = 0, d1 = 0;
    if (c.kind === 1) { d0 = numDigits(c.s0); d1 = numDigits(c.s1); n += d0 + 1 + d1 + c.suffix.length; }
    if (n > MAX_CH) n = MAX_CH;
    const w = n * 6 + 12, x = Math.round(160 - w / 2);
    let off = 0;
    if (c.age < SLIDE) off = (SLIDE - c.age) * 2;
    else if (c.left < SLIDE) off = (SLIDE - c.left) * 2;
    const y = Y + off;
    panel(r, x, y, w, 12);
    if (c.kind === 0) { labelFit(r, s, x + 6, y + 2, w - 12, C.WHITE, 0); return; }
    // score line: "HALF-TIME: HOM " 1 "-" 0 " AWY"
    let tx = x + 6;
    labelFit(r, s, tx, y + 2, s.length * 6, C.CHALK, 0);
    tx += s.length * 6;
    tx += d0 * 6;
    num(r, c.s0, tx, y + 2, C.WHITE, 1, 1);
    labelFit(r, '-', tx, y + 2, 6, C.CHALK, 0);
    tx += 6 + d1 * 6;
    num(r, c.s1, tx, y + 2, C.WHITE, 1, 1);
    labelFit(r, c.suffix, tx, y + 2, c.suffix.length * 6, C.CHALK, 0);
  }

  return c;
}
