#include "storage_buffer.h"
#include "secrets.h"

#include <LittleFS.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

StorageBuffer::StorageBuffer() {
  memset(&stats_, 0, sizeof(stats_));
  memset(lastAppendedSampleId_, 0, sizeof(lastAppendedSampleId_));
}

size_t StorageBuffer::getProtocolOffset(DeliveryProtocol protocol) const {
  return (protocol == DeliveryProtocol::MQTT) ? stats_.mqttOffset : stats_.httpsOffset;
}

size_t StorageBuffer::getMinOffset() const {
  return (stats_.mqttOffset < stats_.httpsOffset) ? stats_.mqttOffset : stats_.httpsOffset;
}

size_t StorageBuffer::getPendingCount(DeliveryProtocol protocol) const {
  return (protocol == DeliveryProtocol::MQTT) ? stats_.pendingMqttRecords : stats_.pendingHttpsRecords;
}

bool StorageBuffer::begin(bool oneTimeFormat) {
  stats_.mounted = false;
  stats_.bufferFull = false;
  stats_.pendingRecords = 0;
  stats_.pendingMqttRecords = 0;
  stats_.pendingHttpsRecords = 0;
  stats_.corruptedLines = 0;
  stats_.duplicateRejected = 0;
  stats_.writeErrors = 0;
  stats_.mqttOffset = 0;
  stats_.httpsOffset = 0;

  if (oneTimeFormat) {
    Serial.println(F("[STORAGE][WARN] One-time LittleFS format requested (formatOnFail=true)..."));
  }

  if (!LittleFS.begin(oneTimeFormat)) {
    Serial.println(F("[STORAGE][ERROR] LittleFS mount failed. Auto-format is disabled to protect buffered data."));
    return false;
  }

  stats_.mounted = true;
  stats_.totalBytes = LittleFS.totalBytes();
  stats_.usedBytes = LittleFS.usedBytes();

  if (!ensureBufferDirectory()) {
    Serial.println(F("[STORAGE][ERROR] Failed to create/access /buffer directory."));
    return false;
  }

  if (!loadAndIncrementBootSequence()) {
    Serial.println(F("[STORAGE][WARN] Could not persist boot sequence; using fallback value 1."));
    stats_.bootSequence = 1;
  }

  loadOffsets();

  if (!recoverAndCountRecords()) {
    Serial.println(F("[STORAGE][ERROR] Failed during buffered record recovery scan."));
    return false;
  }

  refreshCapacityFlags();

  Serial.print(F("[STORAGE] LittleFS mounted (used="));
  Serial.print(stats_.usedBytes);
  Serial.print(F("/"));
  Serial.print(stats_.totalBytes);
  Serial.print(F(" B, bootSeq="));
  Serial.print(stats_.bootSequence);
  Serial.print(F(", pendingTotal="));
  Serial.print(stats_.pendingRecords);
  Serial.print(F(", mqttPending="));
  Serial.print(stats_.pendingMqttRecords);
  Serial.print(F(", httpsPending="));
  Serial.print(stats_.pendingHttpsRecords);
  Serial.println(F(")"));

  if (stats_.corruptedLines > 0) {
    Serial.print(F("[STORAGE][WARN] Quarantined/removed "));
    Serial.print(stats_.corruptedLines);
    Serial.println(F(" corrupted or partial line(s) during boot recovery."));
  }

  return true;
}

bool StorageBuffer::ensureBufferDirectory() {
  if (LittleFS.exists(BUFFER_DIR)) {
    return true;
  }
  return LittleFS.mkdir(BUFFER_DIR);
}

bool StorageBuffer::loadAndIncrementBootSequence() {
  uint32_t currentSeq = 0;

  if (LittleFS.exists(BOOT_SEQ_FILE)) {
    File f = LittleFS.open(BOOT_SEQ_FILE, FILE_READ);
    if (f) {
      char buf[24] = {0};
      size_t len = f.readBytesUntil('\n', buf, sizeof(buf) - 1);
      buf[len] = '\0';
      currentSeq = static_cast<uint32_t>(strtoul(buf, nullptr, 10));
      f.close();
    }
  }

  stats_.bootSequence = currentSeq + 1;

  File out = LittleFS.open(BOOT_SEQ_FILE, FILE_WRITE);
  if (!out) {
    return false;
  }
  size_t written = out.println(stats_.bootSequence);
  out.flush();
  out.close();

  return written > 0;
}

