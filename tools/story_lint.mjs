// The career story's catalogues against their contract (docs/specs/career-story.md and
// career-rival-awards.md; src/career/story_defs.js). Node only, a second or two.
//   node tools/story_lint.mjs            every catalogue
//   node tools/story_lint.mjs pro_a      one file: pro_a | pro_b | mgr | rival | rival_mgr | awards |
//                                        awards_mgr | pages | night (the speeches and award lines)
//   node tools/story_lint.mjs --list     also prints every entry's worst-case text
// Exit code 1 on any error. lintAll() / lintOne(name) are exported for tools/story_test.mjs.
//
// What it checks, entry by entry: the shape and the id range of its file, that when / args / text
// never throw on 600 coherent made-up facts per mode and return what the contract says, that the
// text fits its budgets with the longest and the shortest names a career can hold and uses only
// the font's characters, that effects and bets suit the entry's mode and stay inside their limits,
// that a `then` names a follow-up of the same mode (checked with the args of the message it
// follows), that every follow-up is used, that every entry
// can fire on some facts, and that no two entries open with the same words.

import { fileURLToPath } from 'node:url';
import {
  SENDER_N, FX, FX_LIMIT, BET, BET_PRO, TEXT, ON, FACTS0, PHOTO_N, ARGS, ARG_MAX, ID_MAX, PAGE_MAX, SENDER,
  MONTH_END, AWARD, NIGHT_CATS,
} from '../src/career/story_defs.js';

const FILES = {
  pro_a: { path: '../src/career/msgs_pro_a.js', kind: 'msgs', mode: 'player', lo: 100, hi: 199 },
  pro_b: { path: '../src/career/msgs_pro_b.js', kind: 'msgs', mode: 'player', lo: 200, hi: 299 },
  mgr: { path: '../src/career/msgs_mgr.js', kind: 'msgs', mode: 'manager', lo: 300, hi: 399 },
  rival: { path: '../src/career/msgs_rival.js', kind: 'msgs', mode: 'player', lo: 400, hi: 449 },
  rival_mgr: { path: '../src/career/msgs_rival_mgr.js', kind: 'msgs', mode: 'manager', lo: 450, hi: 499 },
  awards: { path: '../src/career/msgs_awards.js', kind: 'msgs', mode: 'player', lo: 500, hi: 549 },
  awards_mgr: { path: '../src/career/msgs_awards_mgr.js', kind: 'msgs', mode: 'manager', lo: 550, hi: 599 },
  pages: { path: '../src/career/pages.js', kind: 'pages', mode: '', lo: 1, hi: PAGE_MAX },
  night: { path: '../src/career/awards.js', kind: 'night', mode: '', lo: 0, hi: 0 },
};

