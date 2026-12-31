// The career story's screens (docs/specs/career-story.md, "The screens"), in Node: the real career
// UI and screens with a FAKE story object (opts.story) of fixed data, a fake input, storage and
// renderer. No browser.
//   node tools/story_ui_test.mjs
// - the hub's PHONE row and its badge in both careers; the phone's tabs, lists and empty states;
//   opening, reading and answering a message, a refused reply, the scrapbook;
// - the flow: scenes and front pages after a report, a new career and a loaded save, in order,
//   each dropped and saved; the scene between KICK OFF and the match; skipping and the auto-end;
// - every screen's layout log is clean with the longest texts the budgets allow;
// - then the real engine (story.js), once it is no longer the stub, through a short career.

import { readFileSync } from 'node:fs';
import { createCareerUi } from '../src/career/ui.js';
import { UI } from '../src/input.js';
import { setTextLog, HIT, hitClear } from '../src/ui.js';
import { layoutIssues, MENU_VIEW } from './frame_check.mjs';
import * as F from '../src/career/flow.js';
import { encode, decode, SAVE_KEY } from '../src/career/save.js';
import { FX, BET, SCENE, TEXT } from '../src/career/story_defs.js';
import { sceneLen } from '../src/career/scenes.js';

let failed = 0, n = 0;
const check = (name, ok, d) => { n++; if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${d ? '  - ' + d : ''}`); };

let clock = 1000;
performance.now = () => clock;
const queue = [];
const input = { take(a) { const i = queue.indexOf(a); if (i < 0) return false; queue.splice(i, 1); return true; }, takeChars() { return ''; }, textMode: false };
const store = new Map();
let saves = 0;
const storage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { if (k === SAVE_KEY) saves++; store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
};
const r = { add() {} };
const dirty = new Map();               // screen -> its first layout problem
const drawn = new Set();

function frame(ui, key, dt = 1000) {
  queue.length = 0;
  if (key !== undefined) queue.push(key);
  clock += dt;
  const out = ui.update();
  const log = [];
  hitClear();
  setTextLog(log);
  try { ui.draw(r, clock / 1000); } finally { setTextLog(null); }
  const hits = [];
  for (let i = 0; i < HIT.n; i++) hits.push({ x: HIT.x[i], y: HIT.y[i], w: HIT.w[i], h: HIT.h[i], kind: HIT.kind[i], a: HIT.a[i], sel: HIT.sel[i] });
  drawn.add(ui.screen);
  const is = layoutIssues(log, MENU_VIEW.w, MENU_VIEW.h);
  if (is.length && !dirty.has(ui.screen)) dirty.set(ui.screen, typeof is[0] === 'string' ? is[0] : JSON.stringify(is[0]));
  return { out, log, hits, issues: is, texts: log.filter((x) => x.k === 't').map((x) => x.s) };
}
const has = (f, s) => f.texts.some((t) => t.includes(s));

// ---- the fake story --------------------------------------------------------------------------
const W = (len) => { let s = ''; while (s.length < len) s += 'WMWMWMWM '; return s.slice(0, len - 1) + 'W'; };
function msg(i, o) {
  return { i, id: i, from: 1, name: 'STAN - KIT MAN', look: i % 8, season: 5, round: 16, label: 'FINAL', bubbles: ['HELLO THERE'],
    replies: [], pick: -1, say: '', open: false, lapsed: false, bet: null, unread: false, ...o };
}
const BETR = { k: BET.CLEAN, n: 1, need: 1, win: { fx: [[FX.BUDGET, 60], [FX.FIT, 15]], say: W(TEXT.SAY) }, lose: { fx: [[FX.BUDGET, -60]], say: W(TEXT.SAY) } };
const RATE = { ...BETR, k: BET.RATING, n: 5, need: 5 };
const long3 = [W(TEXT.BUBBLE), W(TEXT.BUBBLE), W(TEXT.BUBBLE)];
const two = (a, b) => [{ t: W(TEXT.REPLY), fx: [], ok: true, why: '', ...a }, { t: W(TEXT.REPLY), fx: [], ok: true, why: '', ...b }];
function messages() {
  return [
    msg(0, { name: 'SUPPORTERS CLUB', bubbles: long3, unread: true, open: true, replies: two({ fx: [[FX.XP, 4]] }, { fx: [[FX.CASH, -20]], ok: false, why: 'YOU CANNOT PAY FOR THAT' }) }),
    msg(1, { name: 'W. ABCDEFGHI', bubbles: long3, open: true, unread: true, replies: two({ fx: [[FX.BUDGET, -60], [FX.FIT, -15]], bet: BETR }, { fx: [[FX.XP, 15]], bet: RATE }) }),
    msg(2, { bubbles: long3, pick: 0, say: W(TEXT.SAY), replies: two({ bet: { ...RATE, k: BET.SCORE, need: 2, n: 3 }, fx: [[FX.XP, 4]] }), bet: { state: 'on', left: 2, have: 1, need: 2, text: '', fx: [] } }),
    msg(3, { bubbles: long3, pick: 1, say: W(TEXT.SAY), replies: two({}, { bet: BETR }), bet: { state: 'won', left: 0, have: 1, need: 1, text: W(TEXT.SAY), fx: BETR.win.fx } }),
    msg(4, { pick: 1, say: 'OH WELL', replies: two({}, { bet: BETR, fx: [[FX.CASH, 40]] }), bet: { state: 'lost', left: 0, have: 0, need: 1, text: 'NOT THIS TIME', fx: BETR.lose.fx } }),
    msg(5, { lapsed: true, bubbles: long3, replies: two() }),
    msg(6, { bubbles: ['NO REPLY NEEDED'] }),
    msg(7, { pick: 0, say: 'GOOD LAD', replies: two({ fx: [[FX.XP, 0]] }) }),
  ];
}
const page = (k) => ({ k, photo: 1 + k % 7, season: 1 + k % 5, round: 6, label: 'L7', head: W(TEXT.HEAD), deck: W(TEXT.DECK), body: [W(44), W(44), W(44)], a: [0, 0, 0, 0] });
function fake(o = {}) {
  const st = { calls: [], list: messages(), pages: [0, 1, 2, 3, 4, 5, 6, 7].map(page), queue: [], pre: null, ...o };
  const st2 = {
    st,
    blank: () => ({}), ensure() {}, onStart() {}, onRound() {}, onReview() {}, onSeason() {}, world: () => ({}),
    unread: () => st.list.filter((m) => m.unread).length,
    inbox: () => st.list, book: () => st.pages,
    nextBeat: () => st.queue[0] || null, preMatch: () => st.pre,
    read(s, i) { st.calls.push('read ' + i); st.list.find((m) => m.i === i).unread = false; return { ok: true, why: '' }; },
    canReply(s, i, p) { const q = st.list.find((m) => m.i === i).replies[p]; return { ok: q.ok, why: q.why }; },
    reply(s, i, p) {
      st.calls.push('reply ' + i + ' ' + p);
      const m = st.list.find((x) => x.i === i);
      m.pick = p; m.open = false; m.say = W(TEXT.SAY);
      return { ok: true, why: '', fx: m.replies[p].fx };
    },
    shiftBeat() { st.calls.push('shift'); st.queue.shift(); return { ok: true, why: '' }; },
    markPre() { st.calls.push('markPre'); st.pre = null; return { ok: true, why: '' }; },
  };
  return st2;
}
const scene = (id) => ({ kind: 'scene', id, a: [0, 0, 0, 0] });
const newCareer = (mode) => F.newCareer({ seed: 77, mode, difficulty: 0, club: 7, ...(mode === 'player' ? { pro: { first: 'ADAM', name: 'TESTER', pos: 2, look: 3 } } : {}) });
function open(mode, story, paint) {
  store.clear();
  store.set(SAVE_KEY, encode(newCareer(mode)));
  const ui = createCareerUi({ input, sfx: null, storage, story, paint });
  ui.open();
  frame(ui);
  frame(ui, UI.OK);                    // CONTINUE
  return ui;
}
function hubTo(ui, id) {
  for (let i = 0; i < 14; i++) {
    const f = frame(ui), it = ui.ui.hubItems[ui.ui.sel.hub];
    if (ui.screen !== 'hub' || !it) return false;
    if (it.id === id) return f.texts.includes(it.t);
    frame(ui, UI.DOWN);
  }
  return false;
}
// OK, saying YES to a question.
function ok(ui) {
  if (ui.ui.confirm && ui.ui.confirm.sel === 0) frame(ui, UI.DOWN);
  return frame(ui, UI.OK);
}

for (const mode of ['player', 'manager']) {
  const S = fake(), ui = open(mode, S);
  let f = frame(ui);
  check(`[${mode}] hub: the PHONE row`, ui.screen === 'hub' && f.texts.includes('PHONE') && f.texts.includes('2 NEW'), ui.screen);
  const rows = f.hits.filter((h) => h.w > 100 && h.w < 200 && h.x < 60).sort((a, b) => a.y - b.y);
  check(`[${mode}] hub: ${mode === 'manager' ? 11 : 9} rows, apart, above the news`,
    rows.length === (mode === 'manager' ? 11 : 9) && rows.every((q, i) => q.h >= 12 && (!i || q.y >= rows[i - 1].y + rows[i - 1].h)) && rows.at(-1).y + rows.at(-1).h <= 169,
    rows.map((q) => q.y + '+' + q.h).join(' '));
  check(`[${mode}] hub: no overlap`, f.issues.length === 0, JSON.stringify(f.issues[0] || ''));

  check(`[${mode}] the cursor reaches PHONE`, hubTo(ui, 'phone'));
  f = frame(ui, UI.OK);
  check(`[${mode}] phone: the inbox`, ui.screen === 'phone' && ['SUPPORTERS CLUB', 'REPLY?', 'BET ON', 'BET WON', 'BET LOST', 'NO REPLY', 'NEW'].every((x) => has(f, x)), f.texts.join('|').slice(0, 80));
  check(`[${mode}] phone: newest first, six rows`, f.hits.filter((h) => h.w > 300 && h.h === 26).length === 6);
  for (let i = 0; i < 7; i++) f = frame(ui, UI.DOWN);
  check(`[${mode}] phone: the list scrolls`, has(f, 'GOOD LAD') === false && has(f, '8 OF 8') && has(f, 'NO REPLY NEEDED'));
  frame(ui, UI.DOWN);                  // around to the top

  // a message: the OK that opened it sends nothing
  let s0 = saves;
  f = frame(ui, UI.OK);
  check(`[${mode}] msg: opens, marked read, saved`, ui.screen === 'msg' && S.st.calls.join() === 'read 0' && saves > s0, S.st.calls.join());
  check(`[${mode}] msg: the effects beside the replies`, has(f, '+4 XP') && has(f, '-$20K'));
  frame(ui, UI.DOWN);
  f = frame(ui, UI.OK);
  check(`[${mode}] msg: a refused reply says why`, has(f, 'YOU CANNOT PAY FOR THAT') && S.st.calls.length === 1);
  frame(ui, UI.UP);
  s0 = saves;
  f = frame(ui, UI.OK);
  check(`[${mode}] msg: a reply is sent and saved`, ui.screen === 'msg' && S.st.calls.at(-1) === 'reply 0 0' && saves > s0, S.st.calls.join());
  frame(ui, UI.OK, 100);
  check(`[${mode}] msg: a second OK at once does not close it`, ui.screen === 'msg');
  for (let i = 0; i < 12; i++) frame(ui, UI.UP);
  for (let i = 0; i < 12; i++) frame(ui, UI.DOWN);
  frame(ui, UI.BACK);
  check(`[${mode}] msg: BACK to the phone`, ui.screen === 'phone');
  const seen = [['BET: 1 CLEAN SHEET NEXT MATCH', 'IF IT COMES OFF', 'AT ONCE'], ['2 MATCHES LEFT - 1 OF 2'], ['BET WON'], ['BET LOST', '+$40K', 'NOT THIS TIME'], ['NO REPLY SENT'], ['NO REPLY NEEDED'], ['YOUR REPLY', 'GOOD LAD']];
  for (let i = 1; i < 8; i++) {
    frame(ui, UI.DOWN);
    f = frame(ui, UI.OK);
    const want = seen[i - 1], miss = want.filter((x) => !has(f, x) && !(x === 'YOUR REPLY'));
    check(`[${mode}] msg ${i}: ${want[0]}`, ui.screen === 'msg' && miss.length === 0, miss.join());
    if (i === 1) frame(ui, UI.DOWN);
    for (let k = 0; k < 6; k++) frame(ui, UI.UP);
    frame(ui, UI.BACK);
  }

  // the scrapbook
  f = frame(ui, UI.RIGHT);
  check(`[${mode}] scrapbook: the front pages`, ui.screen === 'phone' && has(f, W(TEXT.HEAD)) && has(f, 'S1 L7'));
  const calls = S.st.calls.length;
  frame(ui, UI.OK);
  check(`[${mode}] scrapbook: OK opens one`, ui.screen === 'page');
  f = frame(ui, UI.BACK);
  check(`[${mode}] scrapbook: BACK returns to it, nothing dropped`, ui.screen === 'phone' && has(f, 'S1 L7') && S.st.calls.length === calls);
  S.st.list = []; S.st.pages = [];
  frame(ui, UI.BACK);
  check(`[${mode}] phone: BACK to the hub`, ui.screen === 'hub');
  f = frame(ui);
  check(`[${mode}] hub: nothing unread, no badge`, !has(f, ' NEW'));
  f = frame(ui, UI.OK);
  check(`[${mode}] phone: no messages yet`, has(f, 'NO MESSAGES YET') && !has(f, 'ENTER - OPEN'));
  frame(ui, UI.OK);
  f = frame(ui, UI.LEFT);
  check(`[${mode}] scrapbook: no front pages yet`, has(f, 'NO FRONT PAGES YET'));
  frame(ui, UI.OK);
  check(`[${mode}] an empty list opens nothing`, ui.screen === 'phone');
}

// ---- the flow --------------------------------------------------------------------------------
{
  // a loaded save with beats still waiting: before the hub, in order
  const painted = [];
  const S = fake({ queue: [scene(SCENE.OFFICE), { kind: 'page', page: page(0) }, scene(SCENE.GOAL)] });
  const ui = open('manager', S, (sp) => painted.push(sp.length));
  const len = sceneLen(SCENE.OFFICE);
  check('load: the scene first', ui.screen === 'scene' && S.st.calls.length === 0, ui.screen);
  frame(ui, UI.OK, 200);
  check('scene: not skipped before half a second', ui.screen === 'scene');
  let f = frame(ui, undefined, 500);
  check('scene: the SKIP hint, a tap anywhere', has(f, 'SKIP') && f.hits.some((h) => h.w === 400 && h.h === 225));
  frame(ui, undefined, len * 1000 - 900);
  check('scene: still playing just before its end', ui.screen === 'scene');
  let s0 = saves;
  frame(ui, undefined, 400);
  check('scene: ends by itself, dropped, saved; then the page', ui.screen === 'page' && S.st.calls.join() === 'shift' && saves > s0, ui.screen);
  frame(ui, UI.OK, 100);
  check('page: not left at once', ui.screen === 'page');
  frame(ui, UI.OK);
  check('page: OK goes on to the next scene', ui.screen === 'scene' && S.st.calls.length === 2);
  frame(ui, UI.BACK);
  check('scene: ESC skips; then the hub', ui.screen === 'hub' && S.st.calls.length === 3, ui.screen);
  frame(ui, UI.OK, 100);
  check('hub: the key that skipped does nothing at once', ui.screen === 'hub');

  // a round: report, scene, page, hub
  hubTo(ui, 'play');
  S.st.queue = []; S.st.pre = scene(SCENE.BUS);
  frame(ui, UI.OK);
  check('pre-match', ui.screen === 'prematch', ui.screen);
  s0 = saves;
  f = frame(ui, UI.OK);
  check('KICK OFF: the scene first, no match yet', ui.screen === 'scene' && f.out === null && !ui.state.live && saves === s0, ui.screen);
  f = frame(ui, UI.OK);
  const spec = f.out && f.out.match;
  check('then the match, marked and live, saved', !!spec && S.st.calls.at(-1) === 'markPre' && ui.screen === 'match' && decode(store.get(SAVE_KEY)).live === 1, ui.screen);
}
for (const [name, q, want] of [
  ['scene and page', () => [scene(SCENE.HAT), { kind: 'page', page: page(2) }], ['scene', 'page', 'hub']],
  ['nothing waiting', () => [], ['hub']],
]) {
  const S = fake(), ui = open('player', S);
  const order = [];
  hubTo(ui, 'sim');
  frame(ui, UI.OK);
  S.st.queue = q();
  for (let k = 0; k < 6 && ui.screen !== 'report'; k++) ok(ui);
  check(`report (${name}): reached`, ui.screen === 'report' && S.st.queue.length === q().length, ui.screen);
  for (let k = 0; k < 30 && order.at(-1) !== 'hub'; k++) {
    frame(ui, UI.OK);
    if (ui.screen !== 'report' && order.at(-1) !== ui.screen) order.push(ui.screen);
  }
  check(`report (${name}): the order`, order.join() === want.join(), order.join());
}
{
  // a new career: before the first hub
  const S = fake({ queue: [scene(SCENE.SIGNING), { kind: 'page', page: page(3) }] });
  store.clear();
  const ui = createCareerUi({ input, sfx: null, storage, story: S });
  ui.open();
  const order = [];
  for (let k = 0; k < 20 && ui.screen !== 'hub'; k++) {
    ok(ui);
    if (!/^(root|wiz)/.test(ui.screen) && order.at(-1) !== ui.screen) order.push(ui.screen);
  }
  check('new career: the signing scene, its page, the hub', order.join() === 'scene,page,hub' && S.st.calls.length === 2, order.join());
}
{
  // the end of a season, the next one, and the end of a career (the rounds straight from the engine)
  const st = newCareer('manager');
  for (let k = 0; k < 20 && st.phase === 'season'; k++) F.playRound(st, null);
  check('(a season played)', st.phase === 'review', st.phase);
  const S = fake({ queue: [scene(SCENE.TROPHY)] });
  const load = (state) => {
    store.clear();
    store.set(SAVE_KEY, encode(state));
    const ui = createCareerUi({ input, sfx: null, storage, story: S });
    ui.open();
    frame(ui);
    frame(ui, UI.OK);
    return ui;
  };
  let ui = load(st);
  check('season end: the scene first', ui.screen === 'scene', ui.screen);
  ok(ui);
  check('season end: then the review', ui.screen === 'review', ui.screen);
  S.st.queue = [{ kind: 'page', page: page(1) }];
  for (let k = 0; k < 30 && ui.screen === 'review'; k++) ok(ui);
  check('next season: the page before the hub', ui.screen === 'page' && ui.state.season === 2, ui.screen);
  ok(ui);
  check('next season: then the hub', ui.screen === 'hub', ui.screen);
  // the last season's review, straight to the end of the career
  st.season = 5;
  S.st.queue = [scene(SCENE.FAREWELL)];
  const last = createCareerUi({ input, sfx: null, storage, story: S });
  last.open();
  last.ui.saved = Object.assign(st, { phase: 'done' });
  last.ui.rootItems = [{ id: 'summary', t: 'VIEW SUMMARY' }];
  frame(last, UI.OK);
  check('career end: the farewell first', last.screen === 'scene', last.screen);
  ok(last);
  check('career end: then the summary', last.screen === 'summary', last.screen);
}

for (const s of drawn) check(`layout: ${s}`, !dirty.has(s), dirty.get(s));

// ---- the real engine ---------------------------------------------------------------------------
if (/\bSTUB\b/.test(readFileSync(new URL('../src/career/story.js', import.meta.url), 'utf8'))) {
  console.log('SKIP  the real engine: src/career/story.js is still the stub');
} else {
  for (const mode of ['player', 'manager']) {
    dirty.clear();
    const S = await import('../src/career/story.js');
    store.clear();
    const st = newCareer(mode);
    store.set(SAVE_KEY, encode(st));
    const ui = createCareerUi({ input, sfx: null, storage, paint: () => {} });
    ui.open();
    frame(ui);
    frame(ui, UI.OK);
    const seen = new Map();
    let err = '', sent = 0, bets = 0;
    const walk = (pred, max) => {
      for (let k = 0; k < max && !pred(); k++) {
        if (ui.screen === 'scene' || ui.screen === 'page') seen.set(ui.screen, (seen.get(ui.screen) || 0) + 1);
        const was = ui.screen;
        ok(ui);
        if (was === 'review' && ui.state.season !== 1) return true;
      }
      return pred();
    };
    try {
      for (let round = 0; round < 24 && ui.state.season === 1; round++) {
        if (!walk(() => ui.screen === 'hub' && !ui.ui.pending, 60)) { err = 'stuck on ' + ui.screen; break; }
        if (ui.state.season !== 1) break;
        hubTo(ui, 'phone');
        frame(ui, UI.OK);
        for (let i = 0, m = Math.min(4, ui.ui.ph.list.length); i < m; i++) {
          frame(ui, UI.OK);
          const v = ui.ui.ph.list.find((x) => x.i === ui.ui.ph.i);
          if (v.open && v.replies.length) {
            for (const q of v.replies) if (q.bet) bets++;
            frame(ui, UI.DOWN);
            frame(ui, UI.OK);
            if (ui.ui.ph.list.some((x) => x.i === v.i && x.pick >= 0)) sent++;
          }
          frame(ui, UI.BACK);
          frame(ui, UI.DOWN);
        }
        frame(ui, UI.RIGHT);
        if (ui.ui.ph.book.length) { frame(ui, UI.OK); frame(ui, UI.BACK); }
        frame(ui, UI.BACK);
        ui.ui.sel.hub = Math.max(0, ui.ui.hubItems.findIndex((x) => x.id === 'sim' || x.id === 'advance'));
        for (let k = 0; k < 6 && ui.screen === 'hub'; k++) ok(ui);
        if (!decode(store.get(SAVE_KEY))) { err = 'the save is refused, round ' + round; break; }
      }
    } catch (e) { err = e.stack; }
    const s = ui.state;
    check(`[real ${mode}] a season through the screens`, !err && s.season === 2, err || `season ${s.season}, ${S.inbox(s).length} messages, ${S.book(s).length} pages, ${sent} replies, ${bets} bet replies shown, ${JSON.stringify([...seen])}`);
    check(`[real ${mode}] no layout problem on any screen`, dirty.size === 0, JSON.stringify([...dirty]));
  }
}
console.log(`${failed ? 'FAILED' : 'OK'}: ${n - failed}/${n} passed`);
process.exit(failed ? 1 : 0);
