import type { AmbienceMode } from './ambienceModes';

interface Petal {
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  angle: number;
  angleSpeed: number;
  flip: number;
  flipSpeed: number;
  color: string;
}

interface NeonDrop {
  x: number;
  y: number;
  length: number;
  speed: number;
  color: string;
  width: number;
}

interface Firefly {
  x: number;
  y: number;
  radius: number;
  speedX: number;
  speedY: number;
  phase: number;
  pulseSpeed: number;
  driftAngle: number;
  color: string;
  glowColor: string;
}

interface SnowFlake {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  sway: number;
  swaySpeed: number;
  color: string;
}

interface Meteor {
  x: number;
  y: number;
  length: number;
  speed: number;
  angle: number;
  thickness: number;
  color: string;
  tailColor: string;
  active: boolean;
  cooldown: number;
}

interface Star {
  x: number;
  y: number;
  radius: number;
  phase: number;
  pulseSpeed: number;
  color: string;
}

interface MatrixDrop {
  x: number;
  y: number;
  speed: number;
  chars: string[];
  tickCounter: number;
}

interface MomijiLeaf {
  x: number;
  y: number;
  size: number;
  speedY: number;
  speedX: number;
  angle: number;
  angleSpeed: number;
  flip: number;
  flipSpeed: number;
  sway: number;
  swaySpeed: number;
  color: string;
  stemColor: string;
}

interface Ember {
  x: number;
  y: number;
  radius: number;
  speedY: number;
  speedX: number;
  sway: number;
  swaySpeed: number;
  phase: number;
  pulseSpeed: number;
  coreColor: string;
  glowColor: string;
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

/** What a scene draws on. The size changes with the window. */
export interface AmbienceStage {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
}

/** Advances a scene and draws one frame; `k` = elapsed time in 60 Hz frames. */
export type AmbienceScene = (k: number) => void;

/**
 * Radial glow sprite (colour → transparent), rendered once and blitted with `drawImage` instead of
 * a per-particle `shadowBlur` (a Gaussian blur per draw call).
 */
function createGlowSprite(color: string, size = 64): HTMLCanvasElement | null {
  const sprite = document.createElement('canvas');
  sprite.width = size;
  sprite.height = size;
  const ctx = sprite.getContext('2d');
  if (!ctx) return null;
  const r = size / 2;
  const grad = ctx.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, color);
  grad.addColorStop(0.35, color);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return sprite;
}

/** Draws soft glows from one sprite per colour. */
function glowPainter(ctx: CanvasRenderingContext2D) {
  const sprites = new Map<string, HTMLCanvasElement | null>();
  return (color: string, x: number, y: number, radius: number) => {
    if (!sprites.has(color)) sprites.set(color, createGlowSprite(color));
    const sprite = sprites.get(color);
    if (sprite) ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  };
}

/** Cherry petals in a slow wind. */
function sakuraScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const petalColors = [
    'rgba(255, 183, 197, 0.75)',
    'rgba(244, 114, 182, 0.70)',
    'rgba(251, 207, 232, 0.80)',
    'rgba(253, 232, 240, 0.85)',
  ];

  const petals: Petal[] = Array.from({ length: 36 }, () => ({
    x: Math.random() * stage.width,
    y: Math.random() * stage.height - stage.height,
    size: 9 + Math.random() * 8,
    speedY: 0.9 + Math.random() * 1.4,
    speedX: 0.4 + Math.random() * 0.9,
    angle: Math.random() * Math.PI * 2,
    angleSpeed: 0.01 + Math.random() * 0.02,
    flip: Math.random() * Math.PI,
    flipSpeed: 0.015 + Math.random() * 0.03,
    color: petalColors[Math.floor(Math.random() * petalColors.length)],
  }));

  // Draw a single sakura petal
  const drawPetal = (p: Petal) => {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    ctx.scale(1, Math.sin(p.flip));

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(p.size / 2, -p.size / 2, p.size, -p.size / 4, p.size, 0);
    ctx.bezierCurveTo(p.size, p.size / 4, p.size / 2, p.size / 2, 0, 0);
    ctx.fillStyle = p.color;
    ctx.fill();
    ctx.restore();
  };
  let tick = 0;

  return (k) => {
    tick += k;
    const wind = Math.sin(tick * 0.008) * 0.75;
    for (const p of petals) {
      p.y += p.speedY * k;
      p.x += (p.speedX + wind) * k;
      p.angle += p.angleSpeed * k;
      p.flip += p.flipSpeed * k;

      if (p.y > stage.height + 20) {
        p.y = -20;
        p.x = Math.random() * stage.width;
      }
      if (p.x > stage.width + 20) {
        p.x = -20;
      } else if (p.x < -20) {
        p.x = stage.width + 20;
      }

      drawPetal(p);
    }
  };
}

