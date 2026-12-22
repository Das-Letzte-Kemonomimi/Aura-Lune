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
  Image as ImageIcon,
  Layers,
  Music,
  RefreshCw,
  Shuffle,
  SlidersHorizontal,
} from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';
import { cn } from '../../../utils/cn';
import { Badge, Button, MenuItem, PageHeader, Popover, Spinner } from '../../../components/ui';

export type LibraryHeaderProps = Pick<LibraryViewProps, 'loc' | 'filteredTracks' | 'tracks' | 'albums' | 'albumsWithoutCoverCount' | 'coverSyncProgress' | 'handleShuffleAll' | 'setShowDownloadHub' | 'onOpenDownloads' | 'handlePickFolder' | 'handlePickFiles' | 'setIsScanFolderOpen' | 'isScanFolderOpen' | 'libraryRefresh' | 'startLibraryRefresh' | 'handleTriggerBackgroundCoverFetch' | 'setIsFacetsFilterEnabled' | 'isFacetsFilterEnabled' | 'setIsDuplicateFinderOpen' | 'setIsFileRenamerOpen' | 'setIsCueModalOpen' | 'librarySummary' | 'trackPage'> & {
  totalDurationText?: string;
};

/** Library title with the track count, and the import, scan and tool actions. */
export const LibraryHeader: React.FC<LibraryHeaderProps> = ({
  albums,
  albumsWithoutCoverCount,
  coverSyncProgress,
  filteredTracks,
  handlePickFiles,
  handlePickFolder,
  handleShuffleAll,
  handleTriggerBackgroundCoverFetch,
  isFacetsFilterEnabled,
  isScanFolderOpen,
  libraryRefresh,
  loc,
  setIsCueModalOpen,
  setIsDuplicateFinderOpen,
  setIsFacetsFilterEnabled,
  setIsFileRenamerOpen,
  setIsScanFolderOpen,
  onOpenDownloads,
  setShowDownloadHub,
  startLibraryRefresh,
  totalDurationText,
  tracks,
  librarySummary,
  trackPage,
}) => {
  const totalTrackCount = tracks.length === 0 && librarySummary ? librarySummary.total_tracks : tracks.length;
  const shownTrackCount = trackPage ? trackPage.total : filteredTracks.length;
  const [toolsOpen, setToolsOpen] = useState(false);
  const isSyncingCovers = coverSyncProgress.running;
  const isRefreshing = libraryRefresh.running;
  const refreshPercent =
    libraryRefresh.total > 0 ? Math.round((libraryRefresh.processed / libraryRefresh.total) * 100) : 0;
  const syncProgressLabel =
    coverSyncProgress.total > 0 ? `${coverSyncProgress.processed}/${coverSyncProgress.total}` : null;

  return (
    <PageHeader
      icon={<Music />}
      tone="purple"
      title={
        <span className="flex flex-wrap items-center gap-2">
          {loc.library.title}
          <Badge tone="purple">
            {shownTrackCount !== totalTrackCount ? `${shownTrackCount} / ${totalTrackCount}` : `${totalTrackCount} ${loc.library.tracks}`}
          </Badge>
        </span>
      }
      description={
        albums.length > 0 || totalDurationText
          ? `${loc.library.subtitle} · ${albums.length} ${loc.library.albums}${totalDurationText ? ` · ${totalDurationText}` : ''}`
          : loc.library.subtitle
      }
      actions={
        <>
          <Button
            variant="secondary"
            onClick={() => void startLibraryRefresh()}
            disabled={isRefreshing}
            title={loc.library.refreshLibraryTooltip}
          >
            <RefreshCw className={cn('text-accent-cyan', isRefreshing && 'motion-safe:animate-spin')} />
            {loc.library.refreshLibrary}
            {isRefreshing && (
              <Badge tone="cyan" size="xs" mono>
                {refreshPercent}%
              </Badge>
            )}
          </Button>
          <Button variant="primary" onClick={() => handleShuffleAll()} title={loc.library.shuffleAllTooltip}>
            <Shuffle /> {loc.library.shuffleAll}
          </Button>
          <Button variant="tinted" tone="pink" onClick={handlePickFolder}>
            <FolderPlus /> {loc.library.addFolder}
          </Button>
          <Button
            variant={isFacetsFilterEnabled ? 'tinted' : 'secondary'}
            tone="pink"
            aria-pressed={isFacetsFilterEnabled}
            onClick={() => setIsFacetsFilterEnabled((prev) => !prev)}
          >
            <Layers /> {loc.library.facetsToggle}
          </Button>
          <Popover
            open={toolsOpen}
            onClose={() => setToolsOpen(false)}
            side="bottom"
            align="end"
            label={loc.library.moreActions}
            className="min-w-60"
            trigger={
              <Button
                variant={isSyncingCovers || isScanFolderOpen ? 'tinted' : 'secondary'}
                tone={isSyncingCovers ? 'pink' : 'cyan'}
                onClick={() => setToolsOpen((prev) => !prev)}
                aria-expanded={toolsOpen}
                aria-haspopup="menu"
              >
                {isSyncingCovers ? <Spinner tone="current" /> : <SlidersHorizontal />}
                <span>{loc.library.moreActions}</span>
                {albumsWithoutCoverCount > 0 && !isSyncingCovers && (
                  <Badge tone="amber" size="xs" mono>
                    {albumsWithoutCoverCount}
                  </Badge>
                )}
              </Button>
            }
          >
            <MenuItem
              icon={<FilePlus size={15} className="text-accent-cyan" />}
              onClick={() => {
                setToolsOpen(false);
                void handlePickFiles();
              }}
            >
              {loc.library.addFiles}
            </MenuItem>
            <MenuItem
              selected={isScanFolderOpen}
              icon={<FolderOpen size={15} className="text-accent-cyan" />}
              onClick={() => {
                setToolsOpen(false);
                setIsScanFolderOpen(!isScanFolderOpen);
              }}
            >
              {loc.library.manualPath}
            </MenuItem>
            <MenuItem
              icon={<Download size={15} className="text-accent-amber" />}
              onClick={() => {
                setToolsOpen(false);
                setShowDownloadHub(true);
              }}
            >
              {loc.settings.downloadHubBtn}
            </MenuItem>
            <MenuItem
              icon={<Globe size={15} className="text-accent-purple" />}
              onClick={() => {
                setToolsOpen(false);
                onOpenDownloads();
              }}
            >
              {loc.library.importUrlBtn}
            </MenuItem>
            <MenuItem
              disabled={isSyncingCovers}
              icon={isSyncingCovers ? <Spinner size="sm" /> : <ImageIcon size={15} className="text-accent-pink" />}
              onClick={() => {
                setToolsOpen(false);
                void handleTriggerBackgroundCoverFetch();
              }}
            >
              <span className="flex flex-1 items-center justify-between gap-2">
                <span>{isSyncingCovers ? loc.library.syncingMissingCovers : loc.library.syncMissingCovers}</span>
                {isSyncingCovers && syncProgressLabel ? (
                  <Badge tone="pink" size="xs" mono>{syncProgressLabel}</Badge>
                ) : albumsWithoutCoverCount > 0 ? (
                  <Badge tone="amber" size="xs" mono>{albumsWithoutCoverCount}</Badge>
                ) : null}
              </span>
            </MenuItem>
            <MenuItem
              icon={<Copy size={15} className="text-accent-cyan" />}
              onClick={() => {
                setToolsOpen(false);
                setIsDuplicateFinderOpen(true);
              }}
            >
              {loc.library.duplicateFinder}
            </MenuItem>
            <MenuItem
              icon={<FileEdit size={15} className="text-accent-amber" />}
              onClick={() => {
                setToolsOpen(false);
                setIsFileRenamerOpen(true);
              }}
            >
              {loc.library.fileRenamer}
            </MenuItem>
            <MenuItem
              icon={<FileCode size={15} className="text-accent-purple" />}
              onClick={() => {
                setToolsOpen(false);
                setIsCueModalOpen(true);
              }}
            >
              {loc.library.cueSheetBtn}
            </MenuItem>
          </Popover>
        </>
      }
    />
  );
};
