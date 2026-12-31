// Phase 6.2 playtest: save export and import (EXTRAS -> SAVES, docs/specs/phase6-2-saves.md).
// First the pure module (src/saves.js) under Node: the registry, building a file from a fake
// storage, reading and checking files (refusals, damaged keys, unknown keys, the 8 MB limit, the
// career report flag), writing with rollback, a fuzz. Then the game in Chromium: serves the
// folder with `python3 -m http.server` on 127.0.0.1:8161.
//   - a seeded browser (a career, a cup, records, a club edit, settings, keys): ON THIS BROWSER,
//     EXPORT caught as a download (its name, its contents), a damaged key left out;
//   - a fresh browser: an empty export, a pad's A on IMPORT, ENTER opening the file chooser, the
//     confirm screen, CANCEL and ESC changing nothing, IMPORT AND RESTART restoring everything
//     after the reload (career CONTINUE with the same club and season, records, the club edit,
//     the settings, the keys);
//   - refusals (a foreign JSON file, a text file, no data, nothing usable, too big), a file with
//     a damaged key (the rest imports), a dropped file, blocked storage, a write that fails
//     half-way (everything put back);
//   - a phone (hasTouch): a tap on the IMPORT row opens the chooser, the confirm screen by taps;
//   - frame_check on every screen and message, palette-exact; screenshots.
//
//   node tools/playtest_saves.mjs [outDir]       (default .playtest/saves)

import { chromium } from 'playwright';
import { frameRecord, frameSummary } from './frame_check.mjs';
import { ROW, toExtrasRow, extrasRow } from './menu_rows.mjs';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as S from '../src/saves.js';
import * as F from '../src/career/flow.js';
import { encode as encodeCareer, SAVE_KEY as CAREER_KEY, UNSEEN_KEY } from '../src/career/save.js';
import * as R from '../src/records.js';
import * as T from '../src/teams/teams.js';
import * as L from '../src/tournament/logic.js';
import { SETTINGS_KEY, defaultSettings, encodeSettings } from '../src/settings.js';
import * as K from '../src/keys.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/saves'));
const PORT = 8161;
const URL = `http://127.0.0.1:${PORT}/index.html?debug=1`;
mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- fixtures, built in Node --------------------------------------------------------------------
function summary(mode, hg, ag) {
  const goals = [];
  for (let i = 0; i < hg; i++) goals.push({ t: 0, name: 'A. HOME', og: false });
  for (let i = 0; i < ag; i++) goals.push({ t: 1, name: 'B. AWAY', og: false });
  const players = [];
  for (let gi = 0; gi < 10; gi++) players.push({ t: gi < 5 ? 0 : 1, name: '', goals: 0, assists: 0 });
  return { mode, humans: [true, false], codes: ['HOM', 'AWY'], score: [hg, ag], difficulty: 2, goals, players, clubs: null, stars: null, pens: null, shootout: null };
}
function fixtures() {
  const career = F.newCareer({ seed: 9100, mode: 'manager', difficulty: 1, club: 2 });
  const career2 = F.newCareer({ seed: 9300, mode: 'manager', difficulty: 0, club: 5 });
  const rec = R.defaultRecords();
  R.recordMatch(rec, summary('1p', 3, 1));
  R.recordMatch(rec, summary('1p', 2, 2));
  const rec2 = R.defaultRecords();
  R.recordMatch(rec2, summary('1p', 0, 1));
  const edits = T.defaultEdits();
  T.renameClub(edits, 0, 'SAVE TEST FC');
  const edits2 = T.defaultEdits();
  T.renameClub(edits2, 3, 'OTHER ONE');
  const cup = L.newCup({ seed: 4242, kind: '1p', clubs: [0, -1], diff: 2 });
  const fi = L.nextHuman(cup);
  L.playRound(cup, edits, { played: { [fi]: { hg: 2, ag: 1, pens: null } }, sim: () => [1, 0] });
  const cup2 = L.newCup({ seed: 777, kind: '1p', clubs: [4, -1], diff: 1 });
  const set = Object.assign(defaultSettings(), { commentary: false, music: 3, difficulty: 3 });
  const keys = K.defaultKeys();
  K.bindKey(keys, 0, 5, 'KeyX');
  return {
    seeded: {
      [CAREER_KEY]: encodeCareer(career), [UNSEEN_KEY]: '1', [L.TOURNAMENT_KEY]: L.encodeCup(cup),
      [R.RECORDS_KEY]: R.encodeRecords(rec), [T.TEAMS_KEY]: T.encodeEdits(edits), [SETTINGS_KEY]: encodeSettings(set),
      [K.KEYS_KEY]: K.encodeKeys(keys),
    },
    // a different set of everything (the half-way write failure must leave none of it behind)
    other: {
      [CAREER_KEY]: encodeCareer(career2), [L.TOURNAMENT_KEY]: L.encodeCup(cup2), [R.RECORDS_KEY]: R.encodeRecords(rec2),
      [T.TEAMS_KEY]: T.encodeEdits(edits2), [SETTINGS_KEY]: encodeSettings(defaultSettings()), [K.KEYS_KEY]: K.encodeKeys(K.defaultKeys()),
    },
    club: career.userClub, season: career.season,
  };
}
const FX = fixtures();
const fileOf = (data, extra) => JSON.stringify(Object.assign({ game: 'floodlight-fives', format: 1, saved: new Date().toISOString(), data }, extra || {}));

// A storage in memory: { getItem, setItem, removeItem }; failAt: the n-th setItem throws (a
// value that does not fit: the calls after it work again).
function memStore(init, failAt) {
  const m = new Map(Object.entries(init || {}));
  let sets = 0;
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { sets++; if (failAt && sets === failAt) throw new Error('quota'); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    dump: () => Object.fromEntries([...m.entries()].sort()),
  };
}

