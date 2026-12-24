import { parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import type { Translations } from '../../i18n';

export const WAVEFORM_STYLES = ['mirror', 'smooth', 'bars', 'scrolling'] as const;
export type WaveformStyle = (typeof WAVEFORM_STYLES)[number];

/** Display name of each style. */
export const WAVEFORM_STYLE_NAMES: Record<WaveformStyle, (loc: Translations) => string> = {
  mirror: (loc) => loc.waveform.styleMirror,
  smooth: (loc) => loc.waveform.styleSmooth,
  bars: (loc) => loc.waveform.styleBars,
  scrolling: (loc) => loc.waveform.styleScrolling,
};

/** The waveform style, shared by the player and Full Screen. `initial` applies while nothing is saved. */
export function useWaveformStyle(initial: WaveformStyle = 'mirror') {
  return usePersistedState<WaveformStyle>('auralune_waveform_style', initial, { parse: parseOneOf(WAVEFORM_STYLES) });
}
