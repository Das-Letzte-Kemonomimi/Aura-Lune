import type React from 'react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, FolderOpen, ListMusic, ListPlus, Music, Search, Trash2 } from '../../../components/ui/icons';
import type { PlayerViewProps } from '../PlayerView';
import { resolveQueueTrackMetaFromLookup, type QueueTrackLookup } from '../queueTrackMeta';
import { parseBoolean, usePersistedState } from '../../../hooks/usePersistedState';
import { useQueuePointerDrag } from '../../../hooks/useQueuePointerDrag';
import { useQueueProviderMeta } from '../../../hooks/useQueueProviderMeta';
import { useQueueTableConfig } from '../../../hooks/useQueueTableConfig';
import { useQueueVirtualScroll } from '../../../hooks/useQueueVirtualScroll';
import { useStableCallback } from '../../../hooks/useStableCallback';
import type { QueueCleanupAction } from '../../../types/queue';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { fmt } from '../../../utils/fmt';
import { Button, EmptyState } from '../../../components/ui';
import type { PopoverAnchor } from '../../../components/ui/Popover';
import { TrackTableFooter } from '../../../components/track-table/TrackTableFooter';
import { TrackTableHeader } from '../../../components/track-table/TrackTableHeader';
import { GRIP_GUTTER_PX, useTrackTableFit } from '../../../components/track-table/useTrackTableFit';
import { useCellEnv } from '../../library/sections/libraryColumnCells';
import { QueueHeader } from './queue/QueueHeader';
import { QueueControlRail } from './queue/QueueControlRail';
import { QueueRow } from './queue/QueueRow';
import { QueueRowContextMenu, type QueueRowMenuTarget } from './queue/QueueRowContextMenu';
import type { QueueCellEnv, QueuePlace } from './queue/queueColumnCells';
import { followQueueRow, type QueueRowRef, type QueueViewMode } from './queue/queueModel';
import { useQueuePanelKeys } from './queue/useQueuePanelKeys';
import { useQueueSelection } from './queue/useQueueSelection';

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
  | 'handleMoveQueueItem'
  | 'handleMoveQueueItems'
  | 'handleMoveShuffleItems'
  | 'handleCleanupQueue'
  | 'handleRemoveFromQueue'
  | 'handleRemoveQueueItems'
> & {
  queueLookup: QueueTrackLookup;
};

