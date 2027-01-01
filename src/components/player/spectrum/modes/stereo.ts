/**
 * Stereo Split (left channel grows up, right grows down from a centre line) and Peak Meter
 * (the sample peak of each channel in dBFS on two segmented bars, like a deck's peak meter).
 */
import { attackRelease } from '../../../../utils/peakBallistics';
import { withColors } from '../../canvasArt';
import { NEON } from '../palette';
import type { CreateDrawer, VisualizerStage } from '../visualizer';
import { Columns, columnsFor } from './columns';

/** Channel labels and the meter scale need at least this much height (CSS px). */
const LABEL_MIN_HEIGHT = 64;

export const createStereoSplit: CreateDrawer = ({ ctx, width, height }) => {
  const n = columnsFor(width, 6, 16, 128);
  const l = new Columns(n);
  const r = new Columns(n);
  const mid = height / 2;
  const span = Math.max(1, mid - 2);
  const pitch = width / n;
  const barW = Math.max(1, pitch - (pitch >= 6 ? 2 : 1));
  const leftRamp = withColors(ctx.createLinearGradient(0, mid, 0, 0), [NEON.cyan, NEON.purple]);
  const rightRamp = withColors(ctx.createLinearGradient(0, mid, 0, height), [NEON.pink, NEON.amber]);

  return ({ left, right, dt }) => {
    l.follow(left, dt);
    r.follow(right, dt);

    ctx.fillStyle = leftRamp;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const h = l.levels[i] * span;
      if (h > 0.25) ctx.rect(i * pitch, mid - h, barW, h);
    }
    ctx.fill();

    ctx.fillStyle = rightRamp;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const h = r.levels[i] * span;
      if (h > 0.25) ctx.rect(i * pitch, mid, barW, h);
    }
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 247, 214, 0.9)';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      if (l.peaks[i] > 0.01) ctx.rect(i * pitch, mid - l.peaks[i] * span - 2, barW, 1.5);
      if (r.peaks[i] > 0.01) ctx.rect(i * pitch, mid + r.peaks[i] * span + 0.5, barW, 1.5);
    }
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.fillRect(0, Math.round(mid) - 0.5, width, 1);

    if (height >= LABEL_MIN_HEIGHT) {
      ctx.save();
      ctx.font = '9px monospace';
      ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
      ctx.fillText('L', 3, 10);
      ctx.fillText('R', 3, height - 3);
      ctx.restore();
    }
    return l.moving || r.moving;
  };
};

const METER_DB_MARKS = [-40, -20, -10, -6, -3, 0] as const;
/** Position of a level along the bar (0 dB = full). */
const meterFraction = (db: number): number => Math.pow(10, db / 40);
/** `meterFraction` of a linear amplitude, at most full. */
const meterLevel = (amplitude: number): number => Math.min(1, Math.sqrt(amplitude));
/** Colour zones up to a fraction of the bar. */
const ZONES = [
  { until: 0.7, color: '#10b981' },
  { until: 0.88, color: '#f59e0b' },
  { until: 1, color: '#ef4444' },
] as const;
const SEG_W = 4;
const SEG_PITCH = 5;
const METER_PAD = 4;
/** Longer than the bars' peak hold, so the last peak can be read (s). */
const METER_HOLD_SEC = 1.2;

/** Where the two bars and the scale between them go. */
function meterLayout({ width, height }: VisualizerStage) {
  const hasScale = height >= LABEL_MIN_HEIGHT;
  const midGap = hasScale ? 14 : 4;
  const barH = Math.max(2, Math.floor((height - METER_PAD * 2 - midGap) / 2));
  const x0 = METER_PAD + (hasScale ? 12 : 0);
  const segs = Math.max(1, Math.floor((width - x0 - METER_PAD) / SEG_PITCH));
  return { hasScale, midGap, barH, x0, segs, tops: [METER_PAD, METER_PAD + barH + midGap] as const };
}

export const createPeakMeter: CreateDrawer = (stage) => {
  const { ctx, width } = stage;
  const { hasScale, midGap, barH, x0, segs, tops } = meterLayout(stage);
  const meter = new Columns(2, METER_HOLD_SEC);

  /** Fills the segments `from(channel)..to(channel)` of both bars at once. */
  const fillSegments = (color: string, from: (channel: number) => number, to: (channel: number) => number) => {
    ctx.beginPath();
    tops.forEach((y, channel) => {
      const end = to(channel);
      for (let s = from(channel); s < end; s++) ctx.rect(x0 + s * SEG_PITCH, y, SEG_W, barH);
    });
    ctx.fillStyle = color;
    ctx.fill();
  };

  const drawScale = () => {
    const scaleTop = METER_PAD + barH;
    ctx.save();
    ctx.font = '8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    for (const db of METER_DB_MARKS) {
      const x = x0 + meterFraction(db) * segs * SEG_PITCH - 1;
      ctx.fillRect(x, scaleTop + 1, 1, 2);
      ctx.fillRect(x, scaleTop + midGap - 3, 1, 2);
      ctx.fillText(`${db}`, Math.min(width - METER_PAD - 6, x), scaleTop + midGap / 2);
    }
    ctx.textAlign = 'left';
    ctx.fillText('L', METER_PAD, tops[0] + barH / 2);
    ctx.fillText('R', METER_PAD, tops[1] + barH / 2);
    ctx.restore();
  };

  return ({ peakLevels, isPlaying, dt }) => {
    for (let channel = 0; channel < 2; channel++) {
      const target = isPlaying ? meterLevel(peakLevels[channel]) : 0;
      // A peak shows at once and in full; only the way down is smoothed
      meter.levels[channel] = Math.max(target, attackRelease(meter.levels[channel], target, dt));
    }
    meter.movePeaks(dt);

    const lit = (channel: number) => Math.round(meter.levels[channel] * segs);
    fillSegments('rgba(255, 255, 255, 0.05)', lit, () => segs);
    let zoneStart = 0;
    for (const { until, color } of ZONES) {
      const start = zoneStart;
      const end = Math.ceil(segs * until);
      fillSegments(color, () => start, (channel) => Math.min(end, lit(channel)));
      zoneStart = end;
    }

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    tops.forEach((y, channel) => {
      const peak = meter.peaks[channel];
      if (peak > 0.01) ctx.rect(x0 + Math.max(0, Math.round(peak * segs) - 1) * SEG_PITCH, y, SEG_W, barH);
    });
    ctx.fill();

    if (hasScale) drawScale();
    return meter.moving;
  };
};
