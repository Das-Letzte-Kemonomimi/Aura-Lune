import type React from 'react';
import { Card, trackTableRow } from '../../../components/ui';
import { Play } from '../../../components/ui/icons';
import type { TrackRecord } from '../../../types/library';
import { cn } from '../../../utils/cn';
import { formatTime } from '../../../utils/timeFormat';
import type { LibraryViewProps } from '../LibraryView';
import { AddToQueueAction, FavoriteAction, TrackAction, TrackFormatBadge } from './trackRowParts';

/** What the rows of an album's and an artist's table need from the library. */
export type DetailTrackRowActions = Pick<
  LibraryViewProps,
  'activeTrackId' | 'currentPlayingTrack' | 'handleAddTrackToQueue' | 'handlePlayLibraryTrack' | 'handleToggleFavorite' | 'loc'
>;

interface DetailTrackTableProps {
  loc: LibraryViewProps['loc'];
  /** Optional heading above the table (e.g. "Also appears on"). */
  title?: React.ReactNode;
  withArtist?: boolean;
  rowCount?: number;
  bodyRef?: React.Ref<HTMLTableSectionElement>;
  children: React.ReactNode;
}

/** Plain track table of an open album or artist: a fixed set of columns, without sorting or selection. */
export function DetailTrackTable({ loc, title, withArtist = false, rowCount, bodyRef, children }: DetailTrackTableProps) {
  return (
    <Card variant="panel" padding="md" className="overflow-x-auto">
      {title && <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-fg">{title}</h3>}
      <div className="overflow-hidden rounded-lg border border-line">
        <table aria-rowcount={rowCount} className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-fg-muted">
              <th className="w-11 px-3 py-2.5 text-center">#</th>
              <th className="px-3 py-2.5">{loc.library.sortTitle}</th>
              {withArtist && <th className="hidden px-3 py-2.5 md:table-cell">{loc.library.sortArtist}</th>}
              <th className="hidden px-3 py-2.5 sm:table-cell">{loc.library.sortFormat}</th>
              <th className="px-3 py-2.5 text-right">{loc.queue.duration}</th>
              <th className={cn('px-3 py-2.5 text-center', withArtist ? 'w-36' : 'w-28')}>{loc.library.actions}</th>
            </tr>
          </thead>
          <tbody ref={bodyRef}>{children}</tbody>
        </table>
      </div>
    </Card>
  );
}

interface DetailTrackRowProps extends DetailTrackRowActions {
  track: TrackRecord;
  /** The table's tracks: playing a row queues them around it. */
  tracks: TrackRecord[];
  number: number;
  /** Content of the title cell, in the colour and weight of a song title. */
  title: React.ReactNode;
  withArtist?: boolean;
  formatSuffix?: string;
  /** Extra button after play and queue. */
  menu?: React.ReactNode;
  rowIndex?: number;
  height?: number;
}

/** One row of `DetailTrackTable`; a click anywhere on it plays the song. */
export function DetailTrackRow({
  activeTrackId,
  currentPlayingTrack,
  formatSuffix,
  handleAddTrackToQueue,
  handlePlayLibraryTrack,
  handleToggleFavorite,
  height,
  loc,
  menu,
  number,
  rowIndex,
  title,
  track,
  tracks,
  withArtist = false,
}: DetailTrackRowProps) {
  const isCurrent = track.id === activeTrackId || track.id === currentPlayingTrack?.id;
  const play = () => void handlePlayLibraryTrack(track, tracks);
  return (
    <tr aria-rowindex={rowIndex} style={{ height }} onClick={play} className={trackTableRow(isCurrent)}>
      <td className={cn('px-3 py-2 text-center font-mono whitespace-nowrap', isCurrent ? 'font-bold text-accent-pink' : 'text-fg-muted')}>
        {number}
      </td>
      <td className={cn('min-w-0 px-3 py-2 font-semibold', isCurrent ? 'text-accent-pink' : 'text-fg')}>{title}</td>
      {withArtist && (
        <td className="hidden max-w-52 truncate px-3 py-2 text-fg-secondary md:table-cell" title={track.artist}>
          {track.artist}
        </td>
      )}
      <td className="hidden px-3 py-2 sm:table-cell">
        <TrackFormatBadge track={track} suffix={formatSuffix} />
      </td>
      <td className="px-3 py-2 text-right font-mono tabular-nums text-fg-muted">{formatTime(track.duration_ms)}</td>
      <td className="px-2 py-2 text-center">
        <div className="inline-flex items-center justify-center gap-1">
          <FavoriteAction track={track} loc={loc} onToggle={handleToggleFavorite} />
          <TrackAction label={loc.player.play} tone="neutral" onClick={play}>
            <Play />
          </TrackAction>
          <AddToQueueAction track={track} loc={loc} onAdd={handleAddTrackToQueue} />
          {menu}
        </div>
      </td>
    </tr>
  );
}