/** Slanted neon raindrops. */
function neonRainScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const neonColors = [
    'rgba(6, 182, 212, 0.85)', // Cyan
    'rgba(168, 85, 247, 0.80)', // Purple
    'rgba(244, 63, 94, 0.75)', // Pink
  ];

  const drops: NeonDrop[] = Array.from({ length: 48 }, () => ({
    x: Math.random() * stage.width,
    y: Math.random() * stage.height,
    length: 18 + Math.random() * 26,
    speed: 12 + Math.random() * 14,
    color: neonColors[Math.floor(Math.random() * neonColors.length)],
    width: 1 + Math.random() * 1.5,
  }));

  return (k) => {
    ctx.lineCap = 'round';
    for (const d of drops) {
      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - 2, d.y + d.length);
      ctx.strokeStyle = d.color;
      ctx.lineWidth = d.width;
      ctx.stroke();

      d.y += d.speed * k;
      d.x -= 1.2 * k;

      if (d.y > stage.height + 40) {
        d.y = -d.length;
        d.x = Math.random() * stage.width;
      }
    }
  };
}

/** Pulsing lights that drift upwards. */
function firefliesScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const fireflyGlowColors = [
    'rgba(234, 179, 8, 0.55)',
    'rgba(163, 230, 53, 0.50)',
    'rgba(52, 211, 153, 0.45)',
    'rgba(251, 191, 36, 0.55)',
  ];
  const fireflyCoreColors = [
    'rgba(254, 240, 138, 0.95)',
    'rgba(217, 249, 157, 0.95)',
    'rgba(167, 243, 208, 0.95)',
    'rgba(253, 230, 138, 0.95)',
  ];

  const fireflies: Firefly[] = Array.from({ length: 34 }, () => {
    const cIdx = Math.floor(Math.random() * fireflyGlowColors.length);
    return {
      x: Math.random() * stage.width,
      y: Math.random() * stage.height,
      radius: 1.8 + Math.random() * 2.2,
      speedX: (Math.random() - 0.5) * 0.4,
      speedY: 0.25 + Math.random() * 0.45,
      phase: Math.random() * Math.PI * 2,
      pulseSpeed: 0.02 + Math.random() * 0.03,
      driftAngle: Math.random() * Math.PI * 2,
      color: fireflyCoreColors[cIdx],
      glowColor: fireflyGlowColors[cIdx],
    };
  });

  return (k) => {
    for (const f of fireflies) {
      f.y -= f.speedY * k;
      f.driftAngle += 0.015 * k;
      f.x += (Math.sin(f.driftAngle) * 0.55 + f.speedX) * k;
      f.phase += f.pulseSpeed * k;

      if (f.y < -20) {
        f.y = stage.height + 15;
        f.x = Math.random() * stage.width;
      }
      if (f.x > stage.width + 20) {
        f.x = -20;
      } else if (f.x < -20) {
        f.x = stage.width + 20;
      }

      const brightness = Math.max(0.08, (Math.sin(f.phase) + 1) / 2);

      // Outer glow
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.radius * 2.8, 0, Math.PI * 2);
      ctx.fillStyle = f.glowColor;
      ctx.globalAlpha = brightness * 0.65;
      ctx.fill();

      // Bright core
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.radius * 0.9, 0, Math.PI * 2);
      ctx.fillStyle = f.color;
      ctx.globalAlpha = brightness * 0.95;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
}

