import React from 'react';
import { cn } from '../../../utils/cn';
import { Card, Skeleton, SkeletonLoadingPill } from '../../ui';
import { CARD_TITLE_WIDTHS, TRACK_ROW_WIDTHS } from './constants';
import { TrackTableSkeleton } from './shared';

const ALBUM_GRID_LAYOUT = {
  compact: 'grid-cols-[repeat(auto-fill,minmax(--spacing(38),1fr))] gap-3',
  medium: 'grid-cols-[repeat(auto-fill,minmax(--spacing(46),1fr))] gap-4',
  large: 'grid-cols-[repeat(auto-fill,minmax(--spacing(56),1fr))] gap-4.5',
} as const;

export interface LibraryContentSkeletonProps {
  subView?: 'tracks' | 'albums' | 'artists';
  albumViewMode?: 'grid' | 'list';
  albumGridSize?: 'compact' | 'medium' | 'large';
  hasSelectedAlbumDetail?: boolean;
  label?: string;
}

/**
 * Sub-view-specific skeleton for `LibraryView` (`tracks`, `albums` grid/list,
 * `albumDetail`, and `artists`), reused for both `MainContentRouter` and lazy sub-views.
 */
export const LibraryContentSkeleton: React.FC<LibraryContentSkeletonProps> = ({
  subView = 'tracks',
  albumViewMode = 'grid',
  albumGridSize = 'medium',
  hasSelectedAlbumDetail = false,
  label,
}) => {
  const statusProps = label
    ? { role: 'status' as const, 'aria-busy': true, 'aria-live': 'polite' as const, 'aria-label': label }
    : {};

  if (subView === 'albums' && hasSelectedAlbumDetail) {
    return (
      <div {...statusProps} className="flex flex-col gap-4 motion-safe:animate-fade-in">
        <Card variant="panel" padding="md" className="flex flex-col gap-4 rounded-3xl">
          <div className="flex items-center justify-between">
            <Skeleton className="h-8 w-28 rounded-lg" />
            {label && <SkeletonLoadingPill label={label} />}
          </div>
          <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
            <Skeleton className="size-36 shrink-0 rounded-2xl" />
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              <Skeleton className="h-7 w-64 max-w-full rounded-lg" />
              <Skeleton className="h-4 w-44 rounded-md" />
              <div className="flex flex-wrap gap-2">
                <Skeleton shape="pill" className="h-5 w-20" />
                <Skeleton shape="pill" className="h-5 w-16" />
              </div>
              <div className="mt-1 flex flex-wrap gap-2">
                <Skeleton className="h-9 w-28 rounded-lg" />
                <Skeleton className="h-9 w-28 rounded-lg" />
                <Skeleton className="h-9 w-24 rounded-lg" />
              </div>
            </div>
          </div>
        </Card>
        <Card variant="panel" padding="md" className="flex flex-col gap-2">
          {TRACK_ROW_WIDTHS.slice(0, 6).map((row, idx) => (
            <div key={idx} className="flex items-center gap-3 rounded-xl border border-line bg-card/50 px-3 py-2.5">
              <Skeleton className="h-4 w-6 rounded-md" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Skeleton className={cn('h-3.5 rounded-md', row.title)} />
                <Skeleton className={cn('h-3 rounded-md', row.artist)} />
              </div>
              <Skeleton className="hidden h-5 w-12 rounded-md sm:block" />
              <Skeleton className="h-4 w-11 rounded-md" />
            </div>
          ))}
        </Card>
      </div>
    );
  }

  if (subView === 'albums') {
    return (
      <Card {...statusProps} variant="panel" padding="md" className="flex flex-col gap-3 motion-safe:animate-fade-in">
        {label && (
          <div className="flex justify-end">
            <SkeletonLoadingPill label={label} />
          </div>
        )}
        {albumViewMode === 'list' ? (
          <div className="flex flex-col gap-2">
            {TRACK_ROW_WIDTHS.slice(0, 6).map((row, idx) => (
              <div key={idx} className="flex items-center gap-3.5 rounded-xl border border-line bg-card/50 px-3.5 py-2.5">
                <Skeleton className="size-13 shrink-0 rounded-xl" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Skeleton className={cn('h-4 rounded-md', row.title)} />
                  <Skeleton className={cn('h-3 rounded-md', row.artist)} />
                </div>
                <Skeleton shape="pill" className="hidden h-5 w-16 sm:block" />
                <Skeleton className="h-4 w-14 rounded-md" />
              </div>
            ))}
          </div>
        ) : (
          <div className={cn('grid', ALBUM_GRID_LAYOUT[albumGridSize])}>
            {Array.from({ length: 8 }).map((_, idx) => (
              <Card key={idx} padding="none" className="flex flex-col overflow-hidden rounded-2xl">
                <Skeleton className="aspect-square w-full rounded-none" />
                <div className="flex flex-col gap-1.5 p-3">
                  <Skeleton className={cn('h-4 rounded-md', CARD_TITLE_WIDTHS[idx % CARD_TITLE_WIDTHS.length])} />
                  <Skeleton className="h-3 w-24 rounded-md" />
                  <div className="mt-1 flex items-center justify-between">
                    <Skeleton shape="pill" className="h-4.5 w-14" />
                    <Skeleton className="h-3 w-12 rounded-md" />
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </Card>
    );
  }

  if (subView === 'artists') {
    return (
      <Card {...statusProps} variant="panel" padding="md" className="flex flex-col gap-3 motion-safe:animate-fade-in">
        {label && (
          <div className="flex justify-end">
            <SkeletonLoadingPill label={label} />
          </div>
        )}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(--spacing(64),1fr))] gap-4">
          {CARD_TITLE_WIDTHS.map((width, idx) => (
            <Card key={idx} padding="sm" className="flex flex-col gap-3 rounded-2xl">
              <div className="flex items-center gap-3.5">
                <Skeleton className="size-16 shrink-0 rounded-2xl" />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Skeleton className={cn('h-4.5 rounded-md', width)} />
                  <div className="flex gap-1.5">
                    <Skeleton shape="pill" className="h-5 w-16" />
                    <Skeleton shape="pill" className="h-5 w-18" />
                  </div>
                </div>
              </div>
              <div className="mt-auto flex gap-2">
                <Skeleton className="h-8 flex-1 rounded-lg" />
                <Skeleton className="h-8 w-20 rounded-lg" />
              </div>
            </Card>
          ))}
        </div>
      </Card>
    );
  }

  // The track table is part of the page's panel, so it brings no card of its own.
  return (
    <div {...statusProps} className="flex flex-col gap-3 motion-safe:animate-fade-in">
      {label && (
        <div className="flex justify-end">
          <SkeletonLoadingPill label={label} />
        </div>
      )}
      <TrackTableSkeleton />
    </div>
  );
};

export function LibraryViewSkeleton({
  loadingLabel,
  librarySubView = 'tracks',
  albumViewMode = 'grid',
  albumGridSize = 'medium',
  hasSelectedAlbumDetail = false,
}: {
  loadingLabel: string;
  librarySubView?: 'tracks' | 'albums' | 'artists';
  albumViewMode?: 'grid' | 'list';
  albumGridSize?: 'compact' | 'medium' | 'large';
  hasSelectedAlbumDetail?: boolean;
}) {
  const content = (
    <LibraryContentSkeleton
      subView={librarySubView}
      albumViewMode={albumViewMode}
      albumGridSize={albumGridSize}
      hasSelectedAlbumDetail={hasSelectedAlbumDetail}
    />
  );
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex flex-col gap-4 motion-safe:animate-fade-in"
    >
      <Card variant="panel" padding="md" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Skeleton tone="purple" className="size-10 rounded-xl" />
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-5 w-40 rounded-lg" />
              <Skeleton className="h-3.5 w-52 max-w-[55vw] rounded-md" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <SkeletonLoadingPill label={loadingLabel} />
            <Skeleton className="h-8.5 w-28 rounded-lg" />
            <Skeleton className="h-8.5 w-28 rounded-lg" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton tone={librarySubView === 'tracks' ? 'purple' : 'neutral'} className="h-8.5 w-22 rounded-lg" />
          <Skeleton tone={librarySubView === 'albums' ? 'purple' : 'neutral'} className="h-8.5 w-22 rounded-lg" />
          <Skeleton tone={librarySubView === 'artists' ? 'purple' : 'neutral'} className="h-8.5 w-22 rounded-lg" />
          <Skeleton className="h-8.5 min-w-32 flex-1 rounded-lg" />
          <Skeleton className="h-8.5 w-20 rounded-lg" />
        </div>
        {librarySubView === 'tracks' && (
          <>
            <div className="flex gap-2 overflow-hidden">
              {Array.from({ length: 7 }, (_, idx) => (
                <Skeleton key={idx} className="h-7 w-24 shrink-0 rounded-lg" />
              ))}
            </div>
            {content}
          </>
        )}
      </Card>
      {librarySubView !== 'tracks' && content}
    </div>
  );
}
