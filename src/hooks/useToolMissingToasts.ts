import { useEffect } from 'react';
import { TOOL_MISSING_EVENT } from '../api/ipc';
import type { Translations } from '../i18n';
import { requestOpenSettings } from '../state/settingsNavigation';
import type { ToastAction } from './useToasts';

/**
 * Turns every "yt-dlp / Deno is missing" failure (any command, or playback) into an error
 * toast with a button that opens Settings → External tools. Mount once, at the app root.
 */
export function useToolMissingToasts(
  showMessage: (text: string, isError?: boolean, action?: ToastAction) => void,
  loc: Translations,
): void {
  const actionLabel = loc.tools.openSettings;
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handler = (event: Event) => {
      const message = (event as CustomEvent<string>).detail;
      if (!message) return;
      showMessage(message, true, { label: actionLabel, onClick: () => requestOpenSettings('tools') });
    };
    window.addEventListener(TOOL_MISSING_EVENT, handler);
    return () => window.removeEventListener(TOOL_MISSING_EVENT, handler);
  }, [actionLabel, showMessage]);
}
