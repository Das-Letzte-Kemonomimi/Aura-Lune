import { parseOneOf, usePersistedState } from '../../hooks/usePersistedState';

export const WAVEFORM_STYLES = ['mirror', 'smooth', 'bars', 'scrolling'] as const;
export type WaveformStyle = (typeof WAVEFORM_STYLES)[number];

/** The waveform style, shared by the player and Full Screen. `initial` applies while nothing is saved. */
export function useWaveformStyle(initial: WaveformStyle = 'mirror') {
  return usePersistedState<WaveformStyle>('auralune_waveform_style', initial, { parse: parseOneOf(WAVEFORM_STYLES) });
}