// ---- made-up facts ---------------------------------------------------------------------------
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const KIND = ['L', 'L', 'L', 'L', 'QF', 'L', 'L', 'L', 'L', 'L', 'SF', 'L', 'L', 'L', 'L', 'L', 'F'];
// One coherent set of facts: the flags follow from the numbers, as the engine's will.
export function makeFacts(R, mode, on) {
  const f = Object.assign({}, FACTS0);
  const ri = (a, b) => a + Math.floor(R() * (b - a + 1)), ch = p => R() < p;
  f.on = on; f.mode = mode;
  f.season = ri(1, 5); f.round = on === 'round' ? ri(0, 16) : on === 'review' ? 16 : 0;
  if (on === 'start') f.season = 1;
  if (on === 'season') f.season = ri(2, 5);
  f.abs = (f.season - 1) * 17 + f.round; f.kind = KIND[f.round];
  f.club = ri(0, 7); f.stars = ri(1, 5);
  f.pos = ri(1, 8); f.posWas = ri(1, 8); f.lp = Math.min(14, f.round);
  f.top = f.pos === 1 && f.lp >= 4; f.bottom = f.pos === 8 && f.lp >= 4;
  const pro = mode === 'player';
  if (pro) {
    f.pid = 80; f.fw = ch(0.6); f.age = 17 + f.season - 1; f.ovr = ri(50, 90); f.team = ch(0.4);
    f.cApps = ri(0, 80); f.cGoals = ri(0, 90); f.sApps = Math.min(f.cApps, ri(0, 17)); f.sGoals = Math.min(f.cGoals, ri(0, 30));
    f.unspent = ri(0, 3); f.cash = ri(0, 900); f.wage = ri(2, 40); f.target = ri(0, 1);
  } else {
    f.budget = ri(0, 3000); f.objPos = ri(1, 8); f.onTrack = f.pos <= f.objPos && f.lp >= 4;
    f.injured = ri(0, 3); f.banned = ri(0, 2); f.tired = ri(0, 4); f.window = f.round === 0 || f.round === 8;
    f.topGun = ch(0.85) ? ri(0, 79) : -1; f.topGunGoals = f.topGun >= 0 ? ri(1, 25) : 0;
  }
  if (on === 'round') {
    f.match = f.kind === 'L' || ch(0.6);
    if (f.match) {
      f.played = ri(0, 2); f.opp = (f.club + ri(1, 7)) % 8; f.oppStars = ri(1, 5); f.home = ch(0.5);
      f.gf = ch(0.15) ? ri(4, 8) : ri(0, 3); f.ga = ch(0.15) ? ri(4, 8) : ri(0, 3);
      f.res = Math.sign(f.gf - f.ga);
      if (f.kind !== 'L' && f.res === 0) { f.pens = true; f.res = ch(0.5) ? 1 : -1; }
      f.cleanSheet = f.ga === 0; f.str = ri(55, 85); f.oppStr = ri(55, 85);
      f.upset = f.res === 1 && f.oppStr - f.str >= 6; f.shock = f.res === -1 && f.str - f.oppStr >= 6;
      f.thrash = f.gf - f.ga >= 4; f.hammered = f.ga - f.gf >= 4;
      if (f.kind === 'F') { f.cupWon = f.res === 1; f.cupLost = f.res === -1; }
      else if (f.kind !== 'L') { f.cupThrough = f.res === 1; f.cupOut = f.res === -1; f.inFinal = f.kind === 'SF' && f.res === 1; }
      if (f.res === 1) { f.winRun = ri(1, 6); f.unbeatenRun = f.winRun + ri(0, 4); }
      else if (f.res === 0) { f.unbeatenRun = ri(1, 8); f.winlessRun = ri(1, 6); }
      else { f.lossRun = ri(1, 5); f.winlessRun = f.lossRun + ri(0, 4); }
      if (pro) {
        f.goals = Math.min(f.gf, ch(0.5) ? 0 : ri(1, 4)); f.assists = Math.min(f.gf - f.goals, ri(0, 2));
        f.rating = ri(40, 99); f.motm = f.rating >= 80 && ch(0.5);
        f.cApps = Math.max(1, f.cApps); f.sApps = Math.max(1, f.sApps);
        f.cGoals = Math.max(f.goals, f.cGoals); f.sGoals = Math.max(f.goals, f.sGoals);
        if (ch(0.1)) { f.cApps = 1; f.sApps = 1; f.cGoals = f.goals; f.sGoals = f.goals; }
        f.debut = f.cApps === 1; f.firstGoal = f.goals > 0 && f.cGoals === f.goals;
        f.brace = f.goals === 2; f.hat = f.goals >= 3;
        f.dry = f.goals > 0 ? 0 : ri(1, 8); f.hot = f.goals > 0 ? ri(1, 6) : 0;
        f.points = ri(0, 1);
        f.mate = ch(0.9) ? ri(0, 79) : -1; f.mateGoals = f.mate >= 0 ? Math.min(f.gf - f.goals, ri(0, 3)) : 0; f.keeper = ri(0, 79);
      } else {
        f.star = ri(0, 79); f.starRating = ri(60, 99); f.flop = ri(0, 79);
        f.scorer = f.gf > 0 ? ri(0, 79) : -1; f.scorerGoals = f.gf > 0 ? ri(1, f.gf) : 0;
        f.kid = ch(0.4) ? ri(0, 79) : -1; f.hurt = ch(0.2) ? ri(0, 79) : -1;
      }
    } else if (f.kind !== 'L') f.inFinal = false;
    f.leagueDone = f.round === 15; f.champions = f.leagueDone && f.pos === 1;
  }
  if (on === 'season') { f.moved = ch(0.5); f.from = f.moved ? (f.club + 1) % 8 : -1; }
  if (on === 'review') {
    f.finalPos = f.pos; f.wonLeague = f.pos === 1; f.wonCup = ch(0.25); f.met = ch(0.5);
    if (pro) { f.boot = ch(0.25); f.best = ch(0.25); }
    f.offers = ri(0, 3); f.last = f.season === 5;
  }
  // ---- the rival (it begins on the career's third round) ----
  const other = () => (f.club + ri(1, 7)) % 8;
  f.nextOpp = on === 'review' || (on === 'round' && f.round === 16) ? -1 : ch(0.92) ? other() : -1;
  f.rivalOn = on !== 'start' && f.abs >= 2 && ch(0.9);
  if (f.rivalOn) {
    f.rivalIntro = on === 'round' && ch(0.08);
    if (pro) { f.rival = 81; f.rvAge = f.age + ri(-1, 2); f.rvOvr = ri(50, 90); f.rivalMate = !f.rivalIntro && ch(0.1); }
    f.rivalClub = f.rivalMate ? f.club : pro && !f.rivalIntro && ch(0.03) ? -1 : other();
    if (f.rivalClub >= 0) {
      f.rivalStars = ri(1, 5);
      f.rivalPos = f.rivalMate ? f.pos : ((f.pos - 1 + ri(1, 7)) % 8) + 1;
      f.rivalGap = f.rivalMate ? 0 : f.pos < f.rivalPos ? ri(0, 20) : -ri(0, 20);
      f.above = !f.rivalMate && f.pos < f.rivalPos;
    }
    if (pro) {
      f.rivalJoined = f.rivalMate && ch(0.3); f.rivalMoved = !f.rivalMate && f.rivalClub >= 0 && !f.rivalIntro && ch(0.05);
      f.rvSApps = ri(0, 17); f.rvSGoals = ri(0, 25); f.rvCGoals = Math.max(f.rvSGoals, ri(0, 90));
      f.race = f.sGoals - f.rvSGoals; f.raceRat = f.sApps >= 3 && f.rvSApps >= 3 ? ri(-15, 15) : 0;
    }
    f.derbies = f.rivalIntro ? 0 : ri(0, 8); f.derbyWins = ri(0, f.derbies);
    if (!f.rivalMate && f.rivalClub >= 0 && f.nextOpp >= 0 && ch(0.25)) f.nextOpp = f.rivalClub;
    f.rivalNext = !f.rivalMate && f.rivalClub >= 0 && f.nextOpp === f.rivalClub;
    if (on === 'round') {
      if (f.match && !f.rivalMate && f.rivalClub >= 0 && ch(0.25)) {
        f.opp = f.rivalClub; f.oppStars = f.rivalStars; f.vsRival = !pro || ch(0.85);
        if (f.vsRival) { f.derbies = Math.max(1, f.derbies); f.derbyWins = Math.min(f.derbies, Math.max(f.res === 1 ? 1 : 0, f.derbyWins)); }
      }
      if (pro) {
        f.rvGoals = ch(0.4) ? ri(1, 3) : 0;
        if (f.match && f.opp === f.rivalClub) f.rvGoals = f.vsRival ? Math.min(f.ga, f.rvGoals) : 0;
        f.rvSGoals = Math.max(f.rvSGoals, f.rvGoals); f.rvCGoals = Math.max(f.rvCGoals, f.rvSGoals); f.race = f.sGoals - f.rvSGoals;
        f.rvRating = f.vsRival ? ri(40, 99) : 0;
      } else f.rvRes = f.vsRival ? -f.res : ri(-1, 1);
    }
    if (on === 'review') {
      f.rivalFinal = f.rivalClub < 0 ? 0 : f.rivalMate ? f.finalPos : f.rivalPos;
      f.beatRival = f.rivalClub >= 0 && (pro ? ch(0.5) : f.finalPos < f.rivalFinal);
      if (pro) { f.rvBoot = !f.boot && ch(0.2); f.rvBest = !f.best && ch(0.2); }
    }
  }
  // ---- the month, the milestones ----
  if (pro) f.monthly = ri(0, 6); else { f.monthly = ri(0, 6); f.wins = ri(0, 60); }
  if (on === 'round') {
    const mi = MONTH_END.indexOf(f.round);
    f.monthEnd = mi >= 0;
    if (f.monthEnd) {
      f.month = mi;
      if (pro) {
        f.mApps = Math.max(f.match ? 1 : 0, ri(0, 5)); f.mGoals = Math.max(f.goals, f.mApps ? ri(0, 6) : 0);
        f.mRating = f.mApps ? ri(50, 95) : 0;
        f.potm = f.mApps >= 3 && f.mRating >= 75 && (!f.fw || f.mGoals >= 2);
      } else {
        f.mPlayed = ri(2, 5); f.mPts = ri(0, 3 * f.mPlayed);
        f.bossMonth = f.mPlayed >= 3 && f.mPts * 10 >= f.mPlayed * 23;
      }
      if (f.potm || f.bossMonth) f.monthly = Math.max(1, f.monthly);
    }
    if (f.match && pro) {
      if (f.goals > 0 && ch(0.12)) { f.cGoals = [10, 25, 50, 75, 100][ri(0, 4)]; f.sGoals = Math.min(f.sGoals, f.cGoals); f.firstGoal = false; }
      if (ch(0.08)) { f.cApps = [25, 50, 100][ri(0, 2)]; f.debut = false; }
      f.goalMark = [10, 25, 50, 75, 100].find(m => f.cGoals - f.goals < m && m <= f.cGoals) || 0;
      f.appMark = [25, 50, 100].indexOf(f.cApps) >= 0 ? f.cApps : 0;
    }
    if (f.match && !pro && f.res === 1) {
      f.wins = ch(0.15) ? [10, 25, 50][ri(0, 2)] : Math.max(1, f.wins);
      f.winMark = [10, 25, 50].indexOf(f.wins) >= 0 ? f.wins : 0;
    }
  }
  // ---- the awards night ----
  if (on === 'review') {
    if (pro) {
      f.young = f.age <= 21 && ch(0.25);
      const won = (f.boot ? 1 : 0) + (f.best ? 1 : 0) + (f.young ? 1 : 0);
      f.noms = Math.min(3, won + (ch(0.4) ? 1 : 0)); f.speech = won > 0;
    } else {
      f.mots = ch(0.25); f.noms = f.mots ? 1 : ri(0, 1); f.mine = ri(0, 3); f.speech = f.mots;
    }
  }
  return f;
}

