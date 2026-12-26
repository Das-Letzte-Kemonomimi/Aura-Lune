import React, { useState, useRef, useEffect } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { currentVolume, livePlayback } from '../state/livePlayback';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';
import { fmt } from '../utils/fmt';
import { sleepCountdownStore } from '../state/volatileStores';
import { silenceVolumeOsdFor } from '../state/volumeOsdSilence';
import { useStableCallback } from './useStableCallback';

interface UseSleepTimerOptions {
  statusRef: React.RefObject<PlaybackStatus>;
  showMessage: (msg: string) => void;
  loc: Translations;
}

/** The fade covers this many of the last seconds. */
const FADE_SECONDS = 30;

/** A status this long after the request is sure to be newer than it (one arrives every second). */
const STATUS_SETTLE_MS = 2500;

/** What the "end of track" timer asked of the player. */
interface EndOfTrackRequest {
  /** The timer switched "stop after this track" on, so cancelling switches it off again. */
  ownsFlag: boolean;
  /** A status has shown the flag on: from then on, "off" means the player has stopped. */
  seenOn: boolean;
  requestedAt: number;
}

/** Sets the volume for the sleep-timer fade or its restore, without the volume OSD popping up. */
function setVolumeSilently(volume: number): Promise<unknown> {
  silenceVolumeOsdFor(volume);
  return invoke('set_volume', { volume });
}

/** Gives back the volume the fade started from, if one was captured. */
function restorePreFadeVolume(preFadeVolumeRef: React.RefObject<number | null>): void {
  const volume = preFadeVolumeRef.current;
  if (volume === null) return;
  // Shown at once, as after a change by the listener: the next status can take a second.
  livePlayback.publish({ volume });
  setVolumeSilently(volume).catch((e: unknown) =>
    console.warn('Failed to restore pre-fade volume:', errorMessage(e))
  );
  preFadeVolumeRef.current = null;
}

/**
 * The sleep timer. The seconds left are in `sleepCountdownStore`, so the tick renders only what shows them.
 *
 * "End of track" is the player's own "stop after this track": the player stops there itself, with no
 * crossfade into the next song, and this hook only waits for it. The timed mode counts towards a
 * point in time, so a tick that comes late does not make the timer run long.
 */
export function useSleepTimer({
  statusRef,
  showMessage,
  loc,
}: UseSleepTimerOptions) {
  const [sleepTimerTargetMode, setSleepTimerTargetMode] = useState<'end_of_track' | 'time' | null>(null);
  const [sleepTimerFadeOut, setSleepTimerFadeOut] = useState<boolean>(true);

  const preFadeVolumeRef = useRef<number | null>(null);
  const deadlineRef = useRef<number | null>(null);
  const endOfTrackRef = useRef<EndOfTrackRequest | null>(null);

  /** Ends the "end of track" wait, and takes back the stop the timer asked for. */
  const releaseEndOfTrack = useStableCallback(() => {
    const request = endOfTrackRef.current;
    endOfTrackRef.current = null;
    if (!request?.ownsFlag) return;
    invoke('set_stop_after_current', { enabled: false }).catch((e: unknown) =>
      console.warn('Sleep timer failed to take back the stop after this track:', errorMessage(e))
    );
  });

  const requestEndOfTrack = useStableCallback(() => {
    // Asked for again: the first request still stands.
    if (endOfTrackRef.current) return;
    const alreadyOn = Boolean(statusRef.current.stop_after_current);
    const request: EndOfTrackRequest = {
      ownsFlag: !alreadyOn,
      seenOn: alreadyOn,
      requestedAt: Date.now(),
    };
    endOfTrackRef.current = request;
    if (alreadyOn) return;
    invoke('set_stop_after_current', { enabled: true }).catch((e: unknown) => {
      if (endOfTrackRef.current !== request) return;
      endOfTrackRef.current = null;
      setSleepTimerTargetMode(null);
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`);
    });
  });

  const handleSetSleepTimer = useStableCallback((
    minutes: number | 'end_of_track',
    fadeOut: boolean
  ) => {
    setSleepTimerFadeOut(fadeOut);
    restorePreFadeVolume(preFadeVolumeRef);

    if (minutes === 'end_of_track') {
      deadlineRef.current = null;
      sleepCountdownStore.set(null);
      requestEndOfTrack();
      setSleepTimerTargetMode('end_of_track');
      showMessage(loc.notifications.sleepTimerEndOfTrack);
    } else {
      releaseEndOfTrack();
      setSleepTimerTargetMode('time');
      const totalSec = Math.max(1, Math.round(Number(minutes) * 60));
      deadlineRef.current = Date.now() + totalSec * 1000;
      sleepCountdownStore.set(totalSec);
      showMessage(fmt(loc.notifications.sleepTimerSet, String(minutes)));
    }
  });

  const handleCancelSleepTimer = useStableCallback(() => {
    deadlineRef.current = null;
    releaseEndOfTrack();
    sleepCountdownStore.set(null);
    setSleepTimerTargetMode(null);
    restorePreFadeVolume(preFadeVolumeRef);
    showMessage(loc.notifications.sleepTimerCancelled);
  });

  const hasActiveTimer = sleepTimerTargetMode !== null;

  // The latest values for the interval. The interval must not depend on them directly:
  // `showMessage` changed on renders (10×/s during playback),
  // which restarted the interval before it could count down even one second.
  const latestRef = useRef({ showMessage, loc, sleepTimerFadeOut });
  useEffect(() => {
    latestRef.current = { showMessage, loc, sleepTimerFadeOut };
  }, [showMessage, loc, sleepTimerFadeOut]);

  useEffect(() => {
    if (!hasActiveTimer) return;

    const interval = setInterval(() => {
      const currentStatus = statusRef.current;
      const latest = latestRef.current;

      if (sleepTimerTargetMode === 'end_of_track') {
        const request = endOfTrackRef.current;
        if (!request) return;
        if (currentStatus.stop_after_current) {
          request.seenOn = true;
          return;
        }
        // Off, but perhaps only because this status is older than the request.
        if (!request.seenOn && Date.now() - request.requestedAt < STATUS_SETTLE_MS) return;
        endOfTrackRef.current = null;
        setSleepTimerTargetMode(null);
        // The player switches the stop off when it has stopped. A listener who switched it off
        // is still listening, and has been told so already.
        if (currentStatus.state === 'Stopped') {
          latest.showMessage(latest.loc.notifications.sleepTimerTrackEnded);
        }
        return;
      }

      const deadline = deadlineRef.current;
      if (deadline === null) return;
      const secondsLeft = Math.ceil((deadline - Date.now()) / 1000);

      if (secondsLeft <= 0) {
        deadlineRef.current = null;
        sleepCountdownStore.set(null);
        setSleepTimerTargetMode(null);
        latest.showMessage(latest.loc.notifications.sleepTimerPaused);
        // The volume comes back only once playback has paused: restored earlier, the last
        // moment of music would jump from the faded level to full.
        void invoke('pause')
          .catch((e: unknown) => console.warn('Sleep timer failed to pause:', errorMessage(e)))
          .then(() => restorePreFadeVolume(preFadeVolumeRef));
        return;
      }

      sleepCountdownStore.set(secondsLeft);

      if (latest.sleepTimerFadeOut && secondsLeft <= FADE_SECONDS) {
        const base = (preFadeVolumeRef.current ??= currentVolume(currentStatus.volume));
        const factor = Math.max(0.02, secondsLeft / FADE_SECONDS);
        const fadeVol = base * factor;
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
