import { useCallback, useEffect, useRef, useState } from 'react';
import { type Language, loadLocale } from '../i18n';
import { setSetting } from '../api/settings';
import { errorMessage } from '../api/ipc';

/** The UI language: English until the saved choice is restored or the listener picks another. */
export function useLanguage() {
  const [language, setLanguage] = useState<Language>('en');
  const pickedRef = useRef<Language | null>(null);

  // Fonts pick Japanese or Chinese glyph shapes by `lang`, and screen readers pick a voice.
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  /** A listener's choice: saved, and shown once its dictionary has loaded. */
  const changeLanguage = useCallback((next: Language) => {
    pickedRef.current = next;
    setSetting('app_language', next).catch((e: unknown) =>
      console.warn('Failed to save app_language:', errorMessage(e)),
    );
    void loadLocale(next).then(() => {
      if (pickedRef.current === next) setLanguage(next);
    });
  }, []);

  /** `setLanguage` only shows an already loaded language (startup restore). */
  return { language, setLanguage, changeLanguage };
}
