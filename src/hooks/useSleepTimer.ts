import React, { useState, useRef, useEffect } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { currentPositionMs, currentVolume } from '../state/livePlayback';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { sleepCountdownStore } from '../state/volatileStores';
import { silenceVolumeOsdFor } from '../state/volumeOsdSilence';
import { useStableCallback } from './useStableCallback';

interface UseSleepTimerOptions {
  statusRef: React.RefObject<PlaybackStatus>;
  filePath: string;
  showMessage: (msg: string) => void;
  loc: Translations;
}

/** Sets the volume for the sleep-timer fade or its restore, without the volume OSD popping up. */
function setVolumeSilently(volume: number): Promise<unknown> {
  silenceVolumeOsdFor(volume);
  return invoke('set_volume', { volume });
}

/** The sleep timer. The seconds left are in `sleepCountdownStore`, so the tick renders only what shows them. */
export function useSleepTimer({
  statusRef,
  filePath,
  showMessage,
  loc,
}: UseSleepTimerOptions) {
  const [sleepTimerTargetMode, setSleepTimerTargetMode] = useState<'end_of_track' | 'time' | null>(null);
  const [sleepTimerFadeOut, setSleepTimerFadeOut] = useState<boolean>(true);

  const preFadeVolumeRef = useRef<number | null>(null);
  const lastTrackUriRef = useRef<string | null>(null);

  const handleSetSleepTimer = useStableCallback((
    minutes: number | 'end_of_track',
    fadeOut: boolean
  ) => {
    setSleepTimerFadeOut(fadeOut);
    preFadeVolumeRef.current = null;

    if (minutes === 'end_of_track') {
      setSleepTimerTargetMode('end_of_track');
      sleepCountdownStore.set(null);
      lastTrackUriRef.current = statusRef.current.current_track?.uri || filePath;
      showMessage(loc.notifications.sleepTimerEndOfTrack);
    } else {
      setSleepTimerTargetMode('time');
      const totalSec = Math.max(1, Math.round(Number(minutes) * 60));
      sleepCountdownStore.set(totalSec);
      showMessage(fmt(loc.notifications.sleepTimerSet, String(minutes)));
    }
  });

  const handleCancelSleepTimer = useStableCallback(() => {
    sleepCountdownStore.set(null);
    setSleepTimerTargetMode(null);
    if (preFadeVolumeRef.current !== null) {
      setVolumeSilently(preFadeVolumeRef.current).catch((e: unknown) =>
        console.warn('Failed to restore pre-fade volume:', errorMessage(e))
      );
      preFadeVolumeRef.current = null;
    }
    showMessage(loc.notifications.sleepTimerCancelled);
  });

  const hasActiveTimer = sleepTimerTargetMode !== null;

  // The latest values for the interval. The interval must not depend on them directly:
  // `showMessage`/`filePath` changed on renders (10×/s during playback),
  // which restarted the interval before it could count down even one second.
  const latestRef = useRef({ filePath, showMessage, loc, sleepTimerFadeOut });
  useEffect(() => {
    latestRef.current = { filePath, showMessage, loc, sleepTimerFadeOut };
  }, [filePath, showMessage, loc, sleepTimerFadeOut]);

  useEffect(() => {
    if (!hasActiveTimer) return;

    const restorePreFadeVolume = () => {
      if (preFadeVolumeRef.current !== null) {
        setVolumeSilently(preFadeVolumeRef.current).catch((e: unknown) =>
          console.warn('Failed to restore pre-fade volume:', errorMessage(e))
        );
        preFadeVolumeRef.current = null;
      }
    };

    const interval = setInterval(() => {
      const currentStatus = statusRef.current;
      const latest = latestRef.current;

      if (sleepTimerTargetMode === 'end_of_track') {
        const currentUri = currentStatus.current_track?.uri || latest.filePath;
        const trackChanged =
          !!lastTrackUriRef.current && !!currentUri && lastTrackUriRef.current !== currentUri;
        const livePosMs = currentPositionMs(currentStatus.position_ms);
        const nearEnd =
          !!currentStatus.duration_ms &&
          currentStatus.duration_ms > 0 &&
          livePosMs >= currentStatus.duration_ms - 800;
        if (trackChanged || nearEnd) {
          invoke('pause').catch((e: unknown) =>
            console.warn('Sleep timer failed to pause at end of track:', errorMessage(e))
          );
          setSleepTimerTargetMode(null);
          latest.showMessage(latest.loc.notifications.sleepTimerTrackEnded);
        }
        return;
      }

      const prev = sleepCountdownStore.get();
      if (prev === null) return;

      if (prev <= 1) {
        invoke('pause').catch((e: unknown) =>
          console.warn('Sleep timer failed to pause:', errorMessage(e))
        );
        restorePreFadeVolume();
        sleepCountdownStore.set(null);
        setSleepTimerTargetMode(null);
        latest.showMessage(latest.loc.notifications.sleepTimerPaused);
        return;
      }

      const nextSec = prev - 1;
      sleepCountdownStore.set(nextSec);

      if (latest.sleepTimerFadeOut && nextSec <= 30) {
        if (preFadeVolumeRef.current === null) {
          preFadeVolumeRef.current = currentVolume(currentStatus.volume);
        }
        const factor = Math.max(0.02, nextSec / 30);
        const fadeVol = (preFadeVolumeRef.current || 1.0) * factor;
        setVolumeSilently(fadeVol).catch((e: unknown) =>
          console.warn('Sleep timer fade volume update failed:', errorMessage(e))
        );
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [hasActiveTimer, sleepTimerTargetMode, statusRef]);

  useEffect(() => () => sleepCountdownStore.reset(), []);

  return {
    sleepTimerTargetMode,
    sleepTimerFadeOut,
    handleSetSleepTimer,
    handleCancelSleepTimer,
  };
}
