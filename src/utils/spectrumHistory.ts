/** Ring buffer of recent spectrum frames for the time-history visualizers (ridgeline, glow echo). */
import type { BandBuffer } from './spectrumResample';

export class BandHistory {
  readonly capacity: number;
  readonly bands: number;
  private readonly data: Float32Array;
  private readonly counts: Uint16Array;
  /** Index of the next row to write. */
  private head = 0;
  private size = 0;

  constructor(capacity: number, bands: number) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.bands = Math.max(1, Math.floor(bands));
    this.data = new Float32Array(this.capacity * this.bands);
    this.counts = new Uint16Array(this.capacity);
  }

  /** Number of stored rows (up to `capacity`). */
  get length(): number {
    return this.size;
  }

  /** Stores `count` values of `src` as the newest row (extra values are dropped, missing ones are 0). */
  push(src: ArrayLike<number>, count: number): void {
    const n = Math.max(0, Math.min(count, this.bands, src.length));
    const base = this.head * this.bands;
    for (let i = 0; i < this.bands; i++) this.data[base + i] = i < n ? src[i] : 0;
    this.counts[this.head] = n;
    this.head = (this.head + 1) % this.capacity;
    if (this.size < this.capacity) this.size += 1;
  }

  /**
   * Copies the row `age` frames old (0 = newest) into `out` and returns its band count;
   * an age outside the stored rows returns 0 and leaves `out` untouched.
   */
  row(age: number, out: BandBuffer): number {
    if (age < 0 || age >= this.size) return 0;
    const index = (this.head - 1 - age + this.capacity * 2) % this.capacity;
    const base = index * this.bands;
    const n = this.counts[index];
    for (let i = 0; i < n; i++) out[i] = this.data[base + i];
    return n;
  }

  clear(): void {
    this.head = 0;
    this.size = 0;
  }
}
