#include "usb_serial.h"

#include "dmx_engine.h"

UsbSerialBridge usbSerial;

namespace {
constexpr uint8_t ENTTEC_SOM = 0x7E;
constexpr uint8_t ENTTEC_EOM = 0xE7;
constexpr uint8_t LABEL_GET_WIDGET_PARAMS = 0x03;
constexpr uint8_t LABEL_RECEIVED_DMX      = 0x05;
constexpr uint8_t LABEL_SEND_DMX_TX_ONLY  = 0x06;
constexpr uint8_t LABEL_GET_SERIAL_NUM    = 0x0A;
}  // namespace

void UsbSerialBridge::begin(JsonCmdCallback onCmd) {
  cmdCallback_ = std::move(onCmd);
  Serial.begin(115200);
}

void UsbSerialBridge::loop() {
  while (Serial.available() > 0) {
    uint8_t b = static_cast<uint8_t>(Serial.read());

    switch (state_) {
      case RxState::IDLE:
        if (b == ENTTEC_SOM) {
          state_ = RxState::ENTTEC_LABEL;
        } else if (b == '{') {
          jsonLine_ = "{";
          state_ = RxState::JSON_LINE;
        }
        break;

      case RxState::ENTTEC_LABEL:
        enttecLabel_ = b;
        state_ = RxState::ENTTEC_LEN_LO;
        break;

      case RxState::ENTTEC_LEN_LO:
        enttecLen_ = b;
        state_ = RxState::ENTTEC_LEN_HI;
        break;

      case RxState::ENTTEC_LEN_HI:
        enttecLen_ |= static_cast<uint16_t>(b) << 8;
        enttecIdx_ = 0;
        if (enttecLen_ > sizeof(enttecBuf_)) {
          state_ = RxState::IDLE;
        } else if (enttecLen_ == 0) {
          state_ = RxState::ENTTEC_END;
        } else {
          state_ = RxState::ENTTEC_PAYLOAD;
        }
        break;

      case RxState::ENTTEC_PAYLOAD:
        enttecBuf_[enttecIdx_++] = b;
        if (enttecIdx_ >= enttecLen_) {
          state_ = RxState::ENTTEC_END;
        }
        break;

      case RxState::ENTTEC_END:
        if (b == ENTTEC_EOM) {
          handleEnttecFrame(enttecLabel_, enttecBuf_, enttecLen_);
        }
        state_ = RxState::IDLE;
        break;

      case RxState::JSON_LINE:
        if (b == '\n' || b == '\r') {
          if (cmdCallback_ && jsonLine_.length() > 1) {
            JsonDocument doc;
            if (!deserializeJson(doc, jsonLine_)) {
              cmdCallback_(doc);
            }
          }
          jsonLine_ = "";
          state_ = RxState::IDLE;
        } else if (jsonLine_.length() < 1024) {
          jsonLine_ += static_cast<char>(b);
        } else {
          jsonLine_ = "";
          state_ = RxState::IDLE;
        }
        break;
    }
  }
}

void UsbSerialBridge::handleEnttecFrame(uint8_t label, const uint8_t* payload, uint16_t len) {
  if (label == LABEL_SEND_DMX_TX_ONLY && len >= 2) {
    // Byte 0 is DMX start code (0x00), bytes 1..len-1 are channels 1..512
    if (payload[0] == 0x00) {
      dmxEngine.setUniverse(payload + 1, len - 1);
    }
  } else if (label == LABEL_GET_WIDGET_PARAMS) {
    // Firmware 1.44, Break=9 (~96us), MAB=1 (~10.6us), Refresh=40 Hz
    uint8_t params[5] = {44, 1, 9, 1, DMX_DEFAULT_FPS};
    writeEnttecFrame(LABEL_GET_WIDGET_PARAMS, params, sizeof(params));
  } else if (label == LABEL_GET_SERIAL_NUM) {
    uint64_t mac = ESP.getEfuseMac();
    uint8_t serial[4] = {
        static_cast<uint8_t>(mac & 0xFF),
        static_cast<uint8_t>((mac >> 8) & 0xFF),
        static_cast<uint8_t>((mac >> 16) & 0xFF),
        static_cast<uint8_t>((mac >> 24) & 0xFF),
    };
    writeEnttecFrame(LABEL_GET_SERIAL_NUM, serial, sizeof(serial));
  }
}

void UsbSerialBridge::writeEnttecFrame(uint8_t label, const uint8_t* payload, uint16_t len) {
  uint8_t header[4] = {
      ENTTEC_SOM,
      label,
      static_cast<uint8_t>(len & 0xFF),
      static_cast<uint8_t>((len >> 8) & 0xFF),
  };
  Serial.write(header, 4);
  if (payload && len > 0) {
    Serial.write(payload, len);
  }
  Serial.write(ENTTEC_EOM);
}

void UsbSerialBridge::sendEnttecRxFrame(const uint8_t* dmx512, uint16_t count) {
  if (!dmx512 || count > DMX_UNIVERSE_SLOTS) return;
  uint8_t buf[2 + DMX_UNIVERSE_SLOTS];
  buf[0] = 0x00;  // RX status OK
  buf[1] = 0x00;  // DMX start code
  memcpy(buf + 2, dmx512, count);
  writeEnttecFrame(LABEL_RECEIVED_DMX, buf, 2 + count);
}

void UsbSerialBridge::sendJsonLine(const String& json) {
  Serial.println(json);
}
