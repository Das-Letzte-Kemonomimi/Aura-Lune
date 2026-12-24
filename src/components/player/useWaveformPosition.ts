import { useCallback, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import { livePlayback, useLiveSelector } from '../../state/livePlayback';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';
import { WaveformClock } from './waveformClock';
import { clampFraction, scrollingView, wholeTrackView, zoomedTrackWidth, type WaveView } from './waveformView';

export interface UseWaveformPositionOptions {
  isScrolling: boolean;
  isPlaying: boolean;
  /** The user drags the wave or its overview, so it does not run on by itself. */
  isHeld: boolean;
  durationMs: number;
  /** How much of the track the scrolling wave shows. */
  windowMs: number;
  /** 0..100 */
  progress: number;
  positionMs: number;
  followLivePlayback: boolean;
  isDraggingRef: RefObject<boolean>;
  dragProgressRef: RefObject<number | null>;
}

/** Which moment the wave shows, and the part of the track around it. */
export function useWaveformPosition({
  isScrolling,
  isPlaying,
  isHeld,
  durationMs,
  windowMs,
  progress,
  positionMs,
  followLivePlayback,
  isDraggingRef,
  dragProgressRef,
}: UseWaveformPositionOptions) {
  const isMoving = isScrolling && isPlaying && !isHeld;
  const isLive = useLiveSelector((live) => followLivePlayback && live.ready);
  // Null while live, so that the once-a-second props change nothing below.
  const givenPositionMs = isLive ? null : positionMs;
  const givenProgress = isLive ? null : progress;
  const playingMs = useCallback(() => givenPositionMs ?? livePlayback.getSnapshot().positionMs, [givenPositionMs]);
  const playingFraction = useCallback(() => {
    if (givenProgress !== null) return clampFraction(givenProgress / 100);
    return durationMs > 0 ? clampFraction(playingMs() / durationMs) : 0;
  }, [givenProgress, durationMs, playingMs]);
  /** The position for the slider's value, which changes once a second while live. */
  const liveSecond = useLiveSelector((live) => (isLive ? Math.floor(live.positionMs / 1000) : null));
  const spokenMs = liveSecond === null ? positionMs : liveSecond * 1000;

  const clock = useMemo(() => new WaveformClock(), []);
  const scrollMsRef = useRef(positionMs);
  const syncClock = useCallback(() => {
    if (isMoving) {
      clock.sync(playingMs(), performance.now());
    } else {
      clock.reset(playingMs());
      scrollMsRef.current = playingMs();
    }
  }, [clock, isMoving, playingMs]);
  useLayoutEffect(syncClock, [syncClock]);

  /** The moment shown: the dragged one, or the playing one. */
  const shownFraction = useCallback(() => {
    if (isDraggingRef.current && dragProgressRef.current !== null) return clampFraction(dragProgressRef.current / 100);
    if (isScrolling) return durationMs > 0 ? clampFraction(scrollMsRef.current / durationMs) : 0;
    return playingFraction();
  }, [isDraggingRef, dragProgressRef, isScrolling, durationMs, playingFraction]);
  const viewFor = useCallback(
    (width: number): WaveView =>
      isScrolling ? scrollingView(width, zoomedTrackWidth(width, durationMs, windowMs), shownFraction()) : wholeTrackView(width),
    [isScrolling, durationMs, windowMs, shownFraction],
  );

  /** Moves the scrolling wave to the frame at `now`. True while it glides, so another frame is needed. */
  const advanceClock = useCallback((now: number): boolean => {
    // Reduced motion: the wave steps along with the position updates.
    const gliding = isMoving && !prefersReducedMotion();
    if (isMoving) scrollMsRef.current = gliding ? clock.positionAt(now) : playingMs();
    return gliding;
  }, [clock, isMoving, playingMs]);

  return { isMoving, isLive, spokenMs, playingMs, playingFraction, syncClock, advanceClock, shownFraction, viewFor };
}
