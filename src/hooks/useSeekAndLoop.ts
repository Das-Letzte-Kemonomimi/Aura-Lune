import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import { livePlayback } from '../state/livePlayback';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';
import { clampSeekToLoop } from '../utils/abLoop';

/** Positions from the engine are ignored this long after a seek: they may still be the old ones. */
const SEEK_RELEASE_MS = 200;
/** A jump back to point A that has not shown by then did not happen, and is made again. */
const LOOP_SEEK_RETRY_MS = 1500;

/** What a status tells about the song the engine has loaded. */
type LoadedSource = Pick<PlaybackStatus, 'current_track' | 'is_stems_active' | 'active_stem_project_id' | 'is_loading'>;

function sendSectionLoop(active: boolean): void {
  invoke('set_section_loop', { active }).catch((e: unknown) => {
    console.error('set_section_loop failed:', errorMessage(e));
  });
}

export interface UseSeekAndLoopOptions {
  seekFadeEnabled: boolean;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/** Seeking and the A-B loop. They belong together: a seek stays inside the loop, and the loop seeks. */
export function useSeekAndLoop({ seekFadeEnabled, showMessage, loc }: UseSeekAndLoopOptions) {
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
    sendSectionLoop(hasSectionLoop);
  }, [hasSectionLoop]);

  const clearReleaseTimer = useCallback(() => {
    if (releaseTimerRef.current) clearTimeout(releaseTimerRef.current);
    releaseTimerRef.current = null;
  }, []);
  useEffect(() => clearReleaseTimer, [clearReleaseTimer]);

  /** Position before the first preview of a drag, null while nothing is dragged. */
  const previewStartRef = useRef<number | null>(null);
  const seekSeqRef = useRef(0);

  const handleSeekPreview = useCallback(
    (val: number) => {
      seekSeqRef.current += 1;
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
    seekSeqRef.current += 1;
    clearReleaseTimer();
    livePlayback.publish({ positionMs: previewStartRef.current });
    previewStartRef.current = null;
    isSeekingRef.current = false;
  }, [clearReleaseTimer]);

  const handleSeekCommit = useCallback(
    async (target: number, fade?: boolean) => {
      const seq = ++seekSeqRef.current;
      previewStartRef.current = null;
      // While an A-B loop is active, seeks outside [A, B) snap to A.
      const { a: loopA, b: loopB } = loopPointsRef.current;
      const val = clampSeekToLoop(target, loopA, loopB);
      isSeekingRef.current = true;
      clearReleaseTimer();
      livePlayback.publish({ positionMs: val });
      try {
        await invoke('seek', { positionMs: val, fade: typeof fade === 'boolean' ? fade : seekFadeEnabled });
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      } finally {
        if (seq === seekSeqRef.current) {
          clearReleaseTimer();
          releaseTimerRef.current = setTimeout(() => {
            isSeekingRef.current = false;
            releaseTimerRef.current = null;
          }, SEEK_RELEASE_MS);
        }
      }
    },
    [clearReleaseTimer, showMessage, loc, seekFadeEnabled],
  );

  const handleSeek = useCallback((val: number) => handleSeekCommit(val, seekFadeEnabled), [handleSeekCommit, seekFadeEnabled]);
  const handleSeekRef = useRef(handleSeek);
  useEffect(() => {
    handleSeekRef.current = handleSeek;
  }, [handleSeek]);

  // Practice mode's hook into the loop: called at point B; `true` means it does the jump itself.
  const loopRestartRef = useRef<((loopStartMs: number) => boolean) | null>(null);
  /** When the jump back to point A was asked for, null once the position is before point B again. */
  const loopSeekSentAtRef = useRef<number | null>(null);

  /** Jumps back to point A at point B. Called with every position (~50 ms accuracy). */
  const enforceSectionLoop = useCallback((positionMs: number, state: PlaybackStatus['state']) => {
    const { a: loopA, b: loopB } = loopPointsRef.current;
    if (loopA === null || loopB === null || loopB <= loopA || state !== 'Playing') return;
    if (positionMs < loopB) {
      loopSeekSentAtRef.current = null;
      return;
    }
    // Still past point B long after the jump: it failed, and without another one the loop is over.
    const sentAt = loopSeekSentAtRef.current;
    if (sentAt !== null && Date.now() - sentAt < LOOP_SEEK_RETRY_MS) return;
    loopSeekSentAtRef.current = Date.now();
    if (!loopRestartRef.current?.(loopA)) void handleSeekRef.current(loopA);
  }, []);

  // Identity of the track the A-B points belong to.
  const loopTrackKeyRef = useRef<string | null>(null);
  /** The track, and what the engine plays it from: the file, its stems or a stem project. */
  const loadedSourceKeyRef = useRef<string | null>(null);
  /**
   * Drops the A-B points as soon as another track starts. When the same track is loaded anew
   * (its stems are switched on or off, or it finishes loading), the engine is told about the loop
   * again: it keeps the loop for what it had loaded when it was told.
   */
  const followLoopTrack = useCallback((status: LoadedSource) => {
    const track = status.current_track;
    const trackKey = track ? track.uri || String(track.track_id ?? '') : '';
    if (!trackKey) return;
    const previousKey = loopTrackKeyRef.current;
    loopTrackKeyRef.current = trackKey;
    const sourceKey = [
      trackKey,
      Boolean(status.is_stems_active),
      status.active_stem_project_id ?? '',
      Boolean(status.is_loading),
    ].join('|');
    const previousSourceKey = loadedSourceKeyRef.current;
    loadedSourceKeyRef.current = sourceKey;

    if (previousKey !== null && previousKey !== trackKey) {
      loopPointsRef.current = { a: null, b: null };
      loopSeekSentAtRef.current = null;
      setLoopPointA(null);
      setLoopPointB(null);
      return;
    }
    if (previousSourceKey === null || previousSourceKey === sourceKey) return;
    const { a, b } = loopPointsRef.current;
    if (a !== null && b !== null && b > a) sendSectionLoop(true);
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
