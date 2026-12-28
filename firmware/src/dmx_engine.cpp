#include "dmx_engine.h"

#include <cstdio>
#include <cstring>

DmxEngine dmxEngine;

bool DmxEngine::begin() {
  mutex_ = xSemaphoreCreateMutex();
  busMutex_ = xSemaphoreCreateMutex();
  if (!mutex_ || !busMutex_) {
    return false;
  }

  memset(txBuf_, 0, sizeof(txBuf_));
  memset(rxBuf_, 0, sizeof(rxBuf_));

  dmx_config_t config = DMX_CONFIG_DEFAULT;
  dmx_personality_t personalities[] = {};
  if (!dmx_driver_install(port_, &config, personalities, 0)) {
    return false;
  }
  if (!dmx_set_pin(port_, PIN_DMX_TX, PIN_DMX_RX, PIN_DMX_RTS)) {
    return false;
  }

  rxFpsWindowMs_ = millis();
  return true;
}

void DmxEngine::setMode(DmxMode mode) {
  mode_ = mode;
  if (mode == DmxMode::RX) {
    xSemaphoreTake(mutex_, portMAX_DELAY);
    rxStats_.active = false;
    rxStats_.fps = 0.0f;
    rxFrameCounter_ = 0;
    rxFpsWindowMs_ = millis();
    xSemaphoreGive(mutex_);
  }
}

const char* DmxEngine::getModeName() const {
  switch (mode_) {
    case DmxMode::TX:  return "tx";
    case DmxMode::RX:  return "rx";
    case DmxMode::RDM: return "rdm";
    default:           return "tx";
  }
}

void DmxEngine::setBlackout(bool enabled) {
  blackout_ = enabled;
}

void DmxEngine::setChannel(uint16_t channel, uint8_t value) {
  if (channel < 1 || channel > DMX_UNIVERSE_SLOTS) return;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  txBuf_[channel] = value;
  xSemaphoreGive(mutex_);
}

void DmxEngine::setSlice(uint16_t startChannel, const uint8_t* values, uint16_t count) {
  if (!values || startChannel < 1 || startChannel > DMX_UNIVERSE_SLOTS || count == 0) return;
  uint16_t maxCount = DMX_UNIVERSE_SLOTS - startChannel + 1;
  uint16_t n = (count < maxCount) ? count : maxCount;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  memcpy(&txBuf_[startChannel], values, n);
  xSemaphoreGive(mutex_);
}

void DmxEngine::setUniverse(const uint8_t* data512, uint16_t len) {
  if (!data512 || len == 0) return;
  uint16_t n = (len > DMX_UNIVERSE_SLOTS) ? DMX_UNIVERSE_SLOTS : len;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  txBuf_[0] = 0x00;
  memcpy(&txBuf_[1], data512, n);
  xSemaphoreGive(mutex_);
}

void DmxEngine::clearUniverse(uint8_t fillValue) {
  xSemaphoreTake(mutex_, portMAX_DELAY);
  txBuf_[0] = 0x00;
  memset(&txBuf_[1], fillValue, DMX_UNIVERSE_SLOTS);
  xSemaphoreGive(mutex_);
}

bool DmxEngine::applyBinaryPacket(const uint8_t* payload, size_t len) {
  if (!payload || len < 1) return false;
  uint8_t opcode = payload[0];

  if (opcode == DMX_OP_SET_SLICE && len >= 5) {
    uint16_t startCh = static_cast<uint16_t>(payload[1]) | (static_cast<uint16_t>(payload[2]) << 8);
    uint16_t count   = static_cast<uint16_t>(payload[3]) | (static_cast<uint16_t>(payload[4]) << 8);
    if (len >= 5u + count) {
      setSlice(startCh, payload + 5, count);
      return true;
    }
    return false;
  }

  if (opcode == DMX_OP_SET_PAIRS && len >= 4) {
    xSemaphoreTake(mutex_, portMAX_DELAY);
    for (size_t i = 1; i + 2 < len; i += 3) {
      uint16_t ch = static_cast<uint16_t>(payload[i]) | (static_cast<uint16_t>(payload[i + 1]) << 8);
      uint8_t val = payload[i + 2];
      if (ch >= 1 && ch <= DMX_UNIVERSE_SLOTS) {
        txBuf_[ch] = val;
      }
    }
    xSemaphoreGive(mutex_);
    return true;
  }

  if (opcode == DMX_OP_BLACKOUT) {
    clearUniverse(0);
    return true;
  }

  if (opcode == DMX_OP_FULL_ON) {
    clearUniverse(255);
    return true;
  }

  return false;
}

