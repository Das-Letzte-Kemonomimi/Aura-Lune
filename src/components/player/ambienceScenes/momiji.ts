import { countFor, growPool } from './detail';
import { type AmbienceScene, type AmbienceStage } from './stage';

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

/** Tumbling maple leaves. */
export function momijiScene(stage: AmbienceStage): AmbienceScene {
  const { ctx, rng } = stage;
  const momijiColors = [
    { fill: 'rgba(220, 38, 38, 0.85)', stem: '#7f1d1d' }, // Crimson
    { fill: 'rgba(234, 88, 12, 0.85)', stem: '#9a3412' }, // Red-orange
    { fill: 'rgba(245, 158, 11, 0.85)', stem: '#b45309' }, // Amber
    { fill: 'rgba(185, 28, 28, 0.88)', stem: '#450a0a' }, // Deep Scarlet
  ];

  const momijiLeaves: MomijiLeaf[] = [];
  const createLeaf = (): MomijiLeaf => {
    const col = momijiColors[Math.floor(rng() * momijiColors.length)];
    return {
      x: rng() * stage.width,
      y: rng() * stage.height - stage.height,
      size: 11 + rng() * 10,
      speedY: 0.8 + rng() * 1.3,
      speedX: 0.3 + rng() * 0.7,
      angle: rng() * Math.PI * 2,
      angleSpeed: 0.01 + rng() * 0.025,
      flip: rng() * Math.PI,
      flipSpeed: 0.02 + rng() * 0.035,
      sway: rng() * Math.PI * 2,
      swaySpeed: 0.02 + rng() * 0.03,
      color: col.fill,
      stemColor: col.stem,
    };
  };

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
    const count = growPool(momijiLeaves, countFor(stage, 30), createLeaf);
    for (let i = 0; i < count; i += 1) {
      const m = momijiLeaves[i];
      m.y += m.speedY * k;
      m.sway += m.swaySpeed * k;
      m.x += (Math.sin(m.sway) * 0.8 + m.speedX + wind) * k;
      m.angle += m.angleSpeed * k;
      m.flip += m.flipSpeed * k;

      if (m.y > stage.height + 25) {
        m.y = -25;
        m.x = rng() * stage.width;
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
