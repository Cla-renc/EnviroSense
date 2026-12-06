# EnviroSense — Final Physical ESP32 Hardware Testing Procedure & Evaluation Template

> **Status:** Prepared for final physical integration testing. No hardware measurements have been recorded yet.

---

## 1. Hardware & Network Prerequisites

- **Microcontroller:** ESP32 DevKit
- **Sensors:**
  - **DHT22** (Temperature & Relative Humidity): `VCC → 3.3V`, `DATA → GPIO4` (with `4.7 kΩ–10 kΩ` pull-up if using a bare 4-pin sensor), `GND → GND`
  - **BH1750 (GY-302)** (Ambient Light): `VCC → 3.3V`, `GND → GND`, `SDA → GPIO21`, `SCL → GPIO22` (`ADDR` unconnected or `GND` for `0x23`)
- **Wi-Fi Network:** Redmi phone hotspot set to **2.4 GHz** band (ESP32 does not support 5 GHz).
- **Cloud Prerequisites:**
  1. Apply the updated [backend/supabase/schema.sql](./backend/supabase/schema.sql) (including RLS & indexes) in Supabase SQL Editor.
  2. Deploy `backend/` to a public HTTPS host on port `443` (or test MQTT over TLS + local backend for MQTT-only while HTTPS requires a public `https://` URL).

---

## 2. Step-by-Step Physical Testing Procedure

1. **Inspect Wiring & Power Supply**
   - Unplug USB from ESP32. Verify `3.3V` and `GND` rails are not shorted and all 7 sensor wires match the pin table above.
2. **Prepare Firmware & `secrets.h`**
   - Open `firmware/envirosense_sensors/secrets.h` and verify:
     - `WIFI_SSID` and `WIFI_PASSWORD` match your 2.4 GHz Redmi hotspot.
     - `MQTT_BROKER_URI` (`"mqtts://broker.hivemq.com:8883"`) and `MQTT_TOPIC` (`"envirosense/clarence_01/indoor/room01/environment"`).
     - `HTTPS_API_URL` is set to your deployed `https://<domain>/api/readings` endpoint.
   - Verify `certs.h` contains `ISRG Root X1` (or your HTTPS host's Root CA).
3. **Upload Final Firmware**
   - Open `firmware/envirosense_sensors/envirosense_sensors.ino` in Arduino IDE.
   - Select **Tools → Board → ESP32 Dev Module** and your **COM** port.
   - Click **Upload** (hold **BOOT** if `Connecting...` stalls).
4. **Open Serial Monitor at `115200 baud`**
   - Press **EN / RST** on the ESP32 and observe the boot banner.
5. **Confirm Both Sensor Readings**
   - Expected: `[INIT] DHT22 configured on GPIO4`, `[INIT] BH1750 detected at I2C address 0x23`, and `Sample #... | Temp=... C | Humidity=... % | Light=... lx` every `5000 ms`.
6. **Confirm Wi-Fi Connection & IP Address**
   - Expected: `[WIFI] Connected successfully.`, `Status : WL_CONNECTED`, valid `Local IP`, and `RSSI` in dBm.
7. **Confirm MQTT Connection & Publication**
   - Expected: `[MQTT] TLS connection established (port 8883, cert & hostname verified).`, `[MQTT] Published QoS 1 (msg_id=...)`, and `[MQTT] PUBACK ... -> MQTT cursor advanced`.
8. **Confirm HTTPS Transmission & API Response**
   - Expected: `[HTTPS] 201 Created -> Confirmed in Supabase` or `[HTTPS] 409 Idempotent Duplicate -> Verified already stored` (when MQTT stored the sample first).
9. **Confirm Readings Appear in Supabase**
   - Open **Supabase Dashboard → Table Editor → `environmental_readings`** and verify rows with `ESP32_01_B..._S...`, `temperature`, `humidity`, `light_intensity_lux`, `protocol`, and `recorded_at`.
   - Open `transmission_logs` and verify `SUCCESS` and `DUPLICATE` audit rows.
10. **Confirm Readings Appear in Live Dashboard**
    - Start frontend (`npm run dev`), open **Settings**, select **Live Cloud API**, verify `API Base URL`, and click **Test Connection**.
    - Open **Overview**, **Live Monitoring**, **Historical Data**, **Analytics**, **Alerts**, and **Device Status** and confirm live readings update every 5 seconds.
11. **Disconnect Wi-Fi to Test Local Buffering**
    - Turn off the Redmi hotspot for ~60 seconds.
    - Expected: Serial Monitor logs `[WIFI][WARN] Disconnected`, sensors continue sampling every `5s`, and `pendingTotal` / `mqtt` / `https` counts increase in LittleFS.
12. **Restore Wi-Fi to Test Reconnection & Buffer Draining**
    - Turn the Redmi hotspot back on.
    - Expected: Wi-Fi reconnects automatically, SNTP syncs, MQTT & HTTPS drain the backlog FIFO, and `pendingTotal` returns to `0`.
13. **Restart ESP32 to Test Recovery of Unsent Records**
    - Turn hotspot off, let 3–5 samples buffer, press **EN / RST**, then turn hotspot back on.
    - Expected: Boot log shows `[STORAGE] LittleFS mounted (... bootSeq=<incremented>, pendingTotal=3..5)`, no duplicate `sample_id`s, and all buffered records drain cleanly.
14. **Record Actual Test Results**
    - Complete the evaluation table below using observed measurements only.

---

## 3. Evaluation & Test Results Template

| # | Evaluation Metric | Expected Result | Actual Result | Status | Remarks |
|---|---|---|---|---|---|
| 1 | Sensor acquisition & accuracy (DHT22 & BH1750) | Valid °C, % RH, and lux every 5 s; no `INVALID` | | | |
| 2 | Sampling interval stability | Consistent ~5000 ms interval without blocking | | | |
| 3 | Wi-Fi connection & reconnection | Connects to 2.4 GHz hotspot; auto-reconnects after outage | | | |
| 4 | MQTT over TLS (`8883`) transmission | TLS + hostname verified; QoS 1 `PUBACK` received | | | |
| 5 | HTTPS over TLS (`443`) transmission | `201 Created` or verified `409` from `POST /api/readings` | | | |
| 6 | Cloud database insertion (Supabase) | Readings stored in `environmental_readings` + `transmission_logs` | | | |
| 7 | Duplicate `sample_id` prevention | Exactly 1 row per `sample_id` across MQTT & HTTPS | | | |
| 8 | Offline buffering & power-cycle recovery | Records retained in LittleFS offline & drained after reboot | | | |
| 9 | Live dashboard update delay | New readings appear on dashboard within ~5–10 s | | | |
| 10 | Power consumption strategy | Stable continuous operation with `WiFi.setSleep(true)` | | | |
| 11 | Heap & LittleFS flash usage (`[DIAG]`) | Stable `FreeHeap`/`MinFreeHeap`; `pending` drains to `0` | | | |
| 12 | Overall system reliability | End-to-end operation without crashes or data loss | | | |
