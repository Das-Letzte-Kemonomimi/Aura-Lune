import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke, type CommandName } from '../api/ipc';

/** How often the progress is read while it is on screen. */
export const ANALYSIS_POLL_MS = 2000;

/** Progress of an analysis that runs in the background, and the switch that pauses it. */
export function useBackgroundAnalysis<Status>(statusCommand: CommandName, switchCommand: CommandName) {
  const [status, setStatus] = useState<Status | null>(null);
  // Kept apart: the next read clears a failed read, but must not hide why the switch failed.
  const [readError, setReadError] = useState<string | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<Status>(statusCommand));
      setReadError(null);
    } catch (e: unknown) {
      setReadError(errorMessage(e));
    }
  }, [statusCommand]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), ANALYSIS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      setSwitchError(null);
      try {
        await invoke(switchCommand, { enabled });
        await refresh();
      } catch (e: unknown) {
        setSwitchError(errorMessage(e));
      }
    },
    [refresh, switchCommand],
  );

  return { status, error: switchError ?? readError, setEnabled };
}
