import type { VisualizerMode } from './modeRegistry';
import { createAnalyzer, createFireAnalyzer } from './modes/analyzer';
import { createBars, createMirrored, createRetroBars, createWave } from './modes/classic';
import { createFeedbackWarp } from './modes/feedback';
import { createFerrofluid } from './modes/ferrofluid';
import { createFoxRun } from './modes/foxRun';
import { createAquaGlass } from './modes/glass';
import { createGreatWave } from './modes/greatWave';
import { createGlowLine, createRidgeline } from './modes/lines';
import { createLoudnessMeter } from './modes/loudness';
import { createLedMatrix } from './modes/matrix';
import { createNeonCity } from './modes/neonCity';
import { createOscilloscope } from './modes/oscilloscope';
import { createPlasma } from './modes/plasma';
import { createSparks } from './modes/sparks';
import { createSpectrogram } from './modes/spectrogram';
import { createStarfield } from './modes/starfield';
import { createPeakMeter, createStereoSplit } from './modes/stereo';
import { createSynthwave } from './modes/synthwave';
import type { CreateDrawer, Drawer, VisualizerStage } from './visualizer';

/** A mode at work. */
export interface Visualizer {
  draw: Drawer;
  /** Runs after `draw` without the clip to the frame, so it can paint above and beside it. */
  spill?: () => void;
}

const DRAWERS: Record<Exclude<VisualizerMode, 'particles'>, CreateDrawer> = {
  bars: createBars,
  analyzer: createAnalyzer,
  neon_city: createNeonCity,
  fox_run: createFoxRun,
  great_wave: createGreatWave,
  ferrofluid: createFerrofluid,
  fire_analyzer: createFireAnalyzer,
  retro_bars: createRetroBars,
  led_matrix: createLedMatrix,
  mirrored: createMirrored,
  stereo_split: createStereoSplit,
  peak_meter: createPeakMeter,
  loudness_meter: createLoudnessMeter,
  wave: createWave,
  glow_line: createGlowLine,
  oscilloscope: createOscilloscope,
  ridgeline: createRidgeline,
  spectrogram: createSpectrogram,
  synthwave: createSynthwave,
  aqua_bars: createAquaGlass,
  feedback_warp: createFeedbackWarp,
  plasma: createPlasma,
  starfield: createStarfield,
};

export function createVisualizer(mode: VisualizerMode, stage: VisualizerStage): Visualizer {
  return mode === 'particles' ? createSparks(stage) : { draw: DRAWERS[mode](stage) };
}
