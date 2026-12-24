/** How the music moves a scene; the numbers are 0 to 1. Every scene must look finished at 0. */
export interface AmbiencePulse {
  energy: number;
  /** Jumps up on a beat and fades out. */
  beat: number;
  /** Whether a beat began with this picture. */
  isHit: boolean;
}

/** What a scene draws on. Everything but `ctx` and `rng` can change between two frames. */
export interface AmbienceStage {
  ctx: CanvasRenderingContext2D;
  /** Size in logical units; one unit is 2 CSS pixels. */
  width: number;
  height: number;
  /** Canvas pixels per unit, the scale to bake sprites at. */
  resolution: number;
  /** Particles relative to the count at 1080p; scenes read it through `countFor`. */
  density: number;
  /** Random numbers from 0 to 1. Scenes never call `Math.random`, so tests can repeat a scene. */
  rng: () => number;
  pulse: AmbiencePulse;
}

/** Advances a scene and draws one frame; `k` = elapsed time in 60 Hz frames. */
export type AmbienceScene = (k: number) => void;