// ---- the pure module (Node) ----------------------------------------------------------------------
{
  const keys = S.SAVE_ITEMS.map((i) => i.key);
  check('registry: the nine storage keys (settings, keys, records, teams, the two cups, career, career report flag, moments), each with a label and its decoder; the flag follows the career',
    keys.length === 9 && new Set(keys).size === 9 &&
    same([...keys].sort(), ['floodlight-fives.career.unseen', 'floodlight-fives.career.v1', 'floodlight-fives.keys.v1', 'floodlight-fives.moments.v1', 'floodlight-fives.nations.v1', 'floodlight-fives.records.v1',
      'floodlight-fives.settings.v1', 'floodlight-fives.teams.v1', 'floodlight-fives.tournament.v1']) &&
    S.SAVE_ITEMS.every((i) => typeof i.check === 'function' && typeof i.label === 'string' && i.label.length > 0 && i.label.length <= 13) &&
    S.SAVE_ITEMS.filter((i) => i.follows).length === 1 && S.SAVE_ITEMS.find((i) => i.follows).key === UNSEEN_KEY && S.SAVE_ITEMS.find((i) => i.follows).follows === CAREER_KEY,
    S.SAVE_ITEMS.map((i) => i.label).join(', '));
  check('fileName: floodlight-fives-save-YYYY-MM-DD.json from the local date; savedWhen: a valid ISO time -> YYYY-MM-DD HH:MM, anything else -> \'\'',
    S.fileName(new Date(2026, 0, 5, 23, 59)) === 'floodlight-fives-save-2026-01-05.json' && S.fileName(new Date(2027, 11, 31)) === 'floodlight-fives-save-2027-12-31.json' &&
    S.savedWhen(new Date(2026, 11, 4, 9, 7).toISOString()) === '2026-12-04 09:07' && S.savedWhen('nope') === '' && S.savedWhen(42) === '' && S.savedWhen('x'.repeat(50)) === '',
    S.savedWhen(new Date(2026, 11, 4, 9, 7).toISOString()));

  // build
  const st = memStore(Object.assign({}, FX.seeded, { [R.RECORDS_KEY]: '{"v":1,"broken":true}', 'other.key': 'kept out' }));
  const b = S.buildSave(st, new Date(2026, 11, 4));
  const bf = JSON.parse(b.text);
  const wantKeys = Object.keys(FX.seeded).filter((k) => k !== R.RECORDS_KEY);
  check('buildSave: every stored key that passes its decoder, its raw string exactly; a damaged key and unknown keys left out; count leaves out the career flag; the file shape',
    b.ok && b.name === 'floodlight-fives-save-2026-12-04.json' && b.count === 5 && same([...b.keys].sort(), [...wantKeys].sort()) &&
    bf.game === 'floodlight-fives' && bf.format === 1 && bf.saved === new Date(2026, 11, 4).toISOString() && same(Object.keys(bf).sort(), ['data', 'format', 'game', 'saved']) &&
    wantKeys.every((k) => bf.data[k] === FX.seeded[k]) && !(R.RECORDS_KEY in bf.data) && !('other.key' in bf.data),
    `${b.count} items, keys ${b.keys.length}`);
  const empty = S.buildSave(memStore({}), new Date(2026, 11, 4));
  const thrower = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  const bl = S.buildSave(thrower, new Date()), nul = S.buildSave(null, new Date());
  check('buildSave: nothing stored -> a valid file with empty data (count 0); blocked or no storage -> ok false',
    empty.ok && empty.count === 0 && same(JSON.parse(empty.text).data, {}) && JSON.parse(empty.text).game === 'floodlight-fives' && bl.ok === false && nul.ok === false);

  // read: refusals
  const W = S.WHY;
  const refusals = [
    ['not JSON', 'hello there', W.json], ['empty', '', W.json], ['an array', '[1,2]', W.foreign], ['a number', '42', W.foreign], ['null', 'null', W.foreign],
    ['a string', '"floodlight-fives"', W.foreign], ['foreign game', '{"game":"other","format":1,"data":{}}', W.foreign],
    ['wrong format', '{"game":"floodlight-fives","format":2,"data":{}}', W.foreign], ['format as text', '{"game":"floodlight-fives","format":"1","data":{}}', W.foreign],
    ['no data', '{"game":"floodlight-fives","format":1}', W.noData], ['data an array', '{"game":"floodlight-fives","format":1,"data":[]}', W.noData],
    ['data a string', '{"game":"floodlight-fives","format":1,"data":"x"}', W.noData],
    ['nothing usable', fileOf({ [R.RECORDS_KEY]: 'x', [SETTINGS_KEY]: { v: 1 }, 'some.other': 'y' }), W.nothing],
    ['only the flag', fileOf({ [UNSEEN_KEY]: '1' }), W.nothing],
    ['over 8 MB', ' '.repeat(S.MAX_FILE_BYTES + 1), W.big],
  ];
  const got = refusals.map(([n, t, why]) => { const r = S.readSave(t); return { n, ok: r.ok === false && r.why === why, why: r.why }; });
  check('readSave refuses with a clear reason: not JSON, not an object, a foreign game or format, data missing / not an object, nothing usable, over 8 MB',
    got.every((g) => g.ok) && S.readSave(undefined).ok === false, got.filter((g) => !g.ok).map((g) => `${g.n}: ${g.why}`).join(' | '));

  // read: damaged keys, unknown keys, the career flag rule
  const dam = S.readSave(fileOf(Object.assign({}, FX.seeded, { [R.RECORDS_KEY]: '{"v":1}', [K.KEYS_KEY]: 12, 'floodlight-fives.unknown.v9': 'whatever' })));
  const st8 = (r, label) => (r.items.find((i) => i.item.label === label) || {}).state;
  check('readSave: a damaged key (fails its decoder, or not a string) is DAMAGED and skipped while the rest imports; unknown keys ignored; items in registry order with a summary',
    dam.ok && dam.n === 4 && st8(dam, 'RECORDS') === 'damaged' && st8(dam, 'CONTROLS') === 'damaged' && st8(dam, 'CAREER') === 'replace' &&
    dam.items.length === 8 && same(dam.items.map((i) => i.item.label), ['CAREER', 'SUMMER CUP', 'NATIONS CUP', 'RECORDS', 'TEAMS', 'SETTINGS', 'CONTROLS', 'MOMENTS']) &&
    !dam.write.some((w) => w[0] === R.RECORDS_KEY || w[0] === K.KEYS_KEY || w[0].includes('unknown')) &&
    dam.items[0].sum === 'FENWICK ATHLETIC - SEASON 1' && dam.items[1].sum === 'NEXT: MATCHDAY 2' && dam.items[2].state === 'absent' && dam.items[4].sum === '1 CLUB EDITED' && dam.items[5].sum === '3 SETTINGS CHANGED',
    JSON.stringify(dam.items.map((i) => [i.item.label, i.state, i.sum])));
  const flag = (data) => { const r = S.readSave(fileOf(data)); return r.ok ? r.write.filter((w) => w[0] === UNSEEN_KEY) : 'refused'; };
  const car = FX.seeded[CAREER_KEY], set = FX.seeded[SETTINGS_KEY];
  const fl = [flag({ [CAREER_KEY]: car, [UNSEEN_KEY]: '1' }), flag({ [CAREER_KEY]: car }), flag({ [CAREER_KEY]: car, [UNSEEN_KEY]: '2' }),
    flag({ [SETTINGS_KEY]: set, [UNSEEN_KEY]: '1' }), flag({ [CAREER_KEY]: 'broken', [SETTINGS_KEY]: set, [UNSEEN_KEY]: '1' })];
  check('the career report flag follows the career: written from the file with the career, removed when the file has none (or a damaged one); left alone when the career is not written',
    same(fl, [[[UNSEEN_KEY, '1']], [[UNSEEN_KEY, null]], [[UNSEEN_KEY, null]], [], []]), JSON.stringify(fl));
  const ok1 = S.readSave(fileOf({ [SETTINGS_KEY]: set }, { saved: 'not a time' }));
  check('readSave: the file\'s own time shown only when it is a valid time; one item -> n 1',
    ok1.ok && ok1.n === 1 && ok1.saved === '' && S.readSave(fileOf({ [SETTINGS_KEY]: set }, { saved: '2026-12-04T10:30:00.000Z' })).saved === S.savedWhen('2026-12-04T10:30:00.000Z'));

  // write
  const full = S.readSave(fileOf(FX.seeded));
  const fresh = memStore({});
  const w1 = S.writeSave(fresh, full.write);
  check('round trip: build -> read -> write into an empty storage gives every key back exactly (the career flag too)',
    full.ok && full.n === 6 && w1 && same(fresh.dump(), Object.fromEntries(Object.entries(FX.seeded).sort())), Object.keys(fresh.dump()).length + ' keys');
  const before = Object.assign({}, FX.other, { [UNSEEN_KEY]: '1', 'not.ours': 'left' });
  delete before[T.TEAMS_KEY];                          // one key absent before: must stay absent
  const plan = S.readSave(fileOf(FX.seeded)).write;   // career, flag, cup, records, teams, settings, keys
  const outs = [];
  for (const failAt of [1, 2, 3, 4, 6]) {
    const ms = memStore(before, failAt);
    const ok = S.writeSave(ms, plan);
    outs.push({ failAt, ok, same: same(ms.dump(), Object.fromEntries(Object.entries(before).sort())) });
  }
  check('writeSave: a storage whose setItem throws on the 3rd key (and the 1st, 2nd, 4th, 6th) is left exactly as before: written keys put back, a key absent before removed again',
    outs.every((o) => o.ok === false && o.same), JSON.stringify(outs));
  const ro = memStore(before);
  ro.getItem = () => { throw new Error('blocked'); };
  const roBefore = ro.dump();
  check('writeSave: storage that cannot be read writes nothing (false); no storage -> false',
    S.writeSave(ro, plan) === false && same(ro.dump(), roBefore) && S.writeSave(null, plan) === false);
  const kept = memStore({ [SETTINGS_KEY]: '{"v":1}', [K.KEYS_KEY]: FX.seeded[K.KEYS_KEY], 'x.y': 'z' });
  const part = S.readSave(fileOf({ [CAREER_KEY]: car, [SETTINGS_KEY]: set }));
  const w2 = S.writeSave(kept, part.write);
  check('writeSave: only the keys that passed are written; keys not in the file are kept as they are',
    w2 && kept.m.get(CAREER_KEY) === car && kept.m.get(SETTINGS_KEY) === set && kept.m.get(K.KEYS_KEY) === FX.seeded[K.KEYS_KEY] && kept.m.get('x.y') === 'z' && !kept.m.has(UNSEEN_KEY));

  // what is stored now
  const ob = S.onBrowser(memStore(Object.assign({}, FX.seeded, { [T.TEAMS_KEY]: 'broken' })));
  check('onBrowser: one line per item (not the flag): what is stored, NONE-style words when absent, DAMAGED when it fails its decoder; blocked or no storage -> blocked',
    !ob.blocked && ob.lines.length === 8 && ob.lines[0].sum === 'FENWICK ATHLETIC - SEASON 1' && ob.lines[2].state === 'absent' && ob.lines[3].sum === '2 MATCHES, 1 ACHIEVEMENT' && ob.lines[4].state === 'damaged' &&
    ob.lines[6].sum === '1 KEY CHANGED' && S.onBrowser(memStore({})).lines.every((l) => l.state === 'absent') &&
    S.onBrowser(thrower).blocked === true && S.onBrowser(null).blocked === true, JSON.stringify(ob.lines.map((l) => l.sum)));

  // fuzz: never throws, never lets a bad value through
  let seed = 99, bad = 0;
  const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  const base = fileOf({ [SETTINGS_KEY]: set, [K.KEYS_KEY]: FX.seeded[K.KEYS_KEY], [T.TEAMS_KEY]: FX.seeded[T.TEAMS_KEY] });
  for (let i = 0; i < 2000; i++) {
    const a = base.split('');
    const n = 1 + Math.floor(rnd() * 4);
    for (let j = 0; j < n; j++) a[Math.floor(rnd() * a.length)] = String.fromCharCode(32 + Math.floor(rnd() * 95));
    try {
      const r = S.readSave(a.join(''));
      if (r.ok) for (const [k, v] of r.write) { const it = S.SAVE_ITEMS.find((x) => x.key === k); if (v !== null && it.check(v) === null) bad++; }
    } catch (e) { bad++; }
  }
  check('readSave fuzz: 2000 mutated files never throw and never pass a value its decoder refuses', bad === 0, `${bad} bad`);
}

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(URL); if (r.ok) return; } catch (e) { /* not yet */ }
    await sleep(100);
  }
  throw new Error('http.server did not start');
}

