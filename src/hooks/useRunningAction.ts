import { useState } from 'react';

/**
 * Tells several buttons apart that share one busy state: the one whose action runs shows its
 * spinner, the others wait. Spread `buttonState(name)` on each `Button`.
 */
export function useRunningAction<Name extends string>(isBlocked = false) {
  const [running, setRunning] = useState<Name | null>(null);

  const run = async (name: Name, action: () => Promise<unknown>) => {
    setRunning(name);
    try {
      await action();
    } finally {
      setRunning(null);
    }
  };

  const buttonState = (name: Name) => ({
    busy: running === name,
    disabled: running !== name && (running !== null || isBlocked),
  });

  return { run, buttonState };
}
