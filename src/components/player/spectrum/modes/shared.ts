/** Helpers shared by the scene-like visualizer modes: averages, beat state and pre-drawn glows. */
import type { SpectrumDrawState } from '../drawState';

export type { Drawer } from '../drawState';
export { columnsFor, stepColumns } from './columns';
export { NEON, buildColorLut } from '../palette';
export { mulberry32 } from '../../../../utils/seededRandom';
export { resampleBands as resample } from '../../../../utils/spectrumResample';

export const TAU = Math.PI * 2;
export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function mean(values: ArrayLike<number>, from: number, to: number): number {
  const end = Math.min(to, values.length);
  if (end <= from) return 0;
  let sum = 0;
  for (let i = from; i < end; i++) sum += values[i];
  return sum / (end - from);
}

export interface Beat { pulse: number; hit: number; since: number }

/** Beat state for a mode: `hit` is the onset strength of this frame, `pulse` fades over `decay` seconds. */
export function beat({ rt, bands, count, dt, isPlaying }: SpectrumDrawState, decay: number): Beat {
  const b = rt.cached<Beat>('beat', () => ({ pulse: 0, hit: 0, since: 9 }));
  b.hit = isPlaying ? rt.onset.update(bands, count, dt) : 0;
  b.since = b.hit > 0 ? 0 : b.since + (isPlaying ? dt : 0);
  b.pulse = b.hit > 0 ? Math.max(b.pulse, 0.5 + b.hit / 2) : Math.max(0, b.pulse - dt / decay);
  return b;
}

/** A soft round glow, drawn once and then stamped wherever light is needed (no per-frame shadowBlur). */
export function glow({ rt }: SpectrumDrawState, key: string, rgb: string): HTMLCanvasElement | null {
  return rt.layer(`glow:${key}`, 64, 64, (g) => {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${rgb}, 0.9)`);
    grad.addColorStop(0.35, `rgba(${rgb}, 0.32)`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  });
}

export const stamp = (ctx: CanvasRenderingContext2D, img: HTMLCanvasElement | null, x: number, y: number, r: number) => {
  if (img && r > 0) ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
};
