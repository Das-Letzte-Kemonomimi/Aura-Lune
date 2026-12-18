import React, { useMemo } from 'react';
import type { AlbumRecord } from '../../types/library';
import { cn } from '../../utils/cn';
import { ListMusic } from '../ui/icons';
import { resolveMosaicCovers } from './playlistCovers';

export type PlaylistMosaicSize = 'sm' | 'md' | 'lg' | 'fill';

export interface PlaylistMosaicCoverProps {
  /** Deduplicated cover URLs (up to 4) derived from playlist tracks. */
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
  /** Draws two subtle stacked-sleeve layers above the square frame (overview cards). */
  stacked?: boolean;
  className?: string;
  imgClassName?: string;
}

const SIZE_CLASSES: Record<PlaylistMosaicSize, string> = {
  sm: 'size-10 rounded-xl',
  md: 'size-20 rounded-xl',
  lg: 'size-40 @lg:size-52 rounded-2xl',
  fill: 'aspect-square w-full rounded-xl',
};

const EMPTY_ICON_CLASSES: Record<PlaylistMosaicSize, number> = {
  sm: 18,
  md: 28,
  lg: 48,
  fill: 44,
};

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
  stacked = false,
  className,
  imgClassName,
}: PlaylistMosaicCoverProps) {
  const covers = useMemo(
    () =>
      resolveMosaicCovers({
        coverUrls,
        coverAlbumIds,
        customCoverUrl,
        albumsById,
        highRes,
      }),
    [coverUrls, coverAlbumIds, customCoverUrl, albumsById, highRes],
  );

  const frame = (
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
          <ListMusic size={EMPTY_ICON_CLASSES[size]} aria-hidden="true" />
        </div>
      ) : covers.length === 1 ? (
        <img
          src={covers[0]}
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
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className={cn('row-span-2 size-full object-cover', imgClassName)}
          />
          <img
            src={covers[1]}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            className={cn('size-full object-cover', imgClassName)}
          />
          <img
            src={covers[2]}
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

  if (!stacked) return frame;

  return (
    <div data-testid="playlist-mosaic-stacked" className="relative w-full pt-2">
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-5 top-0 h-2 rounded-t-xl border border-b-0 border-line/60 bg-card/50"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-2.5 top-1 h-2 rounded-t-xl border border-b-0 border-line/80 bg-card/80"
      />
      {frame}
    </div>
  );
});

/**
 * Multi-cover ambient backdrop grid rendered behind the large playlist DetailHero panel.
 */
export const PlaylistBackdropMosaic = React.memo(function PlaylistBackdropMosaic({
  covers,
}: {
  covers: readonly string[];
}) {
  if (covers.length === 0) return null;
  if (covers.length === 1) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-8 bg-cover bg-center opacity-25 blur-3xl"
        style={{ backgroundImage: `url("${covers[0]}")` }}
      />
    );
  }
  const tiles = covers.slice(0, 4);
  return (
    <div
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute -inset-8 grid opacity-25 blur-3xl',
        tiles.length === 2 ? 'grid-cols-2' : 'grid-cols-2 grid-rows-2',
      )}
    >
      {tiles.map((src, idx) => (
        <div key={`${idx}-${src}`} className="bg-cover bg-center" style={{ backgroundImage: `url("${src}")` }} />
      ))}
    </div>
  );
});
