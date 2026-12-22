import React from 'react';
import { Flame, Heart, Play, Plus } from '../../../components/ui/icons';
import { Button } from '../../../components/ui';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { formatListenTime, formatRelativeTime, type ListenTimeUnits, type RelativeTimeLabels } from '../../../utils/timeFormat';
import { parseCamelotKey } from '../../../utils/harmonicMixing';
import { StarRating, TrackAction, TrackQualityCell, TrackRowMenu, TrackTitleCell, type TrackMenuEntry } from './trackRowParts';
import { formatAddedDate, formatReplayGain, formatSampleRate, formatTrackNumber, isHiRes, trackBitrateKbps } from './trackModel';
import type { LibraryColumnDef, LibraryColumnId } from './libraryColumnsModel';

/** Row handlers, built once by the table so memoised rows do not re-render. */
export interface LibraryRowActions {
  play: (track: TrackRecord) => void;
  toggleFavorite: (trackId: number, e: React.MouseEvent) => void;
  addToQueue: (track: TrackRecord, e: React.MouseEvent) => void;
  openStats: (track: TrackRecord) => void;
  rate: (trackId: number, stars: number) => void;
  openFolder: (path: string, e: React.MouseEvent) => void;
  menuEntries: (track: TrackRecord) => TrackMenuEntry[];
}

/** Everything a cell needs that is the same for every row. Built once per table render. */
export interface LibraryCellEnv {
  loc: Translations;
  actions: LibraryRowActions;
  formatTime: (ms: number) => string;
  relativeLabels: RelativeTimeLabels;
  listenUnits: ListenTimeUnits;
  /** "Now" for relative dates, fixed while the table is mounted. */
  nowSec: number;
}

