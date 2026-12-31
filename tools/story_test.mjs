// The career's story engine (src/career/story.js; docs/specs/career-story.md) in Node.
//   node tools/story_test.mjs
// - with small catalogues of its own and made-up rounds: what arrives and when, bets, follow-ups,
//   effects, the caps, scenes, front pages, the views;
// - with the real catalogues: whole simulated careers in both modes, the same results as without
//   the story, the same story twice, the save;
// - the catalogues' lint (tools/story_lint.mjs).

import * as F from '../src/career/flow.js';
import * as S from '../src/career/story.js';
import { encode, decode } from '../src/career/save.js';
import { FACTS0, FX, BET, SCENE, SENDER, TEXT, XP_CAP, INBOX_MAX, BOOK_MAX, QUEUE_MAX } from '../src/career/story_defs.js';
import { lintAll } from './story_lint.mjs';

let failed = 0, n = 0;
const check = (name, ok, d) => { n++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? '  - ' + d : ''}`); };
const clone = o => JSON.parse(JSON.stringify(o));
const J = JSON.stringify;
S.setStoryLoud(true);                  // an error in a hook ends the test

// ---- made-up rounds ---------------------------------------------------------------------------
const career = (seed, mode) => F.newCareer({ seed, mode, difficulty: 1, club: 5, pro: { first: 'ELI', name: 'NASH', pos: 2, look: 1 } });
// A new career on a catalogue of the test's own.
function start(msgs, pages, mode, seed) {
  S.setCatalogue({ msgs, pages: pages || [] });
  return career(seed || 7, mode || 'player');
}
// One round without the match engine: o = { gf, ga, goals (the pro's), assists, rating, played,
// none: no match, round }.
function round(s, o) {
  o = o || {};
  const r = o.round === undefined ? s.round % 17 : o.round, uc = s.userClub, opp = (uc + 1) % 8, goals = [];
  const pro = s.proId, mates = s.clubs[uc].lineup, mate = mates.find((p, i) => i > 0 && p !== pro);
  const gf = Math.max(o.gf || 0, o.goals || 0), ga = o.ga || 0;
  for (let i = 0; i < gf; i++) {
    const his = i < (o.goals || 0);
    goals.push({ t: 0, pid: his ? pro : mate, aid: !his && i < (o.goals || 0) + (o.assists || 0) ? pro : -1, min: 5 + i, og: 0 });
  }
  for (let i = 0; i < ga; i++) goals.push({ t: 1, pid: s.clubs[opp].lineup[4], aid: -1, min: 50 + i, og: 0 });
  const pids = mates.concat(s.clubs[opp].lineup);
  const fixture = o.none ? null : {
    fi: 0, home: uc, away: opp, hg: gf, ag: ga, pens: null, human: 0, played: o.played || 0, simFrom: 0, goals,
    shots: [0, 0], saves: [0, 0], pids, ratings: pids.map(p => (p === pro ? o.rating || 60 : 61)), subs: [],
  };
  if (fixture && pro >= 0) for (const k of ['s', 'c']) { s.players[pro][k].apps++; s.players[pro][k].goals += o.goals || 0; }
  s.round = r + 1;
  S.onRound(s, { round: r, points: 0, fixture }, { posWas: 1, hurt: -1 });
}
const rounds = (s, k, o) => { for (let i = 0; i < k; i++) round(s, o); };
function review(s) {
  s.history.push({ pos: 1, wonLeague: 0, wonCup: 0, pro: null, objective: { met: 0 }, topScorer: null, best: null });
  S.onReview(s);
}
function newSeason(s, from) { s.season++; s.round = 0; S.onSeason(s, from !== undefined, from === undefined ? -1 : from); }
const ids = s => s.story.msgs.map(m => m.id);
const two = (a, b) => [Object.assign({ t: 'YES', say: 'GOOD' }, a), Object.assign({ t: 'NO', say: 'FINE' }, b)];
const msg = (id, o) => Object.assign({ id, from: SENDER.MUM, mode: 'player', when: () => true, text: () => ['HELLO ' + id], replies: [] }, o);
const page = (k, o) => Object.assign({ k, mode: 'both', photo: 1, when: () => true, head: () => 'HEAD ' + k, deck: () => 'DECK', body: () => ['BODY'] }, o);
const many = (a, k, o) => Array.from({ length: k }, (_, i) => msg(a + i, o));

// ---- what arrives -----------------------------------------------------------------------------
{
  const gaps = new Set();
  let twice = 0, big = 0;
  for (let seed = 1; seed <= 12; seed++) {
    const s = start(many(1, 40), [], 'player', seed);
    let last = -9;
    for (let i = 0; i < 17; i++) { round(s); if (s.story.last === i + 1) { if (last >= 0) gaps.add(i - last); last = i; } }
    if (new Set(ids(s)).size !== ids(s).length) twice++;
    const t = start(many(1, 40, { big: true }), [], 'player', seed);
    rounds(t, 10);
    if (ids(t).length !== 10) big++;
  }
  check('an ordinary message comes 2 or 3 rounds after the last, both happen', [...gaps].sort().join() === '2,3', [...gaps].join());
  check('no message comes twice', twice === 0);
  check('a big one comes every round it fits', big === 0);

  const s = start([msg(1), msg(2, { once: false })]);
  rounds(s, 17);
  const a = ids(s).sort().join();
  newSeason(s); rounds(s, 17);
  check('once a career, or once a season', a === '1,2' && ids(s).filter(i => i === 1).length === 1 && ids(s).filter(i => i === 2).length === 2, ids(s).join());

  const w = { 1: 0, 2: 0 };
  for (let seed = 1; seed <= 100; seed++) { const t = start([msg(1, { w: 9 }), msg(2, { w: 1 })], [], 'player', seed); round(t); w[ids(t)[0]]++; }
  check('the weight decides how often', w[1] > 75 && w[2] > 1, J(w));

  const bad = start([
    msg(1, { mode: 'manager' }), msg(2, { when: () => { throw new Error('x'); } }), msg(3, { args: () => [1.5] }), msg(4, { args: () => [1, 2, 3, 4, 5] }),
    msg(5, { args: () => [10000] }), msg(6, { from: SENDER.MATE, args: () => [-1] }), msg(7, { follow: true }), msg(8, { on: 'review' }),
  ]);
  rounds(bad, 6);
  check('an entry of the other career, a broken one or a follow-up is never picked', ids(bad).length === 0, ids(bad).join());
  const none = start([], []);
  rounds(none, 17); newSeason(none);
  S.setCatalogue({}); round(none);
  check('empty catalogues work', S.inbox(none).length === 0 && S.unread(none) === 0 && S.book(none).length === 0);
}
{ // milestones: two big messages, one held
  const big = (id, r, w, from, o) => msg(id, Object.assign({ big: true, w, when: f => f.round === r, from, args: f => [f.round] }, o));
  let s = start([big(1, 0, 9, 0), big(2, 0, 8, 0), big(3, 0, 5, 1)]);
  round(s);
  const held = s.story.sent.slice().sort().join();
  rounds(s, 4);
  check('two big ones: the heaviest now, one of another sender next round with its own args, no third',
    ids(s).join() === '1,3' && held === '1,3' && s.story.msgs[1].r === 1 && s.story.msgs[1].a[0] === 0 && s.story.due.length === 0, ids(s).join());
  s = start([big(1, 0, 9, 0), big(2, 0, 8, 1), big(3, 1, 3, 2)]);
  rounds(s, 3);
  check('a held one waits for a new big one', ids(s).join() === '1,3,2', ids(s).join());
  s = start([big(1, 0, 9, 0), big(2, 0, 8, 1), big(3, 1, 3, 2), big(4, 2, 3, 2), big(5, 3, 3, 2)]);
  rounds(s, 8);
  check('and is dropped after 3 rounds', ids(s).join() === '1,3,4,5' && s.story.due.length === 0, ids(s).join());
  s = start([big(1, 15, 9, 0), big(2, 15, 8, 1), big(3, 16, 9, 0)]);
  rounds(s, 17);
  const waiting = s.story.due.length;
  review(s);
  check('or when the season ends', waiting === 1 && s.story.due.length === 0 && ids(s).join() === '1,3', ids(s).join());

  const first = msg(1, { on: 'start', replies: two({ then: { id: 50, in: 1 } }) }), next = msg(50, { follow: true });
  s = start([first, next, big(2, 0, 5, 1)]);
  S.reply(s, 0, 0);
  rounds(s, 2);
  check('a follow-up that is due waits for a big one too', ids(s).join() === '1,2,50', ids(s).join());
  s = start([msg(1, { when: f => f.round === 15, replies: two({ then: { id: 50, in: 1 } }) }), next, big(2, 16, 5, 1)]);
  rounds(s, 16); S.reply(s, 0, 0); round(s); review(s); newSeason(s);
  const before = ids(s).join();
  round(s);
  check('and over the summer', before === '1,2' && ids(s).join() === '1,2,50', ids(s).join());
}

// ---- replies, lapses, follow-ups ---------------------------------------------------------------
{
  const s = start([msg(1, { on: 'start', args: () => [3, 4], text: a => [`A${a[0]}`], replies: two({ then: { id: 50, in: 2 } }) }),
    msg(50, { follow: true, args: () => [9], text: a => [`B${a[0]}${a[1]}`], replies: two() })]);
  let v = S.inbox(s)[0];
  check('a new message: open, unread, two replies', v.open && v.unread && !v.lapsed && v.pick === -1 && v.replies.length === 2 && v.replies[0].ok && v.replies[0].bet === null && v.name === 'MUM' && v.label === 'L1' && S.unread(s) === 1, J(v));
  check('read', S.read(s, 0).ok && S.unread(s) === 0 && !S.read(s, 5).ok && !S.read(s, -1).ok);
  check('no such reply', !S.reply(s, 0, 2).ok && !S.reply(s, 0, undefined).ok && S.inbox(s)[0].open);
  const r = S.reply(s, 0, 0), again = S.reply(s, 0, 1);
  v = S.inbox(s)[0];
  check('answered once', r.ok && !again.ok && again.why === 'ALREADY ANSWERED' && v.pick === 0 && v.say === 'GOOD' && !v.open);
  round(s);
  const early = ids(s).length;
  round(s);
  check('the follow-up comes after its 2 rounds, with the first message\'s args', early === 1 && ids(s).join() === '1,50' && S.inbox(s)[0].bubbles[0] === 'B34', J(S.inbox(s)[0].bubbles));
  round(s);
  v = S.inbox(s)[0];
  check('unanswered by the next round: it lapses', v.lapsed && !v.open && v.pick === -1 && !S.reply(s, 0, 0).ok && !v.replies[0].ok);
}
{ // the season's end, through the real flow
  const ask = (id, o) => msg(id, Object.assign({ big: true, replies: two({ fx: [[FX.XP, 1]] }) }, o));
  let f = null, away = 0, runs = 0;
  const wrong = [];
  const s = start([ask(1, { when: g => { f = g; return g.round === 16; } }), ask(2, { on: 'review' }), ask(3, { on: 'season' })]);
  while (s.phase === 'season') {               // on the way: the facts of each round against its report
    f = null;
    const r = F.playRound(s, null), x = r.fixture, p = s.proId, say = (what, ok) => { if (!ok) wrong.push(`${what} r${r.round}`); };
    say('round', f.round === r.round && f.on === 'round' && f.match === !!x && f.pos === r.pos);
    if (!x) { say('no match', f.opp === -1 && f.rating === 0 && f.goals === 0); continue; }
    const h = x.human, us = [x.hg, x.ag][h], them = [x.ag, x.hg][h];
    away += h; runs = us > them ? runs + 1 : us < them || !x.pens ? 0 : f.winRun;
    say('score', f.home === (h === 0) && f.opp === [x.away, x.home][h] && f.gf === us && f.ga === them && (us === them ? f.res === 0 || !!x.pens : f.res === (us > them ? 1 : -1)));
    say('runs', f.winRun === runs && (f.dry === 0) === (f.goals > 0) && (f.hot === 0) === (f.goals === 0));
    say('the pro', f.rating === x.ratings[x.pids.indexOf(p)] && f.goals === x.goals.filter(g => g.pid === p && !g.og).length && f.motm === (f.rating === Math.max(...x.ratings, ...x.subs.map(b => b.rat))));
    say('his side', f.keeper === x.pids[h * 5] && f.mate !== p && s.clubs[5].squad.includes(f.mate) && f.sApps === f.cApps);
  }
  check('the facts of a real season\'s rounds match the reports, home and away', wrong.length === 0 && away > 3, wrong.slice(0, 4).join('; ') || `${away} away`);
  const a = S.inbox(s);
  F.nextSeason(s, -1);
  const b = S.inbox(s), can = [0, 1, 2].every(i => S.canReply(s, i, 0).ok), sent = S.reply(s, 2, 0).ok;
  F.playRound(s, null);
  const c = S.inbox(s);
  check('the last round\'s message and the review\'s stay open through the summer, and lapse with the next round',
    a.map(v => v.id).join() === '2,1' && a.every(v => v.open) && b.map(v => v.id).join() === '3,2,1' && b.every(v => v.open) && can && sent && c[0].lapsed && c[1].lapsed && !c[2].lapsed && c[2].pick === 0);
  s.phase = 'done'; s.story.msgs[2].st = 0;
  check('no answers once the career is over', S.canReply(s, 0, 0).why === 'CAREER OVER');
}

// ---- effects ------------------------------------------------------------------------------------
{
  const gift = (fx, o) => msg(1, Object.assign({ on: 'start', replies: two({ fx }) }, o));
  let s = start([gift([[FX.XP, 12]])]);
  s.pro.xp = 25;
  const p0 = clone(s.pro), r = S.reply(s, 0, 0);
  check('XP goes through the points rule', s.pro.xp === 7 && s.pro.points === p0.points + 1 && s.pro.earned === p0.earned + 1 && J(r.fx) === J([[FX.XP, 12]]), J(s.pro));
  s = start(many(1, 5, { big: true, replies: two({ fx: [[FX.XP, 12]] }) }));
  const got = [];
  for (let i = 0; i < 4; i++) { round(s); got.push(S.reply(s, 0, 0).fx.map(f => f[1]).join()); }
  check(`the phone's XP stops at ${XP_CAP} a season`, got.join('|') === '12|12|6|' && s.story.xp === XP_CAP, got.join('|'));
  newSeason(s);
  check('and starts again the next', s.story.xp === 0);

  s = start([gift([[FX.CASH, -30]])]);
  s.pro.earnings = 29;
  const before = encode(s), c = S.canReply(s, 0, 0), no = S.reply(s, 0, 0);
  check('a reply he cannot pay for is refused, nothing changed', !c.ok && c.why === 'NOT ENOUGH MONEY' && !no.ok && encode(s) === before && S.canReply(s, 0, 1).ok && !S.inbox(s)[0].replies[0].ok);
  s.pro.earnings = 30;
  check('paid when he can', S.reply(s, 0, 0).ok && s.pro.earnings === 0);

  const adds = x => x.ledger.start + x.ledger.gate + x.ledger.tin - x.ledger.tout - x.ledger.fees - x.ledger.academy === x.clubs[x.userClub].budget;
  for (const d of [40, -40]) {
    s = start([gift([[FX.BUDGET, d]], { mode: 'manager' })], [], 'manager');
    const b = s.clubs[5].budget;
    check(`the club's budget ${d}: the ledger still adds up, the save loads`, S.reply(s, 0, 0).ok && s.clubs[5].budget === b + d && adds(s) && decode(encode(s)) !== null);
    check(`the club's budget ${d}: the phone's share of it is kept apart (the review's own row)`,
      J(S.clubMoney(s)) === J(d > 0 ? [d, 0] : [0, -d]) && J(s.story.money) === J(S.clubMoney(s)) && s.ledger.gate >= s.story.money[0] && s.ledger.fees >= s.story.money[1], J(s.story.money));
  }
  {
    const t = JSON.parse(JSON.stringify(s));
    t.story.money[1] = t.ledger.fees + 1;
    check('a phone share larger than the ledger is refused', decode(JSON.stringify(t)) === null && decode(encode(s)) !== null);
  }
  s = start([gift([[FX.BUDGET, -40]], { mode: 'manager' })], [], 'manager');
  s.clubs[5].budget = 39;
  check('a cost over the budget is refused', S.canReply(s, 0, 0).why === 'NOT ENOUGH MONEY');
  s = start([gift([[FX.FIT, 10]], { mode: 'manager' })], [], 'manager');
  const sq = s.clubs[5].squad, other = s.players[s.clubs[4].squad[0]];
  s.players[sq[0]].fit = 95; s.players[sq[1]].fit = 50; other.fit = 50;
  S.reply(s, 0, 0);
  check('fitness: the whole squad, 100 at most, nobody else', s.players[sq[0]].fit === 100 && s.players[sq[1]].fit === 60 && other.fit === 50);
}

