import type React from 'react';
import { cn } from '../../utils/cn';
import { Button } from './Button';
import { Card } from './Card';
import { ArrowLeft } from './icons';

export interface DetailHeroProps {
  onBack: () => void;
  backLabel: string;
  title: React.ReactNode;
  /** Artwork URL; the fallback icon shows without one. */
  coverUrl?: string | null;
  /** Optional custom artwork slot rendered inside the hero square frame (e.g. a playlist mosaic). */
  coverSlot?: React.ReactNode;
  /** Optional class override for the outer artwork container. */
  coverClassName?: string;
  fallbackIcon: React.ReactNode;
  /** `lg` gives the artwork and title more room, for pages built around the artwork. */
  size?: 'md' | 'lg';
  /** Round artwork is for people (artists). */
  coverShape?: 'square' | 'round';
  /** Control drawn over the artwork, e.g. a cover picker button. */
  coverOverlay?: React.ReactNode;
  /** Blurs the artwork behind the whole panel. */
  backdrop?: boolean;
  /** Optional custom ambient backdrop element when `backdrop` is enabled. */
  backdropSlot?: React.ReactNode;
  /** Badges above the title. */
  eyebrow?: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Counts, duration, date. */
  meta?: React.ReactNode;
  /** Play, shuffle, add to queue, then an overflow menu. */
  actions?: React.ReactNode;
}

/** Header panel of an album, artist, playlist, collection or category page. */
export function DetailHero({
  onBack,
  backLabel,
  title,
  coverUrl,
  coverSlot,
  coverClassName,
  fallbackIcon,
  size = 'md',
  coverShape = 'square',
  coverOverlay,
  backdrop = false,
  backdropSlot,
  eyebrow,
  subtitle,
  meta,
  actions,
}: DetailHeroProps) {
  const large = size === 'lg';
  return (
    <Card variant="panel" padding="md" className="@container relative overflow-hidden">
      {backdrop &&
        (backdropSlot ??
          (coverUrl && (
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute -inset-8 bg-cover bg-center blur-3xl',
                large ? 'opacity-25' : 'opacity-15',
              )}
              style={{ backgroundImage: `url("${coverUrl}")` }}
            />
          )))}

      <div className="relative mb-4 flex">
        <Button size="sm" onClick={onBack}>
          <ArrowLeft className="text-accent-cyan" />
          {backLabel}
        </Button>
      </div>

      <div className="relative flex flex-col items-start gap-5 @lg:flex-row @lg:items-center">
        <div
          className={cn(
            'relative shrink-0',
            coverClassName ?? (large ? 'size-36 @lg:size-48' : 'size-28 @lg:size-36'),
          )}
        >
          <div
            className={cn(
              'flex size-full items-center justify-center overflow-hidden border border-accent-pink/35 bg-linear-135 from-accent-pink/25 to-accent-purple/25 text-accent-pink shadow-halo-lg shadow-accent-pink/20 [&>svg]:size-11',
              coverShape === 'round' ? 'rounded-full' : 'rounded-2xl',
            )}
          >
            {coverSlot ??
              (coverUrl ? <img src={coverUrl} alt="" className="size-full object-cover" /> : fallbackIcon)}
          </div>
          {coverOverlay}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {eyebrow && <div className="flex flex-wrap items-center gap-2">{eyebrow}</div>}
          <h2
            className={cn(
              'line-clamp-2 text-2xl leading-tight font-extrabold break-words text-fg text-shadow-soft @lg:text-3xl',
              large && '@2xl:text-4xl',
            )}
          >
            {title}
          </h2>
          {subtitle && <p className="text-sm font-semibold text-accent-pink @lg:text-base">{subtitle}</p>}
          {meta && <div className="flex flex-wrap items-center gap-3 text-ui text-fg-muted">{meta}</div>}
          {actions && <div className="mt-2 flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>
    </Card>
  );
}
