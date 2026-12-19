'use strict';

// Minimal, zero-dependency RFC 6455 WebSocket server for localhost browser <-> server.js bridge.
// Supports text frames (JSON control/transcripts), binary frames (raw PCM16 audio), ping/pong, and fragmentation.

const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function buildFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || '');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

class LocalWebSocket extends EventEmitter {
  constructor(socket, head) {
    super();
    this.socket = socket;
    this.closed = false;
    this._buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    this._fragOpcode = null;
    this._fragChunks = [];

    socket.setNoDelay(true);
    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._markClosed(1006, 'socket closed'));
    socket.on('error', (err) => {
      if (!this.closed) this.emit('error', err);
      this._markClosed(1006, err.message);
    });

    if (this._buf.length) setImmediate(() => this._drainFrames());
  }

  get open() {
    return !this.closed && !this.socket.destroyed && this.socket.writable;
  }

  sendText(text) {
    if (!this.open) return false;
    try {
      this.socket.write(buildFrame(0x1, Buffer.from(String(text), 'utf8')));
      return true;
    } catch { return false; }
  }

  sendJson(obj) {
    return this.sendText(JSON.stringify(obj));
  }

  sendBinary(buf) {
    if (!this.open) return false;
    try {
      this.socket.write(buildFrame(0x2, buf));
      return true;
    } catch { return false; }
  }

  ping(payload = Buffer.alloc(0)) {
    if (!this.open) return;
    try { this.socket.write(buildFrame(0x9, payload)); } catch {}
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    const reasonBuf = Buffer.from(String(reason).slice(0, 120), 'utf8');
    const body = Buffer.allocUnsafe(2 + reasonBuf.length);
    body.writeUInt16BE(code, 0);
    reasonBuf.copy(body, 2);
    try {
      if (!this.socket.destroyed && this.socket.writable) {
        this.socket.write(buildFrame(0x8, body));
      }
    } catch {}
    this._markClosed(code, reason);
    try { this.socket.end(); } catch {}
  }

  _markClosed(code, reason) {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', code, reason);
  }

  _onData(chunk) {
    this._buf = this._buf.length ? Buffer.concat([this._buf, chunk]) : chunk;
    this._drainFrames();
  }

  _drainFrames() {
    while (this._buf.length >= 2) {
      const b0 = this._buf[0];
      const b1 = this._buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buf.length < 4) return;
        payloadLen = this._buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buf.length < 10) return;
        const bigLen = this._buf.readBigUInt64BE(2);
        if (bigLen > 16n * 1024n * 1024n) {
          this.close(1009, 'frame too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      const frameEnd = offset + maskLen + payloadLen;
      if (this._buf.length < frameEnd) return;

      let payload = Buffer.allocUnsafe(payloadLen);
      if (masked) {
        const mask = this._buf.subarray(offset, offset + 4);
        const src = this._buf.subarray(offset + 4, frameEnd);
        for (let i = 0; i < payloadLen; i++) payload[i] = src[i] ^ mask[i & 3];
      } else {
        this._buf.copy(payload, 0, offset, frameEnd);
      }
      this._buf = this._buf.subarray(frameEnd);

      // Control frames (ping/pong/close) can arrive between fragments.
      if (opcode === 0x8) {
        let code = 1000;
        let reason = '';
        if (payload.length >= 2) {
          code = payload.readUInt16BE(0);
          reason = payload.subarray(2).toString('utf8');
        }
        this.close(code, reason);
        return;
      }
      if (opcode === 0x9) {
        try { this.socket.write(buildFrame(0xa, payload)); } catch {}
        continue;
      }
      if (opcode === 0xa) {
        this.emit('pong', payload);
        continue;
      }

      if (opcode === 0x0) {
        if (this._fragOpcode === null) continue;
        this._fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this._fragChunks);
          const op = this._fragOpcode;
          this._fragOpcode = null;
          this._fragChunks = [];
          this._dispatch(op, full);
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this._dispatch(opcode, payload);
        } else {
          this._fragOpcode = opcode;
          this._fragChunks = [payload];
        }
      }
    }
  }

  _dispatch(opcode, buf) {
    if (opcode === 0x1) this.emit('text', buf.toString('utf8'));
    else if (opcode === 0x2) this.emit('binary', buf);
  }
}

function acceptWebSocketUpgrade(req, socket, head) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return null;
  }
  const accept = crypto.createHash('sha1').update(String(key).trim() + WS_GUID).digest('base64');
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n` +
    '\r\n'
  );
  return new LocalWebSocket(socket, head);
}

module.exports = { LocalWebSocket, acceptWebSocketUpgrade };
