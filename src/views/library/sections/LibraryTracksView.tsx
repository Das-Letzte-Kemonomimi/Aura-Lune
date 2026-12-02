import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, BarChart3, Clock, FileCode, FilePlus, Flame, FolderOpen, FolderPlus, Heart, ListPlus, Moon, Music, Play, Plus, Search, Sliders, SortAscending, SortDescending, Sparkles, Star, Tag as TagIcon, Zap } from '../../../components/ui/icons';
import { invoke } from '../../../api/ipc';
import type { LibraryViewProps } from '../LibraryView';
import type { SmartPlaylistFilter } from '../../../hooks/useLibraryManager';
import { usePersistedState } from '../../../hooks/usePersistedState';
import { fmt } from '../../../utils/fmt';
import { cn } from '../../../utils/cn';
import { Button, Chip, EmptyState, IconButton, type Tone } from '../../../components/ui';
import { useLibraryTableConfig } from '../../../hooks/useLibraryTableConfig';
import { useElementWidth } from '../../../hooks/useElementWidth';
import { cssVars } from '../../../utils/cssVars';
import type { TrackRecord } from '../../../types/library';
import type { TrackMenuEntry } from './trackRowParts';
import { libraryColumnLabels, librarySortLabels } from './libraryLabels';
import { ALIGN_CLASS, type LibraryCellEnv, type LibraryRowActions } from './libraryColumnCells';
import { LibraryTrackRow } from './LibraryTrackRow';
import { LibraryColumnPicker } from './LibraryColumnPicker';
import { ColumnResizeHandle } from './ColumnResizeHandle';
import { fitColumns, gridTemplate, libraryColumn, type LibraryColumnId } from './libraryColumnsModel';
import { AlphaJumpRail } from './AlphaJumpRail';
import { buildLetterIndex } from './alphaIndexModel';
import { LibraryPagination } from './LibraryPagination';
import { DEFAULT_PAGE_SIZE, clampPage, pageOfIndex, pageRange, parsePageSize } from './paginationModel';

export type LibraryTracksViewProps = Pick<LibraryViewProps, 'loc' | 'albums' | 'smartPlaylistFilter' | 'setSmartPlaylistFilter' | 'setIsCueModalOpen' | 'sortedTracks' | 'tracks' | 'sortField' | 'sortOrder' | 'librarySearch' | 'handlePlayLibraryTrack' | 'refreshQueue' | 'showMessage' | 'handleSort' | 'handlePickFolder' | 'handlePickFiles' | 'setLibrarySearch' | 'activeTrackId' | 'currentPlayingTrack' | 'status' | 'formatTime' | 'setStatsModalTrack' | 'handleSetTrackRating' | 'handleToggleFavorite' | 'handleAddTrackToQueue' | 'setTagEditorTrack' | 'handleScanTrackReplayGain' | 'setCreateStemProjectTrack' | 'setIsCreateStemProjectOpen' | 'handleAddTrackNextToQueue' | 'setTrackToAddToPlaylist' | 'setShowPlaylistModal' | 'handleOpenContainingFolder'> & {
  t: LibraryViewProps['loc'];
};

type SortField = LibraryViewProps['sortField'];
type Loc = LibraryViewProps['loc'];

