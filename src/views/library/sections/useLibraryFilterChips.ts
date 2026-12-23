import { useMemo } from 'react';
import { fmt } from '../../../utils/fmt';
import type { LibraryViewProps } from '../LibraryView';
import type { ActiveFilter } from './LibraryActiveFilters';
import { decadeLabel, smartDraftFromFilters } from './libraryFilterModel';
import { tempoLabel } from './libraryLabels';

export type LibraryFilterChipProps = Pick<
  LibraryViewProps,
  | 'loc'
  | 'albumById'
  | 'libraryFormatFilter'
  | 'setLibraryFormatFilter'
  | 'facetSelectedFormat'
  | 'setFacetSelectedFormat'
  | 'facetSelectedArtist'
  | 'setFacetSelectedArtist'
  | 'facetSelectedComposer'
  | 'setFacetSelectedComposer'
  | 'facetSelectedAlbumId'
  | 'setFacetSelectedAlbumId'
  | 'trackFilters'
  | 'updateTrackFilters'
  | 'hideDuplicates'
  | 'setHideDuplicates'
  | 'librarySearch'
  | 'smartPlaylistFilter'
  | 'smartPlaylists'
  | 'showMessage'
>;

/** Every filter that is on, wherever it was set, and the way to keep them as a smart playlist. */
export function useLibraryFilterChips(props: LibraryFilterChipProps): { filters: ActiveFilter[]; saveAsSmartPlaylist?: () => void } {
  const {
    loc,
    albumById,
    libraryFormatFilter,
    setLibraryFormatFilter,
    facetSelectedFormat,
    setFacetSelectedFormat,
    facetSelectedArtist,
    setFacetSelectedArtist,
    facetSelectedComposer,
    setFacetSelectedComposer,
    facetSelectedAlbumId,
    setFacetSelectedAlbumId,
    trackFilters,
    updateTrackFilters,
    hideDuplicates,
    setHideDuplicates,
    librarySearch,
    smartPlaylistFilter,
    smartPlaylists,
    showMessage,
  } = props;

  const filters = useMemo(() => {
    const { genre, decade, minRating, tempo, key } = trackFilters;
    const list: ActiveFilter[] = [];
    const add = (id: string, label: string | null | undefined, clear: () => void) => {
      if (label) list.push({ id, label, clear });
    };
    add('format', libraryFormatFilter === 'all' ? null : libraryFormatFilter === 'lossless' ? loc.library.lossless : libraryFormatFilter.toUpperCase(), () => setLibraryFormatFilter('all'));
    add('genre', genre, () => updateTrackFilters({ genre: null }));
    add('artist', facetSelectedArtist, () => setFacetSelectedArtist(null));
    add('album', facetSelectedAlbumId === null ? null : (albumById?.get(facetSelectedAlbumId)?.title ?? `#${facetSelectedAlbumId}`), () => setFacetSelectedAlbumId(null));
    add('composer', facetSelectedComposer, () => setFacetSelectedComposer(null));
    add('facet-format', facetSelectedFormat, () => setFacetSelectedFormat(null));
    add('decade', decade === null ? null : decadeLabel(decade), () => updateTrackFilters({ decade: null }));
    add('rating', minRating === null ? null : fmt(minRating === 5 ? loc.library.ratingStars : loc.library.ratingAtLeast, String(minRating)), () => updateTrackFilters({ minRating: null }));
    add('tempo', tempo && tempoLabel(loc, tempo), () => updateTrackFilters({ tempo: null }));
    add('key', key && `${loc.library.colKey} ${key}`, () => updateTrackFilters({ key: null }));
    add('duplicates', hideDuplicates ? loc.library.duplicatesHidden : null, () => setHideDuplicates(false));
    return list;
  }, [
    albumById,
    facetSelectedAlbumId,
    facetSelectedArtist,
    facetSelectedComposer,
    facetSelectedFormat,
    hideDuplicates,
    libraryFormatFilter,
    loc,
    setFacetSelectedAlbumId,
    setFacetSelectedArtist,
    setFacetSelectedComposer,
    setFacetSelectedFormat,
    setHideDuplicates,
    setLibraryFormatFilter,
    trackFilters,
    updateTrackFilters,
  ]);

  const draft = useMemo(
    () => smartDraftFromFilters(trackFilters, [libraryFormatFilter, facetSelectedFormat], smartPlaylistFilter),
    [facetSelectedFormat, libraryFormatFilter, smartPlaylistFilter, trackFilters],
  );
  // Filters a smart playlist has no exact rule for: say so rather than save something wider in silence.
  const hasPartialCollection =
    smartPlaylistFilter === 'history' ||
    smartPlaylistFilter === 'forgotten' ||
    smartPlaylistFilter === 'downloaded' ||
    smartPlaylistFilter === 'hires' ||
    smartPlaylistFilter.startsWith('saved:');
  const isPartial =
    librarySearch.trim() !== '' ||
    facetSelectedArtist !== null ||
    facetSelectedAlbumId !== null ||
    facetSelectedComposer !== null ||
    trackFilters.decade !== null ||
    libraryFormatFilter === 'lossless' ||
    hideDuplicates ||
    hasPartialCollection;
  if (!draft) return { filters };
  return {
    filters,
    saveAsSmartPlaylist: () => {
      smartPlaylists.setDraft(draft);
      if (isPartial) showMessage(loc.library.smartDraftPartial);
    },
  };
}
