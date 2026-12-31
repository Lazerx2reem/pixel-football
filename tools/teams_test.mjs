// Club teams (1-player / 2-player) checks: data rules (the 16 clubs and the 16 countries), all
// 1024 kit pairs, every action and its refusals (countries: none can be edited), edits round
// trip + mutation fuzz, match setup -> full matches (clubs v countries too), strength, edits
// reaching the match, and the non-career fingerprint.
//   node tools/teams_test.mjs
// Deterministic (fixed seeds). One PASS/FAIL line per check; exits non-zero on any failure.

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST, PSTAT, PSTAT_N } from '../src/sim/defs.js';
import { Rng } from '../src/sim/rng.js';
import { C } from '../src/palette.js';
import { PROFILE_KEYS } from '../src/config.js';
import { CLUBS, GK_KITS, LOOKS, FIRST_NAMES, SURNAMES, kitSpec } from '../src/career/data.js';
import { overall, slotOverall, teamSetup, humanProfile, difficultyProfile, slotMods } from '../src/career/model.js';
import * as F from '../src/career/flow.js';
import { bestFive, validSurname } from '../src/career/flow.js';
import { LEAGUES, TEAM_CLUBS, ROSTERS, EXTRA_SURNAMES, teamKits, CLUB_N, TEAM_N, NATION_BASE, isNation } from '../src/teams/data.js';
import { NATIONS, NATION_ROSTERS } from '../src/teams/nations.js';
import { NAMES } from './gen_nations.mjs';
import * as T from '../src/teams/teams.js';
import { FLAGS, FLAG_W, FLAG_H, flagRows, hasFlag } from '../src/teams/flags.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const T0 = Date.now();
let failed = 0, passed = 0;
function check(id, okv, msg) {
  if (okv) passed++; else failed++;
  console.log(`${okv ? 'PASS' : 'FAIL'}  (${id}) ${msg}`);
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const POS_ORDER = [0, 1, 1, 2, 2, 0, 1, 2];

// ---- data -----------------------------------------------------------------------------------
check('leagues', LEAGUES.length === 3 && LEAGUES[2] === 'NATIONS' && LEAGUES.every(s => typeof s === 'string' && s.length >= 1 && s.length <= 16),
  `three leagues: ${LEAGUES.join(', ')}`);

{
  const errs = [];
  if (TEAM_CLUBS.length !== 32 || CLUB_N !== 16 || TEAM_N !== 32 || NATION_BASE !== 16) errs.push('count');
  const KEYS = ['id', 'name', 'code', 'stars', 'league', 'base', 'kit', 'alt'];
  const codes = new Set();
  for (let id = 0; id < TEAM_CLUBS.length; id++) {
    const c = TEAM_CLUBS[id];
    if (!same(Object.keys(c), KEYS)) errs.push(`${id} keys`);
    if (c.id !== id) errs.push(`${id} id`);
    if (typeof c.name !== 'string' || c.name.length > 16 || !/^[A-Z]+(?: [A-Z]+)*$/.test(c.name)) errs.push(`${id} name`);
    if (!/^[A-Z]{3}$/.test(c.code)) errs.push(`${id} code`);
    codes.add(c.code);
    if (id < 8) {
      const k = CLUBS[id];
      if (c.league !== 0 || c.name !== k.name || c.code !== k.code || c.stars !== k.stars || c.base !== k.base ||
        c.kit !== k.kit || c.alt !== k.alt) errs.push(`${id} not the career club`);
    } else if (c.league !== (id < 16 ? 1 : 2)) errs.push(`${id} league`);
    if (isNation(id) !== (id >= 16)) errs.push(`${id} isNation`);
  }
  if (codes.size !== 32) errs.push('codes not unique');
  if (isNation(32) || isNation(-1) || isNation(16.5) || isNation('16')) errs.push('isNation bad ids');
  const st = TEAM_CLUBS.slice(8, 16).map(c => c.stars), bs = TEAM_CLUBS.slice(8, 16).map(c => c.base);
  if (!same(st, [5, 4, 4, 3, 3, 2, 2, 1])) errs.push(`stars ${st}`);
  const want = [79, 74, 71, 68, 66, 64, 61, 58];
  if (bs.some((b, i) => Math.abs(b - want[i]) > 2)) errs.push(`bases ${bs}`);
  const careerNames = new Set(CLUBS.map(c => c.name));
  if (TEAM_CLUBS.slice(8, 16).some(c => careerNames.has(c.name))) errs.push('new name repeats a career club');
  const ns = TEAM_CLUBS.slice(16).map(c => c.stars), nb = TEAM_CLUBS.slice(16).map(c => c.base);
  if (!same(ns, [5, 5, 5, 4, 4, 4, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1])) errs.push(`country stars ${ns}`);
  if (nb.some((b, i) => b < 58 || b > 79 || (i > 0 && b >= nb[i - 1]))) errs.push(`country bases ${nb}`);
  for (let i = 0; i < NATIONS.length; i++) {
    const c = TEAM_CLUBS[16 + i], n = NATIONS[i];
    if (c.name !== n.name || c.code !== n.code || c.kit !== n.kit || c.alt !== n.alt) errs.push(`${16 + i} not NATIONS[${i}]`);
  }
  const want16 = ['ARGENTINA', 'BRAZIL', 'ENGLAND', 'FRANCE', 'GERMANY', 'ITALY', 'SPAIN', 'PORTUGAL', 'NETHERLANDS', 'CROATIA', 'USA', 'MEXICO', 'JAPAN', 'SOUTH KOREA', 'MOROCCO', 'NIGERIA'];
  if (!same(TEAM_CLUBS.slice(16).map(c => c.name).sort(), want16.sort())) errs.push('the sixteen countries');
  const banned = /FIFA|WORLD CUP/;
  if (TEAM_CLUBS.some(c => banned.test(c.name)) || banned.test(LEAGUES.join(' '))) errs.push('banned words');
  check('clubs', errs.length === 0, `32 teams: 0..7 = career CLUBS (league 0), 8..15 new (league 1, stars ${st.join('')}), ` +
    `16..31 the sixteen countries (league 2, stars ${ns.join('')}, bases ${nb.join(' ')} falling, 58..79), names <= 16 A-Z, 32 unique codes` +
    `${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}

{
  // flags: one per country, 12 x 9, every pixel a known palette key, no two alike; clubs have none
  const errs = [];
  const seen = new Set();
  if (FLAG_W !== 12 || FLAG_H !== 9 || Object.keys(FLAGS).length !== 16) errs.push('size / count');
  for (let id = 0; id < 32; id++) {
    const rows = flagRows(TEAM_CLUBS[id].code);
    if (id < 16) { if (rows || hasFlag(id)) errs.push(`${id} club has a flag`); continue; }
    if (!rows || !hasFlag(id) || rows.length !== 9 || rows.some(r => !/^[WRYBNSKGgdMb]{12}$/.test(r))) { errs.push(`${TEAM_CLUBS[id].code} rows`); continue; }
    const k = rows.join('');
    if (seen.has(k)) errs.push(`${TEAM_CLUBS[id].code} same as another`);
    seen.add(k);
    if (new Set(k).size < 2) errs.push(`${TEAM_CLUBS[id].code} one colour`);
  }
  if (hasFlag(32) || hasFlag(-1)) errs.push('bad ids');
  check('flags', errs.length === 0, `16 flags, 12 x 9, palette keys only, all different, none for the clubs${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}

// Kit rules (career spec 5.1).
const FAM = {
  W: [C.WHITE, C.CHALK, C.PALE, C.SILVER], B: [C.SKY, C.BLUE, C.CYAN, C.STEEL], R: [C.RED, C.MAROON, C.RUST],
  Y: [C.YELLOW, C.ORANGE, C.CREAM, C.LIME], P: [C.PURPLE, C.NAVY, C.SLATE, C.GREY, C.NIGHT],
};
const BANNED = [C.INK, C.NIGHT, C.NAVY, C.SLATE, C.G0, C.G1, C.G2, C.G3, C.G4, C.G5, C.LIME, C.CREAM, C.SALMON,
  C.BROWN0, C.BROWN1, C.TAN, C.SKIN];
const LIGHT = [C.WHITE, C.CHALK, C.PALE, C.SILVER, C.SKY, C.CYAN, C.YELLOW, C.CREAM, C.ORANGE, C.SALMON, C.RED, C.LIME];
const KIT_KEYS = ['shirt', 'shirtD', 'shorts', 'shortsD', 'socks', 'trim', 'fam', 'chip'];
{
  const errs = [];
  for (const c of TEAM_CLUBS) {
    for (const [nm, k] of [['kit', c.kit], ['alt', c.alt]]) {
      if (!same(Object.keys(k), KIT_KEYS)) { errs.push(`${c.code} ${nm} keys`); continue; }
      for (const key of KIT_KEYS.slice(0, 6)) if (!Number.isInteger(k[key]) || k[key] < 0 || k[key] > 31) errs.push(`${c.code} ${nm}.${key}`);
      if (BANNED.indexOf(k.shirt) >= 0) errs.push(`${c.code} ${nm} banned shirt`);
      if (!FAM[k.fam] || FAM[k.fam].indexOf(k.shirt) < 0) errs.push(`${c.code} ${nm} shirt not in fam ${k.fam}`);
      if (LIGHT.indexOf(k.chip) < 0) errs.push(`${c.code} ${nm} chip not light`);
    }
    if (c.kit.fam === c.alt.fam || c.kit.chip === c.alt.chip) errs.push(`${c.code} alt too close to kit`);
  }
  check('kit-rules', errs.length === 0, `64 kits: shirt in its family, no banned shirt colour, light chip, alt differs in fam and chip` +
    (errs.length ? ' :: ' + errs.join('; ') : ''));
}
{
  const errs = [];
  let n = 0;
  for (let h = 0; h < 32; h++) for (let a = 0; a < 32; a++) {
    n++;
    const k = teamKits(h, a), H = TEAM_CLUBS[h], A = TEAM_CLUBS[a];
    const fams = new Set([k.home.fam, k.away.fam, k.homeGk.fam, k.awayGk.fam]);
    if (fams.size !== 4) errs.push(`${h}-${a} fams`);
    if (k.home.fam === k.away.fam) errs.push(`${h}-${a} outfield fams`);
    if (k.home.chip === k.away.chip) errs.push(`${h}-${a} chips`);
    if (k.home !== H.kit) errs.push(`${h}-${a} home kit`);
    const wantAlt = A.kit.fam === H.kit.fam || A.kit.chip === H.kit.chip;
    if (k.away !== (wantAlt ? A.alt : A.kit)) errs.push(`${h}-${a} away kit`);
    const g0 = GK_KITS.find(g => g.fam !== k.home.fam && g.fam !== k.away.fam);
    const g1 = GK_KITS.find(g => g.fam !== k.home.fam && g.fam !== k.away.fam && g.fam !== g0.fam);
    if (k.homeGk !== g0 || k.awayGk !== g1) errs.push(`${h}-${a} keepers`);
  }
  check('kit-pairs', errs.length === 0 && n === 1024, `${n} ordered pairs of all 32 (club v club, club v country, country v country) incl. mirror: outfield fams differ, chips differ, 4 distinct fams, ` +
    `alt exactly on a fam or chip clash, keepers as fixtureKits${errs.length ? ' :: ' + errs.slice(0, 8).join('; ') : ''}`);
}

// Rosters.
{
  const errs = [];
  const PKEYS = ['first', 'name', 'pos', 'age', 'pac', 'sho', 'pas', 'def', 'gk', 'look'];
  const names = new Set();
  if (ROSTERS.length !== 32) errs.push('count');
  for (let id = 0; id < 16; id++) {
    const R = ROSTERS[id];
    if (R.length !== 8) { errs.push(`${id} size`); continue; }
    for (let i = 0; i < 8; i++) {
      const p = R[i], tag = `${id}.${i}`;
      if (!same(Object.keys(p), PKEYS)) { errs.push(`${tag} keys`); continue; }
      if (p.pos !== POS_ORDER[i]) errs.push(`${tag} pos`);
      if (!Number.isInteger(p.age) || p.age < 18 || p.age > 34) errs.push(`${tag} age`);
      for (const k of ['pac', 'sho', 'pas', 'def', 'gk']) if (!Number.isInteger(p[k]) || p[k] < 1 || p[k] > 99) errs.push(`${tag} ${k}`);
      if (!Number.isInteger(p.look) || p.look < 0 || p.look >= LOOKS.length) errs.push(`${tag} look`);
      if (FIRST_NAMES.indexOf(p.first) < 0) errs.push(`${tag} first`);
      if (!/^[A-Z]{1,9}$/.test(p.name) || !validSurname(p.name)) errs.push(`${tag} surname`);
      names.add(p.name);
      if (p.pos === 0 && p.gk < 50) errs.push(`${tag} keeper gk ${p.gk}`);
      if (p.pos !== 0 && (p.gk < 10 || p.gk > 25)) errs.push(`${tag} outfield gk ${p.gk}`);
    }
  }
  if (names.size !== 128) errs.push(`${names.size} unique surnames`);
  check('rosters', errs.length === 0, `16 x 8 [GK DF DF FW FW | GK DF FW], ints, ages 18-34, keepers gk >= 50, outfield gk 10-25, ` +
    `career first names, 128 unique surnames${errs.length ? ' :: ' + errs.slice(0, 8).join('; ') : ''}`);
}
{
  // the countries' squads: the clubs' format and rules, names from each country's own lists
  // (tools/gen_nations.mjs NAMES), every surname once in the whole game, looks mixed in every squad
  const errs = [];
  const PKEYS = ['first', 'name', 'pos', 'age', 'pac', 'sho', 'pas', 'def', 'gk', 'look'];
  const all = new Set();
  for (let id = 0; id < 16; id++) for (const p of ROSTERS[id]) all.add(p.name);
  if (NATION_ROSTERS.length !== 16) errs.push('count');
  for (let n = 0; n < 16; n++) {
    const id = 16 + n, R = ROSTERS[id], code = TEAM_CLUBS[id].code, L = NAMES[code];
    if (R !== NATION_ROSTERS[n]) errs.push(`${id} not NATION_ROSTERS[${n}]`);
    if (!L || L[0].length !== 12 || L[1].length !== 8) { errs.push(`${code} name lists`); continue; }
    if (R.length !== 8) { errs.push(`${id} size`); continue; }
    const firsts = new Set(), skins = new Set(), hair = new Set();
    for (let i = 0; i < 8; i++) {
      const p = R[i], tag = `${code}.${i}`;
      if (!same(Object.keys(p), PKEYS)) { errs.push(`${tag} keys`); continue; }
      if (p.pos !== POS_ORDER[i]) errs.push(`${tag} pos`);
      if (!Number.isInteger(p.age) || p.age < 18 || p.age > 34) errs.push(`${tag} age`);
      for (const k of ['pac', 'sho', 'pas', 'def', 'gk']) if (!Number.isInteger(p[k]) || p[k] < 1 || p[k] > 99) errs.push(`${tag} ${k}`);
      if (!Number.isInteger(p.look) || p.look < 0 || p.look >= LOOKS.length) { errs.push(`${tag} look`); continue; }
      if (L[0].indexOf(p.first) < 0 || !/^[A-Z]{2,9}$/.test(p.first)) errs.push(`${tag} first ${p.first}`);
      if (L[1].indexOf(p.name) < 0 || !/^[A-Z]{1,9}$/.test(p.name) || !validSurname(p.name)) errs.push(`${tag} surname ${p.name}`);
      if (all.has(p.name)) errs.push(`${tag} surname ${p.name} used twice`);
      all.add(p.name); firsts.add(p.first);
      skins.add(LOOKS[p.look].skin); hair.add(LOOKS[p.look].hair);
      if (p.pos === 0 && p.gk < 50) errs.push(`${tag} keeper gk ${p.gk}`);
      if (p.pos !== 0 && (p.gk < 10 || p.gk > 25)) errs.push(`${tag} outfield gk ${p.gk}`);
    }
    if (firsts.size !== 8) errs.push(`${code} first names repeat`);
    if (skins.size < 2 || hair.size < 3) errs.push(`${code} looks: ${skins.size} skin tones, ${hair.size} hair colours`);
  }
  if (all.size !== 256) errs.push(`${all.size} unique surnames in the game`);
  const banned = /FIFA|WORLD|CUP/;
  for (const c of Object.keys(NAMES)) for (const l of NAMES[c]) for (const x of l) if (banned.test(x)) errs.push(`${c} ${x}`);
  check('country-rosters', errs.length === 0, `16 countries x 8 [GK DF DF FW FW | GK DF FW] as the clubs' rules; first names and surnames from the ` +
    `country's own lists (8 different first names), 256 different surnames in the game, every squad with 2+ skin tones and 3+ hair colours` +
    (errs.length ? ' :: ' + errs.slice(0, 8).join('; ') : ''));
}
{
  const errs = [];
  for (const s of EXTRA_SURNAMES) if (!/^[A-Z]{1,9}$/.test(s)) errs.push(s);
  const all = SURNAMES.concat(EXTRA_SURNAMES);
  check('extra-surnames', errs.length === 0 && new Set(all).size === all.length,
    `${EXTRA_SURNAMES.length} extra surnames, A-Z <= 9, none repeats a career surname${errs.length ? ' :: ' + errs.join(' ') : ''}`);
}
{
  const errs = [];
  for (let id = 0; id < 32; id++) {
    const R = ROSTERS[id];
    const lu = bestFive({ proId: -1, players: R, clubs: [{ squad: [0, 1, 2, 3, 4, 5, 6, 7] }] }, 0);
    if (!same(lu, [0, 1, 2, 3, 4])) errs.push(`${id} best five ${lu}`);
    for (let b = 5; b < 8; b++) for (let i = 0; i < 5; i++) {
      if (R[i].pos === R[b].pos && overall(R[b]) >= overall(R[i])) errs.push(`${id} bench ${b} >= starter ${i}`);
    }
  }
  check('default-five', errs.length === 0, `every team's (32) default five is exactly the career best-five pick; bench weaker than the starters of its position` +
    (errs.length ? ' :: ' + errs.slice(0, 6).join('; ') : ''));
}
const E0 = T.defaultEdits();
const STR = TEAM_CLUBS.map(c => T.strength(E0, c.id));
{
  const errs = [];
  for (const c of TEAM_CLUBS) {
    const s = STR[c.id];
    if (c.stars === 5 && s < 74) errs.push(`${c.code} 5 star ${s}`);
    if (c.stars === 1 && s > 62) errs.push(`${c.code} 1 star ${s}`);
    if (s < 58 || s > 79) errs.push(`${c.code} ${s} outside the clubs' range`);
    if (c.id % 8 > 0 || c.id === 24) {
      const p = TEAM_CLUBS[c.id - 1];
      if (s > STR[p.id]) errs.push(`${c.code} ${s} > ${p.code} ${STR[p.id]}`);
      if (c.stars < p.stars && s >= STR[p.id]) errs.push(`${c.code} not below ${p.code}`);
    }
  }
  check('strength-stars', errs.length === 0, `strengths ${TEAM_CLUBS.map(c => `${c.code}${c.stars}*${STR[c.id]}`).join(' ')}: ` +
    `5 star >= 74, 1 star <= 62, all 58..79, non-increasing by id within a league (strictly at each star step)${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  let okv = false, msg = '';
  try {
    const out = execFileSync(process.execPath, [resolve(ROOT, 'tools/gen_teams.mjs')], { encoding: 'utf8' }).trim();
    const src = readFileSync(resolve(ROOT, 'src/teams/data.js'), 'utf8');
    okv = src.indexOf(out) >= 0;
    msg = okv ? 'ROSTERS in data.js is exactly the generator output' : 'data.js ROSTERS differ from gen_teams.mjs output';
  } catch (err) { msg = `generator failed: ${err.message}`; }
  check('generator', okv, msg);
}
{
  let okv = false, msg = '';
  try {
    const out = execFileSync(process.execPath, [resolve(ROOT, 'tools/gen_nations.mjs')], { encoding: 'utf8' }).trim();
    const src = readFileSync(resolve(ROOT, 'src/teams/nations.js'), 'utf8');
    okv = src.indexOf(out) >= 0;
    msg = okv ? 'NATION_ROSTERS in nations.js is exactly the gen_nations.mjs output' : 'nations.js NATION_ROSTERS differ from gen_nations.mjs output';
  } catch (err) { msg = `generator failed: ${err.message}`; }
  check('generator-nations', okv, msg);
}

// ---- edits: defaults, encode/decode, storage --------------------------------------------------
{
  const e = T.defaultEdits();
  const errs = [];
  if (!same(Object.keys(e), ['v', 'clubs']) || e.v !== 1 || e.clubs.length !== 16) errs.push('shape');
  for (let id = 0; id < 16; id++) {
    const c = e.clubs[id];
    if (!same(Object.keys(c), ['name', 'code', 'names', 'lineup', 'tactic'])) errs.push(`${id} keys`);
    if (c.name !== TEAM_CLUBS[id].name || c.code !== TEAM_CLUBS[id].code || !same(c.lineup, [0, 1, 2, 3, 4]) || c.tactic !== 1 ||
      !same(c.names, ROSTERS[id].map(p => p.name))) errs.push(`${id} values`);
  }
  const back = T.decodeEdits(T.encodeEdits(e));
  if (!back || !same(back, e)) errs.push('round trip');
  if (T.defaultEdits() === e || T.defaultEdits().clubs[0] === e.clubs[0]) errs.push('not fresh');
  check('defaults', errs.length === 0, `defaultEdits shape, values and encode/decode round trip${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
function memStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, m };
}
const throwing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); } };
{
  const errs = [];
  const s = memStorage();
  if (!same(T.loadEdits(s), T.defaultEdits())) errs.push('empty -> default');
  const e = T.defaultEdits();
  T.renameClub(e, 3, 'NEW NAME'); T.setTactic(e, 9, 2); T.swap(e, 12, 1, 6);
  if (T.storeEdits(s, e) !== true) errs.push('store');
  if (s.m.get(T.TEAMS_KEY) !== T.encodeEdits(e)) errs.push('key');
  if (!same(T.loadEdits(s), e)) errs.push('load');
  s.setItem(T.TEAMS_KEY, '{"v":1,"clubs":[]}');
  if (!same(T.loadEdits(s), T.defaultEdits())) errs.push('corrupt -> default');
  s.setItem(T.TEAMS_KEY, 'not json');
  if (!same(T.loadEdits(s), T.defaultEdits())) errs.push('garbage -> default');
  let threw = false, l = null, st = null;
  try { l = T.loadEdits(throwing); st = T.storeEdits(throwing, e); } catch (err) { threw = true; }
  if (threw || !same(l, T.defaultEdits()) || st !== false) errs.push('throwing storage');
  if (!same(T.loadEdits(null), T.defaultEdits()) || T.storeEdits(null, e) !== false) errs.push('no storage');
  check('storage', errs.length === 0, `loadEdits / storeEdits: missing, corrupt, throwing and absent storage handled${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}

// ---- actions ----------------------------------------------------------------------------------
const UPPER = /^[^a-z]{1,30}$/;
function act(name, fn, e, wantOk, errs) {
  const before = T.encodeEdits(e);
  let r;
  try { r = fn(e); } catch (err) { errs.push(`${name} threw ${err.message}`); return null; }
  if (!r || typeof r.ok !== 'boolean' || typeof r.why !== 'string') { errs.push(`${name} result`); return r; }
  if (r.ok !== wantOk) errs.push(`${name} ok=${r.ok} (${r.why})`);
  if (r.ok && r.why !== '') errs.push(`${name} why on ok`);
  if (!r.ok) {
    if (!UPPER.test(r.why)) errs.push(`${name} why "${r.why}"`);
    if (T.encodeEdits(e) !== before) errs.push(`${name} changed state when refused`);
    if (!T.decodeEdits(T.encodeEdits(e))) errs.push(`${name} state invalid`);
  } else if (!T.decodeEdits(T.encodeEdits(e))) errs.push(`${name} produced an invalid state`);
  return r;
}
const BAD_IDS = [-1, 32, 1.5, '3', null, undefined, NaN];
{
  const errs = [], e = T.defaultEdits();
  act('swap starters', x => T.swap(x, 2, 1, 3), e, true, errs);
  if (!same(e.clubs[2].lineup, [0, 3, 2, 1, 4])) errs.push('starters not swapped');
  act('swap starter<-bench', x => T.swap(x, 2, 2, 6), e, true, errs);
  if (!same(e.clubs[2].lineup, [0, 3, 6, 1, 4])) errs.push('bench in');
  act('swap bench->starter', x => T.swap(x, 2, 7, 4), e, true, errs);
  if (!same(e.clubs[2].lineup, [0, 3, 6, 1, 7])) errs.push('bench in (reversed args)');
  act('swap outfielder in goal', x => T.swap(x, 2, 0, 2), e, true, errs);
  if (!same(e.clubs[2].lineup, [2, 3, 6, 1, 7])) errs.push('outfielder in goal');
  act('swap bench-bench', x => T.swap(x, 2, 0, 5), e, false, errs);
  act('swap same', x => T.swap(x, 2, 3, 3), e, false, errs);
  for (const b of [-1, 8, 2.5, '1', null]) act(`swap idx ${b}`, x => T.swap(x, 2, 1, b), e, false, errs);
  for (const id of BAD_IDS) act(`swap club ${id}`, x => T.swap(x, id, 1, 2), e, false, errs);
  check('swap', errs.length === 0, `swap: starters, bench in (both argument orders), outfielder in goal; bench-bench, same, bad index, bad club refused` +
    (errs.length ? ' :: ' + errs.join('; ') : ''));
}
{
  const errs = [], e = T.defaultEdits();
  T.swap(e, 5, 0, 5); T.swap(e, 5, 1, 7); T.swap(e, 5, 3, 4);
  act('pickBest', x => T.pickBest(x, 5), e, true, errs);
  if (!same(e.clubs[5].lineup, [0, 1, 2, 3, 4])) errs.push(`pickBest gave ${e.clubs[5].lineup}`);
  // a squad where the best five is not the default: rename does not matter, use a hand-made lineup check
  for (let id = 0; id < 16; id++) {
    const x = T.defaultEdits();
    x.clubs[id].lineup = [7, 6, 5, 2, 1];
    T.pickBest(x, id);
    const want = bestFive({ proId: -1, players: ROSTERS[id], clubs: [{ squad: [0, 1, 2, 3, 4, 5, 6, 7] }] }, 0);
    if (!same(x.clubs[id].lineup, want)) errs.push(`${id} not career greedy`);
  }
  for (const id of BAD_IDS) act(`pickBest club ${id}`, x => T.pickBest(x, id), e, false, errs);
  check('pickBest', errs.length === 0, `pickBest = career best-five greedy for all 16; bad club refused${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  const errs = [], e = T.defaultEdits();
  for (const t of [0, 2, 1]) {
    act(`tactic ${t}`, x => T.setTactic(x, 4, t), e, true, errs);
    if (e.clubs[4].tactic !== t) errs.push(`tactic ${t} not set`);
  }
  for (const t of [-1, 3, 1.5, '1', null]) act(`tactic ${t}`, x => T.setTactic(x, 4, t), e, false, errs);
  for (const id of BAD_IDS) act(`tactic club ${id}`, x => T.setTactic(x, id, 0), e, false, errs);
  check('setTactic', errs.length === 0, `setTactic 0..2; -1, 3, 1.5, '1', null and bad clubs refused${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  const errs = [], e = T.defaultEdits();
  const good = ['A', '7', 'NEW TOWN FC', 'ST. MARY&CO', 'A-B 9', 'ABCDEFGHIJKLMNOP', 'AFC 1899'];
  const bad = ['', ' A', 'A ', 'A  B', 'ABCDEFGHIJKLMNOPQ', 'new town', 'A_B', '-AB', 'AB.', 'ÄB', 'A\tB', 'A\'B', 5, null];
  for (const n of good) {
    act(`rename "${n}"`, x => T.renameClub(x, 11, n), e, true, errs);
    if (e.clubs[11].name !== n) errs.push(`"${n}" not set`);
  }
  for (const n of bad) act(`rename "${n}"`, x => T.renameClub(x, 11, n), e, false, errs);
  for (const id of BAD_IDS) act(`rename club ${id}`, x => T.renameClub(x, id, 'OK'), e, false, errs);
  check('renameClub', errs.length === 0, `renameClub: ${good.length} valid names set, ${bad.length} invalid ones and bad clubs refused` +
    (errs.length ? ' :: ' + errs.join('; ') : ''));
}
{
  const errs = [], e = T.defaultEdits();
  act('code new', x => T.setCode(x, 6, 'ZZZ'), e, true, errs);
  if (e.clubs[6].code !== 'ZZZ') errs.push('not set');
  act('code own', x => T.setCode(x, 6, 'ZZZ'), e, true, errs);
  act('code taken', x => T.setCode(x, 6, 'BRK'), e, false, errs);
  act('code freed', x => T.setCode(x, 7, 'OAK'), e, true, errs);
  for (const c of ['ab', 'ABCD', 'AB', 'A1B', 'A B', '', 123, null]) act(`code "${c}"`, x => T.setCode(x, 6, c), e, false, errs);
  for (const id of BAD_IDS) act(`code club ${id}`, x => T.setCode(x, id, 'QQQ'), e, false, errs);
  check('setCode', errs.length === 0, `setCode: new, own and freed codes ok; taken, malformed and bad clubs refused${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  const errs = [], e = T.defaultEdits();
  for (const n of ['SMITH', "O'NEIL", 'ASH-LEE', 'VAN DYK', 'A', 'ABCDEFGHI']) {
    act(`surname ${n}`, x => T.renamePlayer(x, 13, 6, n), e, true, errs);
    if (e.clubs[13].names[6] !== n) errs.push(`${n} not set`);
  }
  for (const n of ['', 'ABCDEFGHIJ', 'smith', 'A  B', '-AB', 'AB-', 'A1', 7, null]) {
    act(`surname ${n}`, x => T.renamePlayer(x, 13, 6, n), e, false, errs);
  }
  for (const i of [-1, 8, 1.5, '0', null]) act(`surname idx ${i}`, x => T.renamePlayer(x, 13, i, 'OK'), e, false, errs);
  for (const id of BAD_IDS) act(`surname club ${id}`, x => T.renamePlayer(x, id, 0, 'OK'), e, false, errs);
  const fresh = T.defaultEdits();
  if (!same(fresh.clubs[13].names, ROSTERS[13].map(p => p.name))) errs.push('defaults touched');
  check('renamePlayer', errs.length === 0, `renamePlayer follows career validSurname; bad index / club refused${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  const errs = [], e = T.defaultEdits();
  T.renameClub(e, 9, 'X'); T.setCode(e, 9, 'XXX'); T.renamePlayer(e, 9, 2, 'Q'); T.swap(e, 9, 1, 6); T.setTactic(e, 9, 0);
  act('reset', x => T.resetClub(x, 9), e, true, errs);
  if (!same(e, T.defaultEdits())) errs.push('not back to defaults');
  T.setCode(e, 0, 'AAA'); T.setCode(e, 1, 'BRK');
  act('reset code taken', x => T.resetClub(x, 0), e, false, errs);
  T.setCode(e, 1, 'CAS');
  act('reset after freeing', x => T.resetClub(x, 0), e, true, errs);
  for (const id of BAD_IDS) act(`reset club ${id}`, x => T.resetClub(x, id), e, false, errs);
  check('resetClub', errs.length === 0, `resetClub restores defaults; refused while its default code is held by another club${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  const errs = [], e = T.defaultEdits();
  T.renamePlayer(e, 10, 3, 'ZED');
  const c = T.club(e, 10);
  const KEYS = ['id', 'name', 'code', 'stars', 'league', 'kit', 'alt', 'players', 'lineup', 'tactic'];
  if (!same(Object.keys(c), KEYS)) errs.push('keys');
  if (c.players.length !== 8 || c.players[3].name !== 'ZED' || c.players[3].first !== ROSTERS[10][3].first) errs.push('players');
  if (c.stars !== TEAM_CLUBS[10].stars || c.league !== 1 || !same(c.kit, TEAM_CLUBS[10].kit)) errs.push('data');
  c.players[0].pac = 1; c.lineup[0] = 7; c.kit.shirt = 0; c.alt.chip = 0;
  if (ROSTERS[10][0].pac === 1 || e.clubs[10].lineup[0] === 7 || TEAM_CLUBS[10].kit.shirt === 0 || TEAM_CLUBS[10].alt.chip === 0) errs.push('not fresh copies');
  if (ROSTERS[10][3].name === 'ZED') errs.push('roster mutated');
  for (const id of BAD_IDS) if (T.club(e, id) !== null) errs.push(`club(${id})`);
  T.swap(e, 0, 1, 6);
  const want = Math.round([0, 6, 2, 3, 4].reduce((s, i, k) => s + slotOverall(ROSTERS[0][i], k), 0) / 5);
  if (T.strength(e, 0) !== want) errs.push('strength');
  check('club-read', errs.length === 0, `club() resolved with edited surnames as fresh copies, null for bad ids; strength follows the line-up` +
    (errs.length ? ' :: ' + errs.join('; ') : ''));
}

{
  // the countries: every action refused (NO_EDIT) without touching the edits, reads give their
  // defaults whatever the edits say, the edits stay the 16 clubs byte for byte, codes stay apart
  const errs = [], e = T.defaultEdits();
  T.renameClub(e, 2, 'MY CLUB'); T.swap(e, 2, 1, 6);
  const before = T.encodeEdits(e);
  for (let id = 16; id < 32; id++) {
    const acts = [['swap', x => T.swap(x, id, 1, 6)], ['pickBest', x => T.pickBest(x, id)], ['setTactic', x => T.setTactic(x, id, 2)],
      ['renameClub', x => T.renameClub(x, id, 'NEW')], ['setCode', x => T.setCode(x, id, 'QQQ')],
      ['renamePlayer', x => T.renamePlayer(x, id, 0, 'NEW')], ['resetClub', x => T.resetClub(x, id)]];
    for (const [nm, fn] of acts) {
      const r = act(`${nm} ${id}`, fn, e, false, errs);
      if (r && r.why !== T.NO_EDIT) errs.push(`${nm} ${id} why "${r.why}"`);
    }
    if (T.canEdit(id)) errs.push(`canEdit ${id}`);
    const c = T.club(e, id), d = TEAM_CLUBS[id];
    if (!c || c.name !== d.name || c.code !== d.code || c.league !== 2 || !same(c.lineup, [0, 1, 2, 3, 4]) || c.tactic !== 1 ||
      !same(c.players.map(p => p.name), ROSTERS[id].map(p => p.name))) errs.push(`club ${id}`);
    const ce = T.clubEdit(e, id);
    if (!ce || !Object.isFrozen(ce) || !Object.isFrozen(ce.lineup) || ce.name !== d.name) errs.push(`clubEdit ${id}`);
    const want = Math.round(ROSTERS[id].slice(0, 5).reduce((a, p, k) => a + slotOverall(p, k), 0) / 5);
    if (T.strength(e, id) !== want) errs.push(`strength ${id}`);
    // a club cannot take a country's code
    const r = act(`setCode club -> ${d.code}`, x => T.setCode(x, 3, d.code), e, false, errs);
    if (r && r.why !== 'A COUNTRY HAS THAT CODE') errs.push(`club takes ${d.code}: ${r && r.why}`);
  }
  for (let id = 0; id < 16; id++) if (!T.canEdit(id) || T.clubEdit(e, id) !== e.clubs[id]) errs.push(`club ${id} editable`);
  if (T.clubEdit(e, 32) !== null || T.clubEdit(e, -1) !== null || T.canEdit(32) || T.canEdit('3')) errs.push('bad ids');
  if (T.encodeEdits(e) !== before) errs.push('edits changed');
  const d = T.encodeEdits(T.defaultEdits());
  if (JSON.parse(d).clubs.length !== 16 || TEAM_CLUBS.slice(16).some(c => d.indexOf('"' + c.code + '"') >= 0 || d.indexOf('"' + c.name + '"') >= 0)) errs.push('countries in the save');
  check('countries-fixed', errs.length === 0, `16 countries x 7 actions refused with "${T.NO_EDIT}", the edits untouched; club() / clubEdit() / strength() ` +
    `give the defaults (frozen); no club may take a country's code; the saved edits hold the 16 clubs only` + (errs.length ? ' :: ' + errs.slice(0, 8).join('; ') : ''));
}

// ---- decode fuzz ----------------------------------------------------------------------------------
// An independent validator (written from the spec, not from teams.js).
function validState(e) {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  if (!same(Object.keys(e).sort(), ['clubs', 'v']) || e.v !== 1 || !Array.isArray(e.clubs) || e.clubs.length !== 16) return false;
  const codes = new Set();
  for (const c of e.clubs) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return false;
    if (!same(Object.keys(c).sort(), ['code', 'lineup', 'name', 'names', 'tactic'])) return false;
    const n = c.name;
    if (typeof n !== 'string' || n.length < 1 || n.length > 16) return false;
    for (let i = 0; i < n.length; i++) if ('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 -&.'.indexOf(n[i]) < 0) return false;
    if (!/[A-Z0-9]/.test(n[0]) || !/[A-Z0-9]/.test(n[n.length - 1]) || n.includes('  ')) return false;
    if (typeof c.code !== 'string' || !/^[A-Z]{3}$/.test(c.code) || codes.has(c.code)) return false;
    codes.add(c.code);
    if (!Array.isArray(c.names) || c.names.length !== 8 || !c.names.every(validSurname)) return false;
    if (!Array.isArray(c.lineup) || c.lineup.length !== 5 || new Set(c.lineup).size !== 5) return false;
    if (!c.lineup.every(x => Number.isInteger(x) && x >= 0 && x <= 7)) return false;
    if (![0, 1, 2].includes(c.tactic)) return false;
  }
  return true;
}
{
  const rng = new Rng(4242);
  const ri = n => Math.floor(rng.next() * n);
  const base = T.defaultEdits();
  T.renameClub(base, 1, 'AB&C 2'); T.swap(base, 4, 2, 7); T.setTactic(base, 15, 2); T.renamePlayer(base, 8, 0, "O'DEA");
  const text = T.encodeEdits(base);
  const BADV = [-1, 8, 3, 1.5, '1', null, true, [], {}, '', 'a', 'AB', 'ABCD', 'BRK', '  ', 'A  B', 'ABCDEFGHIJKLMNOPQ', NaN, 1e9];
  let threw = 0, wrong = 0, accepted = 0, rejected = 0;
  const N_STRUCT = 3000, N_TEXT = 3000;
  for (let k = 0; k < N_STRUCT; k++) {
    const e = JSON.parse(text);
    const c = e.clubs[ri(16)];
    const op = ri(9);
    if (op === 0) c[['name', 'code', 'names', 'lineup', 'tactic'][ri(5)]] = BADV[ri(BADV.length)];
    else if (op === 1) c.names[ri(8)] = BADV[ri(BADV.length)];
    else if (op === 2) c.lineup[ri(5)] = BADV[ri(BADV.length)];
    else if (op === 3) c.lineup[ri(5)] = c.lineup[(ri(4) + 1 + ri(1)) % 5];
    else if (op === 4) delete c[['name', 'code', 'names', 'lineup', 'tactic'][ri(5)]];
    else if (op === 5) c.extra = 1;
    else if (op === 6) { if (ri(2)) e.v = BADV[ri(BADV.length)]; else e.clubs.splice(ri(16), 1); }
    else if (op === 7) c.code = e.clubs[(e.clubs.indexOf(c) + 1 + ri(15)) % 16].code;
    else { if (ri(2)) c.names.push('EXTRA'); else c.lineup.pop(); }
    let r;
    try { r = T.decodeEdits(JSON.stringify(e)); } catch (err) { threw++; continue; }
    const v = validState(e);
    if (r) accepted++; else rejected++;
    if ((r !== null) !== v) wrong++;
  }
  for (let k = 0; k < N_TEXT; k++) {
    const a = text.split('');
    const n = 1 + ri(3);
    for (let j = 0; j < n; j++) {
      const p = ri(a.length), op = ri(3);
      const ch = String.fromCharCode(32 + ri(95));
      if (op === 0) a[p] = ch; else if (op === 1) a.splice(p, 1); else a.splice(p, 0, ch);
    }
    const s = a.join('');
    let r;
    try { r = T.decodeEdits(s); } catch (err) { threw++; continue; }
    let parsed = null, parses = true;
    try { parsed = JSON.parse(s); } catch (err) { parses = false; }
    if (r) accepted++; else rejected++;
    if ((r !== null) !== (parses && validState(parsed))) wrong++;
  }
  for (const x of [undefined, null, 5, '', '[]', '{}', 'null', '"x"', 'x'.repeat(200000)]) {
    try { if (T.decodeEdits(x) !== null) wrong++; } catch (err) { threw++; }
  }
  check('decode-fuzz', threw === 0 && wrong === 0 && rejected > 0, `${N_STRUCT} structural + ${N_TEXT} text mutations: ` +
    `${accepted} accepted, ${rejected} rejected, ${wrong} disagree with an independent validator, ${threw} threw`);
}

// ---- match setup ----------------------------------------------------------------------------------
const MATCH_GUARD = 40000;
function runToEnd(m, pads) {
  for (let g = 0; g < MATCH_GUARD && m.state !== ST.FULLTIME; g++) {
    if (m.state === ST.HALFTIME) m.skip = true;
    if (pads) for (const p of pads) drive(p);
    stepMatch(m);
  }
  return m;
}
function makePad(seed) { return { s: seed >>> 0 || 1, hold: 0, slot: makeInputSlot() }; }
function rnd(pad) { pad.s = (Math.imul(pad.s, 1103515245) + 12345) >>> 0; return (pad.s >>> 8) / 16777216; }
function drive(pad) {
  const s = pad.slot;
  s.passPressed = false; s.shootPressed = false; s.sprintPressed = false;
  if (pad.hold-- > 0) return;
  pad.hold = 4 + Math.floor(rnd(pad) * 22);
  const a = rnd(pad) * Math.PI * 2, still = rnd(pad) < 0.15;
  s.mx = still ? 0 : Math.cos(a); s.my = still ? 0 : Math.sin(a);
  const b = rnd(pad);
  s.pass = b < 0.2; s.passPressed = s.pass;
  s.shoot = b >= 0.2 && b < 0.35; s.shootPressed = s.shoot;
  s.sprint = rnd(pad) < 0.3; s.sprintPressed = s.sprint && rnd(pad) < 0.3;
}

{
  const errs = [], e = T.defaultEdits();
  const SPEC_KEYS = ['seed', 'home', 'away', 'humans', 'difficulty', 'kits', 'players', 'profiles', 'info', 'names', 'strengths', 'tactics', 'tacSets', 'bench', 'benchKits'];
  const KITSPEC_KEYS = Object.keys(kitSpec(GK_KITS[0], LOOKS[0], true));
  T.setTactic(e, 3, 2);
  const sp = T.matchSpec(e, 3, 12, [true, false], 3, 777);
  if (!sp) errs.push('null spec');
  else {
    if (!same(Object.keys(sp), SPEC_KEYS)) errs.push('keys');
    if (sp.seed !== 777 || sp.home !== 3 || sp.away !== 12 || !same(sp.humans, [true, false]) || sp.difficulty !== 3) errs.push('echo');
    const k = teamKits(3, 12);
    if (sp.kits.length !== 10 || sp.kits.some(x => !same(Object.keys(x), KITSPEC_KEYS))) errs.push('kits shape');
    for (let t = 0; t < 2; t++) for (let i = 0; i < 5; i++) {
      const id = t ? 12 : 3, p = ROSTERS[id][i];
      const want = kitSpec(i === 0 ? (t ? k.awayGk : k.homeGk) : (t ? k.away : k.home), LOOKS[p.look], i === 0);
      if (!same(sp.kits[t * 5 + i], want)) errs.push(`kit ${t}.${i}`);
      if (sp.names[t * 5 + i] !== `${p.first[0]}. ${p.name}`) errs.push(`name ${t}.${i}`);
    }
    if (sp.players.length !== 2 || sp.players.some(r => r.length !== 5)) errs.push('players shape');
    for (let t = 0; t < 2; t++) {
      const id = t ? 12 : 3, ps = ROSTERS[id].slice(0, 5).map(p => Object.assign({ fit: 100 }, p));
      const su = teamSetup(ps, t ? 1 : 2);
      for (let i = 0; i < 5; i++) {
        const m = su.mods[i];
        // the CPU side's tackling is scaled by its level
        if (!same(sp.players[t][i], { spd: m.spd, aim: m.aim, pow: m.pow, pas: m.pas, tak: t ? m.tak * T.LEVELS[3].tak : m.tak, sheet: t * 5 + i })) errs.push(`mods ${t}.${i}`);
      }
      const wantP = t ? T.levelProfile(su.profile, 3) : T.mateProfile(su.profile, 3);
      if (!same(sp.profiles[t], wantP)) errs.push(`profile ${t}`);
      if (!same(Object.keys(sp.profiles[t]), PROFILE_KEYS)) errs.push(`profile keys ${t}`);
      // substitutions (6.6b): the three of the squad who do not start, in squad order, each with
      // his mods for the slot he would come on in (the CPU's tak x its level's), his sheet 10 + t*3 + j
      const lu = e.clubs[id].lineup, sq = ROSTERS[id], out = [];
      for (let i = 0; i < sq.length; i++) if (!lu.includes(i)) out.push(i);
      const bn = sp.bench[t];
      if (!Array.isArray(bn) || bn.length !== 3 || out.length !== 3) errs.push(`bench shape ${t}`);
      else for (let j = 0; j < 3; j++) {
        const p = Object.assign({ fit: 100 }, sq[out[j]]), kp = p.pos === 0, md = slotMods(p, kp);
        const w = { spd: md.spd, aim: md.aim, pow: md.pow, pas: md.pas, tak: t ? md.tak * T.LEVELS[3].tak : md.tak, sheet: 10 + t * 3 + j, pos: p.pos, name: `${p.first[0]}. ${p.name}` };
        if (!same(bn[j], w)) errs.push(`bench ${t}.${j}`);
        if (!same(sp.benchKits[t * 3 + j], kitSpec(kp ? (t ? k.awayGk : k.homeGk) : (t ? k.away : k.home), LOOKS[p.look], kp))) errs.push(`bench kit ${t}.${j}`);
      }
      // in-match tactics (6.6a): the side's profile at each tactic, built as `profiles` is; the
      // club's own tactic's equals the profile played, field for field
      const ts = sp.tacSets[t];
      if (!Array.isArray(ts) || ts.length !== 3) { errs.push(`tacSets shape ${t}`); continue; }
      for (let q = 0; q < 3; q++) {
        const w = q === (t ? 1 : 2) ? wantP : t ? T.levelProfile(teamSetup(ps, q).profile, 3) : T.mateProfile(teamSetup(ps, q).profile, 3);
        if (!same(ts[q], w) || !same(Object.keys(ts[q]), PROFILE_KEYS)) errs.push(`tacSets ${t}.${q}`);
      }
      if (ts[0] === ts[1] || ts[1] === ts[2] || ts.includes(sp.profiles[t])) errs.push(`tacSets shared objects ${t}`);
    }
    if (!same(sp.info, [{ name: 'HOL', chip: k.home.chip }, { name: TEAM_CLUBS[12].code, chip: k.away.chip }])) errs.push('info');
    if (!same(sp.strengths, [STR[3], STR[12]]) || !same(sp.tactics, [2, 1])) errs.push('strengths / tactics');
    const slot = makeInputSlot();
    const o = T.matchOpts(sp, slot, makeInputSlot());
    const O_KEYS = ['mode', 'difficulty', 'seed', 'profiles', 'players', 'info', 'names', 'ctrl0', 'ctrl1', 'mateDefend', 'autoSwitch'];
    if (!same(Object.keys(o), O_KEYS) || o.mode !== '1p' || o.difficulty !== 'hard' || o.seed !== 777 || o.ctrl0 !== slot || o.ctrl1 !== null ||
      !same(o.mateDefend, [true, false]) || !same(o.autoSwitch, [false, false])) errs.push('opts 1p');
    const oa = T.matchOpts(sp, slot, makeInputSlot(), true);
    if (!same(oa.autoSwitch, [true, false]) || !same(T.matchOpts(sp, null, null, true).autoSwitch, [false, false])) errs.push('opts autoSwitch');
    const sp2 = T.matchSpec(e, 3, 12, [true, true], 0, 5);
    const s0 = makeInputSlot(), s1 = makeInputSlot();
    const o2 = T.matchOpts(sp2, s0, s1, true);
    if (o2.mode !== '2p' || o2.difficulty !== 'easy' || o2.ctrl0 !== s0 || o2.ctrl1 !== s1 || !same(o2.mateDefend, [true, true]) || !same(o2.autoSwitch, [true, true])) errs.push('opts 2p');
    // 2 PLAYERS: both sides get the NORMAL row's mates, whatever the title's level
    const base3 = teamSetup(ROSTERS[3].slice(0, 5).map(p => Object.assign({ fit: 100 }, p)), 2).profile;
    if (!same(sp2.profiles, [T.mateProfile(base3, 2), T.mateProfile(teamSetup(ROSTERS[12].slice(0, 5).map(p => Object.assign({ fit: 100 }, p)), 1).profile, 2)])) errs.push('2p profiles');
    const engine = T.LEVELS.map((L, d) => T.matchOpts(T.matchSpec(e, 3, 12, [true, false], d, 5), null, null).difficulty).join();
    if (engine !== 'easy,easy,normal,hard,hard') errs.push(`engine difficulty ${engine}`);
  }
  const badArgs = [[-1, 0, [true, false], 1, 1], [0, 32, [true, false], 1, 1], [32, 16, [true, false], 1, 1], [0, 1, [true], 1, 1], [0, 1, [3, 0], 1, 1],
    [0, 1, [2, 1], 1, 1], [0, 1, [0, 2], 1, 1], [0, 1, [2, true], 1, 1], [0, 1, [1.5, 0], 1, 1], [0, 1, ['1', 0], 1, 1], [0, 1, [-1, 0], 1, 1],
    [0, 1, [true, false], 5, 1], [0, 1, [true, false], -1, 1], [0, 1, [true, false], 1.5, 1], [0, 1, [true, false], 1, 1.5], [0, 1, null, 1, 1]];
  for (const a of badArgs) if (T.matchSpec(e, ...a) !== null) errs.push(`bad args ${JSON.stringify(a)}`);
  // co-op: humans as counts ([2, 0]: both humans on the home side; [1, 0] = [true, false])
  {
    const c = T.matchSpec(e, 3, 12, [2, 0], 3, 777), one = T.matchSpec(e, 3, 12, [1, 0], 3, 777), b = T.matchSpec(e, 3, 12, [true, false], 3, 777);
    if (!c || !one || !b) errs.push('coop null');
    else {
      if (!same(c.humans, [2, 0])) errs.push('coop echo');
      // the human side's mates at the difficulty (not the 2P NORMAL row), the CPU at its level
      if (!same(c.profiles, b.profiles) || !same(c.players, b.players) || !same(one.profiles, b.profiles)) errs.push('coop profiles');
      const s0 = makeInputSlot(), s1 = makeInputSlot();
      const oc = T.matchOpts(c, s0, s1, true);
      if (oc.mode !== '1p' || oc.ctrl0 !== s0 || oc.ctrl0b !== s1 || oc.ctrl1 !== null || !same(oc.mateDefend, [true, false]) ||
        !same(oc.autoSwitch, [true, false]) || oc.difficulty !== 'hard') errs.push('coop opts');
      const m = createMatch(oc);
      if (m.teams[0].ctrl !== s0 || m.teams[0].ctrl2 !== s1 || m.teams[1].ctrl !== null || m.mode !== '1p') errs.push('coop match');
      if ('ctrl0b' in T.matchOpts(b, s0, s1, true)) errs.push('1p has ctrl0b');
    }
  }
  check('match-spec', errs.length === 0, `matchSpec shape, kits, names, mods (CPU tak x level), profiles (mateProfile / levelProfile), info, strengths, tactics, tacSets (each tactic's profile; the club's own equals the profile), bench + benchKits (the 3 not starting, mods for their slot, sheets 10-15); co-op [2, 0] (profiles as 1P, ctrl0 + ctrl0b on team 0); ` +
    `matchOpts 1p and 2p (engine difficulty per level, mateDefend for human sides, autoSwitch for sides with a slot); bad args -> null` +
    (errs.length ? ' :: ' + errs.join('; ') : ''));
}
{
  // the levels table: 5 rows, every value moving one way from ROOKIE to EXPERT
  const errs = [];
  const KEYS = ['name', 'engine', 'reaction', 'decide', 'aimErr', 'passErr', 'speed', 'keeper', 'aggression', 'slide', 'pressDist', 'tak', 'mate'];
  // +1: rises with the level, -1: falls (strictly); mate values may stay level but never rise
  const DIR = { reaction: -1, decide: -1, aimErr: -1, passErr: -1, speed: 1, keeper: 1, aggression: 1, slide: 1, pressDist: -1, tak: 1 };
  if (T.LEVELS.length !== 5) errs.push(`length ${T.LEVELS.length}`);
  if (T.LEVELS.map(L => L.name).join() !== 'ROOKIE,EASY,NORMAL,HARD,EXPERT') errs.push('names');
  if (T.LEVELS.map(L => L.engine).join() !== 'easy,easy,normal,hard,hard') errs.push('engine strings');
  if (T.DEFAULT_LEVEL !== 2) errs.push('DEFAULT_LEVEL');
  for (const L of T.LEVELS) {
    if (!same(Object.keys(L), KEYS)) errs.push(`keys ${L.name}`);
    for (const k of Object.keys(DIR)) if (!Number.isFinite(L[k])) errs.push(`${L.name}.${k}`);
    if (!L.mate || !same(Object.keys(L.mate), ['aggression', 'slide']) || !(L.mate.aggression >= 0 && L.mate.aggression <= 1) || !(L.mate.slide > 0)) errs.push(`mate ${L.name}`);
  }
  for (let d = 1; d < T.LEVELS.length; d++) {
    const a = T.LEVELS[d - 1], b = T.LEVELS[d];
    for (const k of Object.keys(DIR)) if (!((b[k] - a[k]) * DIR[k] > 0)) errs.push(`${k} ${a.name}->${b.name}`);
    if (b.mate.aggression > a.mate.aggression || b.mate.slide > a.mate.slide) errs.push(`mate ${a.name}->${b.name}`);
  }
  check('levels-table', errs.length === 0, `LEVELS: 5 rows ROOKIE..EXPERT, engine easy/easy/normal/hard/hard, DEFAULT_LEVEL 2, same keys, ` +
    `every value strictly monotonic (CPU ball-winning rises), mates' help never rises${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  // a cheap version of tools/difficulty_calibrate.mjs: the human side played by the AI (its
  // mateProfile, no slot) v the CPU at each level, the same seeds on every level
  const e = T.defaultEdits();
  const NL = 60, MIR = [3, 11], PRS = [[0, 7], [8, 15]], TOL = 0.25;
  const gd = [], tk = [];
  for (let d = 0; d < T.LEVELS.length; d++) {
    let g = 0, t = 0;
    for (let i = 0; i < NL; i++) {
      const k = i % 4, j = (i >> 2) & 1;
      const [h, a] = k < 2 ? [MIR[k], MIR[k]] : k === 2 ? PRS[j] : [PRS[j][1], PRS[j][0]];
      const m = runToEnd(createMatch(T.matchOpts(T.matchSpec(e, h, a, [true, false], d, 5000 + i * 7919), null, null)));
      g += m.score[0] - m.score[1];
      for (let q = 5; q < 10; q++) t += m.pstat[q * PSTAT_N + PSTAT.TACKLES];
    }
    gd.push(g / NL); tk.push(t / NL);
  }
  const errs = [];
  for (let d = 1; d < gd.length; d++) {
    if (gd[d] > gd[d - 1] + TOL) errs.push(`GD ${T.LEVELS[d].name} above ${T.LEVELS[d - 1].name}`);
    if (tk[d] < tk[d - 1]) errs.push(`CPU tackles ${T.LEVELS[d].name} below ${T.LEVELS[d - 1].name}`);
  }
  if (!(gd[0] - gd[4] >= 1.5)) errs.push(`ROOKIE - EXPERT GD ${(gd[0] - gd[4]).toFixed(2)} < 1.5`);
  check('levels-monotonic', errs.length === 0, `${NL} proxy sims per level: GD ${gd.map(v => v.toFixed(2)).join(' / ')} (non-increasing within ${TOL}, ` +
    `ROOKIE - EXPERT >= 1.5), CPU tackles ${tk.map(v => v.toFixed(1)).join(' / ')} (non-decreasing)${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  // mateProfile only on human sides of club matches; career is untouched
  const errs = [], e = T.defaultEdits();
  const base = id => { const c = T.club(e, id); return teamSetup(c.lineup.map(k => Object.assign({ fit: 100 }, c.players[k])), c.tactic).profile; };
  for (let d = 0; d < 5; d++) {
    const s1 = T.matchSpec(e, 5, 9, [true, false], d, 1);
    if (!same(s1.profiles[0], T.mateProfile(base(5), d)) || !same(s1.profiles[1], T.levelProfile(base(9), d))) errs.push(`1p home level ${d}`);
    // the game's humans are [true, false] (1 PLAYER) or [true, true] (2 PLAYERS, NORMAL's mates)
    const s2 = T.matchSpec(e, 5, 9, [true, true], d, 1);
    if (!same(s2.profiles, [T.mateProfile(base(5), 2), T.mateProfile(base(9), 2)])) errs.push(`2p level ${d}`);
    const s0 = T.matchSpec(e, 5, 9, [false, false], d, 1);
    if (!same(T.matchOpts(s0, null, null, true).mateDefend, [false, false])) errs.push(`no humans level ${d}`);
    if (same(s1.profiles[1], T.mateProfile(base(9), d))) errs.push(`CPU got mateProfile level ${d}`);
  }
  // career keeps humanProfile (aggression 0, slide 0) and its options gain neither new key
  const hp = humanProfile(base(5));
  if (hp.aggression !== 0 || hp.slide !== 0) errs.push('career humanProfile changed');
  const fakeSpec = { seed: 1, profiles: [hp, base(9)], players: [[], []], lock: [-1, -1], keep: [-1, -1], info: [], names: [], human: 0 };
  const co = F.matchOpts(fakeSpec, makeInputSlot());
  if ('mateDefend' in co || 'autoSwitch' in co) errs.push('career matchOpts has new keys');
  check('mate-profile', errs.length === 0, `club matches: mateProfile on human sides only (1p at all levels, 2p), levelProfile on CPU sides, ` +
    `mateDefend only for human sides; career humanProfile still aggression 0 / slide 0, career matchOpts without mateDefend / autoSwitch` +
    (errs.length ? ' :: ' + errs.join('; ') : ''));
}
{
  const errs = [], e = T.defaultEdits();
  let n = 0, goals = 0;
  const cases = [];
  for (let d = 0; d < 5; d++) cases.push({ humans: [true, false], d, h: (d * 5) % 16, a: (d * 5 + 9) % 16 });
  for (let d = 0; d < 3; d++) cases.push({ humans: [true, true], d, h: (d * 3 + 2) % 16, a: (d * 7 + 8) % 16 });
  cases.push({ humans: [true, false], d: 1, h: 6, a: 6 });       // mirror match
  cases.push({ humans: [true, true], d: 1, h: 13, a: 13 });
  // co-op: both humans on the home club
  cases.push({ humans: [2, 0], d: 2, h: 4, a: 10 });
  cases.push({ humans: [2, 0], d: 4, h: 7, a: 7 });
  // the countries: a club v a country both ways, country v country (VERSUS, co-op), a mirror
  cases.push({ humans: [true, false], d: 2, h: 3, a: 20 });
  cases.push({ humans: [true, false], d: 3, h: 16, a: 13 });
  cases.push({ humans: [true, true], d: 1, h: 17, a: 26 });
  cases.push({ humans: [2, 0], d: 2, h: 31, a: 24 });
  cases.push({ humans: [true, false], d: 0, h: 29, a: 29 });
  for (const c of cases) {
    try {
      const sp = T.matchSpec(e, c.h, c.a, c.humans, c.d, 900 + n);
      const coop = c.humans[0] === 2;
      const pads = c.humans[1] || coop ? [makePad(11 + n), makePad(23 + n)] : [makePad(11 + n)];
      const m = createMatch(T.matchOpts(sp, pads[0].slot, pads[1] ? pads[1].slot : null, n % 2 === 0));
      if (m.teams[0].autoSwitch !== (n % 2 === 0) || m.teams[0].mateDefend !== true || m.teams[1].mateDefend !== !!c.humans[1]) errs.push(`options ${c.h}-${c.a}`);
      if (coop && (m.teams[0].ctrl2 !== pads[1].slot || m.teams[1].ctrl !== null)) errs.push(`co-op slots ${c.h}-${c.a}`);
      if (m.mode !== (c.humans[1] ? '2p' : '1p')) errs.push(`mode ${c.h}-${c.a}`);
      if (m.info[0].name !== TEAM_CLUBS[c.h].code || m.pname[5] !== sp.names[5]) errs.push(`info ${c.h}-${c.a}`);
      if (m.teams[0].players[3].sheet !== 3 || m.teams[1].players[0].sheet !== 5) errs.push(`sheets ${c.h}-${c.a}`);
      runToEnd(m, pads);
      if (m.state !== ST.FULLTIME) errs.push(`no full time ${c.h}-${c.a}`);
      goals += m.score[0] + m.score[1];
      n++;
    } catch (err) { errs.push(`${c.h}-${c.a} threw ${err.message}`); }
  }
  check('full-matches', errs.length === 0 && n === cases.length, `${n} full matches through matchSpec -> matchOpts -> createMatch (1p at all 5 levels, 2p and co-op, autoSwitch on every other one, ` +
    `three mirror matches, five with countries, scripted pads), ${goals} goals${errs.length ? ' :: ' + errs.join('; ') : ''}`);
}
{
  // 5 star v 1 star, both sides plain CPU profiles (no human, no difficulty), half with the
  // stronger side at home.
  const e = T.defaultEdits();
  const plain = id => teamSetup(T.club(e, id).players.slice(0, 5).map(p => Object.assign({ fit: 100 }, p)), 1).profile;
  const pairs = [[0, 7], [8, 15]];
  let w = 0, d = 0, l = 0;
  const NS = 200;
  for (let i = 0; i < NS; i++) {
    const [strong, weak] = pairs[i % 2];
    const home = (i >> 1) % 2 === 0 ? strong : weak, away = home === strong ? weak : strong;
    const sp = T.matchSpec(e, home, away, [false, false], 1, 1000 + i * 7919);
    sp.profiles = [plain(home), plain(away)];
    const m = runToEnd(createMatch(T.matchOpts(sp, null, null)));
    const gs = home === strong ? m.score[0] : m.score[1], gw = home === strong ? m.score[1] : m.score[0];
    if (gs > gw) w++; else if (gs === gw) d++; else l++;
  }
  check('strength-matters', w / NS >= 0.6, `5 star v 1 star (BRK v DUN, PHV v BRN), ${NS} CPU sims: stronger ${w} W ${d} D ${l} L (${Math.round(100 * w / NS)}% >= 60%)`);
}
{
  const errs = [], e = T.defaultEdits();
  const before = T.matchSpec(e, 9, 4, [true, true], 1, 3);
  T.renamePlayer(e, 9, 3, 'QUILLER');
  T.renamePlayer(e, 4, 0, 'ZANE');
  const r1 = T.matchSpec(e, 9, 4, [true, true], 1, 3);
  if (r1.names[3] !== `${ROSTERS[9][3].first[0]}. QUILLER` || r1.names[5] !== `${ROSTERS[4][0].first[0]}. ZANE`) errs.push('renamed names');
  if (!same(r1.players, before.players)) errs.push('rename changed mods');
  T.swap(e, 9, 3, 7);
  const r2 = T.matchSpec(e, 9, 4, [true, true], 1, 3);
  if (same(r2.players[0], before.players[0])) errs.push('lineup did not change mods');
  if (r2.names[3] !== `${ROSTERS[9][7].first[0]}. ${ROSTERS[9][7].name}`) errs.push('lineup did not change names');
  if (r2.strengths[0] !== T.strength(e, 9) || r2.strengths[0] === before.strengths[0] && STR[9] !== T.strength(e, 9)) errs.push('strength');
  T.setTactic(e, 4, 0);
  const r3 = T.matchSpec(e, 9, 4, [true, false], 1, 3);
  const r3b = T.matchSpec(T.defaultEdits(), 9, 4, [true, false], 1, 3);
  if (r3.tactics[1] !== 0 || same(r3.profiles[1], r3b.profiles[1])) errs.push('tactic');
  T.setCode(e, 9, 'QQQ');
  const r4 = T.matchSpec(e, 9, 4, [true, false], 1, 3);
  if (r4.info[0].name !== 'QQQ') errs.push('code');
  check('edits-apply', errs.length === 0, `renamed surnames reach spec.names, line-up swaps change spec.players / names / strength, tactic changes the profile, codes reach info` +
    (errs.length ? ' :: ' + errs.join('; ') : ''));
}

// ---- engine unchanged -----------------------------------------------------------------------------
{
  let out = '', okv = false;
  try {
    out = execFileSync(process.execPath, [resolve(ROOT, 'tools/sim_fingerprint.mjs')], { encoding: 'utf8' });
    okv = /73\/73 cases identical/.test(out);   // 34 + 6 auto-switch + 4 weather + 5 feel + 5 co-op + 3 cage + 5 fouls + 2 start + 5 fatigue / tactics + 4 substitutions cases
  } catch (err) { out = String(err.stdout || err.message); }
  const last = out.trim().split('\n').pop();
  check('fingerprint', okv, `tools/sim_fingerprint.mjs: ${last}`);
}

console.log(`\n${failed === 0 ? 'OK' : 'FAILED'}: ${passed} passed, ${failed} failed (${((Date.now() - T0) / 1000).toFixed(1)}s)`);
process.exit(failed === 0 ? 0 : 1);
