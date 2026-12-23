/**
 * The position between two position events. The backend sends about 20 a second, unevenly spaced, while
 * the DJ wave moves at the screen's refresh rate. The clock learns how fast the track runs from the events
 * (so a changed tempo needs no extra input) and glides along that line. Times are `performance.now()` ms.
 */

/** Events the speed is measured over (ms): long enough to even out their jitter. */
const WINDOW_MS = 800;
/** Events must span this much (ms) before their slope says anything about the speed. */
const MIN_SPAN_MS = 150;
/** An event this far (ms) from the expected position is a seek, not jitter. */
const JUMP_MS = 250;
/** How long (ms) the clock runs on without events, before it waits for the engine. */
const MAX_AHEAD_MS = 300;
/** Time constant (ms) with which a small error is eased out. */
const EASE_MS = 120;

interface Sample {
  at: number;
  position: number;
}

export class WaveformClock {
  private samples: Sample[] = [];
  private speed = 1;
  private shown = 0;
  private shownAt = 0;

  /** Stops at `position`, for a pause or a drag. The learned speed is kept. */
  reset(position: number): void {
    this.samples = [];
    this.shown = position;
  }

  /** Takes in a position event. */
  sync(position: number, now: number): void {
    const jumped = this.samples.length === 0 || Math.abs(position - this.expected(now)) > JUMP_MS;
    if (jumped) {
      this.samples = [];
      this.shown = position;
      this.shownAt = now;
    }
    this.samples.push({ at: now, position });
    while (now - this.samples[0].at > WINDOW_MS) this.samples.shift();

    const first = this.samples[0];
    if (now - first.at >= MIN_SPAN_MS) this.speed = Math.max(0, this.slope());
  }

  /** The position to show in the frame at `now`; frames come in order. */
  positionAt(now: number): number {
    const elapsed = now - this.shownAt;
    if (this.samples.length === 0 || elapsed <= 0) return this.shown;
    this.shownAt = now;
    const last = this.samples[this.samples.length - 1];
    const target = this.expected(Math.min(now, last.at + MAX_AHEAD_MS));
    const moved = this.shown + this.speed * elapsed;
    const next = target + (moved - target) * Math.exp(-elapsed / EASE_MS);
    // Easing may slow the wave down, but never pull it back.
    this.shown = Math.max(this.shown, next);
    return this.shown;
  }

  /** The position at `now` on the line through the events. */
  private expected(now: number): number {
    const mean = this.mean();
    return mean.position + this.speed * (now - mean.at);
  }

  private mean(): Sample {
    const n = this.samples.length;
    const sum = this.samples.reduce((s, p) => ({ at: s.at + p.at, position: s.position + p.position }), { at: 0, position: 0 });
    return { at: sum.at / n, position: sum.position / n };
  }

  /** Slope of the least-squares line through the events. */
  private slope(): number {
    const mean = this.mean();
    let covariance = 0;
    let variance = 0;
    for (const { at, position } of this.samples) {
      covariance += (at - mean.at) * (position - mean.position);
      variance += (at - mean.at) ** 2;
    }
    return variance > 0 ? covariance / variance : this.speed;
  }
}
