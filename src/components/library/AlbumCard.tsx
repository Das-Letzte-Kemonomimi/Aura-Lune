import type React from 'react';
import { cn } from '../../utils/cn';
import { Card, CardOpenButton, IconButton } from '../ui';
import { Play } from '../ui/icons';

/** Fluid album grid; the library has its own density steps. */
export const albumGridClass = 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(40),1fr))] gap-3';
/** Playlists get wider tiles and more air than albums. */
export const playlistGridClass = 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(44),1fr))] gap-4';

export interface AlbumCardProps {
  title: string;
  subtitle?: React.ReactNode;
  coverUrl?: string | null;
  /** Shown on the artwork square when there is no cover. */
  fallbackIcon: React.ReactNode;
  /** `playlist` draws a stack of covers behind the art, `artist` a round portrait. */
  variant?: 'album' | 'playlist' | 'artist';
  onOpen: () => void;
  /** Adds a play button over the artwork, revealed on hover and focus. */
  onPlay?: () => void;
  /** Accessible name of that play button. */
  playLabel?: string;
  className?: string;
}

/** Artwork tile with a title: the whole card opens it, the play button stays its own control. */
export function AlbumCard({
  title,
  subtitle,
  coverUrl,
  fallbackIcon,
  variant = 'album',
  onOpen,
  onPlay,
  playLabel,
  className,
}: AlbumCardProps) {
  const isPlaylist = variant === 'playlist';
  const isArtist = variant === 'artist';

  return (
    <Card interactive padding="none" className={cn('group relative flex flex-col gap-2 p-2.5', className)}>
      <div className={cn('relative', isPlaylist && 'pt-2')}>
        {isPlaylist && (
          <>
            {/* They end where the art starts: the placeholder of a missing cover is see-through. */}
            <span aria-hidden="true" className="absolute inset-x-5 top-0 h-1 rounded-t-md bg-white/10" />
            <span aria-hidden="true" className="absolute inset-x-2.5 top-1 h-1 rounded-t-md bg-white/20" />
          </>
        )}
        <div
          className={cn(
            'relative flex aspect-square w-full items-center justify-center overflow-hidden border border-line bg-cover-placeholder text-fg-muted/50 [&>svg]:size-8',
            isArtist ? 'rounded-full' : 'rounded-xl',
          )}
        >
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              className="absolute inset-0 size-full object-cover"
            />
          ) : (
            fallbackIcon
          )}
        </div>
        {onPlay && (
          <IconButton
            variant="primary"
            size="toolbar"
            label={playLabel ?? title}
            onClick={onPlay}
            className="absolute right-2 bottom-2 z-2 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          >
            <Play fill="currentColor" />
          </IconButton>
        )}
      </div>
      <div className={cn('flex min-w-0 flex-col', isArtist && 'items-center text-center')}>
        <span className={cn('max-w-full text-ui font-semibold text-fg', isPlaylist ? 'line-clamp-2 leading-snug' : 'truncate')}>
          {title}
        </span>
        {subtitle && <span className="flex max-w-full min-w-0 items-center gap-1.5 truncate text-xs text-fg-muted">{subtitle}</span>}
      </div>
      <CardOpenButton label={title} onClick={onOpen} />
    </Card>
  );
}
