import { FONT_SIZE_DEFAULT, FONT_SIZE_KEY, parseFontSize } from '../utils/typography';
import { usePersistedState } from './usePersistedState';

/** Base text size in px. Persisted across sessions. */
export function useFontSize() {
  return usePersistedState<number>(FONT_SIZE_KEY, FONT_SIZE_DEFAULT, { parse: parseFontSize });
}

/** Pixels every text size moves by (0 at the default), for layout numbers that CSS cannot reach. */
export function useFontDelta(): number {
  const [fontSize] = useFontSize();
  return fontSize - FONT_SIZE_DEFAULT;
}
