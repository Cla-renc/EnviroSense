import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../config/api.config';
import {
  getAnalyticsData,
  getDeviceStatus,
  getHealthStatus,
  getLatestTelemetry,
  getReadingsHistory,
  testApiConnection,
} from '../services/telemetryService';
import type { AppSettings } from '../types/telemetry';

const LIVE_SETTINGS: AppSettings = {
  ...DEFAULT_SETTINGS,
  dataSource: 'api',
  apiBaseUrl: 'http://localhost:3001',
  deviceId: 'ESP32_01',
};

const DEMO_SETTINGS: AppSettings = {
  ...DEFAULT_SETTINGS,
  dataSource: 'mock',
  deviceId: 'ESP32_01',
};

describe('Phase 7: Frontend telemetryService (Demo vs Live API)', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('1. switches cleanly between Demo (mock) and Live (api) modes without calling fetch in Demo mode', async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const demoLatest = await getLatestTelemetry(DEMO_SETTINGS);
    expect(demoLatest.isMock).toBe(true);
    expect(demoLatest.latest).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('2. loads latest cloud reading in Live mode with isMock=false', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          latest: {
            id: 'r1',
            deviceId: 'ESP32_01',
            timestamp: '2026-12-06T12:30:00Z',
            temperature: 24.5,
            humidity: 52.1,
            lightIntensity: 320,
            protocol: 'HTTPS',
          },
          previous: null,
          sensors: {
            dht: { name: 'DHT22', model: 'DHT22', status: 'Available', lastReadAt: '2026-12-06T12:30:00Z', metrics: ['temperature', 'humidity'] },
            bh1750: { name: 'BH1750', model: 'BH1750', status: 'Available', lastReadAt: '2026-12-06T12:30:00Z', metrics: ['lightIntensity'] },
          },
          isMock: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    ) as unknown as typeof fetch;

    const res = await getLatestTelemetry(LIVE_SETTINGS);
    expect(res.isMock).toBe(false);
    expect(res.latest?.temperature).toBe(24.5);
    expect(res.latest?.protocol).toBe('HTTPS');
  });

  it('3-4. loads historical readings and passes range (1h/24h/7d/30d) + protocol filters to /api/readings/history', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          readings: [
            {
              id: 'h1',
              deviceId: 'ESP32_01',
              timestamp: '2026-12-06T12:25:00Z',
              temperature: 24.2,
              humidity: 51.0,
              lightIntensity: 300,
              protocol: 'MQTT',
            },
          ],
          isMock: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const res = await getReadingsHistory(LIVE_SETTINGS, { range: '7d', protocol: 'MQTT' });
    expect(res.isMock).toBe(false);
    expect(res.readings).toHaveLength(1);

    const calledUrl = String(fetchMock.mock.calls[0][0]);
    expect(calledUrl).toContain('/api/readings/history?');
    expect(calledUrl).toContain('deviceId=ESP32_01');
    expect(calledUrl).toContain('protocol=MQTT');
    expect(calledUrl).toContain('start=');
  });

  it('5-6. loads analytics, device status, and /api/health in Live mode', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/readings/analytics')) {
        return new Response(
          JSON.stringify({
            range: '24h',
            points: [],
            stats: {
              temperature: { min: 22, max: 26, avg: 24 },
              humidity: { min: 45, max: 55, avg: 50 },
              lightIntensity: { min: 150, max: 450, avg: 300 },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/device/status')) {
        return new Response(
          JSON.stringify({
            deviceId: 'ESP32_01',
            status: 'Online',
            mqtt: { status: 'Connected' },
            https: { status: 'Connected' },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/health')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            timestamp: '2026-12-06T12:30:00Z',
            database: { ok: true, configured: true },
            mqtt: { enabled: true, connected: true, status: 'Connected', topic: 't', lastError: null },
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const analytics = await getAnalyticsData(LIVE_SETTINGS, '24h');
    expect(analytics.isMock).toBe(false);
    expect(analytics.stats.temperature.avg).toBe(24);

    const status = await getDeviceStatus(LIVE_SETTINGS);
    expect(status.isMock).toBe(false);
    expect(status.status).toBe('Online');

    const health = await getHealthStatus(LIVE_SETTINGS.apiBaseUrl);
    expect(health.database.ok).toBe(true);

    const conn = await testApiConnection(LIVE_SETTINGS.apiBaseUrl, LIVE_SETTINGS.deviceId);
    expect(conn.ok).toBe(true);
  });

  it('7 & 10. rejects on API unavailable/timeout in Live mode and never substitutes mock data', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch')) as unknown as typeof fetch;

    await expect(getLatestTelemetry(LIVE_SETTINGS)).rejects.toThrow('Failed to fetch');
    await expect(getAnalyticsData(LIVE_SETTINGS, '1h')).rejects.toThrow('Failed to fetch');

    // Timeout simulation (AbortError)
    globalThis.fetch = vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError')) as unknown as typeof fetch;
    await expect(getLatestTelemetry(LIVE_SETTINGS)).rejects.toThrow(/timed out/i);
  });

  it('8. handles empty database (404 on /api/readings/latest) cleanly without throwing or using mock data', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'No readings found' }), { status: 404 })
    ) as unknown as typeof fetch;

    const res = await getLatestTelemetry(LIVE_SETTINGS);
    expect(res.isMock).toBe(false);
    expect(res.isEmpty).toBe(true);
    expect(res.latest).toBeNull();
  });

  it('9. rejects invalid/malformed API responses cleanly', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ unexpected: true }), { status: 200 })
    ) as unknown as typeof fetch;

    await expect(getLatestTelemetry(LIVE_SETTINGS)).rejects.toThrow(/Invalid API response/i);
    await expect(getAnalyticsData(LIVE_SETTINGS, '24h')).rejects.toThrow(/Invalid API response/i);
  });
});