// The names a career can hold at their longest and shortest.
function fakeWorld(mode, long) {
  return {
    mode,
    pro: mode === 'player' ? (long ? 'W. WWWWWWWWW' : 'A. AB') : '',
    first: mode === 'player' ? (long ? 'CALLUM' : 'ELI') : '',
    sur: mode === 'player' ? (long ? 'WWWWWWWWW' : 'AB') : '',
    club: c => (c >= 0 && c < 8 ? (long ? 'BRACKWATER UTD X' : 'DUNMORE FC') : ''),
    code: c => (c >= 0 && c < 8 ? 'BRK' : ''),
    pl: pid => (Number.isInteger(pid) && pid >= 0 ? (long ? 'W. WWWWWWWWW' : 'A. AB') : ''),
    plFirst: pid => (Number.isInteger(pid) && pid >= 0 ? (long ? 'CALLUM' : 'ELI') : ''),
    // the rival (a pro's: a player; a manager's: another club's manager) and the clubs' managers
    rival: long ? 'W. WWWWWWWWW' : 'A. AB', rivalFirst: long ? 'WWWWWWW' : 'ELI', rivalSur: long ? 'WWWWWWWWW' : 'AB',
    rivalLook: 3, rivalClubNow: 2,
    boss: c => (c >= 0 && c < 8 ? (long ? 'W. WWWWWWWWW' : 'A. AB') : ''),
    bossSur: c => (c >= 0 && c < 8 ? (long ? 'WWWWWWWWW' : 'AB') : ''),
  };
}

