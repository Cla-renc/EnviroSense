import { CheckCircle2, Database, FlaskConical, Server, ShieldCheck, XCircle } from 'lucide-react';
import { useState } from 'react';
import { API_ENDPOINTS, DEFAULT_SETTINGS } from '../config/api.config';
import { testApiConnection } from '../services/telemetryService';
import type { AppSettings, DataSourceMode, DemoScenario } from '../types/telemetry';

interface SettingsPageProps {
  settings: AppSettings;
  onUpdateSettings: (next: AppSettings) => void;
}

const SCENARIO_OPTIONS: { id: DemoScenario; label: string; description: string }[] = [
  {
    id: 'normal',
    label: 'Normal Indoor Conditions',
    description: 'Typical room temperature (~23–26°C), humidity (~50–60%), and daylight.',
  },
  {
    id: 'high_temp_humidity',
    label: 'High Temp & Humidity Warning',
    description: 'Simulates >30°C and >70% RH to demonstrate environmental alert triggers.',
  },
  {
    id: 'low_light',
    label: 'Low Ambient Light Warning',
    description: 'Simulates <100 lux on the BH1750 sensor to demonstrate low-light alerts.',
  },
  {
    id: 'device_offline',
    label: 'ESP32 Offline / Queued Flash',
    description: 'Simulates lost Wi-Fi/MQTT/HTTPS connectivity and queued local flash records.',
  },
];

