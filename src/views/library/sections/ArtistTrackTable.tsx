import type React from 'react';
import { useLayoutEffect, useRef } from 'react';
import { useFontDelta } from '../../../hooks/useTypography';
import { useVirtualScroll } from '../../../hooks/useVirtualScroll';
import { trackCoverUrl } from '../../../utils/trackCover';
import type { AlbumRecord, TrackRecord } from '../../../types/library';
import { growRowHeight } from '../../../utils/typography';
import { DetailTrackRow, DetailTrackTable, type DetailTrackRowActions } from './DetailTrackTable';
import { TrackCover } from './trackRowParts';

interface ArtistTrackTableProps extends DetailTrackRowActions {
  tracks: TrackRecord[];
  albumById: ReadonlyMap<number, AlbumRecord>;
  /** Optional heading above the table (e.g. "Also appears on"). */
  title?: React.ReactNode;
}

/** Height (px) of a row at the default font size, the `h-14` of `DetailTrackRow`. */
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
export function ArtistTrackTable({ albumById, title, tracks, ...actions }: ArtistTrackTableProps) {
  const { loc } = actions;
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
    <DetailTrackTable loc={loc} title={title} rowCount={tracks.length + 1} bodyRef={bodyRef}>
      <Spacer height={topSpacerHeight} />
      {tracks.slice(startIndex, endIndex).map((track, position) => {
        const album = track.album_id === null ? undefined : albumById.get(track.album_id);
        return (
          <DetailTrackRow
            key={track.id}
            {...actions}
            track={track}
            tracks={tracks}
            number={startIndex + position + 1}
            rowIndex={startIndex + position + 2}
            height={rowHeight}
            title={
              <div className="flex items-center gap-2.5">
                <TrackCover src={trackCoverUrl(track, album)} />
                <div className="min-w-0">
                  <div className="truncate">{track.title}</div>
                  <div className="truncate text-xs font-normal text-fg-muted">{album?.title ?? loc.library.unknownAlbum}</div>
                </div>
              </div>
            }
          />
        );
      })}
      <Spacer height={bottomSpacerHeight} />
    </DetailTrackTable>
  );
}
