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
// Replays and weather are off (init scripts) except where a check is about them.
//
//   node tools/online_test.mjs [outDir]        (default .playtest/online)

import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { connect } from 'node:net';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frameRecord, frameSummary } from './frame_check.mjs';
import { OP, encodeFrame, FrameParser, acceptKey } from '../server/ws.mjs';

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
  const args = ['server/server.mjs', '--host', HOST, '--port', String(PORT)];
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

// A raw WebSocket client (masked frames from server/ws.mjs), for the room checks.
function wsClient() {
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
    s.write(`GET /ws HTTP/1.1\r\nHost: ${HOST}:${PORT}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n` +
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
      code: u.code, guest: u.guest, weather: u.weather, time: u.time, vsRow: u.vsRow, wait: u.wait, lost: u.lost,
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
  // Title row -> Enter (rows: 0 1 PLAYER .. 6 EXTRAS)
  R.title = async (row) => {
    const menu = await page.evaluate(() => __pf.app.menu);
    await R.press('ArrowDown', (row - menu + 7) % 7);
    await R.press('Enter');
  };
  // Title -> EXTRAS -> ONLINE (EXTRAS row 2)
  R.toOnline = async () => {
    await R.title(6);
    const sel = await page.evaluate(() => __pf.extras.ui.sel);
    await R.press('ArrowDown', (2 - sel + 7) % 7);
    await R.press('Enter');
  };
  R.waitFor = (fn, arg, ms = 8000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true).catch(() => false);
  // the club under the cursor -> id (league tab, then row), on a pick screen
  R.pickTo = async (id) => {
    let u = await R.ui();
    if (u.league !== id >> 3) await R.press('ArrowRight');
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

async function newPage(browser, opts) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 }, opts || {}));
  await ctx.addInitScript(() => { window.__pfReplaysOff = true; window.__pfWeatherOff = true; });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  return { ctx, page, errors };
}

// The match state on a page: the host's real match, or the guest's shadow.
const matchState = (page) => page.evaluate(() => {
  const m = __pf.match;
  return { state: m.state, time: m.time, half: m.half, score: Array.from(m.score), halfSeconds: m.halfSeconds, info: m.info.map((x) => x.name).join('-'),
    screen: __pf.app.screen, mode: __pf.app.mode, online: __pf.app.online, cond: __pf.weather.cond ? __pf.weather.cond.weather + '/' + __pf.weather.cond.time : 'none',
    hostPaused: __pf.app.hostPaused, guestMenu: __pf.app.guestMenu, replay: __pf.app.replay, guestReplay: __pf.guestRp.active,
    goals: __pf.guestEvCount ? __pf.guestEvCount[3] : 0 };
});

// A goal for team 0 put in on the host (its no. 5 credited), stepped a few ticks at a time
// with frames between, so the snapshots carry every event.
async function hostGoal(R) {
  return R.page.evaluate(async () => {
    const { ST } = __pf, m = __pf.match, b = m.ball;
    const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
    let g = 0;
    while (m.state !== ST.PLAY && g++ < 900) { m.skip = true; __pf.step(1); }
    const k = m.teams[1].players[0]; k.kickCd = 3; k.y = k.py = 150;
    const p = m.teams[0].players[4];
    b.owner = null; b.x = b.px = 470; b.y = b.py = 192; b.z = 0; b.vx = 300; b.vy = 0; b.vz = 0; b.spin = 0;
    b.out = false; b.inGoal = 0; b.lastTouch = p; m.teams[0].lastTouch = p; b.shotId++;
    g = 0;
    while (m.state !== ST.GOAL && g++ < 120) { __pf.step(2); await frame(); }
    return { goal: m.state === ST.GOAL, score: Array.from(m.score) };
  });
}

