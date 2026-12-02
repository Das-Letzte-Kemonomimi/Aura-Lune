/** Fixed-size spark pool for the scene visualizers: struct-of-arrays, no allocation after construction. */

export const PARTICLE_CAPACITY = 256;

export class ParticlePool {
  readonly capacity: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  /** Seconds left; `<= 0` means the slot is free. */
  readonly life: Float32Array;
  /** Lifetime at spawn, for the fade. */
  readonly maxLife: Float32Array;
  readonly color: Uint8Array;
  /** Ring cursor: a new spark takes the slot of the oldest one spawned, alive or not. */
  private cursor = 0;

  constructor(capacity = PARTICLE_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.x = new Float32Array(this.capacity);
    this.y = new Float32Array(this.capacity);
    this.vx = new Float32Array(this.capacity);
    this.vy = new Float32Array(this.capacity);
    this.life = new Float32Array(this.capacity);
    this.maxLife = new Float32Array(this.capacity);
    this.color = new Uint8Array(this.capacity);
  }

  spawn(x: number, y: number, vx: number, vy: number, life: number, color: number): void {
    const i = this.cursor;
    this.cursor = (i + 1) % this.capacity;
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.color[i] = color;
  }

  /**
   * Advances every live spark by `dt` (gravity in px/s², horizontal drag factor per second) and kills
   * the ones that fell below `floorY`. Returns how many are still alive.
   */
  step(dt: number, gravity: number, dragPerSec: number, floorY: number): number {
    const drag = Math.exp(-dragPerSec * dt);
    let alive = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      this.vy[i] += gravity * dt;
      this.vx[i] *= drag;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      if (this.y[i] > floorY) this.life[i] = 0;
      if (this.life[i] > 0) alive++;
    }
    return alive;
  }

  get alive(): number {
    let n = 0;
    for (let i = 0; i < this.capacity; i++) if (this.life[i] > 0) n++;
    return n;
  }

  clear(): void {
    this.life.fill(0);
    this.cursor = 0;
  }
}
