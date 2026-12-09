import { useCallback, useEffect, useMemo, useState } from 'react';
import { ErrorState, LoadingState } from './components/common/StateFeedback';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from './config/api.config';
import { AlertsPage } from './pages/AlertsPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { DeviceStatusPage } from './pages/DeviceStatusPage';
import { HistoricalDataPage } from './pages/HistoricalDataPage';
import { LiveMonitoringPage } from './pages/LiveMonitoringPage';
import { OverviewPage } from './pages/OverviewPage';
import { SettingsPage } from './pages/SettingsPage';
import {
  getAnalyticsData,
  getDeviceStatus,
  getLatestTelemetry,
  getReadingsHistory,
} from './services/telemetryService';
import type {
  AnalyticsSummary,
  AppSettings,
  DeviceStatus,
  LatestTelemetryResponse,
  NavSection,
  SensorReading,
  TimeRange,
} from './types/telemetry';
import { evaluateReadingAlerts } from './utils/formatters';

function loadInitialSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      thresholds: {
        ...DEFAULT_SETTINGS.thresholds,
        ...(parsed.thresholds ?? {}),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function App() {
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [activeSection, setActiveSection] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [telemetry, setTelemetry] = useState<LatestTelemetryResponse | null>(null);
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus | null>(null);
  const [history, setHistory] = useState<SensorReading[]>([]);
  const [analytics, setAnalytics] = useState<AnalyticsSummary | null>(null);
  const [analyticsRange, setAnalyticsRange] = useState<TimeRange>('24h');
  const [historyRange, setHistoryRange] = useState<TimeRange>('24h');

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isAnalyticsLoading, setIsAnalyticsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const handleUpdateSettings = (next: AppSettings) => {
    setSettings(next);
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const fetchCoreData = useCallback(
    async (silent = false) => {
      if (!silent) setIsLoading(true);
      setIsRefreshing(true);
      setError(null);

      try {
        const [latestRes, statusRes, historyRes] = await Promise.all([
          getLatestTelemetry(settings),
          getDeviceStatus(settings),
          getReadingsHistory(settings, { range: historyRange }),
        ]);

        setTelemetry(latestRes);
        setDeviceStatus(statusRes);
        setHistory(historyRes.readings);
        setLastUpdatedAt(new Date().toISOString());
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Failed to load telemetry from the configured data source.'
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [settings, historyRange]
  );

  const fetchAnalytics = useCallback(
    async (range: TimeRange) => {
      setIsAnalyticsLoading(true);
      setAnalyticsError(null);
      try {
        const res = await getAnalyticsData(settings, range);
        setAnalytics(res);
      } catch (err) {
        setAnalyticsError(
          err instanceof Error ? err.message : 'Failed to load analytics series.'
        );
      } finally {
        setIsAnalyticsLoading(false);
      }
    },
    [settings, historyRange]
  );

  // Initial load + reload when settings change
  useEffect(() => {
    void fetchCoreData(false);
  }, [fetchCoreData]);

  useEffect(() => {
    void fetchAnalytics(analyticsRange);
  }, [fetchAnalytics, analyticsRange]);

  // Auto-refresh interval
  useEffect(() => {
    const intervalMs = Math.max(3, settings.refreshIntervalSec) * 1000;
    const timer = setInterval(() => {
      void fetchCoreData(true);
      void fetchAnalytics(analyticsRange);
    }, intervalMs);

    return () => clearInterval(timer);
  }, [settings.refreshIntervalSec, fetchCoreData, fetchAnalytics, analyticsRange]);

  const activeAlerts = useMemo(() => {
    if (!telemetry?.latest) return [];
    return evaluateReadingAlerts(telemetry.latest, settings.thresholds);
  }, [telemetry, settings.thresholds]);

  const isMock = telemetry?.isMock ?? settings.dataSource === 'mock';
  const isOnline = deviceStatus?.status === 'Online';

  const handleManualRefresh = () => {
    void fetchCoreData(true);
    void fetchAnalytics(analyticsRange);
  };

  return (
    <div className="flex min-h-screen bg-[#F1F5F9] text-slate-900">
      <Sidebar
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        alertCount={activeAlerts.length}
        deviceId={settings.deviceId}
        isOnline={isOnline}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Header
          activeSection={activeSection}
          isMock={isMock}
          isOnline={isOnline}
          lastUpdatedAt={lastUpdatedAt}
          isRefreshing={isRefreshing}
          onRefresh={handleManualRefresh}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onNavigateToSettings={() => setActiveSection('settings')}
        />

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">
          <div className="mx-auto max-w-7xl">
            {isLoading && !telemetry ? (
              <LoadingState />
            ) : error && !telemetry && activeSection !== 'settings' ? (
              <div className="space-y-4">
                <ErrorState
                  title="Data Source Connection Error"
                  message={error}
                  onRetry={() => void fetchCoreData(false)}
                />
                {settings.dataSource === 'api' && (
                  <div className="rounded-2xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
                    Tip: Your dashboard is currently set to <strong>Live Cloud API</strong> mode (
                    <code className="font-mono">{settings.apiBaseUrl}</code>). If your backend is
                    not running yet, switch back to <strong>Demo Data</strong> in{' '}
                    <button
                      type="button"
                      onClick={() => setActiveSection('settings')}
                      className="font-semibold text-blue-600 underline"
                    >
                      Settings
                    </button>
                    .
                  </div>
                )}
              </div>
            ) : (
              <>
                {error && telemetry && activeSection !== 'settings' && (
                  <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                    <span>
                      <strong>Latest refresh failed:</strong> {error}. Showing last known readings.
                    </span>
                    <button
                      type="button"
                      onClick={() => void fetchCoreData(true)}
                      className="rounded-lg bg-amber-900 px-3 py-1.5 font-semibold text-white hover:bg-amber-800"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {activeSection === 'overview' && telemetry && deviceStatus && (
                  <OverviewPage
                    telemetry={telemetry}
                    deviceStatus={deviceStatus}
                    recentPoints={analytics?.points ?? history}
                    activeAlerts={activeAlerts}
                    onNavigate={setActiveSection}
                  />
                )}

                {activeSection === 'live-monitoring' && telemetry && (
                  <LiveMonitoringPage
                    telemetry={telemetry}
                    refreshIntervalSec={settings.refreshIntervalSec}
                    thresholds={settings.thresholds}
                  />
                )}

                {activeSection === 'historical-data' && (
                  <HistoricalDataPage
                    readings={history}
                    range={historyRange}
                    onRangeChange={setHistoryRange}
                    isLoading={isLoading}
                    error={error && history.length === 0 ? error : null}
                    onRetry={() => void fetchCoreData(false)}
                  />
                )}

                {activeSection === 'analytics' && (
                  <AnalyticsPage
                    analytics={analytics}
                    range={analyticsRange}
                    onRangeChange={setAnalyticsRange}
                    isLoading={isAnalyticsLoading}
                    error={analyticsError}
                    onRetry={() => void fetchAnalytics(analyticsRange)}
                  />
                )}

                {activeSection === 'alerts' && (
                  <AlertsPage
                    thresholds={settings.thresholds}
                    onUpdateThresholds={(thresholds) =>
                      handleUpdateSettings({ ...settings, thresholds })
                    }
                    activeAlerts={activeAlerts}
                    recentReadings={history}
                    hasLatestReading={Boolean(telemetry?.latest)}
                  />
                )}

                {activeSection === 'device-status' && deviceStatus && (
                  <DeviceStatusPage deviceStatus={deviceStatus} />
                )}

                {activeSection === 'settings' && (
                  <SettingsPage settings={settings} onUpdateSettings={handleUpdateSettings} />
                )}
              </>
            )}
          </div>
        </main>

        <footer className="border-t border-slate-200 bg-white px-4 py-3 text-center text-xs text-slate-500 sm:px-6 lg:px-8">
          IoT-Based Indoor Environmental Monitoring System Using ESP32 • DHT22 &amp; BH1750 Telemetry
        </footer>
      </div>
    </div>
  );
}

export default App;