// ---- main ------------------------------------------------------------------------------------------
let browser = null, py = null;
try {
  await startServer();
  const banner = serverOut.slice(0, bannerEnd);
  check('the server starts on 127.0.0.1:8157 and says only this address can connect (never the LAN in tests)',
    banner.includes('listening on 127.0.0.1:8157') && banner.includes('Only this address can connect') && !banner.includes('0.0.0.0'), banner.split('\n')[0]);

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

  // ---- two pages: host and guest ----------------------------------------------------------------
  browser = await chromium.launch();
  const H = await newPage(browser);
  const G = await newPage(browser, { hasTouch: true });
  const hp = H.page, gp = G.page;
  const RH = makeRun(hp, 'host'), RG = makeRun(gp, 'guest');
  await hp.goto(URL); await gp.goto(URL);
  await RH.boot(); await RG.boot();

  // EXTRAS: seven rows, ONLINE third
  {
    await RH.title(6);
    const rows = await hp.evaluate(() => __pf.extras.ui.rows.map((r) => r.label).join(','));
    await RH.pal('extras-menu');
    await RH.press('ArrowDown', 2);
    await RH.press('Enter');
    const u = await RH.ui();
    await RH.pal('online-menu');
    const t = await RH.texts();
    check('EXTRAS rows TRAINING, CHALLENGES, ONLINE, RECORDS, ACHIEVEMENTS, SETTINGS, SAVES; ONLINE opens its menu (HOST A MATCH, JOIN A MATCH, BACK)',
      rows === 'TRAINING,CHALLENGES,ONLINE,RECORDS,ACHIEVEMENTS,SETTINGS,SAVES' && u.app === 7 && u.screen === 'menu' && /HOST A MATCH/.test(t) && /JOIN A MATCH/.test(t) && /BACK/.test(t), rows);
    // BACK row -> EXTRAS on ONLINE; ESC from the menu -> EXTRAS too
    await RH.press('ArrowUp');
    await RH.press('Enter');
    const back = await hp.evaluate(() => ({ app: __pf.app.screen, sel: __pf.extras.ui.sel }));
    await RH.press('Enter');
    await RH.press('Escape');
    const esc = await hp.evaluate(() => __pf.app.screen);
    await RH.press('Enter');
    check('ONLINE: the BACK row and ESC go back to EXTRAS (on ONLINE)', back.app === 4 && back.sel === 2 && esc === 4, `${back.app}/${back.sel} ${esc}`);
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
    const ok = await RG.waitFor(() => __pf.online.screen === 'wait');
    const u5 = await RG.ui();
    check('JOIN: BACKSPACE deletes, a fifth letter is ignored; ENTER joins (paired) and waits for the host',
      u4.code === code && ok && u5.status === 'paired' && u5.wait === 'host', `${u4.code} ${u5.screen} ${u5.status}`);
  }

  // picks: the host first, then the guest
  {
    const ok = await RH.waitFor(() => __pf.online.screen === 'pick');
    const uh = await RH.ui();
    await RH.pal('host-pick');
    await RG.pal('guest-wait');
    const tg = await RG.texts();
    check('the host picks first (HOST - PICK YOUR TEAM); the guest waits (THE HOST IS PICKING A CLUB)',
      ok && uh.role === 0 && /HOST - PICK YOUR TEAM/.test(await RH.texts()) && /THE HOST IS PICKING A CLUB/.test(tg), `${uh.screen} ${uh.role}`);
    const at = await RH.pickTo(3);
    await RH.press('Enter');
    const okG = await RG.waitFor(() => __pf.online.screen === 'pick');
    const ug = await RG.ui();
    const tg2 = await RG.texts();
    await RG.pal('guest-pick');
    await RH.pal('host-wait');
    check('then the guest picks (GUEST - PICK YOUR TEAM, the host\'s club tagged HOST, the host\'s clubs); the host waits',
      at && okG && ug.role === 1 && ug.picks[0] === 3 && /GUEST - PICK YOUR TEAM/.test(tg2) && /HOST/.test(tg2) &&
      (await RH.ui()).screen === 'wait' && /YOUR FRIEND IS PICKING A CLUB/.test(await RH.texts()), `${ug.screen} ${ug.picks}`);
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
    const two = await hp.evaluate(() => ({ two: __pf.input.twoPlayer, c1: __pf.match.teams[1].ctrl === __pf.input.slots[1], c0: __pf.match.teams[0].ctrl === __pf.input.slots[0] }));
    check('ENTER on the host kicks off on both: host mode online (team 1 = the guest\'s slot), guest mode guest; same clubs, 20 s halves, the same weather (RAIN)',
      ok && mh.mode === 'online' && mh.online === 1 && mg.mode === 'guest' && mg.online === 2 && two.c1 && two.c0 && !two.two &&
      mh.info === mg.info && mh.halfSeconds === 20 && mg.halfSeconds === 20 && mh.cond === mg.cond && mh.cond.startsWith('RAIN'),
      `host ${mh.info} ${mh.cond}, guest ${mg.info} ${mg.cond}`);
  }

  // the guest's input moves team 1's player on the host
  {
    await hp.evaluate(() => {
      const w = window.__onl = { mx: 0, passPresses: 0, ticks: 0, x0: 0, x1: 0, sel: -1 };
      __pf.app.tickHook = (m) => {
        const s = __pf.input.slots[1];
        w.ticks++;
        if (s.mx > w.mx) w.mx = s.mx;
        if (s.passPressed) w.passPresses++;
      };
    });
    // wait for play, then hold RIGHT on the guest for 1.2 s
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 8000);
    const x0 = await hp.evaluate(() => { const t = __pf.match.teams[1]; window.__onl.sel = t.selected; return t.players[t.selected].x; });
    await gp.keyboard.down('KeyD');
    await sleep(1200);
    const mid = await hp.evaluate(() => { const t = __pf.match.teams[1]; return { x: t.players[window.__onl.sel].x, sel: t.selected, mx: __pf.input.slots[1].mx }; });
    await gp.keyboard.up('KeyD');
    await sleep(400);
    const after = await hp.evaluate(() => ({ mx: __pf.input.slots[1].mx, w: window.__onl }));
    await RG.pal('match');
    check('the guest\'s keys move team 1 on the host: RIGHT held -> slot mx 1 and the player runs right; released -> 0',
      after.w.mx === 1 && mid.mx === 1 && mid.x - x0 > 20 && after.mx === 0, `dx ${f1(mid.x - x0)}, mx held ${mid.mx}, after ${after.mx}`);
    // one tap of PASS on the guest: exactly one press on the host
    await hp.evaluate(() => { window.__onl.passPresses = 0; });
    await gp.keyboard.press('Space');
    await sleep(500);
    const pp = await hp.evaluate(() => window.__onl.passPresses);
    check('a tap of PASS on the guest is exactly one press on the host (latched, never lost or doubled)', pp === 1, `presses ${pp}`);
    await hp.evaluate(() => { __pf.app.tickHook = null; });
  }

  // the same clock and score on the guest
  {
    const h1 = await matchState(hp);
    const g = await matchState(gp);
    const h2 = await matchState(hp);
    check('live: the guest\'s clock is the host\'s, about 0.1 s behind (interpolated)',
      g.time >= h2.time - 0.02 && g.time <= h1.time + 0.1 + 1 / 30 + 0.08, `host ${f1(h1.time)}..${f1(h2.time)} guest ${g.time.toFixed(3)}`);
    const gl = await hostGoal(RH);
    const okS = await RG.waitFor((s) => __pf.match.score[0] === s[0] && __pf.match.score[1] === s[1], gl.score, 3000);
    await RG.frames(10);
    const g2 = await matchState(gp);
    const tg = await RG.texts();
    await RG.pal('goal');
    check('a goal on the host reaches the guest: the same score, the GOAL event (sound, flash) and GOAL! on screen',
      gl.goal && okS && g2.goals >= 1 && g2.state === 2 && /GOAL!/.test(tg), `host ${gl.score} guest ${g2.score} goal events ${g2.goals}`);
    // host paused: both clocks still, the same
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY || __pf.match.state === __pf.ST.KICKOFF, null, 8000);
    await RH.press('Escape');
    await sleep(500);
    const hp1 = await matchState(hp), gp1 = await matchState(gp);
    const tp = await RG.texts();
    await RG.pal('host-paused');
    await RH.pal('paused');
    check('the host pauses: the guest shows HOST PAUSED, and the same clock and score exactly',
      hp1.screen === 1 && gp1.hostPaused && /HOST PAUSED/.test(tp) && Math.abs(gp1.time - hp1.time) < 1e-4 && gp1.score.join() === hp1.score.join(),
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

  // the host's goal replay plays on the guest
  {
    await hp.evaluate(() => { __pf.replay.off = false; });
    await RH.waitFor(() => __pf.match.state === __pf.ST.PLAY, null, 8000);
    await hostGoal(RH);
    const okH = await RH.waitFor(() => __pf.replay.active, null, 6000);
    const okG = await RG.waitFor(() => __pf.guestRp.active, null, 3000);
    await RG.frames(30);
    const tg = await RG.texts(), th = await RH.texts();
    await RG.pal('replay');
    // the host skips it with a hold (phase 6: SPACE held 0.5 s; a tap does not skip)
    await RH.press('Space');
    await RH.frames(5);
    const tapOn = await hp.evaluate(() => __pf.replay.active);
    await hp.keyboard.down('Space');
    const okEnd = await RG.waitFor(() => !__pf.guestRp.active, null, 4000);
    await hp.keyboard.up('Space');
    await hp.evaluate(() => { __pf.replay.off = true; });
    check('the host\'s goal replay plays on the guest (REPLAY on screen, no skip hint there: only the host skips), and ends there when the host skips it (a tap does not, SPACE held does)',
      okH && okG && /REPLAY/.test(tg) && !/HOLD/.test(tg) && /HOLD ENTER - SKIP/.test(th) && tapOn && okEnd,
      `host ${okH} guest ${okG}; hint on the host ${/HOLD ENTER - SKIP/.test(th)}, on the guest ${/HOLD/.test(tg)}; after a tap ${tapOn}; ended ${okEnd}`);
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
    const okR = await RG.waitFor(() => __pf.app.screen === 1 && __pf.match.state !== __pf.ST.FULLTIME && __pf.match.score[0] === 0 && __pf.net.snaps.mid === 2, null, 6000);
    const r2 = await matchState(gp);
    check('ENTER on the host: a rematch on both (the same clubs, 0-0, a new match number)', okR && r2.info === hs.info, `${r2.info} ${r2.score}`);
  }

  // the host picks the cage (PITCH on the match-up): the start message carries it, and the
  // guest builds the same indoor match and draws its look (CLEAR / INDOOR, the cage pitch)
  {
    const cageLook = () => ({ cage: __pf.match.cage === true, scene: __pf.scene.cage, pitch: __pf.weather.pitch,
      cond: __pf.weather.cond.weather + '/' + __pf.weather.cond.time, mid: __pf.net.snaps.mid });
    await hp.evaluate(() => { __pf.startOnlineHost(Object.assign({}, __pf.app.onlineSetup, { cage: true })); });
    const ok = await RG.waitFor(() => __pf.app.screen === 1 && __pf.net.snaps.mid === 3 && __pf.match.cage === true, null, 6000);
    await RG.frames(5);
    const gl = await gp.evaluate(cageLook), hl = await hp.evaluate(cageLook);
    await RG.pal('cage');
    check('online in the cage: the host\'s start carries it; the guest builds the same indoor match (CLEAR / INDOOR, the cage pitch)',
      ok && hl.cage && gl.cage && gl.scene === true && gl.pitch === 'C' && gl.cond === 'CLEAR/INDOOR' && hl.cond === 'CLEAR/INDOOR',
      JSON.stringify({ gl, hl }));
    // back to grass for the rest of the suite
    await hp.evaluate(() => { __pf.startOnlineHost(Object.assign({}, __pf.app.onlineSetup, { cage: false })); });
    const okG = await RG.waitFor(() => __pf.net.snaps.mid === 4 && __pf.match.cage === false && __pf.scene.cage === false, null, 6000);
    check('...and the next start without it is grass again on the guest', okG, '');
  }

  // no per-frame allocation on the host, with the guest playing
  {
    const cdp = await H.ctx.newCDPSession(hp);
    await cdp.send('HeapProfiler.enable');
    // Warm the JIT the way the main suite does (five matches of sim ticks with both sides'
    // inputs mashed - the host's keys and the guest's messages - and draws), then whole frames
    // (ticks, snapshots, drawing), then a longer match to measure in.
    await hp.evaluate(() => {
      const { ST } = __pf, L = __pf.net.remote.last, dn = __pf.input.down, la = __pf.input.latch;
      let seed = 12345;
      const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      __pf.app.onlineHalf = 0;            // full-length matches from here
      for (let k = 0; k < 5; k++) {
        __pf.startOnlineHost(__pf.app.onlineSetup);
        let g = 0;
        while (__pf.match.state !== ST.FULLTIME && g++ < 30000) {
          if (g % 20 === 0) {
            dn[0] = dn[1] = dn[2] = dn[3] = 0;
            if (rnd() < 0.85) dn[(rnd() * 4) | 0] = 1;
            dn[9] = rnd() < 0.2 ? 1 : 0; if (dn[9]) la[9] = 1;
            dn[10] = rnd() < 0.3 ? 1 : 0; if (rnd() < 0.3) la[10] = 1;
            if (rnd() < 0.25) la[8] = 1;
            if (rnd() < 0.1) la[28] = 1;
            L[1] = Math.round(rnd() * 2 - 1); L[2] = Math.round(rnd() * 2 - 1);
            L[3] = (rnd() < 0.2 ? 2 : 0) | (rnd() < 0.3 ? 4 : 0);
            for (let j = 0; j < 4; j++) if (rnd() < 0.15) L[4 + j] = (L[4 + j] + 1) % 65536;
          }
          __pf.match.skip = true; __pf.step(1);
          if ((g & 7) === 0) { __pf.scene.alpha = (g & 63) / 64; __pf.render(); }
        }
      }
      dn.fill(0); la.fill(0);
      __pf.startOnlineHost(__pf.app.onlineSetup);
      for (let i = 0; i < 900; i++) { if (i % 30 === 0) L[1] = -L[1] || 1; __pf.drive(1, 16.7); }
      L.fill(0); L[0] = 2;
      __pf.startOnlineHost(__pf.app.onlineSetup);
    });
    const hostMid = await hp.evaluate(() => __pf.app.onlineMid);
    await RG.waitFor((mid) => __pf.net.snaps.mid >= mid, hostMid, 5000);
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
    const isEvent = (k) => k.startsWith('audio.js') || k.startsWith('input.js:(anon)') || k.startsWith('online/net.js:onMessage') ||
      k.startsWith('online/net.js:ws.onmessage') || k.startsWith('online/snap.js:take');
    const windows = [];
    for (let i = 0; i < 3; i++) {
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
      windows.push({ frames, perFrame: hot / frames, ev, top: all.filter(([k]) => !isEvent(k)).slice(0, 4), evTop: all.filter(([k]) => isEvent(k)).slice(0, 3) });
    }
    for (const [i, w] of windows.entries()) {
      console.log(`      host window ${i + 1}: ${w.frames} frames, ${f1(w.perFrame)} B/frame, messages/sounds/keys ${w.ev} B`);
      for (const [k, v] of w.top) console.log(`        ${String(v).padStart(7)} B  ${k}`);
      for (const [k, v] of w.evTop) console.log(`        ${String(v).padStart(7)} B  ${k} (per message / sound / key)`);
    }
    const rates = windows.map((w) => w.perFrame).sort((a, b) => a - b);
    const sent = await hp.evaluate(() => ({ snaps: __pf.hostSnap.sent, dropped: __pf.hostSnap.dropped }));
    check('no per-frame allocation on the host\'s online match path (snapshots and the guest\'s input; best of three windows under 32 B/frame)',
      rates[0] < 32, `B/frame best ${f1(rates[0])}, median ${f1(rates[1])}, worst ${f1(rates[2])}; ${sent.snaps} snapshots sent`);
    const rate = await hp.evaluate(async () => {
      const s0 = __pf.hostSnap.sent, f0 = __pf.app.frames, t0 = performance.now();
      await new Promise((r) => setTimeout(r, 2000));
      return { snaps: (__pf.hostSnap.sent - s0) / ((performance.now() - t0) / 1000), fps: (__pf.app.frames - f0) / ((performance.now() - t0) / 1000) };
    });
    check('the host sends about 30 snapshots a second', rate.snaps > 25 && rate.snaps < 34, `${f1(rate.snaps)} snapshots/s at ${f1(rate.fps)} fps`);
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
    await RH.waitFor(() => __pf.online.screen === 'pick');
    await RH.press('Enter');
    await RG.waitFor(() => __pf.online.screen === 'pick');
    const sameAsHost = await RG.ui();
    await RG.pickTo(3);
    await RG.press('Enter');
    await RH.waitFor(() => __pf.online.screen === 'vs');
    await RG.waitFor(() => __pf.online.screen === 'vs');
    await RH.press('Enter');
    const inMatch = await RG.waitFor(() => __pf.app.screen === 1 && __pf.app.online === 2, null, 5000);
    await RG.frames(30);
    const mirror = await gp.evaluate(() => __pf.match.info.map((x) => x.name).join('-'));
    await hp.close();
    const ok = await RG.waitFor(() => __pf.app.screen === 7 && __pf.online.screen === 'left', null, 5000);
    const t = await RG.texts();
    await RG.pal('opponent-left');
    const okT = await RG.waitFor(() => __pf.app.screen === 0, null, 7000);
    check('a second match (the JOIN code typed fresh; the guest may pick the host\'s club too: a mirror match)',
      u0.screen === 'join' && u0.code === '' && inMatch && sameAsHost.picks[0] === 3 && /^(\w+)-\1$/.test(mirror), `${u0.screen} ${mirror}`);
    check('the host\'s tab closes mid-match: the guest sees OPPONENT LEFT, then the title', ok && /OPPONENT LEFT/.test(t) && okT, `left ${ok} title ${okT}`);
  }

  // a page not served by the game server
  {
    py = spawn('python3', ['-m', 'http.server', String(PY_PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { const r = await fetch(`http://127.0.0.1:${PY_PORT}/index.html`); if (r.ok) break; } catch (e) { /* not yet */ } await sleep(100); }
    const P = await newPage(browser);
    const RP = makeRun(P.page, 'noserver');
    await P.page.goto(`http://127.0.0.1:${PY_PORT}/index.html?debug=1`);
    await RP.boot();
    await RP.toOnline();
    await RP.press('Enter');
    const ok = await RP.waitFor(() => __pf.net.status === 'noserver', null, 5000);
    await RP.frames(3);
    const t = await RP.texts();
    await RP.pal('host');
    await RP.press('Enter');
    const back = await RP.ui();
    await RP.press('ArrowDown');
    await RP.press('Enter');
    await P.page.keyboard.type('ACDE');
    await RP.press('Enter');
    const ok2 = await RP.waitFor(() => __pf.net.status === 'noserver', null, 5000);
    await RP.frames(3);
    const t2 = await RP.texts();
    await RP.pal('join');
    check('served by another server (python http.server): HOST and JOIN say START THE GAME WITH NPM RUN SERVER TO PLAY ONLINE',
      ok && /START THE GAME WITH NPM RUN SERVER TO PLAY ONLINE/.test(t) && /NPM RUN SERVER/.test(t) && back.screen === 'menu' &&
      ok2 && /START THE GAME WITH NPM RUN SERVER TO PLAY ONLINE/.test(t2), `${ok} ${ok2}`);
    RH.pals.push(...RP.pals);
    await P.ctx.close();
    py.kill('SIGTERM'); py = null;
  }

  // the pages' errors, palette and layout
  {
    const pals = [...RH.pals, ...RG.pals];
    const bad = pals.filter((p) => p.off > 0);
    check(`every online frame is palette-exact (${pals.length} frames)`, bad.length === 0, bad.map((p) => `${p.label} ${p.off}`).join(', '));
    frameSummary(pals, check);
    const errs = [...H.errors, ...G.errors].filter((e) => !/WebSocket|ERR_CONNECTION|404/.test(e));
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
