import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CHECKBOX_GUTTER_PX, useTrackTableFit } from '../../../components/track-table/useTrackTableFit';
import { TRACK_ROW_GAP_PX } from '../../../components/track-table/rowStyles';
import { TrackTableFooter } from '../../../components/track-table/TrackTableFooter';
import { TrackTableHeader } from '../../../components/track-table/TrackTableHeader';
import { useRowKeyboard } from '../../../components/track-table/useRowKeyboard';
import { useRowSelection } from '../../../components/track-table/useRowSelection';
import { AddMusicState } from '../../../components/library/AddMusicState';
import { Button, EmptyState } from '../../../components/ui';
import { Crosshair, Search } from '../../../components/ui/icons';
import { useNodeWidth } from '../../../hooks/useElementWidth';
import { type LibraryTableConfigApi, useLibraryTableConfig } from '../../../hooks/useLibraryTableConfig';
import { errorMessage } from '../../../api/ipc';
import type { LibraryTrackGroup, LibraryTrackPage, TrackRecord } from '../../../types/library';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import type { LibraryViewProps } from '../LibraryView';
import { AlphaJumpRail } from './AlphaJumpRail';
import { RAIL_HEIGHT_PX, railFits } from './alphaIndexModel';
import { LibraryBulkActions } from './LibraryBulkActions';
import { createLibraryCellEnv, type LibraryCellEnv } from './libraryColumnCells';
import type { LibraryColumnId } from './libraryColumnsModel';
import { LibraryPagination } from './LibraryPagination';
import { LibraryTrackRow } from './LibraryTrackRow';
import { clampPage, pageCount, pageOfIndex, pageRange } from './paginationModel';
import { TrackGroupRow } from './TrackGroupRow';
import { useLibraryVirtualRows } from './useLibraryVirtualRows';
import { useLibraryRowActions, type LibraryRowActionProps } from './useLibraryRowActions';

export type LibraryTracksViewProps = LibraryRowActionProps &
  Pick<
    LibraryViewProps,
    | 'activeTrackId'
    | 'albumById'
    | 'albums'
    | 'clearTrackFilters'
    | 'currentPlayingTrack'
    | 'fetchListedTracks'
    | 'findListedTrack'
    | 'formatTime'
    | 'groupBy'
    | 'handlePickFiles'
    | 'handlePickFolder'
    | 'handleSort'
    | 'libraryFilterKey'
    | 'libraryRefresh'
    | 'librarySearch'
    | 'setLibrarySearch'
    | 'setTrackPageNumber'
    | 'setTrackPageSize'
    | 'showMessage'
    | 'smartPlaylistFilter'
    | 'sortField'
    | 'sortOrder'
    | 'trackPageNumber'
    | 'trackPageSize'
  > & {
    trackPage: LibraryTrackPage;
    table?: LibraryTableConfigApi;
    setSmartPlaylistFilter?: LibraryViewProps['setSmartPlaylistFilter'];
    onHiddenByFitChange?: (hidden: readonly LibraryColumnId[]) => void;
    onQueueTracks: (tracks: TrackRecord[]) => void;
    onAddTracksToPlaylist: (tracks: TrackRecord[]) => void;
  };

/** Collections with an order of their own, where an A–Z rail would point at the wrong rows. */
const RANKED_COLLECTIONS: ReadonlySet<string> = new Set(['history', 'top_played', 'top_rated', 'high_bpm', 'forgotten']);

const NO_GROUPS: readonly LibraryTrackGroup[] = [];
const trackId = (track: TrackRecord): number => track.id;
const sum = (tracks: readonly TrackRecord[], field: 'duration_ms' | 'file_size'): number =>
  tracks.reduce((total, track) => total + (track[field] || 0), 0);

/**
 * The library's track table: header band, one page of rows (grouped by album, artist or year on
 * request) and a footer with totals and pages. The columns are the user's choice fitted to the width
 * (`useTrackTableFit`); header and rows share one grid template, so resizing re-renders no row.
 * Only the rows near the visible part of the page are rendered, whatever the page size.
 * A selection survives paging and sorting and ends when a filter changes the list.
 */
