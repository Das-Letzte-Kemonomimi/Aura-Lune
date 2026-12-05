import { useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { FONT_SIZE_DEFAULT, FONT_SIZE_KEY, UI_FONT_KEY, parseFontSize } from '../utils/typography';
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

/** Installed family for UI text, empty for the default. Persisted across sessions. */
export function useUiFont() {
  return usePersistedState<string>(UI_FONT_KEY, '', { parse: (raw) => raw });
}

/** Installed font families, loaded on mount. Empty while loading or when they cannot be listed. */
export function useSystemFonts(): string[] {
  const [fonts, setFonts] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    invoke<string[]>('list_system_fonts')
      .then((families) => {
        if (!cancelled && Array.isArray(families)) setFonts(families);
      })
      .catch((e: unknown) => console.warn('Could not list fonts:', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, []);
  return fonts;
}
