import { Button } from '../../../components/ui';
import { Check, Play } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord, LibraryTrackGroup, TrackGroupBy, TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import { TrackCover } from './trackRowParts';

export interface TrackGroupRowProps {
  loc: Translations;
  groupBy: TrackGroupBy;
  group: LibraryTrackGroup;
  /** First track of the group on this page. */
  first: TrackRecord;
  album: AlbumRecord | undefined;
  /** Total columns in the parent table (gutter + visible columns) for `aria-colspan`. */
  colSpan?: number;
  /** Exact height (px): the table renders only its visible rows. */
  height: number;
  onPlay: () => void;
  onSelect: () => void;
}

/** Heading of an album, artist or year in a grouped track table, with the group's own totals. */
export function TrackGroupRow({ loc, groupBy, group, first, album, colSpan, height, onPlay, onSelect }: TrackGroupRowProps) {
  const name =
    groupBy === 'album' ? (album?.title ?? loc.library.unknownAlbum)
    : groupBy === 'artist' ? group.key || loc.player.unknownArtist
    : group.key || loc.library.unknownYear;
  const meta = [
    groupBy === 'album' ? album?.album_artist || first.artist : null,
    groupBy === 'album' ? album?.year || first.year : null,
    fmt(loc.library.artistTracksCount, String(group.track_count)),
    formatAlbumDuration(group.duration_ms),
  ].filter(Boolean);
  return (
    <div role="row" style={{ height }} className="px-1.5 pt-4 pb-1.5">
      <div role="cell" aria-colspan={colSpan} className="flex h-full items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {groupBy === 'album' && <TrackCover src={album?.cover_path} size="lg" />}
          <div className="min-w-0">
            <h3 className="truncate text-md font-semibold text-fg" title={name}>{name}</h3>
            <p className="truncate text-xs text-fg-muted">{meta.join(', ')}</p>
          </div>
        </div>
        <div className="flex shrink-0 gap-1.5">
          <Button variant="ghost" size="sm" onClick={onSelect} aria-label={fmt(loc.library.selectRow, name)}>
            <Check /> {loc.library.select}
          </Button>
          <Button variant="secondary" size="sm" onClick={onPlay} aria-label={`${loc.player.play}: ${name}`}>
            <Play fill="currentColor" /> {loc.player.play}
          </Button>
        </div>
      </div>
    </div>
  );
}
