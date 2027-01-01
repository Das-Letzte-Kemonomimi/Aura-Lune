import { useState } from 'react';
import { invoke } from '../api/ipc';
import type { TrackListUpdater } from '../state/trackUpdates';
import type { TrackRecord } from '../types/library';
import type { SoundProfile } from '../types/soundProfiles';
import { useAttempt, type Messenger } from './useAttempt';
import { parseBoolean, parseNumber, parseOneOf, usePersistedState } from './usePersistedState';
import { useStableCallback } from './useStableCallback';

type ReplayGainMode = SoundProfile['replaygain']['mode'];

export interface UseReplayGainSettingsOptions extends Messenger {
  loadLibrary: () => Promise<void>;
  updateTracks: (updater: TrackListUpdater) => void;
}

/** ReplayGain 2.0 / EBU R128: the saved settings and the loudness scans. */
export function useReplayGainSettings({ showMessage, loc, loadLibrary, updateTracks }: UseReplayGainSettingsOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [replaygainMode, setReplaygainMode] = usePersistedState<ReplayGainMode>('auralune_replaygain_mode', 'Off', {
    parse: parseOneOf(['Off', 'Track', 'Album', 'Auto']),
  });
  const [replaygainPreAmp, setReplaygainPreAmp] = usePersistedState('auralune_replaygain_preamp', 0, {
    parse: parseNumber,
  });
  const [replaygainFallbackGain, setReplaygainFallbackGain] = usePersistedState('auralune_replaygain_fallback', -6, {
    parse: parseNumber,
  });
  const [replaygainPreventClipping, setReplaygainPreventClipping] = usePersistedState(
    'auralune_replaygain_prevent_clipping',
    true,
    { parse: parseBoolean },
  );

  const [replaygainStatus, setReplaygainStatus] = useState<[number, number, boolean]>([0, 0, true]);
  const [isReplaygainScanning, setIsReplaygainScanning] = useState(false);
  const [replaygainScanWriteTags, setReplaygainScanWriteTags] = useState(false);

  const handleSetReplayGain = useStableCallback(
    (
      mode: ReplayGainMode,
      preAmp: number,
      fallbackGain: number = replaygainFallbackGain,
      preventClipping: boolean = replaygainPreventClipping,
    ) =>
      attempt(async () => {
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
      }),
  );

  const handleScanLibraryReplayGain = useStableCallback(async () => {
    if (isReplaygainScanning) return;
    setIsReplaygainScanning(true);
    showMessage(loc.settings.scanReplayGainScanning);
    await attempt(async () => {
      const summary = await invoke<{ total_tracks: number; scanned: number; errors: number }>(
        'scan_library_replaygain',
        { writeTags: replaygainScanWriteTags },
      );
      showMessage(`${loc.settings.scanReplayGainComplete} (${summary.scanned}/${summary.total_tracks})`);
      await loadLibrary();
    });
    setIsReplaygainScanning(false);
  });

  const handleScanTrackReplayGain = useStableCallback(async (track: TrackRecord) => {
    showMessage(`${loc.settings.scanReplayGainScanning} (${track.title})`);
    await attempt(async () => {
      const { track_gain_db: gain, track_peak: peak } = await invoke<{ track_gain_db: number; track_peak: number }>(
        'scan_track_replaygain',
        { trackId: track.id, writeTags: replaygainScanWriteTags },
      );
      showMessage(`${track.title}: Gain ${gain >= 0 ? '+' : ''}${gain.toFixed(1)} dB, Peak ${peak.toFixed(3)}`);
      updateTracks((prev) =>
        prev.map((t) => (t.id === track.id ? { ...t, replaygain_track_gain: gain, replaygain_track_peak: peak } : t)),
      );
    });
  });

  return {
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
  };
}