size_t StorageBuffer::readOffsetFile(const char* path) {
  if (!LittleFS.exists(path)) {
    return 0;
  }
  File f = LittleFS.open(path, FILE_READ);
  if (!f) {
    return 0;
  }
  char buf[24] = {0};
  size_t len = f.readBytesUntil('\n', buf, sizeof(buf) - 1);
  buf[len] = '\0';
  f.close();
  return static_cast<size_t>(strtoul(buf, nullptr, 10));
}

bool StorageBuffer::writeOffsetFileAtomic(const char* path, const char* tempPath, size_t value) {
  File out = LittleFS.open(tempPath, FILE_WRITE);
  if (!out) {
    return false;
  }
  size_t written = out.println(static_cast<unsigned long>(value));
  out.flush();
  out.close();

  if (written == 0) {
    LittleFS.remove(tempPath);
    return false;
  }

  LittleFS.remove(path);
  return LittleFS.rename(tempPath, path);
}

bool StorageBuffer::loadOffsets() {
  stats_.mqttOffset = 0;
  stats_.httpsOffset = 0;

  if (!LittleFS.exists(READINGS_FILE)) {
    persistProtocolOffset(DeliveryProtocol::MQTT, 0);
    persistProtocolOffset(DeliveryProtocol::HTTPS, 0);
    return true;
  }

  stats_.mqttOffset = readOffsetFile(MQTT_OFFSET_FILE);
  stats_.httpsOffset = readOffsetFile(HTTPS_OFFSET_FILE);

  File rf = LittleFS.open(READINGS_FILE, FILE_READ);
  if (rf) {
    const size_t fileSize = rf.size();
    rf.close();
    if (stats_.mqttOffset > fileSize) {
      persistProtocolOffset(DeliveryProtocol::MQTT, 0);
    }
    if (stats_.httpsOffset > fileSize) {
      persistProtocolOffset(DeliveryProtocol::HTTPS, 0);
    }
  }
  return true;
}

bool StorageBuffer::persistProtocolOffset(DeliveryProtocol protocol, size_t newOffset) {
  const char* path = (protocol == DeliveryProtocol::MQTT) ? MQTT_OFFSET_FILE : HTTPS_OFFSET_FILE;
  const char* tempPath = (protocol == DeliveryProtocol::MQTT) ? MQTT_OFFSET_TEMP : HTTPS_OFFSET_TEMP;

  if (!writeOffsetFileAtomic(path, tempPath, newOffset)) {
    return false;
  }
  if (protocol == DeliveryProtocol::MQTT) {
    stats_.mqttOffset = newOffset;
  } else {
    stats_.httpsOffset = newOffset;
  }
  return true;
}

