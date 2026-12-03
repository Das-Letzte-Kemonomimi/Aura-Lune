import React from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { textTones } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartTable } from './ChartTable';
import { HEAT_OPACITY, defaultFormat, type ChartBaseProps } from './chartTypes';
import { intensityLevel, maxOf } from './scale';

export interface WeekHeatmapProps extends ChartBaseProps {
  /** `cells[weekday][hour]`, Monday first, 7 x 24. */
  cells: readonly (readonly number[])[];
  /** Seven weekday names, Monday first. */
  weekdayLabels: readonly string[];
  /** Words for the ends of the "less to more" legend; the legend is skipped without them. */
  legend?: { less: string; more: string };
}

/** Hours that get a label above the grid; each label spans the six columns up to the next one. */
const HOUR_TICKS = [0, 6, 12, 18] as const;

const heatPercent = (value: number, max: number) => `${Math.round(HEAT_OPACITY[intensityLevel(value, max)] * 100)}%`;

/**
 * Weekday x hour grid: when in the week the listening happens. Built as a CSS grid rather than an
 * SVG, so the cells stretch to whatever width and height the parent gives the chart (the rows share
 * the height of the clock beside it) while the labels keep their size.
 */
export const WeekHeatmap = React.memo(function WeekHeatmap({
  label,
  tableHeaders,
  cells,
  weekdayLabels,
  tone = 'cyan',
  className,
  formatValue = defaultFormat,
  legend,
}: WeekHeatmapProps) {
  const max = maxOf(cells.flat());

  return (
    <ChartFrame hover="lift" className={cn('flex flex-col gap-3', textTones[tone], className)}>
      <div
        aria-hidden="true"
        className="grid flex-1 grid-cols-[auto_repeat(24,minmax(0,1fr))] grid-rows-[auto_repeat(7,minmax(1.375rem,1fr))] gap-0.5 sm:gap-1"
      >
        <span />
        {HOUR_TICKS.map((hour) => (
          <span key={hour} className="col-span-6 text-ui leading-none text-fg-muted">
            {hour}
          </span>
        ))}
        {cells.map((row, weekday) => (
          <React.Fragment key={weekday}>
            <span className="flex items-center pr-2 text-ui text-fg-muted">{weekdayLabels[weekday] ?? ''}</span>
            {row.map((value, hour) => (
              <span
                key={hour}
                className="chart-mark chart-mark-fade min-w-0 rounded-sm bg-current/(--heat)"
                // The level is the colour's alpha, not `opacity`, which the hover and entrance styles own.
                style={cssVars({ '--heat': heatPercent(value, max), '--i': hour, '--stagger': '15ms' })}
                data-tip={`${weekdayLabels[weekday] ?? ''} ${String(hour).padStart(2, '0')}:00: ${formatValue(value)}`}
              />
            ))}
          </React.Fragment>
        ))}
      </div>
      {legend && (
        <div className="flex items-center justify-end gap-1.5 text-xxs" aria-hidden="true">
          <span className="text-fg-muted">{legend.less}</span>
          {HEAT_OPACITY.map((opacity) => (
            <span key={opacity} className="size-2.5 rounded-xs bg-current" style={{ opacity }} />
          ))}
          <span className="text-fg-muted">{legend.more}</span>
        </div>
      )}
      <ChartTable
        caption={label}
        headers={tableHeaders}
        rows={cells.flatMap((row, weekday) =>
          row.map((value, hour): [string, string] => [
            `${weekdayLabels[weekday] ?? ''} ${String(hour).padStart(2, '0')}:00`,
            formatValue(value),
          ]),
        )}
      />
    </ChartFrame>
  );
});
