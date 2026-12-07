import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/config/api.config.js';
import {
  getAnalyticsData,
  getDeviceStatus,
  getLatestTelemetry,
  getReadingsHistory,
} from '../../src/services/telemetryService.js';
import type { AppSettings } from '../../src/types/telemetry.js';
import { MqttSubscriberService } from '../src/mqtt/mqttSubscriber.js';
import { env } from '../src/config/env.js';
import type {
  AnalyticsResult,
  HistoryQueryOptions,
  HistoryResult,
  SaveReadingOptions,
  SaveReadingResult,
  TelemetryRepository,
} from '../src/repositories/telemetryRepository.js';
import { createApiRouter } from '../src/routes/apiRoutes.js';
import {
  classifyTelemetryOrigin,
  isTestSampleId,
  type CommunicationProtocol,
  type DashboardSensorReading,
  type IncomingReadingPayload,
  type ServiceHealth,
  type StoredDeviceStatusRow,
  type TelemetryOrigin,
  type TimeRange,
} from '../src/types/telemetry.js';

interface StoredRecordWithOrigin extends DashboardSensorReading {
  origin: TelemetryOrigin;
}

class OriginAwareTestRepository implements TelemetryRepository {
  public allStoredRows: StoredRecordWithOrigin[] = [];
  private sampleIds = new Set<string>();
  public offlineThresholdSec = 120;

  private deviceStatus: StoredDeviceStatusRow = {
    device_id: 'ESP32_01',
    device_name: 'Indoor Environmental Node (ESP32)',
    firmware_version: 'v1.0.0-esp32',
    status: 'Waiting for device data',
    last_successful_transmission: null,
    last_protocol: null,
    mqtt_status: 'Connected',
    mqtt_last_message_at: null,
    https_status: 'Connected',
    https_last_request_at: null,
    https_last_status_code: null,
    successful_transmissions: 0,
    failed_transmissions: 0,
    updated_at: new Date().toISOString(),
  };

  async saveReading(
    payload: IncomingReadingPayload,
    protocol: CommunicationProtocol,
    options?: SaveReadingOptions
  ): Promise<SaveReadingResult> {
    if (this.sampleIds.has(payload.sample_id)) {
      return { status: 'duplicate' };
    }
    this.sampleIds.add(payload.sample_id);

    const origin =
      options?.origin ?? classifyTelemetryOrigin(payload, env.ESP32_INGEST_TOKEN).origin;
    const recordedAt = payload.timestamp ?? new Date().toISOString();

    const reading: StoredRecordWithOrigin = {
      id: `row-${this.allStoredRows.length + 1}`,
      sampleId: payload.sample_id,
      deviceId: payload.device_id,
      timestamp: recordedAt,
      temperature: payload.temperature,
      humidity: payload.humidity,
      lightIntensity: payload.light_intensity_lux,
      protocol,
      origin,
    };
    this.allStoredRows.unshift(reading);

    // Only genuine physical ESP32 readings update device online status & last-seen
    if (origin === 'esp32') {
      this.deviceStatus.status = 'Online';
      this.deviceStatus.last_successful_transmission = recordedAt;
      this.deviceStatus.last_protocol = protocol;
      this.deviceStatus.successful_transmissions += 1;
    }

    return { status: 'inserted', reading };
  }

  async recordFailure(): Promise<void> {
    this.deviceStatus.failed_transmissions += 1;
  }

  private getGenuineRows(deviceId: string): StoredRecordWithOrigin[] {
    return this.allStoredRows.filter(
      (r) => r.deviceId === deviceId && r.origin === 'esp32' && !isTestSampleId(r.sampleId)
    );
  }

