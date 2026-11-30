import React from 'react';
import { cn } from '../../utils/cn';
import { textTones } from '../ui/tones';
import { ChartTable } from './ChartTable';
import { HEAT_OPACITY, defaultFormat, type ChartBaseProps } from './chartTypes';
import { intensityLevel, maxOf } from './scale';

export interface WeekHeatmapProps extends ChartBaseProps {
  /** `cells[weekday][hour]`, Monday first, 7 x 24. */
  cells: readonly (readonly number[])[];
  /** Seven weekday names, Monday first. */
  weekdayLabels: readonly string[];
}

const CELL = 8;
const GAP = 1.5;
const LABEL_W = 20;
const HEADER_H = 8;
const HOUR_TICKS = [0, 6, 12, 18] as const;

/** Weekday x hour grid: when in the week the listening happens. */
export const WeekHeatmap = React.memo(function WeekHeatmap({
  label,
  tableHeaders,
  cells,
  weekdayLabels,
  tone = 'cyan',
  className,
  formatValue = defaultFormat,
}: WeekHeatmapProps) {
  const max = maxOf(cells.flat());
  const width = LABEL_W + 24 * (CELL + GAP);
  const height = HEADER_H + 7 * (CELL + GAP);

  return (
    <figure className={cn('m-0', textTones[tone], className)}>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" aria-hidden="true">
        {HOUR_TICKS.map((hour) => (
          <text key={hour} x={LABEL_W + hour * (CELL + GAP)} y={6} className="fill-fg-muted" fontSize={5.5}>
            {hour}
          </text>
        ))}
        {cells.map((row, weekday) => (
          <g key={weekday}>
            <text x={0} y={HEADER_H + weekday * (CELL + GAP) + CELL - 1.5} className="fill-fg-muted" fontSize={5.5}>
              {weekdayLabels[weekday] ?? ''}
            </text>
            {row.map((value, hour) => (
              <rect
                key={hour}
                x={LABEL_W + hour * (CELL + GAP)}
                y={HEADER_H + weekday * (CELL + GAP)}
                width={CELL}
                height={CELL}
                rx={1.5}
                fill="currentColor"
                fillOpacity={HEAT_OPACITY[intensityLevel(value, max)]}
              >
                <title>{`${weekdayLabels[weekday] ?? ''} ${String(hour).padStart(2, '0')}:00: ${formatValue(value)}`}</title>
              </rect>
            ))}
          </g>
        ))}
      </svg>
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
    </figure>
  );
});
