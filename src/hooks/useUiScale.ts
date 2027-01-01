import { useEffect } from 'react';
import { fmt } from '../utils/fmt';
import { parseUiScale, UI_SCALE_KEY } from '../utils/uiScale';
import type { Messenger } from './useAttempt';
import { usePersistedState } from './usePersistedState';
import { useStableCallback } from './useStableCallback';

/** The offered zoom steps, and how wide the centred column may be at each. */
const SCALE_STEPS = [
  { scale: 1.0, label: 'scale100', maxWidth: '1500px' },
  { scale: 1.1, label: 'scale110', maxWidth: '1780px' },
  { scale: 1.2, label: 'scale120', maxWidth: '2050px' },
  { scale: 1.3, label: 'scale130', maxWidth: '2350px' },
] as const;

/** Index of the largest step that is not above the scale. */
const stepOf = (scale: number) => Math.max(0, SCALE_STEPS.findLastIndex((step) => scale >= step.scale - 0.02));

/** The zoom of the whole interface. */
export function useUiScale({ showMessage, loc }: Messenger) {
  const [uiScale, setUiScale] = usePersistedState<number>(UI_SCALE_KEY, 1.0, { parse: parseUiScale });
  useEffect(() => {
    document.documentElement.style.zoom = String(uiScale);
  }, [uiScale]);
  const step = stepOf(uiScale);

  const handleSelectScale = useStableCallback((scale: number) => {
    setUiScale(scale);
    showMessage(fmt(loc.notifications.scaleLabel, loc.notifications[SCALE_STEPS[stepOf(scale)].label]));
  });
  /** The next step; the largest one goes back to the first. */
  const handleIncreaseScale = useStableCallback(() =>
    handleSelectScale(SCALE_STEPS[(step + 1) % SCALE_STEPS.length].scale),
  );
  const handleDecreaseScale = useStableCallback(() => handleSelectScale(SCALE_STEPS[Math.max(0, step - 1)].scale));
  const handleResetScale = useStableCallback(() => handleSelectScale(1.0));

  return {
    uiScale,
    columnMaxWidth: SCALE_STEPS[step].maxWidth,
    handleSelectScale,
    handleIncreaseScale,
    handleDecreaseScale,
    handleResetScale,
  };
}
