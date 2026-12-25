import React from 'react';
import { ArrowDown, ArrowUp, FolderOpen, ListMusic, ListPlus, Music, Trash2 } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import type { QueueTrackLookup } from '../queueTrackMeta';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { fmt } from '../../../utils/fmt';
import { Button, EmptyState } from '../../../components/ui';
import { TrackTableFooter } from '../../../components/track-table/TrackTableFooter';
import { TrackTableHeader } from '../../../components/track-table/TrackTableHeader';
import { QueueHeader } from './queue/QueueHeader';
import { QueueControlRail } from './queue/QueueControlRail';
import { QueueRow } from './queue/QueueRow';
import { QueueRowContextMenu } from './queue/QueueRowContextMenu';
import { useQueuePanelController } from './queue/useQueuePanelController';

export type PlayerQueuePanelProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'queue'
  | 'handleCycleLoopMode'
  | 'handleToggleShuffle'
  | 'handleToggleInfinityQueue'
  | 'infinityQueue'
  | 'handlePickFiles'
  | 'setIsSaveQueueModalOpen'
  | 'handleClearQueue'
  | 'setActiveTab'
  | 'handlePlayQueueIndex'
  | 'handleOpenCoverPicker'
  | 'handleUploadCustomCoverDirect'
  | 'handleOpenContainingFolder'
  | 'handleOpenAlbumInLibrary'
  | 'setStatsModalTrack'
  | 'setTrackToAddToPlaylist'
  | 'setShowPlaylistModal'
  | 'formatTime'
  | 'handleMoveQueueItem'
  | 'handleMoveQueueItems'
  | 'handleMoveShuffleItems'
  | 'handleCleanupQueue'
  | 'handleRemoveFromQueue'
  | 'handleRemoveQueueItems'
> & {
  isPlaybackPlaying: boolean;
  queueLookup: QueueTrackLookup;
};

