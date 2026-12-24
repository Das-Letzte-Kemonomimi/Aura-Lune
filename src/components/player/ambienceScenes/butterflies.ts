import { createField } from './field';
import { DEPTH_LAYERS, wrap } from './motion';
import { bakeSprite, createSprites } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface Butterfly {
  x: number;
  y: number;
  heading: number;
  /** Heading it turns to. */
  aim: number;
  speed: number;
  isDarting: boolean;
  /** Frames until it changes between resting in the air and darting. */
  timer: number;
  flap: number;
  tint: number;
  scale: number;
}

interface WingColors {
  inner: string;
  outer: string;
  edge: string;
  glow: string;
}

const TINTS: readonly WingColors[] = [
  { inner: '#c8f4ff', outer: '#2f8dff', edge: '#173a8c', glow: 'rgba(70, 160, 255, 0.9)' },
  { inner: '#f3d9ff', outer: '#a45cff', edge: '#4b1f8f', glow: 'rgba(170, 100, 255, 0.9)' },
  { inner: '#fff0bd', outer: '#ff9a3d', edge: '#8f3a14', glow: 'rgba(255, 160, 70, 0.85)' },
  { inner: '#d9fff0', outer: '#2fd6b0', edge: '#0f5f5c', glow: 'rgba(60, 225, 190, 0.85)' },
];
/** Room for one half-wing with its glow; the body is on the left edge. */
const WING_WIDTH = 21;
const WING_HEIGHT = 34;
const BODY_WIDTH = 8;
const BODY_HEIGHT = 20;
const MARGIN = 56;
const DART_SPEED = 2.1;
const REST_SPEED = 0.28;

