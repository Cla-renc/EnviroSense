#pragma once

#include <Arduino.h>
#include "storage_buffer.h"

/**
 * EnviroSense - Phase 5: HTTPS Client (TLS Port 443)
 *
 * Transmits buffered environmental readings to `POST /api/readings` over TLS
 * using `WiFiClientSecure` + `HTTPClient` with Root CA & hostname verification.
 *
 * Coordinates with `MqttPublisher` via `StorageBuffer`'s per-protocol
 * `DeliveryProtocol::HTTPS` cursor so buffered records are only removed once
 * BOTH MQTT and HTTPS delivery conditions are satisfied.
 */

struct HttpsStats {
  bool configured;
  uint32_t sentCount;
  uint32_t created201Count;
  uint32_t duplicate409Count;
  uint32_t clientError4xxCount;
  uint32_t serverError5xxCount;
  uint32_t networkErrorCount;
  int lastHttpCode;
};

class HttpsClient {
 public:
  static constexpr unsigned long DRAIN_INTERVAL_MS = 1000;
  static constexpr unsigned long INITIAL_BACKOFF_MS = 5000;
  static constexpr unsigned long MAX_BACKOFF_MS = 60000;
  static constexpr uint16_t CONNECT_TIMEOUT_MS = 5000;
  static constexpr uint16_t REQUEST_TIMEOUT_MS = 5000;
  static constexpr size_t MAX_PAYLOAD_BYTES = 384;

  HttpsClient();

  bool begin(StorageBuffer* storage);
  void loop(bool wifiConnected, bool sntpSynced);

  HttpsStats getStats() const { return stats_; }

 private:
  StorageBuffer* storage_;
  HttpsStats stats_;
  unsigned long lastAttemptMs_;
  unsigned long currentBackoffMs_;
  bool warnedUnconfigured_;

  bool isEndpointValid() const;
  void applyBackoff();
  void resetBackoff();
  static bool verifyDuplicate409Body(const String& body, const char* expectedSampleId);
};
