import { CheckCircle2, Clock, Droplets, Radio, Sun, Thermometer, XCircle } from 'lucide-react';
import { EmptyState } from '../components/common/StateFeedback';
import type { AlertThresholds, LatestTelemetryResponse } from '../types/telemetry';
import { formatDateTime, formatRelativeTime } from '../utils/formatters';

interface LiveMonitoringPageProps {
  telemetry: LatestTelemetryResponse;
  refreshIntervalSec: number;
  thresholds: AlertThresholds;
}

function StatusBadge({ status }: { status: 'Available' | 'Unavailable' | 'Warning' }) {
  if (status === 'Available') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-200">
        <CheckCircle2 className="h-3.5 w-3.5" />
        Available
      </span>
    );
  }
  if (status === 'Warning') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">
        Threshold Exceeded
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 ring-1 ring-rose-200">
      <XCircle className="h-3.5 w-3.5" />
      Unavailable
    </span>
  );
}

export function LiveMonitoringPage({
  telemetry,
  refreshIntervalSec,
  thresholds,
}: LiveMonitoringPageProps) {
  const { latest, sensors } = telemetry;

  if (!latest) {
    return (
      <div className="space-y-4">
        <EmptyState
          title="No verified physical readings available"
          description="Live mode excludes software test records (TEST_*). Values will appear automatically once the physical ESP32 transmits DHT22 and BH1750 readings (-- °C / -- % / -- lux)."
        />
      </div>
    );
  }

  const dhtStatus =
    sensors.dht.status === 'Unavailable'
      ? 'Unavailable'
      : latest.temperature > thresholds.temperatureMax || latest.humidity > thresholds.humidityMax
        ? 'Warning'
        : 'Available';

  const bh1750Status =
    sensors.bh1750.status === 'Unavailable'
      ? 'Unavailable'
      : latest.lightIntensity < thresholds.lightMin
        ? 'Warning'
        : 'Available';

  return (
    <div className="space-y-6">
      {/* Live Polling Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 px-5 py-3.5 text-xs text-blue-900">
        <div className="flex items-center gap-2.5">
          <Radio className="h-4 w-4 text-blue-600 animate-pulse" />
          <span>
            Live sensor polling active every{' '}
            <strong className="font-mono">{refreshIntervalSec}s</strong> for device{' '}
            <strong className="font-mono">{latest.deviceId}</strong> via{' '}
            <strong>{latest.protocol}</strong>.
          </span>
        </div>
        <span className="inline-flex items-center gap-1.5 font-mono text-blue-800">
          <Clock className="h-3.5 w-3.5" />
          {formatDateTime(latest.timestamp)}
        </span>
      </div>

      {/* Physical Sensor Detail Cards */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Sensor 1: DHT22 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-600">
                Digital Sensor #1
              </span>
              <h2 className="mt-0.5 text-lg font-bold text-slate-900">{sensors.dht.name}</h2>
              <p className="text-xs text-slate-500">Model: {sensors.dht.model} • Single-wire GPIO</p>
            </div>
            <StatusBadge status={dhtStatus} />
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Temperature</span>
                <Thermometer className="h-4 w-4 text-blue-600" />
              </div>
              <div className="mt-2 font-mono text-3xl font-bold text-slate-900">
                {latest.temperature.toFixed(1)} <span className="text-base text-slate-500">°C</span>
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                Range: -40°C to 80°C (±0.5°C)
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200/70">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Relative Humidity</span>
                <Droplets className="h-4 w-4 text-cyan-600" />
              </div>
              <div className="mt-2 font-mono text-3xl font-bold text-slate-900">
                {latest.humidity.toFixed(1)} <span className="text-base text-slate-500">%</span>
              </div>
              <div className="mt-2 text-[11px] text-slate-500">
                Range: 0% to 100% RH (±2% RH)
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <span>Last reading timestamp: {formatDateTime(sensors.dht.lastReadAt)}</span>
            <span className="font-medium text-slate-700">
              {formatRelativeTime(sensors.dht.lastReadAt)}
            </span>
          </div>
        </section>

        {/* Sensor 2: BH1750 */}
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-600">
                Digital Sensor #2
              </span>
              <h2 className="mt-0.5 text-lg font-bold text-slate-900">{sensors.bh1750.name}</h2>
              <p className="text-xs text-slate-500">Model: {sensors.bh1750.model} • I2C Bus (0x23)</p>
            </div>
            <StatusBadge status={bh1750Status} />
          </div>

          <div className="mt-5 rounded-xl bg-slate-50 p-5 ring-1 ring-slate-200/70">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Ambient Light Intensity</span>
              <Sun className="h-5 w-5 text-amber-500" />
            </div>
            <div className="mt-2 font-mono text-4xl font-bold text-slate-900">
              {Math.round(latest.lightIntensity)}{' '}
              <span className="text-lg font-semibold text-slate-500">lux</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 border-t border-slate-200/80 pt-3 text-[11px] text-slate-500">
              <span>Measurement Range: 1 – 65,535 lux</span>
              <span className="text-right">Resolution: 1 lux (High-Res Mode)</span>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4 text-xs text-slate-500">
            <span>Last reading timestamp: {formatDateTime(sensors.bh1750.lastReadAt)}</span>
            <span className="font-medium text-slate-700">
              {formatRelativeTime(sensors.bh1750.lastReadAt)}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
