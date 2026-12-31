// The pro's pre-match CONTROL choice (docs/specs/career-control.md) on the screens, in Node: the
// real career UI and screens (src/career/ui.js, screens.js) and the real match HUD (src/ui.js
// drawHud) with a fake input, storage and renderer. No browser.
//   node tools/career_control_test.mjs
// - the pre-match screen: an older save opens on ONLY <the pro>; LEFT / RIGHT / UP / DOWN switch;
//   the choice is saved at once and survives BACK; ENTER kicks off with it; the layout log is
//   clean (tools/frame_check.mjs layoutIssues); the row is a tap target; a manager's screen and
//   the wizard's PRO card;
// - the HUD in whole-team play: the selection marker is YELLOW on the pro and WHITE on a mate,
//   with a small YELLOW tick over the pro then; nothing without the mark.
// (The engine and the career's side of it: tools/career_test.mjs, check `control`.)

import { createCareerUi } from '../src/career/ui.js';
import { UI } from '../src/input.js';
import { setTextLog, HIT, hitClear, HIT_KEY, drawHud, setProMark } from '../src/ui.js';
import { layoutIssues, MENU_VIEW } from './frame_check.mjs';
import * as F from '../src/career/flow.js';
import { encode, decode, SAVE_KEY } from '../src/career/save.js';
import { C } from '../src/palette.js';
import { createMatch, stepMatch, makeInputSlot } from '../src/sim/match.js';
import { ST } from '../src/sim/defs.js';
import * as STORY from '../src/career/story.js';

// These checks are about the CONTROL row: the story's scenes (a new career opens on one, the first
// KICK OFF plays THE BUS) are left out here; tools/story_ui_test.mjs covers them.
const NO_BEATS = Object.assign({}, STORY, { nextBeat: () => null, preMatch: () => null });

