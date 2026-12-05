// A minimal WebSocket (RFC 6455) for the online server: the opening handshake's checks and
// accept key, frame encoding, and a streaming frame parser. Text and binary messages,
// fragmentation, masking, ping / pong and close; no extensions, no subprotocols. node:crypto
// only. tools/ws_test.mjs tests it (npm run test:ws).
//
//   checkHandshake(req, allow?) -> { ok: true, accept } | { ok: false, status, reason, headers? }
//                                                   allow: more Origins accepted (exact strings)
//   encodeFrame(op, payload, mask?) -> Buffer       one whole (FIN) frame; `mask` (4 bytes) for a
//                                                   client's frames (tests), none for the server's
//   closePayload(code, reason?) -> Buffer           the body of a close frame
//   new FrameParser({ maxMessage, requireMask }) -> p
//     p.push(chunk) -> [{ op, data }]               whole messages (TEXT / BINARY, fragments
//                                                   joined) and control frames (CLOSE / PING / PONG)
//                                                   in order; throws a WsError { code } (the close
//                                                   code to send) on a protocol error

import { createHash } from 'node:crypto';

export const OP = { CONT: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 };
export const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const CLOSE = { NORMAL: 1000, GOING_AWAY: 1001, PROTOCOL: 1002, UNSUPPORTED: 1003, BAD_DATA: 1007, POLICY: 1008, TOO_BIG: 1009 };

const UTF8 = new TextDecoder('utf-8', { fatal: true });

export class WsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

export function acceptKey(key) {
  return createHash('sha1').update(key + GUID).digest('base64');
}

// The upgrade request's checks: GET, Upgrade: websocket, Connection: upgrade, version 13, a key
// of 16 base64 bytes, and (when the browser sends one) an Origin whose host is this server's
// Host, so another web page cannot open a socket to the game server through the browser.
// allow: Origins accepted as well (server.mjs --allow-origin: the game served elsewhere).
export function checkHandshake(req, allow) {
  const h = req.headers;
  if (req.method !== 'GET') return { ok: false, status: 405, reason: 'Method Not Allowed' };
  if (String(h.upgrade || '').toLowerCase() !== 'websocket') return { ok: false, status: 400, reason: 'Bad Request' };
  const conn = String(h.connection || '').toLowerCase().split(',').map((s) => s.trim());
  if (conn.indexOf('upgrade') < 0) return { ok: false, status: 400, reason: 'Bad Request' };
  if (String(h['sec-websocket-version'] || '') !== '13') {
    return { ok: false, status: 426, reason: 'Upgrade Required', headers: { 'Sec-WebSocket-Version': '13' } };
  }
  const key = String(h['sec-websocket-key'] || '');
  if (!/^[A-Za-z0-9+/]{22}==$/.test(key) || Buffer.from(key, 'base64').length !== 16) {
    return { ok: false, status: 400, reason: 'Bad Request' };
  }
  const origin = h.origin;
  if (origin !== undefined && !(Array.isArray(allow) && allow.indexOf(String(origin)) >= 0)) {
    let oh = '';
    try { oh = new URL(String(origin)).host; } catch (e) { oh = ''; }
    if (!oh || oh !== String(h.host || '')) return { ok: false, status: 403, reason: 'Forbidden' };
  }
  return { ok: true, accept: acceptKey(key) };
}

export function encodeFrame(op, payload, mask) {
  const data = payload === undefined || payload === null ? Buffer.alloc(0)
    : Buffer.isBuffer(payload) ? payload
    : typeof payload === 'string' ? Buffer.from(payload, 'utf8')
    : Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength);
  const n = data.length;
  const ext = n < 126 ? 0 : n < 65536 ? 2 : 8;
  const m = mask ? 4 : 0;
  const out = Buffer.allocUnsafe(2 + ext + m + n);
  out[0] = 0x80 | (op & 0x0f);
  if (ext === 0) out[1] = n;
  else if (ext === 2) { out[1] = 126; out.writeUInt16BE(n, 2); }
  else { out[1] = 127; out.writeUInt32BE(Math.floor(n / 4294967296), 2); out.writeUInt32BE(n >>> 0, 6); }
  if (m) {
    out[1] |= 0x80;
    mask.copy(out, 2 + ext, 0, 4);
    const o = 2 + ext + 4;
    for (let i = 0; i < n; i++) out[o + i] = data[i] ^ mask[i & 3];
  } else data.copy(out, 2 + ext);
  return out;
}

