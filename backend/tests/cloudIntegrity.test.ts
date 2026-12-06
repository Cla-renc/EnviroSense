import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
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

interface AuditLogEntry {
  deviceId?: string;
  protocol: CommunicationProtocol | 'SYSTEM';
  outcome: 'SUCCESS' | 'FAILED' | 'DUPLICATE';
  sampleId?: string;
  errorMessage?: string;
}

class IntegrityTestRepository implements TelemetryRepository {
  public readings: DashboardSensorReading[] = [];
  public sampleIds = new Set<string>();
  public logs: AuditLogEntry[] = [];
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
      throw new Error('Database insert failed: connection refused');
    }

    if (this.sampleIds.has(payload.sample_id)) {
      this.logs.push({
        deviceId: payload.device_id,
        protocol,
        outcome: 'DUPLICATE',
        sampleId: payload.sample_id,
        errorMessage: 'Duplicate sample_id rejected',
      });
      return { status: 'duplicate' };
    }

    this.sampleIds.add(payload.sample_id);
    const reading: DashboardSensorReading = {
      id: `uuid-${this.readings.length + 1}`,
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

    this.logs.push({
      deviceId: payload.device_id,
      protocol,
      outcome: 'SUCCESS',
      sampleId: payload.sample_id,
    });

    return { status: 'inserted', reading };
  }

  async recordFailure(
    deviceId: string | undefined,
    protocol: CommunicationProtocol,
    sampleId: string | undefined,
    errorMessage: string,
    httpStatusCode?: number
  ): Promise<void> {
    this.deviceStatus.failed_transmissions += 1;
    if (protocol === 'HTTPS' && httpStatusCode !== undefined) {
      this.deviceStatus.https_last_status_code = httpStatusCode;
    }
    this.logs.push({
      deviceId: deviceId ?? 'ESP32_01',
      protocol,
      outcome: 'FAILED',
      sampleId,
      errorMessage,
    });
  }

  async getLatestReadings(deviceId: string) {
    const filtered = this.readings
      .filter((r) => r.deviceId === deviceId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
    return { latest: filtered[0] ?? null, previous: filtered[1] ?? null };
  }

  async getHistory(options: HistoryQueryOptions): Promise<HistoryResult> {
    let filtered = this.readings.filter((r) => r.deviceId === options.deviceId);
    if (options.protocol) {
      filtered = filtered.filter((r) => r.protocol === options.protocol);
    }
    const page = options.page ?? 1;
    const limit = options.limit ?? 100;
    const start = (page - 1) * limit;
    return {
      readings: filtered.slice(start, start + limit),
      pagination: {
        page,
        limit,
        total: filtered.length,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
      },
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

describe('Phase 6: Cloud Storage, Database Integrity & Security', () => {
  let repo: IntegrityTestRepository;
  let mqttService: MqttSubscriberService;
  let router: ReturnType<typeof createApiRouter>;

  beforeEach(() => {
    repo = new IntegrityTestRepository();
    mqttService = new MqttSubscriberService(repo);
    router = createApiRouter({
      repository: repo,
      getMqttState: () => mqttService.getState(),
      checkDbHealth: async () => ({ ok: !repo.simulateDbOutage, configured: true }),
    });
  });

  it('1-4. enforces unique sample_id across MQTT-first and HTTPS-first delivery', async () => {
    const sampleA: IncomingReadingPayload = {
      sample_id: 'ESP32_01_B0001_S000001',
      device_id: 'ESP32_01',
      temperature: 24.5,
      humidity: 52.0,
      light_intensity_lux: 310,
      timestamp: '2026-12-06T12:20:00Z',
    };

    // Scenario A: MQTT first, HTTPS second
    await mqttService.handleIncomingMessage('envirosense/clarence_01/indoor/room01/environment', JSON.stringify(sampleA));
    const httpsDup = await invokeRouter(router, 'POST', '/readings', sampleA);
    expect(httpsDup.status).toBe(409);
    expect(repo.readings.length).toBe(1);

    // Scenario B: HTTPS first, MQTT second
    const sampleB = { ...sampleA, sample_id: 'ESP32_01_B0001_S000002' };
    const httpsFirst = await invokeRouter(router, 'POST', '/readings', sampleB);
    expect(httpsFirst.status).toBe(201);
    await mqttService.handleIncomingMessage('envirosense/clarence_01/indoor/room01/environment', JSON.stringify(sampleB));
    expect(repo.readings.length).toBe(2);

    expect(repo.logs.filter((l) => l.outcome === 'SUCCESS')).toHaveLength(2);
    expect(repo.logs.filter((l) => l.outcome === 'DUPLICATE')).toHaveLength(2);
  });

  it('5. handles simultaneous MQTT and HTTPS delivery without duplicate rows', async () => {
    const sample: IncomingReadingPayload = {
      sample_id: 'ESP32_01_B0001_S000003',
      device_id: 'ESP32_01',
      temperature: 25.1,
      humidity: 50.0,
      light_intensity_lux: 420,
    };

    const [, httpsRes] = await Promise.all([
      mqttService.handleIncomingMessage('envirosense/clarence_01/indoor/room01/environment', JSON.stringify(sample)),
      invokeRouter(router, 'POST', '/readings', sample),
    ]);

    expect(repo.readings.length).toBe(1);
    expect([201, 409]).toContain(httpsRes.status);
    expect(repo.logs.filter((l) => l.sampleId === sample.sample_id && l.outcome === 'SUCCESS')).toHaveLength(1);
    expect(repo.logs.filter((l) => l.sampleId === sample.sample_id && l.outcome === 'DUPLICATE')).toHaveLength(1);
  });

  it('6-8. handles DB failures (500), invalid readings (400), and missing timestamps cleanly', async () => {
    // Missing timestamp: accepted without inventing 1970-01-01
    const noTs = {
      sample_id: 'ESP32_01_B0001_S000004',
      device_id: 'ESP32_01',
      temperature: 24.0,
      humidity: 50.0,
      light_intensity_lux: 250,
    };
    const okRes = await invokeRouter(router, 'POST', '/readings', noTs);
    expect(okRes.status).toBe(201);
    expect(repo.readings[0].timestamp.startsWith('1970')).toBe(false);

    // Invalid measurement
    const badRes = await invokeRouter(router, 'POST', '/readings', { ...noTs, sample_id: 'BAD_1', temperature: 99 });
    expect(badRes.status).toBe(400);
    expect(repo.logs.some((l) => l.sampleId === 'BAD_1' && l.outcome === 'FAILED')).toBe(true);

    // Simulated DB outage -> must return 500, NOT 409
    repo.simulateDbOutage = true;
    const outageRes = await invokeRouter(router, 'POST', '/readings', { ...noTs, sample_id: 'OUTAGE_1' });
    expect(outageRes.status).toBe(500);
    expect(repo.logs.some((l) => l.sampleId === 'OUTAGE_1' && l.outcome === 'FAILED')).toBe(true);
  });

  it('9-11. retrieves history, analytics, and device/transmission stats accurately', async () => {
    await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'ESP32_01_B0001_S000010',
      device_id: 'ESP32_01',
      temperature: 24.0,
      humidity: 50.0,
      light_intensity_lux: 200,
    });
    await invokeRouter(router, 'POST', '/readings', {
      sample_id: 'ESP32_01_B0001_S000011',
      device_id: 'ESP32_01',
      temperature: 26.0,
      humidity: 54.0,
      light_intensity_lux: 400,
    });

    const hist = await invokeRouter(router, 'GET', '/readings/history', undefined, {
      deviceId: 'ESP32_01',
      page: '1',
      limit: '10',
    });
    expect(hist.status).toBe(200);
    expect((hist.body.readings as unknown[]).length).toBe(2);

    const analytics = await invokeRouter(router, 'GET', '/readings/analytics', undefined, {
      deviceId: 'ESP32_01',
      range: '24h',
    });
    expect(analytics.status).toBe(200);
    expect((analytics.body.stats as { temperature: { avg: number } }).temperature.avg).toBe(25);

    const status = await invokeRouter(router, 'GET', '/device/status', undefined, { deviceId: 'ESP32_01' });
    expect(status.status).toBe(200);
    expect((status.body.transmissions as { successful: number }).successful).toBe(2);
  });

  it('12. verifies RLS is enabled in schema.sql and no service_role key exists in frontend src/', () => {
    const repoRoot = path.resolve(import.meta.dirname, '..', '..');
    const schemaPath = path.join(repoRoot, 'backend', 'supabase', 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    expect(schemaSql).toContain('ALTER TABLE public.environmental_readings ENABLE ROW LEVEL SECURITY;');
    expect(schemaSql).toContain('ALTER TABLE public.device_status ENABLE ROW LEVEL SECURITY;');
    expect(schemaSql).toContain('ALTER TABLE public.transmission_logs ENABLE ROW LEVEL SECURITY;');

    const srcDir = path.join(repoRoot, 'src');
    const walk = (dir: string): string[] =>
      fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
      );
    for (const file of walk(srcDir)) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(content).not.toContain('service_role');
    }
  });
});
