import { errorMessage } from '../../../api/ipc';
import type { LibraryViewProps } from '../LibraryView';

/** Runs `action` on what a click still has to read, and shows a message when the read fails. */
export async function whenRead<T>(
  { loc, showMessage }: Pick<LibraryViewProps, 'loc' | 'showMessage'>,
  read: Promise<T>,
  action: (result: T) => unknown,
): Promise<void> {
  try {
    await action(await read);
  } catch (e: unknown) {
    showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
  }
}
