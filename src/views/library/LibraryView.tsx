import React, { Suspense, useState } from 'react';
import { FacetsFilterPane } from '../../components/library/FacetsFilterPane';
import { LibraryContentSkeleton } from '../../components/layout/skeletons/LibraryViewSkeleton';
import { Card, ViewPage } from '../../components/ui';
import type { ActionsOf } from '../../contexts/createDomainContext';
import type { LibraryDomain } from '../../contexts/domains/useLibraryDomain';
import type { PlaybackDomain } from '../../contexts/domains/usePlaybackDomain';
import { useArtistsIndex } from '../../hooks/useArtistsIndex';
import { useLibraryTableConfig } from '../../hooks/useLibraryTableConfig';
import type { useModalManager } from '../../hooks/useModalManager';
import type { Translations } from '../../i18n';
import type { FacetSelection, TrackRecord } from '../../types/library';
import { LibraryActiveFilters } from './sections/LibraryActiveFilters';
import { LibraryCollections } from './sections/LibraryCollections';
import { libraryFilterChips } from './sections/libraryFilterChips';
import { LibraryHeader } from './sections/LibraryHeader';
import { LibraryLoadError } from './sections/LibraryLoadError';
import { LibraryMusicBrainzMatchPanel } from './sections/LibraryMusicBrainzMatchPanel';
import { LibraryRefreshPanel } from './sections/LibraryRefreshPanel';
import { LibraryScanPanel } from './sections/LibraryScanPanel';
import { LibraryToolbar, type ArtistSortField } from './sections/LibraryToolbar';
import { ReleaseCoversSummary } from './sections/ReleaseCoversSummary';
import type { LibraryColumnId } from './sections/libraryColumnsModel';
import { whenRead } from './sections/whenRead';

const LibraryTracksView = React.lazy(() => import('./sections/LibraryTracksView').then((m) => ({ default: m.LibraryTracksView })));
const LibraryAlbumGrid = React.lazy(() => import('./sections/LibraryAlbumGrid').then((m) => ({ default: m.LibraryAlbumGrid })));
const LibraryAlbumDetail = React.lazy(() => import('./sections/LibraryAlbumDetail').then((m) => ({ default: m.LibraryAlbumDetail })));
const LibraryArtistsView = React.lazy(() => import('./sections/LibraryArtistsView').then((m) => ({ default: m.LibraryArtistsView })));
const PlaylistSelectModal = React.lazy(() => import('../../components/modals/PlaylistSelectModal').then((m) => ({ default: m.PlaylistSelectModal })));
const SmartPlaylistEditor = React.lazy(() => import('./sections/SmartPlaylistEditor').then((m) => ({ default: m.SmartPlaylistEditor })));

/** Longest list sent to the queue at once, the same limit as the backend's shuffle. */
const MAX_QUEUED_FROM_LIST = 2000;

type LibraryValues = Omit<LibraryDomain, 'searchManager' | 'downloadsManager'>;
type ModalActions = ActionsOf<ReturnType<typeof useModalManager>>;
type PlayingValues = Pick<PlaybackDomain, 'activeTrackId' | 'currentPlayingTrack'>;

/** The library and the dialogs it opens, under the names of their app contexts, and a few values of the others. */
export interface LibraryViewProps extends LibraryValues, ModalActions, PlayingValues {
  loc: Translations;
  handleAddTrackToQueue: PlaybackDomain['addTrackToQueue'];
  handleAddTrackNextToQueue: PlaybackDomain['addTrackNextToQueue'];
  handleAddUrisToQueue: PlaybackDomain['addUrisToQueue'];
  handleScanTrackReplayGain: (track: TrackRecord) => void;
  onOpenDownloads: () => void;
  showMessage: (msg: string, isError?: boolean) => void;
}

/** An empty library, an album and an artist bring the one main button of the screen themselves. */
const hasOwnMainButton = (props: LibraryViewProps): boolean =>
  props.librarySummary.total_tracks === 0 ||
  (props.librarySubView === 'albums' && props.selectedAlbumDetail !== null) ||
  (props.librarySubView === 'artists' && props.selectedArtistName !== null);