// ---- bets ----------------------------------------------------------------------------------------
{
  const bet = (k, nn, need, seq, o) => {
    o = o || {};
    const mode = o.mode || 'player';
    const s = start([msg(1, { mode, on: 'start', replies: two({ bet: { k, n: nn, need, win: { say: 'WON', fx: o.win }, lose: { say: 'LOST', fx: o.lose } } }) })], [], mode);
    if (o.cash !== undefined) s.pro.earnings = o.cash;
    const offer = S.inbox(s)[0].replies;
    S.reply(s, 0, 0);
    const out = [];
    for (const m of seq) { round(s, m); const b = S.inbox(s)[0].bet; out.push(b.state === 'on' ? '.' : b.state === 'won' ? 'W' : 'L'); }
    return { s, offer, out: out.join(''), v: S.inbox(s)[0] };
  };
  const T = [
    ['SCORE', 3, 2, [{ goals: 1 }, {}, { goals: 1 }], '..W'], ['SCORE', 3, 2, [{ goals: 2 }], 'W'], ['SCORE', 3, 2, [{}, {}, { goals: 1 }], '..L'],
    ['ASSIST', 2, 1, [{}, { gf: 1, assists: 1 }], '.W'], ['ASSIST', 2, 1, [{}, { gf: 1 }], '.L'],
    ['RATING', 3, 2, [{ rating: 70 }, { rating: 69 }, { rating: 80 }], '..W'], ['RATING', 3, 2, [{ rating: 69 }, { rating: 69 }], '.L'],
    ['WIN', 3, 2, [{ gf: 1 }, { gf: 2 }], '.W'], ['WIN', 2, 2, [{ gf: 1, ga: 1 }], 'L'],
    ['UNBEATEN', 3, 0, [{}, { gf: 1 }, {}], '..W'], ['UNBEATEN', 3, 0, [{}, { ga: 1 }], '.L'],
    ['CLEAN', 2, 1, [{ gf: 3, ga: 1 }, {}], '.W'], ['CLEAN', 1, 1, [{ ga: 1 }], 'L'],
    ['GOALS', 2, 5, [{ gf: 2 }, { gf: 3 }], '.W'], ['GOALS', 2, 5, [{ gf: 2 }, { gf: 2 }], '.L'],
  ];
  for (const [k, nn, need, seq, want] of T) {
    const x = bet(BET[k], nn, need, seq);
    check(`bet ${k} ${need} in ${nn}: ${want}`, x.out === want && x.v.unread && x.v.bet.text === (want.endsWith('W') ? 'WON' : 'LOST'), x.out);
  }
  let x = bet(BET.SCORE, 2, 1, [{ none: true }, { none: true }, {}, { goals: 1 }]);
  check('a round without a match does not count', x.out === '...W', x.out);
  x = bet(BET.SCORE, 3, 2, [{ goals: 1 }], { win: [[FX.XP, 5]] });
  check('the stakes before the reply, and the running bet', J(x.offer.map(r => r.bet)) === J([{ k: BET.SCORE, n: 3, need: 2, win: { fx: [[FX.XP, 5]] }, lose: { fx: [] } }, null]) &&
    x.v.bet.state === 'on' && x.v.bet.k === BET.SCORE && x.v.bet.n === 3 && x.v.bet.need === 2 && x.v.bet.left === 2 && x.v.bet.have === 1 && !x.v.unread, J(x.v.bet));
  x = bet(BET.SCORE, 1, 1, [{ goals: 1 }], { win: [[FX.XP, 5]] });
  check('a won bet pays', J(x.v.bet.fx) === J([[FX.XP, 5]]) && x.s.story.xp === 5);
  x = bet(BET.SCORE, 1, 1, [{}], { lose: [[FX.CASH, -40]], cash: 25 });
  check('a lost bet takes only what he has, and the view says so', x.s.pro.earnings === 0 && J(x.v.bet.fx) === J([[FX.CASH, -25]]), J(x.v.bet));
  x = bet(BET.WIN, 1, 1, [], { mode: 'manager', lose: [[FX.BUDGET, -40]] });
  x.s.clubs[5].budget = 15;
  round(x.s, { ga: 1 });
  check('the same for a club', x.s.clubs[5].budget === 0 && J(S.inbox(x.s)[0].bet.fx) === J([[FX.BUDGET, -15]]) && x.s.ledger.fees === 15 && J(S.clubMoney(x.s)) === J([0, 15]));
}

