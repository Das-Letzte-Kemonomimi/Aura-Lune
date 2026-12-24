import { useState, useEffect, useCallback, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import type { TrackListUpdater } from '../state/trackUpdates';
import type { Translations } from '../i18n';
import { useStableCallback } from './useStableCallback';
import { useAudioDevices } from './useAudioDevices';
import { useCrossfeedSettings } from './useCrossfeedSettings';
import { parseBoolean, usePersistedState } from './usePersistedState';
import { useReplayGainSettings } from './useReplayGainSettings';

export interface UseAudioSettingsOptions {
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
  loadLibrary?: () => Promise<void>;
  updateTracks?: (updater: TrackListUpdater) => void;
}

export function useAudioSettings({
  showMessage,
  loc,
  loadLibrary,
  updateTracks,
}: UseAudioSettingsOptions) {
  const devices = useAudioDevices({ showMessage, loc });
  const replaygain = useReplayGainSettings({ showMessage, loc, loadLibrary, updateTracks });
  const { replaygainMode, replaygainPreAmp, replaygainFallbackGain, replaygainPreventClipping } = replaygain;
  const crossfeed = useCrossfeedSettings({ showMessage, loc });
  const { crossfeedEnabled, crossfeedPreset, crossfeedFcut, crossfeedFeed } = crossfeed;

  // Silence trimming
  const [silenceTrimmingEnabled, setSilenceTrimmingEnabled] = usePersistedState<boolean>(
    'auralune_silence_trimming_enabled',
    false,
    { parse: parseBoolean },
  );

  const [silenceTrimmingThreshold, setSilenceTrimmingThreshold] = usePersistedState<number>(
    'auralune_silence_trimming_threshold',
    -50.0,
    {
      parse: (raw) => {
        const val = parseFloat(raw);
        return Number.isFinite(val) && val !== 0 ? val : undefined;
      },
    },
  );

  const handleSetSilenceTrimming = useCallback(async (enabled: boolean, threshold: number) => {
    try {
      await invoke('set_silence_trimming_config', {
        config: {
          enabled,
          threshold_db: threshold,
        },
      });
      setSilenceTrimmingEnabled(enabled);
      setSilenceTrimmingThreshold(threshold);
    } catch (e: unknown) {
      console.error('Failed to update Silence Trimming:', errorMessage(e));
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, setSilenceTrimmingEnabled, setSilenceTrimmingThreshold, showMessage]);

  // Autoplay, Seek Fade & EQ Auto Startup
  const [autoplayEnabled, setAutoplayEnabled] = useState<boolean>(true);
  const [seekFadeEnabled, setSeekFadeEnabled] = useState<boolean>(true);
  const [eqAutoStartup, setEqAutoStartup] = useState<boolean>(false);

  const handleToggleAutoplay = useCallback(async () => {
    const newVal = !autoplayEnabled;
    setAutoplayEnabled(newVal);
    try {
      await setSetting('autoplay_enabled', newVal ? 'true' : 'false');
      showMessage(newVal ? loc.notifications.autoplayEnabled : loc.notifications.autoplayDisabled);
    } catch (e: unknown) {
      setAutoplayEnabled(!newVal);
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [autoplayEnabled, loc.common.errorPrefix, loc.notifications.autoplayDisabled, loc.notifications.autoplayEnabled, showMessage]);

  const handleToggleSeekFade = useStableCallback(async () => {
    const newVal = !seekFadeEnabled;
    setSeekFadeEnabled(newVal);
    try {
      await setSetting('seek_fade_enabled', newVal ? 'true' : 'false');
      showMessage(newVal ? loc.notifications.seekFadeEnabled : loc.notifications.seekFadeDisabled);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  const handleToggleEqAutoStartup = useStableCallback(async () => {
    const newVal = !eqAutoStartup;
    setEqAutoStartup(newVal);
    try {
      await setSetting('eq_enabled_on_startup', newVal ? 'true' : 'false');
      showMessage(newVal ? loc.notifications.eqAutostartOn : loc.notifications.eqAutostartOff);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  });

  /** Resolves once the settings the engine does not keep itself have been sent to it. */
  const settingsRestoredRef = useRef<Promise<unknown>>(Promise.resolve());

  const initialAudioConfigRef = useRef({
    replaygainMode,
    replaygainPreAmp,
    replaygainFallbackGain,
    replaygainPreventClipping,
    crossfeedEnabled,
    crossfeedPreset,
    crossfeedFcut,
    crossfeedFeed,
    silenceTrimmingEnabled,
    silenceTrimmingThreshold,
  });

  // Initial audio settings push to GStreamer backend on mount
  useEffect(() => {
    const initial = initialAudioConfigRef.current;
    // 1. ReplayGain
    const replaygainRestored = invoke('set_replaygain_config', {
      config: {
        mode: initial.replaygainMode,
        pre_amp_db: initial.replaygainPreAmp,
        fallback_gain_db: initial.replaygainFallbackGain,
        prevent_clipping: initial.replaygainPreventClipping,
      },
    }).catch((e: unknown) => console.warn('Failed to initialise ReplayGain:', errorMessage(e)));

    // 2. Crossfeed
    const crossfeedRestored = invoke('set_crossfeed_config', {
      config: {
        enabled: initial.crossfeedEnabled,
        preset: initial.crossfeedPreset,
        fcut_hz: initial.crossfeedFcut,
        feed_tenth_db: initial.crossfeedFeed,
      },
    }).catch((e: unknown) => console.warn('Failed to initialise Crossfeed:', errorMessage(e)));
    settingsRestoredRef.current = Promise.all([replaygainRestored, crossfeedRestored]);

    // 3. Silence Trimming
    invoke('set_silence_trimming_config', {
      config: {
        enabled: initial.silenceTrimmingEnabled,
        threshold_db: initial.silenceTrimmingThreshold,
      },
    }).catch((e: unknown) => console.warn('Failed to initialise Silence Trimming:', errorMessage(e)));

    // Autoplay is on unless switched off (the backend reads the same setting).
    getSetting('autoplay_enabled')
      .then((val) => {
        if (val !== null && val !== undefined) {
          setAutoplayEnabled(val !== 'false');
        }
      })
      .catch((e: unknown) => console.warn('Failed to read autoplay_enabled:', errorMessage(e)));

    // 4. Seek fade setting
    getSetting('seek_fade_enabled')
      .then((val) => {
        if (val !== null && val !== undefined) {
          setSeekFadeEnabled(val !== 'false');
        }
      })
      .catch((e: unknown) => console.warn('Failed to read seek_fade_enabled:', errorMessage(e)));

    // 5. EQ startup setting
    getSetting('eq_enabled_on_startup')
      .then((val) => {
        if (val !== null && val !== undefined) {
          setEqAutoStartup(val === 'true');
        }
      })
      .catch((e: unknown) => console.warn('Failed to read eq_enabled_on_startup:', errorMessage(e)));
  }, []);

  return {
    settingsRestoredRef,
    ...devices,
    ...replaygain,
    ...crossfeed,

    // Silence Trimming
    silenceTrimmingEnabled,
    setSilenceTrimmingEnabled,
    silenceTrimmingThreshold,
    setSilenceTrimmingThreshold,
    handleSetSilenceTrimming,

    // Seek fade & EQ startup
    autoplayEnabled,
    handleToggleAutoplay,
    seekFadeEnabled,
    setSeekFadeEnabled,
    handleToggleSeekFade,
    eqAutoStartup,
    setEqAutoStartup,
    handleToggleEqAutoStartup,
  };
}
