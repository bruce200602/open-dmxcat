#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <AsyncTCP.h>
#include <ESPAsyncWebServer.h>
#include <LittleFS.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <functional>

#include "config.h"

enum class NetDmxProtocol : uint8_t {
  OFF = 0,
  ARTNET = 1,
  SACN = 2
};

class NetBridge {
 public:
  using JsonCmdCallback = std::function<void(const JsonDocument& doc)>;

  void begin(const String& apSsid, JsonCmdCallback onCmd);
  void loop();

  void setWifiEnabled(bool enabled);
  bool isWifiEnabled() const { return wifiEnabled_; }

  void setProtocol(NetDmxProtocol proto, uint16_t universe, const String& targetIp = "");
  NetDmxProtocol getProtocol() const { return protocol_; }
  const char* getProtocolName() const;
  uint16_t getUniverse() const { return universe_; }
  String getIpAddress() const;
  uint32_t getWsClientCount() const { return wifiEnabled_ ? ws_.count() : 0; }

  void broadcastJson(const String& json);

 private:
  void handleWsEvent(AsyncWebSocket* server, AsyncWebSocketClient* client,
                     AwsEventType type, void* arg, uint8_t* data, size_t len);
  void pollArtNet();
  void sendArtNetDmx(const uint8_t* dmx512);
  void sendArtNetPollReply(const IPAddress& remoteIp, uint16_t remotePort);

  void pollSacn();
  void sendSacnDmx(const uint8_t* dmx512);

  AsyncWebServer server_{HTTP_SERVER_PORT};
  AsyncWebSocket ws_{"/ws"};
  WiFiUDP artnetUdp_;
  WiFiUDP sacnUdp_;

  JsonCmdCallback cmdCallback_;
  NetDmxProtocol protocol_ = NetDmxProtocol::ARTNET;
  uint16_t universe_ = 0;  // Art-Net 0-based (0..32767), sACN 1-based (1..63999)
  IPAddress targetIp_{255, 255, 255, 255};
  uint8_t sequence_ = 0;
  uint32_t lastNetTxMs_ = 0;
  bool wifiEnabled_ = true;
  String deviceName_;
};

extern NetBridge netBridge;
