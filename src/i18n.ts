import en from './locales/en.json';

export type Translations = typeof en;

/** The single list of UI languages: `Language`, the selectors and the tests all derive from it. */
export const supportedLanguages = [
  { code: 'en', label: 'English', flag: '🇬🇧' },
  { code: 'pl', label: 'Polski', flag: '🇵🇱' },
  { code: 'de', label: 'Deutsch', flag: '🇩🇪' },
  { code: 'fi', label: 'Suomi', flag: '🇫🇮' },
  { code: 'la', label: 'Latina', flag: '🏛️' },
  { code: 'es', label: 'Español', flag: '🇪🇸' },
  { code: 'pt-BR', label: 'Português (Brasil)', flag: '🇧🇷' },
  { code: 'fr', label: 'Français', flag: '🇫🇷' },
  { code: 'ru', label: 'Русский', flag: '🇷🇺' },
  { code: 'ja', label: '日本語', flag: '🇯🇵' },
  { code: 'zh-CN', label: '简体中文', flag: '🇨🇳' },
] as const;

export type Language = (typeof supportedLanguages)[number]['code'];

const localeCache: Partial<Record<Language, Translations>> = { en };
const pendingLocaleLoads: Partial<Record<Language, Promise<Translations>>> = {};

export function isSupportedLanguage(lang: string | null | undefined): lang is Language {
  return supportedLanguages.some((l) => l.code === lang);
}

export function hasLoadedLocale(lang: Language): boolean {
  return Boolean(localeCache[lang]);
}

type LocaleModule = { default?: Translations } & Translations;

// A `Record` so that a language without a dictionary is a compile error.
const localeLoaders: Record<Exclude<Language, 'en'>, () => Promise<LocaleModule>> = {
  pl: () => import('./locales/pl.json'),
  de: () => import('./locales/de.json'),
  fi: () => import('./locales/fi.json'),
  la: () => import('./locales/la.json'),
  es: () => import('./locales/es.json'),
  'pt-BR': () => import('./locales/pt-BR.json'),
  fr: () => import('./locales/fr.json'),
  ru: () => import('./locales/ru.json'),
  ja: () => import('./locales/ja.json'),
  'zh-CN': () => import('./locales/zh-CN.json'),
};

/** Lazily loads and caches a non-English locale dictionary, falling back to `en`. */
export async function loadLocale(lang: Language): Promise<Translations> {
  const cached = localeCache[lang];
  if (cached) return cached;

  if (!isSupportedLanguage(lang) || lang === 'en') {
    return en;
  }

  const inflight = pendingLocaleLoads[lang];
  if (inflight) return inflight;

  const promise = localeLoaders[lang]()
    .then((mod) => {
      const dict = (mod.default ?? mod) as Translations;
      localeCache[lang] = dict;
      return dict;
    })
    .catch((err) => {
      console.warn(`Failed to load locale '${lang}', falling back to 'en':`, err);
      return en;
    })
    .finally(() => {
      delete pendingLocaleLoads[lang];
    });

  pendingLocaleLoads[lang] = promise;
  return promise;
}

export function getTranslations(lang?: Language): Translations {
  return (lang && localeCache[lang]) || en;
}