export function SettingsPage({ settings, onUpdateSettings }: SettingsPageProps) {
  const [apiBaseUrl, setApiBaseUrl] = useState(settings.apiBaseUrl);
  const [deviceId, setDeviceId] = useState(settings.deviceId);
  const [refreshInterval, setRefreshInterval] = useState(settings.refreshIntervalSec);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  const handleModeChange = (mode: DataSourceMode) => {
    onUpdateSettings({ ...settings, dataSource: mode });
  };

  const handleSaveConnection = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({
      ...settings,
      apiBaseUrl: apiBaseUrl.trim().replace(/\/+$/, ''),
      deviceId: deviceId.trim() || 'ESP32_01',
      refreshIntervalSec: Math.max(3, Number(refreshInterval) || 10),
    });
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    const result = await testApiConnection(apiBaseUrl, deviceId);
    setTestResult(result);
    setTesting(false);
  };

  return (
    <div className="space-y-6">
      {/* Data Source Mode Switcher */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-base font-bold text-slate-900">Data Source Mode</h2>
        <p className="mt-1 text-xs text-slate-500">
          Switch seamlessly between realistic Demo Data and your live ESP32 Cloud REST API.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
          <button
            type="button"
            onClick={() => handleModeChange('mock')}
            className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-all ${
              settings.dataSource === 'mock'
                ? 'border-amber-400 bg-amber-50/70 ring-2 ring-amber-200'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-900">Demo Data (Mock Mode)</span>
                {settings.dataSource === 'mock' && (
                  <span className="rounded-full bg-amber-200 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-900">
                    Active
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Uses locally generated sample telemetry. Displays a visible &ldquo;Demo Data&rdquo;
                badge in the header.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleModeChange('api')}
            className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition-all ${
              settings.dataSource === 'api'
                ? 'border-blue-500 bg-blue-50/70 ring-2 ring-blue-200'
                : 'border-slate-200 bg-white hover:bg-slate-50'
            }`}
          >
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-100 text-blue-700">
              <Server className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-bold text-slate-900">Live Cloud API</span>
                {settings.dataSource === 'api' && (
                  <span className="rounded-full bg-blue-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                    Active
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-600">
                Fetches live ESP32 readings from your configured REST API &amp; Supabase/PostgreSQL
                backend.
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* Demo Scenario Controls (only active in Mock Mode) */}
      {settings.dataSource === 'mock' && (
        <section className="rounded-2xl border border-amber-200 bg-amber-50/40 p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4.5 w-4.5 text-amber-600" />
            <h2 className="text-base font-bold text-slate-900">Demo Presentation Scenarios</h2>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Simulate different environmental or connectivity states during your lecturer
            demonstration.
          </p>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {SCENARIO_OPTIONS.map((scenario) => (
              <button
                key={scenario.id}
                type="button"
                onClick={() => onUpdateSettings({ ...settings, demoScenario: scenario.id })}
                className={`rounded-xl border p-3.5 text-left transition-all ${
                  settings.demoScenario === scenario.id
                    ? 'border-amber-500 bg-white ring-2 ring-amber-200'
                    : 'border-slate-200 bg-white/80 hover:bg-white'
                }`}
              >
                <div className="text-xs font-bold text-slate-900">{scenario.label}</div>
                <div className="mt-1 text-[11px] text-slate-500">{scenario.description}</div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Backend API & Device Configuration */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSaveConnection}
          className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs"
        >
          <h2 className="text-base font-bold text-slate-900">API &amp; Device Configuration</h2>
          <p className="mt-1 text-xs text-slate-500">
            Configure your cloud backend base URL and target ESP32 device identifier.
          </p>

          <div className="mt-4 space-y-4">
            <div>
              <label htmlFor="api-base-url" className="block text-xs font-semibold text-slate-700">
                Cloud API Base URL
              </label>
              <input
                id="api-base-url"
                type="url"
                value={apiBaseUrl}
                onChange={(e) => setApiBaseUrl(e.target.value)}
                placeholder="http://localhost:3001"
                className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="device-id" className="block text-xs font-semibold text-slate-700">
                  Target Device ID
                </label>
                <input
                  id="device-id"
                  type="text"
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="refresh-interval"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Auto-Refresh (seconds)
                </label>
                <input
                  id="refresh-interval"
                  type="number"
                  min={3}
                  max={300}
                  value={refreshInterval}
                  onChange={(e) => setRefreshInterval(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="rounded-xl bg-[#0B192C] px-4 py-2 text-xs font-semibold text-white hover:bg-[#162d4d]"
            >
              Save Configuration
            </button>
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={testing}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {testing ? 'Testing...' : 'Test API Endpoint'}
            </button>
            <button
              type="button"
              onClick={() => {
                setApiBaseUrl(DEFAULT_SETTINGS.apiBaseUrl);
                setDeviceId(DEFAULT_SETTINGS.deviceId);
                setRefreshInterval(DEFAULT_SETTINGS.refreshIntervalSec);
                onUpdateSettings(DEFAULT_SETTINGS);
              }}
              className="ml-auto text-xs font-medium text-slate-500 hover:text-slate-800"
            >
              Restore Defaults
            </button>
          </div>

          {testResult && (
            <div
              className={`mt-4 flex items-start gap-2 rounded-xl p-3 text-xs ${
                testResult.ok
                  ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200'
                  : 'bg-rose-50 text-rose-800 ring-1 ring-rose-200'
              }`}
            >
              {testResult.ok ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              )}
              <span>{testResult.message}</span>
            </div>
          )}
        </form>

        {/* Configured REST API Endpoints Reference */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2">
            <Database className="h-4.5 w-4.5 text-blue-600" />
            <h2 className="text-base font-bold text-slate-900">REST API Integration Points</h2>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Standard endpoints expected by the dashboard when connected to your ESP32 cloud backend.
          </p>

          <div className="mt-4 space-y-2 font-mono text-xs">
            {[
              { method: 'POST', path: API_ENDPOINTS.ingestReading, desc: 'ESP32 HTTPS ingestion' },
              { method: 'GET', path: API_ENDPOINTS.latestReadings, desc: 'Latest sensor snapshot' },
              { method: 'GET', path: API_ENDPOINTS.readingsHistory, desc: 'Paginated/table log' },
              { method: 'GET', path: API_ENDPOINTS.readingsAnalytics, desc: 'Time-range series' },
              { method: 'GET', path: API_ENDPOINTS.deviceStatus, desc: 'ESP32 & protocol health' },
            ].map((ep) => (
              <div
                key={ep.path}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 ring-1 ring-slate-200/70"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                      ep.method === 'POST'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-blue-100 text-blue-800'
                    }`}
                  >
                    {ep.method}
                  </span>
                  <span className="text-slate-800">{ep.path}</span>
                </div>
                <span className="font-sans text-[11px] text-slate-500">{ep.desc}</span>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-[11px] text-slate-600">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            <span>
              Security note: Database credentials, Supabase service-role keys, and private MQTT
              broker passwords must remain strictly on your backend server and are never stored in
              frontend code.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
