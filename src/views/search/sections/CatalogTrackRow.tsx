import React from 'react';
import { ListPlus, Play, Plus, Volume2 } from '../../../components/ui/icons';
import { Badge, CardOpenButton, trackListRow } from '../../../components/ui';
import type { CatalogItem, QueueInsertMode } from '../../../types/integrations';
import { cn } from '../../../utils/cn';
import { formatDuration } from '../../../utils/timeFormat';
import { TrackAction, TrackCover } from '../../library/sections/trackRowParts';
import type { SearchCopy } from '../searchCopy';

interface CatalogTrackRowProps {
  copy: SearchCopy;
  track: CatalogItem;
  /** Zero-based position in the list, shown from 1. */
  index: number;
  isCurrent: boolean;
  onPlay: (index: number) => void;
  onQueue: (track: CatalogItem, mode: QueueInsertMode) => void;
}

/** A streaming track in a list: clicking anywhere on the row plays it. */
export const CatalogTrackRow: React.FC<CatalogTrackRowProps> = ({
  copy,
  track,
  index,
  isCurrent,
  onPlay,
  onQueue,
}) => {
  const subline = [track.subtitle, track.album].filter(Boolean).join(' · ');

  return (
    <li
      aria-current={isCurrent || undefined}
      data-stationary
      className={trackListRow(
        isCurrent,
        'group/row relative grid grid-cols-[--spacing(8)_minmax(0,1fr)_auto_auto] items-center gap-3 px-2 py-1.5',
      )}
    >
      <span aria-hidden="true" className="relative flex justify-center font-mono text-xs text-fg-muted tabular-nums">
        {isCurrent ? (
          <Volume2 size={16} className="text-accent-pink" />
        ) : (
          <>
            <span className="group-focus-within/row:invisible group-hover/row:invisible">{index + 1}</span>
            <Play
              size={14}
              fill="currentColor"
              className="invisible absolute inset-0 m-auto text-accent-pink group-focus-within/row:visible group-hover/row:visible"
            />
          </>
        )}
      </span>

      <div className="flex min-w-0 items-center gap-3">
        <TrackCover src={track.cover_url} />
        <div className="min-w-0">
          <div className={cn('truncate text-sm font-semibold', isCurrent ? 'text-accent-pink' : 'text-fg')}>
            {track.title}
          </div>
          {subline && <div className="truncate text-xs text-fg-muted">{subline}</div>}
        </div>
      </div>

      <span className="flex items-center justify-end gap-2">
        {track.explicit && <Badge size="xs">E</Badge>}
        {track.duration_ms ? (
          <span className="hidden font-mono text-xs text-fg-muted tabular-nums sm:inline">
            {formatDuration(track.duration_ms)}
          </span>
        ) : null}
      </span>

      <span className="relative z-2 flex items-center gap-0.5 opacity-60 group-focus-within/row:opacity-100 group-hover/row:opacity-100">
        <TrackAction label={copy.playNext} tone="neutral" onClick={() => onQueue(track, 'play_next')}>
          <Plus />
        </TrackAction>
        <TrackAction label={copy.addToQueue} tone="neutral" onClick={() => onQueue(track, 'append')}>
          <ListPlus />
        </TrackAction>
      </span>

      <CardOpenButton label={`${copy.playNow}: ${track.title}`} title={track.title} onClick={() => onPlay(index)} />
    </li>
  );
};
