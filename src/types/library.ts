export interface TrackRecord {
  id: number;
  path: string;
  title: string;
  artist: string;
  album_artist: string | null;
  album_id: number | null;
  disc_no: number | null;
  track_no: number | null;
  duration_ms: number;
  format: string;
  sample_rate: number;
  channels: number;
  bit_depth: number | null;
  file_size: number;
  modified_time: number;
  is_favorite?: boolean | null;
  play_count?: number | null;
  last_played_at?: number | null;
  total_play_time_ms?: number | null;
  replaygain_track_gain?: number | null;
  replaygain_track_peak?: number | null;
  rating?: number | null;
  bpm?: number | null;
  initial_key?: string | null;
  /** Unix seconds when the track first entered the library. */
  added_at?: number | null;
  /** Primary genre tag; `null` until the scanner has re-read the file. */
  genre?: string | null;
  /** Composer tag, several names joined with `; `; `null` when absent or not yet re-read. */
  composer?: string | null;
  /** Release year tag from the file; `null` when absent or not yet re-read. */
  year?: number | null;
  /** Raw ALBUMARTIST tag; `null` when the file has none (the album artist is then resolved per folder). */
  album_artist_tag?: string | null;
  /** Compilation flag from the tags. */
  is_compilation?: boolean | null;
  /** FLAC STREAMINFO audio MD5 (hex); `null` for other formats. */
  audio_md5?: string | null;
  /** Download/origin marker (`null` = local file, `'ytdlp'` = downloaded via yt-dlp). */
  source?: string | null;
  /** Source URL recorded when the track was downloaded. */
  source_url?: string | null;
  /** Tells the embedded picture apart from those of other songs; empty when there is none. */
  cover_hash?: string | null;
}

export interface AlbumRecord {
  id: number;
  title: string;
  album_artist: string;
  year: number | null;
  cover_path: string | null;
  release_mbid?: string | null;
  /** Only collects the songs without an album tag: each song shows its own cover (`trackCoverUrl`). */
  is_placeholder?: boolean;
  /** Its songs have different embedded pictures: each one shows its own (`trackCoverUrl`). */
  mixed_covers?: boolean;
}

export interface ScanSummaryDto {
  total_files_found: number;
  new_or_updated_tracks: number;
  skipped_unchanged: number;
  /** Songs whose file was renamed or moved. They do not count as new. */
  relinked: number;
  /** Songs removed because their file is gone. */
  removed: number;
  errors: number;
  cancelled?: boolean;
}

export interface LibrarySummary {
  total_tracks: number;
  total_albums: number;
  total_duration_ms: number;
  /** Songs downloaded from YouTube that belong to no real album. */
  youtube_songs_without_album: number;
}

export interface LibraryTrackQuery {
  search?: string | null;
  format_filter?: string | null;
  smart_filter?: string | null;
  smart_playlist_id?: number | null;
  facet_format?: string | null;
  facet_artist?: string | null;
  facet_composer?: string | null;
  facet_album_id?: number | null;
  /** One genre of a track's `; ` separated list. */
  facet_genre?: string | null;
  /** First year of a decade, e.g. 1990. */
  decade?: number | null;
  /** Lowest rating to include (1–5). */
  min_rating?: number | null;
  min_bpm?: number | null;
  /** Exclusive. */
  max_bpm?: number | null;
  /** Musical key in any notation the app knows. */
  key?: string | null;
  group_by?: TrackGroupBy | null;
  /** Only the tracks of this group (see `LibraryTrackGroup.key`). */
  group_key?: string | null;
  hide_duplicates?: boolean;
  sort_field: string;
  sort_order: string;
  page: number;
  page_size: number;
  include_letter_offsets?: boolean;
  skip_groups?: boolean;
  skip_summary?: boolean;
}

export type TrackGroupBy = 'album' | 'artist' | 'year';

/** A run of tracks on one page that share an album, artist or year, with totals over every page. */
export interface LibraryTrackGroup {
  /** Album id, artist name or year as text; empty = none. */
  key: string;
  track_count: number;
  duration_ms: number;
  /** Consecutive rows of the group on this page. */
  page_rows: number;
}