// ---- checks -----------------------------------------------------------------------------------
const isInt = Number.isInteger;
function textErr(s, max, what) {
  if (typeof s !== 'string') return `${what}: not a string`;
  if (s.length < 1 || s.length > max) return `${what}: ${s.length} characters (1..${max}): "${s}"`;
  if (s !== s.trim() || s.indexOf('  ') >= 0) return `${what}: stray spaces: "${s}"`;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 32 || c > 95) return `${what}: character "${s[i]}" is not in the font (capitals, digits and !"#$%&'()*+,-./:;<=>?@[\\]^_ only): "${s}"`; }
  return '';
}
function fxErr(fx, mode, what) {
  if (fx === undefined || fx === null) return '';
  if (!Array.isArray(fx) || fx.length < 1 || fx.length > 2) return `${what}: fx must be a list of 1 or 2 [kind, amount] pairs`;
  for (const p of fx) {
    if (!Array.isArray(p) || p.length !== 2 || !isInt(p[0]) || !isInt(p[1])) return `${what}: a bad effect ${JSON.stringify(p)}`;
    const lim = FX_LIMIT[p[0]];
    if (!lim) return `${what}: unknown effect kind ${p[0]}`;
    if (p[1] === 0 || p[1] < lim[0] || p[1] > lim[1]) return `${what}: amount ${p[1]} outside ${lim[0]}..${lim[1]} (and never 0)`;
    const proFx = p[0] === FX.XP || p[0] === FX.CASH;
    if (mode === 'player' && !proFx) return `${what}: BUDGET / FIT in a pro's message`;
    if (mode === 'manager' && proFx) return `${what}: XP / CASH in a manager's message`;
  }
  if (fx.length === 2 && fx[0][0] === fx[1][0]) return `${what}: the same effect twice`;
  return '';
}
const BET_VALUES = Object.values(BET);

