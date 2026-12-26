import React, { useMemo, useState } from 'react';
import type { AlbumRecord } from '../../types/library';
import { cn } from '../../utils/cn';
import { coverUrlWithSize } from '../../utils/mediaUrl';
import { ListMusic } from '../ui/icons';
import { resolveMosaicCovers } from './playlistCovers';

export type PlaylistMosaicSize = 'sm' | 'md' | 'lg' | 'fill';

export interface PlaylistMosaicCoverProps {
  /** Deduplicated cover URLs derived from playlist tracks; the first 4 that load are shown. */
  coverUrls?: readonly string[];
  /** Album IDs corresponding 1:1 to `coverUrls`, used for live `albumsById` freshness. */
  coverAlbumIds?: readonly number[];
  /** Optional custom cover image override (`auralune-media://localhost/playlist-cover/...`). */
  customCoverUrl?: string | null;
  /** Optional album map so background cover syncs/edits reflect immediately without refetching. */
  albumsById?: ReadonlyMap<number, AlbumRecord>;
  size?: PlaylistMosaicSize;
  /** Upgrades single cover / custom cover URLs to 768px for large hero frames. */
  highRes?: boolean;
  className?: string;
  imgClassName?: string;
}

const SIZE_CLASSES: Record<PlaylistMosaicSize, string> = {
  sm: 'size-10 rounded-xl',
  md: 'size-20 rounded-xl',
  lg: 'size-40 @lg:size-52 rounded-2xl',
  fill: 'aspect-square w-full rounded-xl',
};

const EMPTY_ICON_CLASSES: Record<PlaylistMosaicSize, string> = {
  sm: 'size-4.5',
  md: 'size-7',
  lg: 'size-12',
  fill: 'size-1/2 max-h-11 max-w-11',
};

const NONE_FAILED: ReadonlySet<string> = new Set();

/**
 * Signature square artwork frame displaying custom cover or an adaptive 0 / 1 / 2 / 3 / 4-cover
 * collage of songs in the playlist.
 */
export const PlaylistMosaicCover = React.memo(function PlaylistMosaicCover({
  coverUrls,
  coverAlbumIds,
  customCoverUrl,
  albumsById,
  size = 'fill',
  highRes = false,
  className,
  imgClassName,
}: PlaylistMosaicCoverProps) {
  const [failed, setFailed] = useState<ReadonlySet<string>>(NONE_FAILED);
  const covers = useMemo(
    () =>
      resolveMosaicCovers({
        coverUrls,
        coverAlbumIds,
        customCoverUrl,
        albumsById,
        highRes,
        failed,
      }),
    [coverUrls, coverAlbumIds, customCoverUrl, albumsById, highRes, failed],
  );
  // A song without artwork has an address too, and only loading it tells. The small size stands for
  // both, because `resolveMosaicCovers` enlarges a cover after choosing it.
  const leaveOut = (src: string) => () => setFailed((prev) => new Set(prev).add(coverUrlWithSize(src, 256) ?? src));

  return (
    <div
      data-testid="playlist-mosaic-frame"
      data-cover-count={covers.length}
      className={cn(
        'relative flex shrink-0 items-center justify-center overflow-hidden border border-line bg-cover-placeholder shadow-sm',
        SIZE_CLASSES[size],
        className,
      )}
    >
      {covers.length === 0 ? (
        <div className="flex size-full items-center justify-center bg-linear-135 from-accent-pink/25 via-accent-purple/20 to-accent-cyan/15 text-accent-pink">
          <ListMusic className={EMPTY_ICON_CLASSES[size]} aria-hidden="true" />
        </div>
      ) : covers.length === 1 ? (
        <img
          src={covers[0]}
          onError={leaveOut(covers[0])}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          className={cn('size-full object-cover', imgClassName)}
        />
      ) : covers.length === 2 ? (
        <div className="grid size-full grid-cols-2 gap-px bg-black/40">
          {covers.map((src, idx) => (
            <img
              key={`${idx}-${src}`}
              src={src}
              onError={leaveOut(src)}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className={cn('size-full object-cover', imgClassName)}
            />
          ))}
        </div>
      ) : covers.length === 3 ? (
        <div className="grid size-full grid-cols-2 grid-rows-2 gap-px bg-black/40">
          <img
            src={covers[0]}
            onError={leaveOut(covers[0])}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className={cn('row-span-2 size-full object-cover', imgClassName)}
          />
          <img
            src={covers[1]}
            onError={leaveOut(covers[1])}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className={cn('size-full object-cover', imgClassName)}
          />
          <img
            src={covers[2]}
            onError={leaveOut(covers[2])}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className={cn('size-full object-cover', imgClassName)}
          />
        </div>
      ) : (
        <div className="grid size-full grid-cols-2 grid-rows-2 gap-px bg-black/40">
          {covers.slice(0, 4).map((src, idx) => (
            <img
              key={`${idx}-${src}`}
              src={src}
              onError={leaveOut(src)}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className={cn('size-full object-cover', imgClassName)}
            />
          ))}
        </div>
      )}
    </div>
  );
});
