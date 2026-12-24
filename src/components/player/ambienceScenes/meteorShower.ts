import { countFor, growPool } from './detail';
import { glowPainter, type AmbienceScene, type AmbienceStage } from './stage';

interface Meteor {
  x: number;
  y: number;
  speed: number;
  angle: number;
  thickness: number;
  tailColor: string;
  /** Gradient along the tail, with the head at the origin. */
  tail: CanvasGradient;
  tailX: number;
  tailY: number;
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

/** Twinkling stars with a meteor now and then. */
export function meteorShowerScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const drawGlow = glowPainter(ctx);
  const backgroundStars: Star[] = [];
  const createStar = (): Star => ({
    x: rng() * stage.width,
    y: rng() * stage.height,
    radius: 0.8 + rng() * 1.8,
    phase: rng() * Math.PI * 2,
    pulseSpeed: 0.015 + rng() * 0.03,
    color: rng() > 0.4 ? 'rgba(255, 255, 255, 0.9)' : 'rgba(167, 139, 250, 0.85)',
  });

  const meteors: Meteor[] = [];
  const createMeteor = (): Meteor => {
    const length = 60 + rng() * 80;
    const angle = Math.PI / 4 + (rng() - 0.5) * 0.2; // ~45 deg
    const tailColor = rng() > 0.5 ? 'rgba(139, 92, 246, 0.7)' : 'rgba(56, 189, 248, 0.7)';
    const tailX = -Math.cos(angle) * length;
    const tailY = -Math.sin(angle) * length;
    const tail = ctx.createLinearGradient(0, 0, tailX, tailY);
    tail.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    tail.addColorStop(0.3, tailColor);
    tail.addColorStop(1, 'rgba(0, 0, 0, 0)');
    return {
      x: rng() * stage.width,
      y: -50,
      speed: 14 + rng() * 10,
      angle,
      thickness: 1.5 + rng() * 1.5,
      tailColor,
      tail,
      tailX,
      tailY,
      active: false,
      cooldown: Math.floor(rng() * 120),
    };
  };

  return (k) => {
    const starCount = growPool(backgroundStars, countFor(stage, 45), createStar);
    const meteorCount = growPool(meteors, countFor(stage, 5), createMeteor);

    // Star background
    for (let i = 0; i < starCount; i += 1) {
      const s = backgroundStars[i];
      s.phase += s.pulseSpeed * k;
      ctx.globalAlpha = 0.3 + (Math.sin(s.phase) + 1) * 0.35;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.fillStyle = s.color;
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Falling meteors
    for (let i = 0; i < meteorCount; i += 1) {
      const m = meteors[i];
      if (!m.active) {
        m.cooldown -= k;
        if (m.cooldown <= 0) {
          m.active = true;
          m.x = rng() * stage.width * 1.2 - stage.width * 0.2;
          m.y = -40;
          m.cooldown = 80 + Math.floor(rng() * 150);
        }
        continue;
      }

      ctx.save();
      ctx.translate(m.x, m.y);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(m.tailX, m.tailY);
      ctx.strokeStyle = m.tail;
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
