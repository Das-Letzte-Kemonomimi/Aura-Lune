import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import { readPortablePreferences } from '../state/portablePreferences';
import { BACKUP_PARTS, type BackupPart } from '../types/backup';
import type { LibraryRefreshSummary } from '../types/library';
import type { ResetAction, SafetyCopy } from '../types/maintenance';
import { fmt } from '../utils/fmt';
import { saveBackup } from './useBackupManager';
import { resetTargetTitle } from './useMaintenanceNotice';

export interface UseMaintenanceManagerOptions {
  loc: Translations;
  showMessage: (msg: string, isError?: boolean) => void;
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
  const errorPrefix = loc.common.errorPrefix;

  const refreshCopies = useCallback(async () => {
    try {
      setCopies((await invoke<SafetyCopy[]>('list_safety_copies')) ?? []);
    } catch (e: unknown) {
      console.warn('Failed to list the safety copies:', errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void refreshCopies();
  }, [refreshCopies]);

  /** Runs one action at a time. Resolves to whether it was carried out. */
  const run = useCallback(async (action: () => Promise<boolean>): Promise<boolean> => {
    setIsBusy(true);
    setNotice(null);
    try {
      return await action();
    } catch (e: unknown) {
      showMessage(`${errorPrefix} ${errorMessage(e)}`, true);
      return false;
    } finally {
      setIsBusy(false);
      void refreshCopies();
    }
  }, [errorPrefix, refreshCopies, showMessage]);

  /** `backupFirst` asks for a file first; cancelling that cancels the reset. */
  const reset = useCallback((action: ResetAction, backupFirst: boolean) => run(async () => {
    if (backupFirst && !(await saveBackup(partsToSave(action)))) return false;
    const preferences = readPortablePreferences();
    if (action === 'rebuild') {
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
  }), [loc, onDataChanged, run, t]);

  const restoreCopy = useCallback((fileName: string) => run(async () => {
    await invoke('restore_safety_copy', { fileName, interface: readPortablePreferences() });
    setNotice(t.restarting);
    return true;
  }), [run, t.restarting]);

  const deleteCopy = useCallback((fileName: string) => run(async () => {
    await invoke('delete_safety_copy', { fileName });
    return true;
  }), [run]);

  return { copies, refreshCopies, isBusy, notice, setNotice, run, reset, restoreCopy, deleteCopy };
}

export type UseMaintenanceManagerReturn = ReturnType<typeof useMaintenanceManager>;
