import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MqttSubscriberService } from '../../backend/src/mqtt/mqttSubscriber.js';
import type { TelemetryRepository } from '../../backend/src/repositories/telemetryRepository.js';
import { incomingReadingSchema, type IncomingReadingPayload } from '../../backend/src/types/telemetry.js';

/**
 * Software-level tests for Phase 4: MQTT over TLS + LittleFS FIFO + Backend Integration
 */

interface BufferedItem {
  sample_id: string;
  device_id: string;
  temperature: number;
  humidity: number;
  light_intensity_lux: number;
  timestamp?: string;
}

interface PublishedFrame {
  msgId: number;
  topic: string;
  qos: number;
  payload: string;
}

class SimulatedMqttDrainController {
  public state: 'IDLE' | 'AWAITING_PUBACK' = 'IDLE';
  public inFlightMsgId = -1;
  public inFlightSampleId = '';
  public publishedFrames: PublishedFrame[] = [];
  private nextMsgId = 1;
  private publishStartMs = 0;

  constructor(
    private readonly queue: BufferedItem[],
    private readonly topic = 'envirosense/clarence_01/indoor/room01/environment',
    private readonly pubackTimeoutMs = 10000
  ) {}

  tick(
    nowMs: number,
    connected: boolean,
    brokerAcceptsPublish: boolean
  ): { published?: PublishedFrame; timedOut?: string } {
    if (!connected) {
      this.state = 'IDLE';
      this.inFlightMsgId = -1;
      this.inFlightSampleId = '';
      return {};
    }

    if (this.state === 'AWAITING_PUBACK') {
      if (nowMs - this.publishStartMs >= this.pubackTimeoutMs) {
        const timedOut = this.inFlightSampleId;
        this.state = 'IDLE';
        this.inFlightMsgId = -1;
        this.inFlightSampleId = '';
        return { timedOut };
      }
      return {};
    }

    if (this.queue.length === 0) return {};

    const next = this.queue[0]; // FIFO peek
    if (!brokerAcceptsPublish) {
      return {};
    }

    const msgId = this.nextMsgId++;
    const frame: PublishedFrame = {
      msgId,
      topic: this.topic,
      qos: 1,
      payload: JSON.stringify(next),
    };
    this.publishedFrames.push(frame);
    this.state = 'AWAITING_PUBACK';
    this.inFlightMsgId = msgId;
    this.inFlightSampleId = next.sample_id;
    this.publishStartMs = nowMs;
    return { published: frame };
  }

  onPuback(msgId: number): boolean {
    if (this.state !== 'AWAITING_PUBACK' || msgId !== this.inFlightMsgId) {
      return false;
    }
    if (this.queue.length > 0 && this.queue[0].sample_id === this.inFlightSampleId) {
      this.queue.shift(); // Remove from LittleFS ONLY after PUBACK
    }
    this.state = 'IDLE';
    this.inFlightMsgId = -1;
    this.inFlightSampleId = '';
    return true;
  }
}

