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

/** The waveform style, shared by the player and Full Screen. */
export function useWaveformStyle() {
  return usePersistedState<WaveformStyle>('auralune_waveform_style', 'mirror', { parse: parseOneOf(WAVEFORM_STYLES) });
}