const SMART_COLLECTIONS = (loc: Loc): { id: SmartPlaylistFilter; label: string; icon: typeof Music; tone: Tone }[] => [
  { id: 'all', label: loc.library.smartAll, icon: Music, tone: 'purple' },
  { id: 'favorites', label: loc.library.smartFavorites, icon: Heart, tone: 'pink' },
  { id: 'top_rated', label: loc.library.quickVibeTopRated, icon: Star, tone: 'amber' },
  { id: 'history', label: loc.library.smartHistory, icon: Clock, tone: 'cyan' },
  { id: 'top_played', label: loc.library.smartTopPlayed, icon: Flame, tone: 'amber' },
  { id: 'hires', label: loc.library.smartHiRes, icon: Sparkles, tone: 'purple' },
  { id: 'high_bpm', label: loc.library.quickVibeFastBpm, icon: Zap, tone: 'pink' },
  { id: 'forgotten', label: loc.library.quickVibeForgotten, icon: Moon, tone: 'cyan' },
];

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
          className={cn('min-w-0 gap-1 p-0 text-xs font-bold tracking-wider uppercase', active ? 'text-accent-pink' : 'text-fg-muted')}
        >
          <span className="truncate">{label}</span>
          {active && (sortOrder === 'asc' ? <SortAscending size={13} className="shrink-0" /> : <SortDescending size={13} className="shrink-0" />)}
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
  refreshQueue,
  setCreateStemProjectTrack,
  setIsCreateStemProjectOpen,
  setIsCueModalOpen,
  setLibrarySearch,
  setShowPlaylistModal,
  setSmartPlaylistFilter,
  setStatsModalTrack,
  setTagEditorTrack,
  setTrackToAddToPlaylist,
  showMessage,
  smartPlaylistFilter,
  sortField,
  sortOrder,
  sortedTracks,
  status,
  t,
  tracks,
}) => {
  const isFiltered = sortField !== 'default' || sortOrder !== 'asc' || librarySearch.trim() !== '' || smartPlaylistFilter !== 'all';
  const total = sortedTracks.length;

  // Pagination: back to page 1 whenever the list is re-sorted, searched or filtered.
  const [pageSize, setPageSize] = usePersistedState('auralune_library_page_size', DEFAULT_PAGE_SIZE, { parse: parsePageSize });
  const listKey = `${sortField}|${sortOrder}|${smartPlaylistFilter}|${librarySearch}|${total}|${pageSize}`;
  const [pageState, setPageState] = useState({ key: listKey, page: 1 });
  const page = clampPage(pageState.key === listKey ? pageState.page : 1, total, pageSize);
  const { start, end } = pageRange(page, total, pageSize);
  const pageTracks = useMemo(() => sortedTracks.slice(start, end), [sortedTracks, start, end]);

  const topRef = useRef<HTMLDivElement>(null);
  const rowsRef = useRef<HTMLDivElement>(null);
  const goToPage = useCallback((next: number) => {
    setPageState({ key: listKey, page: next });
    topRef.current?.scrollIntoView({ block: 'start' });
  }, [listKey]);

  // Cover, album title and year come from the album (tracks carry none of them).
  const albumById = useMemo(() => new Map(albums.map((album) => [album.id, album])), [albums]);

  // A–Z rail: only while the list is ordered alphabetically by title or artist.
  const reordersBySmartFilter =
    smartPlaylistFilter === 'history' ||
    smartPlaylistFilter === 'top_played' ||
    smartPlaylistFilter === 'top_rated' ||
    smartPlaylistFilter === 'high_bpm' ||
    smartPlaylistFilter === 'forgotten';
  const railField: 'title' | 'artist' | null =
    sortField === 'title' ? 'title' : sortField === 'artist' || (sortField === 'default' && !reordersBySmartFilter) ? 'artist' : null;
  const letterIndex = useMemo(
    () => (railField ? buildLetterIndex(sortedTracks, (track) => track[railField]) : null),
    [railField, sortedTracks],
  );

  // A letter can sit on another page: switch to it first, then scroll its row into view.
  const [pendingJump, setPendingJump] = useState<number | null>(null);
  const jumpToTrack = useCallback((index: number) => {
    setPageState({ key: listKey, page: pageOfIndex(index, pageSize) });
    setPendingJump(index);
  }, [listKey, pageSize]);
  useEffect(() => {
    if (pendingJump === null || page !== pageOfIndex(pendingJump, pageSize)) return;
    rowsRef.current?.children[pendingJump - start]?.scrollIntoView({ block: 'start' });
    setPendingJump(null);
  }, [pendingJump, page, pageSize, start]);

  const sortedSummary =
    sortField !== 'default' || sortOrder !== 'asc'
      ? ` • ${fmt(loc.library.sortedBy, sortFieldLabel(loc, sortField), sortOrder === 'asc' ? loc.library.sortedAsc : loc.library.sortedDesc)}`
      : '';

  // Columns: the user's choice, minus what the measured width cannot hold.
  const table = useLibraryTableConfig();
  const { cfg } = table;
  const tableRef = useRef<HTMLDivElement>(null);
  const tableWidth = useElementWidth(tableRef);
  const available = tableWidth > 0 ? tableWidth - TABLE_INSET_PX : 0;
  const { shown, hiddenByFit } = useMemo(() => fitColumns(cfg.visible, cfg.widths, available), [available, cfg.visible, cfg.widths]);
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
  const env = useMemo<LibraryCellEnv>(() => ({
    loc,
    actions,
    formatTime,
    nowSec,
    listenUnits: { hours: loc.stats.hoursUnit, mins: loc.stats.minsUnit, secs: loc.stats.secsUnit },
    relativeLabels: {
      never: loc.player.neverPlayed,
      justNow: loc.stats.relativeJustNow,
      minutesAgo: loc.stats.relativeMinutesAgo,
      hoursAgo: loc.stats.relativeHoursAgo,
      daysAgo: loc.stats.relativeDaysAgo,
      oneDayAgo: loc.stats.relativeOneDayAgo,
    },
  }), [actions, formatTime, loc, nowSec]);
  const isPlaying = status.state === 'Playing';

  return (
    <div ref={topRef} className="scroll-mt-2">
      {/* Smart collections */}
      <div role="group" aria-label={loc.library.collection} className="mb-3.5 flex flex-wrap items-center gap-2">
        {SMART_COLLECTIONS(loc).map(({ id, label, icon: Icon, tone }) => {
          const selected = smartPlaylistFilter === id;
          return (
            <Chip key={id} tone={tone} pressed={selected} onClick={() => setSmartPlaylistFilter(id)}>
              <Icon size={13} fill={id === 'favorites' && selected ? 'currentColor' : 'none'} />
              {label}
            </Chip>
          );
        })}
        <div className="ml-auto flex items-center gap-2">
          <LibraryColumnPicker loc={loc} table={table} hiddenByFit={hiddenByFit} />
          <Button variant="tinted" tone="purple" size="sm" onClick={() => setIsCueModalOpen(true)} title={loc.library.cueSheetOpenTooltip}>
            <FileCode size={13} />
            {loc.library.cueSheetBtn}
          </Button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-ui text-fg-muted">
          {total !== tracks.length
            ? fmt(loc.library.resultsCount, String(total), String(tracks.length))
            : fmt(loc.library.totalTracksCount, String(tracks.length))}
          {sortedSummary}
          {smartPlaylistFilter === 'history' && ` • ${loc.library.sortedNewest}`}
          {smartPlaylistFilter === 'top_played' && ` • ${loc.library.sortedPlays}`}
        </span>
        {total > 0 && isFiltered && (
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => handlePlayLibraryTrack(sortedTracks[0], sortedTracks)}>
              <Play size={14} /> {loc.library.playSorted}
            </Button>
            <IconButton
              variant="secondary"
              label={loc.library.addToQueue}
              className="text-accent-cyan"
              onClick={async () => {
                await invoke('add_uris_to_queue', { uris: sortedTracks.map((track) => track.path) });
                await refreshQueue();
                showMessage(fmt(t.notifications.loadedTracksToQueueMsg, String(total)));
              }}
            >
              <Plus size={14} />
            </IconButton>
          </div>
        )}
      </div>

      {total > 0 && (
        <div className="mb-2">
          <LibraryPagination page={page} pageSize={pageSize} total={total} onPageChange={goToPage} onPageSizeChange={setPageSize} loc={loc} />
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
                className="grid h-9 items-center border-x border-transparent text-xs font-bold tracking-wider text-fg-muted uppercase [grid-template-columns:var(--lib-cols)]"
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
                    {tracks.length === 0 ? (
                      <EmptyState
                        icon={<FolderPlus size={28} className="text-accent-purple" />}
                        title={loc.library.empty}
                        description={loc.library.emptyHint}
                        action={
                          <div className="flex flex-wrap justify-center gap-2.5">
                            <Button variant="primary" onClick={handlePickFolder}>
                              <FolderPlus size={14} /> {loc.library.addFolder}...
                            </Button>
                            <Button onClick={handlePickFiles}>
                              <FilePlus size={14} className="text-accent-cyan" /> {loc.library.addFiles}...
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
                      isPlaying={isCurrent && isPlaying}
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
