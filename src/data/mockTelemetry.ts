import type {
  AnalyticsSummary,
  DemoScenario,
  DeviceStatus,
  LatestTelemetryResponse,
  SensorReading,
  TimeRange,
} from '../types/telemetry';

/**
 * MOCK / DEMO DATA MODULE
 * -----------------------
 * This file generates realistic sample telemetry for demonstration and UI development
 * when the physical ESP32 cloud backend is not connected.
 * It is completely isolated from the real REST API client in `telemetryService.ts`.
 */

function deterministicNoise(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function generateReadingAt(
  timestampMs: number,
  index: number,
  deviceId: string,
  scenario: DemoScenario
): SensorReading {
  const date = new Date(timestampMs);
  const hour = date.getHours() + date.getMinutes() / 60;

  // Diurnal indoor temperature (°C): cooler at 4 AM (~21.5°C), warmer at 3 PM (~26.2°C)
  const tempCycle = Math.sin(((hour - 9) / 24) * Math.PI * 2);
  let temperature = 23.8 + tempCycle * 2.1 + (deterministicNoise(index + 1) - 0.5) * 0.8;

  // Relative humidity (%): slightly higher at night, lower in afternoon
  let humidity = 56 - tempCycle * 6.5 + (deterministicNoise(index + 101) - 0.5) * 3.2;

  // Ambient light (lux): indoor room lighting + daylight window contribution
  let lightIntensity: number;
  if (hour >= 7 && hour <= 18) {
    const daylight = Math.sin(((hour - 7) / 11) * Math.PI);
    lightIntensity = 180 + daylight * 340 + (deterministicNoise(index + 201) - 0.5) * 45;
  } else if (hour > 18 && hour <= 22) {
    lightIntensity = 145 + (deterministicNoise(index + 201) - 0.5) * 30;
  } else {
    lightIntensity = 42 + (deterministicNoise(index + 201) - 0.5) * 20;
  }

  // Apply demo scenario overrides on the most recent points (index <= 3)
  if (index <= 2) {
    if (scenario === 'high_temp_humidity') {
      temperature = 31.8 + (deterministicNoise(index + 7) - 0.5) * 0.6;
      humidity = 75.4 + (deterministicNoise(index + 17) - 0.5) * 1.8;
    } else if (scenario === 'low_light') {
      lightIntensity = 48 + (deterministicNoise(index + 27) - 0.5) * 12;
    }
  }

  // ESP32 transmits primarily via MQTT, with periodic HTTPS API syncs
  const protocol = index % 5 === 0 ? 'HTTPS' : 'MQTT';

  return {
    id: `mock-${timestampMs}-${index}`,
    deviceId,
    timestamp: new Date(timestampMs).toISOString(),
    temperature: Number(Math.max(15, Math.min(45, temperature)).toFixed(1)),
    humidity: Number(Math.max(20, Math.min(95, humidity)).toFixed(1)),
    lightIntensity: Math.round(Math.max(5, Math.min(1200, lightIntensity))),
    protocol,
  };
}

export function generateMockHistory(
  count = 160,
  deviceId = 'ESP32_01',
  scenario: DemoScenario = 'normal'
): SensorReading[] {
  const now = Date.now();
  const intervalMs = 5 * 60 * 1000; // 5-minute intervals
  const readings: SensorReading[] = [];

  for (let i = 0; i < count; i++) {
    const ts = now - i * intervalMs;
    readings.push(generateReadingAt(ts, i, deviceId, scenario));
  }

  return readings;
}

export function getMockLatestTelemetry(
  deviceId = 'ESP32_01',
  scenario: DemoScenario = 'normal'
): LatestTelemetryResponse {
  const now = Date.now();
  // Round to nearest 10 seconds so live refreshes show realistic micro-variations
  const bucket = Math.floor(now / 10000) * 10000;
  const latest = generateReadingAt(bucket, 0, deviceId, scenario);
  const previous = generateReadingAt(bucket - 5 * 60 * 1000, 1, deviceId, scenario);

  const isOffline = scenario === 'device_offline';

  return {
    latest,
    previous,
    sensors: {
      dht: {
        name: 'DHT22 Temperature & Humidity',
        model: 'DHT22 / AM2302',
        status: isOffline ? 'Unavailable' : latest.temperature > 30 || latest.humidity > 70 ? 'Warning' : 'Available',
        lastReadAt: latest.timestamp,
        metrics: ['temperature', 'humidity'],
      },
      bh1750: {
        name: 'BH1750 Ambient Light Sensor',
        model: 'BH1750FVI (I2C)',
        status: isOffline ? 'Unavailable' : latest.lightIntensity < 100 ? 'Warning' : 'Available',
        lastReadAt: latest.timestamp,
        metrics: ['lightIntensity'],
      },
    },
    isMock: true,
  };
}

export function getMockAnalytics(
  range: TimeRange,
  deviceId = 'ESP32_01',
  scenario: DemoScenario = 'normal'
): AnalyticsSummary {
  const now = Date.now();
  const config: Record<TimeRange, { points: number; stepMs: number }> = {
    '1h': { points: 24, stepMs: 2.5 * 60 * 1000 },
    '24h': { points: 48, stepMs: 30 * 60 * 1000 },
    '7d': { points: 56, stepMs: 3 * 60 * 60 * 1000 },
    '30d': { points: 60, stepMs: 12 * 60 * 60 * 1000 },
  };

  const { points: pointCount, stepMs } = config[range];
  const points: SensorReading[] = [];

  for (let i = pointCount - 1; i >= 0; i--) {
    const ts = now - i * stepMs;
    points.push(generateReadingAt(ts, i, deviceId, scenario));
  }

  const temps = points.map((p) => p.temperature);
  const hums = points.map((p) => p.humidity);
  const lights = points.map((p) => p.lightIntensity);

  const calcStats = (arr: number[], decimals: number) => ({
    min: Number(Math.min(...arr).toFixed(decimals)),
    max: Number(Math.max(...arr).toFixed(decimals)),
    avg: Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(decimals)),
  });

  return {
    range,
    points,
    stats: {
      temperature: calcStats(temps, 1),
      humidity: calcStats(hums, 1),
      lightIntensity: calcStats(lights, 0),
    },
    isMock: true,
  };
}

