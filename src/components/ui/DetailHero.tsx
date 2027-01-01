import React from 'react';
import { cn } from '../../utils/cn';
import { Button } from './Button';
import { Card } from './Card';
import { CoverImage } from './CoverImage';
import { ArrowLeft } from './icons';

const SIZES = {
  /** Without a panel of its own: it shares one with the list below it. One line in a low window. */
  sm: { row: 'flex-row items-center gap-4', artwork: 'size-28 short:size-14', title: 'short:text-lg' },
  md: { row: 'flex-col items-start gap-5 @lg:flex-row @lg:items-center', artwork: 'size-28 @lg:size-36', title: '@lg:text-3xl' },
  lg: {
    row: 'flex-col items-start gap-5 @lg:flex-row @lg:items-center',
    artwork: 'size-36 @lg:size-48',
    title: '@lg:text-3xl @2xl:text-4xl',
  },
} as const;

interface DetailHeroProps {
  /** Shows a back button; give both or neither. */
  onBack?: () => void;
  backLabel?: string;
  title: React.ReactNode;
  /** Artwork URL; the fallback icon shows without one. */
  coverUrl?: string | null;
  fallbackIcon?: React.ReactNode;
  /** Finished artwork in place of `coverUrl`, e.g. a playlist mosaic. It fills the artwork box. */
  artwork?: React.ReactNode;
  /** `lg` gives the artwork and title more room, for pages built around the artwork. */
  size?: keyof typeof SIZES;
  /** Round artwork is for people (artists). */
  coverShape?: 'square' | 'round';
  /** Control drawn over the artwork, e.g. a cover picker button. */
  coverOverlay?: React.ReactNode;
  /** Blurs the artwork behind the whole panel. */
  backdrop?: boolean;
  subtitle?: React.ReactNode;
  /** Counts, duration, date, formats: one line joined by " · ". Empty entries are left out. */
  meta?: readonly React.ReactNode[];
  /** Play, shuffle, add to queue, then an overflow menu. */
  actions?: React.ReactNode;
}

/** Header panel of an album, artist, playlist, collection or category page. */
export function DetailHero({
  onBack,
  backLabel,
  title,
  coverUrl,
  fallbackIcon,
  artwork,
  size = 'md',
  coverShape = 'square',
  coverOverlay,
  backdrop = false,
  subtitle,
  meta = [],
  actions,
}: DetailHeroProps) {
  const sizes = SIZES[size];
  const facts = meta.filter(Boolean);
  const compact = size === 'sm';
  const header = (
    <header className={cn('relative flex', sizes.row)}>
      <div className={cn('relative shrink-0', sizes.artwork)}>
        {artwork ?? (
          <div
            className={cn(
              'flex size-full items-center justify-center overflow-hidden border border-line bg-cover-placeholder text-fg-muted [&>svg]:size-11',
              coverShape === 'round' ? 'rounded-full' : 'rounded-xl',
            )}
          >
            <CoverImage src={coverUrl} fallback={fallbackIcon} className="size-full object-cover" />
          </div>
        )}
        {coverOverlay}
      </div>

      <div
        className={cn(
          'flex min-w-0 flex-1 flex-col gap-2',
          compact && 'gap-1 short:flex-row short:flex-wrap short:items-center short:gap-x-3 short:gap-y-1',
        )}
      >
        <h2
          className={cn('line-clamp-2 min-w-0 text-2xl leading-tight font-extrabold break-words text-fg', sizes.title)}
          title={typeof title === 'string' ? title : undefined}
        >
          {title}
        </h2>
        {subtitle && (
          <p
            className={cn('text-sm text-fg-secondary', compact && 'line-clamp-2 short:hidden')}
            title={typeof subtitle === 'string' ? subtitle : undefined}
          >
            {subtitle}
          </p>
        )}
        {facts.length > 0 && (
          <div
            className={cn(
              'flex flex-wrap items-center gap-x-2 gap-y-1 text-ui text-fg-muted tabular-nums',
              compact && 'short:order-1 short:w-full',
            )}
          >
            {facts.map((fact, index) => (
              <React.Fragment key={index}>
                {index > 0 && <span aria-hidden="true">·</span>}
                <span>{fact}</span>
              </React.Fragment>
            ))}
          </div>
        )}
        {actions && (
          <div className={cn('mt-2 flex flex-wrap items-center gap-2', compact && 'mt-1 short:mt-0 short:ml-auto')}>{actions}</div>
        )}
      </div>
    </header>
  );

  if (compact) return header;
  return (
    <Card variant="panel" padding="md" className="@container relative overflow-hidden">
      {backdrop && coverUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-8 transform-gpu opacity-20 will-change-transform"
        >
          <div className="size-full bg-cover bg-center blur-3xl" style={{ backgroundImage: `url("${coverUrl}")` }} />
        </div>
      )}

      {onBack && (
        <Button size="sm" onClick={onBack} className="relative mb-4">
          <ArrowLeft />
          {backLabel}
        </Button>
      )}

      {header}
    </Card>
  );
}
