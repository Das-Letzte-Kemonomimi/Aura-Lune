import React, { useEffect } from 'react';
import { FolderPlus, RefreshCw } from '../../components/ui/icons';
import { Button, Callout, SettingRow, SettingsGroup } from '../../components/ui';
import type { Translations } from '../../i18n';
import type { LibraryFolder, LibraryRefreshProgress, LibraryRefreshSummary } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { LibraryFolderList } from '../../components/library/LibraryFolderList';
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
  const text = loc.settings.libraryFolders;
  const disabled = libraryFoldersBusy || libraryRefresh.running;

  // Track counts change outside this window (imports, drag and drop).
  useEffect(() => {
    onReloadLibraryFolders?.();
  }, [onReloadLibraryFolders]);

  return (
    <div className="flex flex-col gap-3">
      <SettingsGroup
        label={text.title}
        actions={
          <Button variant="secondary" size="sm" disabled={disabled} onClick={onAddLibraryFolder}>
            <FolderPlus />
            {text.add}
          </Button>
        }
      >
        {libraryFolders.length === 0 ? (
          <p className="px-4 py-3 text-ui text-fg-muted">{text.empty}</p>
        ) : (
          <LibraryFolderList loc={loc} folders={libraryFolders} disabled={disabled} onRemove={onRemoveLibraryFolder} />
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
