import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
import type {
  AnalyticsResult,
  HistoryQueryOptions,
  HistoryResult,
  SaveReadingResult,
  TelemetryRepository,
} from '../src/repositories/telemetryRepository.js';
import { createApiRouter } from '../src/routes/apiRoutes.js';
import type {
  CommunicationProtocol,
  DashboardSensorReading,
  IncomingReadingPayload,
  ServiceHealth,
  StoredDeviceStatusRow,
  TimeRange,
} from '../src/types/telemetry.js';

/**
 * Phase 8 End-to-End Software Integration Test
 *
 * Connects:
 *   Simulated ESP32 Sensors & LittleFS Dual-Cursor Buffer
 *     -> Simulated MQTT QoS 1 & HTTPS POST /api/readings
 *       -> Backend MqttSubscriberService & Express API Router
 *         -> In-Memory Cloud Repository
 *           -> Frontend telemetryService (Live Mode)
 *
 * Note: Uses in-memory repository and mocked fetch transport to test
 * end-to-end software logic; physical ESP32 hardware & live Supabase
 * remain to be verified in the final hardware test.
 */

class InMemoryCloudRepo implements TelemetryRepository {
  public readings: DashboardSensorReading[] = [];
  public sampleIds = new Set<string>();
  public logs: Array<{ protocol: string; outcome: string; sampleId?: string }> = [];
  public simulateDbOutage = false;

  private deviceStatus: StoredDeviceStatusRow = {
    device_id: 'ESP32_01',
    device_name: 'Indoor Environmental Node (ESP32)',
    firmware_version: 'v1.0.0-esp32',
    status: 'Online',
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
    protocol: CommunicationProtocol
  ): Promise<SaveReadingResult> {
    if (this.simulateDbOutage) {
      throw new Error('Simulated Supabase outage');
    }
    if (this.sampleIds.has(payload.sample_id)) {
      this.logs.push({ protocol, outcome: 'DUPLICATE', sampleId: payload.sample_id });
      return { status: 'duplicate' };
    }
    this.sampleIds.add(payload.sample_id);
    const reading: DashboardSensorReading = {
      id: `row-${this.readings.length + 1}`,
      sampleId: payload.sample_id,
      deviceId: payload.device_id,
      timestamp: payload.timestamp ?? new Date().toISOString(),
      temperature: payload.temperature,
      humidity: payload.humidity,
      lightIntensity: payload.light_intensity_lux,
      protocol,
    };
    this.readings.unshift(reading);
    this.deviceStatus.successful_transmissions += 1;
    this.deviceStatus.last_successful_transmission = reading.timestamp;
    this.deviceStatus.last_protocol = protocol;
    this.logs.push({ protocol, outcome: 'SUCCESS', sampleId: payload.sample_id });
    return { status: 'inserted', reading };
  }

  async recordFailure(
    _deviceId: string | undefined,
    protocol: CommunicationProtocol,
    sampleId: string | undefined
  ): Promise<void> {
    this.deviceStatus.failed_transmissions += 1;
    this.logs.push({ protocol, outcome: 'FAILED', sampleId });
  }

