import { useMemo, useState } from 'react';
import type React from 'react';
import { Flame } from '../../../components/ui/icons';
import { Button } from '../../../components/ui';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { trackCoverUrl } from '../../../utils/trackCover';
import { fmt } from '../../../utils/fmt';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { type ListenTimeUnits, type RelativeTimeLabels, formatListenTime, formatRelativeTime, formatTime } from '../../../utils/timeFormat';
import { parseCamelotKey } from '../../../utils/harmonicMixing';
import {
  AddToQueueAction,
  FavoriteAction,
  ROW_ACTION_DIM,
  StarRating,
  TrackQualityCell,
  TrackRowMenu,
  TrackTitleCell,
  type TrackMenuEntry,
} from './trackRowParts';
import { formatAddedDate, formatReplayGain, formatTrackNumber, isHiRes, formatQualityDetail, formatSampleRate, trackBitrateKbps } from './trackModel';
import type { LibraryColumnDef, LibraryColumnId } from './libraryColumnsModel';

/** A song and its place: in the whole sorted library, or in the playlist (0-based). */
export interface TableTrack {
  track: TrackRecord;
  index: number;
  album: AlbumRecord | undefined;
}

/** Row handlers, built once by the table so memoised rows do not re-render. */
export interface TrackRowActions {
  play: (row: TableTrack) => void;
  toggleSelected: (row: TableTrack, range: boolean) => void;
  toggleFavorite: (trackId: number, e: React.MouseEvent) => void;
  addToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  openStats: (track: TrackRecord) => void;
  rate: (trackId: number, stars: number) => void;
  openFolder: (path: string, e: React.MouseEvent) => void;
  menuEntries: (row: TableTrack) => TrackMenuEntry[];
  /** The button between "add to queue" and "more", e.g. "remove from playlist". */
  extraButton?: (row: TableTrack, className: string | undefined) => React.ReactNode;
}

/** What every cell needs that is the same for every row. */
export interface CellEnv {
  loc: Translations;
  relativeLabels: RelativeTimeLabels;
  listenUnits: ListenTimeUnits;
  /** "Now" for relative dates, fixed while the table is mounted. */
  nowSec: number;
}

/** Inputs of the cells with buttons too. */
export interface TrackCellEnv extends CellEnv {
  actions: TrackRowActions;
}

/** Per-row values a cell reads. */
export interface TrackCellRow extends TableTrack {
  isCurrent: boolean;
  compact: boolean;
  showCovers: boolean;
  /** The title subline repeats what the Artist / Album columns would show when they are not on screen. */
  artistShown: boolean;
  albumShown: boolean;
}

export const ALIGN_CLASS: Record<LibraryColumnDef['align'], string> = {
  start: 'justify-start text-left',
  center: 'justify-center text-center',
  end: 'justify-end text-right',
};

const MUTED_MONO = 'truncate font-mono text-xs font-semibold tabular-nums text-fg-secondary';
const SMALL_TEXT = 'truncate text-xs text-fg-secondary';
export const EMPTY_CELL = <span className="text-fg-muted/60">—</span>;

/** Plain text value, or a dash when empty. */
export function textCell(value: string | number | null | undefined, className = 'truncate text-fg-secondary', title?: string): React.ReactNode {
  if (value === null || value === undefined || value === '') return EMPTY_CELL;
  return (
    <span className={className} title={title ?? String(value)}>
      {value}
    </span>
  );
}

const mono = (value: string | number | null | undefined, title?: string) => textCell(value, MUTED_MONO, title);

/** Row number or duration, in the playing colour on the current row. */
export function numberCell(value: string | number, isCurrent: boolean, idleClass: string): React.ReactNode {
  return (
    <span className={cn('font-mono text-xs tabular-nums', isCurrent ? 'font-bold text-accent-pink' : cn('font-semibold', idleClass))}>{value}</span>
  );
}

/** Path of a file that opens its folder. */
export function pathCell(path: string, title: string, onOpen: (e: React.MouseEvent) => void): React.ReactNode {
  return (
    <button
      type="button"
      title={title}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e);
      }}
      className="min-w-0 cursor-pointer truncate font-mono text-xs text-fg-muted underline decoration-line decoration-dotted hover:text-accent-cyan"
    >
      {path}
    </button>
  );
}

/** The shared cell inputs of a table. */
export function useCellEnv(loc: Translations): CellEnv {
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000));
  return useMemo(
    () => ({
      loc,
      nowSec,
      listenUnits: { hours: loc.stats.hoursUnit, mins: loc.stats.minsUnit, secs: loc.stats.secsUnit },
      relativeLabels: {
        never: loc.player.neverPlayed,
        justNow: loc.stats.relativeJustNow,
        minutesAgo: loc.stats.relativeMinutesAgo,
        hoursAgo: loc.stats.relativeHoursAgo,
        daysAgo: loc.stats.relativeDaysAgo,
        oneDayAgo: loc.stats.relativeOneDayAgo,
      },
    }),
    [loc, nowSec],
  );
}

function channelLabel(channels: number, loc: Translations): string {
  const names: Record<number, string | undefined> = { 1: loc.library.channelsMono, 2: loc.library.channelsStereo, 6: '5.1', 8: '7.1' };
  return names[channels] ?? fmt(loc.library.channelsCount, channels);
}

