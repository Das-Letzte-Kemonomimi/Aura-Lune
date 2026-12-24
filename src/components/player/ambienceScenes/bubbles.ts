import { createField } from './field';
import { DEPTH_LAYERS, windAt, wrap } from './motion';
import { bakeSprite, createSprites } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

interface Bubble {
  x: number;
  y: number;
  scale: number;
  rise: number;
  sway: number;
  swaySpeed: number;
  wobble: number;
  wobbleSpeed: number;
  hue: number;
  /** Frames until it pops. */
  life: number;
}

const RADIUS = 15;
/** Room around the bubble for its soft edge and for the drops of a pop. */
const HALF = RADIUS * 1.35;
/** Where the colours of the rim start, for bubbles that differ. */
const HUES = [180, 290, 60];
const RIM_PARTS = 72;
const POP_FRAMES = 12;
/** Most bubbles leave at the top before their time is up. */
const LIFE = 700;

/** A soap film: clear in the middle, all colours along the rim, two reflections of a window. */
function paintBubble(ctx: CanvasRenderingContext2D, hue: number, size: number) {
  ctx.scale(size, size);
  const film = ctx.createRadialGradient(0, 0, RADIUS * 0.3, 0, 0, RADIUS);
  film.addColorStop(0, 'rgba(200, 225, 255, 0.03)');
  film.addColorStop(0.7, `hsla(${hue}, 80%, 78%, 0.1)`);
  film.addColorStop(0.9, `hsla(${hue + 70}, 85%, 75%, 0.26)`);
  film.addColorStop(1, `hsla(${hue + 130}, 85%, 72%, 0.42)`);
  ctx.fillStyle = film;
  ctx.beginPath();
  ctx.arc(0, 0, RADIUS, 0, Math.PI * 2);
  ctx.fill();

  for (const [radius, width, alpha, shift] of [[0.965, 0.9, 0.85, 0], [0.88, 1.5, 0.22, 90]]) {
    ctx.lineWidth = width;
    for (let i = 0; i < RIM_PARTS; i += 1) {
      const from = (i / RIM_PARTS) * Math.PI * 2;
      // The colours run there and back, so that the ends meet.
      const color = hue + shift + Math.sin(from) * 75 + Math.sin(from * 2 + 1) * 45;
      ctx.strokeStyle = `hsla(${color.toFixed(1)}, 88%, 70%, ${(alpha * (0.72 + 0.28 * Math.cos(from * 2 + 0.6))).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(0, 0, RADIUS * radius, from, from + (Math.PI * 2) / RIM_PARTS + 0.01);
      ctx.stroke();
    }
  }

  ctx.lineCap = 'round';
  for (const [radius, middle, reach, width, alpha] of [[0.72, -2.3, 0.34, 2.3, 0.85], [0.76, 0.85, 0.24, 1.2, 0.5]]) {
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(0, 0, RADIUS * radius, middle - reach, middle + reach);
    ctx.stroke();
  }
}

/** The drops that a burst film leaves behind. */
function paintPop(ctx: CanvasRenderingContext2D) {
  for (let i = 0; i < 16; i += 1) {
    const angle = (i / 16) * Math.PI * 2 + (i % 3) * 0.09;
    const distance = RADIUS * (0.92 + ((i * 5) % 4) * 0.08);
    ctx.fillStyle = `hsla(${170 + ((i * 47) % 150)}, 85%, 78%, 0.9)`;
    ctx.beginPath();
    ctx.arc(Math.cos(angle) * distance, Math.sin(angle) * distance, 0.45 + ((i * 7) % 3) * 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Soap bubbles that wobble upwards; now and then one pops. */
export function bubblesScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) => ({
    bubbles: DEPTH_LAYERS.map(({ size, blur }) =>
      HUES.map((hue) => bakeSprite(HALF * 2 * size, HALF * 2 * size, resolution, (sprite) => paintBubble(sprite, hue, size), { blur: blur * 0.6 })),
    ),
    pop: bakeSprite(HALF * 2, HALF * 2, resolution, paintPop),
  }));
  const eachBubble = createField<Bubble>(stage, 30, (layer, x, y) => ({
    x,
    y,
    scale: 0.6 + rng() * 0.6,
    rise: (0.35 + rng() * 0.45) * layer.speed,
    sway: rng() * Math.PI * 2,
    swaySpeed: 0.012 + rng() * 0.016,
    wobble: rng() * Math.PI * 2,
    wobbleSpeed: 0.05 + rng() * 0.05,
    hue: Math.floor(rng() * HUES.length),
    life: LIFE * (0.2 + rng() * 2),
  }));
  let tick = 0;

  return (k) => {
    tick += k;
    const { bubbles, pop } = sprites();
    eachBubble((b, layer, depth) => {
      const half = HALF * layer.size;
      b.life -= k;
      if (b.life <= -POP_FRAMES) {
        b.life = LIFE * (0.6 + rng() * 1.6);
        b.x = rng() * stage.width;
        b.y = stage.height + half;
      }
      const size = half * b.scale;
      if (b.life <= 0) {
        if (!pop) return;
        const part = -b.life / POP_FRAMES;
        const spread = size * (1 + part * 0.35);
        ctx.globalAlpha = layer.alpha * (1 - part);
        ctx.drawImage(pop, b.x - spread, b.y - spread, spread * 2, spread * 2);
        return;
      }

      b.sway += b.swaySpeed * k;
      b.wobble += b.wobbleSpeed * k;
      b.x = wrap(b.x + (windAt(tick, b.y) * 0.3 + Math.sin(b.sway) * 0.3) * layer.speed * k, stage.width, half);
      b.y = wrap(b.y - b.rise * k, stage.height, half);
      const sprite = bubbles[depth][b.hue];
      if (!sprite) return;
      // It keeps its volume: wider means flatter.
      const squash = Math.sin(b.wobble) * 0.035;
      const halfWidth = size * (1 + squash);
      const halfHeight = size * (1 - squash);
      ctx.globalAlpha = layer.alpha;
      ctx.drawImage(sprite, b.x - halfWidth, b.y - halfHeight, halfWidth * 2, halfHeight * 2);
    });
    ctx.globalAlpha = 1;
  };
}
