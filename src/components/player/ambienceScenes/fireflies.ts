import { countFor, growPool } from './detail';
import { type AmbienceScene, type AmbienceStage } from './stage';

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

/** Pulsing lights that drift upwards. */
export function firefliesScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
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

  const fireflies: Firefly[] = [];
  const createFirefly = (): Firefly => {
    const cIdx = Math.floor(rng() * fireflyGlowColors.length);
    return {
      x: rng() * stage.width,
      y: rng() * stage.height,
      radius: 1.8 + rng() * 2.2,
      speedX: (rng() - 0.5) * 0.4,
      speedY: 0.25 + rng() * 0.45,
      phase: rng() * Math.PI * 2,
      pulseSpeed: 0.02 + rng() * 0.03,
      driftAngle: rng() * Math.PI * 2,
      color: fireflyCoreColors[cIdx],
      glowColor: fireflyGlowColors[cIdx],
    };
  };

  return (k) => {
    const count = growPool(fireflies, countFor(stage, 34), createFirefly);
    for (let i = 0; i < count; i += 1) {
      const f = fireflies[i];
      f.y -= f.speedY * k;
      f.driftAngle += 0.015 * k;
      f.x += (Math.sin(f.driftAngle) * 0.55 + f.speedX) * k;
      f.phase += f.pulseSpeed * k;

      if (f.y < -20) {
        f.y = stage.height + 15;
        f.x = rng() * stage.width;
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
