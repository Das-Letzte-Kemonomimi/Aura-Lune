import { errorMessage } from '../api/ipc';
import type { Translations } from '../i18n';
import { useStableCallback } from './useStableCallback';
import type { ShowMessage } from './useToasts';

/** What a hook needs to tell the user something in their language. */
export interface Messenger {
  showMessage: ShowMessage;
  loc: Translations;
}

/**
 * Returns `attempt(task)`: runs the task, shows the user the error when it fails, and answers
 * whether it succeeded. Its identity never changes.
 */
export function useAttempt({ showMessage, loc }: Messenger) {
  return useStableCallback(async (task: () => Promise<unknown>): Promise<boolean> => {
    try {
      await task();
      return true;
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return false;
    }
  });
}