bool StorageBuffer::compactFile() {
  if (!LittleFS.exists(READINGS_FILE)) {
    persistProtocolOffset(DeliveryProtocol::MQTT, 0);
    persistProtocolOffset(DeliveryProtocol::HTTPS, 0);
    stats_.pendingRecords = 0;
    stats_.pendingMqttRecords = 0;
    stats_.pendingHttpsRecords = 0;
    return true;
  }

  const size_t floorOffset = getMinOffset();
  File src = LittleFS.open(READINGS_FILE, FILE_READ);
  File dst = LittleFS.open(TEMP_FILE, FILE_WRITE);
  if (!src || !dst) {
    if (src) src.close();
    if (dst) dst.close();
    return false;
  }

  src.seek(floorOffset);
  size_t validRemaining = 0;
  size_t mqttRemaining = 0;
  size_t httpsRemaining = 0;
  char lineBuf[MAX_LINE_LENGTH];

  while (src.available()) {
    const size_t lineStart = src.position();
    size_t len = src.readBytesUntil('\n', lineBuf, sizeof(lineBuf) - 1);
    lineBuf[len] = '\0';
    if (len > 0 && lineBuf[len - 1] == '\r') {
      lineBuf[len - 1] = '\0';
      len--;
    }
    if (len == 0) {
      continue;
    }

    EnvironmentalRecord rec;
    if (parseRecordLine(lineBuf, rec)) {
      dst.println(lineBuf);
      validRemaining++;
      if (lineStart >= stats_.mqttOffset) mqttRemaining++;
      if (lineStart >= stats_.httpsOffset) httpsRemaining++;
    }
  }

  dst.flush();
  src.close();
  dst.close();

  LittleFS.remove(READINGS_FILE);
  if (validRemaining == 0) {
    LittleFS.remove(TEMP_FILE);
    persistProtocolOffset(DeliveryProtocol::MQTT, 0);
    persistProtocolOffset(DeliveryProtocol::HTTPS, 0);
  } else {
    if (!LittleFS.rename(TEMP_FILE, READINGS_FILE)) {
      Serial.println(F("[STORAGE][ERROR] Compaction rename failed."));
      return false;
    }
    const size_t newMqttOffset = (stats_.mqttOffset >= floorOffset) ? (stats_.mqttOffset - floorOffset) : 0;
    const size_t newHttpsOffset = (stats_.httpsOffset >= floorOffset) ? (stats_.httpsOffset - floorOffset) : 0;
    persistProtocolOffset(DeliveryProtocol::MQTT, newMqttOffset);
    persistProtocolOffset(DeliveryProtocol::HTTPS, newHttpsOffset);
  }

  stats_.pendingRecords = validRemaining;
  stats_.pendingMqttRecords = mqttRemaining;
  stats_.pendingHttpsRecords = httpsRemaining;
  return true;
}

bool StorageBuffer::recoverAndCountRecords() {
  stats_.pendingRecords = 0;
  stats_.pendingMqttRecords = 0;
  stats_.pendingHttpsRecords = 0;
  stats_.corruptedLines = 0;

  if (!LittleFS.exists(READINGS_FILE)) {
    persistProtocolOffset(DeliveryProtocol::MQTT, 0);
    persistProtocolOffset(DeliveryProtocol::HTTPS, 0);
    return true;
  }

  File f = LittleFS.open(READINGS_FILE, FILE_READ);
  if (!f) {
    return false;
  }

  const size_t fileSize = f.size();
  const size_t floorOffset = getMinOffset();
  if (floorOffset >= fileSize) {
    f.close();
    LittleFS.remove(READINGS_FILE);
    persistProtocolOffset(DeliveryProtocol::MQTT, 0);
    persistProtocolOffset(DeliveryProtocol::HTTPS, 0);
    return true;
  }

  f.seek(floorOffset);

  size_t validCount = 0;
  size_t mqttCount = 0;
  size_t httpsCount = 0;
  size_t invalidCount = 0;
  char lineBuf[MAX_LINE_LENGTH];

  while (f.available()) {
    const size_t lineStart = f.position();
    size_t len = f.readBytesUntil('\n', lineBuf, sizeof(lineBuf) - 1);
    lineBuf[len] = '\0';
    if (len > 0 && lineBuf[len - 1] == '\r') {
      lineBuf[len - 1] = '\0';
      len--;
    }
    if (len == 0) {
      continue;
    }

    EnvironmentalRecord rec;
    if (parseRecordLine(lineBuf, rec)) {
      validCount++;
      if (lineStart >= stats_.mqttOffset) mqttCount++;
      if (lineStart >= stats_.httpsOffset) httpsCount++;
    } else {
      invalidCount++;
    }
  }
  f.close();

  if (invalidCount > 0) {
    compactFile();
  } else {
    stats_.pendingRecords = validCount;
    stats_.pendingMqttRecords = mqttCount;
    stats_.pendingHttpsRecords = httpsCount;
  }

  stats_.corruptedLines = invalidCount;
  return true;
}

