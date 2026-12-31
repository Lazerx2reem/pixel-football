// Online play test (docs/specs/phase5-reach.md, 5.2). Starts the game server on 127.0.0.1:8157
// ONLY (never another address), and checks:
//   - its static serving (the game's files, nothing else) and the WebSocket handshake (bad
//     requests refused), rooms and relaying with raw Node clients;
//   - two Playwright pages, host and guest: EXTRAS -> ONLINE, HOST shows a code, JOIN takes it
//     (a wrong code first; the guest's menu by touch), both pick a club, the shared match-up
//     (the host's weather reaches the guest), a short match: the guest's keys move team 1 on
//     the host, the guest sees the same score and clock, a goal and its replay reach the guest,
//     HOST PAUSED, full time, the rematch, nothing recorded, no per-frame allocation on the
//     host; the guest leaving (host: OPPONENT LEFT) and the host leaving (guest: OPPONENT LEFT);
//   - a page not served by the game server (python's http.server on 127.0.0.1:8158): START
//     THE GAME WITH NPM RUN SERVER;
//   - the server stopping cleanly (SIGTERM: exit 0, port closed, a waiting host told).
//   (6.9, docs/specs/phase6-9-online.md:)
//   - the mode step (VERSUS / TOGETHER VS CPU: the host chooses, the guest's screen follows);
//   - a shoot-out (the host's SHOOT-OUTS on, a level match): the guest takes its side's kick
//     and keeps goal through its own keys, the result on both;
//   - fouls (the host's FOULS on): the FREE KICK call on the guest, a penalty the guest takes
//     and one it keeps, through its keys;
//   - TOGETHER VS CPU: the lobby on both screens (the host picks both clubs), a co-op match
//     (the guest's keys move P2's player on the host, the host's P1's; the guest's YELLOW
//     marker), the co-op result on both;
//   - the protocol check: a page with another number, an older build hosting (a raw client:
//     no hi, its hello first) and one joining (silent): UPDATE THE GAME ON BOTH COMPUTERS.
//   (7.1, docs/specs/phase7-online-anywhere.md:)
//   - every page gets window.__pfRelay (an init script), so no test ever reaches the real cloud
//     relay: by default a closed port on 127.0.0.1;
//   - the server's role in the URL (/ws?host, /ws?join=CODE: refusals close the socket) next to
//     the in-band form, and the game's ping answered {"t":"pong"}, never passed on;
//   - the LAN server's pages: their own /ws first (viaCloud false, the guest 0.1 s behind);
//   - the static site + a separate relay: both pages on python's server (8158), __pfRelay the
//     test's server (8157): the cloud host lobby (YOUR FRIEND OPENS + the page's address), PING,
//     the version check, VERSUS to a short match (snapshots and input flowing, the guest 0.15 s
//     behind), OPPONENT LEFT;
//   - a page at https://lazerx2reem.github.io/pixel-football/ (served from this folder by a
//     Playwright route, nothing leaves the computer): its own /ws never tried, the address line
//     LAZERX2REEM.GITHUB.IO/PIXEL-FOOTBALL, and with the relay unreachable CAN'T REACH THE GAME SERVER;
//   - no relay reachable on a python page: CAN'T REACH (and npm run server); no cloud set at all
//     (__pfRelay ''): START THE GAME WITH NPM RUN SERVER as before.
//   (7.2, docs/specs/phase7-2-rollback.md: rollback, the default ONLINE_MODE:)
//   - both computers run the match (the start says rb; the match's own slots on both);
//   - the guest's keys reach the host's match as inputs (RIGHT held, one PASS tap = one press on
//     both computers' logs); each player's own input shows on their own screen within 2 ticks;
//   - goals, replays (each computer plays its own, every frame of it confirmed; a skip on one
//     ends both), HOST PAUSED (the guest holds), shoot-outs, fouls and co-op with the inputs
//     going both ways; no desyncs in natural play; no per-frame allocation on the host with the
//     guest playing (rollbacks and all); at most about 60 input messages a second each way;
//   - the snapshot mode (ONLINE_MODE 'snap', __pf.app.onlineMode) still plays: snapshots and the
//     guest's input flowing.
//   (8.5, docs/specs/phase8-5-online-direct.md: the input delay, the direct link:)
//   - every page gets window.__pfIce (an init script): false (no direct link) for the flows above,
//     so they test the relay as before; [] (a direct link, no STUN server: this computer's own
//     addresses only, nothing leaves it) for the direct link's own flow;
//   - the input delay: the host's start carries it, both sessions use it, own input shows on own
//     screen the delay plus 1-2 ticks after it is read;
//   - the direct link: open and taken in the lobby (DIRECT n MS on both), a match whose inputs
//     all go by it (none through the relay, whose socket still carries the pause and the other
//     player leaving), no desync, corrections eased on screen with the match untouched, nothing
//     allocated per frame by the sending.
//   The test's own shortcuts (__pf.step, forceFoul, __pf.rb.edit / until) change the host's match
//   outside its inputs: a rebase, the guest takes the host's state.
// Replays and weather are off (init scripts) except where a check is about them.
//
//   node tools/online_test.mjs [outDir]        (default .playtest/online)

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frameRecord, frameSummary } from './frame_check.mjs';
import { ROW, toTitleRow, extrasRow } from './menu_rows.mjs';
import { OP, encodeFrame, FrameParser, acceptKey } from '../server/ws.mjs';
import { PROTOCOL } from '../src/online/net.js';
import { ROLLBACK_MAX, DELAY_MIN, DELAY_MAX } from '../src/online/rollback.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] || resolve(ROOT, '.playtest/online'));
// The server is bound to the loopback address only: this test never opens the game to the network.
const HOST = '127.0.0.1';
const PORT = 8157;
const PY_PORT = 8158;
if (HOST !== '127.0.0.1') throw new Error('the online test binds to 127.0.0.1 only');
const ORIGIN = `http://${HOST}:${PORT}`;
const URL = `${ORIGIN}/index.html?debug=1`;
const CODE_RE = /^[ACDEFGHJKMNPRTWXYZ]{4}$/;
// The cloud relay in tests: never the real one. CLOSED_PORT has nothing listening (checked at
// the start); RELAY is the test's own server, used as a separate relay by pages served elsewhere.
const CLOSED_PORT = 8156;
const NO_RELAY = `ws://${HOST}:${CLOSED_PORT}/ws`;
const RELAY = `ws://${HOST}:${PORT}/ws`;
const PY_ORIGIN = `http://${HOST}:${PY_PORT}`;
const PY_URL = `${PY_ORIGIN}/index.html?debug=1`;
const PAGES_ORIGIN = 'https://lazerx2reem.github.io';
const PAGES_URL = `${PAGES_ORIGIN}/pixel-football/?debug=1`;
const PING_RE = /PING \d+ MS/;
const DIRECT_RE = /DIRECT \d+ MS/;
mkdirSync(OUT, { recursive: true });

const results = [];
let failed = 0;
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const f1 = (v) => (Math.round(v * 10) / 10).toFixed(1);

// ---- the server ----------------------------------------------------------------------------------
let server = null, serverOut = '', bannerEnd = -1, serverExit = null;
function startServer() {
  // pages served by python (8158) and the routed GitHub Pages copy use this server as their relay
  const args = ['server/server.mjs', '--host', HOST, '--port', String(PORT), '--allow-origin', `${PY_ORIGIN},${PAGES_ORIGIN}`];
  if (args[args.indexOf('--host') + 1] !== '127.0.0.1') throw new Error('refusing a non-loopback host');
  server = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => { serverOut += d.toString(); });
  server.stderr.on('data', (d) => { serverOut += d.toString(); });
  server.on('exit', (code, sig) => { serverExit = { code, sig }; });
  return new Promise((done, fail) => {
    const t0 = Date.now();
    const poll = () => {
      if (serverOut.includes('listening on')) { setTimeout(() => { bannerEnd = serverOut.length; done(); }, 200); return; }
      if (serverExit || Date.now() - t0 > 8000) { fail(new Error('the server did not start: ' + serverOut)); return; }
      setTimeout(poll, 50);
    };
    poll();
  });
}

// A raw HTTP request (the path sent exactly as given), for the handshake and path checks.
function raw(text) {
  return new Promise((done) => {
    const s = connect(PORT, HOST);
    let out = '';
    s.on('data', (d) => { out += d.toString('latin1'); });
    s.on('end', () => done(out));
    s.on('error', () => done(out || 'ERROR'));
    s.on('close', () => done(out));
    s.write(text);
    setTimeout(() => { s.destroy(); done(out); }, 1500);
  });
}
const status = (resp) => { const m = /^HTTP\/1\.1 (\d+)/.exec(resp); return m ? Number(m[1]) : 0; };

