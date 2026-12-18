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

const en = leaves(translations.en as unknown as Dict);

describe('i18n dictionaries', () => {
  it.each(others)('%s has no keys that English lacks (stale entries)', (lang) => {
    const extra = [...leaves(translations[lang] as unknown as Dict).keys()].filter((k) => !en.has(k));
    expect(extra).toEqual([]);
  });

  it.each(others)('%s uses the same {n} placeholders as English for every message', (lang) => {
    const dict = leaves(translations[lang] as unknown as Dict);
    const mismatched = [...en]
      .filter(([k, v]) => dict.has(k) && placeholders(v) !== placeholders(dict.get(k) ?? ''))
      .map(([k, v]) => `${k}: en {${placeholders(v)}} vs ${lang} {${placeholders(dict.get(k) ?? '')}}`);
    expect(mismatched).toEqual([]);
  });

  // The header and the settings rail have no room to grow: keep these labels short.
  const NAV_KEYS = [
    'nowPlaying', 'library', 'playlists', 'search', 'stemProjects', 'radio', 'dsp', 'export', 'stats', 'downloads', 'recap', 'keyBpmBtn',
    'analysisBtn', 'harmonicDj', 'lyrics', 'desktopLrc', 'effects', 'soundscape', 'miniPlayer', 'queue',
  ] as const;
  const LABEL_BUDGET = 20;

  it.each(codes)('%s keeps header and settings navigation labels short', (lang) => {
    const dict = translations[lang];
    const labels = [
      ...NAV_KEYS.map((key) => [`nav.${key}`, dict.nav[key]]),
      ...Object.entries(dict.settings.nav).map(([key, value]) => [`settings.nav.${key}`, value]),
    ];
    expect(labels.filter(([, value]) => value.length > LABEL_BUDGET)).toEqual([]);
  });
});