function argsOf(e, f, errs, tag) {
  if (e.args === undefined) return new Array(ARGS).fill(-1);
  let a;
  try { a = e.args(f); } catch (x) { errs.push(`${tag}: args threw ${x.message}`); return null; }
  if (!Array.isArray(a) || a.length > ARGS) { errs.push(`${tag}: args must return up to ${ARGS} ints`); return null; }
  for (const v of a) if (!isInt(v) || v < -1 || v > ARG_MAX) { errs.push(`${tag}: arg ${v} is not an int in -1..${ARG_MAX}`); return null; }
  a = a.slice(); while (a.length < ARGS) a.push(-1);
  return a;
}

function lintMsgs(name, spec, list, all, out) {
  const errs = out.errs;
  const R = rng(0xF00D ^ spec.lo);
  const facts = {};
  for (const on of ON) { facts[on] = []; for (let i = 0; i < (on === 'round' ? 1500 : 300); i++) facts[on].push(makeFacts(R, spec.mode, on)); }
  const KEYS = ['id', 'from', 'mode', 'on', 'once', 'big', 'follow', 'w', 'when', 'args', 'text', 'replies'];
  const RKEYS = ['t', 'say', 'fx', 'bet', 'then'];
  // A follow-up carries the args of the message it follows (up the chain to one with a `when`):
  // its text is checked with those, on the facts that message fires on.
  const parent = new Map();
  for (const e of list) if (e && Array.isArray(e.replies)) for (const rp of e.replies) if (rp && rp.then && isInt(rp.then.id) && !parent.has(rp.then.id)) parent.set(rp.then.id, e);
  const rootOf = e => { let p = e, n = 0; while (p && p.follow && n++ < 8) p = parent.get(p.id); return p && !p.follow && typeof p.when === 'function' ? p : null; };
  for (const e of list) {
    const tag = `${name} #${e && e.id}`;
    if (!e || typeof e !== 'object') { errs.push(`${name}: an entry is not an object`); continue; }
    for (const k of Object.keys(e)) if (KEYS.indexOf(k) < 0) errs.push(`${tag}: unknown key "${k}"`);
    if (!isInt(e.id) || e.id < spec.lo || e.id > spec.hi || e.id > ID_MAX) { errs.push(`${tag}: id must be an int in ${spec.lo}..${spec.hi}`); continue; }
    if (all.ids.has(e.id)) errs.push(`${tag}: id used twice`);
    all.ids.set(e.id, e);
    if (!isInt(e.from) || e.from < 0 || e.from >= SENDER_N) errs.push(`${tag}: bad from`);
    if (e.mode !== spec.mode) errs.push(`${tag}: mode must be '${spec.mode}' in this file`);
    const on = e.on === undefined ? 'round' : e.on;
    if (ON.indexOf(on) < 0) errs.push(`${tag}: bad on "${e.on}"`);
    for (const k of ['once', 'big', 'follow']) if (e[k] !== undefined && typeof e[k] !== 'boolean') errs.push(`${tag}: ${k} must be true or false`);
    if (e.w !== undefined && (!isInt(e.w) || e.w < 1 || e.w > 9)) errs.push(`${tag}: w must be 1..9`);
    if (e.follow) { if (e.when !== undefined) errs.push(`${tag}: a follow-up has no when`); if (e.big) errs.push(`${tag}: a follow-up is never big`); }
    else if (typeof e.when !== 'function') { errs.push(`${tag}: when must be a function`); continue; }
    if (e.args !== undefined && typeof e.args !== 'function') { errs.push(`${tag}: args must be a function`); continue; }
    if (typeof e.text !== 'function') { errs.push(`${tag}: text must be a function`); continue; }
    if (!Array.isArray(e.replies) || (e.replies.length !== 0 && e.replies.length !== 2)) { errs.push(`${tag}: replies must be [] or two replies`); continue; }
    // the facts it fires on (a follow-up: the facts the message it follows fires on, and that
    // message's args; with no such message in this file, any facts and no args)
    const src = e.follow ? rootOf(e) : e;
    if (e.follow && e.args !== undefined) errs.push(`${tag}: a follow-up has no args of its own (it carries those of the message it follows)`);
    const srcOn = src && src.on !== undefined ? src.on : 'round';
    const pool = facts[ON.indexOf(src ? srcOn : on) >= 0 ? (src ? srcOn : on) : 'round'];
    let fired = 0, worst = null;
    for (const f of pool) {
      let hit = true;
      if (src) {
        try { hit = src.when(f); } catch (x) { if (!e.follow) errs.push(`${tag}: when threw ${x.message}`); break; }
        if (hit !== true && hit !== false) { if (!e.follow) errs.push(`${tag}: when must return true or false, got ${JSON.stringify(hit)}`); break; }
      }
      if (!hit) continue;
      fired++;
      const a = argsOf(src || e, f, errs, tag);
      if (a === null) break;
      if (e.from === SENDER.MATE && a[0] < 0) { errs.push(`${tag}: from a team-mate, so a[0] must be his player id whenever it fires (when must check the fact is not -1)`); break; }
      if (e.from === SENDER.RIVAL && src === e && !f.rivalOn) { errs.push(`${tag}: from the rival, so when must need f.rivalOn`); break; }
      let bad = false;
      for (const long of [true, false]) {
        let b;
        try { b = e.text(a, fakeWorld(spec.mode, long)); } catch (x) { errs.push(`${tag}: text threw ${x.message}`); bad = true; break; }
        if (!Array.isArray(b) || b.length < 1 || b.length > TEXT.BUBBLES) { errs.push(`${tag}: text must return 1..${TEXT.BUBBLES} bubbles`); bad = true; break; }
        for (let i = 0; i < b.length; i++) { const er = textErr(b[i], TEXT.BUBBLE, `${tag} bubble ${i + 1}`); if (er) { errs.push(er); bad = true; } }
        if (long && !worst) worst = b;
        if (bad) break;
      }
      if (bad) break;
      if (fired >= 40) break;
    }
    if (!e.follow && fired === 0) errs.push(`${tag}: never fires on ${pool.length} made-up '${on}' facts (is when too narrow, or reading a fact of the other mode / event?)`);
    if (worst) {
      const first = worst[0];
      if (all.firsts.has(first)) errs.push(`${tag}: opens with the same words as #${all.firsts.get(first)}`);
      all.firsts.set(first, e.id);
    }
    e.replies.forEach((rp, ri) => {
      const rt = `${tag} reply ${ri + 1}`;
      if (!rp || typeof rp !== 'object') { errs.push(`${rt}: not an object`); return; }
      for (const k of Object.keys(rp)) if (RKEYS.indexOf(k) < 0) errs.push(`${rt}: unknown key "${k}"`);
      let er = textErr(rp.t, TEXT.REPLY, `${rt} t`); if (er) errs.push(er);
      er = textErr(rp.say, TEXT.SAY, `${rt} say`); if (er) errs.push(er);
      er = fxErr(rp.fx, spec.mode, rt); if (er) errs.push(er);
      if (rp.bet !== undefined) {
        const b = rp.bet;
        if (!b || typeof b !== 'object' || BET_VALUES.indexOf(b.k) < 0) { errs.push(`${rt}: bad bet`); return; }
        if (spec.mode === 'manager' && BET_PRO.indexOf(b.k) >= 0) errs.push(`${rt}: a pro's bet in a manager's message`);
        if (!isInt(b.n) || b.n < 1 || b.n > 5) errs.push(`${rt}: bet n must be 1..5`);
        if (b.need !== undefined && (!isInt(b.need) || b.need < 1 || b.need > 9)) errs.push(`${rt}: bet need must be 1..9`);
        if (b.k !== BET.GOALS && b.k !== BET.SCORE && (b.need || 1) > b.n) errs.push(`${rt}: bet needs more than its matches can give`);
        for (const side of ['win', 'lose']) {
          const s = b[side];
          if (!s || typeof s !== 'object') { errs.push(`${rt}: bet.${side} missing`); continue; }
          er = textErr(s.say, TEXT.SAY, `${rt} bet.${side}.say`); if (er) errs.push(er);
          er = fxErr(s.fx, spec.mode, `${rt} bet.${side}`); if (er) errs.push(er);
        }
        if (b.win && b.lose && !b.win.fx && !b.lose.fx) errs.push(`${rt}: a bet with nothing at stake (give win or lose an fx)`);
        if (e.on !== undefined && e.on === 'review') errs.push(`${rt}: no bets on a season review's message`);
      }
      if (rp.then !== undefined) {
        const t = rp.then;
        if (!t || !isInt(t.id) || !isInt(t.in) || t.in < 1 || t.in > 6) errs.push(`${rt}: then must be { id, in: 1..6 }`);
        else all.thens.push({ tag: rt, id: t.id, mode: spec.mode });
      }
    });
    out.rows.push({ file: name, id: e.id, from: e.from, on, big: !!e.big, follow: !!e.follow, once: e.once !== false, replies: e.replies.length, worst });
  }
}

