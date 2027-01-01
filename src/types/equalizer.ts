export type EqualizerPresetCategory = 'basic' | 'genre' | 'voice' | 'headphone';

export interface EqualizerPreset {
  /** Stable kebab-case key: select and localise by this, never by `name`. */
  id: string;
  /** English fallback text from the backend. */
  name: string;
  /** Gallery group. `autoeq` marks a headphone profile applied this session (frontend only). */
  category: EqualizerPresetCategory | 'autoeq';
  bands: number[];
  /** EQ preamp cut (dB) that goes with the bands. Set for AutoEQ profiles; built-in presets use 0. */
  preampDb?: number;
}

/** All ten bands at 0 dB. */
export const FLAT_EQ_BANDS: number[] = new Array<number>(10).fill(0);

export const EQUALIZER_BANDS = [
  { freq: '31 Hz', short: '31', label: 'Sub-bass' },
  { freq: '62 Hz', short: '62', label: 'Bass' },
  { freq: '125 Hz', short: '125', label: 'Mid-bass' },
  { freq: '250 Hz', short: '250', label: 'Low Mids' },
  { freq: '500 Hz', short: '500', label: 'Mids' },
  { freq: '1 kHz', short: '1k', label: 'Upper Mids' },
  { freq: '2 kHz', short: '2k', label: 'Presence' },
  { freq: '4 kHz', short: '4k', label: 'Treble' },
  { freq: '8 kHz', short: '8k', label: 'High Treble' },
  { freq: '16 kHz', short: '16k', label: 'Air' },
];
