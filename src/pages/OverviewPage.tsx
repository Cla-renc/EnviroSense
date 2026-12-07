import {
  AlertTriangle,
  ArrowRight,
  Cpu,
  Droplets,
  Radio,
  Sun,
  Thermometer,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { MetricCard } from '../components/overview/MetricCard';
import type {
  DeviceStatus,
  EnvironmentalAlert,
  LatestTelemetryResponse,
  NavSection,
  SensorReading,
} from '../types/telemetry';
import { formatChartTime, formatDateTime, formatRelativeTime } from '../utils/formatters';

interface OverviewPageProps {
  telemetry: LatestTelemetryResponse;
  deviceStatus: DeviceStatus;
  recentPoints: SensorReading[];
  activeAlerts: EnvironmentalAlert[];
  onNavigate: (section: NavSection) => void;
}

export function OverviewPage({
  telemetry,
  deviceStatus,
  recentPoints,
  activeAlerts,
  onNavigate,
}: OverviewPageProps) {
  const { latest, previous } = telemetry;
  const isOnline = deviceStatus.status === 'Online';
  const hasPhysicalData = latest !== null;

  const chartData = recentPoints.slice(-24).map((p) => ({
    time: formatChartTime(p.timestamp, '24h'),
    temperature: p.temperature,
    humidity: p.humidity,
    lightIntensity: p.lightIntensity,
  }));

  return (
    <div className="space-y-6">
      {!hasPhysicalData && (
        <div className="rounded-2xl border border-slate-200 bg-white px-5 py-4 text-xs text-slate-700 shadow-xs">
          <p className="font-semibold text-slate-900">
            No verified physical ESP32 sensor readings have been received yet.
          </p>
          <p className="mt-1 text-slate-500">
            Live mode excludes software-generated test records (<code className="font-mono">TEST_*</code>).
            Connect and power on <code className="font-mono">{deviceStatus.deviceId}</code> to stream
            genuine DHT22 and BH1750 measurements, or switch to <strong>Demo Data</strong> in Settings.
          </p>
        </div>
      )}

      {/* Top 4 KPI Cards: Temperature, Humidity, Light Intensity, Device Status */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* A. Temperature Card */}
        <MetricCard
          title="Temperature"
          value={latest ? latest.temperature.toFixed(1) : '--'}
          unit="°C"
          currentNumeric={latest?.temperature ?? 0}
          previousValue={previous?.temperature ?? null}
          icon={<Thermometer className="h-5 w-5" />}
          accentBgClass="bg-blue-50"
          accentTextClass="text-blue-600"
          subtitle="DHT22"
          isAlert={activeAlerts.some((a) => a.metric === 'temperature')}
        />

        {/* B. Humidity Card */}
        <MetricCard
          title="Relative Humidity"
          value={latest ? latest.humidity.toFixed(1) : '--'}
          unit="%"
          currentNumeric={latest?.humidity ?? 0}
          previousValue={previous?.humidity ?? null}
          icon={<Droplets className="h-5 w-5" />}
          accentBgClass="bg-cyan-50"
          accentTextClass="text-cyan-600"
          subtitle="DHT22"
          isAlert={activeAlerts.some((a) => a.metric === 'humidity')}
        />

        {/* C. Light Intensity Card */}
        <MetricCard
          title="Light Intensity"
          value={latest ? Math.round(latest.lightIntensity).toString() : '--'}
          unit="lux"
          currentNumeric={latest?.lightIntensity ?? 0}
          previousValue={previous ? Math.round(previous.lightIntensity) : null}
          icon={<Sun className="h-5 w-5" />}
          accentBgClass="bg-amber-50"
          accentTextClass="text-amber-600"
          subtitle="BH1750"
          isAlert={activeAlerts.some((a) => a.metric === 'lightIntensity')}
        />

        {/* D. Device Status Card */}
        <div className="rounded-2xl border border-slate-200 bg-[#0B192C] p-5 text-white shadow-xs">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Device Status
              </p>
              <div className="mt-2.5 flex items-center gap-2">
                <span
                  className={`inline-flex h-2.5 w-2.5 rounded-full ${
                    isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'
                  }`}
                />
                <span className="text-xl font-bold tracking-tight">
                  {deviceStatus.status}
                </span>
              </div>
              <p className="mt-0.5 font-mono text-xs text-slate-300">{deviceStatus.deviceId}</p>
            </div>
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                isOnline ? 'bg-emerald-500/15 text-emerald-400' : 'bg-rose-500/15 text-rose-400'
              }`}
            >
              {isOnline ? <Wifi className="h-5 w-5" /> : <WifiOff className="h-5 w-5" />}
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-slate-800 pt-3 text-xs">
            <span className="text-slate-400">
              {deviceStatus.lastTransmissionAt
                ? `Updated ${formatRelativeTime(deviceStatus.lastTransmissionAt)}`
                : 'No physical telemetry yet'}
            </span>
            {latest && (
              <span className="inline-flex items-center gap-1 rounded-md bg-blue-600/25 px-2 py-0.5 font-mono font-semibold text-blue-300 ring-1 ring-blue-500/30">
                <Radio className="h-3 w-3" />
                {latest.protocol}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main Content Split: 24h Environmental Trend + Alerts & Quick Links */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Mini 24h Trend Chart */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-slate-900">Recent Indoor Trend</h2>
              <p className="text-xs text-slate-500">
                Temperature (°C) &amp; Relative Humidity (%) from {deviceStatus.deviceId}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
            >
              Full Analytics
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="h-68 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="overviewTempGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#2563eb" stopOpacity={0.2} />
                    <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="overviewHumGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0891b2" stopOpacity={0.18} />
                    <stop offset="95%" stopColor="#0891b2" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="time"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={{ stroke: '#e2e8f0' }}
                  minTickGap={24}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0f172a',
                    border: 'none',
                    borderRadius: '0.75rem',
                    color: '#f8fafc',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="temperature"
                  name="Temperature (°C)"
                  stroke="#2563eb"
                  strokeWidth={2}
                  fill="url(#overviewTempGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="humidity"
                  name="Humidity (%)"
                  stroke="#0891b2"
                  strokeWidth={2}
                  fill="url(#overviewHumGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Right Column: Active Alerts + Hardware Summary */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Active Alerts</h2>
              <button
                type="button"
                onClick={() => onNavigate('alerts')}
                className="text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                Configure
              </button>
            </div>

            {activeAlerts.length === 0 ? (
              <div className="mt-4 rounded-xl bg-emerald-50/80 p-4 text-xs text-emerald-800 ring-1 ring-emerald-200">
                <p className="font-semibold">All readings within configured thresholds</p>
                <p className="mt-1 text-emerald-700">
                  No environmental threshold warnings detected for {deviceStatus.deviceId}.
                </p>
              </div>
            ) : (
              <div className="mt-3 space-y-2.5">
                {activeAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="flex items-start gap-2.5 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 ring-1 ring-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                    <div>
                      <div className="font-semibold">{alert.label}</div>
                      <div className="mt-0.5 text-amber-800">
                        Current:{' '}
                        <span className="font-mono font-semibold">
                          {alert.currentValue} {alert.unit}
                        </span>{' '}
                        ({alert.condition} {alert.thresholdValue} {alert.unit})
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Telemetry Pipeline</h2>
              <Cpu className="h-4 w-4 text-slate-400" />
            </div>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Last Cloud Sync</dt>
                <dd className="font-mono font-medium text-slate-800">
                  {latest ? formatDateTime(latest.timestamp) : 'No physical sync yet'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">MQTT Broker</dt>
                <dd
                  className={`font-semibold ${
                    deviceStatus.mqtt.status === 'Connected' ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {deviceStatus.mqtt.status}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">HTTPS API</dt>
                <dd
                  className={`font-semibold ${
                    deviceStatus.https.status === 'Connected' ? 'text-emerald-600' : 'text-rose-600'
                  }`}
                >
                  {deviceStatus.https.status}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Success Rate</dt>
                <dd className="font-mono font-semibold text-slate-800">
                  {deviceStatus.transmissions.successRatePercent}%
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
}
