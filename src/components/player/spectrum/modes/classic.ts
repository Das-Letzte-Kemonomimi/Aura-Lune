/**
 * The original bar and line visualizers (FFT Bars, Neon Wave, Stereo Mirror, Hi-Fi VFD).
 * Every group of shapes is one path, so a frame is a handful of fills.
 */
import { roundRectPath } from '../../../../utils/canvasDraw';
import { columnHz, heightOfDb } from '../../../../utils/spectrumBands';
import { resampleBands } from '../../../../utils/spectrumResample';
import { withColors, withStops } from '../../canvasArt';
import { NEON } from '../palette';
import type { CreateDrawer } from '../visualizer';
import { Columns, columnsFor } from './columns';
import { SpectrumTrail, clamp, createBackdrop } from './shared';

/** FFT Bars: glossy neon bars with a glowing foot, a mirrored floor and falling caps. */
export const createBars: CreateDrawer = ({ ctx, width, height }) => {
  const n = columnsFor(width, 16, 16, 72);
  const cols = new Columns(n);
  const floor = Math.round(height * 0.86);
  const span = Math.max(1, floor - 6);
  const pitch = width / n;
  const w = Math.max(1, pitch - Math.max(2, pitch * 0.2));
  const r = Math.min(4, w / 3);
  const left = (i: number) => i * pitch + (pitch - w) / 2;
  const body = withStops(ctx.createLinearGradient(0, floor, 0, floor - span), [
    [0, '#0e7490'], [0.32, NEON.purple], [0.68, NEON.pink], [1, '#ffc4dc'],
  ]);
  const reflection = withColors(ctx.createLinearGradient(0, floor, 0, height), ['rgba(56, 189, 248, 0.42)', 'rgba(168, 85, 247, 0)']);
  const topCorners = [r, r, 0, 0];
  const bottomCorners = [0, 0, r, r];
  const barHeight = (i: number) => Math.max(3, cols.levels[i] * span);

  return ({ bands, dt }) => {
    cols.follow(bands, dt);
    ctx.fillStyle = body;
    ctx.beginPath();
    for (let i = 0; i < n; i++) roundRectPath(ctx, left(i), floor - barHeight(i), w, barHeight(i), topCorners);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const h = cols.levels[i] * span;
      if (h > 8) ctx.rect(left(i) + w * 0.14, floor - h + r, Math.max(1, w * 0.16), h - r);
    }
    ctx.fill();

    ctx.fillStyle = reflection;
    ctx.beginPath();
    for (let i = 0; i < n; i++) roundRectPath(ctx, left(i), floor + 2, w, barHeight(i) * 0.3, bottomCorners);
    ctx.fill();

    ctx.fillStyle = '#ffe1ec';
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      if (cols.peaks[i] > 0.02) roundRectPath(ctx, left(i), Math.max(0, floor - cols.peaks[i] * span - 4), w, 2, 1);
    }
    ctx.fill();
    return cols.moving;
  };
};

/** Colour and age (steps back in the trail) of each ribbon, back to front; the last one is live. */
const RIBBONS = [
  { rgb: '168, 85, 247', age: 5 },
  { rgb: '255, 77, 148', age: 2 },
  { rgb: '34, 211, 238', age: null },
] as const;

/** Neon Wave: three ribbons of light at different ages, weaving around each other. */
export const createWave: CreateDrawer = ({ ctx, width, height }) => {
  const n = clamp(Math.floor(width / 7), 24, 110);
  const step = width / (n - 1);
  const values = new Float32Array(n);
  const trail = new SpectrumTrail();
  const fills = RIBBONS.map(({ rgb }) =>
    withColors(ctx.createLinearGradient(0, height * 0.1, 0, height), [`rgba(${rgb}, 0.5)`, `rgba(${rgb}, 0.03)`]),
  );

  const traceRibbon = (k: number, time: number) => {
    const at = (i: number) => {
      const sway = Math.sin((i / (n - 1)) * 7 + time * (0.9 + k * 0.35) + k * 2);
      return height * 0.8 - values[i] * height * 0.68 - sway * height * (0.035 + 0.05 * values[i]);
    };
    ctx.beginPath();
    ctx.moveTo(0, at(0));
    for (let i = 1; i < n; i++) {
      ctx.quadraticCurveTo((i - 1) * step, at(i - 1), (i - 0.5) * step, (at(i - 1) + at(i)) / 2);
    }
    ctx.lineTo(width, at(n - 1));
  };

  return (frame) => {
    trail.feed(frame);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineJoin = 'round';
    RIBBONS.forEach(({ rgb, age }, k) => {
      const source = (age === null ? null : trail.row(age)) ?? frame.bands;
      resampleBands(source, source.length, n, values);
      traceRibbon(k, frame.time);
      ctx.lineTo(width, height);
      ctx.lineTo(0, height);
      ctx.fillStyle = fills[k];
      ctx.fill();
      traceRibbon(k, frame.time);
      ctx.lineWidth = 7;
      ctx.strokeStyle = `rgba(${rgb}, 0.14)`;
      ctx.stroke();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = `rgba(${rgb}, 0.95)`;
      ctx.stroke();
    });
    ctx.restore();
    return false;
  };
};

