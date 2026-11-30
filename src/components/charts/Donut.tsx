import React from 'react';
import { cn } from '../../utils/cn';
import type { Tone } from '../ui';
import { textTones } from '../ui/tones';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';
import { ringSegmentPath, sliceAngles } from './scale';

export interface DonutDatum {
  label: string;
  value: number;
}

export interface DonutProps extends Omit<ChartBaseProps, 'tone'> {
  data: readonly DonutDatum[];
  /** Colours of the slices in order; repeats when there are more slices than tones. */
  tones?: readonly Tone[];
  /** Short text in the middle of the ring (a total or a title). */
  centerLabel?: string;
}

const DEFAULT_TONES: readonly Tone[] = ['pink', 'purple', 'cyan', 'green', 'amber', 'red'];
const SIZE = 100;
const CENTER = SIZE / 2;

/** Share of a whole: formats, genres. */
export const Donut = React.memo(function Donut({
  label,
  tableHeaders,
  data,
  tones = DEFAULT_TONES,
  centerLabel,
  className,
  formatValue = defaultFormat,
}: DonutProps) {
  const slices = sliceAngles(data.map((d) => d.value));

  return (
    <figure className={cn('m-0', className)}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-auto w-full" aria-hidden="true">
        {slices.length === 0 && (
          <circle cx={CENTER} cy={CENTER} r={34} fill="none" stroke="currentColor" strokeOpacity={0.15} strokeWidth={14} className="text-fg-muted" />
        )}
        {slices.map((slice) => {
          const datum = data[slice.index];
          return (
            <path
              key={slice.index}
              d={ringSegmentPath(CENTER, CENTER, 27, 41, slice.startDeg, slice.endDeg)}
              fill="currentColor"
              className={textTones[tones[slice.index % tones.length]]}
            >
              <title>{`${datum.label}: ${formatValue(datum.value)} (${Math.round(slice.fraction * 100)}%)`}</title>
            </path>
          );
        })}
        {centerLabel && (
          <text x={CENTER} y={CENTER} textAnchor="middle" dominantBaseline="middle" className="fill-fg" fontSize={9} fontWeight={700}>
            {centerLabel}
          </text>
        )}
      </svg>
      <ChartTable caption={label} headers={tableHeaders} rows={data.map((d) => [d.label, formatValue(d.value)])} />
    </figure>
  );
});
