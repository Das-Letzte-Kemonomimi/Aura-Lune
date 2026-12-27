import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { Translations } from '../i18n';
import { readPortablePreferences } from '../state/portablePreferences';
import type { BackupPart, BackupPreview, CreatedBackup, RestoreMode, RestoreSummary } from '../types/backup';
import { formatBytes } from '../utils/fileSizeFormat';
import { fmt } from '../utils/fmt';

export interface UseBackupManagerOptions {
  loc: Translations;
  showMessage: (msg: string, isError?: boolean) => void;
  /** Reloads what a restore may have changed. */
  onRestored: () => Promise<unknown>;
}

/** The listener's own day, `YYYY-MM-DD`: `toISOString()` would give the UTC one. */
function localDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

/** Asks where to save a backup of `parts` and writes it; `null` when the listener cancels. */
export async function saveBackup(parts: readonly BackupPart[]): Promise<CreatedBackup | null> {
  const day = localDay(new Date());
  const destination = await invoke<string | null>('pick_save_destination', {
    defaultName: `aura-lune-${day}.auralune-backup`,
    extension: 'auralune-backup',
  });
  if (!destination) return null;
  return invoke<CreatedBackup>('create_backup', { destination, parts, interface: readPortablePreferences() });
}

/** What a restored backup brought back, in one line. */
export function describeRestore(summary: RestoreSummary, t: Translations['backup']): string {
  return [
    t.restored,
    summary.songs_waiting > 0 && fmt(t.restoredWaiting, summary.songs_waiting),
    summary.skipped > 0 && fmt(t.restoredSkipped, summary.skipped),
  ].filter(Boolean).join(' ');
}

/** Backup files: creating one, looking into one, restoring from it, and the songs still waiting. */
export function useBackupManager({ loc, showMessage, onRestored }: UseBackupManagerOptions) {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [opened, setOpened] = useState<{ path: string; preview: BackupPreview } | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [waitingSongs, setWaitingSongs] = useState(0);
  /** The result of the last action, shown on the page: plain toasts are hidden in this app. */
  const [notice, setNotice] = useState<string | null>(null);
  const { backup: t } = loc;
  const { restarting } = loc.maintenance;
  const errorPrefix = loc.common.errorPrefix;

  const refreshWaitingSongs = useCallback(async () => {
    try {
      setWaitingSongs((await invoke<number>('count_waiting_songs')) ?? 0);
    } catch (e: unknown) {
      console.warn('Failed to count the waiting songs:', errorMessage(e));
    }
  }, []);
  useEffect(() => {
    void refreshWaitingSongs();
  }, [refreshWaitingSongs]);

  /** Runs one action at a time and reports its failure. */
  const run = useCallback(async (action: () => Promise<void>) => {
    setIsBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (e: unknown) {
      showMessage(`${errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setIsBusy(false);
    }
  }, [errorPrefix, showMessage]);

  const createBackup = useCallback((parts: BackupPart[]) => run(async () => {
    const created = await saveBackup(parts);
    if (!created) return;
    setIsCreateOpen(false);
    setNotice(fmt(t.saved, formatBytes(created.size_bytes), created.path));
  }), [run, t.saved]);

  const openBackup = useCallback(() => run(async () => {
    const path = await invoke<string | null>('pick_custom_file', {
      title: t.restoreTitle,
      filter: `*.auralune-backup *.json|${t.fileType}`,
    });
    if (!path) return;
    setOpened({ path, preview: await invoke<BackupPreview>('inspect_backup', { path }) });
  }), [run, t.fileType, t.restoreTitle]);

  const restoreBackup = useCallback((parts: BackupPart[], mode: RestoreMode) => run(async () => {
    if (!opened) return;
    const summary = await invoke<RestoreSummary | null>('restore_backup', {
      path: opened.path,
      parts,
      mode,
      interface: readPortablePreferences(),
    });
    setOpened(null);
    if (!summary) {
      setNotice(restarting);
      return;
    }
    await Promise.all([onRestored(), refreshWaitingSongs()]);
    setNotice(describeRestore(summary, t));
  }), [onRestored, opened, refreshWaitingSongs, restarting, run, t]);

  const discardWaitingSongs = useCallback(() => run(async () => {
    await invoke('discard_waiting_songs');
    await refreshWaitingSongs();
  }), [refreshWaitingSongs, run]);

  return {
    isCreateOpen,
    openCreate: useCallback(() => setIsCreateOpen(true), []),
    closeCreate: useCallback(() => setIsCreateOpen(false), []),
    preview: opened?.preview ?? null,
    closePreview: useCallback(() => setOpened(null), []),
    isBusy,
    waitingSongs,
    notice,
    createBackup,
    openBackup,
    restoreBackup,
    discardWaitingSongs,
  };
}
