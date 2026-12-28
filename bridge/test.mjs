import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyBinaryDmxPacket,
  decodeArtNetDmx,
  decodeSacnDmx,
  encodeArtNetDmx,
  encodeSacnDmx,
  sacnMulticastAddress,
} from './dmx-protocol.mjs';

test('Art-Net 4 OpDmx encode/decode round-trip', () => {
  const dmx = new Uint8Array(512);
  dmx[0] = 255;
  dmx[1] = 128;
  dmx[511] = 42;

  const pkt = encodeArtNetDmx(dmx, { universe: 7, sequence: 99 });
  assert.equal(pkt.length, 530);
  assert.equal(pkt.subarray(0, 8).toString('ascii'), 'Art-Net\0');
  assert.equal(pkt.readUInt16LE(8), 0x5000);
  assert.equal(pkt.readUInt16BE(10), 14);

  const decoded = decodeArtNetDmx(pkt);
  assert.ok(decoded);
  assert.equal(decoded.universe, 7);
  assert.equal(decoded.sequence, 99);
  assert.equal(decoded.slots, 512);
  assert.equal(decoded.dmx[0], 255);
  assert.equal(decoded.dmx[1], 128);
  assert.equal(decoded.dmx[511], 42);
});

test('sACN ANSI E1.31 encode/decode round-trip and multicast mapping', () => {
  const dmx = new Uint8Array(512);
  dmx[0] = 200;
  dmx[255] = 77;
  dmx[511] = 19;

  const pkt = encodeSacnDmx(dmx, { universe: 258, sequence: 12, priority: 150, sourceName: 'StageTest' });
  assert.equal(pkt.length, 638);
  assert.equal(sacnMulticastAddress(258), '239.255.1.2');

  const decoded = decodeSacnDmx(pkt);
  assert.ok(decoded);
  assert.equal(decoded.universe, 258);
  assert.equal(decoded.sequence, 12);
  assert.equal(decoded.priority, 150);
  assert.equal(decoded.sourceName, 'StageTest');
  assert.equal(decoded.slots, 512);
  assert.equal(decoded.dmx[0], 200);
  assert.equal(decoded.dmx[255], 77);
  assert.equal(decoded.dmx[511], 19);
});

test('OpenDMXcat binary protocol handles slice, pairs, blackout, and full-on', () => {
  const uni = new Uint8Array(512);

  // Slice write: start channel 5, count 3 -> [10, 20, 30]
  assert.equal(
    applyBinaryDmxPacket(uni, new Uint8Array([0x01, 5, 0, 3, 0, 10, 20, 30])),
    true
  );
  assert.deepEqual([uni[4], uni[5], uni[6]], [10, 20, 30]);

  // Pair write: ch 512 = 250, ch 1 = 123
  assert.equal(
    applyBinaryDmxPacket(uni, new Uint8Array([0x02, 0x00, 0x02, 250, 1, 0, 123])),
    true
  );
  assert.equal(uni[511], 250);
  assert.equal(uni[0], 123);

  // Full on
  assert.equal(applyBinaryDmxPacket(uni, new Uint8Array([0x04])), true);
  assert.equal(uni[100], 255);

  // Blackout
  assert.equal(applyBinaryDmxPacket(uni, new Uint8Array([0x03])), true);
  assert.equal(uni[100], 0);
});
