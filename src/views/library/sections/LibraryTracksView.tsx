import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CHECKBOX_GUTTER_PX,
  TrackTableFooter,
  TrackTableHeader,
  useRowKeyboard,
  useRowSelection,
  useTrackTableFit,
} from '../../../components/track-table';
import { Button, EmptyState } from '../../../components/ui';
import { Crosshair, FilePlus, FolderPlus, Search } from '../../../components/ui/icons';
import { useNodeWidth } from '../../../hooks/useElementWidth';
import { type LibraryTableConfigApi, useLibraryTableConfig } from '../../../hooks/useLibraryTableConfig';
import { usePersistedState } from '../../../hooks/usePersistedState';
import { errorMessage } from '../../../api/ipc';
import type { TrackRecord } from '../../../types/library';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import type { LibraryViewProps } from '../LibraryView';
import { AlphaJumpRail } from './AlphaJumpRail';
import { buildLetterIndex } from './alphaIndexModel';
import { LibraryBulkActions } from './LibraryBulkActions';
import { createLibraryCellEnv, type LibraryCellEnv } from './libraryColumnCells';
import type { LibraryColumnId } from './libraryColumnsModel';
import { LibraryPagination } from './LibraryPagination';
import { LibraryTrackRow } from './LibraryTrackRow';
import { DEFAULT_PAGE_SIZE, clampPage, pageCount, pageOfIndex, pageRange, parsePageSize } from './paginationModel';
import { TrackGroupRow } from './TrackGroupRow';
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
    | 'formatTime'
    | 'groupBy'
    | 'handlePickFiles'
    | 'handlePickFolder'
    | 'handleSort'
    | 'libraryFilterKey'
    | 'librarySearch'
    | 'librarySummary'
    | 'setLibrarySearch'
    | 'setTrackPageNumber'
    | 'setTrackPageSize'
    | 'showMessage'
    | 'smartPlaylistFilter'
    | 'sortField'
    | 'sortOrder'
    | 'sortedTracks'
    | 'trackPage'
    | 'trackPageNumber'
    | 'trackPageSize'
    | 'tracks'
  > & {
    table?: LibraryTableConfigApi;
    setSmartPlaylistFilter?: LibraryViewProps['setSmartPlaylistFilter'];
    onHiddenByFitChange?: (hidden: readonly LibraryColumnId[]) => void;
    onQueueTracks: (tracks: TrackRecord[]) => void;
    onAddTracksToPlaylist: (tracks: TrackRecord[]) => void;
  };

/** Collections with an order of their own, where an A–Z rail would point at the wrong rows. */
const RANKED_COLLECTIONS: ReadonlySet<string> = new Set(['history', 'top_played', 'top_rated', 'high_bpm', 'forgotten']);

const trackId = (track: TrackRecord): number => track.id;
const sum = (tracks: readonly TrackRecord[], field: 'duration_ms' | 'file_size'): number =>
  tracks.reduce((total, track) => total + (track[field] || 0), 0);

/**
 * The library's track table: header band, one page of rows (grouped by album, artist or year on
 * request) and a footer with totals and pages. The columns are the user's choice fitted to the width
 * (`useTrackTableFit`); header and rows share one grid template, so resizing re-renders no row.
 * A selection survives paging and sorting and ends when a filter changes the list.
 */
