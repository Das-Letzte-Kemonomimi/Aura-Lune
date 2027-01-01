import { useCallback, useEffect, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import { readPortablePreferences } from '../state/portablePreferences';
import { BACKUP_PARTS, type BackupPart } from '../types/backup';
import type { LibraryRefreshSummary } from '../types/library';
import type { ResetAction, SafetyCopy } from '../types/maintenance';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { saveBackup } from './useBackupManager';
import { resetTargetTitle } from './useMaintenanceNotice';
import { useStableCallback } from './useStableCallback';

export interface UseMaintenanceManagerOptions extends Messenger {
  /** Reloads what a reset may have changed. */
  onDataChanged: () => Promise<unknown>;
}

/** The parts a backup made just before `action` holds. */
function partsToSave(action: ResetAction): readonly BackupPart[] {
  if (action === 'everything') return BACKUP_PARTS;
  if (action === 'rebuild') return ['playlists', 'favourites', 'plays'];
  return [action];
}

/** Resets, the library rebuild and the safety copies made before each of them. */
export function useMaintenanceManager({ loc, showMessage, onDataChanged }: UseMaintenanceManagerOptions) {
  /** `null` until they are listed, which takes a moment when old ones have to be checked first. */
  const [copies, setCopies] = useState<SafetyCopy[] | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  /** The result of the last action, shown on the page: plain toasts are hidden in this app. */
  const [notice, setNotice] = useState<string | null>(null);
  const { maintenance: t } = loc;
  const attempt = useAttempt({ showMessage, loc });

  const refreshCopies = useCallback(
    () => invoke<SafetyCopy[]>('list_safety_copies').then(setCopies, logFailure('Failed to list the safety copies')),
    [],
  );
  useEffect(() => void refreshCopies(), [refreshCopies]);

  /** Runs one action at a time. Resolves to whether it was carried out. */
  const run = useStableCallback(async (action: () => Promise<boolean>): Promise<boolean> => {
    setIsBusy(true);
    setNotice(null);
    let isCarriedOut = false;
    await attempt(async () => {
      isCarriedOut = await action();
    });
    setIsBusy(false);
    void refreshCopies();
    return isCarriedOut;
  });

  /**
   * `backupFirst` asks for a file first; cancelling that cancels the reset. `onRebuildStart` is
   * called when a rebuild begins: it takes long and shows its progress on the page.
   */
  const reset = useStableCallback((action: ResetAction, backupFirst: boolean, onRebuildStart: () => void) => run(async () => {
    if (backupFirst && !(await saveBackup(partsToSave(action)))) return false;
    const preferences = readPortablePreferences();
    if (action === 'rebuild') {
      onRebuildStart();
      const summary = await invoke<LibraryRefreshSummary>('rebuild_library', { interface: preferences });
      await onDataChanged();
      setNotice(summary.cancelled ? t.rebuildStopped : fmt(t.rebuilt, summary.tracks_checked));
      return true;
    }
    if (await invoke<boolean>('reset_data', { target: action, interface: preferences })) {
      setNotice(t.restarting);
      return true;
    }
    await onDataChanged();
    setNotice(fmt(t.resetDone, resetTargetTitle(action, loc)));
    return true;
  }));

  const restoreCopy = useStableCallback((fileName: string) => run(async () => {
    await invoke('restore_safety_copy', { fileName, interface: readPortablePreferences() });
    setNotice(t.restarting);
    return true;
  }));

  const deleteCopy = useStableCallback((fileName: string) => run(async () => {
    await invoke('delete_safety_copy', { fileName });
    return true;
  }));

  return { copies, refreshCopies, isBusy, notice, setNotice, run, reset, restoreCopy, deleteCopy };
}

export type UseMaintenanceManagerReturn = ReturnType<typeof useMaintenanceManager>;