  async getLatestReadings(deviceId: string) {
    const filtered = this.getGenuineRows(deviceId).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
    );
    return { latest: filtered[0] ?? null, previous: filtered[1] ?? null };
  }

  async getHistory(options: HistoryQueryOptions): Promise<HistoryResult> {
    const filtered = this.getGenuineRows(options.deviceId);
    return {
      readings: filtered,
      pagination: { page: 1, limit: 100, total: filtered.length, totalPages: 1 },
    };
  }

  async getAnalytics(deviceId: string, range: TimeRange): Promise<AnalyticsResult> {
    const points = this.getGenuineRows(deviceId);
    const calc = (vals: number[]) =>
      vals.length === 0
        ? { min: 0, max: 0, avg: 0 }
        : {
            min: Math.min(...vals),
            max: Math.max(...vals),
            avg: Number((vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(1)),
          };
    return {
      range,
      points,
      stats: {
        temperature: calc(points.map((p) => p.temperature)),
        humidity: calc(points.map((p) => p.humidity)),
        lightIntensity: calc(points.map((p) => p.lightIntensity)),
      },
    };
  }

  async getDeviceStatus(): Promise<StoredDeviceStatusRow | null> {
    if (!this.deviceStatus.last_successful_transmission) {
      return { ...this.deviceStatus, status: 'Waiting for device data' };
    }
    const ageMs = Date.now() - new Date(this.deviceStatus.last_successful_transmission).getTime();
    return {
      ...this.deviceStatus,
      status: ageMs <= this.offlineThresholdSec * 1000 ? 'Online' : 'Offline',
    };
  }

  async updateMqttBrokerHealth(status: ServiceHealth): Promise<void> {
    this.deviceStatus.mqtt_status = status;
  }
}

function invokeRouter(
  router: ReturnType<typeof createApiRouter>,
  method: 'GET' | 'POST',
  url: string,
  body?: unknown,
  query: Record<string, string> = {}
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = {
      method,
      url,
      originalUrl: `/api${url}`,
      headers: { 'content-type': 'application/json' },
      body,
      query,
    };
    let statusCode = 200;
    const res = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(payload: Record<string, unknown>) {
        resolve({ status: statusCode, body: payload });
        return this;
      },
    };
    (router as unknown as (req: unknown, res: unknown, next: (err?: unknown) => void) => void)(
      req,
      res,
      (err?: unknown) => {
        if (err) reject(err);
      }
    );
  });
}

