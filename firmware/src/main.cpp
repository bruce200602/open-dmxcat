#include <Arduino.h>
#include <ArduinoJson.h>
#include <Adafruit_NeoPixel.h>
#include <esp_sleep.h>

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
uint32_t lastActivityMs = 0;

// Button debounce & gesture state
// Short press: Blackout toggle | Double click: Wi-Fi Eco toggle
// Hold 1.2s: Flashlight toggle | Hold 3.0s: Deep Sleep power-off
bool btnLastRaw = true;
uint32_t btnDownMs = 0;
uint32_t lastShortClickMs = 0;
bool btnLongTorchHandled = false;
bool btnSleepHandled = false;

void markActivity() {
  lastActivityMs = millis();
}

void beepChirp(uint16_t freqHz, uint16_t durationMs) {
  tone(PIN_BUZZER, freqHz, durationMs);
  delay(durationMs + 20);
  noTone(PIN_BUZZER);
}

void playFindMeAlarm() {
  for (int i = 0; i < 3; ++i) {
    beepChirp(2700, 120);
    delay(60);
    beepChirp(3200, 120);
    delay(120);
  }
}

float readBatteryVoltage() {
  uint32_t mv = analogReadMilliVolts(PIN_BAT_ADC);
  float v = (static_cast<float>(mv) / 1000.0f) * BAT_DIVIDER_RATIO;
  // If USB-powered with no battery divider populated, return 5.0V
  if (v < 0.5f) return 5.0f;
  return v;
}

bool isOnBattery(float v) {
  return (v >= 2.8f && v < 4.45f);
}

int voltageToPercent(float v) {
  if (v >= 4.45f) return 100;  // USB power
  float pct = ((v - BAT_EMPTY_V) / (BAT_FULL_V - BAT_EMPTY_V)) * 100.0f;
  if (pct < 0.0f) pct = 0.0f;
  if (pct > 100.0f) pct = 100.0f;
  return static_cast<int>(pct + 0.5f);
}

void setTorch(bool on) {
  torchEnabled = on;
  digitalWrite(PIN_FLASHLIGHT, on ? HIGH : LOW);
  markActivity();
}

void enterDeepSleep() {
  // Descending power-off chime + visual shutdown
  beepChirp(2600, 90);
  beepChirp(1800, 140);
  setTorch(false);
  statusLed.clear();
  statusLed.show();
  netBridge.setWifiEnabled(false);

  // Wait until user releases button before arming LOW-level wake
  while (digitalRead(PIN_BUTTON) == LOW) {
    delay(20);
  }
  delay(80);
  esp_sleep_enable_ext0_wakeup(static_cast<gpio_num_t>(PIN_BUTTON), 0);
  esp_deep_sleep_start();
}

void updateStatusLed() {
  float vbat = readBatteryVoltage();
  uint32_t color = statusLed.Color(0, 48, 12);  // TX Green
  if (dmxEngine.isBlackout()) {
    color = statusLed.Color(64, 0, 0);          // Blackout Red
  } else if (isOnBattery(vbat) && vbat <= BAT_LOW_WARN_V && ((millis() / 500) % 2 == 0)) {
    color = statusLed.Color(64, 10, 0);         // Low-battery blink
  } else if (dmxEngine.getMode() == DmxMode::RX) {
    color = statusLed.Color(0, 40, 56);         // RX Cyan
  } else if (dmxEngine.getMode() == DmxMode::RDM) {
    color = statusLed.Color(60, 32, 0);         // RDM Amber
  } else if (!netBridge.isWifiEnabled()) {
    color = statusLed.Color(8, 28, 48);         // BLE Eco Blue (Wi-Fi off)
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
  doc["wifiOn"]     = netBridge.isWifiEnabled();
  doc["ecoMode"]    = !netBridge.isWifiEnabled();
  doc["terminated"] = (digitalRead(PIN_TERM_SENSE) == LOW);
  doc["batteryV"]   = serialized(String(vbat, 2));
  doc["batteryPct"] = voltageToPercent(vbat);
  doc["onBattery"]  = isOnBattery(vbat);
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
  markActivity();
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
  } else if (strcmp(type, "wifi") == 0) {
    bool en = doc["enabled"] | !netBridge.isWifiEnabled();
    netBridge.setWifiEnabled(en);
    beepChirp(en ? 2400 : 1600, 60);
    broadcastAll(buildStatusJson());
  } else if (strcmp(type, "beep") == 0) {
    playFindMeAlarm();
  } else if (strcmp(type, "sleep") == 0) {
    broadcastAll("{\"type\":\"sleeping\"}");
    delay(60);
    enterDeepSleep();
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
    btnLongTorchHandled = false;
    btnSleepHandled = false;
    markActivity();
  } else if (!raw && !btnSleepHandled && (now - btnDownMs >= 3000)) {
    // 3-second hold -> Deep Sleep power-off
    btnSleepHandled = true;
    enterDeepSleep();
  } else if (!raw && !btnLongTorchHandled && (now - btnDownMs >= 1100)) {
    // 1.1-second hold -> Flashlight toggle
    btnLongTorchHandled = true;
    setTorch(!torchEnabled);
    beepChirp(2200, 45);
    broadcastAll(buildStatusJson());
  } else if (!btnLastRaw && raw && !btnLongTorchHandled && !btnSleepHandled && (now - btnDownMs >= 40)) {
    // Detect double-click (< 400 ms) -> Toggle Wi-Fi Eco Mode (3x battery runtime)
    if (lastShortClickMs > 0 && (now - lastShortClickMs <= 400)) {
      lastShortClickMs = 0;
      bool nextWifi = !netBridge.isWifiEnabled();
      netBridge.setWifiEnabled(nextWifi);
      beepChirp(nextWifi ? 2500 : 1500, 60);
      broadcastAll(buildStatusJson());
    } else {
      lastShortClickMs = now;
      if (dmxEngine.getMode() == DmxMode::TX) {
        dmxEngine.setBlackout(!dmxEngine.isBlackout());
      } else {
        dmxEngine.setMode(DmxMode::TX);
      }
      broadcastAll(buildStatusJson());
    }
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
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_TERM_SENSE, INPUT_PULLUP);
  analogReadResolution(12);

  statusLed.begin();
  statusLed.setBrightness(36);
  updateStatusLed();

  uint64_t mac = ESP.getEfuseMac();
  char suffix[8];
  snprintf(suffix, sizeof(suffix), "%04X", static_cast<unsigned int>((mac >> 32) & 0xFFFF));
  String devName = String("OpenDMXcat-") + suffix;

  usbSerial.begin(handleControlCommand);
  dmxEngine.begin();
  bleService.begin(devName, handleControlCommand);
  netBridge.begin(devName, handleControlCommand);

  // Startup chime
  beepChirp(2000, 45);
  beepChirp(2800, 55);
  markActivity();

  // Pin deterministic DMX512/RDM driver to Core 1
  xTaskCreatePinnedToCore(dmxTaskRunner, "dmx_core1", 8192, nullptr, 5, nullptr, 1);
}

void loop() {
  usbSerial.loop();
  netBridge.loop();
  bleService.loop();
  pollHardwareButton();
  updateStatusLed();

  if (bleService.isConnected() || netBridge.getWsClientCount() > 0) {
    markActivity();
  }

  // Auto deep-sleep after 30 min idle when running on battery with no client connected
  uint32_t now = millis();
  if (isOnBattery(readBatteryVoltage()) &&
      !bleService.isConnected() &&
      netBridge.getWsClientCount() == 0 &&
      (now - lastActivityMs >= IDLE_SLEEP_MS)) {
    enterDeepSleep();
  }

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
