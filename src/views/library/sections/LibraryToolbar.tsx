import React from 'react';
import { invoke } from '../../../api/ipc';
import { Badge, Button, IconButton, SegmentedControl, TextField } from '../../../components/ui';
import { Disc, Layers, LayoutGrid, List, Mic2, Music, Search, X } from '../../../components/ui/icons';
import type { LibraryTableConfigApi } from '../../../hooks/useLibraryTableConfig';
import type { TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import type { ArtistLibraryItem } from '../../../hooks/useArtistsIndex';
import type { LibraryViewProps } from '../LibraryView';
import { LibraryColumnPicker } from './LibraryColumnPicker';
import type { LibraryColumnId } from './libraryColumnsModel';
import { FilterChoices, FilterMenu, TrackFilterFields, type TrackFilterFieldsProps } from './LibraryFilterMenu';
import { librarySortOptions } from './libraryLabels';
import { SortMenu } from './SortMenu';

export type ArtistSortField = 'name' | 'tracks' | 'albums' | 'plays';
type SortOrder = 'asc' | 'desc';

export type LibraryToolbarProps = TrackFilterFieldsProps &
  Pick<
    LibraryViewProps,
    | 'setLibrarySubView'
    | 'librarySubView'
    | 'handleBackFromAlbumDetail'
    | 'librarySearchInputRef'
    | 'librarySearch'
    | 'setLibrarySearch'
    | 'sortedTracks'
    | 'handlePlayLibraryTrack'
    | 'sortedAlbums'
    | 'tracks'
    | 'isFacetsFilterEnabled'
    | 'setIsFacetsFilterEnabled'
    | 'groupBy'
    | 'setGroupBy'
    | 'sortField'
    | 'setSortField'
    | 'setSortOrder'
    | 'sortOrder'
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
    activeFilterCount: number;
    filteredArtists: ArtistLibraryItem[];
    totalArtistCount: number;
    artistSortField: ArtistSortField;
    setArtistSortField: (v: ArtistSortField) => void;
    artistSortOrder: SortOrder;
    setArtistSortOrder: (v: SortOrder) => void;
    onBackFromArtistDetail: () => void;
    table: LibraryTableConfigApi;
    hiddenByFit: readonly LibraryColumnId[];
  };