// ---- the game -------------------------------------------------------------------------------------
const allPals = [];
const errors = [], badRequests = [];

async function openPage(browser, tag, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 720 }, acceptDownloads: true }, opts || {}));
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`[${tag}] ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${tag}] ${e}`));
  page.on('requestfailed', (r) => badRequests.push(`[${tag}] ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400) badRequests.push(`[${tag}] ${r.status()} ${r.url()}`); });
  const P = { ctx, page, tag, shot: 0, choosers: 0 };
  // every file chooser is counted (and intercepted: none opens a real dialog)
  page.on('filechooser', () => { P.choosers++; });
  P.press = async (key, n = 1, ms = 60) => {
    for (let i = 0; i < n; i++) {
      const f0 = await page.evaluate(() => (window.__pf ? __pf.app.frames : -1)).catch(() => -1);
      await page.keyboard.press(key);
      if (f0 >= 0) await page.waitForFunction((f) => !window.__pf || __pf.app.frames >= f + 2, f0, { timeout: 5000 }).catch(() => {});
      await sleep(ms);
    }
  };
  P.frames = async (n) => {
    const f0 = await page.evaluate(() => __pf.app.frames);
    await page.waitForFunction((f) => __pf.app.frames >= f, f0 + n, { timeout: 10000 });
  };
  P.boot = () => page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 20000 });
  P.reload = async () => { await page.reload(); await P.boot(); };
  P.pal = async (label) => {
    const r = await frameRecord(page, `${tag}-${label}`);
    allPals.push(r);
    await page.screenshot({ path: resolve(OUT, `${tag}-${String(P.shot++).padStart(2, '0')}-${label}.png`) });
    return r;
  };
  P.sv = () => page.evaluate(() => {
    const u = __pf.extras.ui;
    return {
      app: __pf.app.screen, screen: u.screen, sel: u.saveSel, planSel: u.planSel, msg: u.msg && u.now < u.msgUntil ? u.msg : '',
      blocked: u.saveInfo ? u.saveInfo.blocked : null, lines: u.saveInfo ? u.saveInfo.lines.map((l) => [l.item.label, l.state, l.sum]) : [],
      plan: u.plan ? { n: u.plan.n, items: u.plan.items.map((i) => [i.item.label, i.state, i.sum]), keys: u.plan.write.map((w) => w[0]) } : null,
      name: u.planName, when: u.planWhen, restarting: u.restarting, hook: __pf.input.onActivate !== null, reading: u.reading,
    };
  });
  P.store = () => page.evaluate(() => {
    const o = {};
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); }
    return Object.fromEntries(Object.entries(o).sort());
  });
  P.seed = async (data) => {
    await page.evaluate((d) => { localStorage.clear(); for (const k of Object.keys(d)) localStorage.setItem(k, d[k]); }, data);
    await P.reload();
  };
  // title -> EXTRAS -> SAVES
  P.toSaves = async () => {
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.EXTRAS);
    await P.frames(2);
    await P.press('Enter');
    await toExtrasRow(page, P.press, 'saves');
    await P.press('Enter');
    return P.sv();
  };
  // after a file is handed over: the confirm screen, or a message
  P.settle = async () => {
    await page.waitForFunction(() => { const u = __pf.extras.ui; return u.screen === 'import' || (u.msg && u.now < u.msgUntil); }, null, { timeout: 10000 });
    await P.frames(2);
    return P.sv();
  };
  // ENTER on the selected row (IMPORT) and a file for the chooser it opens
  P.importKey = async (file) => {
    const [ch] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), page.keyboard.press('Enter')]);
    await ch.setFiles(file);
    return { ch, s: await P.settle() };
  };
  // a press that reloads the page, then the boot
  P.reloadBy = async (fn) => {
    const load = page.waitForEvent('load', { timeout: 20000 });
    await fn();
    await load;
    await P.boot();
  };
  // a view point (the view presented last) -> CSS pixels
  P.css = (x, y) => page.evaluate(([vx, vy]) => {
    const r = __pf.renderer, c = r.canvas, rc = c.getBoundingClientRect(), k = rc.width / c.width;
    return { x: rc.left + (r.viewX + vx * r.viewScale) * k, y: rc.top + (r.viewY + vy * r.viewScale) * k };
  }, [x, y]);
  // a file dropped on the page (made in the page: name, text or a size in bytes); the message
  // up now is cleared first (settle() waits for the next one)
  P.drop = (name, text, size) => page.evaluate(([n, t, sz]) => {
    __pf.extras.ui.msg = '';
    const dt = new DataTransfer();
    dt.items.add(new File([sz ? new Uint8Array(sz) : t], n, { type: 'application/json' }));
    const over = new DragEvent('dragover', { dataTransfer: dt, cancelable: true, bubbles: true });
    window.dispatchEvent(over);
    const ev = new DragEvent('drop', { dataTransfer: dt, cancelable: true, bubbles: true });
    window.dispatchEvent(ev);
    return { over: over.defaultPrevented, drop: ev.defaultPrevented };
  }, [name, text, size || 0]);
  await page.goto(URL);
  await P.boot();
  return P;
}

const buf = (name, text, mimeType) => ({ name, mimeType: mimeType || 'application/json', buffer: Buffer.from(text, 'utf8') });

async function runSuite(browser) {
  const want = Object.fromEntries(Object.entries(FX.seeded).sort());
  let exported = '', exportedText = '';

  // ---- a seeded browser: ON THIS BROWSER and EXPORT -------------------------------------------------
  {
    const A = await openPage(browser, 'seeded');
    const page = A.page;
    await A.seed(FX.seeded);
    // the EXTRAS menu: SAVES is a real row now (PALE, not the placeholder's SLATE)
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.EXTRAS);
    await A.frames(2);
    await A.press('Enter');
    await toExtrasRow(page, A.press, 'saves');
    await A.pal('extras-menu-saves');
    const help = await page.evaluate(() => { const u = __pf.extras.ui; return u.rows[u.sel].help + '|' + (u.rows[u.sel].soon ? 'soon' : ''); });
    await A.press('Enter');
    const s = await A.sv();
    await A.pal('saves');
    const texts = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s));
    check('EXTRAS -> SAVES opens the SAVES screen (EXPORT SAVE FILE, IMPORT SAVE FILE, EXPORT selected, the help line); no longer COMING SOON',
      s.app === 4 && s.screen === 'saves' && s.sel === 0 && help === 'MOVE YOUR SAVES TO ANOTHER BROWSER, OR BACK THEM UP|' &&
      texts.includes('EXPORT SAVE FILE') && texts.includes('IMPORT SAVE FILE') && texts.includes('DOWNLOAD EVERYTHING BELOW AS ONE .JSON FILE') && texts.includes('ON THIS BROWSER') && s.hook,
      `${s.screen} ${help}`);
    check('ON THIS BROWSER: the career (club, season), the cup under way, the records\' matches, the edited club, the settings and the custom keys',
      same(s.lines, [['CAREER', 'saved', 'FENWICK ATHLETIC - SEASON 1'], ['SUMMER CUP', 'saved', 'NEXT: MATCHDAY 2'], ['NATIONS CUP', 'absent', 'NO CUP UNDER WAY'], ['RECORDS', 'saved', '2 MATCHES, 1 ACHIEVEMENT'],
        ['TEAMS', 'saved', '1 CLUB EDITED'], ['SETTINGS', 'saved', '3 SETTINGS CHANGED'], ['CONTROLS', 'saved', '1 KEY CHANGED'], ['MOMENTS', 'absent', 'NONE PLAYED YET']]), JSON.stringify(s.lines));
    // EXPORT: a download
    const expName = await page.evaluate(() => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return `floodlight-fives-save-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.json`; });
    const dlP = page.waitForEvent('download', { timeout: 15000 });
    await A.press('Enter');
    const dl = await dlP;
    exported = resolve(OUT, 'exported-save.json');
    await dl.saveAs(exported);
    exportedText = readFileSync(exported, 'utf8');
    let file = null;
    try { file = JSON.parse(exportedText); } catch (e) { file = null; }
    const e1 = await A.sv();
    await A.pal('saves-exported');
    check('EXPORT downloads floodlight-fives-save-<today>.json (the local date): it parses, game floodlight-fives, format 1, a saved time, the seven keys\' raw strings exactly',
      dl.suggestedFilename() === expName && file && file.game === 'floodlight-fives' && file.format === 1 && Number.isFinite(Date.parse(file.saved)) &&
      same(Object.fromEntries(Object.entries(file.data).sort()), want), `${dl.suggestedFilename()} (want ${expName}), ${file ? Object.keys(file.data).length : 'no'} keys`);
    check('EXPORT says what was saved: SAVED 6 ITEMS TO YOUR DOWNLOADS; storage untouched', e1.msg === 'SAVED 6 ITEMS TO YOUR DOWNLOADS' && same(await A.store(), want), e1.msg);
    // a damaged key: shown, and left out of the export
    await page.evaluate((k) => localStorage.setItem(k, '{"v":1,"bad":1}'), R.RECORDS_KEY);
    await A.press('Escape');
    await A.press('Enter');
    const d1 = await A.sv();
    await A.pal('saves-damaged-records');
    const dlP2 = page.waitForEvent('download', { timeout: 15000 });
    await A.press('Enter');
    const dl2 = await dlP2;
    const p2 = resolve(OUT, 'exported-damaged.json');
    await dl2.saveAs(p2);
    const f2 = JSON.parse(readFileSync(p2, 'utf8'));
    const d2 = await A.sv();
    check('a damaged stored key shows DAMAGED on SAVES and is left out of the export (SAVED 5 ITEMS)',
      d1.lines[3][1] === 'damaged' && !(R.RECORDS_KEY in f2.data) && Object.keys(f2.data).length === 6 && d2.msg === 'SAVED 5 ITEMS TO YOUR DOWNLOADS', `${d1.lines[3]} / ${d2.msg}`);
    // ESC back to EXTRAS (on SAVES); the hook goes with the screen
    await A.press('Escape');
    const back = await page.evaluate(() => ({ s: __pf.extras.screen, sel: __pf.extras.ui.sel, hook: __pf.input.onActivate !== null }));
    const savesRow = await extrasRow(page, 'saves');
    await A.press('Escape');
    const t = await page.evaluate(() => ({ app: __pf.app.screen, hook: __pf.input.onActivate !== null }));
    check('ESC: SAVES -> EXTRAS (on SAVES) -> title; the press-time hook only while SAVES is open',
      back.s === 'menu' && back.sel === savesRow && !back.hook && t.app === 0 && !t.hook, JSON.stringify([back, t]));
    await A.ctx.close();
  }

  // ---- a fresh browser: an empty export, the pad, IMPORT by ENTER, CANCEL, IMPORT AND RESTART -------
  {
    const B = await openPage(browser, 'fresh');
    const page = B.page;
    await page.evaluate(() => localStorage.clear());
    await B.reload();
    const s0 = await B.toSaves();
    await B.pal('saves-empty');
    check('nothing stored: ON THIS BROWSER says so for every item',
      s0.screen === 'saves' && same(s0.lines.map((l) => l[1]), ['absent', 'absent', 'absent', 'absent', 'absent', 'absent', 'absent', 'absent']) &&
      same(s0.lines.map((l) => l[2]), ['NO CAREER', 'NO CUP UNDER WAY', 'NO CUP UNDER WAY', 'NONE YET', 'NO CLUB EDITED', 'ALL AT THE DEFAULTS', 'THE DEFAULT KEYS', 'NONE PLAYED YET']), JSON.stringify(s0.lines));
    const dlP = page.waitForEvent('download', { timeout: 15000 });
    await B.press('Enter');
    const dl = await dlP;
    const pe = resolve(OUT, 'exported-empty.json');
    await dl.saveAs(pe);
    const fe = JSON.parse(readFileSync(pe, 'utf8'));
    const e0 = await B.sv();
    await B.pal('saves-exported-empty');
    check('EXPORT with nothing stored still downloads a valid file (empty data) and says so',
      fe.game === 'floodlight-fives' && fe.format === 1 && same(fe.data, {}) && e0.msg === 'NOTHING STORED YET - SAVED AN EMPTY SAVE FILE', e0.msg);
    // IMPORT selected; a pad's A (no user event: no chooser)
    await B.press('ArrowDown');
    await B.pal('saves-import-row');
    const c0 = B.choosers;
    await page.evaluate(() => { __pf.input.ui[4] = 1; });       // UI.OK, as a pad's A sets it
    await B.frames(3);
    const pa = await B.sv();
    await B.pal('saves-pad-a');
    check('a pad\'s A on IMPORT cannot open a file chooser: PRESS ENTER OR TAP IMPORT TO CHOOSE A FILE',
      pa.sel === 1 && pa.msg === 'PRESS ENTER OR TAP IMPORT TO CHOOSE A FILE' && B.choosers === c0 && pa.screen === 'saves', pa.msg);
    // ENTER opens the chooser inside the key press
    const { ch, s: c1 } = await B.importKey(exported);
    const acc = await ch.element().evaluate((el) => ({ accept: el.accept, type: el.type, display: getComputedStyle(el).display, multiple: el.multiple }));
    await B.pal('import-confirm');
    check('ENTER on IMPORT opens the file chooser from the key press (a single .json file: accept .json,application/json; a hidden input that is not display:none)',
      B.choosers === c0 + 1 && !ch.isMultiple() && acc.accept === '.json,application/json' && acc.type === 'file' && acc.display !== 'none', JSON.stringify(acc));
    check('the confirm screen: the file named in the header, when it was made, one line per item (REPLACE, with what it holds), CANCEL selected first; nothing written yet',
      c1.screen === 'import' && c1.planSel === 1 && c1.name === 'EXPORTED-SAVE.JSON' && c1.when.startsWith('THIS SAVE FILE WAS MADE ON ') && c1.plan.n === 6 &&
      same(c1.plan.items.map((i) => i[1]), ['replace', 'replace', 'absent', 'replace', 'replace', 'replace', 'replace', 'absent']) && c1.plan.items[0][2] === 'FENWICK ATHLETIC - SEASON 1' &&   // (NATIONS CUP and MOMENTS: not in this file, kept)
      c1.plan.keys.length === 7 && same(await B.store(), {}), JSON.stringify(c1.plan));
    // CANCEL (selected first): nothing changes
    await B.press('Enter');
    const cn = await B.sv();
    await B.pal('saves-import-cancelled');
    check('CANCEL (ENTER at once) changes nothing: back on SAVES, NOTHING CHANGED, storage still empty',
      cn.screen === 'saves' && cn.msg === 'NOTHING CHANGED' && same(await B.store(), {}), cn.msg);
    // ESC is CANCEL
    await B.importKey(exported);
    await B.press('Escape');
    const es = await B.sv();
    check('ESC on the confirm screen is CANCEL: nothing changes', es.screen === 'saves' && es.msg === 'NOTHING CHANGED' && same(await B.store(), {}), es.msg);
    // IMPORT AND RESTART
    await B.importKey(exported);
    await B.press('ArrowUp');
    const go = await B.sv();
    await B.pal('import-confirm-go');
    await page.evaluate(() => { window.__beforeImport = true; });
    await B.reloadBy(() => page.keyboard.press('Enter'));
    const after = await B.store();
    const g = await page.evaluate(async () => {
      const K = await import('./src/keys.js');
      const T = await import('./src/teams/teams.js');
      return { reloaded: window.__beforeImport !== true, music: __pf.settings.music, commentary: __pf.settings.commentary, diff: __pf.app.diff,
        p1: K.currentKeys().p1, rec: __pf.records().modes['1p'], club0: T.loadEdits(localStorage).clubs[0].name };
    });
    check('IMPORT AND RESTART writes the keys exactly as they came (the career flag too) and restarts the page',
      go.planSel === 0 && g.reloaded && same(after, want), `${Object.keys(after).length} keys, reloaded ${g.reloaded}`);
    check('after the restart: the settings (MUSIC 3, COMMENTARY OFF, difficulty HARD), the keys (P1 SHOOT on X), the records (2 matches) and the club edit are in the game',
      g.music === 3 && g.commentary === false && g.diff === 3 && g.p1[5] === 'KeyX' && g.rec.p === 2 && g.rec.w === 1 && g.club0 === 'SAVE TEST FC', JSON.stringify(g));
    // career: CONTINUE with the same club and season
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.CAREER);
    await B.frames(2);
    await B.press('Enter');
    const cr = await page.evaluate(() => { const u = __pf.career.ui; return { screen: __pf.career.screen, items: u.rootItems.map((i) => i.id), club: u.saved && u.saved.userClub, season: u.saved && u.saved.season }; });
    await B.pal('career-after-import');
    check('after the restart the career CONTINUE is there with the same club and season',
      cr.screen === 'root' && cr.items[0] === 'continue' && cr.club === FX.club && cr.season === FX.season, JSON.stringify(cr));
    await B.press('Escape');
    await page.evaluate((r) => { __pf.title(); __pf.app.menu = r; }, ROW.CUP);
    await B.frames(2);
    await B.press('Enter');
    const cu = await page.evaluate(() => ({ round: __pf.tournament.state ? __pf.tournament.state.round : -1 }));
    check('after the restart the SUMMER CUP under way is there (round 2 next)', cu.round === 1, JSON.stringify(cu));
    await page.evaluate(() => __pf.title());
    await B.frames(2);

    // ---- refusals: nothing changes, the reason is shown --------------------------------------------
    const ref = [
      ['refuse-foreign', buf('other-game.json', '{"game":"another-game","format":1,"data":{}}'), S.WHY.foreign],
      ['refuse-text', buf('notes.txt', 'these are my notes, not a save', 'text/plain'), S.WHY.json],
      ['refuse-format', buf('future.json', '{"game":"floodlight-fives","format":2,"data":{}}'), S.WHY.foreign],
      ['refuse-nodata', buf('empty.json', '{"game":"floodlight-fives","format":1}'), S.WHY.noData],
      ['refuse-nothing', buf('useless.json', fileOf({ [R.RECORDS_KEY]: 'x', 'some.thing': 'y' })), S.WHY.nothing],
    ];
    const rs = [];
    await B.toSaves();
    await B.press('ArrowDown');
    for (const [label, file, why] of ref) {
      const { s } = await B.importKey(file);
      await B.pal(label);
      rs.push({ label, ok: s.screen === 'saves' && s.msg === why, msg: s.msg });
    }
    check('refused files (a foreign JSON file, a text file, another format, no data, nothing usable) each say why, stay on SAVES and change nothing',
      rs.every((r) => r.ok) && same(await B.store(), want), rs.filter((r) => !r.ok).map((r) => `${r.label}: ${r.msg}`).join(' | '));
    // too big: refused before it is read (dropped: a 9 MB file made in the page)
    const big = await B.drop('huge.json', '', S.MAX_FILE_BYTES + 1024);
    const bs = await B.settle();
    await B.pal('refuse-too-big');
    check('a file over 8 MB is refused before it is read: THAT FILE IS TOO BIG FOR A SAVE FILE (OVER 8 MB)',
      big.drop && bs.msg === S.WHY.big && bs.screen === 'saves' && same(await B.store(), want), bs.msg);
    // a dropped valid file: the same path as a chosen one (the confirm screen); CANCEL
    const dropOk = await B.drop('dropped.json', exportedText);
    const ds = await B.settle();
    await B.pal('import-confirm-dropped');
    await B.press('Escape');
    // a drop off the SAVES screens is not taken (the browser keeps its own behaviour)
    await B.press('Escape');
    const offSaves = await B.drop('dropped.json', exportedText);
    await B.frames(3);
    const os = await B.sv();
    check('a .json file dropped on the page while SAVES is open goes the same way (the confirm screen); off SAVES a drop is not taken',
      dropOk.over && dropOk.drop && ds.screen === 'import' && ds.name === 'DROPPED.JSON' && ds.plan.n === 6 && !offSaves.drop && !offSaves.over && os.screen === 'menu',
      JSON.stringify([dropOk, ds.screen, offSaves, os.screen]));
    // a damaged key: DAMAGED - SKIPPED, the rest imports
    await B.press('Enter');
    await B.press('ArrowDown');
    const newSet = encodeSettings(Object.assign(defaultSettings(), { music: 9 }));
    const damaged = fileOf(Object.assign({}, FX.seeded, { [R.RECORDS_KEY]: '{"v":1,"modes":"lots"}', [SETTINGS_KEY]: newSet }));
    const { s: dm } = await B.importKey(buf('damaged.json', damaged));
    await B.pal('import-confirm-damaged');
    const texts = await page.evaluate(() => __pf.layout().items.filter((i) => i.k === 't').map((i) => i.s));
    check('a file with one damaged key: the confirm screen says DAMAGED - SKIPPED for it (and what this browser keeps), REPLACE for the rest',
      dm.screen === 'import' && dm.plan.n === 5 && dm.plan.items[3][0] === 'RECORDS' && dm.plan.items[3][1] === 'damaged' && texts.includes('DAMAGED - SKIPPED') &&
      texts.includes('2 MATCHES, 1 ACHIEVEMENT') && texts.includes('5 ITEMS WILL BE REPLACED, THEN THE GAME RESTARTS'), JSON.stringify(dm.plan.items));
    await B.press('ArrowUp');
    await B.reloadBy(() => page.keyboard.press('Enter'));
    const da = await B.store();
    check('...and IMPORT AND RESTART imports the rest: the new settings (MUSIC 9), the records kept as they were',
      da[SETTINGS_KEY] === newSet && da[R.RECORDS_KEY] === FX.seeded[R.RECORDS_KEY] && da[CAREER_KEY] === FX.seeded[CAREER_KEY] &&
      (await page.evaluate(() => __pf.settings.music)) === 9, `music ${await page.evaluate(() => __pf.settings.music)}`);

    // ---- a write that fails half-way: everything put back, no restart -----------------------------
    await B.seed(FX.seeded);
    const before = await B.store();
    await B.toSaves();
    await B.press('ArrowDown');
    const other = fileOf(FX.other);       // no career flag: the flag would be removed with the career
    await B.importKey(buf('other.json', other));
    await B.press('ArrowUp');
    await page.evaluate(() => {
      window.__noReload = true;
      window.__setItem = Storage.prototype.setItem;
      let n = 0;
      Storage.prototype.setItem = function (k, v) { if (++n === 3) throw new Error('QuotaExceededError'); return window.__setItem.call(this, k, v); };
    });
    await B.press('Enter');
    await B.frames(3);
    const wf = await B.sv();
    await page.evaluate(() => { Storage.prototype.setItem = window.__setItem; });
    await B.pal('import-write-failed');
    check('a write that throws on the 3rd key: every key put back (the career, the removed career flag, the cup), COULD NOT SAVE (STORAGE BLOCKED), no restart',
      wf.msg === 'COULD NOT SAVE (STORAGE BLOCKED)' && wf.screen === 'saves' && !wf.restarting && same(await B.store(), before) &&
      (await page.evaluate(() => window.__noReload === true)), wf.msg);

    // ---- storage blocked when SAVES opens ----------------------------------------------------------
    await page.evaluate(() => { __pf.title(); window.__getItem = Storage.prototype.getItem; Storage.prototype.getItem = function () { throw new Error('blocked'); }; });
    const bl = await B.toSaves();
    await B.pal('saves-blocked');
    await B.press('Enter');
    const be = await B.sv();
    await B.pal('saves-blocked-export');
    await B.press('ArrowDown');
    const c2 = B.choosers;
    await B.press('Enter');
    const bi = await B.sv();
    await B.pal('saves-blocked-import');
    await page.evaluate(() => { Storage.prototype.getItem = window.__getItem; });
    check('storage blocked when SAVES opens: the screen says STORAGE BLOCKED; EXPORT says STORAGE BLOCKED - NOTHING TO SAVE; IMPORT opens no chooser and says STORAGE BLOCKED',
      bl.blocked === true && be.msg === 'STORAGE BLOCKED - NOTHING TO SAVE' && bi.msg === 'STORAGE BLOCKED - NOTHING CAN BE IMPORTED' && B.choosers === c2 &&
      (await page.evaluate(() => __pf.layout().items.some((i) => i.k === 't' && i.s === 'STORAGE BLOCKED'))), `${be.msg} / ${bi.msg}`);
    await B.press('Escape');
    await B.ctx.close();
  }

  // ---- a phone: taps ----------------------------------------------------------------------------------
  {
    const C = await openPage(browser, 'touch', { viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
    const page = C.page;
    await page.evaluate(() => localStorage.clear());
    await C.reload();
    await C.toSaves();
    await C.frames(2);
    // EXPORT selected: a tap on the IMPORT row opens the chooser inside the touch's own event
    const at = await C.css(200, 53);
    const c0 = C.choosers;
    const [ch] = await Promise.all([page.waitForEvent('filechooser', { timeout: 10000 }), page.touchscreen.tap(at.x, at.y)]);
    const t1 = await C.sv();
    await ch.setFiles(exported);
    const t2 = await C.settle();
    await C.pal('touch-import-confirm');
    check('touch: a tap on the IMPORT row (EXPORT selected) opens the file chooser at once, from the tap; the cursor moves to IMPORT; the confirm screen follows',
      C.choosers === c0 + 1 && t1.sel === 1 && t2.screen === 'import' && t2.planSel === 1 && t2.plan.n === 6, JSON.stringify([C.choosers - c0, t1.sel, t2.screen]));
    const touchOn = await page.evaluate(() => __pf.touch.visible);
    // the confirm screen by taps: IMPORT AND RESTART (first tap selects it, the second confirms)
    const go = await C.css(200, 159);
    await page.touchscreen.tap(go.x, go.y);
    await C.frames(4);
    const t3 = await C.sv();
    await C.pal('touch-import-go');
    check('touch: the confirm screen\'s choices tap (a tap selects IMPORT AND RESTART; nothing written yet); the BACK button shows',
      t3.screen === 'import' && t3.planSel === 0 && touchOn && same(await C.store(), {}), JSON.stringify([t3.planSel, touchOn]));
    await C.reloadBy(() => page.touchscreen.tap(go.x, go.y));
    const ta = await C.store();
    check('touch: a second tap imports and restarts; every key restored', same(ta, want), `${Object.keys(ta).length} keys`);
    // a tap on EXPORT (selected) downloads
    await C.toSaves();
    await C.frames(2);
    const ex = await C.css(200, 35);
    const dlP = page.waitForEvent('download', { timeout: 15000 });
    await page.touchscreen.tap(ex.x, ex.y);
    const dl = await dlP;
    await C.frames(3);
    const t4 = await C.sv();
    await C.pal('touch-exported');
    check('touch: a tap on EXPORT downloads the file (SAVED 6 ITEMS)', /^floodlight-fives-save-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()) && t4.msg === 'SAVED 6 ITEMS TO YOUR DOWNLOADS', t4.msg);
    await C.ctx.close();
  }

  const bad = allPals.filter((p) => p.off > 0);
  check(`every screen palette-exact (${allPals.length} screens)`, bad.length === 0, bad.map((p) => `${p.label}: ${p.off}`).join(', '));
  frameSummary(allPals, check);
  check('zero console errors', errors.length === 0, errors.slice(0, 5).join(' | '));
  check('zero failed requests', badRequests.length === 0, badRequests.slice(0, 5).join(' | '));
}

const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
let browser;
try {
  await waitForServer();
  browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--autoplay-policy=no-user-gesture-required', '--disable-background-timer-throttling'],
  });
  await runSuite(browser);
} catch (e) {
  failed++;
  console.error('playtest_saves crashed:', e);
} finally {
  if (browser) await browser.close();
  server.kill();
}
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} checks passed; screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