describe('Phase 4: MQTT over TLS & Buffer Integration Tests', () => {
  it('1. verifies TLS Root CA certificate in certs.h (ISRG Root X1) and MQTT config in secrets.example.h', () => {
    const certsPath = path.resolve(process.cwd(), 'firmware/envirosense_sensors/certs.h');
    const certsContent = fs.readFileSync(certsPath, 'utf8');
    const pemMatch = certsContent.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/);
    expect(pemMatch).not.toBeNull();

    const cert = new X509Certificate(pemMatch![0]);
    expect(cert.subject).toContain('ISRG Root X1');
    expect(Date.parse(cert.validTo)).toBeGreaterThan(Date.now());

    const secretsExamplePath = path.resolve(process.cwd(), 'firmware/envirosense_sensors/secrets.example.h');
    const secretsExample = fs.readFileSync(secretsExamplePath, 'utf8');
    expect(secretsExample).toContain('mqtts://broker.hivemq.com:8883');
    expect(secretsExample).toContain('envirosense/clarence_01/indoor/room01/environment');
  });

  it('2. publishes FIFO QoS 1 messages, blocks concurrent duplicate publish, and retains until PUBACK', () => {
    const queue: BufferedItem[] = [
      {
        sample_id: 'ESP32_01_B0001_S000001',
        device_id: 'ESP32_01',
        temperature: 24.5,
        humidity: 52.0,
        light_intensity_lux: 310.0,
        timestamp: '2026-12-06T12:00:00Z',
      },
      {
        sample_id: 'ESP32_01_B0001_S000002',
        device_id: 'ESP32_01',
        temperature: 24.7,
        humidity: 51.8,
        light_intensity_lux: 315.0,
        timestamp: '2026-12-06T12:00:05Z',
      },
    ];

    const controller = new SimulatedMqttDrainController(queue);

    // First tick publishes S000001 with QoS 1
    const t1 = controller.tick(1000, true, true);
    expect(t1.published?.qos).toBe(1);
    expect(t1.published?.topic).toBe('envirosense/clarence_01/indoor/room01/environment');
    expect(incomingReadingSchema.safeParse(JSON.parse(t1.published!.payload)).success).toBe(true);

    // Before PUBACK: queue still has 2 items, and next tick does NOT duplicate-publish S000001
    expect(queue.length).toBe(2);
    const t2 = controller.tick(2000, true, true);
    expect(t2.published).toBeUndefined();

    // PUBACK arrives for msgId 1 -> S000001 removed, S000002 becomes head
    expect(controller.onPuback(t1.published!.msgId)).toBe(true);
    expect(queue.length).toBe(1);
    expect(queue[0].sample_id).toBe('ESP32_01_B0001_S000002');

    // Next tick publishes S000002
    const t3 = controller.tick(3000, true, true);
    expect(JSON.parse(t3.published!.payload).sample_id).toBe('ESP32_01_B0001_S000002');
    expect(controller.onPuback(t3.published!.msgId)).toBe(true);
    expect(queue.length).toBe(0);
  });

  it('3. retains buffered record on disconnect or PUBACK timeout and retries on reconnect', () => {
    const queue: BufferedItem[] = [
      {
        sample_id: 'ESP32_01_B0001_S000001',
        device_id: 'ESP32_01',
        temperature: 25.1,
        humidity: 50.2,
        light_intensity_lux: 280.0,
      },
    ];
    const controller = new SimulatedMqttDrainController(queue, undefined, 10000);

    // Publish fails when offline
    expect(controller.tick(1000, false, false).published).toBeUndefined();
    expect(queue.length).toBe(1);

    // Publish succeeds, but PUBACK times out at +10s
    const t1 = controller.tick(2000, true, true);
    expect(t1.published).toBeDefined();
    const tTimeout = controller.tick(12000, true, true);
    expect(tTimeout.timedOut).toBe('ESP32_01_B0001_S000001');
    expect(queue.length).toBe(1); // Retained!

    // Retry succeeds and receives PUBACK
    const tRetry = controller.tick(13000, true, true);
    expect(tRetry.published).toBeDefined();
    expect(controller.onPuback(tRetry.published!.msgId)).toBe(true);
    expect(queue.length).toBe(0);
  });

  it('4. integrates with backend MqttSubscriberService: validates, stores, and deduplicates ESP32 payloads', async () => {
    const stored = new Map<string, IncomingReadingPayload>();
    const failures: string[] = [];

    const mockRepo = {
      saveReading: async (payload: IncomingReadingPayload) => {
        if (stored.has(payload.sample_id)) {
          return { status: 'duplicate' as const };
        }
        stored.set(payload.sample_id, payload);
        return { status: 'inserted' as const };
      },
      recordFailure: async (_d: unknown, _p: unknown, _s: unknown, msg: string) => {
        failures.push(msg);
      },
      updateMqttBrokerHealth: async () => {},
    } as unknown as TelemetryRepository;

    const subscriber = new MqttSubscriberService(mockRepo);
    const topic = 'envirosense/clarence_01/indoor/room01/environment';

    const espPayload = JSON.stringify({
      sample_id: 'ESP32_01_B0001_S000001',
      device_id: 'ESP32_01',
      temperature: 24.6,
      humidity: 53.1,
      light_intensity_lux: 340.25,
      timestamp: '2026-12-06T12:05:00Z',
    });

    // First delivery -> inserted
    await subscriber.handleIncomingMessage(topic, espPayload);
    expect(stored.size).toBe(1);

    // Duplicate QoS 1 redelivery -> safely ignored
    await subscriber.handleIncomingMessage(topic, espPayload);
    expect(stored.size).toBe(1);

    // Malformed payload -> failure recorded
    await subscriber.handleIncomingMessage(topic, '{bad-json');
    expect(failures.length).toBe(1);
  });
});
