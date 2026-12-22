import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, BarChart3, Crosshair, FilePlus, FolderOpen, FolderPlus, ListPlus, Search, Sliders, SortAscending, SortDescending, Tag as TagIcon, Users, Radio } from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';
import { usePersistedState } from '../../../hooks/usePersistedState';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { Button, EmptyState, IconButton } from '../../../components/ui';
import { type LibraryTableConfigApi, useLibraryTableConfig } from '../../../hooks/useLibraryTableConfig';
import { useElementWidth } from '../../../hooks/useElementWidth';
import { cssVars } from '../../../utils/cssVars';
import type { TrackRecord } from '../../../types/library';
import type { TrackMenuEntry } from './trackRowParts';
import { requestSongCredits, requestSongRadio } from '../../../state/songActions';
import { libraryColumnLabels, librarySortLabels } from './libraryLabels';
import { ALIGN_CLASS, createLibraryCellEnv, type LibraryCellEnv, type LibraryRowActions } from './libraryColumnCells';
import { LibraryTrackRow } from './LibraryTrackRow';
import { ColumnResizeHandle } from './ColumnResizeHandle';
import { fitColumns, gridTemplate, libraryColumn, type LibraryColumnId } from './libraryColumnsModel';
import { AlphaJumpRail } from './AlphaJumpRail';
import { buildLetterIndex } from './alphaIndexModel';
import { LibraryPagination } from './LibraryPagination';
import { DEFAULT_PAGE_SIZE, clampPage, pageOfIndex, pageRange, parsePageSize } from './paginationModel';

export type LibraryTracksViewProps = Pick<LibraryViewProps, 'loc' | 'albums' | 'smartPlaylistFilter' | 'sortedTracks' | 'tracks' | 'sortField' | 'sortOrder' | 'librarySearch' | 'handlePlayLibraryTrack' | 'handleSort' | 'handlePickFolder' | 'handlePickFiles' | 'setLibrarySearch' | 'activeTrackId' | 'currentPlayingTrack' | 'status' | 'formatTime' | 'setStatsModalTrack' | 'handleSetTrackRating' | 'handleToggleFavorite' | 'handleAddTrackToQueue' | 'setTagEditorTrack' | 'handleScanTrackReplayGain' | 'setCreateStemProjectTrack' | 'setIsCreateStemProjectOpen' | 'handleAddTrackNextToQueue' | 'setTrackToAddToPlaylist' | 'setShowPlaylistModal' | 'handleOpenContainingFolder' | 'librarySummary' | 'trackPage' | 'trackPageNumber' | 'setTrackPageNumber' | 'trackPageSize' | 'setTrackPageSize' | 'albumById'> & {
  table?: LibraryTableConfigApi;
  onHiddenByFitChange?: (hidden: readonly LibraryColumnId[]) => void;
};

type SortField = LibraryViewProps['sortField'];
type Loc = LibraryViewProps['loc'];

/** Readable name of a sort field for the "Sorting: …" summary. */
const sortFieldLabel = (loc: Loc, field: SortField): string =>
  field === 'default' ? '#' : librarySortLabels(loc)[field];

/** Horizontal room the rows lose inside the table: the row group's `p-1.5` and each row's 1px border. */
const TABLE_INSET_PX = 14;

/** Column header cell: a sort button when the column sorts, with `aria-sort` on the cell, and an optional resize handle. */
function SortableHeader({
  id,
  label,
  tooltip,
  sortField,
  sortOrder,
  onSort,
  resizeHandle,
}: {
  id: LibraryColumnId;
  label: string;
  tooltip: string;
  sortField: SortField;
  sortOrder: 'asc' | 'desc';
  onSort: (field: SortField) => void;
  resizeHandle?: React.ReactNode;
}) {
  const def = libraryColumn(id);
  const field = def.sortField;
  const active = field !== undefined && sortField === field;
  return (
    <div
      role="columnheader"
      aria-sort={field === undefined ? undefined : active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('relative flex h-full min-w-0 items-center px-3', ALIGN_CLASS[def.align])}
    >
      {field === undefined ? (
        <span className="truncate" title={label}>{label}</span>
      ) : (
        <Button
          variant="ghost"
          onClick={() => onSort(field)}
          title={tooltip}
          className={cn('label-caps min-w-0 gap-1 p-0 text-xs font-bold', active ? 'text-accent-pink' : 'text-fg-muted')}
        >
          <span className="truncate">{label}</span>
          {active && (sortOrder === 'asc' ? <SortAscending className="shrink-0" /> : <SortDescending className="shrink-0" />)}
        </Button>
      )}
      {resizeHandle}
    </div>
  );
}

