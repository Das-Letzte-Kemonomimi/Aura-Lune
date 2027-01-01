import { invoke } from '../api/ipc';
import type { ImportedTheme } from '../types/backup';
import type { Theme } from '../types/theme';
import { fmt } from '../utils/fmt';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

export interface UseThemeFilesOptions extends Messenger {
  loadThemes: () => Promise<void>;
  /** Writes slider changes that are still waiting, so that they are part of an export. */
  flushPendingSave: () => Promise<void>;
  /** Drops them, when the theme they belong to goes away. */
  cancelPendingSave: () => void;
}

/** Theme files, deleting own themes and restoring built-in ones. */
export function useThemeFiles({ loc, showMessage, loadThemes, flushPendingSave, cancelPendingSave }: UseThemeFilesOptions) {
  const { themeFiles: t } = loc;
  const attempt = useAttempt({ showMessage, loc });

  const handleExportTheme = useStableCallback(async (theme: Theme) => {
    await attempt(async () => {
      const destination = await invoke<string | null>('pick_save_destination', {
        // Theme names may hold characters that file names cannot.
        defaultName: `${theme.name.replace(/[\\/:*?"<>|]/g, '-')}.auralune-theme`,
        extension: 'auralune-theme',
      });
      if (!destination) return;
      await flushPendingSave();
      const filePath = await invoke<string>('export_theme', { themeId: theme.id, destination });
      showMessage(fmt(t.exported, filePath), false, {
        label: loc.urlImport.showInFolder,
        onClick: () => void attempt(() => invoke('open_containing_folder', { filePath })),
      });
    });
  });

  const handleImportTheme = useStableCallback(async () => {
    await attempt(async () => {
      const path = await invoke<string | null>('pick_custom_file', {
        title: t.importTitle,
        filter: `*.auralune-theme *.json|${t.fileType}`,
      });
      if (!path) return;
      await flushPendingSave();
      const { theme, wallpaper_missing: isWallpaperMissing } = await invoke<ImportedTheme>('import_theme', { path });
      await loadThemes();
      const message = fmt(loc.notifications.themeImported, theme.name);
      showMessage(isWallpaperMissing ? `${message} ${t.wallpaperMissing}` : message, isWallpaperMissing);
    });
  });

  /** Runs a command that throws away the changes of a theme. */
  const discard = async (command: 'delete_theme' | 'restore_builtin_theme', theme: Theme, message: string) => {
    await attempt(async () => {
      cancelPendingSave();
      await invoke(command, { themeId: theme.id });
      await loadThemes();
      showMessage(fmt(message, theme.name));
    });
  };
  const handleDeleteTheme = useStableCallback((theme: Theme) => discard('delete_theme', theme, t.deleted));
  const handleRestoreTheme = useStableCallback((theme: Theme) => discard('restore_builtin_theme', theme, t.restored));

  return { handleExportTheme, handleImportTheme, handleDeleteTheme, handleRestoreTheme };
}
