#include "ble_service.h"

#include "dmx_engine.h"

BleServiceManager bleService;

class ServerCallbacks : public NimBLEServerCallbacks {
 public:
  explicit ServerCallbacks(BleServiceManager* mgr) : mgr_(mgr) {}
  void onConnect(NimBLEServer* pServer) override {
    mgr_->connected_ = true;
    pServer->updateConnParams(pServer->getPeerInfo(0).getConnHandle(), 12, 24, 0, 200);
  }
  void onDisconnect(NimBLEServer* pServer) override {
    mgr_->connected_ = (pServer->getConnectedCount() > 0);
    NimBLEDevice::startAdvertising();
  }

 private:
  BleServiceManager* mgr_;
};

class DmxTxCallbacks : public NimBLECharacteristicCallbacks {
 public:
  void onWrite(NimBLECharacteristic* pChar) override {
    std::string val = pChar->getValue();
    if (!val.empty()) {
      dmxEngine.applyBinaryPacket(reinterpret_cast<const uint8_t*>(val.data()), val.size());
    }
  }
};

class JsonWriteCallbacks : public NimBLECharacteristicCallbacks {
 public:
  explicit JsonWriteCallbacks(BleServiceManager* mgr) : mgr_(mgr) {}
  void onWrite(NimBLECharacteristic* pChar) override {
    std::string val = pChar->getValue();
    if (val.empty() || !mgr_->cmdCallback_) return;
    JsonDocument doc;
    DeserializationError err = deserializeJson(doc, val.data(), val.size());
    if (!err) {
      mgr_->cmdCallback_(doc);
    }
  }

 private:
  BleServiceManager* mgr_;
};

void BleServiceManager::begin(const String& deviceName, JsonCmdCallback onCmd) {
  cmdCallback_ = std::move(onCmd);

  NimBLEDevice::init(deviceName.c_str());
  NimBLEDevice::setMTU(247);
  NimBLEDevice::setPower(ESP_PWR_LVL_P9);

  server_ = NimBLEDevice::createServer();
  server_->setCallbacks(new ServerCallbacks(this));

  NimBLEService* svc = server_->createService(BLE_SVC_UUID);

  chDmxTx_ = svc->createCharacteristic(
      BLE_CHAR_DMX_TX_UUID,
      NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  chDmxTx_->setCallbacks(new DmxTxCallbacks());

  chRxTel_ = svc->createCharacteristic(
      BLE_CHAR_RX_TEL_UUID,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);

  chRdmCmd_ = svc->createCharacteristic(
      BLE_CHAR_RDM_CMD_UUID,
      NIMBLE_PROPERTY::WRITE);
  chRdmCmd_->setCallbacks(new JsonWriteCallbacks(this));

  chRdmRsp_ = svc->createCharacteristic(
      BLE_CHAR_RDM_RSP_UUID,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::NOTIFY);

  chCtrl_ = svc->createCharacteristic(
      BLE_CHAR_CTRL_UUID,
      NIMBLE_PROPERTY::READ | NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::NOTIFY);
  chCtrl_->setCallbacks(new JsonWriteCallbacks(this));

  svc->start();

  NimBLEAdvertising* adv = NimBLEDevice::getAdvertising();
  adv->addServiceUUID(BLE_SVC_UUID);
  adv->setScanResponse(true);
  adv->start();
}

void BleServiceManager::loop() {
  // NimBLE runs asynchronously on its own controller task
}

void BleServiceManager::notifyStatus(const String& json) {
  if (!chCtrl_) return;
  chCtrl_->setValue(reinterpret_cast<const uint8_t*>(json.c_str()), json.length());
  if (connected_) {
    chCtrl_->notify();
  }
}

void BleServiceManager::notifyRdmResponse(const String& json) {
  if (!chRdmRsp_) return;
  // Chunk notifications safely to stay below negotiated BLE MTU
  constexpr size_t CHUNK = 180;
  size_t total = json.length();
  if (total <= CHUNK) {
    chRdmRsp_->setValue(reinterpret_cast<const uint8_t*>(json.c_str()), total);
    if (connected_) chRdmRsp_->notify();
    return;
  }
  for (size_t offset = 0; offset < total; offset += CHUNK) {
    size_t len = (offset + CHUNK <= total) ? CHUNK : (total - offset);
    chRdmRsp_->setValue(reinterpret_cast<const uint8_t*>(json.c_str() + offset), len);
    if (connected_) {
      chRdmRsp_->notify();
      delay(15);
    }
  }
}

void BleServiceManager::notifyRxTelemetry(const uint8_t* payload, size_t len) {
  if (!chRxTel_ || !connected_ || !payload || len == 0) return;
  chRxTel_->setValue(payload, len);
  chRxTel_->notify();
}
