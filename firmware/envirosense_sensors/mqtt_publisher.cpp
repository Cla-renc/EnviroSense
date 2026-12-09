#include "mqtt_publisher.h"

#include <esp_idf_version.h>
#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
#include <esp_crt_bundle.h>
#endif
#include <string.h>
#include "certs.h"
#include "secrets.h"

MqttPublisher::MqttPublisher()
    : storage_(nullptr),
      client_(nullptr),
      publishState_(MqttPublishState::IDLE),
      inFlightMsgId_(-1),
      publishStartMs_(0),
      lastPublishAttemptMs_(0),
      pubackPending_(false),
      pubackMsgId_(-1),
      mux_(portMUX_INITIALIZER_UNLOCKED) {
  memset(&stats_, 0, sizeof(stats_));
  memset(inFlightSampleId_, 0, sizeof(inFlightSampleId_));
}

MqttPublisher::~MqttPublisher() {
  ensureStopped();
  if (client_ != nullptr) {
    esp_mqtt_client_destroy(client_);
    client_ = nullptr;
  }
}

bool MqttPublisher::begin(StorageBuffer* storage) {
  if (storage == nullptr) {
    return false;
  }
  storage_ = storage;

  esp_mqtt_client_config_t cfg = {};

#if ESP_IDF_VERSION >= ESP_IDF_VERSION_VAL(5, 0, 0)
  cfg.broker.address.uri = MQTT_BROKER_URI;
  cfg.broker.verification.crt_bundle_attach = esp_crt_bundle_attach;  // Full trusted Root CA bundle
  cfg.broker.verification.skip_cert_common_name_check = false;        // Enforce hostname verification
  cfg.credentials.client_id = MQTT_CLIENT_ID;
  if (strlen(MQTT_USERNAME) > 0) {
    cfg.credentials.username = MQTT_USERNAME;
  }
  if (strlen(MQTT_PASSWORD) > 0) {
    cfg.credentials.authentication.password = MQTT_PASSWORD;
  }
  cfg.session.keepalive = 30;
  cfg.network.reconnect_timeout_ms = RECONNECT_BACKOFF_MS;
  cfg.network.timeout_ms = PUBACK_TIMEOUT_MS;
#else
  cfg.uri = MQTT_BROKER_URI;
  cfg.cert_pem = MQTT_ROOT_CA_PEM;
  cfg.skip_cert_common_name_check = false;  // Enforce hostname verification
  cfg.client_id = MQTT_CLIENT_ID;
  if (strlen(MQTT_USERNAME) > 0) {
    cfg.username = MQTT_USERNAME;
  }
  if (strlen(MQTT_PASSWORD) > 0) {
    cfg.password = MQTT_PASSWORD;
  }
  cfg.keepalive = 30;
  cfg.reconnect_timeout_ms = RECONNECT_BACKOFF_MS;
  cfg.network_timeout_ms = PUBACK_TIMEOUT_MS;
#endif

  client_ = esp_mqtt_client_init(&cfg);
  if (client_ == nullptr) {
    Serial.println(F("[MQTT][ERROR] Failed to initialize esp_mqtt_client."));
    return false;
  }

  esp_mqtt_client_register_event(client_, static_cast<esp_mqtt_event_id_t>(ESP_EVENT_ANY_ID), mqttEventHandler, this);

  Serial.print(F("[MQTT] Configured TLS client -> "));
  Serial.print(MQTT_BROKER_URI);
  Serial.print(F(" | topic="));
  Serial.println(MQTT_TOPIC);
  return true;
}

void MqttPublisher::mqttEventHandler(void* handlerArgs, esp_event_base_t /*base*/, int32_t eventId, void* eventData) {
  auto* self = static_cast<MqttPublisher*>(handlerArgs);
  if (self != nullptr && eventData != nullptr) {
    self->handleMqttEvent(eventId, static_cast<esp_mqtt_event_handle_t>(eventData));
  }
}

void MqttPublisher::handleMqttEvent(int32_t eventId, esp_mqtt_event_handle_t event) {
  switch (eventId) {
    case MQTT_EVENT_CONNECTED:
      stats_.connected = true;
      Serial.println(F("[MQTT] TLS connection established (port 8883, cert & hostname verified)."));
      break;

    case MQTT_EVENT_DISCONNECTED:
      stats_.connected = false;
      Serial.println(F("[MQTT][WARN] Disconnected from broker. Reconnect backoff active."));
      break;

    case MQTT_EVENT_PUBLISHED:
      // Fired ONLY when broker sends PUBACK for QoS 1
      portENTER_CRITICAL(&mux_);
      pubackPending_ = true;
      pubackMsgId_ = event->msg_id;
      portEXIT_CRITICAL(&mux_);
      break;

    case MQTT_EVENT_ERROR:
      stats_.failedCount++;
      Serial.println(F("[MQTT][ERROR] Transport/TLS error encountered."));
      break;

    default:
      break;
  }
}

void MqttPublisher::ensureStarted() {
  if (client_ != nullptr && !stats_.started) {
    if (esp_mqtt_client_start(client_) == ESP_OK) {
      stats_.started = true;
      Serial.println(F("[MQTT] Client started (connecting over TLS)..."));
    }
  }
}

