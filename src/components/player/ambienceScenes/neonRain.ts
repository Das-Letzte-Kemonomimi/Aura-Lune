import { countFor, growPool } from './detail';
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
  const { ctx, rng } = stage;
  const neonColors = [
    'rgba(6, 182, 212, 0.85)', // Cyan
    'rgba(168, 85, 247, 0.80)', // Purple
    'rgba(244, 63, 94, 0.75)', // Pink
  ];

  const drops: NeonDrop[] = [];
  const createDrop = (): NeonDrop => ({
    x: rng() * stage.width,
    y: rng() * stage.height,
    length: 18 + rng() * 26,
    speed: 12 + rng() * 14,
    color: neonColors[Math.floor(rng() * neonColors.length)],
    width: 1 + rng() * 1.5,
  });

  return (k) => {
    ctx.lineCap = 'round';
    const count = growPool(drops, countFor(stage, 48), createDrop);
    for (let i = 0; i < count; i += 1) {
      const d = drops[i];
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
        d.x = rng() * stage.width;
      }
    }
  };
}
