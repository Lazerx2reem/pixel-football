// Unit test of the online server's WebSocket framing (server/ws.mjs): the accept key, frame
// encoding at the length boundaries (125 / 126 / 65535 / 65536), masking, the streaming
// parser (split chunks, fragments, control frames between fragments), close frames, the
// protocol errors and their close codes, and the handshake checks. No sockets, no server.
//
//   node tools/ws_test.mjs          (npm run test:ws)

import { OP, CLOSE, WsError, acceptKey, checkHandshake, encodeFrame, closePayload, FrameParser } from '../server/ws.mjs';
import { randomBytes } from 'node:crypto';

let failed = 0, passed = 0;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
function errCode(fn) {
  try { fn(); return 0; } catch (e) { return e instanceof WsError ? e.code : -1; }
}
const parse = (bytes, opts) => new FrameParser(opts || { maxMessage: 1 << 20 }).push(bytes);
const MASK = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);

// 1. accept key (RFC 6455 section 1.3's example)
check('accept key matches the RFC 6455 example', acceptKey('dGhlIHNhbXBsZSBub25jZQ==') === 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');

// 2. RFC 6455 5.7 examples: an unmasked and a masked "Hello"
{
  const un = encodeFrame(OP.TEXT, 'Hello');
  const mk = encodeFrame(OP.TEXT, 'Hello', MASK);
  check('encode: unmasked "Hello" is the RFC example bytes', un.equals(Buffer.from([0x81, 0x05, 0x48, 0x65, 0x6c, 0x6c, 0x6f])), un.toString('hex'));
  check('encode: masked "Hello" is the RFC example bytes', mk.equals(Buffer.from([0x81, 0x85, 0x37, 0xfa, 0x21, 0x3d, 0x7f, 0x9f, 0x4d, 0x51, 0x58])), mk.toString('hex'));
  const p = parse(mk);
  check('parse: the masked RFC example unmasks to "Hello"', p.length === 1 && p[0].op === OP.TEXT && p[0].text === 'Hello');
}

// 3. lengths at each boundary: header layout, and a masked round trip in random chunks
for (const n of [0, 1, 125, 126, 127, 65535, 65536, 70000]) {
  const body = randomBytes(n);
  const f = encodeFrame(OP.BINARY, body);
  const hdr = n < 126 ? 2 : n < 65536 ? 4 : 10;
  let lenOk = f.length === hdr + n;
  if (n < 126) lenOk = lenOk && f[1] === n;
  else if (n < 65536) lenOk = lenOk && f[1] === 126 && f.readUInt16BE(2) === n;
  else lenOk = lenOk && f[1] === 127 && f.readUInt32BE(2) === 0 && f.readUInt32BE(6) === n;
  const m = randomBytes(4);
  const mf = encodeFrame(OP.BINARY, body, m);
  const P = new FrameParser({ maxMessage: 1 << 20 });
  const got = [];
  for (let i = 0; i < mf.length;) {
    const k = 1 + Math.floor(Math.random() * 3000);
    got.push(...P.push(mf.subarray(i, i + k)));
    i += k;
  }
  check(`length ${n}: header ${hdr} bytes, masked round trip in random chunks`,
    lenOk && mf.length === hdr + 4 + n && got.length === 1 && got[0].op === OP.BINARY && got[0].data.equals(body),
    `frame ${f.length} B, masked ${mf.length} B`);
}

// 4. one byte at a time, two frames back to back
{
  const a = encodeFrame(OP.TEXT, '{"t":"host"}', MASK), b = encodeFrame(OP.TEXT, 'second', MASK);
  const P = new FrameParser({});
  const got = [];
  const all = Buffer.concat([a, b]);
  for (let i = 0; i < all.length; i++) got.push(...P.push(all.subarray(i, i + 1)));
  check('parse: two frames fed one byte at a time', got.length === 2 && got[0].text === '{"t":"host"}' && got[1].text === 'second');
}

// 5. a Float32Array payload (the snapshots) round-trips exactly
{
  const f32 = new Float32Array([1, 3.25, -0.5, 123456.75, Math.PI]);
  const got = parse(encodeFrame(OP.BINARY, f32, MASK));
  const back = new Float32Array(got[0].data.buffer.slice(got[0].data.byteOffset, got[0].data.byteOffset + got[0].data.length));
  check('a Float32Array payload round-trips exactly', back.length === 5 && back.every((v, i) => v === f32[i]));
}

// 6. fragments, with a ping between them
{
  const frag = (fin, op, s) => {
    const f = encodeFrame(op, s, MASK);
    if (!fin) f[0] &= 0x7f;
    return f;
  };
  const bytes = Buffer.concat([frag(false, OP.TEXT, 'Hel'), encodeFrame(OP.PING, 'p', MASK), frag(false, OP.CONT, 'lo '), frag(true, OP.CONT, 'there')]);
  const got = parse(bytes);
  check('fragments are joined into one message; a ping between them comes first',
    got.length === 2 && got[0].op === OP.PING && got[0].data.toString() === 'p' && got[1].op === OP.TEXT && got[1].text === 'Hello there');
  check('a continuation with no start is a protocol error (1002)', errCode(() => parse(frag(true, OP.CONT, 'x'))) === CLOSE.PROTOCOL);
  check('a new message inside a fragmented one is a protocol error (1002)',
    errCode(() => parse(Buffer.concat([frag(false, OP.TEXT, 'a'), frag(true, OP.TEXT, 'b')]))) === CLOSE.PROTOCOL);
}

// 7. close frames
{
  const cp = closePayload(CLOSE.GOING_AWAY, 'bye');
  const got = parse(encodeFrame(OP.CLOSE, cp, MASK));
  check('close: code and reason round-trip', got.length === 1 && got[0].op === OP.CLOSE && got[0].data.readUInt16BE(0) === 1001 && got[0].data.subarray(2).toString() === 'bye');
  const empty = parse(encodeFrame(OP.CLOSE, null, MASK));
  check('close: an empty close frame parses', empty.length === 1 && empty[0].op === OP.CLOSE && empty[0].data.length === 0);
  const srv = encodeFrame(OP.CLOSE, closePayload(1000));
  check('close: the server\'s close frame is unmasked, 4 bytes', srv.length === 4 && srv[0] === 0x88 && srv[1] === 2 && srv.readUInt16BE(2) === 1000);
}

// 8. protocol errors
{
  check('an unmasked client frame is refused (1002)', errCode(() => parse(encodeFrame(OP.TEXT, 'x'))) === CLOSE.PROTOCOL);
  check('...unless masks are not required (a client parsing the server)', parse(encodeFrame(OP.TEXT, 'x'), { requireMask: false })[0].text === 'x');
  const big = encodeFrame(OP.PING, Buffer.alloc(126), MASK);
  check('a control frame over 125 bytes is refused (1002)', errCode(() => parse(big)) === CLOSE.PROTOCOL);
  const fragPing = encodeFrame(OP.PING, 'x', MASK); fragPing[0] &= 0x7f;
  check('a fragmented control frame is refused (1002)', errCode(() => parse(fragPing)) === CLOSE.PROTOCOL);
  const rsv = encodeFrame(OP.TEXT, 'x', MASK); rsv[0] |= 0x40;
  check('reserved bits (an extension) are refused (1002)', errCode(() => parse(rsv)) === CLOSE.PROTOCOL);
  const unk = encodeFrame(OP.TEXT, 'x', MASK); unk[0] = (unk[0] & 0xf0) | 3;
  check('an unknown opcode is refused (1002)', errCode(() => parse(unk)) === CLOSE.PROTOCOL);
  check('a message over the size limit is refused (1009)', errCode(() => parse(encodeFrame(OP.BINARY, Buffer.alloc(70000), MASK), { maxMessage: 65536 })) === CLOSE.TOO_BIG);
  const huge = Buffer.from([0x82, 0xff, 0, 0, 0, 1, 0, 0, 0, 0, 1, 2, 3, 4]);
  check('a 64-bit length over 4 GB is refused before any payload arrives (1009)', errCode(() => parse(huge)) === CLOSE.TOO_BIG);
  const badUtf = encodeFrame(OP.TEXT, Buffer.from([0xc3, 0x28]), MASK);
  check('a text message that is not UTF-8 is refused (1007)', errCode(() => parse(badUtf)) === CLOSE.BAD_DATA);
  const fragLimit = (() => {
    const P = new FrameParser({ maxMessage: 100 });
    const a = encodeFrame(OP.BINARY, Buffer.alloc(60), MASK); a[0] &= 0x7f;
    const b = encodeFrame(OP.CONT, Buffer.alloc(60), MASK);
    return errCode(() => { P.push(a); P.push(b); });
  })();
  check('fragments adding up over the limit are refused (1009)', fragLimit === CLOSE.TOO_BIG);
}

// 9. the handshake checks
{
  const key = randomBytes(16).toString('base64');
  const req = (over, method) => ({
    method: method || 'GET',
    headers: Object.assign({ host: '127.0.0.1:8157', upgrade: 'websocket', connection: 'keep-alive, Upgrade', 'sec-websocket-version': '13', 'sec-websocket-key': key, origin: 'http://127.0.0.1:8157' }, over),
  });
  const ok = checkHandshake(req({}));
  check('handshake: a browser\'s request is accepted with the right accept key', ok.ok && ok.accept === acceptKey(key));
  check('handshake: no Origin (a non-browser client) is accepted', checkHandshake(req({ origin: undefined })).ok);
  check('handshake: a POST is refused (405)', checkHandshake(req({}, 'POST')).status === 405);
  check('handshake: no Upgrade header is refused (400)', checkHandshake(req({ upgrade: undefined })).status === 400);
  check('handshake: Connection without upgrade is refused (400)', checkHandshake(req({ connection: 'keep-alive' })).status === 400);
  const v = checkHandshake(req({ 'sec-websocket-version': '8' }));
  check('handshake: another version is refused (426, naming 13)', v.status === 426 && v.headers['Sec-WebSocket-Version'] === '13');
  check('handshake: a missing key is refused (400)', checkHandshake(req({ 'sec-websocket-key': undefined })).status === 400);
  check('handshake: a key that is not 16 bytes is refused (400)', checkHandshake(req({ 'sec-websocket-key': 'c2hvcnQ=' })).status === 400);
  check('handshake: another site\'s Origin is refused (403)', checkHandshake(req({ origin: 'http://evil.example' })).status === 403);
  // --allow-origin: the game served by another server on this computer (tests' python page)
  const allow = ['http://127.0.0.1:8158'];
  check('handshake: an Origin on the allow list is accepted (server.mjs --allow-origin)', checkHandshake(req({ origin: 'http://127.0.0.1:8158' }), allow).ok);
  check('handshake: ...only that exact one: another port, another site still 403; no list: 403',
    checkHandshake(req({ origin: 'http://127.0.0.1:8159' }), allow).status === 403 && checkHandshake(req({ origin: 'http://evil.example' }), allow).status === 403 &&
    checkHandshake(req({ origin: 'http://127.0.0.1:8158' })).status === 403);
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