// ---- scenes and front pages -----------------------------------------------------------------------
{
  const beats = s => { const out = []; for (let b; (b = S.nextBeat(s));) { out.push(b.kind === 'scene' ? `S${b.id}:${b.a.join()}` : `P${b.page.k}`); if (!S.shiftBeat(s).ok) break; } return out.join(' '); };
  const is = (name, got, want) => check(name, got === want, got);
  let s = start([], [page(1, { when: f => f.firstGoal })]);
  is('a new career opens with THE SIGNING', beats(s), 'S1:5,-1,-1,-1');
  round(s, { goals: 1, gf: 2, ga: 1, played: 1 });
  round(s, { goals: 3, gf: 4, ga: 1, played: 2 });
  round(s, { goals: 3, played: 1 });
  is('the first goal, then its page; the first hat-trick; each once', beats(s), 'S4:6,2,1,-1 P1 S5:6,3,4,1');
  check('nothing waiting', S.nextBeat(s) === null && S.shiftBeat(s).why === 'NOTHING WAITING');
  round(s, { gf: 1, round: 16 }); round(s, { gf: 1, round: 16 });
  is('THE TROPHY once, after a quick sim too', beats(s), 'S7:0,6,-1,-1');
  newSeason(s, 6);
  is('no second SIGNING at the same club', beats(s), '');
  s.userClub = 2; newSeason(s, 5);
  is('one at a new club', beats(s), 'S1:2,-1,-1,-1');
  S.onEnd(s); S.onEnd(s);
  is('THE FAREWELL once', beats(s), 'S8:-1,-1,-1,-1');

  s = start([], []); beats(s);
  round(s, { goals: 3 }); round(s, { goals: 3, played: 1 });
  is('a quick sim has no goal scene, and the first goal is gone', beats(s), 'S5:6,3,3,0');
  is('a manager opens in THE OFFICE', beats(start([], [], 'manager')), 'S2:5,-1,-1,-1');
  // league champions: the user's club top of a full table
  s = start([], [], 'manager'); beats(s);
  s.table.forEach((t, c) => { t.p = 14; t.pts = c === 5 ? 42 : 0; });
  round(s, { gf: 1, round: 15 });
  is('THE TROPHY for the league', beats(s), 'S7:1,-1,-1,-1');

  s = start([], []);
  let b = S.preMatch(s);
  check('THE BUS before the first played match, asked twice the same', b.id === SCENE.BUS && b.a[0] >= 0 && b.a[0] < 8 && b.a[0] !== 5 && J(S.preMatch(s)) === J(b));
  check('marked: not again', S.markPre(s).ok && S.preMatch(s) === null && !S.markPre(s).ok);
  s.round = 16; s.cup.f = [3, 5];
  b = S.preMatch(s);
  check('THE TUNNEL before a final', b && b.id === SCENE.TUNNEL && b.a.join() === '3,-1,-1,-1' && S.markPre(s).ok && S.preMatch(s) === null, J(b));

  // the pace of front pages
  s = start([], Array.from({ length: 30 }, (_, i) => page(i + 1, { w: 7 })));
  const at = [];
  for (let i = 0; i < 17; i++) { const had = s.story.book.length; round(s); if (s.story.book.length > had) at.push(i); }
  is('small front pages: 3 rounds apart, 4 a season', at.join(), '0,3,6,9');
  newSeason(s); rounds(s, 17);
  is('the count starts again', String(s.story.book.length), '8');
  s = start([], Array.from({ length: 80 }, (_, i) => page(i + 1, { w: i < 40 ? 7 : 8 })));
  rounds(s, 17);
  check('the big ones always go in, before a small one', s.story.book.length === 17 && s.story.book.every(p => p[0] > 40));
  rounds(s, 17);
  check(`the scrapbook keeps ${BOOK_MAX}, the queue ${QUEUE_MAX}`, s.story.book.length === BOOK_MAX && s.story.beats.length === QUEUE_MAX && S.book(s)[0].round === 16);
  const bk = S.book(s)[0];
  check('a page\'s view', /^HEAD/.test(bk.head) && bk.deck === 'DECK' && bk.body[0] === 'BODY' && bk.photo === 1 && bk.label === 'F' && bk.a.length === 4, J(bk));
  s = start([], [page(1), page(2, { once: true })]);
  rounds(s, 17); newSeason(s); rounds(s, 17);
  is('a page once a season, or once a career', s.story.book.map(p => p[0]).sort().join(), '1,1,2');

  s = start(many(1, 60, { big: true }));
  rounds(s, 40);
  const last = ids(s)[INBOX_MAX - 1];
  check(`the inbox keeps ${INBOX_MAX}, the newest first`, S.inbox(s).length === INBOX_MAX && S.inbox(s)[0].i === 0 && S.inbox(s)[0].id === last);
  S.setCatalogue({ msgs: [msg(last)], pages: [] });
  check('messages gone from the catalogue are skipped', S.inbox(s).length === 1 && S.unread(s) === 1 && S.read(s, 0).ok && S.unread(s) === 0);
}

