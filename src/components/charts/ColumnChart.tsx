import React from 'react';
import { cn } from '../../utils/cn';
import { textTones } from '../ui/tones';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';
import { maxOf } from './scale';

export interface ColumnDatum {
  label: string;
  value: number;
}

export interface ColumnChartProps extends ChartBaseProps {
  data: readonly ColumnDatum[];
  /** Index of a column to draw at full strength while the rest are dimmed. */
  highlightIndex?: number | null;
  /** Show every n-th category label (for crowded axes). */
  labelEvery?: number;
}

const WIDTH = 200;
const CHART_HEIGHT = 80;
const LABEL_HEIGHT = 14;
const GAP_RATIO = 0.25;

/** Vertical bars: weekday, BPM histogram, decades. */
export const ColumnChart = React.memo(function ColumnChart({
  label,
  tableHeaders,
  data,
  tone = 'pink',
  className,
  formatValue = defaultFormat,
  highlightIndex = null,
  labelEvery = 1,
}: ColumnChartProps) {
  const max = maxOf(data.map((d) => d.value));
  const slot = data.length > 0 ? WIDTH / data.length : WIDTH;
  const barWidth = slot * (1 - GAP_RATIO);

  return (
    <figure className={cn('m-0', textTones[tone], className)}>
      <svg viewBox={`0 0 ${WIDTH} ${CHART_HEIGHT + LABEL_HEIGHT}`} className="h-auto w-full" aria-hidden="true">
        <line x1="0" x2={WIDTH} y1={CHART_HEIGHT} y2={CHART_HEIGHT} stroke="currentColor" strokeOpacity={0.25} />
        {data.map((d, i) => {
          const height = max > 0 ? (Math.max(0, d.value) / max) * (CHART_HEIGHT - 4) : 0;
          const x = i * slot + (slot - barWidth) / 2;
          const dimmed = highlightIndex !== null && highlightIndex !== i;
          return (
            <g key={`${i}-${d.label}`}>
              <rect
                x={x}
                y={CHART_HEIGHT - height}
                width={barWidth}
                height={height}
                rx={1.5}
                fill="currentColor"
                fillOpacity={dimmed ? 0.4 : 0.9}
              >
                <title>{`${d.label}: ${formatValue(d.value)}`}</title>
              </rect>
              {i % labelEvery === 0 && (
                <text
                  x={i * slot + slot / 2}
                  y={CHART_HEIGHT + LABEL_HEIGHT - 3}
                  textAnchor="middle"
                  className="fill-fg-muted"
                  fontSize={7}
                >
                  {d.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <ChartTable caption={label} headers={tableHeaders} rows={data.map((d) => [d.label, formatValue(d.value)])} />
    </figure>
  );
});
