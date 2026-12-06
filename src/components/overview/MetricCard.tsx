import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import type { ReactNode } from 'react';
import { calculateDelta } from '../../utils/formatters';

interface MetricCardProps {
  title: string;
  value: string;
  unit: string;
  previousValue?: number | null;
  currentNumeric: number;
  icon: ReactNode;
  accentBgClass: string;
  accentTextClass: string;
  subtitle?: string;
  isAlert?: boolean;
}

export function MetricCard({
  title,
  value,
  unit,
  previousValue,
  currentNumeric,
  icon,
  accentBgClass,
  accentTextClass,
  subtitle,
  isAlert = false,
}: MetricCardProps) {
  const delta = calculateDelta(currentNumeric, previousValue);

  return (
    <div
      className={`rounded-2xl border bg-white p-5 shadow-xs transition-all hover:shadow-md ${
        isAlert ? 'border-amber-300 ring-1 ring-amber-200' : 'border-slate-200'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">{title}</p>
          <div className="mt-2.5 flex items-baseline gap-1.5">
            <span className="font-mono text-3xl font-bold tracking-tight text-slate-900">
              {value}
            </span>
            <span className="text-sm font-semibold text-slate-500">{unit}</span>
          </div>
        </div>
        <div
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${accentBgClass} ${accentTextClass}`}
        >
          {icon}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs">
        <div className="flex items-center gap-1.5">
          {delta.direction === 'up' && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-blue-50 px-1.5 py-0.5 font-mono font-semibold text-blue-700">
              <ArrowUpRight className="h-3.5 w-3.5" />
              {delta.formatted} {unit}
            </span>
          )}
          {delta.direction === 'down' && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono font-semibold text-slate-700">
              <ArrowDownRight className="h-3.5 w-3.5" />
              {delta.formatted} {unit}
            </span>
          )}
          {delta.direction === 'flat' && (
            <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 font-mono font-semibold text-slate-600">
              <Minus className="h-3.5 w-3.5" />
              0.0 {unit}
            </span>
          )}
          <span className="text-slate-500">
            {previousValue !== null && previousValue !== undefined
              ? `vs prev (${previousValue}${unit ? ` ${unit}` : ''})`
              : 'no prior reading'}
          </span>
        </div>

        {subtitle && <span className="font-medium text-slate-400">{subtitle}</span>}
      </div>
    </div>
  );
}
