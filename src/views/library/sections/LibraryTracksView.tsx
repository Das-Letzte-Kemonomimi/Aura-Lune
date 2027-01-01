import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CHECKBOX_GUTTER_PX, useTrackTableFit } from '../../../components/track-table/useTrackTableFit';
import { sumTracks, TRACK_ROW_GAP_PX } from '../../../components/track-table/rowStyles';
import { TrackTableFooter } from '../../../components/track-table/TrackTableFooter';
import { TrackTableHeader } from '../../../components/track-table/TrackTableHeader';
import { TrackTableRow } from '../../../components/track-table/TrackTableRow';
import { useRowKeyboard } from '../../../components/track-table/useRowKeyboard';
import { useRowSelection } from '../../../components/track-table/useRowSelection';
import { useTrackRows } from '../../../components/track-table/useTrackRows';
import { AddMusicState } from '../../../components/library/AddMusicState';
import { Button, EmptyState } from '../../../components/ui';
import { Crosshair, Search } from '../../../components/ui/icons';
import type { LibraryTableConfigApi } from '../../../hooks/useLibraryTableConfig';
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
import { useCellEnv, type TrackCellEnv } from './libraryColumnCells';
import type { LibraryColumnId } from './libraryColumnsModel';
import { LibraryPagination } from './LibraryPagination';
import { clampPage, pageCount, pageOfIndex, pageRange } from './paginationModel';
import { TrackGroupRow } from './TrackGroupRow';
import { whenRead } from './whenRead';
import { useLibraryRowActions, type LibraryRowActionProps } from './useLibraryRowActions';

export type LibraryTracksViewProps = LibraryRowActionProps &
  Pick<
    LibraryViewProps,
    | 'activeTrackId'
    | 'albumById'
    | 'clearTrackFilters'
    | 'currentPlayingTrack'
    | 'fetchListedTracks'
    | 'findListedTrack'
    | 'groupBy'
    | 'handlePickFiles'
    | 'handlePickFolder'
    | 'handleSort'
    | 'libraryFilterKey'
    | 'libraryRefresh'
    | 'librarySearch'
    | 'setLibrarySearch'
    | 'setSmartPlaylistFilter'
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
    table: LibraryTableConfigApi;
    onHiddenByFitChange: (hidden: readonly LibraryColumnId[]) => void;
    onQueueTracks: (tracks: TrackRecord[]) => void;
    onAddTracksToPlaylist: (tracks: TrackRecord[]) => void;
  };

/** Collections with an order of their own, where an A–Z rail would point at the wrong rows. */
const RANKED_COLLECTIONS: ReadonlySet<string> = new Set(['history', 'top_played', 'top_rated', 'high_bpm', 'forgotten']);

const NO_GROUPS: readonly LibraryTrackGroup[] = [];
const trackId = (track: TrackRecord): number => track.id;

function isAlphabeticalOrder(sortField: LibraryViewProps['sortField'], collection: string): boolean {
  if (sortField === 'title' || sortField === 'artist') return true;
  return sortField === 'default' && !collection.startsWith('saved:') && !RANKED_COLLECTIONS.has(collection);
}

