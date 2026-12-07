
import type {
  AlertThresholds,
  AppSettings,
  DataSourceMode,
} from '../types/telemetry';

export const DEFAULT_THRESHOLDS: AlertThresholds = {
  temperatureMax: 30,
  humidityMax: 70,
  lightMin: 100,
};

const envDataSource =
  (import.meta.env.VITE_DATA_SOURCE as DataSourceMode | undefined) ?? 'api';

const envApiBaseUrl =
  (import.meta.env.VITE_API_BASE_URL as string | undefined) ??
  'https://envirosense-backend-iyu1.onrender.com';

const envDeviceId =
  (import.meta.env.VITE_DEVICE_ID as string | undefined) ?? 'ESP32_01';

export const DEFAULT_SETTINGS: AppSettings = {
  dataSource: envDataSource === 'api' ? 'api' : 'mock',
  apiBaseUrl: envApiBaseUrl.replace(/\/+$/, ''),
  deviceId: envDeviceId,
  refreshIntervalSec: 5,
  thresholds: { ...DEFAULT_THRESHOLDS },
  demoScenario: 'normal',
};

export const API_ENDPOINTS = {
  health: '/api/health',
  ingestReading: '/api/readings',
  latestReadings: '/api/readings/latest',
  readingsHistory: '/api/readings/history',
  readingsAnalytics: '/api/readings/analytics',
  deviceStatus: '/api/device/status',
} as const;

export const SETTINGS_STORAGE_KEY =
  'envirosense_dashboard_settings_v1';
