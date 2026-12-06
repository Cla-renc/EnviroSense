#include "https_client.h"

#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <string.h>
#include "certs.h"
#include "secrets.h"

HttpsClient::HttpsClient()
    : storage_(nullptr),
      lastAttemptMs_(0),
      currentBackoffMs_(0),
      warnedUnconfigured_(false) {
  memset(&stats_, 0, sizeof(stats_));
}

bool HttpsClient::isEndpointValid() const {
  if (strlen(HTTPS_API_URL) < 12) {
    return false;
  }
  if (strncmp(HTTPS_API_URL, "https://", 8) != 0) {
    return false;
  }
  if (strstr(HTTPS_API_URL, "YOUR_BACKEND_DOMAIN") != nullptr) {
    return false;
  }
  if (strstr(HTTPS_API_URL, "localhost") != nullptr || strstr(HTTPS_API_URL, "127.0.0.1") != nullptr) {
    return false;
  }
  return true;
}

bool HttpsClient::begin(StorageBuffer* storage) {
  if (storage == nullptr) {
    return false;
  }
  storage_ = storage;
  stats_.configured = isEndpointValid();

  if (stats_.configured) {
    Serial.print(F("[HTTPS] Configured TLS endpoint -> "));
    Serial.println(HTTPS_API_URL);
  } else {
    Serial.println(F("[HTTPS][WARN] HTTPS_API_URL is not configured with a public https:// endpoint in secrets.h."));
  }
  return true;
}

void HttpsClient::applyBackoff() {
  if (currentBackoffMs_ == 0) {
    currentBackoffMs_ = INITIAL_BACKOFF_MS;
  } else {
    currentBackoffMs_ = (currentBackoffMs_ * 2 > MAX_BACKOFF_MS) ? MAX_BACKOFF_MS : (currentBackoffMs_ * 2);
  }
}

void HttpsClient::resetBackoff() {
  currentBackoffMs_ = 0;
}

bool HttpsClient::verifyDuplicate409Body(const String& body, const char* expectedSampleId) {
  if (expectedSampleId == nullptr || expectedSampleId[0] == '\0') {
    return false;
  }
  // Backend returns: {"error":"Duplicate reading","message":"...","sample_id":"<id>"}
  return (body.indexOf(expectedSampleId) >= 0) && (body.indexOf("Duplicate reading") >= 0);
}

