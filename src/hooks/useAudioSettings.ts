import { useState, useEffect, useCallback, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import type { TrackListUpdater } from '../state/trackUpdates';
import type { AudioCard, AudioOutputs } from '../types/audioDevices';
import type { TrackRecord } from '../types/library';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { parseBoolean, parseOneOf, usePersistedState } from './usePersistedState';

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
  // 1. Audio Devices / Cards
  const [cards, setCards] = useState<AudioCard[]>([]);

  const [outputs, setOutputs] = useState<AudioOutputs | null>(null);

  const refreshOutputs = useCallback(async () => {
    try {
      setOutputs((await invoke<AudioOutputs | null>('list_audio_outputs')) ?? null);
    } catch (e: unknown) {
      console.warn('Error fetching audio outputs:', errorMessage(e));
    }
  }, []);

  const refreshCards = useCallback(async () => {
    try {
      const res = await invoke<AudioCard[]>('list_devices');
      setCards(res);
    } catch (e: unknown) {
      console.warn('Error fetching audio devices:', errorMessage(e));
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    await Promise.all([refreshCards(), refreshOutputs()]);
  }, [refreshCards, refreshOutputs]);

  const handleSelectOutput = useCallback(async (device: string | null) => {
    // Show the choice at once; the refresh below reports where the sound really went.
    setOutputs((prev) => prev && { ...prev, selected: device });
    try {
      await invoke('set_audio_output', { device });
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
    await refreshOutputs();
  }, [loc.common.errorPrefix, refreshOutputs, showMessage]);

  const handleEnableProAudio = useCallback(async (cardName: string) => {
    try {
      await invoke('enable_pro_audio', { cardName });
      showMessage(fmt(loc.notifications.proAudioEnabledMsg, cardName));
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.notifications.proAudioEnabledMsg, refreshDevices, showMessage]);

  const handleDisableProAudio = useCallback(async (cardName: string) => {
    try {
      const fallback = await invoke<string>('disable_pro_audio', { cardName });
      showMessage(fmt(loc.notifications.proAudioDisabledMsg, fallback));
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.notifications.proAudioDisabledMsg, refreshDevices, showMessage]);

  const handleSetCardProfile = useCallback(async (cardName: string, profile: string) => {
    try {
      await invoke('set_card_profile', { cardName, profile });
      showMessage(`Activated card profile '${cardName}': ${profile}`);
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, refreshDevices, showMessage]);

  const handleSetBluetoothCodec = useCallback(async (cardName: string, codec: string) => {
    try {
      await invoke('set_bluetooth_codec', { cardName, codec });
      showMessage(`Bluetooth codec changed to: ${codec}`);
      await refreshDevices();
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, refreshDevices, showMessage]);

  // 2. ReplayGain 2.0 / EBU R128
  const [replaygainMode, setReplaygainMode] = usePersistedState<'Off' | 'Track' | 'Album' | 'Auto'>(
    'auralune_replaygain_mode',
    'Off',
    { parse: parseOneOf(['Off', 'Track', 'Album', 'Auto'] as const) },
  );

  const [replaygainPreAmp, setReplaygainPreAmp] = usePersistedState<number>(
    'auralune_replaygain_preamp',
    0.0,
    {
      parse: (raw) => {
        const val = parseFloat(raw);
        return Number.isFinite(val) ? val : undefined;
      },
    },
  );

  const [replaygainFallbackGain, setReplaygainFallbackGain] = usePersistedState<number>(
    'auralune_replaygain_fallback',
    -6.0,
    {
      parse: (raw) => {
        const val = parseFloat(raw);
        return Number.isFinite(val) ? val : undefined;
      },
    },
  );

  const [replaygainPreventClipping, setReplaygainPreventClipping] = usePersistedState<boolean>(
    'auralune_replaygain_prevent_clipping',
    true,
    { parse: parseBoolean },
  );

  const [replaygainStatus, setReplaygainStatus] = useState<[number, number, boolean]>([0.0, 0.0, true]);
  const [isReplaygainScanning, setIsReplaygainScanning] = useState(false);
  const [replaygainScanWriteTags, setReplaygainScanWriteTags] = useState(false);

  const handleSetReplayGain = useCallback(async (
    mode: 'Off' | 'Track' | 'Album' | 'Auto',
    preAmp: number,
    fallbackGain = replaygainFallbackGain,
    preventClipping = replaygainPreventClipping
  ) => {
    try {
      await invoke('set_replaygain_config', {
        config: {
          mode,
          pre_amp_db: preAmp,
          fallback_gain_db: fallbackGain,
          prevent_clipping: preventClipping,
        },
      });
      setReplaygainMode(mode);
      setReplaygainPreAmp(preAmp);
      setReplaygainFallbackGain(fallbackGain);
      setReplaygainPreventClipping(preventClipping);
      return true;
    } catch (e: unknown) {
      console.error('Failed to update ReplayGain:', errorMessage(e));
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    }
  }, [loc.common.errorPrefix, replaygainFallbackGain, replaygainPreventClipping, setReplaygainFallbackGain, setReplaygainMode, setReplaygainPreAmp, setReplaygainPreventClipping, showMessage]);

  const handleScanLibraryReplayGain = useCallback(async () => {
    if (isReplaygainScanning) return;
    setIsReplaygainScanning(true);
    showMessage(loc.settings.scanReplayGainScanning);
    try {
      const summary = await invoke<{ total_tracks: number; scanned: number; errors: number }>(
        'scan_library_replaygain',
        { writeTags: replaygainScanWriteTags }
      );
      showMessage(
        `${loc.settings.scanReplayGainComplete} (${summary.scanned}/${summary.total_tracks})`
      );
      if (loadLibrary) {
        await loadLibrary();
      }
    } catch (e: unknown) {
      console.error('ReplayGain scan failed:', errorMessage(e));
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setIsReplaygainScanning(false);
    }
  }, [isReplaygainScanning, loadLibrary, loc.common.errorPrefix, loc.settings.scanReplayGainComplete, loc.settings.scanReplayGainScanning, replaygainScanWriteTags, showMessage]);

  const handleScanTrackReplayGain = useCallback(async (track: TrackRecord) => {
    try {
      showMessage(`${loc.settings.scanReplayGainScanning} (${track.title})`);
      const res = await invoke<{
        track_gain_db: number;
        track_peak: number;
        reference_level_db: number;
      }>('scan_track_replaygain', {
        trackId: track.id,
        writeTags: replaygainScanWriteTags,
      });
      showMessage(
        `${track.title}: Gain ${res.track_gain_db >= 0 ? '+' : ''}${res.track_gain_db.toFixed(1)} dB, Peak ${res.track_peak.toFixed(3)}`
      );
      if (updateTracks) {
        updateTracks((prev) =>
          prev.map((t) =>
            t.id === track.id
              ? {
                  ...t,
                  replaygain_track_gain: res.track_gain_db,
                  replaygain_track_peak: res.track_peak,
                }
              : t
          )
        );
      }
    } catch (e: unknown) {
      console.error('ReplayGain analysis of the track failed:', errorMessage(e));
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [loc.common.errorPrefix, loc.settings.scanReplayGainScanning, replaygainScanWriteTags, updateTracks, showMessage]);

  // 3. Crossfeed (bs2b)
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

  const handleSetCrossfeed = useCallback(async (
    enabled: boolean,
    preset: 'Default' | 'ChuMoy' | 'JanMeier' | 'Custom',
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
    try {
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
      showMessage(
        enabled
          ? fmt(loc.notifications.crossfeedOn, `${preset} (${targetFcut}Hz / ${(targetFeed / 10).toFixed(1)}dB)`)
          : loc.notifications.crossfeedOff
      );
      return true;
    } catch (e: unknown) {
      console.error('Failed to update Crossfeed:', errorMessage(e));
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    }
  }, [crossfeedFcut, crossfeedFeed, loc.common.errorPrefix, loc.notifications.crossfeedOff, loc.notifications.crossfeedOn, setCrossfeedEnabled, setCrossfeedFcut, setCrossfeedFeed, setCrossfeedPreset, showMessage]);

  // 4. Silence Trimming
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

  // 5. Autoplay, Seek Fade & EQ Auto Startup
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

  const handleToggleSeekFade = useCallback(async () => {
    setSeekFadeEnabled((prev) => {
      const newVal = !prev;
      setSetting('seek_fade_enabled', newVal ? 'true' : 'false')
        .then(() => {
          showMessage(
            newVal
              ? loc.notifications.seekFadeEnabled
              : loc.notifications.seekFadeDisabled
          );
        })
        .catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        });
      return newVal;
    });
  }, [loc.common.errorPrefix, loc.notifications.seekFadeDisabled, loc.notifications.seekFadeEnabled, showMessage]);

  const handleToggleEqAutoStartup = useCallback(async () => {
    setEqAutoStartup((prev) => {
      const newVal = !prev;
      setSetting('eq_enabled_on_startup', newVal ? 'true' : 'false')
        .then(() => {
          showMessage(
            newVal
              ? loc.notifications.eqAutostartOn
              : loc.notifications.eqAutostartOff
          );
        })
        .catch((e: unknown) => {
          showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        });
      return newVal;
    });
  }, [loc.common.errorPrefix, loc.notifications.eqAutostartOff, loc.notifications.eqAutostartOn, showMessage]);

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

    // Devices
    cards,
    setCards,
    refreshDevices,
    outputs,
    refreshOutputs,
    handleSelectOutput,
    handleEnableProAudio,
    handleDisableProAudio,
    handleSetCardProfile,
    handleSetBluetoothCodec,

    // ReplayGain
    replaygainMode,
    setReplaygainMode,
    replaygainPreAmp,
    setReplaygainPreAmp,
    replaygainFallbackGain,
    setReplaygainFallbackGain,
    replaygainPreventClipping,
    setReplaygainPreventClipping,
    replaygainStatus,
    setReplaygainStatus,
    handleSetReplayGain,
    isReplaygainScanning,
    replaygainScanWriteTags,
    setReplaygainScanWriteTags,
    handleScanLibraryReplayGain,
    handleScanTrackReplayGain,

    // Crossfeed
    crossfeedEnabled,
    setCrossfeedEnabled,
    crossfeedPreset,
    setCrossfeedPreset,
    crossfeedFcut,
    setCrossfeedFcut,
    crossfeedFeed,
    setCrossfeedFeed,
    handleSetCrossfeed,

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
