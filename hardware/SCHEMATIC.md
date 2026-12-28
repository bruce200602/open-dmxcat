# OpenDMXcat Hardware Design & Schematic

OpenDMXcat is an open-source, pocket-sized **DMX512-A (ANSI E1.11) + RDM (ANSI E1.20)** lighting field tool built around the **ESP32-S3** microcontroller. It provides Bluetooth Low Energy (BLE 5.0), Wi-Fi (Art-Net 4 / sACN E1.31 / WebSocket PWA host), and USB-C (Enttec DMX USB Pro / WebSerial) interfaces in a battery-powered handheld enclosure—matching the core field workflow of City Theatrical's DMXcat at ~\$15–\$36 BOM cost.

Two hardware builds are supported by the exact same firmware:
- **Pro (Isolated) Build (~\$36):** 2.5 kVrms galvanic isolation via `ADM2587E` (or `ISO3082` + `B0505S-1WR3`), ESD/surge protection (`SM712` + PTC resettable fuses), LiPo battery + USB-C charging, hardware flashlight, status NeoPixel, and Neutrik 5-pin XLR. **Recommended for live touring / theatrical rigs.**
- **Lite (Breadboard) Build (~\$15):** Standard `ESP32-S3-DevKitC-1` + `MAX3485` (3.3 V RS-485 transceiver) + 5-pin/3-pin XLR breakout over USB-C power. Ideal for bench testing and prototyping.

---

## 1. System Block Diagram

```mermaid
flowchart LR
  subgraph PWR["Power & UX (Logic Side)"]
    USBC["USB-C (5V + Data)"] --> CHG["TP4056 / BQ24074\nLiPo Charger"]
    CHG --> BAT["3.7V 1000mAh LiPo\n(JST-PH 2-pin)"]
    BAT --> LDO["ME6211 / AP2112K\n3.3V 600mA LDO"]
    BAT --> ADC["100k/100k Divider\n-> GPIO1 (VBAT ADC)"]
    BTN["Multi-Fn Button\n(GPIO0)"] --> MCU
    MCU --> LED["WS2812B Status LED\n(GPIO48)"]
    MCU --> TORCH["High-CRI White LED\nvia 2N7002 (GPIO14)"]
  end

  subgraph CORE["ESP32-S3-WROOM-1 (Dual-Core 240MHz)"]
    MCU["ESP32-S3\nBLE 5.0 + Wi-Fi 2.4GHz\nNative USB-CDC\nUART1 DMX/RDM"]
  end

  subgraph ISO["2.5 kVrms Isolation Barrier"]
    TXRX["ADM2587EBRWZ\nIsolated RS-485 Transceiver\n+ Integrated isoPower DC-DC"]
  end

  subgraph BUS["DMX512-A / RDM Bus (Isolated Side)"]
    PROT["SM712 TVS Array\n+ 2x 100mA PTC\n+ Switchable 120 Ohm Term"]
    XLR["Neutrik NC5FAH / NC5MAH\n5-Pin XLR"]
  end

  LDO --> MCU
  MCU -- "TX(17) / RX(18) / DE-RE(21)" --> TXRX
  TXRX -- "A (Data+) / B (Data-) / ISO_GND" --> PROT
  PROT --> XLR
```

---

## 2. ESP32-S3 GPIO Pinout

All pins below match `firmware/src/config.h` (`env:esp32s3`).

| Function | ESP32-S3 GPIO | ESP32-WROOM-32 Alt | Direction | Notes |
| --- | --- | --- | --- | --- |
| **DMX TX** (`DI` / `TXD`) | `GPIO 17` | `GPIO 17` | Output | UART1 TX to RS-485 Driver Input (`TXD`) |
| **DMX RX** (`RO` / `RXD`) | `GPIO 18` | `GPIO 16` | Input | UART1 RX from RS-485 Receiver Output (`RXD`) |
| **DMX Dir** (`DE` + `/RE`) | `GPIO 21` | `GPIO 21` | Output | High = Transmit (DMX/RDM out), Low = Receive (RX/RDM reply). Add 10 kΩ pull-down so bus idles in RX during boot! |
| **Status RGB LED** | `GPIO 48` | `GPIO 2` | Output | WS2812B NeoPixel (onboard on DevKitC-1) |
| **Flashlight MOSFET** | `GPIO 14` | `GPIO 14` | Output | Drives N-ch MOSFET (`2N7002` / `AO3400`) for 0.5 W white LED |
| **Multi-Function Button** | `GPIO 0` | `GPIO 0` | Input | Active-Low with internal pull-up (Short: Identify/Test, Long 1.5s: Flashlight, Double: BLE Pair) |
| **Battery Sense ADC** | `GPIO 1` | `GPIO 34` | Analog In | `VBAT` -> 100 kΩ -> `GPIO1` -> 100 kΩ -> `GND` + 100 nF cap (`V_bat = 2 * V_adc`) |
| **120 Ω Term Sense (Opt)** | `GPIO 10` | `GPIO 13` | Input | Optional slide-switch sense contact |
| **USB D- / D+** | `GPIO 19 / 20` | External CP2102 | Bi-dir | Native USB-CDC for Enttec Pro & WebSerial |