let failed = 0, n = 0;
const check = (name, ok, d) => { n++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? '  - ' + d : ''}`); };

// ---- the pre-match screen ---------------------------------------------------------------------
// a clock the test moves (the UI's OK guard reads performance.now)
let clock = 1000;
performance.now = () => clock;
const queue = [];
const input = { take(a) { const i = queue.indexOf(a); if (i < 0) return false; queue.splice(i, 1); return true; }, takeChars() { return ''; }, textMode: false };
const store = new Map();
const storage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); } };
const r = { add() {} };

function frame(ui, key) {
  queue.length = 0;
  if (key !== undefined) queue.push(key);
  clock += 1000;                       // a second a frame: every OK guard has run out
  const out = ui.update();
  const log = [];
  hitClear();
  setTextLog(log);
  try { ui.draw(r, clock / 1000); } finally { setTextLog(null); }
  const hits = [];
  for (let i = 0; i < HIT.n; i++) hits.push({ x: HIT.x[i], y: HIT.y[i], w: HIT.w[i], h: HIT.h[i], kind: HIT.kind[i], a: HIT.a[i] });
  return { out, log, hits, texts: log.filter((x) => x.k === 't').map((x) => x.s) };
}
const issues = (f) => layoutIssues(f.log, MENU_VIEW.w, MENU_VIEW.h);

for (const [seed, pos, name] of [[9191, 2, 'TESTER'], [9192, 1, 'ABCDEFGHI']]) {
  const st = F.newCareer({ seed, mode: 'player', difficulty: 0, club: 7, pro: { first: 'ADAM', name, pos, look: 3 } });
  const old = JSON.parse(encode(st));
  delete old.pro.team;                  // a save from before the choice
  store.clear();
  store.set(SAVE_KEY, JSON.stringify(old));
  const ui = createCareerUi({ input, sfx: null, storage, story: NO_BEATS });
  ui.open();
  frame(ui);
  frame(ui, UI.OK);                     // CONTINUE
  check(`[${name}] an old save continues to the hub`, ui.screen === 'hub' && ui.state.pro.team === 0, ui.screen);
  let f = frame(ui, UI.OK);             // PLAY MATCH
  f = frame(ui);
  const who = 'ONLY A. ' + name;
  check(`[${name}] pre-match opens on ${who}`, ui.screen === 'prematch' && f.texts.includes('CONTROL') && f.texts.includes(who) && f.texts.some((t) => / CALLS FOR THE BALL$/.test(t)) &&
    f.texts.includes('LEFT/RIGHT - CONTROL') && ui.ui.preview.lock[ui.ui.preview.human] === ui.ui.preview.proSlot, f.texts.slice(-12).join(' | '));
  check(`[${name}] its layout is clean`, issues(f).length === 0, issues(f).slice(0, 3).join('; '));
  const row = f.hits.find((h) => h.kind === HIT_KEY && h.a === UI.RIGHT);
  check(`[${name}] the row is a tap target (RIGHT)`, !!row && row.y <= 162 && row.y + row.h >= 170 && row.x <= 22 && row.w >= 180, JSON.stringify(row));

  f = frame(ui, UI.RIGHT);
  const saved = decode(store.get(SAVE_KEY));
  check(`[${name}] RIGHT: THE WHOLE TEAM, saved, the preview rebuilt`, ui.screen === 'prematch' && ui.state.pro.team === 1 && saved && saved.pro.team === 1 && saved.live === 0 && f.texts.includes('THE WHOLE TEAM') &&
    !f.texts.includes(who) && f.texts.some((t) => / SWITCHES PLAYER$/.test(t)) && ui.ui.preview.lock.join() === '-1,-1' && ui.ui.preview.keep[ui.ui.preview.human] === ui.ui.preview.proSlot,
    f.texts.slice(-12).join(' | '));
  check(`[${name}] its layout is clean`, issues(f).length === 0, issues(f).slice(0, 3).join('; '));
  frame(ui, UI.LEFT);
  const a = ui.state.pro.team;
  frame(ui, UI.DOWN);
  const b = ui.state.pro.team;
  frame(ui, UI.UP);
  const c = ui.state.pro.team;
  frame(ui, UI.LEFT);
  check(`[${name}] LEFT / DOWN / UP / LEFT each switch`, a === 0 && b === 1 && c === 0 && ui.state.pro.team === 1, `${a} ${b} ${c} ${ui.state.pro.team}`);
  // BACK keeps the choice; PLAY MATCH opens on it again
  frame(ui, UI.BACK);
  const hub = ui.screen;
  frame(ui, UI.OK);
  f = frame(ui);
  check(`[${name}] BACK to the hub and in again: still THE WHOLE TEAM`, hub === 'hub' && ui.screen === 'prematch' && f.texts.includes('THE WHOLE TEAM'), `${hub} -> ${ui.screen}`);
  // kick off
  queue.length = 0; queue.push(UI.OK); clock += 1000;
  const out = ui.update();
  const sp = out && out.match;
  const s2 = decode(store.get(SAVE_KEY));
  check(`[${name}] ENTER kicks off with the whole team (no lock, the pro kept on), the live save holds the choice`, !!sp && sp.lock.join() === '-1,-1' && sp.keep[sp.human] === sp.proSlot && sp.pids[sp.human * 5 + sp.proSlot] === ui.state.proId &&
    ui.state.live === 1 && s2 && s2.live === 1 && s2.pro.team === 1, sp ? `lock ${sp.lock} keep ${sp.keep} slot ${sp.proSlot}` : String(out));
  // during the live match the choice cannot change
  const refused = F.setControl(ui.state, 0);
  check(`[${name}] no change during the live match`, !refused.ok && ui.state.pro.team === 1, refused.why);
}

// a manager's pre-match is as it was: LEFT is SQUAD, no CONTROL row
{
  const st = F.newCareer({ seed: 77, mode: 'manager', difficulty: 1, club: 3 });
  store.clear();
  store.set(SAVE_KEY, encode(st));
  const ui = createCareerUi({ input, sfx: null, storage, story: NO_BEATS });
  ui.open(); frame(ui); frame(ui, UI.OK);
  frame(ui, UI.OK);
  let f = frame(ui);
  const pre = ui.screen;
  const hasRow = f.texts.includes('CONTROL') || f.texts.includes('LEFT/RIGHT - CONTROL');
  frame(ui, UI.RIGHT);
  const stay = ui.screen;
  frame(ui, UI.LEFT);
  check('a manager\'s pre-match: no CONTROL row, RIGHT does nothing, LEFT opens the SQUAD', pre === 'prematch' && !hasRow && f.texts.some((t) => /^YOU CONTROL THE WHOLE TEAM/.test(t)) && f.texts.includes('LEFT - SQUAD') &&
    stay === 'prematch' && ui.screen === 'squad' && issues(f).length === 0, `${pre} ${stay} ${ui.screen} ${issues(f).slice(0, 2).join('; ')}`);
}

// the wizard's PRO card
{
  store.clear();
  const ui = createCareerUi({ input, sfx: null, storage, story: NO_BEATS });
  ui.open(); frame(ui);
  let f = frame(ui, UI.OK);             // NEW CAREER (no save: first row)
  f = frame(ui);
  check('the wizard\'s PRO card says both ways to play, layout clean', ui.screen === 'wiz-type' && f.texts.includes('SMALL CLUB. PLAY EACH MATCH AS HIM ALONE OR AS') && f.texts.includes('THE WHOLE TEAM. EARN XP, SPEND SKILL POINTS.') &&
    issues(f).length === 0, `${ui.screen} ${issues(f).slice(0, 3).join('; ')}`);
}

// ---- the HUD in whole-team play ----------------------------------------------------------------
{
  const adds = [];
  const rec = { add(sx, sy, sw, sh, dx, dy, dw, dh, tint) { adds.push({ dx, dy, dw, dh, tint }); } };
  const scene = { camX: 0, camY: 0, alpha: 1, clock: 0 };
  const draw = (m, hs) => { adds.length = 0; drawHud(rec, m, scene, true, hs); return adds.slice(); };
  // the selection marker (the 7x5 sprite) over player p in a tint, and the pro's tick (its three
  // YELLOW rows, 5, 3 and 1 px wide) over him
  const mk = (list, p, tint) => list.filter((q) => q.tint === tint && q.dw === 7 && q.dh === 5 && Math.abs(q.dx + 3 - p.x) <= 1 && q.dy < p.y).length;
  const tick = (list, p) => list.filter((q) => q.tint === C.YELLOW && q.dh === 1 && (q.dw === 5 || q.dw === 3 || q.dw === 1) && Math.abs(q.dx + q.dw / 2 - p.x - 0.5) <= 1 && q.dy < p.y - 8 && q.dy > p.y - 40).length;

  const st = F.newCareer({ seed: 9191, mode: 'player', difficulty: 0, club: 7, pro: { first: 'ADAM', name: 'TESTER', pos: 2, look: 3 } });
  F.closeWindow(st);
  F.setControl(st, 1);
  const sp = F.matchSpec(st), h = sp.human, slot = sp.proSlot, pad = makeInputSlot();
  const o = F.matchOpts(sp, pad);
  o.stamina = true; o.tactics = sp.tacSets; o.tactic = sp.tactics; o.bench = sp.bench;
  const m = createMatch(o);
  for (let i = 0; i < 400; i++) stepMatch(m);
  const t = m.teams[h], pro = t.players[slot], mate = t.players[slot === 4 ? 3 : 4];
  // centre the camera roughly on the pro so everything is on screen
  scene.camX = Math.round(pro.x) - 160; scene.camY = Math.round(pro.y) - 90;
  const rel = (p) => ({ x: Math.round(p.x) - scene.camX, y: Math.round(p.y) - scene.camY });

  setProMark(h, slot);
  t.selected = mate.idx;
  let a = draw(m, h);
  const onMate = { tick: tick(a, rel(pro)), white: mk(a, rel(mate), C.WHITE), yellow: mk(a, rel(mate), C.YELLOW), pro: mk(a, rel(pro), C.WHITE) + mk(a, rel(pro), C.YELLOW) };
  check('selection on a mate: his marker WHITE, the small YELLOW tick over the pro', onMate.tick === 3 && onMate.white === 1 && onMate.yellow === 0 && onMate.pro === 0, JSON.stringify(onMate));
  t.selected = slot;
  a = draw(m, h);
  const onPro = { tick: tick(a, rel(pro)), white: mk(a, rel(pro), C.WHITE), yellow: mk(a, rel(pro), C.YELLOW) };
  check('selection on the pro: his marker YELLOW, no tick', onPro.yellow === 1 && onPro.white === 0 && onPro.tick === 0, JSON.stringify(onPro));
  // off: no mark set (lock mode, every other match), and a drawHud that passes no human side
  setProMark(-1, -1);
  a = draw(m, h);
  const plain = { white: mk(a, rel(pro), C.WHITE), yellow: mk(a, rel(pro), C.YELLOW) };
  t.selected = mate.idx;
  a = draw(m, h);
  check('no mark set: the marker on the pro WHITE as ever, no tick', plain.white === 1 && plain.yellow === 0 && tick(a, rel(pro)) === 0, JSON.stringify(plain));
  setProMark(h, slot);
  a = draw(m, -1);
  check('a HUD drawn for no human side (training) ignores a mark left set', tick(a, rel(pro)) === 0);
  // junk
  setProMark(h, 0);
  a = draw(m, h);
  check('slot 0 (the keeper) is never marked', tick(a, rel(t.players[0])) === 0 && tick(a, rel(pro)) === 0);
  setProMark(2, slot);
  a = draw(m, h);
  check('a bad side sets no mark', tick(a, rel(pro)) === 0);
  // full time: no markers at all
  setProMark(h, slot);
  const keep = m.state;
  m.state = ST.FULLTIME; a = draw(m, h); m.state = keep;
  check('no tick at full time', tick(a, rel(pro)) === 0);
}

console.log(`${failed ? 'FAILED' : 'OK'}: ${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
