import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { useFrameLoop } from '../../hooks/useFrameLoop';
import { currentPositionMs, livePlayback } from '../../state/livePlayback';
import { prefersReducedMotion } from '../../utils/prefersReducedMotion';
import { sungShare } from './lyricsTiming';
import { SmoothClock } from './smoothClock';

export interface FillTiming {
  /** Correction set by the listener: positive when the lyrics come too early. */
  offsetMs: number;
  /** Position before the first live one arrives. */
  fallbackPositionMs: number;
}

const FILL_FPS = 60;

/**
 * Fills the `[data-piece]` elements inside `root` as they are sung: sets `--sung` (0–100%) on each,
 * without rendering. `pieces` must be memoised and in the order of the elements. With reduced
 * motion everything is filled at once.
 */
export function useSungFill(
  root: RefObject<HTMLElement | null>,
  pieces: readonly { startMs: number; endMs: number }[],
  { offsetMs, fallbackPositionMs }: FillTiming,
): void {
  const clockRef = useRef<SmoothClock | null>(null);
  const elementsRef = useRef<HTMLElement[]>([]);
  const shownRef = useRef<string[]>([]);

  const fill = (lyricMs: number) => {
    const still = prefersReducedMotion();
    elementsRef.current.forEach((element, i) => {
      if (!pieces[i]) return;
      const sung = `${(still ? 100 : sungShare(pieces[i], lyricMs) * 100).toFixed(1)}%`;
      if (shownRef.current[i] === sung) return;
      shownRef.current[i] = sung;
      element.style.setProperty('--sung', sung);
    });
  };

  // Before the first paint, so a line never flashes unfilled.
  useLayoutEffect(() => {
    elementsRef.current = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-piece]') ?? []);
    shownRef.current = [];
    fill(currentPositionMs(fallbackPositionMs) - offsetMs);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the fallback only matters at the start
  }, [root, pieces, offsetMs]);

  const { wake } = useFrameLoop(
    ({ now }) => {
      const clock = clockRef.current;
      if (!clock?.started) return false;
      const lyricMs = clock.positionAt(now) - offsetMs;
      fill(lyricMs);
      // Each event wakes the loop again, so it also rests on a line that is finished.
      return !clock.isStalled(now) && !prefersReducedMotion() && lyricMs < (pieces.at(-1)?.endMs ?? 0);
    },
    { maxFps: FILL_FPS, inBackground: 'live' },
  );

  useEffect(() => {
    const clock = new SmoothClock();
    clockRef.current = clock;
    const follow = () => {
      const { ready, positionMs } = livePlayback.getSnapshot();
      if (!ready) return;
      clock.update(positionMs, performance.now());
      wake();
    };
    follow();
    return livePlayback.subscribe(follow);
  }, [wake]);
}