/** Swaying snowflakes. */
function snowScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const snowColors = [
    'rgba(255, 255, 255, 0.85)',
    'rgba(240, 249, 255, 0.80)',
    'rgba(224, 242, 254, 0.75)',
  ];

  const snowflakes: SnowFlake[] = Array.from({ length: 48 }, () => ({
    x: Math.random() * stage.width,
    y: Math.random() * stage.height,
    radius: 1.2 + Math.random() * 2.6,
    speedY: 0.6 + Math.random() * 1.1,
    speedX: (Math.random() - 0.5) * 0.3,
    sway: Math.random() * Math.PI * 2,
    swaySpeed: 0.015 + Math.random() * 0.025,
    color: snowColors[Math.floor(Math.random() * snowColors.length)],
  }));

  return (k) => {
    for (const s of snowflakes) {
      s.y += s.speedY * k;
      s.sway += s.swaySpeed * k;
      s.x += (Math.sin(s.sway) * 0.65 + s.speedX) * k;

      if (s.y > stage.height + 15) {
        s.y = -10;
        s.x = Math.random() * stage.width;
      }
      if (s.x > stage.width + 15) {
        s.x = -15;
      } else if (s.x < -15) {
        s.x = stage.width + 15;
      }

      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
    }
  };
}

/** Twinkling stars with a meteor now and then. */
function meteorShowerScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const drawGlow = glowPainter(ctx);
  const backgroundStars: Star[] = Array.from({ length: 45 }, () => ({
    x: Math.random() * stage.width,
    y: Math.random() * stage.height,
    radius: 0.8 + Math.random() * 1.8,
    phase: Math.random() * Math.PI * 2,
    pulseSpeed: 0.015 + Math.random() * 0.03,
    color: Math.random() > 0.4 ? 'rgba(255, 255, 255, 0.9)' : 'rgba(167, 139, 250, 0.85)',
  }));

  const meteors: Meteor[] = Array.from({ length: 5 }, () => ({
    x: Math.random() * stage.width,
    y: -50,
    length: 60 + Math.random() * 80,
    speed: 14 + Math.random() * 10,
    angle: Math.PI / 4 + (Math.random() - 0.5) * 0.2, // ~45 deg
    thickness: 1.5 + Math.random() * 1.5,
    color: 'rgba(255, 255, 255, 0.95)',
    tailColor: Math.random() > 0.5 ? 'rgba(139, 92, 246, 0.7)' : 'rgba(56, 189, 248, 0.7)',
    active: false,
    cooldown: Math.floor(Math.random() * 120),
  }));

  return (k) => {
    // Star background
    for (const s of backgroundStars) {
      s.phase += s.pulseSpeed * k;
      ctx.globalAlpha = 0.3 + (Math.sin(s.phase) + 1) * 0.35;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Falling meteors
    for (const m of meteors) {
      if (!m.active) {
        m.cooldown -= k;
        if (m.cooldown <= 0) {
          m.active = true;
          m.x = Math.random() * stage.width * 1.2 - stage.width * 0.2;
          m.y = -40;
          m.cooldown = 80 + Math.floor(Math.random() * 150);
        }
        continue;
      }

      const dx = Math.cos(m.angle) * m.length;
      const dy = Math.sin(m.angle) * m.length;

      const grad = ctx.createLinearGradient(m.x, m.y, m.x - dx, m.y - dy);
      grad.addColorStop(0, m.color);
      grad.addColorStop(0.3, m.tailColor);
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(m.x - dx, m.y - dy);
      ctx.strokeStyle = grad;
      ctx.lineWidth = m.thickness;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.restore();

      // Bright dot at the meteor head over a tail-coloured glow sprite
      drawGlow(m.tailColor, m.x, m.y, m.thickness * 1.4 + 8);
      ctx.beginPath();
      ctx.arc(m.x, m.y, m.thickness * 1.4, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      m.x += Math.cos(m.angle) * m.speed * k;
      m.y += Math.sin(m.angle) * m.speed * k;

      if (m.y > stage.height + 100 || m.x > stage.width + 100) {
        m.active = false;
      }
    }
  };
}

/** Tumbling maple leaves. */
function momijiScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const momijiColors = [
    { fill: 'rgba(220, 38, 38, 0.85)', stem: '#7f1d1d' }, // Crimson
    { fill: 'rgba(234, 88, 12, 0.85)', stem: '#9a3412' }, // Red-orange
    { fill: 'rgba(245, 158, 11, 0.85)', stem: '#b45309' }, // Amber
    { fill: 'rgba(185, 28, 28, 0.88)', stem: '#450a0a' }, // Deep Scarlet
  ];

  const momijiLeaves: MomijiLeaf[] = Array.from({ length: 30 }, () => {
    const col = momijiColors[Math.floor(Math.random() * momijiColors.length)];
    return {
      x: Math.random() * stage.width,
      y: Math.random() * stage.height - stage.height,
      size: 11 + Math.random() * 10,
      speedY: 0.8 + Math.random() * 1.3,
      speedX: 0.3 + Math.random() * 0.7,
      angle: Math.random() * Math.PI * 2,
      angleSpeed: 0.01 + Math.random() * 0.025,
      flip: Math.random() * Math.PI,
      flipSpeed: 0.02 + Math.random() * 0.035,
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.02 + Math.random() * 0.03,
      color: col.fill,
      stemColor: col.stem,
    };
  });

  // Draw a 5-lobed maple leaf (Momiji)
  const drawMomiji = (m: MomijiLeaf) => {
    ctx.save();
    ctx.translate(m.x, m.y);
    ctx.rotate(m.angle);
    ctx.scale(1, Math.sin(m.flip));

    const s = m.size;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.6); // Stem
    ctx.lineTo(0, 0);

    // The 5 leaf lobes
    // Central lobe
    ctx.lineTo(-s * 0.25, -s * 0.4);
    ctx.lineTo(-s * 0.15, -s * 0.55);
    ctx.lineTo(0, -s * 0.95);
    ctx.lineTo(s * 0.15, -s * 0.55);
    ctx.lineTo(s * 0.25, -s * 0.4);

    // Left lobe
    ctx.lineTo(-s * 0.65, -s * 0.3);
    ctx.lineTo(-s * 0.5, -s * 0.1);
    ctx.lineTo(-s * 0.8, s * 0.1);

    // Right lobe
    ctx.lineTo(s * 0.8, s * 0.1);
    ctx.lineTo(s * 0.5, -s * 0.1);
    ctx.lineTo(s * 0.65, -s * 0.3);
    ctx.closePath();

    ctx.fillStyle = m.color;
    ctx.fill();
    ctx.strokeStyle = m.stemColor;
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.restore();
  };
  let tick = 0;

  return (k) => {
    tick += k;
    const wind = Math.sin(tick * 0.01) * 1.1;
    for (const m of momijiLeaves) {
      m.y += m.speedY * k;
      m.sway += m.swaySpeed * k;
      m.x += (Math.sin(m.sway) * 0.8 + m.speedX + wind) * k;
      m.angle += m.angleSpeed * k;
      m.flip += m.flipSpeed * k;

      if (m.y > stage.height + 25) {
        m.y = -25;
        m.x = Math.random() * stage.width;
      }
      if (m.x > stage.width + 30) {
        m.x = -30;
      } else if (m.x < -30) {
        m.x = stage.width + 30;
      }

      drawMomiji(m);
    }
  };
}

