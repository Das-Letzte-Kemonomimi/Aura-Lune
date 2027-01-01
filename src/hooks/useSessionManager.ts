import type { Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';
import { useSwitchSetting } from './useSwitchSetting';

/**
 * Manages the `restore_session_on_startup` user preference in SQLite.
 * Playback session snapshots (`playback_session_state`) are owned and persisted
 * directly by the Rust host (`SessionSaver` + `shutdown::on_exit` + `app_init`).
 */
export function useSessionManager({ showMessage, loc }: Messenger) {
  const [restoreSessionOnStartup, setRestoreSessionOnStartup] = useSwitchSetting('restore_session_on_startup', {
    fallback: true,
    messages: { on: loc.notifications.restoreSessionMsgOn, off: loc.notifications.restoreSessionMsgOff },
    showMessage,
    loc,
  });

  return {
    restoreSessionOnStartup,
    handleToggleRestoreSessionOnStartup: useStableCallback(() => setRestoreSessionOnStartup(!restoreSessionOnStartup)),
  };
}
