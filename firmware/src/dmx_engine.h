#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <esp_dmx.h>
#include <rdm/controller.h>
#include <rdm/controller/include/utils.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <vector>

#include "config.h"

enum class DmxMode : uint8_t {
  TX = 0,   // Active DMX512 output controller
  RX = 1,   // Passive DMX512 sniffer / analyzer
  RDM = 2   // Bidirectional ANSI E1.20 RDM controller
};

struct DmxRxStats {
  bool active        = false;
  float fps          = 0.0f;
  uint16_t slots     = 0;
  uint8_t startCode  = 0;
  uint32_t breakUs   = 176;
  uint32_t mabUs     = 12;
  uint32_t errors    = 0;
  uint32_t lastRxMs  = 0;
};

struct RdmDeviceRecord {
  rdm_uid_t uid          = {0, 0};
  uint16_t address       = 1;
  uint16_t footprint     = 0;
  uint8_t personality    = 1;
  uint8_t personalityCnt = 1;
  uint16_t modelId       = 0;
  uint16_t category      = 0;
  uint8_t sensorCount    = 0;
  bool identify          = false;
  char manufacturer[33]  = {0};
  char model[33]         = {0};
  char label[33]         = {0};
  char software[33]      = {0};
};

class DmxEngine {
 public:
  bool begin();
  void serviceLoop();  // Called continuously on dedicated FreeRTOS Core 1 task

  // Mode & output controls
  void setMode(DmxMode mode);
  DmxMode getMode() const { return mode_; }
  const char* getModeName() const;

  void setBlackout(bool enabled);
  bool isBlackout() const { return blackout_; }

  // Thread-safe DMX channel mutations (1-based channel 1..512)
  void setChannel(uint16_t channel, uint8_t value);
  void setSlice(uint16_t startChannel, const uint8_t* values, uint16_t count);
  void setUniverse(const uint8_t* data512, uint16_t len = DMX_UNIVERSE_SLOTS);
  void clearUniverse(uint8_t fillValue = 0);
  bool applyBinaryPacket(const uint8_t* payload, size_t len);

  // Snapshots for BLE / WebSocket / Art-Net / sACN / USB
  void copyTxUniverse(uint8_t* out512);
  void copyRxUniverse(uint8_t* out512);
  DmxRxStats getRxStats();

  // RDM controller operations (thread-safe; executed synchronously in RDM/DMX task)
  void requestRdmDiscovery();
  bool consumeRdmResultsReady();
  std::vector<RdmDeviceRecord> getRdmDevices();
  void serializeRdmDevicesJson(JsonDocument& doc);

  bool rdmSetIdentify(const char* uidStr, bool state);
  bool rdmSetStartAddress(const char* uidStr, uint16_t address);
  bool rdmSetPersonality(const char* uidStr, uint8_t personality);

  static String uidToString(const rdm_uid_t& uid);
  static bool parseUidString(const char* uidStr, rdm_uid_t& outUid);

 private:
  void runTxCycle();
  void runRxCycle();
  void executeRdmDiscovery();
  void queryDeviceDetails(const rdm_uid_t& uid, RdmDeviceRecord& rec);

  dmx_port_t port_ = static_cast<dmx_port_t>(DMX_UART_PORT);
  SemaphoreHandle_t mutex_ = nullptr;
  SemaphoreHandle_t busMutex_ = nullptr;

  volatile DmxMode mode_ = DmxMode::TX;
  volatile bool blackout_ = false;
  volatile bool rdmDiscoveryPending_ = false;
  volatile bool rdmResultsReady_ = false;

  // Slot 0 = DMX start code (0x00), slots 1..512 = channels 1..512
  uint8_t txBuf_[DMX_PACKET_SIZE] = {0};
  uint8_t rxBuf_[DMX_PACKET_SIZE] = {0};
  DmxRxStats rxStats_;

  // Frame-rate accumulator for RX analyzer
  uint32_t rxFrameCounter_ = 0;
  uint32_t rxFpsWindowMs_  = 0;

  std::vector<RdmDeviceRecord> rdmDevices_;
};

extern DmxEngine dmxEngine;
