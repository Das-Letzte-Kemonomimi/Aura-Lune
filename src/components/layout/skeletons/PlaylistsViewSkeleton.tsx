import { cn } from '../../../utils/cn';
import { Card, Skeleton, SkeletonLoadingPill } from '../../ui';
import { CARD_TITLE_WIDTHS } from './constants';
import { TrackTableSkeleton } from './shared';

/** Track table skeleton displayed inside `PlaylistsView` while a playlist's tracks load. */
export function PlaylistTracksSkeleton({ label }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={label}
      className="flex flex-col gap-2.5 motion-safe:animate-fade-in"
    >
      {label && (
        <div className="flex justify-end">
          <SkeletonLoadingPill label={label} />
        </div>
      )}
      <TrackTableSkeleton rows={6} />
    </div>
  );
}

export function PlaylistsViewSkeleton({
  loadingLabel,
  hasSelectedPlaylist = false,
}: {
  loadingLabel: string;
  hasSelectedPlaylist?: boolean;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      aria-label={loadingLabel}
      className="flex flex-col gap-4 motion-safe:animate-fade-in"
    >
      {/* Shelf */}
      <Card variant="panel" padding="md" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-5 w-32 rounded-lg" />
          <SkeletonLoadingPill label={loadingLabel} />
          <Skeleton className="ml-auto h-8.5 w-64 max-w-full rounded-lg" />
          <Skeleton className="h-8.5 w-22 rounded-lg" />
          <Skeleton className="h-8.5 w-20 rounded-lg" />
        </div>
        <div className="flex gap-2 overflow-hidden p-0.5">
          {CARD_TITLE_WIDTHS.map((width, idx) => (
            <div key={idx} className="flex h-16 w-58 shrink-0 items-center gap-5 rounded-xl border border-line px-2 short:h-12">
              <Skeleton className="size-12 shrink-0 rounded-lg short:size-8.5" />
              <div className="flex flex-col gap-1.5">
                <Skeleton className={cn('h-3.5 rounded-md', width)} />
                <Skeleton className="h-3 w-20 rounded-md" />
              </div>
            </div>
          ))}
        </div>
      </Card>

      {hasSelectedPlaylist && (
        <Card variant="panel" padding="md" className="flex flex-col gap-3">
          <div className="flex items-center gap-4">
            <Skeleton className="size-28 shrink-0 rounded-xl short:size-14" />
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              <Skeleton className="h-7 w-64 max-w-full rounded-lg" />
              <Skeleton className="h-3.5 w-80 max-w-full rounded-md" />
              <div className="flex flex-wrap gap-2">
                <Skeleton className="h-8.5 w-20 rounded-lg" />
                <Skeleton className="h-8.5 w-24 rounded-lg" />
                <Skeleton className="h-8.5 w-28 rounded-lg" />
              </div>
            </div>
          </div>
          <Skeleton className="h-8.5 w-full rounded-lg" />
          <PlaylistTracksSkeleton />
        </Card>
      )}
    </div>
  );
}
