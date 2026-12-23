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
