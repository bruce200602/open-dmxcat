# OpenDMXcat Bill of Materials (BOM)

Two builds are documented below so you can either assemble a quick breadboard unit tonight (**Lite**) or build a rugged, tour-safe isolated pocket dongle (**Pro**).

---

## Option A: Pro Build (2.5 kVrms Isolated, Battery-Powered, Flashlight) — ~\$35.80

| Ref | Qty | Component | Spec / MPN | LCSC / DigiKey Ref | Est. Unit (USD) |
| --- | --- | --- | --- | --- | --- |
| U1 | 1 | ESP32-S3 Module / DevKit | `ESP32-S3-WROOM-1-N16R8` (or `ESP32-S3-DevKitC-1`) | LCSC C2913202 | \$5.50 |
| U2 | 1 | Isolated RS-485 Transceiver + DC-DC | `ADM2587EBRWZ` (2.5 kVrms, 500 kbps, half/full dup) | LCSC C11761 / DK ADM2587EBRWZ-ND | \$8.80 |
| D1 | 1 | RS-485 TVS Surge Protector | `SM712-02HTG` (SOT-23, asymmetric -7V/+12V) | LCSC C386834 | \$0.35 |
| F1, F2 | 2 | Resettable PTC Fuse | `MF-MSMF010-2` (100 mA hold, 60 V, 1812) | LCSC C112018 | \$0.25 |
| J1 | 1 | 5-Pin XLR Receptacle | Neutrik `NC5FAH` (PCB) or `NC5FD-L-1` (panel) | DK NC5FAH-ND | \$4.50 |
| J2 | 1 | 5-Pin M-M Turnaround Adapter | Neutrik `NA5MM` (or DIY male-to-male barrel) | Stage supply | \$5.00 |
| U3 | 1 | LiPo Charger w/ Power Path | `BQ24074RGTR` (or `TP4056` + Schottky OR-ing) | LCSC C130025 | \$1.80 |
| U4 | 1 | 3.3V Low-Noise LDO | `AP2112K-3.3TRG1` (600 mA, SOT-23-5) | LCSC C51118 | \$0.20 |
| BAT1 | 1 | LiPo Battery | 3.7 V 1000 mAh 603450 w/ PCM + JST-PH 2.0 | Amazon / AliExpress | \$4.20 |
| J3 | 1 | USB-C Receptacle | `TYPE-C-31-M-12` (16-pin USB 2.0 + 5.1k CC) | LCSC C165948 | \$0.35 |
| LED1 | 1 | Status Addressable RGB LED | `WS2812B-2020` or `SK6812MINI-E` | LCSC C2976072 | \$0.15 |
| LED2 | 1 | Flashlight High-CRI LED | 0.5 W 5000K White 2835 LED (`150 mA max`) | LCSC C2286 | \$0.15 |
| Q1 | 1 | Flashlight MOSFET | `AO3400A` (N-ch, 30 V, 5.7 A, SOT-23) | LCSC C20917 | \$0.08 |
| SW1 | 1 | 120 Ω Termination Slide Switch | SPDT Sub-miniature Slide Switch (`SS-12D00G3`) | LCSC C431540 | \$0.15 |
| SW2 | 1 | Multi-Function Tactile Button | 6x6 mm Side/Top Tactile Switch | LCSC C318884 | \$0.10 |
| R1 | 1 | DMX Termination Resistor | 120 Ω 1% 0.25 W (0805 / 1206) | LCSC C17437 | \$0.02 |
| R2, R3 | 2 | Fail-Safe Bias Resistors | 4.7 kΩ 1% 0603 | LCSC C23162 | \$0.02 |
| R4, R5 | 2 | Battery ADC Divider | 100 kΩ 1% 0603 | LCSC C25803 | \$0.02 |
| R6, R7 | 2 | USB-C CC Pull-Downs | 5.1 kΩ 1% 0603 | LCSC C23186 | \$0.02 |
| R8 | 1 | Flashlight Current Limiter | 15 Ω 0.5 W (1206) | LCSC C17906 | \$0.03 |
| R9 | 1 | DE/RE Boot Pull-Down | 10 kΩ 1% 0603 | LCSC C25804 | \$0.01 |
| C1–C6 | 6 | Decoupling Capacitors | 2x 10 µF (0805 X5R 16V), 4x 100 nF (0603 X7R) | LCSC C15850 / C14663 | \$0.15 |
| ENC | 1 | 3D-Printed Enclosure + Screws | PETG/ABS (`hardware/enclosure/open_dmxcat_case.scad`) + 4x M2.5x8 | Local print | \$2.00 |
| PCB | 1 | 2-Layer or 4-Layer PCB | ~65 mm x 34 mm (JLCPCB 5 pcs split) | JLCPCB | \$1.50 |
| **Total** | | **Pro Isolated Pocket Build** | | | **~\$35.80** |

> **Cost comparison:** Commercial City Theatrical DMXcat retails for ~\$400–\$450 USD. Even with Neutrik XLR + ADM2587E galvanic isolation, OpenDMXcat comes in under \$36 in single-unit quantities.

---

## Option B: Lite Build (Fast Breadboard / USB-Powered) — ~\$14.50

| Qty | Component | Notes | Est. (USD) |
| --- | --- | --- | --- |
| 1 | `ESP32-S3-DevKitC-1` (N8R2 or N16R8) | Has onboard USB-C, 3.3V LDO, Boot button (GPIO0), and WS2812B (GPIO48)! | \$8.50 |
| 1 | `MAX3485` / `SP3485` Breakout Module (3.3V) | Half-duplex RS-485 transceiver (3.3V native) | \$1.80 |
| 1 | 5-Pin Female XLR Connector (or 3-Pin XLR) | Solder 3 wires (`Pin1=GND`, `Pin2=B`, `Pin3=A`) | \$3.50 |
| 1 | 120 Ω Resistor + 10 kΩ Resistor | Optional termination + `DE/RE` pull-down | \$0.20 |
| 1 | Jumper Wires & Mini Breadboard | 5 connections to ESP32-S3 | \$0.50 |
| **Total** | **Lite Bench Build** | | **~\$14.50** |
