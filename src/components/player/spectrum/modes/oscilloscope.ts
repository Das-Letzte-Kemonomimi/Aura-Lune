/** Oscilloscope: the waveform of both channels on a graticule, with phosphor afterglow. */
import type { Drawer } from '../drawState';

/** Share of the height that a full-scale sample reaches from the middle line. */
const FULL_SCALE = 0.46;
/** Decay rate of the afterglow (1/s). */
const AFTERGLOW_DECAY = 14;

/** Beam colours, the right channel first so the left one lies on top where both agree. */
const BEAMS = [
  { channel: 'right', halo: 'rgba(255, 77, 148, 0.18)', core: '#ff86b7', afterglow: 'rgba(255, 77, 148, 0.2)' },
  { channel: 'left', halo: 'rgba(0, 255, 204, 0.18)', core: '#5cffdc', afterglow: 'rgba(0, 255, 180, 0.28)' },
] as const;

function drawGraticule(g: CanvasRenderingContext2D, width: number, height: number): void {
  const step = height / 6;
  g.strokeStyle = 'rgba(0, 255, 204, 0.09)';
  g.lineWidth = 1;
  g.beginPath();
  for (let y = step; y < height; y += step) {
    g.moveTo(0, y);
    g.lineTo(width, y);
  }
  for (let x = (width / 2) % step; x < width; x += step) {
    g.moveTo(x, 0);
    g.lineTo(x, height);
  }
  g.stroke();
  g.strokeStyle = 'rgba(0, 255, 204, 0.3)';
  g.beginPath();
  g.moveTo(0, height / 2);
  g.lineTo(width, height / 2);
  for (let x = (width / 2) % (step / 5); x < width; x += step / 5) {
    g.moveTo(x, height / 2 - 2);
    g.lineTo(x, height / 2 + 2);
  }
  g.stroke();
}

function traceBeam(c: CanvasRenderingContext2D, samples: ArrayLike<number>, width: number, height: number): void {
  const step = width / (samples.length - 1);
  c.beginPath();
  c.moveTo(0, height / 2 - samples[0] * height * FULL_SCALE);
  for (let i = 1; i < samples.length; i++) c.lineTo(i * step, height / 2 - samples[i] * height * FULL_SCALE);
}

export const drawOscilloscope: Drawer = ({ ctx, width, height, dpr, dt, scope, isPlaying, rt }) => {
  const w = Math.round(width * dpr);
  const h = Math.round(height * dpr);
  const grid = rt.layer('scope:grid', w, h, (g) => {
    g.scale(dpr, dpr);
    drawGraticule(g, width, height);
  });
  if (grid) ctx.drawImage(grid, 0, 0, width, height);

  const glass = rt.layer('scope:glass', w, h);
  const g = glass?.getContext('2d');
  if (glass && g) {
    if (isPlaying) {
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = `rgba(0, 0, 0, ${(1 - Math.exp(-dt * AFTERGLOW_DECAY)).toFixed(3)})`;
      g.fillRect(0, 0, width, height);
      g.globalCompositeOperation = 'lighter';
      g.lineWidth = 3;
      for (const { channel, afterglow } of BEAMS) {
        traceBeam(g, scope[channel], width, height);
        g.strokeStyle = afterglow;
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    }
    ctx.drawImage(glass, 0, 0, width, height);
  }

  ctx.save();
  ctx.lineJoin = 'round';
  for (const { channel, halo, core } of BEAMS) {
    traceBeam(ctx, scope[channel], width, height);
    ctx.lineWidth = 5;
    ctx.strokeStyle = halo;
    ctx.stroke();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = core;
    ctx.stroke();
  }
  ctx.restore();
};