export function closePayload(code, reason) {
  const r = Buffer.from(reason || '', 'utf8');
  const b = Buffer.allocUnsafe(2 + r.length);
  b.writeUInt16BE(code, 0);
  r.copy(b, 2);
  return b;
}

// Close codes a peer may send (RFC 6455 7.4).
export function validCloseCode(c) {
  return (c >= 1000 && c <= 1003) || (c >= 1007 && c <= 1014) || (c >= 3000 && c <= 4999);
}

export class FrameParser {
  constructor(opts) {
    const o = opts || {};
    this.max = o.maxMessage > 0 ? o.maxMessage : 1 << 20;
    this.requireMask = o.requireMask !== false;
    this.buf = Buffer.alloc(0);
    this.frag = null;          // the message being assembled from fragments: { op, parts, n }
  }

  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out = [];
    for (;;) {
      const b = this.buf;
      if (b.length < 2) break;
      const fin = (b[0] & 0x80) !== 0, rsv = b[0] & 0x70, op = b[0] & 0x0f;
      const masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, p = 2;
      if (rsv) throw new WsError(CLOSE.PROTOCOL, 'reserved bits set (no extensions)');
      if (op !== OP.CONT && op !== OP.TEXT && op !== OP.BINARY && op !== OP.CLOSE && op !== OP.PING && op !== OP.PONG) {
        throw new WsError(CLOSE.PROTOCOL, 'unknown opcode ' + op);
      }
      const control = op >= 8;
      if (control && (!fin || len > 125)) throw new WsError(CLOSE.PROTOCOL, 'bad control frame');
      if (this.requireMask && !masked) throw new WsError(CLOSE.PROTOCOL, 'client frames must be masked');
      if (len === 126) {
        if (b.length < 4) break;
        len = b.readUInt16BE(2); p = 4;
      } else if (len === 127) {
        if (b.length < 10) break;
        const hi = b.readUInt32BE(2), lo = b.readUInt32BE(6);
        if (hi !== 0 || lo > this.max) throw new WsError(CLOSE.TOO_BIG, 'message too big');
        len = lo; p = 10;
      }
      if (len > this.max) throw new WsError(CLOSE.TOO_BIG, 'message too big');
      const mk = masked ? p : -1;
      if (masked) p += 4;
      if (b.length < p + len) break;
      const data = Buffer.from(b.subarray(p, p + len));
      if (masked) for (let i = 0; i < len; i++) data[i] ^= b[mk + (i & 3)];
      this.buf = b.subarray(p + len);
      if (control) { out.push({ op, data }); continue; }
      if (op === OP.CONT) {
        const f = this.frag;
        if (f === null) throw new WsError(CLOSE.PROTOCOL, 'continuation without a start');
        f.parts.push(data); f.n += len;
        if (f.n > this.max) throw new WsError(CLOSE.TOO_BIG, 'message too big');
        if (fin) { this.frag = null; out.push(this._message(f.op, Buffer.concat(f.parts, f.n))); }
        continue;
      }
      if (this.frag !== null) throw new WsError(CLOSE.PROTOCOL, 'new message inside a fragmented one');
      if (fin) out.push(this._message(op, data));
      else this.frag = { op, parts: [data], n: len };
    }
    return out;
  }

  _message(op, data) {
    if (op === OP.TEXT) {
      // invalid UTF-8 in a text message is a protocol error (1007)
      let s = '';
      try { s = UTF8.decode(data); } catch (e) { throw new WsError(CLOSE.BAD_DATA, 'text is not UTF-8'); }
      return { op, data, text: s };
    }
    return { op, data };
  }
}
