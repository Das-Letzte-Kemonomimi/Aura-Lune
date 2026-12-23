/**
 * The original bar and line visualizers (FFT Bars, Neon Wave, Stereo Mirror, Hi-Fi VFD, Vector Scope).
 * Every colour gradient is cached and every group of shapes is one path, so a frame is a handful of fills.
 */
import { roundRectPath } from '../../../../utils/canvasDraw';
import { NEON, clamp, columnsFor, resample, stepColumns, type Drawer } from './shared';

/** FFT Bars: glossy neon bars with a glowing foot, a mirrored floor and falling caps. */
export const drawBars: Drawer = ({ ctx, width, height, dt, bands, count, gradients, rt }) => {
  const n = columnsFor(width, 16, 16, 72);
  const cols = stepColumns(rt, 'bars', bands, count, n, dt);
  const floor = Math.round(height * 0.86), span = Math.max(1, floor - 6);
  const pitch = width / n, w = Math.max(1, pitch - Math.max(2, pitch * 0.2)), r = Math.min(4, w / 3);
  const path = (scale: number, dir: 1 | -1) => {
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const h = Math.max(3, cols.levels[i] * span) * scale;
      roundRectPath(ctx, i * pitch + (pitch - w) / 2, dir === 1 ? floor - h : floor + 2, w, h, dir === 1 ? [r, r, 0, 0] : [0, 0, r, r]);
    }
  };
  path(1, 1);
  ctx.fillStyle = gradients.get(`bars:${floor}`, () => {
    const g = ctx.createLinearGradient(0, floor, 0, floor - span);
    g.addColorStop(0, '#0e7490');
    g.addColorStop(0.32, NEON.purple);
    g.addColorStop(0.68, NEON.pink);
    g.addColorStop(1, '#ffc4dc');
    return g;
  });
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
  ctx.beginPath();
  for (let i = 0; i < n; i++) { const h = cols.levels[i] * span; if (h > 8) ctx.rect(i * pitch + (pitch - w) / 2 + w * 0.14, floor - h + r, Math.max(1, w * 0.16), h - r); }
  ctx.fill();
  path(0.3, -1);
  ctx.fillStyle = gradients.get(`bars:floor:${floor}`, () => {
    const g = ctx.createLinearGradient(0, floor, 0, height);
    g.addColorStop(0, 'rgba(56, 189, 248, 0.42)');
    g.addColorStop(1, 'rgba(168, 85, 247, 0)');
    return g;
  });
  ctx.fill();
  ctx.fillStyle = '#ffe1ec';
  ctx.beginPath();
  for (let i = 0; i < n; i++) if (cols.peaks[i] > 0.02) roundRectPath(ctx, i * pitch + (pitch - w) / 2, Math.max(0, floor - cols.peaks[i] * span - 4), w, 2, 1);
  ctx.fill();
  return cols.moving;
};

/** Neon Wave: three ribbons of light at different ages, weaving around each other. */
export const drawWave: Drawer = ({ ctx, width, height, bands, count, time, gradients, rt }) => {
  if (count < 2) return; // a curve needs at least two bands
  const n = Math.max(24, Math.min(110, Math.floor(width / 7)));
  const v = rt.scratch('wave:v', n), src = rt.scratch('wave:src', rt.history.bands);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineJoin = 'round';
  const inks = [['168, 85, 247', 5], ['255, 77, 148', 2], ['34, 211, 238', 0]] as const;
  inks.forEach(([rgb, age], k) => {
    const got = age ? rt.history.row(age, src) : count;
    resample(age && got ? src : bands, age && got ? got : count, n, v);
    const at = (i: number) => {
      const u = i / (n - 1);
      return height * 0.8 - v[i] * height * 0.68 - Math.sin(u * 7 + time * (0.9 + k * 0.35) + k * 2) * height * (0.035 + 0.05 * v[i]);
    };
    const step = width / (n - 1);
    const line = () => {
      ctx.beginPath();
      ctx.moveTo(0, at(0));
      for (let i = 1; i < n; i++) ctx.quadraticCurveTo((i - 1) * step, at(i - 1), (i - 0.5) * step, (at(i - 1) + at(i)) / 2);
      ctx.lineTo(width, at(n - 1));
    };
    line();
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.fillStyle = gradients.get(`wave:${k}:${height}`, () => {
      const g = ctx.createLinearGradient(0, height * 0.1, 0, height);
      g.addColorStop(0, `rgba(${rgb}, 0.5)`);
      g.addColorStop(1, `rgba(${rgb}, 0.03)`);
      return g;
    });
    ctx.fill();
    line();
    for (const [lw, a] of [[7, 0.14], [2.2, 0.95]] as const) { ctx.lineWidth = lw; ctx.strokeStyle = `rgba(${rgb}, ${a})`; ctx.stroke(); }
  });
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore();
};

