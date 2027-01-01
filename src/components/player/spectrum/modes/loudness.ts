/**
 * Loudness Meter: how loud the music sounds (EBU R128, in LUFS) over the last 400 ms (M) and the
 * last 3 s (S), before the volume slider.
 */
import { smoothTo } from '../../../../utils/smoothing';
import type { CreateDrawer } from '../visualizer';
import { Columns } from './columns';
import { clamp } from './shared';

/** Bottom of the scale (LUFS); the top is 0. */
const FLOOR_LUFS = -36;
const LUFS_MARKS = [-30, -24, -18, -14, -9, -5] as const;
/** Streaming services level music to about -14 LUFS; masters above -9 are very loud. */
const ZONES = [
  { from: FLOOR_LUFS, to: -14, color: '#10b981' },
  { from: -14, to: -9, color: '#f59e0b' },
  { from: -9, to: 0, color: '#ef4444' },
] as const;
const ROWS = ['M', 'S'] as const;
const PAD = 4;

/** The readings arrive ten times a second; this hides the steps (s). */
const BAR_TAU = 0.08;
const HOLD_SEC = 1.5;
/** The scale and the numbers need at least this much room (CSS px). */
const SCALE_MIN_HEIGHT = 64;
const VALUES_MIN_WIDTH = 220;

/** Position of a loudness on the scale, 0..1. */
const loudnessFraction = (lufs: number): number => clamp(1 - lufs / FLOOR_LUFS, 0, 1);

const formatLufs = (lufs: number): string => (Number.isFinite(lufs) ? lufs.toFixed(1) : '-∞');

export const createLoudnessMeter: CreateDrawer = ({ ctx, width, height }) => {
  const meter = new Columns(ROWS.length, HOLD_SEC);
  const hasScale = height >= SCALE_MIN_HEIGHT;
  const hasValues = hasScale && width >= VALUES_MIN_WIDTH;
  const gap = hasScale ? 14 : 4;
  const barHeight = Math.max(2, Math.floor((height - PAD * 2 - gap) / 2));
  const left = PAD + (hasScale ? 12 : 0);
  const barWidth = Math.max(1, width - left - PAD - (hasValues ? 44 : 0));
  const top = (row: number) => PAD + row * (barHeight + gap);

  const drawScale = () => {
    const scaleTop = PAD + barHeight;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    for (const mark of LUFS_MARKS) {
      const x = left + loudnessFraction(mark) * barWidth;
      ctx.fillRect(x, scaleTop + 1, 1, 2);
      ctx.fillRect(x, scaleTop + gap - 3, 1, 2);
      ctx.fillText(`${mark}`, x, scaleTop + gap / 2);
    }
    ctx.textAlign = 'left';
    ROWS.forEach((label, row) => ctx.fillText(label, PAD, top(row) + barHeight / 2));
  };
  const drawValues = (valueOf: (row: number) => number) => {
    ctx.textAlign = 'right';
    ctx.fillText('LUFS', width - PAD, PAD + barHeight + gap / 2);
    ctx.font = '600 12px ui-monospace, monospace';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ROWS.forEach((_, row) => ctx.fillText(formatLufs(valueOf(row)), width - PAD, top(row) + barHeight / 2));
  };

  return ({ loudness, isPlaying, dt }) => {
    const valueOf = (row: number) => (isPlaying ? loudness[row] : -Infinity);
    for (let row = 0; row < ROWS.length; row++) {
      meter.levels[row] = smoothTo(meter.levels[row], loudnessFraction(valueOf(row)), dt, BAR_TAU);
    }
    meter.movePeaks(dt);

    ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
    for (let row = 0; row < ROWS.length; row++) ctx.fillRect(left, top(row), barWidth, barHeight);
    for (const { from, to, color } of ZONES) {
      const start = loudnessFraction(from);
      ctx.fillStyle = color;
      for (let row = 0; row < ROWS.length; row++) {
        const lit = Math.min(loudnessFraction(to), meter.levels[row]) - start;
        if (lit > 0) ctx.fillRect(left + start * barWidth, top(row), lit * barWidth, barHeight);
      }
    }
    ctx.fillStyle = '#ffffff';
    for (let row = 0; row < ROWS.length; row++) {
      if (meter.peaks[row] > 0.01) ctx.fillRect(left + meter.peaks[row] * barWidth - 2, top(row), 2, barHeight);
    }

    if (hasScale) {
      ctx.save();
      ctx.font = '8px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      drawScale();
      if (hasValues) drawValues(valueOf);
      ctx.restore();
    }
    return meter.moving;
  };
};
