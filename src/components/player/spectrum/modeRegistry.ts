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
export const LEGACY_MODE_MAP: Readonly<Record<string, string>> = {
  anime_circle: 'synthwave',
  circular: 'analyzer',
  lissajous: 'stereo_split',
};

export function isVisualizerMode(value: unknown): value is VisualizerMode {
  return typeof value === 'string' && (VISUALIZER_MODES as readonly string[]).includes(value);
}

/** A saved mode id → a current mode: valid ids stay, legacy ids migrate, anything else is `undefined`. */
export function parseVisualizerMode(raw: string): VisualizerMode | undefined {
  if (isVisualizerMode(raw)) return raw;
  const migrated = Object.hasOwn(LEGACY_MODE_MAP, raw) ? LEGACY_MODE_MAP[raw] : undefined;
  return isVisualizerMode(migrated) ? migrated : undefined;
}

export function nextVisualizerMode(mode: VisualizerMode): VisualizerMode {
  return VISUALIZER_MODES[(VISUALIZER_MODES.indexOf(mode) + 1) % VISUALIZER_MODES.length];
}
