/**
 * EnviroSense - Phase 3: Sensor Acquisition + Wi-Fi + LittleFS Offline Buffering
 *
 * Target Board: ESP32 DevKit
 * Sensors:
 *   - DHT22 (Temperature & Relative Humidity) on GPIO4
 *   - BH1750 / GY-302 (Ambient Light in Lux) on I2C (SDA=GPIO21, SCL=GPIO22)
 *
 * Phase 1 Scope (Preserved):
 *   - Initialize both sensors, read C / % / lux, validate readings, 115200 baud
 *
 * Phase 2 Scope (Preserved):
 *   - Non-blocking Wi-Fi state machine with credentials in `secrets.h`
 *   - Timeout handling, automatic reconnection, RSSI/IP reporting
 *
 * Phase 3 Scope (Preserved):
 *   - LittleFS offline JSONL buffering + FIFO offset cursor + timestamp backfill
 *
 * Phase 4 Scope (Preserved):
 *   - MQTT over TLS (port 8883) with ISRG Root X1 CA & hostname verification
 *   - QoS 1 FIFO publishing from LittleFS with explicit PUBACK confirmation
 *
 * Phase 5 Scope (Added):
 *   - HTTPS over TLS (port 443) to `POST /api/readings` with Root CA validation
 *   - Persistent per-protocol delivery tracking (MQTT + HTTPS dual cursors)
 *   - Buffered records removed only after BOTH MQTT and HTTPS confirm
 */

#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <time.h>
#include <DHT.h>
#include <BH1750.h>
#include "secrets.h"
#include "storage_buffer.h"
#include "mqtt_publisher.h"
#include "https_client.h"

// ============================================================================
// Device & Pin Configuration (Preserved from Phase 1/2)
// ============================================================================
constexpr const char* DEVICE_ID = "ESP32_01";

constexpr uint8_t DHT_PIN = 4;
constexpr uint8_t DHT_TYPE = DHT11;  // Updated for blue DHT11 sensor module

constexpr uint8_t I2C_SDA_PIN = 21;
constexpr uint8_t I2C_SCL_PIN = 22;
constexpr uint8_t BH1750_I2C_ADDR = 0x23;  // 0x23 when ADDR is floating/GND; 0x5C when VCC

// ============================================================================
// Sampling & Wi-Fi Timing Configuration
// ============================================================================
constexpr uint32_t SERIAL_BAUD_RATE = 115200;
constexpr unsigned long SAMPLING_INTERVAL_MS = 5000;   // Configurable (>= 2000 ms for DHT22)
constexpr unsigned long DHT22_MIN_INTERVAL_MS = 2000;

constexpr unsigned long WIFI_CONNECT_TIMEOUT_MS = 15000;
constexpr unsigned long WIFI_RECONNECT_BACKOFF_MS = 5000;
constexpr unsigned long WIFI_PROGRESS_LOG_MS = 3000;
constexpr unsigned long DIAGNOSTICS_INTERVAL_MS = 30000;  // Non-blocking resource report every 30s
constexpr bool ENABLE_WIFI_MODEM_SLEEP = true;          // Power saving without dropping Wi-Fi/MQTT

constexpr time_t MIN_VALID_EPOCH_SEC = 1700000000;  // ~2023-11-14 (detects SNTP sync)

// ============================================================================
// Wi-Fi State Machine (Preserved from Phase 2)
// ============================================================================
enum WifiState {
  WIFI_STATE_IDLE,
  WIFI_STATE_CONNECTING,
  WIFI_STATE_CONNECTED,
  WIFI_STATE_BACKOFF
};

WifiState wifiState = WIFI_STATE_IDLE;
unsigned long wifiStateStartMs = 0;
unsigned long lastWifiProgressLogMs = 0;
bool sntpConfigured = false;

// ============================================================================
// Sensor & Storage Instances
// ============================================================================
DHT dht(DHT_PIN, DHT_TYPE);
BH1750 lightMeter(BH1750_I2C_ADDR);
StorageBuffer storageBuffer;
MqttPublisher mqttPublisher;
HttpsClient httpsClient;

bool bh1750Initialized = false;
unsigned long lastSampleMs = 0;
unsigned long lastDiagnosticsMs = 0;
uint32_t sampleCounter = 0;

