'use strict';

const crypto = require('node:crypto');

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Compute the Sec-WebSocket-Accept header value for an RFC 6455 handshake.
 * @param {string} key
 * @returns {string}
 */
function computeAcceptKey(key) {
  return crypto.createHash('sha1').update(String(key).trim() + WS_GUID).digest('base64');
}

/**
 * Encode a WebSocket frame (server-to-client, unmasked).
 * @param {number} opcode 0x1 text, 0x2 binary, 0x8 close, 0x9 ping, 0xA pong
 * @param {Buffer|string} payload
 * @returns {Buffer}
 */
function encodeFrame(opcode, payload = Buffer.alloc(0)) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = data.length;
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
  return Buffer.concat([header, data]);
}

/**
 * Parse as many complete WebSocket frames as possible from a buffer.
 * @param {Buffer} buf
 * @returns {{ frames: Array<{ fin: boolean, opcode: number, payload: Buffer }>, rest: Buffer }}
 */
function parseFrames(buf) {
  const frames = [];
  let offset = 0;

  while (offset + 2 <= buf.length) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = offset + 2;

    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      const bigLen = buf.readBigUInt64BE(pos);
      if (bigLen > BigInt(16 * 1024 * 1024)) {
        throw new Error('WebSocket frame exceeds 16 MiB limit');
      }
      len = Number(bigLen);
      pos += 8;
    }

    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buf.length) break;

    let payload = buf.subarray(pos + maskLen, pos + maskLen + len);
    if (masked) {
      const mask = buf.subarray(pos, pos + 4);
      const unmasked = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) {
        unmasked[i] = payload[i] ^ mask[i & 3];
      }
      payload = unmasked;
    } else {
      payload = Buffer.from(payload);
    }

    frames.push({ fin, opcode, payload });
    offset = pos + maskLen + len;
  }

  return { frames, rest: buf.subarray(offset) };
}

/**
 * Upgrade an incoming HTTP request socket into a minimal RFC 6455 WebSocket client.
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:net').Socket} socket
 * @param {Buffer} head
 * @param {{ onMessage?: Function, onClose?: Function, onError?: Function }} handlers
 */
function upgradeWebSocket(req, socket, head, handlers = {}) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return null;
  }

  const accept = computeAcceptKey(key);
  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );
  socket.setNoDelay(true);
  if (typeof socket.setKeepAlive === 'function') {
    socket.setKeepAlive(true, 15000);
  }

  let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
  let fragOpcode = null;
  let fragChunks = [];
  let closed = false;

  const client = {
    sendText(text) {
      if (closed || socket.destroyed) return;
      socket.write(encodeFrame(0x1, text));
    },
    sendJson(obj) {
      client.sendText(JSON.stringify(obj));
    },
    sendBinary(buf) {
      if (closed || socket.destroyed) return;
      socket.write(encodeFrame(0x2, buf));
    },
    ping() {
      if (closed || socket.destroyed) return;
      socket.write(encodeFrame(0x9));
    },
    close(code = 1000, reason = '') {
      if (closed) return;
      closed = true;
      if (!socket.destroyed) {
        const reasonBuf = Buffer.from(reason, 'utf8');
        const payload = Buffer.allocUnsafe(2 + reasonBuf.length);
        payload.writeUInt16BE(code, 0);
        reasonBuf.copy(payload, 2);
        socket.end(encodeFrame(0x8, payload));
      }
    },
    get isOpen() {
      return !closed && !socket.destroyed;
    },
    get bufferedAmount() {
      return socket.writableLength || 0;
    },
  };

  function handleData(chunk) {
    if (closed) return;
    buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
    let parsed;
    try {
      parsed = parseFrames(buffer);
    } catch (err) {
      handlers.onError?.(err);
      client.close(1009, 'Frame too large');
      return;
    }
    buffer = parsed.rest;

    for (const frame of parsed.frames) {
      if (frame.opcode === 0x8) {
        closed = true;
        if (!socket.destroyed) socket.end(encodeFrame(0x8));
        handlers.onClose?.();
        return;
      }
      if (frame.opcode === 0x9) {
        if (!socket.destroyed) socket.write(encodeFrame(0xA, frame.payload));
        continue;
      }
      if (frame.opcode === 0xA) {
        continue;
      }

      if (frame.opcode === 0x0) {
        if (fragOpcode === null) continue;
        fragChunks.push(frame.payload);
        if (frame.fin) {
          const full = Buffer.concat(fragChunks);
          const op = fragOpcode;
          fragOpcode = null;
          fragChunks = [];
          handlers.onMessage?.(op === 0x1 ? full.toString('utf8') : full, op === 0x2);
        }
      } else if (!frame.fin) {
        fragOpcode = frame.opcode;
        fragChunks = [frame.payload];
      } else {
        handlers.onMessage?.(
          frame.opcode === 0x1 ? frame.payload.toString('utf8') : frame.payload,
          frame.opcode === 0x2
        );
      }
    }
  }

  socket.on('data', handleData);
  socket.on('close', () => {
    if (!closed) {
      closed = true;
      handlers.onClose?.();
    }
  });
  socket.on('error', (err) => {
    handlers.onError?.(err);
  });

  if (buffer.length > 0) {
    const initial = buffer;
    buffer = Buffer.alloc(0);
    handleData(initial);
  }

  return client;
}

module.exports = {
  computeAcceptKey,
  encodeFrame,
  parseFrames,
  upgradeWebSocket,
};
