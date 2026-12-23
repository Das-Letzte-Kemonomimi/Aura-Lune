import { type AmbienceScene, type AmbienceStage } from './stage';

interface NeonDrop {
  x: number;
  y: number;
  length: number;
  speed: number;
  color: string;
  width: number;
}

/** Slanted neon raindrops. */
export function neonRainScene(stage: AmbienceStage): AmbienceScene {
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
