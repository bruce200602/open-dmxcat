#pragma once

#include <stdint.h>

#ifndef OPENDMXCAT_FW_VERSION
#define OPENDMXCAT_FW_VERSION "1.1.0"
#endif

// =============================================================================
// Hardware Pin Definitions (matches hardware/SCHEMATIC.md)
// =============================================================================
#if defined(OPENDMXCAT_TARGET_XIAO_S3)
// Seeed Studio XIAO ESP32S3 (21 x 17.5 mm, built-in 3.7V LiPo charger)
constexpr int PIN_DMX_TX      = 43;  // D6 (UART TX -> RS-485 DI)
constexpr int PIN_DMX_RX      = 44;  // D7 (UART RX <- RS-485 RO)
constexpr int PIN_DMX_RTS     = 6;   // D5 (RS-485 DE + /RE, 10k pull-down)
constexpr int PIN_STATUS_LED  = 5;   // D4 (WS2812B NeoPixel)
constexpr int PIN_FLASHLIGHT  = 3;   // D2 (N-MOSFET gate for 0.5W white worklight)
constexpr int PIN_BUZZER      = 4;   // D3 (9mm piezo "Find Me" buzzer)
constexpr int PIN_BUTTON      = 2;   // D1 (RTC GPIO multi-fn / deep-sleep wake, active LOW)
constexpr int PIN_BAT_ADC     = 1;   // D0 (100k/100k VBAT divider)
constexpr int PIN_TERM_SENSE  = 7;   // D8 (Optional 120-ohm termination switch sense)
#elif defined(OPENDMXCAT_TARGET_S3) || defined(CONFIG_IDF_TARGET_ESP32S3)
// ESP32-S3-DevKitC-1 / Pro Isolated Custom PCB (ESP32-S3-MINI-1)
constexpr int PIN_DMX_TX      = 17;  // UART1 TX -> RS-485 DI / TXD
constexpr int PIN_DMX_RX      = 18;  // UART1 RX <- RS-485 RO / RXD
constexpr int PIN_DMX_RTS     = 21;  // RS-485 DE + /RE (10k pull-down on PCB)
constexpr int PIN_STATUS_LED  = 48;  // WS2812B NeoPixel
constexpr int PIN_FLASHLIGHT  = 14;  // N-MOSFET gate for 0.5W white worklight
constexpr int PIN_BUZZER      = 12;  // 9mm piezo "Find Me" buzzer
constexpr int PIN_BUTTON      = 0;   // RTC GPIO multi-fn / deep-sleep wake (active LOW)
constexpr int PIN_BAT_ADC     = 1;   // 100k/100k VBAT divider
constexpr int PIN_TERM_SENSE  = 10;  // Optional 120-ohm termination switch sense
#else
// ESP32-WROOM-32 fallback pinout
constexpr int PIN_DMX_TX      = 17;
constexpr int PIN_DMX_RX      = 16;
constexpr int PIN_DMX_RTS     = 21;
constexpr int PIN_STATUS_LED  = 2;
constexpr int PIN_FLASHLIGHT  = 14;
constexpr int PIN_BUZZER      = 12;
constexpr int PIN_BUTTON      = 0;
constexpr int PIN_BAT_ADC     = 34;
constexpr int PIN_TERM_SENSE  = 13;
#endif

// =============================================================================
// DMX / RDM Configuration
// =============================================================================
constexpr int DMX_UART_PORT        = 1;     // DMX_NUM_1
constexpr int DMX_UNIVERSE_SLOTS   = 512;   // Channels 1..512 (index 0 = start code)
constexpr int DMX_DEFAULT_FPS      = 40;    // Target TX refresh rate (Hz)
constexpr int RDM_MAX_DEVICES      = 32;    // Max discovered RDM responders per scan

// =============================================================================
// BLE GATT Service & Characteristic UUIDs (matches docs/PROTOCOL.md)
// =============================================================================
constexpr const char* BLE_SVC_UUID          = "4d580001-7c21-4e92-a3d4-6f8b1c0e2a00";
constexpr const char* BLE_CHAR_DMX_TX_UUID  = "4d580002-7c21-4e92-a3d4-6f8b1c0e2a00";
constexpr const char* BLE_CHAR_RX_TEL_UUID  = "4d580003-7c21-4e92-a3d4-6f8b1c0e2a00";
constexpr const char* BLE_CHAR_RDM_CMD_UUID = "4d580004-7c21-4e92-a3d4-6f8b1c0e2a00";
constexpr const char* BLE_CHAR_RDM_RSP_UUID = "4d580005-7c21-4e92-a3d4-6f8b1c0e2a00";
constexpr const char* BLE_CHAR_CTRL_UUID    = "4d580006-7c21-4e92-a3d4-6f8b1c0e2a00";

// =============================================================================
// Wi-Fi, Art-Net 4 & sACN (ANSI E1.31) Defaults
// =============================================================================
constexpr const char* WIFI_AP_PASS    = "dmx512cat";  // WPA2 password for OpenDMXcat-XXXX AP
constexpr uint16_t HTTP_SERVER_PORT   = 80;
constexpr uint16_t ARTNET_UDP_PORT    = 6454;
constexpr uint16_t SACN_UDP_PORT      = 5568;

// =============================================================================
// Binary DMX Packet Opcodes (BLE + WebSocket)
// =============================================================================
constexpr uint8_t DMX_OP_SET_SLICE    = 0x01;
constexpr uint8_t DMX_OP_SET_PAIRS    = 0x02;
constexpr uint8_t DMX_OP_BLACKOUT     = 0x03;
constexpr uint8_t DMX_OP_FULL_ON      = 0x04;

// =============================================================================
// Battery Monitoring & Power Management (1S 502540 LiPo via 100k/100k Divider)
// =============================================================================
constexpr float BAT_DIVIDER_RATIO   = 2.0f;
constexpr float BAT_EMPTY_V         = 3.30f;
constexpr float BAT_FULL_V          = 4.20f;
constexpr float BAT_LOW_WARN_V      = 3.45f;
constexpr uint32_t IDLE_SLEEP_MS    = 30UL * 60UL * 1000UL;  // 30 min idle auto-sleep on battery
