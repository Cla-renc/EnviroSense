# EnviroSense ESP32 Firmware Documentation

This directory contains the incremental ESP32 firmware for **EnviroSense** (DHT22 + BH1750 environmental monitoring) and its software-level buffering simulation tests.

## Architecture Overview (Phases 1–3)

- **Phase 1 — Sensor Acquisition** (`envirosense_sensors.ino`):
  - **DHT22** on `GPIO4` (temperature in °C, relative humidity in %).
  - **BH1750 (GY-302)** on I2C (`SDA = GPIO21`, `SCL = GPIO22`, address `0x23`, ambient light in lux).
  - Configurable sampling interval (`SAMPLING_INTERVAL_MS = 5000`, clamped to `>= 2000 ms` for DHT22).
- **Phase 2 — Non-Blocking Wi-Fi** (`envirosense_sensors.ino`, `secrets.h`):
  - 4-state non-blocking Wi-Fi state machine (`IDLE`, `CONNECTING`, `CONNECTED`, `BACKOFF`) with `15s` timeout and `5s` retry backoff.
  - Credentials isolated in `secrets.h` (excluded from Git via `.gitignore`).
- **Phase 3 (Hardened) — LittleFS Offline Storage & Buffering** (`storage_buffer.h`, `storage_buffer.cpp`):
  - Persists validated readings in ESP32 flash memory using **LittleFS** with an append-only JSONL log and a persisted byte-offset FIFO cursor.

---

## How LittleFS Works in EnviroSense

1. **Safe Mounting (`LittleFS.begin(false)`)**:
   - Mounted at boot with `formatOnFail = false`.
   - If LittleFS fails to mount, the firmware **never** auto-formats the partition, protecting any previously buffered readings from accidental erasure.
2. **Directory & Files**:
   - `/buffer/readings.jsonl` — Append-only **JSON Lines (JSONL)** buffer (one JSON object per line).
   - `/buffer/read_offset.txt` — Persisted byte offset of the next unacknowledged record in `readings.jsonl` (updated atomically via `/buffer/read_offset.tmp` + `rename`).
   - `/buffer/boot_seq.txt` — Persisted monotonic boot counter, incremented **once per boot** to guarantee globally unique `sample_id` values across reboots even when offline.
   - `/buffer/readings.tmp` — Temporary file used only for threshold compaction (`>= 64 KB` dead prefix) or boot recovery of corrupted trailing lines.

---

## Timestamp Strategy (Prolonged Offline & Pre-SNTP)

EnviroSense **never** fabricates a `1970-01-01` calendar date when SNTP is unsynced:

