#!/usr/bin/env node
/**
 * OpenDMXcat Desktop Bridge
 *
 * Zero-dependency Node.js server providing:
 *   1. Static HTTP server for ../app companion web app (http://localhost:8080)
 *   2. RFC 6455 WebSocket endpoint (/ws) speaking the exact ESP32-S3 OpenDMXcat protocol
 *   3. Real UDP Art-Net 4 (port 6454) & sACN ANSI E1.31 (port 5568) output & RX sniffer
 *
 * Usage:
 *   node dmx-bridge.mjs [--port 8080] [--protocol artnet|sacn] [--universe 0] [--host 255.255.255.255]
 */

import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ARTNET_PORT,
  SACN_PORT,
  applyBinaryDmxPacket,
  decodeArtNetDmx,
  decodeSacnDmx,
  encodeArtNetDmx,
  encodeSacnDmx,
  sacnMulticastAddress,
} from './dmx-protocol.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..', 'app');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

// Parse CLI flags
const args = process.argv.slice(2);
function getArg(name, fallback) {
  const idx = args.indexOf(name);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : fallback;
}

const HTTP_PORT = Number(getArg('--port', process.env.PORT || 8080));
const state = {
  mode: 'tx',
  blackout: false,
  torch: false,
  protocol: getArg('--protocol', 'artnet'), // 'artnet' | 'sacn' | 'off'
  universe: Number(getArg('--universe', 0)),
  targetHost: getArg('--host', '255.255.255.255'),
  txUniverse: new Uint8Array(512),
  rxUniverse: new Uint8Array(512),
  sequence: 0,
  rxStats: {
    active: false,
    fps: 0,
    slots: 0,
    startCode: 0,
    breakUs: 176,
    mabUs: 12,
    errors: 0,
    lastRxMs: 0,
    frameCount: 0,
    windowStart: Date.now(),
  },
};

// =============================================================================
// Minimal RFC 6455 WebSocket Implementation (Zero External Dependencies)
// =============================================================================
const wsClients = new Set();

function wsBuildFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x80 | opcode, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payloadBuf]);
}

function wsSendText(socket, obj) {
  if (socket.destroyed || !socket.writable) return;
  const buf = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8');
  socket.write(wsBuildFrame(0x1, buf));
}

function broadcastJson(obj) {
  const str = JSON.stringify(obj);
  for (const sock of wsClients) {
    wsSendText(sock, str);
  }
}

