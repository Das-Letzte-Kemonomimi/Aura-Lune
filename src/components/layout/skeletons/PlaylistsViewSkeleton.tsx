import { Skeleton, SkeletonLoadingPill } from '../../ui';
import { CARD_TITLE_WIDTHS } from './constants';
import { Blocks, LoadingPillRow, LoadingStatus, PanelSkeleton, TrackTableSkeleton } from './shared';

/** The tracks of a playlist, also shown by `PlaylistsView` while they load. */
export function PlaylistTracksSkeleton({ label }: { label?: string }) {
  return (
    <LoadingStatus label={label} className="gap-2.5">
      <LoadingPillRow label={label} />
      <TrackTableSkeleton rows={6} />
    </LoadingStatus>
  );
}

export function PlaylistsViewSkeleton({ label, hasSelectedPlaylist }: { label: string; hasSelectedPlaylist: boolean }) {
  return (
    <LoadingStatus label={label}>
      {/* Shelf */}
      <PanelSkeleton className="gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-5 w-32 rounded-lg" />
          <SkeletonLoadingPill label={label} />
          <Blocks
            of={['ml-auto h-8.5 w-64 max-w-full rounded-lg', 'h-8.5 w-22 rounded-lg', 'h-8.5 w-20 rounded-lg']}
          />
        </div>
        <div className="flex gap-2 overflow-hidden p-0.5">
          {CARD_TITLE_WIDTHS.map((width, index) => (
            <div
              key={index}
              className="flex h-16 w-58 shrink-0 items-center gap-5 rounded-xl border border-line px-2 short:h-12"
            >
              <Skeleton className="size-12 shrink-0 rounded-lg short:size-8.5" />
              <div className="flex flex-col gap-1.5">
                <Blocks of={[`h-3.5 rounded-md ${width}`, 'h-3 w-20 rounded-md']} />
              </div>
            </div>
          ))}
        </div>
      </PanelSkeleton>

      {hasSelectedPlaylist && (
        <PanelSkeleton>
          <div className="flex items-center gap-4">
            <Skeleton className="size-28 shrink-0 rounded-xl short:size-14" />
            <div className="flex min-w-0 flex-1 flex-col gap-2.5">
              <Blocks of={['h-7 w-64 max-w-full rounded-lg', 'h-3.5 w-80 max-w-full rounded-md']} />
              <div className="flex flex-wrap gap-2">
                <Blocks of={['h-8.5 w-20 rounded-lg', 'h-8.5 w-24 rounded-lg', 'h-8.5 w-28 rounded-lg']} />
              </div>
            </div>
          </div>
          <Skeleton className="h-8.5 w-full rounded-lg" />
          <PlaylistTracksSkeleton />
        </PanelSkeleton>
      )}
    </LoadingStatus>
  );
}
