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
  /** The current day, `YYYY-MM-DD`: later days are drawn as faint grey squares that show where the grid still has room. */
  today?: string;
  /** Seven short weekday names, Monday first; every other row is labelled. Without them the rows are unlabelled. */
  weekdayLabels?: readonly string[];
  /** Short month name for a `YYYY-MM-DD` date; month labels are skipped without it. */
  monthLabel?: (date: string) => string;
  /** Words for the ends of the "less to more" legend; the legend is skipped without them. */
  legend?: { less: string; more: string };
}

const CELL = 9;
const GAP = 2;
const STEP = CELL + GAP;
const WEEKDAY_W = 18;
const MONTH_H = 10;
/** On-screen width of one week column, so a short range keeps small cells instead of stretching to the panel. */
const COLUMN_PX = 26;
/** A month label needs about this many columns of room before the next one. */
const MONTH_LABEL_COLUMNS = 3;
const LABELLED_ROWS = [0, 2, 4];

/** A GitHub-style grid of days: one column per week, Monday at the top, with weekday and month labels. */
export const CalendarHeatmap = React.memo(function CalendarHeatmap({
  label,
  tableHeaders,
  days,
  start,
  end,
  tone = 'green',
  className,
  formatValue = defaultFormat,
  today,
  weekdayLabels,
  monthLabel,
  legend,
}: CalendarHeatmapProps) {
  const { grid, byDate, max } = useMemo(() => {
    const lookup = new Map(days.map((d) => [d.date, d.ms]));
    return { grid: calendarCells(start, end), byDate: lookup, max: maxOf(days.map((d) => d.ms)) };
  }, [days, start, end]);
  const columns = grid.length > 0 ? grid[grid.length - 1].col + 1 : 0;
  const offsetX = weekdayLabels ? WEEKDAY_W : 0;
  const offsetY = monthLabel ? MONTH_H : 0;

  // One label where a new month starts, unless the previous label is too close.
  const monthMarks = useMemo(() => {
    if (!monthLabel) return [];
    const marks: { col: number; text: string }[] = [];
    let lastMonth = '';
    for (const cell of grid) {
      const month = cell.date.slice(0, 7);
      if (month === lastMonth) continue;
      lastMonth = month;
      const previous = marks[marks.length - 1];
      if (previous && cell.col - previous.col < MONTH_LABEL_COLUMNS) {
        // A first, partial month yields to the month that follows it; later labels just skip.
        if (marks.length === 1) marks[0] = { col: cell.col, text: monthLabel(cell.date) };
        continue;
      }
      marks.push({ col: cell.col, text: monthLabel(cell.date) });
    }
    return marks;
  }, [grid, monthLabel]);

  return (
    <figure className={cn('m-0', textTones[tone], className)}>
      <svg
        viewBox={`0 0 ${offsetX + Math.max(1, columns) * STEP} ${offsetY + 7 * STEP}`}
        className="h-auto w-full"
        style={{ maxWidth: `${Math.max(1, columns) * COLUMN_PX + (offsetX ? WEEKDAY_W * 2 : 0)}px` }}
        aria-hidden="true"
      >
        {monthMarks.map((mark) => (
          <text key={mark.col} x={offsetX + mark.col * STEP} y={7} className="fill-fg-muted" fontSize={7}>
            {mark.text}
          </text>
        ))}
        {weekdayLabels &&
          LABELLED_ROWS.map((row) => (
            <text key={row} x={0} y={offsetY + row * STEP + CELL - 1} className="fill-fg-muted" fontSize={7}>
              {weekdayLabels[row] ?? ''}
            </text>
          ))}
        {grid.map((cell) => {
          if (today !== undefined && cell.date > today) {
            return (
              <rect
                key={cell.date}
                x={offsetX + cell.col * STEP}
                y={offsetY + cell.row * STEP}
                width={CELL}
                height={CELL}
                rx={2}
                className="fill-fg-muted"
                fillOpacity={0.1}
              />
            );
          }
          const ms = byDate.get(cell.date) ?? 0;
          return (
            <rect
              key={cell.date}
              x={offsetX + cell.col * STEP}
              y={offsetY + cell.row * STEP}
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
      {legend && (
        <div className="mt-2 flex items-center gap-1.5 text-xxs text-fg-muted" aria-hidden="true">
          <span>{legend.less}</span>
          {HEAT_OPACITY.map((opacity) => (
            <span key={opacity} className="size-2.5 rounded-xs bg-current" style={{ opacity }} />
          ))}
          <span>{legend.more}</span>
        </div>
      )}
      <ChartTable
        caption={label}
        headers={tableHeaders}
        rows={days.map((d): [string, string] => [d.date, formatValue(d.ms)])}
      />
    </figure>
  );
});