export interface LibraryTrackPage {
  tracks: TrackRecord[];
  total: number;
  page: number;
  page_size: number;
  library_total: number;
  library_duration_ms: number;
  letter_offsets: Array<[string, number]>;
  /** Length and size of every matching track, not only this page. */
  total_duration_ms?: number;
  total_size_bytes?: number;
  /** Groups in page order; empty without `group_by`. */
  groups?: LibraryTrackGroup[];
}

/** A library track found by its path, with its album's title (`find_library_tracks`). */
export interface FoundTrack {
  track: TrackRecord;
  album: string | null;
}

export interface AlbumWithStatsRecord extends AlbumRecord {
  track_count: number;
  duration_ms: number;
  min_year: number | null;
  format: string;
  hi_res: boolean;
  play_count: number;
  heard_count: number;
}

export interface SampleTrackDto {
  path: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number;
  genre: string | null;
}

export interface ReleaseCandidateDto {
  mbid: string;
  title: string;
  artist: string;
  date: string | null;
  country: string | null;
  track_count: number | null;
  score: number;
}

export interface CoverCandidate {
  source: string;
  title: string;
  artist: string;
  thumbnail_url: string;
  full_url: string;
  width?: number;
  height?: number;
  match_score: number;
  release_mbid?: string | null;
  release_year?: number | null;
  track_count?: number | null;
}

export interface AlbumCoverUpdatedPayload {
  album_id: number;
  cover_path: string;
  release_mbid?: string | null;
}

export interface CoverSyncProgress {
  running: boolean;
  processed: number;
  total: number;
}

export interface CoverSyncDispatchResult {
  started: boolean;
  already_running: boolean;
  progress: CoverSyncProgress;
}

/** Steps of a library refresh, in order, and `release-covers` for the update of covers (`auralune://library-refresh-progress`). */
export type LibraryRefreshPhase =
  | 'preparing'
  | 'walking'
  | 'checking-files'
  | 'reading-tags'
  | 'relinking'
  | 'merging-duplicates'
  | 'grouping-albums'
  | 'release-covers'
  | 'finishing';

export interface LibraryRefreshProgress {
  running: boolean;
  /** A {@link LibraryRefreshPhase}; empty before the first refresh. */
  phase: LibraryRefreshPhase | '';
  processed: number;
  total: number;
}

/** What `update_download_covers` did, in songs. */
export interface ReleaseCoverSummary {
  /** Songs with an answer from the stores. */
  checked: number;
  updated: number;
  unchanged: number;
  not_found: number;
  failed: number;
  /** Left out because the stores did not answer. */
  unanswered: number;
  cancelled: boolean;
}

/** What `refresh_library` or `check_library_folders` changed. */
export interface LibraryRefreshSummary {
  tracks_checked: number;
  tags_reread: number;
  missing_removed: number;
  relinked: number;
  duplicates_merged: number;
  possible_duplicates: number;
  unavailable_kept: number;
  albums_regrouped: number;
  artists_merged: number;
  errors: number;
  backup_path: string | null;
  cancelled?: boolean;
  /** Set by the UI: the summary of a quick "check for changes". */
  quick?: boolean;
}

/** A music folder of the library (`list_library_folders`). */
export interface LibraryFolder {
  path: string;
  track_count: number;
  /** `false` when the folder is gone or empty (an unmounted drive). */
  available: boolean;
}

/** One artist credited on a track. */
export interface TrackArtist {
  id: number;
  name: string;
  role: 'primary' | 'featured' | 'voice';
}

/** An artist merged by hand and the one it is listed under now. */
export interface MergedArtist {
  name: string;
  shown_as: string;
}

/** Totals of one artist. Plays, time and albums count only the artist's own tracks. */
export interface ArtistSummary {
  /** Empty for the tracks that name no artist. */
  name: string;
  /** Tracks where the artist is a primary credit. */
  track_count: number;
  /** Tracks where the artist is featured or a voice actor. */
  guest_count: number;
  album_count: number;
  play_count: number;
  duration_ms: number;
  cover_album_id: number | null;
}

/** The tracks of one artist, each list by disc and track number. */
export interface ArtistTracks {
  own: TrackRecord[];
  guest: TrackRecord[];
}

