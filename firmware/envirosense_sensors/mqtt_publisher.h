#pragma once

#include <Arduino.h>
#include <esp_event.h>
#include <mqtt_client.h>
#include "storage_buffer.h"

/**
 * EnviroSense - Phase 4: MQTT over TLS (Port 8883) Publisher
 *
 * Uses ESP-IDF's built-in `esp_mqtt_client` with:
 *   - TLS + Root CA & hostname verification (never disabled)
 *   - QoS 1 publishing with explicit PUBACK tracking
 *   - Safe FIFO integration with LittleFS `StorageBuffer`
 *   - Rate-limited draining and publish timeout handling
 *
 * Note on delivery guarantees:
 *   MQTT QoS 1 PUBACK confirms broker-level receipt only, not Supabase
 *   persistence. `onBackendAckReceived()` provides the hook for future
 *   application-level end-to-end confirmation.
 */

enum class MqttPublishState {
  IDLE,
  AWAITING_PUBACK
};

struct MqttStats {
  bool started;
  bool connected;
  uint32_t publishedCount;
  uint32_t pubackCount;
  uint32_t failedCount;
  uint32_t timeoutCount;
  int lastMsgId;
};

class MqttPublisher {
 public:
  static constexpr unsigned long PUBLISH_RATE_LIMIT_MS = 1000;   // Min 1s between queued publishes
  static constexpr unsigned long PUBACK_TIMEOUT_MS = 10000;      // Wait up to 10s for broker PUBACK
  static constexpr unsigned long RECONNECT_BACKOFF_MS = 5000;    // 5s reconnect backoff
  static constexpr size_t MAX_PAYLOAD_BYTES = 384;

  MqttPublisher();
  ~MqttPublisher();

  /**
   * Initializes the MQTT client handle (does not connect until Wi-Fi + SNTP are ready).
   */
  bool begin(StorageBuffer* storage);

  /**
   * Non-blocking state machine tick.
   * - Starts/stops MQTT client based on Wi-Fi and SNTP readiness.
   * - Drains LittleFS FIFO one record at a time (QoS 1) and awaits PUBACK.
   */
  void loop(bool wifiConnected, bool sntpSynced);

  /**
   * Hook for future application-level backend ACK (e.g., subscribed ACK topic).
   */
  bool onBackendAckReceived(const char* sampleId);

  bool isConnected() const { return stats_.connected; }
  MqttStats getStats() const { return stats_; }

 private:
  StorageBuffer* storage_;
  esp_mqtt_client_handle_t client_;
  MqttStats stats_;
  MqttPublishState publishState_;

  int inFlightMsgId_;
  char inFlightSampleId_[64];
  unsigned long publishStartMs_;
  unsigned long lastPublishAttemptMs_;

  // Thread-safe handoff from esp_mqtt FreeRTOS event task to Arduino loop()
  volatile bool pubackPending_;
  volatile int pubackMsgId_;
  portMUX_TYPE mux_;

  static void mqttEventHandler(void* handlerArgs, esp_event_base_t base, int32_t eventId, void* eventData);
  void handleMqttEvent(int32_t eventId, esp_mqtt_event_handle_t event);

  void ensureStarted();
  void ensureStopped();
  void processInFlightPuback();
  void tryPublishNextBufferedRecord();
};
