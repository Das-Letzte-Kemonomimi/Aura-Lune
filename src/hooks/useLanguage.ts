import { useEffect, useRef, useState } from 'react';
import { isSupportedLanguage, type Language, loadLocale } from '../i18n';
import { restoreSetting, saveSetting } from '../api/settings';
import { useStableCallback } from './useStableCallback';

/** The UI language: English until the saved choice is restored or the listener picks another. */
export function useLanguage() {
  const [language, setLanguage] = useState<Language>('en');
  const pickedRef = useRef<Language | null>(null);

  // Fonts pick Japanese or Chinese glyph shapes by `lang`, and screen readers pick a voice.
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  /** Shows a language once its dictionary has loaded, unless another was asked for meanwhile. */
  const showLanguage = async (next: Language) => {
    pickedRef.current = next;
    await loadLocale(next);
    if (pickedRef.current === next) setLanguage(next);
  };

  /** A listener's choice, which is saved. */
  const changeLanguage = useStableCallback((next: Language) => {
    void saveSetting('app_language', next);
    void showLanguage(next);
  });

  /** Shows the saved language; resolves once its dictionary has loaded. */
  const restoreLanguage = useStableCallback(() =>
    restoreSetting('app_language', (saved) =>
      pickedRef.current === null && isSupportedLanguage(saved) ? showLanguage(saved) : undefined,
    ),
  );

  return { language, changeLanguage, restoreLanguage };
}