> **Boot-safety note:** On ESP32-S3, `GPIO17`, `GPIO18`, `GPIO21`, `GPIO14`, and `GPIO1` are non-strapping pins and do not conflict with Octal PSRAM or SPI Flash. Adding a **10 kΩ pull-down on `DE/RE` (`GPIO21`)** guarantees the transceiver never drives the DMX line during reset or firmware flashing.

---

## 3. Isolated RS-485 Stage Schematic (Pro Build — ADM2587E)

The **Analog Devices ADM2587E** integrates a 2.5 kVrms digital isolator, an RS-485/RS-422 half-duplex transceiver, and an isolated 5 V / 3.3 V DC-DC converter (`isoPower`) in a single 20-pin SOIC-W package.

```text
                       LOGIC SIDE (3.3V)            |    2.5kVrms ISOLATED DMX SIDE
                                                    |
  3V3 ──┬──[10uF]──[100nF]── GND                    |          VISO_OUT (Pin 19)
        │                                           |             ├──[10uF]──[100nF]── ISO_GND
        ├── Pin 2,8  (VCC)       +--------------+   |             │
        │                        |              |   |             ├──[4.7k]──┐ (Fail-safe bias)
  GPIO18 ──[330R]── Pin 4 (RXD)  |  ADM2587E    |   |             │          │
  GPIO21 ──┬─────── Pin 5 (/RE)  |  SOIC-20W    |   |  Pin 17 (Y/A)─┴─[PTC1 100mA]─┬── XLR Pin 3 (Data +)
           ├─────── Pin 6 (DE)   |  (Half-Dup)  |   |                              ├─[SW1 120R] (Term)
           └─[10k]─ GND          |              |   |  Pin 18 (Z/B)─┬─[PTC2 100mA]─┴── XLR Pin 2 (Data -)
  GPIO17 ────────── Pin 7 (TXD)  |              |   |               │
                                 |              |   |             [4.7k]── ISO_GND (Fail-safe bias)
  GND ───────────── Pin 1,3,9,10 +--------------+   |
                                    |  |  |  |      |  SM712 TVS Diode Array:
  Tie Pin 13 (A) <-> Pin 17 (Y)     |  |  |  |      |    Pin 1 -> XLR Pin 3 (Data +)
  Tie Pin 15 (B) <-> Pin 18 (Z)     |  |  |  |      |    Pin 2 -> XLR Pin 2 (Data -)
  Tie Pin 11,14,16,20 -> ISO_GND    |  |  |  |      |    Pin 3 -> ISO_GND (XLR Pin 1 Shield)
                                                    |
                                                    |  XLR Pin 4, 5: NC (Aux data pair, optional)
```

### Alternative Lower-Cost Isolated Stage (`ISO3082` + `B0505S-1WR3`)
If the ADM2587E (~$8–$10) is out of stock, use a Mornsun **`B0505S-1WR3`** isolated 5 V-to-5 V DC-DC module (~$1.50) paired with a TI **`ISO3082DW`** (~$3.50) isolated half-duplex RS-485 transceiver:
- Logic side powered by 3.3 V (`VCC1` = 3.3 V, `GND1` = `GND`).
- Isolated side powered by `B0505S-1WR3` (`VCC2` = `ISO_5V`, `GND2` = `ISO_GND`) with 10 µF + 100 nF decoupling and a minimum 470 Ω preload resistor if needed.
- Same `SM712` TVS + `PTC1/PTC2` + switchable 120 Ω termination on `A`/`B`.

### Non-Isolated Breadboard Stage (Lite Build — MAX3485 / SP3485)
> **Warning:** Only use the non-isolated Lite build on bench setups or battery power (never plugged into a grounded laptop AND an unknown touring dimmer rack simultaneously).

