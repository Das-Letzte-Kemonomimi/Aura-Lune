import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { TEMPO_RANGES, type TempoRange } from './libraryFilterModel';
import { LIBRARY_SORT_FIELDS, type LibrarySortField } from './trackModel';
import type { LibraryColumnGroup, LibraryColumnId } from './libraryColumnsModel';

/** Readable name of every track sort; a `Record` so a new field cannot ship without a label. */
export function librarySortLabels(loc: Translations): Record<LibrarySortField, string> {
  const l = loc.library;
  return {
    default: l.sortDefault,
    title: l.sortTitle,
    artist: l.sortArtist,
    album: l.sortAlbum,
    album_artist: l.sortAlbumArtist,
    genre: l.sortGenre,
    composer: l.sortComposer,
    year: l.sortYear,
    track_no: l.sortTrackNo,
    duration: l.sortDuration,
    format: l.sortFormat,
    quality: l.sortQuality,
    bitrate: l.sortBitrate,
    bpm: l.sortBpm,
    key: l.sortKey,
    plays: l.sortPlays,
    play_time: l.sortPlayTime,
    last_played: l.sortLastPlayed,
    rating: l.sortRating,
    added: l.sortAdded,
    date: l.sortDate,
    file_size: l.sortFileSize,
  };
}

/** Options for the toolbar sort dropdown, in `LIBRARY_SORT_FIELDS` order. */
export function librarySortOptions(loc: Translations): { value: LibrarySortField; label: string }[] {
  const labels = librarySortLabels(loc);
  return LIBRARY_SORT_FIELDS.map((value) => ({ value, label: labels[value] }));
}

/** Header and picker name of every table column. */
export function libraryColumnLabels(loc: Translations): Record<LibraryColumnId, string> {
  const l = loc.library;
  return {
    index: '#',
    title: l.sortTitle,
    artist: l.sortArtist,
    album: l.colAlbum,
    albumArtist: l.colAlbumArtist,
    genre: l.colGenre,
    composer: l.colComposer,
    year: l.sortYear,
    trackNo: l.colTrackNo,
    quality: l.quality,
    sampleRate: l.colSampleRate,
    bitDepth: l.colBitDepth,
    bitrate: l.colBitrate,
    channels: l.colChannels,
    bpm: l.colBpm,
    key: l.colKey,
    replayGain: l.colReplayGain,
    duration: loc.queue.duration,
    plays: l.playsCol,
    playTime: l.colPlayTime,
    lastPlayed: l.colLastPlayed,
    rating: l.rating,
    added: l.colAdded,
    modified: l.colModified,
    fileSize: l.colFileSize,
    path: l.colPath,
    actions: l.actions,
  };
}

/** Captions of the column picker sections. */
export function libraryColumnGroupLabels(loc: Translations): Record<LibraryColumnGroup, string> {
  const l = loc.library;
  return {
    basic: l.columnsGroupBasic,
    album: l.columnsGroupAlbum,
    audio: l.columnsGroupAudio,
    stats: l.columnsGroupStats,
    file: l.columnsGroupFile,
  };
}

/** Name of a tempo range in BPM. */
export function tempoLabel(loc: Translations, tempo: TempoRange): string {
  const { min, max } = TEMPO_RANGES[tempo];
  if (min === null) return fmt(loc.library.tempoUnder, String(max));
  if (max === null) return fmt(loc.library.tempoFrom, String(min));
  return fmt(loc.playlists.bpmRange, String(min), String(max));
}
