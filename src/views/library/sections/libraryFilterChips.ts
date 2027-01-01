import { fmt } from '../../../utils/fmt';
import type { LibraryViewProps } from '../LibraryView';
import type { ActiveFilter } from './LibraryActiveFilters';
import { decadeLabel, smartDraftFromFilters } from './libraryFilterModel';
import { tempoLabel } from './libraryLabels';

type LibraryFilterChipProps = Pick<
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

const UNSUPPORTED_COLLECTIONS: ReadonlySet<string> = new Set(['history', 'forgotten', 'downloaded', 'hires']);

function activeFilters(props: LibraryFilterChipProps): ActiveFilter[] {
  const { loc, libraryFormatFilter: format, facetSelectedAlbumId: albumId, trackFilters, updateTrackFilters } = props;
  const { genre, decade, minRating, tempo, key } = trackFilters;
  const formatLabel = format === 'lossless' ? loc.library.lossless : format.toUpperCase();
  const ratingLabel = minRating === 5 ? loc.library.ratingStars : loc.library.ratingAtLeast;
  const filters: { id: string; label: string | null; clear: () => void }[] = [
    { id: 'format', label: format === 'all' ? null : formatLabel, clear: () => props.setLibraryFormatFilter('all') },
    { id: 'genre', label: genre, clear: () => updateTrackFilters({ genre: null }) },
    { id: 'artist', label: props.facetSelectedArtist, clear: () => props.setFacetSelectedArtist(null) },
    {
      id: 'album',
      label: albumId === null ? null : (props.albumById.get(albumId)?.title ?? `#${albumId}`),
      clear: () => props.setFacetSelectedAlbumId(null),
    },
    { id: 'composer', label: props.facetSelectedComposer, clear: () => props.setFacetSelectedComposer(null) },
    { id: 'facet-format', label: props.facetSelectedFormat, clear: () => props.setFacetSelectedFormat(null) },
    { id: 'decade', label: decade === null ? null : decadeLabel(decade), clear: () => updateTrackFilters({ decade: null }) },
    {
      id: 'rating',
      label: minRating === null ? null : fmt(ratingLabel, String(minRating)),
      clear: () => updateTrackFilters({ minRating: null }),
    },
    { id: 'tempo', label: tempo && tempoLabel(loc, tempo), clear: () => updateTrackFilters({ tempo: null }) },
    { id: 'key', label: key && `${loc.library.colKey} ${key}`, clear: () => updateTrackFilters({ key: null }) },
    {
      id: 'duplicates',
      label: props.hideDuplicates ? loc.library.duplicatesHidden : null,
      clear: () => props.setHideDuplicates(false),
    },
  ];
  return filters.flatMap(({ label, ...filter }) => (label ? [{ ...filter, label }] : []));
}

/** Every filter that is on, wherever it was set, and the way to keep them as a smart playlist. */
export function libraryFilterChips(props: LibraryFilterChipProps): { filters: ActiveFilter[]; saveAsSmartPlaylist?: () => void } {
  const { loc, libraryFormatFilter, facetSelectedFormat, trackFilters, smartPlaylistFilter, smartPlaylists, showMessage } = props;
  const filters = activeFilters(props);
  const draft = smartDraftFromFilters(trackFilters, [libraryFormatFilter, facetSelectedFormat], smartPlaylistFilter);
  if (!draft) return { filters };

  // Filters a smart playlist has no exact rule for: say so rather than save something wider in silence.
  const isPartial =
    props.librarySearch.trim() !== '' ||
    props.facetSelectedArtist !== null ||
    props.facetSelectedAlbumId !== null ||
    props.facetSelectedComposer !== null ||
    trackFilters.decade !== null ||
    libraryFormatFilter === 'lossless' ||
    props.hideDuplicates ||
    UNSUPPORTED_COLLECTIONS.has(smartPlaylistFilter) ||
    smartPlaylistFilter.startsWith('saved:');
  return {
    filters,
    saveAsSmartPlaylist: () => {
      smartPlaylists.setDraft(draft);
      if (isPartial) showMessage(loc.library.smartDraftPartial);
    },
  };
}
