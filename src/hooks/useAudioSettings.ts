import { useEffect, useRef } from 'react';
import { invoke, logFailure } from '../api/ipc';
import { useAttempt } from './useAttempt';
import { useAudioDevices } from './useAudioDevices';
import { useCrossfeedSettings } from './useCrossfeedSettings';
import { parseBoolean, parseNonZero, usePersistedState } from './usePersistedState';
import { useReplayGainSettings, type UseReplayGainSettingsOptions } from './useReplayGainSettings';
import { useStableCallback } from './useStableCallback';
import { useSwitchSetting } from './useSwitchSetting';

export function useAudioSettings(options: UseReplayGainSettingsOptions) {
  const { showMessage, loc } = options;
  const attempt = useAttempt(options);
  const devices = useAudioDevices(options);
  const replaygain = useReplayGainSettings(options);
  const crossfeed = useCrossfeedSettings(options);

  const [silenceTrimmingEnabled, setSilenceTrimmingEnabled] = usePersistedState(
    'auralune_silence_trimming_enabled',
    false,
    { parse: parseBoolean },
  );
  const [silenceTrimmingThreshold, setSilenceTrimmingThreshold] = usePersistedState(
    'auralune_silence_trimming_threshold',
    -50,
    { parse: parseNonZero },
  );

  const handleSetSilenceTrimming = useStableCallback(async (enabled: boolean, threshold: number) => {
    await attempt(async () => {
      await invoke('set_silence_trimming_config', { config: { enabled, threshold_db: threshold } });
      setSilenceTrimmingEnabled(enabled);
      setSilenceTrimmingThreshold(threshold);
    });
  });

  // On unless switched off (the backend reads the same setting).
  const [autoplayEnabled, setAutoplayEnabled] = useSwitchSetting('autoplay_enabled', {
    fallback: true,
    messages: { on: loc.notifications.autoplayEnabled, off: loc.notifications.autoplayDisabled },
    showMessage,
    loc,
  });
  const [seekFadeEnabled, setSeekFadeEnabled] = useSwitchSetting('seek_fade_enabled', {
    fallback: true,
    messages: { on: loc.notifications.seekFadeEnabled, off: loc.notifications.seekFadeDisabled },
    showMessage,
    loc,
  });
  const [eqAutoStartup, setEqAutoStartup] = useSwitchSetting('eq_enabled_on_startup', {
    fallback: false,
    messages: { on: loc.notifications.eqAutostartOn, off: loc.notifications.eqAutostartOff },
    showMessage,
    loc,
  });

  /** Resolves once the settings the engine does not keep itself have been sent to it. */
  const settingsRestoredRef = useRef<Promise<unknown>>(Promise.resolve());
  const sendSavedSettings = useStableCallback(() => {
    settingsRestoredRef.current = Promise.all([
      invoke('set_replaygain_config', {
        config: {
          mode: replaygain.replaygainMode,
          pre_amp_db: replaygain.replaygainPreAmp,
          fallback_gain_db: replaygain.replaygainFallbackGain,
          prevent_clipping: replaygain.replaygainPreventClipping,
        },
      }).catch(logFailure('Failed to initialise ReplayGain')),
      invoke('set_crossfeed_config', {
        config: {
          enabled: crossfeed.crossfeedEnabled,
          preset: crossfeed.crossfeedPreset,
          fcut_hz: crossfeed.crossfeedFcut,
          feed_tenth_db: crossfeed.crossfeedFeed,
        },
      }).catch(logFailure('Failed to initialise Crossfeed')),
    ]);
    invoke('set_silence_trimming_config', {
      config: { enabled: silenceTrimmingEnabled, threshold_db: silenceTrimmingThreshold },
    }).catch(logFailure('Failed to initialise Silence Trimming'));
  });
  useEffect(sendSavedSettings, [sendSavedSettings]);

  return {
    settingsRestoredRef,
    ...devices,
    ...replaygain,
    ...crossfeed,
    silenceTrimmingEnabled,
    silenceTrimmingThreshold,
    handleSetSilenceTrimming,
    autoplayEnabled,
    handleToggleAutoplay: useStableCallback(() => setAutoplayEnabled(!autoplayEnabled)),
    seekFadeEnabled,
    handleToggleSeekFade: useStableCallback(() => setSeekFadeEnabled(!seekFadeEnabled)),
    eqAutoStartup,
    handleToggleEqAutoStartup: useStableCallback(() => setEqAutoStartup(!eqAutoStartup)),
  };
}
