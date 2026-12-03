import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { textTones } from '../ui/tones';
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
  /** Index of a column to draw at full strength while the rest are dimmed. */
  highlightIndex?: number | null;
  /** Show every n-th category label (for crowded axes). */
  labelEvery?: number;
  /** Short value written above each bar that has room for it (a compact number); the tooltip keeps the full value. */
  formatBarLabel?: (value: number) => string;
  /** What the bars measure ("Bar height = plays"), shown under the chart. */
  caption?: React.ReactNode;
}

const WIDTH = 200;
const VALUE_HEIGHT = 10;
const CHART_HEIGHT = 80;
const LABEL_HEIGHT = 14;
const GAP_RATIO = 0.25;
const VALUE_FONT = 6.5;
/** Average glyph width as a share of the font size, to tell whether a value fits over its bar. */
const GLYPH_RATIO = 0.62;

/** Vertical bars: weekday, BPM histogram, decades. Values sit above the bars wherever they fit. */
export const ColumnChart = React.memo(function ColumnChart({
  label,
  tableHeaders,
  data,
  tone = 'pink',
  className,
  formatValue = defaultFormat,
  highlightIndex = null,
  labelEvery = 1,
  formatBarLabel,
  caption,
}: ColumnChartProps) {
  const max = maxOf(data.map((d) => d.value));
  const slot = data.length > 0 ? WIDTH / data.length : WIDTH;
  const barWidth = slot * (1 - GAP_RATIO);
  const baseline = VALUE_HEIGHT + CHART_HEIGHT;

  return (
    <ChartFrame className={cn(textTones[tone], className)}>
      <svg viewBox={`0 0 ${WIDTH} ${baseline + LABEL_HEIGHT}`} className="h-auto w-full" aria-hidden="true">
        <line x1="0" x2={WIDTH} y1={baseline} y2={baseline} stroke="currentColor" strokeOpacity={0.25} />
        {data.map((d, i) => {
          const height = max > 0 ? (Math.max(0, d.value) / max) * (CHART_HEIGHT - 4) : 0;
          const x = i * slot + (slot - barWidth) / 2;
          const dimmed = highlightIndex !== null && highlightIndex !== i;
          const valueText = formatBarLabel && d.value > 0 ? formatBarLabel(d.value) : '';
          const fits = valueText.length * VALUE_FONT * GLYPH_RATIO <= slot;
          return (
            <g key={`${i}-${d.label}`} style={cssVars({ '--i': i })}>
              <rect
                x={x}
                y={baseline - height}
                width={barWidth}
                height={height}
                rx={1.5}
                fill="currentColor"
                fillOpacity={dimmed ? 0.4 : 0.9}
                className="chart-mark chart-mark-grow-y"
                data-tip={`${d.label}: ${formatValue(d.value)}`}
              />
              {valueText && fits && (
                <text
                  x={i * slot + slot / 2}
                  y={baseline - height - 2}
                  textAnchor="middle"
                  className="chart-mark chart-mark-fade fill-fg-secondary"
                  fontSize={VALUE_FONT}
                  fontWeight={600}
                >
                  {valueText}
                </text>
              )}
              {i % labelEvery === 0 && (
                <text
                  x={i * slot + slot / 2}
                  y={baseline + LABEL_HEIGHT - 3}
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
      {caption && (
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xxs text-fg-muted" aria-hidden="true">
          {caption}
        </p>
      )}
      <ChartTable caption={label} headers={tableHeaders} rows={data.map((d) => [d.label, formatValue(d.value)])} />
    </ChartFrame>
  );
});