export function getMockDeviceStatus(
  deviceId = 'ESP32_01',
  scenario: DemoScenario = 'normal'
): DeviceStatus {
  const now = Date.now();
  const isOffline = scenario === 'device_offline';
  const lastTx = new Date(now - (isOffline ? 18 * 60 * 1000 : 12 * 1000)).toISOString();
  const successful = 1428;
  const failed = isOffline ? 19 : 4;
  const total = successful + failed;

  return {
    deviceId,
    deviceName: 'Indoor Environmental Node (Lab 01)',
    firmwareVersion: 'v1.4.2-esp32',
    status: isOffline ? 'Offline' : 'Online',
    lastTransmissionAt: lastTx,
    lastProtocol: 'MQTT',
    wifi: {
      connected: !isOffline,
      ssid: 'University_IoT_Lab',
      rssiDbm: isOffline ? -92 : -58,
      ipAddress: isOffline ? '0.0.0.0' : '192.168.10.42',
    },
    mqtt: {
      status: isOffline ? 'Disconnected' : 'Connected',
      broker: 'mqtts://broker.envirosense.local:8883',
      topic: `envirosense/${deviceId.toLowerCase()}/telemetry`,
      qos: 1,
      lastPublishedAt: lastTx,
    },
    https: {
      status: isOffline ? 'Disconnected' : 'Connected',
      endpoint: '/api/readings',
      lastResponseCode: isOffline ? 504 : 201,
      lastRequestAt: new Date(now - (isOffline ? 20 * 60 * 1000 : 5 * 60 * 1000)).toISOString(),
    },
    transmissions: {
      successful,
      failed,
      successRatePercent: Number(((successful / total) * 100).toFixed(1)),
    },
    flashStorage: {
      usedKb: isOffline ? 412 : 128,
      totalKb: 1024,
      queuedRecords: isOffline ? 36 : 0,
    },
    isMock: true,
  };
}