void StorageBuffer::refreshCapacityFlags() {
  if (!stats_.mounted) {
    stats_.bufferFull = true;
    return;
  }

  stats_.totalBytes = LittleFS.totalBytes();
  stats_.usedBytes = LittleFS.usedBytes();

  size_t fileSize = 0;
  if (LittleFS.exists(READINGS_FILE)) {
    File f = LittleFS.open(READINGS_FILE, FILE_READ);
    if (f) {
      fileSize = f.size();
      f.close();
    }
  }

  const size_t freeFlash = (stats_.totalBytes > stats_.usedBytes)
                               ? (stats_.totalBytes - stats_.usedBytes)
                               : 0;

  stats_.bufferFull = (stats_.pendingRecords >= MAX_BUFFERED_RECORDS) ||
                      (fileSize >= MAX_BUFFER_BYTES) ||
                      (freeFlash <= MIN_FREE_FLASH_BYTES);
}

bool StorageBuffer::appendRecord(const EnvironmentalRecord& record) {
  if (!stats_.mounted) {
    stats_.writeErrors++;
    Serial.println(F("[STORAGE][ERROR] Cannot append record: LittleFS is not mounted."));
    return false;
  }

  if (strlen(record.sampleId) < 3 || strlen(record.deviceId) < 2) {
    stats_.writeErrors++;
    Serial.println(F("[STORAGE][ERROR] Refusing to buffer record with invalid sample_id/device_id."));
    return false;
  }

  if (lastAppendedSampleId_[0] != '\0' && strcmp(lastAppendedSampleId_, record.sampleId) == 0) {
    stats_.duplicateRejected++;
    Serial.print(F("[STORAGE][WARN] Duplicate sample_id rejected: "));
    Serial.println(record.sampleId);
    return false;
  }

  refreshCapacityFlags();
  if (stats_.bufferFull && getMinOffset() > 0) {
    compactFile();
    refreshCapacityFlags();
  }

  if (stats_.bufferFull) {
    Serial.println(F("[STORAGE][CRITICAL] Buffer capacity reached! Preserving all unsent records; new sample not buffered."));
    return false;
  }

  char lineBuf[MAX_LINE_LENGTH];
  if (!serializeStorageRecord(record, lineBuf, sizeof(lineBuf))) {
    stats_.writeErrors++;
    Serial.println(F("[STORAGE][ERROR] Failed to serialize record to JSONL."));
    return false;
  }

  File f = LittleFS.open(READINGS_FILE, FILE_APPEND);
  if (!f) {
    stats_.writeErrors++;
    Serial.println(F("[STORAGE][ERROR] Failed to open readings.jsonl for append."));
    return false;
  }

  const size_t expectedLen = strlen(lineBuf);
  const size_t writtenBytes = f.print(lineBuf);
  const size_t newlineBytes = f.print('\n');
  f.flush();
  f.close();

  if (writtenBytes != expectedLen || newlineBytes != 1) {
    stats_.writeErrors++;
    Serial.println(F("[STORAGE][ERROR] Short write while appending to readings.jsonl."));
    return false;
  }

  strncpy(lastAppendedSampleId_, record.sampleId, sizeof(lastAppendedSampleId_) - 1);
  lastAppendedSampleId_[sizeof(lastAppendedSampleId_) - 1] = '\0';

  stats_.pendingRecords++;
  stats_.pendingMqttRecords++;
  stats_.pendingHttpsRecords++;
  refreshCapacityFlags();
  return true;
}

bool StorageBuffer::peekNextRecord(DeliveryProtocol protocol, EnvironmentalRecord& outRecord) {
  if (!stats_.mounted || !LittleFS.exists(READINGS_FILE)) {
    return false;
  }

  File f = LittleFS.open(READINGS_FILE, FILE_READ);
  if (!f) {
    return false;
  }

  const size_t offset = getProtocolOffset(protocol);
  if (offset >= f.size()) {
    f.close();
    return false;
  }

  f.seek(offset);
  char lineBuf[MAX_LINE_LENGTH];

  while (f.available()) {
    size_t len = f.readBytesUntil('\n', lineBuf, sizeof(lineBuf) - 1);
    lineBuf[len] = '\0';
    if (len > 0 && lineBuf[len - 1] == '\r') {
      lineBuf[len - 1] = '\0';
      len--;
    }
    if (len == 0) {
      continue;
    }

    if (parseRecordLine(lineBuf, outRecord)) {
      f.close();
      return true;
    }
  }

  f.close();
  return false;
}

