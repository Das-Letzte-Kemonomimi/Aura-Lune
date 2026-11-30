import React, { useMemo } from 'react';
import { cn } from '../../utils/cn';
import { textTones } from '../ui/tones';
import { ChartTable } from './ChartTable';
import { HEAT_OPACITY, defaultFormat, type ChartBaseProps } from './chartTypes';
import { intensityLevel, parseCamelot, polarToCartesian, ringSegmentPath } from './scale';

export interface CamelotWheelProps extends ChartBaseProps {
  /** Plays per Camelot key (`8B`, `12A`, ...); unknown notations are ignored. */
  keys: readonly { key: string; plays: number }[];
}

const SIZE = 120;
const CENTER = SIZE / 2;
const RINGS = { B: [38, 56], A: [20, 36] } as const;
const SEGMENT = 30;

/** The Camelot wheel: 12 hours, the outer ring for major keys (B) and the inner one for minor (A). */
export const CamelotWheel = React.memo(function CamelotWheel({
  label,
  tableHeaders,
  keys,
  tone = 'amber',
  className,
  formatValue = defaultFormat,
}: CamelotWheelProps) {
  const { counts, max, rows } = useMemo(() => {
    const byKey = new Map<string, number>();
    for (const { key, plays } of keys) {
      const pos = parseCamelot(key);
      if (!pos) continue;
      const id = `${pos.number}${pos.letter}`;
      byKey.set(id, (byKey.get(id) ?? 0) + plays);
    }
    return {
      counts: byKey,
      max: Math.max(0, ...byKey.values()),
      rows: [...byKey.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en', { numeric: true })),
    };
  }, [keys]);

  return (
    <figure className={cn('m-0', textTones[tone], className)}>
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-auto w-full" aria-hidden="true">
        {(['B', 'A'] as const).flatMap((letter) =>
          Array.from({ length: 12 }, (_, n) => {
            const number = n + 1;
            // Camelot puts 12 at the top and counts clockwise from there.
            const i = number % 12;
            const plays = counts.get(`${number}${letter}`) ?? 0;
            const [inner, outer] = RINGS[letter];
            const start = i * SEGMENT + 1;
            const mid = polarToCartesian(CENTER, CENTER, (inner + outer) / 2, i * SEGMENT + SEGMENT / 2);
            return (
              <g key={`${number}${letter}`}>
                <path
                  d={ringSegmentPath(CENTER, CENTER, inner, outer, start, start + SEGMENT - 2)}
                  fill="currentColor"
                  fillOpacity={HEAT_OPACITY[intensityLevel(plays, max)]}
                >
                  <title>{`${number}${letter}: ${formatValue(plays)}`}</title>
                </path>
                <text x={mid.x} y={mid.y} textAnchor="middle" dominantBaseline="middle" className="fill-fg-secondary" fontSize={5.5}>
                  {number}
                  {letter}
                </text>
              </g>
            );
          }),
        )}
      </svg>
      <ChartTable caption={label} headers={tableHeaders} rows={rows.map(([key, plays]) => [key, formatValue(plays)])} />
    </figure>
  );
});