void DmxEngine::copyTxUniverse(uint8_t* out512) {
  if (!out512) return;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  if (blackout_) {
    memset(out512, 0, DMX_UNIVERSE_SLOTS);
  } else {
    memcpy(out512, &txBuf_[1], DMX_UNIVERSE_SLOTS);
  }
  xSemaphoreGive(mutex_);
}

void DmxEngine::copyRxUniverse(uint8_t* out512) {
  if (!out512) return;
  xSemaphoreTake(mutex_, portMAX_DELAY);
  memcpy(out512, &rxBuf_[1], DMX_UNIVERSE_SLOTS);
  xSemaphoreGive(mutex_);
}

DmxRxStats DmxEngine::getRxStats() {
  xSemaphoreTake(mutex_, portMAX_DELAY);
  DmxRxStats copy = rxStats_;
  if (copy.active && (millis() - copy.lastRxMs > 1200)) {
    copy.active = false;
    copy.fps = 0.0f;
  }
  xSemaphoreGive(mutex_);
  return copy;
}

void DmxEngine::requestRdmDiscovery() {
  rdmDiscoveryPending_ = true;
}

bool DmxEngine::consumeRdmResultsReady() {
  if (rdmResultsReady_) {
    rdmResultsReady_ = false;
    return true;
  }
  return false;
}

std::vector<RdmDeviceRecord> DmxEngine::getRdmDevices() {
  xSemaphoreTake(mutex_, portMAX_DELAY);
  auto copy = rdmDevices_;
  xSemaphoreGive(mutex_);
  return copy;
}

void DmxEngine::serializeRdmDevicesJson(JsonDocument& doc) {
  doc["type"] = "rdmDevices";
  JsonArray arr = doc["devices"].to<JsonArray>();
  auto list = getRdmDevices();
  for (const auto& dev : list) {
    JsonObject obj = arr.add<JsonObject>();
    obj["uid"] = uidToString(dev.uid);
    obj["manufacturer"] = dev.manufacturer[0] ? dev.manufacturer : "Unknown";
    obj["model"] = dev.model[0] ? dev.model : "RDM Responder";
    obj["label"] = dev.label[0] ? dev.label : dev.model;
    obj["address"] = dev.address;
    obj["footprint"] = dev.footprint;
    obj["personality"] = dev.personality;
    obj["personalityCount"] = dev.personalityCnt;
    obj["modelId"] = dev.modelId;
    obj["sensorCount"] = dev.sensorCount;
    obj["software"] = dev.software[0] ? dev.software : "n/a";
    obj["identify"] = dev.identify;
  }
}

void DmxEngine::serviceLoop() {
  if (rdmDiscoveryPending_) {
    rdmDiscoveryPending_ = false;
    executeRdmDiscovery();
    return;
  }

  switch (mode_) {
    case DmxMode::TX:
      runTxCycle();
      break;
    case DmxMode::RX:
      runRxCycle();
      break;
    case DmxMode::RDM:
      // Interleave idle DMX refresh while waiting for explicit RDM commands
      runTxCycle();
      break;
  }
}

void DmxEngine::runTxCycle() {
  uint8_t frame[DMX_PACKET_SIZE];
  frame[0] = 0x00;

  xSemaphoreTake(mutex_, portMAX_DELAY);
  if (blackout_) {
    memset(&frame[1], 0, DMX_UNIVERSE_SLOTS);
  } else {
    memcpy(&frame[1], &txBuf_[1], DMX_UNIVERSE_SLOTS);
  }
  xSemaphoreGive(mutex_);

  if (xSemaphoreTake(busMutex_, pdMS_TO_TICKS(50)) == pdTRUE) {
    dmx_write(port_, frame, DMX_PACKET_SIZE);
    dmx_send(port_);
    dmx_wait_sent(port_, DMX_TIMEOUT_TICK);
    xSemaphoreGive(busMutex_);
  }

  // Pace to ~40 Hz (25 ms frame interval)
  vTaskDelay(pdMS_TO_TICKS(1000 / DMX_DEFAULT_FPS));
}

