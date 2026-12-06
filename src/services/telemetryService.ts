import { API_ENDPOINTS } from '../config/api.config';
import {
  generateMockHistory,
  getMockAnalytics,
  getMockDeviceStatus,
  getMockLatestTelemetry,
} from '../data/mockTelemetry';
import type {
  AnalyticsSummary,
  AppSettings,
  CommunicationProtocol,
  DeviceStatus,
  HealthStatusResponse,
  LatestTelemetryResponse,
  SensorReading,
  TimeRange,
} from '../types/telemetry';

const RANGE_DURATION_MS: Record<TimeRange, number> = {
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
};

async function fetchJson<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`API request failed (${response.status} ${response.statusText})`);
    }

    const parsed: unknown = await response.json();
    if (typeof parsed !== 'object' || parsed === null) {
      throw new Error('Invalid API response: expected JSON object');
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Request timed out after ${timeoutMs / 1000}s while contacting ${url}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function getHealthStatus(apiBaseUrl: string, timeoutMs = 5000): Promise<HealthStatusResponse> {
  const cleanBase = apiBaseUrl.replace(/\/+$/, '');
  const url = `${cleanBase}${API_ENDPOINTS.health}`;
  const data = await fetchJson<HealthStatusResponse>(url, timeoutMs);
  if (!data.database || typeof data.database.ok !== 'boolean') {
    throw new Error('Invalid /api/health response shape');
  }
  return data;
}

export async function getLatestTelemetry(settings: AppSettings): Promise<LatestTelemetryResponse> {
  if (settings.dataSource === 'mock') {
    return getMockLatestTelemetry(settings.deviceId, settings.demoScenario);
  }

  const url = `${settings.apiBaseUrl}${API_ENDPOINTS.latestReadings}?deviceId=${encodeURIComponent(settings.deviceId)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });

    // Empty database for this device returns 404 from GET /api/readings/latest
    if (response.status === 404) {
      return {
        latest: null,
        previous: null,
        sensors: {
          dht: {
            name: 'DHT22 Temperature & Humidity',
            model: 'DHT22 / AM2302',
            status: 'Unavailable',
            lastReadAt: '',
            metrics: ['temperature', 'humidity'],
          },
          bh1750: {
            name: 'BH1750 Ambient Light Sensor',
            model: 'BH1750FVI (I2C)',
            status: 'Unavailable',
            lastReadAt: '',
            metrics: ['lightIntensity'],
          },
        },
        isMock: false,
        isEmpty: true,
      };
    }

    if (!response.ok) {
      throw new Error(`API request failed (${response.status} ${response.statusText})`);
    }

    const data = (await response.json()) as LatestTelemetryResponse;
    if (!data || typeof data !== 'object' || !data.sensors) {
      throw new Error('Invalid API response from /api/readings/latest');
    }
    return { ...data, isMock: false };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`Request timed out after 8s while contacting ${url}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface HistoryQueryParams {
  range?: TimeRange;
  protocol?: CommunicationProtocol;
  page?: number;
  limit?: number;
}

export async function getReadingsHistory(
  settings: AppSettings,
  params: HistoryQueryParams = {}
): Promise<{
  readings: SensorReading[];
  isMock: boolean;
}> {
  if (settings.dataSource === 'mock') {
    const allMock = generateMockHistory(160, settings.deviceId, settings.demoScenario);
    const cutoffMs = params.range ? Date.now() - RANGE_DURATION_MS[params.range] : 0;
    const filtered = allMock.filter((r) => {
      if (params.range && new Date(r.timestamp).getTime() < cutoffMs) return false;
      if (params.protocol && r.protocol !== params.protocol) return false;
      return true;
    });
    return {
      readings: filtered,
      isMock: true,
    };
  }

  const query = new URLSearchParams({
    deviceId: settings.deviceId,
    page: String(params.page ?? 1),
    limit: String(params.limit ?? 100),
  });
  if (params.range) {
    query.set('start', new Date(Date.now() - RANGE_DURATION_MS[params.range]).toISOString());
  }
  if (params.protocol) {
    query.set('protocol', params.protocol);
  }

  const url = `${settings.apiBaseUrl}${API_ENDPOINTS.readingsHistory}?${query.toString()}`;
  const data = await fetchJson<SensorReading[] | { readings: SensorReading[] }>(url);
  const readings = Array.isArray(data) ? data : data.readings;
  if (!Array.isArray(readings)) {
    throw new Error('Invalid API response from /api/readings/history');
  }
  return { readings, isMock: false };
}

export async function getAnalyticsData(
  settings: AppSettings,
  range: TimeRange
): Promise<AnalyticsSummary> {
  if (settings.dataSource === 'mock') {
    return getMockAnalytics(range, settings.deviceId, settings.demoScenario);
  }

  const url = `${settings.apiBaseUrl}${API_ENDPOINTS.readingsAnalytics}?deviceId=${encodeURIComponent(
    settings.deviceId
  )}&range=${encodeURIComponent(range)}`;
  const data = await fetchJson<AnalyticsSummary>(url);
  if (!data.stats || !Array.isArray(data.points)) {
    throw new Error('Invalid API response from /api/readings/analytics');
  }
  return { ...data, isMock: false };
}

export async function getDeviceStatus(settings: AppSettings): Promise<DeviceStatus> {
  if (settings.dataSource === 'mock') {
    return getMockDeviceStatus(settings.deviceId, settings.demoScenario);
  }

  const url = `${settings.apiBaseUrl}${API_ENDPOINTS.deviceStatus}?deviceId=${encodeURIComponent(settings.deviceId)}`;
  const data = await fetchJson<DeviceStatus>(url);
  if (typeof data.deviceId !== 'string' || !data.mqtt || !data.https) {
    throw new Error('Invalid API response from /api/device/status');
  }
  return { ...data, isMock: false };
}

export async function testApiConnection(apiBaseUrl: string, deviceId: string): Promise<{
  ok: boolean;
  message: string;
}> {
  const cleanBase = apiBaseUrl.replace(/\/+$/, '');
  try {
    const health = await getHealthStatus(cleanBase, 5000);
    const statusUrl = `${cleanBase}${API_ENDPOINTS.deviceStatus}?deviceId=${encodeURIComponent(deviceId)}`;
    await fetchJson<DeviceStatus>(statusUrl, 5000);
    return {
      ok: health.database.ok,
      message: health.database.ok
        ? `Connected to ${cleanBase} (Database: OK, MQTT: ${health.mqtt.status})`
        : `Backend reachable at ${cleanBase}, but database check failed: ${health.database.error ?? 'Unknown error'}`,
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : 'Unable to reach API endpoint.',
    };
  }
}
