/**
 * Stereo Split (left channel grows up, right grows down from a centre line) and Peak Meter
 * (the sample peak of each channel in dBFS on two segmented bars, like a deck's peak meter).
 */
import { attackRelease, updateGravityPeaks } from '../../../../utils/peakBallistics';
import type { Drawer } from '../drawState';
import { NEON } from '../palette';
import { columnsFor, stepColumns } from './columns';

const CENTRE_COLOR = 'rgba(255, 255, 255, 0.15)';
const LABEL_COLOR = 'rgba(255, 255, 255, 0.35)';
const PEAK_TICK_COLOR = 'rgba(255, 247, 214, 0.9)';
/** Channel labels and the meter scale need at least this much height (CSS px). */
const LABEL_MIN_HEIGHT = 64;

export const drawStereoSplit: Drawer = ({ ctx, width, height, dt, left, right, stereoCount, gradients, rt }) => {
  const n = columnsFor(width, 6, 16, 128);
  const l = stepColumns(rt, 'split:l', left, stereoCount, n, dt);
  const r = stepColumns(rt, 'split:r', right, stereoCount, n, dt);
  const mid = height / 2;
  const span = Math.max(1, mid - 2);
  const pitch = width / n;
  const barW = Math.max(1, pitch - (pitch >= 6 ? 2 : 1));

  ctx.fillStyle = gradients.get(`split:l:${height}`, () => {
    const g = ctx.createLinearGradient(0, mid, 0, 0);
    g.addColorStop(0, NEON.cyan);
    g.addColorStop(1, NEON.purple);
    return g;
  });
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const h = l.levels[i] * span;
    if (h > 0.25) ctx.rect(i * pitch, mid - h, barW, h);
  }
  ctx.fill();

  ctx.fillStyle = gradients.get(`split:r:${height}`, () => {
    const g = ctx.createLinearGradient(0, mid, 0, height);
    g.addColorStop(0, NEON.pink);
    g.addColorStop(1, NEON.amber);
    return g;
  });
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const h = r.levels[i] * span;
    if (h > 0.25) ctx.rect(i * pitch, mid, barW, h);
  }
  ctx.fill();

  ctx.fillStyle = PEAK_TICK_COLOR;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    if (l.peaks[i] > 0.01) ctx.rect(i * pitch, mid - l.peaks[i] * span - 2, barW, 1.5);
    if (r.peaks[i] > 0.01) ctx.rect(i * pitch, mid + r.peaks[i] * span + 0.5, barW, 1.5);
  }
  ctx.fill();

  ctx.fillStyle = CENTRE_COLOR;
  ctx.fillRect(0, Math.round(mid) - 0.5, width, 1);

  if (height >= LABEL_MIN_HEIGHT) {
    ctx.save();
    ctx.font = '9px monospace';
    ctx.fillStyle = LABEL_COLOR;
    ctx.fillText('L', 3, 10);
    ctx.fillText('R', 3, height - 3);
    ctx.restore();
  }
  return l.moving || r.moving;
};

/** Peak meter scale: dB marks and their position along the bar (`10^(dB/40)`, 0 dB = full). */
export const METER_DB_MARKS = [-40, -20, -10, -6, -3, 0] as const;
export const meterFraction = (db: number): number => Math.pow(10, db / 40);
/** Bar fraction of a linear amplitude: `meterFraction` of its dBFS level, at most full. */
export const meterLevel = (amplitude: number): number => Math.min(1, Math.sqrt(amplitude));
/** Zone boundaries (fraction of the bar): green below, amber, red above. */
const GREEN_UNTIL = 0.7;
const AMBER_UNTIL = 0.88;
const ZONE_COLORS = ['#10b981', '#f59e0b', '#ef4444'] as const;
const UNLIT_SEGMENT = 'rgba(255, 255, 255, 0.05)';
const PEAK_SEGMENT = '#ffffff';
const SCALE_COLOR = 'rgba(255, 255, 255, 0.4)';
const SEG_W = 4;
const SEG_PITCH = 5;
/** Meter peak-hold time (s), longer than the bars' so the last peak can be read. */
const METER_HOLD_SEC = 1.2;

const zoneOf = (s: number, segs: number): number => (s < segs * GREEN_UNTIL ? 0 : s < segs * AMBER_UNTIL ? 1 : 2);

export const drawPeakMeter: Drawer = ({ ctx, width, height, dt, peakLevels, isPlaying, rt }) => {
  const meter = rt.columns('meter', 2);
  for (let ch = 0; ch < 2; ch++) {
    const target = isPlaying ? meterLevel(peakLevels[ch]) : 0;
    // A peak shows at once and in full; only the way down is smoothed
    meter.levels[ch] = Math.max(target, attackRelease(meter.levels[ch], target, dt));
  }
  const peaksMoving = updateGravityPeaks(meter.levels, meter.peaks, meter.velocity, meter.hold, 2, dt, METER_HOLD_SEC);

  const showScale = height >= LABEL_MIN_HEIGHT;
  const pad = 4;
  const labelW = showScale ? 12 : 0;
  const midGap = showScale ? 14 : 4;
  const barH = Math.max(2, Math.floor((height - pad * 2 - midGap) / 2));
  const x0 = pad + labelW;
  const segs = Math.max(1, Math.floor((width - x0 - pad) / SEG_PITCH));
  const yL = pad;
  const yR = pad + barH + midGap;

  // Batched: one fill for the unlit segments, one per colour zone, one for the peak segments.
  for (let pass = -1; pass < ZONE_COLORS.length; pass++) {
    ctx.beginPath();
    for (let ch = 0; ch < 2; ch++) {
      const lit = Math.round(meter.levels[ch] * segs);
      const y = ch === 0 ? yL : yR;
      for (let s = 0; s < segs; s++) {
        const inPass = pass < 0 ? s >= lit : s < lit && zoneOf(s, segs) === pass;
        if (inPass) ctx.rect(x0 + s * SEG_PITCH, y, SEG_W, barH);
      }
    }
    ctx.fillStyle = pass < 0 ? UNLIT_SEGMENT : ZONE_COLORS[pass];
    ctx.fill();
  }

  ctx.fillStyle = PEAK_SEGMENT;
  ctx.beginPath();
  for (let ch = 0; ch < 2; ch++) {
    if (meter.peaks[ch] <= 0.01) continue;
    const s = Math.min(segs - 1, Math.max(0, Math.round(meter.peaks[ch] * segs) - 1));
    ctx.rect(x0 + s * SEG_PITCH, ch === 0 ? yL : yR, SEG_W, barH);
  }
  ctx.fill();

  if (showScale) {
    const scaleTop = pad + barH;
    const scaleW = segs * SEG_PITCH;
    ctx.save();
    ctx.font = '8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = SCALE_COLOR;
    ctx.beginPath();
    for (const db of METER_DB_MARKS) {
      const x = x0 + meterFraction(db) * scaleW - 1;
      ctx.rect(x, scaleTop + 1, 1, 2);
      ctx.rect(x, scaleTop + midGap - 3, 1, 2);
    }
    ctx.fill();
    for (const db of METER_DB_MARKS) {
      const x = Math.min(width - pad - 6, x0 + meterFraction(db) * scaleW - 1);
      ctx.fillText(`${db}`, x, scaleTop + midGap / 2);
    }
    ctx.textAlign = 'left';
    ctx.fillText('L', pad, yL + barH / 2);
    ctx.fillText('R', pad, yR + barH / 2);
    ctx.restore();
  }
  return peaksMoving || meter.levels[0] > 0.001 || meter.levels[1] > 0.001;
};
