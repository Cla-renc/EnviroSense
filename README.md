# IoT-Based Indoor Environmental Monitoring Dashboard

A modern, responsive web dashboard for the university embedded systems project **"IoT-Based Indoor Environmental Monitoring System Using ESP32"**.

## Selected Technology Stack
- **React 19 + TypeScript**: Component-based UI with strict type safety for sensor telemetry.
- **Vite**: Fast development server and production bundler.
- **Tailwind CSS v4**: Responsive utility-first styling with a dark-blue, white, and light-grey IoT theme.
- **Recharts**: Interactive, responsive time-series charts with tooltips and legends.
- **Lucide React**: Crisp technical and environmental icons.

## Running Locally
1. Install dependencies:
   ```bash
   npm install
   ```
2. Start the development server:
   ```bash
   npm run dev
   ```
3. Open the local URL shown in the terminal (typically `http://localhost:5173`).

## Connecting to Your Real ESP32 Cloud Backend
By default, the dashboard runs in **Demo Data** mode (indicated by the amber `Demo Data` badge in the header) using realistic simulated readings in `src/data/mockTelemetry.ts`.

To connect your physical ESP32 cloud backend (MQTT + HTTPS + Supabase/PostgreSQL):
1. Copy `.env.example` to `.env.local`:
   ```env
   VITE_DATA_SOURCE=api
   VITE_API_BASE_URL=http://localhost:3001
   VITE_DEVICE_ID=ESP32_01
   ```
   Or switch between **Demo Data** and **Live Cloud API** directly from the **Settings** page in the dashboard.
2. Implement these REST endpoints on your backend server (`src/config/api.config.ts` & `src/services/telemetryService.ts`):
   - `POST /api/readings` (ESP32 ingestion endpoint)
   - `GET /api/readings/latest`
   - `GET /api/readings/history`
   - `GET /api/readings/analytics`
   - `GET /api/device/status`
3. Keep all database credentials, Supabase service keys, and MQTT broker passwords strictly on your backend server—never in frontend `VITE_*` environment variables.

---

## Phase 7: Cloud Processing, REST APIs & Live Dashboard Integration

### Architecture & Frontend-to-Backend Communication
- The React dashboard communicates exclusively with the Express REST API (`backend/`) over HTTP/HTTPS—never directly with Supabase.
- `SUPABASE_SERVICE_ROLE_KEY` and MQTT broker secrets remain strictly server-side in `backend/.env`.
- Default auto-refresh interval is **5 seconds** (configurable in **Settings**).
- If a background refresh fails temporarily in **Live** mode, previous valid readings remain visible with a non-blocking warning banner and **Retry** button.
- An empty database (`404` from `GET /api/readings/latest`) renders an empty-state message rather than crashing or substituting mock data.

### API Endpoints Used
| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Verifies Express server, Supabase database health, and MQTT subscriber state |
| `POST /api/readings` | ESP32 / simulation ingestion endpoint (`201 Created`, `409` duplicate, `400` validation) |
| `GET /api/readings/latest` | Latest & previous readings + DHT22/BH1750 sensor availability |
| `GET /api/readings/history` | Historical readings filtered by `deviceId`, `start` (`1h`/`24h`/`7d`/`30d`), `protocol`, and pagination |
| `GET /api/readings/analytics` | Time-series points and min/max/avg statistics for `1h`, `24h`, `7d`, `30d` |
| `GET /api/device/status` | Device Online/Offline status, MQTT/HTTPS health, and transmission counters |

### Demo Mode vs. Live Mode
- **Demo Mode (`VITE_DATA_SOURCE=mock`)**: Uses simulated telemetry from `src/data/mockTelemetry.ts` (`isMock: true`) for offline UI demonstrations.
- **Live Mode (`VITE_DATA_SOURCE=api`)**: Fetches real Supabase-backed records from `VITE_API_BASE_URL` (`isMock: false`). Never substitutes simulated data on API failure.

### Running Both Backend & Frontend Locally
1. **Start Backend** (from `backend/`):
   ```powershell
   npm --prefix backend run dev
   ```
2. **Start Frontend** (from project root):
   ```powershell
   npm run dev
   ```
3. **Verify Cloud Records on Dashboard**:
   - In **Settings**, select **Live Cloud API**, confirm `VITE_API_BASE_URL` (e.g. `http://localhost:3001`), and click **Test Connection** (verifies `/api/health` + `/api/device/status`).
   - Run a backend simulation (`npm --prefix backend run test:https` or `npm --prefix backend run test:mqtt`) and confirm the new reading appears in **Overview**, **Live Monitoring**, **Historical Data**, and **Analytics** within 5 seconds.

---

## Phase 8: System Integration, Power/Resource Strategy & Assignment Mapping

### Power Management & Resource Diagnostics
- **Power Strategy**: Continuous active operation with **Wi-Fi Modem Sleep** (`WiFi.setSleep(true)`) and non-blocking `delay(10)` FreeRTOS idle yields between `5 s` samples. Deep sleep was intentionally **not** used because 5-second sampling with persistent MQTT TLS (`8883`), SNTP, and dual-protocol LittleFS draining would incur repeated Wi-Fi/TLS handshake energy penalties.
- **Resource Monitoring**: `handleResourceDiagnostics()` logs `[DIAG]` every `30 s` with `ESP.getFreeHeap()`, `ESP.getMinFreeHeap()`, `SAMPLING_INTERVAL_MS`, `WiFi.RSSI()`, and LittleFS `used/total` + `pendingTotal/mqtt/https` counts.

### Assignment Requirement Coverage
| Requirement | Implementation |
|---|---|
| Sensor acquisition & edge validation | DHT22 (`GPIO4`) + BH1750 (`GPIO21`/`GPIO22`), range checks in `envirosense_sensors.ino` |
| Local storage & offline buffering | LittleFS JSONL log + dual byte-offset cursors (`storage_buffer.cpp`) |
| Power & resource utilization | `WiFi.setSleep(true)`, FreeRTOS idle yield, 30 s `[DIAG]` heap/flash telemetry |
| Two edge-to-cloud protocols | MQTT over TLS (`8883`, QoS 1) + HTTPS over TLS (`443`, `POST /api/readings`) |
| Cloud storage & integrity | Supabase `environmental_readings` (`UNIQUE(sample_id)`), `device_status`, `transmission_logs`, RLS enabled |
| REST APIs & live dashboard | Express API + React 19 dashboard with Demo/Live modes, 5 s polling, history, analytics, alerts |

### Final Software Verification Results (Before Physical Hardware Test)
- **Combined Vitest Run** (`telemetryService.test.ts`, `bufferSimulation.test.ts`, `mqttIntegration.test.ts`, `httpsCoordination.test.ts`, `cloudIntegrity.test.ts`, `endToEndPipeline.test.ts`): **29/29 passed**.
- **Backend Test Suite** (`npm --prefix backend test`): **11/11 passed**.
- **Builds**: `npm run build` (**passed**, `1.62 s`) and `npm --prefix backend run build` (**passed**).
- **Physical Hardware Procedure & Evaluation Template**: See [HARDWARE_TEST_PROCEDURE.md](./HARDWARE_TEST_PROCEDURE.md).
