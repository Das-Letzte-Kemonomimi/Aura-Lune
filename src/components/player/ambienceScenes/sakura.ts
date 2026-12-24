import { countFor, growPool } from './detail';
import { type AmbienceScene, type AmbienceStage } from './stage';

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

/** Cherry petals in a slow wind. */
export function sakuraScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const petalColors = [
    'rgba(255, 183, 197, 0.75)',
    'rgba(244, 114, 182, 0.70)',
    'rgba(251, 207, 232, 0.80)',
    'rgba(253, 232, 240, 0.85)',
  ];

  const petals: Petal[] = [];
  const createPetal = (): Petal => ({
    x: rng() * stage.width,
    y: rng() * stage.height - stage.height,
    size: 9 + rng() * 8,
    speedY: 0.9 + rng() * 1.4,
    speedX: 0.4 + rng() * 0.9,
    angle: rng() * Math.PI * 2,
    angleSpeed: 0.01 + rng() * 0.02,
    flip: rng() * Math.PI,
    flipSpeed: 0.015 + rng() * 0.03,
    color: petalColors[Math.floor(rng() * petalColors.length)],
  });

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
    const count = growPool(petals, countFor(stage, 36), createPetal);
    for (let i = 0; i < count; i += 1) {
      const p = petals[i];
      p.y += p.speedY * k;
      p.x += (p.speedX + wind) * k;
      p.angle += p.angleSpeed * k;
      p.flip += p.flipSpeed * k;

      if (p.y > stage.height + 20) {
        p.y = -20;
        p.x = rng() * stage.width;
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
