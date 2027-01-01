import { useEffect, useRef, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import { livePlayback } from '../state/livePlayback';
import type { PlaybackStatus } from '../types/playback';
import { clampSeekToLoop } from '../utils/abLoop';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

/** Positions from the engine are ignored this long after a seek: they may still be the old ones. */
const SEEK_RELEASE_MS = 200;
/** A jump back to point A that has not shown by then did not happen, and is made again. */
const LOOP_SEEK_RETRY_MS = 1500;

/** What a status tells about the song the engine has loaded. */
type LoadedSource = Pick<PlaybackStatus, 'current_track' | 'is_stems_active' | 'active_stem_project_id' | 'is_loading'>;

const sendSectionLoop = (active: boolean) =>
  void invoke('set_section_loop', { active }).catch(logFailure('set_section_loop failed'));

export interface UseSeekAndLoopOptions extends Messenger {
  seekFadeEnabled: boolean;
}

/** Seeking and the A-B loop. They belong together: a seek stays inside the loop, and the loop seeks. */
export function useSeekAndLoop({ seekFadeEnabled, showMessage, loc }: UseSeekAndLoopOptions) {
  const attempt = useAttempt({ showMessage, loc });
  /** True while the listener seeks: engine positions must not pull the slider back. */
  const isSeekingRef = useRef<boolean>(false);
  const releaseTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(releaseTimerRef.current), []);

  const [loopPointA, setLoopPointA] = useState<number | null>(null);
  const [loopPointB, setLoopPointB] = useState<number | null>(null);
  const loopPointsRef = useRef<{ a: number | null; b: number | null }>({ a: null, b: null });
  useEffect(() => {
    loopPointsRef.current = { a: loopPointA, b: loopPointB };
  }, [loopPointA, loopPointB]);

  // The engine has to know, or it moves on to the next track before point B is reached.
  const hasSectionLoop = loopPointA !== null && loopPointB !== null && loopPointB > loopPointA;
  useEffect(() => sendSectionLoop(hasSectionLoop), [hasSectionLoop]);

  /** Position before the first preview of a drag, null while nothing is dragged. */
  const previewStartRef = useRef<number | null>(null);
  const seekSeqRef = useRef(0);

  /** Shows a position of the listener's own, which the engine must not overwrite yet. */
  const holdPosition = (positionMs: number) => {
    isSeekingRef.current = true;
    clearTimeout(releaseTimerRef.current);
    livePlayback.publish({ positionMs });
    return ++seekSeqRef.current;
  };

  const handleSeekPreview = useStableCallback((val: number) => {
    previewStartRef.current ??= livePlayback.getSnapshot().positionMs;
    holdPosition(val);
  });

  /** Gives a drag up: back to the playing position, which the engine updates from here on. */
  const handleSeekCancel = useStableCallback(() => {
    if (previewStartRef.current === null) return;
    holdPosition(previewStartRef.current);
    previewStartRef.current = null;
    isSeekingRef.current = false;
  });

  const handleSeekCommit = useStableCallback(async (target: number, fade: boolean = seekFadeEnabled) => {
    previewStartRef.current = null;
    // While an A-B loop is active, seeks outside [A, B) snap to A.
    const { a: loopA, b: loopB } = loopPointsRef.current;
    const positionMs = clampSeekToLoop(target, loopA, loopB);
    const seq = holdPosition(positionMs);
    await attempt(() => invoke('seek', { positionMs, fade }));
    if (seq !== seekSeqRef.current) return;
    releaseTimerRef.current = setTimeout(() => {
      isSeekingRef.current = false;
    }, SEEK_RELEASE_MS);
  });
  /** A seek with the listener's fade setting. */
  const handleSeek = useStableCallback((positionMs: number) => handleSeekCommit(positionMs));

  // Practice mode's hook into the loop: called at point B; `true` means it does the jump itself.
  const loopRestartRef = useRef<((loopStartMs: number) => boolean) | null>(null);
  /** When the jump back to point A was asked for, null once the position is before point B again. */
  const loopSeekSentAtRef = useRef<number | null>(null);

  /** Jumps back to point A at point B. Called with every position (~50 ms accuracy). */
  const enforceSectionLoop = useStableCallback((positionMs: number, state: PlaybackStatus['state']) => {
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
    if (!loopRestartRef.current?.(loopA)) void handleSeek(loopA);
  });

  /** The track the A-B points belong to, and what the engine plays it from: file, stems or project. */
  const loadedRef = useRef<{ trackKey: string; sourceKey: string } | null>(null);
  /**
   * Drops the A-B points as soon as another track starts. When the same track is loaded anew
   * (its stems are switched on or off, or it finishes loading), the engine is told about the loop
   * again: it keeps the loop for what it had loaded when it was told.
   */
  const followLoopTrack = useStableCallback((status: LoadedSource) => {
    const track = status.current_track;
    const trackKey = track?.uri || String(track?.track_id ?? '');
    if (!trackKey) return;
    const sourceKey = [
      Boolean(status.is_stems_active),
      status.active_stem_project_id ?? '',
      Boolean(status.is_loading),
    ].join('|');
    const previous = loadedRef.current;
    loadedRef.current = { trackKey, sourceKey };
    if (!previous) return;

    if (previous.trackKey !== trackKey) {
      loopPointsRef.current = { a: null, b: null };
      loopSeekSentAtRef.current = null;
      setLoopPointA(null);
      setLoopPointB(null);
      return;
    }
    const { a, b } = loopPointsRef.current;
    if (previous.sourceKey !== sourceKey && a !== null && b !== null && b > a) sendSectionLoop(true);
  });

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