bool StorageBuffer::acknowledgeRecord(DeliveryProtocol protocol, const char* sampleId) {
  if (!stats_.mounted || sampleId == nullptr || sampleId[0] == '\0') {
    return false;
  }
  if (!LittleFS.exists(READINGS_FILE)) {
    return false;
  }

  File f = LittleFS.open(READINGS_FILE, FILE_READ);
  if (!f) {
    return false;
  }

  const size_t fileSize = f.size();
  const size_t currentOffset = getProtocolOffset(protocol);
  if (currentOffset >= fileSize) {
    f.close();
    return false;
  }

  f.seek(currentOffset);
  char lineBuf[MAX_LINE_LENGTH];
  bool matched = false;
  size_t nextOffset = currentOffset;

  while (f.available()) {
    size_t len = f.readBytesUntil('\n', lineBuf, sizeof(lineBuf) - 1);
    lineBuf[len] = '\0';
    if (len > 0 && lineBuf[len - 1] == '\r') {
      lineBuf[len - 1] = '\0';
      len--;
    }
    nextOffset = f.position();
    if (len == 0) {
      continue;
    }

    EnvironmentalRecord rec;
    if (!parseRecordLine(lineBuf, rec)) {
      continue;
    }

    if (strcmp(rec.sampleId, sampleId) == 0) {
      matched = true;
    }
    break;
  }
  f.close();

  if (!matched) {
    return false;
  }

  persistProtocolOffset(protocol, nextOffset);
  if (protocol == DeliveryProtocol::MQTT && stats_.pendingMqttRecords > 0) {
    stats_.pendingMqttRecords--;
  } else if (protocol == DeliveryProtocol::HTTPS && stats_.pendingHttpsRecords > 0) {
    stats_.pendingHttpsRecords--;
  }

  // Only remove records from LittleFS when BOTH MQTT and HTTPS have confirmed them
  if (stats_.mqttOffset >= fileSize && stats_.httpsOffset >= fileSize) {
    LittleFS.remove(READINGS_FILE);
    persistProtocolOffset(DeliveryProtocol::MQTT, 0);
    persistProtocolOffset(DeliveryProtocol::HTTPS, 0);
    stats_.pendingRecords = 0;
    stats_.pendingMqttRecords = 0;
    stats_.pendingHttpsRecords = 0;
  } else {
    // Pending retained count = max of remaining per-protocol queues (from min offset)
    stats_.pendingRecords = (stats_.pendingMqttRecords > stats_.pendingHttpsRecords)
                                ? stats_.pendingMqttRecords
                                : stats_.pendingHttpsRecords;
    if (getMinOffset() >= COMPACT_THRESHOLD_BYTES) {
      compactFile();
    }
  }

  refreshCapacityFlags();
  return true;
}

bool StorageBuffer::resolveTimestampForTransmission(const EnvironmentalRecord& record,
                                                    unsigned long currentUptimeMs,
                                                    char* outIso,
                                                    size_t outIsoSize) const {
  if (outIso == nullptr || outIsoSize < 21) {
    return false;
  }
  outIso[0] = '\0';

  if (record.timestampIso[0] != '\0') {
    strncpy(outIso, record.timestampIso, outIsoSize - 1);
    outIso[outIsoSize - 1] = '\0';
    return true;
  }

  const time_t nowSec = time(nullptr);
  if (nowSec >= MIN_VALID_EPOCH_SEC &&
      record.bootSeq == stats_.bootSequence &&
      currentUptimeMs >= record.capturedUptimeMs) {
    const unsigned long ageSec = (currentUptimeMs - record.capturedUptimeMs) / 1000UL;
    const time_t resolvedSec = nowSec - static_cast<time_t>(ageSec);
    if (resolvedSec >= MIN_VALID_EPOCH_SEC) {
      struct tm utcTm;
      gmtime_r(&resolvedSec, &utcTm);
      strftime(outIso, outIsoSize, "%Y-%m-%dT%H:%M:%SZ", &utcTm);
      return true;
    }
  }

  return false;
}