const char* wifiStatusToString(wl_status_t status) {
  switch (status) {
    case WL_IDLE_STATUS:     return "WL_IDLE_STATUS";
    case WL_NO_SSID_AVAIL:   return "WL_NO_SSID_AVAIL";
    case WL_SCAN_COMPLETED:  return "WL_SCAN_COMPLETED";
    case WL_CONNECTED:       return "WL_CONNECTED";
    case WL_CONNECT_FAILED:  return "WL_CONNECT_FAILED";
    case WL_CONNECTION_LOST: return "WL_CONNECTION_LOST";
    case WL_DISCONNECTED:    return "WL_DISCONNECTED";
    default:                 return "WL_UNKNOWN";
  }
}

void startWifiConnection() {
  if (strlen(WIFI_SSID) == 0 || strcmp(WIFI_SSID, "YOUR_WIFI_SSID") == 0) {
    Serial.println(F("[WIFI][WARN] WIFI_SSID is not configured in secrets.h."));
  }

  WiFi.mode(WIFI_STA);
  WiFi.setSleep(ENABLE_WIFI_MODEM_SLEEP);
  WiFi.setAutoReconnect(false);
  WiFi.disconnect(false);
  delay(50);

  Serial.print(F("[WIFI] Connecting to SSID \""));
  Serial.print(WIFI_SSID);
  Serial.println(F("\"..."));

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  wifiState = WIFI_STATE_CONNECTING;
  wifiStateStartMs = millis();
  lastWifiProgressLogMs = wifiStateStartMs;
}

void handleWifi() {
  const unsigned long now = millis();
  const wl_status_t status = WiFi.status();

  switch (wifiState) {
    case WIFI_STATE_IDLE:
      startWifiConnection();
      break;

    case WIFI_STATE_CONNECTING:
      if (status == WL_CONNECTED) {
        wifiState = WIFI_STATE_CONNECTED;
        Serial.println(F("[WIFI] Connected successfully."));
        Serial.print(F("[WIFI] Status   : "));
        Serial.println(wifiStatusToString(status));
        Serial.print(F("[WIFI] Local IP : "));
        Serial.println(WiFi.localIP());
        Serial.print(F("[WIFI] RSSI     : "));
        Serial.print(WiFi.RSSI());
        Serial.println(F(" dBm"));

        if (!sntpConfigured) {
          configTime(0, 0, "pool.ntp.org", "time.nist.gov");
          sntpConfigured = true;
        }

        // Preserve buffered records on reconnect; Phase 4/5 will transmit and ack them.
        if (storageBuffer.isMounted() && storageBuffer.getPendingCount() > 0) {
          Serial.print(F("[STORAGE] Connectivity available. "));
          Serial.print(storageBuffer.getPendingCount());
          Serial.println(F(" buffered record(s) retained and ready for Phase 4/5 transmission."));
        }
      } else if (now - wifiStateStartMs >= WIFI_CONNECT_TIMEOUT_MS) {
        Serial.print(F("[WIFI][WARN] Connection timed out after "));
        Serial.print(WIFI_CONNECT_TIMEOUT_MS / 1000);
        Serial.print(F("s (status="));
        Serial.print(wifiStatusToString(status));
        Serial.print(F("). Retrying in "));
        Serial.print(WIFI_RECONNECT_BACKOFF_MS / 1000);
        Serial.println(F("s..."));

        WiFi.disconnect(false);
        wifiState = WIFI_STATE_BACKOFF;
        wifiStateStartMs = now;
      } else if (now - lastWifiProgressLogMs >= WIFI_PROGRESS_LOG_MS) {
        lastWifiProgressLogMs = now;
        Serial.print(F("[WIFI] Still connecting... (elapsed="));
        Serial.print((now - wifiStateStartMs) / 1000);
        Serial.print(F("s, status="));
        Serial.print(wifiStatusToString(status));
        Serial.println(F(")"));
      }
      break;

    case WIFI_STATE_CONNECTED:
      if (status != WL_CONNECTED) {
        Serial.print(F("[WIFI][WARN] Disconnected (status="));
        Serial.print(wifiStatusToString(status));
        Serial.print(F("). Reconnecting in "));
        Serial.print(WIFI_RECONNECT_BACKOFF_MS / 1000);
        Serial.println(F("s..."));

        WiFi.disconnect(false);
        wifiState = WIFI_STATE_BACKOFF;
        wifiStateStartMs = now;
      }
      break;

    case WIFI_STATE_BACKOFF:
      if (now - wifiStateStartMs >= WIFI_RECONNECT_BACKOFF_MS) {
        startWifiConnection();
      }
      break;
  }
}

bool isValidDhtReading(float temperatureC, float humidityPct) {
  if (isnan(temperatureC) || isnan(humidityPct)) {
    return false;
  }
  if (temperatureC < -40.0f || temperatureC > 80.0f) {
    return false;
  }
  if (humidityPct < 0.0f || humidityPct > 100.0f) {
    return false;
  }
  return true;
}

