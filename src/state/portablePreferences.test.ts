import { describe, expect, it } from 'vitest';
import {
  LOCAL_PREFERENCES,
  SETTINGS_PREFERENCES,
  SOUND_PREFERENCES,
  applyPreferences,
  readPortablePreferences,
} from './portablePreferences';

const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!./portablePreferences.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('portable preferences', () => {
  it('knows every preference the app stores, each once', () => {
    const used = new Set(Object.values(sources).flatMap((code) => code.match(/(?<=['"`])auralune_\w+/g) ?? []));
    const known = [...SETTINGS_PREFERENCES, ...SOUND_PREFERENCES, ...LOCAL_PREFERENCES];
    expect(used.size).toBeGreaterThan(50);
    expect(known.toSorted()).toEqual([...used].toSorted());
  });

  it('reads what was changed and leaves local keys out', () => {
    localStorage.setItem('auralune_ui_scale', '1.2');
    localStorage.setItem('auralune_replaygain_mode', 'album');
    localStorage.setItem('auralune_transcode_last_dir', '/home/me');
    expect(readPortablePreferences()).toEqual({
      settings: { auralune_ui_scale: '1.2' },
      sound: { auralune_replaygain_mode: 'album' },
    });
    localStorage.clear();
  });

  it('skips a preference of an older version that a backup still holds', () => {
    const retired = 'auralune_button_glow_enabled';
    localStorage.setItem(retired, 'true');
    applyPreferences(['settings'], { settings: { [retired]: 'false', auralune_ui_scale: '1.2' }, sound: {} });
    expect(localStorage.getItem('auralune_ui_scale')).toBe('1.2');
    expect(localStorage.getItem(retired)).toBe('true');
    expect(readPortablePreferences().settings).toEqual({ auralune_ui_scale: '1.2' });
    localStorage.clear();
  });
});
