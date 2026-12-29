# OpenDMXcat Bill of Materials (BOM)

Three build options are listed below — from the **easiest pocket-sized battery build** (`XIAO ESP32S3`) to a **1:1 custom-PCB isolated DMXcat clone**.

---

## Option A: Pocket Mini Build (No Custom PCB, Built-In LiPo Charger, 98×31×24.5 mm) — ~\$28

Best option if you want **real DMXcat pocket size + built-in battery** using off-the-shelf mini modules:

| Qty | Component | Spec / Recommended Module | Est. (USD) |
| --- | --- | --- | --- |
| 1 | **Seeed Studio XIAO ESP32S3** | `21 × 17.5 mm`, 8MB Flash, **built-in 3.7V LiPo charger & low-dropout 3.3V LDO**, USB-C, external antenna (`env:xiao_esp32s3`) | \$7.50 |
| 1 | **502540 Flat LiPo Battery** | 3.7 V `500–600 mAh` (`40 × 25 × 5 mm`) w/ protection PCM (fits right under PCB; **12–15 h** in BLE Eco mode) | \$3.50 |
| 1 | **3.3V Isolated RS-485 Mini Module** | `ADM2587E` breakout (or 3.3V `SP3485` / `MAX3485` mini board for ~\$1.80 non-isolated) | \$9.00 |
| 1 | **5-Pin Female XLR** | Neutrik `NC5FAH` (or 3-pin `NC3FAH` + Male-to-Male turnaround) | \$4.50 |
| 1 | **9 mm Piezo Buzzer** | 3.3 V Passive Piezo (`9 × 4.2 mm`) for "Find Me" alarm | \$0.30 |
| 1 | **White LED + AO3400 + 15 Ω** | End-fire flashlight worklight (`GPIO 3` / `D2`) | \$0.30 |
| 1 | **Tactile Switch + Slide Switch** | Multi-fn/power button + 120 Ω DMX termination switch | \$0.30 |
| 1 | **3D-Printed Slim Stick Shell** | [`hardware/enclosure/open_dmxcat_case.scad`](enclosure/open_dmxcat_case.scad) (`98 × 31 × 24.5 mm`) + 4× M2×6 screws | \$2.00 |
| 3 | **Resistors** | 1× `120 Ω` (term), 1× `10 kΩ` (`DE/RE` pull-down), 2× `100 kΩ` (VBAT ADC) | \$0.20 |
| **Total** | **Pocket Battery Mini Build** | | **~\$27.60** |

---

## Option B: Pro Custom PCB Build (2.5 kVrms Isolated, 1:1 DMXcat Clone) — ~\$36.50

| Ref | Qty | Component | Spec / MPN | LCSC / DigiKey Ref | Est. Unit (USD) |
| --- | --- | --- | --- | --- | --- |
| U1 | 1 | Compact ESP32-S3 Module | `ESP32-S3-MINI-1-N8` (`15.4 × 20.5 mm`) | LCSC C2913206 | \$4.80 |
| U2 | 1 | Isolated RS-485 Transceiver + DC-DC | `ADM2587EBRWZ` (3.3V native, 2.5 kVrms) | LCSC C11761 | \$8.80 |
| D1 | 1 | RS-485 TVS Surge Protector | `SM712-02HTG` (SOT-23, -7V/+12V) | LCSC C386834 | \$0.35 |
| F1, F2 | 2 | Resettable PTC Fuse | `MF-MSMF010-2` (100 mA hold, 60 V) | LCSC C112018 | \$0.25 |
| J1 | 1 | 5-Pin XLR Receptacle | Neutrik `NC5FAH` | DK NC5FAH-ND | \$4.50 |
| J2 | 1 | 5-Pin M-M Turnaround Adapter | Neutrik `NA5MM` | Stage supply | \$5.00 |
| U3 | 1 | LiPo Power-Path Charger | `BQ24074RGTR` | LCSC C130025 | \$1.80 |
| U4 | 1 | 3.3V Low-Dropout LDO | `AP2112K-3.3TRG1` (600 mA, 0.25V dropout) | LCSC C51118 | \$0.20 |
| BAT1 | 1 | Slim LiPo Battery | `502540` 3.7V 600 mAh (`40 × 25 × 5 mm`) w/ PCM | Local / AliExpress | \$3.50 |
| BZ1 | 1 | Piezo "Find Me" Buzzer | `MLT-8530` SMD 8.5×8.5×3 mm 2.7 kHz | LCSC C94599 | \$0.35 |
| J3 | 1 | USB-C Receptacle | `TYPE-C-31-M-12` (16-pin USB 2.0) | LCSC C165948 | \$0.35 |
| LED1 | 1 | Status RGB LED | `WS2812B-2020` | LCSC C2976072 | \$0.15 |
| LED2 | 1 | Flashlight LED + Q1 `AO3400A` | 0.5W 5000K White 2835 + N-MOSFET | LCSC C2286 / C20917 | \$0.23 |
| SW1, SW2 | 2 | Term Switch + Power/Fn Button | `SS-12D00G3` + 6×6 mm tactile | LCSC C431540 / C318884 | \$0.25 |
| R/C | 15 | Passives (`120R`, `4.7k`, `100k`, `10k`, `15R`, `5.1k`, caps) | 0603/0805 SMD kit | LCSC | \$0.35 |
| PCB+ENC | 1 | `28 × 68 mm` 4-Layer PCB + Slim 3D Shell | JLCPCB + PETG print | JLCPCB | \$4.50 |
| **Total** | | **Pro Isolated Pocket Build** | | | **~\$35.40** |

---

## Option C: Standard DevKit + Battery Add-On (If You Already Bought ESP32-S3-DevKitC-1)

Already have a full-size `ESP32-S3-DevKitC-1` or `ESP32-WROOM-32`? Add just two parts for cordless battery operation:
1. **5V LiPo Charge + Boost Module** (`IP5306` / `LX-LBC3`, ~\$0.80) → feeds DevKit `5V` pin cleanly without `AMS1117` brownout.
2. **3.7V LiPo Cell** (`603450` 1000 mAh or `502540` 600 mAh, ~\$3.50) — OR plug a pocket USB-C powerbank directly into the DevKit!
