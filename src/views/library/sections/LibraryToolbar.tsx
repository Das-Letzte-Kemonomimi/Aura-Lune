import React from 'react';
import { AlertTriangle, Clock, Copy, Disc, Download, Edit3, FileCode, Flame, Heart, LayoutGrid, List, ListFilter, Mic2, Moon, Music, Play, Plus, Search, Sparkles, Star, X, Zap } from '../../../components/ui/icons';
import { requestDescribePlaylist } from '../../../state/describePlaylist';
import { errorMessage, invoke } from '../../../api/ipc';
import { savedSmartFilter } from '../../../hooks/useSmartPlaylists';
import type { SmartPlaylistFilter } from '../../../hooks/useLibraryManager';
import type { LibraryTableConfigApi } from '../../../hooks/useLibraryTableConfig';
import type { ArtistLibraryItem, LibraryViewProps } from '../LibraryView';
import { Badge, Button, Card, Chip, IconButton, SegmentedControl, TextField, type Tone } from '../../../components/ui';
import { fmt } from '../../../utils/fmt';
import { LibraryColumnPicker } from './LibraryColumnPicker';
import type { LibraryColumnId } from './libraryColumnsModel';
import { SortControls } from './SortControls';
import { librarySortOptions } from './libraryLabels';

export type ArtistSortField = 'name' | 'tracks' | 'albums' | 'plays';

export type LibraryToolbarProps = Pick<
  LibraryViewProps,
  | 'setLibrarySubView'
  | 'librarySubView'
  | 'loc'
  | 'filteredTracks'
  | 'handleBackFromAlbumDetail'
  | 'filteredAlbums'
  | 'librarySearchInputRef'
  | 'librarySearch'
  | 'setLibrarySearch'
  | 'sortedTracks'
  | 'handlePlayLibraryTrack'
  | 'refreshQueue'
  | 'showMessage'
  | 'sortedAlbums'
  | 'tracks'
  | 'libraryFormatFilter'
  | 'setLibraryFormatFilter'
  | 'smartPlaylistFilter'
  | 'setSmartPlaylistFilter'
  | 'smartPlaylists'
  | 'selectSmartPlaylist'
  | 'setIsCueModalOpen'
  | 'hideDuplicates'
  | 'setHideDuplicates'
  | 'sortField'
  | 'setSortField'
  | 'setSortOrder'
  | 'sortOrder'
  | 'albums'
  | 'albumCoverFilter'
  | 'setAlbumCoverFilter'
  | 'albumsWithCoverCount'
  | 'albumsWithoutCoverCount'
  | 'albumSortField'
  | 'setAlbumSortField'
  | 'albumSortOrder'
  | 'setAlbumSortOrder'
  | 'albumGridSize'
  | 'setAlbumGridSize'
  | 'albumViewMode'
  | 'setAlbumViewMode'
> & {
  filteredArtists: ArtistLibraryItem[];
  totalArtistCount: number;
  artistSortField: ArtistSortField;
  setArtistSortField: (v: ArtistSortField) => void;
  artistSortOrder: 'asc' | 'desc';
  setArtistSortOrder: React.Dispatch<React.SetStateAction<'asc' | 'desc'>>;
  onBackFromArtistDetail: () => void;
  table: LibraryTableConfigApi;
  hiddenByFit: readonly LibraryColumnId[];
};

const FORMAT_FILTERS = ['all', 'flac', 'mp3', 'opus', 'wav', 'lossless'] as const;

const SMART_COLLECTIONS = (
  loc: LibraryViewProps['loc'],
): { id: SmartPlaylistFilter; label: string; icon: typeof Music; tone: Tone }[] => [
  { id: 'all', label: loc.library.smartAll, icon: Music, tone: 'purple' },
  { id: 'favorites', label: loc.library.smartFavorites, icon: Heart, tone: 'pink' },
  { id: 'top_rated', label: loc.library.quickVibeTopRated, icon: Star, tone: 'amber' },
  { id: 'history', label: loc.library.smartHistory, icon: Clock, tone: 'cyan' },
  { id: 'top_played', label: loc.library.smartTopPlayed, icon: Flame, tone: 'amber' },
  { id: 'hires', label: loc.library.smartHiRes, icon: Sparkles, tone: 'purple' },
  { id: 'high_bpm', label: loc.library.quickVibeFastBpm, icon: Zap, tone: 'pink' },
  { id: 'forgotten', label: loc.library.quickVibeForgotten, icon: Moon, tone: 'cyan' },
  { id: 'downloaded', label: loc.library.smartDownloaded, icon: Download, tone: 'purple' },
];

