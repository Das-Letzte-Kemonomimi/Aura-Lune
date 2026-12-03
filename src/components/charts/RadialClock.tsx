import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { textTones } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartTable } from './ChartTable';
import { defaultFormat, type ChartBaseProps } from './chartTypes';
import { maxOf, polarToCartesian, ringSegmentPath } from './scale';

export interface RadialClockProps extends ChartBaseProps {
  /** Listening per local hour, 24 entries starting at 00:00. */
  byHour: readonly number[];
  /** The hour to draw at full strength; defaults to the busiest one. */
  peakHour?: number | null;
  /** Big text in the middle of the ring, e.g. the peak hour. */
  centerLabel?: string;
  /** A small line under `centerLabel`. */
  centerCaption?: string;
  /** Drawn in white with larger labels, for a vivid background such as the Recap story. */
  onColour?: boolean;
}

const SIZE = 120;
const CENTER = SIZE / 2;
const INNER = 26;
const OUTER = 58;
const MIN_BAR = 2;
/** Room around the ring for the hour labels, which sit just outside it. */
const MARGIN = 10;
const HOUR_LABELS = [0, 6, 12, 18] as const;

const hourName = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

/** A 24-hour clock of polar bars; the longer the bar, the more was heard in that hour. */
export const RadialClock = React.memo(function RadialClock({
  label,
  tableHeaders,
  byHour,
  peakHour,
  centerLabel,
  centerCaption,
  onColour = false,
  tone = 'purple',
  className,
  formatValue = defaultFormat,
}: RadialClockProps) {
  const max = maxOf(byHour);
  const peak = peakHour ?? (max > 0 ? byHour.indexOf(max) : null);
  const step = 360 / 24;

  return (
    <ChartFrame className={cn(onColour ? 'text-white' : textTones[tone], className)}>
      <svg
        viewBox={`${-MARGIN} ${-MARGIN} ${SIZE + MARGIN * 2} ${SIZE + MARGIN * 2}`}
        className="h-auto w-full"
        style={cssVars({ '--chart-origin': `${CENTER}px ${CENTER}px`, '--stagger': '25ms' })}
        aria-hidden="true"
      >
        <circle cx={CENTER} cy={CENTER} r={OUTER + 1} fill="none" stroke="currentColor" strokeOpacity={0.12} strokeDasharray="1 2" />
        <circle cx={CENTER} cy={CENTER} r={INNER - 2} fill="none" stroke="currentColor" strokeOpacity={0.2} />
        {byHour.map((value, hour) => {
          const length = max > 0 ? Math.max(MIN_BAR, (Math.max(0, value) / max) * (OUTER - INNER)) : MIN_BAR;
          const start = hour * step + 1;
          return (
            <path
              key={hour}
              d={ringSegmentPath(CENTER, CENTER, INNER, INNER + length, start, start + step - 2)}
              fill="currentColor"
              fillOpacity={hour === peak ? 1 : value > 0 ? (onColour ? 0.6 : 0.5) : onColour ? 0.2 : 0.12}
              className="chart-mark chart-mark-radial"
              style={cssVars({ '--i': hour })}
              data-tip={`${hourName(hour)}: ${formatValue(value)}`}
            />
          );
        })}
        {centerLabel && (
          <text x={CENTER} y={centerCaption ? CENTER - 1 : CENTER} textAnchor="middle" dominantBaseline="middle" className={cn('chart-mark chart-mark-fade', onColour ? 'fill-white' : 'fill-fg')} style={cssVars({ '--i': 12 })} fontSize={11} fontWeight={800}>
            {centerLabel}
          </text>
        )}
        {centerLabel && centerCaption && (
          <text x={CENTER} y={CENTER + 8} textAnchor="middle" dominantBaseline="middle" className={cn('chart-mark chart-mark-fade', onColour ? 'fill-white' : 'fill-fg-muted')} style={cssVars({ '--i': 14 })} fontSize={onColour ? 5.5 : 4.5}>
            {centerCaption}
          </text>
        )}
        {HOUR_LABELS.map((hour) => {
          const at = polarToCartesian(CENTER, CENTER, OUTER + 7, hour * step + step / 2);
          return (
            <text key={hour} x={at.x} y={at.y} textAnchor="middle" dominantBaseline="middle" className={onColour ? 'fill-white' : 'fill-fg-muted'} fontSize={onColour ? 7.5 : 6}>
              {hour}
            </text>
          );
        })}
      </svg>
      <ChartTable
        caption={label}
        headers={tableHeaders}
        rows={byHour.map((value, hour) => [hourName(hour), formatValue(value)])}
      />
    </ChartFrame>
  );
});
