import React, { useMemo } from 'react';
import type { CompressorConfig, SaturatorConfig, SaturatorMode } from '../../../types/dynamics';
import { Card } from '../../ui';
import { textTones } from '../../ui/tones';

const WIDTH = 280;
const HEIGHT = 140;
const PADDING = 10;
const PLOT_WIDTH = WIDTH - PADDING * 2;
const PLOT_HEIGHT = HEIGHT - PADDING * 2;

/** Transfer curve preview (280 × 140) with its title and three axis labels. `children` draws the grid. */
function CurveChart({
  title,
  points,
  axisLabels,
  children,
}: {
  title: string;
  points: string;
  axisLabels: readonly [string, string, string];
  children: React.ReactNode;
}) {
  return (
    <Card variant="inset" padding="none" className="flex flex-col items-center p-2">
      <div className="mb-1 w-full text-left text-xxs text-fg-secondary">{title}</div>
      <svg viewBox="0 0 280 140" className="h-auto w-full max-w-70 overflow-visible text-fg" aria-hidden="true">
        {children}
        <polyline fill="none" stroke="currentColor" strokeWidth="2.5" points={points} className={textTones.cyan} />
      </svg>
      <div className="mt-1 flex w-full justify-between text-xxs text-fg-muted">
        {axisLabels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </Card>
  );
}

const STEPS = 60;

/** SVG points of a curve: `outputAt` maps the way along the x axis (0 to 1) to the height (0 to 1). */
function curvePoints(outputAt: (fraction: number) => number): string {
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    const x = PADDING + (i / STEPS) * PLOT_WIDTH;
    const y = PADDING + (1 - outputAt(i / STEPS)) * PLOT_HEIGHT;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
}

/** Half the width of the soft knee. */
const KNEE_DB = 6;

function compressedDb(inputDb: number, { threshold_db: threshold, soft_knee, ...compressor }: CompressorConfig): number {
  const slope = 1 / Math.max(1, compressor.ratio);
  const over = inputDb - threshold;
  const knee = soft_knee ? KNEE_DB : 0;
  if (over <= -knee) return inputDb;
  if (over >= knee) return threshold + over * slope;
  return inputDb + ((slope - 1) * (over + knee) ** 2) / (4 * knee);
}

/** Input (-60 to 0 dBFS) against output (-60 to +12 dBFS, which leaves room for the makeup gain). */
function compressionPoints(compressor: CompressorConfig): string {
  return curvePoints((fraction) => {
    const inputDb = -60 + fraction * 60;
    const outputDb = compressor.enabled ? compressedDb(inputDb, compressor) + compressor.makeup_gain_db : inputDb;
    return Math.min(1, Math.max(0, (outputDb + 60) / 72));
  });
}

/** What the saturator makes of a driven sample. */
function saturate(driven: number, drive: number, warmth: number, mode: SaturatorMode): number {
  switch (mode) {
    case 'Off':
      return 0;
    case 'TapeSaturation':
      return ((2 / Math.PI) * Math.atan(driven)) / (1 + 0.1 * drive);
    case 'TubeWarmth':
      return driven / (1 + Math.abs(driven) * (driven >= 0 ? 0.4 + 0.3 * warmth : 0.2 + 0.1 * warmth)) / (1 + 0.15 * drive);
    case 'Overdrive':
      return Math.tanh(driven) / Math.max(1, drive * 0.4);
  }
}

/** Input against output, both -1 to +1. */
function waveshaperPoints({ enabled, mode, ...sat }: SaturatorConfig): string {
  const drive = Math.max(1, Math.min(5, sat.drive));
  const warmth = Math.max(0, Math.min(1, sat.warmth));
  const mix = enabled && mode !== 'Off' ? sat.mix : 0;
  return curvePoints((fraction) => {
    const x = -1 + fraction * 2;
    const output = (1 - mix) * x + mix * saturate(x * drive, drive, warmth, mode);
    return (Math.max(-1.1, Math.min(1.1, output)) + 1) / 2;
  });
}

export function CompressorCurve({ title, compressor }: { title: string; compressor: CompressorConfig }) {
  const points = useMemo(() => compressionPoints(compressor), [compressor]);
  return (
    <CurveChart
      title={title}
      points={points}
      axisLabels={['-60 dB', '-30 dB', '0 dBFS']}
    >
      <line x1="10" y1="130" x2="270" y2="130" stroke="currentColor" strokeOpacity="0.1" />
      <line x1="10" y1="10" x2="10" y2="130" stroke="currentColor" strokeOpacity="0.1" />
      {/* 1:1 line without compression */}
      <line x1="10" y1="130" x2="270" y2="40" stroke="currentColor" strokeOpacity="0.2" strokeDasharray="3 3" />
    </CurveChart>
  );
}

export function SaturatorCurve({ title, saturator }: { title: string; saturator: SaturatorConfig }) {
  const points = useMemo(() => waveshaperPoints(saturator), [saturator]);
  return (
    <CurveChart
      title={title}
      points={points}
      axisLabels={['-1.0', '0.0', '+1.0']}
    >
      <line x1="10" y1="70" x2="270" y2="70" stroke="currentColor" strokeOpacity="0.15" />
      <line x1="140" y1="10" x2="140" y2="130" stroke="currentColor" strokeOpacity="0.15" />
      {/* Linear transfer without saturation */}
      <line x1="10" y1="130" x2="270" y2="10" stroke="currentColor" strokeOpacity="0.2" strokeDasharray="3 3" />
    </CurveChart>
  );
}
