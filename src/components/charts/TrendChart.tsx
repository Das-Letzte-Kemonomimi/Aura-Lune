import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { solidTones } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';

export interface TrendPoint {
  /** Full name of the period, for the tooltip and the table ("5 March 2024"). */
  name: string;
  /** Short name for the axis ("5 Mar"). */
  tick: string;
  value: number;
}

export interface TrendChartProps extends ChartBaseProps {
  points: readonly TrendPoint[];
  /** Top of the value axis; the gridlines sit here and at half of it. */
  axisMax: number;
}

/** Names that fit under the bars side by side. */
const MAX_TICKS = 6;
/** Where the gridlines sit, as a share of the axis, from the top down. */
const GRIDLINES = [1, 0.5];

/**
 * Wide bars over time. Built from CSS boxes rather than an SVG, so it can fill any width while the
 * axis text keeps its size. The whole column answers the pointer, not only the painted bar.
 */
export const TrendChart = React.memo(function TrendChart({
  label,
  tableHeaders,
  points,
  axisMax,
  tone = 'pink',
  className,
  formatValue = defaultFormat,
}: TrendChartProps) {
  const every = Math.max(1, Math.ceil(points.length / MAX_TICKS));
  const columns = { gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))` };
  // A name spans the columns up to the next one; the last is left out when it would not fit.
  const ticks = points.flatMap((point, i) => {
    const span = Math.min(every, points.length - i);
    return i % every === 0 && span >= every * 0.6 ? [{ tick: point.tick, start: i + 1, span }] : [];
  });

  return (
    <ChartFrame className={className}>
      {/* The second column holds the names of the gridlines, clear of the bars. */}
      <div aria-hidden="true" className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 text-xxs text-fg-muted">
        <div className="relative h-44">
          {GRIDLINES.map((at) => (
            <div key={at} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${at * 100}%` }} />
          ))}
          <div className="absolute inset-0 grid border-b border-line-accent" style={columns}>
            {points.map((point, i) => (
              <div
                key={point.name}
                className="flex items-end justify-center px-px"
                data-tip={`${point.name}: ${formatValue(point.value)}`}
              >
                <div
                  className={cn('chart-mark chart-mark-grow-y w-full max-w-12 rounded-t', solidTones[tone])}
                  style={{
                    height: point.value > 0 && axisMax > 0 ? `max(2px, ${(point.value / axisMax) * 100}%)` : 0,
                    ...cssVars({ '--i': i, '--stagger': `${Math.round(400 / points.length)}ms` }),
                  }}
                />
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-col justify-between pb-22 text-right leading-none tabular-nums">
          {GRIDLINES.map((at) => (
            <span key={at} className="h-0 -translate-y-[0.5em] whitespace-nowrap">
              {formatValue(axisMax * at)}
            </span>
          ))}
        </div>
        <div className="mt-1.5 grid" style={columns}>
          {ticks.map(({ tick, start, span }) => (
            <span
              key={start}
              className={cn('truncate', every === 1 && 'text-center')}
              style={{ gridColumn: `${start} / span ${span}` }}
            >
              {tick}
            </span>
          ))}
        </div>
      </div>
      <ChartTable caption={label} headers={tableHeaders} rows={points.map((p) => [p.name, formatValue(p.value)])} />
    </ChartFrame>
  );
});
