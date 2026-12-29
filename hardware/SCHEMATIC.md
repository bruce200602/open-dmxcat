# OpenDMXcat Hardware Design & Schematic (DMXcat Compact Stick Edition)

OpenDMXcat replicates the **ultra-compact, battery-powered inline stick form factor** of City Theatrical's DMXcat (**98 × 31 × 24.5 mm**, ~85 g) with full **DMX512-A (ANSI E1.11) + RDM (ANSI E1.20)** support, BLE 5.0 low-power mode, Wi-Fi Art-Net/sACN on demand, USB-C Enttec Pro, flashlight LED, and a "Find Me" piezo buzzer.

Three hardware build paths are supported by the exact same firmware repository:
1. **Pocket Mini Build (`env:xiao_esp32s3`, ~\$22–\$34) — Easiest Smallest DIY without Custom PCB:** Uses a **Seeed Studio XIAO ESP32S3** (`21 × 17.5 mm`, **built-in 3.7V LiPo charger + USB-C + low-dropout 3.3V regulator!**) + a 502540 `500–600 mAh` LiPo cell + isolated `ADM2587E` (or `SP3485`) module + 5-pin XLR inside the `98 × 31 × 24.5 mm` shell.
2. **Pro Isolated Custom PCB (`env:esp32s3`, ~\$36) — True 1:1 DMXcat Clone:** Single `28 × 68 mm` 4-layer PCB using `ESP32-S3-MINI-1` + `ADM2587E` 2.5 kVrms isolated RS-485 + `BQ24074` power-path LiPo charger + `AP2112K-3.3` + `502540` LiPo mounted directly underneath the PCB.
3. **Bench DevKit Build (`env:esp32s3` / `env:esp32dev`, ~\$15):** Standard `ESP32-S3-DevKitC-1` or `ESP32-WROOM-32` + `MAX3485` + USB powerbank or `IP5306` 5V LiPo boost board.

---

## 1. DMXcat-Style Mechanical Stackup (98 × 31 × 24.5 mm)

Why the real DMXcat is so slim: every component runs **inline along the XLR axis** with the thin flat LiPo cell stacked right behind the PCB, matching the 20.2 mm diameter of a 5-pin XLR shell:

```text
  [  XLR-5 End (24 mm)  ] [      Middle Stack (44 mm)      ] [ Tail End (30 mm) ]
  ┌─────────────────────┬──────────────────────────────────┬────────────────────┐
  │                     │ TOP: ESP32-S3 / XIAO + Buttons   │ USB-C (Side)       │
  │  Neutrik NC5FAH     │      + Status RGB + Piezo Buzzer │ Antenna Keepout    │  ──> Lanyard
  │  5-Pin Female XLR   │ ─────── 28 x 68 mm PCB ───────── │ Flashlight LED     │      Loop
  │  + SM712 TVS        │ BOT: 502540 LiPo (40x25x5 mm,    │                    │
  │  + ADM2587E Iso485  │      500–600 mAh, ~12–15h BLE)   │                    │
  └─────────────────────┴──────────────────────────────────┴────────────────────┘
  |<------------------------------ 98 mm -------------------------------------->|
```

### Battery Runtime Optimization (Matching DMXcat's Full-Shift Endurance)
A 500–600 mAh pocket LiPo delivers very different runtimes depending on radio mode:
- **BLE-Only Eco Mode (Default on Battery, ~30–40 mA avg):** **~12–15 hours** continuous field testing (Wi-Fi radio stays completely off until you request Art-Net/sACN or double-click the button!).
- **Wi-Fi AP + Art-Net/sACN Mode (~160 mA avg):** **~3–3.5 hours** wireless Art-Net/sACN bridging, or unlimited via USB-C power.
- **Deep Sleep (< 0.1 mA):** Hold the multi-function button for 3 seconds (or click **Sleep** in the app) to power down cleanly; tap the button to wake in < 1 s.

---

## 2. Compact Power Architecture (Why No Bulky Boost Needed!)

> **Never connect a 3.7V LiPo (4.2V full!) directly to `3V3`, and avoid DevKits with high-dropout `AMS1117` (1.2V dropout) on bare 1S LiPo.**

| Build | Recommended Battery Power Circuit | Why It Works & Stays Tiny |
| --- | --- | --- |
| **XIAO ESP32S3 Pocket Build** | **Built-in!** Solder 502540 LiPo directly to `BAT+` / `BAT-` pads on back of XIAO | XIAO already integrates a 3.7V LiPo charger + ultra-low-dropout 3.3V regulator (runs down to 3.4V!) |
| **Custom PCB Pro Build** | `BQ24074` (power-path USB-C charger) → `AP2112K-3.3` (0.25V dropout, 600 mA) | Simultaneous USB-C charge & run; zero brownout down to 3.45V; 3.3V `ADM2587E` runs directly off 3.3V rail! |
| **Existing ESP32-S3 DevKitC-1** | Tiny **5V LiPo Charge+Boost Module** (`IP5306` / `LX-LBC3`, `17 × 23 mm`) → `5V` pin | Overcomes the DevKitC-1's onboard 1.1V dropout LDO so Wi-Fi never brownout-resets |

```text
  USB-C 5V ──> [BQ24074 / XIAO Charger] ──┬──> 3.7V 502540 LiPo (500-600 mAh, w/ PCM)
                                          │
                                          ├──> [AP2112K-3.3 Low-Dropout LDO] ──> 3.3V (ESP32-S3 + ADM2587E Logic)
                                          │
                                          ├──> [100k / 100k Divider + 100nF] ──> VBAT ADC Pin
                                          │
                                          └──> [15R + White LED + AO3400] ──> Flashlight Pin
```

