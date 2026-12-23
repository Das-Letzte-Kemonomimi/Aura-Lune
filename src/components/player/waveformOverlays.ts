import type { BeatPoint } from '../../types/analysis';
import { roundRectPath } from '../../utils/canvasDraw';
import { formatTime } from '../../utils/timeFormat';
import { xAtFraction, type WaveView } from './waveformView';

// What a waveform frame draws besides the wave itself, which comes from waveformLayers.

interface Baseline {
  width: number;
  height: number;
  alpha: number;
  unplayed: string;
  played: CanvasGradient;
  currentX: number;
}

/** The line shown without a waveform; it blinks while the track is being analysed. */
export function drawBaseline(ctx: CanvasRenderingContext2D, { width, height, alpha, unplayed, played, currentX }: Baseline) {
  const midY = height / 2;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = unplayed;
  ctx.beginPath();
  roundRectPath(ctx, 0, midY - 2, width, 4, 2);
  ctx.fill();
  if (currentX > 0) {
    ctx.fillStyle = played;
    ctx.beginPath();
    roundRectPath(ctx, 0, midY - 2, Math.min(width, currentX), 4, 2);
    ctx.fill();
  }
  ctx.restore();
}

interface TimeLines {
  view: WaveView;
  width: number;
  height: number;
  durationMs: number;
}

/** Beats closer together than this (px) are left out, so that only the bars remain. */
const MIN_BEAT_GAP = 8;

/** The analysed beats in view; the first beat of a bar stands out. */
export function drawBeatLines(ctx: CanvasRenderingContext2D, { view, width, height, durationMs, beats }: TimeLines & { beats: readonly BeatPoint[] }) {
  if (!(durationMs > 0)) return;
  const pxPerMs = view.trackWidth / durationMs;
  const end = -view.originX / pxPerMs + width / pxPerMs;
  for (let i = firstBeatFrom(beats, -view.originX / pxPerMs); i < beats.length && beats[i].time_ms <= end; i++) {
    const beat = beats[i];
    const gap = (beat.time_ms - (beats[i - 1]?.time_ms ?? -Infinity)) * pxPerMs;
    if (!beat.is_downbeat && gap < MIN_BEAT_GAP) continue;
    ctx.fillStyle = beat.is_downbeat ? 'rgba(255, 255, 255, 0.55)' : 'rgba(255, 255, 255, 0.2)';
    ctx.fillRect(Math.round(view.originX + beat.time_ms * pxPerMs), 0, 1, height);
  }
}

/** Index of the first beat at or after `timeMs` (a long track has thousands). */
function firstBeatFrom(beats: readonly BeatPoint[], timeMs: number): number {
  let low = 0;
  let high = beats.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (beats[middle].time_ms < timeMs) low = middle + 1;
    else high = middle;
  }
  return low;
}

const TICK_STEPS_MS = [1_000, 2_000, 5_000, 10_000, 30_000, 60_000, 300_000, 600_000];
const MIN_TICK_GAP = 40;
const TICK_HEIGHT = 5;

/** Short marks at both edges at round times, for a track without analysed beats: nothing that looks like a beat. */
export function drawTimeTicks(ctx: CanvasRenderingContext2D, { view, width, height, durationMs }: TimeLines) {
  if (!(durationMs > 0)) return;
  const pxPerMs = view.trackWidth / durationMs;
  const step = TICK_STEPS_MS.find((ms) => ms * pxPerMs >= MIN_TICK_GAP) ?? TICK_STEPS_MS[TICK_STEPS_MS.length - 1];
  const start = Math.max(0, Math.ceil(-view.originX / pxPerMs / step) * step);
  const end = Math.min(durationMs, (width - view.originX) / pxPerMs);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
  for (let time = start; time <= end; time += step) {
    const x = Math.round(view.originX + time * pxPerMs);
    ctx.fillRect(x, 0, 1, TICK_HEIGHT);
    ctx.fillRect(x, height - TICK_HEIGHT, 1, TICK_HEIGHT);
  }
}

