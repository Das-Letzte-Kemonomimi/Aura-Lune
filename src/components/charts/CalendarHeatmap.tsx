import React, { useMemo } from 'react';
import { cn } from '../../utils/cn';
import { textTones } from '../ui/tones';
import { ChartTable } from './ChartTable';
import { HEAT_OPACITY, defaultFormat, type ChartBaseProps } from './chartTypes';
import { calendarCells, intensityLevel, maxOf } from './scale';

export interface CalendarHeatmapProps extends ChartBaseProps {
  /** Listening per local day; days that are missing count as silent. */
  days: readonly { date: string; ms: number }[];
  /** First and last day to draw, `YYYY-MM-DD` (a month or a whole year). */
  start: string;
  end: string;
}

const CELL = 9;
const GAP = 2;
/** On-screen width of one week column, so a short range keeps small cells instead of stretching to the panel. */
const COLUMN_PX = 22;

/** A GitHub-style grid of days: one column per week, Monday at the top. */
export const CalendarHeatmap = React.memo(function CalendarHeatmap({
  label,
  tableHeaders,
  days,
  start,
  end,
  tone = 'green',
  className,
  formatValue = defaultFormat,
}: CalendarHeatmapProps) {
  const { grid, byDate, max } = useMemo(() => {
    const lookup = new Map(days.map((d) => [d.date, d.ms]));
    return { grid: calendarCells(start, end), byDate: lookup, max: maxOf(days.map((d) => d.ms)) };
  }, [days, start, end]);
  const columns = grid.length > 0 ? grid[grid.length - 1].col + 1 : 0;
  const step = CELL + GAP;

  return (
    <figure className={cn('m-0', textTones[tone], className)}>
      <svg
        viewBox={`0 0 ${Math.max(1, columns * step)} ${7 * step}`}
        className="h-auto w-full"
        style={{ maxWidth: `${Math.max(1, columns) * COLUMN_PX}px` }}
        aria-hidden="true"
      >
        {grid.map((cell) => {
          const ms = byDate.get(cell.date) ?? 0;
          return (
            <rect
              key={cell.date}
              x={cell.col * step}
              y={cell.row * step}
              width={CELL}
              height={CELL}
              rx={2}
              fill="currentColor"
              fillOpacity={HEAT_OPACITY[intensityLevel(ms, max)]}
            >
              <title>{`${cell.date}: ${formatValue(ms)}`}</title>
            </rect>
          );
        })}
      </svg>
      <ChartTable
        caption={label}
        headers={tableHeaders}
        rows={days.map((d): [string, string] => [d.date, formatValue(d.ms)])}
      />
    </figure>
  );
});