function lintPages(name, spec, list, all, out) {
  const errs = out.errs;
  const KEYS = ['k', 'mode', 'on', 'once', 'w', 'when', 'args', 'photo', 'head', 'deck', 'body'];
  for (const e of list) {
    const tag = `${name} k${e && e.k}`;
    if (!e || typeof e !== 'object') { errs.push(`${name}: an entry is not an object`); continue; }
    for (const k of Object.keys(e)) if (KEYS.indexOf(k) < 0) errs.push(`${tag}: unknown key "${k}"`);
    if (!isInt(e.k) || e.k < 1 || e.k > PAGE_MAX) { errs.push(`${tag}: k must be an int in 1..${PAGE_MAX}`); continue; }
    if (all.kinds.has(e.k)) errs.push(`${tag}: k used twice`);
    all.kinds.add(e.k);
    if (['player', 'manager', 'both'].indexOf(e.mode) < 0) { errs.push(`${tag}: mode must be 'player', 'manager' or 'both'`); continue; }
    const on = e.on === undefined ? 'round' : e.on;
    if (ON.indexOf(on) < 0) { errs.push(`${tag}: bad on`); continue; }
    if (e.once !== undefined && typeof e.once !== 'boolean') errs.push(`${tag}: once must be true or false`);
    if (e.w !== undefined && (!isInt(e.w) || e.w < 1 || e.w > 9)) errs.push(`${tag}: w must be 1..9`);
    if (!isInt(e.photo) || e.photo < 1 || e.photo >= PHOTO_N) errs.push(`${tag}: bad photo`);
    for (const k of ['when', 'head', 'deck', 'body']) if (typeof e[k] !== 'function') { errs.push(`${tag}: ${k} must be a function`); }
    if (errs.length && errs[errs.length - 1].startsWith(tag + ':') && typeof e.when !== 'function') continue;
    if (e.args !== undefined && typeof e.args !== 'function') { errs.push(`${tag}: args must be a function`); continue; }
    let worst = null;
    for (const mode of e.mode === 'both' ? ['player', 'manager'] : [e.mode]) {
      const R = rng(0xBEEF ^ e.k ^ (mode === 'player' ? 1 : 2));
      let fired = 0;
      for (let n = 0; n < (on === 'round' ? 900 : 200); n++) {
        const f = makeFacts(R, mode, on);
        let hit;
        try { hit = e.when(f); } catch (x) { errs.push(`${tag}: when threw ${x.message}`); break; }
        if (hit !== true && hit !== false) { errs.push(`${tag}: when must return true or false`); break; }
        if (!hit) continue;
        fired++;
        const a = argsOf(e, f, errs, tag);
        if (a === null) break;
        let bad = false;
        for (const long of [true, false]) {
          try {
            const w = fakeWorld(mode, long);
            const head = e.head(a, w), deck = e.deck(a, w), body = e.body(a, w);
            let er = textErr(head, TEXT.HEAD, `${tag} head`); if (er) { errs.push(er); bad = true; }
            er = textErr(deck, TEXT.DECK, `${tag} deck`); if (er) { errs.push(er); bad = true; }
            if (!Array.isArray(body) || body.length > TEXT.BODY_LINES) { errs.push(`${tag}: body must return up to ${TEXT.BODY_LINES} lines`); bad = true; }
            else body.forEach((b, i) => { er = textErr(b, TEXT.BODY, `${tag} body ${i + 1}`); if (er) { errs.push(er); bad = true; } });
            if (long && !worst && !bad) worst = [head, deck].concat(body);
          } catch (x) { errs.push(`${tag}: text threw ${x.message}`); bad = true; }
          if (bad) break;
        }
        if (bad || fired >= 40) break;
      }
      if (fired === 0) errs.push(`${tag}: never fires on made-up '${on}' facts in a ${mode} career`);
    }
    out.rows.push({ file: name, id: e.k, from: -1, on, big: false, follow: false, once: e.once === true, replies: 0, worst });
  }
}

