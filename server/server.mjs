// Floodlight Fives online server (docs/specs/phase5-reach.md, 5.2). Zero dependencies:
// node:http, node:crypto (in ws.mjs), node:fs, node:os, node:path.
//
//   npm run server                          port 8090 on every network interface, so a friend
//                                           on the same Wi-Fi can open the printed address
//   node server/server.mjs --host 127.0.0.1 --port 8157     (tests: this computer only)
//
// It serves the game's own files (index.html, sw.js, the manifest, icons, the atlas and src/**.js;
// nothing else in the folder) and one WebSocket endpoint, /ws, that pairs two players. The role
// is in the URL (docs/specs/phase7-online-anywhere.md; the cloud relay, relay/, speaks the same):
//   GET /ws?host                                    -> {"t":"room","code":"ABCD","urls":[...]}
//   GET /ws?join=ABCD                               -> {"t":"joined"} (the host gets {"t":"guest"})
//                                                     or {"t":"nojoin","why":"NO ROOM"|"FULL"|"BUSY"},
//                                                     then the socket closes
// or, for copies of the game cached before that, in the first message on a plain GET /ws:
//   client -> server  {"t":"host"}                    -> {"t":"room",...} as above
//   client -> server  {"t":"join","code":"ABCD"}      -> {"t":"joined"} / {"t":"nojoin",...} (stays open)
//   once paired, every message (text or binary) is passed on to the other player unchanged;
//   when either leaves, the other gets {"t":"left"} and the room closes.
//   {"t":"ping"} (exactly) is answered {"t":"pong"} at any time and never passed on.
// --allow-origin <origin> also accepts sockets from pages at that origin (tests: the game served
// by another server on this computer); by default only pages this server served.
// Rooms have 4-letter codes from letters with no lookalikes. Nothing about the players is
// logged or stored: the only output is the start-up banner and fatal errors.
//
// Exports startServer({ host, port, root, quiet, origins }) -> Promise<{ server, close(), port, urls }>.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomInt } from 'node:crypto';
import { OP, CLOSE, WsError, checkHandshake, encodeFrame, closePayload, validCloseCode, FrameParser } from './ws.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_PORT = 8090;
export const DEFAULT_HOST = '0.0.0.0';
export const CODE_LETTERS = 'ACDEFGHJKMNPRTWXYZ';   // no B/8, I/1, L, O/Q/0, S/5, U/V
const MAX_MESSAGE = 256 * 1024;
const MAX_CONNS = 64;
const LOBBY_MS = 30000;          // a socket must host or join within this
const PING_MS = 15000;           // keep-alive ping; no reply by the next one: gone
const PING_TEXT = '{"t":"ping"}', PONG_TEXT = '{"t":"pong"}';   // the game's own ping (net.js)
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
};
// The game's files, and only those (the same set sw.js precaches, plus sw.js itself).
const SERVED = /^\/(index\.html|sw\.js|manifest\.webmanifest|icons\/[a-z0-9-]+\.png|assets\/atlas\.(json|png)|src\/([a-z0-9_-]+\/)*[a-z0-9_-]+\.js)$/;

function lanUrls(host, port) {
  const out = [];
  if (host === '0.0.0.0' || host === '::') {
    const nets = networkInterfaces();
    for (const name of Object.keys(nets)) {
      for (const a of nets[name] || []) {
        if (a.internal || (a.family !== 'IPv4' && a.family !== 4)) continue;
        out.push(`http://${a.address}:${port}`);
      }
    }
  } else out.push(`http://${host.includes(':') ? '[' + host + ']' : host}:${port}`);
  return out;
}

