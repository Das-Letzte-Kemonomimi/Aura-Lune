/** Oscilloscope: the waveform of both channels on a graticule, with phosphor afterglow. */
import { createLayer } from '../../canvasArt';
import type { CreateDrawer } from '../visualizer';
import { createBackdrop } from './shared';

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

export const createOscilloscope: CreateDrawer = (stage) => {
  const { ctx, width, height, dpr } = stage;
  const drawGrid = createBackdrop(stage, (g) => drawGraticule(g, width, height));
  const glass = createLayer(width * dpr, height * dpr);
  glass.scale(dpr, dpr);
  glass.lineWidth = 3;

  const traceBeam = (target: CanvasRenderingContext2D, samples: Float32Array) => {
    const step = width / (samples.length - 1);
    target.beginPath();
    for (let i = 0; i < samples.length; i++) target.lineTo(i * step, height / 2 - samples[i] * height * FULL_SCALE);
  };

  return ({ scope, isPlaying, dt }) => {
    drawGrid();
    if (isPlaying) {
      glass.globalCompositeOperation = 'destination-out';
      glass.fillStyle = `rgba(0, 0, 0, ${(1 - Math.exp(-dt * AFTERGLOW_DECAY)).toFixed(3)})`;
      glass.fillRect(0, 0, width, height);
      glass.globalCompositeOperation = 'lighter';
      for (const { channel, afterglow } of BEAMS) {
        traceBeam(glass, scope[channel]);
        glass.strokeStyle = afterglow;
        glass.stroke();
      }
    }
    ctx.drawImage(glass.canvas, 0, 0, width, height);

    ctx.save();
    ctx.lineJoin = 'round';
    for (const { channel, halo, core } of BEAMS) {
      traceBeam(ctx, scope[channel]);
      ctx.lineWidth = 5;
      ctx.strokeStyle = halo;
      ctx.stroke();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = core;
      ctx.stroke();
    }
    ctx.restore();
    return false;
  };
};
