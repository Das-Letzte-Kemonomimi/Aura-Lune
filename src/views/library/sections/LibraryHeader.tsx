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
import { Badge, Button, ConfirmDialog, MenuDivider, MenuItem, PageHeader, Popover, Spinner } from '../../../components/ui';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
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
  /** Length of the whole library, ready to show. */
  totalDurationText?: string;
  /** Actions on the whole filtered list; left out while the list is empty or not on screen. */
  listActions?: { play: () => void; addToQueue: () => void; saveAsPlaylist: () => void };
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
  totalDurationText,
  updateDownloadCovers,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmingCovers, setConfirmingCovers] = useState(false);
  const closeMenu = () => setMenuOpen(false);
  /** A menu entry: closes the menu, then acts. */
  const choose = (action: () => unknown) => () => {
    closeMenu();
    void action();
  };
  const isSyncingCovers = coverSyncProgress.running;
  const isRefreshing = libraryRefresh.running;
  const refreshPercent = libraryRefresh.total > 0 ? Math.round((libraryRefresh.processed / libraryRefresh.total) * 100) : 0;
  const youtubeSongs = librarySummary.youtube_songs_without_album;
  const totals = [
    fmt(loc.library.artistTracksCount, String(librarySummary.total_tracks)),
    fmt(loc.library.artistAlbumsCount, String(albums.length)),
    totalDurationText,
  ];

  return (
    <PageHeader
      icon={<Music />}
      title={loc.library.title}
      description={totals.filter(Boolean).join(', ')}
      actions={
        <>
          <Button variant="primary" onClick={() => handleShuffleAll()} title={loc.library.shuffleAllTooltip}>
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
            onClose={closeMenu}
            align="end"
            label={loc.library.moreActions}
            className="min-w-64"
            trigger={
              <Button
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label={loc.library.moreActions}
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                title={loc.library.moreActions}
              >
                {isSyncingCovers || isRefreshing ? <Spinner /> : <MoreHorizontal />}
              </Button>
            }
          >
            <MenuItem
              icon={<RefreshCw size={15} className={cn(isRefreshing && 'motion-safe:animate-spin')} />}
              disabled={isRefreshing}
              onClick={choose(startLibraryRefresh)}
              title={loc.library.refreshLibraryTooltip}
            >
              <span className="flex items-center justify-between gap-2">
                {loc.library.refreshLibrary}
                {isRefreshing && <Badge size="xs" mono>{refreshPercent}%</Badge>}
              </span>
            </MenuItem>
            {listActions && (
              <>
                <MenuItem icon={<ListPlus size={15} />} onClick={choose(listActions.addToQueue)}>{loc.library.queueList}</MenuItem>
                <MenuItem icon={<Save size={15} />} onClick={choose(listActions.saveAsPlaylist)}>{loc.library.saveListAsPlaylist}</MenuItem>
              </>
            )}
            <MenuDivider />
            <MenuItem icon={<FilePlus size={15} />} onClick={choose(handlePickFiles)}>{loc.library.addFiles}</MenuItem>
            <MenuItem selected={isScanFolderOpen} icon={<FolderOpen size={15} />} onClick={choose(() => setIsScanFolderOpen(!isScanFolderOpen))}>
              {loc.library.manualPath}
            </MenuItem>
            <MenuItem icon={<Download size={15} />} onClick={choose(() => setShowDownloadHub(true))}>{loc.settings.downloadHubBtn}</MenuItem>
            <MenuItem icon={<Globe size={15} />} onClick={choose(onOpenDownloads)}>{loc.library.importUrlBtn}</MenuItem>
            <MenuDivider />
            <MenuItem
              disabled={isSyncingCovers}
              icon={isSyncingCovers ? <Spinner size="sm" /> : <ImageIcon size={15} />}
              onClick={choose(handleTriggerBackgroundCoverFetch)}
            >
              <span className="flex items-center justify-between gap-2">
                {isSyncingCovers ? loc.library.syncingMissingCovers : loc.library.syncMissingCovers}
                {isSyncingCovers && coverSyncProgress.total > 0 ? (
                  <Badge tone="purple" size="xs" mono>{coverSyncProgress.processed}/{coverSyncProgress.total}</Badge>
                ) : albumsWithoutCoverCount > 0 ? (
                  <Badge tone="amber" size="xs" mono>{albumsWithoutCoverCount}</Badge>
                ) : null}
              </span>
            </MenuItem>
            {youtubeSongs > 0 && (
              <MenuItem disabled={isRefreshing} icon={<ImageDown size={15} />} onClick={choose(() => setConfirmingCovers(true))}>
                {loc.library.releaseCovers.menu}
              </MenuItem>
            )}
            <MenuItem icon={<Copy size={15} />} onClick={choose(() => setIsDuplicateFinderOpen(true))}>{loc.library.duplicateFinder}</MenuItem>
            <MenuItem icon={<FileEdit size={15} />} onClick={choose(() => setIsFileRenamerOpen(true))}>{loc.library.fileRenamer}</MenuItem>
            <MenuItem icon={<FileCode size={15} />} onClick={choose(() => setIsCueModalOpen(true))}>{loc.library.cueSheetBtn}</MenuItem>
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
