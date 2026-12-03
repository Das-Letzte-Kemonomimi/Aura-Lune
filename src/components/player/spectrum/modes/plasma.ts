/**
 * Acid Plasma: a demoscene plasma (a sum of sines through a cycling palette) on a coarse grid,
 * upscaled with smoothing. The flow speeds up with the music, loud bands push warm colour up from
 * the bottom of their column, and beats kick the palette round.
 */
import { resampleBands } from '../../../../utils/spectrumResample';
import type { Drawer } from '../drawState';
import { NEON, buildRgbLut } from '../palette';

const PALETTE_SIZE = 256;
/** A closed loop so the cycling palette never jumps. */
const PLASMA_STOPS = ['#1a0638', NEON.purple, NEON.pink, NEON.amber, NEON.cyan, '#1a0638'] as const;
/** Grid cell size in CSS px and the grid limits. */
const CELL_PX = 8;
const MIN_COLS = 16;
const MAX_COLS = 160;
const MIN_ROWS = 6;
const MAX_ROWS = 32;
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

interface PlasmaState {
  phase: number;
  shift: number;
  flash: number;
}

const mean = (values: ArrayLike<number>, count: number): number => {
  const end = Math.min(count, values.length);
  if (end <= 0) return 0;
  let sum = 0;
  for (let i = 0; i < end; i++) sum += values[i];
  return sum / end;
};

/** The plasma field at grid cell (`u`, `v`) in 0..1, before the band push; roughly −4..4. */
export function plasmaField(u: number, v: number, phase: number): number {
  const dx = (u - 0.5) * 16;
  const dy = (v - 0.5) * 4;
  return (
    Math.sin(u * 10 + phase) +
    Math.sin(v * 6 - phase * 1.3) +
    Math.sin(u * 8 + v * 4 + phase * 0.7) +
    Math.sin(Math.sqrt(dx * dx + dy * dy) - phase * 2)
  );
}

export const drawPlasma: Drawer = ({ ctx, width, height, dt, bands, count, isPlaying, rt }) => {
  const gw = Math.max(MIN_COLS, Math.min(MAX_COLS, Math.round(width / CELL_PX)));
  const gh = Math.max(MIN_ROWS, Math.min(MAX_ROWS, Math.round(height / CELL_PX)));
  const layer = rt.layer('plasma:grid', gw, gh);
  const g = layer?.getContext('2d');
  if (!layer || !g) return;
  const image = rt.cached(`plasma:image:${gw}x${gh}`, () => g.createImageData(gw, gh));
  const lut = rt.cached('plasma:lut', () => buildRgbLut(PLASMA_STOPS, PALETTE_SIZE));
  const state = rt.cached<PlasmaState>('plasma:state', () => ({ phase: 0, shift: 0, flash: 0 }));
  const energy = mean(bands, count);

  if (isPlaying) {
    state.phase += dt * (FLOW_BASE + FLOW_ENERGY * energy);
    const beat = rt.onset.update(bands, count, dt);
    if (beat > 0) state.flash = 1;
    state.shift = (state.shift + dt * (CYCLE_BASE + CYCLE_ENERGY * energy) + beat * CYCLE_BEAT) % PALETTE_SIZE;
  }
  state.flash = Math.max(0, state.flash - dt / FLASH_DECAY_SEC);

  const cols = rt.scratch('plasma:cols', gw);
  resampleBands(bands, count, gw, cols);
  const bright = Math.min(1, 0.4 + 0.6 * Math.min(1, energy * 1.6) + 0.35 * state.flash);
  const data = image.data;
  for (let y = 0; y < gh; y++) {
    const v = y / (gh - 1);
    for (let x = 0; x < gw; x++) {
      const u = x / (gw - 1);
      const value = plasmaField(u, v, state.phase) + BAND_PUSH * cols[x] * v;
      const idx = (((Math.floor(value * 32 + state.shift) % PALETTE_SIZE) + PALETTE_SIZE) % PALETTE_SIZE) * 3;
      const o = (y * gw + x) * 4;
      data[o] = lut[idx] * bright;
      data[o + 1] = lut[idx + 1] * bright;
      data[o + 2] = lut[idx + 2] * bright;
      data[o + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  ctx.drawImage(layer, 0, 0, width, height);

  return state.flash > 0;
};