export const PlayerQueuePanel: React.FC<PlayerQueuePanelProps> = React.memo((props) => {
  const {
    formatTime,
    handleClearQueue,
    handleCycleLoopMode,
    handleMoveQueueItem,
    handleOpenAlbumInLibrary,
    handleOpenContainingFolder,
    handleOpenCoverPicker,
    handlePickFiles,
    handlePlayQueueIndex,
    handleRemoveFromQueue,
    handleToggleInfinityQueue,
    handleToggleShuffle,
    handleUploadCustomCoverDirect,
    infinityQueue,
    loc,
    queue,
    setActiveTab,
    setShowPlaylistModal,
    setStatsModalTrack,
    setTrackToAddToPlaylist,
  } = props;
  const t = loc;
  const ctrl = useQueuePanelController(props);

  return (
    <div onKeyDown={ctrl.handlePanelKeyDown} className="@container relative flex flex-col gap-3.5">
      <QueueHeader
        loc={loc}
        totalCount={queue.items.length}
        remainingCount={ctrl.remainingCount}
        currentIndex={queue.current_index}
        currentVisibility={ctrl.currentVisibility}
        isExpanded={ctrl.isExpanded}
        onToggleExpand={ctrl.handleToggleExpand}
        onJumpToPlaying={ctrl.handleJumpToPlaying}
        onPickFiles={handlePickFiles}
        onOpenSaveModal={ctrl.handleOpenSaveModal}
        onCleanupQueue={ctrl.handleCleanup}
        onClearQueue={handleClearQueue}
      />

      <QueueControlRail
        loc={loc}
        loopMode={queue.loop_mode}
        shuffle={queue.shuffle}
        infinityQueue={infinityQueue}
        viewMode={ctrl.viewMode}
        onViewModeChange={ctrl.setViewMode}
        searchQuery={ctrl.searchQuery}
        onSearchChange={ctrl.setSearchQuery}
        searchInputRef={ctrl.searchInputRef}
        totalCount={queue.items.length}
        displayCount={ctrl.displayCount}
        isSearchFiltering={ctrl.isSearchFiltering}
        table={ctrl.table}
        hiddenByFit={ctrl.hiddenByFit}
        onCycleLoopMode={handleCycleLoopMode}
        onToggleShuffle={handleToggleShuffle}
        onToggleInfinityQueue={handleToggleInfinityQueue}
      />

      {queue.items.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={26} />}
          title={t.queue.empty}
          description={t.queue.emptyHint}
          className="rounded-2xl border-2 border-dashed border-line bg-black/15 py-12"
          action={
            <div className="mt-1.5 flex gap-2.5">
              <Button variant="primary" onClick={() => setActiveTab('library')}>
                <Music />
                {t.queue.browseLibrary}
              </Button>
              <Button onClick={handlePickFiles}>
                <FolderOpen />
                {t.queue.pickFromDisk}
              </Button>
            </div>
          }
        />
      ) : (
        <div
          ref={ctrl.tableRef}
          style={cssVars({ '--track-cols': ctrl.fit.template })}
          className="track-table -mb-5 text-sm data-resizing:cursor-col-resize data-resizing:select-none"
        >
          <div
            ref={ctrl.scrollViewportRef}
            className={cn(
              '-mx-(--inset-l) min-h-60 overflow-x-hidden overflow-y-auto px-(--inset-l) will-change-scroll',
              ctrl.isExpanded ? 'h-[min(78vh,56rem)]' : 'h-[min(60vh,36rem)]',
            )}
          >
            <TrackTableHeader
              loc={loc}
              fit={ctrl.fit}
              tableRef={ctrl.tableRef}
              tableRoles={false}
              selection={{
                all: ctrl.isAllDisplayedSelected,
                some: ctrl.validSelectedIds.size > 0,
                onToggleAll: ctrl.handleToggleSelectAllDisplayed,
              }}
              onResize={ctrl.table.resize}
              onMove={ctrl.table.move}
            />
            <div ref={ctrl.setMeasureEl} aria-hidden="true" />

            {ctrl.displayCount === 0 ? (
              <div className="p-10 text-center text-sm text-fg-muted">
                {ctrl.searchQuery.trim() ? fmt(t.queue.noMatch, ctrl.searchQuery.trim()) : t.queue.upNextEmpty}
              </div>
            ) : (
              <div
                ref={ctrl.listboxRef}
                role="listbox"
                aria-label={t.queue.title}
                aria-multiselectable="true"
                className="relative mt-1.5"
                style={{ height: ctrl.totalHeight }}
              >
                {ctrl.visibleRows.map(({ displayIdx, originalIdx, item, meta }) => {
                  const isCurrent = originalIdx === queue.current_index;
                  const shufflePos = ctrl.shufflePosLookup ? ctrl.shufflePosLookup[originalIdx] : -1;
                  const isPlayed = ctrl.isShuffledOrder
                    ? ctrl.viewMode === 'queue' && shufflePos >= 0 && shufflePos < queue.shuffle_cursor
                    : ctrl.viewMode === 'queue' && queue.current_index !== null && originalIdx < queue.current_index;
                  const trackNumber = shufflePos >= 0 ? shufflePos + 1 : originalIdx + 1;
                  const isSelected = ctrl.validSelectedIds.has(item.id);
                  const isFocused = displayIdx === ctrl.focusedDisplayIdx;

                  return (
                    <QueueRow
                      key={item.id}
                      id={item.id}
                      displayIdx={displayIdx}
                      originalIdx={originalIdx}
                      trackNumber={trackNumber}
                      title={item.title}
                      artist={item.artist}
                      album={meta.album?.title || meta.albumTitle || item.album}
                      uri={item.uri}
                      cover={meta.cover}
                      format={meta.format}
                      sampleRate={meta.sampleRate}
                      bitDepth={meta.bitDepth}
                      formattedDuration={formatTime(item.duration_ms)}
                      track={meta.track}
                      albumRecord={meta.album}
                      isCurrent={isCurrent}
                      isPlayed={isPlayed}
                      isSelected={isSelected}
                      isFocused={isFocused}
                      isBeingDragged={ctrl.isDragging && ctrl.draggedIdSet.has(item.id)}
                      canDrag={ctrl.canDragReorder}
                      compact={ctrl.cfg.compact}
                      showCovers={ctrl.cfg.showCovers}
                      shown={ctrl.shown}
                      env={ctrl.cellEnv}
                      topPx={displayIdx * ctrl.rowStride}
                      rowHeightPx={ctrl.rowHeight}
                      onRowClick={ctrl.handleRowClick}
                      onToggleSelect={ctrl.handleRowToggleSelect}
                      onDragPointerDown={ctrl.handleDragPointerDown}
                    />
                  );
                })}

                {ctrl.isDragging && (
                  <div
                    ref={ctrl.dropLineRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1 top-0 z-20 h-0.5 rounded-full bg-accent-purple"
                  />
                )}
              </div>
            )}
          </div>

          <TrackTableFooter
            loc={loc}
            selectedCount={ctrl.validSelectedIds.size}
            selectedSummary={ctrl.selectedDurationText}
            onClearSelection={ctrl.handleClearSelection}
            className="mt-0"
            bulkActions={
              <>
                <Button size="sm" onClick={ctrl.handlePlayNextSelected}>
                  <ListPlus /> {loc.queue.playNext}
                </Button>
                <Button size="sm" onClick={ctrl.handleMoveSelectedTop}>
                  <ArrowUp /> {loc.queue.moveToTop}
                </Button>
                <Button size="sm" onClick={ctrl.handleMoveSelectedBottom}>
                  <ArrowDown /> {loc.queue.moveToBottom}
                </Button>
                <Button variant="danger" size="sm" onClick={ctrl.handleRemoveSelected}>
                  <Trash2 /> {loc.queue.remove}
                </Button>
              </>
            }
          >
            <span>{ctrl.totalDurationText}</span>
            {ctrl.remainingCount > 0 && (
              <span>{fmt(loc.queue.remainingSummary, String(ctrl.remainingCount), ctrl.remainingDurationText)}</span>
            )}
            <span className="ml-auto text-fg-muted">{loc.queue.dragHint}</span>
          </TrackTableFooter>
        </div>
      )}

      {ctrl.isDragging && (
        <div
          ref={ctrl.dragPillRef}
          aria-hidden="true"
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-lg border border-line-accent bg-modal px-2.5 py-1 text-xs font-semibold text-fg shadow-modal"
        >
          {ctrl.dragCount > 1 ? fmt(t.queue.movingTracks, String(ctrl.dragCount)) : t.queue.movingTrack}
        </div>
      )}

      <QueueRowContextMenu
        loc={loc}
        target={ctrl.menuTarget}
        totalCount={queue.items.length}
        currentIndex={queue.current_index}
        onClose={() => ctrl.setMenuTarget(null)}
        onPlayIndex={(idx, item) => handlePlayQueueIndex(idx, item)}
        onPlayNext={ctrl.handlePlayNextSingle}
        onMoveItem={(from, to) => void handleMoveQueueItem(from, to)}
        onOpenAlbum={(meta) => {
          if (meta.album) handleOpenAlbumInLibrary(meta.album);
        }}
        onOpenStats={(meta) => {
          if (meta.track) setStatsModalTrack(meta.track);
        }}
        onAddToPlaylist={(meta) => {
          if (meta.track) {
            setTrackToAddToPlaylist(meta.track);
            setShowPlaylistModal(true);
          }
        }}
        onMatchCover={(meta) => {
          if (meta.album) handleOpenCoverPicker(meta.album);
          else handleUploadCustomCoverDirect(null);
        }}
        onOpenFolder={(uri) => handleOpenContainingFolder(uri)}
        onRemove={(id) => void handleRemoveFromQueue(id)}
      />
    </div>
  );
});