// The awards night's words (src/career/awards.js): the speeches, the categories' titles and the
// shelf's lines.
function lintNight(name, mod, out) {
  const errs = out.errs;
  const { SPEECH, CAT_TITLE, awardLine } = mod;
  if (!SPEECH || typeof SPEECH !== 'object' || !CAT_TITLE || typeof awardLine !== 'function') { errs.push(`${name}: needs SPEECH, CAT_TITLE and awardLine`); return; }
  for (const k of NIGHT_CATS) {
    const mode = k === AWARD.MOTS ? 'manager' : 'player', tag = `${name} speech ${k}`;
    let er = textErr(CAT_TITLE[k], 28, `${name} CAT_TITLE ${k}`); if (er) errs.push(er);
    const list = SPEECH[k];
    if (!Array.isArray(list) || list.length !== 3) { errs.push(`${tag}: three speeches`); continue; }
    const seen = new Set();
    list.forEach((sp, i) => {
      if (!sp || typeof sp !== 'object') { errs.push(`${tag}.${i + 1}: not an object`); return; }
      for (const key of Object.keys(sp)) if (['t', 'say', 'fx'].indexOf(key) < 0) errs.push(`${tag}.${i + 1}: unknown key "${key}"`);
      er = textErr(sp.t, TEXT.SPEECH, `${tag}.${i + 1} t`); if (er) errs.push(er);
      er = textErr(sp.say, TEXT.SAY, `${tag}.${i + 1} say`); if (er) errs.push(er);
      er = fxErr(sp.fx, mode, `${tag}.${i + 1}`); if (er) errs.push(er);
      if (seen.has(sp.t)) errs.push(`${tag}.${i + 1}: the same words twice`);
      seen.add(sp.t);
    });
    if (!list.some(sp => sp && sp.fx)) errs.push(`${tag}: at least one speech with an effect`);
    out.rows.push({ file: name, id: k, from: -1, on: 'review', big: false, follow: false, once: false, replies: 3, worst: list.map(sp => sp && sp.t) });
  }
  const A = { [AWARD.POTM]: [0, 3], [AWARD.MOTM]: [0, 3], [AWARD.BOOT]: [1, 40], [AWARD.BEST]: [60, 100], [AWARD.YOUNG]: [60, 100], [AWARD.MOTS]: [1, 8],
    [AWARD.BALL]: [0, 7], [AWARD.GOALS]: [10, 100], [AWARD.APPS]: [25, 100], [AWARD.WINS]: [10, 50], [AWARD.LEAGUE]: [0, 42], [AWARD.CUP]: [0, 7] };
  for (const k of Object.values(AWARD)) {
    for (const a of A[k]) for (const long of [true, false]) {
      let line;
      try { line = awardLine(k, a, fakeWorld(k === AWARD.MOTM || k === AWARD.MOTS || k === AWARD.WINS ? 'manager' : 'player', long)); } catch (x) { errs.push(`${name}: awardLine(${k}, ${a}) threw ${x.message}`); continue; }
      const er = textErr(line, TEXT.SHELF, `${name} awardLine(${k}, ${a})`); if (er) errs.push(er);
    }
  }
}

