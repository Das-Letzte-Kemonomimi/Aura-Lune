import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStableCallback } from '../../../hooks/useStableCallback';
import { hasOpenDialog } from './bigScreenModel';

const HUD_AUTO_HIDE_MS = 3500;

/** What keeps the controls on screen while it lasts. */
export type HudHold = 'hover' | 'focus' | 'menu' | 'press';

/** Hides the controls of the full player after a few still seconds of playing. */
export function useHudVisibility(isPlaying: boolean, pinned: boolean) {
  const [isVisible, setIsVisible] = useState(true);
  const timerRef = useRef<number>(undefined);
  const holdsRef = useRef(new Set<HudHold>());
  const mayHide = isPlaying && !pinned;

  const hideWhenIdle = useStableCallback(() => {
    if (mayHide && holdsRef.current.size === 0 && !hasOpenDialog()) setIsVisible(false);
  });
  /** Shows the controls and starts the wait again. */
  const wake = useStableCallback(() => {
    setIsVisible(true);
    window.clearTimeout(timerRef.current);
    if (mayHide) timerRef.current = window.setTimeout(hideWhenIdle, HUD_AUTO_HIDE_MS);
  });
  const hold = useCallback(
    (reason: HudHold, active: boolean) => {
      if (active) holdsRef.current.add(reason);
      else holdsRef.current.delete(reason);
      wake();
    },
    [wake],
  );
  const isHeldBy = useCallback((reason: HudHold) => holdsRef.current.has(reason), []);

  useEffect(() => {
    wake();
    window.addEventListener('mousemove', wake);
    return () => {
      window.removeEventListener('mousemove', wake);
      window.clearTimeout(timerRef.current);
    };
  }, [mayHide, wake]);

  /** For the bars with controls: pointer and focus keep them from fading. */
  const chromeHandlers = useMemo(
    (): React.HTMLAttributes<HTMLDivElement> => ({
      onPointerEnter: () => hold('hover', true),
      onPointerLeave: () => hold('hover', false),
      onFocusCapture: () => hold('focus', true),
      onBlurCapture: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) hold('focus', false);
      },
    }),
    [hold],
  );

  return { isVisible, wake, hold, isHeldBy, chromeHandlers };
}
