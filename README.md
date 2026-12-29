# OpenDMXcat

**Open-Source DIY Hardware + Firmware + Companion App Alternative to City Theatrical DMXcat**

![OpenDMXcat Product Design](docs/images/opendmxcat_product_render.jpg)
![OpenDMXcat Modular Exploded View](docs/images/opendmxcat_modular_exploded.jpg)

OpenDMXcat is a pocket-sized, battery-powered **DMX512-A (ANSI E1.11) + RDM (ANSI E1.20)** lighting field tool built on **ESP32-S3** and an **RS-485 transceiver** (`MAX3485` 3.3V for V1 semi-modular build / `ADM2587E` 2.5 kVrms isolated for Pro V2 build).

> **Ready-to-Print V1 Production Package (`ESP32-S3-DevKitC-1` + `MAX3485` + 5-Pin XLR + MJF Black Nylon):** See [`hardware/v1-modular/V1_ASSEMBLY_GUIDE.md`](hardware/v1-modular/V1_ASSEMBLY_GUIDE.md), [`v1_carrier_netlist.csv`](hardware/v1-modular/v1_carrier_netlist.csv), and ready-to-upload STL files in [`hardware/v1-modular/stl/`](hardware/v1-modular/stl/).

---

## Features

| Module | Capabilities |
| --- | --- |
| **DMX Controller** | 16-channel fader bank (32 banks = 512 ch), console command syntax (`1-8@50%`, `10@FL`, `CLEAR`), DMX/Percent/HEX units, Grand Master, Blackout, Flash/Bump, Chase/Wave/Rainbow/Flicker generators, and live 512-channel universe heatmap |
| **Fixture Library & Control** | Built-in personalities (Dimmer, LED Par RGBW, Leko RGBW+CCT, 12ch Moving Head Spot w/ 16-bit Pan/Tilt, Strobe, Hazer), overlap conflict detection, CIE/RGB color picker + theatrical Lee/Rosco gel presets, interactive 16-bit XY Pan/Tilt pad |
| **DMX Analyzer (RX) & RDM** | Live refresh rate (Hz), slot count, start code, Break/MAB timing, framing errors, **Flicker Finder** min/max detector, real-time channel bar scope, and full **ANSI E1.20 RDM** discovery, Identify (blink), remote DMX start address, and personality switching |
| **Field Calculators** | Interactive 10-pin **DMX DIP Switch** calculator (with footprint auto-step), **Power & Circuit Load** (V/W/A/PF + 80% breaker safety), **Beam & Photometrics** (throw, beam/field diameter SVG cone, Lux & Foot-Candles), and XLR-5/XLR-3 pinout reference |
| **4 Real Hardware Transports** | **BLE 5.0** (Web Bluetooth), **Wi-Fi WebSocket + Native Art-Net 4 (UDP 6454) & sACN E1.31 (UDP 5568)**, **USB-C Enttec DMX USB Pro** (WebSerial / QLC+ / Lightkey), plus **Demo Rig Simulator** |

---

## Repository Layout

```text
open-dmxcat/
├── hardware/
│   ├── SCHEMATIC.md                 # Full ESP32-S3 + ADM2587E / MAX3485 schematic, pinout & PCB guide
│   ├── BOM.md                       # Pro (~$36 isolated) & Lite (~$15 breadboard) BOMs
│   ├── bom.csv                      # Importable CSV BOM with LCSC/DigiKey refs
│   └── enclosure/
│       └── open_dmxcat_case.scad    # Parametric 3D-printable pocket case (XLR-5, USB-C, torch, button)
├── firmware/
│   ├── platformio.ini               # ESP32-S3 & ESP32-WROOM-32 targets (esp_dmx v4.1, NimBLE, AsyncWebServer)
│   ├── scripts/
│   │   └── copy_webapp_to_littlefs.py
│   └── src/
│       ├── config.h                 # GPIO pins, BLE GATT UUIDs, Art-Net/sACN constants
│       ├── dmx_engine.{h,cpp}       # Core-1 esp_dmx TX, RX Analyzer & ANSI E1.20 RDM controller
│       ├── ble_service.{h,cpp}      # NimBLE GATT server (binary DMX writes + RDM + RX telemetry)
│       ├── net_bridge.{h,cpp}       # Wi-Fi AP + LittleFS PWA + WebSocket + Art-Net 4 & sACN E1.31
│       ├── usb_serial.{h,cpp}       # Enttec DMX USB Pro (0x7E..0xE7) + JSON CLI over USB-CDC
│       └── main.cpp                 # Dual-core FreeRTOS orchestrator, NeoPixel, flashlight, battery ADC
├── bridge/
│   ├── dmx-bridge.mjs               # Zero-dependency Node.js WebSocket <-> UDP Art-Net 4 / sACN bridge
│   ├── dmx-protocol.mjs             # Art-Net 4, sACN E1.31 & binary DMX codecs
│   └── test.mjs                     # Protocol round-trip unit tests
├── app/
│   ├── index.html                   # Standalone PWA companion app (also flashed to ESP32 LittleFS)
│   ├── styles.css
│   ├── app.js
│   ├── fixtures.js
│   └── manifest.json
└── docs/
    └── PROTOCOL.md                  # Full BLE GATT, WebSocket, USB Enttec Pro, Art-Net & sACN spec
```

