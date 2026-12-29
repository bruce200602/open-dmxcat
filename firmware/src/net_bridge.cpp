#include "net_bridge.h"

#include <cstring>

#include "dmx_engine.h"

NetBridge netBridge;

namespace {
constexpr uint8_t ARTNET_ID[8] = {'A', 'r', 't', '-', 'N', 'e', 't', 0x00};
constexpr uint16_t OP_POLL       = 0x2000;
constexpr uint16_t OP_POLL_REPLY = 0x2100;
constexpr uint16_t OP_DMX        = 0x5000;

constexpr uint8_t ACN_PACKET_ID[12] = {
    0x41, 0x53, 0x43, 0x2d, 0x45, 0x31, 0x2e, 0x31, 0x37, 0x00, 0x00, 0x00};
constexpr uint8_t SACN_CID[16] = {
    0x4f, 0x50, 0x45, 0x4e, 0x44, 0x4d, 0x58, 0x43,
    0x41, 0x54, 0x00, 0x01, 0x20, 0x26, 0x00, 0x01};
}  // namespace

void NetBridge::begin(const String& apSsid, JsonCmdCallback onCmd) {
  deviceName_ = apSsid;
  cmdCallback_ = std::move(onCmd);

  if (LittleFS.begin(true)) {
    server_.serveStatic("/", LittleFS, "/").setDefaultFile("index.html");
  }

  ws_.onEvent([this](AsyncWebSocket* s, AsyncWebSocketClient* c,
                     AwsEventType t, void* a, uint8_t* d, size_t l) {
    handleWsEvent(s, c, t, a, d, l);
  });
  server_.addHandler(&ws_);
  server_.begin();

  setWifiEnabled(true);
}

void NetBridge::setWifiEnabled(bool enabled) {
  wifiEnabled_ = enabled;
  if (enabled) {
    WiFi.mode(WIFI_AP);
    WiFi.softAP(deviceName_.c_str(), WIFI_AP_PASS);
    artnetUdp_.begin(ARTNET_UDP_PORT);
    sacnUdp_.begin(SACN_UDP_PORT);
  } else {
    ws_.closeAll();
    artnetUdp_.stop();
    sacnUdp_.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_OFF);
  }
}

void NetBridge::setProtocol(NetDmxProtocol proto, uint16_t universe, const String& targetIp) {
  protocol_ = proto;
  universe_ = universe;
  if (targetIp.length() > 0) {
    IPAddress parsed;
    if (parsed.fromString(targetIp)) {
      targetIp_ = parsed;
    }
  }
}

const char* NetBridge::getProtocolName() const {
  switch (protocol_) {
    case NetDmxProtocol::ARTNET: return "artnet";
    case NetDmxProtocol::SACN:   return "sacn";
    default:                     return "off";
  }
}

String NetBridge::getIpAddress() const {
  if (!wifiEnabled_) {
    return "BLE-ECO";
  }
  if (WiFi.status() == WL_CONNECTED) {
    return WiFi.localIP().toString();
  }
  return WiFi.softAPIP().toString();
}

void NetBridge::broadcastJson(const String& json) {
  if (wifiEnabled_ && ws_.count() > 0) {
    ws_.textAll(json);
  }
}

void NetBridge::handleWsEvent(AsyncWebSocket* /*server*/, AsyncWebSocketClient* /*client*/,
                              AwsEventType type, void* arg, uint8_t* data, size_t len) {
  if (type != WS_EVT_DATA) return;
  auto* info = reinterpret_cast<AwsFrameInfo*>(arg);
  if (!info->final || info->index != 0 || info->len != len) return;

  if (info->opcode == WS_BINARY) {
    dmxEngine.applyBinaryPacket(data, len);
  } else if (info->opcode == WS_TEXT && cmdCallback_) {
    JsonDocument doc;
    if (!deserializeJson(doc, data, len)) {
      cmdCallback_(doc);
    }
  }
}

