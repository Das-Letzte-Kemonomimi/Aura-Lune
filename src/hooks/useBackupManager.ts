import { useCallback, useEffect, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { Translations } from '../i18n';
import { readPortablePreferences } from '../state/portablePreferences';
import type { BackupPart, BackupPreview, CreatedBackup, RestoreMode, RestoreSummary } from '../types/backup';
import { formatBytes } from '../utils/fileSizeFormat';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

export interface UseBackupManagerOptions extends Messenger {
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
  const attempt = useAttempt({ showMessage, loc });

  const refreshWaitingSongs = useCallback(
    () => invoke<number>('count_waiting_songs').then(setWaitingSongs, logFailure('Failed to count the waiting songs')),
    [],
  );
  useEffect(() => void refreshWaitingSongs(), [refreshWaitingSongs]);

  /** Runs one action at a time and reports its failure. */
  const run = async (action: () => Promise<void>) => {
    setIsBusy(true);
    setNotice(null);
    await attempt(action);
    setIsBusy(false);
  };

  const createBackup = useStableCallback((parts: BackupPart[]) => run(async () => {
    const created = await saveBackup(parts);
    if (!created) return;
    setIsCreateOpen(false);
    setNotice(fmt(t.saved, formatBytes(created.size_bytes), created.path));
  }));

  const openBackup = useStableCallback(() => run(async () => {
    const path = await invoke<string | null>('pick_custom_file', {
      title: t.restoreTitle,
      filter: `*.auralune-backup *.json|${t.fileType}`,
    });
    if (!path) return;
    setOpened({ path, preview: await invoke<BackupPreview>('inspect_backup', { path }) });
  }));

  const restoreBackup = useStableCallback((parts: BackupPart[], mode: RestoreMode) => run(async () => {
    if (!opened) return;
    const summary = await invoke<RestoreSummary | null>('restore_backup', {
      path: opened.path,
      parts,
      mode,
      interface: readPortablePreferences(),
    });
    if (summary) await Promise.all([onRestored(), refreshWaitingSongs()]);
    setOpened(null);
    setNotice(summary ? describeRestore(summary, t) : restarting);
  }));

  const discardWaitingSongs = useStableCallback(() => run(async () => {
    await invoke('discard_waiting_songs');
    await refreshWaitingSongs();
  }));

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

export type UseBackupManagerReturn = ReturnType<typeof useBackupManager>;