void DmxEngine::runRxCycle() {
  dmx_packet_t packet;
  if (xSemaphoreTake(busMutex_, pdMS_TO_TICKS(50)) != pdTRUE) {
    vTaskDelay(pdMS_TO_TICKS(5));
    return;
  }

  int received = dmx_receive(port_, &packet, pdMS_TO_TICKS(100));
  if (received > 0) {
    uint8_t temp[DMX_PACKET_SIZE] = {0};
    if (!packet.err) {
      dmx_read(port_, temp, received);
    }
    xSemaphoreGive(busMutex_);

    uint32_t now = millis();
    xSemaphoreTake(mutex_, portMAX_DELAY);
    if (packet.err) {
      rxStats_.errors++;
    } else if (!packet.is_rdm) {
      memcpy(rxBuf_, temp, received);
      rxStats_.active = true;
      rxStats_.slots = (packet.size > 1) ? static_cast<uint16_t>(packet.size - 1) : 0;
      rxStats_.startCode = packet.sc;
      rxStats_.lastRxMs = now;
      rxFrameCounter_++;

      uint32_t elapsed = now - rxFpsWindowMs_;
      if (elapsed >= 500) {
        rxStats_.fps = (rxFrameCounter_ * 1000.0f) / static_cast<float>(elapsed);
        rxFrameCounter_ = 0;
        rxFpsWindowMs_ = now;
      }
    }
    xSemaphoreGive(mutex_);
  } else {
    xSemaphoreGive(busMutex_);
    xSemaphoreTake(mutex_, portMAX_DELAY);
    if (millis() - rxStats_.lastRxMs > 1200) {
      rxStats_.active = false;
      rxStats_.fps = 0.0f;
    }
    xSemaphoreGive(mutex_);
  }
}

void DmxEngine::executeRdmDiscovery() {
  if (xSemaphoreTake(busMutex_, pdMS_TO_TICKS(500)) != pdTRUE) {
    return;
  }

  rdm_uid_t uids[RDM_MAX_DEVICES];
  int found = rdm_discover_devices_simple(port_, uids, RDM_MAX_DEVICES);

  std::vector<RdmDeviceRecord> discovered;
  discovered.reserve(found > 0 ? found : 0);

  for (int i = 0; i < found; ++i) {
    RdmDeviceRecord rec;
    rec.uid = uids[i];
    queryDeviceDetails(uids[i], rec);
    discovered.push_back(rec);
  }

  xSemaphoreGive(busMutex_);

  xSemaphoreTake(mutex_, portMAX_DELAY);
  rdmDevices_ = std::move(discovered);
  xSemaphoreGive(mutex_);

  rdmResultsReady_ = true;
}

void DmxEngine::queryDeviceDetails(const rdm_uid_t& uid, RdmDeviceRecord& rec) {
  rdm_ack_t ack;
  const rdm_sub_device_t sub = RDM_SUB_DEVICE_ROOT;

  rdm_device_info_t info;
  if (rdm_send_get_device_info(port_, &uid, sub, &info, &ack)) {
    rec.address        = info.dmx_start_address;
    rec.footprint      = info.footprint;
    rec.personality    = info.current_personality;
    rec.personalityCnt = info.personality_count;
    rec.modelId        = info.model_id;
    rec.category       = info.product_category;
    rec.sensorCount    = info.sensor_count;
  }

  rdm_send_get_software_version_label(port_, &uid, sub, rec.software, sizeof(rec.software), &ack);

  bool idState = false;
  if (rdm_send_get_identify_device(port_, &uid, sub, &idState, &ack)) {
    rec.identify = idState;
  }

  // Generic RDM GET for Manufacturer Label (PID 0x0081)
  rdm_request_t reqMan = {
      .dest_uid = &uid,
      .sub_device = sub,
      .cc = RDM_CC_GET_COMMAND,
      .pid = RDM_PID_MANUFACTURER_LABEL,
      .format = nullptr,
      .pd = nullptr,
      .pdl = 0,
  };
  rdm_send_request(port_, &reqMan, "a$", rec.manufacturer, sizeof(rec.manufacturer) - 1, &ack);

  // Generic RDM GET for Device Model Description (PID 0x0080)
  rdm_request_t reqMod = {
      .dest_uid = &uid,
      .sub_device = sub,
      .cc = RDM_CC_GET_COMMAND,
      .pid = RDM_PID_DEVICE_MODEL_DESCRIPTION,
      .format = nullptr,
      .pd = nullptr,
      .pdl = 0,
  };
  rdm_send_request(port_, &reqMod, "a$", rec.model, sizeof(rec.model) - 1, &ack);

  // Generic RDM GET for Device Label (PID 0x0082)
  rdm_request_t reqLbl = {
      .dest_uid = &uid,
      .sub_device = sub,
      .cc = RDM_CC_GET_COMMAND,
      .pid = RDM_PID_DEVICE_LABEL,
      .format = nullptr,
      .pd = nullptr,
      .pdl = 0,
  };
  rdm_send_request(port_, &reqLbl, "a$", rec.label, sizeof(rec.label) - 1, &ack);
}

