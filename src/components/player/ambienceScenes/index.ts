import type { AmbienceMode } from '../ambienceModes';
import { embersScene } from './embers';
import { firefliesScene } from './fireflies';
import { matrixRainScene } from './matrixRain';
import { meteorShowerScene } from './meteorShower';
import { momijiScene } from './momiji';
import { neonRainScene } from './neonRain';
import { sakuraScene } from './sakura';
import { snowScene } from './snow';
import type { AmbienceScene, AmbienceStage } from './stage';

export type { AmbienceScene, AmbienceStage } from './stage';

const SCENES: Record<Exclude<AmbienceMode, 'off'>, (stage: AmbienceStage) => AmbienceScene> = {
  sakura: sakuraScene,
  neon_rain: neonRainScene,
  fireflies: firefliesScene,
  snow: snowScene,
  meteor_shower: meteorShowerScene,
  matrix_rain: matrixRainScene,
  momiji: momijiScene,
  embers: embersScene,
};

/** Builds the particles of one effect only. The caller clears the canvas before each frame. */
export function createAmbienceScene(mode: Exclude<AmbienceMode, 'off'>, stage: AmbienceStage): AmbienceScene {
  return SCENES[mode](stage);
}
