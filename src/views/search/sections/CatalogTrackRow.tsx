import React from 'react';
import { ListPlus, Play, Plus, Volume2 } from '../../../components/ui/icons';
import { Badge, CardOpenButton, Spinner, trackListRow } from '../../../components/ui';
import { canSyncProvider } from '../../../hooks/useServerSync';
import type { Translations } from '../../../i18n';
import type { CatalogItem, QueueInsertMode } from '../../../types/integrations';
import { cn } from '../../../utils/cn';
import { formatDuration } from '../../../utils/timeFormat';
import { TrackAction, TrackCover } from '../../library/sections/trackRowParts';
import type { SearchCopy } from '../searchCopy';
import { catalogRowColumns } from './catalogRowColumns';
import { TrackDownloadButton, type DownloadTarget } from './DownloadButton';
import { ServerTrackMenu, type OpenServerPlaylist } from './ServerTrackMenu';

interface CatalogTrackRowProps {
  loc: Translations;
  copy: SearchCopy;
  track: CatalogItem;
  /** Zero-based position in the list, shown from 1. */
  index: number;
  isCurrent: boolean;
  /** Its stream is being prepared after a click. */
  isStarting?: boolean;
  /** Artwork before the title; off where every track shares it (an album page). */
  showCover?: boolean;
  /** The album joins the artist under the title, gets a column of its own, or is left out. */
  album?: 'subline' | 'column' | 'hidden';
  /** Set when the list is a playlist on the user's server, so a track can be taken out of it. */
  playlist?: OpenServerPlaylist;
  onPlay: (index: number) => void;
  onQueue: (track: CatalogItem, mode: QueueInsertMode) => void;
  /** Queues the track for download; only YouTube tracks offer it. */
  onDownload?: (target: DownloadTarget) => void;
}

/** A streaming track in a list: clicking anywhere on the row plays it. */
export const CatalogTrackRow: React.FC<CatalogTrackRowProps> = ({
  loc,
  copy,
  track,
  index,
  isCurrent,
  isStarting = false,
  showCover = true,
  album = 'subline',
  playlist,
  onPlay,
  onQueue,
  onDownload,
}) => {
  const subline = [track.subtitle, album === 'subline' ? track.album : null].filter(Boolean).join(' · ');

  return (
    <li
      aria-current={isCurrent || undefined}
      aria-busy={isStarting || undefined}
      data-stationary
      className={trackListRow(
        isCurrent,
        cn(
          'group/row relative min-h-13 py-1.5 [contain-intrinsic-size:auto_3.25rem] [content-visibility:auto]',
          catalogRowColumns(album === 'column'),
        ),
      )}
    >
      <span
        aria-hidden={isStarting ? undefined : true}
        className="relative flex justify-center font-mono text-xs text-fg-muted tabular-nums"
      >
        {isStarting ? (
          <Spinner size="sm" tone="pink" label={copy.preparingPlayback} />
        ) : isCurrent ? (
          <Volume2 size={16} className="text-accent-pink" />
        ) : (
          <>
            <span className="group-focus-within/row:invisible group-hover/row:invisible">{index + 1}</span>
            <Play
              size={14}
              fill="currentColor"
              className="invisible absolute inset-0 m-auto group-focus-within/row:visible group-hover/row:visible"
            />
          </>
        )}
      </span>

      <div className="flex min-w-0 items-center gap-3">
        {showCover && <TrackCover src={track.cover_url} />}
        <div className="min-w-0">
          <div className={cn('truncate text-sm font-semibold', isCurrent ? 'text-accent-pink' : 'text-fg')}>
            {track.title}
          </div>
          {subline && <div className="truncate text-xs text-fg-muted">{subline}</div>}
        </div>
      </div>

      {album === 'column' && <span className="hidden truncate text-ui text-fg-secondary @2xl:block">{track.album}</span>}

      <span className="flex items-center justify-end gap-2">
        {track.explicit && <Badge size="xs">E</Badge>}
        {track.duration_ms ? (
          <span className="font-mono text-xs text-fg-muted tabular-nums">{formatDuration(track.duration_ms)}</span>
        ) : null}
      </span>

      <span className="relative z-2 flex items-center justify-end gap-0.5 opacity-60 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
        <TrackAction label={copy.playNext} tone="neutral" onClick={() => onQueue(track, 'play_next')}>
          <Plus />
        </TrackAction>
        <TrackAction label={copy.addToQueue} tone="neutral" onClick={() => onQueue(track, 'append')}>
          <ListPlus />
        </TrackAction>
        {track.provider_id === 'youtube' && onDownload && (
          <TrackDownloadButton loc={loc} track={{ kind: 'track', id: track.id, title: track.title }} onDownload={onDownload} />
        )}
        {canSyncProvider(track.provider_id) && <ServerTrackMenu loc={loc} track={track} index={index} playlist={playlist} />}
      </span>

      <CardOpenButton label={`${copy.playNow}: ${track.title}`} title={track.title} onClick={() => onPlay(index)} />
    </li>
  );
};