void NetBridge::loop() {
  if (!wifiEnabled_) return;
  ws_.cleanupClients();

  if (protocol_ == NetDmxProtocol::ARTNET) {
    pollArtNet();
  } else if (protocol_ == NetDmxProtocol::SACN) {
    pollSacn();
  }

  // Mirror local TX universe out over Art-Net / sACN at ~30 Hz when connected to Wi-Fi
  uint32_t now = millis();
  if (protocol_ != NetDmxProtocol::OFF &&
      dmxEngine.getMode() == DmxMode::TX &&
      (now - lastNetTxMs_ >= 33)) {
    lastNetTxMs_ = now;
    uint8_t dmx512[DMX_UNIVERSE_SLOTS];
    dmxEngine.copyTxUniverse(dmx512);
    if (protocol_ == NetDmxProtocol::ARTNET) {
      sendArtNetDmx(dmx512);
    } else if (protocol_ == NetDmxProtocol::SACN) {
      sendSacnDmx(dmx512);
    }
  }
}

void NetBridge::pollArtNet() {
  int pktSize = artnetUdp_.parsePacket();
  if (pktSize < 10) return;

  uint8_t buf[530];
  int len = artnetUdp_.read(buf, sizeof(buf));
  if (len < 10 || memcmp(buf, ARTNET_ID, 8) != 0) return;

  uint16_t opcode = static_cast<uint16_t>(buf[8]) | (static_cast<uint16_t>(buf[9]) << 8);
  if (opcode == OP_POLL) {
    sendArtNetPollReply(artnetUdp_.remoteIP(), artnetUdp_.remotePort());
  } else if (opcode == OP_DMX && len >= 18) {
    uint16_t rxUni = static_cast<uint16_t>(buf[14]) | (static_cast<uint16_t>(buf[15]) << 8);
    uint16_t dmxLen = (static_cast<uint16_t>(buf[16]) << 8) | buf[17];
    if (rxUni == universe_ && dmxLen > 0 && dmxLen <= DMX_UNIVERSE_SLOTS && len >= 18 + dmxLen) {
      dmxEngine.setUniverse(buf + 18, dmxLen);
    }
  }
}

void NetBridge::sendArtNetDmx(const uint8_t* dmx512) {
  uint8_t pkt[18 + DMX_UNIVERSE_SLOTS];
  memcpy(pkt, ARTNET_ID, 8);
  pkt[8]  = OP_DMX & 0xFF;
  pkt[9]  = (OP_DMX >> 8) & 0xFF;
  pkt[10] = 0x00;  // ProtVerHi
  pkt[11] = 14;    // ProtVerLo
  pkt[12] = ++sequence_;
  pkt[13] = 0x00;  // Physical port
  pkt[14] = universe_ & 0xFF;
  pkt[15] = (universe_ >> 8) & 0x7F;
  pkt[16] = (DMX_UNIVERSE_SLOTS >> 8) & 0xFF;
  pkt[17] = DMX_UNIVERSE_SLOTS & 0xFF;
  memcpy(pkt + 18, dmx512, DMX_UNIVERSE_SLOTS);

  artnetUdp_.beginPacket(targetIp_, ARTNET_UDP_PORT);
  artnetUdp_.write(pkt, sizeof(pkt));
  artnetUdp_.endPacket();
}

void NetBridge::sendArtNetPollReply(const IPAddress& remoteIp, uint16_t remotePort) {
  uint8_t reply[239] = {0};
  memcpy(reply, ARTNET_ID, 8);
  reply[8] = OP_POLL_REPLY & 0xFF;
  reply[9] = (OP_POLL_REPLY >> 8) & 0xFF;
  IPAddress ip = (WiFi.status() == WL_CONNECTED) ? WiFi.localIP() : WiFi.softAPIP();
  reply[10] = ip[0];
  reply[11] = ip[1];
  reply[12] = ip[2];
  reply[13] = ip[3];
  reply[14] = ARTNET_UDP_PORT & 0xFF;
  reply[15] = (ARTNET_UDP_PORT >> 8) & 0xFF;
  reply[16] = 1;  // Version Hi
  reply[17] = 0;  // Version Lo
  reply[18] = (universe_ >> 8) & 0x7F;
  reply[19] = (universe_ >> 4) & 0x0F;
  reply[23] = 0xD0;  // Status1: RDM capable + indicators normal
  snprintf(reinterpret_cast<char*>(reply + 26), 18, "%s", deviceName_.c_str());
  snprintf(reinterpret_cast<char*>(reply + 44), 64, "OpenDMXcat ESP32-S3 Isolated DMX/RDM Node");
  reply[173] = 1;     // NumPortsLo = 1
  reply[174] = 0xC0;  // PortTypes[0]: DMX512 Input + Output
  reply[190] = universe_ & 0x0F;

  artnetUdp_.beginPacket(remoteIp, remotePort);
  artnetUdp_.write(reply, sizeof(reply));
  artnetUdp_.endPacket();
}

