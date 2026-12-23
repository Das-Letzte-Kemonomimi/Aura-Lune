/**
 * Loudness Meter: how loud the music sounds (EBU R128, in LUFS) over the last 400 ms (M) and the
 * last 3 s (S), before the volume slider.
 */
import { smoothTo } from '../../../../utils/smoothing';
import { updateGravityPeaks } from '../../../../utils/peakBallistics';
import type { Drawer } from '../drawState';

/** Bottom of the scale (LUFS); the top is 0. */
const FLOOR_LUFS = -36;
const LUFS_MARKS = [-30, -24, -18, -14, -9, -5] as const;
/** Streaming services level music to about -14 LUFS; masters above -9 are very loud. */
const ZONES = [
  { from: FLOOR_LUFS, color: '#10b981' },
  { from: -14, color: '#f59e0b' },
  { from: -9, color: '#ef4444' },
] as const;
const ROWS = ['M', 'S'] as const;

const TRACK_COLOR = 'rgba(255, 255, 255, 0.05)';
const SCALE_COLOR = 'rgba(255, 255, 255, 0.4)';
const VALUE_COLOR = 'rgba(255, 255, 255, 0.85)';
/** The readings arrive ten times a second; this hides the steps (s). */
const BAR_TAU = 0.08;
const HOLD_SEC = 1.5;
/** The scale and the numbers need at least this much room (CSS px). */
const SCALE_MIN_HEIGHT = 64;
const VALUES_MIN_WIDTH = 220;

/** Position of a loudness on the scale, 0..1. */
export const loudnessFraction = (lufs: number): number => Math.min(1, Math.max(0, 1 - lufs / FLOOR_LUFS));

const formatLufs = (lufs: number): string => (Number.isFinite(lufs) ? lufs.toFixed(1) : '-∞');

export const drawLoudnessMeter: Drawer = ({ ctx, width, height, dt, loudness, isPlaying, rt }) => {
  const meter = rt.columns('loudness', 2);
  for (let row = 0; row < 2; row++) {
    meter.levels[row] = smoothTo(meter.levels[row], isPlaying ? loudnessFraction(loudness[row]) : 0, dt, BAR_TAU);
  }
  const isPeakMoving = updateGravityPeaks(meter.levels, meter.peaks, meter.velocity, meter.hold, 2, dt, HOLD_SEC);

  const hasScale = height >= SCALE_MIN_HEIGHT;
  const hasValues = hasScale && width >= VALUES_MIN_WIDTH;
  const pad = 4;
  const gap = hasScale ? 14 : 4;
  const barHeight = Math.max(2, Math.floor((height - pad * 2 - gap) / 2));
  const left = pad + (hasScale ? 12 : 0);
  const barWidth = Math.max(1, width - left - pad - (hasValues ? 44 : 0));
  const top = (row: number) => pad + row * (barHeight + gap);

  ctx.fillStyle = TRACK_COLOR;
  for (let row = 0; row < 2; row++) ctx.fillRect(left, top(row), barWidth, barHeight);
  ZONES.forEach(({ from, color }, zone) => {
    const start = loudnessFraction(from);
    const end = zone + 1 < ZONES.length ? loudnessFraction(ZONES[zone + 1].from) : 1;
    ctx.fillStyle = color;
    for (let row = 0; row < 2; row++) {
      const lit = Math.min(end, meter.levels[row]) - start;
      if (lit > 0) ctx.fillRect(left + start * barWidth, top(row), lit * barWidth, barHeight);
    }
  });
  ctx.fillStyle = '#ffffff';
  for (let row = 0; row < 2; row++) {
    if (meter.peaks[row] > 0.01) ctx.fillRect(left + meter.peaks[row] * barWidth - 2, top(row), 2, barHeight);
  }

  if (hasScale) {
    const scaleTop = pad + barHeight;
    ctx.save();
    ctx.font = '8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = SCALE_COLOR;
    for (const mark of LUFS_MARKS) {
      const x = left + loudnessFraction(mark) * barWidth;
      ctx.fillRect(x, scaleTop + 1, 1, 2);
      ctx.fillRect(x, scaleTop + gap - 3, 1, 2);
      ctx.fillText(`${mark}`, x, scaleTop + gap / 2);
    }
    ctx.textAlign = 'left';
    ROWS.forEach((label, row) => ctx.fillText(label, pad, top(row) + barHeight / 2));
    if (hasValues) {
      ctx.textAlign = 'right';
      ctx.fillText('LUFS', width - pad, scaleTop + gap / 2);
      ctx.font = '600 12px ui-monospace, monospace';
      ctx.fillStyle = VALUE_COLOR;
      for (let row = 0; row < 2; row++) {
        ctx.fillText(formatLufs(isPlaying ? loudness[row] : -Infinity), width - pad, top(row) + barHeight / 2);
      }
    }
    ctx.restore();
  }
  return isPeakMoving || meter.levels[0] > 0.001 || meter.levels[1] > 0.001;
};
