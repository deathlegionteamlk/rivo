import crypto from 'node:crypto';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/**
 * Encode a UTF-8 string into an unmasked RFC 6455 server text frame.
 */
export function encodeTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;

  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81; // FIN + text opcode
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

/**
 * Decode a masked client frame if complete; returns { opcode, payload, bytesRead } or null.
 */
export function decodeFrame(buffer) {
  if (buffer.length < 2) return null;
  const opcode = buffer[0] & 0x0f;
  const masked = (buffer[1] & 0x80) !== 0;
  let payloadLen = buffer[1] & 0x7f;
  let offset = 2;

  if (payloadLen === 126) {
    if (buffer.length < 4) return null;
    payloadLen = buffer.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buffer.length < 10) return null;
    payloadLen = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }

  const maskBytes = masked ? 4 : 0;
  if (buffer.length < offset + maskBytes + payloadLen) return null;

  let payload;
  if (masked) {
    const mask = buffer.subarray(offset, offset + 4);
    offset += 4;
    payload = Buffer.alloc(payloadLen);
    for (let i = 0; i < payloadLen; i++) {
      payload[i] = buffer[offset + i] ^ mask[i % 4];
    }
  } else {
    payload = buffer.subarray(offset, offset + payloadLen);
  }

  return {
    opcode,
    payload,
    bytesRead: offset + payloadLen,
  };
}

/**
 * Minimal, zero-dependency RFC 6455 WebSocket hub attached to a Node http.Server.
 */
export function createWebSocketHub(httpServer, { path = '/@rivo/hmr' } = {}) {
  const clients = new Set();
  const messageListeners = new Set();

  function onUpgrade(req, socket) {
    const reqUrl = (req.url || '').split('?')[0];
    if (reqUrl !== path) return;

    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }

    const accept = crypto
      .createHash('sha1')
      .update(`${key}${WS_MAGIC_GUID}`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n')
    );

    clients.add(socket);
    let buffer = Buffer.alloc(0);

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length > 0) {
        const frame = decodeFrame(buffer);
        if (!frame) break;
        buffer = buffer.subarray(frame.bytesRead);

        if (frame.opcode === 0x08) {
          // Close frame
          clients.delete(socket);
          socket.end();
          return;
        }
        if (frame.opcode === 0x09) {
          // Ping -> Pong
          const pong = Buffer.concat([Buffer.from([0x8a, frame.payload.length]), frame.payload]);
          socket.write(pong);
        } else if (frame.opcode === 0x01) {
          const text = frame.payload.toString('utf8');
          for (const listener of messageListeners) {
            listener(text, socket);
          }
        }
      }
    });

    const cleanup = () => clients.delete(socket);
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  }

  httpServer.on('upgrade', onUpgrade);

  return {
    get clientCount() {
      return clients.size;
    },

    broadcast(data) {
      const text = typeof data === 'string' ? data : JSON.stringify(data);
      const frame = encodeTextFrame(text);
      for (const socket of clients) {
        if (!socket.destroyed) {
          try {
            socket.write(frame);
          } catch {
            clients.delete(socket);
          }
        }
      }
    },

    onMessage(fn) {
      messageListeners.add(fn);
      return () => messageListeners.delete(fn);
    },

    close() {
      httpServer.off('upgrade', onUpgrade);
      for (const socket of clients) {
        try {
          socket.end();
        } catch {
          // ignore
        }
      }
      clients.clear();
    },
  };
}
