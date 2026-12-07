import { z } from 'zod';

export type CommunicationProtocol = 'MQTT' | 'HTTPS';
export type TelemetryOrigin = 'esp32' | 'test' | 'unverified';
export type ServiceHealth = 'Connected' | 'Disconnected' | 'Degraded';
export type ConnectionState = 'Online' | 'Offline' | 'Waiting for device data';
export type TimeRange = '1h' | '24h' | '7d' | '30d';

/**
 * Zod schema validating incoming ESP32 JSON sensor readings (via MQTT or HTTPS).
 * Physical sensor bounds:
 * - DHT22 temperature: -40°C to 85°C
 * - DHT22 humidity: 0% to 100%
 * - BH1750 light intensity: 0 to 100,000 lux
 */
export const incomingReadingSchema = z.object({
  sample_id: z
    .string({ required_error: 'sample_id is required' })
    .trim()
    .min(3, 'sample_id must be at least 3 characters')
    .max(128, 'sample_id must be at most 128 characters'),
  device_id: z
    .string({ required_error: 'device_id is required' })
    .trim()
    .min(2, 'device_id must be at least 2 characters')
    .max(64, 'device_id must be at most 64 characters'),
  temperature: z
    .number({ invalid_type_error: 'temperature must be a number' })
    .finite()
    .min(-40, 'temperature below DHT22 range (-40°C)')
    .max(85, 'temperature above DHT22 range (85°C)'),
  humidity: z
    .number({ invalid_type_error: 'humidity must be a number' })
    .finite()
    .min(0, 'humidity cannot be negative')
    .max(100, 'humidity cannot exceed 100%'),
  light_intensity_lux: z
    .number({ invalid_type_error: 'light_intensity_lux must be a number' })
    .finite()
    .min(0, 'light_intensity_lux cannot be negative')
    .max(100000, 'light_intensity_lux above sensor range'),
  timestamp: z
    .string({ required_error: 'timestamp is required' })
    .datetime({ offset: true, message: 'timestamp must be a valid ISO 8601 datetime' })
    .optional(),
  origin: z.enum(['esp32', 'test']).optional(),
  device_token: z.string().max(256).optional(),
});

export function isTestSampleId(sampleId: string): boolean {
  return sampleId.trim().toUpperCase().startsWith('TEST_');
}

export function classifyTelemetryOrigin(
  payload: {
    sample_id: string;
    origin?: 'esp32' | 'test';
    device_token?: string;
  },
  configuredToken = '',
  providedToken = ''
): { origin: TelemetryOrigin; authError?: string } {
  if (isTestSampleId(payload.sample_id) || payload.origin === 'test') {
    return { origin: 'test' };
  }

  const tokenToCheck = providedToken || payload.device_token || '';
  const hasValidToken = Boolean(configuredToken) && tokenToCheck === configuredToken;

  if (payload.origin === 'esp32') {
    if (!hasValidToken) {
      return {
        origin: 'unverified',
        authError: configuredToken
          ? 'Valid device authentication token is required for physical ESP32 telemetry.'
          : 'ESP32_INGEST_TOKEN is not configured on backend; cannot verify origin=esp32.',
      };
    }
    return { origin: 'esp32' };
  }

  // Omitted origin: verified 'esp32' if authenticated, otherwise 'unverified'
  return { origin: hasValidToken ? 'esp32' : 'unverified' };
}

export type IncomingReadingPayload = z.infer<typeof incomingReadingSchema>;

export interface StoredReadingRow {
  id: string;
  sample_id: string;
  device_id: string;
  temperature: number;
  humidity: number;
  light_intensity_lux: number;
  protocol: CommunicationProtocol;
  telemetry_origin?: TelemetryOrigin;
  recorded_at: string;
  created_at: string;
}

export interface DashboardSensorReading {
  id: string;
  sampleId: string;
  deviceId: string;
  timestamp: string;
  temperature: number;
  humidity: number;
  lightIntensity: number;
  protocol: CommunicationProtocol;
}

export interface StoredDeviceStatusRow {
  device_id: string;
  device_name: string;
  firmware_version: string;
  status: ConnectionState;
  last_successful_transmission: string | null;
  last_protocol: CommunicationProtocol | null;
  mqtt_status: ServiceHealth;
  mqtt_last_message_at: string | null;
  https_status: ServiceHealth;
  https_last_request_at: string | null;
  https_last_status_code: number | null;
  successful_transmissions: number;
  failed_transmissions: number;
  updated_at: string;
}