/**
 * The track table: smart collections, then a CSS-grid table styled like the Now Playing queue. The user
 * picks its columns (`LibraryColumnPicker`); columns that do not fit the width are hidden by priority
 * (`fitColumns`). Header and rows share one `--lib-cols` grid template; dragging a column edge
 * (`ColumnResizeHandle`) rewrites that variable live and Title absorbs the difference. Columns, widths and
 * density persist in `useLibraryTableConfig`. Rows are paginated (page size persisted), so the table
 * never mounts more than one page of rows.
 */
export const LibraryTracksView: React.FC<LibraryTracksViewProps> = ({
  activeTrackId,
  albums,
  currentPlayingTrack,
  formatTime,
  handleAddTrackNextToQueue,
  handleAddTrackToQueue,
  handleOpenContainingFolder,
  handlePickFiles,
  handlePickFolder,
  handlePlayLibraryTrack,
  handleScanTrackReplayGain,
  handleSetTrackRating,
  handleSort,
  handleToggleFavorite,
  librarySearch,
  loc,
  onHiddenByFitChange,
  setCreateStemProjectTrack,
  setIsCreateStemProjectOpen,
  setLibrarySearch,
  setShowPlaylistModal,
  setStatsModalTrack,
  setTagEditorTrack,
  setTrackToAddToPlaylist,
  smartPlaylistFilter,
  sortField,
  sortOrder,
  sortedTracks,
  table: propTable,
  tracks,
  librarySummary,
  trackPage,
  trackPageNumber,
  setTrackPageNumber,
  trackPageSize,
  setTrackPageSize,
  albumById: propAlbumById,
}) => {
  const isSqlPaged = trackPage != null;
  const total = isSqlPaged ? trackPage.total : sortedTracks.length;
  const totalInLibrary = isSqlPaged ? trackPage.library_total : (librarySummary?.total_tracks || tracks.length);

  // Pagination: SQLite-backed when `trackPage` is provided, otherwise client-side slice fallback.
  const [localPageSize, setLocalPageSize] = usePersistedState('auralune_library_page_size', DEFAULT_PAGE_SIZE, { parse: parsePageSize });
  const pageSize = isSqlPaged ? (trackPageSize ?? trackPage.page_size) : localPageSize;
  const setPageSize = isSqlPaged && setTrackPageSize ? setTrackPageSize : setLocalPageSize;
  const listKey = `${sortField}|${sortOrder}|${smartPlaylistFilter}|${librarySearch}|${total}|${pageSize}`;
  const [pageState, setPageState] = useState({ key: listKey, page: 1 });
  const page = isSqlPaged
    ? clampPage(trackPageNumber ?? trackPage.page, total, pageSize)
    : clampPage(pageState.key === listKey ? pageState.page : 1, total, pageSize);
  const { start, end } = pageRange(page, total, pageSize);
  const pageTracks = useMemo(
    () => (isSqlPaged ? trackPage.tracks : sortedTracks.slice(start, end)),
    [isSqlPaged, trackPage, sortedTracks, start, end],
  );

  const topRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const goToPage = useCallback((next: number) => {
    if (isSqlPaged && setTrackPageNumber) {
      setTrackPageNumber(next);
    } else {
      setPageState({ key: listKey, page: next });
    }
    topRef.current?.scrollIntoView({ block: 'start' });
  }, [isSqlPaged, listKey, setTrackPageNumber]);

  // Cover, album title and year come from the album (tracks carry none of them).
  const localAlbumById = useMemo(() => (propAlbumById ? propAlbumById : new Map(albums.map((album) => [album.id, album]))), [albums, propAlbumById]);
  const albumById = propAlbumById ?? localAlbumById;

  // A–Z rail: built from SQLite offsets when paged, otherwise from sortedTracks.
  const reordersBySmartFilter =
    smartPlaylistFilter.startsWith('saved:') ||
    smartPlaylistFilter === 'history' ||
    smartPlaylistFilter === 'top_played' ||
    smartPlaylistFilter === 'top_rated' ||
    smartPlaylistFilter === 'high_bpm' ||
    smartPlaylistFilter === 'forgotten';
  const railField: 'title' | 'artist' | null =
    sortField === 'title' ? 'title' : sortField === 'artist' || (sortField === 'default' && !reordersBySmartFilter) ? 'artist' : null;
  const letterIndex = useMemo(() => {
    if (!railField) return null;
    if (isSqlPaged) {
      if (trackPage.letter_offsets.length === 0) return null;
      return new Map<string, number>(trackPage.letter_offsets);
    }
    return buildLetterIndex(sortedTracks, (track) => track[railField]);
  }, [isSqlPaged, railField, sortedTracks, trackPage]);

  // A letter can sit on another page: switch to it first, then scroll its row into view.
  const [pendingJump, setPendingJump] = useState<number | null>(null);
  const jumpToTrack = useCallback((index: number) => {
    const targetPage = pageOfIndex(index, pageSize);
    if (isSqlPaged && setTrackPageNumber) {
      setTrackPageNumber(targetPage);
      topRef.current?.scrollIntoView({ block: 'start' });
    } else {
      setPageState({ key: listKey, page: targetPage });
    }
    setPendingJump(index);
  }, [isSqlPaged, listKey, pageSize, setTrackPageNumber]);
  useEffect(() => {
    if (pendingJump === null || page !== pageOfIndex(pendingJump, pageSize)) return;
    rowsRef.current?.children[pendingJump - start]?.scrollIntoView({ block: 'start' });
    setPendingJump(null);
  }, [pendingJump, page, pageSize, start]);

  // "Go to playing track": the row may sit on another page, so this reuses the A–Z rail's jump.
  const playingId = activeTrackId ?? currentPlayingTrack?.id ?? null;
  const playingIndex = useMemo(
    () =>
      playingId === null
        ? -1
        : isSqlPaged
          ? pageTracks.findIndex((track) => track.id === playingId) >= 0
            ? start + pageTracks.findIndex((track) => track.id === playingId)
            : -1
          : sortedTracks.findIndex((track) => track.id === playingId),
    [isSqlPaged, pageTracks, playingId, sortedTracks, start],
  );
  const goToPlaying = useCallback(() => {
    if (playingIndex >= 0) jumpToTrack(playingIndex);
  }, [jumpToTrack, playingIndex]);

  const summaryParts = [
    total !== totalInLibrary ? fmt(loc.library.resultsCount, String(total), String(totalInLibrary)) : null,
    sortField !== 'default' || sortOrder !== 'asc'
      ? fmt(loc.library.sortedBy, sortFieldLabel(loc, sortField), sortOrder === 'asc' ? loc.library.sortedAsc : loc.library.sortedDesc)
      : null,
    smartPlaylistFilter === 'history' ? loc.library.sortedNewest : null,
    smartPlaylistFilter === 'top_played' ? loc.library.sortedPlays : null,
  ].filter(Boolean);
  const summaryText = summaryParts.length > 0 ? summaryParts.join(' • ') : undefined;

  // Columns: the user's choice, minus what the measured width cannot hold.
  const localTable = useLibraryTableConfig();
  const table = propTable ?? localTable;
  const { cfg } = table;
  const tableRef = useRef<HTMLDivElement>(null);
  const tableWidth = useElementWidth(tableRef);
  const available = tableWidth > 0 ? tableWidth - TABLE_INSET_PX : 0;
  const { shown, hiddenByFit } = useMemo(() => fitColumns(cfg.visible, cfg.widths, available), [available, cfg.visible, cfg.widths]);
  useEffect(() => {
    onHiddenByFitChange?.(hiddenByFit);
  }, [hiddenByFit, onHiddenByFitChange]);
  const template = gridTemplate(shown, cfg.widths);
  const titleIndex = shown.indexOf('title');
  const labels = libraryColumnLabels(loc);

  // Stable handlers and shared cell inputs, so memoised rows re-render only when their own data changes.
  const actions = useMemo<LibraryRowActions>(() => ({
    play: (track) => handlePlayLibraryTrack(track),
    toggleFavorite: (id, e) => handleToggleFavorite(id, e),
    addToQueue: (track, e) => handleAddTrackToQueue(track, e),
    openStats: (track) => setStatsModalTrack(track),
    rate: (id, stars) => handleSetTrackRating(id, stars),
    openFolder: (path, e) => handleOpenContainingFolder(path, e),
    menuEntries: (track: TrackRecord): TrackMenuEntry[] => [
      { label: loc.library.playNext, icon: <ListPlus size={15} className="text-accent-purple" />, onSelect: (e) => handleAddTrackNextToQueue(track, e) },
      { label: loc.library.addToPlaylist, icon: <FolderPlus size={15} className="text-accent-amber" />, onSelect: () => { setTrackToAddToPlaylist(track); setShowPlaylistModal(true); } },
      { label: loc.library.tagEditorTooltip, icon: <TagIcon size={15} className="text-accent-cyan" />, onSelect: () => setTagEditorTrack(track) },
      { label: loc.settings.scanReplayGainTrack, icon: <Activity size={15} className="text-accent-purple" />, onSelect: () => handleScanTrackReplayGain(track) },
      { label: loc.library.createStemProjectTooltip, icon: <Sliders size={15} className="text-accent-pink" />, onSelect: () => { setCreateStemProjectTrack(track); setIsCreateStemProjectOpen(true); } },
      { label: loc.discovery.startRadio, icon: <Radio size={15} className="text-accent-cyan" />, onSelect: () => requestSongRadio(track.id) },
      { label: loc.credits.menuItem, icon: <Users size={15} className="text-accent-purple" />, onSelect: () => requestSongCredits(track.id) },
      { label: loc.player.trackStats, icon: <BarChart3 size={15} className="text-accent-amber" />, onSelect: () => setStatsModalTrack(track) },
      { label: loc.library.openContainingFolder, icon: <FolderOpen size={15} className="text-accent-cyan" />, onSelect: (e) => handleOpenContainingFolder(track.path, e) },
    ],
  }), [
    handleAddTrackNextToQueue,
    handleAddTrackToQueue,
    handleOpenContainingFolder,
    handlePlayLibraryTrack,
    handleScanTrackReplayGain,
    handleSetTrackRating,
    handleToggleFavorite,
    loc,
    setCreateStemProjectTrack,
    setIsCreateStemProjectOpen,
    setShowPlaylistModal,
    setStatsModalTrack,
    setTagEditorTrack,
    setTrackToAddToPlaylist,
  ]);
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000));
  const env = useMemo<LibraryCellEnv>(() => createLibraryCellEnv(loc, actions, formatTime, nowSec), [actions, formatTime, loc, nowSec]);

  return (
    <div ref={topRef} className="scroll-mt-2">
      {total === 0 && summaryText && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-ui text-fg-muted">{summaryText}</span>
        </div>
      )}

      {total > 0 && (
        <div className="mb-2 flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <LibraryPagination
              page={page}
              pageSize={pageSize}
              total={total}
              summary={summaryText}
              onPageChange={goToPage}
              onPageSizeChange={setPageSize}
              loc={loc}
            />
          </div>
          {playingId !== null && (
            <IconButton size="sm" label={loc.library.goToPlaying} disabled={playingIndex < 0} onClick={goToPlaying}>
              <Crosshair />
            </IconButton>
          )}
        </div>
      )}

      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div
            ref={tableRef}
            role="table"
            aria-rowcount={total + 1}
            aria-label={loc.library.title}
            style={cssVars({ '--lib-cols': template })}
            className="overflow-clip rounded-xl border border-line bg-black/15 text-sm data-resizing:cursor-col-resize data-resizing:select-none"
          >
            <div role="rowgroup" className="sticky top-0 z-10 border-b border-line bg-surface/95 px-1.5">
              <div
                role="row"
                aria-rowindex={1}
                className="grid h-9 items-center border-x border-transparent label-caps [grid-template-columns:var(--lib-cols)]"
              >
                {shown.map((id, i) => (
                  <SortableHeader
                    key={id}
                    id={id}
                    label={labels[id]}
                    tooltip={id === 'index' ? loc.library.sortDefaultTooltip : fmt(loc.library.sortColumnTooltip, labels[id])}
                    sortField={sortField}
                    sortOrder={sortOrder}
                    onSort={handleSort}
                    resizeHandle={
                      libraryColumn(id).resizable && (
                        <ColumnResizeHandle
                          id={id}
                          label={fmt(loc.library.resizeColumn, id === 'index' ? loc.library.colIndex : labels[id])}
                          edge={i < titleIndex ? 'end' : 'start'}
                          shown={shown}
                          widths={cfg.widths}
                          available={available}
                          tableRef={tableRef}
                          onCommit={table.setWidths}
                        />
                      )
                    }
                  />
                ))}
              </div>
            </div>
            <div role="rowgroup" ref={rowsRef} className="flex flex-col gap-1 p-1.5">
              {total === 0 ? (
                <div role="row">
                  <div role="cell">
                    {totalInLibrary === 0 ? (
                      <EmptyState
                        icon={<FolderPlus size={28} className="text-accent-purple" />}
                        title={loc.library.empty}
                        description={loc.library.emptyHint}
                        action={
                          <div className="flex flex-wrap justify-center gap-2.5">
                            <Button variant="primary" onClick={handlePickFolder}>
                              <FolderPlus /> {loc.library.addFolder}...
                            </Button>
                            <Button onClick={handlePickFiles}>
                              <FilePlus className="text-accent-cyan" /> {loc.library.addFiles}...
                            </Button>
                          </div>
                        }
                      />
                    ) : (
                      <EmptyState
                        icon={<Search size={28} />}
                        title={fmt(loc.library.emptySearchTracks, librarySearch)}
                        action={<Button onClick={() => setLibrarySearch('')}>{loc.library.clearSearch}</Button>}
                      />
                    )}
                  </div>
                </div>
              ) : (
                pageTracks.map((track, localIdx) => {
                  const isCurrent = (activeTrackId != null && activeTrackId === track.id) || (currentPlayingTrack != null && currentPlayingTrack.id === track.id);
                  return (
                    <LibraryTrackRow
                      key={track.id}
                      track={track}
                      index={start + localIdx}
                      album={track.album_id != null ? albumById.get(track.album_id) : undefined}
                      shown={shown}
                      isCurrent={isCurrent}
                      compact={cfg.compact}
                      showCovers={cfg.showCovers}
                      env={env}
                    />
                  );
                })
              )}
            </div>
          </div>

          {total > 0 && (
            <div className="mt-3">
              <LibraryPagination page={page} pageSize={pageSize} total={total} onPageChange={goToPage} onPageSizeChange={setPageSize} loc={loc} />
            </div>
          )}
        </div>

        {letterIndex && letterIndex.size > 0 && (
          <AlphaJumpRail letterIndex={letterIndex} onJump={jumpToTrack} label={loc.library.alphaJumpLabel} otherLabel={loc.library.alphaJumpOther} />
        )}
      </div>
    </div>
  );
};
