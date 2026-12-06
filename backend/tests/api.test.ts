import request from 'supertest';
import { describe, expect, it, beforeEach } from 'vitest';
import { createApp } from '../src/app.js';
import { MqttSubscriberService } from '../src/mqtt/mqttSubscriber.js';
import type {
  AnalyticsResult,
  HistoryQueryOptions,
  HistoryResult,
  SaveReadingResult,
  TelemetryRepository,
} from '../src/repositories/telemetryRepository.js';
import type {
  CommunicationProtocol,
  DashboardSensorReading,
  IncomingReadingPayload,
  ServiceHealth,
  StoredDeviceStatusRow,
  TimeRange,
} from '../src/types/telemetry.js';

/**
 * In-memory TelemetryRepository for automated unit/integration testing
 * without requiring live Supabase credentials.
 */
class InMemoryTelemetryRepository implements TelemetryRepository {
  private readings: DashboardSensorReading[] = [];
  private sampleIds = new Set<string>();
  private deviceStatus: StoredDeviceStatusRow = {
    device_id: 'ESP32_01',
    device_name: 'Indoor Environmental Node (ESP32)',
    firmware_version: 'v1.0.0-esp32',
    status: 'Offline',
    last_successful_transmission: null,
    last_protocol: null,
    mqtt_status: 'Disconnected',
    mqtt_last_message_at: null,
    https_status: 'Disconnected',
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
    if (this.sampleIds.has(payload.sample_id)) {
      return { status: 'duplicate' };
    }
    this.sampleIds.add(payload.sample_id);

    const reading: DashboardSensorReading = {
      id: `mem-${this.readings.length + 1}`,
      sampleId: payload.sample_id,
      deviceId: payload.device_id,
      timestamp: payload.timestamp ?? new Date().toISOString(),
      temperature: payload.temperature,
      humidity: payload.humidity,
      lightIntensity: payload.light_intensity_lux,
      protocol,
    };

    this.readings.unshift(reading);
    this.deviceStatus.status = 'Online';
    this.deviceStatus.last_successful_transmission = reading.timestamp;
    this.deviceStatus.last_protocol = protocol;
    this.deviceStatus.successful_transmissions += 1;

    if (protocol === 'MQTT') {
      this.deviceStatus.mqtt_status = 'Connected';
      this.deviceStatus.mqtt_last_message_at = new Date().toISOString();
    } else {
      this.deviceStatus.https_status = 'Connected';
      this.deviceStatus.https_last_request_at = new Date().toISOString();
      this.deviceStatus.https_last_status_code = 201;
    }

    return { status: 'inserted', reading };
  }

  async recordFailure(
    _deviceId: string | undefined,
    protocol: CommunicationProtocol,
    _sampleId: string | undefined,
    _errorMessage: string,
    httpStatusCode?: number
  ): Promise<void> {
    this.deviceStatus.failed_transmissions += 1;
    if (protocol === 'HTTPS') {
      this.deviceStatus.https_status = 'Degraded';
      if (httpStatusCode !== undefined) {
        this.deviceStatus.https_last_status_code = httpStatusCode;
      }
    }
  }

  async getLatestReadings(deviceId: string) {
    const filtered = this.readings
      .filter((r) => r.deviceId === deviceId)
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

    return {
      latest: filtered[0] ?? null,
      previous: filtered[1] ?? null,
    };
  }

  async getHistory(options: HistoryQueryOptions): Promise<HistoryResult> {
    let filtered = this.readings.filter((r) => r.deviceId === options.deviceId);
    if (options.protocol) {
      filtered = filtered.filter((r) => r.protocol === options.protocol);
    }
    const page = options.page ?? 1;
    const limit = options.limit ?? 100;
    const startIdx = (page - 1) * limit;
    return {
      readings: filtered.slice(startIdx, startIdx + limit),
      pagination: {
        page,
        limit,
        total: filtered.length,
        totalPages: Math.max(1, Math.ceil(filtered.length / limit)),
      },
    };
  }

  async getAnalytics(deviceId: string, range: TimeRange): Promise<AnalyticsResult> {
    const points = this.readings
      .filter((r) => r.deviceId === deviceId)
      .sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());

    const temps = points.map((p) => p.temperature);
    const hums = points.map((p) => p.humidity);
    const lights = points.map((p) => p.lightIntensity);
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
      points,
      stats: {
        temperature: calc(temps),
        humidity: calc(hums),
        lightIntensity: calc(lights),
      },
    };
  }

  async getDeviceStatus(deviceId: string): Promise<StoredDeviceStatusRow | null> {
    if (deviceId !== this.deviceStatus.device_id) return null;
    return { ...this.deviceStatus };
  }

  async updateMqttBrokerHealth(status: ServiceHealth): Promise<void> {
    this.deviceStatus.mqtt_status = status;
  }
}