void NetBridge::pollSacn() {
  int pktSize = sacnUdp_.parsePacket();
  if (pktSize < 126) return;

  uint8_t buf[638];
  int len = sacnUdp_.read(buf, sizeof(buf));
  if (len < 126 || memcmp(buf + 4, ACN_PACKET_ID, 12) != 0) return;

  uint16_t rxUni = (static_cast<uint16_t>(buf[113]) << 8) | buf[114];
  uint16_t targetSacnUni = (universe_ == 0) ? 1 : universe_;
  if (rxUni != targetSacnUni) return;

  uint16_t propCount = (static_cast<uint16_t>(buf[123]) << 8) | buf[124];
  if (propCount <= 1 || buf[125] != 0x00) return;  // Start code must be 0x00

  uint16_t slots = propCount - 1;
  if (slots > DMX_UNIVERSE_SLOTS) slots = DMX_UNIVERSE_SLOTS;
  if (len >= 126 + slots) {
    dmxEngine.setUniverse(buf + 126, slots);
  }
}

void NetBridge::sendSacnDmx(const uint8_t* dmx512) {
  uint8_t pkt[638] = {0};
  uint16_t sacnUni = (universe_ == 0) ? 1 : universe_;

  // Root Layer (bytes 0..37)
  pkt[0] = 0x00; pkt[1] = 0x10;  // Preamble Size = 16
  pkt[2] = 0x00; pkt[3] = 0x00;  // Post-amble Size = 0
  memcpy(pkt + 4, ACN_PACKET_ID, 12);
  pkt[16] = 0x72; pkt[17] = 0x6E;  // Flags (0x7) + Length (622 = 0x26E)
  pkt[18] = 0x00; pkt[19] = 0x00; pkt[20] = 0x00; pkt[21] = 0x04;  // VECTOR_ROOT_E131_DATA
  memcpy(pkt + 22, SACN_CID, 16);

  // Framing Layer (bytes 38..114)
  pkt[38] = 0x72; pkt[39] = 0x58;  // Flags (0x7) + Length (600 = 0x258)
  pkt[40] = 0x00; pkt[41] = 0x00; pkt[42] = 0x00; pkt[43] = 0x02;  // VECTOR_E131_DATA_PACKET
  snprintf(reinterpret_cast<char*>(pkt + 44), 64, "%s", deviceName_.c_str());
  pkt[108] = 100;           // Priority
  pkt[111] = ++sequence_;   // Sequence number
  pkt[112] = 0x00;          // Options
  pkt[113] = (sacnUni >> 8) & 0xFF;
  pkt[114] = sacnUni & 0xFF;

  // DMP Layer (bytes 115..637)
  pkt[115] = 0x72; pkt[116] = 0x0B;  // Flags (0x7) + Length (523 = 0x20B)
  pkt[117] = 0x02;                   // VECTOR_DMP_SET_PROPERTY
  pkt[118] = 0xA1;                   // Address Type & Data Type
  pkt[121] = 0x00; pkt[122] = 0x01;  // Address Increment = 1
  pkt[123] = 0x02; pkt[124] = 0x01;  // Property Value Count = 513 (start code + 512)
  pkt[125] = 0x00;                   // DMX Start Code
  memcpy(pkt + 126, dmx512, DMX_UNIVERSE_SLOTS);

  // sACN multicast address: 239.255.<hi>.<lo>
  IPAddress dest(239, 255, (sacnUni >> 8) & 0xFF, sacnUni & 0xFF);
  sacnUdp_.beginPacket(dest, SACN_UDP_PORT);
  sacnUdp_.write(pkt, sizeof(pkt));
  sacnUdp_.endPacket();
}
