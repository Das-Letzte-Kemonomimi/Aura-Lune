import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { textTones } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';
import { sparklineGeometry } from './scale';

export interface SparklineProps extends ChartBaseProps {
  values: readonly number[];
  /** Name of each point (a month), for the table and tooltips; same length as `values`. */
  categories: readonly string[];
  /** Write the first and the last point (name and value) under the line. */
  showEnds?: boolean;
}

const WIDTH = 120;
const HEIGHT = 36;
/** Dot radius; a long series gets smaller dots so they do not run together. */
const DOT_RADIUS = 1.9;
const DOT_RADIUS_DENSE = 1.2;
const DENSE_FROM = 36;
/** Invisible ring around each dot, so the tooltip is easy to hit. */
const HIT_STROKE = 6;
/** Room kept around the line so the biggest dot is not cut off at the edge. */
const EDGE_PAD = 4;

/** A small trend line: library growth, plays per month. */
export const Sparkline = React.memo(function Sparkline({
  label,
  tableHeaders,
  values,
  categories,
  tone = 'pink',
  className,
  formatValue = defaultFormat,
  showEnds = false,
}: SparklineProps) {
  const { points, area, coords } = sparklineGeometry(values, WIDTH, HEIGHT, EDGE_PAD);

  return (
    <ChartFrame className={cn(textTones[tone], className)}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full" aria-hidden="true">
        {area && (
          <path d={area} fill="currentColor" fillOpacity={0.15} className="chart-mark chart-mark-fade" style={cssVars({ '--i': 6 })} />
        )}
        {coords.length > 1 && (
          <polyline
            points={points}
            pathLength={1}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            className="chart-mark chart-mark-draw"
          />
        )}
        {coords.map((c, i) => {
          const dot = coords.length > DENSE_FROM ? DOT_RADIUS_DENSE : DOT_RADIUS;
          const last = i === coords.length - 1;
          return (
            <circle
              key={i}
              cx={c.x}
              cy={c.y}
              r={last ? dot + 0.9 : dot}
              fill="currentColor"
              stroke="transparent"
              strokeWidth={HIT_STROKE}
              className="chart-mark chart-mark-dot"
              // Dots follow the line as it is drawn, whatever the length of the series.
              style={cssVars({ '--i': i, '--stagger': `${Math.round(900 / Math.max(1, coords.length))}ms` })}
              data-tip={`${categories[i] ?? ''}: ${formatValue(values[i])}`}
            />
          );
        })}
      </svg>
      {showEnds && values.length > 1 && (
        <div className="mt-1.5 flex justify-between gap-3 text-xxs text-fg-muted" aria-hidden="true">
          <span>
            {categories[0]} · <strong className="font-semibold text-fg-secondary">{formatValue(values[0])}</strong>
          </span>
          <span className="text-right">
            {categories[values.length - 1]} ·{' '}
            <strong className="font-semibold text-fg">{formatValue(values[values.length - 1])}</strong>
          </span>
        </div>
      )}
      <ChartTable
        caption={label}
        headers={tableHeaders}
        rows={values.map((v, i): [string, string] => [categories[i] ?? String(i + 1), formatValue(v)])}
      />
    </ChartFrame>
  );
});