/** One row: what to look at, live search, and the filters, sorting and layout of that view. */
export const LibraryToolbar: React.FC<LibraryToolbarProps> = (props) => {
  const { loc, librarySubView, librarySearch, setLibrarySearch, sortedTracks, sortedAlbums, tracks, handlePlayLibraryTrack } = props;
  const direction = { ascLabel: loc.library.sortAscTooltip, descLabel: loc.library.sortDescTooltip };

  const playFirstResult = () => {
    if (librarySubView === 'tracks' && sortedTracks.length > 0) {
      void handlePlayLibraryTrack(sortedTracks[0]);
      return;
    }
    if (librarySubView !== 'albums' || sortedAlbums.length === 0) return;
    const album = sortedAlbums[0];
    const inMemory = tracks.filter((track) => track.album_id === album.id);
    if (inMemory.length > 0) {
      void handlePlayLibraryTrack(inMemory[0], inMemory);
      return;
    }
    void invoke<TrackRecord[] | undefined>('get_album_tracks', { albumId: album.id }).then((list) => {
      if (list && list.length > 0) void handlePlayLibraryTrack(list[0], list);
    });
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SegmentedControl
        label={loc.library.subViewLabel}
        value={librarySubView}
        onChange={(view) => {
          props.setLibrarySubView(view);
          if (view === 'albums') props.handleBackFromAlbumDetail();
          if (view === 'artists') props.onBackFromArtistDetail();
        }}
        items={[
          { value: 'tracks', icon: <Music size={14} />, label: loc.library.tracks },
          { value: 'albums', icon: <Disc size={14} />, label: loc.library.albums },
          { value: 'artists', icon: <Mic2 size={14} />, label: loc.library.artists },
        ]}
      />

      {/* Enter plays the first result, Escape clears */}
      <div className="grow basis-50 max-lg:basis-32">
        <TextField
          ref={props.librarySearchInputRef}
          icon={<Search size={14} />}
          aria-label={loc.library.searchPlaceholder}
          placeholder={loc.library.searchPlaceholder}
          value={librarySearch}
          onChange={(e) => setLibrarySearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') playFirstResult();
            else if (e.key === 'Escape') setLibrarySearch('');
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

      {librarySubView === 'tracks' && (
        <>
          <FilterMenu loc={loc} activeCount={props.activeFilterCount}>
            <TrackFilterFields {...props} />
          </FilterMenu>
          <Button
            variant={props.isFacetsFilterEnabled ? 'tinted' : 'secondary'}
            aria-pressed={props.isFacetsFilterEnabled}
            onClick={() => props.setIsFacetsFilterEnabled((prev) => !prev)}
            aria-label={loc.library.facetsToggle}
            title={`${loc.library.facetsToggle}\n${loc.library.facetsHint}`}
          >
            <Layers /> <span className="max-lg:hidden">{loc.library.facetsToggle}</span>
          </Button>
          <SortMenu
            label={loc.library.sortBy}
            field={props.sortField}
            options={librarySortOptions(loc)}
            order={props.sortOrder}
            onSort={(field, order) => {
              props.setSortField(field);
              props.setSortOrder(order);
            }}
            {...direction}
          >
            <div className="text-xs font-semibold text-fg-muted">{loc.library.groupBy}</div>
            <SegmentedControl
              size="sm"
              fullWidth
              label={loc.library.groupBy}
              value={props.groupBy}
              onChange={props.setGroupBy}
              items={[
                { value: 'none', label: loc.library.groupNone },
                { value: 'album', label: loc.library.sortAlbum },
                { value: 'artist', label: loc.library.sortArtist },
                { value: 'year', label: loc.library.sortYear },
              ]}
            />
          </SortMenu>
          <LibraryColumnPicker loc={loc} table={props.table} hiddenByFit={props.hiddenByFit} />
        </>
      )}

      {librarySubView === 'albums' && <AlbumControls {...props} direction={direction} />}

      {librarySubView === 'artists' && (
        <>
          {props.filteredArtists.length !== props.totalArtistCount && (
            <span className="text-xs text-fg-muted">{fmt(loc.library.resultsArtists, String(props.filteredArtists.length))}</span>
          )}
          <SortMenu
            label={loc.library.sortBy}
            field={props.artistSortField}
            options={[
              { value: 'name', label: loc.library.sortArtist },
              { value: 'tracks', label: loc.library.sortTrackCount },
              { value: 'albums', label: loc.library.albums },
              { value: 'plays', label: loc.library.sortPlays },
            ]}
            order={props.artistSortOrder}
            onSort={(field, order) => {
              props.setArtistSortField(field);
              props.setArtistSortOrder(order);
            }}
            {...direction}
          />
        </>
      )}
    </div>
  );
};

/** Cover filter, sorting, layout and tile size of the album view. */
function AlbumControls({ direction, ...props }: LibraryToolbarProps & { direction: { ascLabel: string; descLabel: string } }) {
  const { loc, albums, sortedAlbums, albumCoverFilter, albumsWithoutCoverCount } = props;
  return (
    <>
      {sortedAlbums.length !== albums.length && (
        <span className="text-xs text-fg-muted">{fmt(loc.library.resultsAlbums, String(sortedAlbums.length), String(albums.length))}</span>
      )}
      <FilterMenu loc={loc} activeCount={albumCoverFilter === 'all' ? 0 : 1}>
        <FilterChoices
          label={loc.library.coverFilterLabel}
          options={[
            { value: 'with-cover', label: fmt(loc.library.albumFilterWithCover, String(props.albumsWithCoverCount)) },
            {
              value: 'missing-cover',
              label: (
                <>
                  {loc.library.albumFilterMissingCover}
                  <Badge tone={albumsWithoutCoverCount > 0 ? 'amber' : 'neutral'} size="xs">{albumsWithoutCoverCount}</Badge>
                </>
              ),
            },
          ]}
          value={albumCoverFilter === 'all' ? null : albumCoverFilter}
          onChange={(filter) => props.setAlbumCoverFilter(filter ?? 'all')}
        />
      </FilterMenu>
      <SortMenu
        label={loc.library.albumsSortLabel}
        field={props.albumSortField}
        options={[
          { value: 'title', label: loc.library.albumSortTitle },
          { value: 'artist', label: loc.library.albumSortArtist },
          { value: 'year', label: loc.library.albumSortYear },
          { value: 'tracks', label: loc.library.sortTrackCount },
          { value: 'duration', label: loc.library.sortTotalDuration },
        ]}
        order={props.albumSortOrder}
        onSort={(field, order) => {
          props.setAlbumSortField(field);
          props.setAlbumSortOrder(order);
        }}
        {...direction}
      />
      {props.albumViewMode === 'grid' && (
        <SegmentedControl
          size="sm"
          label={loc.library.albumGridSize}
          value={props.albumGridSize}
          onChange={props.setAlbumGridSize}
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
        value={props.albumViewMode}
        onChange={props.setAlbumViewMode}
        items={[
          { value: 'grid', icon: <LayoutGrid size={14} />, label: '', ariaLabel: loc.library.viewGridView, title: loc.library.viewGridView },
          { value: 'list', icon: <List size={14} />, label: '', ariaLabel: loc.library.viewListView, title: loc.library.viewListView },
        ]}
      />
    </>
  );
}
