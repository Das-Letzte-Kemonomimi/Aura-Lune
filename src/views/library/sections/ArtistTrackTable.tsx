import React, { useLayoutEffect, useRef } from 'react';
import { Heart, Play, Plus } from '../../../components/ui/icons';
import { useFontDelta } from '../../../hooks/useTypography';
import { useVirtualScroll } from '../../../hooks/useVirtualScroll';
import { cn } from '../../../utils/cn';
import { trackCoverUrl } from '../../../utils/trackCover';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { Card, trackTableRow } from '../../../components/ui';
import { growRowHeight } from '../../../utils/typography';
import type { LibraryViewProps } from '../LibraryView';
import { TrackAction, TrackCover, TrackFormatBadge } from './trackRowParts';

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

/** Height (px) of a row at the default font size, the `h-14` of `trackTableRow`. */
const ROW_HEIGHT_PX = 56;
const COLUMN_COUNT = 5;

const Spacer = ({ height }: { height: number }) =>
  height > 0 && (
    <tr aria-hidden="true">
      <td colSpan={COLUMN_COUNT} className="p-0" style={{ height }} />
    </tr>
  );

/**
 * The artist detail track table: playing a row queues the rest of this table after it.
 * Only the rows near the visible part of the page are rendered.
 */
export const ArtistTrackTable: React.FC<ArtistTrackTableProps> = ({
  activeTrackId,
  albumById,
  currentPlayingTrack,
  formatTime,
  handleAddTrackToQueue,
  handlePlayLibraryTrack,
  handleToggleFavorite,
  loc,
  title,
  tracks,
}) => {
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const scrollerRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    scrollerRef.current = bodyRef.current?.closest('main') ?? null;
  });
  const rowHeight = growRowHeight(ROW_HEIGHT_PX, useFontDelta(), 2);
  const { startIndex, endIndex, topSpacerHeight, bottomSpacerHeight } = useVirtualScroll({
    itemCount: tracks.length,
    itemHeight: rowHeight,
    containerRef: scrollerRef,
    tableRef: bodyRef,
  });

  return (
    <Card variant="panel" padding="md" className="overflow-x-auto">
      {title && <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-fg">{title}</h3>}
      <div className="overflow-hidden rounded-lg border border-line">
        <table aria-rowcount={tracks.length + 1} className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-line text-fg-muted">
              <th className="w-11 px-3 py-2.5 text-center">#</th>
              <th className="px-3 py-2.5">{loc.library.sortTitle}</th>
              <th className="hidden px-3 py-2.5 sm:table-cell">{loc.library.sortFormat}</th>
              <th className="px-3 py-2.5 text-right">{loc.queue.duration}</th>
              <th className="w-28 px-3 py-2.5 text-center">{loc.library.actions}</th>
            </tr>
          </thead>
          <tbody ref={bodyRef}>
            <Spacer height={topSpacerHeight} />
            {tracks.slice(startIndex, endIndex).map((track, position) => {
              const idx = startIndex + position;
              const isCurrent = (activeTrackId != null && activeTrackId === track.id) || (currentPlayingTrack != null && currentPlayingTrack.id === track.id);
              const album = track.album_id != null ? albumById.get(track.album_id) : undefined;
              return (
                <tr
                  key={track.id}
                  aria-rowindex={idx + 2}
                  style={{ height: rowHeight }}
                  onClick={() => handlePlayLibraryTrack(track, tracks)}
                  className={trackTableRow(isCurrent)}
                >
                  <td className={cn('px-3 py-2 text-center font-mono', isCurrent ? 'font-bold text-accent-pink' : 'text-fg-muted')}>
                    {idx + 1}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2.5">
                      <TrackCover src={trackCoverUrl(track, album)} />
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
                        <Heart fill={track.is_favorite ? 'currentColor' : 'none'} />
                      </TrackAction>
                      <TrackAction label={loc.player.play} tone="neutral" onClick={() => handlePlayLibraryTrack(track, tracks)}>
                        <Play />
                      </TrackAction>
                      <TrackAction label={loc.library.addToQueue} tone="neutral" onClick={(e) => handleAddTrackToQueue(track, e)}>
                        <Plus />
                      </TrackAction>
                    </div>
                  </td>
                </tr>
              );
            })}
            <Spacer height={bottomSpacerHeight} />
          </tbody>
        </table>
      </div>
    </Card>
  );
};