void MqttPublisher::ensureStopped() {
  if (client_ != nullptr && stats_.started) {
    esp_mqtt_client_stop(client_);
    stats_.started = false;
    stats_.connected = false;
    // Any in-flight unacknowledged message remains safely in LittleFS
    publishState_ = MqttPublishState::IDLE;
    inFlightMsgId_ = -1;
    inFlightSampleId_[0] = '\0';
  }
}

void MqttPublisher::processInFlightPuback() {
  if (publishState_ != MqttPublishState::AWAITING_PUBACK) {
    return;
  }

  bool acked = false;
  int ackedId = -1;

  portENTER_CRITICAL(&mux_);
  if (pubackPending_ && pubackMsgId_ == inFlightMsgId_) {
    acked = true;
    ackedId = pubackMsgId_;
    pubackPending_ = false;
    pubackMsgId_ = -1;
  }
  portEXIT_CRITICAL(&mux_);

  if (acked) {
    stats_.pubackCount++;
    if (storage_ != nullptr && storage_->acknowledgeRecord(DeliveryProtocol::MQTT, inFlightSampleId_)) {
      Serial.print(F("[MQTT] PUBACK (msg_id="));
      Serial.print(ackedId);
      Serial.print(F(") -> MQTT cursor advanced for "));
      Serial.print(inFlightSampleId_);
      Serial.print(F(" (mqttPending="));
      Serial.print(storage_->getPendingCount(DeliveryProtocol::MQTT));
      Serial.print(F(", httpsPending="));
      Serial.print(storage_->getPendingCount(DeliveryProtocol::HTTPS));
      Serial.println(F(")"));
    } else {
      Serial.print(F("[MQTT][WARN] PUBACK received but failed to acknowledge in LittleFS: "));
      Serial.println(inFlightSampleId_);
    }

    publishState_ = MqttPublishState::IDLE;
    inFlightMsgId_ = -1;
    inFlightSampleId_[0] = '\0';
    return;
  }

  // Handle PUBACK timeout without deleting the buffered record
  if (millis() - publishStartMs_ >= PUBACK_TIMEOUT_MS) {
    stats_.timeoutCount++;
    Serial.print(F("[MQTT][WARN] PUBACK timeout for "));
    Serial.print(inFlightSampleId_);
    Serial.println(F("; retaining record in LittleFS for retry."));

    publishState_ = MqttPublishState::IDLE;
    inFlightMsgId_ = -1;
    inFlightSampleId_[0] = '\0';
  }
}

void MqttPublisher::tryPublishNextBufferedRecord() {
  if (!stats_.connected || storage_ == nullptr || !storage_->isMounted()) {
    return;
  }
  if (publishState_ != MqttPublishState::IDLE) {
    return;
  }
  if (storage_->getPendingCount(DeliveryProtocol::MQTT) == 0) {
    return;
  }

  const unsigned long now = millis();
  if (now - lastPublishAttemptMs_ < PUBLISH_RATE_LIMIT_MS) {
    return;
  }
  lastPublishAttemptMs_ = now;

  EnvironmentalRecord rec;
  if (!storage_->peekNextRecord(DeliveryProtocol::MQTT, rec)) {
    return;
  }

  char payload[MAX_PAYLOAD_BYTES];
  if (!storage_->serializeForTransmission(rec, now, payload, sizeof(payload))) {
    Serial.println(F("[MQTT][ERROR] Failed to serialize buffered record for transmission."));
    return;
  }

  // Clear any stale puback flag before publishing
  portENTER_CRITICAL(&mux_);
  pubackPending_ = false;
  pubackMsgId_ = -1;
  portEXIT_CRITICAL(&mux_);

  const int msgId = esp_mqtt_client_publish(client_, MQTT_TOPIC, payload, 0, /*qos=*/1, /*retain=*/0);
  if (msgId >= 0) {
    stats_.publishedCount++;
    stats_.lastMsgId = msgId;
    inFlightMsgId_ = msgId;
    strncpy(inFlightSampleId_, rec.sampleId, sizeof(inFlightSampleId_) - 1);
    inFlightSampleId_[sizeof(inFlightSampleId_) - 1] = '\0';
    publishStartMs_ = now;
    publishState_ = MqttPublishState::AWAITING_PUBACK;

    Serial.print(F("[MQTT] Published QoS 1 (msg_id="));
    Serial.print(msgId);
    Serial.print(F(") sample_id="));
    Serial.println(inFlightSampleId_);
  } else {
    stats_.failedCount++;
    Serial.print(F("[MQTT][WARN] Publish failed for "));
    Serial.print(rec.sampleId);
    Serial.println(F("; record retained in LittleFS."));
  }
}

void MqttPublisher::loop(bool wifiConnected, bool sntpSynced) {
  if (!wifiConnected) {
    ensureStopped();
    return;
  }

  // TLS certificate expiration checks require valid UTC time from SNTP
  if (!sntpSynced) {
    return;
  }

  ensureStarted();
  processInFlightPuback();
  tryPublishNextBufferedRecord();
}

bool MqttPublisher::onBackendAckReceived(const char* sampleId) {
  if (storage_ == nullptr || sampleId == nullptr || sampleId[0] == '\0') {
    return false;
  }
  return storage_->acknowledgeRecord(sampleId);
}
