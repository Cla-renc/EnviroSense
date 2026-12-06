import type {
  AlertThresholds,
  EnvironmentalAlert,
  SensorReading,
  TimeRange,
} from '../types/telemetry';

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Invalid date';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatChartTime(iso: string, range: TimeRange): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';

  if (range === '1h' || range === '24h') {
    return date.toLocaleTimeString(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: range === '7d' ? '2-digit' : undefined,
  });
}

export function formatRelativeTime(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) return 'Just now';

  const seconds = Math.floor(diffMs / 1000);
  if (seconds < 10) return 'Just now';
  if (seconds < 60) return `${seconds}s ago`;

  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;

  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function calculateDelta(current: number, previous: number | null | undefined): {
  diff: number;
  formatted: string;
  direction: 'up' | 'down' | 'flat';
} {
  if (previous === null || previous === undefined) {
    return { diff: 0, formatted: '0.0', direction: 'flat' };
  }
  const diff = Number((current - previous).toFixed(1));
  if (Math.abs(diff) < 0.05) {
    return { diff: 0, formatted: '0.0', direction: 'flat' };
  }
  return {
    diff,
    formatted: `${diff > 0 ? '+' : ''}${diff.toFixed(1)}`,
    direction: diff > 0 ? 'up' : 'down',
  };
}

export function evaluateReadingAlerts(
  reading: SensorReading,
  thresholds: AlertThresholds
): EnvironmentalAlert[] {
  const alerts: EnvironmentalAlert[] = [];

  if (reading.temperature > thresholds.temperatureMax) {
    const excess = reading.temperature - thresholds.temperatureMax;
    alerts.push({
      id: `alert-temp-${reading.id}`,
      metric: 'temperature',
      label: 'High Indoor Temperature',
      currentValue: reading.temperature,
      unit: '°C',
      thresholdValue: thresholds.temperatureMax,
      condition: 'above',
      severity: excess >= 3 ? 'critical' : 'warning',
      timestamp: reading.timestamp,
      deviceId: reading.deviceId,
      acknowledged: false,
    });
  }

  if (reading.humidity > thresholds.humidityMax) {
    const excess = reading.humidity - thresholds.humidityMax;
    alerts.push({
      id: `alert-hum-${reading.id}`,
      metric: 'humidity',
      label: 'High Relative Humidity',
      currentValue: reading.humidity,
      unit: '%',
      thresholdValue: thresholds.humidityMax,
      condition: 'above',
      severity: excess >= 10 ? 'critical' : 'warning',
      timestamp: reading.timestamp,
      deviceId: reading.deviceId,
      acknowledged: false,
    });
  }

  if (reading.lightIntensity < thresholds.lightMin) {
    const deficit = thresholds.lightMin - reading.lightIntensity;
    alerts.push({
      id: `alert-light-${reading.id}`,
      metric: 'lightIntensity',
      label: 'Low Ambient Light Intensity',
      currentValue: reading.lightIntensity,
      unit: 'lux',
      thresholdValue: thresholds.lightMin,
      condition: 'below',
      severity: deficit >= 60 ? 'critical' : 'warning',
      timestamp: reading.timestamp,
      deviceId: reading.deviceId,
      acknowledged: false,
    });
  }

  return alerts;
}

export function exportReadingsToCsv(readings: SensorReading[], filename = 'esp32_environmental_readings.csv'): void {
  const headers = [
    'Date and Time',
    'Temperature (°C)',
    'Humidity (%)',
    'Light Intensity (lux)',
    'Device ID',
    'Communication Protocol',
  ];

  const rows = readings.map((r) => [
    `"${new Date(r.timestamp).toISOString()}"`,
    r.temperature.toFixed(1),
    r.humidity.toFixed(1),
    Math.round(r.lightIntensity).toString(),
    r.deviceId,
    r.protocol,
  ]);

  const csvContent = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