1. **SNTP Synced at Capture**:
   - `timestamp` is stored as real UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SSZ`).
2. **Captured Before SNTP Sync (Same Boot)**:
   - Stored with `"timestamp":null` plus `"boot_seq"` and `"uptime_ms"`.
   - Once SNTP syncs later in the same boot, `resolveTimestampForTransmission()` computes the exact UTC timestamp retroactively from `nowSec - ((currentUptimeMs - capturedUptimeMs) / 1000)` **without** modifying `sample_id` or rewriting flash.
3. **Prolonged Offline Across Multiple Reboots (No SNTP)**:
   - Because `millis()` resets across power cycles and the ESP32 lacks a battery-backed RTC, exact wall-clock time for a prior boot cannot be known.
   - `serializeForTransmission()` **omits** the `timestamp` field (valid per `incomingReadingSchema` in `backend/src/types/telemetry.ts`, where `timestamp` is `.optional()`), allowing the backend to record ingestion time cleanly while preserving `sample_id`, `device_id`, `temperature`, `humidity`, and `light_intensity_lux`.

---

## Flash-Efficient FIFO & Power-Loss Recovery

- **$O(1)$ Peek & Cursor-Based ACK**:
  - `peekNextRecord()` seeks directly to `readOffset` in `/buffer/readings.jsonl` and reads one line.
  - `acknowledgeRecord(sampleId)` advances `readOffset` in `/buffer/read_offset.txt` instead of rewriting the entire `readings.jsonl` on every ACK (eliminating $O(N^2)$ flash writes).
  - When the queue is fully drained, `readings.jsonl` is simply removed (`LittleFS.remove`) and `readOffset` is reset to `0`.
  - If `readOffset` reaches `COMPACT_THRESHOLD_BYTES` (`64 KB`) or `bufferFull` triggers while `readOffset > 0`, `compactFile()` reclaims the dead prefix space in one pass.
- **Power-Loss Safety**:
  - If power fails mid-append, `recoverAndCountRecords()` strips any truncated trailing line on boot while keeping all valid records.
  - If power fails during an ACK cursor update, `read_offset.txt` retains the previous offset (at-least-once delivery, safely deduplicated by `sample_id` on the backend).
- **Trade-Off**:
  - Acknowledged bytes at the head of `readings.jsonl` temporarily occupy flash until the queue drains or reaches `64 KB`, which is automatically reclaimed before `bufferFull` rejects any new sample.

---

## Storage Capacity & Resource Limits

- `MAX_BUFFER_BYTES = 512 KB` (`524,288` bytes)
- `MAX_BUFFERED_RECORDS = 3,000` records
- `MIN_FREE_FLASH_BYTES = 32 KB` safety reserve for LittleFS wear-leveling and compaction
- When capacity is genuinely full of unsent records, `bufferFull` is flagged and new writes are refused without silently deleting any unsent records.

---

## Software-Level Tests Performed

Command:
```powershell
.\backend\node_modules\.bin\vitest.cmd run firmware/tests/bufferSimulation.test.ts
```

Observed results: **8/8 tests passed** (`305 ms`):
1. LittleFS initialization & mount-failure preservation (no auto-format).
2. JSONL serialization & FIFO `peekNextRecord()` without deletion.
3. Offline retention across reboots & cursor persistence across partial ACKs.
4. Boot recovery from simulated partial/corrupted trailing JSON line.
5. Full-storage protection (no silent deletion of unsent records).
6. Unique `sample_id` generation across reboots & duplicate `sample_id` rejection.
7. Timestamp strategy: zero `1970` dates, accurate same-boot SNTP backfill, and omitted `timestamp` for prior-boot unsynced records passing `incomingReadingSchema`.
8. Flash-efficient FIFO cursor: `0` full-file rewrites across 9 ACKs and clean `readings.jsonl` removal when drained.

---

## Phase 4 — MQTT Communication over TLS (Port 8883)

### Architecture & Library Choice
- **Library**: `esp_mqtt_client` (`<mqtt_client.h>`), built directly into the Arduino-ESP32 core (zero external library installation required; supports both ESP-IDF v4 / Arduino-ESP32 2.x and ESP-IDF v5 / Arduino-ESP32 3.x).
- **Why not `PubSubClient`?**: `PubSubClient` only supports QoS 0 publishing and cannot receive `PUBACK` confirmations. `esp_mqtt_client` provides native TLS, hostname verification, asynchronous QoS 1 `PUBACK` events (`MQTT_EVENT_PUBLISHED`), and built-in reconnect backoff.

### Broker Configuration & TLS Certificate Handling
- **Broker URI**: `mqtts://broker.hivemq.com:8883` (configured in `secrets.h` / `secrets.example.h`, never hardcoded in `.ino` or `.cpp`).
- **Topic**: `envirosense/clarence_01/indoor/room01/environment`
- **TLS Verification**:
  - Uses `ISRG Root X1` (Let's Encrypt Root CA, valid until `2035-06-04`) stored in `certs.h` (`MQTT_ROOT_CA_PEM`).
  - `skip_cert_common_name_check = false` enforces full server certificate + hostname verification.
  - MQTT connection waits until **both** Wi-Fi is connected **and** SNTP UTC time is synced (`time(nullptr) >= 1700000000`), preventing false certificate-expiration errors at boot.

### Public Broker Suitability & Recommended Alternative
- `broker.hivemq.com` is a **public, unauthenticated evaluation broker** with no SLA, no data privacy (any client can subscribe), and shared rate limits. It is suitable only for initial connectivity smoke tests.
- **Recommended for academic development & prototype demos**: **HiveMQ Cloud Serverless (free tier)** (`mqtts://<cluster>.s1.eu.hivemq.cloud:8883`) with TLS + username/password credentials configured in `secrets.h`, or a self-hosted **Mosquitto** broker with Let's Encrypt TLS + ACLs.

### QoS 1, Offline Buffer Integration & PUBACK Limitations
1. `MqttPublisher::loop()` checks `storageBuffer.peekNextRecord()` when connected and rate-limited (`1000 ms` minimum between publishes).
2. Publishes one record at a time with **QoS 1** (`publishState_ = AWAITING_PUBACK`), preventing concurrent duplicate publishing of the same head record.
3. Calls `storageBuffer.acknowledgeRecord(sampleId)` **only** when `MQTT_EVENT_PUBLISHED` (`PUBACK`) arrives for the matching `msg_id`.
4. On disconnect or `10 s` `PUBACK` timeout, the record remains in LittleFS for retry.
5. **Important Limitation**: MQTT `PUBACK` confirms **broker-level receipt only**, not end-to-end persistence in Supabase. `MqttPublisher::onBackendAckReceived()` is provided as the hook for future application-level ACK confirmation (or Phase 5 HTTPS `201`/`409` confirmation).

### Phase 4 Software Test Results
Command:
```powershell
.\backend\node_modules\.bin\vitest.cmd run firmware/tests/bufferSimulation.test.ts firmware/tests/mqttIntegration.test.ts
```
Result: **12/12 tests passed** (`8` Phase 3 tests + `4` Phase 4 tests covering `ISRG Root X1` PEM validation, FIFO QoS 1 + PUBACK gating, timeout/disconnect retention, and `MqttSubscriberService` validation/deduplication).

---

## Phase 5 — HTTPS Communication over TLS (Port 443) & Dual-Protocol Coordination

### Public HTTPS Endpoint Requirement
- The local backend (`backend/.env.example`) runs on `http://localhost:3001`, which is **not reachable** from a physical ESP32 over the internet.
- To enable physical ESP32 HTTPS delivery, deploy `backend/` behind a TLS-terminating host on port `443` (e.g., Render, Railway, Fly.io, Google Cloud Run, or Nginx/Caddy with Let's Encrypt), and set `HTTPS_API_URL` in `secrets.h` to `https://<your-domain>/api/readings`.
- `HttpsClient` explicitly rejects `localhost`, `127.0.0.1`, plain `http://`, and unconfigured placeholder URLs.

### HTTPS Architecture & TLS Validation
- **Libraries**: `WiFiClientSecure` + `HTTPClient` (built into Arduino-ESP32 core).
- **TLS Verification**: `secureClient.setCACert(HTTPS_ROOT_CA_PEM)` in `certs.h` (defaults to `ISRG Root X1`; never uses `setInsecure()`). Waits for both Wi-Fi and SNTP UTC time sync before connecting.
- **Timeouts & Backoff**: `5 s` connect/request timeout; exponential backoff (`5 s` → `10 s` → `20 s` → `60 s` max) on `429`, `5xx`, or network/TLS errors.

### Endpoint, Payload & HTTP Status Handling
- **Endpoint**: `POST /api/readings` (`Content-Type: application/json`, optional `Authorization: Bearer <HTTPS_API_KEY>`).
- **Payload**: Exact `incomingReadingSchema` fields (`sample_id`, `device_id`, `temperature`, `humidity`, `light_intensity_lux`, optional `timestamp`).
- **Status Codes**:
  - `201 Created`: Confirmed stored in Supabase → advances HTTPS cursor.
  - `409 Conflict`: Verifies response JSON contains `"Duplicate reading"` and matching `"sample_id"` → confirms already stored (e.g., by MQTT) → advances HTTPS cursor idempotently.
  - `400 Bad Request`: Logs error, retains record for diagnosis, backs off.
  - `401 / 403`: Auth failure → logs error (without secrets), retains record, backs off.
  - `404 Not Found`: Wrong URL → logs error, retains record, backs off.
  - `429 / 500–599 / Timeout`: Retains record and retries with exponential backoff.

### Persistent Per-Protocol Coordination (MQTT + HTTPS)
- `StorageBuffer` now maintains two independent persisted cursors:
  - `/buffer/mqtt_offset.txt` (advanced on MQTT QoS 1 `PUBACK`)
  - `/buffer/https_offset.txt` (advanced on HTTPS `201` or verified `409`)
- A buffered record is removed from `/buffer/readings.jsonl` **only** once **both** `mqttOffset` and `httpsOffset` have passed it (`min(mqttOffset, httpsOffset)` compaction).
- **Delivery Guarantees & Limitations**:
  - MQTT `PUBACK` confirms broker receipt only; HTTPS `201`/`409` confirms Supabase persistence.
  - Supabase's `UNIQUE(sample_id)` constraint prevents duplicate database rows even when both MQTT and HTTPS deliver the same `sample_id`.
  - If one protocol is permanently disabled or its endpoint is unconfigured, records remain retained until both cursors advance.

### Phase 5 Software & Regression Test Results
- Firmware Phase 3–5 suite (`bufferSimulation.test.ts` + `mqttIntegration.test.ts` + `httpsCoordination.test.ts`): **16/16 passed**.
- Backend regression suite (`npm --prefix backend test`): **5/5 passed**.