/** Stereo Mirror: the left and right channels as rounded pills around a lit axis. */
export const createMirrored: CreateDrawer = ({ ctx, width, height }) => {
  const mid = height / 2;
  const half = columnsFor(width / 2, 9, 12, 110);
  const pitch = width / 2 / half;
  const w = Math.max(1.5, pitch * 0.62);
  const sides = [
    { channel: 'left', direction: -1, cols: new Columns(half) },
    { channel: 'right', direction: 1, cols: new Columns(half) },
  ] as const;
  const axis = withColors(ctx.createLinearGradient(0, 0, 0, height), [
    NEON.amber, NEON.pink, NEON.purple, NEON.cyan, NEON.purple, NEON.pink, NEON.amber,
  ]);

  const pills = (scale: number) => {
    ctx.beginPath();
    for (const { direction, cols } of sides) {
      for (let i = 0; i < half; i++) {
        const h = Math.max(w / 2, cols.levels[i] * (mid - 4)) * scale;
        roundRectPath(ctx, width / 2 + direction * (i + 0.5) * pitch - w / 2, mid - h, w, h * 2, w / 2);
      }
    }
  };

  return (frame) => {
    for (const { channel, cols } of sides) cols.follow(frame[channel], frame.dt);
    pills(1);
    ctx.fillStyle = axis;
    ctx.fill();
    pills(0.35);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.beginPath();
    for (const { direction, cols } of sides) {
      for (let i = 0; i < half; i++) {
        if (cols.peaks[i] < 0.03) continue;
        const y = cols.peaks[i] * (mid - 4) + 3;
        const x = width / 2 + direction * (i + 0.5) * pitch - w / 2;
        ctx.rect(x, mid - y, w, 1.2);
        ctx.rect(x, mid + y - 1.2, w, 1.2);
      }
    }
    ctx.fill();
    return sides.some(({ cols }) => cols.moving);
  };
};

/** Labelled levels of the VFD scale (dBFS). */
const VFD_DB_MARKS = [-10, -30, -50] as const;

const vfdHzLabel = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz < 9500 ? 1 : 0)}k` : `${Math.round(hz)}`);

/** Hi-Fi VFD: a fluorescent display with unlit segments, a dB scale, band labels and held peaks. */
export const createRetroBars: CreateDrawer = (stage) => {
  const { ctx, width, height } = stage;
  const hasLabels = height >= 70;
  const foot = hasLabels ? 13 : 3;
  const gutter = hasLabels && width > 260 ? 22 : 0;
  const rows = clamp(Math.round((height - foot) / 5.5), 8, 26);
  const segH = (height - foot - 3) / rows;
  const hot = Math.round(rows * 0.8);
  const n = columnsFor(width - gutter, 21, 9, 64);
  const pitch = (width - gutter) / n;
  const w = Math.max(2, pitch - 3);
  const cols = new Columns(n, 1);

  /** A segment is split in two, like on the real displays. */
  const addSegment = (target: CanvasRenderingContext2D, column: number, row: number) => {
    const x = gutter + column * pitch + 1.5;
    const y = height - foot - (row + 1) * segH;
    target.rect(x, y, w / 2 - 0.6, segH - 1.6);
    target.rect(x + w / 2 + 0.6, y, w / 2 - 0.6, segH - 1.6);
  };

  const drawBack = createBackdrop(stage, (g) => {
    g.fillStyle = 'rgba(94, 234, 212, 0.075)';
    g.beginPath();
    for (let i = 0; i < n; i++) for (let row = 0; row < rows; row++) addSegment(g, i, row);
    g.fill();
    if (!hasLabels) return;
    g.font = '600 8px ui-monospace, monospace';
    g.fillStyle = 'rgba(94, 234, 212, 0.75)';
    g.textAlign = 'center';
    const every = Math.max(1, Math.ceil(26 / pitch));
    for (let i = 0; i < n; i += every) g.fillText(vfdHzLabel(columnHz(i, n)), gutter + (i + 0.5) * pitch, height - 3);
    if (gutter === 0) return;
    g.textAlign = 'right';
    const mark = (text: string, level: number) => g.fillText(text, gutter - 4, height - foot - level * rows * segH + 1);
    for (const db of VFD_DB_MARKS) mark(`${db}`, heightOfDb(db));
    mark('dB', 0.03);
  });

  const drawZone = (from: number, to: number, core: string, halo: string) => {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const lit = Math.min(to, Math.round(cols.levels[i] * rows));
      for (let row = from; row < lit; row++) addSegment(ctx, i, row);
    }
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = core;
    ctx.fill();
  };

  return ({ bands, dt }) => {
    cols.follow(bands, dt);
    drawBack();
    drawZone(0, hot, '#7ffbe6', 'rgba(45, 212, 191, 0.22)');
    drawZone(hot, rows, '#ff6a5c', 'rgba(255, 80, 70, 0.25)');
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      if (cols.peaks[i] > 0.03) addSegment(ctx, i, Math.min(rows - 1, Math.round(cols.peaks[i] * rows)));
    }
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    return cols.moving;
  };
};
