/**
 * The pixel fox of Fox Run. A small skeleton (spine, four legs, tail) is posed from continuous values
 * and then rasterised to a pixel grid with a dark outline, so every in-between of the gallop and the
 * leap exists without drawing frames by hand, and the pixels never rotate off the grid.
 */

import { TAU } from '../../canvasArt';

export const FOX_COLS = 54;
export const FOX_ROWS = 30;
/** Grid row the paws stand on. */
export const FOX_GROUND = 27;

/** Cell values of the grid; `0` is empty. */
export const FOX_INK = { light: 1, shade: 2, dark: 3 } as const;

export interface FoxPose {
  /** Position in the gallop, `0..1`: 0 is fully stretched, 0.5 is gathered. */
  stride: number;
  /** How much of the leap pose is mixed in: 0 on the ground, 1 in the air. */
  air: number;
  /** Direction of the leap: 1 rising, -1 falling. */
  rise: number;
}

/** Facing right. `o` is the light coat, `s` the shaded coat, `#` the eye and nose. */
const HEAD = [
  '..o....o....',
  '..os...os...',
  '.ooos.ooos..',
  '.oooooooos..',
  '.oooooo#oo..',
  '.oooooo#ooo.',
  '.ooooooooooo#',
  '..soooooooo.',
  '...sssooo...',
];
const HEAD_INK: Record<string, number> = { o: FOX_INK.light, s: FOX_INK.shade, '#': FOX_INK.dark };

const TAIL_JOINTS = 11;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Draws `pose` into `grid` (`FOX_COLS * FOX_ROWS` cells, row by row). */
export function rasterizeFox(pose: FoxPose, grid: Uint8Array): void {
  grid.fill(0);
  const { air, rise } = pose;
  const turn = pose.stride * TAU;
  // 1 stretched, -1 gathered. A leap stays mostly stretched while the gallop runs on more softly.
  const stretch = mix(Math.cos(turn), 0.6 + 0.3 * Math.cos(turn), air);
  // Shoulders and hips rock against each other; in the air the whole body tilts with the jump.
  const rock = mix(Math.sin(turn) * 0.9, rise * 2.6, air);
  const lift = mix(Math.max(0, Math.cos(turn)) * 1.6, 1.5, air);

  const hipX = 23 - stretch * 1.3, hipY = 17.2 - lift + rock;
  const chestX = 34 + stretch * 1.3, chestY = 17 - lift - rock;

  const dot = (cx: number, cy: number, r: number, ink: number, shadeBelow = Infinity) => {
    for (let y = Math.max(1, Math.floor(cy - r)); y <= Math.min(FOX_ROWS - 2, Math.ceil(cy + r)); y++) {
      for (let x = Math.max(1, Math.floor(cx - r)); x <= Math.min(FOX_COLS - 2, Math.ceil(cx + r)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        grid[y * FOX_COLS + x] = y - cy > shadeBelow ? FOX_INK.shade : ink;
      }
    }
  };
  const limb = (x0: number, y0: number, r0: number, x1: number, y1: number, r1: number, ink: number) => {
    const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5) + 1;
    for (let i = 0; i <= steps; i++) dot(mix(x0, x1, i / steps), mix(y0, y1, i / steps), mix(r0, r1, i / steps), ink);
  };

  /** One leg: the paw sweeps back on the ground and is carried forward above it. */
  const leg = (front: boolean, lag: number, ink: number) => {
    const a = turn - lag * TAU;
    const side = front ? 1 : -1;
    const reach = mix(Math.cos(a) * side * 7.5, side * (5 + 3.8 * Math.cos(a)), air);
    const carried = Math.max(0, -Math.sin(a) * side) * 4 + Math.max(0, Math.cos(a)) * 2.2;
    const rootX = front ? chestX - 0.5 : hipX;
    const rootY = (front ? chestY : hipY) + 1.5;
    const pawX = rootX + reach;
    // Rising trails the hind legs low; falling reaches down with the front legs.
    const pawY = Math.min(FOX_GROUND - 0.4, mix(FOX_GROUND - 0.4 - carried, rootY + 5.4 - side * rise * 1.6 - Math.max(0, -Math.sin(a) * side) * 1.8, air));
    const bend = front ? 1.2 : -2;
    const jointX = mix(rootX, pawX, 0.5) + bend, jointY = mix(rootY, pawY, 0.55);
    limb(rootX, rootY, front ? 2 : 2.8, jointX, jointY, 1.35, ink);
    limb(jointX, jointY, 1.35, pawX, pawY, 0.95, ink);
    dot(pawX + 1, pawY, 0.95, ink);
  };

  leg(true, 0.12, FOX_INK.shade);
  leg(false, 0.12, FOX_INK.shade);

  // Tail: a chain that swings a little later towards the tip, bushy past the middle
  let tx = hipX - 2, ty = hipY - 1;
  for (let i = 0; i < TAIL_JOINTS; i++) {
    const t = i / (TAIL_JOINTS - 1);
    const angle = mix(0.12 + 0.42 * Math.sin(turn - t * 2.6), rise * -0.4 * t - 0.05 + 0.18 * Math.sin(turn - t * 2.6), air);
    tx -= Math.cos(angle) * 1.45;
    ty -= Math.sin(angle) * 1.45;
    const r = 1.1 + 2.4 * Math.sin(Math.PI * Math.min(1, t * 0.86 + 0.06));
    dot(tx, ty, r, FOX_INK.light, r * 0.45);
  }

  // Trunk: the back arches when the legs gather
  const arch = (1 - stretch) * 0.9;
  for (let i = 0; i <= 16; i++) {
    const t = i / 16, r = mix(3.1, 3.6, t) - Math.sin(Math.PI * t) * 0.5;
    dot(mix(hipX, chestX, t), mix(hipY, chestY, t) - Math.sin(Math.PI * t) * arch, r, FOX_INK.light, r * 0.45);
  }
  leg(true, 0, FOX_INK.light);
  leg(false, 0, FOX_INK.light);

  // Neck and head; the head stays steadier than the shoulders, as a running animal keeps its gaze
  const headX = Math.round(chestX + 1), headY = Math.round(mix(17 - lift * 0.6, chestY, 0.6) - 11);
  limb(chestX, chestY - 1, 3, headX + 4, headY + 6, 2.6, FOX_INK.light);
  HEAD.forEach((line, y) => {
    for (let x = 0; x < line.length; x++) {
      const ink = HEAD_INK[line[x]];
      if (ink) grid[(headY + y) * FOX_COLS + headX + x] = ink;
    }
  });

  // Outline: every empty cell that touches the coat
  const coat = (i: number) => grid[i] === FOX_INK.light || grid[i] === FOX_INK.shade;
  for (let y = 1; y < FOX_ROWS - 1; y++) {
    for (let x = 1; x < FOX_COLS - 1; x++) {
      const i = y * FOX_COLS + x;
      if (grid[i] === 0 && (coat(i - 1) || coat(i + 1) || coat(i - FOX_COLS) || coat(i + FOX_COLS))) grid[i] = FOX_INK.dark;
    }
  }
}