---

## 3. GPIO Pinout Across All 3 Firmware Targets

All pins below match `firmware/src/config.h`.

| Function | `esp32s3` (DevKitC-1 / Pro PCB) | `xiao_esp32s3` (Ultra-Compact 21×17.5mm) | `esp32dev` (WROOM-32) | Notes |
| --- | --- | --- | --- | --- |
| **DMX TX** (`DI` / `TXD`) | `GPIO 17` | `GPIO 43` (`D6`) | `GPIO 17` | UART1 TX → RS-485 `DI` |
| **DMX RX** (`RO` / `RXD`) | `GPIO 18` | `GPIO 44` (`D7`) | `GPIO 16` | UART1 RX ← RS-485 `RO` |
| **DMX Dir** (`DE` + `/RE`) | `GPIO 21` | `GPIO 6` (`D5`) | `GPIO 21` | High=TX, Low=RX (+ `10 kΩ` pull-down) |
| **Battery ADC** (`VBAT/2`) | `GPIO 1` | `GPIO 1` (`D0`) | `GPIO 34` | `100 kΩ / 100 kΩ` divider + `100 nF` |
| **Multi-Fn / Wake Button** | `GPIO 0` | `GPIO 2` (`D1`) | `GPIO 0` | Active-Low; short=BO, double=Wi-Fi Eco, 1.2s=Torch, 3s=Sleep |
| **Flashlight MOSFET** | `GPIO 14` | `GPIO 3` (`D2`) | `GPIO 14` | Drives `AO3400` low-side switch for 0.5W white LED |
| **Piezo "Find Me" Buzzer** | `GPIO 12` | `GPIO 4` (`D3`) | `GPIO 12` | 9mm 3.3V piezo buzzer (PWM 2.7 kHz chirp) |
| **Status RGB LED** | `GPIO 48` | `GPIO 5` (`D4`) | `GPIO 2` | WS2812B NeoPixel |
| **120 Ω Term Sense** | `GPIO 10` | `GPIO 7` (`D8`) | `GPIO 13` | Optional termination switch sense |

---

## 4. Isolated RS-485 Stage Schematic (`ADM2587E` — 3.3V Native!)

Key compactness trick: the **`ADM2587EBRWZ`** supports **3.3V logic power (`VCC = 3.3V`)** and internally generates its own isolated `VISO` rail (`3.3V`) for the DMX bus—eliminating external isolated DC-DC bricks (`B0505S`) AND eliminating 5V boost converters!

```text
                       LOGIC SIDE (3.3V)            |    2.5kVrms ISOLATED DMX SIDE
                                                    |
  3V3 ──┬──[10uF]──[100nF]── GND                    |          VISO_OUT (Pin 19, 3.3V)
        │                                           |             ├──[10uF]──[100nF]── ISO_GND
        ├── Pin 2,8  (VCC)       +--------------+   |             │
        │                        |              |   |             ├──[4.7k]──┐ (Fail-safe bias)
  DMX_RX ──[330R]── Pin 4 (RXD)  |  ADM2587E    |   |             │          │
  DMX_RTS ─┬─────── Pin 5 (/RE)  |  SOIC-20W    |   |  Pin 17 (Y/A)─┴─[PTC1 100mA]─┬── XLR Pin 3 (Data +)
           ├─────── Pin 6 (DE)   |  (Half-Dup)  |   |                              ├─[SW1 120R] (Term)
           └─[10k]─ GND          |              |   |  Pin 18 (Z/B)─┬─[PTC2 100mA]─┴── XLR Pin 2 (Data -)
  DMX_TX ────────── Pin 7 (TXD)  |              |   |               │
                                 |              |   |             [4.7k]── ISO_GND (Fail-safe bias)
  GND ───────────── Pin 1,3,9,10 +--------------+   |
                                    |  |  |  |      |  SM712 TVS Diode Array:
  Tie Pin 13 (A) <-> Pin 17 (Y)     |  |  |  |      |    Pin 1 -> XLR Pin 3 (Data +)
  Tie Pin 15 (B) <-> Pin 18 (Z)     |  |  |  |      |    Pin 2 -> XLR Pin 2 (Data -)
  Tie Pin 11,14,16,20 -> ISO_GND    |  |  |  |      |    Pin 3 -> ISO_GND (XLR Pin 1 Shield)
```

> **Non-isolated compact alternative:** Use a 3.3V `SP3485` / `MAX3485` SOIC-8 breakout (runs directly off 3.3V with no level shifter). Safe when battery-powered and floating; use the `ADM2587E` isolated build if connecting simultaneously to USB and stage AC dimmer racks.

---

## 5. XLR-5 Pinout (ANSI E1.11)

| 5-Pin XLR | 3-Pin XLR | Signal |
| --- | --- | --- |
| Pin 1 | Pin 1 | Signal Common / Shield (`ISO_GND`) |
| Pin 2 | Pin 2 | Data 1- (`B` / Inverting) |
| Pin 3 | Pin 3 | Data 1+ (`A` / Non-inverting) |
| Pin 4, 5 | — | Aux Data 2 (NC) |

Use a **5-Pin Female XLR** on the body + a **5-Pin Male-to-Male turnaround** (`NA5MM`) to switch cleanly between DMX Analyzer (RX from console) and DMX/RDM Controller (TX into fixtures), identically to City Theatrical DMXcat.
