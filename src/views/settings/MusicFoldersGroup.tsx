import React, { useEffect, useState } from 'react';
import { Folder, FolderPlus, RefreshCw, Trash2 } from '../../components/ui/icons';
import { Badge, Button, Callout, IconButton, SettingRow, SettingsGroup } from '../../components/ui';
import type { Translations } from '../../i18n';
import type { LibraryFolder, LibraryRefreshProgress, LibraryRefreshSummary } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { LibraryRefreshPanel } from '../library/sections/LibraryRefreshPanel';
import { ToggleRow } from './ToggleRow';

export interface MusicFoldersGroupProps {
  loc: Translations;
  libraryFolders: LibraryFolder[];
  libraryFoldersBusy: boolean;
  libraryFoldersError: string | null;
  libraryFolderCoveredBy: string | null;
  onReloadLibraryFolders: () => void;
  onAddLibraryFolder: () => void;
  onRemoveLibraryFolder: (path: string) => void;
  onCheckLibraryFolders: () => void;
  onFullScan: () => void;
  checkLibraryOnStartup: boolean;
  onToggleCheckLibraryOnStartup: (enabled: boolean) => void;
  watchLibraryFolders: boolean;
  onToggleWatchLibraryFolders: (enabled: boolean) => void;
  libraryRefresh: LibraryRefreshProgress;
  libraryRefreshSummary: LibraryRefreshSummary | null;
  dismissLibraryRefreshSummary: () => void;
}

/** Music folders: add and remove them, check for changes or scan everything again. */
export const MusicFoldersGroup: React.FC<MusicFoldersGroupProps> = ({
  loc,
  libraryFolders,
  libraryFoldersBusy,
  libraryFoldersError,
  libraryFolderCoveredBy,
  onReloadLibraryFolders,
  onAddLibraryFolder,
  onRemoveLibraryFolder,
  onCheckLibraryFolders,
  onFullScan,
  checkLibraryOnStartup,
  onToggleCheckLibraryOnStartup,
  watchLibraryFolders,
  onToggleWatchLibraryFolders,
  libraryRefresh,
  libraryRefreshSummary,
  dismissLibraryRefreshSummary,
}) => {
  const [confirmingPath, setConfirmingPath] = useState<string | null>(null);
  const text = loc.settings.libraryFolders;
  const disabled = libraryFoldersBusy || libraryRefresh.running;

  // Track counts change outside this window (imports, drag and drop).
  useEffect(() => {
    onReloadLibraryFolders?.();
  }, [onReloadLibraryFolders]);

  const handleConfirmRemove = (path: string) => {
    setConfirmingPath(null);
    onRemoveLibraryFolder(path);
  };

  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup
        label={text.title}
        actions={
          <Button variant="tinted" tone="cyan" size="sm" disabled={disabled} onClick={onAddLibraryFolder}>
            <FolderPlus />
            {text.add}
          </Button>
        }
      >
        {libraryFolders.length === 0 ? (
          <p className="px-4 py-3 text-ui text-fg-muted">{text.empty}</p>
        ) : (
          <ul className="divide-y divide-line">
            {libraryFolders.map((folder) => (
              <li key={folder.path} className="px-4 py-3">
                <div className="flex items-center gap-3">
                  <Folder size={16} className="shrink-0 text-accent-cyan" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-mono text-ui text-fg" title={folder.path}>
                      {folder.path}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                      {fmt(text.songs, String(folder.track_count))}
                      {!folder.available && (
                        <Badge tone="amber" size="xs">
                          {text.unavailable}
                        </Badge>
                      )}
                    </p>
                  </div>
                  <IconButton
                    size="sm"
                    label={fmt(text.removeLabel, folder.path)}
                    disabled={disabled}
                    onClick={() => setConfirmingPath(folder.path)}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
                {confirmingPath === folder.path && (
                  <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                    <p className="mr-auto text-xs text-fg-muted">{fmt(text.removeConfirm, String(folder.track_count))}</p>
                    <Button variant="danger" size="sm" disabled={disabled} onClick={() => handleConfirmRemove(folder.path)}>
                      {text.remove}
                    </Button>
                    <Button size="sm" onClick={() => setConfirmingPath(null)}>
                      {loc.common.cancel}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <SettingRow
          compact
          title={text.check}
          description={text.checkDesc}
          control={
            <Button size="sm" disabled={disabled || libraryFolders.length === 0} onClick={onCheckLibraryFolders}>
              <RefreshCw />
              {text.check}
            </Button>
          }
        />
        <SettingRow
          compact
          title={text.fullScan}
          description={text.fullScanDesc}
          control={
            <Button size="sm" disabled={disabled} onClick={onFullScan}>
              {text.fullScan}
            </Button>
          }
        />
        <ToggleRow
          title={text.watch}
          description={text.watchDesc}
          checked={watchLibraryFolders}
          onChange={onToggleWatchLibraryFolders}
        />
        <ToggleRow
          title={text.startup}
          description={text.startupDesc}
          checked={checkLibraryOnStartup}
          onChange={onToggleCheckLibraryOnStartup}
        />
      </SettingsGroup>

      {libraryFoldersError && <Callout tone="danger">{`${loc.common.errorPrefix} ${libraryFoldersError}`}</Callout>}
      {libraryFolderCoveredBy && <Callout tone="cyan">{fmt(text.alreadyIncluded, libraryFolderCoveredBy)}</Callout>}
      <LibraryRefreshPanel
        loc={loc}
        libraryRefresh={libraryRefresh}
        libraryRefreshSummary={libraryRefreshSummary}
        dismissLibraryRefreshSummary={dismissLibraryRefreshSummary}
      />
    </div>
  );
};
