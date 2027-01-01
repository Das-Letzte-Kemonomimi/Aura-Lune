/** The visualizer modes in click-to-cycle order, and how saved (also legacy) mode ids are read. */

export const VISUALIZER_MODES = [
  'bars',
  'analyzer',
  'neon_city',
  'fox_run',
  'great_wave',
  'ferrofluid',
  'fire_analyzer',
  'particles',
  'retro_bars',
  'led_matrix',
  'mirrored',
  'stereo_split',
  'peak_meter',
  'loudness_meter',
  'wave',
  'glow_line',
  'oscilloscope',
  'ridgeline',
  'spectrogram',
  'synthwave',
  'aqua_bars',
  'feedback_warp',
  'plasma',
  'starfield',
] as const;

export type VisualizerMode = (typeof VISUALIZER_MODES)[number];

export const DEFAULT_VISUALIZER_MODE: VisualizerMode = 'bars';

/** Removed radial/XY modes and the wide-strip mode that replaced each of them. */
const LEGACY_MODES = new Map<string, VisualizerMode>([
  ['anime_circle', 'synthwave'],
  ['circular', 'analyzer'],
  ['lissajous', 'stereo_split'],
]);

/** A saved mode id → a current mode: valid ids stay, legacy ids migrate, anything else is `undefined`. */
export function parseVisualizerMode(raw: string): VisualizerMode | undefined {
  return VISUALIZER_MODES.find((mode) => mode === raw) ?? LEGACY_MODES.get(raw);
}

export function nextVisualizerMode(mode: VisualizerMode): VisualizerMode {
  return VISUALIZER_MODES[(VISUALIZER_MODES.indexOf(mode) + 1) % VISUALIZER_MODES.length];
}
