import { useCallback } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { parseBoolean, parseOneOf, usePersistedState } from './usePersistedState';

export interface UseCrossfeedSettingsOptions {
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Headphone crossfeed (bs2b): the saved preset and its two values. */
export function useCrossfeedSettings({ showMessage, loc }: UseCrossfeedSettingsOptions) {
  const [crossfeedEnabled, setCrossfeedEnabled] = usePersistedState<boolean>(
    'auralune_crossfeed_enabled',
    false,
    { parse: parseBoolean },
  );

  const [crossfeedPreset, setCrossfeedPreset] = usePersistedState<'Default' | 'ChuMoy' | 'JanMeier' | 'Custom'>(
    'auralune_crossfeed_preset',
    'Default',
    { parse: parseOneOf(['Default', 'ChuMoy', 'JanMeier', 'Custom'] as const) },
  );

  const [crossfeedFcut, setCrossfeedFcut] = usePersistedState<number>(
    'auralune_crossfeed_fcut',
    700,
    {
      parse: (raw) => {
        const val = parseInt(raw, 10);
        return Number.isFinite(val) && val !== 0 ? val : undefined;
      },
    },
  );

  const [crossfeedFeed, setCrossfeedFeed] = usePersistedState<number>(
    'auralune_crossfeed_feed',
    45,
    {
      parse: (raw) => {
        const val = parseInt(raw, 10);
        return Number.isFinite(val) && val !== 0 ? val : undefined;
      },
    },
  );

  /**
   * Sets and saves crossfeed without a message; answers the values in use. Rejects when that fails.
   * Every preset but Custom brings its own cutoff and feed.
   */
  const applyCrossfeed = useCallback(async (
    enabled: boolean,
    preset: 'Default' | 'ChuMoy' | 'JanMeier' | 'Custom' = crossfeedPreset,
    fcut = crossfeedFcut,
    feed = crossfeedFeed
  ) => {
    let targetFcut = fcut;
    let targetFeed = feed;
    if (preset === 'Default') {
      targetFcut = 700;
      targetFeed = 45;
    } else if (preset === 'ChuMoy') {
      targetFcut = 700;
      targetFeed = 60;
    } else if (preset === 'JanMeier') {
      targetFcut = 650;
      targetFeed = 90;
    }
    await invoke('set_crossfeed_config', {
      config: {
        enabled,
        preset,
        fcut_hz: targetFcut,
        feed_tenth_db: targetFeed,
      },
    });
    setCrossfeedEnabled(enabled);
    setCrossfeedPreset(preset);
    setCrossfeedFcut(targetFcut);
    setCrossfeedFeed(targetFeed);
    return { fcut: targetFcut, feed: targetFeed };
  }, [crossfeedFcut, crossfeedFeed, crossfeedPreset, setCrossfeedEnabled, setCrossfeedFcut, setCrossfeedFeed, setCrossfeedPreset]);

  const handleSetCrossfeed = useCallback(async (
    enabled: boolean,
    preset: 'Default' | 'ChuMoy' | 'JanMeier' | 'Custom',
    fcut?: number,
    feed?: number
  ) => {
    try {
      const applied = await applyCrossfeed(enabled, preset, fcut, feed);
      showMessage(
        enabled
          ? fmt(loc.notifications.crossfeedOn, `${preset} (${applied.fcut}Hz / ${(applied.feed / 10).toFixed(1)}dB)`)
          : loc.notifications.crossfeedOff
      );
      return true;
    } catch (e: unknown) {
      console.error('Failed to update Crossfeed:', errorMessage(e));
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    }
  }, [applyCrossfeed, loc.common.errorPrefix, loc.notifications.crossfeedOff, loc.notifications.crossfeedOn, showMessage]);

  return {
    crossfeedEnabled,
    setCrossfeedEnabled,
    crossfeedPreset,
    setCrossfeedPreset,
    crossfeedFcut,
    setCrossfeedFcut,
    crossfeedFeed,
    setCrossfeedFeed,
    handleSetCrossfeed,
    applyCrossfeed,
  };
}
