#include <Arduino.h>
#include <ArduinoJson.h>
#include <Adafruit_NeoPixel.h>

#include "ble_service.h"
#include "config.h"
#include "dmx_engine.h"
#include "net_bridge.h"
#include "usb_serial.h"

namespace {
Adafruit_NeoPixel statusLed(1, PIN_STATUS_LED, NEO_GRB + NEO_KHZ800);

bool torchEnabled = false;
uint32_t lastStatusMs = 0;
uint32_t lastRxPushMs = 0;

// Button debounce & gesture state
bool btnLastRaw = true;
uint32_t btnDownMs = 0;
bool btnLongHandled = false;

float readBatteryVoltage() {
  uint32_t mv = analogReadMilliVolts(PIN_BAT_ADC);
  float v = (static_cast<float>(mv) / 1000.0f) * BAT_DIVIDER_RATIO;
  // If USB-powered with no battery divider populated, clamp cleanly
  if (v < 0.5f) return 5.0f;
  return v;
}

int voltageToPercent(float v) {
  if (v >= 4.5f) return 100;  // USB power
  float pct = ((v - BAT_EMPTY_V) / (BAT_FULL_V - BAT_EMPTY_V)) * 100.0f;
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  return static_cast<int>(pct + 0.5f);
}

void setTorch(bool on) {
  torchEnabled = on;
  digitalWrite(PIN_FLASHLIGHT, on ? HIGH : LOW);
}

void updateStatusLed() {
  uint32_t color = statusLed.Color(0, 48, 12);  // TX Green
  if (dmxEngine.isBlackout()) {
    color = statusLed.Color(64, 0, 0);          // Blackout Red
  } else if (dmxEngine.getMode() == DmxMode::RX) {
    color = statusLed.Color(0, 40, 56);         // RX Cyan
  } else if (dmxEngine.getMode() == DmxMode::RDM) {
    color = statusLed.Color(60, 32, 0);         // RDM Amber
  } else if (bleService.isConnected()) {
    color = statusLed.Color(12, 32, 64);        // BLE Connected Blue
  }
  statusLed.setPixelColor(0, color);
  statusLed.show();
}

String buildStatusJson() {
  JsonDocument doc;
  float vbat = readBatteryVoltage();
  doc["type"]       = "status";
  doc["mode"]       = dmxEngine.getModeName();
  doc["blackout"]   = dmxEngine.isBlackout();
  doc["torch"]      = torchEnabled;
  doc["terminated"] = (digitalRead(PIN_TERM_SENSE) == LOW);
  doc["batteryV"]   = serialized(String(vbat, 2));
  doc["batteryPct"] = voltageToPercent(vbat);
  doc["bleConn"]    = bleService.isConnected();
  doc["wsClients"]  = netBridge.getWsClientCount();
  doc["wifiIp"]     = netBridge.getIpAddress();
  doc["protocol"]   = netBridge.getProtocolName();
  doc["universe"]   = netBridge.getUniverse();
  doc["fwVersion"]  = OPENDMXCAT_FW_VERSION;

  String out;
  serializeJson(doc, out);
  return out;
}

void broadcastAll(const String& json) {
  netBridge.broadcastJson(json);
  bleService.notifyStatus(json);
  usbSerial.sendJsonLine(json);
}

void handleControlCommand(const JsonDocument& doc) {
  const char* type = doc["type"] | "";

  if (strcmp(type, "setMode") == 0) {
    const char* m = doc["mode"] | "tx";
    if (strcmp(m, "rx") == 0)       dmxEngine.setMode(DmxMode::RX);
    else if (strcmp(m, "rdm") == 0) dmxEngine.setMode(DmxMode::RDM);
    else                            dmxEngine.setMode(DmxMode::TX);
    broadcastAll(buildStatusJson());
  } else if (strcmp(type, "blackout") == 0) {
    dmxEngine.setBlackout(doc["enabled"] | false);
    broadcastAll(buildStatusJson());
  } else if (strcmp(type, "torch") == 0) {
    setTorch(doc["enabled"] | !torchEnabled);
    broadcastAll(buildStatusJson());
  } else if (strcmp(type, "dmxSet") == 0) {
    JsonObjectConst chs = doc["channels"].as<JsonObjectConst>();
    for (JsonPairConst kv : chs) {
      int ch = atoi(kv.key().c_str());
      int val = kv.value().as<int>();
      if (ch >= 1 && ch <= DMX_UNIVERSE_SLOTS) {
        dmxEngine.setChannel(static_cast<uint16_t>(ch), static_cast<uint8_t>(constrain(val, 0, 255)));
      }
    }
  } else if (strcmp(type, "netConfig") == 0) {
    const char* proto = doc["protocol"] | "artnet";
    uint16_t uni = doc["universe"] | 0;
    String host = doc["targetHost"] | "255.255.255.255";
    NetDmxProtocol p = NetDmxProtocol::OFF;
    if (strcmp(proto, "artnet") == 0)    p = NetDmxProtocol::ARTNET;
    else if (strcmp(proto, "sacn") == 0) p = NetDmxProtocol::SACN;
    netBridge.setProtocol(p, uni, host);
    broadcastAll(buildStatusJson());
  } else if (strcmp(type, "rdmDiscover") == 0) {
    dmxEngine.setMode(DmxMode::RDM);
    dmxEngine.requestRdmDiscovery();
  } else if (strcmp(type, "rdmIdentify") == 0) {
    const char* uid = doc["uid"] | "";
    bool state = doc["state"] | false;
    bool ok = dmxEngine.rdmSetIdentify(uid, state);
    JsonDocument rsp;
    rsp["type"] = "rdmAck";
    rsp["cmd"] = "identify";
    rsp["uid"] = uid;
    rsp["ok"] = ok;
    String out;
    serializeJson(rsp, out);
    netBridge.broadcastJson(out);
    bleService.notifyRdmResponse(out);
  } else if (strcmp(type, "rdmSetAddress") == 0) {
    const char* uid = doc["uid"] | "";
    uint16_t addr = doc["address"] | 1;
    bool ok = dmxEngine.rdmSetStartAddress(uid, addr);
    JsonDocument rsp;
    rsp["type"] = "rdmAck";
    rsp["cmd"] = "setAddress";
    rsp["uid"] = uid;
    rsp["address"] = addr;
    rsp["ok"] = ok;
    String out;
    serializeJson(rsp, out);
    netBridge.broadcastJson(out);
    bleService.notifyRdmResponse(out);
  } else if (strcmp(type, "rdmSetPersonality") == 0) {
    const char* uid = doc["uid"] | "";
    uint8_t pers = doc["personality"] | 1;
    bool ok = dmxEngine.rdmSetPersonality(uid, pers);
    JsonDocument rsp;
    rsp["type"] = "rdmAck";
    rsp["cmd"] = "setPersonality";
    rsp["uid"] = uid;
    rsp["personality"] = pers;
    rsp["ok"] = ok;
    String out;
    serializeJson(rsp, out);
    netBridge.broadcastJson(out);
    bleService.notifyRdmResponse(out);
  }
}

void pollHardwareButton() {
  bool raw = (digitalRead(PIN_BUTTON) == HIGH);
  uint32_t now = millis();

  if (btnLastRaw && !raw) {
    btnDownMs = now;
    btnLongHandled = false;
  } else if (!raw && !btnLongHandled && (now - btnDownMs >= 1200)) {
    // Long press toggles physical flashlight LED
    btnLongHandled = true;
    setTorch(!torchEnabled);
    broadcastAll(buildStatusJson());
  } else if (!btnLastRaw && raw && !btnLongHandled && (now - btnDownMs >= 40)) {
    // Short press toggles blackout in TX mode, or cycles TX -> RX
    if (dmxEngine.getMode() == DmxMode::TX) {
      dmxEngine.setBlackout(!dmxEngine.isBlackout());
    } else {
      dmxEngine.setMode(DmxMode::TX);
    }
    broadcastAll(buildStatusJson());
  }

  btnLastRaw = raw;
}

void dmxTaskRunner(void* /*param*/) {
  for (;;) {
    dmxEngine.serviceLoop();
  }
}
}  // namespace

