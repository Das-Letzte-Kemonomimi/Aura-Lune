/** Building blocks shared by the visualizer modes. Nothing here allocates once a mode is built. */
import { BandHistory } from '../../../../utils/spectrumHistory';
import { OnsetDetector } from '../../../../utils/onsetDetector';
import { BAND_COUNT } from '../../../../utils/spectrumBands';
import { createLayer } from '../../canvasArt';
import type { SpectrumFrame, VisualizerStage } from '../visualizer';

/** Seed of the sparks and stars: the same music draws the same picture. */
export const RNG_SEED = 0x5eed_a11e;

export const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Average of `values[from..to)`. */
export function mean(values: ArrayLike<number>, from = 0, to = values.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += values[i];
  return sum / (to - from);
}

/** Average of the lowest eighth of the bands. */
export const bassOf = (bands: ArrayLike<number>) => mean(bands, 0, bands.length / 8);

/** Scenery that never moves: painted once in CSS px at device resolution. Returns a function that draws it. */
export function createBackdrop(
  { ctx, width, height, dpr }: VisualizerStage,
  paint: (ctx: CanvasRenderingContext2D) => void,
): () => void {
  const layer = createLayer(width * dpr, height * dpr);
  layer.scale(dpr, dpr);
  paint(layer);
  return () => ctx.drawImage(layer.canvas, 0, 0, width, height);
}

/** Beats in the music. */
export class Beat {
  /** Strength 0..1 of a beat that starts with this frame; 0 = none. */
  hit = 0;
  /** Jumps up on a beat and fades out. */
  pulse = 0;
  private readonly onset = new OnsetDetector();
  private readonly decaySec: number;

  constructor(decaySec: number) {
    this.decaySec = decaySec;
  }

  follow({ bands, dt, isPlaying }: SpectrumFrame): void {
    this.hit = isPlaying ? this.onset.update(bands, bands.length, dt) : 0;
    this.pulse = this.hit > 0 ? Math.max(this.pulse, 0.5 + this.hit / 2) : Math.max(0, this.pulse - dt / this.decaySec);
  }
}

/** Trail rows (2.4 s at 20 Hz). */
const TRAIL_ROWS = 48;
const TRAIL_STEP_SEC = 1 / 20;
/** After a long stall (hidden window) the trail takes one row instead of catching up. */
const TRAIL_MAX_BACKLOG_SEC = 0.25;

/** The spectra of the last seconds of playing time, one row every 50 ms. */
export class SpectrumTrail {
  private readonly history = new BandHistory(TRAIL_ROWS, BAND_COUNT);
  private readonly buffer = new Float32Array(BAND_COUNT);
  private waited = 0;

  feed({ bands, dt, isPlaying }: SpectrumFrame): void {
    if (!isPlaying) return;
    this.waited += dt;
    if (this.waited > TRAIL_MAX_BACKLOG_SEC) this.waited = TRAIL_STEP_SEC;
    while (this.waited >= TRAIL_STEP_SEC) {
      this.history.push(bands, bands.length);
      this.waited -= TRAIL_STEP_SEC;
    }
  }

  /** The row `age` steps back (0 = newest), valid until the next call; `null` when there is none yet. */
  row(age: number): Float32Array | null {
    return this.history.row(age, this.buffer) > 0 ? this.buffer : null;
  }
}
