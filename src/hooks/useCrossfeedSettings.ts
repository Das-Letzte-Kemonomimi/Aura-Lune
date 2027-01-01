import { invoke } from '../api/ipc';
import type { SoundProfile } from '../types/soundProfiles';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { parseBoolean, parseNonZero, parseOneOf, usePersistedState } from './usePersistedState';
import { useStableCallback } from './useStableCallback';

type CrossfeedPreset = SoundProfile['crossfeed']['preset'];

/** The cutoff and feed a preset brings; Custom keeps the listener's own. */
const PRESETS: Record<CrossfeedPreset, { fcut: number; feed: number } | null> = {
  Default: { fcut: 700, feed: 45 },
  ChuMoy: { fcut: 700, feed: 60 },
  JanMeier: { fcut: 650, feed: 90 },
  Custom: null,
};

/** Headphone crossfeed (bs2b): the saved preset and its two values. */
export function useCrossfeedSettings({ showMessage, loc }: Messenger) {
  const attempt = useAttempt({ showMessage, loc });
  const [crossfeedEnabled, setCrossfeedEnabled] = usePersistedState('auralune_crossfeed_enabled', false, {
    parse: parseBoolean,
  });
  const [crossfeedPreset, setCrossfeedPreset] = usePersistedState<CrossfeedPreset>(
    'auralune_crossfeed_preset',
    'Default',
    { parse: parseOneOf(['Default', 'ChuMoy', 'JanMeier', 'Custom']) },
  );
  const [crossfeedFcut, setCrossfeedFcut] = usePersistedState('auralune_crossfeed_fcut', 700, { parse: parseNonZero });
  const [crossfeedFeed, setCrossfeedFeed] = usePersistedState('auralune_crossfeed_feed', 45, { parse: parseNonZero });

  /** Sets and saves crossfeed without a message; answers the values in use. Rejects when that fails. */
  const applyCrossfeed = useStableCallback(
    async (
      enabled: boolean,
      preset: CrossfeedPreset = crossfeedPreset,
      fcut: number = crossfeedFcut,
      feed: number = crossfeedFeed,
    ) => {
      const applied = PRESETS[preset] ?? { fcut, feed };
      await invoke('set_crossfeed_config', {
        config: { enabled, preset, fcut_hz: applied.fcut, feed_tenth_db: applied.feed },
      });
      setCrossfeedEnabled(enabled);
      setCrossfeedPreset(preset);
      setCrossfeedFcut(applied.fcut);
      setCrossfeedFeed(applied.feed);
      return applied;
    },
  );

  const handleSetCrossfeed = useStableCallback(
    (enabled: boolean, preset: CrossfeedPreset, fcut?: number, feed?: number) =>
      attempt(async () => {
        const applied = await applyCrossfeed(enabled, preset, fcut, feed);
        const values = `${preset} (${applied.fcut}Hz / ${(applied.feed / 10).toFixed(1)}dB)`;
        showMessage(enabled ? fmt(loc.notifications.crossfeedOn, values) : loc.notifications.crossfeedOff);
      }),
  );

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
