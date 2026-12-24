import React, { useMemo } from 'react';
import type { CompressorConfig, SaturatorConfig } from '../../../types/dynamics';
import { Card, type Tone } from '../../ui';
import { textTones } from '../../ui/tones';

const WIDTH = 280;
const HEIGHT = 140;
const PADDING = 10;
const PLOT_WIDTH = WIDTH - PADDING * 2;
const PLOT_HEIGHT = HEIGHT - PADDING * 2;

/** Transfer curve preview (280 × 140) with its title and three axis labels. `children` draws the grid. */
function CurveChart({
  title,
  tone,
  points,
  axisLabels,
  children,
}: {
  title: string;
  tone: Tone;
  points: string;
  axisLabels: readonly [string, string, string];
  children: React.ReactNode;
}) {
  return (
    <Card variant="inset" padding="none" className="flex flex-col items-center p-2">
      <div className="mb-1 w-full text-left text-xxs text-fg-secondary">{title}</div>
      <svg viewBox="0 0 280 140" className="h-auto w-full max-w-70 overflow-visible text-fg" aria-hidden="true">
        {children}
        <polyline fill="none" stroke="currentColor" strokeWidth="2.5" points={points} className={textTones[tone]} />
      </svg>
      <div className="mt-1 flex w-full justify-between text-xxs text-fg-muted">
        {axisLabels.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </Card>
  );
}

/** SVG points of input (-60 to 0 dBFS) against output (-60 to +12 dBFS). */
function compressionPoints(compressor: CompressorConfig): string {
  const thresh = compressor.threshold_db;
  const ratio = Math.max(1.0, compressor.ratio);
  const makeup = compressor.enabled ? compressor.makeup_gain_db : 0;
  const isSoft = compressor.soft_knee;

  const points: string[] = [];
  const steps = 60;

  for (let i = 0; i <= steps; i++) {
    const inputDb = -60 + (i / steps) * 60; // -60 to 0 dBFS
    let outputDb = inputDb;

    if (compressor.enabled) {
      if (!isSoft) {
        // Hard knee
        if (inputDb > thresh) {
          outputDb = thresh + (inputDb - thresh) / ratio;
        }
      } else {
        // Soft knee (2 * kneeWidth dB transition window)
        const knee = 6;
        if (inputDb < thresh - knee) {
          outputDb = inputDb;
        } else if (inputDb > thresh + knee) {
          outputDb = thresh + (inputDb - thresh) / ratio;
        } else {
          // Quadratic interpolation
          const diff = inputDb - thresh + knee;
          outputDb = inputDb + ((1 / ratio - 1) * (diff * diff)) / (4 * knee);
        }
      }
      outputDb += makeup;
    }

    // Map dBFS to SVG coordinates
    // X: -60 dB = 0, 0 dB = PLOT_WIDTH
    const normX = (inputDb + 60) / 60;
    const svgX = PADDING + normX * PLOT_WIDTH;

    // Y: -60 dB = PLOT_HEIGHT, 0 dB = PADDING + PLOT_HEIGHT * 0.25 (leaves room for makeup gain up to +15dB)
    const maxRangeDb = 72; // from -60 to +12 dBFS
    const normY = Math.min(1.0, Math.max(0.0, (outputDb + 60) / maxRangeDb));
    const svgY = PADDING + PLOT_HEIGHT * (1.0 - normY);

    points.push(`${svgX.toFixed(1)},${svgY.toFixed(1)}`);
  }

  return points.join(' ');
}

/** SVG points of the waveshaper: input against output, both -1 to +1. */
function waveshaperPoints(sat: SaturatorConfig): string {
  const drive = Math.max(1.0, Math.min(5.0, sat.drive));
  const warmth = Math.max(0.0, Math.min(1.0, sat.warmth));
  const mix = sat.enabled && sat.mode !== 'Off' ? sat.mix : 0;

  const points: string[] = [];
  const steps = 60;

  for (let i = 0; i <= steps; i++) {
    const x = -1.0 + (i / steps) * 2.0;
    let saturated = x;

    if (sat.mode === 'TapeSaturation') {
      const xd = x * drive;
      const norm = (2.0 / Math.PI) * Math.atan(xd);
      saturated = norm / (1.0 + 0.1 * drive);
    } else if (sat.mode === 'TubeWarmth') {
      const xd = x * drive;
      const asym =
        xd >= 0
          ? xd / (1.0 + xd * (0.4 + 0.3 * warmth))
          : xd / (1.0 - xd * (0.2 + 0.1 * warmth));
      saturated = asym / (1.0 + 0.15 * drive);
    } else if (sat.mode === 'Overdrive') {
      const xd = x * drive;
      saturated = Math.tanh(xd) / Math.max(1.0, drive * 0.4);
    }

    const out = (1.0 - mix) * x + mix * saturated;

    // X: [-1, 1] -> the plot, left to right
    const svgX = PADDING + ((x + 1.0) / 2.0) * PLOT_WIDTH;
    // Y: [-1, 1] -> the plot, bottom to top
    const clampedOut = Math.max(-1.1, Math.min(1.1, out));
    const svgY = PADDING + ((1.0 - clampedOut) / 2.0) * PLOT_HEIGHT;

    points.push(`${svgX.toFixed(1)},${svgY.toFixed(1)}`);
  }

  return points.join(' ');
}

export function CompressorCurve({ title, compressor }: { title: string; compressor: CompressorConfig }) {
  const points = useMemo(() => compressionPoints(compressor), [compressor]);
  return (
    <CurveChart
      title={title}
      tone="cyan"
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
      tone="cyan"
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
