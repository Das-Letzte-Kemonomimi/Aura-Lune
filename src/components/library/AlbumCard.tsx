import type React from 'react';
import { cn } from '../../utils/cn';
import { Card, IconButton } from '../ui';
import { Play } from '../ui/icons';

/** Fluid album grid; the library has its own density steps. */
export const albumGridClass = 'grid grid-cols-[repeat(auto-fill,minmax(--spacing(40),1fr))] gap-3';

export interface AlbumCardProps {
  title: string;
  subtitle?: React.ReactNode;
  coverUrl?: string | null;
  /** Shown on the artwork square when there is no cover. */
  fallbackIcon: React.ReactNode;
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
  onOpen,
  onPlay,
  playLabel,
  className,
}: AlbumCardProps) {
  return (
    <Card interactive padding="none" className={cn('group relative flex flex-col gap-2 p-2.5', className)}>
      <div className="relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border border-line bg-cover-placeholder text-fg-muted/50 [&>svg]:size-8">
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
        {onPlay && (
          <IconButton
            variant="primary"
            size="toolbar"
            label={playLabel ?? title}
            onClick={onPlay}
            className="absolute right-2 bottom-2 z-1 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
          >
            <Play fill="currentColor" />
          </IconButton>
        )}
      </div>
      {/* Stretched over the card (`after:inset-0`), so a click anywhere opens it. */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={title}
        title={title}
        className="flex min-w-0 flex-col text-left after:absolute after:inset-0 after:rounded-xl"
      >
        <span className="truncate text-ui font-semibold text-fg">{title}</span>
        {subtitle && <span className="flex min-w-0 items-center gap-1.5 truncate text-xs text-fg-muted">{subtitle}</span>}
      </button>
    </Card>
  );
}
