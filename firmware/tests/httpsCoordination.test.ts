import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiRouter } from '../../backend/src/routes/apiRoutes.js';
import { MqttSubscriberService } from '../../backend/src/mqtt/mqttSubscriber.js';
import type { TelemetryRepository } from '../../backend/src/repositories/telemetryRepository.js';
import type {
  CommunicationProtocol,
  DashboardSensorReading,
  IncomingReadingPayload,
} from '../../backend/src/types/telemetry.js';

/**
 * Software-level tests for Phase 5:
 * - HTTPS over TLS config & Root CA verification
 * - POST /api/readings status code handling (201, 409 idempotent duplicate, 400, 401/403, 404, 429, 500-599, timeout)
 * - Dual-cursor MQTT + HTTPS persistent delivery coordination across reboots
 */

class DualCursorBufferSim {
  public mqttOffset = 0;
  public httpsOffset = 0;
  private readonly bufferDir: string;
  private readonly readingsFile: string;
  private readonly tempFile: string;
  private readonly mqttOffsetFile: string;
  private readonly httpsOffsetFile: string;

  constructor(private readonly rootDir: string) {
    this.bufferDir = path.join(rootDir, 'buffer');
    this.readingsFile = path.join(this.bufferDir, 'readings.jsonl');
    this.tempFile = path.join(this.bufferDir, 'readings.tmp');
    this.mqttOffsetFile = path.join(this.bufferDir, 'mqtt_offset.txt');
    this.httpsOffsetFile = path.join(this.bufferDir, 'https_offset.txt');
  }

  begin(): void {
    fs.mkdirSync(this.bufferDir, { recursive: true });
    this.mqttOffset = fs.existsSync(this.mqttOffsetFile)
      ? Number.parseInt(fs.readFileSync(this.mqttOffsetFile, 'utf8').trim(), 10) || 0
      : 0;
    this.httpsOffset = fs.existsSync(this.httpsOffsetFile)
      ? Number.parseInt(fs.readFileSync(this.httpsOffsetFile, 'utf8').trim(), 10) || 0
      : 0;
  }

  append(record: IncomingReadingPayload): void {
    fs.appendFileSync(this.readingsFile, `${JSON.stringify(record)}\n`, 'utf8');
  }

  peek(protocol: CommunicationProtocol): IncomingReadingPayload | null {
    if (!fs.existsSync(this.readingsFile)) return null;
    const buf = fs.readFileSync(this.readingsFile);
    const offset = protocol === 'MQTT' ? this.mqttOffset : this.httpsOffset;
    if (offset >= buf.length) return null;
    const tail = buf.subarray(offset).toString('utf8');
    const nl = tail.indexOf('\n');
    const line = (nl >= 0 ? tail.slice(0, nl) : tail).trim();
    return line ? (JSON.parse(line) as IncomingReadingPayload) : null;
  }

  acknowledge(protocol: CommunicationProtocol, sampleId: string): boolean {
    if (!fs.existsSync(this.readingsFile)) return false;
    const buf = fs.readFileSync(this.readingsFile);
    const offset = protocol === 'MQTT' ? this.mqttOffset : this.httpsOffset;
    if (offset >= buf.length) return false;

    const tail = buf.subarray(offset).toString('utf8');
    const nl = tail.indexOf('\n');
    const rawLine = nl >= 0 ? tail.slice(0, nl + 1) : tail;
    const parsed = JSON.parse(rawLine.trim()) as IncomingReadingPayload;
    if (parsed.sample_id !== sampleId) return false;

    const nextOffset = offset + Buffer.byteLength(rawLine, 'utf8');
    if (protocol === 'MQTT') {
      this.mqttOffset = nextOffset;
      fs.writeFileSync(this.mqttOffsetFile, `${nextOffset}\n`, 'utf8');
    } else {
      this.httpsOffset = nextOffset;
      fs.writeFileSync(this.httpsOffsetFile, `${nextOffset}\n`, 'utf8');
    }

    // Remove file ONLY when BOTH MQTT and HTTPS have confirmed all records
    if (this.mqttOffset >= buf.length && this.httpsOffset >= buf.length) {
      fs.rmSync(this.readingsFile, { force: true });
      this.mqttOffset = 0;
      this.httpsOffset = 0;
      fs.writeFileSync(this.mqttOffsetFile, '0\n', 'utf8');
      fs.writeFileSync(this.httpsOffsetFile, '0\n', 'utf8');
    }
    return true;
  }

  hasFile(): boolean {
    return fs.existsSync(this.readingsFile);
  }
}