  async getLatestReadings(deviceId: string) {
    const filtered = this.readings
      .filter((r) => r.deviceId === deviceId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return { latest: filtered[0] ?? null, previous: filtered[1] ?? null };
  }

  async getHistory(options: HistoryQueryOptions): Promise<HistoryResult> {
    const filtered = this.readings.filter((r) => r.deviceId === options.deviceId);
    return {
      readings: filtered,
      pagination: { page: 1, limit: 100, total: filtered.length, totalPages: 1 },
    };
  }

  async getAnalytics(_deviceId: string, range: TimeRange): Promise<AnalyticsResult> {
    const temps = this.readings.map((r) => r.temperature);
    const hums = this.readings.map((r) => r.humidity);
    const lux = this.readings.map((r) => r.lightIntensity);
    const calc = (arr: number[]) =>
      arr.length === 0
        ? { min: 0, max: 0, avg: 0 }
        : {
            min: Math.min(...arr),
            max: Math.max(...arr),
            avg: Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)),
          };
    return {
      range,
      points: this.readings,
      stats: { temperature: calc(temps), humidity: calc(hums), lightIntensity: calc(lux) },
    };
  }

  async getDeviceStatus(): Promise<StoredDeviceStatusRow | null> {
    return this.deviceStatus;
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

describe('Phase 8: End-to-End EnviroSense Software Pipeline', () => {
  let tempRoot: string;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'envirosense-e2e-'));
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('verifies full sensor -> LittleFS offline buffer -> reboot recovery -> MQTT & HTTPS -> API -> Dashboard Live Mode', async () => {
    const repo = new InMemoryCloudRepo();
    const mqttService = new MqttSubscriberService(repo);
    const router = createApiRouter({
      repository: repo,
      getMqttState: () => mqttService.getState(),
      checkDbHealth: async () => ({ ok: !repo.simulateDbOutage, configured: true }),
    });

    // Wire frontend fetch() directly to the Express API router
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const parsedUrl = new URL(String(input));
      const apiPath = parsedUrl.pathname.replace(/^\/api/, '');
      const query = Object.fromEntries(parsedUrl.searchParams.entries());
      const res = await invokeRouter(router, 'GET', apiPath, undefined, query);
      return new Response(JSON.stringify(res.body), {
        status: res.status,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const liveSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      dataSource: 'api',
      apiBaseUrl: 'http://localhost:3001',
      deviceId: 'ESP32_01',
    };

    // 1. Empty database state handled cleanly by Dashboard Live Mode
    const emptyLatest = await getLatestTelemetry(liveSettings);
    expect(emptyLatest.isEmpty).toBe(true);
    expect(emptyLatest.latest).toBeNull();
    expect(emptyLatest.isMock).toBe(false);

    // 2. Simulated ESP32 collects valid reading while offline and buffers to LittleFS
    const bufferFile = path.join(tempRoot, 'readings.jsonl');
    const reading: IncomingReadingPayload = {
      sample_id: 'ESP32_01_B0001_S000001',
      device_id: 'ESP32_01',
      temperature: 24.9,
      humidity: 53.4,
      light_intensity_lux: 345,
      timestamp: '2026-12-06T12:40:00Z',
    };
    fs.appendFileSync(bufferFile, `${JSON.stringify(reading)}\n`, 'utf8');

    // 3. Simulated ESP32 reboot recovers buffered record
    const recovered = JSON.parse(fs.readFileSync(bufferFile, 'utf8').trim()) as IncomingReadingPayload;
    expect(recovered.sample_id).toBe(reading.sample_id);

    // 4. DB outage during HTTPS attempt -> returns 500, record retained
    repo.simulateDbOutage = true;
    const failedHttps = await invokeRouter(router, 'POST', '/readings', recovered);
    expect(failedHttps.status).toBe(500);
    expect(fs.existsSync(bufferFile)).toBe(true);

    // 5. Connectivity & DB restored -> MQTT delivers first, HTTPS delivers second (409 idempotent duplicate)
    repo.simulateDbOutage = false;
    await mqttService.handleIncomingMessage(
      'envirosense/clarence_01/indoor/room01/environment',
      JSON.stringify(recovered)
    );
    const secondHttps = await invokeRouter(router, 'POST', '/readings', recovered);
    expect(secondHttps.status).toBe(409);

    // Only 1 row stored in cloud repository
    expect(repo.readings).toHaveLength(1);

    // Both protocols confirmed -> remove from LittleFS
    fs.rmSync(bufferFile, { force: true });
    expect(fs.existsSync(bufferFile)).toBe(false);

    // 6. Frontend Dashboard Live Mode retrieves the exact cloud reading, history, analytics, and status
    const latest = await getLatestTelemetry(liveSettings);
    expect(latest.isMock).toBe(false);
    expect(latest.latest?.sampleId).toBe(reading.sample_id);
    expect(latest.latest?.temperature).toBe(24.9);

    const history = await getReadingsHistory(liveSettings, { range: '24h' });
    expect(history.isMock).toBe(false);
    expect(history.readings).toHaveLength(1);

    const analytics = await getAnalyticsData(liveSettings, '24h');
    expect(analytics.isMock).toBe(false);
    expect(analytics.stats.temperature.avg).toBe(24.9);

    const status = await getDeviceStatus(liveSettings);
    expect(status.isMock).toBe(false);
    expect(status.transmissions.successful).toBe(1);
  });
});
