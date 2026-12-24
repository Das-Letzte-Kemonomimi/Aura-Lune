import type { AmbienceScene, AmbienceStage } from './stage';
import { tumbleScene } from './tumble';

interface LeafColors {
  middle: string;
  edge: string;
  back: string;
  vein: string;
}

const COLORS: readonly LeafColors[] = [
  { middle: '#f0503c', edge: '#b3121f', back: '#8f1d22', vein: 'rgba(255, 190, 150, 0.55)' }, // Crimson
  { middle: '#fb8b3a', edge: '#d9431a', back: '#a83c1c', vein: 'rgba(255, 224, 170, 0.55)' }, // Red-orange
  { middle: '#ffd05a', edge: '#ec8a12', back: '#b5701f', vein: 'rgba(190, 90, 10, 0.45)' }, // Amber
  { middle: '#c62f3a', edge: '#7d0f22', back: '#5f1220', vein: 'rgba(245, 160, 140, 0.45)' }, // Deep scarlet
];

/** Direction (degrees from the tip) and length of the lobes on one side, from the stem to the tip. */
const LOBES = [
  [-128, 0.46],
  [-84, 0.78],
  [-41, 0.95],
  [0, 1],
  [41, 0.95],
  [84, 0.78],
  [128, 0.46],
] as const;

/** Point at `degrees` clockwise from straight up, `radius` units from the origin. */
const at = (degrees: number, radius: number): [number, number] => {
  const angle = (degrees * Math.PI) / 180;
  return [Math.sin(angle) * radius, -Math.cos(angle) * radius];
};

/** A maple leaf with seven toothed lobes, `size` units across, stem down. */
function paintLeaf(ctx: CanvasRenderingContext2D, { middle, edge, back, vein }: LeafColors, size: number, isBack: boolean) {
  const radius = size * 0.5;
  // The stem side is short, so the leaf sits a little lower than its middle.
  ctx.translate(0, size * 0.08);

  ctx.strokeStyle = isBack ? back : edge;
  ctx.lineWidth = size * 0.028;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(size * 0.02, radius * 0.4, size * 0.08, radius * 0.78);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(...at(180, radius * 0.1));
  LOBES.forEach(([direction, lobe], i) => {
    const length = lobe * radius;
    for (const side of [-1, 1]) {
      // Out along the first side with a tooth, over the tip, and back along the other side.
      const outline = [
        at(direction + side * 19, length * 0.52),
        at(direction + side * 14, length * 0.68),
        at(direction + side * 10, length * 0.7),
      ];
      if (side > 0) outline.reverse();
      if (side > 0) ctx.lineTo(...at(direction, length));
      for (const point of outline) ctx.lineTo(...point);
    }
    const next = LOBES[i + 1];
    if (next) ctx.lineTo(...at((direction + next[0]) / 2, radius * 0.36));
  });
  ctx.closePath();
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
  gradient.addColorStop(0, isBack ? back : middle);
  gradient.addColorStop(0.3, isBack ? back : middle);
  gradient.addColorStop(1, isBack ? back : edge);
  ctx.fillStyle = gradient;
  ctx.lineJoin = 'round';
  ctx.fill();

  ctx.strokeStyle = vein;
  ctx.lineWidth = size * 0.014;
  ctx.beginPath();
  for (const [direction, lobe] of LOBES) {
    ctx.moveTo(0, 0);
    ctx.lineTo(...at(direction, lobe * radius * 0.82));
  }
  ctx.stroke();
}

/** Maple leaves that swing down heavily. */
export function momijiScene(stage: AmbienceStage): AmbienceScene {
  return tumbleScene(stage, {
    count: 44,
    size: 31,
    fall: [0.9, 1.6],
    wind: 0.8,
    sway: 1.1,
    tilt: 0.85,
    spin: 0.008,
    flip: 0.026,
    variants: [0.32, 0.28, 0.2, 0.2],
    paint: (ctx, variant, size, back) => paintLeaf(ctx, COLORS[variant], size, back),
  });
}
