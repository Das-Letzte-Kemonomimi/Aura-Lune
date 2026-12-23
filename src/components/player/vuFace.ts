/**
 * VU meter drawing split into a STATIC layer (housing, faceplate, scale, labels: depends only on the
 * theme and size, drawn once to an offscreen canvas) and a DYNAMIC one (PEAK LED, dB readout, needle: every frame).
 */
import { roundRectPath } from '../../utils/canvasDraw';
import {
  VU_MARKS,
  VU_PEAK_LED_THRESHOLD,
  calcDb,
  meterGeometry,
  stereoLayout,
  type VuColors,
} from './vuMeterMath';
import { drawStackedDynamic, isStacked, renderStackedFaceLayer } from './vuStacked';

const BADGE_W = 34;
const BADGE_H = 10.5;

/** The fixed part of the meter (bezel, faceplate, scale, labels, dB readout background). Draws in the (0,0)-(w,h) frame. */
function drawMeterStatic(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, label: string, colors: VuColors) {
  const g = meterGeometry(w, h);
  ctx.save();
  ctx.translate(x, y);

  // Rounded meter bezel (vintage bezel)
  ctx.fillStyle = colors.bgGradStart;
  ctx.beginPath();
  roundRectPath(ctx, 0, 0, w, h, 8);
  ctx.fill();

  // Inner faceplate
  const faceGrad = ctx.createLinearGradient(0, g.margin, 0, g.margin + g.faceH);
  faceGrad.addColorStop(0, colors.faceBg);
  faceGrad.addColorStop(1, colors.faceGrad);
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  roundRectPath(ctx, g.margin, g.margin, g.faceW, g.faceH, 6);
  ctx.fill();

  // Subtle faceplate border
  ctx.strokeStyle = colors.bezel;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Clipping area: drawing never goes past the frame
  ctx.save();
  ctx.beginPath();
  roundRectPath(ctx, g.margin, g.margin, g.faceW, g.faceH, 6);
  ctx.clip();

  // Depth shadow of the glass (convex glass)
  const glassShadow = ctx.createLinearGradient(0, g.margin, 0, g.margin + 12);
  glassShadow.addColorStop(0, 'rgba(0, 0, 0, 0.16)');
  glassShadow.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = glassShadow;
  ctx.fillRect(g.margin, g.margin, g.faceW, 12);

  // Channel label
  ctx.font = '800 7.5px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = colors.textDark;
  ctx.textAlign = 'left';
  ctx.fillText(label, g.margin + 6, g.margin + 11);

  // Main dark arc (-20 to 0 VU)
  ctx.beginPath();
  ctx.arc(g.pivotX, g.pivotY, g.radius, g.startAngle, g.redZoneAngle);
  ctx.strokeStyle = colors.textDark;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Red overload segment (0 to +3 VU)
  ctx.beginPath();
  ctx.arc(g.pivotX, g.pivotY, g.radius, g.redZoneAngle, g.endAngle);
  ctx.strokeStyle = colors.redZone;
  ctx.lineWidth = 2.4;
  ctx.stroke();

  // dB scale ticks and labels
  ctx.font = '700 6.8px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  for (const m of VU_MARKS) {
    const angle = g.startAngle + g.totalSweep * m.norm;
    const isRed = m.norm >= g.redZoneThreshold;
    const innerR = g.radius - 3.2;
    const outerR = g.radius + 2.4;

    ctx.beginPath();
    ctx.moveTo(g.pivotX + Math.cos(angle) * innerR, g.pivotY + Math.sin(angle) * innerR);
    ctx.lineTo(g.pivotX + Math.cos(angle) * outerR, g.pivotY + Math.sin(angle) * outerR);
    ctx.strokeStyle = isRed ? colors.redZone : colors.textDark;
    ctx.lineWidth = isRed ? 1.6 : 1.1;
    ctx.stroke();

    const textR = g.radius - 8.5;
    ctx.fillStyle = isRed ? colors.redZone : colors.textDark;
    ctx.fillText(m.label, g.pivotX + Math.cos(angle) * textR, g.pivotY + Math.sin(angle) * textR + 2.2);
  }

  // Subtle "VU" label below the arc
  ctx.font = '800 7px system-ui, sans-serif';
  ctx.fillStyle = colors.textDark;
  ctx.textAlign = 'center';
  ctx.fillText('VU', g.pivotX, g.pivotY - g.radius * 0.52);

  // LCD badge background with the dB readout (the text itself is dynamic)
  const badgeX = g.pivotX - BADGE_W / 2;
  const badgeY = g.pivotY - g.radius * 0.38;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
  ctx.beginPath();
  roundRectPath(ctx, badgeX, badgeY, BADGE_W, BADGE_H, 3);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 0.5;
  ctx.stroke();

  ctx.restore(); // end of clip
  ctx.restore(); // end of translate
}

