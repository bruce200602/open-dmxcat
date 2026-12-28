# OpenDMXcat Wire & Control Protocol Specification

OpenDMXcat exposes the **same unified control model** across four transports so the companion web app (and third-party lighting tools) can talk to the dongle seamlessly:

1. **Bluetooth Low Energy (BLE 5.0 GATT)** — Phone / tablet / laptop via Web Bluetooth (no Wi-Fi router needed on stage).
2. **Wi-Fi WebSocket (`/ws`)** — High-rate 44 Hz bidirectional DMX + RDM + live analyzer telemetry, plus built-in LittleFS PWA hosting at `http://192.168.4.1`.
3. **Art-Net 4 (UDP 6454) & sACN ANSI E1.31 (UDP 5568)** — Native network DMX input/output on Wi-Fi, or directly from a laptop via `bridge/dmx-bridge.mjs`.
4. **USB-C Serial (Enttec DMX USB Pro + JSON CLI)** — Plug-and-play compatibility with WebSerial, QLC+, Lightkey, TouchDesigner, and Chamsys MagicQ.

---

## 1. BLE GATT Service Profile

Device Advertising Name: `OpenDMXcat-XXXX` (last 2 bytes of MAC)

| Entity | UUID | Properties | Payload Format |
| --- | --- | --- | --- |
| **Primary Service** | `4d580001-7c21-4e92-a3d4-6f8b1c0e2a00` | Primary | OpenDMXcat Control Service |
| **DMX TX Frame** | `4d580002-7c21-4e92-a3d4-6f8b1c0e2a00` | `WRITE_NR`, `WRITE` | Binary delta/chunked write (see below) |
| **DMX RX Telemetry** | `4d580003-7c21-4e92-a3d4-6f8b1c0e2a00` | `NOTIFY`, `READ` | Binary analyzer header + active channel snapshot |
| **RDM Command** | `4d580004-7c21-4e92-a3d4-6f8b1c0e2a00` | `WRITE` | UTF-8 JSON command (`discover`, `identify`, `setAddr`, `setPers`, `getInfo`) |
| **RDM Response** | `4d580005-7c21-4e92-a3d4-6f8b1c0e2a00` | `NOTIFY` | UTF-8 JSON response / chunked device discovery stream |
| **Device Control & Status** | `4d580006-7c21-4e92-a3d4-6f8b1c0e2a00` | `READ`, `WRITE`, `NOTIFY` | UTF-8 JSON (`mode`, `blackout`, `torch`, `batteryPct`, `fps`, `netMode`, `universe`) |

### Binary DMX TX Packet (`4d580002-...` & WebSocket Binary)

Allows updating any contiguous slice of the 512-channel DMX universe in a single BLE MTU write (<= 244 bytes per write, or full 512 channels in 3 packets or 1 WebSocket binary frame):

| Byte Offset | Field | Type | Description |
| --- | --- | --- | --- |
| `0` | `opcode` | `uint8` | `0x01` = Set DMX Slice, `0x02` = Set Single Pairs `[ch_lo, ch_hi, val]...`, `0x03` = Blackout (all 0), `0x04` = Full On (all 255) |
| `1..2` | `startChannel` | `uint16 LE` | 1-based DMX start address (`1..512`) |
| `3..4` | `count` | `uint16 LE` | Number of channels `N` (`1..512`, `startChannel + count - 1 <= 512`) |
| `5..5+N-1` | `levels` | `uint8[N]` | DMX slot levels (`0..255`) |

---

## 2. WebSocket Protocol (`ws://<host>/ws`)

### Binary Frames (Client -> Dongle / Bridge)
Uses the exact binary DMX TX Packet format above for ultra-low-latency 44 Hz fader & chase streaming.

### JSON Messages (Client <-> Dongle / Bridge)

```jsonc
// Switch operating mode ("tx" | "rx" | "rdm")
{ "type": "setMode", "mode": "tx" }

// Set single channel or batch
{ "type": "dmxSet", "channels": { "1": 255, "2": 128, "3": 64 } }

// Blackout toggle
{ "type": "blackout", "enabled": true }

// Flashlight LED toggle
{ "type": "torch", "enabled": true }

// Network DMX config (Art-Net / sACN)
{ "type": "netConfig", "protocol": "artnet", "universe": 0, "targetHost": "255.255.255.255" }

// Trigger RDM Discovery
{ "type": "rdmDiscover" }

// RDM Identify / Address / Personality
{ "type": "rdmIdentify", "uid": "4354:0001A2B3", "state": true }
{ "type": "rdmSetAddress", "uid": "4354:0001A2B3", "address": 17 }
{ "type": "rdmSetPersonality", "uid": "4354:0001A2B3", "personality": 2 }
```

### Telemetry Messages (Dongle / Bridge -> Client)

```jsonc
// Device status heartbeat (1 Hz)
{
  "type": "status",
  "mode": "tx",
  "batteryPct": 88,
  "batteryV": 4.06,
  "torch": false,
  "terminated": true,
  "wifiIp": "192.168.4.1",
  "protocol": "artnet",
  "universe": 0,
  "fwVersion": "1.0.0"
}

// DMX RX Analyzer frame (~10 Hz in RX mode)
{
  "type": "rxStats",
  "active": true,
  "fps": 44.0,
  "slots": 512,
  "startCode": 0,
  "breakUs": 176,
  "mabUs": 12,
  "errors": 0,
  "levels": [255, 128, 0, ...] // 512 bytes
}

// RDM Discovery result
{
  "type": "rdmDevices",
  "devices": [
    {
      "uid": "05E0:1A2B3C4D",
      "manufacturer": "OpenDMXcat Lab",
      "model": "LED Par 64 RGBW",
      "label": "FOH Wash 1",
      "address": 1,
      "footprint": 7,
      "personality": 2,
      "personalityCount": 3,
      "software": "v2.4.1",
      "identify": false,
      "tempC": 38.5,
      "deviceHours": 142
    }
  ]
}
```

---

## 3. USB-C Enttec DMX USB Pro Framing

Compatible with standard Enttec DMX USB Pro host drivers (WebSerial, QLC+, Lightkey, Freestyler):

```text
[ 0x7E ] [ Label (1B) ] [ Len_LSB (1B) ] [ Len_MSB (1B) ] [ Payload (0..600B) ] [ 0xE7 ]
```

| Label | Name | Direction | Behavior |
| --- | --- | --- | --- |
| `0x03` | Get Widget Parameters | Host -> Dongle | Replies with break/MAB/refresh rate params |
| `0x06` | Output Only Send DMX Packet | Host -> Dongle | Payload `[StartCode=0x00, ch1..ch512]` -> updates TX universe |
| `0x05` | Received DMX Packet | Dongle -> Host | Sent in RX mode: `[Status=0x00, StartCode, ch1..ch512]` |
| `0x0A` | Get Widget Serial Number | Host -> Dongle | Replies with 4-byte ESP32 chip serial |

---

## 4. Art-Net 4 & sACN (ANSI E1.31)

- **Art-Net 4 (UDP Port `6454`):** Supports `OpPoll` (`0x2000`), `OpPollReply` (`0x2100`), and `OpDmx` (`0x5000`, ProtVer `14`, Net/SubUni 15-bit universe addressing, up to 512 slots).
- **sACN / ANSI E1.31 (UDP Port `5568`):** Supports standard Root Layer (`ASC-E1.17\0\0\0`), Framing Layer (`0x00000002`, Priority `100`, Universe `1..63999`), and DMP Layer (`0x02`, Property Value Count `513`), supporting both unicast and multicast (`239.255.<hi>.<lo>`).
