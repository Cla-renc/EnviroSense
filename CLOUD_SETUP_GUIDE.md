# EnviroSense – Cloud Setup & Integration Guide

**Project:** *EnviroSense – IoT-Based Indoor Environmental Monitoring System Using ESP32*

This guide walks you step by step through configuring **Supabase PostgreSQL** and **HiveMQ Cloud MQTT**, connecting the **Node.js + Express backend**, testing **HTTPS** and **MQTT** ingestion, and connecting the **React dashboard**.

> **Security Rule:** Never commit `.env` or `.env.local` to Git, and never place `SUPABASE_SERVICE_ROLE_KEY` or `MQTT_PASSWORD` in any frontend `VITE_*` variable.

---

## Part 1: Creating & Configuring Supabase (Cloud Database)

### 1.1 Create a Supabase Account and Project
1. Go to [https://supabase.com](https://supabase.com) and sign in (or create a free account).
2. Click **New Project**.
3. Choose your Organization, enter a **Project Name** (e.g., `envirosense-iot`), set a strong **Database Password** (save it somewhere safe), select a region close to you, and click **Create new project**.
4. Wait ~1–2 minutes for Supabase to provision your PostgreSQL database.

### 1.2 Execute the Database Schema (`schema.sql`)
1. In your Supabase project sidebar, click **SQL Editor** (the `</>` icon).
2. Click **New query**.
3. Open [`backend/supabase/schema.sql`](./backend/supabase/schema.sql) from this repository, copy its entire contents, and paste it into the SQL Editor.
4. Click **Run** (or press `Ctrl+Enter`).
5. Verify that it succeeds and creates three tables (check **Table Editor** in the left sidebar):
   - `environmental_readings` (has `UNIQUE (sample_id)` to prevent duplicate records, plus indexes on `(device_id, recorded_at DESC)`, `recorded_at DESC`, and `protocol`)
   - `device_status` (seeded with `ESP32_01` as `Offline` until real telemetry arrives)
   - `transmission_logs` (records `SUCCESS`, `FAILED`, and `DUPLICATE` events)

### 1.3 Obtain Your Supabase URL and Service-Role Key
1. In the Supabase sidebar, click **Project Settings** (gear icon) → **API**.
2. Copy:
   - **Project URL** (looks like `https://xxxxxxxxxxxx.supabase.co`) → this is `SUPABASE_URL`.
   - **service_role** key (under **Project API keys** → click **Reveal**) → this is `SUPABASE_SERVICE_ROLE_KEY`.

---

## Part 2: Creating & Configuring HiveMQ Cloud (MQTT Broker)

### 2.1 Create a HiveMQ Cloud Cluster
1. Go to [https://console.hivemq.cloud](https://console.hivemq.cloud) and sign up for a free account.
2. Create a **Serverless / Free Development Cluster** (if prompted, select a nearby region and click **Create Cluster**).
3. Wait until the cluster status shows **Running**.

### 2.2 Obtain Broker Hostname, Port, and Credentials
1. On your cluster's **Overview** tab, copy the **Cluster URL / Hostname** (e.g., `abc123def456.s1.eu.hivemq.cloud`) and note the **TLS MQTT Port**: `8883`.
   - Your `MQTT_BROKER_URL` will be:
     ```text
     mqtts://<your-cluster-hostname>:8883
     ```
2. Open the **Access Management** tab in your HiveMQ Cloud cluster.
3. Click **Add Credentials** (or **Create New Credentials**):
   - Create a username (e.g., `envirosense-backend`) and a strong password.
   - Grant **Publish & Subscribe** permissions (so both the backend subscriber and your test script/ESP32 can use it, or create separate credentials for the ESP32 later).
4. The backend subscribes to the topic:
   ```text
   indoor/room01/environment
   ```
   Incoming JSON messages on this topic are validated with Zod, stored in Supabase with `protocol = 'MQTT'`, and automatically reconnected if the broker connection drops.

---

## Part 3: Configuring Backend Environment Variables

1. Open a terminal in `EnviroSense/backend`:
   ```powershell
   cd backend
   Copy-Item .env.example .env
   ```
2. Open `backend/.env` in your editor and fill in your real values (`.env` is ignored by `.gitignore` so secrets will not be committed):
   ```env
   PORT=3001
   NODE_ENV=development
   CORS_ORIGIN=http://localhost:5173,http://127.0.0.1:5173
   DEVICE_OFFLINE_THRESHOLD_SEC=120

   SUPABASE_URL=https://your-project-ref.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key-here

   MQTT_ENABLED=true
   MQTT_BROKER_URL=mqtts://your-cluster-hostname.s1.eu.hivemq.cloud:8883
   MQTT_USERNAME=your-hivemq-username
   MQTT_PASSWORD=your-hivemq-password
   MQTT_TOPIC=indoor/room01/environment
   MQTT_CLIENT_ID=envirosense-backend-subscriber
   MQTT_QOS=1
   ```

---

## Part 4: Starting the Backend & Testing Cloud Storage

### 4.1 Start the Backend
In `EnviroSense/backend`:
```powershell
npm run dev
```
Look for:
- `EnviroSense Cloud Backend running on http://localhost:3001`
- `Supabase configured: Yes`
- `[MQTT] Connected to broker. Subscribing to "indoor/room01/environment"...`
- `[MQTT] Subscribed to "indoor/room01/environment" (QoS 1)`

Check operational health in a second terminal or browser:
```powershell
Invoke-RestMethod http://localhost:3001/api/health
```

### 4.2 Test HTTPS Ingestion + Duplicate Rejection
Run the HTTPS test script in `EnviroSense/backend`:
```powershell
npm run test:https
```
What this tests:
1. Sends a simulated `TEST_HTTPS_*` reading to `POST /api/readings` → expects `201 Created`.
2. Re-sends the exact same `sample_id` → expects `409 Conflict` (`Duplicate reading`).

To test invalid sensor data rejection (`400 Bad Request`):
```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3001/api/readings `
  -ContentType "application/json" `
  -Body '{"sample_id":"TEST_BAD_01","device_id":"ESP32_01","temperature":150,"humidity":-5,"light_intensity_lux":100}'
```

### 4.3 Test MQTT Ingestion (HiveMQ Cloud → Backend → Supabase)
Run the MQTT test script in `EnviroSense/backend`:
```powershell
npm run test:mqtt
```
In your backend terminal, you should see:
```text
[MQTT] Stored reading TEST_MQTT_... (ESP32_01): ...°C, ...%, ... lux
```

### 4.4 Verify Records in Supabase & API Endpoints
1. In **Supabase → Table Editor → `environmental_readings`**, confirm both the `HTTPS` and `MQTT` test rows appear.
2. In **Supabase → Table Editor → `device_status`**, confirm `ESP32_01` shows `Online`, `successful_transmissions` incremented, and `mqtt_status = 'Connected'`.
3. Verify the REST API read endpoints:
   - `http://localhost:3001/api/readings/latest?deviceId=ESP32_01`
   - `http://localhost:3001/api/readings/history?deviceId=ESP32_01`
   - `http://localhost:3001/api/device/status?deviceId=ESP32_01`

---

## Part 5: Connecting the EnviroSense Dashboard

1. In the root `EnviroSense/` folder, create `.env.local` from `.env.example`:
   ```powershell
   Copy-Item .env.example .env.local
   ```
2. Edit `.env.local`:
   ```env
   VITE_DATA_SOURCE=api
   VITE_API_BASE_URL=http://localhost:3001
   VITE_DEVICE_ID=ESP32_01
   ```
3. Start the frontend from `EnviroSense/`:
   ```powershell
   npm run dev
   ```
4. Open `http://localhost:5173` in your browser:
   - The header badge should change from **Demo Data** to **Live Cloud API**.
   - Temperature, Humidity, Light Intensity, Historical Data, Analytics, Alerts, and Device Status will now display live records from Supabase.
   - You can switch back to **Demo Data** anytime in **Settings** when demonstrating without live hardware or cloud connectivity.