bool DmxEngine::rdmSetIdentify(const char* uidStr, bool state) {
  rdm_uid_t uid;
  if (!parseUidString(uidStr, uid)) return false;
  if (xSemaphoreTake(busMutex_, pdMS_TO_TICKS(500)) != pdTRUE) return false;

  rdm_ack_t ack;
  bool ok = rdm_send_set_identify_device(port_, &uid, RDM_SUB_DEVICE_ROOT, state, &ack);
  xSemaphoreGive(busMutex_);

  if (ok) {
    xSemaphoreTake(mutex_, portMAX_DELAY);
    for (auto& d : rdmDevices_) {
      if (d.uid.man_id == uid.man_id && d.uid.dev_id == uid.dev_id) {
        d.identify = state;
      }
    }
    xSemaphoreGive(mutex_);
  }
  return ok;
}

bool DmxEngine::rdmSetStartAddress(const char* uidStr, uint16_t address) {
  if (address < 1 || address > DMX_UNIVERSE_SLOTS) return false;
  rdm_uid_t uid;
  if (!parseUidString(uidStr, uid)) return false;
  if (xSemaphoreTake(busMutex_, pdMS_TO_TICKS(500)) != pdTRUE) return false;

  rdm_ack_t ack;
  bool ok = rdm_send_set_dmx_start_address(port_, &uid, RDM_SUB_DEVICE_ROOT, address, &ack);
  xSemaphoreGive(busMutex_);

  if (ok) {
    xSemaphoreTake(mutex_, portMAX_DELAY);
    for (auto& d : rdmDevices_) {
      if (d.uid.man_id == uid.man_id && d.uid.dev_id == uid.dev_id) {
        d.address = address;
      }
    }
    xSemaphoreGive(mutex_);
  }
  return ok;
}

bool DmxEngine::rdmSetPersonality(const char* uidStr, uint8_t personality) {
  if (personality < 1) return false;
  rdm_uid_t uid;
  if (!parseUidString(uidStr, uid)) return false;
  if (xSemaphoreTake(busMutex_, pdMS_TO_TICKS(500)) != pdTRUE) return false;

  rdm_ack_t ack;
  rdm_request_t req = {
      .dest_uid = &uid,
      .sub_device = RDM_SUB_DEVICE_ROOT,
      .cc = RDM_CC_SET_COMMAND,
      .pid = RDM_PID_DMX_PERSONALITY,
      .format = "b$",
      .pd = &personality,
      .pdl = sizeof(personality),
  };
  size_t res = rdm_send_request(port_, &req, nullptr, nullptr, 0, &ack);
  bool ok = (res > 0 && ack.type == RDM_RESPONSE_TYPE_ACK);
  xSemaphoreGive(busMutex_);

  if (ok) {
    xSemaphoreTake(mutex_, portMAX_DELAY);
    for (auto& d : rdmDevices_) {
      if (d.uid.man_id == uid.man_id && d.uid.dev_id == uid.dev_id) {
        d.personality = personality;
      }
    }
    xSemaphoreGive(mutex_);
  }
  return ok;
}

String DmxEngine::uidToString(const rdm_uid_t& uid) {
  char buf[16];
  snprintf(buf, sizeof(buf), "%04X:%08lX", uid.man_id, static_cast<unsigned long>(uid.dev_id));
  return String(buf);
}

bool DmxEngine::parseUidString(const char* uidStr, rdm_uid_t& outUid) {
  if (!uidStr) return false;
  unsigned int man = 0;
  unsigned long dev = 0;
  if (sscanf(uidStr, "%4x:%8lx", &man, &dev) == 2) {
    outUid.man_id = static_cast<uint16_t>(man);
    outUid.dev_id = static_cast<uint32_t>(dev);
    return true;
  }
  return false;
}