/** On the overview: the stretch the DJ wave shows below it. */
export function drawVisibleWindow(ctx: CanvasRenderingContext2D, from: number, to: number, height: number) {
  const left = Math.round(from);
  const width = Math.max(3, Math.round(to) - left);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.fillRect(left, 0, width, height);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
  ctx.lineWidth = 1;
  ctx.strokeRect(left + 0.5, 0.5, width - 1, height - 1);
}

interface Playhead {
  x: number;
  height: number;
  color: string;
  /** Time shown next to it, or null for none. */
  timeMs: number | null;
}

/** Where the track is: the same line in every style. */
export function drawPlayhead(ctx: CanvasRenderingContext2D, { x, height, color, timeMs }: Playhead) {
  ctx.save();
  // A dark edge keeps the line visible on top of bright bars.
  ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
  ctx.fillRect(x - 2.5, 0, 5, height);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x - 1, 0, 2, height);

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - 5, 0);
  ctx.lineTo(x + 5, 0);
  ctx.lineTo(x, 6);
  ctx.closePath();
  ctx.moveTo(x - 5, height);
  ctx.lineTo(x + 5, height);
  ctx.lineTo(x, height - 6);
  ctx.closePath();
  ctx.fill();

  if (timeMs !== null) {
    const text = formatTime(timeMs);
    ctx.font = '600 10px monospace';
    const textWidth = ctx.measureText(text).width;
    ctx.fillStyle = 'rgba(15, 20, 32, 0.88)';
    ctx.beginPath();
    roundRectPath(ctx, x + 7, 4, textWidth + 8, 15, 3);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x + 11, 14.5);
  }
  ctx.restore();
}

/** Preview line under the cursor. */
export function drawHoverLine(ctx: CanvasRenderingContext2D, hoverX: number, height: number) {
  ctx.save();
  ctx.setLineDash([4, 3]);

  // Crisp translucent cyan halo stroke (avoids WebKitGTK shadowBlur tile artifacts)
  ctx.beginPath();
  ctx.moveTo(hoverX, 0);
  ctx.lineTo(hoverX, height);
  ctx.strokeStyle = 'rgba(6, 182, 212, 0.28)';
  ctx.lineWidth = 3.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(hoverX, 0);
  ctx.lineTo(hoverX, height);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();
}

interface LoopZone {
  view: WaveView;
  width: number;
  height: number;
  durationMs: number;
  pointA: number | null;
  pointB: number | null;
  color: string;
}

/** The A-B loop: a tinted zone with an edge at each point that is set and in view. */
export function drawLoopZone(ctx: CanvasRenderingContext2D, { view, width, height, durationMs, pointA, pointB, color }: LoopZone) {
  if (!(durationMs > 0) || (pointA === null && pointB === null)) return;
  const xOf = (point: number | null) => (point === null ? null : xAtFraction(view, point / durationMs));
  const xA = xOf(pointA);
  const xB = xOf(pointB);
  ctx.save();
  ctx.fillStyle = color;
  if (xA !== null && xB !== null && xB > xA) {
    const left = Math.max(0, xA);
    const right = Math.min(width, xB);
    ctx.globalAlpha = 0.15;
    if (right > left) ctx.fillRect(left, 0, right - left, height);
  }
  ctx.globalAlpha = 1;
  for (const x of [xA, xB]) {
    if (x !== null && x >= 0 && x <= width) ctx.fillRect(Math.min(width - 2, Math.max(0, x - 1)), 0, 2, height);
  }
  ctx.restore();
}

interface Marks {
  view: WaveView;
  width: number;
  height: number;
  durationMs: number;
  positionsMs: readonly number[];
  color: string;
}

/** A thin line through the wave at every bookmark in view. */
export function drawMarks(ctx: CanvasRenderingContext2D, { view, width, height, durationMs, positionsMs, color }: Marks) {
  if (!(durationMs > 0) || positionsMs.length === 0) return;
  ctx.fillStyle = color;
  for (const position of positionsMs) {
    const x = xAtFraction(view, position / durationMs);
    if (x >= 0 && x <= width) ctx.fillRect(Math.min(width - 1, Math.max(0, x - 0.5)), 0, 1, height);
  }
}