describe('EnviroSense Cloud Backend API & MQTT Subscriber', () => {
  let repo: InMemoryTelemetryRepository;
  let mqttService: MqttSubscriberService;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    repo = new InMemoryTelemetryRepository();
    mqttService = new MqttSubscriberService(repo);
    app = createApp({
      repository: repo,
      getMqttState: () => mqttService.getState(),
      checkDbHealth: async () => ({ ok: true, configured: true }),
    });
  });

  it('GET /api/health reports operational status and real disconnected MQTT state', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database.ok).toBe(true);
    expect(res.body.mqtt.connected).toBe(false);
    expect(res.body.mqtt.status).toBe('Disconnected');
  });

  it('POST /api/readings stores valid HTTPS reading and rejects duplicate sample_id', async () => {
    const payload = {
      sample_id: 'ESP32_01_000001',
      device_id: 'ESP32_01',
      temperature: 25.3,
      humidity: 50.4,
      light_intensity_lux: 510,
      timestamp: '2026-12-06T08:30:00Z',
    };

    const first = await request(app).post('/api/readings').send(payload);
    expect(first.status).toBe(201);
    expect(first.body.protocol).toBe('HTTPS');
    expect(first.body.reading.sampleId).toBe('ESP32_01_000001');

    // Duplicate sample_id must be rejected with 409
    const duplicate = await request(app).post('/api/readings').send(payload);
    expect(duplicate.status).toBe(409);
    expect(duplicate.body.error).toBe('Duplicate reading');
  });

  it('POST /api/readings rejects invalid sensor values and increments failed transmissions', async () => {
    const invalidPayload = {
      sample_id: 'ESP32_01_BAD',
      device_id: 'ESP32_01',
      temperature: 150, // Out of DHT22 range
      humidity: -5, // Negative humidity
      light_intensity_lux: 200,
    };

    const res = await request(app).post('/api/readings').send(invalidPayload);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('Validation failed');

    const statusRes = await request(app).get('/api/device/status?deviceId=ESP32_01');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.transmissions.failed).toBe(1);
    expect(statusRes.body.https.status).toBe('Degraded');
  });

  it('MQTT subscriber processes valid JSON, stores with protocol=MQTT, and ignores malformed messages', async () => {
    await mqttService.handleIncomingMessage(
      'indoor/room01/environment',
      JSON.stringify({
        sample_id: 'ESP32_01_MQTT_01',
        device_id: 'ESP32_01',
        temperature: 24.8,
        humidity: 53.2,
        light_intensity_lux: 410,
        timestamp: '2026-12-06T08:35:00Z',
      })
    );

    // Malformed JSON should increment failed count without crashing
    await mqttService.handleIncomingMessage('indoor/room01/environment', '{bad json');

    const latestRes = await request(app).get('/api/readings/latest?deviceId=ESP32_01');
    expect(latestRes.status).toBe(200);
    expect(latestRes.body.latest.protocol).toBe('MQTT');
    expect(latestRes.body.latest.temperature).toBe(24.8);
    expect(latestRes.body.isMock).toBe(false);

    const statusRes = await request(app).get('/api/device/status?deviceId=ESP32_01');
    expect(statusRes.body.transmissions.successful).toBe(1);
    expect(statusRes.body.transmissions.failed).toBe(1);
  });

  it('GET /api/readings/history and /api/readings/analytics return stored records', async () => {
    await request(app).post('/api/readings').send({
      sample_id: 'ESP32_01_H1',
      device_id: 'ESP32_01',
      temperature: 22.5,
      humidity: 48.0,
      light_intensity_lux: 300,
      timestamp: '2026-12-06T08:00:00Z',
    });
    await request(app).post('/api/readings').send({
      sample_id: 'ESP32_01_H2',
      device_id: 'ESP32_01',
      temperature: 26.5,
      humidity: 54.0,
      light_intensity_lux: 500,
      timestamp: '2026-12-06T08:10:00Z',
    });

    const historyRes = await request(app).get('/api/readings/history?deviceId=ESP32_01&page=1&limit=10');
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.readings).toHaveLength(2);
    expect(historyRes.body.pagination.total).toBe(2);

    const analyticsRes = await request(app).get('/api/readings/analytics?deviceId=ESP32_01&range=24h');
    expect(analyticsRes.status).toBe(200);
    expect(analyticsRes.body.points).toHaveLength(2);
    expect(analyticsRes.body.stats.temperature.min).toBe(22.5);
    expect(analyticsRes.body.stats.temperature.max).toBe(26.5);
  });
});