---

## Quick Start

### 1. Run Immediately on Laptop (Art-Net 4 / sACN Bridge + Companion App)

No ESP32 or npm install required — pure Node.js >= 20:

```bash
cd bridge
npm test          # Verify Art-Net 4, sACN E1.31, and binary protocol codecs
npm start         # Starts http://localhost:8080 + ws://localhost:8080/ws + UDP Art-Net/sACN
```

Open `http://localhost:8080`, click **Connect Hardware -> Connect WebSocket**, and output live Art-Net 4 (UDP `6454`) or sACN E1.31 (UDP `5568`) straight to any lighting node or visualizer.

### 2. Flash Prebuilt Firmware (Fastest — No Compiler Needed)

Download the prebuilt single-file factory binary from [GitHub Releases](https://github.com/bruce200602/open-dmxcat/releases) (includes bootloader, partition table, firmware, and embedded LittleFS PWA):

- **ESP32-S3 (8MB Flash — Recommended):**
  ```bash
  esptool.py --chip esp32s3 --baud 921600 write_flash 0x0 open-dmxcat-esp32s3-factory.bin
  ```
- **ESP32-WROOM-32 (4MB Flash):**
  ```bash
  esptool.py --chip esp32 --baud 460800 write_flash 0x0 open-dmxcat-esp32dev-factory.bin
  ```
*(You can also flash the `*-factory.bin` file at offset `0x0` directly in Chrome/Edge using [Adafruit / Espressif Web ESPTool](https://espressif.github.io/esptool-js/).)*

### 3. Build & Flash from Source (PlatformIO)

1. Wire an `ESP32-S3-DevKitC-1` to an `ADM2587E` (Pro isolated) or `MAX3485` (Lite 3.3 V) per [`hardware/SCHEMATIC.md`](hardware/SCHEMATIC.md):
   - `GPIO 17` -> `TXD / DI`
   - `GPIO 18` -> `RXD / RO`
   - `GPIO 21` -> `DE + /RE` (with `10 kΩ` pull-down to `GND`)
2. Build and flash firmware + LittleFS web UI with [PlatformIO](https://platformio.org/):

```bash
cd firmware
pio run -e esp32s3 -t upload
pio run -e esp32s3 -t uploadfs
```

3. Connect via any of the three modes:
   - **BLE:** Open the companion app in Chrome/Edge and click **Pair BLE** -> `OpenDMXcat-XXXX`.
   - **Wi-Fi AP:** Join Wi-Fi `OpenDMXcat-XXXX` (password `dmx512cat`) and browse to `http://192.168.4.1`.
   - **USB-C:** Plug into a laptop and use WebSerial (**Open USB**) or QLC+ / Lightkey as an **Enttec DMX USB Pro**.

---

## Safety Note

DMX lines in touring and theatrical venues can carry significant ground-potential differences or accidental mains faults. For any production rig connected to AC-powered dimmers or consoles, always build the **galvanically isolated Pro schematic** (`ADM2587E` + `SM712` TVS + PTC fuses) in [`hardware/SCHEMATIC.md`](hardware/SCHEMATIC.md).

## License

MIT — see [`LICENSE`](LICENSE).