/** Stereo Mirror: the left and right channels as rounded pills around a lit axis. */
export const drawMirrored: Drawer = ({ ctx, width, height, dt, left, right, stereoCount, gradients, rt }) => {
  const mid = height / 2, half = columnsFor(width / 2, 9, 12, 110), pitch = width / 2 / half, w = Math.max(1.5, pitch * 0.62);
  const l = stepColumns(rt, 'mir:l', left, stereoCount, half, dt), r = stepColumns(rt, 'mir:r', right, stereoCount, half, dt);
  const pills = (scale: number) => {
    ctx.beginPath();
    for (const [c, d] of [[l, -1], [r, 1]] as const) for (let i = 0; i < half; i++) {
      const h = Math.max(w / 2, c.levels[i] * (mid - 4)) * scale;
      roundRectPath(ctx, width / 2 + d * (i + 0.5) * pitch - w / 2, mid - h, w, h * 2, w / 2);
    }
  };
  pills(1);
  ctx.fillStyle = gradients.get(`mir:${height}`, () => {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    [NEON.amber, NEON.pink, NEON.purple, NEON.cyan, NEON.purple, NEON.pink, NEON.amber].forEach((c, i) => g.addColorStop(i / 6, c));
    return g;
  });
  ctx.fill();
  pills(0.35);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.beginPath();
  for (const [c, d] of [[l, -1], [r, 1]] as const) for (let i = 0; i < half; i++) {
    if (c.peaks[i] < 0.03) continue;
    const y = c.peaks[i] * (mid - 4) + 3, x = width / 2 + d * (i + 0.5) * pitch - w / 2;
    ctx.rect(x, mid - y, w, 1.2);
    ctx.rect(x, mid + y - 1.2, w, 1.2);
  }
  ctx.fill();
  return l.moving || r.moving;
};

/** Hi-Fi VFD: a fluorescent display with unlit segments, a dB scale, band labels and held peaks. */
export const drawRetroBars: Drawer = ({ ctx, width, height, dpr, dt, bands, count, rt }) => {
  const labels = height >= 70, foot = labels ? 13 : 3, gutter = labels && width > 260 ? 22 : 0;
  const rows = clamp(Math.round((height - foot) / 5.5), 8, 26), segH = (height - foot - 3) / rows;
  const n = columnsFor(width - gutter, 21, 9, 64), pitch = (width - gutter) / n, w = Math.max(2, pitch - 3);
  const cols = stepColumns(rt, 'vfd', bands, count, n, dt, 1);
  const y = (r: number) => height - foot - (r + 1) * segH, hot = Math.round(rows * 0.8);
  const seg = (c: CanvasRenderingContext2D, i: number, r: number) => { const x = gutter + i * pitch + 1.5; c.rect(x, y(r), w / 2 - 0.6, segH - 1.6); c.rect(x + w / 2 + 0.6, y(r), w / 2 - 0.6, segH - 1.6); };
  const back = rt.layer('vfd:back', width * dpr, height * dpr, (g) => {
    g.scale(dpr, dpr);
    g.fillStyle = 'rgba(94, 234, 212, 0.075)';
    g.beginPath();
    for (let i = 0; i < n; i++) for (let r = 0; r < rows; r++) seg(g, i, r);
    g.fill();
    if (!labels) return;
    g.font = '600 8px ui-monospace, monospace';
    g.fillStyle = 'rgba(94, 234, 212, 0.75)';
    g.textAlign = 'center';
    const every = Math.max(1, Math.ceil(26 / pitch));
    for (let i = 0; i < n; i += every) { const hz = 25 * 2 ** ((i / Math.max(1, n - 1)) * 9.6); g.fillText(hz >= 1000 ? `${(hz / 1000).toFixed(hz < 9500 ? 1 : 0)}k` : `${Math.round(hz)}`, gutter + (i + 0.5) * pitch, height - 3); }
    g.textAlign = 'right';
    if (gutter) for (const [db, u] of [['0', 0.8], ['-10', 0.55], ['-20', 0.3], ['dB', 0.03]] as const) g.fillText(db, gutter - 4, height - foot - u * rows * segH + 1);
  });
  if (back) ctx.drawImage(back, 0, 0, width, height);
  const lit = (from: number, to: number) => { ctx.beginPath(); for (let i = 0; i < n; i++) for (let r = from; r < Math.min(to, Math.round(cols.levels[i] * rows)); r++) seg(ctx, i, r); };
  for (const [from, to, core, halo] of [[0, hot, '#7ffbe6', 'rgba(45, 212, 191, 0.22)'], [hot, rows, '#ff6a5c', 'rgba(255, 80, 70, 0.25)']] as const) {
    lit(from, to);
    ctx.strokeStyle = halo;
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = core;
    ctx.fill();
  }
  ctx.beginPath();
  for (let i = 0; i < n; i++) if (cols.peaks[i] > 0.03) seg(ctx, i, Math.min(rows - 1, Math.round(cols.peaks[i] * rows)));
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  return cols.moving;
};

