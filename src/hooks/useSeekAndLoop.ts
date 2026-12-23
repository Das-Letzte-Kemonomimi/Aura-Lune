import React, { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { livePlayback } from '../state/livePlayback';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';
import { clampSeekToLoop } from '../utils/abLoop';

/** Positions from the engine are ignored this long after a seek: they may still be the old ones. */
const SEEK_RELEASE_MS = 200;

export interface UseSeekAndLoopOptions {
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  seekFadeEnabled: boolean;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Seeking and the A-B loop. They belong together: a seek stays inside the loop, and the loop seeks. */
export function useSeekAndLoop({ setStatus, seekFadeEnabled, showMessage, loc }: UseSeekAndLoopOptions) {
  /** True while the listener seeks: engine positions must not pull the slider back. */
  const isSeekingRef = useRef<boolean>(false);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [loopPointA, setLoopPointA] = useState<number | null>(null);
  const [loopPointB, setLoopPointB] = useState<number | null>(null);
  const loopPointsRef = useRef<{ a: number | null; b: number | null }>({ a: null, b: null });
  useEffect(() => {
    loopPointsRef.current = { a: loopPointA, b: loopPointB };
  }, [loopPointA, loopPointB]);

  // The engine has to know, or it moves on to the next track before point B is reached.
  const hasSectionLoop = loopPointA !== null && loopPointB !== null && loopPointB > loopPointA;
  useEffect(() => {
    invoke('set_section_loop', { active: hasSectionLoop }).catch((e: unknown) => {
      console.error('set_section_loop failed:', errorMessage(e));
    });
  }, [hasSectionLoop]);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current) clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = null;
  }, []);
  useEffect(() => clearReleaseTimer, [clearReleaseTimer]);

  /** Position before the first preview of a drag, null while nothing is dragged. */
  const previewStartRef = useRef<number | null>(null);

  const handleSeekPreview = useCallback(
    (val: number) => {
      previewStartRef.current ??= livePlayback.getSnapshot().positionMs;
      isSeekingRef.current = true;
      clearReleaseTimer();
      livePlayback.publish({ positionMs: val });
    },
    [clearReleaseTimer],
  );

  /** Gives a drag up: back to the playing position, which the engine updates from here on. */
  const handleSeekCancel = useCallback(() => {
    if (previewStartRef.current === null) return;
    livePlayback.publish({ positionMs: previewStartRef.current });
    previewStartRef.current = null;
    isSeekingRef.current = false;
  }, []);

  const handleSeekCommit = useCallback(
    async (target: number, fade?: boolean) => {
      previewStartRef.current = null;
      // While an A-B loop is active, seeks outside [A, B) snap to A.
      const { a: loopA, b: loopB } = loopPointsRef.current;
      const val = clampSeekToLoop(target, loopA, loopB);
      isSeekingRef.current = true;
      clearReleaseTimer();
      livePlayback.publish({ positionMs: val });
      setStatus((prev) => ({ ...prev, position_ms: val }));
      try {
        await invoke('seek', { positionMs: val, fade: typeof fade === 'boolean' ? fade : seekFadeEnabled });
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      } finally {
        releaseTimerRef.current = setTimeout(() => {
          isSeekingRef.current = false;
          releaseTimerRef.current = null;
        }, SEEK_RELEASE_MS);
      }
    },
    [clearReleaseTimer, setStatus, showMessage, loc, seekFadeEnabled],
  );

  const handleSeek = useCallback((val: number) => handleSeekCommit(val, seekFadeEnabled), [handleSeekCommit, seekFadeEnabled]);
  const handleSeekRef = useRef(handleSeek);
  useEffect(() => {
    handleSeekRef.current = handleSeek;
  }, [handleSeek]);

  // Practice mode's hook into the loop: called at point B; `true` means it does the jump itself.
  const loopRestartRef = useRef<((loopStartMs: number) => boolean) | null>(null);
  const loopSeekPendingRef = useRef(false);

  /** Jumps back to point A at point B. Called with every position (~50 ms accuracy). */
  const enforceSectionLoop = useCallback((positionMs: number, state: PlaybackStatus['state']) => {
    const { a: loopA, b: loopB } = loopPointsRef.current;
    if (loopA === null || loopB === null || loopB <= loopA || state !== 'Playing') return;
    if (positionMs < loopB) {
      loopSeekPendingRef.current = false;
    } else if (!loopSeekPendingRef.current) {
      loopSeekPendingRef.current = true;
      if (!loopRestartRef.current?.(loopA)) void handleSeekRef.current(loopA);
    }
  }, []);

  // Identity of the track the A-B points belong to.
  const loopTrackKeyRef = useRef<string | null>(null);
  /** Drops the A-B points as soon as another track starts. */
  const followLoopTrack = useCallback((track: PlaybackStatus['current_track']) => {
    const trackKey = track ? track.uri || String(track.track_id ?? '') : '';
    if (!trackKey) return;
    const previousKey = loopTrackKeyRef.current;
    loopTrackKeyRef.current = trackKey;
    if (previousKey === null || previousKey === trackKey) return;
    loopPointsRef.current = { a: null, b: null };
    loopSeekPendingRef.current = false;
    setLoopPointA(null);
    setLoopPointB(null);
  }, []);

  return {
    isSeekingRef,
    handleSeek,
    handleSeekPreview,
    handleSeekCommit,
    handleSeekCancel,
    loopPointA,
    setLoopPointA,
    loopPointB,
    setLoopPointB,
    loopRestartRef,
    enforceSectionLoop,
    followLoopTrack,
  };
}
