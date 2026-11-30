import React from 'react';
import { cn } from '../../utils/cn';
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
  const { points, area, coords } = sparklineGeometry(values, WIDTH, HEIGHT);

  return (
    <ChartFrame className={cn(textTones[tone], className)}>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full" aria-hidden="true">
        {area && <path d={area} fill="currentColor" fillOpacity={0.15} />}
        {coords.length > 1 && (
          <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {coords.map((c, i) => (
          <circle key={i} cx={c.x} cy={c.y} r={i === coords.length - 1 ? 2.2 : 1.2} fill="currentColor" fillOpacity={i === coords.length - 1 ? 1 : 0.6}
 data-tip={`${categories[i] ?? ''}: ${formatValue(values[i])}`}
 />
        ))}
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