/** Per-row values a cell reads. */
export interface LibraryCellRow {
  track: TrackRecord;
  /** Position in the whole sorted list (0-based). */
  index: number;
  album: AlbumRecord | undefined;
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
const EMPTY = <span className="text-fg-muted/60">—</span>;

/** Plain text value, or a dash when empty. */
function text(value: string | number | null | undefined, className = 'truncate text-fg-secondary', title?: string): React.ReactNode {
  if (value === null || value === undefined || value === '') return EMPTY;
  return (
    <span className={className} title={title ?? String(value)}>
      {value}
    </span>
  );
}

const mono = (value: string | number | null | undefined, title?: string) => text(value, MUTED_MONO, title);

export { EMPTY as EMPTY_CELL, text as textCell, mono as monoCell };

/** Builds the shared cell inputs of a table; the caller memoises the result. */
export function createLibraryCellEnv(
  loc: Translations,
  actions: LibraryRowActions,
  formatTime: (ms: number) => string,
  nowSec: number,
): LibraryCellEnv {
  return {
    loc,
    actions,
    formatTime,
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
  };
}

function channelLabel(channels: number, loc: Translations): string {
  if (channels === 1) return loc.library.channelsMono;
  if (channels === 2) return loc.library.channelsStereo;
  if (channels === 6) return '5.1';
  if (channels === 8) return '7.1';
  return fmt(loc.library.channelsCount, channels);
}

function titleCell(row: LibraryCellRow, loc: Translations): React.ReactNode {
  const { track, album, isCurrent, compact, showCovers, artistShown, albumShown } = row;
  const subline = [artistShown ? null : track.artist, albumShown ? null : (album?.title ?? loc.library.unknownAlbum)]
    .filter(Boolean)
    .join(' • ');
  return (
    <TrackTitleCell
      title={track.title}
      subline={subline}
      coverSrc={album?.cover_path}
      showCover={showCovers}
      compact={compact}
      isCurrent={isCurrent}
      favorite={track.is_favorite}
      source={track.source}
    />
  );
}

function qualityCell(track: TrackRecord, compact: boolean): React.ReactNode {
  const gain = formatReplayGain(track.replaygain_track_gain);
  return (
    <TrackQualityCell
      format={track.format}
      hiRes={isHiRes(track)}
      formatSuffix={isHiRes(track) ? ' Hi-Res' : undefined}
      gain={
        gain
          ? { label: 'RG', title: `ReplayGain: ${gain} (Peak: ${track.replaygain_track_peak ? track.replaygain_track_peak.toFixed(3) : '1.0'})` }
          : null
      }
      detail={`${formatSampleRate(track.sample_rate)}${track.bit_depth ? ` / ${track.bit_depth}-bit` : ''}`}
      compact={compact}
    />
  );
}

function actionsCell(row: LibraryCellRow, env: LibraryCellEnv): React.ReactNode {
  const { track, isCurrent } = row;
  const { loc, actions } = env;
  // Dimmed until the row is hovered or focused; per action, so a set favourite heart stays bright.
  const dim = isCurrent ? undefined : 'opacity-45 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100';
  return (
    <div className="flex items-center justify-center gap-0.5">
      <TrackAction
        label={track.is_favorite ? loc.library.removeFromFavorites : loc.library.addToFavorites}
        tone={track.is_favorite ? 'pink' : 'neutral'}
        onClick={(e) => actions.toggleFavorite(track.id, e)}
        className={track.is_favorite ? undefined : dim}
      >
        <Heart fill={track.is_favorite ? 'currentColor' : 'none'} />
      </TrackAction>
      <TrackAction label={loc.player.play} tone="neutral" onClick={() => actions.play(track)} className={dim}>
        <Play />
      </TrackAction>
      <TrackAction label={loc.library.addToQueue} tone="neutral" onClick={(e) => actions.addToQueue(track, e)} className={dim}>
        <Plus />
      </TrackAction>
      <TrackRowMenu label={loc.library.moreActions} entries={actions.menuEntries(track)} className={dim} />
    </div>
  );
}

/** Content of one cell. The caller wraps it in the cell box (padding, alignment). */
export function renderLibraryCell(id: LibraryColumnId, row: LibraryCellRow, env: LibraryCellEnv): React.ReactNode {
  const { track, album, isCurrent } = row;
  const { loc, actions } = env;

  switch (id) {
    case 'index':
      return (
        <span className={cn('font-mono text-xs tabular-nums', isCurrent ? 'font-bold text-accent-pink' : 'font-semibold text-fg-muted')}>
          {row.index + 1}
        </span>
      );
    case 'title':
      return titleCell(row, loc);
    case 'artist':
      return text(track.artist);
    case 'album':
      return text(album?.title);
    case 'albumArtist':
      return text(track.album_artist || album?.album_artist);
    case 'genre':
      return text(track.genre);
    case 'composer':
      return text(track.composer);
    case 'year':
      return mono(track.year ?? album?.year);
    case 'trackNo':
      return mono(formatTrackNumber(track));
    case 'quality':
      return qualityCell(track, row.compact);
    case 'sampleRate':
      return mono(formatSampleRate(track.sample_rate));
    case 'bitDepth':
      return mono(track.bit_depth ? `${track.bit_depth}-bit` : '');
    case 'bitrate': {
      const kbps = trackBitrateKbps(track);
      return kbps === null ? EMPTY : mono(`~${kbps}`, fmt(loc.library.colBitrateHint, kbps));
    }
    case 'channels':
      return mono(track.channels > 0 ? channelLabel(track.channels, loc) : '');
    case 'bpm':
      return mono(track.bpm && track.bpm > 0 ? Math.round(track.bpm) : '');
    case 'key': {
      const key = parseCamelotKey(track.initial_key);
      return key ? mono(key.raw, `${key.raw} · ${track.initial_key}`) : EMPTY;
    }
    case 'replayGain':
      return mono(formatReplayGain(track.replaygain_track_gain));
    case 'duration':
      return (
        <span className={cn('font-mono text-xs tabular-nums', isCurrent ? 'font-bold text-accent-pink' : 'font-semibold text-fg-secondary')}>
          {env.formatTime(track.duration_ms)}
        </span>
      );
    case 'plays':
      return (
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
          {track.play_count || 0}
        </Button>
      );
    case 'playTime':
      return mono(track.total_play_time_ms ? formatListenTime(track.total_play_time_ms, env.listenUnits) : '');
    case 'lastPlayed':
      return track.last_played_at
        ? text(
            formatRelativeTime(track.last_played_at, env.relativeLabels, env.nowSec),
            'truncate text-xs text-fg-secondary',
            new Date(track.last_played_at * 1000).toLocaleString(),
          )
        : EMPTY;
    case 'rating':
      return <StarRating rating={track.rating} onRate={(stars) => actions.rate(track.id, stars)} loc={loc} />;
    case 'added':
      return text(formatAddedDate(track.added_at), 'truncate text-xs text-fg-secondary');
    case 'modified':
      return text(formatAddedDate(track.modified_time), 'truncate text-xs text-fg-secondary');
    case 'fileSize':
      return mono(track.file_size > 0 ? formatBytes(track.file_size) : '');
    case 'path':
      return (
        <button
          type="button"
          title={`${track.path}\n${loc.library.openContainingFolder}`}
          onClick={(e) => {
            e.stopPropagation();
            actions.openFolder(track.path, e);
          }}
          className="min-w-0 cursor-pointer truncate font-mono text-xs text-fg-muted underline decoration-line decoration-dotted hover:text-accent-cyan"
        >
          {track.path}
        </button>
      );
    case 'actions':
      return actionsCell(row, env);
  }
}
