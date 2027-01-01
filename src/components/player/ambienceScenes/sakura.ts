import { withStops } from '../canvasArt';
import type { AmbienceScene, AmbienceStage } from './stage';
import { tumbleScene } from './tumble';

/** Outline of a petal: width and lean of the tip relative to its length, and the colours from tip to base. */
interface PetalShape {
  width: number;
  lean: number;
  colors: readonly [tip: string, middle: string, base: string];
}

const PETALS: readonly PetalShape[] = [
  { width: 0.42, lean: 0, colors: ['#fff3f7', '#fcc4d8', '#ee7fa8'] },
  { width: 0.5, lean: 0.05, colors: ['#ffe9f1', '#f9b0cb', '#e56a99'] },
  { width: 0.35, lean: -0.07, colors: ['#fffafc', '#fbd3e2', '#f08fb3'] },
];
const BACK_COLORS = ['#f6c9d9', '#e79ab8', '#c9628c'] as const;

/** One petal, `length` units long, with its base at the origin and its notched tip up. */
function paintPetal(ctx: CanvasRenderingContext2D, { width, lean, colors }: PetalShape, length: number, back: boolean) {
  const half = width * length;
  const tip = lean * length;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-half * 0.45, -length * 0.14, -half * 1.15, -length * 0.42, -half * 0.96, -length * 0.7);
  ctx.bezierCurveTo(-half * 0.85, -length * 0.9, -half * 0.42 + tip, -length * 1.02, -half * 0.2 + tip, -length);
  ctx.quadraticCurveTo(-half * 0.1 + tip, -length * 0.93, tip, -length * 0.85);
  ctx.quadraticCurveTo(half * 0.1 + tip, -length * 0.93, half * 0.2 + tip, -length);
  ctx.bezierCurveTo(half * 0.42 + tip, -length * 1.02, half * 0.85, -length * 0.9, half * 0.96, -length * 0.7);
  ctx.bezierCurveTo(half * 1.15, -length * 0.42, half * 0.45, -length * 0.14, 0, 0);
  ctx.closePath();

  const [tipColor, middleColor, baseColor] = back ? BACK_COLORS : colors;
  const gradient = withStops(ctx.createLinearGradient(0, -length, 0, 0), [
    [0, tipColor],
    [0.55, middleColor],
    [1, baseColor],
  ]);
  ctx.fillStyle = gradient;
  ctx.fill();
  // A thin darker rim keeps pale petals visible on a bright background.
  ctx.strokeStyle = 'rgba(214, 84, 134, 0.4)';
  ctx.lineWidth = length * 0.025;
  ctx.stroke();

  ctx.strokeStyle = back ? 'rgba(170, 60, 105, 0.35)' : 'rgba(224, 96, 146, 0.35)';
  ctx.beginPath();
  for (const side of [-0.42, 0, 0.42]) {
    ctx.moveTo(0, -length * 0.08);
    ctx.quadraticCurveTo(side * half * 0.8, -length * 0.4, side * half, -length * (side ? 0.68 : 0.76));
  }
  ctx.stroke();
}

/** A whole blossom, `size` units across. */
function paintBlossom(ctx: CanvasRenderingContext2D, size: number, back: boolean) {
  for (let i = 0; i < 5; i += 1) {
    ctx.save();
    ctx.rotate((i * Math.PI * 2) / 5);
    paintPetal(ctx, PETALS[1], size * 0.49, back);
    ctx.restore();
  }
  if (back) return;
  ctx.strokeStyle = '#d9487f';
  ctx.fillStyle = '#ffd35c';
  ctx.lineWidth = size * 0.012;
  for (let i = 0; i < 10; i += 1) {
    const angle = (i * Math.PI) / 5 + 0.2;
    const reach = size * (i % 2 ? 0.13 : 0.18);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(angle) * reach, Math.sin(angle) * reach);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(Math.cos(angle) * reach, Math.sin(angle) * reach, size * 0.02, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Cherry petals, and now and then a whole blossom, in a gusty wind. */
export function sakuraScene(stage: AmbienceStage): AmbienceScene {
  return tumbleScene(stage, {
    count: 60,
    size: 18,
    fall: [0.7, 1.4],
    wind: 1.1,
    sway: 0.5,
    tilt: 0.5,
    spin: 0.018,
    flip: 0.04,
    variants: [0.34, 0.3, 0.29, 0.07],
    paint(ctx, variant, size, back) {
      if (variant === PETALS.length) return paintBlossom(ctx, size, back);
      const length = size * 0.88;
      ctx.translate(0, length / 2);
      paintPetal(ctx, PETALS[variant], length, back);
    },
  });
}