/** The right pair of wings, hinged on the left edge of the sprite; head up. */
function paintWings(ctx: CanvasRenderingContext2D, { inner, outer, edge, glow }: WingColors, size: number, resolution: number) {
  ctx.scale(size, size);
  ctx.translate(-WING_WIDTH / 2, 0);
  const fore = () => {
    ctx.beginPath();
    ctx.moveTo(0, -2);
    ctx.bezierCurveTo(2, -9, 9, -14.5, 15.5, -13.5);
    ctx.bezierCurveTo(17.6, -12.5, 16, -7, 13.2, -3.2);
    ctx.bezierCurveTo(10, 0, 4, 1, 0, 1);
    ctx.closePath();
  };
  const hind = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(5, 0, 11.6, 1.2, 12, 5);
    ctx.bezierCurveTo(12, 8.6, 9.4, 10, 8, 10.6);
    ctx.lineTo(7.4, 14);
    ctx.lineTo(5.6, 11);
    ctx.bezierCurveTo(3, 10, 0.8, 6, 0, 3);
    ctx.closePath();
  };
  const fill = ctx.createRadialGradient(0, 0, 1, 0, 0, 18);
  fill.addColorStop(0, inner);
  fill.addColorStop(0.55, outer);
  fill.addColorStop(1, edge);
  ctx.lineJoin = 'round';
  for (const wing of [hind, fore]) {
    wing();
    ctx.shadowColor = glow;
    ctx.shadowBlur = 3.4 * size * resolution;
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = edge;
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.lineWidth = 0.3;
  ctx.beginPath();
  for (const [x, y] of [[13.4, -11.6], [14, -8], [11.6, -3.6], [9.8, 4], [8.6, 7.4], [5.6, 8.6]]) {
    ctx.moveTo(0.6, y < 0 ? -1 : 1);
    ctx.quadraticCurveTo(x * 0.5, y * 0.35, x, y);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  for (const [x, y, radius] of [[14.6, -11.3, 0.6], [14.2, -9, 0.5], [13, -6.6, 0.45], [10.4, 5.4, 0.55], [9.3, 7.9, 0.45]]) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintBody(ctx: CanvasRenderingContext2D, size: number) {
  ctx.scale(size, size);
  ctx.fillStyle = '#2a2440';
  ctx.strokeStyle = '#5d5580';
  ctx.lineWidth = 0.35;
  ctx.beginPath();
  ctx.ellipse(0, 1.4, 0.95, 5.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, -4.4, 1.05, 0, Math.PI * 2);
  ctx.fill();
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.quadraticCurveTo(side * 0.8, -7.6, side * 2.6, -9);
    ctx.stroke();
  }
}

/** Shining butterflies that hang in the air for a while and then dart on. */
export function butterfliesScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) =>
    DEPTH_LAYERS.map(({ size, blur }) => ({
      wings: TINTS.map((tint) =>
        bakeSprite(WING_WIDTH * size, WING_HEIGHT * size, resolution, (sprite, sharpness) => paintWings(sprite, tint, size, sharpness), { blur: blur * 0.6 }),
      ),
      body: bakeSprite(BODY_WIDTH * size, BODY_HEIGHT * size, resolution, (sprite) => paintBody(sprite, size), { blur: blur * 0.6 }),
    })),
  );
  let nextTint = 0;
  const eachButterfly = createField<Butterfly>(stage, 16, (_, x, y) => {
    const heading = rng() * Math.PI * 2;
    return {
      x,
      y,
      heading,
      aim: heading,
      speed: REST_SPEED,
      isDarting: rng() < 0.4,
      timer: rng() * 120,
      flap: rng() * Math.PI * 2,
      // In turn: there are too few of them to leave an even mix to chance.
      tint: (nextTint += 1) % TINTS.length,
      scale: 1 + rng() * 0.4,
    };
  });

  return (k) => {
    const baked = sprites();
    const { resolution } = stage;
    eachButterfly((b, layer, depth) => {
      b.timer -= k;
      if (b.timer <= 0) {
        b.isDarting = !b.isDarting;
        b.timer = b.isDarting ? 45 + rng() * 70 : 60 + rng() * 130;
        b.aim = b.heading + (rng() - 0.5) * (b.isDarting ? 3 : 1.2);
      }
      // Speed and direction follow slowly, so that it never jerks.
      const ease = 1 - Math.exp(-0.05 * k);
      b.speed += ((b.isDarting ? DART_SPEED : REST_SPEED) - b.speed) * ease;
      b.heading += (b.aim - b.heading) * ease;
      b.flap += (0.13 + b.speed * 0.13) * k;
      const lift = Math.sin(b.flap);
      b.x = wrap(b.x + Math.cos(b.heading) * b.speed * layer.speed * k, stage.width, MARGIN);
      // Each wing beat lifts it a little.
      b.y = wrap(b.y + (Math.sin(b.heading) * b.speed + lift * 0.35) * layer.speed * k, stage.height, MARGIN);

      const { wings, body } = baked[depth];
      const wing = wings[b.tint];
      if (!wing || !body) return;
      const scale = b.scale * resolution;
      const angle = b.heading + Math.PI / 2;
      const cos = Math.cos(angle) * scale;
      const sin = Math.sin(angle) * scale;
      const open = 0.2 + 0.8 * (0.5 + lift * 0.5);
      const width = WING_WIDTH * layer.size;
      const height = WING_HEIGHT * layer.size;
      const x = b.x * resolution;
      const y = b.y * resolution;
      ctx.globalAlpha = Math.min(1, layer.alpha + 0.1);
      for (let side = -1; side <= 1; side += 2) {
        ctx.setTransform(cos * open * side, sin * open * side, -sin, cos, x, y);
        ctx.drawImage(wing, 0, -height / 2, width, height);
      }
      ctx.setTransform(cos, sin, -sin, cos, x, y);
      const bodyWidth = BODY_WIDTH * layer.size;
      const bodyHeight = BODY_HEIGHT * layer.size;
      ctx.drawImage(body, -bodyWidth / 2, -bodyHeight / 2, bodyWidth, bodyHeight);
    });
    ctx.globalAlpha = 1;
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
  };
}
