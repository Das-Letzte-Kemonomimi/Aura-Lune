import { usePersistedState } from '../../hooks/usePersistedState';

/** How many seconds of the track the DJ wave shows at once, from the closest zoom to the whole track. */
export const WAVEFORM_ZOOMS = [8, 16, 32, 'full'] as const;
export type WaveformZoom = (typeof WAVEFORM_ZOOMS)[number];

const parseZoom = (raw: string): WaveformZoom | undefined => WAVEFORM_ZOOMS.find((zoom) => String(zoom) === raw);

/** The next zoom in this direction, or null at the end of the scale. */
export function nextZoom(zoom: WaveformZoom, direction: 'in' | 'out'): WaveformZoom | null {
  return WAVEFORM_ZOOMS[WAVEFORM_ZOOMS.indexOf(zoom) + (direction === 'in' ? -1 : 1)] ?? null;
}

/** The zoom of the DJ wave, shared by the player and Full Screen. */
export function useWaveformZoom() {
  return usePersistedState<WaveformZoom>('auralune_waveform_zoom', 16, { parse: parseZoom });
}