bool isValidLuxReading(float lux) {
  if (isnan(lux) || lux < 0.0f || lux > 100000.0f) {
    return false;
  }
  return true;
}

bool initBH1750() {
  if (lightMeter.begin(BH1750::CONTINUOUS_HIGH_RES_MODE)) {
    delay(180);
    return true;
  }
  return false;
}

/**
 * Populates `outBuf` with UTC ISO-8601 timestamp ONLY when SNTP is synced.
 * When unsynced, sets `outBuf[0] = '\0'` (never fabricates a 1970-01-01 date).
 */
bool tryFormatSyncedIsoTimestamp(char* outBuf, size_t outSize) {
  outBuf[0] = '\0';
  const time_t nowSec = time(nullptr);
  if (nowSec < StorageBuffer::MIN_VALID_EPOCH_SEC) {
    return false;
  }
  struct tm utcTm;
  gmtime_r(&nowSec, &utcTm);
  strftime(outBuf, outSize, "%Y-%m-%dT%H:%M:%SZ", &utcTm);
  return true;
}

void buildUniqueSampleId(char* outBuf, size_t outSize, uint32_t bootSeq, uint32_t seqNum) {
  snprintf(outBuf, outSize, "%s_B%04lu_S%06lu",
           DEVICE_ID,
           static_cast<unsigned long>(bootSeq),
           static_cast<unsigned long>(seqNum));
}

void handleSensorsAndBuffering() {
  const unsigned long effectiveInterval =
      (SAMPLING_INTERVAL_MS < DHT22_MIN_INTERVAL_MS) ? DHT22_MIN_INTERVAL_MS : SAMPLING_INTERVAL_MS;
  const unsigned long now = millis();

  if (now - lastSampleMs < effectiveInterval) {
    return;
  }
  lastSampleMs = now;
  sampleCounter++;

  const float temperatureC = dht.readTemperature();
  const float humidityPct = dht.readHumidity();
  const bool dhtValid = isValidDhtReading(temperatureC, humidityPct);

  if (!bh1750Initialized) {
    bh1750Initialized = initBH1750();
    if (bh1750Initialized) {
      Serial.println(F("[INFO] BH1750 recovered and initialized."));
    }
  }

  float lux = -1.0f;
  bool bh1750Valid = false;
  if (bh1750Initialized) {
    lux = lightMeter.readLightLevel();
    bh1750Valid = isValidLuxReading(lux);
  }

  bool buffered = false;
  char sampleId[64] = {0};

  if (dhtValid && bh1750Valid) {
    EnvironmentalRecord record;
    memset(&record, 0, sizeof(record));

    buildUniqueSampleId(record.sampleId, sizeof(record.sampleId),
                        storageBuffer.getBootSequence(), sampleCounter);
    strncpy(record.deviceId, DEVICE_ID, sizeof(record.deviceId) - 1);
    record.temperatureC = temperatureC;
    record.humidityPct = humidityPct;
    record.lightIntensityLux = lux;
    record.bootSeq = storageBuffer.getBootSequence();
    record.capturedUptimeMs = now;
    tryFormatSyncedIsoTimestamp(record.timestampIso, sizeof(record.timestampIso));

    strncpy(sampleId, record.sampleId, sizeof(sampleId) - 1);
    buffered = storageBuffer.appendRecord(record);
  }

  Serial.print(F("Sample #"));
  Serial.print(sampleCounter);
  Serial.print(F(" | uptime="));
  Serial.print(now / 1000.0f, 1);
  Serial.print(F("s | WiFi="));
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print(F("OK("));
    Serial.print(WiFi.RSSI());
    Serial.print(F("dBm) | "));
  } else {
    Serial.print(F("OFFLINE | "));
  }

  if (dhtValid) {
    Serial.print(F("Temp="));
    Serial.print(temperatureC, 2);
    Serial.print(F(" C | Humidity="));
    Serial.print(humidityPct, 2);
    Serial.print(F(" % | "));
  } else {
    Serial.print(F("DHT22=INVALID | "));
  }

  if (bh1750Valid) {
    Serial.print(F("Light="));
    Serial.print(lux, 2);
    Serial.print(F(" lx | "));
  } else {
    Serial.print(F("BH1750=INVALID | "));
  }

  if (buffered) {
    Serial.print(F("Buffered="));
    Serial.print(sampleId);
    Serial.print(F(" (pending="));
    Serial.print(storageBuffer.getPendingCount());
    Serial.println(F(")"));
  } else if (dhtValid && bh1750Valid) {
    Serial.print(F("Buffered=FAILED (pending="));
    Serial.print(storageBuffer.getPendingCount());
    Serial.println(F(")"));
  } else {
    Serial.println(F("Buffered=SKIPPED (invalid sensor data)"));
  }
}

