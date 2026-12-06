import type { AlertThresholds, AppSettings, DataSourceMode } from '../types/telemetry';

/**
 * Default configurable example thresholds.
 * Note: These are example thresholds for demonstration and NOT universal safety standards.
 */
export const DEFAULT_THRESHOLDS: AlertThresholds = {
  temperatureMax: 30, // °C
  humidityMax: 70, // %
  lightMin: 100, // lux
};

const envDataSource = (import.meta.env.VITE_DATA_SOURCE as DataSourceMode | undefined) ?? 'mock';
const envApiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? 'http://localhost:3001';
const envDeviceId = (import.meta.env.VITE_DEVICE_ID as string | undefined) ?? 'ESP32_01';

export const DEFAULT_SETTINGS: AppSettings = {
  dataSource: envDataSource === 'api' ? 'api' : 'mock',
  apiBaseUrl: envApiBaseUrl.replace(/\/+$/, ''),
  deviceId: envDeviceId,
  refreshIntervalSec: 5,
  thresholds: { ...DEFAULT_THRESHOLDS },
  demoScenario: 'normal',
};

/**
 * Configurable REST API integration endpoints for the ESP32 cloud backend.
 * Replace or proxy these paths when connecting to your Supabase/PostgreSQL + MQTT/HTTPS backend.
 * Never store database credentials, API secrets, or private MQTT credentials here.
 */
export const API_ENDPOINTS = {
  health: '/api/health', // GET /api/health (verifies Express, Supabase DB, and MQTT state)
  ingestReading: '/api/readings', // POST /api/readings (used by ESP32 HTTPS client or test harness)
  latestReadings: '/api/readings/latest', // GET /api/readings/latest
  readingsHistory: '/api/readings/history', // GET /api/readings/history
  readingsAnalytics: '/api/readings/analytics', // GET /api/readings/analytics?range=24h
  deviceStatus: '/api/device/status', // GET /api/device/status
} as const;

export const SETTINGS_STORAGE_KEY = 'envirosense_dashboard_settings_v1';
