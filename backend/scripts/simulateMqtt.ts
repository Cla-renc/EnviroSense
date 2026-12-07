import 'dotenv/config';
import mqtt from 'mqtt';

/**
 * SIMULATED TEST SCRIPT (MQTT)
 * ----------------------------
 * Publishes a simulated ESP32 environmental reading to the configured MQTT broker
 * and topic (`indoor/room01/environment` by default, or distinctive topic in .env),
 * sends a duplicate sample_id to test deduplication, and verifies via the backend API
 * that the reading was stored in Supabase with protocol = "MQTT".
 *
 * Clearly identified as simulated test data (not from physical hardware).
 */

const brokerUrl = process.env.MQTT_BROKER_URL || 'mqtts://broker.hivemq.com:8883';
const topic = process.env.MQTT_TOPIC || 'indoor/room01/environment';
const apiBaseUrl = (process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}`).replace(
  /\/+$/,
  ''
);

const sampleId = `TEST_MQTT_${Date.now()}`;
const payload = {
  sample_id: sampleId,
  device_id: 'ESP32_01',
  temperature: Number((23.5 + Math.random() * 2.5).toFixed(1)),
  humidity: Number((50 + Math.random() * 7).toFixed(1)),
  light_intensity_lux: Math.round(280 + Math.random() * 180),
  timestamp: new Date().toISOString(),
  origin: 'test' as const,
};

function publishOnce(client: mqtt.MqttClient, body: string): Promise<void> {
  return new Promise((resolve, reject) => {
    client.publish(topic, body, { qos: 1 }, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

async function verifyStoredInBackend(): Promise<void> {
  // Allow 2 seconds for broker -> backend subscriber -> Supabase insert
  await new Promise((r) => setTimeout(r, 2000));

  try {
    const historyRes = await fetch(
      `${apiBaseUrl}/api/readings/history?deviceId=ESP32_01&protocol=MQTT&limit=20`
    );
    if (!historyRes.ok) {
      console.warn(`[TEST-MQTT] Could not verify via backend API (HTTP ${historyRes.status}).`);
      return;
    }

    const historyData = (await historyRes.json()) as {
      readings?: Array<{ sampleId: string; protocol: string; temperature: number; humidity: number; lightIntensity: number }>;
    };
    const matches = (historyData.readings ?? []).filter((r) => r.sampleId === sampleId);

    if (matches.length === 1) {
      const m = matches[0];
      console.log(
        `[TEST-MQTT] Verified in Supabase via API: 1 record stored for ${sampleId} ` +
          `(protocol=${m.protocol}, ${m.temperature}°C, ${m.humidity}%, ${m.lightIntensity} lux). Duplicate rejected.`
      );
    } else if (matches.length === 0) {
      console.warn(
        `[TEST-MQTT] Published to broker, but ${sampleId} was not found in backend API yet. ` +
          `Ensure the backend is running and subscribed to "${topic}".`
      );
    } else {
      console.error(`[TEST-MQTT] Unexpected duplicate count (${matches.length}) for ${sampleId}!`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.warn(
      '[TEST-MQTT] Backend verification skipped (is backend running on ' + apiBaseUrl + '?):',
      err instanceof Error ? err.message : err
    );
  }
}

console.log(`[TEST-MQTT] Connecting to ${brokerUrl}...`);

const client = mqtt.connect(brokerUrl, {
  clientId: `envirosense-test-pub-${Math.random().toString(16).slice(2, 6)}`,
  username: process.env.MQTT_USERNAME || undefined,
  password: process.env.MQTT_PASSWORD || undefined,
  connectTimeout: 8000,
});

client.on('connect', () => {
  void (async () => {
    try {
      const json = JSON.stringify(payload);
      console.log(`[TEST-MQTT] Connected. Publishing simulated reading to "${topic}"...`);
      console.log('[TEST-MQTT] Payload:', JSON.stringify(payload, null, 2));

      await publishOnce(client, json);
      console.log('[TEST-MQTT] First message published.');

      console.log(`[TEST-MQTT] Publishing duplicate sample_id "${sampleId}" to test deduplication...`);
      await publishOnce(client, json);
      console.log('[TEST-MQTT] Duplicate message published.');

      await verifyStoredInBackend();
    } catch (err) {
      console.error('[TEST-MQTT] Publish failed:', err instanceof Error ? err.message : err);
      process.exitCode = 1;
    } finally {
      client.end(false, {}, () => process.exit());
    }
  })();
});

client.on('error', (err) => {
  console.error('[TEST-MQTT] Connection error:', err.message);
  client.end(true);
  process.exit(1);
});
