import React, { useMemo } from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { textTones } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartTable } from './ChartTable';
import { HeatLegend, type HeatLegendWords } from './HeatLegend';
import { HEAT_OPACITY, defaultFormat, type ChartBaseProps } from './chartTypes';
import { calendarCells, intensityLevel, maxOf, type CalendarCell } from './scale';

interface CalendarHeatmapProps extends ChartBaseProps {
  /** Listening per local day; days that are missing count as silent. */
  days: readonly { date: string; ms: number }[];
  /** First and last day to draw, `YYYY-MM-DD` (a month or a whole year). */
  start: string;
  end: string;
  /** The days that belong to the data (inclusive): squares outside them are drawn as faint, empty placeholders. */
  activeFrom: string;
  activeTo: string;
  /** Seven short weekday names, Monday first; every other row is labelled. */
  weekdayLabels: readonly string[];
  /** Readable form of a `YYYY-MM-DD` date for the tooltip. */
  formatDay: (date: string) => string;
  /** Short month name for a `YYYY-MM-DD` date. */
  monthLabel: (date: string) => string;
  legend: HeatLegendWords;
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

/** The first day of each month that gets a label: where the month starts, unless the last label is too close. */
function monthMarks(grid: readonly CalendarCell[]): CalendarCell[] {
  const starts = grid.filter((cell, i) => i === 0 || cell.date.slice(0, 7) !== grid[i - 1].date.slice(0, 7));
  const marks: CalendarCell[] = [];
  for (const cell of starts) {
    const previous = marks.at(-1);
    if (!previous || cell.col - previous.col >= MONTH_LABEL_COLUMNS) marks.push(cell);
    // A first, partial month yields to the month that follows it; later labels just skip.
    else if (marks.length === 1) marks[0] = cell;
  }
  return marks;
}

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
  activeFrom,
  activeTo,
  formatDay,
  weekdayLabels,
  monthLabel,
  legend,
}: CalendarHeatmapProps) {
  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d.ms])), [days]);
  const grid = useMemo(() => calendarCells(start, end), [start, end]);
  const months = useMemo(() => monthMarks(grid), [grid]);
  const max = maxOf(days.map((d) => d.ms));
  const columns = (grid.at(-1)?.col ?? 0) + 1;

  return (
    <ChartFrame hover="lift" className={cn(textTones[tone], className)}>
      <svg
        viewBox={`0 0 ${WEEKDAY_W + columns * STEP} ${MONTH_H + 7 * STEP}`}
        className="h-auto w-full"
        style={{
          maxWidth: `${columns * COLUMN_PX + WEEKDAY_W * 2}px`,
          ...cssVars({ '--stagger': '12ms' }),
        }}
        aria-hidden="true"
      >
        {months.map(({ col, date }) => (
          <text key={col} x={WEEKDAY_W + col * STEP} y={7} className="fill-fg-muted" fontSize={7}>
            {monthLabel(date)}
          </text>
        ))}
        {LABELLED_ROWS.map((row) => (
          <text key={row} x={0} y={MONTH_H + row * STEP + CELL - 1} className="fill-fg-muted" fontSize={7}>
            {weekdayLabels[row]}
          </text>
        ))}
        {grid.map(({ date, col, row }) => {
          const isActive = date >= activeFrom && date <= activeTo;
          const ms = byDate.get(date) ?? 0;
          return (
            <rect
              key={date}
              x={WEEKDAY_W + col * STEP}
              y={MONTH_H + row * STEP}
              width={CELL}
              height={CELL}
              rx={2}
              className={cn('chart-mark chart-mark-fade', isActive ? 'fill-current' : 'fill-fg-muted')}
              style={cssVars({ '--i': col })}
              fillOpacity={isActive ? HEAT_OPACITY[intensityLevel(ms, max)] : 0.1}
              data-tip={isActive ? `${formatDay(date)}: ${formatValue(ms)}` : undefined}
            />
          );
        })}
      </svg>
      <HeatLegend words={legend} className="mt-2 text-xxs" />
      <ChartTable caption={label} headers={tableHeaders} rows={days.map((d) => [d.date, formatValue(d.ms)])} />
    </ChartFrame>
  );
});
