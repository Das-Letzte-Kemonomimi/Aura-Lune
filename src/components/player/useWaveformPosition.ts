import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { currentPositionMs, useLiveSelector } from '../../state/livePlayback';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';
import type { WavePointer } from './useWaveformDrag';
import { WaveformClock } from './waveformClock';
import { clampFraction, scrollingView, wholeTrackView, zoomedTrackWidth, type WaveView } from './waveformView';

interface UseWaveformPositionOptions {
  isScrolling: boolean;
  /** The scrolling wave runs on by itself between position updates: it plays and nobody drags it. */
  isMoving: boolean;
  durationMs: number;
  /** How much of the track the scrolling wave shows. */
  windowMs: number;
  /** Position before the first live one arrives. */
  positionMs: number;
  pointerRef: RefObject<WavePointer>;
}

/** Which moment the wave shows, and the part of the track around it. */
export function useWaveformPosition({
  isScrolling,
  isMoving,
  durationMs,
  windowMs,
  positionMs,
  pointerRef,
}: UseWaveformPositionOptions) {
  // Null while live, so that the once-a-second props change nothing below.
  const fallbackMs = useLiveSelector((live) => (live.ready ? null : positionMs));
  const playingMs = useCallback(() => currentPositionMs(fallbackMs ?? 0), [fallbackMs]);
  const playingFraction = useCallback(
    () => (durationMs > 0 ? clampFraction(playingMs() / durationMs) : 0),
    [durationMs, playingMs],
  );

  const [clock] = useState(() => new WaveformClock());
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

  /** Moves the scrolling wave to the frame at `now`. True while it glides, so another frame is needed. */
  const advanceClock = (now: number): boolean => {
    if (!isMoving) return false;
    // Reduced motion: the wave steps along with the position updates.
    const gliding = !prefersReducedMotion();
    scrollMsRef.current = gliding ? clock.positionAt(now) : playingMs();
    return gliding;
  };

  /** The moment shown: the dragged one, or the playing one. */
  const shownFraction = (): number => {
    const { drag } = pointerRef.current;
    if (drag) return drag.fraction;
    if (!isScrolling) return playingFraction();
    return durationMs > 0 ? clampFraction(scrollMsRef.current / durationMs) : 0;
  };
  const viewFor = (width: number): WaveView =>
    isScrolling ? scrollingView(width, zoomedTrackWidth(width, durationMs, windowMs), shownFraction()) : wholeTrackView(width);

  return { playingMs, playingFraction, syncClock, advanceClock, shownFraction, viewFor };
}