/** The queue as a track table: search, selection, moving songs by grip, menu or keyboard, and cleaning up. */
export const PlayerQueuePanel = memo(function PlayerQueuePanel(props: PlayerQueuePanelProps) {
  const { handleClearQueue, handlePickFiles, handlePlayQueueIndex, handleRemoveFromQueue, loc, queue, queueLookup } = props;
  const { items } = queue;
  const providerMetaByUri = useQueueProviderMeta(items);
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<QueueViewMode>('queue');
  const [isExpanded, setIsExpanded] = usePersistedState('auralune_queue_expanded_v1', false, { parse: parseBoolean });
  const [focusedRow, setFocusedRow] = useState<QueueRowRef | null>(null);
  const [menuTarget, setMenuTarget] = useState<QueueRowMenuTarget | null>(null);

  const scrollViewportRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const table = useQueueTableConfig();
  const { cfg } = table;
  const { fit, measureRef } = useTrackTableFit(cfg, GRIP_GUTTER_PX);

  const list = useQueueVirtualScroll({
    queue,
    searchQuery,
    viewMode,
    compactMode: cfg.compact,
    containerRef: scrollViewportRef,
    loc,
  });
  const { currentDisplayIndex, displayCount, displayIndices, getItemAtDisplay, isShuffledOrder, rowStride, scrollToDisplayIndex } = list;
  const { formatTotalDuration, remainingCount, shufflePosLookup } = list;
  const selection = useQueueSelection(items, displayIndices);
  const { selected, selectedItems } = selection;

  // The focus stays on its queue item when the list shifts under it.
  const followedRow = followQueueRow(focusedRow, items, displayIndices);
  if (followedRow !== focusedRow) setFocusedRow(followedRow);
  const focusedDisplayIdx = followedRow && displayCount > 0 ? followedRow.displayIdx : -1;
  const setFocusedDisplayIdx = (displayIdx: number) => {
    const place = getItemAtDisplay(displayIdx);
    setFocusedRow(place && { id: place.item.id, displayIdx });
  };

  // Places in the play order: the shuffled one while shuffle is on, else the queue itself.
  const placeOf = (originalIdx: number) => (shufflePosLookup ? shufflePosLookup[originalIdx] : originalIdx);
  const currentPlace = isShuffledOrder ? queue.shuffle_cursor : queue.current_index;
  const movePlaces = (from: number[], insertSlot: number) =>
    void (isShuffledOrder ? props.handleMoveShuffleItems(from, insertSlot) : props.handleMoveQueueItems(from, insertSlot));
  const movePlace = (from: number, to: number) => {
    // Shuffle moves take the slot between two entries, counted before the row leaves its place.
    if (isShuffledOrder) movePlaces([from], to > from ? to + 1 : to);
    else void props.handleMoveQueueItem(from, to);
  };
  const isNextOrCurrent = (place: number) => currentPlace !== null && (place === currentPlace || place === currentPlace + 1);
  const playNext = useStableCallback((originalIdx: number) => {
    const from = placeOf(originalIdx);
    if (isNextOrCurrent(from)) return;
    if (currentPlace === null) movePlace(from, 0);
    else movePlace(from, from < currentPlace ? currentPlace : currentPlace + 1);
  });
  const moveSelected = (insertSlot: number) => {
    const places = items.flatMap((item, originalIdx) => (selected.has(item.id) ? [placeOf(originalIdx)] : []));
    movePlaces(places.sort((a, b) => a - b), insertSlot);
  };
  const removeSelected = () => {
    selection.clear();
    void props.handleRemoveQueueItems([...selected]);
  };

  // Shown rows start at the current song in "up next".
  const firstShownPlace = viewMode === 'upNext' ? (currentPlace ?? 0) : 0;
  const moveShownRow = (from: number, to: number) => movePlace(firstShownPlace + from, firstShownPlace + to);
  const canDragReorder = !list.isSearchFiltering;
  const { isDragging, dragCount, draggedIdSet, dropLineRef, dragPillRef, handlePointerDown } = useQueuePointerDrag({
    enabled: canDragReorder,
    containerRef: scrollViewportRef,
    listboxRef,
    rowStride,
    items,
    displayIndices,
    selectedIds: selected,
    onMoveSingle: moveShownRow,
    onMoveBatch: (from, insertSlot) => movePlaces(from.map((d) => firstShownPlace + d), firstShownPlace + insertSlot),
  });

  const jumpToPlaying = useStableCallback(() => {
    if (currentDisplayIndex < 0) return;
    setFocusedDisplayIdx(currentDisplayIndex);
    scrollToDisplayIndex(currentDisplayIndex, 'center');
  });
  // Opening the queue lands on the playing track instead of the top of a long list: once, when the
  // panel first has a current track (the buttons and the hotkey cover later jumps).
  const didInitialScrollRef = useRef(false);
  useEffect(() => {
    if (didInitialScrollRef.current || currentDisplayIndex < 0) return;
    didInitialScrollRef.current = true;
    scrollToDisplayIndex(currentDisplayIndex, 'center');
  }, [currentDisplayIndex, scrollToDisplayIndex]);

  const onKeyDown = useQueuePanelKeys({
    ...list,
    searchQuery,
    onClearSearch: () => setSearchQuery(''),
    searchInputRef,
    scrollViewportRef,
    focusedDisplayIdx,
    setFocusedDisplayIdx,
    hasSelection: selection.some,
    onClearSelection: selection.clear,
    onToggleSelectAll: selection.toggleAll,
    onRemoveSelected: removeSelected,
    onRemove: (id) => void handleRemoveFromQueue(id),
    onPlay: handlePlayQueueIndex,
    onMove: canDragReorder ? moveShownRow : undefined,
    onJumpToPlaying: jumpToPlaying,
  });

  const toggleExpand = useStableCallback(() => setIsExpanded(!isExpanded));
  const openSaveModal = useStableCallback(() => props.setIsSaveQueueModalOpen(true));
  const cleanup = useStableCallback((action: QueueCleanupAction) => {
    selection.clear();
    void props.handleCleanupQueue(action);
  });

  // Stable handlers and shared cell inputs, so memoised rows re-render only when their own data changes.
  const click = useStableCallback(({ item, originalIdx, displayIdx }: QueuePlace, e: React.MouseEvent) => {
    const row = { id: item.id, displayIdx };
    const additive = e.ctrlKey || e.metaKey;
    setFocusedRow(row);
    if (!additive && !e.shiftKey) return handlePlayQueueIndex(originalIdx, item);
    e.preventDefault();
    selection.toggle(row, { range: e.shiftKey, additive });
  });
  const toggleSelected = useStableCallback(({ item, displayIdx }: QueuePlace, range: boolean) => {
    const row = { id: item.id, displayIdx };
    setFocusedRow(row);
    selection.toggle(row, { range, additive: true });
  });
  const startDrag = useStableCallback(({ item, displayIdx }: QueuePlace, e: React.PointerEvent) => handlePointerDown(displayIdx, item.id, e));
  const remove = useStableCallback((id: string, e: React.MouseEvent) => void handleRemoveFromQueue(id, e));
  const openFolder = useStableCallback(props.handleOpenContainingFolder);
  const openMenu = useStableCallback(({ item, originalIdx }: QueuePlace, anchorRect: PopoverAnchor, toggles: boolean) => {
    const meta = resolveQueueTrackMetaFromLookup(item, queueLookup, providerMetaByUri);
    setMenuTarget((open) => (toggles && open?.item.id === item.id ? null : { item, originalIdx, meta, anchorRect }));
  });
  const cellEnv = useCellEnv(loc);
  const env = useMemo<QueueCellEnv>(
    () => ({
      ...cellEnv,
      lookup: queueLookup,
      providerMetaByUri,
      actions: { click, toggleSelected, startDrag, playNext, remove, openFolder, openMenu },
    }),
    [cellEnv, click, openFolder, openMenu, playNext, providerMetaByUri, queueLookup, remove, startDrag, toggleSelected],
  );

  const rows = Array.from({ length: list.endIndex - list.startIndex }, (_, i) => list.startIndex + i).map((displayIdx) => {
    const shown = getItemAtDisplay(displayIdx);
    if (!shown) return null;
    const { item, originalIdx } = shown;
    const place = placeOf(originalIdx);
    return (
      <QueueRow
        key={item.id}
        item={item}
        displayIdx={displayIdx}
        originalIdx={originalIdx}
        trackNumber={place + 1}
        isCurrent={originalIdx === queue.current_index}
        isPlayed={viewMode === 'queue' && currentPlace !== null && place < currentPlace}
        isSelected={selected.has(item.id)}
        isFocused={displayIdx === focusedDisplayIdx}
        isBeingDragged={isDragging && draggedIdSet.has(item.id)}
        canDrag={canDragReorder}
        compact={cfg.compact}
        showCovers={cfg.showCovers}
        shown={fit.shown}
        env={env}
        topPx={displayIdx * rowStride}
        rowHeightPx={list.rowHeight}
      />
    );
  });

  const trimmedSearch = searchQuery.trim();
  const menuPlace = menuTarget ? placeOf(menuTarget.originalIdx) : -1;
  return (
    <div onKeyDown={onKeyDown} className="@container relative flex flex-col gap-3.5">
      <QueueHeader
        loc={loc}
        totalCount={items.length}
        remainingCount={remainingCount}
        currentIndex={queue.current_index}
        currentVisibility={list.currentVisibility}
        isExpanded={isExpanded}
        onToggleExpand={toggleExpand}
        onJumpToPlaying={jumpToPlaying}
        onPickFiles={handlePickFiles}
        onOpenSaveModal={openSaveModal}
        onCleanupQueue={cleanup}
        onClearQueue={handleClearQueue}
      />

      <QueueControlRail
        loc={loc}
        loopMode={queue.loop_mode}
        shuffle={queue.shuffle}
        infinityQueue={props.infinityQueue}
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        searchInputRef={searchInputRef}
        totalCount={items.length}
        displayCount={displayCount}
        isSearchFiltering={list.isSearchFiltering}
        table={table}
        hiddenByFit={fit.hiddenByFit}
        onCycleLoopMode={props.handleCycleLoopMode}
        onToggleShuffle={props.handleToggleShuffle}
        onToggleInfinityQueue={props.handleToggleInfinityQueue}
      />

      {items.length === 0 ? (
        <EmptyState
          icon={<ListMusic />}
          title={loc.queue.empty}
          description={loc.queue.emptyHint}
          className="rounded-xl border-2 border-dashed border-line bg-black/15 py-12"
          action={
            <div className="mt-1.5 flex gap-2.5">
              <Button variant="primary" onClick={() => props.setActiveTab('library')}>
                <Music />
                {loc.queue.browseLibrary}
              </Button>
              <Button onClick={handlePickFiles}>
                <FolderOpen />
                {loc.queue.pickFromDisk}
              </Button>
            </div>
          }
        />
      ) : (
        <div
          ref={fit.tableRef}
          style={cssVars({ '--track-cols': fit.template })}
          className="track-table -mb-5 text-sm data-resizing:cursor-col-resize data-resizing:select-none"
        >
          <div
            ref={scrollViewportRef}
            className={cn(
              '-mx-(--inset-l) min-h-60 overflow-x-hidden overflow-y-auto px-(--inset-l) will-change-scroll',
              isExpanded ? 'h-[min(78vh,56rem)]' : 'h-[min(60vh,36rem)]',
            )}
          >
            <TrackTableHeader loc={loc} fit={fit} tableRoles={false} selection={selection} onResize={table.resize} onMove={table.move} />
            <div ref={measureRef} aria-hidden="true" />

            {displayCount === 0 ? (
              <EmptyState
                icon={trimmedSearch ? <Search /> : <ListMusic />}
                title={trimmedSearch ? fmt(loc.queue.noMatch, trimmedSearch) : loc.queue.upNextEmpty}
              />
            ) : (
              <div
                ref={listboxRef}
                role="listbox"
                aria-label={loc.queue.title}
                aria-multiselectable="true"
                className="relative mt-1.5"
                style={{ height: list.totalHeight }}
              >
                {rows}
                {isDragging && (
                  <div
                    ref={dropLineRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-1 top-0 z-20 h-0.5 rounded-full bg-accent-purple"
                  />
                )}
              </div>
            )}
          </div>

          <TrackTableFooter
            loc={loc}
            selectedCount={selected.size}
            selectedSummary={formatTotalDuration(selectedItems.reduce((total, item) => total + item.duration_ms, 0))}
            onClearSelection={selection.clear}
            className="mt-0"
            bulkActions={
              <>
                <Button size="sm" onClick={() => moveSelected(currentPlace === null ? 0 : currentPlace + 1)}>
                  <ListPlus /> {loc.queue.playNext}
                </Button>
                <Button size="sm" onClick={() => moveSelected(0)}>
                  <ArrowUp /> {loc.queue.moveToTop}
                </Button>
                <Button size="sm" onClick={() => moveSelected(items.length)}>
                  <ArrowDown /> {loc.queue.moveToBottom}
                </Button>
                <Button variant="danger" size="sm" onClick={removeSelected}>
                  <Trash2 /> {loc.queue.remove}
                </Button>
              </>
            }
          >
            <span>{formatTotalDuration(list.totalQueueDurationMs)}</span>
            {remainingCount > 0 && (
              <span>{fmt(loc.queue.remainingSummary, String(remainingCount), formatTotalDuration(list.remainingDurationMs))}</span>
            )}
            <span className="ml-auto text-fg-muted">{loc.queue.dragHint}</span>
          </TrackTableFooter>
        </div>
      )}

      {isDragging && (
        <div
          ref={dragPillRef}
          aria-hidden="true"
          className="pointer-events-none fixed top-0 left-0 z-50 rounded-lg border border-line-accent bg-modal px-2.5 py-1 text-xs font-semibold text-fg shadow-modal"
        >
          {dragCount > 1 ? fmt(loc.queue.movingTracks, String(dragCount)) : loc.queue.movingTrack}
        </div>
      )}

      {menuTarget && (
        <QueueRowContextMenu
          loc={loc}
          target={menuTarget}
          totalCount={items.length}
          position={menuPlace}
          isNextOrCurrent={isNextOrCurrent(menuPlace)}
          onClose={() => setMenuTarget(null)}
          onPlay={() => handlePlayQueueIndex(menuTarget.originalIdx, menuTarget.item)}
          onPlayNext={() => playNext(menuTarget.originalIdx)}
          onMoveTo={(place) => movePlace(menuPlace, place)}
          onOpenAlbum={props.handleOpenAlbumInLibrary}
          onOpenStats={props.setStatsModalTrack}
          onAddToPlaylist={(track) => {
            props.setTrackToAddToPlaylist(track);
            props.setShowPlaylistModal(true);
          }}
          onMatchCover={(album) => (album ? props.handleOpenCoverPicker(album) : props.handleUploadCustomCoverDirect(null))}
          onOpenFolder={() => props.handleOpenContainingFolder(menuTarget.item.uri)}
          onRemove={() => void handleRemoveFromQueue(menuTarget.item.id)}
        />
      )}
    </div>
  );
});