/** Vector Scope: a graticule and a beam that leaves phosphor afterglow. */
export const drawOscilloscope: Drawer = ({ ctx, width, height, dpr, dt, bands, count, isPlaying, time, rt }) => {
  const w = Math.round(width * dpr), h = Math.round(height * dpr);
  const grid = rt.layer('scope:grid', w, h, (g) => {
    g.scale(dpr, dpr);
    const step = height / 6;
    g.strokeStyle = 'rgba(0, 255, 204, 0.09)';
    g.lineWidth = 1;
    g.beginPath();
    for (let y = step; y < height; y += step) { g.moveTo(0, y); g.lineTo(width, y); }
    for (let x = (width / 2) % step; x < width; x += step) { g.moveTo(x, 0); g.lineTo(x, height); }
    g.stroke();
    g.strokeStyle = 'rgba(0, 255, 204, 0.3)';
    g.beginPath();
    g.moveTo(0, height / 2);
    g.lineTo(width, height / 2);
    for (let x = (width / 2) % (step / 5); x < width; x += step / 5) { g.moveTo(x, height / 2 - 2); g.lineTo(x, height / 2 + 2); }
    g.stroke();
  });
  if (grid) ctx.drawImage(grid, 0, 0, width, height);
  const glass = rt.layer('scope:glass', w, h), g = glass?.getContext('2d');
  if (!glass || !g || count === 0) return;
  const t = time * 3, pts = Math.max(90, Math.min(420, Math.round(width / 2.5)));
  const trace = (c: CanvasRenderingContext2D) => {
    c.beginPath();
    for (let i = 0; i <= pts; i++) {
      const u = i / pts, k = Math.min(count - 1, Math.floor(u * count)), f = u * count - k;
      const amp = bands[k] * (1 - f) + bands[Math.min(count - 1, k + 1)] * f;
      const v = Math.sin(u * 18 + t * 3.5) + 0.5 * Math.sin(u * 36 - t * 5) + 0.35 * Math.cos(u * 6 + t * 1.5) + 0.22 * Math.sin(u * 110 + t * 9) * u;
      const y = height / 2 + v * amp * height * 0.38 * Math.min(1, u * 14, (1 - u) * 14);
      if (i === 0) c.moveTo(0, y); else c.lineTo(u * width, y);
    }
  };
  if (isPlaying) {
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = `rgba(0, 0, 0, ${(1 - Math.exp(-dt * 9)).toFixed(3)})`;
    g.fillRect(0, 0, width, height);
    g.globalCompositeOperation = 'lighter';
    trace(g);
    g.strokeStyle = 'rgba(0, 255, 180, 0.28)';
    g.lineWidth = 3;
    g.stroke();
    g.globalCompositeOperation = 'source-over';
  }
  ctx.drawImage(glass, 0, 0, width, height);
  trace(ctx);
  ctx.lineJoin = 'round';
  for (const [lw, c] of [[6, 'rgba(0, 255, 204, 0.18)'], [1.8, '#5cffdc'], [0.7, '#ffffff']] as const) { ctx.lineWidth = lw; ctx.strokeStyle = c; ctx.stroke(); }
};