export const LibraryTracksView: React.FC<LibraryTracksViewProps> = (props) => {
  const {
    activeTrackId,
    albums,
    clearTrackFilters,
    currentPlayingTrack,
    fetchListedTracks,
    findListedTrack,
    formatTime,
    groupBy,
    handlePickFiles,
    handlePickFolder,
    handlePlayLibraryTrack,
    handleSetTrackRating,
    handleSort,
    libraryFilterKey,
    libraryRefresh,
    librarySearch,
    loc,
    onAddTracksToPlaylist,
    onHiddenByFitChange,
    onQueueTracks,
    setLibrarySearch,
    setSmartPlaylistFilter,
    setTagEditorTrack,
    setTrackPageNumber,
    setTrackPageSize,
    showMessage,
    smartPlaylistFilter,
    sortField,
    sortOrder,
    table: propTable,
    trackPage,
    trackPageNumber,
    trackPageSize,
    albumById: propAlbumById,
  } = props;

  const { total, library_total: totalInLibrary, tracks: pageTracks } = trackPage;
  const page = clampPage(trackPageNumber, total, trackPageSize);
  // Row numbers follow the loaded page, so rows do not jump while the next one is being read.
  const loadedPage = clampPage(trackPage.page, total, trackPage.page_size);
  const { start } = pageRange(loadedPage, total, trackPage.page_size);

  const topRef = useRef<HTMLDivElement>(null);
  const goToPage = useCallback(
    (next: number) => {
      setTrackPageNumber(next);
      topRef.current?.scrollIntoView({ block: 'start' });
    },
    [setTrackPageNumber],
  );

  const albumById = useMemo(() => propAlbumById ?? new Map(albums.map((album) => [album.id, album])), [albums, propAlbumById]);

  const groups = groupBy !== 'none' ? (trackPage.groups ?? NO_GROUPS) : NO_GROUPS;
  const isRanked = smartPlaylistFilter.startsWith('saved:') || RANKED_COLLECTIONS.has(smartPlaylistFilter);
  const isAlphabetical = groups.length === 0 && (sortField === 'title' || sortField === 'artist' || (sortField === 'default' && !isRanked));
  const letterIndex = useMemo(
    () => (isAlphabetical ? new Map<string, number>(trackPage.letter_offsets) : null),
    [isAlphabetical, trackPage.letter_offsets],
  );

  const localTable = useLibraryTableConfig();
  const table = propTable ?? localTable;
  const { cfg } = table;
  const { rowsRef, rowHeight, headingHeight, visibleItems, topSpacerHeight, bottomSpacerHeight, scrollToRow, focusRowAt } =
    useLibraryVirtualRows({ trackCount: pageTracks.length, groups, compact: cfg.compact, groupCovers: groupBy === 'album' });
  const hasRail = letterIndex !== null && letterIndex.size > 0 && railFits(total, rowHeight + TRACK_ROW_GAP_PX);

  // The row can sit on another page: switch to it first, then scroll it into view.
  const [pendingJump, setPendingJump] = useState<{ index: number; key: string } | null>(null);
  const jumpContextKey = `${libraryFilterKey}|${sortField}|${sortOrder}|${trackPageSize}`;
  const jumpToTrack = useCallback(
    (index: number) => {
      setTrackPageNumber(pageOfIndex(index, trackPageSize));
      setPendingJump({ index, key: jumpContextKey });
    },
    [jumpContextKey, setTrackPageNumber, trackPageSize],
  );
  useEffect(() => {
    if (pendingJump === null) return;
    if (pendingJump.key !== jumpContextKey) {
      setPendingJump(null);
      return;
    }
    if (loadedPage !== pageOfIndex(pendingJump.index, trackPageSize)) return;
    scrollToRow(pendingJump.index - start);
    setPendingJump(null);
  }, [jumpContextKey, loadedPage, pendingJump, scrollToRow, start, trackPageSize]);

  const playingId = activeTrackId ?? currentPlayingTrack?.id ?? null;
  const onPageIndex = playingId === null ? -1 : pageTracks.findIndex((track) => track.id === playingId);
  const canFindPlaying = onPageIndex >= 0 || total > pageTracks.length;

  /** Runs `action` on what still has to be read, and reports a failed read. */
  const whenRead = async <T,>(read: Promise<T>, action: (result: T) => void) => {
    try {
      action(await read);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  };
  const goToPlaying = () => {
    if (onPageIndex >= 0) {
      jumpToTrack(start + onPageIndex);
      return;
    }
    if (playingId === null) return;
    void whenRead(findListedTrack(playingId), (index) => {
      if (index === null) showMessage(loc.library.playingNotInList);
      else jumpToTrack(index);
    });
  };

  const tableRef = useRef<HTMLDivElement>(null);
  const [measureEl, setMeasureEl] = useState<HTMLDivElement | null>(null);
  const fit = useTrackTableFit(cfg, useNodeWidth(measureEl), CHECKBOX_GUTTER_PX);
  const { hiddenByFit, shown } = fit;
  useEffect(() => {
    onHiddenByFitChange?.(hiddenByFit);
  }, [hiddenByFit, onHiddenByFitChange]);

  const actions = useLibraryRowActions(props);
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000));
  const env = useMemo<LibraryCellEnv>(() => createLibraryCellEnv(loc, actions, formatTime, nowSec), [actions, formatTime, loc, nowSec]);

  const selection = useRowSelection(pageTracks, trackId, libraryFilterKey);
  const { chosen, selected, toggle } = selection;
  const rowTrack = (row: HTMLElement): TrackRecord | undefined => pageTracks[Number(row.dataset.row)];
  const { focusRow, rowGroupProps } = useRowKeyboard({
    onPlay: (row) => {
      const track = rowTrack(row);
      if (track) actions.play(track);
    },
    onToggle: (row, range) => {
      const track = rowTrack(row);
      if (track) toggle(track.id, range);
    },
    onSelectAll: selection.toggleAll,
    onClear: selection.clear,
    hasSelection: selected.size > 0,
    resetKey: `${libraryFilterKey}|${loadedPage}`,
    virtual: {
      rowCount: pageTracks.length,
      reveal: (position, range) => {
        if (range) toggle(pageTracks[position].id, true);
        focusRowAt(position);
      },
    },
  });

  const summary = [
    total === totalInLibrary ? fmt(loc.library.artistTracksCount, String(total)) : fmt(loc.library.resultsCount, String(total), String(totalInLibrary)),
    formatAlbumDuration(trackPage.total_duration_ms),
    formatBytes(trackPage.total_size_bytes),
  ];

  // The tab stop stays on a rendered row, so Tab always reaches the list.
  const visibleRows = visibleItems.filter((item) => item.kind === 'track');
  const tabStop = Math.min(Math.max(focusRow, visibleRows[0]?.position ?? 0), visibleRows[visibleRows.length - 1]?.position ?? 0);

  const renderRow = (track: TrackRecord, position: number) => (
    <LibraryTrackRow
      key={track.id}
      track={track}
      index={start + position}
      position={position}
      album={track.album_id != null ? albumById.get(track.album_id) : undefined}
      shown={shown}
      isCurrent={track.id === activeTrackId || track.id === currentPlayingTrack?.id}
      selected={selected.has(track.id)}
      focusable={position === tabStop}
      compact={cfg.compact}
      showCovers={cfg.showCovers}
      height={rowHeight}
      env={env}
      onToggle={toggle}
    />
  );

  const renderHeading = (group: LibraryTrackGroup, position: number, key: string) => {
    if (groupBy === 'none') return null;
    const first = pageTracks[position];
    const members = () => fetchListedTracks({ group_key: group.key });
    return (
      <TrackGroupRow
        key={key}
        loc={loc}
        groupBy={groupBy}
        group={group}
        first={first}
        album={first.album_id != null ? albumById.get(first.album_id) : undefined}
        colSpan={shown.length + 1}
        height={headingHeight}
        onPlay={() => void whenRead(members(), (list) => list.length > 0 && void handlePlayLibraryTrack(list[0], list))}
        onSelect={() => void whenRead(members(), selection.add)}
      />
    );
  };

  if (total === 0) {
    return totalInLibrary === 0 ? (
      <AddMusicState
        loc={loc}
        scan={libraryRefresh}
        onAddFolder={() => void handlePickFolder()}
        onAddFiles={() => void handlePickFiles()}
      />
    ) : (
      <EmptyState
        icon={<Search size={28} />}
        title={librarySearch ? fmt(loc.library.emptySearchTracks, librarySearch) : loc.library.emptyFiltered}
        action={
          librarySearch ? (
            <Button onClick={() => setLibrarySearch('')}>{loc.library.clearSearch}</Button>
          ) : (
            <Button
              onClick={() => {
                clearTrackFilters();
                setSmartPlaylistFilter?.('all');
              }}
            >
              {loc.facetsFilter.clearFilters}
            </Button>
          )
        }
      />
    );
  }

  return (
    <div ref={topRef} className="relative -mb-5">
      <div
        ref={tableRef}
        style={cssVars({ '--track-cols': fit.template })}
        className={cn('track-table text-sm data-resizing:cursor-col-resize data-resizing:select-none', hasRail && 'track-table-railed')}
      >
        <div ref={setMeasureEl} aria-hidden="true" />
        <div role="table" aria-rowcount={total + 1 + groups.length} aria-label={loc.library.title}>
          <TrackTableHeader
            loc={loc}
            fit={fit}
            tableRef={tableRef}
            selection={{ all: selection.all, some: selection.some, onToggleAll: selection.toggleAll }}
            sort={{ field: sortField, order: sortOrder, onSort: handleSort }}
            onResize={table.resize}
            onMove={table.move}
          />
          <div
            role="rowgroup"
            ref={rowsRef}
            {...rowGroupProps}
            // A short last page keeps room for the letters.
            style={{ minHeight: hasRail ? RAIL_HEIGHT_PX : undefined }}
            className="flex flex-col gap-0.5 pt-1.5"
          >
            {topSpacerHeight > 0 && <div aria-hidden="true" style={{ height: topSpacerHeight - TRACK_ROW_GAP_PX }} />}
            {visibleItems.map((item) =>
              item.kind === 'track' ? renderRow(pageTracks[item.position], item.position) : renderHeading(item.group, item.position, item.key),
            )}
            {bottomSpacerHeight > 0 && <div aria-hidden="true" style={{ height: bottomSpacerHeight - TRACK_ROW_GAP_PX }} />}
          </div>
        </div>

        <TrackTableFooter
          loc={loc}
          selectedCount={selected.size}
          selectedSummary={[formatAlbumDuration(sum(chosen, 'duration_ms')), formatBytes(sum(chosen, 'file_size'))].filter(Boolean).join(', ')}
          onClearSelection={selection.clear}
          keepContent={pageCount(total, trackPageSize) > 1}
          bulkActions={
            <LibraryBulkActions
              loc={loc}
              tracks={chosen}
              onPlay={(list) => void handlePlayLibraryTrack(list[0], list)}
              onAddToQueue={onQueueTracks}
              onAddToPlaylist={onAddTracksToPlaylist}
              onRate={(list, stars) => list.forEach((track) => handleSetTrackRating(track.id, stars))}
              onEditTags={setTagEditorTrack}
            />
          }
        >
          <span>{summary.filter(Boolean).join(', ')}</span>
          {playingId !== null && (
            <Button variant="ghost" size="sm" disabled={!canFindPlaying} onClick={goToPlaying}>
              <Crosshair /> {loc.library.goToPlaying}
            </Button>
          )}
          <LibraryPagination page={page} pageSize={trackPageSize} total={total} onPageChange={goToPage} onPageSizeChange={setTrackPageSize} loc={loc} />
        </TrackTableFooter>
      </div>

      {hasRail && (
        <div className="pointer-events-none absolute top-11 right-0 bottom-14 *:pointer-events-auto">
          <AlphaJumpRail letterIndex={letterIndex} onJump={jumpToTrack} label={loc.library.alphaJumpLabel} otherLabel={loc.library.alphaJumpOther} />
        </div>
      )}
    </div>
  );
};
