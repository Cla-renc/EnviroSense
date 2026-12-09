#pragma once

#include <Arduino.h>
#include <FS.h>
#include <time.h>

/**
 * EnviroSense - Phase 5: LittleFS Offline Data Buffering with
 * Persistent Per-Protocol Delivery Tracking (MQTT + HTTPS)
 *
 * Uses an append-only JSONL log (`/buffer/readings.jsonl`) with two independent
 * persisted byte-offset cursors:
 *   - `/buffer/mqtt_offset.txt`  (next record awaiting MQTT QoS 1 PUBACK)
 *   - `/buffer/https_offset.txt` (next record awaiting HTTPS 201/409)
 *
 * A buffered record is only removed when BOTH protocols have confirmed it
 * (i.e., its byte range is below `min(mqttOffset, httpsOffset)`).
 */

enum class DeliveryProtocol {
  MQTT,
  HTTPS
};

struct EnvironmentalRecord {
  char sampleId[64];
  char deviceId[32];
  float temperatureC;
  float humidityPct;
  float lightIntensityLux;
  char timestampIso[32];           // Empty ("") if captured before SNTP sync
  uint32_t bootSeq;                // Boot sequence when captured
  unsigned long capturedUptimeMs;  // millis() when captured (for same-boot UTC backfill)
};

struct StorageStats {
  bool mounted;
  bool bufferFull;
  size_t pendingRecords;       // Total retained records in LittleFS (from min offset)
  size_t pendingMqttRecords;   // Records not yet confirmed by MQTT PUBACK
  size_t pendingHttpsRecords;  // Records not yet confirmed by HTTPS 201/409
  size_t corruptedLines;
  size_t duplicateRejected;
  size_t writeErrors;
  size_t usedBytes;
  size_t totalBytes;
  size_t mqttOffset;
  size_t httpsOffset;
  uint32_t bootSequence;
};

class StorageBuffer {
 public:
  static constexpr const char* BUFFER_DIR = "/buffer";
  static constexpr const char* READINGS_FILE = "/buffer/readings.jsonl";
  static constexpr const char* TEMP_FILE = "/buffer/readings.tmp";
  static constexpr const char* BOOT_SEQ_FILE = "/buffer/boot_seq.txt";
  static constexpr const char* MQTT_OFFSET_FILE = "/buffer/mqtt_offset.txt";
  static constexpr const char* MQTT_OFFSET_TEMP = "/buffer/mqtt_offset.tmp";
  static constexpr const char* HTTPS_OFFSET_FILE = "/buffer/https_offset.txt";
  static constexpr const char* HTTPS_OFFSET_TEMP = "/buffer/https_offset.tmp";

  static constexpr size_t MAX_BUFFER_BYTES = 512UL * 1024UL;
  static constexpr size_t MAX_BUFFERED_RECORDS = 3000;
  static constexpr size_t MIN_FREE_FLASH_BYTES = 32UL * 1024UL;
  static constexpr size_t COMPACT_THRESHOLD_BYTES = 64UL * 1024UL;
  static constexpr size_t MAX_LINE_LENGTH = 360;
  static constexpr time_t MIN_VALID_EPOCH_SEC = 1700000000;

  StorageBuffer();

  bool begin(bool oneTimeFormat = false);
  bool appendRecord(const EnvironmentalRecord& record);

  /**
   * Reads the oldest unacknowledged record for the specified protocol
   * (at `mqttOffset` or `httpsOffset`) in O(1) without removing it.
   */
  bool peekNextRecord(DeliveryProtocol protocol, EnvironmentalRecord& outRecord);

  /**
   * Backwards-compatible overload (defaults to MQTT cursor).
   */
  bool peekNextRecord(EnvironmentalRecord& outRecord) {
    return peekNextRecord(DeliveryProtocol::MQTT, outRecord);
  }

  /**
   * Advances the persisted cursor for `protocol` after delivery confirmation.
   * Only removes records from LittleFS once BOTH MQTT and HTTPS cursors pass them.
   */
  bool acknowledgeRecord(DeliveryProtocol protocol, const char* sampleId);

  /**
   * Backwards-compatible overload (defaults to MQTT cursor).
   */
  bool acknowledgeRecord(const char* sampleId) {
    return acknowledgeRecord(DeliveryProtocol::MQTT, sampleId);
  }

  bool resolveTimestampForTransmission(const EnvironmentalRecord& record,
                                       unsigned long currentUptimeMs,
                                       char* outIso,
                                       size_t outIsoSize) const;

  static bool serializeStorageRecord(const EnvironmentalRecord& record, char* outBuf, size_t outBufSize);

  bool serializeForTransmission(const EnvironmentalRecord& record,
                                unsigned long currentUptimeMs,
                                char* outBuf,
                                size_t outBufSize) const;

  static bool parseRecordLine(const char* line, EnvironmentalRecord& outRecord);

  bool isMounted() const { return stats_.mounted; }
  bool isBufferFull() const { return stats_.bufferFull; }
  size_t getPendingCount() const { return stats_.pendingRecords; }
  size_t getPendingCount(DeliveryProtocol protocol) const;
  uint32_t getBootSequence() const { return stats_.bootSequence; }
  StorageStats getStats() const;

 private:
  StorageStats stats_;
  char lastAppendedSampleId_[64];

  size_t getProtocolOffset(DeliveryProtocol protocol) const;
  size_t getMinOffset() const;
  bool ensureBufferDirectory();
  bool loadAndIncrementBootSequence();
  bool loadOffsets();
  bool persistProtocolOffset(DeliveryProtocol protocol, size_t newOffset);
  bool compactFile();
  bool recoverAndCountRecords();
  void refreshCapacityFlags();

  static size_t readOffsetFile(const char* path);
  static bool writeOffsetFileAtomic(const char* path, const char* tempPath, size_t value);
  static bool extractJsonString(const char* json, const char* key, char* outVal, size_t outSize);
  static bool extractJsonFloat(const char* json, const char* key, float& outVal);
  static bool extractJsonUlong(const char* json, const char* key, unsigned long& outVal);
};