/** The changing part: PEAK LED, dB readout, the needle and its pivot. Clipped to the faceplate, as in the full drawing. */
function drawMeterDynamic(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  level: number,
  peak: number,
  colors: VuColors,
) {
  const g = meterGeometry(w, h);
  ctx.save();
  ctx.translate(x, y);
  ctx.beginPath();
  roundRectPath(ctx, g.margin, g.margin, g.faceW, g.faceH, 6);
  ctx.clip();

  // Peak LED in the top right corner (no per-frame shadowBlur; soft halo ring when hot)
  const isPeakActive = peak >= VU_PEAK_LED_THRESHOLD;
  if (isPeakActive) {
    ctx.beginPath();
    ctx.arc(g.ledX, g.ledY, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.3)';
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(g.ledX, g.ledY, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = isPeakActive ? '#ef4444' : 'rgba(239, 68, 68, 0.25)';
  ctx.fill();
  if (isPeakActive) {
    ctx.strokeStyle = '#fca5a5';
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  const clampedLevel = Math.max(0.0, Math.min(1.05, level));

  // Digital dB readout
  ctx.font = '700 6.5px monospace';
  ctx.textAlign = 'center';
  ctx.fillStyle = isPeakActive ? '#ef4444' : colors.accent;
  ctx.fillText(calcDb(clampedLevel), g.pivotX, g.pivotY - g.radius * 0.38 + 7.5);

  // Needle with an offset shadow line instead of per-frame shadowBlur (matches vuStacked.ts)
  const needleAngle = g.startAngle + g.totalSweep * clampedLevel;
  const needleTipR = g.radius + 1.2;
  const tipX = Math.cos(needleAngle) * needleTipR;
  const tipY = Math.sin(needleAngle) * needleTipR;
  ctx.beginPath();
  ctx.moveTo(g.pivotX + 1.5, g.pivotY + 1);
  ctx.lineTo(g.pivotX + 1.5 + tipX, g.pivotY + 1 + tipY);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.2)';
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(g.pivotX, g.pivotY);
  ctx.lineTo(g.pivotX + tipX, g.pivotY + tipY);
  ctx.strokeStyle = colors.needle;
  ctx.lineWidth = 1.3;
  ctx.stroke();

  // Needle pivot cap
  ctx.beginPath();
  ctx.arc(g.pivotX, g.pivotY, 4, 0, Math.PI * 2);
  ctx.fillStyle = colors.needleCap;
  ctx.fill();
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 0.8;
  ctx.stroke();

  ctx.restore();
}

/**
 * Renders the whole static layer (both meters, stacked when the space is tall) to a separate canvas with the same buffer as `target`,
 * so the 1:1 copy (`drawImage` with an identity transform) is perfectly sharp.
 */
export function renderVuFaceLayer(
  backingWidth: number,
  backingHeight: number,
  cssWidth: number,
  cssHeight: number,
  colors: VuColors,
): HTMLCanvasElement | null {
  if (isStacked(cssWidth, cssHeight)) return renderStackedFaceLayer(backingWidth, backingHeight, cssWidth, cssHeight, colors);
  const layer = document.createElement('canvas');
  layer.width = backingWidth;
  layer.height = backingHeight;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(backingWidth / cssWidth, 0, 0, backingHeight / cssHeight, 0, 0);
  const { pad, gap, meterWidth, meterHeight } = stereoLayout(cssWidth, cssHeight);
  drawMeterStatic(ctx, pad, pad, meterWidth, meterHeight, 'LEFT (CH 1)', colors);
  drawMeterStatic(ctx, pad + meterWidth + gap, pad, meterWidth, meterHeight, 'RIGHT (CH 2)', colors);
  return layer;
}

/** Draws the changing elements of both meters on the current canvas (which already has the static layer). */
export function drawVuDynamic(
  ctx: CanvasRenderingContext2D,
  cssWidth: number,
  cssHeight: number,
  left: { level: number; peak: number },
  right: { level: number; peak: number },
  colors: VuColors,
): void {
  if (isStacked(cssWidth, cssHeight)) return drawStackedDynamic(ctx, cssWidth, cssHeight, left, right, colors);
  const { pad, gap, meterWidth, meterHeight } = stereoLayout(cssWidth, cssHeight);
  drawMeterDynamic(ctx, pad, pad, meterWidth, meterHeight, left.level, left.peak, colors);
  drawMeterDynamic(ctx, pad + meterWidth + gap, pad, meterWidth, meterHeight, right.level, right.peak, colors);
}
