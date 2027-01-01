import { TOOL_MISSING_EVENT } from '../api/ipc';
import { requestOpenSettings } from '../state/settingsNavigation';
import type { Messenger } from './useAttempt';
import { useWindowEvent } from './useWindowEvent';

/**
 * Turns every "yt-dlp / Deno is missing" failure (any command, or playback) into an error
 * toast with a button that opens Settings → External tools. Mount once, at the app root.
 */
export function useToolMissingToasts({ showMessage, loc }: Messenger): void {
  useWindowEvent(TOOL_MISSING_EVENT, ({ detail: message }) => {
    showMessage(message, true, { label: loc.tools.openSettings, onClick: () => requestOpenSettings('tools') });
  });
}
