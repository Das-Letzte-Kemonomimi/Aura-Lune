import { countFor, growPool } from './detail';
import { createScatter, DEPTH_LAYERS, layerCount, type DepthLayer } from './motion';
import type { AmbienceStage } from './stage';

/**
 * The particles of a scene, sorted into the depth layers and spread over the window from the start.
 * `base` is their number at 1080p. The returned function visits the ones to show now, back to front;
 * `depth` is the index in `DEPTH_LAYERS`.
 */
export function createField<T>(
  stage: AmbienceStage,
  base: number,
  create: (layer: DepthLayer, x: number, y: number) => T,
): (visit: (particle: T, layer: DepthLayer, depth: number) => void) => void {
  const layers = DEPTH_LAYERS.map((layer) => {
    const pool: T[] = [];
    const scatter = createScatter(stage.rng);
    const add = () => {
      const { x, y } = scatter(pool.length, stage.width, stage.height);
      return create(layer, x, y);
    };
    return { layer, pool, add };
  });

  return (visit) => {
    const total = countFor(stage, base);
    for (let depth = 0; depth < layers.length; depth += 1) {
      const { layer, pool, add } = layers[depth];
      const count = growPool(pool, layerCount(total, layer), add);
      for (let i = 0; i < count; i += 1) visit(pool[i], layer, depth);
    }
  };
}
