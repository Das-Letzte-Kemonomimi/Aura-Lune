import { useCallback } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { ShowMessage } from './useToasts';
import type { Translations } from '../i18n';
import type { ImportedTheme } from '../types/backup';
import type { Theme } from '../types/theme';
import { fmt } from '../utils/fmt';

export interface UseThemeFilesOptions {
  loc: Translations;
  showMessage: ShowMessage;
  loadThemes: () => Promise<void>;
  /** Writes slider changes that are still waiting, so that they are part of an export. */
  flushPendingSave: () => Promise<void>;
  /** Drops them, when the theme they belong to goes away. */
  cancelPendingSave: () => void;
}

/** Theme files, deleting own themes and restoring built-in ones. */
export function useThemeFiles({ loc, showMessage, loadThemes, flushPendingSave, cancelPendingSave }: UseThemeFilesOptions) {
  const { themeFiles: t } = loc;
  const errorPrefix = loc.common.errorPrefix;
  const importedMessage = loc.notifications.themeImported;
  const { showInFolder } = loc.urlImport;

  const run = useCallback(async (action: () => Promise<void>) => {
    try {
      await action();
    } catch (e: unknown) {
      showMessage(`${errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [errorPrefix, showMessage]);

  const handleExportTheme = useCallback((theme: Theme) => run(async () => {
    const destination = await invoke<string | null>('pick_save_destination', {
      // Theme names may hold characters that file names cannot.
      defaultName: `${theme.name.replace(/[\\/:*?"<>|]/g, '-')}.auralune-theme`,
      extension: 'auralune-theme',
    });
    if (!destination) return;
    await flushPendingSave();
    const path = await invoke<string>('export_theme', { themeId: theme.id, destination });
    showMessage(fmt(t.exported, path), false, {
      label: showInFolder,
      onClick: () => void run(async () => {
        await invoke('open_containing_folder', { filePath: path });
      }),
    });
  }), [flushPendingSave, run, showInFolder, showMessage, t.exported]);

  const handleImportTheme = useCallback(() => run(async () => {
    const path = await invoke<string | null>('pick_custom_file', {
      title: t.importTitle,
      filter: `*.auralune-theme *.json|${t.fileType}`,
    });
    if (!path) return;
    await flushPendingSave();
    const imported = await invoke<ImportedTheme>('import_theme', { path });
    await loadThemes();
    const message = fmt(importedMessage, imported.theme.name);
    showMessage(imported.wallpaper_missing ? `${message} ${t.wallpaperMissing}` : message, imported.wallpaper_missing);
  }), [flushPendingSave, importedMessage, loadThemes, run, showMessage, t.fileType, t.importTitle, t.wallpaperMissing]);

  const handleDeleteTheme = useCallback((theme: Theme) => run(async () => {
    cancelPendingSave();
    await invoke('delete_theme', { themeId: theme.id });
    await loadThemes();
    showMessage(fmt(t.deleted, theme.name));
  }), [cancelPendingSave, loadThemes, run, showMessage, t.deleted]);

  const handleRestoreTheme = useCallback((theme: Theme) => run(async () => {
    cancelPendingSave();
    await invoke('restore_builtin_theme', { themeId: theme.id });
    await loadThemes();
    showMessage(fmt(t.restored, theme.name));
  }), [cancelPendingSave, loadThemes, run, showMessage, t.restored]);

  return { handleExportTheme, handleImportTheme, handleDeleteTheme, handleRestoreTheme };
}
