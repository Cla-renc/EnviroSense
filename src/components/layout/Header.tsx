import { FlaskConical, Menu, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import type { NavSection } from '../../types/telemetry';
import { formatRelativeTime } from '../../utils/formatters';

interface HeaderProps {
  activeSection: NavSection;
  isMock: boolean;
  isOnline: boolean;
  lastUpdatedAt: string | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  onOpenMobileMenu: () => void;
  onNavigateToSettings: () => void;
}

const SECTION_TITLES: Record<NavSection, { title: string; subtitle: string }> = {
  overview: {
    title: 'Overview',
    subtitle: 'Real-time indoor environmental summary & ESP32 node health',
  },
  'live-monitoring': {
    title: 'Live Monitoring',
    subtitle: 'Detailed DHT temperature/humidity & BH1750 light sensor telemetry',
  },
  'historical-data': {
    title: 'Historical Data',
    subtitle: 'Searchable, sortable log of stored ESP32 sensor transmissions',
  },
  analytics: {
    title: 'Analytics',
    subtitle: 'Interactive environmental trends across configurable time windows',
  },
  alerts: {
    title: 'Environmental Alerts',
    subtitle: 'Threshold monitoring and configurable warning rules',
  },
  'device-status': {
    title: 'Device Status',
    subtitle: 'ESP32_01 Wi-Fi, MQTT, HTTPS, and internal flash buffer diagnostics',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Data source mode, REST API integration endpoints, and demo controls',
  },
};

export function Header({
  activeSection,
  isMock,
  isOnline,
  lastUpdatedAt,
  isRefreshing,
  onRefresh,
  onOpenMobileMenu,
  onNavigateToSettings,
}: HeaderProps) {
  const meta = SECTION_TITLES[activeSection];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6 lg:px-8">
        {/* Left: Mobile menu button + Page Title */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 lg:hidden"
            aria-label="Open navigation menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                {meta.title}
              </h1>
              {isMock ? (
                <button
                  type="button"
                  onClick={onNavigateToSettings}
                  title="Currently displaying simulated sample data. Click to configure Real API mode."
                  className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-300/80 hover:bg-amber-100 transition-colors"
                >
                  <FlaskConical className="h-3.5 w-3.5 text-amber-600" />
                  Demo Data
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700 ring-1 ring-blue-200">
                  <span className="h-1.5 w-1.5 rounded-full bg-blue-600" />
                  Live Cloud API
                </span>
              )}
            </div>
            <p className="hidden text-xs text-slate-500 sm:block">{meta.subtitle}</p>
          </div>
        </div>

        {/* Right: Device badge + Last updated + Refresh */}
        <div className="flex items-center gap-2.5 sm:gap-3">
          <div
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ring-1 ${
              isOnline
                ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
                : 'bg-rose-50 text-rose-700 ring-rose-200'
            }`}
          >
            {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
            <span>ESP32_01: {isOnline ? 'Online' : 'Offline'}</span>
          </div>

          {lastUpdatedAt && (
            <span className="hidden md:inline-block text-xs text-slate-500">
              Updated {formatRelativeTime(lastUpdatedAt)}
            </span>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F294A] px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#173B69] disabled:opacity-60 transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>
    </header>
  );
}
