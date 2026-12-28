// Art-Net 4 (UDP 6454), sACN ANSI E1.31 (UDP 5568), Enttec DMX USB Pro, and OpenDMXcat binary protocol encoders/decoders.

export const ARTNET_PORT = 6454;
export const SACN_PORT = 5568;

const ARTNET_HEADER = Buffer.from([0x41, 0x72, 0x74, 0x2d, 0x4e, 0x65, 0x74, 0x00]); // "Art-Net\0"
const ACN_PID = Buffer.from([0x41, 0x53, 0x43, 0x2d, 0x45, 0x31, 0x2e, 0x31, 0x37, 0x00, 0x00, 0x00]);
const DEFAULT_CID = Buffer.from('4f50454e444d58434154000120260001', 'hex');

/**
 * Encode an Art-Net 4 OpDmx (0x5000) UDP packet.
 * @param {Uint8Array} dmx512 - 512 DMX slot values (0..255)
 * @param {{ universe?: number, sequence?: number, physical?: number }} opts
 * @returns {Buffer}
 */
export function encodeArtNetDmx(dmx512, opts = {}) {
  const universe = (opts.universe ?? 0) & 0x7fff;
  const sequence = (opts.sequence ?? 0) & 0xff;
  const physical = (opts.physical ?? 0) & 0xff;
  const len = Math.min(512, dmx512.length);
  const pkt = Buffer.alloc(18 + len);

  ARTNET_HEADER.copy(pkt, 0);
  pkt.writeUInt16LE(0x5000, 8);       // OpDmx
  pkt.writeUInt16BE(14, 10);          // ProtVer 14
  pkt[12] = sequence;
  pkt[13] = physical;
  pkt.writeUInt16LE(universe, 14);    // 15-bit Net/SubUni
  pkt.writeUInt16BE(len, 16);         // DMX length (big-endian)
  Buffer.from(dmx512.subarray(0, len)).copy(pkt, 18);
  return pkt;
}

/**
 * Decode an Art-Net 4 OpDmx UDP packet.
 * @param {Buffer} buf
 * @returns {{ universe: number, sequence: number, dmx: Uint8Array } | null}
 */
export function decodeArtNetDmx(buf) {
  if (!buf || buf.length < 18) return null;
  if (!buf.subarray(0, 8).equals(ARTNET_HEADER)) return null;
  const opcode = buf.readUInt16LE(8);
  if (opcode !== 0x5000) return null;
  const universe = buf.readUInt16LE(14) & 0x7fff;
  const sequence = buf[12];
  const dmxLen = buf.readUInt16BE(16);
  if (dmxLen === 0 || dmxLen > 512 || buf.length < 18 + dmxLen) return null;
  const dmx = new Uint8Array(512);
  dmx.set(buf.subarray(18, 18 + dmxLen), 0);
  return { universe, sequence, slots: dmxLen, dmx };
}

/**
 * Encode an ANSI E1.31 (sACN) Data Packet (638 bytes).
 * @param {Uint8Array} dmx512
 * @param {{ universe?: number, sequence?: number, priority?: number, sourceName?: string }} opts
 * @returns {Buffer}
 */
