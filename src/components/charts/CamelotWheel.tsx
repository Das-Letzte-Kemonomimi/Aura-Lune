import React, { useMemo } from 'react';
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import { textTones } from '../ui/tones';
import { ChartFrame } from './ChartFrame';
import { ChartTable } from './ChartTable';
import { HEAT_OPACITY, defaultFormat, type ChartBaseProps } from './chartTypes';
import { intensityLevel, parseCamelot, polarToCartesian, ringSegmentPath } from './scale';

export interface CamelotWheelProps extends ChartBaseProps {
  /** Plays per Camelot key (`8B`, `12A`, ...); unknown notations are ignored. */
  keys: readonly { key: string; plays: number }[];
  /** Words under the wheel; each part is skipped when absent. */
  legend?: {
    less: string;
    more: string;
    /** What the two rings are ("Outer ring: major (B) · inner ring: minor (A)"). */
    rings: string;
    /** Heading of the list of the most played keys. */
    top: string;
  };
}

/** How many of the most played keys are written out under the wheel. */
const TOP_KEYS = 3;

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
  legend,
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
    <ChartFrame className={cn(textTones[tone], className)}>
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="h-auto w-full"
        style={cssVars({ '--chart-origin': `${CENTER}px ${CENTER}px`, '--stagger': '25ms' })}
        aria-hidden="true"
      >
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
              <g
                key={`${number}${letter}`}
                className="chart-mark chart-mark-radial"
                style={cssVars({ '--i': i + (letter === 'A' ? 12 : 0) })}
              >
                <path
                  d={ringSegmentPath(CENTER, CENTER, inner, outer, start, start + SEGMENT - 2)}
                  fill="currentColor"
                  fillOpacity={HEAT_OPACITY[intensityLevel(plays, max)]}
                  data-tip={`${number}${letter}: ${formatValue(plays)}`}
                />
                {/* Light text with a dark outline: readable on an empty slice and on a fully lit one. */}
                <text
                  x={mid.x}
                  y={mid.y}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  className={cn('stroke-ink', plays > 0 ? 'fill-fg' : 'fill-fg-secondary')}
                  fontSize={5.5}
                  fontWeight={plays > 0 ? 700 : 500}
                  strokeWidth={plays > 0 ? 1.4 : 0}
                  strokeLinejoin="round"
                  paintOrder="stroke"
                >
                  {number}
                  {letter}
                </text>
              </g>
            );
          }),
        )}
      </svg>
      {legend && (
        <div className="mt-2 flex flex-col gap-1.5 text-xxs" aria-hidden="true">
          {rows.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-fg-muted">{legend.top}</span>
              {rows.slice(0, TOP_KEYS).map(([key, plays]) => (
                <span key={key} className="rounded-md bg-current/15 px-1.5 py-0.5 font-semibold text-fg">
                  {key} · {formatValue(plays)}
                </span>
              ))}
            </p>
          )}
          <p className="text-fg-muted">{legend.rings}</p>
          <div className="flex items-center gap-1.5">
            <span className="text-fg-muted">{legend.less}</span>
            {HEAT_OPACITY.map((opacity) => (
              <span key={opacity} className="size-2.5 rounded-sm bg-current" style={{ opacity }} />
            ))}
            <span className="text-fg-muted">{legend.more}</span>
          </div>
        </div>
      )}
      <ChartTable caption={label} headers={tableHeaders} rows={rows.map(([key, plays]) => [key, formatValue(plays)])} />
    </ChartFrame>
  );
});
