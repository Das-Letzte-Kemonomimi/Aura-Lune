import type { SavedSmartFilter } from './useSmartPlaylists';

export type AlbumSortField = 'title' | 'artist' | 'year' | 'tracks' | 'duration';
export type AlbumViewMode = 'grid' | 'list';
export type AlbumGridSize = 'compact' | 'medium' | 'large';
export type AlbumCoverFilter = 'all' | 'with-cover' | 'missing-cover';
export type LibraryFormatFilter = 'all' | 'flac' | 'mp3' | 'opus' | 'wav' | 'lossless';
/** A built-in smart collection, or a smart playlist the user saved. */
export type SmartPlaylistFilter =
  | 'all' | 'favorites' | 'history' | 'top_played' | 'hires' | 'forgotten' | 'high_bpm' | 'top_rated' | 'downloaded'
  | SavedSmartFilter;
