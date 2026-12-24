import { coverageFor, growPool } from './detail';
import { bakeSprite, createSprites } from './sprites';
import type { AmbienceScene, AmbienceStage } from './stage';

const GLYPHS = [
  ...'アカサタナハマヤラワイキシチニヒミリウクスツヌフムユルエケセテネヘメレオコソトノホモヨロヲン0123456789AZX',
];
/** Glyph colours from the head of a column to the end of its trail. */
const SHADES = [
  '#f0fff4',
  'rgba(150, 250, 180, 0.95)',
  'rgba(74, 222, 128, 0.88)',
  'rgba(52, 200, 108, 0.7)',
  'rgba(34, 170, 88, 0.5)',
  'rgba(24, 140, 72, 0.32)',
  'rgba(18, 110, 58, 0.16)',
];
/** Glyphs in one column that change per second is about 60 / this. */
const SWAP_FRAMES = 5;

interface ColumnLayer {
  /** Column and row size in units. */
  cell: number;
  font: number;
  alpha: number;
  /** Slowest speed and the range above it, in rows per frame. */
  speed: number;
  /** Part of the columns that is used. */
  share: number;
  glow: number;
}

/** Back to front. */
const LAYERS: readonly ColumnLayer[] = [
  { cell: 11, font: 8.5, alpha: 0.4, speed: 0.09, share: 0.55, glow: 0 },
  { cell: 16, font: 13, alpha: 1, speed: 0.13, share: 0.8, glow: 5 },
];
/** On a beat the light of a head spreads over this many glyphs. */
const BEAT_GLYPHS = 3;
/** A trail never gets longer than this many rows. */
const MAX_TRAIL = 22;

interface Column {
  /** Row of the head; its whole part is the glyph that is lit now. */
  head: number;
  speed: number;
  trail: number;
  /** The glyphs that are on screen; row r uses place r modulo the length. */
  glyphs: Uint8Array;
  swapClock: number;
}

/** Every glyph in every shade: one row per shade. */
function bakeAtlas({ cell, font, glow }: ColumnLayer, resolution: number) {
  // Whole canvas pixels per cell, so that neighbours never bleed into each other.
  const cellPx = Math.ceil(cell * 1.25 * resolution);
  const size = cellPx / resolution;
  const width = GLYPHS.length * size;
  const height = SHADES.length * size;
  const canvas = bakeSprite(width, height, resolution, (ctx) => {
    ctx.font = `${font}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    SHADES.forEach((shade, row) => {
      ctx.fillStyle = shade;
      ctx.shadowColor = 'rgba(74, 222, 128, 0.9)';
      ctx.shadowBlur = row === 0 ? glow * resolution : 0;
      GLYPHS.forEach((glyph, column) => {
        ctx.fillText(glyph, (column + 0.5) * size - width / 2, (row + 0.5) * size - height / 2);
      });
    });
  });
  return { canvas, cellPx, size };
}

/** Two depths of falling glyph columns. The glyphs stay in place while the light runs down over them. */
export function matrixRainScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const sprites = createSprites(stage, (resolution) => LAYERS.map((layer) => bakeAtlas(layer, resolution)));
  const pools: Column[][] = LAYERS.map(() => []);
  const randomGlyph = () => Math.floor(rng() * GLYPHS.length);

  const restart = (column: Column, layer: ColumnLayer) => {
    column.speed = layer.speed * (1 + rng() * 1.3);
    column.trail = 8 + Math.floor(rng() * (MAX_TRAIL - 8));
  };
  const creators = LAYERS.map((layer) => () => {
    const column: Column = { head: 0, speed: 0, trail: 0, glyphs: Uint8Array.from({ length: MAX_TRAIL + 1 }, randomGlyph), swapClock: rng() * SWAP_FRAMES };
    restart(column, layer);
    // Anywhere on its way, so the window is full from the start.
    column.head = rng() * (stage.height / layer.cell + column.trail);
    return column;
  });

  return (k) => {
    const atlases = sprites();
    const coverage = coverageFor(stage);
    for (let depth = 0; depth < LAYERS.length; depth += 1) {
      const layer = LAYERS[depth];
      const { canvas, cellPx, size } = atlases[depth];
      const rows = stage.height / layer.cell;
      const count = growPool(pools[depth], Math.ceil(stage.width / layer.cell), creators[depth]);
      ctx.globalAlpha = layer.alpha;
      for (let i = 0; i < count; i += 1) {
        // The golden ratio spreads the columns that are left out evenly.
        if ((i * 0.618034) % 1 >= layer.share * coverage) continue;
        const column = pools[depth][i];
        const { glyphs } = column;
        const before = Math.floor(column.head);
        column.head += column.speed * k;
        const head = Math.floor(column.head);
        for (let row = before + 1; row <= head; row += 1) glyphs[row % glyphs.length] = randomGlyph();
        column.swapClock += k;
        if (column.swapClock >= SWAP_FRAMES) {
          column.swapClock %= SWAP_FRAMES;
          glyphs[Math.floor(rng() * glyphs.length)] = randomGlyph();
        }
        if (head - column.trail > rows) {
          restart(column, layer);
          column.head = -rng() * rows * 0.4;
          continue;
        }
        if (!canvas) continue;

        const x = (i + 0.5) * layer.cell - size / 2;
        const last = Math.max(0, head - column.trail + 1);
        const glowing = stage.pulse.beat > 0.05 ? BEAT_GLYPHS : 0;
        for (let row = Math.min(head, Math.ceil(rows)); row >= last; row -= 1) {
          // `head` itself is white; the rest fades with its distance to the moving head.
          const fade = (column.head - row) / column.trail;
          const shade = row === head ? 0 : Math.min(SHADES.length - 1, 1 + Math.floor(fade * (SHADES.length - 1)));
          const glyph = glyphs[row % glyphs.length];
          ctx.drawImage(canvas, glyph * cellPx, shade * cellPx, cellPx, cellPx, x, (row + 0.5) * layer.cell - size / 2, size, size);
          if (head - row >= glowing) continue;
          ctx.globalAlpha = layer.alpha * stage.pulse.beat * (0.7 - (head - row) * 0.2);
          ctx.drawImage(canvas, glyph * cellPx, 0, cellPx, cellPx, x, (row + 0.5) * layer.cell - size / 2, size, size);
          ctx.globalAlpha = layer.alpha;
        }
      }
    }
    ctx.globalAlpha = 1;
  };
}
