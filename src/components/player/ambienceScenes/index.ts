import type { AmbienceMode } from '../ambienceModes';
import { auroraScene } from './aurora';
import { bokehScene } from './bokeh';
import { bubblesScene } from './bubbles';
import { butterfliesScene } from './butterflies';
import { embersScene } from './embers';
import { feathersScene } from './feathers';
import { firefliesScene } from './fireflies';
import { fireworksScene } from './fireworks';
import { lanternsScene } from './lanterns';
import { matrixRainScene } from './matrixRain';
import { meteorShowerScene } from './meteorShower';
import { momijiScene } from './momiji';
import { neonRainScene } from './neonRain';
import { rainScene } from './rain';
import { sakuraScene } from './sakura';
import { snowScene } from './snow';
import type { AmbienceScene, AmbienceStage } from './stage';

const SCENES: Record<Exclude<AmbienceMode, 'off'>, (stage: AmbienceStage) => AmbienceScene> = {
  sakura: sakuraScene,
  neon_rain: neonRainScene,
  fireflies: firefliesScene,
  snow: snowScene,
  meteor_shower: meteorShowerScene,
  matrix_rain: matrixRainScene,
  momiji: momijiScene,
  embers: embersScene,
  rain: rainScene,
  lanterns: lanternsScene,
  butterflies: butterfliesScene,
  bubbles: bubblesScene,
  feathers: feathersScene,
  fireworks: fireworksScene,
  aurora: auroraScene,
  bokeh: bokehScene,
};

/** Builds the particles of one effect only. The caller clears the canvas before each frame. */
export function createAmbienceScene(mode: Exclude<AmbienceMode, 'off'>, stage: AmbienceStage): AmbienceScene {
  const drawScene = SCENES[mode](stage);
  return (k) => {
    drawScene(k);
    const { ctx, resolution } = stage;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(resolution, 0, 0, resolution, 0, 0);
  };
}
