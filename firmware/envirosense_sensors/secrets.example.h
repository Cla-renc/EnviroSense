#pragma once

/**
 * EnviroSense - Secrets & Broker Configuration Template
 *
 * Copy this file to `secrets.h` in the same folder and fill in your actual
 * Wi-Fi and MQTT broker settings. `secrets.h` is excluded from Git.
 */

// Wi-Fi Credentials (2.4 GHz)
#define WIFI_SSID "YOUR_WIFI_SSID"
#define WIFI_PASSWORD "YOUR_WIFI_PASSWORD"

// MQTT over TLS Configuration
#define MQTT_BROKER_URI "mqtts://broker.hivemq.com:8883"
#define MQTT_TOPIC "envirosense/clarence_01/indoor/room01/environment"
#define MQTT_CLIENT_ID "envirosense-esp32-01"

// Optional broker authentication (leave empty for public test broker; required for HiveMQ Cloud)
#define MQTT_USERNAME ""
#define MQTT_PASSWORD ""

// HTTPS Backend API Configuration (Publicly reachable HTTPS endpoint on port 443)
// NOTE: http://localhost:3001 is NOT reachable from the ESP32 over the internet.
#define HTTPS_API_URL "https://YOUR_BACKEND_DOMAIN/api/readings"
#define HTTPS_API_KEY ""

// Optional shared device token matching backend ESP32_INGEST_TOKEN (leave empty if unused)
#define ESP32_DEVICE_TOKEN ""
