import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { SoundAnalysisStatus } from '../types/discovery';

/** How often the progress is read while it is on screen. */
export const SOUND_ANALYSIS_POLL_MS = 2000;

/** Progress of the background sound analysis, and the switch that pauses it. */
export function useSoundAnalysis() {
  const [status, setStatus] = useState<SoundAnalysisStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<SoundAnalysisStatus>('get_sound_analysis_status'));
    } catch (e: unknown) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), SOUND_ANALYSIS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const setEnabled = useCallback(
    async (enabled: boolean) => {
      setError(null);
      try {
        await invoke('set_sound_analysis_enabled', { enabled });
        await refresh();
      } catch (e: unknown) {
        setError(errorMessage(e));
      }
    },
    [refresh],
  );

  return { status, error, setEnabled };
}
