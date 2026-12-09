import { useState, useEffect, useCallback } from 'react';
import { errorMessage } from '../api/ipc';
import { getSetting, setSetting } from '../api/settings';
import type { Translations } from '../i18n';

export interface UseSessionManagerOptions {
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

/**
 * Manages the `restore_session_on_startup` user preference in SQLite.
 * Playback session snapshots (`playback_session_state`) are owned and persisted
 * directly by the Rust host (`SessionSaver` + `shutdown::on_exit` + `app_init`).
 */
export function useSessionManager({ showMessage, loc }: UseSessionManagerOptions) {
  const [restoreSessionOnStartup, setRestoreSessionOnStartup] = useState<boolean>(true);

  useEffect(() => {
    let cancelled = false;
    getSetting('restore_session_on_startup')
      .then((val) => {
        if (!cancelled && val !== null) {
          setRestoreSessionOnStartup(val !== 'false');
        }
      })
      .catch((e: unknown) =>
        console.warn('Error reading restore_session_on_startup:', errorMessage(e)),
      );
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggleRestoreSessionOnStartup = useCallback(async () => {
    const next = !restoreSessionOnStartup;
    setRestoreSessionOnStartup(next);
    try {
      await setSetting('restore_session_on_startup', next ? 'true' : 'false');
      showMessage(
        next ? loc.notifications.restoreSessionMsgOn : loc.notifications.restoreSessionMsgOff,
      );
    } catch (e: unknown) {
      console.warn('Error saving restore_session_on_startup:', errorMessage(e));
    }
  }, [
    loc.notifications.restoreSessionMsgOff,
    loc.notifications.restoreSessionMsgOn,
    restoreSessionOnStartup,
    showMessage,
  ]);

  return {
    restoreSessionOnStartup,
    setRestoreSessionOnStartup,
    handleToggleRestoreSessionOnStartup,
  };
}