void setup() {
  Serial.begin(SERIAL_BAUD_RATE);
  delay(1000);

  Serial.println();
  Serial.println(F("=================================================="));
  Serial.println(F("EnviroSense - Phase 3: Sensors + Wi-Fi + LittleFS"));
  Serial.println(F("=================================================="));

  // Initialize LittleFS offline buffer first (never auto-format on mount fail)
  storageBuffer.begin(false);

  // Initialize MQTT over TLS publisher (connects automatically after Wi-Fi + SNTP)
  mqttPublisher.begin(&storageBuffer);

  // Initialize HTTPS over TLS client (connects automatically after Wi-Fi + SNTP)
  httpsClient.begin(&storageBuffer);

  // Initialize DHT22
  dht.begin();
  Serial.print(F("[INIT] DHT22 configured on GPIO"));
  Serial.println(DHT_PIN);

  // Initialize I2C and BH1750
  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  Serial.print(F("[INIT] I2C initialized (SDA=GPIO"));
  Serial.print(I2C_SDA_PIN);
  Serial.print(F(", SCL=GPIO"));
  Serial.print(I2C_SCL_PIN);
  Serial.println(F(")"));

  bh1750Initialized = initBH1750();
  if (bh1750Initialized) {
    Serial.print(F("[INIT] BH1750 detected at I2C address 0x"));
    Serial.println(BH1750_I2C_ADDR, HEX);
  } else {
    Serial.println(F("[ERROR] BH1750 initialization failed! Check VCC(3.3V), GND, SDA(GPIO21), SCL(GPIO22)."));
  }

  unsigned long effectiveInterval = SAMPLING_INTERVAL_MS;
  if (effectiveInterval < DHT22_MIN_INTERVAL_MS) {
    effectiveInterval = DHT22_MIN_INTERVAL_MS;
    Serial.println(F("[WARN] SAMPLING_INTERVAL_MS < 2000 ms; clamping to 2000 ms for DHT22."));
  }

  Serial.print(F("[CONFIG] Sampling interval: "));
  Serial.print(effectiveInterval);
  Serial.println(F(" ms"));
  Serial.println(F("--------------------------------------------------"));

  startWifiConnection();

  delay(DHT22_MIN_INTERVAL_MS);
  lastSampleMs = millis() - effectiveInterval;
}

/**
 * Non-blocking periodic resource & power diagnostics (every 30s).
 * Reports free heap, minimum free heap, sampling interval, Wi-Fi RSSI,
 * and LittleFS buffer usage without excessive Serial logging.
 */
void handleResourceDiagnostics() {
  const unsigned long now = millis();
  if (now - lastDiagnosticsMs < DIAGNOSTICS_INTERVAL_MS) {
    return;
  }
  lastDiagnosticsMs = now;

  const StorageStats st = storageBuffer.getStats();
  Serial.print(F("[DIAG] Heap="));
  Serial.print(ESP.getFreeHeap());
  Serial.print(F(" B (min="));
  Serial.print(ESP.getMinFreeHeap());
  Serial.print(F(" B) | Interval="));
  Serial.print(SAMPLING_INTERVAL_MS);
  Serial.print(F(" ms | WiFi="));
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print(WiFi.RSSI());
    Serial.print(F(" dBm"));
  } else {
    Serial.print(F("OFFLINE"));
  }
  Serial.print(F(" | LittleFS="));
  Serial.print(st.usedBytes);
  Serial.print(F("/"));
  Serial.print(st.totalBytes);
  Serial.print(F(" B (pendingTotal="));
  Serial.print(st.pendingRecords);
  Serial.print(F(", mqtt="));
  Serial.print(st.pendingMqttRecords);
  Serial.print(F(", https="));
  Serial.print(st.pendingHttpsRecords);
  Serial.println(F(")"));
}

void loop() {
  handleWifi();
  handleSensorsAndBuffering();

  const bool wifiConnected = (WiFi.status() == WL_CONNECTED);
  const bool sntpSynced = (time(nullptr) >= StorageBuffer::MIN_VALID_EPOCH_SEC);
  mqttPublisher.loop(wifiConnected, sntpSynced);
  httpsClient.loop(wifiConnected, sntpSynced);
  handleResourceDiagnostics();

  // Yield to FreeRTOS idle task to reduce active CPU power draw between ticks
  delay(10);
}