function attachWebSocket(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) {
    socket.destroy();
    return;
  }
  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
      'Upgrade: websocket\r\n' +
      'Connection: Upgrade\r\n' +
      `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  wsClients.add(socket);
  let rxBuffer = Buffer.alloc(0);

  socket.on('data', (chunk) => {
    rxBuffer = Buffer.concat([rxBuffer, chunk]);
    while (rxBuffer.length >= 2) {
      const b0 = rxBuffer[0];
      const b1 = rxBuffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (rxBuffer.length < 4) return;
        payloadLen = rxBuffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (rxBuffer.length < 10) return;
        payloadLen = Number(rxBuffer.readBigUInt64BE(2));
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (rxBuffer.length < offset + maskLen + payloadLen) return;

      const mask = masked ? rxBuffer.subarray(offset, offset + 4) : null;
      const payload = Buffer.from(rxBuffer.subarray(offset + maskLen, offset + maskLen + payloadLen));
      rxBuffer = rxBuffer.subarray(offset + maskLen + payloadLen);

      if (mask) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= mask[i & 3];
        }
      }

      if (opcode === 0x8) {
        socket.end();
        return;
      } else if (opcode === 0x9) {
        socket.write(wsBuildFrame(0xA, payload)); // Pong
      } else if (opcode === 0x2) {
        applyBinaryDmxPacket(state.txUniverse, payload);
      } else if (opcode === 0x1) {
        try {
          handleJsonCommand(JSON.parse(payload.toString('utf8')));
        } catch {
          // Ignore malformed client frames
        }
      }
    }
  });

  socket.on('close', () => wsClients.delete(socket));
  socket.on('error', () => wsClients.delete(socket));

  wsSendText(socket, buildStatusPayload());
}

// =============================================================================
// UDP Art-Net 4 & sACN E1.31 Sockets
// =============================================================================
const udpTx = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udpTx.bind(() => {
  try {
    udpTx.setBroadcast(true);
  } catch {
    // Broadcast optional in restricted containers
  }
});

let udpRx = null;
function startRxSniffer() {
  if (udpRx) {
    try { udpRx.close(); } catch {}
    udpRx = null;
  }
  const listenPort = state.protocol === 'sacn' ? SACN_PORT : ARTNET_PORT;
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  sock.on('error', (err) => {
    console.warn(`[OpenDMXcat Bridge] RX bind warning on UDP ${listenPort}: ${err.message}`);
  });
  sock.on('message', (msg) => {
    const decoded = state.protocol === 'sacn' ? decodeSacnDmx(msg) : decodeArtNetDmx(msg);
    if (!decoded) return;
    state.rxUniverse.set(decoded.dmx);
    const now = Date.now();
    state.rxStats.active = true;
    state.rxStats.slots = decoded.slots;
    state.rxStats.lastRxMs = now;
    state.rxStats.frameCount++;
    const elapsed = now - state.rxStats.windowStart;
    if (elapsed >= 500) {
      state.rxStats.fps = Number(((state.rxStats.frameCount * 1000) / elapsed).toFixed(1));
      state.rxStats.frameCount = 0;
      state.rxStats.windowStart = now;
    }
  });
  sock.bind(listenPort, () => {
    if (state.protocol === 'sacn') {
      try {
        sock.addMembership(sacnMulticastAddress(state.universe || 1));
      } catch {}
    }
  });
  udpRx = sock;
}

function buildStatusPayload() {
  return {
    type: 'status',
    transport: 'bridge',
    mode: state.mode,
    blackout: state.blackout,
    torch: state.torch,
    terminated: true,
    batteryPct: 100,
    batteryV: 5.0,
    wifiIp: `localhost:${HTTP_PORT}`,
    protocol: state.protocol,
    universe: state.universe,
    targetHost: state.targetHost,
    fwVersion: 'bridge-1.0.0',
  };
}

function handleJsonCommand(cmd) {
  if (!cmd || typeof cmd.type !== 'string') return;
  switch (cmd.type) {
    case 'setMode':
      state.mode = ['tx', 'rx', 'rdm'].includes(cmd.mode) ? cmd.mode : 'tx';
      broadcastJson(buildStatusPayload());
      break;
    case 'blackout':
      state.blackout = Boolean(cmd.enabled);
      broadcastJson(buildStatusPayload());
      break;
    case 'torch':
      state.torch = Boolean(cmd.enabled);
      broadcastJson(buildStatusPayload());
      break;
    case 'dmxSet':
      if (cmd.channels && typeof cmd.channels === 'object') {
        for (const [k, v] of Object.entries(cmd.channels)) {
          const ch = Number(k);
          if (ch >= 1 && ch <= 512) {
            state.txUniverse[ch - 1] = Math.max(0, Math.min(255, Number(v) || 0));
          }
        }
      }
      break;
    case 'netConfig':
      if (['artnet', 'sacn', 'off'].includes(cmd.protocol)) state.protocol = cmd.protocol;
      if (Number.isInteger(cmd.universe)) state.universe = Math.max(0, cmd.universe);
      if (typeof cmd.targetHost === 'string' && cmd.targetHost.trim()) {
        state.targetHost = cmd.targetHost.trim();
      }
      startRxSniffer();
      broadcastJson(buildStatusPayload());
      break;
    case 'rdmDiscover':
      // Note: RDM over IP requires physical ESP32 RS-485 hardware or Art-RDM node
      broadcastJson({
        type: 'rdmNotice',
        message: 'UDP bridge active; connect ESP32-S3 dongle via BLE/Wi-Fi/USB for physical RS-485 RDM discovery.',
      });
      break;
  }
}

// 33 Hz Art-Net / sACN UDP TX loop
setInterval(() => {
  if (state.protocol === 'off' || state.mode !== 'tx') return;
  state.sequence = (state.sequence + 1) & 0xff;
  const frame = state.blackout ? new Uint8Array(512) : state.txUniverse;

  if (state.protocol === 'artnet') {
    const pkt = encodeArtNetDmx(frame, { universe: state.universe, sequence: state.sequence });
    udpTx.send(pkt, ARTNET_PORT, state.targetHost, () => {});
  } else if (state.protocol === 'sacn') {
    const uni = state.universe || 1;
    const pkt = encodeSacnDmx(frame, { universe: uni, sequence: state.sequence });
    const host = state.targetHost === '255.255.255.255' ? sacnMulticastAddress(uni) : state.targetHost;
    udpTx.send(pkt, SACN_PORT, host, () => {});
  }
}, 30);

// 8 Hz RX analyzer telemetry push
setInterval(() => {
  if (state.mode !== 'rx' || wsClients.size === 0) return;
  if (Date.now() - state.rxStats.lastRxMs > 1500) {
    state.rxStats.active = false;
    state.rxStats.fps = 0;
  }
  broadcastJson({
    type: 'rxStats',
    active: state.rxStats.active,
    fps: state.rxStats.fps,
    slots: state.rxStats.slots,
    startCode: state.rxStats.startCode,
    breakUs: state.rxStats.breakUs,
    mabUs: state.rxStats.mabUs,
    errors: state.rxStats.errors,
    levels: Array.from(state.rxUniverse),
  });
}, 125);

// =============================================================================
// HTTP Static Server + WebSocket Upgrade
// =============================================================================
const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${HTTP_PORT}`);
  const relPath = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '');
  const fullPath = path.resolve(APP_DIR, relPath);

  if (!fullPath.startsWith(APP_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

server.on('upgrade', (req, socket) => {
  const reqUrl = new URL(req.url || '/', `http://localhost:${HTTP_PORT}`);
  if (reqUrl.pathname === '/ws') {
    attachWebSocket(req, socket);
  } else {
    socket.destroy();
  }
});

startRxSniffer();
server.listen(HTTP_PORT, () => {
  console.log(`[OpenDMXcat Bridge] Web UI:  http://localhost:${HTTP_PORT}`);
  console.log(`[OpenDMXcat Bridge] WS URL:  ws://localhost:${HTTP_PORT}/ws`);
  console.log(`[OpenDMXcat Bridge] Output:  ${state.protocol.toUpperCase()} universe ${state.universe} -> ${state.targetHost}`);
});
