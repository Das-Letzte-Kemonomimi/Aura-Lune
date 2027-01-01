/**
 * VU meter drawing split into a STATIC layer (housing, faceplate, scale, labels: depends only on the
 * theme and size, drawn once to an offscreen canvas) and a DYNAMIC one (PEAK LED, dB readout, needle: every frame).
 */
import { roundRectPath } from '../../utils/canvasDraw';
import { createLayer, TAU, withColors } from './canvasArt';
import { calcDb, markLabel, VU_MARKS, VU_PEAK_LED_THRESHOLD, VU_RED_FROM, type VuChannelState, type VuColors } from './vuMeterMath';
import { drawStackedFace, drawStackedNeedles, isStacked } from './vuStacked';

/** Space around the two meters, between them, and between the housing of a meter and its faceplate (px). */
const PAD = 4;
const GAP = 6;
const MARGIN = 3.5;
const BADGE_W = 34;
const BADGE_H = 10.5;

// Deflection angles: from -125° to -55° (a 70° range, the IEC VU standard)
const START_ANGLE = -Math.PI * 0.694;
const SWEEP = Math.PI * 0.388;
const angleAt = (deflection: number) => START_ANGLE + SWEEP * deflection;

/** Draws the left (`0`) and right (`1`) meter, each from its own top left corner. */
function eachMeter(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  draw: (meter: { w: number; h: number; pivotX: number; pivotY: number; radius: number }, channel: 0 | 1) => void,
) {
  const w = (width - PAD * 2 - GAP) / 2;
  const h = height - PAD * 2;
  const faceW = w - MARGIN * 2;
  const pivotY = MARGIN + (h - MARGIN * 2) * 0.94;
  // The arc and ticks fit inside the faceplate: to the sides (cos(-125°) = -0.5735) and below its top.
  const radius = Math.max(20, Math.min((faceW / 2 - 8) / 0.58, pivotY - (MARGIN + 18)));
  for (const channel of [0, 1] as const) {
    ctx.save();
    ctx.translate(PAD + channel * (w + GAP), PAD);
    draw({ w, h, pivotX: MARGIN + faceW / 2, pivotY, radius }, channel);
    ctx.restore();
  }
}

/** The path of a faceplate inside its housing. */
function platePath(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.beginPath();
  roundRectPath(ctx, MARGIN, MARGIN, w - MARGIN * 2, h - MARGIN * 2, 6);
}

function strokeWith(ctx: CanvasRenderingContext2D, color: string, width: number) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function drawFace(ctx: CanvasRenderingContext2D, width: number, height: number, colors: VuColors) {
  eachMeter(ctx, width, height, ({ w, h, pivotX, pivotY, radius }, channel) => {
    ctx.fillStyle = colors.housing;
    ctx.beginPath();
    roundRectPath(ctx, 0, 0, w, h, 8);
    ctx.fill();

    platePath(ctx, w, h);
    ctx.fillStyle = withColors(ctx.createLinearGradient(0, MARGIN, 0, h - MARGIN), [colors.faceBg, colors.faceGrad]);
    ctx.fill();
    strokeWith(ctx, colors.bezel, 1.2);
    // Nothing below goes past the frame.
    ctx.clip();

    // Depth shadow of the glass (convex glass)
    const shadow = ctx.createLinearGradient(0, MARGIN, 0, MARGIN + 12);
    ctx.fillStyle = withColors(shadow, ['rgba(0, 0, 0, 0.16)', 'rgba(0, 0, 0, 0)']);
    ctx.fillRect(MARGIN, MARGIN, w - MARGIN * 2, 12);

    ctx.font = '800 7.5px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = colors.textDark;
    ctx.textAlign = 'left';
    ctx.fillText(channel ? 'RIGHT (CH 2)' : 'LEFT (CH 1)', MARGIN + 6, MARGIN + 11);

    // The arc up to 0 VU, then the red overload segment
    ctx.beginPath();
    ctx.arc(pivotX, pivotY, radius, angleAt(0), angleAt(VU_RED_FROM));
    strokeWith(ctx, colors.textDark, 1.6);
    ctx.beginPath();
    ctx.arc(pivotX, pivotY, radius, angleAt(VU_RED_FROM), angleAt(1));
    strokeWith(ctx, colors.redZone, 2.4);

    ctx.font = '700 6.8px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    for (const { at, db } of VU_MARKS) {
      const isRed = at >= VU_RED_FROM;
      const color = isRed ? colors.redZone : colors.textDark;
      const cos = Math.cos(angleAt(at));
      const sin = Math.sin(angleAt(at));
      ctx.beginPath();
      ctx.moveTo(pivotX + cos * (radius - 3.2), pivotY + sin * (radius - 3.2));
      ctx.lineTo(pivotX + cos * (radius + 2.4), pivotY + sin * (radius + 2.4));
      strokeWith(ctx, color, isRed ? 1.6 : 1.1);
      ctx.fillStyle = color;
      ctx.fillText(markLabel(db), pivotX + cos * (radius - 8.5), pivotY + sin * (radius - 8.5) + 2.2);
    }

    ctx.font = '800 7px system-ui, sans-serif';
    ctx.fillStyle = colors.textDark;
    ctx.fillText('VU', pivotX, pivotY - radius * 0.52);

    // LCD badge behind the dB readout (the text itself is dynamic)
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    ctx.beginPath();
    roundRectPath(ctx, pivotX - BADGE_W / 2, pivotY - radius * 0.38, BADGE_W, BADGE_H, 3);
    ctx.fill();
    strokeWith(ctx, 'rgba(255, 255, 255, 0.12)', 0.5);
  });
}