/** The picked value of each column of the filter pane. */
export interface FacetSelection {
  genre: string | null;
  artist: string | null;
  album: number | null;
  composer: string | null;
  format: string | null;
  /** First year of the decade. */
  decade: number | null;
}

/** One filter column, counted over the tracks that the picks in the other columns leave. */
export interface FacetColumn<T extends string | number = string | number> {
  /** Whether any track of the library has a value here, whatever is picked. */
  in_library: boolean;
  /** Tracks left by the other columns, with or without a value here. */
  total: number;
  /** Values with their track counts, in no particular order. */
  values: Array<[T, number]>;
}

export interface LibraryFacets {
  genre: FacetColumn<string>;
  artist: FacetColumn<string>;
  album: FacetColumn<number>;
  composer: FacetColumn<string>;
  format: FacetColumn<string>;
  decade: FacetColumn<number>;
}

/** What the library is made of. */
export interface LibraryComposition {
  total_tracks: number;
  /** Tracks per file format, largest first. */
  formats: Array<{ format: string; count: number }>;
}

/** A track harmonic mixing can rank: its tempo, its key or both are known. */
export interface MixCandidate {
  id: number;
  title: string;
  artist: string;
  album_id: number | null;
  bpm: number | null;
  initial_key: string | null;
}

/** The tags of one file (`get_track_metadata`, `update_track_metadata`). */
export interface TrackMetadata {
  title: string;
  artist: string;
  album: string | null;
  album_artist: string | null;
  year: number | null;
  genre: string | null;
  composer: string | null;
  track_no: number | null;
  track_total: number | null;
  disc_no: number | null;
  disc_total: number | null;
  comment: string | null;
}

/** What AcoustID knows about a file; `score` is in percent. */
export interface TrackFingerprintMatch {
  release_mbid: string | null;
  title: string;
  artist: string;
  album: string | null;
  album_artist: string | null;
  year: number | null;
  track_no: number | null;
  track_total: number | null;
  disc_no: number | null;
  score: number;
}

/** What the play statistics dialog shows of a track. */
export type TrackStatsData = Pick<
  TrackRecord,
  | 'id'
  | 'title'
  | 'artist'
  | 'path'
  | 'duration_ms'
  | 'format'
  | 'sample_rate'
  | 'channels'
  | 'bit_depth'
  | 'play_count'
  | 'last_played_at'
  | 'source'
  | 'source_url'
> & { album?: string | null };

/** One file in the preview of a batch rename; `error` says why an invalid one cannot be renamed. */
export interface RenamePreviewItem {
  track_id: number;
  old_path: string;
  new_path: string;
  will_overwrite: boolean;
  is_valid: boolean;
  error: string | null;
}

/** One file of a song that is in the library more than once. */
export type DuplicateFile = Pick<
  TrackRecord,
  'id' | 'path' | 'duration_ms' | 'format' | 'sample_rate' | 'bit_depth' | 'file_size'
> & { album: string | null };

/** How sure it is that the files of a {@link DuplicateGroup} are the same song. */
export type DuplicateKind = 'identical' | 'versions' | 'uncertain';

/** A song with all its files, the best one first (`find_duplicate_tracks`). */
export interface DuplicateGroup {
  kind: DuplicateKind;
  title: string;
  artist: string;
  files: DuplicateFile[];
}

/** One song for `merge_duplicate_tracks`. */
export interface SongMerge {
  keeper_id: number;
  dup_ids: number[];
}

/** What `merge_duplicate_tracks` did. */
export interface DuplicateMergeSummary {
  /** The copies that are now part of another track. */
  merged: number[];
  /** Tracks to keep whose song was left alone: a file is gone, or the library has changed. */
  skipped: number[];
  cancelled: boolean;
}

export interface CueTrack {
  number: number;
  title: string;
  performer: string | null;
  /** The file this track plays from, as the sheet names it. */
  audio_file: string;
  start_offset_ms: number;
  end_offset_ms: number | null;
  duration_ms: number | null;
}

export interface CueSheet {
  file_path: string;
  album_title: string | null;
  album_artist: string | null;
  genre: string | null;
  date: string | null;
  tracks: CueTrack[];
}
