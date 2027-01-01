/**
 * VU meters for a squarish or tall space (the stage): two wide dials on top of each other, as on a receiver. The
 * pivot sits below the faceplate, so the scale spans the dial. Same split as `vuFace.ts`: a cached face, then the
 * needle, LED and readout of every frame.
 */
import { roundRectPath } from '../../utils/canvasDraw';
import { TAU, withColors } from './canvasArt';
import { calcDb, markLabel, VU_MARKS, VU_PEAK_LED_THRESHOLD, VU_RED_FROM, type VuChannelState, type VuColors } from './vuMeterMath';

const GAP = 8;
const HALF_SWEEP = 0.78; // radians to each side of straight up
/** Whether a canvas of this size has room for two dials on top of each other. */
export const isStacked = (w: number, h: number): boolean => h > w * 0.7;

/** Draws the left (`0`) and right (`1`) dial, each from its own top left corner and clipped to its faceplate. */
function eachDial(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  draw: (dial: { dialH: number; r: number; cx: number; cy: number; font: number }, channel: 0 | 1) => void,
) {
  const dialH = Math.max(1, (h - GAP) / 2);
  // The arc's ends reach towards the sides, its top stays below the label
  const r = Math.max(1, Math.min((w * 0.4) / Math.sin(HALF_SWEEP), dialH * 1.12));
  const dial = { dialH, r, cx: w / 2, cy: dialH * 0.3 + r, font: Math.max(7, Math.min(w / 28, dialH / 11)) };
  for (const channel of [0, 1] as const) {
    ctx.save();
    ctx.translate(0, channel * (dialH + GAP));
    platePath(ctx, w, dialH);
    ctx.clip();
    draw(dial, channel);
    ctx.restore();
  }
}

function platePath(ctx: CanvasRenderingContext2D, w: number, dialH: number) {
  ctx.beginPath();
  roundRectPath(ctx, 1, 1, Math.max(0, w - 2), Math.max(0, dialH - 2), Math.min(8, dialH / 4));
}

const angleAt = (level: number) => -Math.PI / 2 + (level * 2 - 1) * HALF_SWEEP;

export function drawStackedFace(ctx: CanvasRenderingContext2D, w: number, h: number, colors: VuColors): void {
  eachDial(ctx, w, h, ({ dialH, r, cx, cy, font }, channel) => {
    ctx.fillStyle = withColors(ctx.createLinearGradient(0, 0, 0, dialH), [colors.faceBg, colors.faceGrad]);
    ctx.fillRect(0, 0, w, dialH);
    ctx.fillStyle = withColors(ctx.createLinearGradient(0, 0, 0, 14), ['rgba(0, 0, 0, 0.22)', 'rgba(0, 0, 0, 0)']);
    ctx.fillRect(0, 0, w, 14);

    const arc = (from: number, to: number, radius: number, color: string, width: number) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, angleAt(from), angleAt(to));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    arc(0, VU_RED_FROM, r, colors.textDark, 1.8);
    arc(VU_RED_FROM, 1, r - 2, colors.redZone, 5);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${font}px system-ui, sans-serif`;
    for (const m of VU_MARKS) {
      const a = angleAt(m.at);
      const color = m.at >= VU_RED_FROM ? colors.redZone : colors.textDark;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 3), cy + Math.sin(a) * (r - 3));
      ctx.lineTo(cx + Math.cos(a) * (r + 5), cy + Math.sin(a) * (r + 5));
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(markLabel(m.db), cx + Math.cos(a) * (r + 6 + font * 0.7), cy + Math.sin(a) * (r + 6 + font * 0.7));
    }
    ctx.fillStyle = colors.textDark;
    ctx.font = `800 ${font * 1.5}px system-ui, sans-serif`;
    ctx.fillText('VU', cx, cy - r + dialH * 0.3);
    ctx.textAlign = 'left';
    ctx.font = `800 ${font}px system-ui, sans-serif`;
    ctx.fillText(channel ? 'R' : 'L', font * 0.9, dialH - font * 1.3);
    ctx.strokeStyle = colors.bezel;
    ctx.lineWidth = 3;
    platePath(ctx, w, dialH);
    ctx.stroke();
  });
}

export function drawStackedNeedles(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  channels: readonly [VuChannelState, VuChannelState],
  colors: VuColors,
): void {
  eachDial(ctx, w, h, ({ dialH, r, cx, cy, font }, channel) => {
    const { level, peak } = channels[channel];
    const hot = peak >= VU_PEAK_LED_THRESHOLD;

    const y = dialH - font * 1.3;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${font}px ui-monospace, monospace`;
    ctx.fillStyle = hot ? colors.redZone : colors.textDark;
    ctx.fillText(calcDb(level), w - font * 2.2, y);
    ctx.beginPath();
    ctx.arc(w - font * 1.25, y, font * 0.38, 0, TAU);
    ctx.fillStyle = hot ? '#ef4444' : 'rgba(239, 68, 68, 0.25)';
    ctx.fill();

    // Needle with a soft offset shadow (a second line, not shadowBlur); its pivot is out of sight below the dial
    const a = angleAt(level);
    const line = (dx: number, color: string, width: number) => {
      ctx.beginPath();
      ctx.moveTo(cx + dx, cy);
      ctx.lineTo(cx + dx + Math.cos(a) * (r + 2), cy + Math.sin(a) * (r + 2));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    line(3, 'rgba(0, 0, 0, 0.14)', 2.4);
    line(0, colors.needle, 1.8);
    ctx.beginPath();
    ctx.ellipse(cx, dialH, w * 0.09, dialH * 0.1, 0, 0, TAU);
    ctx.fillStyle = colors.needleCap;
    ctx.fill();
  });
}
