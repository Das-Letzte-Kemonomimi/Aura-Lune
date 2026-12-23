/** Spectrum visualizer modes: registry, drawers and the shared runtime. */
import type { Drawer } from './drawState';
import type { VisualizerMode } from './modeRegistry';
import { drawBars, drawMirrored, drawRetroBars, drawWave } from './modes/classic';
import { drawAnalyzer, drawFireAnalyzer } from './modes/analyzer';
import { drawFerrofluid } from './modes/ferrofluid';
import { drawFoxRun } from './modes/foxRun';
import { drawGreatWave } from './modes/greatWave';
import { drawNeonCity } from './modes/neonCity';
import { drawGlowLine, drawRidgeline } from './modes/lines';
import { drawLoudnessMeter } from './modes/loudness';
import { drawLedMatrix } from './modes/matrix';
import { drawFeedbackWarp } from './modes/feedback';
import { drawAquaGlass } from './modes/glass';
import { drawOscilloscope } from './modes/oscilloscope';
import { drawPlasma } from './modes/plasma';
import { drawParticles, drawSparkSpill, drawSynthwave } from './modes/scenes';
import { drawStarfield } from './modes/starfield';
import { drawSpectrogram } from './modes/spectrogram';
import { drawPeakMeter, drawStereoSplit } from './modes/stereo';

export {
  DEFAULT_VISUALIZER_MODE,
  LEGACY_MODE_MAP,
  VISUALIZER_MODES,
  isVisualizerMode,
  nextVisualizerMode,
  parseVisualizerMode,
  type VisualizerMode,
} from './modeRegistry';
export type { Drawer, SpectrumDrawState } from './drawState';
export { VisualizerRuntime } from './runtime';

export const MODE_DRAWERS: Record<VisualizerMode, Drawer> = {
  bars: drawBars,
  analyzer: drawAnalyzer,
  neon_city: drawNeonCity,
  fox_run: drawFoxRun,
  great_wave: drawGreatWave,
  ferrofluid: drawFerrofluid,
  fire_analyzer: drawFireAnalyzer,
  retro_bars: drawRetroBars,
  led_matrix: drawLedMatrix,
  mirrored: drawMirrored,
  stereo_split: drawStereoSplit,
  peak_meter: drawPeakMeter,
  loudness_meter: drawLoudnessMeter,
  wave: drawWave,
  glow_line: drawGlowLine,
  oscilloscope: drawOscilloscope,
  ridgeline: drawRidgeline,
  spectrogram: drawSpectrogram,
  synthwave: drawSynthwave,
  particles: drawParticles,
  aqua_bars: drawAquaGlass,
  feedback_warp: drawFeedbackWarp,
  plasma: drawPlasma,
  starfield: drawStarfield,
};

/**
 * Optional second pass per mode, run after the clipped drawer in the same frame coordinates but
 * without the frame clip, so it can paint above and beside the visualizer (`spillTop`/`spillX`).
 */
export const SPILL_DRAWERS: Partial<Record<VisualizerMode, Drawer>> = {
  particles: drawSparkSpill,
};