// ---- the real catalogues ---------------------------------------------------------------------------
S.resetCatalogue();
{
  const l = await lintAll();
  check('the catalogues keep the contract (story_lint)', l.errs.length === 0, l.errs.slice(0, 3).join('; '));
}
const okText = (t, max) => typeof t === 'string' && t.length > 0 && t.length <= max && !/[^ -_]/.test(t);
const FACT_KEYS = Object.keys(FACTS0).sort().join();
const saved = {};
// Quick sims to the end of `seasons` seasons. o: { off, reply }.
function run(seed, mode, seasons, o) {
  S.setStoryOff(!!o.off);
  const s = career(seed, mode), log = { errs: [], sent: [], beats: [], replies: 0 };
  const step = () => {
    if (o.off) return;
    const L = s.ledger, box = S.inbox(s);
    if (box.length !== s.story.msgs.length) log.errs.push('a message cannot be shown');
    for (const v of box.filter(q => q.unread)) {
      const tag = `${v.season}/${v.id}`;
      if (log.sent.indexOf(tag) < 0) log.sent.push(tag); else if (!v.bet) log.errs.push(`${tag} came twice`);
      if (v.bubbles.length < 1 || v.bubbles.length > TEXT.BUBBLES || v.bubbles.some(t => !okText(t, TEXT.BUBBLE)) || !v.name) log.errs.push(`message ${v.id}: ${J(v.bubbles)}`);
      if (o.reply && v.open && S.reply(s, v.i, (v.id + s.round) % 2).ok) log.replies++;
      S.read(s, v.i);
    }
    for (let b; (b = S.nextBeat(s));) {
      log.beats.push(b.kind === 'scene' ? 'S' + b.id : 'P' + b.page.k);
      if (b.kind === 'page' && (!okText(b.page.head, TEXT.HEAD) || !okText(b.page.deck, TEXT.DECK) || b.page.body.some(t => !okText(t, TEXT.BODY)))) log.errs.push(`page ${b.page.k}`);
      S.shiftBeat(s);
    }
    if (mode === 'manager' && s.phase === 'season' && L.start + L.gate + L.tin - L.tout - L.fees - L.academy !== s.clubs[s.userClub].budget) log.errs.push('ledger');
    const d = decode(encode(s));
    if (!d || encode(d) !== encode(s)) log.errs.push(`save s${s.season} r${s.round} ${s.phase}`);
    if (s.phase === 'review' && !saved[mode]) saved[mode] = encode(s);
  };
  step();
  while (s.phase !== 'done' && s.season <= seasons) {
    if (s.phase === 'review') F.nextSeason(s, s.offers.length ? 0 : -1); else F.playRound(s, null);
    step();
  }
  S.setStoryOff(false);
  return { s, log };
}
const bare = s => { const c = clone(s); delete c.story; return J(c); };
for (const mode of ['player', 'manager']) {
  const a = run(41, mode, 5, {}), b = run(41, mode, 5, { off: true });
  check(`[${mode}] a whole career: every text in its budget, every save loads, nothing twice`, a.log.errs.length === 0 && a.s.phase === 'done' && a.log.sent.length >= 20,
    a.log.errs.slice(0, 3).join('; ') || `${a.log.sent.length} messages, beats ${a.log.beats.join(' ')}`);
  check(`[${mode}] its results are those of a career without the story, to the last number`, bare(a.s) === bare(b.s) && b.s.story.msgs.length === 0);
  check(`[${mode}] each scene once`, a.log.beats.filter(x => x === 'S8').length === 1 && ['S4', 'S5', 'S7'].every(k => a.log.beats.filter(x => x === k).length <= (k === 'S7' ? 2 : 1)));
  const c = run(42, mode, 1, { reply: true }), d = run(42, mode, 1, { reply: true });
  check(`[${mode}] with replies: clean, and the same story twice`, c.log.errs.length === 0 && c.log.replies > 0 && encode(c.s) === encode(d.s) && J(c.log) === J(d.log), c.log.errs.slice(0, 3).join('; ') || `${c.log.replies} replies`);
}

