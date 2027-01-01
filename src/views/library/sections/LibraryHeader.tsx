import React, { useState } from 'react';
import {
  Copy,
  Download,
  FileCode,
  FileEdit,
  FilePlus,
  FolderOpen,
  FolderPlus,
  Globe,
  ImageDown,
  Image as ImageIcon,
  ListPlus,
  MoreHorizontal,
  Music,
  Play,
  RefreshCw,
  Save,
  Shuffle,
} from '../../../components/ui/icons';
import { Badge, Button, ConfirmDialog, IconButton, MenuDivider, MenuItem, PageHeader, Popover, Spinner } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import type { LibraryViewProps } from '../LibraryView';

export type LibraryHeaderProps = Pick<
  LibraryViewProps,
  | 'loc'
  | 'albums'
  | 'albumsWithoutCoverCount'
  | 'coverSyncProgress'
  | 'handleShuffleAll'
  | 'setShowDownloadHub'
  | 'onOpenDownloads'
  | 'handlePickFolder'
  | 'handlePickFiles'
  | 'setIsScanFolderOpen'
  | 'isScanFolderOpen'
  | 'libraryRefresh'
  | 'startLibraryRefresh'
  | 'updateDownloadCovers'
  | 'handleTriggerBackgroundCoverFetch'
  | 'setIsDuplicateFinderOpen'
  | 'setIsFileRenamerOpen'
  | 'setIsCueModalOpen'
  | 'librarySummary'
> & {
  /** Actions on the whole filtered list; left out while the list is empty or not on screen. */
  listActions?: { play: () => void; addToQueue: () => void; saveAsPlaylist: () => void };
  /** What is below has the main button of the page (an open album or artist, an empty library). */
  isSecondary?: boolean;
};

/** Library title with its totals, the main actions, and a menu with imports and upkeep tools. */
export const LibraryHeader: React.FC<LibraryHeaderProps> = ({
  albums,
  albumsWithoutCoverCount,
  coverSyncProgress,
  handlePickFiles,
  handlePickFolder,
  handleShuffleAll,
  handleTriggerBackgroundCoverFetch,
  isScanFolderOpen,
  isSecondary = false,
  libraryRefresh,
  librarySummary,
  listActions,
  loc,
  onOpenDownloads,
  setIsCueModalOpen,
  setIsDuplicateFinderOpen,
  setIsFileRenamerOpen,
  setIsScanFolderOpen,
  setShowDownloadHub,
  startLibraryRefresh,
  updateDownloadCovers,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmingCovers, setConfirmingCovers] = useState(false);
  const isSyncingCovers = coverSyncProgress.running;
  const isRefreshing = libraryRefresh.running;
  const refreshPercent = libraryRefresh.total > 0 ? Math.round((libraryRefresh.processed / libraryRefresh.total) * 100) : 0;
  const youtubeSongs = librarySummary.youtube_songs_without_album;
  const totals = [
    fmt(loc.library.artistTracksCount, String(librarySummary.total_tracks)),
    fmt(loc.library.artistAlbumsCount, String(albums.length)),
    formatAlbumDuration(librarySummary.total_duration_ms),
  ];

  return (
    <PageHeader
      icon={<Music />}
      title={loc.library.title}
      description={totals.filter(Boolean).join(' · ')}
      actions={
        <>
          <Button variant={isSecondary ? 'secondary' : 'primary'} onClick={() => handleShuffleAll()} title={loc.library.shuffleAllTooltip}>
            <Shuffle /> {loc.library.shuffleAll}
          </Button>
          {listActions && (
            <Button onClick={listActions.play}>
              <Play fill="currentColor" /> {loc.library.playList}
            </Button>
          )}
          <Button onClick={handlePickFolder}>
            <FolderPlus /> {loc.library.addFolder}
          </Button>
          <Popover
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            closeOnSelect
            align="end"
            label={loc.library.moreActions}
            className="min-w-64"
            trigger={
              <IconButton
                variant="secondary"
                label={loc.library.moreActions}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                {isSyncingCovers || isRefreshing ? <Spinner /> : <MoreHorizontal />}
              </IconButton>
            }
          >
            <MenuItem
              icon={isRefreshing ? <Spinner size="sm" /> : <RefreshCw />}
              disabled={isRefreshing}
              onClick={() => void startLibraryRefresh()}
              title={loc.library.refreshLibraryTooltip}
            >
              <span className="flex items-center justify-between gap-2">
                {loc.library.refreshLibrary}
                {isRefreshing && <Badge size="xs" mono>{refreshPercent}%</Badge>}
              </span>
            </MenuItem>
            {listActions && (
              <>
                <MenuItem icon={<ListPlus />} onClick={listActions.addToQueue}>{loc.library.queueList}</MenuItem>
                <MenuItem icon={<Save />} onClick={listActions.saveAsPlaylist}>{loc.library.saveListAsPlaylist}</MenuItem>
              </>
            )}
            <MenuDivider />
            <MenuItem icon={<FilePlus />} onClick={() => void handlePickFiles()}>{loc.library.addFiles}</MenuItem>
            <MenuItem selected={isScanFolderOpen} icon={<FolderOpen />} onClick={() => setIsScanFolderOpen(!isScanFolderOpen)}>
              {loc.library.manualPath}
            </MenuItem>
            <MenuItem icon={<Download />} onClick={() => setShowDownloadHub(true)}>{loc.settings.downloadHubBtn}</MenuItem>
            <MenuItem icon={<Globe />} onClick={onOpenDownloads}>{loc.library.importUrlBtn}</MenuItem>
            <MenuDivider />
            <MenuItem
              disabled={isSyncingCovers}
              icon={isSyncingCovers ? <Spinner size="sm" /> : <ImageIcon />}
              onClick={() => void handleTriggerBackgroundCoverFetch()}
            >
              <span className="flex items-center justify-between gap-2">
                {isSyncingCovers ? loc.library.syncingMissingCovers : loc.library.syncMissingCovers}
                {isSyncingCovers && coverSyncProgress.total > 0 ? (
                  <Badge size="xs" mono>{coverSyncProgress.processed}/{coverSyncProgress.total}</Badge>
                ) : (
                  albumsWithoutCoverCount > 0 && <Badge tone="amber" size="xs" mono>{albumsWithoutCoverCount}</Badge>
                )}
              </span>
            </MenuItem>
            {youtubeSongs > 0 && (
              <MenuItem disabled={isRefreshing} icon={<ImageDown />} onClick={() => setConfirmingCovers(true)}>
                {loc.library.releaseCovers.menu}
              </MenuItem>
            )}
            <MenuItem icon={<Copy />} onClick={() => setIsDuplicateFinderOpen(true)}>{loc.library.duplicateFinder}</MenuItem>
            <MenuItem icon={<FileEdit />} onClick={() => setIsFileRenamerOpen(true)}>{loc.library.fileRenamer}</MenuItem>
            <MenuItem icon={<FileCode />} onClick={() => setIsCueModalOpen(true)}>{loc.library.cueSheetBtn}</MenuItem>
          </Popover>
          <ConfirmDialog
            open={confirmingCovers}
            onClose={() => setConfirmingCovers(false)}
            onConfirm={() => {
              setConfirmingCovers(false);
              void updateDownloadCovers();
            }}
            title={loc.library.releaseCovers.confirmTitle}
            message={fmt(loc.library.releaseCovers.confirmMessage, String(youtubeSongs))}
            confirmLabel={loc.library.releaseCovers.confirm}
            cancelLabel={loc.common.cancel}
            icon={<ImageDown />}
            tone="purple"
            confirmVariant="primary"
          />
        </>
      }
    />
  );
};
