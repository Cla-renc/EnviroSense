import mqtt, { type MqttClient } from 'mqtt';
import { env } from '../config/env.js';
import type { TelemetryRepository } from '../repositories/telemetryRepository.js';
import { classifyTelemetryOrigin, incomingReadingSchema, type ServiceHealth } from '../types/telemetry.js';

export interface MqttRuntimeState {
  enabled: boolean;
  connected: boolean;
  status: ServiceHealth;
  brokerUrl: string;
  topic: string;
  qos: number;
  lastError: string | null;
  lastMessageAt: string | null;
}

export class MqttSubscriberService {
  private client: MqttClient | null = null;
  private state: MqttRuntimeState = {
    enabled: env.MQTT_ENABLED,
    connected: false,
    status: 'Disconnected',
    brokerUrl: env.MQTT_BROKER_URL,
    topic: env.MQTT_TOPIC,
    qos: env.MQTT_QOS,
    lastError: null,
    lastMessageAt: null,
  };

  constructor(private readonly repository: TelemetryRepository) {}

  getState(): MqttRuntimeState {
    return { ...this.state };
  }

  start(): void {
    if (!env.MQTT_ENABLED) {
      console.log('[MQTT] Subscriber disabled via MQTT_ENABLED=false');
      return;
    }

    console.log(`[MQTT] Connecting to broker ${env.MQTT_BROKER_URL} (topic: ${env.MQTT_TOPIC})...`);

    this.client = mqtt.connect(env.MQTT_BROKER_URL, {
      clientId: `${env.MQTT_CLIENT_ID}-${Math.random().toString(16).slice(2, 6)}`,
      username: env.MQTT_USERNAME || undefined,
      password: env.MQTT_PASSWORD || undefined,
      reconnectPeriod: 5000, // Auto-reconnect every 5s on interruption
      connectTimeout: 10000,
      clean: true,
    });

    this.client.on('connect', () => {
      this.state.connected = true;
      this.state.status = 'Connected';
      this.state.lastError = null;
      console.log(`[MQTT] Connected to broker. Subscribing to "${env.MQTT_TOPIC}"...`);

      this.client?.subscribe(env.MQTT_TOPIC, { qos: env.MQTT_QOS as 0 | 1 | 2 }, (err) => {
        if (err) {
          this.state.status = 'Degraded';
          this.state.lastError = err.message;
          console.error('[MQTT] Subscription failed:', err.message);
          void this.repository.updateMqttBrokerHealth('Degraded');
          return;
        }
        console.log(`[MQTT] Subscribed to "${env.MQTT_TOPIC}" (QoS ${env.MQTT_QOS})`);
        void this.repository.updateMqttBrokerHealth('Connected');
      });
    });

    this.client.on('message', (topic, messageBuffer) => {
      void this.handleIncomingMessage(topic, messageBuffer.toString('utf-8'));
    });

    this.client.on('reconnect', () => {
      this.state.connected = false;
      this.state.status = 'Degraded';
      console.warn('[MQTT] Connection lost. Attempting automatic reconnection...');
      void this.repository.updateMqttBrokerHealth('Degraded');
    });

    this.client.on('offline', () => {
      this.state.connected = false;
      this.state.status = 'Disconnected';
      console.warn('[MQTT] Broker client offline.');
      void this.repository.updateMqttBrokerHealth('Disconnected');
    });

    this.client.on('error', (err) => {
      this.state.connected = false;
      this.state.status = 'Disconnected';
      this.state.lastError = err.message;
      console.error('[MQTT] Client error:', err.message);
      void this.repository.updateMqttBrokerHealth('Disconnected');
    });
  }

  async handleIncomingMessage(topic: string, rawPayload: string): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawPayload);
    } catch {
      const msg = `Malformed JSON received on topic ${topic}`;
      console.error(`[MQTT] ${msg}`);
      await this.repository.recordFailure(undefined, 'MQTT', undefined, msg);
      return;
    }

    const validation = incomingReadingSchema.safeParse(parsedJson);
    if (!validation.success) {
      const issues = validation.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      const deviceId =
        typeof parsedJson === 'object' && parsedJson !== null && 'device_id' in parsedJson
          ? String((parsedJson as Record<string, unknown>).device_id)
          : undefined;
      const sampleId =
        typeof parsedJson === 'object' && parsedJson !== null && 'sample_id' in parsedJson
          ? String((parsedJson as Record<string, unknown>).sample_id)
          : undefined;

      console.warn(`[MQTT] Validation rejected (${issues})`);
      await this.repository.recordFailure(deviceId, 'MQTT', sampleId, `Validation error: ${issues}`);
      return;
    }

    const origin = classifyTelemetryOrigin(validation.data);
    if (origin === 'esp32' && env.ESP32_INGEST_TOKEN) {
      if ((validation.data.device_token ?? '') !== env.ESP32_INGEST_TOKEN) {
        const msg = 'Unauthorized device token for esp32 MQTT telemetry';
        console.warn(`[MQTT] ${msg} (sample_id=${validation.data.sample_id})`);
        await this.repository.recordFailure(
          validation.data.device_id,
          'MQTT',
          validation.data.sample_id,
          msg
        );
        return;
      }
    }

    try {
      const result = await this.repository.saveReading(validation.data, 'MQTT');
      this.state.lastMessageAt = new Date().toISOString();

      if (result.status === 'duplicate') {
        console.log(`[MQTT] Duplicate sample_id ignored: ${validation.data.sample_id}`);
      } else {
        console.log(
          `[MQTT] Stored reading ${validation.data.sample_id} (${validation.data.device_id}): ` +
            `${validation.data.temperature}°C, ${validation.data.humidity}%, ${validation.data.light_intensity_lux} lux`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unknown storage error';
      console.error('[MQTT] Failed to store reading:', msg);
      await this.repository.recordFailure(
        validation.data.device_id,
        'MQTT',
        validation.data.sample_id,
        msg
      );
    }
  }

  async stop(): Promise<void> {
    if (!this.client) return;
    await new Promise<void>((resolve) => {
      this.client?.end(false, {}, () => resolve());
    });
    this.client = null;
    this.state.connected = false;
    this.state.status = 'Disconnected';
  }
}