| MAX3485 / SP3485 Pin | Connection |
| --- | --- |
| Pin 1 (`RO`) | `ESP32-S3 GPIO 18` |
| Pin 2 (`/RE`) & Pin 3 (`DE`) | Tie together -> `ESP32-S3 GPIO 21` + `10 kΩ` pull-down to `GND` |
| Pin 4 (`DI`) | `ESP32-S3 GPIO 17` |
| Pin 5 (`GND`) | `GND` and XLR Pin 1 (Shield) |
| Pin 6 (`A` / Data+) | XLR Pin 3 (`Data +`) |
| Pin 7 (`B` / Data-) | XLR Pin 2 (`Data -`) |
| Pin 8 (`VCC`) | `3.3V` + `100 nF` decoupling cap to `GND` |

*(If using a 5 V `MAX485` instead of 3.3 V `MAX3485`, add a 1 kΩ / 2 kΩ resistive divider or level shifter on `RO` -> `GPIO18` to avoid putting 5 V into the 3.3 V ESP32-S3 RX pin!)*

---

## 4. XLR-5 Pinout (ANSI E1.11 Standard)

| 5-Pin XLR | 3-Pin XLR Adapter | Signal | Wire Color (Typical) |
| --- | --- | --- | --- |
| Pin 1 | Pin 1 | Signal Common / Shield (`ISO_GND`) | Bare / Drain |
| Pin 2 | Pin 2 | Data 1- (`B` / Inverting) | White / Blue |
| Pin 3 | Pin 3 | Data 1+ (`A` / Non-inverting) | Red / Black |
| Pin 4 | — | Data 2- (Unused / Secondary) | — |
| Pin 5 | — | Data 2+ (Unused / Secondary) | — |

**Gender choice (just like DMXcat):**
- Build the enclosure with a **5-Pin Female XLR** receptacle (or short captive pigtail) and carry a **5-pin Male-to-Male turnaround** (and optional 5-pin-to-3-pin adapter):
  - **Direct (Female XLR on dongle):** Plugs directly into a lighting console output or cable end for **DMX Analyzer / Sniffer (RX)** mode.
  - **With Male-to-Male Turnaround:** Plugs into any fixture's DMX IN (Male) for **DMX Controller / Fixture Control / RDM** mode!

---

## 5. Power, Battery & Flashlight Circuit

```text
  USB-C VBUS (5V) ──[Schottky D1 SS34]──┬──> To TP4056/BQ24074 VIN
                                        │
  3.7V LiPo (1000mAh) ──[JST-PH]──> BAT ┴──> BQ24074 OUT (Power Path) ──> AP2112K-3.3 ──> 3V3
                                        │
                                        ├──[100k]──┬──> GPIO1 (ADC1_CH0)
                                        │          ├──[100k]── GND
                                        │          └──[100nF]── GND
                                        │
                                        └──[15R 0.5W]──[White LED 3.2V 100mA]── Drain (AO3400)
                                                                                 Gate <──[100R]── GPIO14
                                                                                 Gate ──[100k]── GND
                                                                                 Source ── GND
```

---

## 6. PCB Layout & Safety Guidelines

1. **Isolation Slot / Creepage:** Keep at least **2.5 mm–4.0 mm** completely free of copper, silkscreen, and ground pour beneath the `ADM2587E` / `ISO3082` isolation barrier (no ground plane overlap!).
2. **ESP32-S3 Antenna Keepout:** Extend the ESP32-S3-WROOM-1 PCB antenna at least 5 mm past the PCB ground edge; keep the XLR metal shell and LiPo battery away from the antenna end (place XLR at bottom end, ESP32 antenna at top end).
3. **Differential Routing:** Route `DMX_A` (`Data+`) and `DMX_B` (`Data-`) as a tightly coupled 120 Ω differential pair from the transceiver to the XLR connector, placing the `SM712` TVS as close as possible to the XLR pads.
4. **RDM Biasing:** The 4.7 kΩ fail-safe pull-up (`A` to `VISO`) and pull-down (`B` to `ISO_GND`) prevent false start bits during the RDM turnaround tristate window without overly loading the 120 Ω RS-485 bus.
5. **EMI on ADM2587E:** Follow Analog Devices AN-0971 stitching capacitance recommendations (or add a 4-layer stackup with solid internal GND1/GND2 planes separated by the isolation gap) to keep isoPower emissions low.
