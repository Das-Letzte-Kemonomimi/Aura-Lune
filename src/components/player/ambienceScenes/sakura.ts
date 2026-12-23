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
