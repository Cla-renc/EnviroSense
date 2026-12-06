# EnviroSense Cloud Backend

Cloud backend for **"Design and Implementation of an IoT-Based Indoor Environmental Monitoring System Using ESP32"**.

Built with **Node.js**, **Express.js**, **TypeScript**, **Supabase PostgreSQL**, and **MQTT.js** to ingest telemetry from ESP32 (`DHT22` + `BH1750`) over both **MQTT** and **HTTPS** and serve the **EnviroSense** React dashboard.

---

## 1. Supabase PostgreSQL Setup
1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New Query** in your Supabase Dashboard.
3. Copy and run the entire contents of [`supabase/schema.sql`](./supabase/schema.sql). This creates:
   - `environmental_readings` (with `UNIQUE (sample_id)` to prevent duplicate records)
   - `device_status` (tracks `ESP32_01` Online/Offline state, MQTT/HTTPS health, and transmission counts)
   - `transmission_logs` (audit trail for successes, duplicates, and validation/storage errors)
4. Go to **Project Settings → API** and copy:
   - **Project URL** (`SUPABASE_URL`)
   - **service_role secret key** (`SUPABASE_SERVICE_ROLE_KEY`) — *keep this strictly in `backend/.env`, never in the frontend!*

---

## 2. MQTT Broker Setup
For academic prototyping without a paid broker subscription, this project supports **HiveMQ's public TLS MQTT broker** (`mqtts://broker.hivemq.com:8883`, no username/password required), or any private/local Mosquitto/HiveMQ/EMQX broker:
- **Broker URL**: `mqtts://broker.hivemq.com:8883` (TLS) or `mqtt://broker.hivemq.com:1883`
- **Topic**: `indoor/room01/environment` (default in `.env.example`; on shared public brokers, use a distinctive topic such as `envirosense/clarence_01/indoor/room01/environment` via `MQTT_TOPIC` in `backend/.env`)
- **Payload JSON format**:
  ```json
  {
    "sample_id": "ESP32_01_000001",
    "device_id": "ESP32_01",
    "temperature": 25.3,
    "humidity": 50.4,
    "light_intensity_lux": 510,
    "timestamp": "2026-12-06T08:30:00Z"
  }
  ```
- **Required Environment Variables (`backend/.env`)**:
  - `MQTT_ENABLED=true`
  - `MQTT_BROKER_URL=mqtts://broker.hivemq.com:8883`
  - `MQTT_USERNAME=` *(leave blank for public broker)*
  - `MQTT_PASSWORD=` *(leave blank for public broker)*
  - `MQTT_TOPIC=envirosense/clarence_01/indoor/room01/environment`
  - `MQTT_QOS=1`
- If you want to test HTTP endpoints before setting up an MQTT broker, set `MQTT_ENABLED=false` in `backend/.env`.

> **Security Limitations of Public MQTT Brokers:**
> Public brokers like `broker.hivemq.com` are shared by anyone on the internet and do not enforce topic access control (ACL) or client authentication. Always use a distinctive project topic, **never** publish credentials, Supabase keys, or personal data over MQTT, and migrate to a private authenticated broker (e.g., Mosquitto with TLS + ACLs or a managed private cluster) for production deployment.

---

## 3. Starting the Backend
1. Copy the example environment file:
   ```powershell
   cd backend
   Copy-Item .env.example .env
   ```
2. Fill in `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and your MQTT settings in `backend/.env`.
3. Install dependencies and start in development mode:
   ```powershell
   npm install
   npm run dev
   ```
   The backend listens on `http://localhost:3001` by default.

---

## 4. Connecting the Existing React Dashboard
1. In the root `EnviroSense/` folder, copy `.env.example` to `.env.local`:
   ```env
   VITE_DATA_SOURCE=api
   VITE_API_BASE_URL=http://localhost:3001
   VITE_DEVICE_ID=ESP32_01
   ```
   *(Or open the **Settings** page in the dashboard UI and switch from **Demo Data** to **Live Cloud API**.)*
2. Start the frontend in the root `EnviroSense/` folder:
   ```powershell
   npm run dev
   ```

---

## 5. Testing MQTT and HTTPS Independently
All simulated test scripts clearly tag `sample_id` with `TEST_HTTPS_*` or `TEST_MQTT_*` so test data is never confused with physical ESP32 hardware.

- **Test HTTPS ingestion (`POST /api/readings` + duplicate check)**:
  ```powershell
  npm run test:https
  ```
- **Test MQTT ingestion (publishes to `MQTT_TOPIC`)**:
  ```powershell
  npm run test:mqtt
  ```
- **Run automated unit & API integration tests**:
  ```powershell
  npm test
  ```

---

