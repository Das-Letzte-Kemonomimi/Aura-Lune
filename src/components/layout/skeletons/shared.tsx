import React from 'react';
import { cn } from '../../../utils/cn';
import { Card, Skeleton, SkeletonLoadingPill } from '../../ui';
import { TRACK_ROW_WIDTHS } from './constants';

/** Shared ambient radial tint placed quietly behind top-level skeleton panels. */
export function AmbientGlow() {
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-panel-glow" />;
}

/** Shared view header bar skeleton with icon tile, title/subtitle placeholders, and animated pill. */
export function ViewHeaderSkeleton({
  loadingLabel,
  actions,
}: {
  loadingLabel: string;
  actions?: React.ReactNode;
}) {
  return (
    <Card variant="panel" padding="md" className="relative overflow-hidden">
      <AmbientGlow />
      <div className="relative flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <Skeleton tone="purple" className="size-10 shrink-0 rounded-xl" />
          <div className="flex flex-col gap-1.5">
            <Skeleton className="h-5 w-44 rounded-lg" />
            <Skeleton className="h-3.5 w-64 max-w-[60vw] rounded-md" />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          <SkeletonLoadingPill label={loadingLabel} />
        </div>
      </div>
    </Card>
  );
}

/** The shared track table (`components/track-table`) while it loads: header band and borderless rows. */
export function TrackTableSkeleton({ rows = TRACK_ROW_WIDTHS.length }: { rows?: number }) {
  return (
    <div className="track-table">
      <div className="track-band flex h-9 items-center gap-3 border-y border-line">
        <Skeleton className="size-4 rounded-sm" />
        <Skeleton className="h-3 w-16 rounded-md" />
      </div>
      <div className="flex flex-col pt-1.5">
        {TRACK_ROW_WIDTHS.slice(0, rows).map((row, idx) => (
          <div key={idx} className="flex h-11.5 items-center gap-3 px-1.5">
            <Skeleton className="h-4 w-6 rounded-md" />
            <Skeleton className="size-9 shrink-0 rounded-lg" />
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <Skeleton className={cn('h-3.5 rounded-md', row.title)} />
              <Skeleton className={cn('h-3 rounded-md', row.artist)} />
            </div>
            <Skeleton className={cn('hidden h-3.5 rounded-md md:block', row.album)} />
            <Skeleton className="hidden h-5 w-14 rounded-md sm:block" />
            <Skeleton className="h-4 w-11 rounded-md" />
          </div>
        ))}
      </div>
    </div>
  );
}
