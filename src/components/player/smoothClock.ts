/**
 * The playback position between two backend events. They come every 50 ms, too coarse for text that
 * fills smoothly, so the position is carried on at the pace of the last ones. That pace is
 * measured, not assumed, and so follows tempo and varispeed.
 */
export class SmoothClock {
  private events: { positionMs: number; at: number }[] = [];
  private shownMs = -Infinity;

  /** Whether a position has arrived yet. */
  get started(): boolean {
    return this.events.length > 0;
  }

  update(positionMs: number, now: number): void {
    const last = this.events.at(-1);
    if (last) {
      const jumped = Math.abs(positionMs - this.predict(now)) > JUMP_MS;
      if (jumped || now - last.at > STALL_MS) {
        this.events = [];
        this.shownMs = -Infinity;
      }
    }
    this.events.push({ positionMs, at: now });
    if (this.events.length > MEASURED_EVENTS) this.events.shift();
  }

  /** Never runs backwards, except after a seek. */
  positionAt(now: number): number {
    this.shownMs = Math.max(this.shownMs, this.predict(now));
    return this.shownMs;
  }

  /** No events for a while: playback is paused. */
  isStalled(now: number): boolean {
    const last = this.events.at(-1);
    return !last || now - last.at > STALL_MS;
  }

  private predict(now: number): number {
    const first = this.events.at(0);
    const last = this.events.at(-1);
    if (!first || !last) return 0;
    const measuredMs = last.at - first.at;
    const pace = measuredMs > 0 ? Math.min(MAX_PACE, Math.max(0, (last.positionMs - first.positionMs) / measuredMs)) : 1;
    // A frame's timestamp can be slightly older than the event before it.
    const ahead = Math.min(MAX_AHEAD_MS, Math.max(0, now - last.at));
    return last.positionMs + ahead * pace;
  }
}

/** Events the pace is measured over: about half a second. */
const MEASURED_EVENTS = 10;
/** A position this far from the expected one is a seek. */
const JUMP_MS = 250;
const STALL_MS = 250;
/** How far to run ahead of a late event. */
const MAX_AHEAD_MS = 120;
/** The fastest tempo the engine plays. */
const MAX_PACE = 4;
