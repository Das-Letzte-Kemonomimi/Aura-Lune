import { growPool } from './detail';
import { glowPainter, type AmbienceScene, type AmbienceStage } from './stage';

interface MatrixDrop {
  x: number;
  y: number;
  speed: number;
  chars: string[];
  tickCounter: number;
}

/** The matrix rain swaps one glyph every 3 frames at 60 Hz. */
const MATRIX_GLYPH_SWAP_FRAMES = 3;
const MATRIX_COLUMN_WIDTH = 16;
const MATRIX_GLYPHS =
  'アカサタナハマヤラワイキシチニヒミリウクスツヌフムユルエケセテネヘメレオコソトノホモヨロヲン0123456789AZX';
const MATRIX_TRAIL_LENGTH = 12;
/** Neon green of the glyphs behind the leading one, fading out. */
const MATRIX_TAIL_STYLES = Array.from(
  { length: MATRIX_TRAIL_LENGTH - 1 },
  (_, i) => `rgba(74, 222, 128, ${Math.max(0.1, 1 - (i + 1) / MATRIX_TRAIL_LENGTH)})`,
);

/** Falling green glyphs, one column every `MATRIX_COLUMN_WIDTH` units. */
export function matrixRainScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const drawGlow = glowPainter(ctx);
  const randomGlyph = () => MATRIX_GLYPHS[Math.floor(rng() * MATRIX_GLYPHS.length)];
  const drops: MatrixDrop[] = [];
  const createDrop = (): MatrixDrop => ({
    x: drops.length * MATRIX_COLUMN_WIDTH + MATRIX_COLUMN_WIDTH / 2,
    y: (rng() * -stage.height) / 2,
    speed: 3 + rng() * 4,
    chars: Array.from({ length: MATRIX_TRAIL_LENGTH }, randomGlyph),
    tickCounter: 0,
  });

  return (k) => {
    // A window that got wider needs more columns.
    const count = growPool(drops, Math.floor(stage.width / MATRIX_COLUMN_WIDTH), createDrop);
    ctx.font = '13px monospace';
    for (let column = 0; column < count; column += 1) {
      const drop = drops[column];
      drop.tickCounter += k;
      if (drop.tickCounter >= MATRIX_GLYPH_SWAP_FRAMES) {
        drop.tickCounter %= MATRIX_GLYPH_SWAP_FRAMES;
        // Randomly change one character
        const rIdx = Math.floor(rng() * drop.chars.length);
        drop.chars[rIdx] = randomGlyph();
      }

      for (let i = 0; i < drop.chars.length; i++) {
        const charY = drop.y - i * 15;
        if (charY < -20 || charY > stage.height + 20) continue;

        if (i === 0) {
          // Leading character: white over a green glow sprite
          drawGlow('rgba(74, 222, 128, 0.9)', drop.x + 6.5, charY - 4.5, 12);
          ctx.fillStyle = '#ffffff';
        } else {
            ctx.fillStyle = MATRIX_TAIL_STYLES[i - 1];
        }
        ctx.fillText(drop.chars[i], drop.x, charY);
      }

      drop.y += drop.speed * k;
      if (drop.y - drop.chars.length * 15 > stage.height) {
        drop.y = -20;
        drop.speed = 3 + rng() * 4;
      }
    }
  };
}
