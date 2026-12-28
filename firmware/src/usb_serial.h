#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <functional>

#include "config.h"

class UsbSerialBridge {
 public:
  using JsonCmdCallback = std::function<void(const JsonDocument& doc)>;

  void begin(JsonCmdCallback onCmd);
  void loop();

  void sendJsonLine(const String& json);
  void sendEnttecRxFrame(const uint8_t* dmx512, uint16_t count = DMX_UNIVERSE_SLOTS);

 private:
  enum class RxState : uint8_t {
    IDLE,
    ENTTEC_LABEL,
    ENTTEC_LEN_LO,
    ENTTEC_LEN_HI,
    ENTTEC_PAYLOAD,
    ENTTEC_END,
    JSON_LINE
  };

  void handleEnttecFrame(uint8_t label, const uint8_t* payload, uint16_t len);
  void writeEnttecFrame(uint8_t label, const uint8_t* payload, uint16_t len);

  RxState state_ = RxState::IDLE;
  uint8_t enttecLabel_ = 0;
  uint16_t enttecLen_ = 0;
  uint16_t enttecIdx_ = 0;
  uint8_t enttecBuf_[600] = {0};

  String jsonLine_;
  JsonCmdCallback cmdCallback_;
};

extern UsbSerialBridge usbSerial;
