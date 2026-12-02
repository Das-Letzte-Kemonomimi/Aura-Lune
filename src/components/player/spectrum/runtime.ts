/**
 * Per-visualizer state shared by the drawers across frames: scratch buffers, column ballistics,
 * spectrum history, cached offscreen layers and the randomness/onset sources. One instance per
 * component; `reset()` on resize and on mode change. Nothing here allocates per frame once warm.
 */
import { BAND_COUNT } from '../../../utils/spectrumBands';
import { BandHistory } from '../../../utils/spectrumHistory';
import { OnsetDetector } from '../../../utils/onsetDetector';
import { mulberry32 } from '../../../utils/seededRandom';
import { ParticlePool } from './particlePool';

/** Rows kept for the time-history modes (2.4 s at 20 Hz). */
export const HISTORY_CAPACITY = 48;
/** History rows per second; matches the backend spectrum rate. */
export const HISTORY_HZ = 20;
const HISTORY_STEP = 1 / HISTORY_HZ;
/** After a long stall (hidden tab) the history takes one row instead of catching up. */
const HISTORY_MAX_BACKLOG = 0.25;
const RNG_SEED = 0x5eed_a11e;

/** Bar levels and gravity-peak state for `n` columns. */
export class ColumnState {
  readonly levels: Float32Array;
  readonly peaks: Float32Array;
  readonly velocity: Float32Array;
  readonly hold: Float32Array;
  /** Resampled input of the current frame (scratch). */
  readonly target: Float32Array;
  readonly n: number;
  /** Whether a bar or peak still moved in the last step. */
  moving = false;

  constructor(n: number) {
    this.n = n;
    this.levels = new Float32Array(n);
    this.peaks = new Float32Array(n);
    this.velocity = new Float32Array(n);
    this.hold = new Float32Array(n);
    this.target = new Float32Array(n);
  }
}

interface Layer {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

export class VisualizerRuntime {
  readonly history = new BandHistory(HISTORY_CAPACITY, BAND_COUNT);
  readonly onset = new OnsetDetector();
  readonly particles = new ParticlePool();
  rng: () => number = mulberry32(RNG_SEED);
  private historyAcc = 0;
  private readonly scratchSlots = new Map<string, Float32Array>();
  private readonly columnSlots = new Map<string, ColumnState>();
  private readonly layers = new Map<string, Layer>();
  private readonly memo = new Map<string, unknown>();

  /** A reusable buffer of at least `n` values for `slot` (contents are left from the last use). */
  scratch(slot: string, n: number): Float32Array {
    const hit = this.scratchSlots.get(slot);
    if (hit && hit.length >= n) return hit;
    const buf = new Float32Array(Math.max(1, n));
    this.scratchSlots.set(slot, buf);
    return buf;
  }

  /** Column ballistics for `slot`, recreated (zeroed) only when the column count changes. */
  columns(slot: string, n: number): ColumnState {
    const hit = this.columnSlots.get(slot);
    if (hit && hit.n === n) return hit;
    const state = new ColumnState(n);
    this.columnSlots.set(slot, state);
    return state;
  }

  /** A value built once per `key` (colour tables, layouts) until the next `reset()`. */
  cached<T>(key: string, build: () => T): T {
    if (this.memo.has(key)) return this.memo.get(key) as T;
    const value = build();
    this.memo.set(key, value);
    return value;
  }

  /**
   * An offscreen canvas of `width`×`height` device pixels for `key`, created (and drawn by `build`)
   * only when missing or resized. A plain `<canvas>`, not `OffscreenCanvas`, for WebKitGTK.
   */
  layer(
    key: string,
    width: number,
    height: number,
    build?: (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement) => void,
  ): HTMLCanvasElement | null {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    const hit = this.layers.get(key);
    if (hit && hit.width === w && hit.height === h) return hit.canvas;
    if (typeof document === 'undefined') return null;
    const canvas = hit?.canvas ?? document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    build?.(ctx, canvas);
    this.layers.set(key, { canvas, width: w, height: h });
    return canvas;
  }

  /** Feeds the history at a fixed `HISTORY_HZ` rate; call only while playing. */
  feedHistory(bands: ArrayLike<number>, count: number, dt: number): void {
    this.historyAcc += Math.max(0, dt);
    if (this.historyAcc > HISTORY_MAX_BACKLOG) this.historyAcc = HISTORY_STEP;
    while (this.historyAcc >= HISTORY_STEP) {
      this.history.push(bands, count);
      this.historyAcc -= HISTORY_STEP;
    }
  }

  /** Forgets everything size- or mode-dependent. */
  reset(): void {
    this.history.clear();
    this.historyAcc = 0;
    this.onset.reset();
    this.rng = mulberry32(RNG_SEED);
    this.particles.clear();
    this.columnSlots.clear();
    this.layers.clear();
    this.memo.clear();
  }
}