function invokePostReadings(
  router: ReturnType<typeof createApiRouter>,
  body: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = {
      method: 'POST',
      url: '/readings',
      originalUrl: '/api/readings',
      headers: { 'content-type': 'application/json' },
      body,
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

function classifyHttpsOutcome(
  httpCode: number,
  body: Record<string, unknown> | null,
  expectedSampleId: string
): { confirmed: boolean; shouldBackoff: boolean } {
  if (httpCode === 201) {
    return { confirmed: true, shouldBackoff: false };
  }
  if (httpCode === 409) {
    const validDup =
      body !== null &&
      body.sample_id === expectedSampleId &&
      body.error === 'Duplicate reading';
    return { confirmed: validDup, shouldBackoff: !validDup };
  }
  if (httpCode <= 0 || httpCode === 400 || httpCode === 401 || httpCode === 403 || httpCode === 404 || httpCode === 429 || (httpCode >= 500 && httpCode <= 599)) {
    return { confirmed: false, shouldBackoff: true };
  }
  return { confirmed: false, shouldBackoff: true };
}

describe('Phase 5: HTTPS Communication & MQTT+HTTPS Coordination', () => {
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'envirosense-p5-'));
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('1. validates HTTPS Root CA in certs.h and rejects localhost/placeholder endpoints', () => {
    const certsContent = fs.readFileSync(
      path.resolve(process.cwd(), 'firmware/envirosense_sensors/certs.h'),
      'utf8'
    );
    expect(certsContent).toContain('HTTPS_ROOT_CA_PEM');
    const pemMatch = certsContent.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
    expect(pemMatch).not.toBeNull();
    const cert = new X509Certificate(pemMatch![0]);
    expect(Date.parse(cert.validTo)).toBeGreaterThan(Date.now());

    const secretsExample = fs.readFileSync(
      path.resolve(process.cwd(), 'firmware/envirosense_sensors/secrets.example.h'),
      'utf8'
    );
    expect(secretsExample).toContain('HTTPS_API_URL');
    expect(secretsExample).not.toContain('http://localhost:3001/api');
  });

  it('2. handles 201 Created, idempotent 409 Duplicate, 400, 401/403, 404, 429, 5xx, and timeouts safely', () => {
    expect(classifyHttpsOutcome(201, { message: 'Reading stored' }, 'S1')).toEqual({
      confirmed: true,
      shouldBackoff: false,
    });
    expect(
      classifyHttpsOutcome(409, { error: 'Duplicate reading', sample_id: 'S1' }, 'S1')
    ).toEqual({ confirmed: true, shouldBackoff: false });

    // Mismatched 409 must NOT confirm
    expect(
      classifyHttpsOutcome(409, { error: 'Duplicate reading', sample_id: 'OTHER' }, 'S1')
    ).toEqual({ confirmed: false, shouldBackoff: true });

    for (const code of [-1, 400, 401, 403, 404, 429, 500, 503]) {
      expect(classifyHttpsOutcome(code, null, 'S1')).toEqual({
        confirmed: false,
        shouldBackoff: true,
      });
    }
  });

  it('3. coordinates MQTT + HTTPS via dual cursors, persists across reboot, and prevents duplicate DB rows', async () => {
    const stored = new Map<string, DashboardSensorReading>();
    const auditLogs: string[] = [];

    const mockRepo = {
      saveReading: async (payload: IncomingReadingPayload, protocol: CommunicationProtocol) => {
        if (stored.has(payload.sample_id)) {
          auditLogs.push(`DUPLICATE:${protocol}:${payload.sample_id}`);
          return { status: 'duplicate' as const };
        }
        const reading: DashboardSensorReading = {
          id: `id-${stored.size + 1}`,
          sampleId: payload.sample_id,
          deviceId: payload.device_id,
          timestamp: payload.timestamp ?? new Date().toISOString(),
          temperature: payload.temperature,
          humidity: payload.humidity,
          lightIntensity: payload.light_intensity_lux,
          protocol,
        };
        stored.set(payload.sample_id, reading);
        auditLogs.push(`SUCCESS:${protocol}:${payload.sample_id}`);
        return { status: 'inserted' as const, reading };
      },
      recordFailure: async () => {},
      updateMqttBrokerHealth: async () => {},
    } as unknown as TelemetryRepository;

    const mqttService = new MqttSubscriberService(mockRepo);
    const router = createApiRouter({
      repository: mockRepo,
      getMqttState: () => mqttService.getState(),
      checkDbHealth: async () => ({ ok: true, configured: true }),
    });

    const buffer = new DualCursorBufferSim(tempRoot);
    buffer.begin();

    const sample: IncomingReadingPayload = {
      sample_id: 'ESP32_01_B0001_S000001',
      device_id: 'ESP32_01',
      temperature: 24.8,
      humidity: 51.2,
      light_intensity_lux: 330.5,
      timestamp: '2026-12-06T12:15:00Z',
    };
    buffer.append(sample);

    // Step A: MQTT delivers & receives PUBACK, backend stores in DB
    const mqttPeek = buffer.peek('MQTT')!;
    await mqttService.handleIncomingMessage(
      'envirosense/clarence_01/indoor/room01/environment',
      JSON.stringify(mqttPeek)
    );
    expect(buffer.acknowledge('MQTT', mqttPeek.sample_id)).toBe(true);

    // Record MUST still be retained in LittleFS because HTTPS has not confirmed yet!
    expect(buffer.hasFile()).toBe(true);
    expect(buffer.peek('MQTT')).toBeNull();
    expect(buffer.peek('HTTPS')?.sample_id).toBe(sample.sample_id);

    // Step B: Simulate ESP32 reboot before HTTPS runs -> state must persist
    const rebooted = new DualCursorBufferSim(tempRoot);
    rebooted.begin();
    expect(rebooted.peek('MQTT')).toBeNull(); // MQTT will NOT re-send
    const httpsPeek = rebooted.peek('HTTPS')!;
    expect(httpsPeek.sample_id).toBe(sample.sample_id);

    // Step C: HTTPS POST /api/readings -> backend returns 409 Duplicate (already stored via MQTT)
    const res = await invokePostReadings(router, httpsPeek);
    expect(res.status).toBe(409);
    const outcome = classifyHttpsOutcome(res.status, res.body, httpsPeek.sample_id);
    expect(outcome.confirmed).toBe(true);

    // Only 1 row in DB despite both protocols transmitting
    expect(stored.size).toBe(1);
    expect(auditLogs).toContain('SUCCESS:MQTT:ESP32_01_B0001_S000001');
    expect(auditLogs).toContain('DUPLICATE:HTTPS:ESP32_01_B0001_S000001');

    // Step D: Now BOTH MQTT and HTTPS confirmed -> LittleFS file is cleanly removed!
    expect(rebooted.acknowledge('HTTPS', httpsPeek.sample_id)).toBe(true);
    expect(rebooted.hasFile()).toBe(false);
  });

  it('4. supports HTTPS succeeding first (201 Created) while retaining record for offline MQTT', async () => {
    const stored = new Map<string, DashboardSensorReading>();
    const mockRepo = {
      saveReading: async (payload: IncomingReadingPayload, protocol: CommunicationProtocol) => {
        if (stored.has(payload.sample_id)) return { status: 'duplicate' as const };
        const reading: DashboardSensorReading = {
          id: 'id-1',
          sampleId: payload.sample_id,
          deviceId: payload.device_id,
          timestamp: payload.timestamp ?? new Date().toISOString(),
          temperature: payload.temperature,
          humidity: payload.humidity,
          lightIntensity: payload.light_intensity_lux,
          protocol,
        };
        stored.set(payload.sample_id, reading);
        return { status: 'inserted' as const, reading };
      },
      recordFailure: async () => {},
      updateMqttBrokerHealth: async () => {},
    } as unknown as TelemetryRepository;

    const router = createApiRouter({
      repository: mockRepo,
      getMqttState: () => ({
        enabled: false,
        connected: false,
        status: 'Disconnected',
        brokerUrl: '',
        topic: '',
        qos: 1,
        lastError: null,
        lastMessageAt: null,
      }),
      checkDbHealth: async () => ({ ok: true, configured: true }),
    });

    const buffer = new DualCursorBufferSim(tempRoot);
    buffer.begin();
    const sample: IncomingReadingPayload = {
      sample_id: 'ESP32_01_B0001_S000002',
      device_id: 'ESP32_01',
      temperature: 25.0,
      humidity: 49.5,
      light_intensity_lux: 410.0,
      timestamp: '2026-12-06T12:16:00Z',
    };
    buffer.append(sample);

    const res = await invokePostReadings(router, buffer.peek('HTTPS')!);
    expect(res.status).toBe(201);
    expect(buffer.acknowledge('HTTPS', sample.sample_id)).toBe(true);

    // Retained for MQTT!
    expect(buffer.hasFile()).toBe(true);
    expect(buffer.peek('HTTPS')).toBeNull();
    expect(buffer.peek('MQTT')?.sample_id).toBe(sample.sample_id);

    // Once MQTT also confirms, LittleFS is drained
    expect(buffer.acknowledge('MQTT', sample.sample_id)).toBe(true);
    expect(buffer.hasFile()).toBe(false);
  });
});
