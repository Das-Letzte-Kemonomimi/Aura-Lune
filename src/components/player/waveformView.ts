/**
 * Where moments of the track lie on the waveform. Drawing, hovering, seeking, the A-B loop and the
 * markers all use the same view, so they agree in every style. Moments are fractions of the track
 * (`0..1`), positions are CSS px.
 */
export interface WaveView {
  /** x of the start of the track (negative once it has scrolled out on the left). */
  originX: number;
  /** Width of the whole track. */
  trackWidth: number;
}

/** The needle of the scrolling wave stays in the middle. */
const NEEDLE_RATIO = 0.5;

export function needleX(width: number): number {
  return Math.floor(width * NEEDLE_RATIO);
}

/** The whole track fills the width. */
export function wholeTrackView(width: number): WaveView {
  return { originX: 0, trackWidth: width };
}

/** Width of a track of which `windowMs` fills `width`. */
export function zoomedTrackWidth(width: number, durationMs: number, windowMs: number): number {
  return (width * durationMs) / windowMs;
}

/** The track, `trackWidth` px long, moves under the needle, which points at `fraction`. */
export function scrollingView(width: number, trackWidth: number, fraction: number): WaveView {
  return { originX: needleX(width) - fraction * trackWidth, trackWidth };
}

export function xAtFraction(view: WaveView, fraction: number): number {
  return view.originX + fraction * view.trackWidth;
}

/** The moment at `x`, kept inside the track. */
export function fractionAtX(view: WaveView, x: number): number {
  if (view.trackWidth <= 0) return 0;
  return clampFraction((x - view.originX) / view.trackWidth);
}

export function clampFraction(fraction: number): number {
  return Math.min(1, Math.max(0, fraction));
}