describe('Separate Test Data from Genuine ESP32 Telemetry (TESTS 1–10)', () => {
  let repo: OriginAwareTestRepository;
  let mqttService: MqttSubscriberService;
  let router: ReturnType<typeof createApiRouter>;
  const originalFetch = globalThis.fetch;

  const LIVE_SETTINGS: AppSettings = {
    ...DEFAULT_SETTINGS,
    dataSource: 'api',
    apiBaseUrl: 'https://envirosense-backend-iyu1.onrender.com',
    deviceId: 'ESP32_01',
  };

  const DEMO_SETTINGS: AppSettings = {
    ...DEFAULT_SETTINGS,
    dataSource: 'mock',
    deviceId: 'ESP32_01',
  };

  function wireFetchToRouter() {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const parsed = new URL(String(input));
      const apiPath = parsed.pathname.replace(/^\/api/, '');
      const query = Object.fromEntries(parsed.searchParams.entries());
      const res = await invokeRouter(router, 'GET', apiPath, undefined, query);
      return new Response(JSON.stringify(res.body), {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;
  }

  beforeEach(() => {
    env.ESP32_INGEST_TOKEN = 'test-esp32-secret-token';
    repo = new OriginAwareTestRepository();
    mqttService = new MqttSubscriberService(repo);
    router = createApiRouter({
      repository: repo,
      getMqttState: () => mqttService.getState(),
      checkDbHealth: async () => ({ ok: true, configured: true }),
    });
    wireFetchToRouter();
  });

  afterEach(() => {
    env.ESP32_INGEST_TOKEN = '';
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('TEST 1: Demo mode generates simulated readings, status, history, and analytics without backend', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const latest = await getLatestTelemetry(DEMO_SETTINGS);
    const status = await getDeviceStatus(DEMO_SETTINGS);
    const history = await getReadingsHistory(DEMO_SETTINGS, { range: '24h' });
    const analytics = await getAnalyticsData(DEMO_SETTINGS, '24h');

    expect(latest.isMock).toBe(true);
    expect(latest.latest).not.toBeNull();
    expect(status.isMock).toBe(true);
    expect(history.readings.length).toBeGreaterThan(0);
    expect(analytics.points.length).toBeGreaterThan(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('TEST 2 & 10: Live mode with only TEST_HTTPS_* and TEST_MQTT_* excludes them, preserves DB rows, and does not mark Online', async () => {
    await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'TEST_HTTPS_1796553703704',
      device_id: 'ESP32_01',
      temperature: 25.4,
      humidity: 54.0,
      light_intensity_lux: 360,
    });
    await mqttService.handleIncomingMessage(
      'envirosense/clarence_01/indoor/room01/environment',
      JSON.stringify({
        sample_id: 'TEST_MQTT_1796553698511',
        device_id: 'ESP32_01',
        temperature: 24.8,
        humidity: 52.0,
        light_intensity_lux: 310,
      })
    );

    // TEST 10: Both test records remain preserved in DB
    expect(repo.allStoredRows).toHaveLength(2);

    // TEST 2: Live mode excludes them
    const latest = await getLatestTelemetry(LIVE_SETTINGS);
    expect(latest.isMock).toBe(false);
    expect(latest.isEmpty).toBe(true);
    expect(latest.latest).toBeNull();

    const status = await getDeviceStatus(LIVE_SETTINGS);
    expect(status.status).toBe('Waiting for device data');
    expect(status.lastTransmissionAt).toBe('');
  });

  it('TEST 3: Live mode with genuine authenticated MQTT telemetry displays reading and marks device Online', async () => {
    await mqttService.handleIncomingMessage(
      'envirosense/clarence_01/indoor/room01/environment',
      JSON.stringify({
        sample_id: 'ESP32_01_B0001_S000001',
        device_id: 'ESP32_01',
        temperature: 24.1,
        humidity: 51.0,
        light_intensity_lux: 290,
        origin: 'esp32',
        device_token: 'test-esp32-secret-token',
      })
    );

    const latest = await getLatestTelemetry(LIVE_SETTINGS);
    expect(latest.latest?.sampleId).toBe('ESP32_01_B0001_S000001');
    expect(latest.latest?.protocol).toBe('MQTT');

    const status = await getDeviceStatus(LIVE_SETTINGS);
    expect(status.status).toBe('Online');
  });

  it('TEST 4: Live mode with genuine authenticated HTTPS telemetry displays reading and marks device Online', async () => {
    const postRes = await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'ESP32_01_B0001_S000002',
      device_id: 'ESP32_01',
      temperature: 26.2,
      humidity: 49.5,
      light_intensity_lux: 450,
      origin: 'esp32',
      device_token: 'test-esp32-secret-token',
    });
    expect(postRes.status).toBe(201);

    const latest = await getLatestTelemetry(LIVE_SETTINGS);
    expect(latest.latest?.sampleId).toBe('ESP32_01_B0001_S000002');
    expect(latest.latest?.protocol).toBe('HTTPS');

    const status = await getDeviceStatus(LIVE_SETTINGS);
    expect(status.status).toBe('Online');
  });

  it('TEST 5 & 8: Mixed records exclude test MQTT/HTTPS and include only genuine MQTT/HTTPS in history & analytics', async () => {
    await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'TEST_HTTPS_999',
      device_id: 'ESP32_01',
      temperature: 99 - 20,
      humidity: 90,
      light_intensity_lux: 9000,
      origin: 'test',
    });
    await mqttService.handleIncomingMessage(
      'envirosense/clarence_01/indoor/room01/environment',
      JSON.stringify({
        sample_id: 'TEST_MQTT_999',
        device_id: 'ESP32_01',
        temperature: 10,
        humidity: 10,
        light_intensity_lux: 10,
        origin: 'test',
      })
    );

    await mqttService.handleIncomingMessage(
      'envirosense/clarence_01/indoor/room01/environment',
      JSON.stringify({
        sample_id: 'ESP32_01_B0001_S000010',
        device_id: 'ESP32_01',
        temperature: 24.0,
        humidity: 50.0,
        light_intensity_lux: 300,
        origin: 'esp32',
        device_token: 'test-esp32-secret-token',
      })
    );
    await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'ESP32_01_B0001_S000011',
      device_id: 'ESP32_01',
      temperature: 26.0,
      humidity: 54.0,
      light_intensity_lux: 500,
      origin: 'esp32',
      device_token: 'test-esp32-secret-token',
    });

    const history = await getReadingsHistory(LIVE_SETTINGS, { range: '24h' });
    expect(history.readings).toHaveLength(2);
    expect(history.readings.every((r) => !r.sampleId.startsWith('TEST_'))).toBe(true);

    const analytics = await getAnalyticsData(LIVE_SETTINGS, '24h');
    expect(analytics.points).toHaveLength(2);
    expect(analytics.stats.temperature.avg).toBe(25);
    expect(analytics.stats.lightIntensity.avg).toBe(400);
  });

  it('TEST 6: Expired genuine device becomes Offline even when a new test transmission arrives', async () => {
    const oldTimestamp = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'ESP32_01_B0001_S000020',
      device_id: 'ESP32_01',
      temperature: 24.0,
      humidity: 50.0,
      light_intensity_lux: 300,
      timestamp: oldTimestamp,
      origin: 'esp32',
      device_token: 'test-esp32-secret-token',
    });

    // Fresh test transmission arrives now -> must NOT reset genuine offline timer
    await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'TEST_HTTPS_FRESH',
      device_id: 'ESP32_01',
      temperature: 25.0,
      humidity: 52.0,
      light_intensity_lux: 350,
    });

    const status = await getDeviceStatus(LIVE_SETTINGS);
    expect(status.status).toBe('Offline');
    expect(status.lastTransmissionAt).toBe(oldTimestamp);
  });

  it('TEST 7: API unavailable throws connection error in Live mode without falling back to mock data', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network unreachable')) as unknown as typeof fetch;

    await expect(getLatestTelemetry(LIVE_SETTINGS)).rejects.toThrow('Network unreachable');
    await expect(getDeviceStatus(LIVE_SETTINGS)).rejects.toThrow('Network unreachable');
  });

  it('TEST 9: Switching Demo -> Live -> Demo leaves no stale mock readings in Live mode', async () => {
    const demoData = await getLatestTelemetry(DEMO_SETTINGS);
    expect(demoData.isMock).toBe(true);
    expect(demoData.latest).not.toBeNull();

    const liveData = await getLatestTelemetry(LIVE_SETTINGS);
    expect(liveData.isMock).toBe(false);
    expect(liveData.latest).toBeNull();

    const backToDemo = await getLatestTelemetry(DEMO_SETTINGS);
    expect(backToDemo.isMock).toBe(true);
    expect(backToDemo.latest).not.toBeNull();
  });

  it('TEST 11: Rejects unauthenticated origin=esp32 (401) and isolates unverified legacy-style records from Live mode', async () => {
    const unauthClaim = await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'FAKE_ESP32_001',
      device_id: 'ESP32_01',
      temperature: 24.0,
      humidity: 50.0,
      light_intensity_lux: 300,
      origin: 'esp32',
    });
    expect(unauthClaim.status).toBe(401);

    // Non-TEST_ record without origin or token -> stored as 'unverified', excluded from Live mode
    const legacyRes = await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'LEGACY_0001',
      device_id: 'ESP32_01',
      temperature: 24.0,
      humidity: 50.0,
      light_intensity_lux: 300,
    });
    expect(legacyRes.status).toBe(201);
    expect(legacyRes.body.telemetryOrigin).toBe('unverified');

    const latest = await getLatestTelemetry(LIVE_SETTINGS);
    expect(latest.latest).toBeNull();
    const status = await getDeviceStatus(LIVE_SETTINGS);
    expect(status.status).toBe('Waiting for device data');
  });
});
