/**
 * VU meters for a squarish or tall space (the stage): two wide dials on top of each other, as on a receiver. The
 * pivot sits below the faceplate, so the scale spans the dial. Same split as `vuFace.ts`: a cached face, then the
 * needle, LED and readout of every frame.
 */
import { VU_MARKS, VU_PEAK_LED_THRESHOLD, calcDb, type VuColors } from './vuMeterMath';
import { roundRectPath } from '../../utils/canvasDraw';

type Channel = { level: number; peak: number };
const GAP = 8;
const HALF_SWEEP = 0.78; // radians to each side of straight up
const RED_FROM = 0.8;
/** Whether a canvas of this size has room for two dials on top of each other. */
export const isStacked = (w: number, h: number): boolean => h > w * 0.7;

function dial(w: number, h: number) {
  const dialH = Math.max(1, (h - GAP) / 2);
  // The arc's ends reach towards the sides, its top stays below the label
  const r = Math.max(1, Math.min((w * 0.4) / Math.sin(HALF_SWEEP), dialH * 1.12));
  return { dialH, r, cx: w / 2, cy: dialH * 0.3 + r, font: Math.max(7, Math.min(w / 28, dialH / 11)) };
}
const angleAt = (level: number) => -Math.PI / 2 + (level * 2 - 1) * HALF_SWEEP;

function eachDial(ctx: CanvasRenderingContext2D, w: number, h: number, draw: (g: ReturnType<typeof dial>, i: number) => void) {
  const g = dial(w, h);
  for (let i = 0; i < 2; i++) {
    ctx.save();
    ctx.translate(0, i * (g.dialH + GAP));
    ctx.beginPath();
    roundRectPath(ctx, 1, 1, Math.max(0, w - 2), Math.max(0, g.dialH - 2), Math.min(8, g.dialH / 4));
    ctx.clip();
    draw(g, i);
    ctx.restore();
  }
}

export function renderStackedFaceLayer(bw: number, bh: number, w: number, h: number, colors: VuColors): HTMLCanvasElement | null {
  const layer = document.createElement('canvas');
  layer.width = bw;
  layer.height = bh;
  const ctx = layer.getContext('2d');
  if (!ctx) return null;
  ctx.setTransform(bw / w, 0, 0, bh / h, 0, 0);
  eachDial(ctx, w, h, ({ dialH, r, cx, cy, font }, i) => {
    const face = ctx.createLinearGradient(0, 0, 0, dialH);
    face.addColorStop(0, colors.faceBg);
    face.addColorStop(1, colors.faceGrad);
    ctx.fillStyle = face;
    ctx.fillRect(0, 0, w, dialH);
    const shade = ctx.createLinearGradient(0, 0, 0, 14);
    shade.addColorStop(0, 'rgba(0, 0, 0, 0.22)');
    shade.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, 14);

    const arc = (from: number, to: number, radius: number, color: string, width: number) => {
      ctx.beginPath();
      ctx.arc(cx, cy, radius, angleAt(from), angleAt(to));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    arc(0, RED_FROM, r, colors.textDark, 1.8);
    arc(RED_FROM, 1, r - 2, colors.redZone, 5);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${font}px system-ui, sans-serif`;
    for (const m of VU_MARKS) {
      const a = angleAt(m.norm);
      const color = m.norm >= RED_FROM ? colors.redZone : colors.textDark;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 3), cy + Math.sin(a) * (r - 3));
      ctx.lineTo(cx + Math.cos(a) * (r + 5), cy + Math.sin(a) * (r + 5));
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(m.label, cx + Math.cos(a) * (r + 6 + font * 0.7), cy + Math.sin(a) * (r + 6 + font * 0.7));
    }
    ctx.fillStyle = colors.textDark;
    ctx.font = `800 ${font * 1.5}px system-ui, sans-serif`;
    ctx.fillText('VU', cx, cy - r + dialH * 0.3);
    ctx.textAlign = 'left';
    ctx.font = `800 ${font}px system-ui, sans-serif`;
    ctx.fillText(i ? 'R' : 'L', font * 0.9, dialH - font * 1.3);
    ctx.strokeStyle = colors.bezel;
    ctx.lineWidth = 3;
    ctx.beginPath();
    roundRectPath(ctx, 1, 1, Math.max(0, w - 2), Math.max(0, dialH - 2), Math.min(8, dialH / 4));
    ctx.stroke();
  });
  return layer;
}

export function drawStackedDynamic(ctx: CanvasRenderingContext2D, w: number, h: number, left: Channel, right: Channel, colors: VuColors): void {
  eachDial(ctx, w, h, ({ dialH, r, cx, cy, font }, i) => {
    const { level, peak } = i ? right : left;
    const shown = Math.max(0, Math.min(1.05, level));
    const hot = peak >= VU_PEAK_LED_THRESHOLD;

    const y = dialH - font * 1.3;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.font = `700 ${font}px ui-monospace, monospace`;
    ctx.fillStyle = hot ? colors.redZone : colors.textDark;
    ctx.fillText(`${calcDb(shown)}`, w - font * 2.2, y);
    ctx.beginPath();
    ctx.arc(w - font * 1.25, y, font * 0.38, 0, Math.PI * 2);
    ctx.fillStyle = hot ? '#ef4444' : 'rgba(239, 68, 68, 0.25)';
    ctx.fill();

    // Needle with a soft offset shadow (a second line, not shadowBlur); its pivot is out of sight below the dial
    const a = angleAt(shown);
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
    ctx.ellipse(cx, dialH, w * 0.09, dialH * 0.1, 0, 0, Math.PI * 2);
    ctx.fillStyle = colors.needleCap;
    ctx.fill();
  });
}