function drawNeedles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  channels: readonly [VuChannelState, VuChannelState],
  colors: VuColors,
) {
  eachMeter(ctx, width, height, ({ w, h, pivotX, pivotY, radius }, channel) => {
    const { level, peak } = channels[channel];
    platePath(ctx, w, h);
    ctx.clip();

    // Peak LED in the top right corner (no per-frame shadowBlur; soft halo ring when hot)
    const isHot = peak >= VU_PEAK_LED_THRESHOLD;
    const ledX = w - MARGIN - 9;
    const ledY = MARGIN + 9;
    if (isHot) {
      ctx.beginPath();
      ctx.arc(ledX, ledY, 4.5, 0, TAU);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.3)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(ledX, ledY, 2.5, 0, TAU);
    ctx.fillStyle = isHot ? '#ef4444' : 'rgba(239, 68, 68, 0.25)';
    ctx.fill();
    if (isHot) strokeWith(ctx, '#fca5a5', 0.8);

    ctx.font = '700 6.5px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = isHot ? '#ef4444' : colors.accent;
    ctx.fillText(calcDb(level), pivotX, pivotY - radius * 0.38 + 7.5);

    // Needle with an offset shadow line instead of per-frame shadowBlur
    const tipX = Math.cos(angleAt(level)) * (radius + 1.2);
    const tipY = Math.sin(angleAt(level)) * (radius + 1.2);
    ctx.beginPath();
    ctx.moveTo(pivotX + 1.5, pivotY + 1);
    ctx.lineTo(pivotX + 1.5 + tipX, pivotY + 1 + tipY);
    strokeWith(ctx, 'rgba(0, 0, 0, 0.2)', 1.8);
    ctx.beginPath();
    ctx.moveTo(pivotX, pivotY);
    ctx.lineTo(pivotX + tipX, pivotY + tipY);
    strokeWith(ctx, colors.needle, 1.3);

    // Needle pivot cap
    ctx.beginPath();
    ctx.arc(pivotX, pivotY, 4, 0, TAU);
    ctx.fillStyle = colors.needleCap;
    ctx.fill();
    strokeWith(ctx, '#000', 0.8);
  });
}

/**
 * Renders the static layer (both meters, stacked when the space is tall) with the same buffer size as `target`,
 * so the 1:1 copy (`drawImage` with an identity transform) is perfectly sharp.
 */
export function renderVuFace(target: HTMLCanvasElement, width: number, height: number, colors: VuColors): HTMLCanvasElement {
  const ctx = createLayer(target.width, target.height);
  ctx.setTransform(target.width / width, 0, 0, target.height / height, 0, 0);
  (isStacked(width, height) ? drawStackedFace : drawFace)(ctx, width, height, colors);
  return ctx.canvas;
}

/** Draws the changing elements of both meters over the static layer. */
export function drawVuNeedles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  channels: readonly [VuChannelState, VuChannelState],
  colors: VuColors,
): void {
  (isStacked(width, height) ? drawStackedNeedles : drawNeedles)(ctx, width, height, channels, colors);
}