// ---- the facts off a match, the save ------------------------------------------------------------
for (const mode of ['player', 'manager']) {
  const s = decode(saved[mode]), f = S.factsOf(s, 'review', {}), p = mode === 'player' ? s.players[s.proId] : null;
  check(`[${mode}] review facts: every field, the season just ended, no match`, Object.keys(f).sort().join() === FACT_KEYS && !f.match && f.opp === -1 && f.lp === 14 && f.finalPos === f.pos &&
    (p ? f.sApps >= 14 && f.cApps === f.sApps && f.keeper >= 0 && f.pid === p.id && f.wage > 0 : f.budget === s.clubs[s.userClub].budget && f.objPos > 0 && f.topGunGoals > 0),
  J({ sApps: f.sApps, cApps: f.cApps, topGunGoals: f.topGunGoals }));

  const old = clone(s);
  delete old.story;
  const up = decode(J(old));
  check(`[${mode}] a save from before the story loads with an empty one, no BUS, and plays on`, up && up.story.msgs.length === 0 && up.story.played === 1 && up.story.run[2] + up.story.run[1] > 0 &&
    F.nextSeason(up, -1).ok && !!F.playRound(up, null) && decode(encode(up)) !== null);

  // broken stories: every field with every kind of junk
  let bad = 0, tried = 0;
  const rejects = (what, fn) => {
    const o = clone(s);
    fn(o.story, o); tried++;
    let d;
    try { d = decode(J(o)); } catch (e) { d = 'threw'; }
    if (d !== null) { bad++; if (bad < 6) console.log(`      ${d === 'threw' ? 'threw' : 'accepted'}: ${what}`); }
  };
  for (const v of [null, 0, 'x', [], {}, true]) rejects('story ' + J(v), (t, o) => { o.story = v; });
  for (const k of Object.keys(s.story)) {
    for (const v of [null, 'x', 1.5, -2, 1e9, {}, true, [null], ['x'], [1.5], [[1]], [{}]]) rejects(`${k} ${J(v)}`, t => { t[k] = v; });
    rejects('no ' + k, t => { delete t[k]; });
  }
  rejects('an extra key', t => { t.extra = 0; });
  const m0 = s.story.msgs[0];
  for (const k of Object.keys(m0)) for (const v of [null, 'x', 1.5, -2, 1e9, {}, [1]]) rejects(`msgs.${k} ${J(v)}`, t => { t.msgs[0][k] = v; });
  rejects('an extra key in a message', t => { t.msgs[0].z = 1; });
  rejects('picked but open', t => { t.msgs[0].pick = 1; t.msgs[0].st = 0; });
  for (const b of [[0, 0, 0, 0, 0, 0, 0], [3, 1, 0, 0, 0, 0, 0], [1, 0, 1, 1, 99, 0, 0], [1, 0, 1, 0, 5, 0, 0], [1, 0, 1, 9, 5, 0, 0], [0, 1, 0]]) rejects('bet ' + J(b), t => { Object.assign(t.msgs[0], { pick: 0, st: 1, bet: b }); });
  rejects('too many messages', t => { t.msgs = new Array(INBOX_MAX + 1).fill(m0); });
  rejects('too many pages', t => { t.book = new Array(BOOK_MAX + 1).fill([1, -1, -1, -1, -1, 1, 0]); });
  rejects('too many beats', t => { t.beats = new Array(QUEUE_MAX + 1).fill([1, 1, -1, -1, -1, -1, 1, 0]); });
  rejects('too many due', t => { t.due = new Array(S.DUE_MAX + 1).fill([1, 1, -1, -1, -1, -1, 0]); });
  rejects('sent twice', t => { t.sent = [5, 5]; });
  rejects('a scene that does not exist', t => { t.beats = [[1, 9, -1, -1, -1, -1, 1, 0]]; });
  rejects('a page of a later season', t => { t.book = [[1, -1, -1, -1, -1, 5, 0]]; });
  rejects('a page count over its limit', t => { t.pn = 100; });
  check(`[${mode}] broken stories are refused without a throw`, bad === 0, `${tried} tried, ${bad} let through`);
  let odd = '';
  try {
    for (const id of [999, m0.id]) {
      const o = clone(s);
      Object.assign(o.story.msgs[0], { id, a: [9999, 9999, 9999, 9999], pick: 1, st: 1, bet: [0, 1, 0, 0, 0, 0, 0] });
      o.story.due = [[999, 1, -1, -1, -1, -1, 0]];
      o.story.beats = [[2, 99, -1, -1, -1, -1, 1, 0]];
      const d = decode(J(o));
      if (!d) { odd = 'refused'; continue; }
      S.inbox(d); S.unread(d); S.book(d); S.nextBeat(d); S.shiftBeat(d); F.nextSeason(d, -1); F.playRound(d, null);
      if (decode(encode(d)) === null) odd = 'its next save does not load';
    }
  } catch (e) { odd = e.stack; }
  check(`[${mode}] ids and args that point nowhere never crash`, odd === '', odd);
}

console.log(`${failed ? 'FAILED' : 'OK'}: ${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