StorageStats StorageBuffer::getStats() const {
  return stats_;
}

bool StorageBuffer::serializeStorageRecord(const EnvironmentalRecord& record, char* outBuf, size_t outBufSize) {
  if (outBuf == nullptr || outBufSize < 96) {
    return false;
  }
  if (isnan(record.temperatureC) || isnan(record.humidityPct) || isnan(record.lightIntensityLux)) {
    return false;
  }

  int written;
  if (record.timestampIso[0] != '\0') {
    written = snprintf(
        outBuf,
        outBufSize,
        "{\"sample_id\":\"%s\",\"device_id\":\"%s\",\"temperature\":%.2f,\"humidity\":%.2f,\"light_intensity_lux\":%.2f,\"timestamp\":\"%s\",\"boot_seq\":%lu,\"uptime_ms\":%lu}",
        record.sampleId,
        record.deviceId,
        record.temperatureC,
        record.humidityPct,
        record.lightIntensityLux,
        record.timestampIso,
        static_cast<unsigned long>(record.bootSeq),
        record.capturedUptimeMs);
  } else {
    written = snprintf(
        outBuf,
        outBufSize,
        "{\"sample_id\":\"%s\",\"device_id\":\"%s\",\"temperature\":%.2f,\"humidity\":%.2f,\"light_intensity_lux\":%.2f,\"timestamp\":null,\"boot_seq\":%lu,\"uptime_ms\":%lu}",
        record.sampleId,
        record.deviceId,
        record.temperatureC,
        record.humidityPct,
        record.lightIntensityLux,
        static_cast<unsigned long>(record.bootSeq),
        record.capturedUptimeMs);
  }

  return written > 0 && static_cast<size_t>(written) < outBufSize;
}

bool StorageBuffer::serializeForTransmission(const EnvironmentalRecord& record,
                                             unsigned long currentUptimeMs,
                                             char* outBuf,
                                             size_t outBufSize) const {
  if (outBuf == nullptr || outBufSize < 96) {
    return false;
  }
  if (isnan(record.temperatureC) || isnan(record.humidityPct) || isnan(record.lightIntensityLux)) {
    return false;
  }

  char resolvedIso[32] = {0};
  const bool hasTimestamp = resolveTimestampForTransmission(record, currentUptimeMs, resolvedIso, sizeof(resolvedIso));

  const bool hasToken = (strlen(ESP32_DEVICE_TOKEN) > 0);
  int written;
  if (hasTimestamp && hasToken) {
    written = snprintf(
        outBuf,
        outBufSize,
        "{\"sample_id\":\"%s\",\"device_id\":\"%s\",\"temperature\":%.2f,\"humidity\":%.2f,\"light_intensity_lux\":%.2f,\"timestamp\":\"%s\",\"origin\":\"esp32\",\"device_token\":\"%s\"}",
        record.sampleId,
        record.deviceId,
        record.temperatureC,
        record.humidityPct,
        record.lightIntensityLux,
        resolvedIso,
        ESP32_DEVICE_TOKEN);
  } else if (hasTimestamp) {
    written = snprintf(
        outBuf,
        outBufSize,
        "{\"sample_id\":\"%s\",\"device_id\":\"%s\",\"temperature\":%.2f,\"humidity\":%.2f,\"light_intensity_lux\":%.2f,\"timestamp\":\"%s\",\"origin\":\"esp32\"}",
        record.sampleId,
        record.deviceId,
        record.temperatureC,
        record.humidityPct,
        record.lightIntensityLux,
        resolvedIso);
  } else if (hasToken) {
    written = snprintf(
        outBuf,
        outBufSize,
        "{\"sample_id\":\"%s\",\"device_id\":\"%s\",\"temperature\":%.2f,\"humidity\":%.2f,\"light_intensity_lux\":%.2f,\"origin\":\"esp32\",\"device_token\":\"%s\"}",
        record.sampleId,
        record.deviceId,
        record.temperatureC,
        record.humidityPct,
        record.lightIntensityLux,
        ESP32_DEVICE_TOKEN);
  } else {
    written = snprintf(
        outBuf,
        outBufSize,
        "{\"sample_id\":\"%s\",\"device_id\":\"%s\",\"temperature\":%.2f,\"humidity\":%.2f,\"light_intensity_lux\":%.2f,\"origin\":\"esp32\"}",
        record.sampleId,
        record.deviceId,
        record.temperatureC,
        record.humidityPct,
        record.lightIntensityLux);
  }

  return written > 0 && static_cast<size_t>(written) < outBufSize;
}

