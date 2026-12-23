import { roundRectPath } from '../../utils/canvasDraw';
import { formatTime } from '../../utils/timeFormat';

// What a waveform frame draws besides the wave itself, which comes from waveformLayers.

interface LoadingBaseline {
  width: number;
  height: number;
  alpha: number;
  unplayed: string;
  played: CanvasGradient;
  currentX: number;
}

/** The line that blinks while the track is being analysed. */
export function drawLoadingBaseline(ctx: CanvasRenderingContext2D, { width, height, alpha, unplayed, played, currentX }: LoadingBaseline) {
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

/** Background grid of the scrolling wave, one batched stroke. */
export function drawBeatGrid(ctx: CanvasRenderingContext2D, width: number, height: number) {
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let gx = 0; gx < width; gx += 40) {
    const lineX = Math.floor(gx) + 0.5;
    ctx.moveTo(lineX, 0);
    ctx.lineTo(lineX, height);
  }
  ctx.stroke();
}

interface ScrollNeedle {
  x: number;
  height: number;
  isPlaying: boolean;
  /** Time shown next to the needle, or null for none. */
  timeMs: number | null;
}

/** The fixed needle of the scrolling wave, with a crisp halo and markers at both ends. */
export function drawScrollNeedle(ctx: CanvasRenderingContext2D, { x, height, isPlaying, timeMs }: ScrollNeedle) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, height);
  ctx.strokeStyle = isPlaying ? 'rgba(6, 182, 212, 0.28)' : 'rgba(244, 63, 94, 0.28)';
  ctx.lineWidth = isPlaying ? 7 : 5;
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, height);
  ctx.strokeStyle = isPlaying ? '#06b6d4' : '#f43f5e';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  // Show the current time on the DJ needle
  if (timeMs !== null) {
    ctx.fillStyle = 'rgba(15, 20, 32, 0.88)';
    ctx.beginPath();
    roundRectPath(ctx, x + 5, 4, 38, 15, 3);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.font = '600 10px monospace';
    ctx.fillText(formatTime(timeMs), x + 8, 14.5);
  }

  // Playhead marker at the top and bottom
  ctx.fillStyle = isPlaying ? '#06b6d4' : '#f43f5e';
  ctx.beginPath();
  ctx.moveTo(x - 6, 0);
  ctx.lineTo(x + 6, 0);
  ctx.lineTo(x, 8);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(x - 6, height);
  ctx.lineTo(x + 6, height);
  ctx.lineTo(x, height - 8);
  ctx.closePath();
  ctx.fill();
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

export interface LoopZoneGradient {
  key: string;
  fill: CanvasGradient;
}

interface LoopZone {
  width: number;
  height: number;
  durationMs: number;
  pointA: number | null;
  pointB: number | null;
  /** The fill of the previous frame, used again while the zone stays in place. */
  gradient: LoopZoneGradient | null;
}

/** The A-B loop zone with its markers. Returns the fill to keep for the next frame. */
export function drawLoopZone(ctx: CanvasRenderingContext2D, { width, height, durationMs, pointA, pointB, gradient }: LoopZone): LoopZoneGradient | null {
  if (!(durationMs > 0) || (pointA === null && pointB === null)) return gradient;
  let zone = gradient;
  ctx.save();
  const xA = pointA !== null ? Math.max(0, Math.min(width, (pointA / durationMs) * width)) : null;
  const xB = pointB !== null ? Math.max(0, Math.min(width, (pointB / durationMs) * width)) : null;

  // Loop highlight area between A and B
  if (xA !== null && xB !== null && xB > xA) {
    const loopKey = `${xA}:${xB}`;
    if (zone?.key !== loopKey) {
      const fill = ctx.createLinearGradient(xA, 0, xB, 0);
      fill.addColorStop(0, 'rgba(6, 182, 212, 0.22)');
      fill.addColorStop(1, 'rgba(244, 63, 94, 0.22)');
      zone = { key: loopKey, fill };
    }
    ctx.fillStyle = zone.fill;
    ctx.fillRect(xA, 0, xB - xA, height);

    // Loop edges (subtle light accents)
    ctx.fillStyle = 'rgba(6, 182, 212, 0.35)';
    ctx.fillRect(xA, 0, Math.min(3, xB - xA), height);
    ctx.fillStyle = 'rgba(244, 63, 94, 0.35)';
    ctx.fillRect(Math.max(xA, xB - 3), 0, Math.min(3, xB - xA), height);
  }

  // Vertical point A marker (cyan)
  if (xA !== null) {
    ctx.strokeStyle = '#06b6d4';
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(xA, 0);
    ctx.lineTo(xA, height);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#06b6d4';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('[A', Math.min(width - 18, Math.max(2, xA + 3)), 11);
  }

  // Vertical point B marker (pink)
  if (xB !== null) {
    ctx.strokeStyle = '#f43f5e';
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 2]);
    ctx.beginPath();
    ctx.moveTo(xB, 0);
    ctx.lineTo(xB, height);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.fillStyle = '#f43f5e';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('B]', Math.max(2, xB - 15), 11);
  }
  ctx.restore();
  return zone;
}
