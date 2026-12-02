/** Spectrum visualizer modes: registry, drawers and the shared runtime. */
import type { Drawer } from './drawState';
import type { VisualizerMode } from './modeRegistry';
import { drawBars, drawMirrored, drawOscilloscope, drawRetroBars, drawWave } from './modes/classic';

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
  retro_bars: drawRetroBars,
  mirrored: drawMirrored,
  wave: drawWave,
  oscilloscope: drawOscilloscope,
};
