import { AlertTriangle, CheckCircle2, Info, RotateCcw, Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DEFAULT_THRESHOLDS } from '../config/api.config';
import type { AlertThresholds, EnvironmentalAlert, SensorReading } from '../types/telemetry';
import { evaluateReadingAlerts, formatDateTime } from '../utils/formatters';

interface AlertsPageProps {
  thresholds: AlertThresholds;
  onUpdateThresholds: (next: AlertThresholds) => void;
  activeAlerts: EnvironmentalAlert[];
  recentReadings: SensorReading[];
  hasLatestReading?: boolean;
}

export function AlertsPage({
  thresholds,
  onUpdateThresholds,
  activeAlerts,
  recentReadings,
  hasLatestReading = true,
}: AlertsPageProps) {
  const [draft, setDraft] = useState<AlertThresholds>(thresholds);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(thresholds);
  }, [thresholds]);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateThresholds({
      temperatureMax: Number(draft.temperatureMax),
      humidityMax: Number(draft.humidityMax),
      lightMin: Number(draft.lightMin),
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const handleReset = () => {
    setDraft(DEFAULT_THRESHOLDS);
    onUpdateThresholds(DEFAULT_THRESHOLDS);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  // Evaluate recent history against current thresholds to show an alert log
  const historicalAlerts = recentReadings
    .slice(0, 40)
    .flatMap((r) => evaluateReadingAlerts(r, thresholds))
    .slice(0, 12);

  return (
    <div className="space-y-6">
      {/* Important Disclaimer Banner */}
      <div className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50/70 p-4 text-xs text-blue-900">
        <Info className="mt-0.5 h-4.5 w-4.5 shrink-0 text-blue-600" />
        <div>
          <span className="font-semibold">Configurable Example Thresholds:</span> The default
          limits (Temperature &gt; 30°C, Humidity &gt; 70%, Light Intensity &lt; 100 lux) are
          configurable example thresholds for project demonstration,{' '}
          <strong>not universal safety standards</strong>. Adjust them below to match your
          indoor environment.
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Threshold Configuration Form */}
        <form
          onSubmit={handleSave}
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs lg:col-span-1"
        >
          <h2 className="text-base font-bold text-slate-900">Threshold Rules</h2>
          <p className="mt-1 text-xs text-slate-500">
            Warnings trigger immediately when incoming ESP32 readings cross these limits.
          </p>

          <div className="mt-5 space-y-4">
            <div>
              <label
                htmlFor="temp-threshold"
                className="block text-xs font-semibold text-slate-700"
              >
                Temperature Maximum (°C)
              </label>
              <p className="text-[11px] text-slate-400">Alert when above this value</p>
              <input
                id="temp-threshold"
                type="number"
                step="0.5"
                value={draft.temperatureMax}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, temperatureMax: Number(e.target.value) }))
                }
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="hum-threshold"
                className="block text-xs font-semibold text-slate-700"
              >
                Relative Humidity Maximum (%)
              </label>
              <p className="text-[11px] text-slate-400">Alert when above this value</p>
              <input
                id="hum-threshold"
                type="number"
                step="1"
                value={draft.humidityMax}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, humidityMax: Number(e.target.value) }))
                }
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="light-threshold"
                className="block text-xs font-semibold text-slate-700"
              >
                Light Intensity Minimum (lux)
              </label>
              <p className="text-[11px] text-slate-400">Alert when below this value</p>
              <input
                id="light-threshold"
                type="number"
                step="10"
                value={draft.lightMin}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, lightMin: Number(e.target.value) }))
                }
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#0B192C] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#162d4d] transition-colors"
            >
              <Save className="h-3.5 w-3.5" />
              Save Thresholds
            </button>
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>

          {savedNotice && (
            <p className="mt-3 text-xs font-medium text-emerald-600">
              Thresholds updated and applied.
            </p>
          )}
        </form>

        {/* Active Alerts + Recent Alert Log */}
        <div className="space-y-6 lg:col-span-2">
          {/* Active Warnings */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">
              Current Active Warnings ({activeAlerts.length})
            </h2>

            {!hasLatestReading ? (
              <div className="mt-4 flex items-center gap-3 rounded-xl bg-slate-50 p-4 text-xs text-slate-700 ring-1 ring-slate-200">
                <Info className="h-5 w-5 shrink-0 text-slate-500" />
                <div>
                  <p className="font-semibold">No available readings</p>
                  <p className="mt-0.5 text-slate-500">
                    Waiting for at least one reading from the backend to evaluate alert thresholds.
                  </p>
                </div>
              </div>
            ) : activeAlerts.length === 0 ? (
              <div className="mt-4 flex items-center gap-3 rounded-xl bg-emerald-50 p-4 text-xs text-emerald-800 ring-1 ring-emerald-200">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" />
                <div>
                  <p className="font-semibold">No active environmental alerts</p>
                  <p className="mt-0.5 text-emerald-700">
                    The latest reading from ESP32_01 is within all configured example thresholds.
                  </p>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {activeAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl p-4 text-xs ring-1 ${
                      alert.severity === 'critical'
                        ? 'bg-rose-50 text-rose-900 ring-rose-200'
                        : 'bg-amber-50 text-amber-900 ring-amber-200'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <AlertTriangle
                        className={`mt-0.5 h-4.5 w-4.5 shrink-0 ${
                          alert.severity === 'critical' ? 'text-rose-600' : 'text-amber-600'
                        }`}
                      />
                      <div>
                        <div className="font-bold">{alert.label}</div>
                        <div className="mt-0.5">
                          Measured{' '}
                          <span className="font-mono font-bold">
                            {alert.currentValue} {alert.unit}
                          </span>{' '}
                          ({alert.condition} configured limit of {alert.thresholdValue} {alert.unit})
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-[11px] opacity-80">
                      {formatDateTime(alert.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Historical Alert Log */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="text-base font-bold text-slate-900">Recent Threshold Events</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Evaluated against your current threshold configuration
            </p>

            {historicalAlerts.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                No recent readings violated the configured thresholds.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {historicalAlerts.map((item) => {
                  const isStillActive = activeAlerts.some((a) => a.id === item.id);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs"
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`h-2 w-2 rounded-full ${
                            item.severity === 'critical' ? 'bg-rose-500' : 'bg-amber-500'
                          }`}
                        />
                        <span className="font-semibold text-slate-800">{item.label}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            isStillActive
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {isStillActive ? 'Active' : 'Resolved'}
                        </span>
                        <span className="font-mono text-slate-600">
                          {item.currentValue} {item.unit}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-400">
                        {formatDateTime(item.timestamp)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