export const LibraryView: React.FC<LibraryViewProps> = React.memo((props) => {
  const { loc, albums, libraryArtists, librarySubView, selectedAlbumDetail, trackFilters, updateTrackFilters, trackPage, trackPageError } = props;
  const [artistSortField, setArtistSortField] = useState<ArtistSortField>('name');
  const [artistSortOrder, setArtistSortOrder] = useState<'asc' | 'desc'>('asc');
  const table = useLibraryTableConfig();
  const [hiddenByFit, setHiddenByFit] = useState<readonly LibraryColumnId[]>([]);

  const filteredArtists = useArtistsIndex({
    artists: libraryArtists,
    albums,
    search: props.librarySearch,
    unknownArtist: loc.stats.unknownArtist,
    enabled: librarySubView === 'artists',
  });

  const { filters, saveAsSmartPlaylist } = libraryFilterChips(props);
  const facetSelection: FacetSelection = {
    genre: trackFilters.genre,
    decade: trackFilters.decade,
    artist: props.facetSelectedArtist,
    album: props.facetSelectedAlbumId,
    composer: props.facetSelectedComposer,
    format: props.facetSelectedFormat,
  };
  const selectFacet = ({ genre, decade, artist, album, composer, format }: Partial<FacetSelection>) => {
    if (genre !== undefined) updateTrackFilters({ genre });
    if (decade !== undefined) updateTrackFilters({ decade });
    if (artist !== undefined) props.setFacetSelectedArtist(artist);
    if (album !== undefined) props.setFacetSelectedAlbumId(album);
    if (composer !== undefined) props.setFacetSelectedComposer(composer);
    if (format !== undefined) props.setFacetSelectedFormat(format);
  };

  const [forPlaylist, setForPlaylist] = useState<{ trackIds: number[]; title?: string } | null>(null);
  const closePlaylistPicker = () => setForPlaylist(null);
  const queueTracks = (list: TrackRecord[]) => props.handleAddUrisToQueue(list.map((track) => track.path));
  /** Runs an action on the whole filtered list, of which only one page is loaded. */
  const onWholeList = (action: (list: TrackRecord[]) => unknown) => () =>
    void whenRead(props, props.fetchListedTracks(undefined, MAX_QUEUED_FROM_LIST), (list) => list.length > 0 && action(list));
  const hasListedTracks = librarySubView === 'tracks' && trackPageError === null && trackPage !== null && trackPage.tracks.length > 0;
  const listActions = hasListedTracks
    ? {
        play: onWholeList((list) => props.handlePlayLibraryTrack(list[0], list)),
        addToQueue: onWholeList(queueTracks),
        saveAsPlaylist: () =>
          void whenRead(props, props.fetchListedTrackIds(), (trackIds) => trackIds.length > 0 && setForPlaylist({ trackIds })),
      }
    : undefined;
  const contentSkeleton = (
    <LibraryContentSkeleton
      subView={librarySubView}
      albumViewMode={props.albumViewMode}
      albumGridSize={props.albumGridSize}
      hasSelectedAlbumDetail={Boolean(selectedAlbumDetail)}
      label={loc.common.loading}
    />
  );
  const renderTracks = () => {
    if (trackPageError !== null) return <LibraryLoadError loc={loc} message={trackPageError} onRetry={props.loadLibrary} />;
    if (!trackPage) return contentSkeleton;
    return (
      <Suspense fallback={contentSkeleton}>
        <LibraryTracksView
          {...props}
          trackPage={trackPage}
          table={table}
          onHiddenByFitChange={setHiddenByFit}
          onQueueTracks={(list) => void queueTracks(list)}
          onAddTracksToPlaylist={(list) =>
            setForPlaylist({ trackIds: list.map((track) => track.id), title: list.length === 1 ? list[0].title : undefined })
          }
        />
      </Suspense>
    );
  };
  const renderAlbums = () =>
    selectedAlbumDetail ? (
      <LibraryAlbumDetail {...props} selectedAlbumDetail={selectedAlbumDetail} />
    ) : (
      <Card variant="panel" padding="md">
        <LibraryAlbumGrid {...props} />
      </Card>
    );
  const renderArtists = () =>
    libraryArtists ? (
      <LibraryArtistsView
        {...props}
        filteredArtists={filteredArtists}
        artistSortField={artistSortField}
        artistSortOrder={artistSortOrder}
        onQueueTracks={(list) => void queueTracks(list)}
      />
    ) : (
      contentSkeleton
    );

  return (
    <ViewPage>
      <Card variant="panel" padding="md" className="relative flex flex-col gap-3">
        <LibraryHeader {...props} listActions={listActions} isSecondary={hasOwnMainButton(props)} />

        {/* Refresh library progress, then its summary */}
        <LibraryRefreshPanel {...props} />
        {!props.libraryRefresh.running && props.releaseCoverSummary && (
          <ReleaseCoversSummary summary={props.releaseCoverSummary} onDismiss={props.dismissReleaseCoverSummary} loc={loc} />
        )}

        {/* Folder path to scan, opened from the header menu */}
        {props.isScanFolderOpen && <LibraryScanPanel {...props} />}

        <LibraryToolbar
          {...props}
          activeFilterCount={filters.length}
          table={table}
          hiddenByFit={hiddenByFit}
          filteredArtists={filteredArtists}
          totalArtistCount={libraryArtists?.length ?? 0}
          artistSortField={artistSortField}
          setArtistSortField={setArtistSortField}
          artistSortOrder={artistSortOrder}
          setArtistSortOrder={setArtistSortOrder}
          onBackFromArtistDetail={() => props.setSelectedArtistName(null)}
        />

        {librarySubView === 'tracks' && (
          <>
            <LibraryCollections {...props} />
            {props.isFacetsFilterEnabled && (
              <FacetsFilterPane
                loc={loc}
                albums={albums}
                libraryVersion={props.libraryVersion}
                selected={facetSelection}
                onSelect={selectFacet}
              />
            )}
            <LibraryActiveFilters loc={loc} filters={filters} onClearAll={props.clearTrackFilters} onSaveAsSmartPlaylist={saveAsSmartPlaylist} />
            {renderTracks()}
          </>
        )}
      </Card>

      <Suspense key={`${librarySubView}-${selectedAlbumDetail ? 'detail' : 'list'}`} fallback={contentSkeleton}>
        {librarySubView === 'albums' && renderAlbums()}
        {librarySubView === 'artists' && renderArtists()}
      </Suspense>

      {props.smartPlaylists.draft && (
        <Suspense fallback={null}>
          <SmartPlaylistEditor loc={loc} api={props.smartPlaylists} draft={props.smartPlaylists.draft} />
        </Suspense>
      )}

      {forPlaylist && (
        <Suspense fallback={null}>
          <PlaylistSelectModal
            onClose={closePlaylistPicker}
            trackIds={forPlaylist.trackIds}
            title={forPlaylist.title}
            playlists={props.playlists}
            albums={albums}
            onSelectPlaylist={props.handleAddTracksToPlaylist}
            onCreateAndAdd={props.handleCreatePlaylistWithTracks}
            loc={loc}
          />
        </Suspense>
      )}

      {/* MusicBrainz release matching modal */}
      {props.selectedAlbumForMb && <LibraryMusicBrainzMatchPanel {...props} />}
    </ViewPage>
  );
});
