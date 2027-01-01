/**
 * Acid Plasma: a demoscene plasma (a sum of sines through a cycling palette) on a coarse grid,
 * upscaled with smoothing. The flow speeds up with the music, loud bands push warm colour up from
 * the bottom of their column, and beats kick the palette round.
 */
import { OnsetDetector } from '../../../../utils/onsetDetector';
import { resampleBands } from '../../../../utils/spectrumResample';
import { createLayer } from '../../canvasArt';
import { NEON, buildRgbLut } from '../palette';
import type { CreateDrawer } from '../visualizer';
import { clamp, mean } from './shared';

const PALETTE_SIZE = 256;
/** Grid cell size in CSS px. */
const CELL_PX = 8;
/** Flow speed (radians per second) at silence and the extra at full energy. */
const FLOW_BASE = 0.6;
const FLOW_ENERGY = 2.4;
/** Palette cycling (entries per second) at silence, the extra at full energy, and the kick per beat. */
const CYCLE_BASE = 24;
const CYCLE_ENERGY = 140;
const CYCLE_BEAT = 48;
/** How strongly a band's level adds to its column. */
const BAND_PUSH = 2.6;
const FLASH_DECAY_SEC = 0.3;

/** The plasma field at grid cell (`u`, `v`) in 0..1, before the band push; roughly −4..4. */
function plasmaField(u: number, v: number, phase: number): number {
  const dx = (u - 0.5) * 16;
  const dy = (v - 0.5) * 4;
  return (
    Math.sin(u * 10 + phase) +
    Math.sin(v * 6 - phase * 1.3) +
    Math.sin(u * 8 + v * 4 + phase * 0.7) +
    Math.sin(Math.sqrt(dx * dx + dy * dy) - phase * 2)
  );
}

export const createPlasma: CreateDrawer = ({ ctx, width, height }) => {
  const gridW = clamp(Math.round(width / CELL_PX), 16, 160);
  const gridH = clamp(Math.round(height / CELL_PX), 6, 32);
  const grid = createLayer(gridW, gridH);
  const image = grid.createImageData(gridW, gridH);
  // A closed loop, so the cycling palette never jumps
  const lut = buildRgbLut(['#1a0638', NEON.purple, NEON.pink, NEON.amber, NEON.cyan, '#1a0638'], PALETTE_SIZE);
  const push = new Float32Array(gridW);
  const onset = new OnsetDetector();
  let phase = 0;
  let shift = 0;
  let flash = 0;

  return ({ bands, isPlaying, dt }) => {
    const energy = mean(bands);
    if (isPlaying) {
      phase += dt * (FLOW_BASE + FLOW_ENERGY * energy);
      const beat = onset.update(bands, bands.length, dt);
      if (beat > 0) flash = 1;
      shift = (shift + dt * (CYCLE_BASE + CYCLE_ENERGY * energy) + beat * CYCLE_BEAT) % PALETTE_SIZE;
    }
    flash = Math.max(0, flash - dt / FLASH_DECAY_SEC);

    resampleBands(bands, bands.length, gridW, push);
    const bright = Math.min(1, 0.4 + 0.6 * Math.min(1, energy * 1.6) + 0.35 * flash);
    const { data } = image;
    for (let y = 0; y < gridH; y++) {
      const v = y / (gridH - 1);
      for (let x = 0; x < gridW; x++) {
        const value = plasmaField(x / (gridW - 1), v, phase) + BAND_PUSH * push[x] * v;
        const entry = Math.floor(value * 32 + shift) % PALETTE_SIZE;
        const from = ((entry + PALETTE_SIZE) % PALETTE_SIZE) * 3;
        const to = (y * gridW + x) * 4;
        data[to] = lut[from] * bright;
        data[to + 1] = lut[from + 1] * bright;
        data[to + 2] = lut[from + 2] * bright;
        data[to + 3] = 255;
      }
    }
    grid.putImageData(image, 0, 0);
    ctx.drawImage(grid.canvas, 0, 0, width, height);
    return flash > 0;
  };
};
