import { parseBoolean, parseOneOf, usePersistedState } from '../../hooks/usePersistedState';
import type { Translations } from '../../i18n';

export const DESKTOP_LYRICS_FONT_SIZES = ['sm', 'md', 'lg'] as const;
export type DesktopLyricsFontSize = (typeof DESKTOP_LYRICS_FONT_SIZES)[number];
export const DESKTOP_LYRICS_OPACITIES = ['low', 'med', 'high'] as const;
export type DesktopLyricsOpacity = (typeof DESKTOP_LYRICS_OPACITIES)[number];

export const desktopLyricsFontSizeName = (loc: Translations, size: DesktopLyricsFontSize): string =>
  ({ sm: loc.desktopOverlay.sizeSmall, md: loc.desktopOverlay.sizeMedium, lg: loc.desktopOverlay.sizeLarge })[size];

export const desktopLyricsOpacityName = (loc: Translations, level: DesktopLyricsOpacity): string =>
  ({ low: loc.desktopOverlay.backgroundLow, med: loc.desktopOverlay.backgroundMedium, high: loc.desktopOverlay.backgroundHigh })[level];

/** Text size, background and position lock of the floating lyrics, shared with Settings. Persisted. */
export function useDesktopLyricsLook() {
  const [fontSize, setFontSize] = usePersistedState<DesktopLyricsFontSize>('auralune_desktop_lyrics_font_size', 'md', {
    parse: parseOneOf(DESKTOP_LYRICS_FONT_SIZES),
  });
  const [opacityLevel, setOpacityLevel] = usePersistedState<DesktopLyricsOpacity>('auralune_desktop_lyrics_opacity', 'med', {
    parse: parseOneOf(DESKTOP_LYRICS_OPACITIES),
  });
  const [isLocked, setIsLocked] = usePersistedState('auralune_desktop_lyrics_locked', false, { parse: parseBoolean });
  return { fontSize, setFontSize, opacityLevel, setOpacityLevel, isLocked, setIsLocked };
}
