import type { Translations } from '../../../i18n';
import { LIBRARY_SORT_FIELDS, type LibrarySortField } from './trackModel';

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
