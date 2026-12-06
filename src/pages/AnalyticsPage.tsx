import { Calendar, Droplets, Sun, Thermometer } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyState, ErrorState, LoadingState } from '../components/common/StateFeedback';
import type { AnalyticsSummary, TimeRange } from '../types/telemetry';
import { formatChartTime } from '../utils/formatters';

interface AnalyticsPageProps {
  analytics: AnalyticsSummary | null;
  range: TimeRange;
  onRangeChange: (range: TimeRange) => void;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}

const TIME_RANGES: { id: TimeRange; label: string }[] = [
  { id: '1h', label: 'Last 1 hour' },
  { id: '24h', label: 'Last 24 hours' },
  { id: '7d', label: 'Last 7 days' },
  { id: '30d', label: 'Last 30 days' },
];

export function AnalyticsPage({
  analytics,
  range,
  onRangeChange,
  isLoading,
  error,
  onRetry,
}: AnalyticsPageProps) {
  const chartData =
    analytics?.points.map((p) => ({
      time: formatChartTime(p.timestamp, range),
      fullTime: new Date(p.timestamp).toLocaleString(),
      temperature: p.temperature,
      humidity: p.humidity,
      lightIntensity: p.lightIntensity,
    })) ?? [];

  return (
    <div className="space-y-6">
      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-xs">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <Calendar className="h-4 w-4 text-blue-600" />
          <span>Time Range</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 p-1">
          {TIME_RANGES.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onRangeChange(item.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${
                range === item.id
                  ? 'bg-[#0B192C] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading && !analytics && <LoadingState message="Loading historical analytics..." />}
      {error && <ErrorState message={error} onRetry={onRetry} />}

      {!isLoading && !error && analytics && analytics.points.length === 0 && (
        <EmptyState
          title="No analytics data available"
          description="No sensor readings were recorded during the selected time window."
        />
      )}

      {analytics && analytics.points.length > 0 && (
        <div className="space-y-6">
          {/* Temperature Chart */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                  <Thermometer className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Temperature Over Time</h2>
                  <p className="text-xs text-slate-500">DHT22 Sensor (°C)</p>
                </div>
              </div>
              <div className="flex gap-4 text-xs">
                <span>
                  Min:{' '}
                  <strong className="font-mono text-slate-800">
                    {analytics.stats.temperature.min}°C
                  </strong>
                </span>
                <span>
                  Avg:{' '}
                  <strong className="font-mono text-blue-700">
                    {analytics.stats.temperature.avg}°C
                  </strong>
                </span>
                <span>
                  Max:{' '}
                  <strong className="font-mono text-slate-800">
                    {analytics.stats.temperature.max}°C
                  </strong>
                </span>
              </div>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="tempFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    minTickGap={28}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                  <Tooltip
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: 'none',
                      borderRadius: '0.75rem',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Area
                    type="monotone"
                    dataKey="temperature"
                    name="Temperature (°C)"
                    stroke="#2563eb"
                    strokeWidth={2.2}
                    fill="url(#tempFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Humidity Chart */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-50 text-cyan-600">
                  <Droplets className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Humidity Over Time</h2>
                  <p className="text-xs text-slate-500">DHT22 Sensor (% RH)</p>
                </div>
              </div>
              <div className="flex gap-4 text-xs">
                <span>
                  Min:{' '}
                  <strong className="font-mono text-slate-800">
                    {analytics.stats.humidity.min}%
                  </strong>
                </span>
                <span>
                  Avg:{' '}
                  <strong className="font-mono text-cyan-700">
                    {analytics.stats.humidity.avg}%
                  </strong>
                </span>
                <span>
                  Max:{' '}
                  <strong className="font-mono text-slate-800">
                    {analytics.stats.humidity.max}%
                  </strong>
                </span>
              </div>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="humFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0891b2" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#0891b2" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    minTickGap={28}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                  <Tooltip
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: 'none',
                      borderRadius: '0.75rem',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Area
                    type="monotone"
                    dataKey="humidity"
                    name="Relative Humidity (%)"
                    stroke="#0891b2"
                    strokeWidth={2.2}
                    fill="url(#humFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Light Intensity Chart */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Sun className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">Light Intensity Over Time</h2>
                  <p className="text-xs text-slate-500">BH1750 Ambient Light Sensor (lux)</p>
                </div>
              </div>
              <div className="flex gap-4 text-xs">
                <span>
                  Min:{' '}
                  <strong className="font-mono text-slate-800">
                    {analytics.stats.lightIntensity.min} lux
                  </strong>
                </span>
                <span>
                  Avg:{' '}
                  <strong className="font-mono text-amber-700">
                    {analytics.stats.lightIntensity.avg} lux
                  </strong>
                </span>
                <span>
                  Max:{' '}
                  <strong className="font-mono text-slate-800">
                    {analytics.stats.lightIntensity.max} lux
                  </strong>
                </span>
              </div>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <defs>
                    <linearGradient id="lightFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#d97706" stopOpacity={0.25} />
                      <stop offset="95%" stopColor="#d97706" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis
                    dataKey="time"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickLine={false}
                    minTickGap={28}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} />
                  <Tooltip
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullTime ?? ''}
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      border: 'none',
                      borderRadius: '0.75rem',
                      color: '#f8fafc',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Area
                    type="monotone"
                    dataKey="lightIntensity"
                    name="Light Intensity (lux)"
                    stroke="#d97706"
                    strokeWidth={2.2}
                    fill="url(#lightFill)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
