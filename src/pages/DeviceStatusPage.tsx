import {
  CheckCircle2,
  Cpu,
  Globe,
  HardDrive,
  Radio,
  Send,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type { DeviceStatus, ServiceHealth } from '../types/telemetry';
import { formatDateTime, formatRelativeTime } from '../utils/formatters';

interface DeviceStatusPageProps {
  deviceStatus: DeviceStatus;
}

function HealthBadge({ status }: { status: ServiceHealth }) {
  const isConnected = status === 'Connected';
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${
        isConnected
          ? 'bg-emerald-50 text-emerald-700 ring-emerald-200'
          : 'bg-rose-50 text-rose-700 ring-rose-200'
      }`}
    >
      {isConnected ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
      {status}
    </span>
  );
}

export function DeviceStatusPage({ deviceStatus }: DeviceStatusPageProps) {
  const isOnline = deviceStatus.status === 'Online';
  const flashPercent = Math.round(
    (deviceStatus.flashStorage.usedKb / deviceStatus.flashStorage.totalKb) * 100
  );

  return (
    <div className="space-y-6">
      {/* Device Identity Header Card */}
      <div className="rounded-2xl border border-slate-200 bg-[#0B192C] p-6 text-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-blue-600/20 text-blue-400 ring-1 ring-blue-500/30">
              <Cpu className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="font-mono text-xl font-bold">{deviceStatus.deviceId}</h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    isOnline
                      ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/30'
                      : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-400/30'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'
                    }`}
                  />
                  {deviceStatus.status}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-300">
                {deviceStatus.deviceName} • Firmware{' '}
                <span className="font-mono">{deviceStatus.firmwareVersion}</span>
              </p>
            </div>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">
              Last Genuine ESP32 Transmission
            </div>
            <div className="mt-1 font-mono text-sm font-semibold text-white">
              {deviceStatus.lastTransmissionAt
                ? formatDateTime(deviceStatus.lastTransmissionAt)
                : 'No physical readings yet'}
            </div>
            <div className="text-xs text-slate-400">
              {deviceStatus.lastTransmissionAt
                ? `${formatRelativeTime(deviceStatus.lastTransmissionAt)} via ${deviceStatus.lastProtocol}`
                : 'Test records are excluded from device status'}
            </div>
          </div>
        </div>
      </div>

      {/* Communication Channels Grid: Wi-Fi, MQTT, HTTPS */}
      <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
        {/* Wi-Fi Status */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
                {deviceStatus.wifi.connected ? (
                  <Wifi className="h-4.5 w-4.5" />
                ) : (
                  <WifiOff className="h-4.5 w-4.5 text-rose-600" />
                )}
              </div>
              <h3 className="text-sm font-bold text-slate-900">Wi-Fi Connection</h3>
            </div>
            <HealthBadge status={deviceStatus.wifi.connected ? 'Connected' : 'Disconnected'} />
          </div>

          <dl className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500">SSID</dt>
              <dd className="font-mono font-semibold text-slate-800">{deviceStatus.wifi.ssid}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Signal Strength (RSSI)</dt>
              <dd className="font-mono font-semibold text-slate-800">
                {deviceStatus.wifi.rssiDbm} dBm
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Local IP</dt>
              <dd className="font-mono text-slate-700">{deviceStatus.wifi.ipAddress}</dd>
            </div>
          </dl>
        </div>

        {/* MQTT Status */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-50 text-cyan-600">
                <Radio className="h-4.5 w-4.5" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">MQTT Pipeline</h3>
            </div>
            <HealthBadge status={deviceStatus.mqtt.status} />
          </div>

          <dl className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-slate-500 shrink-0">Topic</dt>
              <dd className="truncate font-mono font-semibold text-slate-800">
                {deviceStatus.mqtt.topic}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">QoS Level</dt>
              <dd className="font-mono font-semibold text-slate-800">QoS {deviceStatus.mqtt.qos}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Last Published</dt>
              <dd className="font-mono text-slate-700">
                {formatRelativeTime(deviceStatus.mqtt.lastPublishedAt)}
              </dd>
            </div>
          </dl>
        </div>

        {/* HTTPS API Status */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                <Globe className="h-4.5 w-4.5" />
              </div>
              <h3 className="text-sm font-bold text-slate-900">HTTPS / REST API</h3>
            </div>
            <HealthBadge status={deviceStatus.https.status} />
          </div>

          <dl className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-xs">
            <div className="flex justify-between">
              <dt className="text-slate-500">Endpoint</dt>
              <dd className="font-mono font-semibold text-slate-800">
                {deviceStatus.https.endpoint}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Last HTTP Status</dt>
              <dd className="font-mono font-semibold text-slate-800">
                {deviceStatus.https.lastResponseCode}
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Last Sync</dt>
              <dd className="font-mono text-slate-700">
                {formatRelativeTime(deviceStatus.https.lastRequestAt)}
              </dd>
            </div>
          </dl>
        </div>
      </div>

      {/* Transmission Counters & Internal Flash Storage */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center gap-2.5">
            <Send className="h-4.5 w-4.5 text-blue-600" />
            <h3 className="text-base font-bold text-slate-900">Transmission Statistics</h3>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-3">
            <div className="rounded-xl bg-emerald-50/70 p-4 ring-1 ring-emerald-200/70">
              <div className="text-[11px] font-semibold uppercase text-emerald-700">Successful</div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-900">
                {deviceStatus.transmissions.successful.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl bg-rose-50/70 p-4 ring-1 ring-rose-200/70">
              <div className="text-[11px] font-semibold uppercase text-rose-700">Failed</div>
              <div className="mt-1 font-mono text-2xl font-bold text-rose-900">
                {deviceStatus.transmissions.failed.toLocaleString()}
              </div>
            </div>

            <div className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
              <div className="text-[11px] font-semibold uppercase text-slate-500">Reliability</div>
              <div className="mt-1 font-mono text-2xl font-bold text-slate-900">
                {deviceStatus.transmissions.successRatePercent}%
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <HardDrive className="h-4.5 w-4.5 text-slate-700" />
              <h3 className="text-base font-bold text-slate-900">ESP32 Internal Flash Buffer</h3>
            </div>
            <span className="font-mono text-xs font-semibold text-slate-600">
              {deviceStatus.flashStorage.usedKb} / {deviceStatus.flashStorage.totalKb} KB
            </span>
          </div>

          <div className="mt-4">
            <div className="h-3 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${flashPercent}%` }}
              />
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
              <span>Local LittleFS/SPIFFS usage: {flashPercent}%</span>
              <span>
                Queued offline records:{' '}
                <strong className="font-mono text-slate-800">
                  {deviceStatus.flashStorage.queuedRecords}
                </strong>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
