import { useCallback, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { TrackListUpdater } from '../state/trackUpdates';
import type { TrackRecord } from '../types/library';
import type { Translations } from '../i18n';
import { parseBoolean, parseOneOf, usePersistedState } from './usePersistedState';

export interface UseReplayGainSettingsOptions {
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
  loadLibrary?: () => Promise<void>;
  updateTracks?: (updater: TrackListUpdater) => void;
}

/** ReplayGain 2.0 / EBU R128: the saved settings and the loudness scans. */
export function useReplayGainSettings({ showMessage, loc, loadLibrary, updateTracks }: UseReplayGainSettingsOptions) {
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
