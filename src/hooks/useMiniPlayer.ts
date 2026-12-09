import { useCallback, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';

interface UseMiniPlayerOptions {
  showMessage?: (message: string, isError?: boolean) => void;
  /** Start of the toast text, e.g. "Error:". */
  errorPrefix?: string;
}

/** Manages the floating mini-player window mode via Tauri IPC. */
export function useMiniPlayer({ showMessage, errorPrefix = '' }: UseMiniPlayerOptions = {}) {
  const [isMiniPlayer, setIsMiniPlayer] = useState(false);

  const toggleMiniPlayer = useCallback(async () => {
    const next = !isMiniPlayer;
    try {
      await invoke('set_mini_player_mode', { mini: next });
      setIsMiniPlayer(next);
    } catch (e: unknown) {
      console.error('Failed to toggle the mini-player mode:', errorMessage(e));
      showMessage?.(`${errorPrefix} ${errorMessage(e)}`.trim(), true);
    }
  }, [isMiniPlayer, showMessage, errorPrefix]);

  return { isMiniPlayer, setIsMiniPlayer, toggleMiniPlayer };
}
