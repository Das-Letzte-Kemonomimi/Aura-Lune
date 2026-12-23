import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { solidTones } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';
import { maxOf } from './scale';

export interface ColumnDatum {
  label: string;
  value: number;
}

export interface ColumnChartProps extends ChartBaseProps {
  data: readonly ColumnDatum[];
  /** Short value written above each bar when they all have room for it (a compact number); the tooltip keeps the full value. */
  formatBarLabel?: (value: number) => string;
  /** What the bars measure ("Bar height = plays"), shown under the chart. */
  caption?: React.ReactNode;
}

/** Small-text characters that fit side by side across the narrowest chart (20rem), gaps included. */
const ROW_CHARS = 42;

const longest = (texts: readonly string[]) => Math.max(1, ...texts.map((text) => text.length));

/**
 * Vertical bars per category: tempo ranges, release years. Built from CSS boxes, so it fills any
 * width while its text keeps its size. Crowded axes name every n-th column.
 */
export const ColumnChart = React.memo(function ColumnChart({
  label,
  tableHeaders,
  data,
  tone = 'pink',
  className,
  formatValue = defaultFormat,
  formatBarLabel,
  caption,
}: ColumnChartProps) {
  const max = maxOf(data.map((d) => d.value));
  const values = formatBarLabel ? data.map((d) => (d.value > 0 ? formatBarLabel(d.value) : '')) : [];
  const showValues = (longest(values) + 1) * data.length <= ROW_CHARS;
  const namesThatFit = Math.max(1, Math.floor(ROW_CHARS / (longest(data.map((d) => d.label)) + 1)));
  const labelEvery = Math.max(1, Math.ceil(data.length / namesThatFit));

  return (
    <ChartFrame className={className}>
      <div className="flex text-xxs" aria-hidden="true">
        {data.map((d, i) => (
          <div key={d.label} className="min-w-0 flex-1" data-tip={`${d.label}: ${formatValue(d.value)}`}>
            <div className="flex h-40 flex-col items-center justify-end border-b border-line-accent px-0.5">
              {showValues && <span className="font-semibold text-fg-secondary tabular-nums">{values[i]}</span>}
              <div
                className={cn('chart-mark chart-mark-grow-y w-full max-w-12 rounded-t', solidTones[tone])}
                // The tallest bar leaves a line of room for the value above it.
                style={{ height: `${max > 0 ? (Math.max(0, d.value) / max) * 86 : 0}%`, ...cssVars({ '--i': i }) }}
              />
            </div>
            <div className="mt-1.5 flex h-4 justify-center whitespace-nowrap text-fg-muted">
              {i % labelEvery === 0 && <span>{d.label}</span>}
            </div>
          </div>
        ))}
      </div>
      {caption && (
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xxs text-fg-muted" aria-hidden="true">
          {caption}
        </p>
      )}
      <ChartTable caption={label} headers={tableHeaders} rows={data.map((d) => [d.label, formatValue(d.value)])} />
    </ChartFrame>
  );
});
