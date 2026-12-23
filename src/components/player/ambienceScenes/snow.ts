import { type AmbienceScene, type AmbienceStage } from './stage';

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

/** Swaying snowflakes. */
export function snowScene(stage: AmbienceStage): AmbienceScene {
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
