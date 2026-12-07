import 'dotenv/config';

/**
 * SIMULATED TEST SCRIPT (HTTPS)
 * -----------------------------
 * Sends a simulated ESP32 environmental reading to POST /api/readings.
 * Clearly identified as simulated test data (not from physical hardware).
 */

const apiBaseUrl = (process.env.API_BASE_URL || `http://localhost:${process.env.PORT || 3001}`).replace(
  /\/+$/,
  ''
);

const sampleId = `TEST_HTTPS_${Date.now()}`;
const payload = {
  sample_id: sampleId,
  device_id: 'ESP32_01',
  temperature: Number((24 + Math.random() * 2.5).toFixed(1)),
  humidity: Number((52 + Math.random() * 6).toFixed(1)),
  light_intensity_lux: Math.round(320 + Math.random() * 140),
  timestamp: new Date().toISOString(),
  origin: 'test' as const,
};

async function run() {
  console.log('[TEST-HTTPS] Sending simulated reading to', `${apiBaseUrl}/api/readings`);
  console.log('[TEST-HTTPS] Payload:', JSON.stringify(payload, null, 2));

  const res = await fetch(`${apiBaseUrl}/api/readings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const body = await res.json();
  console.log(`[TEST-HTTPS] Response (${res.status}):`, JSON.stringify(body, null, 2));

  // Verify duplicate sample_id protection
  console.log('[TEST-HTTPS] Re-sending same sample_id to verify duplicate protection...');
  const dupRes = await fetch(`${apiBaseUrl}/api/readings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const dupBody = await dupRes.json();
  console.log(`[TEST-HTTPS] Duplicate check (${dupRes.status}):`, JSON.stringify(dupBody, null, 2));
}

run().catch((err) => {
  console.error('[TEST-HTTPS] Error:', err);
  process.exit(1);
});
