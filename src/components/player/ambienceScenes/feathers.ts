import { withStops } from '../canvasArt';
import type { AmbienceScene, AmbienceStage } from './stage';
import { tumbleScene } from './tumble';

interface FeatherColors {
  /** Vane at the tip and at the quill end. */
  tip: string;
  base: string;
  barb: string;
  quill: string;
  down: string;
}

const COLORS: readonly FeatherColors[] = [
  { tip: '#ffffff', base: '#d5dcea', barb: 'rgba(120, 135, 170, 0.4)', quill: '#aab4c8', down: 'rgba(238, 242, 250, 0.75)' },
  // The blue sheen and the light barbs show the black one on a dark background.
  { tip: '#1b1d2b', base: '#3d4260', barb: 'rgba(140, 155, 215, 0.42)', quill: '#8f98bb', down: 'rgba(95, 102, 135, 0.7)' },
  { tip: '#7f889c', base: '#c3c9d6', barb: 'rgba(245, 248, 255, 0.4)', quill: '#eef1f7', down: 'rgba(214, 219, 230, 0.7)' },
];
const BARBS = 34;

/** Middle of the feather at `t` (0 = quill end, 1 = tip), in parts of its length; it bends to the right. */
const spine = (t: number): [x: number, y: number] => [0.1 * (t - 0.5) ** 2 * 4 - 0.05, 0.48 - t * 0.96];

/** Width of the vane at `t` on one side, in parts of the length. One side is wider, as in a wing feather. */
function vaneWidth(t: number, side: number): number {
  const from = 0.2;
  if (t <= from) return 0;
  const part = (t - from) / (1 - from);
  const shape = Math.min(1, part / 0.22) ** 0.7 * Math.sqrt(Math.max(0, 1 - part ** 3.2));
  return shape * (side < 0 ? 0.085 : 0.135);
}

/** Points of one edge of the vane; it splits open in a few places. */
function vaneEdge(side: number, size: number): Array<[number, number]> {
  const splits = side < 0 ? [0.58] : [0.42, 0.7];
  const points: Array<[number, number]> = [];
  for (let i = 0; i <= 40; i += 1) {
    const t = 0.2 + (i / 40) * 0.8;
    const [x, y] = spine(t);
    const isSplit = splits.some((split) => Math.abs(t - split) < 0.011);
    const width = vaneWidth(t, side) * (isSplit ? 0.45 : 1);
    // Barbs point to the tip, so the edge sits higher than where it starts on the quill.
    points.push([(x + side * width) * size, (y - width * 0.55) * size]);
  }
  return points;
}

function paintFeather(ctx: CanvasRenderingContext2D, { tip, base, barb, quill, down }: FeatherColors, size: number, isBack: boolean) {
  ctx.lineCap = 'round';
  // Loose down at the quill end.
  ctx.strokeStyle = down;
  ctx.lineWidth = size * 0.008;
  ctx.beginPath();
  for (let i = 0; i < 9; i += 1) {
    const [x, y] = spine(0.13 + i * 0.014);
    for (const side of [-1, 1]) {
      const reach = size * (0.05 + ((i * 7) % 5) * 0.011);
      ctx.moveTo(x * size, y * size);
      ctx.quadraticCurveTo(x * size + side * reach * 0.7, y * size - reach * 0.1, x * size + side * reach, y * size + reach * (0.35 - i * 0.09));
    }
  }
  ctx.stroke();

  const left = vaneEdge(-1, size);
  const right = vaneEdge(1, size).reverse();
  const gradient = withStops(ctx.createLinearGradient(0, size * 0.3, 0, -size * 0.48), [
    [0, base],
    [1, tip],
  ]);
  ctx.fillStyle = gradient;
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(...left[0]);
  for (const point of left) ctx.lineTo(...point);
  for (const point of right) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fill();
  if (isBack) {
    ctx.fillStyle = 'rgba(70, 78, 110, 0.28)';
    ctx.fill();
  }

  ctx.strokeStyle = barb;
  ctx.lineWidth = size * 0.006;
  ctx.beginPath();
  for (let i = 1; i < BARBS; i += 1) {
    const t = 0.2 + (i / BARBS) * 0.78;
    const [x, y] = spine(t);
    for (const side of [-1, 1]) {
      const width = vaneWidth(t, side) * 0.94;
      ctx.moveTo(x * size, y * size);
      ctx.quadraticCurveTo((x + side * width * 0.6) * size, (y - width * 0.2) * size, (x + side * width) * size, (y - width * 0.55) * size);
    }
  }
  ctx.stroke();

  ctx.strokeStyle = quill;
  ctx.lineWidth = size * 0.014;
  ctx.beginPath();
  for (let i = 0; i <= 20; i += 1) {
    const [x, y] = spine((i / 20) * 0.95);
    ctx.lineTo(x * size, y * size);
  }
  ctx.stroke();
}

/** Black, white and grey feathers that rock down slowly. */
export function feathersScene(stage: AmbienceStage): AmbienceScene {
  return tumbleScene(stage, {
    count: 28,
    size: 62,
    fall: [0.4, 0.75],
    wind: 0.65,
    sway: 1.7,
    tilt: 0.7,
    spin: 0.004,
    flip: 0.011,
    variants: [0.42, 0.33, 0.25],
    paint: (ctx, variant, size, back) => paintFeather(ctx, COLORS[variant], size, back),
  });
}
