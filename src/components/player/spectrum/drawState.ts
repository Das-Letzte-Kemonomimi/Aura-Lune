/** What every visualizer drawer receives for one frame. */
import type { ScopeTrace } from '../../../state/visualizerFeed';
import type { GradientCache } from '../../../utils/canvasDraw';
import type { VisualizerRuntime } from './runtime';

export interface SpectrumDrawState {
  ctx: CanvasRenderingContext2D;
  /** Size in CSS pixels. */
  width: number;
  height: number;
  /** Device pixels per CSS pixel, for offscreen layers at full resolution. */
  dpr: number;
  /** Seconds since the previous frame. */
  dt: number;
  /** Smoothed mono bands 0..1 (mean power of L and R; `count` of them) and their peak caps. */
  bands: readonly number[];
  peaks: readonly number[];
  count: number;
  /** Smoothed per-channel bands (`stereoCount` valid). */
  left: readonly number[];
  right: readonly number[];
  stereoCount: number;
  /** Sample peak of the left and the right channel; 1 = 0 dBFS. */
  peakLevels: ArrayLike<number>;
  /** Momentary (400 ms) and short-term (3 s) loudness in LUFS; `-Infinity` in silence. */
  loudness: ArrayLike<number>;
  /** The waveform being heard. */
  scope: ScopeTrace;
  isPlaying: boolean;
  /** Seconds of playing time (frozen while paused). */
  time: number;
  gradients: GradientCache;
  rt: VisualizerRuntime;
  /**
   * Room (CSS px) the canvas has above and on each side of the frame, for spill drawers that paint
   * outside it. 0 or absent when nothing may leave the frame.
   */
  spillTop?: number;
  spillX?: number;
}

/**
 * Draws one frame in CSS pixels. Every drawer balances `save`/`restore` and leaves
 * `globalCompositeOperation` / `globalAlpha` as it found them. Returning `true` keeps the loop
 * running while paused (e.g. particles still falling).
 */
export type Drawer = (s: SpectrumDrawState) => boolean | void;