export function encodeSacnDmx(dmx512, opts = {}) {
  const universe = Math.max(1, Math.min(63999, opts.universe || 1));
  const sequence = (opts.sequence ?? 0) & 0xff;
  const priority = Math.max(0, Math.min(200, opts.priority ?? 100));
  const sourceName = opts.sourceName || 'OpenDMXcat Bridge';

  const pkt = Buffer.alloc(638, 0);

  // Root Layer (38 bytes)
  pkt.writeUInt16BE(0x0010, 0);          // Preamble Size = 16
  pkt.writeUInt16BE(0x0000, 2);          // Post-amble Size = 0
  ACN_PID.copy(pkt, 4);                  // ACN Packet Identifier
  pkt.writeUInt16BE(0x7000 | 622, 16);   // Flags + Root Length
  pkt.writeUInt32BE(0x00000004, 18);     // VECTOR_ROOT_E131_DATA
  DEFAULT_CID.copy(pkt, 22);             // 16-byte CID

  // Framing Layer (77 bytes)
  pkt.writeUInt16BE(0x7000 | 600, 38);   // Flags + Framing Length
  pkt.writeUInt32BE(0x00000002, 40);     // VECTOR_E131_DATA_PACKET
  pkt.write(sourceName.slice(0, 63), 44, 'utf8');
  pkt[108] = priority;
  pkt.writeUInt16BE(0, 109);             // Sync Address
  pkt[111] = sequence;
  pkt[112] = 0;                          // Options
  pkt.writeUInt16BE(universe, 113);

  // DMP Layer (523 bytes)
  pkt.writeUInt16BE(0x7000 | 523, 115);  // Flags + DMP Length
  pkt[117] = 0x02;                       // VECTOR_DMP_SET_PROPERTY
  pkt[118] = 0xa1;                       // Address Type & Data Type
  pkt.writeUInt16BE(0x0000, 119);        // First Property Address
  pkt.writeUInt16BE(0x0001, 121);        // Address Increment
  pkt.writeUInt16BE(513, 123);           // Property Value Count (start code + 512)
  pkt[125] = 0x00;                       // DMX512 Start Code
  Buffer.from(dmx512.subarray(0, 512)).copy(pkt, 126);

  return pkt;
}

/**
 * Decode an ANSI E1.31 (sACN) Data Packet.
 * @param {Buffer} buf
 * @returns {{ universe: number, sequence: number, priority: number, sourceName: string, slots: number, dmx: Uint8Array } | null}
 */
export function decodeSacnDmx(buf) {
  if (!buf || buf.length < 126) return null;
  if (!buf.subarray(4, 16).equals(ACN_PID)) return null;
  const rootVec = buf.readUInt32BE(18);
  const frameVec = buf.readUInt32BE(40);
  if (rootVec !== 0x00000004 || frameVec !== 0x00000002) return null;
  const priority = buf[108];
  const sequence = buf[111];
  const universe = buf.readUInt16BE(113);
  const propCount = buf.readUInt16BE(123);
  if (propCount <= 1 || buf[125] !== 0x00) return null;
  const slots = Math.min(512, propCount - 1);
  if (buf.length < 126 + slots) return null;
  const dmx = new Uint8Array(512);
  dmx.set(buf.subarray(126, 126 + slots), 0);
  const sourceName = buf.subarray(44, 108).toString('utf8').replace(/\0.*$/, '');
  return { universe, sequence, priority, sourceName, slots, dmx };
}

/**
 * Compute standard sACN multicast IPv4 address for a universe (1..63999).
 * @param {number} universe
 */
export function sacnMulticastAddress(universe) {
  const u = Math.max(1, Math.min(63999, universe || 1));
  return `239.255.${(u >> 8) & 0xff}.${u & 0xff}`;
}

/**
 * Apply an OpenDMXcat binary DMX packet onto a 512-byte universe buffer.
 * Opcodes: 0x01=slice, 0x02=pairs, 0x03=blackout, 0x04=full-on
 * @param {Uint8Array} universe512
 * @param {Uint8Array} payload
 * @returns {boolean}
 */
export function applyBinaryDmxPacket(universe512, payload) {
  if (!payload || payload.length < 1) return false;
  const op = payload[0];

  if (op === 0x01 && payload.length >= 5) {
    const startCh = payload[1] | (payload[2] << 8);
    const count = payload[3] | (payload[4] << 8);
    if (startCh < 1 || startCh > 512 || payload.length < 5 + count) return false;
    const n = Math.min(count, 513 - startCh);
    universe512.set(payload.subarray(5, 5 + n), startCh - 1);
    return true;
  }

  if (op === 0x02 && payload.length >= 4) {
    for (let i = 1; i + 2 < payload.length; i += 3) {
      const ch = payload[i] | (payload[i + 1] << 8);
      if (ch >= 1 && ch <= 512) {
        universe512[ch - 1] = payload[i + 2];
      }
    }
    return true;
  }

  if (op === 0x03) {
    universe512.fill(0);
    return true;
  }

  if (op === 0x04) {
    universe512.fill(255);
    return true;
  }

  return false;
}
