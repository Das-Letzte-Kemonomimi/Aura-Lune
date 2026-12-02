import React from 'react';
import { Heart, Play, Plus } from '../../../components/ui/icons';
import { cn } from '../../../utils/cn';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { Card } from '../../../components/ui';
import type { LibraryViewProps } from '../LibraryView';
import { NowPlayingMark, TrackAction, TrackCover, TrackFormatBadge } from './trackRowParts';

export type ArtistTrackTableProps = Pick<
  LibraryViewProps,
  | 'activeTrackId'
  | 'currentPlayingTrack'
  | 'formatTime'
  | 'handleAddTrackToQueue'
  | 'handlePlayLibraryTrack'
  | 'handleToggleFavorite'
  | 'loc'
  | 'status'
> & {
  tracks: TrackRecord[];
  albumById: Map<number, AlbumRecord>;
  /** Optional heading above the table (e.g. "Also appears on"). */
  title?: React.ReactNode;
};

/** The artist detail track table: playing a row queues the rest of this table after it. */
export const ArtistTrackTable: React.FC<ArtistTrackTableProps> = ({
  activeTrackId,
  albumById,
  currentPlayingTrack,
  formatTime,
  handleAddTrackToQueue,
  handlePlayLibraryTrack,
  handleToggleFavorite,
  loc,
  status,
  title,
  tracks,
}) => (
  <Card variant="panel" padding="md" className="overflow-x-auto">
    {title && <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-fg">{title}</h3>}
    <div className="overflow-hidden rounded-lg border border-line">
      <table className="w-full border-collapse text-left text-sm">
        <thead>
          <tr className="border-b border-line text-fg-muted">
            <th className="w-11 px-3 py-2 text-center">#</th>
            <th className="px-3 py-2">{loc.library.sortTitle}</th>
            <th className="hidden px-3 py-2 sm:table-cell">{loc.library.sortFormat}</th>
            <th className="px-3 py-2 text-right">{loc.queue.duration}</th>
            <th className="w-28 px-3 py-2 text-center">{loc.library.actions}</th>
          </tr>
        </thead>
        <tbody>
          {tracks.map((track, idx) => {
            const isCurrent = (activeTrackId != null && activeTrackId === track.id) || (currentPlayingTrack != null && currentPlayingTrack.id === track.id);
            const album = track.album_id != null ? albumById.get(track.album_id) : undefined;
            return (
              <tr
                key={track.id}
                onClick={() => handlePlayLibraryTrack(track, tracks)}
                className={cn(
                  'h-13 cursor-pointer border-b border-white/5 bg-card transition-colors duration-150 hover:bg-surface-hover',
                  isCurrent && 'bg-linear-to-r from-accent-pink/25 via-accent-purple/10 to-transparent',
                )}
              >
                <td className="px-3 py-2 text-center font-mono text-fg-muted">
                  {isCurrent ? <NowPlayingMark playing={status.state === 'Playing'} /> : idx + 1}
                </td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2.5">
                    <TrackCover src={album?.cover_path} />
                    <div className="min-w-0">
                      <div className={cn('truncate font-semibold', isCurrent ? 'text-accent-pink' : 'text-fg')}>{track.title}</div>
                      <div className="truncate text-xs text-fg-muted">{album?.title ?? loc.library.unknownAlbum}</div>
                    </div>
                  </div>
                </td>
                <td className="hidden px-3 py-2 sm:table-cell">
                  <TrackFormatBadge track={track} />
                </td>
                <td className="px-3 py-2 text-right font-mono tabular-nums text-fg-muted">{formatTime(track.duration_ms)}</td>
                <td className="px-2 py-2 text-center">
                  <div className="inline-flex items-center justify-center gap-1">
                    <TrackAction
                      label={track.is_favorite ? loc.library.removeFromFavorites : loc.library.addToFavorites}
                      tone={track.is_favorite ? 'pink' : 'neutral'}
                      onClick={(e) => handleToggleFavorite(track.id, e)}
                    >
                      <Heart size={15} fill={track.is_favorite ? 'currentColor' : 'none'} />
                    </TrackAction>
                    <TrackAction label={loc.player.play} tone="pink" onClick={() => handlePlayLibraryTrack(track, tracks)}>
                      <Play size={15} />
                    </TrackAction>
                    <TrackAction label={loc.library.addToQueue} tone="cyan" onClick={(e) => handleAddTrackToQueue(track, e)}>
                      <Plus size={15} />
                    </TrackAction>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </Card>
);