export type CellRenderer<Row, Env> = (row: Row, env: Env) => React.ReactNode;

/** Cells that only show something, so any list of library songs can use them. */
export const READ_ONLY_CELLS = {
  index: ({ index, isCurrent }) => numberCell(index + 1, isCurrent, 'text-fg-muted'),
  title: ({ track, album, isCurrent, compact, showCovers, artistShown, albumShown }, { loc }) => (
    <TrackTitleCell
      title={track.title}
      subline={[artistShown ? null : track.artist, albumShown ? null : (album?.title ?? loc.library.unknownAlbum)]}
      coverSrc={trackCoverUrl(track, album)}
      showCover={showCovers}
      compact={compact}
      isCurrent={isCurrent}
      source={track.source}
    />
  ),
  artist: ({ track }) => textCell(track.artist),
  album: ({ album }) => textCell(album?.title),
  albumArtist: ({ track, album }) => textCell(track.album_artist || album?.album_artist),
  genre: ({ track }) => textCell(track.genre),
  composer: ({ track }) => textCell(track.composer),
  year: ({ track, album }) => mono(track.year ?? album?.year),
  trackNo: ({ track }) => mono(formatTrackNumber(track)),
  quality: ({ track, compact }) => (
    <TrackQualityCell
      track={track}
      format={track.format}
      hiRes={isHiRes(track)}
      detail={formatQualityDetail(track.sample_rate, track.bit_depth)}
      compact={compact}
    />
  ),
  sampleRate: ({ track }) => mono(formatSampleRate(track.sample_rate)),
  bitDepth: ({ track }) => mono(track.bit_depth && `${track.bit_depth}-bit`),
  bitrate: ({ track }, { loc }) => {
    const kbps = trackBitrateKbps(track);
    return kbps === null ? EMPTY_CELL : mono(`~${kbps}`, fmt(loc.library.colBitrateHint, kbps));
  },
  channels: ({ track }, { loc }) => mono(track.channels > 0 ? channelLabel(track.channels, loc) : ''),
  bpm: ({ track }) => mono(track.bpm && track.bpm > 0 ? Math.round(track.bpm) : ''),
  key: ({ track }) => {
    const key = parseCamelotKey(track.initial_key);
    return key ? mono(key.raw, `${key.raw} · ${track.initial_key}`) : EMPTY_CELL;
  },
  replayGain: ({ track }) => mono(formatReplayGain(track.replaygain_track_gain)),
  duration: ({ track, isCurrent }) => numberCell(formatTime(track.duration_ms), isCurrent, 'text-fg-secondary'),
  playTime: ({ track }, { listenUnits }) => mono(track.total_play_time_ms ? formatListenTime(track.total_play_time_ms, listenUnits) : ''),
  lastPlayed: ({ track }, { relativeLabels, nowSec }) =>
    track.last_played_at
      ? textCell(
          formatRelativeTime(track.last_played_at, relativeLabels, nowSec),
          SMALL_TEXT,
          new Date(track.last_played_at * 1000).toLocaleString(),
        )
      : EMPTY_CELL,
  added: ({ track }) => textCell(formatAddedDate(track.added_at), SMALL_TEXT),
  modified: ({ track }) => textCell(formatAddedDate(track.modified_time), SMALL_TEXT),
  fileSize: ({ track }) => mono(track.file_size > 0 ? formatBytes(track.file_size) : ''),
} satisfies Partial<Record<LibraryColumnId, CellRenderer<TrackCellRow, CellEnv>>>;

/** Content of every cell. The caller wraps it in the cell box (padding, alignment). */
export const TRACK_CELLS: Record<LibraryColumnId, CellRenderer<TrackCellRow, TrackCellEnv>> = {
  ...READ_ONLY_CELLS,
  plays: ({ track }, { loc, actions }) => (
    <Button
      variant="ghost"
      size="sm"
      title={loc.player.trackStats}
      onClick={(e) => {
        e.stopPropagation();
        actions.openStats(track);
      }}
      className={cn('gap-1 px-1.5 font-mono text-xs tabular-nums', track.play_count ? 'text-fg-secondary' : 'text-fg-muted')}
    >
      <Flame />
      {track.play_count ?? 0}
    </Button>
  ),
  rating: ({ track }, { loc, actions }) => <StarRating rating={track.rating} onRate={(stars) => actions.rate(track.id, stars)} loc={loc} />,
  path: ({ track }, { loc, actions }) =>
    pathCell(track.path, `${track.path}\n${loc.library.openContainingFolder}`, (e) => actions.openFolder(track.path, e)),
  actions: (row, { loc, actions }) => {
    const { track, isCurrent } = row;
    const dim = isCurrent ? undefined : ROW_ACTION_DIM;
    return (
      <div className="flex items-center justify-center gap-0.5">
        <FavoriteAction track={track} loc={loc} onToggle={actions.toggleFavorite} className={dim} />
        <AddToQueueAction track={track} loc={loc} onAdd={actions.addToQueue} className={dim} />
        {actions.extraButton?.(row, dim)}
        <TrackRowMenu label={loc.library.moreActions} entries={actions.menuEntries(row)} className={dim} />
      </div>
    );
  },
};