/** Sparks that rise from below. */
function embersScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const drawGlow = glowPainter(ctx);
  const emberColorPairs = [
    { core: 'rgba(255, 255, 255, 0.95)', glow: 'rgba(239, 68, 68, 0.85)' },
    { core: 'rgba(254, 240, 138, 0.95)', glow: 'rgba(249, 115, 22, 0.80)' },
    { core: 'rgba(254, 215, 170, 0.95)', glow: 'rgba(225, 29, 72, 0.75)' },
    { core: 'rgba(253, 186, 116, 0.95)', glow: 'rgba(234, 88, 12, 0.80)' },
  ];

  const embers: Ember[] = Array.from({ length: 42 }, () => {
    const c = emberColorPairs[Math.floor(Math.random() * emberColorPairs.length)];
    return {
      x: Math.random() * stage.width,
      y: stage.height + Math.random() * 50,
      radius: 1.2 + Math.random() * 2.2,
      speedY: 0.8 + Math.random() * 1.5,
      speedX: (Math.random() - 0.5) * 0.4,
      sway: Math.random() * Math.PI * 2,
      swaySpeed: 0.02 + Math.random() * 0.03,
      phase: Math.random() * Math.PI * 2,
      pulseSpeed: 0.03 + Math.random() * 0.04,
      coreColor: c.core,
      glowColor: c.glow,
    };
  });
  let tick = 0;

  return (k) => {
    tick += k;
    const wind = Math.sin(tick * 0.012) * 0.5;
    for (const e of embers) {
      e.y -= e.speedY * k; // Sparks rise upwards
      e.sway += e.swaySpeed * k;
      e.x += (Math.sin(e.sway) * 0.6 + e.speedX + wind) * k;
      e.phase += e.pulseSpeed * k;

      if (e.y < -30) {
        e.y = stage.height + 10 + Math.random() * 30;
        e.x = Math.random() * stage.width;
      }
      if (e.x > stage.width + 20) {
        e.x = -20;
      } else if (e.x < -20) {
        e.x = stage.width + 20;
      }

      const pulse = (Math.sin(e.phase) + 1) * 0.5;
      const r = Math.max(0.6, e.radius * (0.8 + pulse * 0.4));
      ctx.globalAlpha = 0.5 + pulse * 0.5;
      // Pulsing glow sprite (formerly shadowBlur 8..16) under the bright core
      drawGlow(e.glowColor, e.x, e.y, r + 8 + pulse * 8);
      ctx.beginPath();
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.fillStyle = e.coreColor;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
}

const randomGlyph = () => MATRIX_GLYPHS[Math.floor(Math.random() * MATRIX_GLYPHS.length)];

/** Falling green glyphs, one column every `MATRIX_COLUMN_WIDTH` units. */
function matrixRainScene(stage: AmbienceStage): AmbienceScene {
  const { ctx } = stage;
  const drawGlow = glowPainter(ctx);
  const drops: MatrixDrop[] = [];

  return (k) => {
    // A window that got wider needs more columns.
    while (drops.length < Math.floor(stage.width / MATRIX_COLUMN_WIDTH)) {
      drops.push({
        x: drops.length * MATRIX_COLUMN_WIDTH + MATRIX_COLUMN_WIDTH / 2,
        y: (Math.random() * -stage.height) / 2,
        speed: 3 + Math.random() * 4,
        chars: Array.from({ length: MATRIX_TRAIL_LENGTH }, randomGlyph),
        tickCounter: 0,
      });
    }
    ctx.font = '13px monospace';
    for (const drop of drops) {
      drop.tickCounter += k;
      if (drop.tickCounter >= MATRIX_GLYPH_SWAP_FRAMES) {
        drop.tickCounter %= MATRIX_GLYPH_SWAP_FRAMES;
        // Randomly change one character
        const rIdx = Math.floor(Math.random() * drop.chars.length);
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
        drop.speed = 3 + Math.random() * 4;
      }
    }
  };
}

const SCENES: Record<Exclude<AmbienceMode, 'off'>, (stage: AmbienceStage) => AmbienceScene> = {
  sakura: sakuraScene,
  neon_rain: neonRainScene,
  fireflies: firefliesScene,
  snow: snowScene,
  meteor_shower: meteorShowerScene,
  matrix_rain: matrixRainScene,
  momiji: momijiScene,
  embers: embersScene,
};

/** Builds the particles of one effect only. The caller clears the canvas before each frame. */
export function createAmbienceScene(mode: Exclude<AmbienceMode, 'off'>, stage: AmbienceStage): AmbienceScene {
  return SCENES[mode](stage);
}
