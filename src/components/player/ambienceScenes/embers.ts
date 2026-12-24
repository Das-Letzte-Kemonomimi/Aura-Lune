import { countFor, growPool } from './detail';
import { glowPainter, type AmbienceScene, type AmbienceStage } from './stage';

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

/** Sparks that rise from below. */
export function embersScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const drawGlow = glowPainter(ctx);
  const emberColorPairs = [
    { core: 'rgba(255, 255, 255, 0.95)', glow: 'rgba(239, 68, 68, 0.85)' },
    { core: 'rgba(254, 240, 138, 0.95)', glow: 'rgba(249, 115, 22, 0.80)' },
    { core: 'rgba(254, 215, 170, 0.95)', glow: 'rgba(225, 29, 72, 0.75)' },
    { core: 'rgba(253, 186, 116, 0.95)', glow: 'rgba(234, 88, 12, 0.80)' },
  ];

  const embers: Ember[] = [];
  const createEmber = (): Ember => {
    const c = emberColorPairs[Math.floor(rng() * emberColorPairs.length)];
    return {
      x: rng() * stage.width,
      y: stage.height + rng() * 50,
      radius: 1.2 + rng() * 2.2,
      speedY: 0.8 + rng() * 1.5,
      speedX: (rng() - 0.5) * 0.4,
      sway: rng() * Math.PI * 2,
      swaySpeed: 0.02 + rng() * 0.03,
      phase: rng() * Math.PI * 2,
      pulseSpeed: 0.03 + rng() * 0.04,
      coreColor: c.core,
      glowColor: c.glow,
    };
  };
  let tick = 0;

  return (k) => {
    tick += k;
    const wind = Math.sin(tick * 0.012) * 0.5;
    const count = growPool(embers, countFor(stage, 42), createEmber);
    for (let i = 0; i < count; i += 1) {
      const e = embers[i];
      e.y -= e.speedY * k; // Sparks rise upwards
      e.sway += e.swaySpeed * k;
      e.x += (Math.sin(e.sway) * 0.6 + e.speedX + wind) * k;
      e.phase += e.pulseSpeed * k;

      if (e.y < -30) {
        e.y = stage.height + 10 + rng() * 30;
        e.x = rng() * stage.width;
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
