import { ArrowUpDown, ChevronLeft, ChevronRight, Download, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { EmptyState, ErrorState, LoadingState } from '../components/common/StateFeedback';
import type { CommunicationProtocol, SensorReading, TimeRange } from '../types/telemetry';
import { exportReadingsToCsv, formatDateTime } from '../utils/formatters';

interface HistoricalDataPageProps {
  readings: SensorReading[];
  range: TimeRange;
  onRangeChange: (range: TimeRange) => void;
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
}

const TIME_RANGES: { id: TimeRange; label: string }[] = [
  { id: '1h', label: '1h' },
  { id: '24h', label: '24h' },
  { id: '7d', label: '7d' },
  { id: '30d', label: '30d' },
];

type SortField = 'timestamp' | 'temperature' | 'humidity' | 'lightIntensity' | 'deviceId' | 'protocol';
type SortDirection = 'asc' | 'desc';

export function HistoricalDataPage({
  readings,
  range,
  onRangeChange,
  isLoading,
  error,
  onRetry,
}: HistoricalDataPageProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [protocolFilter, setProtocolFilter] = useState<'ALL' | CommunicationProtocol>('ALL');
  const [sortField, setSortField] = useState<SortField>('timestamp');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
    setCurrentPage(1);
  };

  const filteredAndSorted = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = readings.filter((r) => {
      if (protocolFilter !== 'ALL' && r.protocol !== protocolFilter) {
        return false;
      }
      if (!q) return true;

      const dateStr = formatDateTime(r.timestamp).toLowerCase();
      return (
        dateStr.includes(q) ||
        r.deviceId.toLowerCase().includes(q) ||
        r.protocol.toLowerCase().includes(q) ||
        r.temperature.toFixed(1).includes(q) ||
        r.humidity.toFixed(1).includes(q) ||
        Math.round(r.lightIntensity).toString().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      let comparison = 0;
      if (sortField === 'timestamp') {
        comparison = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
      } else if (sortField === 'temperature') {
        comparison = a.temperature - b.temperature;
      } else if (sortField === 'humidity') {
        comparison = a.humidity - b.humidity;
      } else if (sortField === 'lightIntensity') {
        comparison = a.lightIntensity - b.lightIntensity;
      } else if (sortField === 'deviceId') {
        comparison = a.deviceId.localeCompare(b.deviceId);
      } else if (sortField === 'protocol') {
        comparison = a.protocol.localeCompare(b.protocol);
      }
      return sortDirection === 'asc' ? comparison : -comparison;
    });
  }, [readings, searchQuery, protocolFilter, sortField, sortDirection]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedRows = filteredAndSorted.slice((safePage - 1) * pageSize, safePage * pageSize);

  if (isLoading && readings.length === 0) {
    return <LoadingState message="Loading historical sensor readings..." />;
  }

  if (error) {
    return <ErrorState message={error} onRetry={onRetry} />;
  }

  return (
    <div className="space-y-4">
      {/* Toolbar: Search, Protocol Filter, Page Size, CSV Export */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            placeholder="Search by date, temperature, humidity, lux, protocol..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5">
            {TIME_RANGES.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onRangeChange(item.id);
                  setCurrentPage(1);
                }}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  range === item.id
                    ? 'bg-[#0B192C] text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <select
            value={protocolFilter}
            onChange={(e) => {
              setProtocolFilter(e.target.value as 'ALL' | CommunicationProtocol);
              setCurrentPage(1);
            }}
            aria-label="Filter by communication protocol"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value="ALL">All Protocols</option>
            <option value="MQTT">MQTT Only</option>
            <option value="HTTPS">HTTPS Only</option>
          </select>

          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setCurrentPage(1);
            }}
            aria-label="Rows per page"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none"
          >
            <option value={10}>10 / page</option>
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
          </select>

          <button
            type="button"
            onClick={() => exportReadingsToCsv(filteredAndSorted)}
            disabled={filteredAndSorted.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Table */}
      {filteredAndSorted.length === 0 ? (
        <EmptyState
          title="No matching sensor readings"
          description="No historical records match your current search or protocol filter."
        />
      ) : (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  {(
                    [
                      ['timestamp', 'Date and Time'],
                      ['temperature', 'Temperature (°C)'],
                      ['humidity', 'Humidity (%)'],
                      ['lightIntensity', 'Light Intensity (lux)'],
                      ['deviceId', 'Device ID'],
                      ['protocol', 'Communication Protocol'],
                    ] as [SortField, string][]
                  ).map(([field, label]) => (
                    <th key={field} scope="col" className="px-4 py-3.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleSort(field)}
                        className="inline-flex items-center gap-1.5 font-semibold text-slate-600 hover:text-slate-900"
                      >
                        {label}
                        <ArrowUpDown
                          className={`h-3.5 w-3.5 ${
                            sortField === field ? 'text-blue-600' : 'text-slate-400'
                          }`}
                        />
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {paginatedRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      {formatDateTime(row.timestamp)}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {row.temperature.toFixed(1)} °C
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {row.humidity.toFixed(1)} %
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                      {Math.round(row.lightIntensity)} lux
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700 whitespace-nowrap">
                      {row.deviceId}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          row.protocol === 'MQTT'
                            ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200'
                            : 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200'
                        }`}
                      >
                        {row.protocol}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/60 px-4 py-3 text-xs text-slate-600">
            <span>
              Showing{' '}
              <strong className="font-semibold text-slate-900">
                {(safePage - 1) * pageSize + 1}
              </strong>
              –
              <strong className="font-semibold text-slate-900">
                {Math.min(safePage * pageSize, filteredAndSorted.length)}
              </strong>{' '}
              of <strong className="font-semibold text-slate-900">{filteredAndSorted.length}</strong>{' '}
              readings
            </span>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage === 1}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Prev
              </button>
              <span className="px-2 font-mono font-semibold text-slate-800">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage === totalPages}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
