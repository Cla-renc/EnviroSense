import { env } from '../config/env.js';
import { getSupabaseClient } from '../db/supabaseClient.js';
import {
  classifyTelemetryOrigin,
  type CommunicationProtocol,
  type DashboardSensorReading,
  type IncomingReadingPayload,
  type ServiceHealth,
  type StoredDeviceStatusRow,
  type StoredReadingRow,
  type TelemetryOrigin,
  type TimeRange,
} from '../types/telemetry.js';

export interface SaveReadingResult {
  status: 'inserted' | 'duplicate';
  reading?: DashboardSensorReading;
}

export interface HistoryQueryOptions {
  deviceId: string;
  start?: string;
  end?: string;
  protocol?: CommunicationProtocol;
  page?: number;
  limit?: number;
}

export interface HistoryResult {
  readings: DashboardSensorReading[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

export interface AnalyticsResult {
  range: TimeRange;
  points: DashboardSensorReading[];
  stats: {
    temperature: { min: number; max: number; avg: number };
    humidity: { min: number; max: number; avg: number };
    lightIntensity: { min: number; max: number; avg: number };
  };
}

export interface SaveReadingOptions {
  origin?: TelemetryOrigin;
}

export interface TelemetryRepository {
  saveReading(
    payload: IncomingReadingPayload,
    protocol: CommunicationProtocol,
    options?: SaveReadingOptions
  ): Promise<SaveReadingResult>;
  recordFailure(
    deviceId: string | undefined,
    protocol: CommunicationProtocol,
    sampleId: string | undefined,
    errorMessage: string,
    httpStatusCode?: number
  ): Promise<void>;
  getLatestReadings(deviceId: string): Promise<{
    latest: DashboardSensorReading | null;
    previous: DashboardSensorReading | null;
  }>;
  getHistory(options: HistoryQueryOptions): Promise<HistoryResult>;
  getAnalytics(deviceId: string, range: TimeRange): Promise<AnalyticsResult>;
  getDeviceStatus(deviceId: string): Promise<StoredDeviceStatusRow | null>;
  updateMqttBrokerHealth(status: ServiceHealth): Promise<void>;
}

function toDashboardReading(row: StoredReadingRow): DashboardSensorReading {
  return {
    id: row.id,
    sampleId: row.sample_id,
    deviceId: row.device_id,
    timestamp: row.recorded_at,
    temperature: Number(row.temperature),
    humidity: Number(row.humidity),
    lightIntensity: Number(row.light_intensity_lux),
    protocol: row.protocol,
  };
}

function getRangeWindowStart(range: TimeRange): string {
  const now = Date.now();
  const durations: Record<TimeRange, number> = {
    '1h': 60 * 60 * 1000,
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000,
  };
  return new Date(now - durations[range]).toISOString();
}

export class SupabaseTelemetryRepository implements TelemetryRepository {
  async saveReading(
    payload: IncomingReadingPayload,
    protocol: CommunicationProtocol,
    options?: SaveReadingOptions
  ): Promise<SaveReadingResult> {
    const supabase = getSupabaseClient();
    const recordedAt = payload.timestamp ?? new Date().toISOString();
    const origin: TelemetryOrigin =
      options?.origin ?? classifyTelemetryOrigin(payload, env.ESP32_INGEST_TOKEN).origin;

    const { data, error } = await supabase
      .from('environmental_readings')
      .insert({
        sample_id: payload.sample_id,
        device_id: payload.device_id,
        temperature: payload.temperature,
        humidity: payload.humidity,
        light_intensity_lux: payload.light_intensity_lux,
        protocol,
        telemetry_origin: origin,
        recorded_at: recordedAt,
      })
      .select()
      .single<StoredReadingRow>();

    if (error) {
      // PostgreSQL unique_violation code = 23505 (duplicate sample_id)
      if (error.code === '23505') {
        await this.insertAuditLog(
          payload.device_id,
          protocol,
          'DUPLICATE',
          payload.sample_id,
          origin === 'test' ? 'Duplicate test sample_id rejected' : 'Duplicate sample_id rejected'
        );
        return { status: 'duplicate' };
      }
      throw new Error(`Database insert failed: ${error.message}`);
    }

    // Only genuine physical ESP32 telemetry updates device online status & last-seen timestamp.
    if (origin === 'esp32') {
      await this.upsertDeviceSuccess(payload.device_id, protocol, recordedAt);
    }
    await this.insertAuditLog(
      payload.device_id,
      protocol,
      'SUCCESS',
      payload.sample_id,
      origin === 'test'
        ? 'Test telemetry stored (excluded from live device status)'
        : origin === 'unverified'
          ? 'Unverified telemetry stored (excluded from live device status)'
          : undefined
    );

    return {
      status: 'inserted',
      reading: toDashboardReading(data),
    };
  }

  private async upsertDeviceSuccess(
    deviceId: string,
    protocol: CommunicationProtocol,
    recordedAt: string
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const existing = await this.getDeviceStatus(deviceId);
    const nowIso = new Date().toISOString();

    const nextSuccessCount = (existing?.successful_transmissions ?? 0) + 1;

    const updatePayload: Partial<StoredDeviceStatusRow> & { device_id: string } = {
      device_id: deviceId,
      status: 'Online',
      last_successful_transmission: recordedAt,
      last_protocol: protocol,
      successful_transmissions: nextSuccessCount,
      updated_at: nowIso,
    };

    if (protocol === 'MQTT') {
      updatePayload.mqtt_status = 'Connected';
      updatePayload.mqtt_last_message_at = nowIso;
    } else {
      updatePayload.https_status = 'Connected';
      updatePayload.https_last_request_at = nowIso;
      updatePayload.https_last_status_code = 201;
    }

    const { error } = await supabase
      .from('device_status')
      .upsert(updatePayload, { onConflict: 'device_id' });

    if (error) {
      console.error('[DB] Failed to update device_status on success:', error.message);
    }
  }

  async recordFailure(
    deviceId: string | undefined,
    protocol: CommunicationProtocol,
    sampleId: string | undefined,
    errorMessage: string,
    httpStatusCode?: number
  ): Promise<void> {
    try {
      const supabase = getSupabaseClient();
      const targetDevice = deviceId || 'ESP32_01';
      const existing = await this.getDeviceStatus(targetDevice);
      const nowIso = new Date().toISOString();

      const updatePayload: Partial<StoredDeviceStatusRow> & { device_id: string } = {
        device_id: targetDevice,
        failed_transmissions: (existing?.failed_transmissions ?? 0) + 1,
        updated_at: nowIso,
      };

      if (protocol === 'HTTPS') {
        updatePayload.https_status = 'Degraded';
        updatePayload.https_last_request_at = nowIso;
        if (httpStatusCode !== undefined) {
          updatePayload.https_last_status_code = httpStatusCode;
        }
      }

      await supabase.from('device_status').upsert(updatePayload, { onConflict: 'device_id' });
      await this.insertAuditLog(targetDevice, protocol, 'FAILED', sampleId, errorMessage);
    } catch (err) {
      console.error('[DB] Failed to record failure log:', err);
    }
  }

  private async insertAuditLog(
    deviceId: string | undefined,
    protocol: CommunicationProtocol | 'SYSTEM',
    outcome: 'SUCCESS' | 'FAILED' | 'DUPLICATE',
    sampleId?: string,
    errorMessage?: string
  ): Promise<void> {
    const supabase = getSupabaseClient();
    const { error } = await supabase.from('transmission_logs').insert({
      device_id: deviceId ?? null,
      protocol,
      outcome,
      sample_id: sampleId ?? null,
      error_message: errorMessage ?? null,
    });
    if (error) {
      console.error('[DB] Audit log insert error:', error.message);
    }
  }

  async getLatestReadings(deviceId: string): Promise<{
    latest: DashboardSensorReading | null;
    previous: DashboardSensorReading | null;
  }> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('environmental_readings')
      .select('*')
      .eq('device_id', deviceId)
      .eq('telemetry_origin', 'esp32')
      .not('sample_id', 'ilike', 'TEST\\_%')
      .order('recorded_at', { ascending: false })
      .limit(2)
      .returns<StoredReadingRow[]>();

    if (error) {
      throw new Error(`Failed to fetch latest readings: ${error.message}`);
    }

    if (!data || data.length === 0) {
      return { latest: null, previous: null };
    }

    return {
      latest: toDashboardReading(data[0]),
      previous: data[1] ? toDashboardReading(data[1]) : null,
    };
  }

  async getHistory(options: HistoryQueryOptions): Promise<HistoryResult> {
    const supabase = getSupabaseClient();
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(500, Math.max(1, options.limit ?? 100));
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase
      .from('environmental_readings')
      .select('*', { count: 'exact' })
      .eq('device_id', options.deviceId)
      .eq('telemetry_origin', 'esp32')
      .not('sample_id', 'ilike', 'TEST\\_%')
      .order('recorded_at', { ascending: false });

    if (options.start) {
      query = query.gte('recorded_at', options.start);
    }
    if (options.end) {
      query = query.lte('recorded_at', options.end);
    }
    if (options.protocol) {
      query = query.eq('protocol', options.protocol);
    }

    const { data, error, count } = await query.range(from, to).returns<StoredReadingRow[]>();

    if (error) {
      throw new Error(`Failed to fetch reading history: ${error.message}`);
    }

    const total = count ?? 0;
    return {
      readings: (data ?? []).map(toDashboardReading),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async getAnalytics(deviceId: string, range: TimeRange): Promise<AnalyticsResult> {
    const supabase = getSupabaseClient();
    const windowStart = getRangeWindowStart(range);

    const { data, error } = await supabase
      .from('environmental_readings')
      .select('*')
      .eq('device_id', deviceId)
      .eq('telemetry_origin', 'esp32')
      .not('sample_id', 'ilike', 'TEST\\_%')
      .gte('recorded_at', windowStart)
      .order('recorded_at', { ascending: true })
      .limit(1000)
      .returns<StoredReadingRow[]>();

    if (error) {
      throw new Error(`Failed to fetch analytics data: ${error.message}`);
    }

    const points = (data ?? []).map(toDashboardReading);

    const calcStats = (values: number[], decimals: number) => {
      if (values.length === 0) return { min: 0, max: 0, avg: 0 };
      const min = Math.min(...values);
      const max = Math.max(...values);
      const avg = values.reduce((sum, val) => sum + val, 0) / values.length;
      return {
        min: Number(min.toFixed(decimals)),
        max: Number(max.toFixed(decimals)),
        avg: Number(avg.toFixed(decimals)),
      };
    };

    return {
      range,
      points,
      stats: {
        temperature: calcStats(
          points.map((p) => p.temperature),
          1
        ),
        humidity: calcStats(
          points.map((p) => p.humidity),
          1
        ),
        lightIntensity: calcStats(
          points.map((p) => p.lightIntensity),
          0
        ),
      },
    };
  }

  async getDeviceStatus(deviceId: string): Promise<StoredDeviceStatusRow | null> {
    const supabase = getSupabaseClient();
    const { data, error } = await supabase
      .from('device_status')
      .select('*')
      .eq('device_id', deviceId)
      .maybeSingle<StoredDeviceStatusRow>();

    if (error) {
      throw new Error(`Failed to fetch device status: ${error.message}`);
    }

    if (!data) return null;

    // Evaluate Online / Offline / Waiting for device data strictly from genuine ESP32 last-seen
    if (!data.last_successful_transmission) {
      return {
        ...data,
        status: 'Waiting for device data',
      };
    }

    const lastTxMs = new Date(data.last_successful_transmission).getTime();
    const isFresh =
      lastTxMs > 0 && Date.now() - lastTxMs <= env.DEVICE_OFFLINE_THRESHOLD_SEC * 1000;

    return {
      ...data,
      status: isFresh ? 'Online' : 'Offline',
    };
  }

  async updateMqttBrokerHealth(status: ServiceHealth): Promise<void> {
    if (!env.isSupabaseConfigured) return;
    try {
      const supabase = getSupabaseClient();
      await supabase
        .from('device_status')
        .update({
          mqtt_status: status,
          updated_at: new Date().toISOString(),
        })
        .eq('device_id', 'ESP32_01');
    } catch (err) {
      console.error('[DB] Failed to update MQTT broker health:', err);
    }
  }
}