export function startServer(opts) {
  const o = opts || {};
  const host = o.host || DEFAULT_HOST, root = o.root || ROOT;
  const origins = Array.isArray(o.origins) ? o.origins.filter((x) => typeof x === 'string' && x) : [];
  const conns = new Set();
  const rooms = new Map();          // code -> { code, host: Conn, guest: Conn | null }
  let urls = [];

  // ---- static files --------------------------------------------------------------------------
  async function serveFile(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); res.end(); return; }
    let path = '/';
    try { path = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { path = ''; }
    if (path === '/') path = '/index.html';
    // the WebSocket endpoint without an Upgrade: not a WebSocket request
    if (path === '/ws') { res.writeHead(426, { Upgrade: 'websocket', Connection: 'Upgrade' }); res.end(); return; }
    if (!SERVED.test(path) || path.includes('..')) { notFound(res); return; }
    const file = resolve(root, '.' + path);
    if (!file.startsWith(root + sep)) { notFound(res); return; }
    let body;
    try { body = await readFile(file); } catch (e) { notFound(res); return; }
    res.writeHead(200, {
      'Content-Type': TYPES[extname(file)] || 'application/octet-stream',
      'Content-Length': body.length, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
  }
  function notFound(res) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }

  // ---- WebSocket connections -------------------------------------------------------------------
  class Conn {
    constructor(socket) {
      this.socket = socket;
      this.parser = new FrameParser({ maxMessage: MAX_MESSAGE, requireMask: true });
      this.room = null;
      this.alive = true;
      this.closed = false;
      this.fixed = false;          // the role came in the URL: a refusal closes the socket
      this.lobby = setTimeout(() => { if (this.room === null) this.close(CLOSE.POLICY); }, LOBBY_MS);
      socket.setNoDelay(true);
      socket.on('data', (d) => this.onData(d));
      socket.on('close', () => this.gone());
      socket.on('error', () => this.gone());
      conns.add(this);
    }
    send(op, data) {
      if (this.closed) return;
      try { this.socket.write(encodeFrame(op, data)); } catch (e) { this.gone(); }
    }
    json(obj) { this.send(OP.TEXT, JSON.stringify(obj)); }
    close(code) {
      if (this.closed) return;
      this.send(OP.CLOSE, closePayload(code || CLOSE.NORMAL));
      this.gone();
      try { this.socket.end(); } catch (e) { /* gone */ }
      setTimeout(() => { try { this.socket.destroy(); } catch (e) { /* gone */ } }, 500).unref();
    }
    onData(d) {
      this.alive = true;
      let msgs;
      try { msgs = this.parser.push(d); } catch (e) {
        this.close(e instanceof WsError ? e.code : CLOSE.PROTOCOL);
        return;
      }
      for (const m of msgs) {
        if (this.closed) return;
        if (m.op === OP.PING) this.send(OP.PONG, m.data);
        else if (m.op === OP.PONG) { /* alive */ }
        else if (m.op === OP.CLOSE) {
          let code = CLOSE.NORMAL;
          if (m.data.length >= 2) { const c = m.data.readUInt16BE(0); code = validCloseCode(c) ? c : CLOSE.PROTOCOL; }
          else if (m.data.length === 1) code = CLOSE.PROTOCOL;
          this.close(code);
          return;
        } else this.onMessage(m);
      }
    }
    onMessage(m) {
      // the game's ping: answered here, never passed on (paired or not)
      if (m.op === OP.TEXT && m.text === PING_TEXT) { this.send(OP.TEXT, PONG_TEXT); return; }
      const r = this.room;
      if (r !== null && r.guest !== null) {
        // paired: pass it on unchanged
        const peer = r.host === this ? r.guest : r.host;
        peer.send(m.op, m.data);
        return;
      }
      if (m.op !== OP.TEXT || r !== null) return;     // a waiting host has nothing to say yet
      let msg = null;
      try { msg = JSON.parse(m.text); } catch (e) { msg = null; }
      if (!msg || typeof msg !== 'object' || this.fixed) return;
      if (msg.t === 'host') this.host();
      else if (msg.t === 'join') this.join(typeof msg.code === 'string' ? msg.code.toUpperCase() : '');
    }
    // A refusal: with the role in the URL the socket has nothing more to do, so it closes.
    refuse(why) {
      this.json({ t: 'nojoin', why });
      if (this.fixed) this.close(CLOSE.NORMAL);
    }
    host() {
      if (rooms.size >= MAX_CONNS) { this.refuse('BUSY'); return; }
      let code = '';
      do {
        code = '';
        for (let i = 0; i < 4; i++) code += CODE_LETTERS[randomInt(CODE_LETTERS.length)];
      } while (rooms.has(code));
      const room = { code, host: this, guest: null };
      rooms.set(code, room);
      this.room = room;
      clearTimeout(this.lobby);
      this.json({ t: 'room', code, urls });
    }
    join(code) {
      const room = /^[A-Z]{4}$/.test(code) ? rooms.get(code) : undefined;
      if (!room) { this.refuse('NO ROOM'); return; }
      if (room.guest !== null) { this.refuse('FULL'); return; }
      room.guest = this;
      this.room = room;
      clearTimeout(this.lobby);
      this.json({ t: 'joined', code });
      room.host.json({ t: 'guest' });
    }
    // The socket is going (closed, errored, timed out): the room closes, the other player is told.
    gone() {
      if (this.closed) return;
      this.closed = true;
      clearTimeout(this.lobby);
      conns.delete(this);
      const r = this.room;
      this.room = null;
      if (r === null) return;
      if (rooms.get(r.code) === r) rooms.delete(r.code);
      const peer = r.host === this ? r.guest : r.host;
      r.host = null; r.guest = null;
      if (peer && !peer.closed) {
        peer.room = null;
        peer.json({ t: 'left' });
        peer.close(CLOSE.NORMAL);
      }
    }
  }

  const server = createServer((req, res) => { serveFile(req, res).catch(() => { try { res.destroy(); } catch (e) { /* gone */ } }); });
  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    let path = '', q = null;
    try { const u = new URL(req.url, 'http://x'); path = u.pathname; q = u.searchParams; } catch (e) { path = ''; }
    const hs = path === '/ws' ? checkHandshake(req, origins) : { ok: false, status: 404, reason: 'Not Found' };
    if (hs.ok && conns.size >= MAX_CONNS) { hs.ok = false; hs.status = 503; hs.reason = 'Service Unavailable'; }
    if (!hs.ok) {
      const extra = hs.headers ? Object.entries(hs.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('') : '';
      socket.end(`HTTP/1.1 ${hs.status} ${hs.reason}\r\nConnection: close\r\nContent-Length: 0\r\n${extra}\r\n`);
      return;
    }
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${hs.accept}\r\n\r\n`);
    const c = new Conn(socket);
    // the role in the URL (?host / ?join=CODE): paired on upgrade, as the first message would
    if (q !== null && q.has('host')) { c.fixed = true; c.host(); }
    else if (q !== null && q.has('join')) { c.fixed = true; c.join(String(q.get('join') || '').toUpperCase()); }
  });
  server.on('clientError', (e, socket) => { try { socket.destroy(); } catch (err) { /* gone */ } });

  // keep-alive: a ping every PING_MS; a socket that sent nothing since the last one is gone
  const pinger = setInterval(() => {
    for (const c of conns) {
      if (!c.alive) { c.gone(); try { c.socket.destroy(); } catch (e) { /* gone */ } continue; }
      c.alive = false;
      c.send(OP.PING, Buffer.alloc(0));
    }
  }, PING_MS);
  pinger.unref();

  function close() {
    clearInterval(pinger);
    for (const c of [...conns]) c.close(CLOSE.GOING_AWAY);
    return new Promise((done) => {
      server.close(() => done());
      if (server.closeAllConnections) server.closeAllConnections();
    });
  }

  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(o.port === undefined ? DEFAULT_PORT : o.port, host, () => {
      server.off('error', fail);
      const port = server.address().port;
      urls = lanUrls(host, port);
      done({ server, close, port, urls, rooms, conns });
    });
  });
}

// ---- command line --------------------------------------------------------------------------------
function argValue(args, name) {
  const i = args.indexOf(name);
  if (i >= 0 && i + 1 < args.length) return args[i + 1];
  const eq = args.find((a) => a.startsWith(name + '='));
  return eq ? eq.slice(name.length + 1) : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const host = argValue(args, '--host') || DEFAULT_HOST;
  const origins = (argValue(args, '--allow-origin') || '').split(',').map((x) => x.trim()).filter(Boolean);
  const portArg = argValue(args, '--port');
  const port = portArg === undefined ? DEFAULT_PORT : Number(portArg);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { console.error('--port: a number 0..65535'); process.exit(2); }
  let srv;
  try { srv = await startServer({ host, port, origins }); } catch (e) {
    console.error(e && e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Try --port with another number.` : 'Could not start: ' + (e && e.message));
    process.exit(1);
  }
  const lines = ['Floodlight Fives server listening on ' + host + ':' + srv.port];
  if (host === '0.0.0.0' || host === '::') {
    lines.push('  On this computer:    http://localhost:' + srv.port);
    if (srv.urls.length) for (const u of srv.urls) lines.push('  Friend on your Wi-Fi: ' + u);
    else lines.push('  (No Wi-Fi address found: connect to a network to play with a friend.)');
  } else {
    lines.push('  Open: ' + srv.urls[0]);
    lines.push('  Only this address can connect (--host ' + host + ').');
  }
  if (origins.length) lines.push('  Also takes players from pages at: ' + origins.join(', '));
  lines.push('  EXTRAS -> ONLINE in the game. Press Ctrl+C to stop.');
  console.log(lines.join('\n'));
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    const t = setTimeout(() => process.exit(0), 1500);
    t.unref();
    srv.close().then(() => process.exit(0));
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