void HttpsClient::loop(bool wifiConnected, bool sntpSynced) {
  if (!wifiConnected || !sntpSynced || storage_ == nullptr || !storage_->isMounted()) {
    return;
  }

  if (!stats_.configured) {
    if (!warnedUnconfigured_) {
      warnedUnconfigured_ = true;
      Serial.println(F("[HTTPS][WARN] Skipping HTTPS transmission until public HTTPS_API_URL is set in secrets.h."));
    }
    return;
  }

  if (storage_->getPendingCount(DeliveryProtocol::HTTPS) == 0) {
    return;
  }

  const unsigned long now = millis();
  const unsigned long waitMs = (currentBackoffMs_ > DRAIN_INTERVAL_MS) ? currentBackoffMs_ : DRAIN_INTERVAL_MS;
  if (now - lastAttemptMs_ < waitMs) {
    return;
  }
  lastAttemptMs_ = now;

  EnvironmentalRecord rec;
  if (!storage_->peekNextRecord(DeliveryProtocol::HTTPS, rec)) {
    return;
  }

  char payload[MAX_PAYLOAD_BYTES];
  if (!storage_->serializeForTransmission(rec, now, payload, sizeof(payload))) {
    Serial.println(F("[HTTPS][ERROR] Failed to serialize buffered record."));
    applyBackoff();
    return;
  }

  WiFiClientSecure secureClient;
  secureClient.setCACert(HTTPS_ROOT_CA_PEM);
  secureClient.setTimeout(CONNECT_TIMEOUT_MS / 1000);

  HTTPClient http;
  http.setConnectTimeout(CONNECT_TIMEOUT_MS);
  http.setTimeout(REQUEST_TIMEOUT_MS);

  if (!http.begin(secureClient, HTTPS_API_URL)) {
    stats_.networkErrorCount++;
    Serial.println(F("[HTTPS][ERROR] Failed to initialize HTTPS connection."));
    applyBackoff();
    return;
  }

  http.addHeader("Content-Type", "application/json");
  if (strlen(HTTPS_API_KEY) > 0) {
    http.addHeader("Authorization", String("Bearer ") + HTTPS_API_KEY);
  }

  stats_.sentCount++;
  const int httpCode = http.POST(reinterpret_cast<uint8_t*>(payload), strlen(payload));
  stats_.lastHttpCode = httpCode;

  if (httpCode <= 0) {
    stats_.networkErrorCount++;
    Serial.print(F("[HTTPS][ERROR] Request failed/timed out (err="));
    Serial.print(httpCode);
    Serial.print(F("): "));
    Serial.println(http.errorToString(httpCode));
    http.end();
    applyBackoff();
    return;
  }

  const String responseBody = http.getString();
  http.end();

  if (httpCode == 201) {
    stats_.created201Count++;
    resetBackoff();
    storage_->acknowledgeRecord(DeliveryProtocol::HTTPS, rec.sampleId);
    Serial.print(F("[HTTPS] 201 Created -> Confirmed in Supabase: "));
    Serial.print(rec.sampleId);
    Serial.print(F(" (mqttPending="));
    Serial.print(storage_->getPendingCount(DeliveryProtocol::MQTT));
    Serial.print(F(", httpsPending="));
    Serial.print(storage_->getPendingCount(DeliveryProtocol::HTTPS));
    Serial.println(F(")"));
  } else if (httpCode == 409) {
    if (verifyDuplicate409Body(responseBody, rec.sampleId)) {
      stats_.duplicate409Count++;
      resetBackoff();
      storage_->acknowledgeRecord(DeliveryProtocol::HTTPS, rec.sampleId);
      Serial.print(F("[HTTPS] 409 Idempotent Duplicate -> Verified already stored: "));
      Serial.println(rec.sampleId);
    } else {
      stats_.clientError4xxCount++;
      Serial.print(F("[HTTPS][WARN] 409 received without matching sample_id; retaining "));
      Serial.println(rec.sampleId);
      applyBackoff();
    }
  } else if (httpCode == 400) {
    stats_.clientError4xxCount++;
    Serial.print(F("[HTTPS][ERROR] 400 Bad Request for "));
    Serial.print(rec.sampleId);
    Serial.println(F("; retaining record for diagnosis."));
    applyBackoff();
  } else if (httpCode == 401 || httpCode == 403) {
    stats_.clientError4xxCount++;
    Serial.print(F("[HTTPS][ERROR] Auth failure (HTTP "));
    Serial.print(httpCode);
    Serial.println(F("); check HTTPS_API_KEY in secrets.h. Retaining record."));
    applyBackoff();
  } else if (httpCode == 404) {
    stats_.clientError4xxCount++;
    Serial.println(F("[HTTPS][ERROR] 404 Not Found; verify HTTPS_API_URL ends with /api/readings. Retaining record."));
    applyBackoff();
  } else if (httpCode == 429) {
    stats_.clientError4xxCount++;
    Serial.println(F("[HTTPS][WARN] 429 Rate Limited; backing off and retaining record."));
    applyBackoff();
  } else if (httpCode >= 500 && httpCode <= 599) {
    stats_.serverError5xxCount++;
    Serial.print(F("[HTTPS][WARN] Server error (HTTP "));
    Serial.print(httpCode);
    Serial.println(F("); retaining record for retry."));
    applyBackoff();
  } else {
    Serial.print(F("[HTTPS][WARN] Unexpected HTTP "));
    Serial.print(httpCode);
    Serial.println(F("; retaining record."));
    applyBackoff();
  }
}
