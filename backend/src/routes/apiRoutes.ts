import { Router } from 'express';
import { env } from '../config/env.js';
import { checkDatabaseHealth } from '../db/supabaseClient.js';
import type { MqttRuntimeState } from '../mqtt/mqttSubscriber.js';
import type { TelemetryRepository } from '../repositories/telemetryRepository.js';
import {
  classifyTelemetryOrigin,
  incomingReadingSchema,
  type CommunicationProtocol,
  type TimeRange,
} from '../types/telemetry.js';

interface ApiRoutesDeps {
  repository: TelemetryRepository;
  getMqttState: () => MqttRuntimeState;
  checkDbHealth?: typeof checkDatabaseHealth;
}

const VALID_RANGES: TimeRange[] = ['1h', '24h', '7d', '30d'];

export function createApiRouter({
  repository,
  getMqttState,
  checkDbHealth = checkDatabaseHealth,
}: ApiRoutesDeps): Router {
  const router = Router();

  /**
   * GET /api/health
   * Verifies backend, database, and MQTT subscriber operational status.
   */
  router.get('/health', async (_req, res) => {
    const db = await checkDbHealth();
    const mqtt = getMqttState();

    const status = db.ok ? 'ok' : 'degraded';
    const httpCode = db.ok ? 200 : 503;

    res.status(httpCode).json({
      status,
      timestamp: new Date().toISOString(),
      database: db,
      mqtt: {
        enabled: mqtt.enabled,
        connected: mqtt.connected,
        status: mqtt.status,
        topic: mqtt.topic,
        lastError: mqtt.lastError,
      },
    });
  });

  /**
   * POST /api/readings
   * Receives environmental readings from ESP32 via HTTPS and stores in Supabase.
   */
  router.post('/readings', async (req, res) => {
    const validation = incomingReadingSchema.safeParse(req.body);

    if (!validation.success) {
      const issues = validation.error.issues.map((i) => ({
        field: i.path.join('.') || 'body',
        message: i.message,
      }));

      const rawBody = req.body as Record<string, unknown> | undefined;
      await repository.recordFailure(
        typeof rawBody?.device_id === 'string' ? rawBody.device_id : undefined,
        'HTTPS',
        typeof rawBody?.sample_id === 'string' ? rawBody.sample_id : undefined,
        issues.map((i) => `${i.field}: ${i.message}`).join('; '),
        400
      );

      res.status(400).json({
        error: 'Validation failed',
        details: issues,
      });
      return;
    }

    const origin = classifyTelemetryOrigin(validation.data);

    // If ESP32_INGEST_TOKEN is configured, genuine device claims must authenticate
    if (origin === 'esp32' && env.ESP32_INGEST_TOKEN) {
      const authHeader = req.headers.authorization;
      const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const headerToken = typeof req.headers['x-device-token'] === 'string' ? req.headers['x-device-token'].trim() : '';
      const providedToken = bearerToken || headerToken || validation.data.device_token || '';

      if (providedToken !== env.ESP32_INGEST_TOKEN) {
        await repository.recordFailure(
          validation.data.device_id,
          'HTTPS',
          validation.data.sample_id,
          'Unauthorized device token for esp32 telemetry origin',
          401
        );
        res.status(401).json({
          error: 'Unauthorized',
          message: 'Valid device authentication token is required for physical ESP32 telemetry.',
        });
        return;
      }
    }

    try {
      const result = await repository.saveReading(validation.data, 'HTTPS');

      if (result.status === 'duplicate') {
        res.status(409).json({
          error: 'Duplicate reading',
          message: `sample_id "${validation.data.sample_id}" has already been recorded.`,
          sample_id: validation.data.sample_id,
        });
        return;
      }

      res.status(201).json({
        message: 'Reading stored successfully',
        protocol: 'HTTPS',
        telemetryOrigin: origin,
        reading: result.reading,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Database storage error';
      console.error('[HTTP POST /api/readings] Error:', message);
      await repository.recordFailure(
        validation.data.device_id,
        'HTTPS',
        validation.data.sample_id,
        message,
        500
      );
      res.status(500).json({
        error: 'Internal server error',
        message,
      });
    }
  });

  /**
   * GET /api/readings/latest
   * Returns the latest and previous sensor readings for the dashboard.
   */
  router.get('/readings/latest', async (req, res) => {
    const deviceId =
      typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
        ? req.query.deviceId.trim()
        : 'ESP32_01';

    try {
      const { latest, previous } = await repository.getLatestReadings(deviceId);

      if (!latest) {
        res.status(404).json({
          error: 'No readings found',
          message: `No environmental readings have been stored for device ${deviceId} yet.`,
          deviceId,
        });
        return;
      }

      const deviceStatus = await repository.getDeviceStatus(deviceId);
      const isOnline = deviceStatus?.status === 'Online';

      res.json({
        latest,
        previous,
        sensors: {
          dht: {
            name: 'DHT22 Temperature & Humidity',
            model: 'DHT22 / AM2302',
            status: !isOnline
              ? 'Unavailable'
              : latest.temperature > 30 || latest.humidity > 70
                ? 'Warning'
                : 'Available',
            lastReadAt: latest.timestamp,
            metrics: ['temperature', 'humidity'],
          },
          bh1750: {
            name: 'BH1750 Ambient Light Sensor',
            model: 'BH1750FVI (I2C)',
            status: !isOnline
              ? 'Unavailable'
              : latest.lightIntensity < 100
                ? 'Warning'
                : 'Available',
            lastReadAt: latest.timestamp,
            metrics: ['lightIntensity'],
          },
        },
        isMock: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch latest readings';
      res.status(500).json({ error: 'Internal server error', message });
    }
  });

  /**
   * GET /api/readings/history
   * Returns historical readings with optional date filters, protocol filter, and pagination.
   */
  router.get('/readings/history', async (req, res) => {
    const deviceId =
      typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
        ? req.query.deviceId.trim()
        : 'ESP32_01';
    const start = typeof req.query.start === 'string' ? req.query.start : undefined;
    const end = typeof req.query.end === 'string' ? req.query.end : undefined;
    const protocol =
      req.query.protocol === 'MQTT' || req.query.protocol === 'HTTPS'
        ? (req.query.protocol as CommunicationProtocol)
        : undefined;
    const page = req.query.page ? Number(req.query.page) : 1;
    const limit = req.query.limit ? Number(req.query.limit) : 100;

    if (Number.isNaN(page) || page < 1 || Number.isNaN(limit) || limit < 1) {
      res.status(400).json({ error: 'Invalid pagination parameters (page and limit must be >= 1)' });
      return;
    }

    try {
      const history = await repository.getHistory({
        deviceId,
        start,
        end,
        protocol,
        page,
        limit,
      });

      res.json({
        ...history,
        isMock: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch reading history';
      res.status(500).json({ error: 'Internal server error', message });
    }
  });

  /**
   * GET /api/readings/analytics
   * Returns time-series points and min/max/avg statistics for 1h, 24h, 7d, or 30d.
   */
  router.get('/readings/analytics', async (req, res) => {
    const deviceId =
      typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
        ? req.query.deviceId.trim()
        : 'ESP32_01';
    const rangeParam = typeof req.query.range === 'string' ? req.query.range : '24h';

    if (!VALID_RANGES.includes(rangeParam as TimeRange)) {
      res.status(400).json({
        error: 'Invalid range parameter',
        message: `range must be one of: ${VALID_RANGES.join(', ')}`,
      });
      return;
    }

    try {
      const analytics = await repository.getAnalytics(deviceId, rangeParam as TimeRange);
      res.json({
        ...analytics,
        isMock: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch analytics';
      res.status(500).json({ error: 'Internal server error', message });
    }
  });

  /**
   * GET /api/device/status
   * Returns real ESP32 device connectivity, MQTT subscriber health, and HTTPS API status.
   */
  router.get('/device/status', async (req, res) => {
    const deviceId =
      typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
        ? req.query.deviceId.trim()
        : 'ESP32_01';

    try {
      const row = await repository.getDeviceStatus(deviceId);
      const mqttRuntime = getMqttState();

      const successful = row?.successful_transmissions ?? 0;
      const failed = row?.failed_transmissions ?? 0;
      const total = successful + failed;
      const successRatePercent = total > 0 ? Number(((successful / total) * 100).toFixed(1)) : 0;

      // Never falsely report MQTT as connected if the backend subscriber is disconnected
      const effectiveMqttStatus = mqttRuntime.enabled ? mqttRuntime.status : 'Disconnected';
      const effectiveHttpsStatus = row?.https_status ?? 'Disconnected';

      res.json({
        deviceId,
        deviceName: row?.device_name ?? 'Indoor Environmental Node (ESP32)',
        firmwareVersion: row?.firmware_version ?? 'v1.0.0-esp32',
        status: row?.status ?? 'Waiting for device data',
        lastTransmissionAt: row?.last_successful_transmission ?? '',
        lastProtocol: row?.last_protocol ?? 'HTTPS',
        wifi: {
          connected: row?.status === 'Online',
          ssid: 'Configured on ESP32',
          rssiDbm: 0,
          ipAddress: 'Reported by ESP32',
        },
        mqtt: {
          status: effectiveMqttStatus,
          broker: env.MQTT_BROKER_URL,
          topic: env.MQTT_TOPIC,
          qos: env.MQTT_QOS,
          lastPublishedAt: row?.mqtt_last_message_at ?? mqttRuntime.lastMessageAt ?? '',
        },
        https: {
          status: effectiveHttpsStatus,
          endpoint: '/api/readings',
          lastResponseCode: row?.https_last_status_code ?? 0,
          lastRequestAt: row?.https_last_request_at ?? '',
        },
        transmissions: {
          successful,
          failed,
          successRatePercent,
        },
        flashStorage: {
          usedKb: 0,
          totalKb: 1024,
          queuedRecords: 0,
        },
        isMock: false,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch device status';
      res.status(500).json({ error: 'Internal server error', message });
    }
  });

  return router;
}