export const LibraryTracksView: React.FC<LibraryTracksViewProps> = (props) => {
  const {
    activeTrackId,
    albums,
    clearTrackFilters,
    currentPlayingTrack,
    fetchListedTracks,
    formatTime,
    groupBy,
    handlePickFiles,
    handlePickFolder,
    handlePlayLibraryTrack,
    handleSetTrackRating,
    handleSort,
    libraryFilterKey,
    librarySearch,
    librarySummary,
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
    sortedTracks,
    table: propTable,
    trackPage,
    trackPageNumber,
    trackPageSize,
    tracks,
    albumById: propAlbumById,
  } = props;

  // The backend pages the list; until its first answer arrives (or when it fails) the list is cut here.
  const isSqlPaged = trackPage != null;
  const total = isSqlPaged ? trackPage.total : sortedTracks.length;
  const totalInLibrary = isSqlPaged ? trackPage.library_total : librarySummary?.total_tracks || tracks.length;
  const [localPageSize, setLocalPageSize] = usePersistedState('auralune_library_page_size', DEFAULT_PAGE_SIZE, { parse: parsePageSize });
  const pageSize = isSqlPaged ? (trackPageSize ?? trackPage.page_size) : localPageSize;
  const setPageSize = isSqlPaged && setTrackPageSize ? setTrackPageSize : setLocalPageSize;
  const listKey = `${sortField}|${sortOrder}|${smartPlaylistFilter}|${librarySearch}|${total}|${pageSize}`;
  const [pageState, setPageState] = useState({ key: listKey, page: 1 });
  const page = isSqlPaged
    ? clampPage(trackPageNumber ?? trackPage.page, total, pageSize)
    : clampPage(pageState.key === listKey ? pageState.page : 1, total, pageSize);
  // Derive row numbering from the *loaded* page so rows do not jump while the next SQL page loads.
  const loadedPage = isSqlPaged ? clampPage(trackPage.page, total, trackPage.page_size) : page;
  const loadedPageSize = isSqlPaged ? trackPage.page_size : pageSize;
  const { start } = pageRange(loadedPage, total, loadedPageSize);
  const { end } = pageRange(page, total, pageSize);
  const pageTracks = useMemo(
    () => (isSqlPaged ? trackPage.tracks : sortedTracks.slice(start, end)),
    [isSqlPaged, trackPage, sortedTracks, start, end],
  );

  const topRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const setPage = useCallback(
    (next: number) => {
      if (isSqlPaged && setTrackPageNumber) setTrackPageNumber(next);
      else setPageState({ key: listKey, page: next });
    },
    [isSqlPaged, listKey, setTrackPageNumber],
  );
  const goToPage = useCallback(
    (next: number) => {
      setPage(next);
      topRef.current?.scrollIntoView({ block: 'start' });
    },
    [setPage],
  );

  const albumById = useMemo(() => propAlbumById ?? new Map(albums.map((album) => [album.id, album])), [albums, propAlbumById]);

  // A–Z rail: letter positions come from the backend when it pages the list.
  const groups = isSqlPaged && groupBy !== 'none' ? (trackPage.groups ?? []) : [];
  const isRanked = smartPlaylistFilter.startsWith('saved:') || RANKED_COLLECTIONS.has(smartPlaylistFilter);
  const railField: 'title' | 'artist' | null =
    groups.length > 0 ? null
    : sortField === 'title' ? 'title'
    : sortField === 'artist' || (sortField === 'default' && !isRanked) ? 'artist'
    : null;
  const letterIndex = useMemo(() => {
    if (!railField) return null;
    if (isSqlPaged) return new Map<string, number>(trackPage.letter_offsets);
    return buildLetterIndex(sortedTracks, (track) => track[railField]);
  }, [isSqlPaged, railField, sortedTracks, trackPage]);
  const hasRail = letterIndex !== null && letterIndex.size > 0;

  // The row can sit on another page: switch to it first, then scroll it into view.
  const [pendingJump, setPendingJump] = useState<{ index: number; key: string } | null>(null);
  const jumpContextKey = `${libraryFilterKey ?? listKey}|${sortField}|${sortOrder}|${pageSize}`;
  const jumpToTrack = useCallback(
    (index: number) => {
      setPage(pageOfIndex(index, pageSize));
      setPendingJump({ index, key: jumpContextKey });
    },
    [jumpContextKey, pageSize, setPage],
  );
  useEffect(() => {
    if (pendingJump === null) return;
    if (pendingJump.key !== jumpContextKey) {
      setPendingJump(null);
      return;
    }
    if (loadedPage !== pageOfIndex(pendingJump.index, pageSize)) return;
    rowsRef.current?.querySelector(`[data-row="${pendingJump.index - start}"]`)?.scrollIntoView({ block: 'center' });
    setPendingJump(null);
  }, [jumpContextKey, loadedPage, pageSize, pendingJump, start]);

  const playingId = activeTrackId ?? currentPlayingTrack?.id ?? null;
  const onPageIndex = playingId === null ? -1 : pageTracks.findIndex((track) => track.id === playingId);
  const playingIndex = isSqlPaged ? (onPageIndex < 0 ? -1 : start + onPageIndex) : sortedTracks.findIndex((track) => track.id === playingId);
  const canFindPlaying = playingIndex >= 0 || (isSqlPaged && total > pageTracks.length);

  /** Runs `action` on tracks that still have to be read, and reports a failed read. */
  const withTracks = async (read: Promise<TrackRecord[]>, action: (list: TrackRecord[]) => void) => {
    try {
      action(await read);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  };
  const goToPlaying = () => {
    if (playingIndex >= 0) {
      jumpToTrack(playingIndex);
      return;
    }
    void withTracks(fetchListedTracks(), (list) => {
      const index = list.findIndex((track) => track.id === playingId);
      if (index >= 0) jumpToTrack(index);
      else showMessage(loc.library.playingNotInList);
    });
  };

  const localTable = useLibraryTableConfig();
  const table = propTable ?? localTable;
  const { cfg } = table;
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

  const selection = useRowSelection(pageTracks, trackId, libraryFilterKey ?? listKey);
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
    resetKey: `${libraryFilterKey ?? listKey}|${loadedPage}`,
  });

  const summary = [
    total === totalInLibrary ? fmt(loc.library.artistTracksCount, String(total)) : fmt(loc.library.resultsCount, String(total), String(totalInLibrary)),
    formatAlbumDuration(isSqlPaged ? trackPage.total_duration_ms : sum(sortedTracks, 'duration_ms')),
    formatBytes(isSqlPaged ? trackPage.total_size_bytes : sum(sortedTracks, 'file_size')),
  ];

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
      focusable={position === Math.min(focusRow, pageTracks.length - 1)}
      compact={cfg.compact}
      showCovers={cfg.showCovers}
      env={env}
      onToggle={toggle}
    />
  );

  /** Rows of the page with a heading in front of every group. */
  const renderGroups = () => {
    let position = 0;
    return groups.map((group, i) => {
      const first = position;
      position += group.page_rows;
      const firstTrack = pageTracks[first];
      if (!firstTrack || groupBy === 'none') return null;
      const members = () => fetchListedTracks({ group_key: group.key });
      return (
        <React.Fragment key={`${group.key}-${i}`}>
          <TrackGroupRow
            loc={loc}
            groupBy={groupBy}
            group={group}
            first={firstTrack}
            album={firstTrack.album_id != null ? albumById.get(firstTrack.album_id) : undefined}
            colSpan={shown.length + 1}
            onPlay={() => void withTracks(members(), (list) => list.length > 0 && void handlePlayLibraryTrack(list[0], list))}
            onSelect={() => void withTracks(members(), selection.add)}
          />
          {pageTracks.slice(first, position).map((track, k) => renderRow(track, first + k))}
        </React.Fragment>
      );
    });
  };

  if (total === 0) {
    return totalInLibrary === 0 ? (
      <EmptyState
        icon={<FolderPlus size={28} />}
        title={loc.library.empty}
        description={loc.library.emptyHint}
        action={
          <div className="flex flex-wrap justify-center gap-2.5">
            <Button variant="primary" onClick={handlePickFolder}>
              <FolderPlus /> {loc.library.addFolder}
            </Button>
            <Button onClick={handlePickFiles}>
              <FilePlus /> {loc.library.addFiles}
            </Button>
          </div>
        }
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
          <div role="rowgroup" ref={rowsRef} {...rowGroupProps} className="flex flex-col gap-0.5 pt-1.5">
            {groups.length > 0 ? renderGroups() : pageTracks.map(renderRow)}
          </div>
        </div>

        <TrackTableFooter
          loc={loc}
          selectedCount={selected.size}
          selectedSummary={[formatAlbumDuration(sum(chosen, 'duration_ms')), formatBytes(sum(chosen, 'file_size'))].filter(Boolean).join(', ')}
          onClearSelection={selection.clear}
          keepContent={pageCount(total, pageSize) > 1}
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
          <LibraryPagination page={page} pageSize={pageSize} total={total} onPageChange={goToPage} onPageSizeChange={setPageSize} loc={loc} />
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