/** Tracks / albums / artists switch, live search, and context-aware filters/sorting. */
export const LibraryToolbar: React.FC<LibraryToolbarProps> = ({
  albumCoverFilter,
  albumGridSize,
  albumSortField,
  albumSortOrder,
  albumViewMode,
  albums,
  albumsWithCoverCount,
  albumsWithoutCoverCount,
  artistSortField,
  artistSortOrder,
  filteredAlbums,
  filteredArtists,
  filteredTracks,
  handleBackFromAlbumDetail,
  handlePlayLibraryTrack,
  hideDuplicates,
  hiddenByFit,
  libraryFormatFilter,
  librarySearch,
  librarySearchInputRef,
  librarySubView,
  loc,
  onBackFromArtistDetail,
  refreshQueue,
  selectSmartPlaylist,
  setAlbumCoverFilter,
  setAlbumGridSize,
  setAlbumSortField,
  setAlbumSortOrder,
  setAlbumViewMode,
  setArtistSortField,
  setArtistSortOrder,
  setHideDuplicates,
  setIsCueModalOpen,
  setLibraryFormatFilter,
  setLibrarySearch,
  setLibrarySubView,
  setSmartPlaylistFilter,
  setSortField,
  setSortOrder,
  showMessage,
  smartPlaylistFilter,
  smartPlaylists,
  sortField,
  sortOrder,
  sortedAlbums,
  sortedTracks,
  table,
  totalArtistCount,
  tracks,
}) => (
  <Card variant="panel" padding="row" className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center gap-3">
      <SegmentedControl
        label={loc.library.subViewLabel}
        tone="purple"
        value={librarySubView}
        onChange={(view) => {
          setLibrarySubView(view);
          if (view === 'albums') handleBackFromAlbumDetail();
          if (view === 'artists') onBackFromArtistDetail();
        }}
        items={[
          { value: 'tracks', icon: <Music size={14} />, label: `${loc.library.tracks} (${filteredTracks.length})` },
          { value: 'albums', icon: <Disc size={14} />, label: `${loc.library.albums} (${filteredAlbums.length})` },
          {
            value: 'artists',
            icon: <Mic2 size={14} />,
            label: `${loc.library.artists} (${librarySubView === 'artists' ? filteredArtists.length : totalArtistCount})`,
          },
        ]}
      />

      {/* Live search: Enter plays the first result, Escape clears */}
      <div className="grow basis-50">
        <TextField
          ref={librarySearchInputRef}
          icon={<Search size={14} />}
          aria-label={loc.library.searchPlaceholder}
          placeholder={loc.library.searchPlaceholder}
          value={librarySearch}
          onChange={(e) => setLibrarySearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              if (librarySubView === 'tracks' && sortedTracks.length > 0) {
                handlePlayLibraryTrack(sortedTracks[0]);
                showMessage(`Playing ${sortedTracks[0].title}`);
              } else if (librarySubView === 'albums' && sortedAlbums.length > 0) {
                const albumTracks = tracks.filter((t) => t.album_id === sortedAlbums[0].id);
                if (albumTracks.length > 0) {
                  handlePlayLibraryTrack(albumTracks[0], albumTracks);
                  showMessage(`Playing the album ${sortedAlbums[0].title}`);
                }
              }
            } else if (e.key === 'Escape') {
              setLibrarySearch('');
            }
          }}
          endAction={
            librarySearch && (
              <IconButton size="xs" label={loc.library.clearSearch} onClick={() => setLibrarySearch('')}>
                <X />
              </IconButton>
            )
          }
        />
      </div>

      {librarySubView === 'tracks' && sortedTracks.length > 0 && (
        <div className="flex items-center gap-2">
          <Button variant="primary" onClick={() => handlePlayLibraryTrack(sortedTracks[0], sortedTracks)}>
            <Play /> {loc.library.playSorted}
          </Button>
          <Button
            variant="secondary"
            onClick={async () => {
              try {
                await invoke('add_uris_to_queue', { uris: sortedTracks.map((track) => track.path) });
                await refreshQueue();
                showMessage(fmt(loc.notifications.loadedTracksToQueueMsg, String(sortedTracks.length)));
              } catch (e: unknown) {
                showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
              }
            }}
          >
            <Plus /> {loc.library.addToQueue}
          </Button>
        </div>
      )}

      {librarySubView === 'albums' && (
        <div className="flex flex-wrap items-center gap-2">
          {albumViewMode === 'grid' && (
            <SegmentedControl
              size="sm"
              tone="cyan"
              label={loc.library.albumGridSize}
              value={albumGridSize}
              onChange={setAlbumGridSize}
              items={[
                { value: 'compact', label: 'S', ariaLabel: loc.library.albumTileSmall },
                { value: 'medium', label: 'M', ariaLabel: loc.library.albumTileMedium },
                { value: 'large', label: 'L', ariaLabel: loc.library.albumTileLarge },
              ]}
            />
          )}
          <SegmentedControl
            size="sm"
            label={loc.library.viewModeLabel}
            value={albumViewMode}
            onChange={setAlbumViewMode}
            items={[
              { value: 'grid', icon: <LayoutGrid size={13} />, label: loc.library.viewGrid, ariaLabel: loc.library.viewGridView },
              { value: 'list', icon: <List size={13} />, label: loc.library.viewList, ariaLabel: loc.library.viewListView },
            ]}
          />
        </div>
      )}
    </div>

    {librarySubView === 'tracks' && (
      <>
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          <SegmentedControl
            size="sm"
            tone="purple"
            label={loc.library.formatFilterLabel}
            value={libraryFormatFilter}
            onChange={setLibraryFormatFilter}
            items={FORMAT_FILTERS.map((format) => ({
              value: format,
              label: format === 'all' ? loc.library.all : format === 'lossless' ? loc.library.lossless : format.toUpperCase(),
            }))}
          />

          <Chip
            pressed={hideDuplicates}
            onClick={() => {
              const next = !hideDuplicates;
              setHideDuplicates(next);
              showMessage(next ? loc.library.hideDuplicatesFilterOn : loc.library.hideDuplicatesFilterOff);
            }}
            title={loc.library.hideDuplicatesTooltip}
          >
            <Copy />
            {hideDuplicates ? loc.library.duplicatesHidden : loc.library.duplicates}
          </Chip>

          <SortControls
            className="ml-auto"
            caption={loc.library.sortBy}
            label={loc.library.sortBy}
            field={sortField}
            onFieldChange={setSortField}
            options={librarySortOptions(loc)}
            order={sortOrder}
            onToggleOrder={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
            ascLabel={loc.library.sortAscTooltip}
            descLabel={loc.library.sortDescTooltip}
          />
        </div>

        <div role="group" aria-label={loc.library.collection} className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          {SMART_COLLECTIONS(loc).map(({ id, label, icon: Icon, tone }) => {
            const selected = smartPlaylistFilter === id;
            return (
              <Chip key={id} tone={tone} pressed={selected} onClick={() => setSmartPlaylistFilter(id)}>
                <Icon fill={id === 'favorites' && selected ? 'currentColor' : 'none'} />
                {label}
              </Chip>
            );
          })}
          {smartPlaylists.playlists.map(({ id, name }) => (
            <Chip key={id} tone="cyan" pressed={smartPlaylistFilter === savedSmartFilter(id)} onClick={() => selectSmartPlaylist(id)}>
              <ListFilter />
              {name}
            </Chip>
          ))}
          {smartPlaylists.active && (
            <IconButton size="sm" label={loc.smartPlaylists.edit} onClick={smartPlaylists.openActive}>
              <Edit3 />
            </IconButton>
          )}
          <Button variant="tinted" tone="cyan" size="sm" onClick={smartPlaylists.openNew}>
            <Plus />
            {loc.smartPlaylists.new}
          </Button>
          <Button variant="tinted" tone="purple" size="sm" onClick={requestDescribePlaylist}>
            <Sparkles />
            {loc.describe.open}
          </Button>
          <div className="ml-auto flex items-center gap-2">
            <LibraryColumnPicker loc={loc} table={table} hiddenByFit={hiddenByFit} />
            <Button variant="tinted" tone="purple" size="sm" onClick={() => setIsCueModalOpen(true)} title={loc.library.cueSheetOpenTooltip}>
              <FileCode />
              {loc.library.cueSheetBtn}
            </Button>
          </div>
        </div>
      </>
    )}

    {librarySubView === 'albums' && (
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
        <span className="text-ui font-bold text-fg">
          {sortedAlbums.length !== albums.length
            ? fmt(loc.library.resultsAlbums, String(sortedAlbums.length), String(albums.length))
            : fmt(loc.library.totalAlbums, String(albums.length))}
        </span>
        <SegmentedControl
          size="sm"
          label={loc.library.coverFilterLabel}
          value={albumCoverFilter}
          onChange={setAlbumCoverFilter}
          items={[
            { value: 'all', label: fmt(loc.library.albumFilterAll, String(albums.length)) },
            { value: 'with-cover', label: fmt(loc.library.albumFilterWithCover, String(albumsWithCoverCount)) },
            {
              value: 'missing-cover',
              tone: albumsWithoutCoverCount > 0 ? 'amber' : undefined,
              title: loc.library.albumFilterMissingCoverHint,
              icon: albumsWithoutCoverCount > 0 ? <AlertTriangle size={13} className="text-accent-amber" aria-hidden="true" /> : undefined,
              label: (
                <>
                  {loc.library.albumFilterMissingCover}
                  <Badge tone={albumsWithoutCoverCount > 0 ? 'amber' : 'neutral'} size="xs">
                    {albumsWithoutCoverCount}
                  </Badge>
                </>
              ),
            },
          ]}
        />
        <SortControls
          className="ml-auto"
          caption={loc.library.sortBy}
          label={loc.library.albumsSortLabel}
          field={albumSortField}
          onFieldChange={setAlbumSortField}
          options={[
            { value: 'title', label: loc.library.albumSortTitle },
            { value: 'artist', label: loc.library.albumSortArtist },
            { value: 'year', label: loc.library.albumSortYear },
            { value: 'tracks', label: loc.library.sortTrackCount },
            { value: 'duration', label: loc.library.sortTotalDuration },
          ]}
          order={albumSortOrder}
          onToggleOrder={() => setAlbumSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
          ascLabel={loc.library.sortAscTooltip}
          descLabel={loc.library.sortDescTooltip}
        />
      </div>
    )}

    {librarySubView === 'artists' && (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <span className="text-ui font-bold text-fg">
          {filteredArtists.length !== totalArtistCount
            ? fmt(loc.library.resultsArtists, String(filteredArtists.length))
            : fmt(loc.library.totalArtists, String(filteredArtists.length))}
        </span>
        <SortControls
          className="ml-auto"
          caption={loc.library.sortBy}
          label={loc.library.sortBy}
          field={artistSortField}
          onFieldChange={setArtistSortField}
          options={[
            { value: 'name', label: loc.library.sortArtist },
            { value: 'tracks', label: loc.library.sortTrackCount },
            { value: 'albums', label: loc.library.albums },
            { value: 'plays', label: loc.library.sortPlays },
          ]}
          order={artistSortOrder}
          onToggleOrder={() => setArtistSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
          ascLabel={loc.library.sortAscTooltip}
          descLabel={loc.library.sortDescTooltip}
        />
      </div>
    )}
  </Card>
);
