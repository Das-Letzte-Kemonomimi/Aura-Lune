// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { supportedLanguages, type Language, type Translations } from './i18n';

const files = import.meta.glob<{ default: Translations }>('./locales/*.json', { eager: true });
const translations = Object.fromEntries(
  Object.entries(files).map(([path, mod]) => [path.slice('./locales/'.length, -'.json'.length), mod.default]),
) as Record<Language, Translations>;
const codes: Language[] = supportedLanguages.map((l) => l.code);
const others = codes.filter((code) => code !== 'en');

type Dict = { [key: string]: string | Dict };

/** All key paths with text values, e.g. `notifications.playingMsg`. */
function leaves(obj: Dict, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out.set(path, v);
    else for (const [p, s] of leaves(v, path)) out.set(p, s);
  }
  return out;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\d+)\}/g)].map((m) => m[1]).sort().join(',');

const en = leaves(translations.en);

describe('i18n dictionaries', () => {
  it('no language has keys that English lacks (stale entries)', () => {
    const extra = others.flatMap((lang) =>
      [...leaves(translations[lang] as unknown as Dict).keys()].filter((k) => !en.has(k)).map((k) => `${lang}: ${k}`),
    );
    expect(extra).toEqual([]);
  });

  it('every language uses the same {n} placeholders as English for every message', () => {
    const mismatched = others.flatMap((lang) => {
      const dict = leaves(translations[lang]);
      return [...en]
        .filter(([k, v]) => dict.has(k) && placeholders(v) !== placeholders(dict.get(k) ?? ''))
        .map(([k, v]) => `${k}: en {${placeholders(v)}} vs ${lang} {${placeholders(dict.get(k) ?? '')}}`);
    });
    expect(mismatched).toEqual([]);
  });

  // An emoji or glyph that stands in for an icon is drawn with `components/ui/icons` instead.
  it('no text contains an emoji, a glyph used as an icon or a bullet between facts', () => {
    const glyph = /[●✓✔✗✖➕•|]|\p{Extended_Pictographic}/u;
    const found = codes.flatMap((lang) =>
      [...leaves(translations[lang])].filter(([, text]) => glyph.test(text.replace(/[©®™↔]/g, ''))).map(([key, text]) => `${lang} ${key}: ${text}`),
    );
    expect(found).toEqual([]);
  });

  // The header and the settings rail have no room to grow: keep these labels short.
  const NAV_KEYS = [
    'nowPlaying', 'library', 'playlists', 'search', 'stemProjects', 'radio', 'dsp', 'export', 'stats', 'downloads', 'recap', 'keyBpmBtn',
    'analysisBtn', 'harmonicDj', 'lyrics', 'desktopLrc', 'effects', 'soundscape', 'miniPlayer', 'queue',
  ] as const;
  const LABEL_BUDGET = 20;

  it('header and settings navigation labels stay short in every language', () => {
    const tooLong = codes.flatMap((lang) => {
      const dict = translations[lang];
      const labels = [
        ...NAV_KEYS.map((key) => [`nav.${key}`, dict.nav[key]]),
        ...Object.entries(dict.settings.nav).map(([key, value]) => [`settings.nav.${key}`, value]),
      ];
      return labels.filter(([, value]) => value.length > LABEL_BUDGET).map(([key, value]) => `${lang} ${key}: ${value}`);
    });
    expect(tooLong).toEqual([]);
  });
});
