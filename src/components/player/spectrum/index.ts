/** Spectrum visualizer modes: registry, drawers and the shared runtime. */
import type { Drawer } from './drawState';
import type { VisualizerMode } from './modeRegistry';
import { drawBars, drawMirrored, drawOscilloscope, drawRetroBars, drawWave } from './modes/classic';
import { drawAnalyzer, drawFireAnalyzer } from './modes/analyzer';
import { drawGlowLine, drawRidgeline } from './modes/lines';
import { drawLedMatrix } from './modes/matrix';
import { drawParticles, drawSynthwave } from './modes/scenes';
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
  fire_analyzer: drawFireAnalyzer,
  retro_bars: drawRetroBars,
  led_matrix: drawLedMatrix,
  mirrored: drawMirrored,
  stereo_split: drawStereoSplit,
  peak_meter: drawPeakMeter,
  wave: drawWave,
  glow_line: drawGlowLine,
  oscilloscope: drawOscilloscope,
  ridgeline: drawRidgeline,
  spectrogram: drawSpectrogram,
  synthwave: drawSynthwave,
  particles: drawParticles,
};
