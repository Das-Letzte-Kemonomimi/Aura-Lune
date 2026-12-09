import React, { useMemo } from 'react';
import { cn } from '../../utils/cn';
import { curvePaths, sampleGraphicEqCurve } from '../../utils/graphicEqResponse';

const VIEW_WIDTH = 100;
const VIEW_HEIGHT = 40;
// A tighter window than the main chart (-24..+12) so a +/-6 dB preset still reads clearly;
// anything beyond +/-12 dB is clipped at the edge of the thumbnail.
const BOX = { width: VIEW_WIDTH, height: VIEW_HEIGHT, minDb: -12, maxDb: 12 };
const ZERO_Y = (1 - (0 - BOX.minDb) / (BOX.maxDb - BOX.minDb)) * VIEW_HEIGHT;

export interface EqMiniCurveProps {
  /** Gains of the ten bands in dB. */
  bands: readonly number[];
  className?: string;
}

/** Axis-free response curve for preset thumbnails; the parent supplies the accessible name. */
export const EqMiniCurve: React.FC<EqMiniCurveProps> = React.memo(({ bands, className }) => {
  const { line, area } = useMemo(() => curvePaths(sampleGraphicEqCurve(bands, 48), BOX), [bands]);
  return (
    <svg
      viewBox={`0 0 ${VIEW_WIDTH} ${VIEW_HEIGHT}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-testid="eq-mini-curve"
      className={cn('h-10 w-full text-accent-pink', className)}
    >
      <line
        x1={0}
        x2={VIEW_WIDTH}
        y1={ZERO_Y}
        y2={ZERO_Y}
        className="text-fg-muted"
        stroke="currentColor"
        strokeOpacity={0.35}
        strokeDasharray="2 3"
        vectorEffect="non-scaling-stroke"
      />
      <path d={area} fill="currentColor" fillOpacity={0.18} />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});

EqMiniCurve.displayName = 'EqMiniCurve';