## 6. REST API Reference
| Method | Endpoint | Description |
| --- | --- | --- |
| `POST` | `/api/readings` | Ingest a validated ESP32 reading over HTTPS (`201 Created`, `400` on invalid payload, `409` on duplicate `sample_id`). |
| `GET` | `/api/readings/latest?deviceId=ESP32_01` | Returns the latest and previous reading plus sensor status (`404` if no readings exist yet). |
| `GET` | `/api/readings/history?deviceId=ESP32_01&page=1&limit=100&protocol=MQTT&start=...&end=...` | Paginated historical readings with optional date range & protocol filters. |
| `GET` | `/api/readings/analytics?deviceId=ESP32_01&range=24h` | Time-series points and min/max/avg stats for `1h`, `24h`, `7d`, or `30d`. |
| `GET` | `/api/device/status?deviceId=ESP32_01` | Real `ESP32_01` Online/Offline state, MQTT subscriber health, HTTPS status, and transmission counters. |
| `GET` | `/api/health` | Operational health check for the Express API, Supabase database, and MQTT subscriber. |

---

## 6. Phase 6 — Cloud Storage, Database Integrity & Security Review

### Supabase Database Structure & Constraints
- **`environmental_readings`**:
  - `UNIQUE (sample_id)` prevents duplicate rows across MQTT/HTTPS retries and simultaneous delivery.
  - `CHECK` constraints enforce physical sensor bounds (`temperature` `-40..85`, `humidity` `0..100`, `light_intensity_lux` `0..100000`, `protocol IN ('MQTT','HTTPS')`).
- **`device_status`**:
  - Tracks `ESP32_01` connectivity, `mqtt_status`, `https_status`, `successful_transmissions`, and `failed_transmissions`.
- **`transmission_logs`**:
  - Records `SUCCESS`, `DUPLICATE`, and `FAILED` outcomes per `protocol` and `sample_id` without exposing any secrets.

### Database Indexes & Query Performance
- `environmental_readings_sample_id_key` (unique): $O(\log N)$ duplicate detection on `INSERT` and `23505` conflict checks.
- `idx_readings_device_recorded_at (device_id, recorded_at DESC)`: Accelerates `/api/readings/latest`, `/api/readings/history`, and `/api/readings/analytics`.
- `idx_readings_recorded_at (recorded_at DESC)` & `idx_readings_protocol (protocol)`: Supports time-window and protocol-filtered queries.
- `idx_tx_logs_created_at (created_at DESC)`, `idx_tx_logs_sample_id (sample_id)`, and `idx_tx_logs_protocol_outcome (protocol, outcome, created_at DESC)`: Accelerates audit-trail lookups by sample, protocol, and outcome.

### MQTT & HTTPS Ingestion Coordination
- **MQTT-first or HTTPS-first**: The first path inserts the row (`SUCCESS` log); the second path hits PostgreSQL `23505` (`DUPLICATE` log) and returns `409 Conflict` (HTTPS) or ignores idempotently (MQTT).
- **Simultaneous delivery**: `UNIQUE (sample_id)` guarantees atomic serialization inside PostgreSQL—exactly one row is inserted.
- **Database outage**: Non-`23505` errors throw and return HTTP `500` (never `409`), ensuring the ESP32 retains buffered records until storage is confirmed.

### Row Level Security (RLS) & Credential Separation
- `supabase/schema.sql` enables **RLS** (`ALTER TABLE ... ENABLE ROW LEVEL SECURITY`) on `environmental_readings`, `device_status`, and `transmission_logs` with no `anon`/`authenticated` policies, blocking direct PostgREST access.
- Only the Express backend holds `SUPABASE_SERVICE_ROLE_KEY` (server-side in `backend/.env`), which bypasses RLS. The React frontend (`src/`) never accesses Supabase directly.

### Cloud Retrieval Endpoints
- `GET /api/readings/latest` — Latest and previous readings + sensor health.
- `GET /api/readings/history` — Paginated historical readings (`page`, `limit`, `start`, `end`, `protocol`).
- `GET /api/readings/analytics` — Time-series points and min/max/avg stats (`1h`, `24h`, `7d`, `30d`).
- `GET /api/device/status` — Device Online/Offline state, MQTT/HTTPS health, and transmission counters.

### Phase 6 Software & Regression Test Results
- Firmware + Phase 6 suite (`bufferSimulation.test.ts`, `mqttIntegration.test.ts`, `httpsCoordination.test.ts`, `cloudIntegrity.test.ts`): **21/21 passed**.
- Backend suite (`npm --prefix backend test` — `api.test.ts` + `cloudIntegrity.test.ts`): **10/10 passed**.
- Backend TypeScript build (`npm --prefix backend run build`): **passed**.
