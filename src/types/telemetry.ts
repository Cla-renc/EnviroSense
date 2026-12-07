export type CommunicationProtocol = 'MQTT' | 'HTTPS';

export type ConnectionState = 'Online' | 'Offline' | 'Waiting for device data';

export type ServiceHealth = 'Connected' | 'Disconnected' | 'Degraded';

export type SensorAvailability = 'Available' | 'Unavailable' | 'Warning';

export type DataSourceMode = 'mock' | 'api';

export type TimeRange = '1h' | '24h' | '7d' | '30d';

export type DemoScenario = 'normal' | 'high_temp_humidity' | 'low_light' | 'device_offline';

export type NavSection =
  | 'overview'
  | 'live-monitoring'
  | 'historical-data'
  | 'analytics'
  | 'alerts'
  | 'device-status'
  | 'settings';

export interface SensorReading {
  id: string;
  deviceId: string;
  timestamp: string; // ISO 8601 string
  temperature: number; // °C (DHT sensor)
  humidity: number; // % RH (DHT sensor)
  lightIntensity: number; // lux (BH1750 sensor)
  protocol: CommunicationProtocol;
}

export interface LatestTelemetryResponse {
  latest: SensorReading | null;
  previous: SensorReading | null;
  sensors: {
    dht: {
      name: string;
      model: string;
      status: SensorAvailability;
      lastReadAt: string;
      metrics: ('temperature' | 'humidity')[];
    };
    bh1750: {
      name: string;
      model: string;
      status: SensorAvailability;
      lastReadAt: string;
      metrics: ('lightIntensity')[];
    };
  };
  isMock: boolean;
  isEmpty?: boolean;
}

export interface HealthStatusResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  database: {
    ok: boolean;
    configured: boolean;
    error?: string;
  };
  mqtt: {
    enabled: boolean;
    connected: boolean;
    status: ServiceHealth;
    topic: string;
    lastError: string | null;
  };
}

export interface DeviceStatus {
  deviceId: string;
  deviceName: string;
  firmwareVersion: string;
  status: ConnectionState;
  lastTransmissionAt: string;
  lastProtocol: CommunicationProtocol;
  wifi: {
    connected: boolean;
    ssid: string;
    rssiDbm: number;
    ipAddress: string;
  };
  mqtt: {
    status: ServiceHealth;
    broker: string;
    topic: string;
    qos: 0 | 1 | 2;
    lastPublishedAt: string;
  };
  https: {
    status: ServiceHealth;
    endpoint: string;
    lastResponseCode: number;
    lastRequestAt: string;
  };
  transmissions: {
    successful: number;
    failed: number;
    successRatePercent: number;
  };
  flashStorage: {
    usedKb: number;
    totalKb: number;
    queuedRecords: number;
  };
  isMock: boolean;
}

export interface AlertThresholds {
  temperatureMax: number; // Default: 30 °C
  humidityMax: number; // Default: 70 %
  lightMin: number; // Default: 100 lux
}

export interface EnvironmentalAlert {
  id: string;
  metric: 'temperature' | 'humidity' | 'lightIntensity';
  label: string;
  currentValue: number;
  unit: string;
  thresholdValue: number;
  condition: 'above' | 'below';
  severity: 'warning' | 'critical';
  timestamp: string;
  deviceId: string;
  acknowledged: boolean;
}

export interface AnalyticsSummary {
  range: TimeRange;
  points: SensorReading[];
  stats: {
    temperature: { min: number; max: number; avg: number };
    humidity: { min: number; max: number; avg: number };
    lightIntensity: { min: number; max: number; avg: number };
  };
  isMock: boolean;
}

export interface AppSettings {
  dataSource: DataSourceMode;
  apiBaseUrl: string;
  deviceId: string;
  refreshIntervalSec: number;
  thresholds: AlertThresholds;
  demoScenario: DemoScenario;
}
