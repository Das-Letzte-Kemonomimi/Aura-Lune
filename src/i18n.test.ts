// @vitest-environment node
import { describe, it, expect } from 'vitest';
import en from './locales/en.json';
import fi from './locales/fi.json';
import { supportedLanguages, getTranslations, loadLocale, hasLoadedLocale, type Language, type Translations } from './i18n';

const files = import.meta.glob<{ default: Translations }>('./locales/*.json', { eager: true });
const translations = Object.fromEntries(
  Object.entries(files).map(([path, mod]) => [path.slice('./locales/'.length, -'.json'.length), mod.default]),
) as Record<Language, Translations>;
const codes: Language[] = supportedLanguages.map((l) => l.code);
const others = codes.filter((code) => code !== 'en');

describe('i18n Localization & Translation Parity', () => {
  it('has a dictionary for every registered language and no unregistered ones', () => {
    expect(Object.keys(translations).sort()).toEqual([...codes].sort());
  });

  it('gives every language a unique code, a label and a flag', () => {
    expect(new Set(codes).size).toBe(codes.length);
    for (const lang of supportedLanguages) {
      expect(lang.label.trim().length).toBeGreaterThan(0);
      expect(lang.flag.trim().length).toBeGreaterThan(0);
    }
  });

  it('guarantees exact key parity and non-empty strings between en and other languages', () => {
    const enDict = translations.en;

    // Helper to recursively assert that all keys in reference object exist in target
    function assertDeepKeyParity(
      refObj: Record<string, any>,
      targetObj: Record<string, any>,
      lang: string,
      path: string = ''
    ) {
      for (const key of Object.keys(refObj)) {
        const currentPath = path ? `${path}.${key}` : key;
        const refVal = refObj[key];
        const targetVal = targetObj[key];

        expect(targetVal, `[${lang}] Missing key at path '${currentPath}'`).toBeDefined();

        if (typeof refVal === 'object' && refVal !== null) {
          expect(
            typeof targetVal,
            `[${lang}] Type mismatch at '${currentPath}'. Expected object.`
          ).toBe('object');
          assertDeepKeyParity(refVal, targetVal, lang, currentPath);
        } else if (typeof refVal === 'string') {
          expect(
            typeof targetVal,
            `[${lang}] Type mismatch at '${currentPath}'. Expected string.`
          ).toBe('string');
          expect(
            targetVal.trim().length,
            `[${lang}] Empty string translation at '${currentPath}'`
          ).toBeGreaterThan(0);

          // Verify placeholder consistency (e.g. {0}, {1})
          const refPlaceholders = refVal.match(/\{\d+\}/g) || [];
          for (const ph of refPlaceholders) {
            expect(
              targetVal.includes(ph),
              `[${lang}] Missing placeholder '${ph}' at '${currentPath}'. Target: "${targetVal}"`
            ).toBe(true);
          }
        }
      }
    }

    for (const lang of others) {
      assertDeepKeyParity(enDict, translations[lang], lang);
    }
  });

  it('falls back to English when an unknown or unloaded language is requested', () => {
    const fallback = getTranslations('unknown' as any);
    expect(fallback).toBe(en);
  });

  it('lazily loads and caches non-English locales on demand', async () => {
    expect(hasLoadedLocale('en')).toBe(true);
    expect(hasLoadedLocale('fi')).toBe(false);
    expect(getTranslations('fi')).toBe(en);

    const loadedFi = await loadLocale('fi');
    expect(loadedFi).toEqual(fi);
    expect(hasLoadedLocale('fi')).toBe(true);
    expect(getTranslations('fi')).toEqual(fi);

    const cachedFi = await loadLocale('fi');
    expect(cachedFi).toBe(loadedFi);
  });
});
