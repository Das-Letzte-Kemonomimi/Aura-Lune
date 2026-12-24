import { parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import type { Tone } from '../ui';
import type { VuTheme } from './vuMeterMath';

/** Backlight themes: short label, full name and the tone of the pressed chip on the meter. */
export const VU_THEME_CHIPS: readonly { id: VuTheme; label: string; title: string; tone: Tone }[] = [
  { id: 'amber', label: 'Amber', title: 'Amber 70s', tone: 'amber' },
  { id: 'sakura', label: 'Sakura', title: 'Sakura Glow', tone: 'pink' },
  { id: 'cyber', label: 'Cyan', title: 'Cyber Neon', tone: 'cyan' },
];

/** The VU meter backlight, shared by the player, Full Screen and Settings. Persisted. */
export function useVuTheme() {
  return usePersistedState<VuTheme>('auralune_vumeter_theme', 'sakura', {
    parse: parseOneOf(['amber', 'sakura', 'cyber'] as const),
  });
}
