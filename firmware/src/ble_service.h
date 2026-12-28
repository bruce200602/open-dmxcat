#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <NimBLEDevice.h>
#include <functional>

#include "config.h"

class BleServiceManager {
 public:
  using JsonCmdCallback = std::function<void(const JsonDocument& doc)>;

  void begin(const String& deviceName, JsonCmdCallback onCmd);
  void loop();

  bool isConnected() const { return connected_; }
  void notifyStatus(const String& json);
  void notifyRdmResponse(const String& json);
  void notifyRxTelemetry(const uint8_t* payload, size_t len);

 private:
  NimBLEServer* server_ = nullptr;
  NimBLECharacteristic* chDmxTx_ = nullptr;
  NimBLECharacteristic* chRxTel_ = nullptr;
  NimBLECharacteristic* chRdmCmd_ = nullptr;
  NimBLECharacteristic* chRdmRsp_ = nullptr;
  NimBLECharacteristic* chCtrl_ = nullptr;

  volatile bool connected_ = false;
  JsonCmdCallback cmdCallback_;

  friend class ServerCallbacks;
  friend class DmxTxCallbacks;
  friend class JsonWriteCallbacks;
};

extern BleServiceManager bleService;