// A raw WebSocket client (masked frames from server/ws.mjs), for the room checks. path: '/ws'
// (the in-band form: host / join in the first message), '/ws?host' or '/ws?join=CODE'.
function wsClient(path = '/ws') {
  return new Promise((done, fail) => {
    const s = connect(PORT, HOST);
    const key = randomBytes(16).toString('base64');
    const c = { s, msgs: [], closed: false, closeCode: 0, accept: '' };
    const parser = new FrameParser({ requireMask: false });
    let head = Buffer.alloc(0), upgraded = false;
    s.on('data', (d) => {
      if (!upgraded) {
        head = Buffer.concat([head, d]);
        const i = head.indexOf('\r\n\r\n');
        if (i < 0) return;
        const h = head.subarray(0, i).toString();
        upgraded = true;
        if (!/^HTTP\/1\.1 101/.test(h)) { fail(new Error('no upgrade: ' + h)); return; }
        c.accept = (/Sec-WebSocket-Accept: (\S+)/i.exec(h) || [])[1] || '';
        c.acceptOk = c.accept === acceptKey(key);
        d = head.subarray(i + 4);
        done(c);
        if (!d.length) return;
      }
      try {
        for (const m of parser.push(d)) {
          if (m.op === OP.CLOSE) { c.closeCode = m.data.length >= 2 ? m.data.readUInt16BE(0) : 1005; continue; }
          if (m.op === OP.PING) { c.send(OP.PONG, m.data); continue; }
          c.msgs.push(m.op === OP.TEXT ? JSON.parse(m.text) : m.data);
        }
      } catch (e) { c.msgs.push({ t: 'parse-error' }); }
    });
    s.on('close', () => { c.closed = true; });
    s.on('error', () => { c.closed = true; });
    c.send = (op, data) => { if (!c.closed) s.write(encodeFrame(op, data, randomBytes(4))); };
    c.json = (o) => c.send(OP.TEXT, JSON.stringify(o));
    c.wait = async (pred, ms = 2000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) { const m = c.msgs.find(pred); if (m) return m; await sleep(20); }
      return null;
    };
    s.write(`GET ${path} HTTP/1.1\r\nHost: ${HOST}:${PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
      `Sec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nOrigin: ${ORIGIN}\r\n\r\n`);
  });
}

// ---- pages -----------------------------------------------------------------------------------------
function makeRun(page, tag) {
  const R = { page, tag, shot: 0, pals: [] };
  R.frames = async (n) => {
    const f0 = await page.evaluate(() => __pf.app.frames);
    await page.waitForFunction((f) => __pf.app.frames >= f, f0 + n, { timeout: 15000 });
  };
  R.press = async (key, n = 1, ms = 40) => {
    for (let i = 0; i < n; i++) {
      const f0 = await page.evaluate(() => (window.__pf ? __pf.app.frames : -1)).catch(() => -1);
      await page.keyboard.press(key);
      if (f0 >= 0) await page.waitForFunction((f) => !window.__pf || __pf.app.frames >= f + 2, f0, { timeout: 5000 }).catch(() => {});
      await sleep(ms);
    }
  };
  R.boot = () => page.waitForFunction(() => window.__pf && window.__pf.app.frames > 2, null, { timeout: 20000 });
  R.texts = () => page.evaluate(() => __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | '));
  R.litTexts = () => page.evaluate(() => {
    __pf.app.time = Math.floor(__pf.app.time) + 0.75;
    return __pf.layout().items.filter((x) => x.k === 't').map((x) => x.s).join(' | ');
  });
  R.ui = () => page.evaluate(() => {
    const o = __pf.online, u = o.ui, n = __pf.net;
    return { app: __pf.app.screen, screen: o.screen, sel: u.sel, role: u.role, picks: u.picks.slice(), league: u.league, row: u.row,
      code: u.code, guest: u.guest, weather: u.weather, time: u.time, vsRow: u.vsRow, wait: u.wait, lost: u.lost, coop: u.coop,
      status: n.status, netCode: n.code, why: n.why, urls: n.urls.slice(), peerLeft: n.peerLeft, mode: __pf.app.mode, online: __pf.app.online };
  });
  R.pal = async (label) => {
    const r = await frameRecord(page, `${tag}-${label}`);
    R.pals.push(r);
    const file = resolve(OUT, `${tag}-${String(R.shot++).padStart(2, '0')}-${label}.png`);
    await page.screenshot({ path: file });
    R.files = R.files || [];
    R.files.push(file);
    return r;
  };
  // Title row (a ROW value, tools/menu_rows.mjs) -> Enter
  R.title = async (row) => {
    await toTitleRow(page, R.press, row);
    await R.press('Enter');
  };
  // Title -> ONLINE
  R.toOnline = () => R.title(ROW.ONLINE);
  // on the ONLINE menu: the cursor to row (0 HOST, 1 JOIN, 2 BACK)
  R.onlineRow = async (row) => { const sel = (await R.ui()).sel; await R.press('ArrowDown', (row - sel + 3) % 3); };
  R.waitFor = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false);
  // the team under the cursor -> id (page: the two leagues, the countries' two; then row), on a pick screen
  R.pickTo = async (id) => {
    let u = await R.ui();
    if (u.league !== id >> 3) await R.press('ArrowRight', ((id >> 3) - u.league + 4) % 4);
    u = await R.ui();
    await R.press('ArrowDown', ((id & 7) - u.row + 8) % 8);
    u = await R.ui();
    return u.league * 8 + u.row === id;
  };
  // a tap at menu-view (400x225) coordinates
  R.tapMenu = async (x, y) => {
    const p = await page.evaluate(([x, y]) => {
      const r = __pf.renderer, dpr = window.devicePixelRatio || 1, rect = document.getElementById('game').getBoundingClientRect();
      return { x: rect.left + (r.mvx + (x + 0.5) * r.menuScale) / dpr, y: rect.top + (r.mvy + (y + 0.5) * r.menuScale) / dpr };
    }, [x, y]);
    await page.touchscreen.tap(p.x, p.y);
    await R.frames(4);
  };
  return R;
}

// A page in its own context. opts.relay: window.__pfRelay (default NO_RELAY, a closed port: no
// test ever reaches the real cloud relay); opts.pages: serve this folder as GitHub Pages would;
// opts.ice: window.__pfIce (default false: no direct link, the relay carries everything; []: a
// direct link with no STUN server, so no test ever reaches one).
async function newPage(browser, opts) {
  const o = Object.assign({}, opts || {});
  const relay = o.relay === undefined ? NO_RELAY : o.relay, pages = o.pages === true, ice = o.ice === undefined ? false : o.ice;
  delete o.relay; delete o.pages; delete o.ice;
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }, o));
  await ctx.addInitScript(([r, i]) => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; window.__pfRelay = r; window.__pfIce = i; }, [relay, ice]);
  if (pages) await routePages(ctx);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  return { ctx, page, errors };
}

// https://lazerx2reem.github.io/pixel-football/* answered from this folder (a Playwright route:
// nothing goes to the network); any other non-local request is refused.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
async function routePages(ctx) {
  await ctx.route('**/*', (route) => {
    const u = new globalThis.URL(route.request().url());
    if (u.origin === PAGES_ORIGIN && u.pathname.startsWith('/pixel-football/')) {
      let p = u.pathname.slice('/pixel-football/'.length) || 'index.html';
      const file = resolve(ROOT, p);
      if (!file.startsWith(ROOT + sep) || p.includes('..') || !existsSync(file) || !statSync(file).isFile()) return route.fulfill({ status: 404, body: 'Not found' });
      return route.fulfill({ status: 200, headers: { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream' }, body: readFileSync(file) });
    }
    if (u.hostname === HOST) return route.continue();
    return route.abort();
  });
}

// The match state on a page: the host's real match, or the guest's shadow.
const matchState = (page) => page.evaluate(() => {
  const m = __pf.match;
  return { state: m.state, time: m.time, half: m.half, score: Array.from(m.score), halfSeconds: m.halfSeconds, info: m.info.map((x) => x.name).join('-'),
    screen: __pf.app.screen, mode: __pf.app.mode, online: __pf.app.online, cond: __pf.weather.cond ? __pf.weather.cond.weather + '/' + __pf.weather.cond.time : 'none',
    hostPaused: __pf.app.hostPaused, guestMenu: __pf.app.guestMenu, replay: __pf.app.replay, guestReplay: __pf.guestRp.active,
    goals: __pf.app.rb ? __pf.rb.ev[3] : __pf.guestEvCount ? __pf.guestEvCount[3] : 0, rb: __pf.app.rb ? __pf.app.rb.mid : -1 };
});

// A goal for team 0 put in on the host (its no. 5 credited), stepped a few ticks at a time
// with frames between, so the snapshots carry every event.
// far: from further out, 43 ticks before it goes in (else 9). The edit is a rebase: a guest
// behind the host jumps to it and its replay recording starts again there, and a replay needs
// REPLAY.minTicks (30) of play before the goal. (Only tests rebase.)
async function hostGoal(R, far = false) {
  return R.page.evaluate(async (far) => {
    const { ST } = __pf, m = __pf.match, b = m.ball;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    let g = 0;
    const rb = __pf.app.rb !== null;
    if (rb) __pf.rb.until((m) => { m.skip = true; return m.state === ST.PLAY; }, 900);
    else while (m.state !== ST.PLAY && g++ < 900) { m.skip = true; __pf.step(1); }
    const place = (m) => {
      const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
      const p = m.teams[0].players[4];
      b.owner = null; b.x = b.px = far ? 320 : 470; b.y = b.py = 192; b.z = 0; b.vx = far ? 340 : 300; b.vy = 0; b.vz = 0; b.spin = 0;
      b.out = false; b.inGoal = 0; b.lastTouch = p; m.teams[0].lastTouch = p; b.shotId++;
    };
    g = 0;
    // rollback: one edit (the guest takes it), then both computers play it out in real frames
    if (rb) { __pf.rb.edit(place); while (m.state !== ST.GOAL && g++ < 240) await frame(); }
    else { place(m); while (m.state !== ST.GOAL && g++ < 120) { __pf.step(2); await frame(); } }
    return { goal: m.state === ST.GOAL, score: Array.from(m.score) };
  }, far);
}

// ---- main ------------------------------------------------------------------------------------------
let browser = null, py = null;
try {
  await startServer();
  const banner = serverOut.slice(0, bannerEnd);
  check('the server starts on 127.0.0.1:8157 and says only this address can connect (never the LAN in tests)',
    banner.includes('listening on 127.0.0.1:8157') && banner.includes('Only this address can connect') && !banner.includes('0.0.0.0'), banner.split('\n')[0]);
  const closed = await new Promise((done) => {
    const c = connect(CLOSED_PORT, HOST);
    c.on('connect', () => { c.destroy(); done(false); });
    c.on('error', () => done(true));
  });
  check(`nothing listens on 127.0.0.1:${CLOSED_PORT} (the pages' default __pfRelay: no relay there)`, closed);

  // ---- static serving --------------------------------------------------------------------------------
  {
    const get = async (p) => { const r = await fetch(ORIGIN + p); return { s: r.status, ct: r.headers.get('content-type') || '', body: await r.text() }; };
    const idx = await get('/'), idx2 = await get('/index.html'), mod = await get('/src/main.js'), sub = await get('/src/online/net.js');
    const sw = await get('/sw.js'), atlas = await fetch(ORIGIN + '/assets/atlas.png');
    check('static: / and /index.html (text/html), a module and a nested module (text/javascript), sw.js, the atlas',
      idx.s === 200 && idx.ct.startsWith('text/html') && idx.body.includes('id="game"') && idx2.s === 200 &&
      mod.s === 200 && mod.ct.startsWith('text/javascript') && mod.body.includes('createOnlineUi') && sub.s === 200 &&
      sw.s === 200 && sw.body === readFileSync(resolve(ROOT, 'sw.js'), 'utf8') && atlas.status === 200 && atlas.headers.get('content-type') === 'image/png',
      `${idx.s} ${idx.ct}; ${mod.s} ${mod.ct}; sw ${sw.s}; atlas ${atlas.status}`);
    const hidden = [];
    for (const p of ['/server/server.mjs', '/server/ws.mjs', '/package.json', '/tools/online_test.mjs', '/ROADMAP.md', '/docs/specs/phase5-reach.md', '/node_modules/playwright/package.json', '/.gitignore', '/assets/ASSETS.md']) {
      const r = await fetch(ORIGIN + p); if (r.status !== 404) hidden.push(p + ' ' + r.status);
    }
    const trav = [];
    for (const p of ['/src/../package.json', '/src/%2e%2e/package.json', '/%2e%2e/%2e%2e/etc/passwd', '/src/..%2fserver/server.mjs', '/src/main.js%00.png']) {
      const r = await raw(`GET ${p} HTTP/1.1\r\nHost: ${HOST}:${PORT}\r\nConnection: close\r\n\r\n`);
      if (status(r) !== 404) trav.push(p + ' ' + status(r));
    }
    const post = await fetch(ORIGIN + '/index.html', { method: 'POST', body: 'x' });
    const head = await fetch(ORIGIN + '/index.html', { method: 'HEAD' });
    check('static: only the game\'s files - the server, tools, docs, node_modules and dotfiles are 404, so are ../ tricks; POST refused, HEAD ok',
      hidden.length === 0 && trav.length === 0 && post.status === 405 && head.status === 200, [...hidden, ...trav, 'POST ' + post.status].join(', '));
  }

  // ---- the WebSocket handshake and rooms (raw clients) ----------------------------------------------
  {
    const key = randomBytes(16).toString('base64');
    const base = (over) => {
      const h = Object.assign({ Host: `${HOST}:${PORT}`, Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13', Origin: ORIGIN }, over);
      return 'GET /ws HTTP/1.1\r\n' + Object.entries(h).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}\r\n`).join('') + '\r\n';
    };
    const noKey = status(await raw(base({ 'Sec-WebSocket-Key': null })));
    const v8 = await raw(base({ 'Sec-WebSocket-Version': '8' }));
    const evil = status(await raw(base({ Origin: 'http://evil.example' })));
    const noUp = status(await raw(base({ Upgrade: null })));
    const wrongPath = status(await raw(base({}).replace('GET /ws', 'GET /other')));
    check('a bad handshake is refused: no key 400, version 8 426 (naming 13), another site\'s Origin 403, no Upgrade (a plain GET) 426, another path 404',
      noKey === 400 && status(v8) === 426 && /Sec-WebSocket-Version: 13/.test(v8) && evil === 403 && noUp === 426 && wrongPath === 404,
      `${noKey} ${status(v8)} ${evil} ${noUp} ${wrongPath}`);

    const A = await wsClient();
    A.json({ t: 'host' });
    const room = await A.wait((m) => m.t === 'room');
    const B = await wsClient();
    B.json({ t: 'join', code: room && room.code === 'ZZZZ' ? 'YYYY' : 'ZZZZ' });
    const nojoin = await B.wait((m) => m.t === 'nojoin');
    B.json({ t: 'join', code: room ? room.code.toLowerCase() : '' });
    const joined = await B.wait((m) => m.t === 'joined');
    const guest = await A.wait((m) => m.t === 'guest');
    const C = await wsClient();
    C.json({ t: 'join', code: room ? room.code : '' });
    const full = await C.wait((m) => m.t === 'nojoin');
    B.json({ t: 'pick', id: 3 });
    B.send(OP.BINARY, Buffer.from(new Float32Array([2, 0.5, -1, 3, 1, 0, 0, 0]).buffer));
    const relayed = await A.wait((m) => m.t === 'pick');
    const bin = await A.wait((m) => Buffer.isBuffer(m));
    const binOk = bin && bin.length === 32 && new Float32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + 32))[1] === 0.5;
    B.send(OP.CLOSE, Buffer.from([0x03, 0xe8]));
    const left = await A.wait((m) => m.t === 'left');
    await sleep(300);
    check('rooms: HOST gets a 4-letter code (no lookalike letters); a wrong code is NO ROOM; the code joins (any case); a third player is FULL',
      A.acceptOk && room && CODE_RE.test(room.code) && Array.isArray(room.urls) && room.urls[0] === ORIGIN && nojoin && nojoin.why === 'NO ROOM' &&
      joined && guest && full && full.why === 'FULL', JSON.stringify({ room, nojoin, full }));
    check('rooms: once paired, text and binary messages pass through unchanged; one side leaving tells the other (left) and closes it',
      relayed && relayed.id === 3 && binOk && left && A.closed && A.closeCode === 1000, `left ${!!left}, A closed ${A.closed} (${A.closeCode})`);
    // an unmasked frame from a client is a protocol error: close 1002
    C.s.write(encodeFrame(OP.TEXT, '{"t":"host"}'));
    await sleep(300);
    check('an unmasked client frame closes the socket with 1002', C.closed && C.closeCode === 1002, `closed ${C.closed} code ${C.closeCode}`);
  }

  // ---- the role in the URL (net.js and the cloud relay's form) and the game's ping ----------------
  {
    const PING = '{"t":"ping"}';
    const A = await wsClient('/ws?host');
    const room = await A.wait((m) => m.t === 'room');
    A.send(OP.TEXT, PING);
    const pong0 = await A.wait((m) => m.t === 'pong');
    const code = room ? room.code : 'ZZZZ';
    const B = await wsClient('/ws?join=' + code.toLowerCase());
    const joined = await B.wait((m) => m.t === 'joined');
    const guest = await A.wait((m) => m.t === 'guest');
    check('the role in the URL: /ws?host gets a room at once (no message sent); /ws?join=code (any case) joins it, the host gets guest; a ping before pairing gets {"t":"pong"}',
      room && CODE_RE.test(room.code) && room.urls[0] === ORIGIN && joined && guest && pong0, JSON.stringify({ room, joined }));
    const nA = A.msgs.length, nB = B.msgs.length;
    A.send(OP.TEXT, PING); B.send(OP.TEXT, PING);
    A.json({ t: 'hi', v: 2 }); B.send(OP.BINARY, Buffer.from(new Float32Array([2, 1, 0, 0, 0, 0, 0, 0]).buffer));
    await sleep(400);
    const newA = A.msgs.slice(nA), newB = B.msgs.slice(nB);
    check('paired: a ping is answered {"t":"pong"} to its sender and never passed on; other messages still pass both ways',
      newA.filter((m) => m.t === 'pong').length === 1 && newB.filter((m) => m.t === 'pong').length === 1 &&
      !newA.some((m) => m.t === 'ping') && !newB.some((m) => m.t === 'ping') && newB.some((m) => m.t === 'hi') && newA.some((m) => Buffer.isBuffer(m)),
      `host got ${JSON.stringify(newA.map((m) => m.t || 'bin'))}, guest got ${JSON.stringify(newB.map((m) => m.t || 'bin'))}`);
    const C = await wsClient('/ws?join=' + code);
    const full = await C.wait((m) => m.t === 'nojoin');
    await sleep(300);
    const D = await wsClient('/ws?join=' + (code === 'ZZZZ' ? 'YYYY' : 'ZZZZ'));
    const none = await D.wait((m) => m.t === 'nojoin');
    await sleep(300);
    check('the role in the URL: a refusal (FULL, NO ROOM) is sent, then the socket closes (1000)',
      full && full.why === 'FULL' && C.closed && C.closeCode === 1000 && none && none.why === 'NO ROOM' && D.closed, `${JSON.stringify(full)} ${C.closeCode} ${JSON.stringify(none)}`);
    B.send(OP.CLOSE, Buffer.from([0x03, 0xe8]));
    const left = await A.wait((m) => m.t === 'left');
    await sleep(300);
    check('the role in the URL: the guest leaves -> the host gets left and is closed', left && A.closed, '');
    // the in-band form still works next to it (copies of the game cached before 7.1)
    const E = await wsClient();
    E.json({ t: 'host' });
    const r2 = await E.wait((m) => m.t === 'room');
    E.send(OP.TEXT, PING);
    const pongE = await E.wait((m) => m.t === 'pong');
    const F = await wsClient();
    F.json({ t: 'join', code: 'ZZZZ' === (r2 && r2.code) ? 'YYYY' : 'ZZZZ' });
    const nj = await F.wait((m) => m.t === 'nojoin');
    await sleep(200);
    F.json({ t: 'join', code: r2 ? r2.code : '' });
    const j2 = await F.wait((m) => m.t === 'joined');
    check('the in-band form ({t:host} / {t:join} first, older cached copies) still pairs, answers pings, and stays open after an in-band NO ROOM to try again',
      r2 && pongE && nj && nj.why === 'NO ROOM' && j2 && !F.closed, `${JSON.stringify(r2)} ${!!pongE} ${!!j2}`);
    E.s.destroy(); F.s.destroy();
  }

  // ---- two pages: host and guest ----------------------------------------------------------------
  // The GPU (Metal), as the other browser suites: the default launch draws both pages in
  // software (SwiftShader), which took about 8 CPU cores for the length of this suite.
  // (the direct link's flow: this computer's own addresses as they are, not as multicast names
  // another page would have to look up. The switch for that is --disable-features, which the
  // test library passes as well, and a second one on a command line replaces the first: so a
  // browser is started once only to be asked for the library's own, and the suite's browser gets
  // the two joined in one switch)
  const ARGS = ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--disable-background-timer-throttling'];
  const PLAIN_IPS = 'WebRtcHideLocalIpsWithMdns';
  let own = '';
  try {
    const b0 = await chromium.launch({ args: [...ARGS, '--enable-automation'] });   // (the command line is told only with it)
    try { own = (await (await b0.newBrowserCDPSession()).send('Browser.getBrowserCommandLine')).arguments.find((x) => x.startsWith('--disable-features=')) || ''; }
    finally { await b0.close(); }
  } catch (e) { /* not told: the suite's switch alone, as before */ }
  browser = await chromium.launch(own !== ''
    ? { args: [...ARGS, `${own},${PLAIN_IPS}`], ignoreDefaultArgs: [own] }
    : { args: [...ARGS, `--disable-features=${PLAIN_IPS}`] });
  const H = await newPage(browser);
  const G = await newPage(browser, { hasTouch: true });
  const hp = H.page, gp = G.page;
  const RH = makeRun(hp, 'host'), RG = makeRun(gp, 'guest');
  await hp.goto(URL); await gp.goto(URL);
  await RH.boot(); await RG.boot();

  // the title's ONLINE row (under 2 PLAYERS), no longer in EXTRAS
  {
    const inExtras = await extrasRow(hp, 'online');
    await RH.title(ROW.ONLINE);
    const u = await RH.ui();
    await RH.pal('online-menu');
    const t = await RH.texts();
    check('the title\'s ONLINE row (under 2 PLAYERS; not in EXTRAS) opens its menu (HOST A MATCH, JOIN A MATCH, BACK)',
      ROW.ONLINE === ROW.TWO + 1 && inExtras === -1 && u.app === 7 && u.screen === 'menu' && /HOST A MATCH/.test(t) && /JOIN A MATCH/.test(t) && /BACK/.test(t), `row ${ROW.ONLINE}, in EXTRAS ${inExtras}`);
    // BACK row -> the title on ONLINE; ESC from the menu -> the title too; then ONLINE again
    await RH.press('ArrowUp');
    await RH.press('Enter');
    const at = () => hp.evaluate(() => ({ app: __pf.app.screen, menu: __pf.app.menu }));
    const back = await at();
    await RH.press('Enter');
    const again = await at();
    await RH.press('Escape');
    const esc = await at();
    await RH.press('Enter');
    check('ONLINE: the BACK row and ESC go back to the title (on ONLINE)', back.app === 0 && back.menu === ROW.ONLINE && again.app === 7 && esc.app === 0 && esc.menu === ROW.ONLINE, `${JSON.stringify(back)} ${JSON.stringify(esc)}`);
  }

  // HOST: a code
  let code = '';
  {
    await RH.press('Enter');                       // HOST A MATCH
    const ok = await RH.waitFor(() => __pf.net.status === 'room');
    const u = await RH.ui();
    code = u.netCode;
    const t = await RH.litTexts();
    await RH.pal('host-code');
    check('HOST: a 4-letter code shows, WAITING FOR A FRIEND, and the address to open',
      ok && u.screen === 'host' && CODE_RE.test(code) && t.includes(code) && /WAITING FOR A FRIEND/.test(t) && t.includes(ORIGIN), `code ${code}; ${t.slice(0, 160)}`);
  }

  // JOIN: the guest's menu by touch, a wrong code, then the right one
  {
    await RG.toOnline();
    const u0 = await RG.ui();
    // the JOIN A MATCH row (y 70): a tap moves the cursor there, a second tap opens it
    await RG.tapMenu(200, 72);
    const u1 = await RG.ui();
    await RG.tapMenu(200, 72);
    const u2 = await RG.ui();
    check('guest: EXTRAS -> ONLINE; the JOIN A MATCH row by touch (a tap moves there, a tap on it opens JOIN), the BACK plate shows',
      u0.screen === 'menu' && u1.sel === 1 && u1.screen === 'menu' && u2.screen === 'join' && /< BACK/.test(await RG.texts()), `${u0.screen} ${u1.sel} ${u2.screen}`);
    const wrong = code === 'ZZZZ' ? 'YYYY' : 'ZZZZ';
    await gp.keyboard.type(wrong.toLowerCase());
    await RG.frames(3);
    const typed = (await RG.ui()).code;
    await RG.press('Enter');
    await RG.waitFor(() => __pf.net.status === 'refused');
    await RG.frames(3);
    const u3 = await RG.ui();
    const t3 = await RG.texts();
    await RG.pal('join-wrong');
    check('JOIN: typing fills the code (upper case, 4 letters); a code with no match says so (NO MATCH WITH THAT CODE)',
      typed === wrong && u3.status === 'refused' && u3.why === 'NO ROOM' && /NO MATCH WITH THAT CODE/.test(t3), `${typed} ${u3.status} ${u3.why}`);
    await RG.press('Backspace', 4);
    await gp.keyboard.type(code + 'X');
    await RG.frames(3);
    const u4 = await RG.ui();
    await RG.pal('join-code');
    await RG.press('Enter');
    // paired: CONNECTED (waiting for the host's hello), then at once the host's mode screen
    const ok = await RG.waitFor(() => __pf.online.screen === 'wait' || __pf.online.screen === 'mode');
    const u5 = await RG.ui();
    check('JOIN: BACKSPACE deletes, a fifth letter is ignored; ENTER joins (paired) and waits for the host',
      u4.code === code && ok && u5.status === 'paired' && (u5.screen === 'mode' || u5.wait === 'hello'), `${u4.code} ${u5.screen} ${u5.status}`);
  }

  // the mode: the host chooses VERSUS or TOGETHER VS CPU; the guest's screen follows each change
  {
    const okH = await RH.waitFor(() => __pf.online.screen === 'mode');
    const okG = await RG.waitFor(() => __pf.online.screen === 'mode');
    const u0 = await RH.ui(), g0 = await RG.ui();
    const th = await RH.texts(), tg = await RG.litTexts();
    await RH.pal('host-mode');
    await RG.pal('guest-mode');
    await RH.press('ArrowDown');
    const okC = await RG.waitFor(() => __pf.online.ui.coop === true, null, 3000);
    await RG.frames(3);
    const tgc = await RG.litTexts();
    await RH.pal('host-mode-together');
    await RG.pal('guest-mode-together');
    // the guest's keys change nothing; the host goes back to VERSUS
    await RG.press('ArrowUp'); await RG.press('Enter');
    const g1 = await RG.ui();
    await RH.press('ArrowUp');
    const okV = await RG.waitFor(() => __pf.online.ui.coop === false, null, 3000);
    check('the mode: both see VERSUS / TOGETHER VS CPU (the host first, the guest\'s copy: THE HOST CHOOSES THE MODE); the host\'s choice shows on the guest as it changes; the guest\'s keys do nothing',
      okH && okG && !u0.coop && !g0.coop && /VERSUS/.test(th) && /TOGETHER VS CPU/.test(th) && /ENTER - CHOOSE/.test(th) &&
      /TOGETHER VS CPU/.test(tg) && /THE HOST CHOOSES THE MODE/.test(tg) && !/ENTER - CHOOSE/.test(tg) && okC && /THE CPU PLAYS AT/.test(tgc) &&
      g1.coop === true && g1.screen === 'mode' && okV, `host ${u0.screen} guest ${g0.screen} coop ${okC}/${g1.coop}/${okV}`);
    await RH.press('Enter');                       // VERSUS
  }

  // picks: the host first, then the guest
  {
    const ok = await RH.waitFor(() => __pf.online.screen === 'pick');
    const uh = await RH.ui();
    await RH.pal('host-pick');
    await RG.pal('guest-wait');
    const tg = await RG.texts();
    check('the host picks first (HOST - PICK YOUR TEAM); the guest waits (THE HOST IS PICKING A TEAM)',
      ok && uh.role === 0 && /HOST - PICK YOUR TEAM/.test(await RH.texts()) && /THE HOST IS PICKING A TEAM/.test(tg), `${uh.screen} ${uh.role}`);
    const at = await RH.pickTo(3);
    await RH.press('Enter');
    const okG = await RG.waitFor(() => __pf.online.screen === 'pick');
    const ug = await RG.ui();
    const tg2 = await RG.texts();
    await RG.pal('guest-pick');
    await RH.pal('host-wait');
    check('then the guest picks (GUEST - PICK YOUR TEAM, the host\'s club tagged HOST, the host\'s clubs); the host waits',
      at && okG && ug.role === 1 && ug.picks[0] === 3 && /GUEST - PICK YOUR TEAM/.test(tg2) && /HOST/.test(tg2) &&
      (await RH.ui()).screen === 'wait' && /YOUR FRIEND IS PICKING A TEAM/.test(await RH.texts()), `${ug.screen} ${ug.picks}`);
    const atG = await RG.pickTo(10);
    await RG.press('Enter');
    const okV = await RH.waitFor(() => __pf.online.screen === 'vs') && await RG.waitFor(() => __pf.online.screen === 'vs');
    const vh = await RH.ui(), vg = await RG.ui();
    const th = await RH.litTexts(), tg3 = await RG.litTexts();
    await RH.pal('host-vs');
    await RG.pal('guest-vs');
    check('both see the match-up: HOST v GUEST, the same two clubs; the host has ENTER - KICK OFF, the guest WAITING FOR THE HOST TO KICK OFF',
      atG && okV && vh.picks.join() === '3,10' && vg.picks.join() === '3,10' && /HOME - HOST/.test(th) && /AWAY - GUEST/.test(tg3) &&
      /ENTER - KICK OFF/.test(th) && /WAITING FOR THE HOST TO KICK OFF/.test(tg3) && !/ENTER - KICK OFF/.test(tg3), `${vh.picks} / ${vg.picks}`);
    // the host's WEATHER choice reaches the guest (RAIN)
    await RH.press('ArrowDown');
    const w0 = (await RH.ui()).weather;
    await RH.press('ArrowRight', (2 - w0 + 5) % 5);
    const okW = await RG.waitFor(() => __pf.online.ui.weather === 2);
    // keys on the guest's match-up do nothing
    await RG.press('ArrowDown'); await RG.press('ArrowRight');
    const gw = await RG.ui();
    check('the host\'s WEATHER (RAIN) shows on the guest\'s match-up; the guest\'s keys change nothing there',
      okW && gw.weather === 2 && (await RH.ui()).weather === 2, `host ${(await RH.ui()).weather} guest ${gw.weather}`);
  }

  // kick-off: a short match
  {
    await hp.evaluate(() => { __pf.app.onlineHalf = 20; });
    await RH.press('Enter');
    const ok = await RG.waitFor(() => __pf.app.screen === 1 && __pf.app.online === 2) && await RH.waitFor(() => __pf.app.screen === 1);
    await RG.frames(20);
    const mh = await matchState(hp), mg = await matchState(gp);
    const slots = () => ({ two: __pf.input.twoPlayer, c1: __pf.match.teams[1].ctrl === __pf.rbSlots[1], c0: __pf.match.teams[0].ctrl === __pf.rbSlots[0],
      rb: __pf.app.rb ? { mid: __pf.app.rb.mid, me: __pf.app.rb.me, delay: __pf.app.rb.delay } : null, p: __pf.net.protocol,
      rtc: __pf.net.rtc, direct: __pf.net.direct, peer: __pf.net.peerRtt });
    const two = await hp.evaluate(slots), twoG = await gp.evaluate(slots);
    check('ENTER on the host kicks off on both: host mode online, guest mode guest; same clubs, 20 s halves, the same weather (RAIN)',
      ok && mh.mode === 'online' && mh.online === 1 && mg.mode === 'guest' && mg.online === 2 && !two.two &&
      mh.info === mg.info && mh.halfSeconds === 20 && mg.halfSeconds === 20 && mh.cond === mg.cond && mh.cond.startsWith('RAIN'),
      `host ${mh.info} ${mh.cond}, guest ${mg.info} ${mg.cond}`);
    check(`rollback (protocol ${PROTOCOL}): both computers run the match - a session on each (host 0, guest 1, the same match number), the match's own slots on both (team 0 the host's, team 1 the guest's)`,
      two.rb && twoG.rb && two.rb.me === 0 && twoG.rb.me === 1 && two.rb.mid === twoG.rb.mid && two.c0 && two.c1 && twoG.c0 && twoG.c1 && two.p === PROTOCOL && twoG.p === PROTOCOL,
      JSON.stringify({ two, twoG }));
    check(`the input delay: the host's start carries it, both sessions use the same (${DELAY_MIN} to ${DELAY_MAX} ticks by the players' round trip: ${DELAY_MIN} on this computer); ` +
      'the direct link is off for these pages (window.__pfIce false): the relay carries the match',
      two.rb && twoG.rb && two.rb.delay === twoG.rb.delay && two.rb.delay >= DELAY_MIN && two.rb.delay <= DELAY_MAX && two.rtc === 'none' && twoG.rtc === 'none' && !two.direct && !twoG.direct,
      `delay ${two.rb && two.rb.delay}/${twoG.rb && twoG.rb.delay}, round trip ${two.peer}/${twoG.peer} ms, rtc ${two.rtc}/${twoG.rtc}`);
    const lanH = await hp.evaluate(() => ({ via: __pf.net.viaCloud, lan: __pf.net.triedLan, cloud: __pf.net.triedCloud, inMatch: __pf.net.inMatch }));
    const lanG = await gp.evaluate(() => ({ via: __pf.net.viaCloud, cloud: __pf.net.triedCloud, inMatch: __pf.net.inMatch, rtt: __pf.net.rtt }));
    check('the LAN server\'s pages: their own /ws, first (viaCloud false, the cloud never tried though __pfRelay is set); inMatch on',
      lanH.via === false && lanH.lan && !lanH.cloud && lanH.inMatch && lanG.via === false && !lanG.cloud && lanG.inMatch, JSON.stringify({ lanH, lanG }));
  }

  // the guest's input moves team 1's player on the host
  {
    await hp.evaluate(() => {
      const w = window.__onl = { mx: 0, ticks: 0, x0: 0, x1: 0, sel: -1 };
      __pf.app.tickHook = (m) => {
        const s = m.teams[1].ctrl;            // (the guest's input as the host's match used it last)
        w.ticks++;
        if (s.mx > w.mx) w.mx = s.mx;
      };
    });
    // wait for play, then hold RIGHT on the guest for 1.2 s
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 8000);
    const x0 = await hp.evaluate(() => { const t = __pf.match.teams[1]; window.__onl.sel = t.selected; return t.players[t.selected].x; });
    await gp.keyboard.down('KeyD');
    await sleep(1200);
    const mid = await hp.evaluate(() => { const t = __pf.match.teams[1]; return { x: t.players[window.__onl.sel].x, sel: t.selected, mx: t.ctrl.mx }; });
    await gp.keyboard.up('KeyD');
    await sleep(400);
    const after = await hp.evaluate(() => ({ mx: __pf.match.teams[1].ctrl.mx, w: window.__onl }));
    await RG.pal('match');
    check('the guest\'s keys move team 1 on the host: RIGHT held -> slot mx 1 and the player runs right; released -> 0',
      after.w.mx === 1 && mid.mx === 1 && mid.x - x0 > 20 && after.mx === 0, `dx ${f1(mid.x - x0)}, mx held ${mid.mx}, after ${after.mx}`);
    // one tap of PASS on the guest: exactly one press in the guest's input log on both computers
    await hp.evaluate(() => { __pf.app.tickHook = null; });
    const presses = (t0) => { const s = __pf.app.rb, n = s.me === 0 ? s.remoteN : s.cur; let k = 0;
      for (let t = t0; t < n; t++) if (((s.me === 0 ? s.remoteInput(t) : s.localInput(t))[1] & 16) !== 0) k++; return k; };
    const pt0 = await gp.evaluate(() => __pf.app.rb.cur);
    await gp.keyboard.press('Space');
    await sleep(500);
    const ppG = await gp.evaluate(presses, pt0), ppH = await hp.evaluate(presses, pt0);
    check('a tap of PASS on the guest is exactly one press, in its input on both computers (latched, never lost or doubled)', ppG === 1 && ppH === 1, `presses guest ${ppG} host ${ppH}`);
  }

  // each player's own input on their own screen the input delay plus 1-2 ticks after it is read
  // (no wait for the other computer)
  {
    const ownLatency = async (page, ti) => {
      const t0 = await page.evaluate((ti) => {
        const w = window.__lat = { log: [] };
        __pf.app.tickHook = (m) => { const t = m.teams[ti], p = t.players[t.selected]; w.log.push([__pf.app.rb.cur, p.vx, t.selected]); };
        return __pf.app.rb.cur;
      }, ti);
      await page.keyboard.down('KeyD');
      await sleep(500);
      await page.keyboard.up('KeyD');
      await sleep(200);
      return page.evaluate((t0) => {
        __pf.app.tickHook = null;
        const s = __pf.app.rb, log = window.__lat.log;
        // the first tick stepped with RIGHT in this computer's input (read s.delay ticks before
        // it), then the first state after it with the player's velocity turned right (the screen
        // shows each tick's state as soon as it is stepped); log entry [cur, vx]: the state
        // before tick cur
        let tIn = -1;
        for (let t = t0; t < s.cur; t++) { const a = s.localInput(t)[0]; if (((a << 16) >> 16) > 16000) { tIn = t; break; } }
        let base = null, tMove = -1;
        for (const [cur, vx] of log) {
          if (cur === tIn) base = vx;
          if (base !== null && cur > tIn && vx - base > 1) { tMove = cur; break; }
        }
        return { tIn, tMove, ticks: tIn >= 0 && tMove >= 0 ? tMove - tIn : -1, delay: s.delay, rollbacks: s.rollbacks, max: s.maxRollback };
      }, t0);
    };
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 8000);
    const lg = await ownLatency(gp, 1);
    const lh = await ownLatency(hp, 0);
    check('own input on own screen the input delay plus 1-2 ticks after it is read, on both computers (RIGHT: the player turns right on the tick his input acts, never waiting for the other side)',
      lg.ticks >= 1 && lg.ticks <= 2 && lh.ticks >= 1 && lh.ticks <= 2 && lg.delay === lh.delay && lg.delay >= DELAY_MIN && lg.delay <= DELAY_MAX,
      `the delay ${lg.delay} ticks, then guest ${lg.ticks} tick(s), host ${lh.ticks} tick(s) (${((lg.delay + lg.ticks) * 1000 / 60).toFixed(1)} / ${((lh.delay + lh.ticks) * 1000 / 60).toFixed(1)} ms from the key); ` +
      `rollbacks so far guest ${lg.rollbacks} (max ${lg.max}), host ${lh.rollbacks} (max ${lh.max})`);
  }

  // the same clock and score on the guest
  {
    const h1 = await matchState(hp);
    const g = await matchState(gp);
    const h2 = await matchState(hp);
    check('live: the guest\'s clock is the host\'s (each runs the match; within the rollback window, ROLLBACK_MAX ticks, plus a frame)',
      Math.abs(g.time - h1.time) <= (ROLLBACK_MAX + 3) / 60 && Math.abs(g.time - h2.time) <= (ROLLBACK_MAX + 3) / 60, `host ${h1.time.toFixed(3)}..${h2.time.toFixed(3)} guest ${g.time.toFixed(3)}`);
    const gl = await hostGoal(RH);
    const okS = await RG.waitFor((s) => __pf.match.score[0] === s[0] && __pf.match.score[1] === s[1], gl.score, 3000);
    await RG.frames(10);
    const g2 = await matchState(gp);
    const tg = await RG.texts();
    await RG.pal('goal');
    check('a goal on the host is a goal on the guest: the same score, the GOAL event presented once (sound, flash) and GOAL! on screen',
      gl.goal && okS && g2.goals === 1 && g2.state === 2 && /GOAL!/.test(tg), `host ${gl.score} guest ${g2.score} goal events ${g2.goals}`);
    // host paused: both clocks still, the same
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY || __pf.match.state === __pf.ST.KICKOFF, null, 8000);
    await RH.press('Escape');
    await sleep(500);
    const hp1 = await matchState(hp), gp1 = await matchState(gp);
    const tp = await RG.texts();
    await RG.pal('host-paused');
    await RH.pal('paused');
    const hp1b = await matchState(hp), gp1b = await matchState(gp);
    check('the host pauses: the guest shows HOST PAUSED and holds (its clock still, within the rollback window of the host\'s), the same score',
      hp1.screen === 1 && gp1.hostPaused && /HOST PAUSED/.test(tp) && Math.abs(gp1.time - hp1.time) <= ROLLBACK_MAX / 60 + 1e-6 && gp1b.time === gp1.time && hp1b.time === hp1.time && gp1.score.join() === hp1.score.join(),
      `host ${hp1.time} ${hp1.score} guest ${gp1.time} ${gp1.score}`);
    // the guest's ESC while the host is paused: its own menu; ENTER back
    await RG.press('Escape');
    const gm = await matchState(gp);
    const tm0 = await RG.texts();
    await RG.pal('guest-menu');
    await RG.press('Enter');
    const gm2 = await matchState(gp);
    await RH.press('Enter');
    await sleep(300);
    const hp2 = await hp.evaluate(() => __pf.app.paused), gp2 = await matchState(gp);
    check('the guest\'s ESC opens its own menu (ENTER - BACK TO IT, Q - LEAVE THE MATCH), ENTER closes it; the host resumes on both',
      gm.guestMenu && /Q - LEAVE THE MATCH/.test(tm0) && !gm2.guestMenu && !gp2.hostPaused && !hp2, `menu ${gm.guestMenu}->${gm2.guestMenu} paused ${gp2.hostPaused}/${hp2}`);
  }

  // the goal's replay on both (rollback: each computer plays its own, from the corrected frames)
  {
    await hp.evaluate(() => { __pf.replay.off = false; });
    await gp.evaluate(() => { __pf.replay.off = false; });
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 8000);
    await hostGoal(RH, true);
    // every frame a replay shows is confirmed (both sides' inputs known) when it starts
    const conf = () => { const r = __pf.replay.r, s = __pf.app.rb; return { on: __pf.replay.active, last: r.seg[1], n: r.n, confirmed: s.remoteN < s.cur ? s.remoteN : s.cur }; };
    const okH = await RH.waitFor(() => __pf.replay.active, null, 6000);
    const ch = await hp.evaluate(conf);
    const okG = await RG.waitFor(() => __pf.replay.active, null, 3000);
    const cg = await gp.evaluate(conf);
    await RG.frames(30);
    const tg = await RG.texts(), th = await RH.texts();
    await RG.pal('replay');
    // the host skips it with a hold (phase 6: SPACE held 0.5 s; a tap does not skip): the guest's ends too
    await RH.press('Space');
    await RH.frames(5);
    const tapOn = await hp.evaluate(() => __pf.replay.active);
    await hp.keyboard.down('Space');
    const okEnd = await RG.waitFor(() => !__pf.replay.active, null, 4000);
    await hp.keyboard.up('Space');
    await hp.evaluate(() => { __pf.replay.off = true; });
    await gp.evaluate(() => { __pf.replay.off = true; });
    const frameOk = (c) => c.on && c.last < c.confirmed;
    check('the goal\'s replay plays on both computers (REPLAY and the skip hint on each), every frame of it confirmed when it starts; the host\'s skip ends the guest\'s too (a tap does not, SPACE held does)',
      okH && okG && frameOk(ch) && frameOk(cg) && /REPLAY/.test(tg) && /HOLD ENTER - SKIP/.test(th) && /HOLD/.test(tg) && tapOn && okEnd,
      `host ${okH} guest ${okG}; last frame / confirmed host ${ch.last}/${ch.confirmed} guest ${cg.last}/${cg.confirmed}; after a tap ${tapOn}; ended ${okEnd}`);
  }

  // full time, nothing recorded, the rematch
  {
    await hp.evaluate(async () => {
      const { ST } = __pf, frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      let g = 0;
      while (__pf.match.state !== ST.FULLTIME && g++ < 2000) { __pf.match.skip = true; __pf.step(3); await frame(); }
    });
    const ok = await RG.waitFor(() => __pf.match.state === __pf.ST.FULLTIME && __pf.match.stateT > 1.7, null, 8000);
    await RG.frames(5);
    const hs = await matchState(hp), gs = await matchState(gp);
    const tg = await RG.litTexts(), th = await RH.litTexts();
    await RG.pal('result');
    await RH.pal('result');
    const rec = await Promise.all([hp, gp].map((p) => p.evaluate(() => localStorage.getItem('floodlight-fives.records.v1'))));
    check('full time on both: the guest\'s result panel (THE HOST CHOOSES A REMATCH, ESC - LEAVE), the host\'s (ENTER - REMATCH, ESC - LEAVE), the same score',
      ok && hs.state === 5 && gs.state === 5 && hs.score.join() === gs.score.join() && /THE HOST CHOOSES A REMATCH/.test(tg) &&
      /ESC - LEAVE/.test(tg) && /ENTER - REMATCH/.test(th) && /ESC - LEAVE/.test(th), `score ${hs.score} / ${gs.score}`);
    check('online matches are not recorded (no records on either side)', rec[0] === null && rec[1] === null, `${rec[0]} ${rec[1]}`);
    // the host's panel takes ENTER from 2.0 s (6.1b: a shot at the whistle does not skip it)
    await RH.waitFor(() => __pf.match.stateT >= 2.05, null, 6000);
    await RH.press('Enter');
    const okR = await RG.waitFor(() => __pf.app.screen === 1 && __pf.match.state !== __pf.ST.FULLTIME && __pf.match.score[0] === 0 && __pf.app.rb.mid === 2, null, 6000);
    const r2 = await matchState(gp);
    check('ENTER on the host: a rematch on both (the same clubs, 0-0, a new match number)', okR && r2.info === hs.info, `${r2.info} ${r2.score}`);
  }

  // the host picks the cage (PITCH on the match-up): the start message carries it, and the
  // guest builds the same indoor match and draws its look (CLEAR / INDOOR, the cage pitch)
  {
    const cageLook = () => ({ cage: __pf.match.cage === true, scene: __pf.scene.cage, pitch: __pf.weather.pitch,
      cond: __pf.weather.cond.weather + '/' + __pf.weather.cond.time, mid: __pf.app.rb.mid });
    await hp.evaluate(() => { __pf.startOnlineHost(Object.assign({}, __pf.app.onlineSetup, { cage: true })); });
    const ok = await RG.waitFor(() => __pf.app.screen === 1 && __pf.app.rb.mid === 3 && __pf.match.cage === true, null, 6000);
    await RG.frames(5);
    const gl = await gp.evaluate(cageLook), hl = await hp.evaluate(cageLook);
    await RG.pal('cage');
    check('online in the cage: the host\'s start carries it; the guest builds the same indoor match (CLEAR / INDOOR, the cage pitch)',
      ok && hl.cage && gl.cage && gl.scene === true && gl.pitch === 'C' && gl.cond === 'CLEAR/INDOOR' && hl.cond === 'CLEAR/INDOOR',
      JSON.stringify({ gl, hl }));
    // back to grass for the rest of the suite
    await hp.evaluate(() => { __pf.startOnlineHost(Object.assign({}, __pf.app.onlineSetup, { cage: false })); });
    const okG = await RG.waitFor(() => __pf.app.rb.mid === 4 && __pf.match.cage === false && __pf.scene.cage === false, null, 6000);
    check('...and the next start without it is grass again on the guest', okG, '');
  }

  // the snapshot mode (ONLINE_MODE 'snap', the fallback): the host runs the match, the guest shows it
  {
    await hp.evaluate(() => { __pf.app.onlineMode = 'snap'; __pf.startOnlineHost(__pf.app.onlineSetup); });
    const mid = await hp.evaluate(() => __pf.app.onlineMid);
    const ok = await RG.waitFor((mid) => __pf.app.screen === 1 && __pf.net.snaps.mid === mid && __pf.app.rb === null, mid, 6000);
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 8000);
    const f0 = await hp.evaluate(() => __pf.app.frames);
    const s0 = await gp.evaluate(() => __pf.net.snaps.got), i0 = await hp.evaluate(() => __pf.net.remote.got);
    await gp.keyboard.down('KeyD');
    await sleep(1000);
    const held = await hp.evaluate(() => ({ mx: __pf.input.slots[1].mx, c1: __pf.match.teams[1].ctrl === __pf.input.slots[1], rb: __pf.app.rb }));
    await gp.keyboard.up('KeyD');
    const s1 = await gp.evaluate(() => __pf.net.snaps.got), i1 = await hp.evaluate(() => __pf.net.remote.got);
    const f1n = await hp.evaluate(() => __pf.app.frames);
    const h = await matchState(hp), g = await matchState(gp);
    check('the snapshot mode still plays (__pf.app.onlineMode \'snap\': the start says so): a snapshot each host frame reaches the guest, its input the host (RIGHT held: team 1\'s slot mx 1), the same clubs and clock',
      ok && held.rb === null && held.c1 && held.mx === 1 && s1 - s0 >= 0.8 * (f1n - f0) && s1 - s0 > 10 && i1 - i0 > 5 && h.info === g.info && Math.abs(h.time - g.time) < 0.5,
      `snapshots +${s1 - s0} in ${f1n - f0} host frames, inputs +${i1 - i0}, mx ${held.mx}`);
    await hp.evaluate(() => { __pf.app.onlineMode = 'rollback'; __pf.startOnlineHost(__pf.app.onlineSetup); });
    const mid2 = await hp.evaluate(() => __pf.app.onlineMid);
    await RG.waitFor((mid) => __pf.app.rb !== null && __pf.app.rb.mid === mid, mid2, 6000);
  }

  // a shoot-out online (the host's SHOOT-OUTS on): a level match at full time goes to penalties on
  // both; the guest takes its side's kicks and keeps its goal through its own keys
  {
    await hp.evaluate(() => { __pf.settings.drawPens = true; __pf.app.onlineHalf = 3; __pf.startOnlineHost(__pf.app.onlineSetup); });
    const mid = await hp.evaluate(() => __pf.app.onlineMid);
    const okStart = await RG.waitFor((mid) => __pf.app.rb.mid === mid && __pf.match.pens === true && __pf.match.pk !== null, mid, 6000);
    // to full time, level, then to the guest's first kick (team 1) being placed
    const toKick = (kt) => hp.evaluate(async (kt) => {
      const { ST } = __pf, m = __pf.match, frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      let g = 0;
      while (!(m.state === ST.PENS && m.pk.kt === kt && m.pk.phase === 0) && g++ < 400) {
        // (20 ticks at a time, then a rebase; level at the second half's kick-off)
        __pf.rb.until((m) => {
          m.skip = true;
          if (m.half === 2 && m.state === ST.PLAY && m.time < 0.5) { const hi = Math.max(m.score[0], m.score[1]); m.score[0] = hi; m.score[1] = hi; }
          return m.state === ST.PENS && m.pk.kt === kt && m.pk.phase === 0;
        }, 20);
        await frame();
      }
      return { state: m.state, kt: m.pk.kt, n: m.pk.n, taken: Array.from(m.pk.taken) };
    }, kt);
    const at = await toKick(1);
    const okG = await RG.waitFor(() => __pf.match.state === __pf.ST.PENS, null, 4000);
    await RG.frames(4);
    const tg0 = await RG.litTexts();
    // its AIM (real frames): UP aims, SHOOT held charges, released strikes
    const okAim = await RH.waitFor(() => __pf.match.state === __pf.ST.PENS && __pf.match.pk.kt === 1 && __pf.match.pk.phase === 1, null, 5000);
    await gp.keyboard.down('KeyW');
    await sleep(350);
    await gp.keyboard.down('KeyJ');
    await sleep(300);
    const mid1 = await hp.evaluate(() => { const pk = __pf.match.pk; return { aim: pk.aimY, charging: pk.taker.charging, charge: pk.taker.charge, humanT: pk.humanT, slot: pk.slotT === __pf.match.teams[1].ctrl }; });
    await RG.frames(3);
    const tgAim = await RG.litTexts();
    const gAim = await gp.evaluate(() => ({ aim: __pf.match.pk.aimY, humanT: __pf.match.pk.humanT, kt: __pf.match.pk.kt }));
    await RG.pal('pens-guest-kick');
    await gp.keyboard.up('KeyJ');
    await gp.keyboard.up('KeyW');
    const okKick = await RH.waitFor((n) => __pf.match.pk.taken[1] > n || __pf.match.state !== __pf.ST.PENS, at.taken[1], 5000);
    const after = await hp.evaluate(() => { const pk = __pf.match.pk; return { aim: pk.aimY, charge: pk.charge, taken: Array.from(pk.taken), scored: pk.scored }; });
    check('shoot-out online: a level match goes to penalties on both (the host\'s SHOOT-OUTS; start says pens); the guest takes its side\'s kick through its keys: UP aims (the aim mark on the guest), SHOOT held charges, released strikes',
      okStart && at.state === 6 && okG && /PENALTIES/.test(tg0) && okAim && mid1.humanT && mid1.slot && mid1.charging && mid1.charge > 0.1 && mid1.aim < -0.3 &&
      gAim.humanT && gAim.kt === 1 && gAim.aim < -0.3 && /HOLD SHOOT, RELEASE/.test(tgAim) && okKick && after.taken[1] === at.taken[1] + 1 && after.charge > 0.1 && after.aim < -0.3,
      JSON.stringify({ at, mid1, gAim, after }));
    // the guest keeps goal for the host's kick: once the host's taker has started, DOWN + PASS dives
    const at2 = await toKick(0);
    const okAim2 = await RH.waitFor(() => __pf.match.state === __pf.ST.PENS && __pf.match.pk.kt === 0 && __pf.match.pk.phase === 1, null, 5000);
    await hp.keyboard.down('KeyS');
    await hp.keyboard.down('KeyJ');
    await sleep(250);
    await gp.keyboard.down('KeyS');
    await sleep(60);
    await gp.keyboard.press('Space');
    const okDive = await RH.waitFor(() => __pf.match.pk.dived === true, null, 2000);
    const dive = await hp.evaluate(() => { const pk = __pf.match.pk, k = pk.keeper; return { dived: pk.dived, humanK: pk.humanK, slot: pk.slotK === __pf.match.teams[1].ctrl, keeper: k.gi, state: k.state, vy: k.vy }; });
    await RG.frames(2);
    await RG.pal('pens-guest-dive');
    await hp.keyboard.up('KeyJ');
    await hp.keyboard.up('KeyS');
    await gp.keyboard.up('KeyS');
    await RH.waitFor((n) => __pf.match.pk.taken[0] > n || __pf.match.state !== __pf.ST.PENS, at2.taken[0], 5000);
    const res2 = await hp.evaluate(() => ({ saved: __pf.match.pk.saved, scored: __pf.match.pk.scored }));
    check('shoot-out online: the guest keeps goal for the host\'s kick: DOWN + PASS (once the taker has started) dives its keeper (team 1\'s) on the host (diving, or up again: the host learns of it a link delay later)',
      okAim2 && okDive && dive.dived && dive.humanK && dive.slot && dive.keeper === 5 && (dive.state === 4 || dive.state === 2),
      JSON.stringify({ dive, res2 }));
    // to the end (the CPU takes both sides' remaining kicks, so it is quick): the result on both
    // (rollback: both computers' matches hand the kicks to the CPU, the guest's first)
    // (once the guest shows the last kick's result too: a kick still under way there reads the
    // controls, and only this test ever takes them away)
    await RG.waitFor(() => __pf.match.state !== __pf.ST.PENS || __pf.match.pk.phase === 3, null, 4000);
    await gp.evaluate(() => { const m = __pf.match; m.teams[0].ctrl = null; m.teams[1].ctrl = null; });
    await hp.evaluate(async () => {
      const { ST } = __pf, m = __pf.match, frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      m.teams[0].ctrl = null; m.teams[1].ctrl = null;
      let g = 0;
      while (!(m.state === ST.FULLTIME && m.pensDone) && g++ < 1000) { __pf.rb.until((m) => m.state === ST.FULLTIME && m.pensDone, 60); await frame(); }
    });
    const okEnd = await RG.waitFor(() => __pf.match.state === __pf.ST.FULLTIME && __pf.match.pensDone && __pf.match.stateT > 1.7, null, 8000);
    await RG.frames(5);
    const hs = await hp.evaluate(() => ({ p: Array.from(__pf.match.pensScore), s: Array.from(__pf.match.score), names: __pf.match.info.map((x) => x.name) }));
    const gs = await gp.evaluate(() => ({ p: Array.from(__pf.match.pensScore), over: __pf.app.pens0 >= 0 }));
    const th = await RH.litTexts(), tg = await RG.litTexts();
    await RG.pal('pens-result');
    await RH.pal('pens-result');
    const w = hs.p[0] > hs.p[1] ? 0 : 1;
    check('shoot-out online: decided on the host -> the result on both, PENALTIES and the winner by name with the shoot-out score (versus), the same on the guest',
      okEnd && gs.p.join() === hs.p.join() && gs.over && hs.s[0] === hs.s[1] && /PENALTIES/.test(th) && /PENALTIES/.test(tg) &&
      th.includes(hs.names[w]) && tg.includes(hs.names[w]) && /WIN/.test(tg) && !/YOU WIN|YOU LOSE/.test(tg) && /THE HOST CHOOSES A REMATCH/.test(tg),
      `shoot-out ${hs.p} (${hs.names[w]} win), dive kick ${JSON.stringify(res2)}`);
    await hp.evaluate(() => { __pf.settings.drawPens = false; });
  }

  // fouls online (the host's FOULS on, the default): the FREE KICK call on the guest; a penalty the
  // guest takes and one it keeps, through its keys
  {
    await hp.evaluate(() => { __pf.app.onlineHalf = 120; __pf.startOnlineHost(__pf.app.onlineSetup); });
    const mid = await hp.evaluate(() => __pf.app.onlineMid);
    const okStart = await RG.waitFor((mid) => __pf.app.rb.mid === mid && __pf.match.fouls !== null && __pf.match.pk !== null, mid, 6000);
    const hostFouls = await hp.evaluate(() => __pf.match.fouls !== null);
    const ev0 = await gp.evaluate(() => __pf.rb.ev[14]);
    const fk = await hp.evaluate(() => __pf.forceFoul(false, 0));
    const okFk = await RG.waitFor(() => __pf.match.state === __pf.ST.DEAD && __pf.match.restart.kind === 1, null, 3000);
    await RG.frames(3);
    const tfk = await RG.texts();
    const gf = await gp.evaluate(() => ({ ev: __pf.rb.ev[14], fouls: Array.from(__pf.match.fouls) }));
    const hf = await hp.evaluate(() => Array.from(__pf.match.fouls));
    await RG.pal('free-kick');
    check('fouls online: the start says fouls (the host\'s FOULS); a foul on the host: the FREE KICK call on the guest, EV.FOUL presented there (the whistle), the foul counts match',
      okStart && hostFouls && fk && okFk && /FREE KICK/.test(tfk) && gf.ev >= ev0 + 1 && gf.fouls.join() === hf.join() && hf[1] >= 1,
      `events ${ev0}->${gf.ev}, fouls host ${hf} guest ${gf.fouls}`);
    // the free kick's set-up and whistle on the guest (docs/specs/prio-3-free-kicks.md): the ball on
    // the host's spot, the host's taker on it, the guest's copy of the fouling side out of the
    // 40 px circle, the short FREE KICK - PASS OR SHOOT line (the host's human takes it)
    const okReady = await RG.waitFor(() => { const m = __pf.match; return m.state === __pf.ST.DEAD && m.restart.kind === 1 && m.stateT >= 2.1 && m.ball.owner !== null; }, null, 6000);
    await RG.frames(3);
    const tready = await RG.texts();
    const gset = await gp.evaluate(() => { const m = __pf.match, b = m.ball; let near = 99; for (const q of m.teams[1].players) near = Math.min(near, Math.hypot(q.x - b.x, q.y - b.y)); return { near, bx: b.x, by: b.y, owner: b.owner ? b.owner.team.idx : -1 }; });
    const hset = await hp.evaluate(() => { const m = __pf.match; return { rx: m.restart.x, ry: m.restart.y, dead: m.state === __pf.ST.DEAD }; });
    await RG.pal('free-kick-ready');
    check('fouls online: the guest sees the free kick\'s set-up and whistle: the ball on the host\'s spot with the host\'s taker on it, no opponent within 40 px, the FREE KICK - PASS OR SHOOT line',
      okReady && hset.dead && /FREE KICK - PASS OR SHOOT/.test(tready) && Math.hypot(gset.bx - hset.rx, gset.by - hset.ry) < 1 && gset.owner === 0 && gset.near >= 39,
      `ball ${gset.bx.toFixed(1)},${gset.by.toFixed(1)} (spot ${hset.rx.toFixed(1)},${hset.ry.toFixed(1)}), nearest opponent ${gset.near.toFixed(1)} px`);
    // a penalty for the guest's side (team 1 fouled in team 0's area): the guest takes it
    const pen = await hp.evaluate(() => __pf.forceFoul(true, 1));
    const okCall = await RG.waitFor(() => __pf.match.state === __pf.ST.DEAD && __pf.match.restart.kind === 2, null, 3000);
    await RG.frames(2);
    const tcall = await RG.texts();
    const okSet = await RH.waitFor(() => __pf.match.state === __pf.ST.PENALTY && __pf.match.pk.phase === 1, null, 6000);
    const set = await hp.evaluate(() => { const pk = __pf.match.pk; return { kt: pk.kt, humanT: pk.humanT, slot: pk.slotT === __pf.match.teams[1].ctrl, end: pk.end }; });
    await gp.keyboard.down('KeyS');
    await sleep(350);
    await gp.keyboard.down('KeyJ');
    await sleep(300);
    await RG.frames(2);
    const gpk = await gp.evaluate(() => ({ state: __pf.match.state, kt: __pf.match.pk.kt, humanT: __pf.match.pk.humanT, aim: __pf.match.pk.aimY }));
    const tpen = await RG.litTexts();
    await RG.pal('penalty-guest-taker');
    await gp.keyboard.up('KeyJ');
    await gp.keyboard.up('KeyS');
    const okStrike = await RH.waitFor(() => __pf.match.state !== __pf.ST.PENALTY, null, 4000);
    const st = await hp.evaluate(() => { const m = __pf.match, pk = m.pk; return { state: m.state, flight: pk.flight, aim: pk.aimY, charge: pk.charge, score: Array.from(m.score) }; });
    check('fouls online: a penalty for the guest\'s side - PENALTY on the guest, then the set piece; the guest\'s taker aims (DOWN) and strikes (SHOOT held, released) through its keys',
      pen && okCall && /PENALTY/.test(tcall) && okSet && set.kt === 1 && set.humanT && set.slot && gpk.state === 7 && gpk.kt === 1 && gpk.humanT && gpk.aim > 0.3 &&
      /HOLD SHOOT, RELEASE/.test(tpen) && okStrike && st.aim > 0.3 && st.charge > 0.1, JSON.stringify({ set, gpk, st }));
    // a penalty against the guest's side (team 0 fouled in team 1's area): the guest keeps goal
    const pen2 = await hp.evaluate(() => __pf.forceFoul(true, 0));
    const okSet2 = await RH.waitFor(() => __pf.match.state === __pf.ST.PENALTY && __pf.match.pk.phase === 1, null, 6000);
    await hp.keyboard.down('KeyJ');
    await sleep(250);
    await gp.keyboard.down('KeyW');
    await sleep(60);
    await gp.keyboard.press('Space');
    const okDive = await RH.waitFor(() => __pf.match.pk.dived === true, null, 2000);
    const dive = await hp.evaluate(() => { const pk = __pf.match.pk, k = pk.keeper; return { kt: pk.kt, dived: pk.dived, humanK: pk.humanK, slot: pk.slotK === __pf.match.teams[1].ctrl, keeper: k.gi, state: k.state }; });
    await RG.frames(2);
    const tkp = await RG.litTexts();
    await RG.pal('penalty-guest-keeper');
    await hp.keyboard.up('KeyJ');
    await gp.keyboard.up('KeyW');
    await RH.waitFor(() => __pf.match.state !== __pf.ST.PENALTY, null, 4000);
    check('fouls online: a penalty against the guest\'s side - its keeper (team 1\'s) dives through its keys (UP + PASS once the host\'s taker has started; diving or up again on the host)',
      pen2 && okSet2 && okDive && dive.kt === 0 && dive.dived && dive.humanK && dive.slot && dive.keeper === 5 && (dive.state === 4 || dive.state === 2) && /PASS\+UP\/DOWN DIVES/.test(tkp),
      JSON.stringify(dive));
  }

  // no per-frame allocation on the host, with the guest playing; no desyncs; the message rate
  {
    const cdp = await H.ctx.newCDPSession(hp);
    await cdp.send('HeapProfiler.enable');
    // Warm the JIT the way the main suite does (five matches of sim ticks with the host's keys
    // mashed, and draws; rollback: the host's ticks, rebased every 600), then whole frames, then
    // a longer match to measure in, both keyboards playing (rollbacks every second or so).
    await hp.evaluate(() => {
      const { ST } = __pf, dn = __pf.input.down, la = __pf.input.latch;
      let seed = 12345, g = 0;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      __pf.app.onlineHalf = 0;            // full-length matches from here
      __pf.app.tickHook = (m) => {
        g++;
        if (g % 20 === 0) {
          dn[0] = dn[1] = dn[2] = dn[3] = 0;
          if (rnd() < 0.85) dn[(rnd() * 4) | 0] = 1;
          dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
          dn[10] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[10] = 1;
          if (rnd() < 0.25) la[8] = 1;
          if (rnd() < 0.1) la[28] = 1;
        }
        m.skip = true;
        if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
      };
      for (let k = 0; k < 5; k++) {
        __pf.startOnlineHost(__pf.app.onlineSetup);
        for (let j = 0; j < 60 && __pf.match.state !== ST.FULLTIME; j++) __pf.rb.until((m) => m.state === ST.FULLTIME, 600);
      }
      __pf.app.tickHook = null;
      dn.fill(0); la.fill(0);
      __pf.startOnlineHost(__pf.app.onlineSetup);
      for (let i = 0; i < 900; i++) __pf.drive(1, 16.7);
      __pf.startOnlineHost(__pf.app.onlineSetup);
    });
    const hostMid = await hp.evaluate(() => __pf.app.onlineMid);
    await RG.waitFor((mid) => __pf.app.rb !== null && __pf.app.rb.mid >= mid, hostMid, 5000);
    const keys = ['KeyD', 'KeyS', 'KeyA', 'KeyW'];
    const play = async (n) => {
      for (let i = 0; i < n; i++) {
        await gp.keyboard.down(keys[i % 4]);
        if (i % 3 === 0) await gp.keyboard.press('Space');
        if (i % 4 === 1) { await gp.keyboard.down('KeyJ'); await sleep(200); await gp.keyboard.up('KeyJ'); }
        await hp.keyboard.down(keys[(i + 2) % 4]);
        await sleep(400);
        await hp.keyboard.up(keys[(i + 2) % 4]);
        await gp.keyboard.up(keys[i % 4]);
      }
    };
    await play(16);
    // per message, sound or key (not per frame): the message handler, audio nodes, key events
    // (and net.js send: a JSON control message, a pause or a replay skip)
    // (and the players' pings: a timer's, every two seconds)
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)') || k.startsWith('online/net.js:onMessage') ||
      k.startsWith('online/net.js:ws.onmessage') || k.startsWith('online/snap.js:take') || k.startsWith('online/net.js:send:') ||
      /^online\/net\.js:(peerTick|schedulePeer|sendPing|gotPing|gotPong|relayBin):/.test(k);
    // Three windows, and up to three more while none is under the limit: what is made per frame
    // shows in every window, while the engine's own work on a function that has just met
    // something new (a branch real play takes and the warm-up did not) shows in one and is gone.
    const windows = [], ALLOC_LIMIT = 32;
    for (let i = 0; i < 6; i++) {
      if (i >= 3 && windows.some((w) => w.perFrame < ALLOC_LIMIT)) break;
      await cdp.send('HeapProfiler.collectGarbage');
      await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
      const fr0 = await hp.evaluate(() => __pf.app.frames);
      await play(12);
      const prof = await cdp.send('HeapProfiler.stopSampling');
      const fr1 = await hp.evaluate(() => __pf.app.frames);
      const mine = new Map();
      (function walk(n) {
        const cf = n.callFrame;
        if (cf.url.includes('/src/') && n.selfSize > 0) {
          const k = `${cf.url.split('/src/')[1]}:${cf.functionName || '(anon)'}:${cf.lineNumber + 1}`;
          mine.set(k, (mine.get(k) || 0) + n.selfSize);
        }
        for (const c of n.children || []) walk(c);
      })(prof.profile.head);
      const all = [...mine.entries()].sort((x, y) => y[1] - x[1]);
      const hot = all.filter(([k]) => !isEvent(k)).reduce((t, e) => t + e[1], 0);
      const ev = all.filter(([k]) => isEvent(k)).reduce((t, e) => t + e[1], 0);
      const frames = Math.max(1, fr1 - fr0);
      windows.push({ frames, perFrame: hot / frames, ev, all: all.filter(([k]) => !isEvent(k)), top: all.filter(([k]) => !isEvent(k)).slice(0, 4), evTop: all.filter(([k]) => isEvent(k)).slice(0, 3) });
    }
    for (const [i, w] of windows.entries()) {
      console.log(`      host window ${i + 1}: ${w.frames} frames, ${f1(w.perFrame)} B/frame, messages/sounds/keys ${w.ev} B`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
      for (const [k, v] of w.evTop) console.log(`        ${String(v).padStart(7)} B  ${k} (per message / sound / key)`);
    }
    const rates = windows.map((w) => w.perFrame).sort((a, b) => a - b);
    const st = () => { const s = __pf.app.rb; return { rollbacks: s.rollbacks, rolled: s.rolledTicks, max: s.maxRollback, stalls: __pf.rb.stalls, desyncs: s.desyncs, checked: s.checked,
      resyncs: s.resyncs, cur: s.cur, skipped: __pf.rb.skipped, nd: __pf.net.desyncs }; };
    const sh = await hp.evaluate(st), sg = await gp.evaluate(st);
    // (the online path's own code, apart from the match's and the drawing's: the frame loop's online part, the session, the connection)
    const ownOf = (w) => w.all.filter(([k]) => /^online\/(rollback|state|net|rtc)\.js:/.test(k) || /^main\.js:(rbFrame|rbTick|rbOnTick|ease\w+):/.test(k)).reduce((t, e) => t + e[1], 0) / w.frames;
    const own = windows.map(ownOf).sort((a, b) => a - b);
    check(`no per-frame allocation on the host's online match path (rollback: the inputs both ways, rollbacks and re-simulation; the best window under ${ALLOC_LIMIT} B/frame - three windows, ` +
      'up to six while none is under it)',
      rates[0] < ALLOC_LIMIT, `B/frame best ${f1(rates[0])}, median ${f1(rates[rates.length >> 1])}, worst ${f1(rates[rates.length - 1])} of ${rates.length} windows; the online code's own share: best ${f1(own[0])}, ` +
      `worst ${f1(own[own.length - 1])}; host rollbacks ${sh.rollbacks} (${sh.rolled} ticks re-simulated, longest ${sh.max})`);
    check('no desyncs in natural play (both keyboards, about a minute): every checkpoint hash compared equal on both computers',
      sh.desyncs === 0 && sg.desyncs === 0 && sh.checked > 20 && sg.checked > 20 && sh.resyncs === 0 && sg.resyncs === 0,
      `checkpoints compared host ${sh.checked} guest ${sg.checked}; desyncs ${sh.desyncs}/${sg.desyncs}; rollbacks host ${sh.rollbacks} (max ${sh.max}) guest ${sg.rollbacks} (max ${sg.max}); stalled frames ${sh.stalls}/${sg.stalls}; events not presented twice ${sh.skipped}/${sg.skipped}`);
    const rateOf = (page) => page.evaluate(async () => {
      const s = __pf.app.rb, s0 = s.sent, r0 = s.received, f0 = __pf.app.frames, t0 = performance.now();
      await new Promise((r) => setTimeout(r, 2000));
      const dt = (performance.now() - t0) / 1000;
      return { sent: (s.sent - s0) / dt, got: (s.received - r0) / dt, fps: (__pf.app.frames - f0) / dt };
    });
    const [rh, rg] = await Promise.all([rateOf(hp), rateOf(gp)]);
    check('the inputs go both ways at about 60 messages a second each way (one a frame with a new tick, never more than the 60 ticks a second)',
      rh.sent > 0.85 * Math.min(rh.fps, 60) && rh.sent < 62 && rg.sent > 0.85 * Math.min(rg.fps, 60) && rg.sent < 62 && rh.got > 45 && rg.got > 45,
      `host sends ${f1(rh.sent)}/s (gets ${f1(rh.got)}) at ${f1(rh.fps)} fps, guest ${f1(rg.sent)}/s (gets ${f1(rg.got)}) at ${f1(rg.fps)} fps`);
    await cdp.detach();
  }

  // the guest leaves: the host sees OPPONENT LEFT, then the title
  {
    await RG.press('Escape');
    await RG.press('KeyQ');
    const gt = await gp.evaluate(() => __pf.app.screen);
    const ok = await RH.waitFor(() => __pf.app.screen === 7 && __pf.online.screen === 'left', null, 4000);
    const t = await RH.texts();
    await RH.pal('opponent-left');
    const okT = await RH.waitFor(() => __pf.app.screen === 0, null, 7000);
    check('the guest leaves (ESC, Q -> its title): the host sees OPPONENT LEFT, then the title by itself',
      gt === 0 && ok && /OPPONENT LEFT/.test(t) && okT, `guest screen ${gt}, host left ${ok}, title ${okT}`);
  }

  // TOGETHER VS CPU: the host chooses it, picks both clubs (the guest sees each pick), the
  // match-up on both, then a co-op match: the engine's co-op on the host with the guest as P2
  {
    await RH.waitFor(() => __pf.app.screen === 0, null, 8000);
    await RH.toOnline();
    await RH.press('Enter');
    await RH.waitFor(() => __pf.net.status === 'room');
    const code3 = (await RH.ui()).netCode;
    await RG.toOnline();
    await RG.press('ArrowDown');
    await RG.press('Enter');
    await gp.keyboard.type(code3);
    await RG.press('Enter');
    const okM = await RH.waitFor(() => __pf.online.screen === 'mode') && await RG.waitFor(() => __pf.online.screen === 'mode');
    if (!(await RH.ui()).coop) await RH.press('ArrowDown');
    const okC = await RG.waitFor(() => __pf.online.ui.coop === true, null, 3000);
    await RH.press('Enter');
    const okP = await RH.waitFor(() => __pf.online.screen === 'pick');
    const okW = await RG.waitFor(() => __pf.online.screen === 'wait' && __pf.online.ui.wait === 'pick');
    await RG.frames(3);
    const th0 = await RH.texts(), tg0 = await RG.litTexts();
    await RH.pal('together-pick');
    await RG.pal('together-wait');
    check('TOGETHER VS CPU: the host chooses it (the guest\'s screen follows) and picks your club first (TOGETHER - PICK YOUR TEAM); the guest waits (THE HOST IS PICKING YOUR TEAM)',
      okM && okC && okP && okW && /TOGETHER - PICK YOUR TEAM/.test(th0) && /TOGETHER VS CPU/.test(tg0) && /YOUR TEAM/.test(tg0) && /THE HOST IS PICKING/.test(tg0),
      `${okM} ${okC} ${okP} ${okW}`);
    const at5 = await RH.pickTo(5);
    await RH.press('Enter');
    const okP2 = await RH.waitFor(() => __pf.online.screen === 'pick' && __pf.online.ui.role === 1);
    const okG1 = await RG.waitFor(() => __pf.online.ui.picks[0] === 5, null, 3000);
    await RG.frames(3);
    const clubs = await hp.evaluate(() => [__pf.online.edits.clubs[5].name, __pf.online.edits.clubs[12].name]);
    const th1 = await RH.texts(), tg1 = await RG.litTexts();
    await RG.pal('together-wait-cpu');
    check('TOGETHER: then the CPU\'s club (TOGETHER - PICK THE CPU TEAM, your club tagged YOU); the guest sees your club as soon as it is picked (and THE CPU being picked)',
      at5 && okP2 && okG1 && /TOGETHER - PICK THE CPU TEAM/.test(th1) && /YOU/.test(th1) && tg1.includes(clubs[0]) && /THE CPU/.test(tg1), `${clubs} | ${tg1.slice(0, 160)}`);
    const at12 = await RH.pickTo(12);
    await RH.press('Enter');
    const okV = await RH.waitFor(() => __pf.online.screen === 'vs') && await RG.waitFor(() => __pf.online.screen === 'vs');
    const uh = await RH.ui(), ug = await RG.ui();
    const th2 = await RH.litTexts(), tg2 = await RG.litTexts();
    await RH.pal('together-vs');
    await RG.pal('together-vs-guest');
    check('TOGETHER: the match-up on both (ONLINE TOGETHER, HOME - HOST + GUEST v AWAY - CPU, the same clubs, the host\'s DIFFICULTY); the host kicks off, the guest waits',
      at12 && okV && uh.picks.join() === '5,12' && ug.picks.join() === '5,12' && /ONLINE TOGETHER - MATCH-UP/.test(th2) && /HOME - HOST \+ GUEST/.test(th2) &&
      /AWAY - CPU/.test(th2) && /DIFFICULTY/.test(th2) && /HOME - HOST \+ GUEST/.test(tg2) && /AWAY - CPU/.test(tg2) && /ENTER - KICK OFF/.test(th2) &&
      /WAITING FOR THE HOST TO KICK OFF/.test(tg2), `${uh.picks} / ${ug.picks}`);
    // kick off: the engine's co-op on the host, the same match on the guest
    await hp.evaluate(() => { __pf.app.onlineHalf = 20; });
    await RH.press('Enter');
    const okK = await RG.waitFor(() => __pf.app.screen === 1 && __pf.app.online === 2, null, 6000) && await RH.waitFor(() => __pf.app.screen === 1);
    await RG.frames(10);
    const hm = await hp.evaluate(() => {
      const m = __pf.match, t = m.teams[0];
      return { engine: m.mode, app: __pf.app.mode, c1: t.ctrl === __pf.rbSlots[0], c2: t.h2.ctrl === __pf.rbSlots[1], cpu: m.teams[1].ctrl === null,
        info: m.info.map((x) => x.name).join('-'), coop: __pf.app.onlineSetup.coop, fouls: m.fouls !== null, two: __pf.input.twoPlayer };
    });
    const gm = await gp.evaluate(() => {
      const m = __pf.match, t = m.teams[0];
      return { coop: t.h2.ctrl !== null, cpu: m.teams[1].ctrl === null, info: m.info.map((x) => x.name).join('-'), hud: __pf.app.hudSide, fouls: m.fouls !== null };
    });
    check('TOGETHER kick-off: both computers run the engine\'s co-op (mode 1p, the host P1, the guest team 0\'s second human, team 1 the CPU; start says coop)',
      okK && hm.engine === '1p' && hm.app === 'online' && hm.c1 && hm.c2 && hm.cpu && hm.coop === true && !hm.two && gm.coop && gm.cpu && gm.info === hm.info && gm.hud === -1 && gm.fouls === hm.fouls,
      JSON.stringify({ hm, gm }));
    // the guest's HUD at kick-off (both forwards near the centre): P1's WHITE marker, its own
    // (P2's) YELLOW, as on one computer
    await RG.pal('coop-guest-kickoff');
    const mk = await gp.evaluate(async () => {
      const { PAL_U8, C } = await import('./src/palette.js');
      const rgb = (i) => (PAL_U8[i * 3] << 16) | (PAL_U8[i * 3 + 1] << 8) | PAL_U8[i * 3 + 2];
      const W = rgb(C.WHITE), Y = rgb(C.YELLOW);
      const m = __pf.match, t = m.teams[0], sc = __pf.scene;
      const shot = () => { sc.alpha = 1; __pf.render(); return __pf.renderer.readFrame(); };
      const all = shot();
      const c2 = t.h2.ctrl; t.h2.ctrl = null;
      const one = shot();
      const c1 = t.ctrl; t.ctrl = null;
      const none = shot();
      t.ctrl = c1; t.h2.ctrl = c2;
      __pf.render();
      const camX = sc.camX, camY = sc.camY, w = all.w, h = all.h;
      const box = (p, A, B) => {
        const cx = Math.round(p.x) - camX, cy = Math.round(p.y) - camY;
        let white = 0, yellow = 0, n = 0;
        for (let y = cy - 48; y < cy; y++) for (let x = cx - 6; x < cx + 14; x++) {
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const i = ((h - 1 - y) * w + x) * 4;
          const a = (A.data[i] << 16) | (A.data[i + 1] << 8) | A.data[i + 2];
          const b = (B.data[i] << 16) | (B.data[i + 1] << 8) | B.data[i + 2];
          if (a === b) continue;
          n++; if (a === W) white++; if (a === Y) yellow++;
        }
        return { n, white, yellow };
      };
      return { p1: box(t.players[t.selected], one, none), p2: box(t.players[t.h2.selected], all, one) };
    });
    check('co-op online: the guest\'s HUD has P1\'s WHITE marker and its own YELLOW one (P2\'s, with its 2)',
      mk.p1.white >= 6 && mk.p1.yellow === 0 && mk.p2.yellow >= 6 && mk.p2.white === 0, `P1 ${JSON.stringify(mk.p1)} P2 ${JSON.stringify(mk.p2)}`);
    // the guest's keys move P2's player on the host, the host's keys P1's
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 8000);
    await hp.evaluate(() => {
      const w = window.__co = { v1: 0, v2: 0, n1: 0, n2: 0 };
      __pf.app.tickHook = (m) => {
        const t = m.teams[0], s0 = t.ctrl, s1 = t.h2.ctrl;      // (the inputs as the host's match used them)
        if (s1.mx > 0.5) { w.v2 += t.players[t.h2.selected].vx; w.n2++; }
        if (s0.mx < -0.5) { w.v1 += t.players[t.selected].vx; w.n1++; }
      };
    });
    await gp.keyboard.down('KeyD');
    await hp.keyboard.down('KeyA');
    await sleep(1200);
    await RG.frames(2);
    await RG.pal('coop-guest-hud');
    await gp.keyboard.up('KeyD');
    await hp.keyboard.up('KeyA');
    const co = await hp.evaluate(() => { __pf.app.tickHook = null; return window.__co; });
    check('co-op online: the guest\'s RIGHT moves P2\'s player on the host (team 0\'s second human) right, the host\'s LEFT moves P1\'s left, at the same time',
      co.n2 > 20 && co.n1 > 20 && co.v2 / co.n2 > 20 && co.v1 / co.n1 < -20, `P2 ticks ${co.n2} mean vx ${f1(co.v2 / Math.max(1, co.n2))}, P1 ticks ${co.n1} mean vx ${f1(co.v1 / Math.max(1, co.n1))}`);
    // full time, the host's side 2 goals up: the 1P / co-op verdict on both
    await hp.evaluate(async () => {
      const { ST } = __pf, m = __pf.match, frame = () => new Promise((r) => requestAnimationFrame(() => r()));
      let g = 0;
      while (m.state !== ST.FULLTIME && g++ < 4000) {
        m.skip = true;
        if (m.half === 2 && m.state === ST.PLAY && m.time < 0.5) { m.score[0] = m.score[1] + 2; }
        __pf.step(3);
        if (g % 10 === 0) await frame();
      }
    });
    const okR = await RG.waitFor(() => __pf.match.state === __pf.ST.FULLTIME && __pf.match.stateT > 1.7, null, 8000);
    await RG.frames(5);
    const tr = await RG.litTexts(), thr = await RH.litTexts();
    await RG.pal('coop-result-guest');
    await RH.pal('coop-result-host');
    check('co-op online: the result on both is the 1P / co-op verdict (YOU WIN!), the host\'s ENTER - REMATCH, the guest\'s THE HOST CHOOSES A REMATCH',
      okR && /YOU WIN!/.test(tr) && /YOU WIN!/.test(thr) && /THE HOST CHOOSES A REMATCH/.test(tr) && /ENTER - REMATCH/.test(thr), `${tr.slice(0, 120)}`);
    // the rematch keeps co-op
    await RH.waitFor(() => __pf.match.stateT >= 2.05, null, 6000);
    await RH.press('Enter');
    const okRe = await RG.waitFor(() => __pf.app.screen === 1 && __pf.match.state !== __pf.ST.FULLTIME && __pf.match.teams[0].h2.ctrl !== null && __pf.match.score[0] === 0, null, 6000);
    check('co-op online: ENTER on the host is a co-op rematch on both', okRe, '');
    // the guest leaves
    await RG.press('Escape');
    await RG.press('KeyQ');
    await RH.waitFor(() => __pf.app.screen === 7 && __pf.online.screen === 'left', null, 4000);
    await hp.evaluate(() => __pf.title()); await gp.evaluate(() => __pf.title());
  }

  // the protocol check: another build on the other computer
  {
    // (a) a guest page with another protocol number: both screens say it and leave the room
    await gp.evaluate((v) => { __pf.net.protocol = v; }, PROTOCOL + 1);
    await RH.toOnline();
    await RH.press('Enter');
    await RH.waitFor(() => __pf.net.status === 'room');
    const code4 = (await RH.ui()).netCode;
    await RG.toOnline();
    await RG.press('ArrowDown');
    await RG.press('Enter');
    await gp.keyboard.type(code4);
    await RG.press('Enter');
    const okH = await RH.waitFor(() => __pf.online.screen === 'version', null, 5000);
    const okG = await RG.waitFor(() => __pf.online.screen === 'version', null, 5000);
    const th = await RH.texts(), tg = await RG.texts();
    const nh = await RH.ui(), ng = await RG.ui();
    await RH.pal('version-host');
    await RG.pal('version-guest');
    check(`protocol: a guest of another build (its number ${PROTOCOL + 1}, the host's ${PROTOCOL}): both screens say UPDATE THE GAME ON BOTH COMPUTERS (RELOAD THE PAGE ON BOTH; which has the older copy) and leave the room`,
      okH && okG && /UPDATE THE GAME/.test(th) && /ON BOTH COMPUTERS/.test(th) && /RELOAD THE PAGE ON BOTH/.test(th) && /THIS COMPUTER HAS THE OLDER COPY/.test(th) &&
      /UPDATE THE GAME/.test(tg) && /ON BOTH COMPUTERS/.test(tg) && /THE OTHER COMPUTER HAS AN OLDER COPY/.test(tg) && nh.status === 'idle' && ng.status === 'idle' &&
      nh.app === 7 && ng.app === 7, `host ${nh.screen}/${nh.status} guest ${ng.screen}/${ng.status}`);
    await gp.evaluate((v) => { __pf.net.protocol = v; }, PROTOCOL);
    await RH.press('Enter'); await RG.press('Enter');
    const back = (await RH.ui()).screen === 'menu' && (await RG.ui()).screen === 'menu';
    // (b) an older build hosting (a raw client sending what Phase 5's host sent: no hi, hello first)
    const A = await wsClient();
    A.json({ t: 'host' });
    const room = await A.wait((m) => m.t === 'room');
    await RG.onlineRow(1);
    await RG.press('Enter');
    await gp.keyboard.type(room ? room.code : 'ZZZZ');
    await RG.press('Enter');
    const joined = await A.wait((m) => m.t === 'guest', 4000);
    const hi = await A.wait((m) => m.t === 'hi', 2000);
    A.json({ t: 'hello', edits: '', diff: 2 });
    const okOld = await RG.waitFor(() => __pf.online.screen === 'version', null, 4000);
    const leftA = await A.wait((m) => m.t === 'left', 3000);
    const tOld = await RG.texts();
    check(`protocol: an older build hosting (no hi, its hello first): the guest says UPDATE THE GAME ON BOTH COMPUTERS (the other has the older copy) and leaves (the old host is told left); the guest had said hi with ${PROTOCOL}`,
      back && room && joined && hi && hi.v === PROTOCOL && okOld && leftA && /UPDATE THE GAME/.test(tOld) && /THE OTHER COMPUTER HAS AN OLDER COPY/.test(tOld),
      `joined ${!!joined} hi ${JSON.stringify(hi)} left ${!!leftA}`);
    await RG.press('Enter');
    // (c) an older build joining: it says nothing until the host's pick; the host gives up after 3 s
    await RH.onlineRow(0);
    await RH.press('Enter');                       // HOST A MATCH
    await RH.waitFor(() => __pf.net.status === 'room');
    const code5 = (await RH.ui()).netCode;
    const B = await wsClient();
    B.json({ t: 'join', code: code5 });
    const jB = await B.wait((m) => m.t === 'joined', 3000);
    const hiB = await B.wait((m) => m.t === 'hi', 3000);
    const helloB = await B.wait((m) => m.t === 'hello', 3000);
    const t0 = Date.now();
    const okSil = await RH.waitFor(() => __pf.online.screen === 'version', null, 8000);
    const ms = Date.now() - t0;
    const leftB = await B.wait((m) => m.t === 'left', 3000);
    const tSil = await RH.texts();
    await RH.pal('version-old-guest');
    check(`protocol: an older build joining (silent: Phase 5's guest waits for the host's pick): the host, which said hi and hello with ${PROTOCOL}, says UPDATE THE GAME ON BOTH COMPUTERS after about 3 s and leaves`,
      jB && hiB && hiB.v === PROTOCOL && helloB && helloB.v === PROTOCOL && okSil && ms > 1500 && ms < 6000 && leftB && /UPDATE THE GAME/.test(tSil),
      `after ${ms} ms, left ${!!leftB}`);
    await hp.evaluate(() => __pf.title()); await gp.evaluate(() => __pf.title());
  }

  // again, and the host leaves (its tab closes) mid-match: the guest sees OPPONENT LEFT
  {
    await RH.toOnline();
    await RH.press('Enter');
    await RH.waitFor(() => __pf.net.status === 'room');
    const code2 = (await RH.ui()).netCode;
    await RG.toOnline();
    await RG.press('ArrowDown');
    await RG.press('Enter');
    const u0 = await RG.ui();
    await gp.keyboard.type(code2);
    await RG.press('Enter');
    await RH.waitFor(() => __pf.online.screen === 'mode');
    if ((await RH.ui()).coop) await RH.press('ArrowUp');       // VERSUS (the host's last choice was TOGETHER)
    await RG.waitFor(() => __pf.online.screen === 'mode' && __pf.online.ui.coop === false, null, 3000);
    await RH.press('Enter');
    await RH.waitFor(() => __pf.online.screen === 'pick');
    await RH.pickTo(20);                                      // a country (BRAZIL, NATIONS 1/2)
    await RH.press('Enter');
    await RG.waitFor(() => __pf.online.screen === 'pick');
    const sameAsHost = await RG.ui();
    await RG.pickTo(20);
    await RG.press('Enter');
    await RH.waitFor(() => __pf.online.screen === 'vs');
    await RG.waitFor(() => __pf.online.screen === 'vs');
    await RH.press('Enter');
    const inMatch = await RG.waitFor(() => __pf.app.screen === 1 && __pf.app.online === 2, null, 5000);
    await RG.frames(30);
    const mirror = await gp.evaluate(() => __pf.match.info.map((x) => x.name).join('-'));
    const spec2 = await gp.evaluate(() => [__pf.app.teamSpec.home, __pf.app.teamSpec.away]);
    await hp.close();
    const ok = await RG.waitFor(() => __pf.app.screen === 7 && __pf.online.screen === 'left', null, 5000);
    const t = await RG.texts();
    await RG.pal('opponent-left');
    const okT = await RG.waitFor(() => __pf.app.screen === 0, null, 7000);
    check('a second match with a country each (the JOIN code typed fresh; the guest may pick the host\'s team too: BRAZIL v BRAZIL, ids 20 on both, PROTOCOL 8)',
      u0.screen === 'join' && u0.code === '' && inMatch && sameAsHost.picks[0] === 20 && mirror === 'BRA-BRA' && spec2.join() === '20,20', `${u0.screen} ${mirror} ${spec2}`);
    check('the host\'s tab closes mid-match: the guest sees OPPONENT LEFT, then the title', ok && /OPPONENT LEFT/.test(t) && okT, `left ${ok} title ${okT}`);
  }

  // ---- the static site + a separate relay: the cloud's way, with the test's server as the relay ----
  const extraErrors = [];
  {
    py = spawn('python3', ['-m', 'http.server', String(PY_PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { const r = await fetch(`${PY_ORIGIN}/index.html`); if (r.ok) break; } catch (e) { /* not yet */ } await sleep(100); }
    const CH = await newPage(browser, { relay: RELAY });
    const CG = await newPage(browser, { relay: RELAY });
    const RCH = makeRun(CH.page, 'cloud-host'), RCG = makeRun(CG.page, 'cloud-guest');
    await CH.page.goto(PY_URL); await CG.page.goto(PY_URL);
    await RCH.boot(); await RCG.boot();
    await RCH.toOnline();
    const menuT = await RCH.texts();
    await RCH.pal('online-menu');
    await RCH.press('Enter');                      // HOST A MATCH
    const okRoom = await RCH.waitFor(() => __pf.net.status === 'room', null, 8000);
    const okPing = await RCH.waitFor(() => __pf.net.rtt >= 0, null, 8000);
    await RCH.frames(3);
    const hn = await CH.page.evaluate(() => ({ via: __pf.net.viaCloud, lan: __pf.net.triedLan, cloud: __pf.net.triedCloud, code: __pf.net.code, rtt: __pf.net.rtt }));
    const th = await RCH.litTexts();
    await RCH.pal('host-lobby');
    check('static site + relay: the ONLINE menu says friends can be in different homes or on the same Wi-Fi (a cloud relay is set)',
      /IN DIFFERENT HOMES OR ON THE SAME WI-FI/.test(menuT) && !/NPM RUN SERVER/.test(menuT), menuT.slice(0, 160));
    check('static site + relay: HOST - python\'s /ws fails, the relay (__pfRelay) is next: a code, viaCloud; YOUR FRIEND OPENS and this page\'s address (127.0.0.1:8158), no Wi-Fi line; PING n MS',
      okRoom && okPing && hn.via === true && hn.lan && hn.cloud && CODE_RE.test(hn.code) && th.includes(hn.code) && /YOUR FRIEND OPENS/.test(th) &&
      th.includes('127.0.0.1:8158') && !/SAME WI-FI/.test(th) && /THEN ONLINE - JOIN A MATCH/.test(th) && PING_RE.test(th), `${JSON.stringify(hn)}; ${th.slice(0, 220)}`);
    // the guest joins
    await RCG.toOnline();
    await RCG.onlineRow(1);
    await RCG.press('Enter');
    await RCG.frames(3);
    const tj = await RCG.litTexts();
    await RCG.pal('join');
    check('the join screen: TYPE THE CODE..., YOUR FRIEND HOSTS: ...; no "BOTH OF YOU ON THE SAME WI-FI" (the friend can be anywhere)',
      /TYPE THE CODE ON YOUR FRIEND'S SCREEN/.test(tj) && /YOUR FRIEND HOSTS/.test(tj) && !/BOTH OF YOU ON THE SAME WI-FI/.test(tj), tj.slice(0, 200));
    await CG.page.keyboard.type(hn.code);
    await RCG.press('Enter');
    const okM = await RCH.waitFor(() => __pf.online.screen === 'mode', null, 8000) && await RCG.waitFor(() => __pf.online.screen === 'mode', null, 8000);
    await RCG.waitFor(() => __pf.net.rtt >= 0, null, 8000);
    await RCG.frames(3);
    const vH = await CH.page.evaluate(() => ({ st: __pf.net.status, v: __pf.net.peerV, p: __pf.net.protocol }));
    const vG = await CG.page.evaluate(() => ({ st: __pf.net.status, v: __pf.net.peerV, p: __pf.net.protocol, via: __pf.net.viaCloud }));
    const tmh = await RCH.litTexts(), tmg = await RCG.litTexts();
    await RCH.pal('host-mode');
    await RCG.pal('guest-mode');
    check(`static site + relay: the guest joins through the relay; the version check passes on both (paired, the other side's protocol ${PROTOCOL}); the mode screens show PING n MS`,
      okM && vH.st === 'paired' && vH.v === vH.p && vG.st === 'paired' && vG.v === vG.p && vG.via === true && PING_RE.test(tmh) && PING_RE.test(tmg),
      JSON.stringify({ vH, vG, ping: [PING_RE.exec(tmh), PING_RE.exec(tmg)].map((m) => m && m[0]) }));
    // VERSUS: picks, the match-up, a short match
    await RCH.press('Enter');
    await RCH.waitFor(() => __pf.online.screen === 'pick');
    await RCH.press('Enter');
    await RCG.waitFor(() => __pf.online.screen === 'pick', null, 8000);
    await RCG.press('Enter');
    const okVs = await RCH.waitFor(() => __pf.online.screen === 'vs', null, 8000) && await RCG.waitFor(() => __pf.online.screen === 'vs', null, 8000);
    await RCG.frames(3);
    const tvs = await RCG.litTexts();
    await RCG.pal('guest-vs');
    check('static site + relay: VERSUS, both pick, the match-up on both (PING on it)', okVs && PING_RE.test(tvs), tvs.slice(0, 120));
    await CH.page.evaluate(() => { __pf.app.onlineHalf = 20; });
    await RCH.press('Enter');
    const okK = await RCG.waitFor(() => __pf.app.screen === 1 && __pf.app.online === 2, null, 8000);
    await RCH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 10000);
    const t0 = Date.now();
    const fr = (p) => p.evaluate(() => __pf.app.frames);
    const fh0 = await fr(CH.page), fg0 = await fr(CG.page);
    const s0 = await CG.page.evaluate(() => __pf.app.rb.received), i0 = await CH.page.evaluate(() => __pf.app.rb.received);
    await CG.page.keyboard.down('KeyD');
    await sleep(1200);
    const held = await CH.page.evaluate(() => __pf.match.teams[1].ctrl.mx);
    await CG.page.keyboard.up('KeyD');
    await sleep(300);
    const s1 = await CG.page.evaluate(() => __pf.app.rb.received), i1 = await CH.page.evaluate(() => __pf.app.rb.received);
    const fh = (await fr(CH.page)) - fh0, fg = (await fr(CG.page)) - fg0;
    const t1 = Date.now();
    const gd = await CG.page.evaluate(() => ({ via: __pf.net.viaCloud, inMatch: __pf.net.inMatch, mode: __pf.app.mode, desyncs: __pf.app.rb.desyncs, checked: __pf.app.rb.checked,
      stalls: __pf.rb.stalls, frames: __pf.app.frames, rollbacks: __pf.app.rb.rollbacks, max: __pf.app.rb.maxRollback }));
    const mh = await matchState(CH.page), mg = await matchState(CG.page);
    await RCG.pal('match');
    check('static site + relay: a short match - the inputs go both ways through the relay (a message each frame from each side; RIGHT held on the guest moves team 1 on the host: mx 1); same clubs and clock',
      okK && s1 - s0 >= 0.6 * fh && i1 - i0 >= 0.6 * fg && s1 - s0 >= 8 && i1 - i0 >= 8 && held === 1 && mh.info === mg.info && Math.abs(mh.time - mg.time) < 0.5,
      `host's +${s1 - s0} to the guest in ${fh} host frames, guest's +${i1 - i0} to the host in ${fg} guest frames (${((t1 - t0) / 1000).toFixed(2)} s), mx ${held}, ${mh.info} / ${mg.info}; guest stalled frames ${gd.stalls}, rollbacks ${gd.rollbacks} (max ${gd.max})`);
    check('static site + relay: through the cloud (viaCloud, inMatch), no desyncs',
      gd.via === true && gd.inMatch === true && gd.mode === 'guest' && gd.desyncs === 0, JSON.stringify(gd));
    // the guest leaves: OPPONENT LEFT on the host
    await RCG.press('Escape');
    await RCG.press('KeyQ');
    const okL = await RCH.waitFor(() => __pf.app.screen === 7 && __pf.online.screen === 'left', null, 6000);
    const tl = await RCH.texts();
    await RCH.pal('opponent-left');
    check('static site + relay: the guest leaves (ESC, Q): the host sees OPPONENT LEFT', okL && /OPPONENT LEFT/.test(tl), tl.slice(0, 100));
    RH.pals.push(...RCH.pals, ...RCG.pals);
    extraErrors.push(...CH.errors, ...CG.errors);
    await CH.ctx.close(); await CG.ctx.close();
  }

  // ---- the direct link (8.5): two pages that may connect to each other (window.__pfIce = []) ----
  {
    const DH = await newPage(browser, { ice: [] });
    const DG = await newPage(browser, { ice: [] });
    // (the test's handle on each page's peer connections: to cut the link from outside the game)
    const grab = () => {
      const RTC = window.RTCPeerConnection;
      window.__pcs = [];
      if (RTC) window.RTCPeerConnection = function (c) { const pc = new RTC(c); window.__pcs.push(pc); return pc; };
    };
    await DH.ctx.addInitScript(grab); await DG.ctx.addInitScript(grab);
    const dh = DH.page, dg = DG.page;
    const RDH = makeRun(dh, 'direct-host'), RDG = makeRun(dg, 'direct-guest');
    await dh.goto(URL); await dg.goto(URL);
    await RDH.boot(); await RDG.boot();
    await RDH.toOnline();
    await RDH.press('Enter');                      // HOST A MATCH
    await RDH.waitFor(() => __pf.net.status === 'room', null, 8000);
    const code = await dh.evaluate(() => __pf.net.code);
    await RDG.toOnline();
    await RDG.onlineRow(1);
    await RDG.press('Enter');
    await dg.keyboard.type(code);
    await RDG.press('Enter');
    const okM = await RDH.waitFor(() => __pf.online.screen === 'mode', null, 8000) && await RDG.waitFor(() => __pf.online.screen === 'mode', null, 8000);
    const taken = () => __pf.net.direct === true && __pf.net.peerRtt >= 0;
    const okD = await RDH.waitFor(taken, null, 12000) && await RDG.waitFor(taken, null, 12000);
    await RDH.frames(3); await RDG.frames(3);
    const nst = () => { const n = __pf.net; return { st: n.status, rtc: n.rtc, direct: n.direct, shaky: n.shaky, peer: n.peerRtt, relay: n.relayRtt, dir: n.directRtt, rtt: n.rtt, tries: n.rtcTries, pcs: window.__pcs.length }; };
    const nh = await dh.evaluate(nst), ng = await dg.evaluate(nst);
    const tdh = await RDH.litTexts(), tdg = await RDG.litTexts();
    await RDH.pal('mode');
    await RDG.pal('mode');
    check('the direct link: once paired and checked the host offers one, the relay passes its signalling, and it opens between the two pages (one connection each, the host\'s first try); ' +
      'measured and taken for the inputs on both; the relay\'s socket stays (paired, its ping known); the mode screens say DIRECT n MS',
      okM && okD && nh.st === 'paired' && ng.st === 'paired' && nh.rtc === 'open' && ng.rtc === 'open' && nh.direct && ng.direct && nh.dir >= 0 && ng.dir >= 0 && nh.peer === nh.dir && ng.peer === ng.dir &&
      nh.relay >= 0 && nh.tries === 1 && ng.tries === 0 && nh.pcs === 1 && ng.pcs === 1 && nh.rtt >= 0 && DIRECT_RE.test(tdh) && DIRECT_RE.test(tdg) && !PING_RE.test(tdh),
      `host ${JSON.stringify(nh)}; guest ${JSON.stringify(ng)}; ${[DIRECT_RE.exec(tdh), DIRECT_RE.exec(tdg)].map((m) => m && m[0]).join(' / ')}`);

    // VERSUS, both pick, the match-up, a match
    await RDH.press('Enter');
    await RDH.waitFor(() => __pf.online.screen === 'pick');
    await RDH.press('Enter');
    await RDG.waitFor(() => __pf.online.screen === 'pick', null, 8000);
    await RDG.press('Enter');
    const okVs = await RDH.waitFor(() => __pf.online.screen === 'vs', null, 8000) && await RDG.waitFor(() => __pf.online.screen === 'vs', null, 8000);
    await RDG.frames(3);
    const tvs = await RDG.litTexts();
    await RDG.pal('vs');
    await dh.evaluate(() => { __pf.app.onlineHalf = 200; });
    await RDH.press('Enter');
    const okK = await RDG.waitFor(() => __pf.app.screen === 1 && __pf.app.online === 2, null, 8000);
    await RDH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 10000);
    const cnt = () => {
      const n = __pf.net, r = __pf.app.rb;
      return { sd: n.sentDirect, sr: n.sentRelay, rd: n.recvDirect, rr: n.recvRelay, frames: __pf.app.frames, cur: r.cur, delay: r.delay, desyncs: r.desyncs, checked: r.checked, resyncs: r.resyncs,
        rollbacks: r.rollbacks, max: r.maxRollback, stalls: __pf.rb.stalls, eased: __pf.rb.eased, doubts: n.doubts, direct: n.direct, shaky: n.shaky, rtc: n.rtc, tries: n.rtcTries };
    };
    const both = async () => [await dh.evaluate(cnt), await dg.evaluate(cnt)];
    // (the host's allocations while it sends by the direct link: sampled over the next two steps,
    // after a second of play - the engine's own one-off work on a function new to it is not a frame's cost)
    await sleep(1000);
    const cdp = await DH.ctx.newCDPSession(dh);
    await cdp.send('HeapProfiler.enable');
    await cdp.send('HeapProfiler.collectGarbage');
    await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    const [h0, g0] = await both();
    await dg.keyboard.down('KeyD');
    await dh.keyboard.down('KeyA');
    await sleep(1200);
    const held = await dh.evaluate(() => __pf.match.teams[1].ctrl.mx);
    await dg.keyboard.up('KeyD');
    await dh.keyboard.up('KeyA');
    await sleep(400);
    const [h1, g1] = await both();
    const mh = await matchState(dh), mg = await matchState(dg);
    await RDH.pal('match');
    const fh = h1.frames - h0.frames, fg = g1.frames - g0.frames;
    // (none by the relay - unless a side came into doubt, on a computer that draws few frames a
    // second: it then sends by both for a moment, and the other side receives those)
    const quietRelay = (a, b) => (b.doubts === a.doubts ? b.sr === a.sr : b.sr - a.sr < 40);
    const quietFrom = (a, b, oa, ob) => (ob.doubts === oa.doubts ? b.rr === a.rr : b.rr - a.rr < 40);
    check('the direct link: the match-up says DIRECT; a match - every input message goes by the link (about one a frame each way, none through the relay), RIGHT held on the guest moves team 1 ' +
      'on the host; the same input delay on both, the same clubs and clock, no desync',
      okVs && DIRECT_RE.test(tvs) && okK && h1.sd - h0.sd >= 0.6 * fh && g1.sd - g0.sd >= 0.6 * fg && h1.rd - h0.rd >= 0.6 * fg && g1.rd - g0.rd >= 0.6 * fh && quietRelay(h0, h1) && quietRelay(g0, g1) &&
      quietFrom(h0, h1, g0, g1) && quietFrom(g0, g1, h0, h1) && held === 1 && h1.delay === g1.delay && h1.delay >= DELAY_MIN && h1.delay <= DELAY_MAX && h1.direct && g1.direct && h1.desyncs === 0 && g1.desyncs === 0 &&
      mh.info === mg.info && Math.abs(mh.time - mg.time) < 0.5,
      `host +${h1.sd - h0.sd} direct / +${h1.sr - h0.sr} relay in ${fh} frames (got +${h1.rd - h0.rd} / +${h1.rr - h0.rr}), guest +${g1.sd - g0.sd} / +${g1.sr - g0.sr} in ${fg} frames (got +${g1.rd - g0.rd} / +${g1.rr - g0.rr}); ` +
      `delay ${h1.delay}/${g1.delay}, mx ${held}, doubts ${h1.doubts}/${g1.doubts}, rollbacks ${h1.rollbacks} (max ${h1.max}) / ${g1.rollbacks} (max ${g1.max}), stalled frames ${h1.stalls}/${g1.stalls}`);

    // A correction eased on screen: the guest's messages are held for 10 ticks while its player
    // turns (a late burst, as a bad moment on Wi-Fi), so the host has guessed wrong for those
    // ticks and rolls back. Each frame on the host: every player's place in the match and his
    // offset on screen; and around one drawing, that the match's own values come back exactly.
    // (The slide is in time, EASE_TAU: at 60 frames a second a correction is spread over a dozen
    // frames, on a computer drawing 15 it is over within one, and the late burst may fall outside
    // the frames watched. The rollback and the slide's numbers are judged at 50 and up.)
    await dg.evaluate(() => { const n = __pf.net, send = n.sendRb; window.__holdTo = -1; n.sendRb = (v) => (__pf.app.rb !== null && __pf.app.rb.cur < window.__holdTo ? true : send(v)); });
    const sampling = dh.evaluate(() => new Promise((res) => {
      const m = __pf.match, P = m.players, b = m.ball, off = __pf.rb.ease, N = 80;
      const x = [], ox = [], y = [], oy = [];
      const r0 = __pf.app.rb.rollbacks, e0 = __pf.rb.eased;
      let n = 0, same = true, drawn = 0, t0 = 0;
      const keep = new Float64Array(46);
      const grabAll = () => { for (let i = 0; i < 10; i++) { const p = P[i]; keep[i * 4] = p.x; keep[i * 4 + 1] = p.px; keep[i * 4 + 2] = p.y; keep[i * 4 + 3] = p.py; }
        keep[40] = b.x; keep[41] = b.px; keep[42] = b.y; keep[43] = b.py; keep[44] = b.z; keep[45] = b.pz; };
      const sameAll = () => { for (let i = 0; i < 10; i++) { const p = P[i]; if (keep[i * 4] !== p.x || keep[i * 4 + 1] !== p.px || keep[i * 4 + 2] !== p.y || keep[i * 4 + 3] !== p.py) return false; }
        return keep[40] === b.x && keep[41] === b.px && keep[42] === b.y && keep[43] === b.py && keep[44] === b.z && keep[45] === b.pz; };
      const tick = () => {
        const fx = [], fy = [], gx = [], gy = [];
        let up = false;
        if (n === 0) t0 = performance.now();
        for (let i = 0; i < 10; i++) { fx.push(P[i].x); fy.push(P[i].y); gx.push(off[i * 3]); gy.push(off[i * 3 + 1]); if (off[i * 3] !== 0 || off[i * 3 + 1] !== 0) up = true; }
        x.push(fx); y.push(fy); ox.push(gx); oy.push(gy);
        if (up && drawn < 6) { grabAll(); __pf.render(); if (!sameAll()) same = false; drawn++; }
        if (++n < N) { requestAnimationFrame(tick); return; }
        // the player moved furthest by a correction: his largest step from one frame to the next
        // in the match (the jump) and as drawn (the match's place plus the offset)
        let who = -1, peak = 0, peakAt = -1;
        for (let f = 0; f < N; f++) for (let i = 0; i < 10; i++) { const d = Math.hypot(ox[f][i], oy[f][i]); if (d > peak) { peak = d; who = i; peakAt = f; } }
        let raw = 0, shown = 0, zeroAt = -1;
        if (who >= 0) {
          for (let f = 1; f < N; f++) {
            raw = Math.max(raw, Math.hypot(x[f][who] - x[f - 1][who], y[f][who] - y[f - 1][who]));
            shown = Math.max(shown, Math.hypot(x[f][who] + ox[f][who] - x[f - 1][who] - ox[f - 1][who], y[f][who] + oy[f][who] - y[f - 1][who] - oy[f - 1][who]));
          }
          for (let f = peakAt; f < N; f++) { let any = false; for (let i = 0; i < 10; i++) if (ox[f][i] !== 0 || oy[f][i] !== 0) any = true; if (!any) { zeroAt = f; break; } }
        }
        res({ who, peak, peakAt, zeroAt, raw, shown, same, drawn, rollbacks: __pf.app.rb.rollbacks - r0, eased: __pf.rb.eased - e0, max: __pf.app.rb.maxRollback,
          fps: (N - 1) * 1000 / (performance.now() - t0) });
      };
      requestAnimationFrame(tick);
    }));
    await dg.evaluate(() => { window.__holdTo = __pf.app.rb.cur + 10; });
    await dg.keyboard.down('KeyD');
    const es = await sampling;
    await dg.keyboard.up('KeyD');
    await sleep(700);
    const [h2, g2] = await both();
    // the host's allocations over those two steps, by function
    const prof = await cdp.send('HeapProfiler.stopSampling');
    await cdp.detach();
    const mine = new Map();
    (function walk(n) {
      const cf = n.callFrame;
      if (cf.url.includes('/src/') && n.selfSize > 0) {
        const k = `${cf.url.split('/src/')[1]}:${cf.functionName || '(anon)'}:${cf.lineNumber + 1}`;
        mine.set(k, (mine.get(k) || 0) + n.selfSize);
      }
      for (const c of n.children || []) walk(c);
    })(prof.profile.head);
    const sendB = [...mine.entries()].filter(([k]) => k.startsWith('online/net.js:sendRb:') || k.startsWith('online/rtc.js:send:')).reduce((t, e) => t + e[1], 0);
    // (the connection's own files only: the match's are measured, after a warm-up, further up)
    const onlineB = [...mine.entries()].filter(([k]) => k.startsWith('online/net.js') || k.startsWith('online/rtc.js')).sort((a, b) => b[1] - a[1]);
    for (const [k, v] of onlineB.slice(0, 4)) console.log(`        ${String(v).padStart(7)} B  ${k} (the host, ${h2.frames - h0.frames} frames by the direct link: per message or ping)`);
    check('the direct link: a correction is eased on screen - the guest\'s inputs arrive in one late burst, the host rolls back, and the player it had guessed wrong is drawn sliding to his place ' +
      '(his largest step on screen well under his jump in the match), the offsets gone within half a second; the drawing leaves the match\'s own values exactly as they were; no desync after it',
      es.same && h2.desyncs === 0 && g2.desyncs === 0 && h2.resyncs === 0 && g2.resyncs === 0 && h2.checked > h1.checked && g2.checked > g1.checked &&
      (es.fps < 50 || (es.rollbacks >= 1 && es.eased >= 1 && es.who >= 0 && es.peak > 1 && es.peak <= 40 && es.raw > 2 && es.shown < 0.7 * es.raw && es.zeroAt > es.peakAt && es.zeroAt - es.peakAt <= 30 && es.drawn >= 1)),
      `${es.fps < 50 ? `${Math.round(es.fps)} frames a second here: the slide's own numbers are judged at 50 and up; ` : ''}` +
      `player ${es.who}: offset up to ${es.peak.toFixed(1)} px (frame ${es.peakAt}), gone at frame ${es.zeroAt}; largest step in the match ${es.raw.toFixed(1)} px, on screen ${es.shown.toFixed(1)} px; ` +
      `rollbacks +${es.rollbacks} (longest ${es.max}), eased +${es.eased}; ${es.drawn} drawings checked, values kept ${es.same}; checkpoints compared ${h2.checked}/${g2.checked}; doubts ${h2.doubts}/${g2.doubts}`);
    // (the second step's held messages bring the host into doubt, as they should: that spell's own
    // ping and timer, made once, are counted here too and are not a frame's cost)
    check('the direct link: no per-frame allocation in sending by it (net.js sendRb and rtc.js send: under 6 B a frame sampled over the two steps above - anything made per frame would be 12 B a frame or more)',
      sendB < 6 * (h2.frames - h0.frames), `${sendB} B in sendRb / send over ${h2.frames - h0.frames} host frames; net.js and rtc.js in all ${onlineB.reduce((t, e) => t + e[1], 0)} B (the message handlers and the pings: per message, per ping)`);

    // the control messages still go by the relay: the host pauses, the guest holds; back again
    await RDH.press('Escape');
    const okP = await RDG.waitFor(() => __pf.app.hostPaused === true, null, 4000);
    const tp = await RDG.texts();
    await RDH.press('Enter');
    const okR = await RDG.waitFor(() => __pf.app.hostPaused === false, null, 4000);
    const [h3, g3] = await both();
    check('the direct link: a pause still goes by the relay (the host pauses: HOST PAUSED on the guest; ENTER: both play on), the link kept',
      okP && /HOST PAUSED/.test(tp) && okR && h3.direct && g3.direct && h3.rtc === 'open' && g3.rtc === 'open', `paused ${okP}, resumed ${okR}, ${h3.rtc}/${g3.rtc}`);

    // The link is cut from outside the game (the guest's connection closed under it): the relay
    // carries the inputs at once and the match goes on; the host makes a new link and it is taken.
    await sleep(300);
    const [h4, g4] = await both();
    const tCut = Date.now();
    await dg.evaluate(() => { for (const pc of window.__pcs) pc.close(); });
    await dg.keyboard.down('KeyS');
    const okOff = await RDH.waitFor(() => __pf.net.direct === false, null, 9000) && await RDG.waitFor(() => __pf.net.direct === false, null, 9000);
    const offMs = Date.now() - tCut;
    const [h5, g5] = await both();
    await sleep(1000);
    const [h6, g6] = await both();
    const heldS = await dh.evaluate(() => __pf.match.teams[1].ctrl.my);
    await dg.keyboard.up('KeyS');
    check('the direct link is cut mid-match (the guest\'s connection closed under the game): both sides are off it within seconds and the match goes on by the relay ' +
      '(the inputs both ways through it, DOWN held on the guest moves team 1 on the host, both clocks running, hardly a stalled frame), no desync',
      okOff && !h6.direct && !g6.direct && h6.sr - h5.sr >= 0.6 * (h6.frames - h5.frames) && g6.sr - g5.sr >= 0.6 * (g6.frames - g5.frames) && h6.rr > h5.rr && g6.rr > g5.rr && h6.sd === h5.sd && g6.sd === g5.sd &&
      heldS === 1 && h6.cur - h4.cur > 30 && g6.cur - g4.cur > 30 && h6.stalls - h4.stalls < 45 && g6.stalls - g4.stalls < 45 && h6.desyncs === 0 && g6.desyncs === 0,
      `off the link after ${offMs} ms; in the next second host +${h6.sr - h5.sr} by the relay (got +${h6.rr - h5.rr}), guest +${g6.sr - g5.sr} (got +${g6.rr - g5.rr}); ticks since the cut ${h6.cur - h4.cur}/${g6.cur - g4.cur}, ` +
      `stalled frames ${h6.stalls - h4.stalls}/${g6.stalls - g4.stalls}, doubts ${h6.doubts}/${g6.doubts}, rtc ${h6.rtc}/${g6.rtc}, my ${heldS}`);
    const okBack = await RDH.waitFor(() => __pf.net.direct === true && __pf.net.rtcTries === 2, null, 14000) && await RDG.waitFor(() => __pf.net.direct === true, null, 6000);
    const backMs = Date.now() - tCut;
    const [h7, g7] = await both();
    await sleep(1000);
    const [h8, g8] = await both();
    const pcs = [await dh.evaluate(() => window.__pcs.length), await dg.evaluate(() => window.__pcs.length)];
    check('...and the host tries again by itself: a second link (a new connection on each side) is measured and taken, the inputs are back on it (none through the relay), ' +
      'every checkpoint since the kick-off compared equal',
      okBack && h8.direct && g8.direct && h8.tries === 2 && pcs[0] === 2 && pcs[1] === 2 && h8.sd - h7.sd >= 0.6 * (h8.frames - h7.frames) && g8.sd - g7.sd >= 0.6 * (g8.frames - g7.frames) &&
      quietRelay(h7, h8) && quietRelay(g7, g8) && h8.desyncs === 0 && g8.desyncs === 0 && h8.resyncs === 0 && g8.resyncs === 0 && h8.checked > h4.checked && g8.checked > g4.checked,
      `back after ${backMs} ms (try ${h8.tries}); in the next second host +${h8.sd - h7.sd} direct / +${h8.sr - h7.sr} relay, guest +${g8.sd - g7.sd} / +${g8.sr - g7.sr}; checkpoints compared ${h8.checked}/${g8.checked}, ` +
      `desyncs ${h8.desyncs}/${g8.desyncs}, stalled frames in all ${h8.stalls}/${g8.stalls}`);
    // the guest leaves: the host is told by the relay, and its link is closed
    await RDG.press('Escape');
    await RDG.press('KeyQ');
    const okL = await RDH.waitFor(() => __pf.app.screen === 7 && __pf.online.screen === 'left', null, 6000);
    const end = await dh.evaluate(() => ({ rtc: __pf.net.rtc, direct: __pf.net.direct, states: window.__pcs.map((pc) => pc.connectionState).join() }));
    check('the direct link: the guest leaves (ESC, Q): the host sees OPPONENT LEFT, told by the relay; its connections are closed',
      okL && end.direct === false && end.rtc === 'off' && end.states === 'closed,closed', JSON.stringify(end));
    RH.pals.push(...RDH.pals, ...RDG.pals);
    extraErrors.push(...DH.errors, ...DG.errors);
    await DH.ctx.close(); await DG.ctx.close();
  }

  // ---- the game on GitHub Pages (routed from this folder): no own /ws, the address line --------
  {
    // (local-network-access: Chromium blocks a public site's page from reaching 127.0.0.1 unless
    // allowed; the real relay is on the internet, so only this test needs it)
    const P = await newPage(browser, { relay: RELAY, pages: true, permissions: ['local-network-access'] });
    const RP = makeRun(P.page, 'pages');
    await P.page.goto(PAGES_URL);
    await RP.boot();
    await RP.toOnline();
    await RP.press('Enter');
    const ok = await RP.waitFor(() => __pf.net.status === 'room', null, 8000);
    await RP.waitFor(() => __pf.net.rtt >= 0, null, 8000);
    await RP.frames(3);
    const n = await P.page.evaluate(() => ({ via: __pf.net.viaCloud, lan: __pf.net.triedLan, href: location.href }));
    const t = await RP.litTexts();
    await RP.pal('host-lobby');
    check('GitHub Pages: its own /ws is never tried, the cloud relay is; the host lobby shows YOUR FRIEND OPENS and LAZERX2REEM.GITHUB.IO/PIXEL-FOOTBALL (from location)',
      ok && n.via === true && n.lan === false && /YOUR FRIEND OPENS/.test(t) && t.includes('LAZERX2REEM.GITHUB.IO/PIXEL-FOOTBALL') && PING_RE.test(t), `${JSON.stringify(n)} ${t.slice(0, 200)}`);
    await RP.press('Escape');
    // the relay unreachable: CAN'T REACH THE GAME SERVER, check your internet (no npm advice)
    await P.page.evaluate((u) => { window.__pfRelay = u; }, NO_RELAY);
    await RP.press('Enter');
    const ok2 = await RP.waitFor(() => __pf.net.status === 'noserver', null, 8000);
    await RP.frames(3);
    const n2 = await P.page.evaluate(() => ({ lan: __pf.net.triedLan, cloud: __pf.net.triedCloud }));
    const t2 = await RP.texts();
    await RP.pal('cant-reach');
    check('GitHub Pages, the relay unreachable: CAN\'T REACH THE GAME SERVER, CHECK YOUR INTERNET CONNECTION, a third line; no npm run server advice',
      ok2 && !n2.lan && n2.cloud && /CAN'T REACH THE GAME SERVER/.test(t2) && /CHECK YOUR INTERNET CONNECTION/.test(t2) && /TRY LATER/.test(t2) && !/NPM RUN SERVER/.test(t2),
      `${JSON.stringify(n2)} ${t2.slice(0, 200)}`);
    RH.pals.push(...RP.pals);
    extraErrors.push(...P.errors);
    await P.ctx.close();
  }

  // ---- no relay reachable on a page with its own (failing) /ws; and no cloud relay at all ------
  {
    // python's page, __pfRelay a closed port: both tried, both fail
    const P = await newPage(browser);
    const RP = makeRun(P.page, 'noserver');
    await P.page.goto(PY_URL);
    await RP.boot();
    await RP.toOnline();
    await RP.press('Enter');
    const ok = await RP.waitFor(() => __pf.net.status === 'noserver', null, 8000);
    await RP.frames(3);
    const n = await P.page.evaluate(() => ({ lan: __pf.net.triedLan, cloud: __pf.net.triedCloud }));
    const t = await RP.texts();
    await RP.pal('host-cant-reach');
    await RP.press('Enter');
    const back = await RP.ui();
    await RP.press('ArrowDown');
    await RP.press('Enter');
    await P.page.keyboard.type('ACDE');
    await RP.press('Enter');
    const ok2 = await RP.waitFor(() => __pf.net.status === 'noserver', null, 8000);
    await RP.frames(3);
    const t2 = await RP.texts();
    await RP.pal('join-cant-reach');
    check('no relay reachable (python\'s page: its own /ws, then the cloud, both fail): HOST and JOIN say CAN\'T REACH THE GAME SERVER, CHECK YOUR INTERNET CONNECTION, and NPM RUN SERVER for the same Wi-Fi',
      ok && n.lan && n.cloud && /CAN'T REACH THE GAME SERVER/.test(t) && /CHECK YOUR INTERNET CONNECTION/.test(t) && /NPM RUN SERVER/.test(t) && back.screen === 'menu' &&
      ok2 && /CAN'T REACH THE GAME SERVER/.test(t2) && /NPM RUN SERVER/.test(t2), `${ok} ${ok2} ${JSON.stringify(n)}`);
    RH.pals.push(...RP.pals);
    extraErrors.push(...P.errors);
    await P.ctx.close();
    // no cloud relay set at all (RELAY_URL empty; __pfRelay ''): today's advice
    const Q = await newPage(browser, { relay: '' });
    const RQ = makeRun(Q.page, 'nocloud');
    await Q.page.goto(PY_URL);
    await RQ.boot();
    await RQ.toOnline();
    const tm = await RQ.texts();
    await RQ.press('Enter');
    const okQ = await RQ.waitFor(() => __pf.net.status === 'noserver', null, 8000);
    await RQ.frames(3);
    const tq = await RQ.texts();
    await RQ.pal('host');
    await RQ.press('Enter');
    await RQ.press('ArrowDown');
    await RQ.press('Enter');
    await Q.page.keyboard.type('ACDE');
    await RQ.press('Enter');
    const okQ2 = await RQ.waitFor(() => __pf.net.status === 'noserver', null, 8000);
    await RQ.frames(3);
    const tq2 = await RQ.texts();
    await RQ.pal('join');
    check('no cloud relay set (RELAY_URL empty) on another server\'s page: the menu and HOST / JOIN say START THE GAME WITH NPM RUN SERVER TO PLAY ONLINE, as before',
      /NPM RUN SERVER/.test(tm) && /ONE WI-FI/.test(tm) && okQ && /START THE GAME WITH NPM RUN SERVER TO PLAY ONLINE/.test(tq) && /NPM RUN SERVER/.test(tq) &&
      okQ2 && /START THE GAME WITH NPM RUN SERVER TO PLAY ONLINE/.test(tq2), `${okQ} ${okQ2}`);
    RH.pals.push(...RQ.pals);
    extraErrors.push(...Q.errors);
    await Q.ctx.close();
    py.kill('SIGTERM'); py = null;
  }

  // the pages' errors, palette and layout
  {
    const pals = [...RH.pals, ...RG.pals];
    const bad = pals.filter((p) => p.off > 0);
    check(`every online frame is palette-exact (${pals.length} frames)`, bad.length === 0, bad.map((p) => `${p.label} ${p.off}`).join(', '));
    frameSummary(pals, check);
    const errs = [...H.errors, ...G.errors, ...extraErrors].filter((e) => !/WebSocket|ERR_CONNECTION|404/.test(e));
    check('no page errors', errs.length === 0, errs.slice(0, 3).join(' | '));
  }

  // the server stops cleanly: a waiting host is told, exit 0, the port closes, nothing was logged
  {
    const W = await newPage(browser);
    const RW = makeRun(W.page, 'stop');
    await W.page.goto(URL);
    await RW.boot();
    await RW.toOnline();
    await RW.press('Enter');
    await RW.waitFor(() => __pf.net.status === 'room');
    const t0 = Date.now();
    server.kill('SIGTERM');
    for (let i = 0; i < 60 && !serverExit; i++) await sleep(50);
    const ms = Date.now() - t0;
    let refused = false;
    try { await fetch(ORIGIN + '/index.html'); } catch (e) { refused = true; }
    const told = await RW.waitFor(() => __pf.net.status === 'closed', null, 3000);
    await RW.frames(3);
    const t = await RW.texts();
    await RW.page.screenshot({ path: resolve(OUT, 'stop-host-lost.png') });
    check('SIGTERM: the server exits 0 within 3 s, the port closes, a waiting host shows CONNECTION LOST',
      serverExit && serverExit.code === 0 && ms < 3000 && refused && told && /CONNECTION LOST/.test(t), `exit ${JSON.stringify(serverExit)} in ${ms} ms`);
    const after = serverOut.slice(bannerEnd).trim();
    check('the server logged nothing about the players (no output after its start-up banner)', after === '', after.slice(0, 120));
    await W.ctx.close();
  }
} catch (e) {
  console.error('online_test crashed:', e);
  failed++;
} finally {
  if (browser) await browser.close().catch(() => {});
  if (py) py.kill('SIGTERM');
  if (server && !serverExit) { server.kill('SIGTERM'); await sleep(500); if (!serverExit) server.kill('SIGKILL'); }
}

const n = results.length;
console.log(`\n${n - failed}/${n} checks passed${failed ? `, ${failed} FAILED` : ''}. Screenshots in ${OUT}`);
process.exit(failed ? 1 : 0);
