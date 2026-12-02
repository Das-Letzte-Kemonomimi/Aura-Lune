/**
 * The original bar and line visualizers (FFT Bars, Hi-Fi VFD, Stereo Mirror, Neon Wave, Vector Scope).
 * Each mode saves/restores the context state itself, so `lineCap` etc. do not "leak" between modes.
 */
import { roundRectPath } from '../../../../utils/canvasDraw';
import type { Drawer } from '../drawState';

/** Oscilloscope phase speed (units per second of playing time): formerly `Date.now() * 0.003`. */
export const OSCILLOSCOPE_TIME_PER_SEC = 3;

export const drawBars: Drawer = ({ ctx, width, height, bands, peaks, count, gradients }) => {
  const barWidth = (width - (count - 1) * 3) / count;
  for (let i = 0; i < count; i++) {
    const val = bands[i];
    const barHeight = Math.max(6, val * (height - 8));
    const x = i * (barWidth + 3);
    const y = height - barHeight;
    const gradY = Math.round(y);

    // The neon gradient depends only on the bar height, so it is shared between bars and frames
    ctx.fillStyle = gradients.get(`bars:${height}:${gradY}`, () => {
      const grad = ctx.createLinearGradient(0, height, 0, gradY);
      grad.addColorStop(0, 'rgba(6, 182, 212, 0.35)');
      grad.addColorStop(0.45, 'rgba(168, 85, 247, 0.8)');
      grad.addColorStop(1, 'rgba(244, 63, 94, 0.98)');
      return grad;
    });
    ctx.beginPath();
    roundRectPath(ctx, x, y, barWidth, barHeight, [4, 4, 0, 0]);
    ctx.fill();

    // Peak cap in a bright neon colour
    const peakY = height - Math.max(6, peaks[i] * (height - 8)) - 3;
    ctx.fillStyle = '#ff6b81';
    ctx.fillRect(x, Math.max(0, peakY), barWidth, 3);
  }
};

export const drawWave: Drawer = ({ ctx, width, height, bands, count, gradients }) => {
  if (count < 2) return; // the curve needs at least 2 bands (otherwise division by zero)
  const step = width / (count - 1);
  ctx.beginPath();
  ctx.moveTo(0, height - bands[0] * (height - 8));
  for (let i = 1; i < count; i++) {
    const prevX = (i - 1) * step;
    const prevY = height - bands[i - 1] * (height - 8);
    const currX = i * step;
    const currY = height - bands[i] * (height - 8);
    const midX = (prevX + currX) / 2;
    ctx.quadraticCurveTo(prevX, prevY, midX, (prevY + currY) / 2);
  }
  ctx.lineTo(width, height - bands[count - 1] * (height - 8));

  // Wave outline
  ctx.strokeStyle = '#06b6d4';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Gradient fill
  ctx.lineTo(width, height);
  ctx.lineTo(0, height);
  ctx.closePath();
  ctx.fillStyle = gradients.get(`wave:${height}`, () => {
    const fillGrad = ctx.createLinearGradient(0, 0, 0, height);
    fillGrad.addColorStop(0, 'rgba(6, 182, 212, 0.25)');
    fillGrad.addColorStop(1, 'rgba(168, 85, 247, 0.02)');
    return fillGrad;
  });
  ctx.fill();
};

export const drawMirrored: Drawer = ({ ctx, width, height, bands, count, gradients }) => {
  const halfWidth = width / 2;
  const barWidth = (halfWidth - (count - 1) * 2) / count;
  for (let i = 0; i < count; i++) {
    const barHeight = Math.max(3, bands[i] * (height / 2 - 4));
    const h = Math.round(barHeight);

    ctx.fillStyle = gradients.get(`mirror:${height}:${h}`, () => {
      const grad = ctx.createLinearGradient(0, height / 2 - h, 0, height / 2 + h);
      grad.addColorStop(0, '#f43f5e');
      grad.addColorStop(0.5, '#06b6d4');
      grad.addColorStop(1, '#a855f7');
      return grad;
    });

    // Right side
    ctx.fillRect(halfWidth + i * (barWidth + 2), height / 2 - barHeight, barWidth, barHeight * 2);
    // Left side (mirrored)
    ctx.fillRect(halfWidth - (i + 1) * (barWidth + 2), height / 2 - barHeight, barWidth, barHeight * 2);
  }
};

export const drawOscilloscope: Drawer = ({ ctx, width, height, bands, count, isPlaying, time: playingTime }) => {
  const time = playingTime * OSCILLOSCOPE_TIME_PER_SEC;
  // CRT lab grid (faint guide lines), without a glow
  ctx.save();
  ctx.strokeStyle = 'rgba(0, 255, 204, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, height / 2);
  ctx.lineTo(width, height / 2);
  ctx.moveTo(width / 2, 0);
  ctx.lineTo(width / 2, height);
  ctx.stroke();

  // CRT Phosphor Beam vector beam from the spectrum components
  const pointsCount = 120;
  ctx.beginPath();
  for (let i = 0; i <= pointsCount; i++) {
    const t = i / pointsCount;
    const x = t * width;

    const bandIndex = Math.min(count - 1, Math.floor(t * count));
    const nextIndex = Math.min(count - 1, bandIndex + 1);
    const frac = t * count - bandIndex;
    const amp = bands[bandIndex] * (1 - frac) + bands[nextIndex] * frac;

    const f1 = Math.sin(t * 18.0 + time * 3.5) * amp;
    const f2 = Math.sin(t * 36.0 - time * 5.0) * (amp * 0.5);
    const f3 = Math.cos(t * 6.0 + time * 1.5) * (amp * 0.35);
    const offset = (f1 + f2 + f3) * (height * 0.42);

    const y = height / 2 + (isPlaying ? offset : Math.sin(t * 8.0 + time) * 2.0);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }

  // Glow as a wide translucent stroke under the beam (no per-frame shadowBlur), then a thin white core line
  ctx.strokeStyle = 'rgba(0, 255, 204, 0.16)';
  ctx.lineWidth = 8;
  ctx.stroke();
  ctx.strokeStyle = '#00ffcc';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 0.8;
  ctx.stroke();
  ctx.restore();
};

export const drawRetroBars: Drawer = ({ ctx, width, height, bands, peaks, count, isPlaying }) => {
  // Classic Hi-Fi rack with segmented VFD LEDs (green / amber / red peak)
  const segmentsPerCol = 14;
  const barSpacing = 4;
  const barWidth = (width - (count - 1) * barSpacing) / count;
  const segHeight = Math.max(3, (height - 14) / segmentsPerCol);
  const segGap = 1.5;

  for (let i = 0; i < count; i++) {
    const litSegments = Math.round(bands[i] * segmentsPerCol);
    const peakSegment = Math.min(segmentsPerCol - 1, Math.round(peaks[i] * segmentsPerCol));
    const colX = i * (barWidth + barSpacing);

    for (let s = 0; s < segmentsPerCol; s++) {
      const segY = height - 8 - (s + 1) * segHeight;
      const isLit = s < litSegments;
      const isPeak = s === peakSegment && isLit;

      let color = 'rgba(255, 255, 255, 0.05)';
      if (isLit) {
        if (s < segmentsPerCol * 0.6) color = '#10b981';
        else if (s < segmentsPerCol * 0.82) color = '#f59e0b';
        else color = '#ef4444';
      }

      ctx.fillStyle = color;
      ctx.fillRect(colX, segY, barWidth, segHeight - segGap);

      if (isPeak && isPlaying) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(colX, segY, barWidth, segHeight - segGap);
      }
    }
  }
};