bool StorageBuffer::parseRecordLine(const char* line, EnvironmentalRecord& outRecord) {
  if (line == nullptr) {
    return false;
  }
  const size_t len = strlen(line);
  if (len < 20 || line[0] != '{' || line[len - 1] != '}') {
    return false;
  }

  memset(&outRecord, 0, sizeof(outRecord));

  if (!extractJsonString(line, "sample_id", outRecord.sampleId, sizeof(outRecord.sampleId))) {
    return false;
  }
  if (!extractJsonString(line, "device_id", outRecord.deviceId, sizeof(outRecord.deviceId))) {
    return false;
  }
  if (!extractJsonFloat(line, "temperature", outRecord.temperatureC)) {
    return false;
  }
  if (!extractJsonFloat(line, "humidity", outRecord.humidityPct)) {
    return false;
  }
  if (!extractJsonFloat(line, "light_intensity_lux", outRecord.lightIntensityLux)) {
    return false;
  }

  extractJsonString(line, "timestamp", outRecord.timestampIso, sizeof(outRecord.timestampIso));

  unsigned long parsedBoot = 0;
  if (extractJsonUlong(line, "boot_seq", parsedBoot)) {
    outRecord.bootSeq = static_cast<uint32_t>(parsedBoot);
  }
  extractJsonUlong(line, "uptime_ms", outRecord.capturedUptimeMs);

  if (strlen(outRecord.sampleId) < 3 || strlen(outRecord.deviceId) < 2) {
    return false;
  }
  if (outRecord.temperatureC < -40.0f || outRecord.temperatureC > 85.0f) {
    return false;
  }
  if (outRecord.humidityPct < 0.0f || outRecord.humidityPct > 100.0f) {
    return false;
  }
  if (outRecord.lightIntensityLux < 0.0f || outRecord.lightIntensityLux > 100000.0f) {
    return false;
  }

  return true;
}

bool StorageBuffer::extractJsonString(const char* json, const char* key, char* outVal, size_t outSize) {
  char pattern[48];
  snprintf(pattern, sizeof(pattern), "\"%s\":\"", key);
  const char* start = strstr(json, pattern);
  if (start == nullptr) {
    return false;
  }
  start += strlen(pattern);
  const char* end = strchr(start, '"');
  if (end == nullptr || end == start) {
    return false;
  }
  const size_t valLen = static_cast<size_t>(end - start);
  if (valLen >= outSize) {
    return false;
  }
  memcpy(outVal, start, valLen);
  outVal[valLen] = '\0';
  return true;
}

bool StorageBuffer::extractJsonFloat(const char* json, const char* key, float& outVal) {
  char pattern[48];
  snprintf(pattern, sizeof(pattern), "\"%s\":", key);
  const char* start = strstr(json, pattern);
  if (start == nullptr) {
    return false;
  }
  start += strlen(pattern);
  while (*start == ' ') {
    start++;
  }
  char* endPtr = nullptr;
  float val = strtof(start, &endPtr);
  if (endPtr == start || isnan(val) || isinf(val)) {
    return false;
  }
  outVal = val;
  return true;
}

bool StorageBuffer::extractJsonUlong(const char* json, const char* key, unsigned long& outVal) {
  char pattern[48];
  snprintf(pattern, sizeof(pattern), "\"%s\":", key);
  const char* start = strstr(json, pattern);
  if (start == nullptr) {
    return false;
  }
  start += strlen(pattern);
  while (*start == ' ') {
    start++;
  }
  if (*start < '0' || *start > '9') {
    return false;
  }
  char* endPtr = nullptr;
  unsigned long val = strtoul(start, &endPtr, 10);
  if (endPtr == start) {
    return false;
  }
  outVal = val;
  return true;
}