export async function lintAll(only) {
  const out = { errs: [], rows: [] };
  const all = { ids: new Map(), firsts: new Map(), thens: [], kinds: new Set() };
  for (const name of Object.keys(FILES)) {
    if (only && only !== name) continue;
    const spec = FILES[name];
    let mod;
    try { mod = await import(new URL(spec.path, import.meta.url).href); } catch (x) { out.errs.push(`${name}: cannot import (${x.message})`); continue; }
    if (spec.kind === 'night') { lintNight(name, mod, out); continue; }
    const list = spec.kind === 'msgs' ? mod.MSGS : mod.PAGES;
    if (!Array.isArray(list)) { out.errs.push(`${name}: no ${spec.kind === 'msgs' ? 'MSGS' : 'PAGES'} array`); continue; }
    if (spec.kind === 'msgs') lintMsgs(name, spec, list, all, out); else lintPages(name, spec, list, all, out);
  }
  // follow-ups: every `then` names one of the same mode, every follow-up is named
  const used = new Set();
  for (const t of all.thens) {
    const e = all.ids.get(t.id);
    if (!e) { if (!only) out.errs.push(`${t.tag}: then names #${t.id}, which does not exist`); continue; }
    if (!e.follow) out.errs.push(`${t.tag}: then names #${t.id}, which is not a follow-up (follow: true)`);
    if (e.mode !== t.mode) out.errs.push(`${t.tag}: then names #${t.id} of the other mode`);
    used.add(t.id);
  }
  for (const [id, e] of all.ids) if (e.follow && !used.has(id)) out.errs.push(`#${id}: a follow-up no reply leads to`);
  return out;
}
export function lintOne(name) { return lintAll(name); }

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), list = args.indexOf('--list') >= 0;
  const only = args.find(a => !a.startsWith('--')) || '';
  if (only && !FILES[only]) { console.error(`unknown catalogue "${only}" (${Object.keys(FILES).join(', ')})`); process.exit(2); }
  const out = await lintAll(only);
  if (list) for (const r of out.rows) console.log(`${r.file} ${r.id}${r.big ? ' BIG' : ''}${r.follow ? ' FOLLOW' : ''} on ${r.on}: ${r.worst ? r.worst.join(' | ') : '(no text seen)'}`);
  const by = {};
  for (const r of out.rows) by[r.file] = (by[r.file] || 0) + 1;
  console.log(Object.keys(FILES).filter(n => !only || n === only).map(n => `${n} ${by[n] || 0}`).join(', '));
  for (const e of out.errs) console.log('FAIL  ' + e);
  console.log(out.errs.length ? `FAILED: ${out.errs.length} error${out.errs.length > 1 ? 's' : ''}` : 'OK: the catalogues keep the contract');
  process.exit(out.errs.length ? 1 : 0);
}
