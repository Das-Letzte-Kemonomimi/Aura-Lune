import React, { useId, useMemo } from 'react';
import { cn } from '../../utils/cn';
import {
  GRAPHIC_EQ_BAND_SHAPES,
  GRAPHIC_EQ_MAX_DB,
  GRAPHIC_EQ_MIN_DB,
  curvePaths,
  graphicEqResponseDb,
  sampleGraphicEqCurve,
  type CurvePoint,
} from '../../utils/graphicEqResponse';

const VIEW_WIDTH = 1000;
const VIEW_HEIGHT = 240;
const BOX = { width: VIEW_WIDTH, height: VIEW_HEIGHT, minDb: GRAPHIC_EQ_MIN_DB, maxDb: GRAPHIC_EQ_MAX_DB };

const FREQ_GRID = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const DB_GRID = [12, 6, 0, -6, -12, -18, -24];

const freqPercent = (freq: number) => ((Math.log10(freq) - Math.log10(20)) / (Math.log10(20000) - Math.log10(20))) * 100;
const dbPercent = (db: number) => {
  const clamped = Math.max(GRAPHIC_EQ_MIN_DB, Math.min(GRAPHIC_EQ_MAX_DB, db));
  return (1 - (clamped - GRAPHIC_EQ_MIN_DB) / (GRAPHIC_EQ_MAX_DB - GRAPHIC_EQ_MIN_DB)) * 100;
};
const freqLabel = (freq: number) => (freq >= 1000 ? `${freq / 1000}k` : `${freq}`);

export interface GraphicEqCurveProps {
  /** Gains of the ten bands in dB. */
  bands: readonly number[];
  /** Whether the equalizer is processing; the curve is dimmed while it is off. */
  enabled: boolean;
  /** Accessible name of the chart. */
  label: string;
  /** A reference curve drawn as a dashed line (e.g. the response a profile was designed for). */
  targetCurve?: readonly CurvePoint[];
  className?: string;
}

/** Live frequency response of the 10-band graphic EQ (what the engine really applies). */
export const GraphicEqCurve: React.FC<GraphicEqCurveProps> = React.memo(({ bands, enabled, label, targetCurve, className }) => {
  // Two curves can be on screen at once (the AutoEQ preview next to the live one): one id each.
  const gradientId = `graphicEqArea${useId().replace(/[^A-Za-z0-9_-]/g, '')}`;
  const { line, area } = useMemo(() => curvePaths(sampleGraphicEqCurve(bands, 200), BOX), [bands]);
  const targetLine = useMemo(() => (targetCurve ? curvePaths(targetCurve, BOX).line : ''), [targetCurve]);
  const markers = useMemo(
    () =>
      GRAPHIC_EQ_BAND_SHAPES.map((shape, idx) => ({
        idx,
        left: freqPercent(shape.freq),
        top: dbPercent(graphicEqResponseDb(bands, shape.freq)),
      })),
    [bands],
  );

  return (
    <div
      role="img"
      aria-label={label}
      data-testid="graphic-eq-curve"
      data-enabled={enabled}
      className={cn('relative h-44 overflow-hidden rounded-lg border border-line bg-ink/20', className)}
    >
      <svg viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`} preserveAspectRatio="none" className="absolute inset-0 size-full">
        <defs>
          <linearGradient id={gradientId} className="text-accent-pink" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="currentColor" stopOpacity="0.35" />
            <stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
          </linearGradient>
        </defs>

        {FREQ_GRID.map((freq) => (
          <line
            key={freq}
            x1={(freqPercent(freq) / 100) * VIEW_WIDTH}
            x2={(freqPercent(freq) / 100) * VIEW_WIDTH}
            y1={0}
            y2={VIEW_HEIGHT}
            className="text-fg-muted"
            stroke="currentColor"
            strokeOpacity={freq === 1000 ? 0.25 : 0.12}
            strokeDasharray={freq === 1000 ? undefined : '2 4'}
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {DB_GRID.map((db) => (
          <line
            key={db}
            x1={0}
            x2={VIEW_WIDTH}
            y1={(dbPercent(db) / 100) * VIEW_HEIGHT}
            y2={(dbPercent(db) / 100) * VIEW_HEIGHT}
            className="text-fg-muted"
            stroke="currentColor"
            strokeOpacity={db === 0 ? 0.45 : 0.12}
            strokeDasharray={db === 0 ? undefined : '3 4'}
            vectorEffect="non-scaling-stroke"
          />
        ))}

        {targetLine && (
          <path
            d={targetLine}
            fill="none"
            className="text-accent-cyan"
            stroke="currentColor"
            strokeWidth={2}
            strokeDasharray="6 5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            data-testid="graphic-eq-target-line"
          />
        )}

        <g className={cn('text-accent-pink motion-safe:transition-opacity motion-safe:duration-200', !enabled && 'opacity-35')}>
          {area && <path d={area} fill={`url(#${gradientId})`} />}
          {line && (
            <path
              d={line}
              fill="none"
              stroke="currentColor"
              strokeWidth={2.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          )}
        </g>
      </svg>

      {DB_GRID.map((db) => (
        <span
          key={db}
          aria-hidden="true"
          className={cn('pointer-events-none absolute left-1.5 -translate-y-full font-mono text-2xs', db === 0 ? 'text-fg-secondary' : 'text-fg-muted')}
          style={{ top: `${dbPercent(db)}%` }}
        >
          {db > 0 ? `+${db}` : db}
        </span>
      ))}

      {FREQ_GRID.map((freq) => (
        <span
          key={freq}
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0.5 -translate-x-1/2 font-mono text-2xs text-fg-muted"
          style={{ left: `${freqPercent(freq)}%` }}
        >
          {freqLabel(freq)}
        </span>
      ))}

      {markers.map((marker) => (
        <span
          key={marker.idx}
          aria-hidden="true"
          data-testid="graphic-eq-marker"
          className={cn(
            'pointer-events-none absolute size-2 -translate-1/2 rounded-full border-2 border-accent-pink bg-modal',
            !enabled && 'opacity-35',
          )}
          style={{ left: `${marker.left}%`, top: `${marker.top}%` }}
        />
      ))}
    </div>
  );
});

GraphicEqCurve.displayName = 'GraphicEqCurve';