void setup() {
  pinMode(PIN_FLASHLIGHT, OUTPUT);
  digitalWrite(PIN_FLASHLIGHT, LOW);
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_TERM_SENSE, INPUT_PULLUP);
  analogReadResolution(12);

  statusLed.begin();
  statusLed.setBrightness(40);
  updateStatusLed();

  uint64_t mac = ESP.getEfuseMac();
  char suffix[8];
  snprintf(suffix, sizeof(suffix), "%04X", static_cast<unsigned int>((mac >> 32) & 0xFFFF));
  String devName = String("OpenDMXcat-") + suffix;

  usbSerial.begin(handleControlCommand);
  dmxEngine.begin();
  bleService.begin(devName, handleControlCommand);
  netBridge.begin(devName, handleControlCommand);

  // Pin deterministic DMX512/RDM driver to Core 1
  xTaskCreatePinnedToCore(dmxTaskRunner, "dmx_core1", 8192, nullptr, 5, nullptr, 1);
}

void loop() {
  usbSerial.loop();
  netBridge.loop();
  bleService.loop();
  pollHardwareButton();
  updateStatusLed();

  // Push completed RDM discovery list to all transports
  if (dmxEngine.consumeRdmResultsReady()) {
    JsonDocument doc;
    dmxEngine.serializeRdmDevicesJson(doc);
    String out;
    serializeJson(doc, out);
    netBridge.broadcastJson(out);
    bleService.notifyRdmResponse(out);
    usbSerial.sendJsonLine(out);
  }

  uint32_t now = millis();

  // Push DMX RX Analyzer telemetry (~8 Hz in RX mode)
  if (dmxEngine.getMode() == DmxMode::RX && (now - lastRxPushMs >= 125)) {
    lastRxPushMs = now;
    DmxRxStats st = dmxEngine.getRxStats();
    uint8_t rxLevels[DMX_UNIVERSE_SLOTS];
    dmxEngine.copyRxUniverse(rxLevels);

    JsonDocument doc;
    doc["type"]      = "rxStats";
    doc["active"]    = st.active;
    doc["fps"]       = serialized(String(st.fps, 1));
    doc["slots"]     = st.slots;
    doc["startCode"] = st.startCode;
    doc["breakUs"]   = st.breakUs;
    doc["mabUs"]     = st.mabUs;
    doc["errors"]    = st.errors;
    JsonArray arr = doc["levels"].to<JsonArray>();
    for (int i = 0; i < DMX_UNIVERSE_SLOTS; ++i) {
      arr.add(rxLevels[i]);
    }
    String out;
    serializeJson(doc, out);
    netBridge.broadcastJson(out);

    // Compact binary RX telemetry for BLE notify (12-byte header + first 180 slots)
    uint8_t bleBuf[12 + 180];
    bleBuf[0] = st.active ? 1 : 0;
    bleBuf[1] = st.startCode;
    uint16_t fps10 = static_cast<uint16_t>(st.fps * 10.0f);
    bleBuf[2] = fps10 & 0xFF;
    bleBuf[3] = (fps10 >> 8) & 0xFF;
    bleBuf[4] = st.slots & 0xFF;
    bleBuf[5] = (st.slots >> 8) & 0xFF;
    bleBuf[6] = st.errors & 0xFF;
    bleBuf[7] = (st.errors >> 8) & 0xFF;
    bleBuf[8] = st.breakUs & 0xFF;
    bleBuf[9] = (st.breakUs >> 8) & 0xFF;
    bleBuf[10] = st.mabUs & 0xFF;
    bleBuf[11] = (st.mabUs >> 8) & 0xFF;
    memcpy(bleBuf + 12, rxLevels, 180);
    bleService.notifyRxTelemetry(bleBuf, sizeof(bleBuf));
  }

  // Heartbeat status every 2 seconds
  if (now - lastStatusMs >= 2000) {
    lastStatusMs = now;
    broadcastAll(buildStatusJson());
  }

  delay(2);
}