/** Stands in for the table: the way to add music, or the way back from a search or filters without a match. */
function NoTracks({ trackPage, librarySearch, loc, ...props }: LibraryTracksViewProps) {
  if (trackPage.library_total === 0) {
    return (
      <AddMusicState
        loc={loc}
        scan={props.libraryRefresh}
        onAddFolder={() => void props.handlePickFolder()}
        onAddFiles={() => void props.handlePickFiles()}
      />
    );
  }
  const clearFilters = () => {
    props.clearTrackFilters();
    props.setSmartPlaylistFilter('all');
  };
  const [title, clearLabel, clear] = librarySearch
    ? [fmt(loc.library.emptySearchTracks, librarySearch), loc.library.clearSearch, () => props.setLibrarySearch('')] as const
    : [loc.library.emptyFiltered, loc.facetsFilter.clearFilters, clearFilters] as const;
  return <EmptyState icon={<Search size={28} />} title={title} action={<Button onClick={clear}>{clearLabel}</Button>} />;
}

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
    albumById,
    currentPlayingTrack,
    fetchListedTracks,
    findListedTrack,
    groupBy,
    handlePlayLibraryTrack,
    handleSetTrackRating,
    handleSort,
    libraryFilterKey,
    loc,
    onAddTracksToPlaylist,
    onHiddenByFitChange,
    onQueueTracks,
    setTagEditorTrack,
    setTrackPageNumber,
    setTrackPageSize,
    showMessage,
    smartPlaylistFilter,
    sortField,
    sortOrder,
    table,
    trackPage,
    trackPageNumber,
    trackPageSize,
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

  const groups = groupBy !== 'none' ? (trackPage.groups ?? NO_GROUPS) : NO_GROUPS;
  const isAlphabetical = groups.length === 0 && isAlphabeticalOrder(sortField, smartPlaylistFilter);
  const letterIndex = useMemo(
    () => (isAlphabetical ? new Map<string, number>(trackPage.letter_offsets) : null),
    [isAlphabetical, trackPage.letter_offsets],
  );

  const { cfg } = table;
  const { rowsRef, rowHeight, headingHeight, visibleItems, topSpacerHeight, bottomSpacerHeight, ...rows } = useTrackRows({
    trackCount: pageTracks.length,
    groups,
    compact: cfg.compact,
    groupCovers: groupBy === 'album',
  });
  const { scrollToRow } = rows;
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

  const goToPlaying = () => {
    if (onPageIndex >= 0) {
      jumpToTrack(start + onPageIndex);
      return;
    }
    if (playingId === null) return;
    void whenRead(props, findListedTrack(playingId), (index) => {
      if (index === null) showMessage(loc.library.playingNotInList);
      else jumpToTrack(index);
    });
  };

  const { fit, measureRef } = useTrackTableFit(cfg, CHECKBOX_GUTTER_PX);
  const { hiddenByFit, shown } = fit;
  useEffect(() => onHiddenByFitChange(hiddenByFit), [hiddenByFit, onHiddenByFitChange]);

  const selection = useRowSelection(pageTracks, trackId, libraryFilterKey);
  const { chosen, selected, toggle } = selection;
  const actions = useLibraryRowActions(props, toggle);
  const cellEnv = useCellEnv(loc);
  const env = useMemo<TrackCellEnv>(() => ({ ...cellEnv, actions }), [actions, cellEnv]);
  const { focusRow, rowGroupProps } = useRowKeyboard({
    rowCount: pageTracks.length,
    onPlay: (position) => void handlePlayLibraryTrack(pageTracks[position]),
    onToggle: (position, range) => toggle(pageTracks[position].id, range),
    onReveal: rows.scrollAndFocus,
    onSelectAll: selection.toggleAll,
    onClear: selection.clear,
    hasSelection: selected.size > 0,
    resetKey: `${libraryFilterKey}|${loadedPage}`,
  });

  const summary = [
    total === totalInLibrary ? fmt(loc.library.artistTracksCount, String(total)) : fmt(loc.library.resultsCount, String(total), String(totalInLibrary)),
    formatAlbumDuration(trackPage.total_duration_ms),
    formatBytes(trackPage.total_size_bytes),
  ];

  const tabStop = rows.nearestRendered(focusRow);
  const albumOf = (track: TrackRecord) => (track.album_id === null ? undefined : albumById.get(track.album_id));

  const renderRow = (track: TrackRecord, position: number) => (
    <TrackTableRow
      key={track.id}
      track={track}
      index={start + position}
      position={position}
      rowIndex={start + position + 2}
      album={albumOf(track)}
      shown={shown}
      isCurrent={track.id === activeTrackId || track.id === currentPlayingTrack?.id}
      selected={selected.has(track.id)}
      focusable={position === tabStop}
      compact={cfg.compact}
      showCovers={cfg.showCovers}
      height={rowHeight}
      env={env}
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
        album={albumOf(first)}
        colSpan={shown.length + 1}
        height={headingHeight}
        onPlay={() => void whenRead(props, members(), (list) => list.length > 0 && handlePlayLibraryTrack(list[0], list))}
        onSelect={() => void whenRead(props, members(), selection.add)}
      />
    );
  };

  if (total === 0) return <NoTracks {...props} />;

  return (
    <div ref={topRef} className="relative -mb-5">
      <div
        ref={fit.tableRef}
        style={cssVars({ '--track-cols': fit.template })}
        className={cn('track-table text-sm data-resizing:cursor-col-resize data-resizing:select-none', hasRail && 'track-table-railed')}
      >
        <div ref={measureRef} aria-hidden="true" />
        <div role="table" aria-rowcount={total + 1 + groups.length} aria-label={loc.library.title}>
          <TrackTableHeader
            loc={loc}
            fit={fit}
            selection={selection}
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
          selectedSummary={sumTracks(chosen)}
          onClearSelection={selection.clear}
          keepContent={pageCount(total, trackPageSize) > 1}
          bulkActions={
            <LibraryBulkActions
              loc={loc}
              tracks={chosen}
              onPlay={(list) => void handlePlayLibraryTrack(list[0], list)}
              onAddToQueue={onQueueTracks}
              onAddToPlaylist={onAddTracksToPlaylist}
              onRate={(list, stars) => list.forEach((track) => void handleSetTrackRating(track.id, stars))}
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
